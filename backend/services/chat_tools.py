from datetime import date, datetime, time, timedelta, timezone
import re
from typing import Annotated, Literal
from zoneinfo import ZoneInfo

from fastapi import HTTPException
from pydantic import BaseModel, ConfigDict, Field, StrictBool, StrictInt, StringConstraints
from sqlalchemy import and_, func, or_, select
from sqlalchemy.orm import selectinload

from backend.api import literal_search_pattern
from backend.models import Label, Project, Task, TaskLabel
from backend.permissions import project_access_condition, require_project, require_task, task_access_condition
from backend.schemas import TaskBase, TaskStatus
from backend.services.recurrence import parse_repeat_rule
from backend.services.relation_service import get_task_relations, load_relation_stats


Id = Annotated[StrictInt, Field(gt=0, le=2_147_483_647)]
Priority = Annotated[StrictInt, Field(ge=1, le=5)]
Title = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, pattern=r"^[^\x00]+$")]


class ToolInput(BaseModel):
    model_config = ConfigDict(extra="forbid")


class FindTasks(ToolInput):
    text: str | None = None
    project_id: Id | None = None
    status: Literal["open", "pending", "completed", "draft", "all"] = "open"
    due: Literal["overdue", "today", "this_week", "none", "range"] | None = None
    from_date: date | None = Field(default=None, alias="from")
    to_date: date | None = Field(default=None, alias="to")
    priority: Priority | None = None
    label_id: Id | None = None
    limit: Annotated[StrictInt, Field(ge=1, le=50)] = 20
    offset: Annotated[StrictInt, Field(ge=0, le=2_147_483_647)] = 0


class GetTask(ToolInput):
    task_id: Id


class CreateTask(ToolInput):
    kind: Literal["create_task"]
    title: Title
    notes: Title | None = None
    project_id: Id | None = None
    in_new_project: StrictBool = False
    due: str | None = Field(default=None, description="Local calendar date or ISO datetime")
    priority: Priority | None = None
    label_ids: list[Id] = Field(default_factory=list)
    reminders: list[str] = Field(default_factory=list, max_length=20, description="Full ISO datetimes")
    repeat_rule: str | None = None
    parent_task_id: Id | None = None
    subtasks: list[Title] = Field(default_factory=list, max_length=15)


class UpdateTask(ToolInput):
    kind: Literal["update_task"]
    task_id: Id
    title: Title | None = None
    due: str | None = Field(default=None, description="Local calendar date or ISO datetime. Null clears it.")
    priority: Priority | None = None
    project_id: Id | None = None
    status: Literal["pending", "completed"] | None = None


class DeleteTask(ToolInput):
    kind: Literal["delete_task"]
    task_id: Id


class NewProject(ToolInput):
    name: Title


class ProposeChanges(ToolInput):
    summary: Title
    new_project: NewProject | None = None
    actions: list[CreateTask | UpdateTask | DeleteTask] = Field(min_length=1, max_length=20)


TOOLS = [
    {"name": name, "description": description, "parameters": schema.model_json_schema()}
    for name, description, schema in (
        ("find_tasks", "Find readable tasks. For a due range, specify local dates as from and to.", FindTasks),
        ("get_task", "Read a task's details and visible relations.", GetTask),
        ("propose_changes", "Preview changes for the user to review and apply. This does not write tasks.", ProposeChanges),
    )
]

TOOL_LABELS = {
    "find_tasks": "Looking through your tasks",
    "get_task": "Reading task details",
    "propose_changes": "Preparing proposed changes",
}


def utc_iso(value: datetime | None) -> str | None:
    return value.replace(tzinfo=timezone.utc).isoformat().replace("+00:00", "Z") if value else None


def local_time(value: datetime | None, zone: ZoneInfo) -> datetime | None:
    return value.replace(tzinfo=timezone.utc).astimezone(zone) if value else None


def local_iso(value: datetime | None, zone: ZoneInfo) -> str | None:
    local = local_time(value, zone)
    return local.isoformat() if local else None


