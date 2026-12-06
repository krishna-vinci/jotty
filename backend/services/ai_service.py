import logging
import json
import re
from datetime import datetime, time, timedelta, timezone
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError
from openai import AsyncOpenAI
import httpx
from backend.config import settings
from backend.schemas import DraftResponse, AIDraftTask
from backend.services.pi_draft import PiDraftError, draft_with_pi

logger = logging.getLogger(__name__)


_HOUR_WORDS = {
    name: hour for hour, name in enumerate(
        ("one", "two", "three", "four", "five", "six",
         "seven", "eight", "nine", "ten", "eleven", "twelve"),
        start=1,
    )
}
_CLOCK = (
    rf"(?P<hour>1[0-2]|0?[1-9]|{'|'.join(_HOUR_WORDS)})"
    r"(?::(?P<minute>[0-5][0-9]))?\s*(?P<meridiem>[ap])\.?\s*m\.?"
)
_TRAILING_CLOCK = re.compile(rf"(?:\s+(?:(?:at|set)\s+)?|,\s*){_CLOCK}(?:[.!?])?\s*$", re.IGNORECASE)
_EARLIER_CLOCK = re.compile(rf"(?<!\w){_CLOCK}(?!\w)", re.IGNORECASE)
_CALENDAR_CONTEXT = re.compile(
    r"\b(?:today|tomorrow|yesterday|tonight|next|this morning|this evening|"
    r"every|daily|weekly|monthly|due|deadline|before|after|until|"
    r"monday|tuesday|wednesday|thursday|friday|saturday|sunday|"
    r"january|february|march|april|may|june|july|august|september|october|november|december|"
    r"UTC|GMT|IST|EST|EDT|CST|CDT|MST|MDT|PST|PDT)\b|"
    r"\b\d{1,4}[-/]\d{1,2}\b|\b\d{1,2}(?:st|nd|rd|th)\b|\bby\s*$",
    re.IGNORECASE,
)


def _clock_time(match: re.Match[str]) -> time:
    value = match["hour"].lower()
    hour = int(value) if value.isdigit() else _HOUR_WORDS[value]
    hour = hour % 12 + (12 if match["meridiem"].lower() == "p" else 0)
    return time(hour, int(match["minute"] or 0))


def _next_local_time(clock: time, now: datetime) -> datetime:
    """Find the next valid occurrence, including either fold on a DST change."""
    now_utc = now.astimezone(timezone.utc)
    for offset in range(3):
        local = datetime.combine(now.date() + timedelta(days=offset), clock)
        candidates = [
            local.replace(tzinfo=now.tzinfo, fold=fold).astimezone(timezone.utc)
            for fold in (0, 1)
        ]
        valid = [
            candidate for candidate in candidates
            if candidate > now_utc
            and candidate.astimezone(now.tzinfo).replace(tzinfo=None) == local
        ]
        if valid:
            return min(valid)
    raise ValueError("Could not resolve the next local reminder time")


def _recover_trailing_reminder(draft: DraftResponse, text: str, local_now: datetime) -> None:
    """Recover a simple one-task reminder the drafting model left in the title."""
    if len(draft.tasks) != 1:
        return
    task = draft.tasks[0]
    if task.reminder_times or task.due_at is not None or task.repeat_rule:
        return
    match = _TRAILING_CLOCK.search(text)
    if not match:
        return
    prefix = text[:match.start()].strip()
    if not prefix or _EARLIER_CLOCK.search(prefix) or _CALENDAR_CONTEXT.search(prefix):
        return

    clock = _clock_time(match)
    task.reminder_times = [_next_local_time(clock, local_now)]
    title_match = _TRAILING_CLOCK.search(task.content)
    if title_match and _clock_time(title_match) == clock:
        title = task.content[:title_match.start()].strip(" ,;:-")
        if title:
            task.content = title
    draft.summary = "Review the task and reminder before saving."


def _coerce_task_dict(task: dict) -> dict:
    """Normalize possibly malformed task dictionaries before pydantic validation."""
    if not isinstance(task, dict):
        return {}
    return {
        "content": task.get("content", ""),
        "project_name": task.get("project_name"),
        "tags": task.get("tags", []),
        "priority": task.get("priority"),
        "assignees": task.get("assignees", []),
        "due_at": task.get("due_at"),
        "reminder_times": task.get("reminder_times", []),
        "repeat_rule": task.get("repeat_rule"),
    }


