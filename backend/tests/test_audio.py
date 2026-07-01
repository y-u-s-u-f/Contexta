"""STT/TTS endpoints + provider helpers, with the OpenRouter HTTP layer mocked.

Covers: STT returns the transcript, TTS returns raw audio bytes, upstream
failure maps to 502, and STT never calls the translation pipeline (RULE 5).
"""

from __future__ import annotations

import io
from unittest.mock import AsyncMock, MagicMock, patch

import httpx
from fastapi.testclient import TestClient

from app import openrouter
from app.api import router
from fastapi import FastAPI


def _client() -> TestClient:
    # A bare app with just the router — audio endpoints need no repository/lifespan.
    app = FastAPI()
    app.include_router(router)
    return TestClient(app)


# --- STT endpoint -----------------------------------------------------------

def test_stt_returns_transcript():
    with patch.object(
        openrouter, "transcribe", new=AsyncMock(return_value="j'ai mal à la tête")
    ) as mock_stt:
        resp = _client().post(
            "/stt",
            files={"file": ("clip.wav", io.BytesIO(b"RIFFfake"), "audio/wav")},
            data={"language": "fr"},
        )
    assert resp.status_code == 200
    assert resp.json() == {"text": "j'ai mal à la tête"}
    # Format derived from filename, language passed through.
    _, kwargs = mock_stt.call_args
    args = mock_stt.call_args.args
    assert args[1] == "wav"
    assert kwargs["language"] == "fr"


def test_stt_does_not_call_translation_pipeline():
    with patch.object(
        openrouter, "transcribe", new=AsyncMock(return_value="hello")
    ), patch("app.pipeline.run_translation", new=AsyncMock()) as mock_pipeline:
        resp = _client().post(
            "/stt",
            files={"file": ("clip.wav", io.BytesIO(b"RIFFfake"), "audio/wav")},
        )
    assert resp.status_code == 200
    mock_pipeline.assert_not_called()


def test_stt_rejects_unsupported_format():
    resp = _client().post(
        "/stt",
        files={"file": ("clip.txt", io.BytesIO(b"nope"), "text/plain")},
    )
    assert resp.status_code == 422


def test_stt_rejects_empty_file():
    resp = _client().post(
        "/stt",
        files={"file": ("clip.wav", io.BytesIO(b""), "audio/wav")},
    )
    assert resp.status_code == 422


def test_stt_upstream_failure_is_502():
    with patch.object(
        openrouter, "transcribe", new=AsyncMock(side_effect=openrouter.OpenRouterError("boom"))
    ):
        resp = _client().post(
            "/stt",
            files={"file": ("clip.wav", io.BytesIO(b"RIFFfake"), "audio/wav")},
        )
    assert resp.status_code == 502


# --- TTS endpoint -----------------------------------------------------------

def test_tts_returns_audio_bytes():
    with patch.object(
        openrouter, "synthesize", new=AsyncMock(return_value=b"RIFFfakewav")
    ) as mock_tts:
        resp = _client().post("/tts", json={"text": "Bonjour"})
    assert resp.status_code == 200
    assert resp.content == b"RIFFfakewav"
    # synthesize wraps pcm16 into WAV, so the endpoint always serves audio/wav.
    assert resp.headers["content-type"] == "audio/wav"
    # Default voice/format come from config, text passed through.
    assert mock_tts.call_args.args[0] == "Bonjour"


def test_tts_rejects_blank_text():
    resp = _client().post("/tts", json={"text": "   "})
    assert resp.status_code == 422


def test_tts_upstream_failure_is_502():
    with patch.object(
        openrouter, "synthesize", new=AsyncMock(side_effect=openrouter.OpenRouterError("boom"))
    ):
        resp = _client().post("/tts", json={"text": "Bonjour"})
    assert resp.status_code == 502


# --- provider helpers (httpx mocked) ---------------------------------------

async def test_transcribe_helper_sends_input_audio_part_and_reads_message_content():
    """STT rides /chat/completions: the clip is an input_audio content part and
    the transcript comes from choices[0].message.content."""
    captured = {}

    class _Resp:
        def raise_for_status(self):
            pass

        def json(self):
            return {"choices": [{"message": {"content": "transcribed"}}]}

    class _AC:
        def __init__(self, *a, **k):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *a):
            return False

        async def post(self, url, json, headers):
            captured["url"] = url
            captured["json"] = json
            return _Resp()

    with patch("app.openrouter.httpx.AsyncClient", _AC):
        out = await openrouter.transcribe(b"\x00\x01", "wav", "some/stt", language="fr")

    assert out == "transcribed"
    # Audio goes through /chat/completions, not a dedicated /audio/* endpoint.
    assert captured["url"].endswith("/chat/completions")
    content = captured["json"]["messages"][0]["content"]
    # A text instruction part plus the base64 audio part.
    text_parts = [p for p in content if p["type"] == "text"]
    audio_parts = [p for p in content if p["type"] == "input_audio"]
    assert text_parts and "transcript" in text_parts[0]["text"].lower()
    assert len(audio_parts) == 1
    audio = audio_parts[0]["input_audio"]
    assert audio["format"] == "wav"
    import base64

    assert base64.b64decode(audio["data"]) == b"\x00\x01"


def _sse(events: list[dict]) -> list[str]:
    """Render chat-completion chunk dicts as SSE 'data:' lines."""
    import json

    lines = [f"data: {json.dumps(e)}" for e in events]
    lines.append("data: [DONE]")
    return lines


