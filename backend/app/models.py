"""SQLAlchemy ORM models. The `translations` table IS the score log.

Design note (from CLAUDE.md): a human reviewer must be able to "bless" a cached
entry later without a schema change. That lands in step 6 (caching); here we keep
the persistence layer swappable and the row self-contained so adding a
`verified` flag later is additive, not disruptive.
"""

from __future__ import annotations

from datetime import datetime, timezone

from sqlalchemy import ForeignKey, Integer, String, Text, func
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
