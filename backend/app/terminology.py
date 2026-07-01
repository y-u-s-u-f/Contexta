"""Le MeSH bilingue — preferred EN->FR clinical terminology lookup.

Loads a curated seed of English<->French medical term pairs and, for a given
English source text, returns the preferred term pairs it contains. Model A
(translation.py) injects these so MeSH-verified terms win over the model's own
guess (CLAUDE.md rule 4).

Lookup is:
  - case-insensitive (matched on lowercased text and terms),
  - longest-match-first (multi-word terms take precedence over the shorter
    terms nested inside them; e.g. "low back pain" beats "back pain"/"pain"),
  - non-overlapping (once a span is claimed by a longer term, shorter terms
    inside that span are not also emitted).

This module is provider-agnostic and stands alone — it never calls a model.
"""

from __future__ import annotations

import json
import re
from functools import lru_cache
from pathlib import Path

_SEED_PATH = Path(__file__).parent / "data" / "mesh_seed.json"


@lru_cache
def _load_pairs() -> list[tuple[str, str]]:
    """Seed as (en, fr) pairs, sorted longest EN term first for match priority."""
    data = json.loads(_SEED_PATH.read_text(encoding="utf-8"))
    pairs = [(t["en"], t["fr"]) for t in data["terms"]]
    pairs.sort(key=lambda p: len(p[0]), reverse=True)
    return pairs


def preferred_terms(text: str) -> list[dict]:
    """Preferred EN->FR term pairs present in `text`, longest-match, no overlap.

    Returns a list of {"en": <source term as seeded>, "fr": <preferred French>}
    in the order the terms appear in `text`. Case-insensitive; each character
    of the source is claimed by at most one (the longest) matching term.
    """
    lowered = text.lower()
    claimed = [False] * len(lowered)
    matches: list[tuple[int, str, str]] = []  # (start, en, fr)

    for en, fr in _load_pairs():
        needle = en.lower()
        # Word-boundary search so "arm" doesn't match inside "alarm".
        pattern = r"\b" + re.escape(needle) + r"\b"
        for m in re.finditer(pattern, lowered):
            start, end = m.start(), m.end()
            if any(claimed[start:end]):
                continue  # span already taken by a longer term
            for i in range(start, end):
                claimed[i] = True
            matches.append((start, en, fr))

    matches.sort(key=lambda x: x[0])
    return [{"en": en, "fr": fr} for _, en, fr in matches]