async def test_synthesize_helper_concatenates_stream_into_wav():
    """TTS rides /chat/completions with streaming pcm16: base64 delta.audio.data
    chunks are concatenated and wrapped into a WAV container."""
    import base64
    import struct

    captured = {}
    pcm_a = b"\x01\x02\x03\x04"
    pcm_b = b"\x05\x06\x07\x08"
    events = [
        {"choices": [{"delta": {"audio": {"transcript": "Bonjour"}}}]},
        {"choices": [{"delta": {"audio": {"data": base64.b64encode(pcm_a).decode()}}}]},
        {"choices": [{"delta": {"audio": {"data": base64.b64encode(pcm_b).decode()}}}]},
    ]

    class _Stream:
        def __init__(self):
            self._lines = _sse(events)

        def raise_for_status(self):
            pass

        async def aiter_lines(self):
            for line in self._lines:
                yield line

    class _StreamCtx:
        async def __aenter__(self):
            return _Stream()

        async def __aexit__(self, *a):
            return False

    class _AC:
        def __init__(self, *a, **k):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *a):
            return False

        def stream(self, method, url, json, headers):
            captured["method"] = method
            captured["url"] = url
            captured["json"] = json
            return _StreamCtx()

    with patch("app.openrouter.httpx.AsyncClient", _AC):
        out = await openrouter.synthesize("Bonjour", "some/tts", "alloy", "pcm16")

    # Streaming chat-completions call with the audio modality body.
    assert captured["method"] == "POST"
    assert captured["url"].endswith("/chat/completions")
    body = captured["json"]
    assert body["stream"] is True
    assert body["modalities"] == ["text", "audio"]
    assert body["audio"] == {"voice": "alloy", "format": "pcm16"}

    # Output is a 44-byte WAV header (24 kHz mono 16-bit) + concatenated pcm.
    assert out[:4] == b"RIFF"
    assert out[8:12] == b"WAVE"
    header, pcm = out[:44], out[44:]
    channels, sample_rate, _byte_rate, _align, bits = struct.unpack("<HHIIH", header[22:36])
    assert (channels, sample_rate, bits) == (1, 24000, 16)
    assert pcm == pcm_a + pcm_b


async def test_synthesize_helper_raises_on_empty_stream():
    """No audio chunks in the stream is a real upstream failure, not silence."""

    class _Stream:
        def raise_for_status(self):
            pass

        async def aiter_lines(self):
            for line in _sse([]):
                yield line

    class _StreamCtx:
        async def __aenter__(self):
            return _Stream()

        async def __aexit__(self, *a):
            return False

    class _AC:
        def __init__(self, *a, **k):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *a):
            return False

        def stream(self, method, url, json, headers):
            return _StreamCtx()

    raised = False
    with patch("app.openrouter.httpx.AsyncClient", _AC):
        try:
            await openrouter.synthesize("hi", "some/tts", "alloy", "pcm16")
        except openrouter.OpenRouterError:
            raised = True
    assert raised


async def test_transcribe_helper_wraps_httperror():
    class _AC:
        def __init__(self, *a, **k):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *a):
            return False

        async def post(self, url, json, headers):
            raise httpx.ConnectError("down")

    with patch("app.openrouter.httpx.AsyncClient", _AC):
        raised = False
        try:
            await openrouter.transcribe(b"x", "wav", "some/stt")
        except openrouter.OpenRouterError:
            raised = True
    assert raised


# --- LIVE round-trip (real models) -----------------------------------------
# TTS the phrase, feed the WAV back to STT, assert the transcript matches.
# Exercises the exact production audio path end-to-end. Skipped with no key.

import os

import pytest

from app.config import get_settings

_HAS_KEY = bool(os.getenv("OPENROUTER_API_KEY") or get_settings().openrouter_api_key)


def _normalize(text: str) -> str:
    """Lowercase, strip accents/punctuation — compares meaning, not exact glyphs."""
    import unicodedata

    stripped = "".join(
        c for c in unicodedata.normalize("NFKD", text) if not unicodedata.combining(c)
    )
    return "".join(c for c in stripped.lower() if c.isalnum() or c.isspace())


@pytest.mark.skipif(not _HAS_KEY, reason="OPENROUTER_API_KEY not set — live audio round-trip")
@pytest.mark.asyncio
async def test_live_tts_stt_round_trip():
    """Real TTS -> real STT: synthesize a French phrase and transcribe it back.

    The WAV produced by ``synthesize`` must be transcribable by the STT model to
    (roughly) the same words. If OpenRouter is unreachable, skip rather than
    fail — the round-trip needs a live model to mean anything.
    """
    settings = get_settings()
    phrase = "Bonjour, comment allez-vous aujourd'hui"

    try:
        wav = await openrouter.synthesize(
            phrase, settings.model_tts, settings.tts_voice, settings.tts_format
        )
        transcript = await openrouter.transcribe(wav, "wav", settings.model_stt)
    except openrouter.OpenRouterError as exc:
        pytest.skip(f"OpenRouter unreachable — live audio round-trip needs egress: {exc}")

    # Real WAV bytes came back...
    assert wav[:4] == b"RIFF" and wav[8:12] == b"WAVE"
    assert len(wav) > 44  # header + actual audio

    # ...and the audio round-tripped into recognizable French text. gpt-audio-mini
    # engages with the audio rather than echoing it byte-for-byte, so we assert on
    # the greeting's stable content words (robust to casing, accents, punctuation,
    # and the model's rephrasing) rather than an exact-string match.
    norm = _normalize(transcript)
    assert norm.strip(), f"empty transcript: {transcript!r}"
    assert "bonjour" in norm, f"transcript missing greeting: {transcript!r}"
    assert "comment" in norm, f"transcript missing question: {transcript!r}"
