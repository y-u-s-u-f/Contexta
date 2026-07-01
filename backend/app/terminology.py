"""Le MeSH bilingue — preferred EN->FR clinical terminology lookup.

Loads Le MeSH bilingue (English<->French medical terms) and, for a given
English source text, returns the preferred term pairs it contains. Model A
(translation.py) injects these so MeSH-verified terms win over the model's own
guess (CLAUDE.md rule 4).

Data source (preferred): the full artifact `data/mesh_bilingue.json.gz`, built
by `scripts/build_mesh.py` from NLM MeSH descriptors + Le MeSH bilingue French
labels (~30K descriptors, ~260K English keys incl. entry-term synonyms). If that
artifact is absent, this module falls back to the small curated `mesh_seed.json`
so the service still runs offline.

Lookup is:
  - case-insensitive (matched on lowercased text and terms),
  - longest-match-first (multi-word terms take precedence over the shorter
    terms nested inside them; e.g. "low back pain" beats "back pain"/"pain"),
  - non-overlapping (once a span is claimed by a longer term, shorter terms
    inside that span are not also emitted).

Matching is bounded by the length of the *source text*, not the size of the
dictionary: the source is tokenised into words and only the word-window n-grams
actually present in the source are looked up (O(1) dict hits). This keeps a
typical sentence well under a millisecond even with hundreds of thousands of
loaded terms.

This module is provider-agnostic and stands alone — it never calls a model.
"""

from __future__ import annotations

import gzip
import json
import re
from functools import lru_cache
from pathlib import Path

_DATA_DIR = Path(__file__).parent / "data"
_FULL_PATH = _DATA_DIR / "mesh_bilingue.json.gz"
_SEED_PATH = _DATA_DIR / "mesh_seed.json"

# A "word" for n-gram matching: runs of letters/digits, apostrophes and hyphens
# kept inside a token so terms like "knock-down" / "x-ray" stay one word.
_WORD_RE = re.compile(r"[^\W_]+(?:[-'][^\W_]+)*", re.UNICODE)


@lru_cache
def _load_pairs() -> list[tuple[str, str]]:
    """Curated seed as (en, fr) pairs.

    This is the small, hand-vetted starter set — NOT the full MeSH artifact. The
    cache-seeding path (cache.py) uses it to pre-bless a handful of common
    clinical phrases; seeding the whole 260K-term dictionary would be
    inappropriate. Full-coverage matching for prompt injection lives in
    `preferred_terms` / `_load_lookup`.
    """
    data = json.loads(_SEED_PATH.read_text(encoding="utf-8"))
    return [(t["en"], t["fr"]) for t in data["terms"]]


@lru_cache
def _load_lookup() -> tuple[dict[str, str], int]:
    """Return (lowercased-EN -> preferred-French, max_term_word_count).

    Prefers the compressed full artifact; falls back to the curated seed.
    """
    if _FULL_PATH.exists():
        with gzip.open(_FULL_PATH, "rt", encoding="utf-8") as f:
            data = json.load(f)
        lookup = {k.lower(): v for k, v in data["lookup"].items()}
    else:
        data = json.loads(_SEED_PATH.read_text(encoding="utf-8"))
        lookup = {t["en"].lower(): t["fr"] for t in data["terms"]}

    max_words = 1
    for key in lookup:
        n = key.count(" ") + 1
        if n > max_words:
            max_words = n
    return lookup, max_words


def preferred_terms(text: str) -> list[dict]:
    """Preferred EN->FR term pairs present in `text`, longest-match, no overlap.

    Returns a list of {"en": <matched English term, lowercased>, "fr":
    <preferred French>} in the order the terms appear in `text`. Case-insensitive;
    each source word is claimed by at most one (the longest) matching term.
    """
    lookup, max_words = _load_lookup()

    # Tokenise the source into words with their character spans.
    tokens = [(m.group(0).lower(), m.start(), m.end()) for m in _WORD_RE.finditer(text)]
    n = len(tokens)
    if n == 0:
        return []

    claimed = [False] * n  # per-word: already covered by a longer match
    matches: list[tuple[int, str, str]] = []  # (start_char, en_key, fr)

    for i in range(n):
        if claimed[i]:
            continue
        # Try the longest window first so multi-word terms win over nested ones.
        upper = min(max_words, n - i)
        for size in range(upper, 0, -1):
            j = i + size  # exclusive end word index
            if any(claimed[i:j]):
                continue  # would overlap a longer match already taken
            phrase = " ".join(tokens[k][0] for k in range(i, j))
            fr = lookup.get(phrase)
            if fr is None:
                continue
            for k in range(i, j):
                claimed[k] = True
            matches.append((tokens[i][1], phrase, fr))
            break

    matches.sort(key=lambda x: x[0])
    return [{"en": en, "fr": fr} for _, en, fr in matches]
