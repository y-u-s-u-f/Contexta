"""HTTP endpoints — wiring only, no business logic.

    POST /sessions                 -> create a session
    GET  /sessions/{id}            -> session + its translation history
    POST /sessions/{id}/translate  -> run the A->B->C chain, return scored contract
"""

from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, field_validator

from . import pipeline, sessions
from .openrouter import OpenRouterError
from .repository import Repository
from .translation import MODES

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