def as_utc(value: datetime) -> datetime:
    return value.astimezone(timezone.utc).replace(tzinfo=None)


def due_datetime(value: str | None, zone: ZoneInfo, old_due: datetime | None = None,
                 *, date_only: bool = True) -> datetime | None:
    if value is None:
        return None
    if re.fullmatch(r"\d{4}-\d\d-\d\d", value):
        if not date_only:
            raise ValueError("Reminders require a date and time")
        old_local = local_time(old_due, zone)
        clock = old_local.time() if old_local else time(9)
        return as_utc(datetime.combine(date.fromisoformat(value), clock, zone))
    if len(value) <= 11 or value[10] not in ("T", " "):
        raise ValueError("Use an ISO date or datetime")
    parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    return as_utc(parsed if parsed.tzinfo else parsed.replace(tzinfo=zone))


def task_query(user_id):
    return select(Task).where(task_access_condition(user_id)).options(
        selectinload(Task.reminders), selectinload(Task.labels).selectinload(TaskLabel.label),
    )


async def task_summaries(db, user_id, tasks, zone):
    project_names = dict((await db.execute(
        select(Project.id, Project.name).where(
            Project.id.in_({task.project_id for task in tasks if task.project_id is not None}),
            project_access_condition(user_id),
        ),
    )).all())
    stats = await load_relation_stats(db, [task.id for task in tasks], user_id)
    return [{
        "id": task.id,
        "title": task.content,
        "project": {"id": task.project_id, "name": project_names[task.project_id]}
        if task.project_id in project_names else None,
        "status": task.status,
        "due": local_iso(task.due_date, zone),
        "priority": task.priority,
        "labels": [{"id": link.label.id, "title": link.label.title}
                   for link in task.labels if link.label and link.label.owner_id == user_id],
        "reminders": [local_iso(reminder.reminder, zone)
                      for reminder in sorted(task.reminders, key=lambda item: (item.reminder, item.id))],
        "blocked_by_count": stats.get(task.id, {}).get("blocked_by_count", 0),
        "parent_id": stats.get(task.id, {}).get("parent_id"),
    } for task in tasks]


async def find_tasks(db, user_id, args, now):
    today = now.date()
    zone = now.tzinfo
    midnight = as_utc(datetime.combine(today, time.min, zone))
    query = task_query(user_id).outerjoin(Project, Task.project_id == Project.id).where(
        Project.archived_at.is_(None),
    )

    if args.status == "open":
        query = query.where(Task.status.is_distinct_from(TaskStatus.COMPLETED))
    elif args.status != "all":
        query = query.where(Task.status == args.status)
    if args.text:
        if "\x00" in args.text:
            raise ValueError("Invalid task search")
        pattern = literal_search_pattern(args.text)
        query = query.where(or_(Task.content.ilike(pattern, escape="!"), Task.description.ilike(pattern, escape="!")))
    if args.project_id is not None:
        query = query.where(Task.project_id == args.project_id, project_access_condition(user_id))
    if args.priority is not None:
        query = query.where(Task.priority == args.priority)
    if args.label_id is not None:
        query = query.where(select(TaskLabel.task_id).join(Label).where(
            TaskLabel.task_id == Task.id, Label.id == args.label_id, Label.owner_id == user_id,
        ).exists())

    if args.due == "overdue":
        query = query.where(Task.due_date < midnight)
    elif args.due == "none":
        query = query.where(Task.due_date.is_(None))
    elif args.due:
        start, end = today, today
        if args.due == "this_week":
            start = today - timedelta(days=today.weekday())
            end = start + timedelta(days=6)
        elif args.due == "range":
            start, end = args.from_date, args.to_date
            if start is None or end is None or start > end:
                raise ValueError("Provide an ordered range of local dates")
        query = query.where(
            Task.due_date >= as_utc(datetime.combine(start, time.min, zone)),
            Task.due_date < as_utc(datetime.combine(end + timedelta(days=1), time.min, zone)),
        )

    total = await db.scalar(select(func.count()).select_from(query.subquery()))
    overdue = and_(Task.status.is_distinct_from(TaskStatus.COMPLETED), Task.due_date < midnight)
    tasks = (await db.scalars(query.order_by(
        overdue.desc().nulls_last(), Task.due_date.asc().nulls_last(),
        Task.priority.desc().nulls_last(), Task.id,
    ).limit(args.limit).offset(args.offset))).all()
    return {"total": total, "tasks": await task_summaries(db, user_id, tasks, zone)}


