"""SQLAlchemy ORM models. The `translations` table IS the score log.

Design note (from CLAUDE.md): a human reviewer must be able to "bless" a cached
entry later without a schema change. That lands in step 6 (caching); here we keep
the persistence layer swappable and the row self-contained so adding a
`verified` flag later is additive, not disruptive.
"""

from __future__ import annotations

from datetime import datetime, timezone

from sqlalchemy import Boolean, ForeignKey, Index, Integer, String, Text, column, func
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column, relationship


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


class Base(DeclarativeBase):
    pass


class Session(Base):
    __tablename__ = "sessions"

    id: Mapped[int] = mapped_column(primary_key=True)
    source_lang: Mapped[str] = mapped_column(String(8), default="en")
    target_lang: Mapped[str] = mapped_column(String(8), default="fr")
    specialty: Mapped[str | None] = mapped_column(String(128), nullable=True)
    created_at: Mapped[datetime] = mapped_column(default=_utcnow, server_default=func.now())

    translations: Mapped[list["Translation"]] = relationship(
        back_populates="session",
        order_by="Translation.id",
        cascade="all, delete-orphan",
    )


class Translation(Base):
    __tablename__ = "translations"

    id: Mapped[int] = mapped_column(primary_key=True)
    session_id: Mapped[int] = mapped_column(ForeignKey("sessions.id"), index=True)
    mode: Mapped[str] = mapped_column(String(16))  # direct | refined
    original: Mapped[str] = mapped_column(Text)
    translation: Mapped[str] = mapped_column(Text)
    back_translation: Mapped[str] = mapped_column(Text)
    score: Mapped[int] = mapped_column(Integer)  # 0-100
    reason: Mapped[str] = mapped_column(Text)  # always persisted, even at >=90
    status: Mapped[str] = mapped_column(String(24))  # ok | confirm_required
    created_at: Mapped[datetime] = mapped_column(default=_utcnow, server_default=func.now())

    session: Mapped[Session] = relationship(back_populates="translations")


class CacheEntry(Base):
    """Pre-scored translations reusable across sessions (step 6).

    A hit here returns the stored translation + score + status WITHOUT calling
    any model, so the A->B->C chain (and its cost/latency) is skipped. The stored
    `status` still drives the <90% gate on the hit path (CLAUDE.md rule 7).

    `verified` lets a human reviewer (interpreter/clinician) later "bless" an
    entry — seeded MeSH/phrase-bank rows ship verified=True. A verified entry is
    treated as passing the gate regardless of an absent/low stored score, so the
    field is here from day one: blessing an entry needs no schema change.

    Cache key: (specialty, source_lang, target_lang, mode, original). Specialty
    scopes the cache per clinic/specialty so the same English text can cache to
    different French between specialties without colliding; NULL specialty is its
    own bucket (general/unspecified visits).
    """

    __tablename__ = "cache_entries"
    # A plain UniqueConstraint over these columns would let duplicate rows
    # accumulate in the general bucket, because SQL treats NULL specialty values
    # as distinct in a UNIQUE. The NULL bucket is the common case (seed() and the
    # default general session). Coalescing specialty to "" inside a functional
    # unique index collapses that bucket to a single value, so the general bucket
    # dedupes exactly like a named specialty.
    __table_args__ = (
        Index(
            "uq_cache_key",
            func.coalesce(column("specialty"), ""),
            "source_lang", "target_lang", "mode", "original",
            unique=True,
        ),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    specialty: Mapped[str | None] = mapped_column(String(128), nullable=True)
    source_lang: Mapped[str] = mapped_column(String(8))
    target_lang: Mapped[str] = mapped_column(String(8))
    mode: Mapped[str] = mapped_column(String(16))  # direct | refined
    original: Mapped[str] = mapped_column(Text)
    translation: Mapped[str] = mapped_column(Text)
    back_translation: Mapped[str] = mapped_column(Text)
    score: Mapped[int] = mapped_column(Integer)  # 0-100
    reason: Mapped[str] = mapped_column(Text)
    status: Mapped[str] = mapped_column(String(24))  # ok | confirm_required
    verified: Mapped[bool] = mapped_column(Boolean, default=False)
    created_at: Mapped[datetime] = mapped_column(default=_utcnow, server_default=func.now())
