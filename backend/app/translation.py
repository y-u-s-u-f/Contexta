"""Model A — English → French, medically primed, with session context.

Two modes:
  - direct  : literal, word-for-word, no cleanup.
  - refined : same meaning, natural well-formed French (recommended default).

`history` is the session's prior turns (English original -> French translation),
replayed as prior conversation so the translation is context-aware. Clinical
visits are short, so all prior turns are included — no windowing yet.
"""

from __future__ import annotations

from .openrouter import chat
from .terminology import preferred_terms

MODES = ("direct", "refined")

_BASE = (
    "You are a medical translator for a live clinical visit. You translate the "
    "clinician's English into French for the patient. Preserve every clinical "
    "detail exactly: negation, severity, dosage, frequency, anatomy, and symptom "
    "specifics. Never add, omit, soften, or infer meaning. Never state or imply a "
    "diagnosis. Output only the French translation, with no quotes or commentary."
)

_DIRECT = (
    " Mode: DIRECT. Translate literally and word-for-word. Do not smooth grammar "
    "or rephrase; stay as close to the source structure as the languages allow."
)

_REFINED = (
    " Mode: REFINED. Produce natural, well-formed French that a native speaker "
    "would say, while preserving the exact clinical meaning. Fluent phrasing is "
    "expected; meaning must not change."
)


def _terminology_section(text: str) -> str:
    """Preferred-terms block for the system prompt (empty if no MeSH matches).

    MeSH-verified terms win over the model's own guess (CLAUDE.md rule 4), so
    matched pairs are stated as an instruction to use these exact French terms.
    """
    terms = preferred_terms(text)
    if not terms:
        return ""
    lines = "\n".join(f'- "{t["en"]}" -> "{t["fr"]}"' for t in terms)
    return (
        " Preferred terminology — use these exact French terms for the matching "
        "English expressions (they are verified clinical terms; prefer them over "
        "your own wording):\n" + lines
    )


def _system_prompt(mode: str, text: str) -> str:
    return _BASE + (_REFINED if mode == "refined" else _DIRECT) + _terminology_section(text)


def _build_messages(text: str, mode: str, history: list[dict]) -> list[dict]:
    messages: list[dict] = [{"role": "system", "content": _system_prompt(mode, text)}]
    for turn in history:
        # Replay prior turns as a genuine EN->FR exchange for context.
        messages.append({"role": "user", "content": turn["original"]})
        messages.append({"role": "assistant", "content": turn["translation"]})
    messages.append({"role": "user", "content": text})
    return messages


async def translate(text: str, mode: str, history: list[dict], *, model: str) -> str:
    if mode not in MODES:
        raise ValueError(f"unknown mode: {mode!r}")
    messages = _build_messages(text, mode, history)
    french = await chat(messages, model=model)
    return french.strip()
