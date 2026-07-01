"""HTTP endpoints — wiring only, no business logic.

    POST /sessions                 -> create a session
    GET  /sessions/{id}            -> session + its translation history
    POST /sessions/{id}/translate  -> run the A->B->C chain, return scored contract
    POST /stt                      -> transcribe an uploaded audio clip (no translate)
    POST /tts                      -> synthesize speech, stream raw audio bytes
"""

from __future__ import annotations

from fastapi import APIRouter, Depends, File, Form, HTTPException, Request, UploadFile
from fastapi.responses import Response
from pydantic import BaseModel, field_validator

from . import openrouter, pipeline, sessions
from .config import get_settings
from .openrouter import OpenRouterError
from .repository import Repository
from .translation import MODES

# Audio formats OpenRouter's /audio/transcriptions accepts; used to derive
# `format` from the uploaded filename.
_AUDIO_FORMATS = {"wav", "mp3", "m4a", "webm", "flac", "ogg", "aac"}

# Media type served for each TTS output format the /audio/speech endpoint emits.
_TTS_MEDIA_TYPES = {"mp3": "audio/mpeg", "pcm": "audio/pcm"}

router = APIRouter()


def get_repository(request: Request) -> Repository:
    return request.app.state.repository


class CreateSessionRequest(BaseModel):
    source_lang: str = "en"
    target_lang: str = "fr"
    specialty: str | None = None


class TranslateRequest(BaseModel):
    text: str
    mode: str = "refined"

    @field_validator("text")
    @classmethod
    def _text_not_blank(cls, v: str) -> str:
        if not v or not v.strip():
            raise ValueError("text must not be empty")
        return v

    @field_validator("mode")
    @classmethod
    def _mode_known(cls, v: str) -> str:
        if v not in MODES:
            raise ValueError(f"mode must be one of {MODES}")
        return v


@router.post("/sessions", status_code=201)
async def create_session(body: CreateSessionRequest, repo: Repository = Depends(get_repository)) -> dict:
    session = await sessions.create_session(
        repo,
        source_lang=body.source_lang,
        target_lang=body.target_lang,
        specialty=body.specialty,
    )
    return sessions.session_to_dict(session)


@router.get("/sessions/{session_id}")
async def get_session(session_id: int, repo: Repository = Depends(get_repository)) -> dict:
    session = await sessions.get_session(repo, session_id)
    if session is None:
        raise HTTPException(status_code=404, detail="session not found")
    return sessions.session_to_dict(session)


@router.post("/sessions/{session_id}/translate")
async def translate(
    session_id: int,
    body: TranslateRequest,
    repo: Repository = Depends(get_repository),
) -> dict:
    try:
        result = await pipeline.run_translation(repo, session_id, body.text, body.mode)
    except KeyError:
        raise HTTPException(status_code=404, detail="session not found")
    except OpenRouterError as exc:
        raise HTTPException(status_code=502, detail=f"translation upstream failed: {exc}")
    return result.to_dict()


@router.post("/stt")
async def transcribe(
    file: UploadFile = File(...),
    language: str | None = Form(default=None),
) -> dict:
    """Transcribe one push-to-talk clip. STT is separable (RULE 5): this returns
    the raw transcript and never touches the translation pipeline.
    """
    ext = (file.filename or "").rsplit(".", 1)[-1].lower()
    if ext not in _AUDIO_FORMATS:
        raise HTTPException(status_code=422, detail=f"unsupported audio format: {ext or 'unknown'}")
    audio = await file.read()
    if not audio:
        raise HTTPException(status_code=422, detail="empty audio file")

    settings = get_settings()
    try:
        text = await openrouter.transcribe(
            audio, ext, settings.model_stt, language=language
        )
    except OpenRouterError as exc:
        raise HTTPException(status_code=502, detail=f"stt upstream failed: {exc}")
    return {"text": text}


class SpeakRequest(BaseModel):
    text: str
    voice: str | None = None

    @field_validator("text")
    @classmethod
    def _text_not_blank(cls, v: str) -> str:
        if not v or not v.strip():
            raise ValueError("text must not be empty")
        return v


@router.post("/tts")
async def synthesize(body: SpeakRequest) -> Response:
    """Synthesize speech and return the raw audio bytes (not JSON), so the
    frontend can point an <audio> element straight at the response.

    OpenRouter's /audio/speech returns a directly playable byte stream; the
    served media type follows the configured output format (mp3 -> audio/mpeg).
    """
    settings = get_settings()
    voice = body.voice or settings.tts_voice
    fmt = settings.tts_format
    media_type = _TTS_MEDIA_TYPES.get(fmt, "application/octet-stream")
    try:
        audio = await openrouter.synthesize(
            body.text, settings.model_tts, voice, fmt
        )
    except OpenRouterError as exc:
        raise HTTPException(status_code=502, detail=f"tts upstream failed: {exc}")
    return Response(content=audio, media_type=media_type)
