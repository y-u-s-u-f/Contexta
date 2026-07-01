"""HTTP endpoints — wiring only, over the ASGITransport ``client`` fixture.

Covers the contract the frontend depends on:
  * POST /sessions -> 201 + session shape.
  * GET /sessions/{id} -> 404 for an unknown id.
  * POST translate input validation: blank text -> 422, unknown mode -> 422.
  * POST translate happy path (model mocked) -> the scored contract shape and
    the <90% gate reflected in ``status``.
"""

from __future__ import annotations

import pytest

from conftest import chain_mock, mock_chat


# --- POST /sessions ---------------------------------------------------------


@pytest.mark.asyncio
async def test_create_session_returns_201(client):
    resp = await client.post("/sessions", json={"specialty": "cardiology"})
    assert resp.status_code == 201
    body = resp.json()
    assert body["id"] is not None
    assert body["source_lang"] == "en"
    assert body["target_lang"] == "fr"
    assert body["specialty"] == "cardiology"
    assert body["translations"] == []


@pytest.mark.asyncio
async def test_create_session_defaults(client):
    resp = await client.post("/sessions", json={})
    assert resp.status_code == 201
    body = resp.json()
    assert body["source_lang"] == "en"
    assert body["target_lang"] == "fr"
    assert body["specialty"] is None


# --- GET /sessions/{id} -----------------------------------------------------


@pytest.mark.asyncio
async def test_get_unknown_session_404(client):
    resp = await client.get("/sessions/999999")
    assert resp.status_code == 404


@pytest.mark.asyncio
async def test_get_session_roundtrip(client):
    created = (await client.post("/sessions", json={})).json()
    resp = await client.get(f"/sessions/{created['id']}")
    assert resp.status_code == 200
    assert resp.json()["id"] == created["id"]


# --- POST translate validation ---------------------------------------------


@pytest.mark.asyncio
async def test_translate_blank_text_422(client):
    created = (await client.post("/sessions", json={})).json()
    resp = await client.post(
        f"/sessions/{created['id']}/translate", json={"text": "   ", "mode": "refined"}
    )
    assert resp.status_code == 422


@pytest.mark.asyncio
async def test_translate_unknown_mode_422(client):
    created = (await client.post("/sessions", json={})).json()
    resp = await client.post(
        f"/sessions/{created['id']}/translate", json={"text": "Hello", "mode": "creative"}
    )
    assert resp.status_code == 422


# --- POST translate happy path (model mocked) -------------------------------


@pytest.mark.asyncio
async def test_translate_happy_path_contract(client):
    created = (await client.post("/sessions", json={})).json()
    with mock_chat(chain_mock(score=96)):
        resp = await client.post(
            f"/sessions/{created['id']}/translate",
            json={"text": "Hello", "mode": "refined"},
        )
    assert resp.status_code == 200
    body = resp.json()
    # Full scored contract shape.
    assert set(body) == {
        "original", "translation", "back_translation",
        "score", "reason", "mode", "status", "cache_hit",
    }
    assert body["original"] == "Hello"
    assert body["translation"] == "Bonjour"
    assert body["back_translation"] == "Hello"
    assert body["score"] == 96
    assert body["mode"] == "refined"
    assert body["status"] == "ok"
    assert body["cache_hit"] is False


@pytest.mark.asyncio
async def test_translate_low_score_gates_to_confirm_required(client):
    """A sub-90 score surfaces as status confirm_required over HTTP (RULE 7)."""
    created = (await client.post("/sessions", json={})).json()
    with mock_chat(chain_mock(score=42)):
        resp = await client.post(
            f"/sessions/{created['id']}/translate",
            json={"text": "Risky", "mode": "direct"},
        )
    assert resp.status_code == 200
    assert resp.json()["status"] == "confirm_required"


@pytest.mark.asyncio
async def test_translate_unknown_session_404(client):
    with mock_chat(chain_mock(score=96)):
        resp = await client.post(
            "/sessions/999999/translate", json={"text": "Hello", "mode": "refined"}
        )
    assert resp.status_code == 404
