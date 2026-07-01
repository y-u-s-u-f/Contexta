"""Persistence interface + async SQLite implementation.

The rest of the app depends on the `Repository` abstraction, not on SQLAlchemy.
Swapping to Postgres is a `DATABASE_URL` change plus a new implementation — no
caller changes.
"""

from __future__ import annotations

from abc import ABC, abstractmethod
from typing import Any

from sqlalchemy.ext.asyncio import AsyncEngine, AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.orm import selectinload

from sqlalchemy import select

from .config import get_settings
from .models import Base, Session, Translation


class Repository(ABC):
    """What the app needs from persistence — nothing SQL-specific leaks out."""

    @abstractmethod
    async def create_session(self, source_lang: str, target_lang: str, specialty: str | None) -> Session: ...

    @abstractmethod
    async def get_session(self, session_id: int) -> Session | None: ...

    @abstractmethod
    async def add_translation(self, **fields: Any) -> Translation: ...

    @abstractmethod
    async def list_translations(self, session_id: int) -> list[Translation]: ...


class SqlAlchemyRepository(Repository):
    def __init__(self, session_factory: async_sessionmaker[AsyncSession]):
        self._session_factory = session_factory

    async def create_session(self, source_lang: str, target_lang: str, specialty: str | None) -> Session:
        async with self._session_factory() as db:
            session = Session(source_lang=source_lang, target_lang=target_lang, specialty=specialty)
            db.add(session)
            await db.commit()
            await db.refresh(session)
            return session

    async def get_session(self, session_id: int) -> Session | None:
        async with self._session_factory() as db:
            result = await db.execute(
                select(Session)
                .where(Session.id == session_id)
                .options(selectinload(Session.translations))
            )
            return result.scalar_one_or_none()

    async def add_translation(self, **fields: Any) -> Translation:
        async with self._session_factory() as db:
            translation = Translation(**fields)
            db.add(translation)
            await db.commit()
            await db.refresh(translation)
            return translation

    async def list_translations(self, session_id: int) -> list[Translation]:
        async with self._session_factory() as db:
            result = await db.execute(
                select(Translation)
                .where(Translation.session_id == session_id)
                .order_by(Translation.id)
            )
            return list(result.scalars().all())


def create_engine(database_url: str | None = None) -> AsyncEngine:
    url = database_url or get_settings().database_url
    return create_async_engine(url, future=True)


def create_session_factory(engine: AsyncEngine) -> async_sessionmaker[AsyncSession]:
    return async_sessionmaker(engine, expire_on_commit=False)


async def init_db(engine: AsyncEngine) -> None:
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
