import base64
from contextvars import ContextVar
import hashlib
import hmac
import logging
import re
from urllib.parse import quote, urlsplit

import httpx
from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert

from backend.config import settings
from backend.models import TelegramBot


MAX_FILE_BYTES = 10 * 1024 * 1024
MAX_MESSAGE_UNITS = 4096
TOKEN_FORMAT = re.compile(r"[0-9]+:[A-Za-z0-9_-]+")
_telegram_request = ContextVar("telegram_request", default=False)


def _allow_http_log(record):
    return not _telegram_request.get()


# HTTPX logs the request URL at INFO and httpcore can include it in debug traces.
for _logger in ("httpx", "httpcore.connection", "httpcore.http11", "httpcore.http2",
                "httpcore.proxy", "httpcore.socks", "httpcore.socks_proxy"):
    logging.getLogger(_logger).addFilter(_allow_http_log)


class TelegramError(Exception):
    def __init__(self, status_code=None, description=None, retry_after=None):
        self.status_code = status_code
        self.description = description
        self.retry_after = retry_after
        super().__init__({
            400: "Telegram rejected the request.",
            401: "Telegram rejected the bot token.",
            403: "Telegram refused to deliver the message.",
            409: "This bot is in use by another app or poller.",
            429: "Telegram is rate limiting the bot.",
        }.get(status_code, "Telegram could not be reached."))


def resolve_token(bot):
    if bot is not None and bot.token:
        return bot.token, "settings"
    if settings.TELEGRAM_BOT_TOKEN:
        return settings.TELEGRAM_BOT_TOKEN, "env"
    return None, None


async def lock_bot(db):
    await db.execute(insert(TelegramBot).values(id=1).on_conflict_do_nothing())
    return await db.scalar(select(TelegramBot).where(TelegramBot.id == 1).with_for_update())


def remember_identity(bot, identity):
    bot_id, username = identity
    if bot.bot_id != bot_id:
        bot.last_update_id = None
    bot.bot_id = bot_id
    bot.username = username


def make_http_client():
    return httpx.AsyncClient(timeout=10.0, trust_env=False)


def utf16_length(value):
    return len(value.encode("utf-16-le")) // 2


def clip_text(value, limit):
    return value.encode("utf-16-le")[:max(0, limit) * 2].decode("utf-16-le", errors="ignore")


class TelegramClient:
    def __init__(self, token):
        self._token = token
        self._base = settings.TELEGRAM_API_URL.rstrip("/")

    def _safe_description(self, value):
        if not isinstance(value, str):
            return None
        value = value.replace(self._token, "[redacted]").replace(quote(self._token, safe=""), "[redacted]")
        return TOKEN_FORMAT.sub("[redacted]", value)[:240]

    async def call(self, method, payload=None, *, timeout=10.0):
        marker = _telegram_request.set(True)
        try:
            async with make_http_client() as client:
                response = await client.post(
                    f"{self._base}/bot{self._token}/{method}", json=payload or {}, timeout=timeout,
                )
            try:
                data = response.json()
            except ValueError:
                data = None
            if isinstance(data, dict) and response.is_success and data.get("ok") is True:
                return data.get("result")
            data = data if isinstance(data, dict) else {}
            parameters = data.get("parameters")
            retry = parameters.get("retry_after") if isinstance(parameters, dict) else None
            status = data.get("error_code")
            error = TelegramError(
                status if type(status) is int else response.status_code,
                self._safe_description(data.get("description")),
                retry if type(retry) is int and retry > 0 else None,
            )
        except (httpx.HTTPError, httpx.InvalidURL, ValueError):
            error = TelegramError()
        finally:
            _telegram_request.reset(marker)
        raise error

    async def identity(self):
        result = await self.call("getMe")
        if not isinstance(result, dict):
            raise TelegramError()
        bot_id, username = result.get("id"), result.get("username")
        if (type(bot_id) is not int or not 0 < bot_id < 2**63 or not isinstance(username, str)
                or not re.fullmatch(r"[A-Za-z0-9_]{1,250}", username) or self._token in username):
            raise TelegramError()
        return bot_id, username

    async def check_webhook(self):
        info = await self.call("getWebhookInfo")
        if not isinstance(info, dict) or not isinstance(info.get("url"), str):
            raise TelegramError()
        url = info["url"]
        try:
            allowed = not url or urlsplit(url).path.startswith("/api/v1/webhooks/telegram/")
        except ValueError:
            allowed = False
        if not allowed:
            raise TelegramError(409)

    async def send(self, chat_id, text, reply_markup=None, *, parse_mode=None):
        payload = {"chat_id": chat_id, "text": text, "disable_web_page_preview": True}
        if reply_markup is not None:
            payload["reply_markup"] = reply_markup
        if parse_mode:
            payload["parse_mode"] = parse_mode
        return await self.call("sendMessage", payload)

    async def edit(self, chat_id, message_id, text):
        return await self.call("editMessageText", {
            "chat_id": chat_id, "message_id": message_id, "text": text,
            "disable_web_page_preview": True, "reply_markup": {"inline_keyboard": []},
        })

    async def answer(self, callback_id, text=None):
        payload = {"callback_query_id": callback_id}
        if text:
            payload["text"] = text[:200]
        await self.call("answerCallbackQuery", payload)

    async def get_file(self, file_id):
        result = await self.call("getFile", {"file_id": file_id})
        path = result.get("file_path") if isinstance(result, dict) else None
        if not path or not isinstance(path, str) or any(part in {"", ".", ".."} for part in path.split("/")):
            raise TelegramError()
        marker = _telegram_request.set(True)
        try:
            async with make_http_client() as client:
                async with client.stream("GET", f"{self._base}/file/bot{self._token}/{quote(path)}") as response:
                    if not response.is_success:
                        raise TelegramError(response.status_code)
                    content = bytearray()
                    async for chunk in response.aiter_bytes(chunk_size=64 * 1024):
                        if len(content) + len(chunk) > MAX_FILE_BYTES:
                            raise TelegramError(413)
                        content.extend(chunk)
            return path.rsplit("/", 1)[-1], bytes(content)
        except (httpx.HTTPError, httpx.InvalidURL, ValueError):
            pass
        finally:
            _telegram_request.reset(marker)
        raise TelegramError()

    def sign(self, chat_id, value):
        mac = hmac.digest(settings.JWT_SECRET.encode(), f"telegram-callback/{chat_id}/{value}".encode(), hashlib.sha256)
        return base64.urlsafe_b64encode(mac[:12]).decode()

    def keyboard(self, chat_id, buttons):
        return {"inline_keyboard": [[
            {"text": label, "callback_data": f"{value}:{self.sign(chat_id, value)}"}
            for label, value in buttons
        ]]}

    def verify_callback(self, chat_id, data):
        value, _, signature = data.rpartition(":")
        if value and signature.isascii() and hmac.compare_digest(signature, self.sign(chat_id, value)):
            return value
        return ""


async def send_telegram_message(chat_id: str, text: str, reply_markup=None, *, token):
    await TelegramClient(token).send(chat_id, text, reply_markup)
