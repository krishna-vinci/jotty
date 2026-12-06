"""Validated, encrypted browser push with bounded, non-redirecting delivery."""
import asyncio
import base64
from datetime import datetime, timezone
from email.utils import parsedate_to_datetime
import json
import math
import re
from urllib.parse import urlsplit

from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import ec

from backend.config import settings

try:
    import requests
    from pywebpush import WebPushException, webpush
except ImportError:
    requests = None
    WebPushException = None
    webpush = None


class WebPushSendError(Exception):
    def __init__(self, message, status_code=None, retry_after=None):
        super().__init__(message)
        self.status_code = status_code
        self.retry_after = retry_after


def validate_push_endpoint(value: str) -> str:
    """Only accept the HTTPS destinations issued by supported browser vendors."""
    if len(value) > 2048 or not value.isascii() or any(c.isspace() or ord(c) < 32 for c in value):
        raise ValueError("Invalid browser push endpoint")
    try:
        url = urlsplit(value)
        host = (url.hostname or "").lower()
        allowed = host in {
            "fcm.googleapis.com", "android.googleapis.com",
            "updates.push.services.mozilla.com", "web.push.apple.com",
        } or host.endswith(".notify.windows.com")
        if (
            url.scheme != "https" or not allowed or url.username is not None
            or url.password is not None or url.fragment or url.port not in (None, 443)
            or not url.path or "\\" in value
        ):
            raise ValueError("Invalid browser push endpoint")
    except (ValueError, UnicodeError):
        raise ValueError("Use an HTTPS endpoint issued by a supported browser push service") from None
    return value


def _decode_url_key(value: str) -> bytes:
    if not re.fullmatch(r"[A-Za-z0-9_-]+={0,2}", value):
        raise ValueError("Invalid browser push encryption key")
    try:
        return base64.b64decode(value + "=" * (-len(value) % 4), altchars=b"-_", validate=True)
    except (ValueError, TypeError):
        raise ValueError("Invalid browser push encryption key") from None


def validate_subscription_keys(public_key: str, auth_key: str) -> None:
    try:
        raw_public, raw_auth = _decode_url_key(public_key), _decode_url_key(auth_key)
        if len(raw_public) != 65 or raw_public[0] != 4 or len(raw_auth) != 16:
            raise ValueError("Invalid browser push encryption key")
        ec.EllipticCurvePublicKey.from_encoded_point(ec.SECP256R1(), raw_public)
    except (ValueError, TypeError):
        raise ValueError("Browser push requires a valid P-256 public key and 16-byte auth key") from None


def _vapid_configuration():
    public = getattr(settings, "WEB_PUSH_VAPID_PUBLIC_KEY", None)
    private = getattr(settings, "WEB_PUSH_VAPID_PRIVATE_KEY", None)
    subject = getattr(settings, "WEB_PUSH_SUBJECT", None)
    if not public or not private or not subject:
        return None
    try:
        if subject.startswith("mailto:"):
            if not re.fullmatch(r"mailto:[^\s@]+@[^\s@]+\.[^\s@]+", subject):
                return None
        else:
            contact = urlsplit(subject)
            if contact.scheme != "https" or not contact.hostname or contact.username is not None or contact.password is not None or contact.fragment or contact.port is not None and contact.port != 443:
                return None
        raw_public = _decode_url_key(public)
        ec.EllipticCurvePublicKey.from_encoded_point(ec.SECP256R1(), raw_public)
        if private.startswith("-----BEGIN"):
            key = serialization.load_pem_private_key(private.encode(), password=None)
        else:
            raw_private = base64.b64decode(private + "=" * (-len(private) % 4), altchars=b"-_", validate=True)
            if len(raw_private) == 32:
                key = ec.derive_private_key(int.from_bytes(raw_private, "big"), ec.SECP256R1())
            else:
                key = serialization.load_der_private_key(raw_private, password=None)
        if not isinstance(key, ec.EllipticCurvePrivateKey) or not isinstance(key.curve, ec.SECP256R1):
            return None
        derived = key.public_key().public_bytes(serialization.Encoding.X962, serialization.PublicFormat.UncompressedPoint)
        if len(raw_public) != 65 or derived != raw_public:
            return None
        normalized = base64.urlsafe_b64encode(key.private_bytes(
            serialization.Encoding.DER, serialization.PrivateFormat.PKCS8,
            serialization.NoEncryption(),
        )).decode().rstrip("=")
        return normalized, public, subject
    except (ValueError, TypeError, OverflowError):
        return None


def web_push_configured() -> bool:
    return webpush is not None and _vapid_configuration() is not None


def _retry_seconds(value):
    if value is None:
        return None
    try:
        seconds = float(value)
        if not math.isfinite(seconds):
            return None
    except (ValueError, TypeError):
        try:
            date = parsedate_to_datetime(value)
            if date.tzinfo is None:
                date = date.replace(tzinfo=timezone.utc)
            seconds = (date - datetime.now(timezone.utc)).total_seconds()
        except (ValueError, TypeError, OverflowError):
            return None
    return max(0, min(3600, math.ceil(seconds)))


def _send(subscription, payload, config):
    # Validate again at the network boundary, including rows from older code.
    validate_push_endpoint(subscription.endpoint)
    validate_subscription_keys(subscription.p256dh_key, subscription.auth_key)
    url = payload.get("url", "/")
    if not isinstance(url, str) or not url.startswith("/") or url.startswith("//") or "\\" in url:
        raise WebPushSendError("Notification URL must stay inside Jotty", status_code=422)
    data = json.dumps(payload, ensure_ascii=False, separators=(",", ":"))
    if len(data.encode()) > 3072:
        raise WebPushSendError("Notification payload is too large", status_code=413)

    class NoRedirectSession(requests.Session):
        def request(self, method, url, **kwargs):
            kwargs["allow_redirects"] = False
            return super().request(method, url, **kwargs)

    private, _, subject = config
    with NoRedirectSession() as session:
        # Do not inherit unrelated HTTP proxy credentials from the application.
        session.trust_env = False
        webpush(
            subscription_info={"endpoint": subscription.endpoint, "keys": {
                "p256dh": subscription.p256dh_key, "auth": subscription.auth_key,
            }},
            data=data, vapid_private_key=private,
            vapid_claims={"sub": subject}, ttl=3600, timeout=10,
            requests_session=session,
        )


async def send_web_push(subscription, payload) -> None:
    config = _vapid_configuration()
    if webpush is None or config is None:
        raise WebPushSendError("Browser push is not configured", status_code=503)
    try:
        await asyncio.to_thread(_send, subscription, payload, config)
    except WebPushSendError:
        raise
    except Exception as exc:
        if WebPushException is not None and isinstance(exc, WebPushException):
            status = getattr(exc, "status_code", None)
            if status is None:
                status = getattr(getattr(exc, "response", None), "status_code", None)
            retry = _retry_seconds(getattr(exc, "retry_after", None))
            if status in (404, 410):
                message = "Browser push subscription expired"
            elif status in (401, 403):
                message = "Push service rejected the server credentials"
            elif status == 429:
                message = "Push service rate limited notification delivery"
            else:
                message = "Push service could not accept the notification"
            raise WebPushSendError(message, status_code=status, retry_after=retry) from None
        raise WebPushSendError("Browser push delivery failed") from None