def _to_utc(value: datetime, local_zone: ZoneInfo) -> datetime:
    if value.tzinfo is None:
        value = value.replace(tzinfo=local_zone)
    return value.astimezone(timezone.utc)


def _sanitize_draft_payload(data: dict, local_zone: ZoneInfo) -> DraftResponse:
    """Enforce schema and drop invalid tasks instead of failing whole response."""
    raw_tasks = data.get("tasks", [])
    parsed_tasks: list[AIDraftTask] = []

    if isinstance(raw_tasks, list):
        for raw_task in raw_tasks:
            try:
                candidate = AIDraftTask(**_coerce_task_dict(raw_task))
                if not candidate.content:
                    continue
                if candidate.due_at is not None:
                    candidate.due_at = _to_utc(candidate.due_at, local_zone)
                candidate.reminder_times = sorted({
                    _to_utc(value, local_zone) for value in candidate.reminder_times
                })
                parsed_tasks.append(candidate)
            except Exception:
                continue

    summary = data.get("summary")
    if not isinstance(summary, str):
        summary = "Parsed tasks from input."

    return DraftResponse(tasks=parsed_tasks, summary=summary)

# Initialize AsyncOpenAI client dynamically
client = None

def get_openai_client() -> AsyncOpenAI:
    """Get or create AsyncOpenAI client based on settings"""
    global client
    if client is None:
        if not settings.OPENAI_API_KEY:
            logger.warning("OPENAI_API_KEY is not configured. AI parsing may fail.")
        
        client = AsyncOpenAI(
            api_key=settings.OPENAI_API_KEY or "dummy",
            base_url=settings.OPENAI_BASE_URL
        )
        logger.info(f"AsyncOpenAI client initialized with base_url: {settings.OPENAI_BASE_URL}")
    
    return client

async def parse_brain_dump(text: str, *, timezone_name: str = "UTC") -> DraftResponse:
    """
    Sends the user's unstructured text to the AI and extracts structured tasks.
    Returns a DraftResponse object containing extracted tasks and a summary.
    """
    try:
        try:
            local_zone = ZoneInfo(timezone_name)
        except (TypeError, ValueError, ZoneInfoNotFoundError):
            local_zone = ZoneInfo("UTC")
        local_now = datetime.now(local_zone)
        system_message = (
            "You are an AI parser for Jotty.\n"
            f"The user's time zone is {local_zone.key}. Current local date and time: "
            f"{local_now.isoformat(timespec='seconds')} ({local_now:%A}).\n"
            "Parse user text into actionable tasks and return JSON only.\n"
            "Support Vikunja-style hints in text:\n"
            "- +ProjectName -> project_name\n"
            "- @username -> assignees[]\n"
            "- *label -> tags[]\n"
            "- !1..!5 -> priority\n"
            "- Deadlines and due dates -> due_at as ISO 8601 when confident.\n"
            "- Explicit reminders or notification times -> reminder_times. "
            "A clock time for an action without a deadline also goes in reminder_times. "
            "Do not set a due date solely because a reminder was requested.\n"
            "- Resolve relative dates in the user's time zone. For a reminder with a "
            "clock time but no date, use today if that time is still ahead, otherwise tomorrow. "
            "Honor a date or time zone explicitly given by the user.\n"
            "- Return each reminder as a full ISO 8601 datetime with the offset valid on "
            "that date. Return an empty array if no reminder can be resolved.\n"
            "- repeating phrases like 'every 2 weeks' -> repeat_rule\n"
            "Return strict JSON matching:\n"
            "{\n"
            "  \"tasks\": [\n"
            "    {\n"
            "      \"content\": \"string\",\n"
            "      \"project_name\": \"string|null\",\n"
            "      \"tags\": [\"string\"],\n"
            "      \"priority\": 1,\n"
            "      \"assignees\": [\"username\"],\n"
            "      \"due_at\": null,\n"
            "      \"reminder_times\": [\"2026-03-12T15:00:00+05:30\"],\n"
            "      \"repeat_rule\": \"every week\"\n"
            "    }\n"
            "  ],\n"
            "  \"summary\": \"string\"\n"
            "}\n"
            "Rules: no markdown fences, no extra keys, no prose outside JSON."
        )
        
        user_message = f"Parse the following input into tasks:\n\n{text}"
        
        answer = await draft_with_pi(system_message, user_message)
        if answer is None:
            response = await get_openai_client().chat.completions.create(
                model=settings.OPENAI_MODEL,
                messages=[
                    {"role": "system", "content": system_message},
                    {"role": "user", "content": user_message},
                ],
                max_tokens=settings.OPENAI_MAX_TOKENS,
                temperature=settings.OPENAI_TEMPERATURE,
            )
            answer = (response.choices[0].message.content or "").strip()
        
        # Sometimes models return ```json ... ``` despite instructions
        if answer.startswith("```json"):
            answer = answer[7:-3].strip()
        elif answer.startswith("```"):
            answer = answer[3:-3].strip()
            
        data = json.loads(answer)
        if not isinstance(data, dict):
            raise ValueError("LLM response is not a JSON object")

        draft = _sanitize_draft_payload(data, local_zone)
        _recover_trailing_reminder(draft, text, local_now)
        return draft
        
    except PiDraftError as error:
        return DraftResponse(tasks=[], summary=str(error))
    except Exception as e:
        logger.error(f"Error parsing brain dump via AI: {e}")
        # Return a fallback response
        error_msg = str(e).lower()
        if "connection error" in error_msg or "connect" in error_msg:
            return DraftResponse(
                tasks=[],
                summary="(Task parsing skipped: LLM server is currently offline or unreachable)"
            )
        return DraftResponse(
            tasks=[],
            summary=f"Failed to parse text: {str(e)}"
        )

