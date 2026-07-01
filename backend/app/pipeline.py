"""The single place the A -> B -> C chain is sequenced.

Flow for POST /sessions/{id}/translate:
  1. Model A  — translate EN->FR with session history as context.
  2. Model B  — isolated back-translation FR->EN (no original, no history).
  3. Model C  — score original EN vs back-translated EN (meaning over wording).
  4. Gate     — status "ok" if score >= 90 else "confirm_required".
  5. Persist  — always append the row to session history, incl. confirm_required.
  6. Return   — the API contract.

Every dependency (translate/back_translate/score/repository) is injected or
imported as a module function, so the whole chain is unit-testable with
`openrouter.chat` mocked.
"""

from __future__ import annotations

from dataclasses import dataclass

from . import scoring, translation
from .config import get_settings
from .repository import Repository

PASS_THRESHOLD = 90


@dataclass
class TranslationResult:
    original: str
    translation: str
    back_translation: str
    score: int
    reason: str
    mode: str
    status: str

    def to_dict(self) -> dict:
        return {
            "original": self.original,
            "translation": self.translation,
            "back_translation": self.back_translation,
            "score": self.score,
            "reason": self.reason,
            "mode": self.mode,
            "status": self.status,
        }


def _history_for(prior_translations: list) -> list[dict]:
    """Prior turns as EN->FR pairs for Model A context. All turns are included,
    including confirm_required ones — we keep the full record (spec decision)."""
    return [{"original": t.original, "translation": t.translation} for t in prior_translations]


async def run_translation(
    repo: Repository,
    session_id: int,
    text: str,
    mode: str,
) -> TranslationResult:
    settings = get_settings()

    session = await repo.get_session(session_id)
    if session is None:
        raise KeyError(session_id)

    history = _history_for(session.translations)

    # Model A — context-aware EN -> FR.
    french = await translation.translate(text, mode, history, model=settings.model_translate)

    # Model B — clean isolated FR -> EN. Passed only the French; no original, no history.
    back = await scoring.back_translate(french, model=settings.model_backtranslate)

    # Model C — meaning-weighted comparison.
    graded = await scoring.score(text, back, model=settings.model_score)

    status = "ok" if graded["score"] >= PASS_THRESHOLD else "confirm_required"

    # Persist — the translations row IS the score log; reason saved even at >=90.
    await repo.add_translation(
        session_id=session_id,
        mode=mode,
        original=text,
        translation=french,
        back_translation=back,
        score=graded["score"],
        reason=graded["reason"],
        status=status,
    )

    return TranslationResult(
        original=text,
        translation=french,
        back_translation=back,
        score=graded["score"],
        reason=graded["reason"],
        mode=mode,
        status=status,
    )
