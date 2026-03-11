import httpx
import logging
from backend.config import settings

logger = logging.getLogger(__name__)

async def send_telegram_notification(chat_id: str, title: str, description: str):
    """
    Send a notification to a specific Telegram chat.
    """
    bot_token = settings.TELEGRAM_BOT_TOKEN
    if not bot_token:
        logger.warning("TELEGRAM_BOT_TOKEN is not configured. Skipping Telegram notification.")
        return

    telegram_api_url = f"https://api.telegram.org/bot{bot_token}/sendMessage"
    
    message = f"📌 *{title}*\n\n{description}"
    
    payload = {
        "chat_id": chat_id,
        "text": message,
        "parse_mode": "Markdown",
        "disable_web_page_preview": True
    }
    
    try:
        async with httpx.AsyncClient(timeout=10.0) as client:
            response = await client.post(telegram_api_url, json=payload)
            response.raise_for_status()
            logger.info(f"Telegram notification sent to {chat_id}")
    except Exception as e:
        logger.error(f"Failed to send telegram notification: {e}")

async def send_ntfy_notification(title: str, description: str, priority: int = 3):
    """
    Send a push notification via Ntfy.
    """
    ntfy_url = settings.NTFY_URL
    if not ntfy_url:
        logger.warning("NTFY_URL is not configured. Skipping Ntfy notification.")
        return
        
    try:
        async with httpx.AsyncClient(timeout=10.0) as client:
            headers = {
                "Title": title,
                "Priority": str(priority)
            }
            # Ntfy accepts the raw text in the body of a POST request
            response = await client.post(ntfy_url, data=description.encode('utf-8'), headers=headers)
            response.raise_for_status()
            logger.info(f"Ntfy notification sent to {ntfy_url}")
    except Exception as e:
        logger.error(f"Failed to send ntfy notification: {e}")
