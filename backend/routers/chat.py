from contextlib import aclosing

import anyio
from fastapi import APIRouter, Depends, File, UploadFile
from fastapi.responses import JSONResponse, StreamingResponse
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from backend.api import transcribe_upload
from backend.db import get_db
from backend.models import ChatConversation, User
from backend.schemas import (
    ChatConversationResponse, ChatConversationSummary, ChatProposalResponse, ChatSelection,
    ChatStatus, ChatTranscription, ChatTurnRequest,
)
from backend.services import chat_apply, chat_service
from backend.services.auth_service import get_current_user


router = APIRouter(prefix="/chat", tags=["chat"])
SSE_HEADERS = {"Cache-Control": "no-cache, no-transform"}


def sse(event):
    return f"data: {chat_service.json_text(event)}\n\n"


class TurnResponse(StreamingResponse):
    def __init__(self, turn, user_message, assistant_message):
        self.turn = turn
        self.events = self.turn_events(user_message, assistant_message)
        super().__init__(self.events, media_type="text/event-stream", headers=SSE_HEADERS)

    async def turn_events(self, user_message, assistant_message):
        yield sse({"type": "start", "user_message": user_message.model_dump(mode="json"),
                   "assistant_message": assistant_message.model_dump(mode="json")})
        async with aclosing(chat_service.run_turn(self.turn, user_message)) as events:
            async for event in events:
                yield sse(event)

    async def __call__(self, scope, receive, send):
        completed = False
        try:
            async with anyio.create_task_group() as group:
                async def watch_disconnect():
                    await self.listen_for_disconnect(receive)
                    group.cancel_scope.cancel()

                group.start_soon(watch_disconnect)
                try:
                    await self.stream_response(send)
                    completed = True
                except OSError:
                    pass
                finally:
                    group.cancel_scope.cancel()
        finally:
            with anyio.CancelScope(shield=True):
                await self.events.aclose()
                if not completed:
                    await chat_service.finish_turn(self.turn, "stopped")


@router.get("/status", response_model=ChatStatus)
async def status(db: AsyncSession = Depends(get_db), user: User = Depends(get_current_user)):
    is_admin = user.is_admin
    await db.close()
    result, _ = await chat_service.selected_model(is_admin)
    return result


@router.get("/conversations", response_model=list[ChatConversationSummary])
async def conversations(db: AsyncSession = Depends(get_db), user: User = Depends(get_current_user)):
    await chat_service.recover_user_conversations(db, user.id)
    rows = (await db.scalars(select(ChatConversation).where(
        ChatConversation.user_id == user.id,
    ).order_by(ChatConversation.updated_at.desc(), ChatConversation.id.desc()))).all()
    await db.commit()
    return rows


@router.post("/conversations", response_model=ChatConversationSummary)
async def create_conversation(db: AsyncSession = Depends(get_db), user: User = Depends(get_current_user)):
    conversation = ChatConversation(user_id=user.id, title="New chat")
    db.add(conversation)
    await db.commit()
    return conversation


@router.get("/conversations/{conversation_id}", response_model=ChatConversationResponse)
async def get_conversation(conversation_id: int, db: AsyncSession = Depends(get_db),
                           user: User = Depends(get_current_user)):
    conversation = await chat_apply.lock_conversation(db, conversation_id, user.id)
    messages = await chat_service.conversation_messages(db, conversation_id, user.id)
    view = ChatConversationResponse(
        id=conversation.id, title=conversation.title, updated_at=conversation.updated_at,
        running=any(message.status == "running" for message in messages), messages=messages,
    )
    await db.commit()
    return view


@router.delete("/conversations/{conversation_id}")
async def delete_conversation(conversation_id: int, db: AsyncSession = Depends(get_db),
                              user: User = Depends(get_current_user)):
    conversation = await chat_apply.lock_conversation(db, conversation_id, user.id)
    await db.delete(conversation)
    await db.commit()
    return {"ok": True}


@router.post("/conversations/{conversation_id}/messages")
async def message(conversation_id: int, payload: ChatTurnRequest, db: AsyncSession = Depends(get_db),
                  user: User = Depends(get_current_user)):
    user_id, timezone_name, is_admin = user.id, user.timezone, user.is_admin
    try:
        first, assistant = await chat_service.begin_turn(db, conversation_id, user_id, payload)
    except chat_service.TurnConflict as error:
        await db.commit()
        return JSONResponse(status_code=409, content={"detail": error.detail, "turn_id": str(error.turn_id)})
    await db.commit()
    await db.close()
    if assistant is None:
        event = {"type": "message", "message": first.model_dump(mode="json")}
        return StreamingResponse(iter([sse(event)]), media_type="text/event-stream", headers=SSE_HEADERS)
    turn = chat_service.Turn(conversation_id, assistant.id, user_id, payload.project_id, timezone_name, is_admin)
    return TurnResponse(turn, first, assistant)


@router.post("/proposals/{proposal_id}/apply", response_model=ChatProposalResponse)
async def apply(proposal_id: int, payload: ChatSelection, db: AsyncSession = Depends(get_db),
                user: User = Depends(get_current_user)):
    try:
        result = await chat_apply.apply(db, proposal_id, user.id, payload.selected)
    except chat_apply.ApplyConflict as error:
        await db.commit()
        return JSONResponse(status_code=409, content={
            "detail": error.detail, "proposal": error.proposal.model_dump(mode="json"),
        })
    await db.commit()
    return result


@router.post("/proposals/{proposal_id}/dismiss", response_model=ChatProposalResponse)
async def dismiss(proposal_id: int, db: AsyncSession = Depends(get_db), user: User = Depends(get_current_user)):
    result = await chat_apply.dismiss(db, proposal_id, user.id)
    await db.commit()
    return result


@router.post("/transcribe", response_model=ChatTranscription)
async def transcribe(file: UploadFile = File(...), db: AsyncSession = Depends(get_db),
                     _user: User = Depends(get_current_user)):
    await db.close()
    return ChatTranscription(text=await transcribe_upload(file))
