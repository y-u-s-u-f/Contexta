"""The back-translation + scoring half of the chain (Models B and C).

Rule #2 (non-negotiable): Model B is a CLEAN, ISOLATED call. It sees ONLY the
French string — no original English, no session history, no system context. This
is enforced by construction here: `back_translate` builds its own message list
from scratch and takes no history parameter, so there is no code path by which
the original could leak in. If it could see the original, the score would be
circular and meaningless.

Rule #3: Model C weights MEANING over WORDING. Rephrasing and synonyms score
high; only dropped meaning, wrong medical term, or altered severity/negation/
dosage score low.
"""

from __future__ import annotations

import json

from .openrouter import OpenRouterError, chat

# Deliberately minimal and self-contained: no system role, no context, no
# mention of an "original." Model B only knows it is translating French -> English.
_BACKTRANSLATE_INSTRUCTION = (
    "Translate the following French text to English. Output only the English "
    "translation, with no quotes or commentary.\n\n"
)

_SCORE_SYSTEM = (
    "You are a bilingual medical translation grader. You are given an ORIGINAL "
    "English clinical phrase and a BACK-TRANSLATION into English of its French "
    "translation. Score how well clinical MEANING was preserved, from 0 to 100.\n"
    "Weight meaning, not wording. Rephrasing, synonyms, and different sentence "
    "structure that preserve meaning must score high (95-100). Only lower the "
    "score for real errors: dropped or added meaning, a wrong medical term, or "
    "altered severity, negation, frequency, or dosage. Such errors are serious "
    "and must score low (below 90).\n"
    'Respond with STRICT JSON only: {"score": <int 0-100>, "reason": "<short '
    'explanation>"}. No other text.'
)


async def back_translate(french: str, *, model: str) -> str:
    """Model B — isolated French -> English. Takes no original, no history."""
    messages = [{"role": "user", "content": _BACKTRANSLATE_INSTRUCTION + french}]
    english = await chat(messages, model=model)
    return english.strip()


def _parse_score(raw: str) -> dict:
    """Extract {score, reason} from Model C output; raise on anything unusable."""
    text = raw.strip()
    # Tolerate a fenced ```json block but nothing looser — no fabricated defaults.
    if text.startswith("```"):
        text = text.split("```", 2)[1]
        if text.startswith("json"):
            text = text[len("json"):]
        text = text.strip()
    data = json.loads(text)
    score = int(data["score"])
    if not 0 <= score <= 100:
        raise ValueError(f"score out of range: {score}")
    reason = str(data["reason"])
    return {"score": score, "reason": reason}


async def score(original: str, back_translation: str, *, model: str) -> dict:
    """Model C — compare original EN vs back-translated EN. One retry on bad JSON.

    No silent default score: if the model can't produce parseable JSON twice, we
    raise, which the API surfaces as a 502. A fabricated score would violate
    "a translation cannot pass silently."
    """
    user = f"ORIGINAL:\n{original}\n\nBACK-TRANSLATION:\n{back_translation}"
    messages = [
        {"role": "system", "content": _SCORE_SYSTEM},
        {"role": "user", "content": user},
    ]

    last_error: Exception | None = None
    for _ in range(2):
        raw = await chat(messages, model=model)
        try:
            return _parse_score(raw)
        except (json.JSONDecodeError, KeyError, ValueError, TypeError) as exc:
            last_error = exc
    raise OpenRouterError(f"Model C returned unparseable score JSON: {last_error}")
