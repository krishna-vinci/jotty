from dataclasses import dataclass

from fastapi import HTTPException
from sqlalchemy import or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import selectinload

from backend.api import apply_task_patch, change_task_label, insert_project, insert_task
from backend.models import ChatConversation, ChatProposal, Project, Task
from backend.permissions import (
    project_access_condition, require_project, require_task, task_access_condition,
    trashed_task_access_condition,
)
from backend.schemas import ChatProposalResponse, ProjectCreate, TaskCreate, TaskUpdate
from backend.services.chat_tools import reminder_snapshot, require_active_project, utc_iso
from backend.services.kanban_service import lock_projects
from backend.services.task_events import soft_delete_task


UNAVAILABLE_TASK = "Unavailable task"


async def lock_conversation(db, conversation_id, user_id):
    if not 0 < conversation_id < 2**31:
        raise HTTPException(404, "Conversation not found")
    conversation = await db.scalar(select(ChatConversation).where(
        ChatConversation.id == conversation_id, ChatConversation.user_id == user_id,
    ).with_for_update())
    if conversation is None:
        raise HTTPException(404, "Conversation not found")
    return conversation


async def lock_proposal(db, proposal_id, user_id):
    if not 0 < proposal_id < 2**31:
        raise HTTPException(404, "Proposal not found")
    conversation_id = await db.scalar(select(ChatProposal.conversation_id).join(ChatConversation).where(
        ChatProposal.id == proposal_id, ChatConversation.user_id == user_id,
    ))
    if conversation_id is None:
        raise HTTPException(404, "Proposal not found")
    await lock_conversation(db, conversation_id, user_id)
    proposal = await db.scalar(select(ChatProposal).where(
        ChatProposal.id == proposal_id, ChatProposal.conversation_id == conversation_id,
    ).with_for_update())
    if proposal is None:
        raise HTTPException(404, "Proposal not found")
    return proposal


def row_projects(row):
    return {value for value in (row["project_id"], row["data"].get("project_id")) if value is not None}


async def proposal_response(db, proposal, user_id):
    receipt = proposal.result
    receipt_tasks = {task["key"]: task for task in receipt["tasks"]} if receipt else {}
    task_ids = {task["id"] for task in receipt_tasks.values()}
    project_ids = set()
    for row in proposal.rows:
        task_ids.update(value for value in (row["task_id"], row.get("parent_task_id")) if value is not None)
        project_ids.update(row_projects(row))
    if receipt and receipt["project_id"] is not None:
        project_ids.add(receipt["project_id"])
    readable_tasks = set(await db.scalars(select(Task.id).where(
        Task.id.in_(task_ids), or_(task_access_condition(user_id), trashed_task_access_condition(user_id)),
    ))) if task_ids else set()
    readable_projects = set(await db.scalars(select(Project.id).where(
        Project.id.in_(project_ids), project_access_condition(user_id),
    ))) if project_ids else set()

    rows = []
    summary = proposal.summary
    error = None
    for stored in proposal.rows:
        row = dict(stored)
        result_task = receipt_tasks.get(row["key"])
        ids = [row["task_id"], row.get("parent_task_id"), result_task["id"] if result_task else None]
        projects = row_projects(row)
        if row.get("source_project_visible") is False and row["project_id"] != row["data"].get("project_id"):
            projects.discard(row["project_id"])
        if (any(value is not None and value not in readable_tasks for value in ids)
                or not projects.issubset(readable_projects)):
            row.update(available=False, title=UNAVAILABLE_TASK, task_id=None, project_name=None,
                       warning=None, changes=[])
            summary = "Review proposed changes"
        if row["key"] == proposal.error_key:
            error = (f'{row["title"]} changed or can no longer be applied.' if row["available"]
                     else "A task or project is no longer available.")
        rows.append(row)

    if receipt:
        receipt = {
            "project_id": receipt["project_id"] if receipt["project_id"] in readable_projects else None,
            "tasks": [task for task in receipt["tasks"] if task["id"] in readable_tasks],
        }
    return ChatProposalResponse(
        id=proposal.id, status=proposal.status, summary=summary, new_project=proposal.new_project,
        rows=rows, result=receipt, error=error,
    )


@dataclass
class ApplyConflict(Exception):
    detail: str
    proposal: ChatProposalResponse


