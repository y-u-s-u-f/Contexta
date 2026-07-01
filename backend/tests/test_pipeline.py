"""The A->B->C chain orchestration (pipeline.run_translation), model mocked.

Locks down the gate + persistence contract on the MISS path (cache-hit paths
are covered by test_cache.py):

  * score >= 90 -> status "ok"; score < 90 -> status "confirm_required" (RULE 7).
  * Every translation is persisted AND appended to session history, INCLUDING a
    confirm_required one (nothing is dropped for failing the gate).
  * The chain runs A, B, C in order (three model calls) on a miss.
  * An unknown session id raises KeyError (mapped to 404 at the API layer).
"""

from __future__ import annotations

import pytest

from app import pipeline

from conftest import chain_mock, mock_chat


@pytest.mark.asyncio
async def test_high_score_status_ok(repo):
    session = await repo.create_session("en", "fr", None)
    with mock_chat(chain_mock(score=96)):
        result = await pipeline.run_translation(repo, session.id, "Hello", "refined")

    assert result.score == 96
    assert result.status == "ok"
    assert result.cache_hit is False
    assert result.mode == "refined"
    assert result.translation == "Bonjour"
    assert result.back_translation == "Hello"


@pytest.mark.asyncio
async def test_low_score_status_confirm_required(repo):
    session = await repo.create_session("en", "fr", None)
    with mock_chat(chain_mock(score=40)):
        result = await pipeline.run_translation(repo, session.id, "Hello", "direct")

    assert result.score == 40
    assert result.status == "confirm_required"


@pytest.mark.asyncio
async def test_boundary_90_is_ok(repo):
    """Exactly 90 passes (>= threshold); 89 does not."""
    session = await repo.create_session("en", "fr", None)
    with mock_chat(chain_mock(score=90)):
        at = await pipeline.run_translation(repo, session.id, "Hello", "refined")
    assert at.status == "ok"

    with mock_chat(chain_mock(score=89)):
        below = await pipeline.run_translation(repo, session.id, "Different phrase", "refined")
    assert below.status == "confirm_required"


@pytest.mark.asyncio
async def test_runs_chain_in_order_three_calls(repo):
    session = await repo.create_session("en", "fr", None)
    chat = chain_mock(score=95, french="Bonjour le monde", back="Hello world")
    with mock_chat(chat):
        await pipeline.run_translation(repo, session.id, "Hello world", "refined")

    assert chat.call_count == 3  # A (translate), B (back_translate), C (score)


@pytest.mark.asyncio
async def test_translation_is_persisted(repo):
    session = await repo.create_session("en", "fr", None)
    with mock_chat(chain_mock(score=96)):
        await pipeline.run_translation(repo, session.id, "Hello", "refined")

    rows = await repo.list_translations(session.id)
    assert len(rows) == 1
    row = rows[0]
    assert row.original == "Hello"
    assert row.translation == "Bonjour"
    assert row.back_translation == "Hello"
    assert row.score == 96
    assert row.reason == "ok"  # reason persisted even at >=90 (score log)
    assert row.status == "ok"
    assert row.mode == "refined"


@pytest.mark.asyncio
async def test_confirm_required_is_persisted_and_in_history(repo):
    """A sub-90 translation is NOT dropped: it is saved and appended to history."""
    session = await repo.create_session("en", "fr", None)
    with mock_chat(chain_mock(score=30)):
        await pipeline.run_translation(repo, session.id, "Risky phrase", "refined")

    rows = await repo.list_translations(session.id)
    assert len(rows) == 1
    assert rows[0].status == "confirm_required"

    # And it is part of the session history the next translation would see.
    refreshed = await repo.get_session(session.id)
    assert [t.original for t in refreshed.translations] == ["Risky phrase"]


@pytest.mark.asyncio
async def test_history_accumulates_across_turns(repo):
    session = await repo.create_session("en", "fr", None)
    with mock_chat(chain_mock(score=95)):
        await pipeline.run_translation(repo, session.id, "First", "refined")
    with mock_chat(chain_mock(score=30)):
        await pipeline.run_translation(repo, session.id, "Second", "refined")

    rows = await repo.list_translations(session.id)
    assert [r.original for r in rows] == ["First", "Second"]
    assert [r.status for r in rows] == ["ok", "confirm_required"]


@pytest.mark.asyncio
async def test_unknown_session_raises_keyerror(repo):
    with pytest.raises(KeyError):
        await pipeline.run_translation(repo, 9999, "Hello", "refined")
