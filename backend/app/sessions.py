"""Session lifecycle + history assembly.

Thin domain layer over the repository: create a session, fetch it with its
translation history. Kept separate from `api.py` so endpoints stay wiring-only.
"""

from __future__ import annotations

from .models import Session
from .repository import Repository


async def create_session(
    repo: Repository,
    *,
    source_lang: str = "en",
    target_lang: str = "fr",
    specialty: str | None = None,
) -> Session:
    return await repo.create_session(source_lang, target_lang, specialty)


async def get_session(repo: Repository, session_id: int) -> Session | None:
    return await repo.get_session(session_id)


def session_to_dict(session: Session) -> dict:
    return {
        "id": session.id,
        "source_lang": session.source_lang,
        "target_lang": session.target_lang,
        "specialty": session.specialty,
        "created_at": session.created_at.isoformat() if session.created_at else None,
        "translations": [_translation_to_dict(t) for t in session.translations],
    }


def _translation_to_dict(t) -> dict:
    return {
        "id": t.id,
        "mode": t.mode,
        "original": t.original,
        "translation": t.translation,
        "back_translation": t.back_translation,
        "score": t.score,
        "reason": t.reason,
        "status": t.status,
        "created_at": t.created_at.isoformat() if t.created_at else None,
    }
