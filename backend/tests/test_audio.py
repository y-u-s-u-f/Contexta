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
        openrouter, "synthesize", new=AsyncMock(return_value=b"ID3fakemp3")
    ) as mock_tts:
        resp = _client().post("/tts", json={"text": "Bonjour"})
    assert resp.status_code == 200
    assert resp.content == b"ID3fakemp3"
    # /audio/speech returns raw mp3 bytes; the endpoint serves audio/mpeg.
    assert resp.headers["content-type"] == "audio/mpeg"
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

async def test_transcribe_helper_calls_audio_transcriptions_and_reads_text():
    """STT uses the dedicated /audio/transcriptions endpoint: base64 input_audio
    in, clean JSON {"text": ...} out."""
    captured = {}

    class _Resp:
        def raise_for_status(self):
            pass

        def json(self):
            return {"text": "transcribed", "usage": {"seconds": 1.2}}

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
    # Dedicated transcription endpoint, not /chat/completions.
    assert captured["url"].endswith("/audio/transcriptions")
    body = captured["json"]
    assert body["model"] == "some/stt"
    assert body["language"] == "fr"
    audio = body["input_audio"]
    assert audio["format"] == "wav"
    import base64

    assert base64.b64decode(audio["data"]) == b"\x00\x01"


async def test_transcribe_helper_omits_language_when_none():
    """No language hint means auto-detection: the field is left out entirely."""
    captured = {}

    class _Resp:
        def raise_for_status(self):
            pass

        def json(self):
            return {"text": "ok"}

    class _AC:
        def __init__(self, *a, **k):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *a):
            return False

        async def post(self, url, json, headers):
            captured["json"] = json
            return _Resp()

    with patch("app.openrouter.httpx.AsyncClient", _AC):
        await openrouter.transcribe(b"\x00", "mp3", "some/stt")

    assert "language" not in captured["json"]


async def test_synthesize_helper_calls_audio_speech_and_returns_raw_bytes():
    """TTS uses the dedicated /audio/speech endpoint: input/voice/response_format
    in, a raw playable audio byte stream out (no JSON, no SSE, no WAV wrapping)."""
    captured = {}
    raw = b"ID3\x03\x00\x00\x00fake-mp3-bytes"

    class _Resp:
        content = raw

        def raise_for_status(self):
            pass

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
        out = await openrouter.synthesize("Bonjour", "some/tts", "alloy", "mp3")

    # Dedicated speech endpoint, OpenAI-Audio-Speech-shaped body.
    assert captured["url"].endswith("/audio/speech")
    body = captured["json"]
    assert body["model"] == "some/tts"
    assert body["input"] == "Bonjour"
    assert body["voice"] == "alloy"
    assert body["response_format"] == "mp3"
    # speed is only sent when provided.
    assert "speed" not in body
    # The endpoint's raw bytes are returned unchanged — directly playable.
    assert out == raw


async def test_synthesize_helper_raises_on_empty_body():
    """No audio bytes back is a real upstream failure, not silence."""

    class _Resp:
        content = b""

        def raise_for_status(self):
            pass

    class _AC:
        def __init__(self, *a, **k):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *a):
            return False

        async def post(self, url, json, headers):
            return _Resp()

    raised = False
    with patch("app.openrouter.httpx.AsyncClient", _AC):
        try:
            await openrouter.synthesize("hi", "some/tts", "alloy", "mp3")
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

    The audio produced by ``synthesize`` (/audio/speech) must be transcribable by
    the STT model (/audio/transcriptions) to essentially the *same words*. Because
    STT now uses a dedicated transcription endpoint (not conversational chat),
    the transcript is verbatim, so we assert a close normalized match — not just a
    substring. If OpenRouter is unreachable, skip rather than fail.
    """
    settings = get_settings()
    phrase = "Bonjour, comment allez-vous aujourd'hui"

    try:
        audio = await openrouter.synthesize(
            phrase, settings.model_tts, settings.tts_voice, settings.tts_format
        )
        transcript = await openrouter.transcribe(
            audio, settings.tts_format, settings.model_stt, language="fr"
        )
    except openrouter.OpenRouterError as exc:
        pytest.skip(f"OpenRouter unreachable — live audio round-trip needs egress: {exc}")

    # Real audio bytes came back from /audio/speech.
    assert len(audio) > 100, "TTS returned implausibly little audio"

    # The dedicated transcription endpoint returns the words actually spoken, not
    # a conversational reply. Assert the transcript matches the spoken phrase once
    # normalized for casing/accents/punctuation — every content word must survive.
    spoken = _normalize(phrase).split()
    heard = _normalize(transcript).split()
    assert heard, f"empty transcript: {transcript!r}"
    missing = [w for w in spoken if w not in heard]
    assert not missing, (
        f"STT was not verbatim — spoken={phrase!r} transcript={transcript!r} "
        f"missing words={missing}"
    )
    # And no conversational padding: the transcript is about the same length as
    # what was spoken (a reply like "I'm fine, thank you!" would blow this up).
    assert len(heard) <= len(spoken) + 2, (
        f"transcript too long — looks conversational, not verbatim: {transcript!r}"
    )
