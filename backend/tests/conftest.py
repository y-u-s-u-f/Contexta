"""Shared test fixtures (required by the spec).

Three things every test needs, in one place:

  * ``repo`` — a fresh in-memory async SQLite ``SqlAlchemyRepository`` per test.
    Matches the inline ``repo`` fixtures already written in test_cache.py /
    test_logging.py exactly, so those keep working whether they use their own
    copy or this one.
  * ``client`` — an httpx ``AsyncClient`` over ``ASGITransport``, wired to a
    FRESH FastAPI app whose ``app.state.repository`` is the test ``repo``. No
    real lifespan, no network, no on-disk DB.
  * ``mock_chat`` — a context manager that patches ``openrouter.chat`` at BOTH
    of its bind sites (translation.py and scoring.py import ``chat`` by name),
    so no test hits the network by default. ``chain_mock`` builds the standard
    A(French) -> B(back-EN) -> C(score JSON) side-effect sequence.

Nothing here talks to OpenRouter. The one place that deliberately may — the live
scoring-fixture integration test — guards itself with skipif on the API key.
"""

from __future__ import annotations

import contextlib
from unittest.mock import AsyncMock, patch

import pytest
import pytest_asyncio
from fastapi import FastAPI
from httpx import ASGITransport, AsyncClient

from app.api import router
from app.repository import (
    SqlAlchemyRepository,
    create_engine,
    create_session_factory,
    init_db,
)


@pytest_asyncio.fixture
async def repo():
    """Fresh in-memory async SQLite repository per test (isolated, no disk)."""
    engine = create_engine("sqlite+aiosqlite:///:memory:")
    await init_db(engine)
    repository = SqlAlchemyRepository(create_session_factory(engine))
    yield repository
    await engine.dispose()


@pytest_asyncio.fixture
async def client(repo):
    """httpx AsyncClient over ASGITransport, on a fresh app with the TEST repo.

    A brand-new FastAPI app (not app.main.app) so tests never share state and
    the real lifespan/DB/seed never run. The test repo is stashed on app.state,
    which is exactly where ``get_repository`` reads it from.
    """
    app = FastAPI()
    app.include_router(router)
    app.state.repository = repo
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as ac:
        yield ac


@contextlib.contextmanager
def mock_chat(mock: AsyncMock):
    """Patch ``chat`` in both chain modules with one shared mock; yields it.

    translation.py and scoring.py each did ``from .openrouter import chat``, so
    the name is bound in both modules and both must be patched to fully stub the
    A->B->C chain (same target set the inline fixtures use).
    """
    with patch("app.translation.chat", new=mock), patch("app.scoring.chat", new=mock):
        yield mock


def chain_mock(score: int = 96, *, french: str = "Bonjour", back: str = "Hello") -> AsyncMock:
    """Standard chain mock: A returns ``french``, B returns ``back``, C returns
    a score-JSON string with ``score``. Feeds one full run_translation call."""
    return AsyncMock(side_effect=[french, back, f'{{"score": {score}, "reason": "ok"}}'])


@pytest.fixture
def make_chain_mock():
    """Fixture wrapper around ``chain_mock`` for tests that prefer injection."""
    return chain_mock
