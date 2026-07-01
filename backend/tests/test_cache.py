"""Caching layer (backend step 6): miss->hit roundtrip, hit skips the model,
verified entries pass the gate, specialty scoping, and cache-hit history append.
"""

from __future__ import annotations

import contextlib
import logging
from unittest.mock import AsyncMock, patch

import pytest
import pytest_asyncio

from app import cache, pipeline
from app.repository import (
    SqlAlchemyRepository,
    create_engine,
    create_session_factory,
    init_db,
)


@pytest_asyncio.fixture
async def repo():
    """Fresh in-memory async SQLite repository per test."""
    engine = create_engine("sqlite+aiosqlite:///:memory:")
    await init_db(engine)
    repository = SqlAlchemyRepository(create_session_factory(engine))
    yield repository
    await engine.dispose()


# translation.py and scoring.py each bind `chat` by name at import, so the chain
# is mocked at both use sites (matching test_terminology.py's patch target).
@contextlib.contextmanager
def mock_chat(mock: AsyncMock):
    """Patch `chat` in both chain modules with one shared mock; yields it."""
    with patch("app.translation.chat", new=mock), patch("app.scoring.chat", new=mock):
        yield mock


def _chain_mock():
    """Mock openrouter.chat feeding A (French), B (back-EN), C (score JSON)."""
    return AsyncMock(side_effect=["Bonjour", "Hello", '{"score": 96, "reason": "ok"}'])


@pytest.mark.asyncio
async def test_miss_then_hit_roundtrip(repo):
    session = await repo.create_session("en", "fr", None)

    with mock_chat(_chain_mock()) as first:
        r1 = await pipeline.run_translation(repo, session.id, "Hello", "refined")
    assert r1.cache_hit is False
    assert first.call_count == 3  # A, B, C all ran on the miss

    with mock_chat(AsyncMock()) as second:
        r2 = await pipeline.run_translation(repo, session.id, "Hello", "refined")
    assert r2.cache_hit is True
    second.assert_not_called()  # no model call on the hit

    # Same stored translation + score returned from cache.
    assert r2.translation == r1.translation == "Bonjour"
    assert r2.score == r1.score == 96
    assert r2.status == "ok"


@pytest.mark.asyncio
async def test_hit_does_not_call_model(repo):
    session = await repo.create_session("en", "fr", None)
    # Pre-seed the exact key so the very first request is a hit.
    await cache.store(
        repo,
        specialty=None,
        source_lang="en",
        target_lang="fr",
        mode="refined",
        original="Where does it hurt?",
        translation="Ou avez-vous mal ?",
        back_translation="Where does it hurt?",
        score=100,
        reason="seeded",
        status="ok",
        verified=True,
    )

    with mock_chat(AsyncMock()) as chat_mock:
        result = await pipeline.run_translation(repo, session.id, "Where does it hurt?", "refined")

    chat_mock.assert_not_called()
    assert result.cache_hit is True
    assert result.translation == "Ou avez-vous mal ?"


@pytest.mark.asyncio
async def test_verified_entry_passes_gate_despite_low_score(repo):
    """A blessed (verified) entry passes even if its stored score is < 90."""
    session = await repo.create_session("en", "fr", None)
    await cache.store(
        repo,
        specialty=None,
        source_lang="en",
        target_lang="fr",
        mode="refined",
        original="Any allergies?",
        translation="Avez-vous des allergies ?",
        back_translation="Do you have allergies?",
        score=42,  # deliberately low
        reason="human-blessed regardless of model score",
        status="confirm_required",  # stale status
        verified=True,
    )

    with mock_chat(AsyncMock()) as chat_mock:
        result = await pipeline.run_translation(repo, session.id, "Any allergies?", "refined")

    chat_mock.assert_not_called()
    assert result.cache_hit is True
    assert result.status == "ok"  # verified -> passes the gate (rule 7)


