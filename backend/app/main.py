"""FastAPI app: build persistence on startup, mount the router.

The repository is created once and stashed on `app.state` so endpoints depend on
the abstraction, not on engine/session wiring.
"""

from __future__ import annotations

from contextlib import asynccontextmanager

from fastapi import FastAPI

from . import cache
from .api import router
from .logging_config import configure_logging
from .repository import SqlAlchemyRepository, create_engine, create_session_factory, init_db


@asynccontextmanager
async def lifespan(app: FastAPI):
    configure_logging()
    engine = create_engine()
    await init_db(engine)
    app.state.engine = engine
    repository = SqlAlchemyRepository(create_session_factory(engine))
    await cache.seed(repository)
    app.state.repository = repository
    yield
    await engine.dispose()


app = FastAPI(title="Contexta Health — Translation Core", lifespan=lifespan)
app.include_router(router)


@app.get("/health")
async def health() -> dict:
    return {"status": "ok"}
