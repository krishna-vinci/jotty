"""Disposable acceptance server: real database/API, deterministic AI stubs."""
import uvicorn

from backend import api
from backend.main import app
from backend.schemas import DraftResponse


async def parse_text(text):
    return DraftResponse(tasks=[], summary="Parsed acceptance input")


async def transcribe_audio(content, filename):
    return "Acceptance voice input"


api.parse_brain_dump = parse_text
api.transcribe_audio = transcribe_audio

if __name__ == "__main__":
    uvicorn.run(app, host="0.0.0.0", port=8000)
