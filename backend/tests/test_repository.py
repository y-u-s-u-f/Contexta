"""Persistence roundtrip through the Repository abstraction (no SQL leaks out).

Covers create_session / get_session / add_translation / list_translations,
insertion ordering, the session<->translations relationship, and that an unknown
session id returns None (which the pipeline turns into a 404).
"""

from __future__ import annotations

import pytest


@pytest.mark.asyncio
async def test_create_and_get_session_roundtrip(repo):
    created = await repo.create_session("en", "fr", "cardiology")
    assert created.id is not None

    fetched = await repo.get_session(created.id)
    assert fetched is not None
    assert fetched.id == created.id
    assert fetched.source_lang == "en"
    assert fetched.target_lang == "fr"
    assert fetched.specialty == "cardiology"
    assert fetched.created_at is not None


@pytest.mark.asyncio
async def test_get_unknown_session_returns_none(repo):
    assert await repo.get_session(4242) is None


@pytest.mark.asyncio
async def test_create_session_allows_null_specialty(repo):
    created = await repo.create_session("en", "fr", None)
    fetched = await repo.get_session(created.id)
    assert fetched.specialty is None


@pytest.mark.asyncio
async def test_add_and_list_translation_roundtrip(repo):
    session = await repo.create_session("en", "fr", None)
    saved = await repo.add_translation(
        session_id=session.id,
        mode="refined",
        original="Where does it hurt?",
        translation="Ou avez-vous mal ?",
        back_translation="Where do you hurt?",
        score=94,
        reason="faithful",
        status="ok",
    )
    assert saved.id is not None

    rows = await repo.list_translations(session.id)
    assert len(rows) == 1
    row = rows[0]
    assert row.original == "Where does it hurt?"
    assert row.translation == "Ou avez-vous mal ?"
    assert row.back_translation == "Where do you hurt?"
    assert row.score == 94
    assert row.reason == "faithful"
    assert row.status == "ok"
    assert row.mode == "refined"
    assert row.created_at is not None


@pytest.mark.asyncio
async def test_list_translations_preserves_insertion_order(repo):
    session = await repo.create_session("en", "fr", None)
    for i in range(5):
        await repo.add_translation(
            session_id=session.id,
            mode="direct",
            original=f"phrase {i}",
            translation=f"phrase {i} fr",
            back_translation=f"phrase {i} back",
            score=90 + i,
            reason="r",
            status="ok",
        )

    rows = await repo.list_translations(session.id)
    assert [r.original for r in rows] == [f"phrase {i}" for i in range(5)]
    # Ordered by id ascending — oldest first.
    assert [r.id for r in rows] == sorted(r.id for r in rows)


@pytest.mark.asyncio
async def test_get_session_loads_its_translations(repo):
    """get_session eager-loads the ordered translations relationship."""
    session = await repo.create_session("en", "fr", None)
    await repo.add_translation(
        session_id=session.id, mode="refined", original="a", translation="a-fr",
        back_translation="a-back", score=95, reason="r", status="ok",
    )
    await repo.add_translation(
        session_id=session.id, mode="refined", original="b", translation="b-fr",
        back_translation="b-back", score=30, reason="r", status="confirm_required",
    )

    fetched = await repo.get_session(session.id)
    assert [t.original for t in fetched.translations] == ["a", "b"]
    # confirm_required rows are part of the loaded history, not dropped.
    assert [t.status for t in fetched.translations] == ["ok", "confirm_required"]


@pytest.mark.asyncio
async def test_translations_are_scoped_per_session(repo):
    s1 = await repo.create_session("en", "fr", None)
    s2 = await repo.create_session("en", "fr", None)
    await repo.add_translation(
        session_id=s1.id, mode="refined", original="only-s1", translation="fr",
        back_translation="back", score=95, reason="r", status="ok",
    )

    assert [r.original for r in await repo.list_translations(s1.id)] == ["only-s1"]
    assert await repo.list_translations(s2.id) == []