async def get_task(db, user_id, args, zone):
    task = await db.scalar(task_query(user_id).where(Task.id == args.task_id))
    if task is None:
        raise ValueError("Task not found")
    summary, = await task_summaries(db, user_id, [task], zone)
    relations = (await get_task_relations(db, task.id, user_id)).model_dump()
    for items in relations.values():
        for item in (items if isinstance(items, list) else [items] if items else []):
            item["due_date"] = local_iso(item["due_date"], zone)
    return {**summary, "notes": (task.description or "")[:4000], "relations": relations}


async def require_active_project(db, project_id, user_id, permission="read"):
    project = await require_project(db, project_id, user_id, permission)
    if project.archived_at is not None:
        raise HTTPException(404, "Project not found")
    return project


def reminder_snapshot(reminders):
    return [[item.id, utc_iso(item.reminder), item.relative_period, item.relative_to]
            for item in sorted(reminders, key=lambda item: item.id)]


async def propose_changes(db, user_id, args, zone):
    new_project = args.new_project.model_dump() if args.new_project else None
    if new_project and await db.scalar(select(Project.id).where(
        Project.owner_id == user_id, Project.name == new_project["name"],
    )):
        raise ValueError("You already own a project with that name")
    expanded = sum(1 + (len(action.subtasks) if isinstance(action, CreateTask) else 0)
                   for action in args.actions)
    if expanded > 20:
        raise ValueError("A proposal can include at most 20 task rows")
    targets = [action.task_id for action in args.actions if not isinstance(action, CreateTask)]
    parents = {action.parent_task_id for action in args.actions if isinstance(action, CreateTask)}
    if len(set(targets)) != len(targets) or parents.intersection(targets):
        raise ValueError("Each existing task can appear in only one action")

    rows = []
    for index, action in enumerate(args.actions, 1):
        key = f"a{index}"
        if isinstance(action, CreateTask):
            rows.extend(await create_rows(db, user_id, action, zone, key, new_project))
        else:
            rows.append(await existing_row(db, user_id, action, zone, key))
    if new_project and not any(row["in_new_project"] for row in rows):
        raise ValueError("At least one task must use the new project")
    return {"summary": args.summary, "new_project": new_project, "rows": rows}


def row_view(key, kind, title, project_name, *, task_id=None, parent_key=None, in_new_project=False):
    return {
        "key": key, "parent_key": parent_key, "kind": kind, "task_id": task_id,
        "title": title, "project_name": project_name, "in_new_project": in_new_project,
        "available": True, "changes": [], "warning": None,
    }


def changes(before, after):
    return [{"field": field, "before": before.get(field), "after": value}
            for field, value in after.items() if before.get(field) != value]