@pytest.mark.asyncio
async def test_unverified_low_score_hit_still_gates(repo):
    """A cached low-score, unverified entry keeps confirm_required on the hit path."""
    session = await repo.create_session("en", "fr", None)
    await cache.store(
        repo,
        specialty=None,
        source_lang="en",
        target_lang="fr",
        mode="refined",
        original="tricky phrase",
        translation="phrase difficile",
        back_translation="difficult phrase",
        score=55,
        reason="meaning drifted",
        status="confirm_required",
        verified=False,
    )

    with mock_chat(AsyncMock()) as chat_mock:
        result = await pipeline.run_translation(repo, session.id, "tricky phrase", "refined")

    chat_mock.assert_not_called()
    assert result.cache_hit is True
    assert result.status == "confirm_required"  # gate holds on cache hits (rule 7)


@pytest.mark.asyncio
async def test_different_specialty_does_not_collide(repo):
    """Same text under a different specialty is a miss, not a cross-specialty hit."""
    cardio = await repo.create_session("en", "fr", "cardiology")
    with mock_chat(_chain_mock()):
        await pipeline.run_translation(repo, cardio.id, "Hello", "refined")

    # A NULL-specialty session must NOT hit the cardiology entry.
    general = await repo.create_session("en", "fr", None)
    with mock_chat(_chain_mock()) as chat_mock:
        result = await pipeline.run_translation(repo, general.id, "Hello", "refined")

    assert result.cache_hit is False
    assert chat_mock.call_count == 3  # ran the full chain — no collision


@pytest.mark.asyncio
async def test_different_mode_does_not_collide(repo):
    """Direct and Refined share text but not a cache slot."""
    session = await repo.create_session("en", "fr", None)
    with mock_chat(_chain_mock()):
        await pipeline.run_translation(repo, session.id, "Hello", "direct")

    with mock_chat(_chain_mock()) as chat_mock:
        result = await pipeline.run_translation(repo, session.id, "Hello", "refined")

    assert result.cache_hit is False
    assert chat_mock.call_count == 3


@pytest.mark.asyncio
async def test_cache_hit_appended_to_session_history(repo):
    session = await repo.create_session("en", "fr", None)
    with mock_chat(_chain_mock()):
        await pipeline.run_translation(repo, session.id, "Hello", "refined")  # miss

    with mock_chat(AsyncMock()):
        await pipeline.run_translation(repo, session.id, "Hello", "refined")  # hit

    rows = await repo.list_translations(session.id)
    assert len(rows) == 2  # both the miss and the hit are recorded
    assert all(r.translation == "Bonjour" for r in rows)


@pytest.mark.asyncio
async def test_lookup_logs_hit_and_miss(repo, caplog):
    session = await repo.create_session("en", "fr", None)
    with caplog.at_level(logging.INFO, logger="contexta.cache"):
        with mock_chat(_chain_mock()):
            await pipeline.run_translation(repo, session.id, "Hello", "refined")  # miss logged
        with mock_chat(AsyncMock()):
            await pipeline.run_translation(repo, session.id, "Hello", "refined")  # hit logged

    messages = [r.getMessage() for r in caplog.records]
    assert any("cache_miss" in m for m in messages)
    assert any("cache_hit" in m for m in messages)


@pytest.mark.asyncio
async def test_seed_populates_phrase_bank_verified(repo):
    await cache.seed(repo)
    entry = await repo.cache_lookup(None, "en", "fr", "refined", "Any allergies?")
    assert entry is not None
    assert entry.verified is True
    assert entry.status == "ok"
    assert entry.translation == "Avez-vous des allergies ?"


@pytest.mark.asyncio
async def test_seed_is_idempotent(repo):
    await cache.seed(repo)
    await cache.seed(repo)  # second run must not raise on the unique key
    entry = await repo.cache_lookup(None, "en", "fr", "direct", "chest pain")
    assert entry is not None
    assert entry.verified is True