LOCAL_SPEACHES_URL = "http://speaches:8000/v1"
PARAKEET_URL = "https://gateway.vlm.run/openai"
PARAKEET_MODEL = "nvidia/parakeet-tdt-0.6b-v3"
stt_client = None


def get_stt_client() -> AsyncOpenAI:
    """Get or create the configured speech-to-text client."""
    global stt_client
    if stt_client is None:
        if settings.STT_PROVIDER == "parakeet":
            if not settings.VLM_RUN_API_KEY:
                raise ValueError("VLM_RUN_API_KEY is required for Parakeet transcription.")
            stt_client = AsyncOpenAI(api_key=settings.VLM_RUN_API_KEY, base_url=PARAKEET_URL)
        else:
            base_url = settings.STT_BASE_URL.rstrip("/")
            if base_url != LOCAL_SPEACHES_URL and not settings.STT_API_KEY:
                raise ValueError("STT_API_KEY is required for the configured transcription provider.")
            stt_client = AsyncOpenAI(api_key=settings.STT_API_KEY or "local-speaches", base_url=base_url)
    return stt_client


async def transcribe_audio(file_content: bytes, filename: str) -> str:
    """Transcribe an audio file using the configured provider."""
    parakeet = settings.STT_PROVIDER == "parakeet"
    model_id = PARAKEET_MODEL if parakeet else settings.STT_MODEL
    is_local_speaches = not parakeet and settings.STT_BASE_URL.rstrip("/") == LOCAL_SPEACHES_URL
    
    try:
        client = get_stt_client()
        audio_file = (filename, file_content)
        
        try:
            transcription = await client.audio.transcriptions.create(
                model=model_id,
                file=audio_file,
                response_format="json" if parakeet else "text"
            )
        except Exception as api_err:
            if is_local_speaches and "not installed locally" in str(api_err):
                logger.info(f"Model {model_id} not installed locally. Downloading now...")
                
                # Download the model via Speaches API
                import urllib.request
                
                # POST /v1/models/{model_id}
                # Using urllib.request to prevent httpx from decoding %2F back into /
                encoded_model_id = model_id.replace("/", "%2F")
                download_url = f"http://speaches:8000/v1/models/{encoded_model_id}"
                
                req = urllib.request.Request(download_url, method="POST")
                try:
                    # Synchronous request, but model downloading takes time anyway
                    with urllib.request.urlopen(req, timeout=300.0) as res:
                        if res.status != 200:
                            raise Exception(f"Status {res.status}")
                except Exception as dl_err:
                    raise Exception(f"Failed to download model: {dl_err}")
                
                logger.info("Model download complete. Retrying transcription...")
                
                # Retry transcription
                transcription = await client.audio.transcriptions.create(
                    model=model_id,
                    file=audio_file,
                    response_format="text"
                )
            else:
                raise api_err
        
        return transcription.strip() if isinstance(transcription, str) else transcription.text.strip()
        
    except Exception as e:
        logger.error("Transcription failed (%s)", type(e).__name__)
        raise
