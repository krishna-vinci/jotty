from datetime import datetime, time, timedelta, timezone
import logging
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from sqlalchemy import and_, func, or_, select

from backend.models import Project, Task, TaskAssignee, TaskReminder, TelegramBot, User
from backend.permissions import task_access_condition
from backend.services.chat_tools import as_utc, local_time
from backend.services.telegram_client import TelegramClient, TelegramError, clip_text, resolve_token


logger = logging.getLogger(__name__)


def user_zone(name):
    try:
        return ZoneInfo(name)
    except (ValueError, ZoneInfoNotFoundError):
        return ZoneInfo("UTC")


def in_quiet_hours(clock, start, end):
    if not start or not end or start == end:
        return False
    return start <= clock < end if start < end else clock >= start or clock < end


def quiet_hours_until(user, now):
    local = local_time(now, user_zone(user.timezone))
    clock = local.strftime("%H:%M")
    start, end = user.telegram_quiet_hours_start, user.telegram_quiet_hours_end
    if not in_quiet_hours(clock, start, end):
        return None
    day = local.date() + timedelta(days=int(start > end and clock >= start))
    wall_end = datetime.combine(day, time.fromisoformat(end))
    candidates = [as_utc(wall_end.replace(tzinfo=local.tzinfo, fold=fold)) for fold in (0, 1)]
    # Recheck on the next scan if a clock change skips the scheduled end.
    return min((end for end in candidates if end > now and local_time(end, local.tzinfo).replace(tzinfo=None)
                == wall_end), default=now + timedelta(minutes=1))


async def digest_text(db, user_id, now):
    """Build one message from open tasks readable by the recipient."""
    query = (
        select(Task.id, Task.content, Task.due_date, Task.priority)
        .outerjoin(Project, Task.project_id == Project.id)
        .where(
            task_access_condition(user_id), Project.archived_at.is_(None),
            Task.status.is_distinct_from("completed"),
            or_(Task.owner_id == user_id, select(TaskAssignee.task_id).where(
                TaskAssignee.task_id == Task.id, TaskAssignee.user_id == user_id,
            ).exists()),
        )
    )
    count = await db.scalar(select(func.count()).select_from(query.subquery()))
    if not count:
        return None

    midnight = as_utc(datetime.combine(now.date(), time.min, now.tzinfo))
    tomorrow = as_utc(datetime.combine(now.date() + timedelta(days=1), time.min, now.tzinfo))
    utc_now = as_utc(now)
    reminder = select(func.min(TaskReminder.reminder)).where(
        TaskReminder.task_id == Task.id, TaskReminder.reminder >= midnight, TaskReminder.reminder < tomorrow,
    ).scalar_subquery()
    overdue = Task.due_date < utc_now
    today = and_(or_(Task.due_date.is_(None), Task.due_date >= utc_now),
                 or_(Task.due_date < tomorrow, reminder.is_not(None)))
    no_date = and_(Task.due_date.is_(None), reminder.is_(None))
    dated_order = (Task.due_date.asc().nulls_last(), Task.priority.desc().nulls_last(), Task.id)
    sections = []
    for name, condition, limit, order in (
        ("Overdue", overdue, 10, dated_order),
        ("Today", today, 10, dated_order),
        ("No date", no_date, 5, (Task.priority.desc().nulls_last(), Task.id)),
    ):
        section = query.where(condition).add_columns(reminder.label("reminder"), func.count().over().label("total"))
        rows = (await db.execute(section.order_by(*order).limit(limit))).all()
        if rows:
            lines = [name]
            for row in rows:
                title = " ".join(row.content.split())
                # Leave room for all 25 entries in one Telegram message, including non-BMP characters.
                shortened = clip_text(title, 119)
                title = shortened + ("…" if shortened != title else "")
                if row.due_date:
                    title += f" — {local_time(row.due_date, now.tzinfo):%b %d %H:%M}"
                elif row.reminder:
                    title += f" — reminder {local_time(row.reminder, now.tzinfo):%H:%M}"
                lines.append(f"• {title}")
            more = rows[0].total - len(rows)
            if more:
                lines.append(f"… and {more} more")
            sections.append("\n".join(lines))
    if not sections:
        return f"Nothing due today. {count} open task{'' if count == 1 else 's'} later."
    return "Jotty daily digest\n\n" + "\n\n".join(sections)


def in_digest_window(user, local):
    scheduled = datetime.combine(local.date(), time.fromisoformat(user.telegram_digest_time))
    return scheduled <= local.replace(tzinfo=None) < scheduled + timedelta(hours=3)


async def process_daily_digests(sessions, *, now=None):
    now = now or datetime.now(timezone.utc)
    eligible = (
        User.status == 0, User.telegram_chat_id.is_not(None),
        User.telegram_notifications_enabled.is_(True), User.telegram_daily_digest.is_(True),
    )
    async with sessions() as db:
        if not resolve_token(await db.get(TelegramBot, 1))[0]:
            return
        user_ids = (await db.scalars(select(User.id).where(*eligible))).all()

    for user_id in user_ids:
        try:
            async with sessions.begin() as db:
                user = await db.scalar(select(User).where(
                    User.id == user_id, *eligible,
                ).with_for_update())
                if user is None:
                    continue
                local = now.astimezone(user_zone(user.timezone))
                if user.telegram_digest_sent_on == local.date() or not in_digest_window(user, local):
                    continue
                token, _ = resolve_token(await db.get(TelegramBot, 1))
                if not token:
                    return
                message = await digest_text(db, user.id, local)
                if message:
                    try:
                        await TelegramClient(token).send(user.telegram_chat_id, message)
                    except TelegramError as error:
                        if error.status_code != 403:
                            raise
                user.telegram_digest_sent_on = local.date()
        except Exception:
            logger.warning("Telegram digest failed for user %s", user_id)
