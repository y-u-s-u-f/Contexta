"""The ONLY OpenRouter-aware module.

Everything else (translation, scoring) speaks in terms of `chat(messages, model)`
and never imports httpx or knows the wire format. Swapping providers means
editing this file alone.
"""

from __future__ import annotations

import base64
import json
import struct

import httpx

from .config import get_settings

# Raw pcm16 that gpt-audio streams is 24 kHz, mono, 16-bit. These are the
# parameters we stamp into the WAV header so browsers can play the bytes.
_PCM_SAMPLE_RATE = 24000
_PCM_CHANNELS = 1
_PCM_BITS_PER_SAMPLE = 16


def _wrap_pcm16_wav(pcm: bytes) -> bytes:
    """Prepend a 44-byte WAV/RIFF header to raw pcm16 samples.

    gpt-audio streams headerless 24 kHz mono 16-bit PCM; wrapping it as WAV is
    the minimum needed for an <audio> element to play it back.
    """
    byte_rate = _PCM_SAMPLE_RATE * _PCM_CHANNELS * _PCM_BITS_PER_SAMPLE // 8
    block_align = _PCM_CHANNELS * _PCM_BITS_PER_SAMPLE // 8
    header = struct.pack(
        "<4sI4s4sIHHIIHH4sI",
        b"RIFF",
        36 + len(pcm),
        b"WAVE",
        b"fmt ",
        16,  # PCM fmt chunk size
        1,  # PCM format
        _PCM_CHANNELS,
        _PCM_SAMPLE_RATE,
        byte_rate,
        block_align,
        _PCM_BITS_PER_SAMPLE,
        b"data",
        len(pcm),
    )
    return header + pcm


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
    """Speech-to-text via OpenRouter's /chat/completions with an audio part.

    OpenRouter has no working /audio/transcriptions endpoint; audio rides on
    chat completions. The clip goes in as an `input_audio` content part and the
    transcript comes back at `choices[0].message.content`. STT stays a separable
    service — this only transcribes, never auto-translates.
    """
    settings = get_settings()
    messages = [
        {
            "role": "user",
            "content": [
                {
                    "type": "text",
                    "text": "Transcribe the audio verbatim. Output only the transcript.",
                },
                {
                    "type": "input_audio",
                    "input_audio": {
                        "data": base64.b64encode(audio).decode("ascii"),
                        "format": audio_format,
                    },
                },
            ],
        }
    ]
    payload: dict = {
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
        async with httpx.AsyncClient(timeout=60.0) as client:
            resp = await client.post(url, json=payload, headers=headers)
            resp.raise_for_status()
            data = resp.json()
        return data["choices"][0]["message"]["content"]
    except (httpx.HTTPError, KeyError, IndexError, ValueError) as exc:
        raise OpenRouterError(str(exc)) from exc


async def synthesize(
    text: str,
    model: str,
    voice: str,
    response_format: str,
    *,
    speed: float | None = None,
) -> bytes:
    """Text-to-speech via OpenRouter's /chat/completions audio modality.

    OpenRouter has no working /audio/speech endpoint; TTS rides on chat
    completions with `modalities:["text","audio"]`. Audio output *requires*
    `stream:true` and pcm16, so we parse the SSE stream, base64-decode and
    concatenate the `delta.audio.data` chunks, then wrap the raw pcm16 (24 kHz
    mono 16-bit) in a WAV container so the bytes are directly playable.

    `response_format` selects the streamed codec sent to OpenRouter (pcm16) —
    the returned bytes are always WAV. `speed` is accepted for signature
    compatibility; the audio modality has no speed knob.
    """
    settings = get_settings()
    payload: dict = {
        "model": model,
        "modalities": ["text", "audio"],
        "audio": {"voice": voice, "format": response_format},
        "stream": True,
        "messages": [{"role": "user", "content": text}],
    }
    headers = {
        "Authorization": f"Bearer {settings.openrouter_api_key}",
        "Content-Type": "application/json",
    }
    url = f"{settings.openrouter_base_url.rstrip('/')}/chat/completions"

    chunks: list[bytes] = []
    try:
        async with httpx.AsyncClient(timeout=60.0) as client:
            async with client.stream("POST", url, json=payload, headers=headers) as resp:
                resp.raise_for_status()
                async for line in resp.aiter_lines():
                    if not line.startswith("data:"):
                        continue
                    data = line[len("data:") :].strip()
                    if not data or data == "[DONE]":
                        continue
                    event = json.loads(data)
                    audio = event["choices"][0]["delta"].get("audio") or {}
                    b64 = audio.get("data")
                    if b64:
                        chunks.append(base64.b64decode(b64))
    except (httpx.HTTPError, KeyError, IndexError, ValueError) as exc:
        raise OpenRouterError(str(exc)) from exc

    if not chunks:
        raise OpenRouterError("TTS stream returned no audio data")
    return _wrap_pcm16_wav(b"".join(chunks))
