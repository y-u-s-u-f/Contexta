"""Terminology (Le MeSH bilingue) lookup + Model A prompt injection."""

from __future__ import annotations

from unittest.mock import AsyncMock, patch

import pytest

from app import terminology, translation


# --- lookup -----------------------------------------------------------------

def test_finds_seeded_terms():
    terms = terminology.preferred_terms("The patient has chest pain and a fever.")
    pairs = {(t["en"], t["fr"].lower()) for t in terms}
    assert ("chest pain", "douleur thoracique") in pairs
    assert ("fever", "fièvre") in pairs


def test_case_insensitive():
    lower = terminology.preferred_terms("headache")
    upper = terminology.preferred_terms("HEADACHE")
    mixed = terminology.preferred_terms("HeAdAcHe")
    assert lower == upper == mixed
    assert lower and lower[0]["fr"].lower() == "céphalée"


def test_longest_match_wins():
    # "low back pain" must win over the shorter "back pain" nested inside it.
    terms = terminology.preferred_terms("He reports low back pain today.")
    ens = [t["en"] for t in terms]
    assert "low back pain" in ens
    assert "back pain" not in ens
    assert terms[0]["fr"].lower() == "lombalgie"


def test_word_boundary_no_substring_false_positive():
    # "arm" must not match inside "alarm".
    terms = terminology.preferred_terms("The alarm went off.")
    assert all(t["en"] != "arm" for t in terms)


def test_no_match_returns_empty():
    assert terminology.preferred_terms("hello world") == []


def test_order_follows_source_text():
    terms = terminology.preferred_terms("fever, then chest pain")
    assert [t["en"] for t in terms] == ["fever", "chest pain"]


# --- prompt injection into Model A ------------------------------------------

@pytest.mark.asyncio
async def test_translate_injects_matched_terms_into_messages():
    captured = {}

    async def fake_chat(messages, model, **kwargs):
        captured["messages"] = messages
        return "douleur thoracique"

    with patch("app.translation.chat", new=AsyncMock(side_effect=fake_chat)):
        await translation.translate(
            "The patient has chest pain.", "refined", [], model="test-model"
        )

    system = captured["messages"][0]["content"]
    assert captured["messages"][0]["role"] == "system"
    # Preferred-terms section is present, with the exact French term.
    assert "Preferred terminology" in system
    assert "chest pain" in system
    assert "douleur thoracique" in system.lower()


@pytest.mark.asyncio
async def test_translate_no_terms_omits_section():
    captured = {}

    async def fake_chat(messages, model, **kwargs):
        captured["messages"] = messages
        return "bonjour le monde"

    with patch("app.translation.chat", new=AsyncMock(side_effect=fake_chat)):
        await translation.translate("hello world", "direct", [], model="test-model")

    system = captured["messages"][0]["content"]
    assert "Preferred terminology" not in system


@pytest.mark.asyncio
async def test_translate_preserves_history_replay():
    captured = {}

    async def fake_chat(messages, model, **kwargs):
        captured["messages"] = messages
        return "toux"

    history = [{"original": "Do you have a cough?", "translation": "Avez-vous une toux ?"}]
    with patch("app.translation.chat", new=AsyncMock(side_effect=fake_chat)):
        await translation.translate("cough", "refined", history, model="test-model")

    roles = [m["role"] for m in captured["messages"]]
    # system, then the replayed user/assistant pair, then the new user turn.
    assert roles == ["system", "user", "assistant", "user"]
    assert captured["messages"][1]["content"] == "Do you have a cough?"
    assert captured["messages"][2]["content"] == "Avez-vous une toux ?"
    assert captured["messages"][-1]["content"] == "cough"
