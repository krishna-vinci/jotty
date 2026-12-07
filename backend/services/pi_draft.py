import anyio
import httpx

from backend.config import settings


class PiDraftError(Exception):
    def __init__(self, status: int, detail: str):
        super().__init__(detail)
        self.status = status


async def pi_request(
    method: str, path: str, payload: dict | None = None, *, timeout: float = 8
) -> dict:
    if not settings.PI_DRAFT_URL:
        raise PiDraftError(503, "Pi model selection is disabled on this server.")

    try:
        async with httpx.AsyncClient(timeout=httpx.Timeout(timeout, connect=3)) as client:
            response = await client.request(
                method, f"{settings.PI_DRAFT_URL.rstrip('/')}{path}", json=payload
            )
        data = response.json()
    except (httpx.HTTPError, ValueError):
        raise PiDraftError(502, "Jotty could not reach the Pi drafting service.") from None

    if response.is_error:
        detail = data.get("detail") if isinstance(data, dict) else None
        raise PiDraftError(response.status_code, detail or "The Pi drafting request failed.")
    if not isinstance(data, dict):
        raise PiDraftError(502, "Pi returned an invalid drafting response.")
    return data


async def draft_with_pi(system: str, prompt: str) -> str | None:
    if not settings.PI_DRAFT_URL:
        return None
    data = await pi_request(
        "POST",
        "/draft",
        {
            "system": system,
            "prompt": prompt,
            "max_tokens": settings.OPENAI_MAX_TOKENS,
        },
        timeout=85,
    )
    answer = data.get("answer")
    if "answer" not in data or (answer is not None and not isinstance(answer, str)):
        raise PiDraftError(502, "Pi returned an invalid drafting response.")
    return answer


async def stream_chat(payload: bytes):
    """Yield the Pi NDJSON stream and close the upstream connection on cancellation."""
    client = httpx.AsyncClient(timeout=httpx.Timeout(112, connect=3))
    try:
        async with client.stream(
            "POST", f"{settings.PI_DRAFT_URL.rstrip('/')}/chat", content=payload,
            headers={"Content-Type": "application/json"},
        ) as response:
            if response.is_error:
                await response.aread()
                data = response.json()
                detail = data.get("detail") if isinstance(data, dict) else None
                raise PiDraftError(response.status_code, detail or "The Pi chat request failed.")
            async for line in response.aiter_lines():
                yield line
    except (httpx.HTTPError, ValueError):
        raise PiDraftError(502, "Jotty could not reach the Pi chat service.") from None
    finally:
        with anyio.CancelScope(shield=True):
            await client.aclose()
