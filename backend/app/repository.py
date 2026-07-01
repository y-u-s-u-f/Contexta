"""Persistence interface + async SQLite implementation.

The rest of the app depends on the `Repository` abstraction, not on SQLAlchemy.
Swapping to Postgres is a `DATABASE_URL` change plus a new implementation — no
caller changes.
"""

from __future__ import annotations

from abc import ABC, abstractmethod
from typing import Any

from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncEngine, AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.orm import selectinload

from sqlalchemy import select

from .config import get_settings
from .models import Base, CacheEntry, Session, Translation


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

    @abstractmethod
    async def cache_lookup(
        self, specialty: str | None, source_lang: str, target_lang: str, mode: str, original: str
    ) -> CacheEntry | None: ...

    @abstractmethod
    async def cache_store(self, **fields: Any) -> CacheEntry: ...


class SqlAlchemyRepository(Repository):
    def __init__(self, session_factory: async_sessionmaker[AsyncSession]):
        self._session_factory = session_factory

    async def create_session(self, source_lang: str, target_lang: str, specialty: str | None) -> Session:
        async with self._session_factory() as db:
            session = Session(source_lang=source_lang, target_lang=target_lang, specialty=specialty)
            db.add(session)
            await db.commit()
            # Eager-load `translations` (empty for a new row) so serialization
            # after the session detaches doesn't trigger a lazy load — same
            # pattern get_session uses.
            await db.refresh(session, attribute_names=["translations"])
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

    async def cache_lookup(
        self, specialty: str | None, source_lang: str, target_lang: str, mode: str, original: str
    ) -> CacheEntry | None:
        async with self._session_factory() as db:
            result = await db.execute(
                select(CacheEntry).where(
                    CacheEntry.specialty.is_(specialty)
                    if specialty is None
                    else CacheEntry.specialty == specialty,
                    CacheEntry.source_lang == source_lang,
                    CacheEntry.target_lang == target_lang,
                    CacheEntry.mode == mode,
                    CacheEntry.original == original,
                )
            )
            return result.scalar_one_or_none()

    async def cache_store(self, **fields: Any) -> CacheEntry:
        async with self._session_factory() as db:
            entry = CacheEntry(**fields)
            db.add(entry)
            try:
                await db.commit()
            except IntegrityError:
                # Populating the cache is idempotent: if a concurrent request
                # already stored this exact key between our miss and our store,
                # the unique index rejects the duplicate. The fresh translation
                # is already saved to `translations`, so this write is a
                # best-effort populate — roll back and return the existing row
                # instead of surfacing a 500 (rule 7's gate never depends on it).
                await db.rollback()
                existing = await self.cache_lookup(
                    fields["specialty"],
                    fields["source_lang"],
                    fields["target_lang"],
                    fields["mode"],
                    fields["original"],
                )
                if existing is None:
                    raise
                return existing
            await db.refresh(entry)
            return entry


def create_engine(database_url: str | None = None) -> AsyncEngine:
    url = database_url or get_settings().database_url
    return create_async_engine(url, future=True)


def create_session_factory(engine: AsyncEngine) -> async_sessionmaker[AsyncSession]:
    return async_sessionmaker(engine, expire_on_commit=False)


async def init_db(engine: AsyncEngine) -> None:
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