async def create_rows(db, user_id, action, zone, key, new_project):
    project_id = action.project_id
    parent = None
    if action.parent_task_id is not None:
        parent = await require_task(db, action.parent_task_id, user_id, "write")
        if project_id is None and not action.in_new_project:
            project_id = parent.project_id
    project_name = "Inbox"
    if action.in_new_project:
        if project_id is not None or not new_project:
            raise ValueError("Choose exactly one destination for each task")
        project_name = new_project["name"]
    elif project_id is not None:
        project_name = (await require_active_project(db, project_id, user_id, "write")).name
    else:
        inbox = await db.scalar(select(Project).where(Project.owner_id == user_id, Project.name == "Inbox"))
        if inbox is not None:
            if inbox.archived_at:
                raise ValueError("Inbox is archived")
            project_id = inbox.id

    parent_title = None
    if parent is not None:
        if action.in_new_project or parent.project_id != project_id:
            raise ValueError("A child task must use its parent's project")
        parent_title = parent.content
    labels = dict((await db.execute(select(Label.id, Label.title).where(
        Label.owner_id == user_id, Label.id.in_(action.label_ids),
    ))).all()) if action.label_ids else {}
    if len(labels) != len(action.label_ids):
        raise ValueError("Choose distinct labels that you own")
    due = utc_iso(due_datetime(action.due, zone))
    reminders = sorted({utc_iso(due_datetime(value, zone, date_only=False)) for value in action.reminders})
    repeat_after, _, repeat_rule = parse_repeat_rule(action.repeat_rule)
    if repeat_after is not None and not 0 < repeat_after <= 2_147_483_647:
        raise ValueError("Repeat interval is outside the supported range")
    notes = TaskBase.normalize_task_description(action.notes)
    row = row_view(key, "create", action.title, project_name, in_new_project=action.in_new_project)
    row["changes"] = changes({}, {
        "description": notes, "due_date": due, "priority": action.priority,
        "labels": [labels[label_id] for label_id in action.label_ids] or None,
        "reminders": reminders or None, "repeat_rule": repeat_rule, "parent": parent_title,
    })
    row.update(project_id=project_id, parent_task_id=action.parent_task_id, label_ids=action.label_ids,
               data={"content": action.title, "description": notes, "due_date": due,
                     "priority": action.priority, "repeat_rule": repeat_rule,
                     "reminders": [{"reminder": reminder} for reminder in reminders]})
    rows = [row]
    for index, title in enumerate(action.subtasks, 1):
        child = row_view(f"{key}.{index}", "create", title, project_name, parent_key=key,
                         in_new_project=action.in_new_project)
        child.update(project_id=project_id, parent_task_id=None, label_ids=[], data={"content": title})
        rows.append(child)
    return rows


async def existing_row(db, user_id, action, zone, key):
    task = await require_task(db, action.task_id, user_id, "write")
    project = await db.scalar(select(Project).where(
        Project.id == task.project_id, project_access_condition(user_id),
    )) if task.project_id is not None else None
    project_name = project.name if project else None
    kind = "update" if isinstance(action, UpdateTask) else "delete"
    row = row_view(key, kind, task.content, project_name, task_id=task.id)
    row.update(project_id=task.project_id, version=utc_iso(task.updated_at), data={}, reminder_snapshot=None,
               source_project_visible=project is not None)
    if kind == "delete":
        return row

    before, after, data = {}, {}, row["data"]
    for field, value in action.model_dump(exclude_unset=True, exclude={"kind", "task_id"}).items():
        if value is None and field not in {"due", "priority"}:
            raise ValueError(f"{field} cannot be null")
        if field == "due":
            due = due_datetime(value, zone, task.due_date)
            before["due_date"], after["due_date"] = utc_iso(task.due_date), utc_iso(due)
            data["due_date"] = after["due_date"]
            old_local, new_local = local_time(task.due_date, zone), local_time(due, zone)
            if old_local and (new_local is None or old_local.date() != new_local.date()):
                await db.refresh(task, ["reminders"])
                row["reminder_snapshot"] = reminder_snapshot(task.reminders)
                if any(local_time(item.reminder, zone).date() == old_local.date() for item in task.reminders):
                    row["warning"] = f"Its reminder still fires on {old_local:%b} {old_local.day}."
        elif field == "project_id":
            destination = await require_active_project(db, value, user_id, "write")
            if value != task.project_id and task.owner_id != user_id:
                await require_project(db, task.project_id, user_id, "admin")
            before["project"], after["project"] = project_name, destination.name
            if value != task.project_id:
                row["project_name"] = destination.name
                data["project_id"] = value
        else:
            attribute = "content" if field == "title" else field
            before[field], after[field], data[attribute] = getattr(task, attribute), value, value

    row["changes"] = changes(before, after)
    if "project_id" in data and not any(change["field"] == "project" for change in row["changes"]):
        row["changes"].append({"field": "project", "before": project_name, "after": project_name})
    if not row["changes"]:
        raise ValueError("An update must change at least one task value")
    return row
