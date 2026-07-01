"""Phrase cache — reuse pre-scored translations, skip the model on a hit.

Cache key (see `CacheEntry` in models.py):
    (specialty, source_lang, target_lang, mode, original)

`specialty` scopes the cache per clinic/specialty (rule 6 / data-model note):
the same English can cache to a different French between specialties without
colliding, and a NULL specialty is its own "general" bucket. `mode` is part of
the key because Direct and Refined legitimately produce different French for the
same input, so they must not share a slot.

On a HIT the caller returns the stored translation + score + status WITHOUT
calling any model — so back_translate/score (Models B/C) never run, and the
original English never reaches a scoring model via the cache (rule 2 preserved).
The stored `status` still drives the <90% gate (rule 7); a `verified` entry is
treated as passing regardless of its stored score.

Hit/miss is logged structurally from day one (rule 6).
"""

from __future__ import annotations

import logging

from .models import CacheEntry
from .repository import Repository
from .terminology import _load_pairs

logger = logging.getLogger("contexta.cache")

# Seed scope: general (no specialty), English -> French, both translation modes.
_SEED_MODES = ("direct", "refined")
_SEED_LANGS = ("en", "fr")

# Starter phrase bank — common clinical questions with correct French. Verified
# so they pass the gate and stream without a confirmation card.
_PHRASE_BANK: list[tuple[str, str]] = [
    ("Any allergies?", "Avez-vous des allergies ?"),
    ("Rate your pain 1 to 10", "Evaluez votre douleur de 1 a 10"),
    ("Where does it hurt?", "Ou avez-vous mal ?"),
]


async def lookup(repo: Repository, *, specialty, source_lang, target_lang, mode, original):
    """Return the cache entry for this key, or None. Logs hit/miss."""
    entry = await repo.cache_lookup(specialty, source_lang, target_lang, mode, original)
    hit = entry is not None
    logger.info(
        "cache_%s specialty=%r mode=%s src=%s tgt=%s verified=%s original=%r",
        "hit" if hit else "miss",
        specialty,
        mode,
        source_lang,
        target_lang,
        entry.verified if hit else None,
        original,
    )
    return entry


async def store(
    repo: Repository,
    *,
    specialty,
    source_lang,
    target_lang,
    mode,
    original,
    translation,
    back_translation,
    score,
    reason,
    status,
    verified: bool = False,
) -> CacheEntry:
    """Persist a freshly-scored result for reuse. Callers store on cache miss."""
    return await repo.cache_store(
        specialty=specialty,
        source_lang=source_lang,
        target_lang=target_lang,
        mode=mode,
        original=original,
        translation=translation,
        back_translation=back_translation,
        score=score,
        reason=reason,
        status=status,
        verified=verified,
    )


def is_passing(entry: CacheEntry) -> bool:
    """Gate decision for a cache hit: verified entries pass; else by stored status."""
    return entry.verified or entry.status == "ok"


async def seed(repo: Repository) -> None:
    """Seed verified MeSH term pairs + the starter phrase bank (idempotent).

    Each pair is stored under the general (NULL specialty) bucket for both modes.
    Entries are `verified=True` with score=100/status="ok" so they pass the gate.
    Back-translation is set to the English source purely as a stored record; it is
    never fed to a scoring model on a hit (Models B/C don't run on the hit path).
    """
    pairs: list[tuple[str, str]] = list(_load_pairs()) + _PHRASE_BANK
    source_lang, target_lang = _SEED_LANGS

    for en, fr in pairs:
        for mode in _SEED_MODES:
            existing = await repo.cache_lookup(None, source_lang, target_lang, mode, en)
            if existing is not None:
                continue
            await repo.cache_store(
                specialty=None,
                source_lang=source_lang,
                target_lang=target_lang,
                mode=mode,
                original=en,
                translation=fr,
                back_translation=en,
                score=100,
                reason="seeded verified term",
                status="ok",
                verified=True,
            )
