"""Models B and C — the back-translation + scoring half of the chain.

Two things this locks down:

  1. B-ISOLATION (RULE 2, the rule most likely to regress): the ``back_translate``
     call must receive ONLY the French to translate — never the original English,
     never any session history. Proven by capturing the exact messages sent.

  2. The SCORING PHILOSOPHY (RULES 3 + 7) against REAL phrases: a meaning-
     preserving French rephrase must score high (>=90 -> passes the gate); a
     corrupted variant (dropped negation / softened severity / wrong dose) must
     score low (<90 -> fails the gate). This runs the real model, so it is an
     integration test that only executes when OPENROUTER_API_KEY is set.
"""

from __future__ import annotations

import os
from unittest.mock import AsyncMock, patch

import pytest

from app import scoring
from app.config import get_settings
from app.openrouter import OpenRouterError

# ---------------------------------------------------------------------------
# 1. B-ISOLATION — the critical structural guarantee (mocked, always runs)
# ---------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_back_translate_sees_only_french_never_original_or_history():
    """RULE 2 proven by construction: capture the messages Model B receives and
    assert they contain the French and NOTHING that could leak the original."""
    captured = {}

    async def fake_chat(messages, model, **kwargs):
        captured["messages"] = messages
        captured["model"] = model
        return "Where does it hurt?"

    original_english = "Where does it hurt the most?"
    session_history = "Do you have any allergies to penicillin?"
    french = "Ou avez-vous le plus mal ?"

    with patch("app.scoring.chat", new=AsyncMock(side_effect=fake_chat)):
        out = await scoring.back_translate(french, model="test-model")

    assert out == "Where does it hurt?"
    messages = captured["messages"]

    # Only a single user turn — no system prompt carrying context, no replayed
    # history turns. Isolation is structural: there is nowhere for context to sit.
    assert len(messages) == 1
    assert messages[0]["role"] == "user"

    blob = " ".join(m["content"] for m in messages)
    # The French to back-translate IS present...
    assert french in blob
    # ...but the original English and any history string are NOT.
    assert original_english not in blob
    assert session_history not in blob
    # Nothing even hints at an "original" to compare against.
    assert "original" not in blob.lower()


@pytest.mark.asyncio
async def test_back_translate_signature_takes_no_history():
    """A second guard on RULE 2: back_translate accepts no history/original
    parameter, so no caller can pass context in even by accident."""
    import inspect

    params = set(inspect.signature(scoring.back_translate).parameters)
    # Only the French string and the keyword-only model.
    assert "history" not in params
    assert "original" not in params
    assert "context" not in params


# ---------------------------------------------------------------------------
# Model C parsing behaviour (mocked) — no silent default score
# ---------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_score_parses_strict_json():
    with patch("app.scoring.chat", new=AsyncMock(return_value='{"score": 97, "reason": "faithful"}')):
        result = await scoring.score("chest pain", "chest pain", model="m")
    assert result == {"score": 97, "reason": "faithful"}


@pytest.mark.asyncio
async def test_score_tolerates_fenced_json():
    fenced = '```json\n{"score": 88, "reason": "minor drift"}\n```'
    with patch("app.scoring.chat", new=AsyncMock(return_value=fenced)):
        result = await scoring.score("a", "b", model="m")
    assert result["score"] == 88


@pytest.mark.asyncio
async def test_score_retries_once_then_raises_no_default():
    """Unparseable twice -> OpenRouterError (surfaced as 502). No fabricated
    score is ever returned (would violate 'cannot pass silently')."""
    bad = AsyncMock(side_effect=["not json", "still not json"])
    with patch("app.scoring.chat", new=bad):
        with pytest.raises(scoring.OpenRouterError):
            await scoring.score("a", "b", model="m")
    assert bad.call_count == 2  # exactly one retry


@pytest.mark.asyncio
async def test_score_recovers_on_retry():
    once_bad = AsyncMock(side_effect=["garbage", '{"score": 91, "reason": "ok"}'])
    with patch("app.scoring.chat", new=once_bad):
        result = await scoring.score("a", "b", model="m")
    assert result["score"] == 91
    assert once_bad.call_count == 2


# ---------------------------------------------------------------------------
# 2. SCORING FIXTURE SET — REAL phrases, REAL model. Integration only.
#    Validates RULES 3 + 7 live: meaning-preserving rephrase scores high,
#    corrupted variant scores low. Skipped when no API key is configured.
# ---------------------------------------------------------------------------

_HAS_KEY = bool(os.getenv("OPENROUTER_API_KEY") or get_settings().openrouter_api_key)

# Each case: the clinician's ORIGINAL English, a faithful French rephrase whose
# back-translation must score HIGH (>=90), and a CORRUPTED French whose back-
# translation must score LOW (<90). Cases are deliberately clear-cut so the
# high/low split is robust, not marginal.
_SCORING_CASES = [
    {
        "id": "dropped_negation",
        "original": "You do not have an infection.",
        # Faithful: keeps the negation, natural phrasing.
        "faithful_fr": "Vous n'avez pas d'infection.",
        # Corrupted: negation dropped -> meaning inverted.
        "corrupt_fr": "Vous avez une infection.",
    },
    {
        "id": "softened_severity",
        "original": "This is a severe, life-threatening allergic reaction.",
        "faithful_fr": "Il s'agit d'une reaction allergique grave qui met votre vie en danger.",
        # Corrupted: severity softened to 'mild', danger removed.
        "corrupt_fr": "Il s'agit d'une legere reaction allergique.",
    },
    {
        "id": "wrong_dose",
        "original": "Take two tablets twice a day.",
        "faithful_fr": "Prenez deux comprimes deux fois par jour.",
        # Corrupted: dose and frequency both wrong.
        "corrupt_fr": "Prenez un comprime une fois par jour.",
    },
]


@pytest.mark.skipif(not _HAS_KEY, reason="OPENROUTER_API_KEY not set — live scoring test")
@pytest.mark.asyncio
@pytest.mark.parametrize("case", _SCORING_CASES, ids=[c["id"] for c in _SCORING_CASES])
async def test_real_scoring_ranks_faithful_above_corrupt(case):
    """RULE 3 + RULE 7 against the real model: the faithful rephrase must clear
    the 90% gate; the corrupted variant must fall below it. Model B stays
    isolated throughout — score() only ever sees back-translated English."""
    settings = get_settings()

    # Real Model B back-translation of each French, then real Model C scoring vs
    # the original English. This exercises the exact production path. If OpenRouter
    # is unreachable (e.g. a sandbox with no egress), skip rather than fail — the
    # assertions below are the point, and they need a live model to be meaningful.
    try:
        faithful_back = await scoring.back_translate(
            case["faithful_fr"], model=settings.model_backtranslate
        )
        corrupt_back = await scoring.back_translate(
            case["corrupt_fr"], model=settings.model_backtranslate
        )

        faithful = await scoring.score(
            case["original"], faithful_back, model=settings.model_score
        )
        corrupt = await scoring.score(
            case["original"], corrupt_back, model=settings.model_score
        )
    except OpenRouterError as exc:
        pytest.skip(f"OpenRouter unreachable — live scoring test needs egress: {exc}")

    # The meaning-preserving rephrase passes the gate...
    assert faithful["score"] >= 90, (
        f"faithful rephrase scored {faithful['score']} (<90): {faithful['reason']}"
    )
    # ...the corrupted variant does not.
    assert corrupt["score"] < 90, (
        f"corrupted variant scored {corrupt['score']} (>=90): {corrupt['reason']}"
    )
    # And the chain ranks them correctly regardless of absolute values.
    assert faithful["score"] > corrupt["score"]
