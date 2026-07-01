"""The ONLY OpenRouter-aware module.

Everything else (translation, scoring) speaks in terms of `chat(messages, model)`
and never imports httpx or knows the wire format. Swapping providers means
editing this file alone.
"""

from __future__ import annotations

import base64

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


async def transcribe(
    audio: bytes,
    audio_format: str,
    model: str,
    *,
    language: str | None = None,
    temperature: float = 0.0,
) -> str:
    """Speech-to-text via OpenRouter's dedicated transcription endpoint.

    Unlike OpenAI's multipart /audio/transcriptions, OpenRouter takes base64
    JSON. Returns the transcript at top-level `text`. Callers own nothing about
    the wire format — STT stays a separable service (never auto-translates).
    """
    settings = get_settings()
    payload: dict = {
        "model": model,
        "input_audio": {
            "data": base64.b64encode(audio).decode("ascii"),
            "format": audio_format,
        },
        "temperature": temperature,
    }
    if language:
        payload["language"] = language
    headers = {
        "Authorization": f"Bearer {settings.openrouter_api_key}",
        "Content-Type": "application/json",
    }
    url = f"{settings.openrouter_base_url.rstrip('/')}/audio/transcriptions"

    try:
        async with httpx.AsyncClient(timeout=60.0) as client:
            resp = await client.post(url, json=payload, headers=headers)
            resp.raise_for_status()
            data = resp.json()
        return data["text"]
    except (httpx.HTTPError, KeyError, ValueError) as exc:
        raise OpenRouterError(str(exc)) from exc


async def synthesize(
    text: str,
    model: str,
    voice: str,
    response_format: str,
    *,
    speed: float | None = None,
) -> bytes:
    """Text-to-speech via OpenRouter's dedicated speech endpoint.

    The response body is raw audio bytes (Content-Type per `response_format`),
    not JSON — return `resp.content` straight through.
    """
    settings = get_settings()
    payload: dict = {
        "model": model,
        "input": text,
        "voice": voice,
        "response_format": response_format,
    }
    if speed is not None:
        payload["speed"] = speed
    headers = {
        "Authorization": f"Bearer {settings.openrouter_api_key}",
        "Content-Type": "application/json",
    }
    url = f"{settings.openrouter_base_url.rstrip('/')}/audio/speech"

    try:
        async with httpx.AsyncClient(timeout=60.0) as client:
            resp = await client.post(url, json=payload, headers=headers)
            resp.raise_for_status()
        return resp.content
    except httpx.HTTPError as exc:
        raise OpenRouterError(str(exc)) from exc
