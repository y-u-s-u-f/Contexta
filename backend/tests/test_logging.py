"""Backend step 7 — session logging.

Two things this locks down:
  1. Each translation emits a structured log record carrying score + status
     (rule 6: accuracy scores logged from day one), on the miss path.
  2. GET /sessions/{id} returns the FULL ordered translation history, including
     confirm_required entries (nothing is dropped for failing the gate).
"""

from __future__ import annotations

import contextlib
import logging
from unittest.mock import AsyncMock, patch

import pytest
import pytest_asyncio
from httpx import ASGITransport, AsyncClient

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


@contextlib.contextmanager
def mock_chat(mock: AsyncMock):
    """Patch `chat` in both chain modules with one shared mock; yields it."""
    with patch("app.translation.chat", new=mock), patch("app.scoring.chat", new=mock):
        yield mock


def _chain_mock(score: int = 96):
    """Mock openrouter.chat feeding A (French), B (back-EN), C (score JSON)."""
    return AsyncMock(
        side_effect=["Bonjour", "Hello", f'{{"score": {score}, "reason": "ok"}}']
    )


@pytest.mark.asyncio
async def test_translation_logs_score_and_status(repo, caplog):
    """A translation call emits a pipeline log record with its score and status."""
    session = await repo.create_session("en", "fr", None)

    with caplog.at_level(logging.INFO, logger="contexta.pipeline"):
        with mock_chat(_chain_mock(score=96)):
            await pipeline.run_translation(repo, session.id, "Hello", "refined")

    messages = [r.getMessage() for r in caplog.records if r.name == "contexta.pipeline"]
    assert any("score=96" in m and "status=ok" in m and "mode=refined" in m for m in messages)


@pytest.mark.asyncio
async def test_low_score_logs_confirm_required(repo, caplog):
    """A sub-90 score is logged with status=confirm_required (rule 7 visible in logs)."""
    session = await repo.create_session("en", "fr", None)

    with caplog.at_level(logging.INFO, logger="contexta.pipeline"):
        with mock_chat(_chain_mock(score=40)):
            await pipeline.run_translation(repo, session.id, "Hello", "direct")

    messages = [r.getMessage() for r in caplog.records if r.name == "contexta.pipeline"]
    assert any("score=40" in m and "status=confirm_required" in m for m in messages)


@pytest.mark.asyncio
async def test_get_session_returns_full_ordered_history(repo):
    """GET /sessions/{id} returns translations in order, incl. confirm_required."""
    from app.main import app

    app.state.repository = repo  # inject the in-memory repo, skip real lifespan wiring
    session = await repo.create_session("en", "fr", None)

    # First a passing translation, then a failing one — distinct texts so neither
    # is served from the cache.
    with mock_chat(_chain_mock(score=95)):
        await pipeline.run_translation(repo, session.id, "First phrase", "refined")
    with mock_chat(_chain_mock(score=30)):
        await pipeline.run_translation(repo, session.id, "Second phrase", "refined")

    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        resp = await client.get(f"/sessions/{session.id}")

    assert resp.status_code == 200
    history = resp.json()["translations"]
    assert [t["original"] for t in history] == ["First phrase", "Second phrase"]
    assert [t["status"] for t in history] == ["ok", "confirm_required"]
    # The confirm_required entry is present, not silently dropped.
    assert any(t["status"] == "confirm_required" for t in history)
