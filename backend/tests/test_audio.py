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
        openrouter, "synthesize", new=AsyncMock(return_value=b"ID3fakeaudio")
    ) as mock_tts:
        resp = _client().post("/tts", json={"text": "Bonjour"})
    assert resp.status_code == 200
    assert resp.content == b"ID3fakeaudio"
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

async def test_transcribe_helper_parses_text_and_sends_base64():
    captured = {}

    class _Resp:
        def raise_for_status(self):
            pass

        def json(self):
            return {"text": "transcribed"}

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
    assert captured["url"].endswith("/audio/transcriptions")
    # base64 of the raw bytes, format + language carried through.
    assert captured["json"]["input_audio"]["format"] == "wav"
    assert captured["json"]["language"] == "fr"
    import base64

    assert base64.b64decode(captured["json"]["input_audio"]["data"]) == b"\x00\x01"


async def test_synthesize_helper_returns_content_bytes():
    class _Resp:
        content = b"audiobytes"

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

    with patch("app.openrouter.httpx.AsyncClient", _AC):
        out = await openrouter.synthesize("hi", "some/tts", "alloy", "mp3")
    assert out == b"audiobytes"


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
