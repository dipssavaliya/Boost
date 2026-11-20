"""Calls Google Gemini and returns parsed JSON.

Audio is never sent. A picture is sent only when the student asks Boost to read one.
"""

import base64
import json
import logging
import re

import httpx

from ..config import get_settings
from ..errors import AppError

log = logging.getLogger("boost.assistant")
URL = "https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"


class AssistantUnavailable(AppError):
    def __init__(self, message: str = "Boost's AI helper isn't available right now. Please try again in a minute."):
        super().__init__(503, "assistant_unavailable", message)


def _parse_json(text: str):
    text = text.strip()
    fence = re.match(r"^```(?:json)?\s*(.*?)\s*```$", text, re.S)
    if fence:
        text = fence.group(1)
    try:
        return json.loads(text)
    except json.JSONDecodeError:
        # Take the first JSON object or list in the reply.
        match = re.search(r"(\{.*\}|\[.*\])", text, re.S)
        if match:
            return json.loads(match.group(1))
        raise


def ask_json(
    system: str,
    prompt: str,
    temperature: float = 0.3,
    timeout: float = 60.0,
    images: list[tuple[str, bytes]] | None = None,
):
    """Sends one request and returns the JSON the model wrote. Raises AssistantUnavailable on failure."""
    settings = get_settings()
    if not settings.gemini_api_key:
        log.warning("GEMINI_API_KEY is empty, so the AI helper can't answer.")
        raise AssistantUnavailable("The AI helper isn't set up on this server yet.")
    body = {
        "systemInstruction": {"parts": [{"text": system}]},
        "contents": [
            {
                "role": "user",
                "parts": [
                    *(
                        {"inlineData": {"mimeType": mime, "data": base64.b64encode(data).decode()}}
                        for mime, data in images or []
                    ),
                    {"text": prompt},
                ],
            }
        ],
        "generationConfig": {"responseMimeType": "application/json", "temperature": temperature},
    }
    try:
        res = httpx.post(
            URL.format(model=settings.gemini_model),
            headers={"x-goog-api-key": settings.gemini_api_key},
            json=body,
            timeout=timeout,
        )
    except httpx.HTTPError as exc:
        log.warning("AI request failed: %s", type(exc).__name__)
        raise AssistantUnavailable() from exc
    if res.status_code == 429:
        raise AssistantUnavailable("The AI helper is busy (free daily limit reached). Please try again later.")
    if res.status_code >= 400:
        log.warning("AI request returned %s", res.status_code)
        raise AssistantUnavailable()
    try:
        data = res.json()
        parts = data["candidates"][0]["content"]["parts"]
        text = "".join(p.get("text", "") for p in parts if not p.get("thought"))
        return _parse_json(text)
    except (KeyError, IndexError, ValueError) as exc:
        log.warning("AI reply could not be read")
        raise AssistantUnavailable("The AI helper gave an answer Boost couldn't read. Please try again.") from exc
