from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from backend.config import settings
from backend.models import User
from backend.services.auth_service import get_current_admin
from backend.services.pi_draft import PiDraftError, pi_request

router = APIRouter(prefix="/draft-models", tags=["draft models"])


class DraftModelSelection(BaseModel):
    model: str | None = Field(max_length=256)


class DraftModelSettings(DraftModelSelection):
    enabled: bool
    default_model: str
    models: list[str]


@router.get("", response_model=DraftModelSettings)
async def get_draft_models(_admin: User = Depends(get_current_admin)) -> DraftModelSettings:
    if not settings.PI_DRAFT_URL:
        return DraftModelSettings(
            enabled=False, default_model=settings.OPENAI_MODEL, model=None, models=[]
        )
    try:
        data = await pi_request("GET", "/models")
    except PiDraftError as error:
        raise HTTPException(error.status, str(error)) from None
    return DraftModelSettings(
        enabled=True, default_model=settings.OPENAI_MODEL, model=data["model"], models=data["models"]
    )


@router.put("", response_model=DraftModelSelection)
async def select_draft_model(
    selection: DraftModelSelection, _admin: User = Depends(get_current_admin)
) -> DraftModelSelection:
    try:
        await pi_request("PUT", "/models", selection.model_dump())
    except PiDraftError as error:
        raise HTTPException(error.status, str(error)) from None
    return selection