async def apply(db, proposal_id, user_id, selected):
    proposal = await lock_proposal(db, proposal_id, user_id)
    if selected is None:
        selected = [row["key"] for row in proposal.rows]
    keys = sorted(selected)
    if proposal.status == "applied":
        view = await proposal_response(db, proposal, user_id)
        if keys != proposal.selected:
            raise ApplyConflict("This proposal was already applied with different rows.", view)
        return view
    if proposal.status != "pending":
        view = await proposal_response(db, proposal, user_id)
        raise ApplyConflict(view.error or "This proposal is no longer pending.", view)

    rows = [row for row in proposal.rows if row["key"] in selected]
    if len(rows) != len(selected) or any(
        row["parent_key"] is not None and row["parent_key"] not in selected for row in rows
    ):
        raise HTTPException(422, "Select stored rows and include each selected child's parent.")

    if any(row["kind"] == "create" and row["project_id"] is None and not row["in_new_project"] for row in rows):
        inbox_id = await db.scalar(select(Project.id).where(Project.owner_id == user_id, Project.name == "Inbox"))
        if inbox_id is not None:
            rows = [{**row, "project_id": inbox_id}
                    if row["kind"] == "create" and row["project_id"] is None and not row["in_new_project"] else row
                    for row in rows]
    project_ids = set().union(*(row_projects(row) for row in rows))
    task_ids = {value for row in rows for value in (row["task_id"], row.get("parent_task_id"))
                if value is not None}
    projects = await lock_projects(db, *project_ids)
    tasks = {task.id: task for task in await db.scalars(
        select(Task).where(Task.id.in_(task_ids)).order_by(Task.id).with_for_update(key_share=True)
        .options(selectinload(Task.reminders)).execution_options(populate_existing=True),
    )} if task_ids else {}

    created = {}
    receipts = []
    new_project_id = None
    current = rows[0]
    try:
        async with db.begin_nested():
            for current in rows:
                await check_row(db, current, tasks, user_id)
            for current in rows:
                if current["in_new_project"]:
                    project = await insert_project(db, ProjectCreate(**proposal.new_project), user_id)
                    new_project_id = project.id
                    break
            for current in rows:
                task = await apply_row(db, current, user_id, tasks, projects, new_project_id, created)
                receipts.append({"key": current["key"], "id": task.id, "content": task.content,
                                 "deleted": current["kind"] == "delete"})
                await db.flush()
    except (HTTPException, IntegrityError):
        proposal.status = "needs_review"
        proposal.error_key = current["key"]
        view = await proposal_response(db, proposal, user_id)
        raise ApplyConflict(view.error, view) from None

    proposal.status = "applied"
    proposal.selected = keys
    proposal.result = {"project_id": new_project_id, "tasks": receipts}
    return await proposal_response(db, proposal, user_id)


async def check_row(db, row, tasks, user_id):
    if row["kind"] != "create":
        task = tasks.get(row["task_id"])
        if (task is None or task.deleted_at is not None or task.project_id != row["project_id"]
                or utc_iso(task.updated_at) != row["version"]):
            raise HTTPException(409, "Task changed")
        await require_task(db, task.id, user_id, "write")
        if row["source_project_visible"]:
            await require_project(db, task.project_id, user_id)
        expected = row["reminder_snapshot"]
        if expected is not None and expected != reminder_snapshot(task.reminders):
            raise HTTPException(409, "Reminders changed")
        if "project_id" in row["data"]:
            await require_active_project(db, row["data"]["project_id"], user_id, "write")
            if task.owner_id != user_id:
                await require_project(db, task.project_id, user_id, "admin")
        return

    if row["project_id"] is not None:
        await require_active_project(db, row["project_id"], user_id, "write")
    parent_id = row["parent_task_id"]
    if parent_id is not None:
        parent = await require_task(db, parent_id, user_id, "write")
        if parent.project_id != row["project_id"]:
            raise HTTPException(409, "Parent project changed")


async def apply_row(db, row, user_id, tasks, projects, new_project_id, created):
    if row["kind"] == "create":
        parent = created.get(row["parent_key"])
        project_id = parent.project_id if parent is not None else (
            new_project_id if row["in_new_project"] else row["project_id"]
        )
        task = await insert_task(db, TaskCreate(
            **row["data"], project_id=project_id, parent_id=parent.id if parent else row["parent_task_id"],
        ), user_id)
        created[row["key"]] = task
        for label_id in row["label_ids"]:
            await change_task_label(db, task, user_id, label_id, add=True)
        return task

    task = tasks[row["task_id"]]
    if row["kind"] == "update":
        update = TaskUpdate(**row["data"]).model_dump(exclude_unset=True)
        await apply_task_patch(db, task, user_id, update, projects)
    else:
        soft_delete_task(db, task, user_id)
    return task


async def dismiss(db, proposal_id, user_id):
    proposal = await lock_proposal(db, proposal_id, user_id)
    if proposal.status in {"pending", "needs_review"}:
        proposal.status = "dismissed"
        proposal.error_key = None
    return await proposal_response(db, proposal, user_id)
