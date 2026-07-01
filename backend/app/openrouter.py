"""The ONLY OpenRouter-aware module.

Everything else (translation, scoring) speaks in terms of `chat(messages, model)`
and never imports httpx or knows the wire format. Swapping providers means
editing this file alone.
"""

from __future__ import annotations

import httpx

from .config import get_settings


class OpenRouterError(RuntimeError):
    """Raised on any failure talking to OpenRouter (network, timeout, non-2xx).

    The API layer maps this to a 502 — a real upstream failure, never a
    silently-defaulted result.
    """


async def chat(messages: list[dict], model: str, *, temperature: float = 0.0) -> str:
    """Send a chat-completion request and return the assistant text.

    `messages` is a standard [{role, content}] list. Callers own the prompt
    contents entirely — this function adds no system context of its own, which
    is what lets `scoring.back_translate` guarantee Model B isolation.
    """
    settings = get_settings()
    payload = {
        "model": model,
        "messages": messages,
        "temperature": temperature,
    }
    headers = {
        "Authorization": f"Bearer {settings.openrouter_api_key}",
        "Content-Type": "application/json",
    }
    url = f"{settings.openrouter_base_url.rstrip('/')}/chat/completions"

    try:
        async with httpx.AsyncClient(timeout=30.0) as client:
            resp = await client.post(url, json=payload, headers=headers)
            resp.raise_for_status()
            data = resp.json()
        return data["choices"][0]["message"]["content"]
    except (httpx.HTTPError, KeyError, IndexError, ValueError) as exc:
        raise OpenRouterError(str(exc)) from exc
