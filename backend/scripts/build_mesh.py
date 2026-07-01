#!/usr/bin/env python3
"""Build the full Le MeSH bilingue EN->FR lookup artifact.

Regenerates ``backend/app/data/mesh_bilingue.json.gz`` — the compressed
lowercased-English -> preferred-French dictionary that ``app/terminology.py``
loads at startup.

Pipeline
--------
1. Download NLM MeSH descriptors (English side: DescriptorUI, preferred term,
   and entry-term synonyms).
2. Download Le MeSH bilingue (French side) from the Loterre "JVR" SKOS
   thesaurus, which carries both English and French ``skos:prefLabel`` per
   concept. Loterre exposes it via the Skosmos alphabetical index (paged by
   first letter, in both languages), which is fetched here.
3. Join NLM entry terms to French preferred labels by matching the NLM
   ``DescriptorName`` to the Loterre English ``prefLabel``. Every Loterre
   descriptor pair is also emitted directly (so descriptors NLM renamed between
   releases are still covered from the Loterre side).
4. Normalise to ``lowercased-English -> preferred-French`` (French keeps its
   display casing and accents), drop chemical-registry noise and a small
   stop-list of everyday words whose MeSH sense would mislead a translator, and
   write the result gzip-compressed.

Sources & licensing
--------------------
- NLM MeSH descriptors (English), 2026 release:
    https://nlmpubs.nlm.nih.gov/projects/mesh/MESH_FILES/xmlmesh/desc2026.gz
  U.S. National Library of Medicine. MeSH is in the public domain in the US.
- Le MeSH bilingue (French labels), via the Loterre "JVR" thesaurus (Inserm /
  Inist-CNRS), retrieved from the Skosmos REST API at:
    https://loterre.istex.fr/rest/v1/JVR/index/{letter}?lang={en|fr}
  Landing page: https://loterre.istex.fr/JVR/en  (project: https://mesh.inserm.fr/)
  Le MeSH bilingue is distributed under CC-BY-NC 4.0 with attribution to NLM and
  Inserm. See ``app/data/NOTICE``.

Scope
-----
Main descriptors only (~30K). NLM Supplementary Concept Records (~324K,
chemicals/drugs) are NOT included: the Loterre JVR thesaurus carries only the
main descriptors + qualifiers, so clean French labels for SCRs are not available
from this source without a separate join. SCRs are therefore excluded.

Usage
-----
    python backend/scripts/build_mesh.py

Requires network egress to the two hosts above. Only the standard library is
used. The intermediate downloads are cached under a temp dir so re-runs are
faster; delete the cache to force a fresh pull.
"""

from __future__ import annotations

import gzip
import json
import re
import sys
import time
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from pathlib import Path

DESC_URL = "https://nlmpubs.nlm.nih.gov/projects/mesh/MESH_FILES/xmlmesh/desc2026.gz"
LOTERRE_INDEX = "https://loterre.istex.fr/rest/v1/JVR/index"
LOTERRE_LETTERS = list("ABCDEFGHIJKLMNOPQRSTUVWXYZ") + ["!*", "0-9"]

OUT_PATH = Path(__file__).resolve().parent.parent / "app" / "data" / "mesh_bilingue.json.gz"
CACHE = Path(__file__).resolve().parent / ".mesh_cache"

# Chemical-registry noise (CAS numbers, bare numeric ids) that would only ever
# match stray numbers in the source text.
_CAS_RE = re.compile(r"\b\d{2,7}-\d{2}-\d\b")
_NUM_RE = re.compile(r"^[\d\-.,\s]+$")

# Everyday words that ARE MeSH descriptors but whose descriptor sense diverges
# from ordinary clinical conversation (e.g. "history" -> the academic discipline
# "Histoire", "report" -> "Rapport de recherche"). Forcing these would mislead
# the translator, so they are excluded from the lookup.
_STOP = {
    "report", "reports", "history", "time", "work", "form", "forms", "name",
    "names", "light", "rest", "present", "records", "record", "research",
    "reading", "group", "groups", "state", "states", "control", "controls",
    "set", "point", "line", "field", "area", "number", "paper", "letter",
    "address", "character", "attention", "memory", "role", "goals", "goal",
    "volunteers", "students", "persons", "adult", "adults", "child", "infant",
    "aged", "emotions", "affect", "mood",
}


def _fetch(url: str, cache_name: str, binary: bool = False):
    CACHE.mkdir(exist_ok=True)
    dest = CACHE / cache_name
    if dest.exists():
        return dest.read_bytes() if binary else dest.read_text("utf-8")
    for attempt in range(3):
        try:
            with urllib.request.urlopen(url, timeout=120) as r:
                data = r.read()
            break
        except Exception:
            if attempt == 2:
                raise
            time.sleep(3)
    dest.write_bytes(data)
    return data if binary else data.decode("utf-8")


def load_nlm_descriptors() -> dict[str, dict]:
    """Return {DescriptorUI: {"name": preferred_en, "terms": [entry_terms]}}."""
    raw = _fetch(DESC_URL, "desc2026.gz", binary=True)
    (CACHE / "desc2026.gz").write_bytes(raw)
    recs: dict[str, dict] = {}
    with gzip.open(CACHE / "desc2026.gz", "rb") as f:
        stack: list[str] = []
        ui = name = None
        terms: set[str] = set()
        for ev, el in ET.iterparse(f, events=("start", "end")):
            if ev == "start":
                stack.append(el.tag)
                if el.tag == "DescriptorRecord":
                    ui = name = None
                    terms = set()
            else:
                tag = el.tag
                if tag == "DescriptorUI" and len(stack) >= 2 and stack[-2] == "DescriptorRecord" and ui is None:
                    ui = el.text
                elif tag == "String" and len(stack) >= 3 and stack[-2] == "DescriptorName" and stack[-3] == "DescriptorRecord":
                    name = el.text
                elif tag == "String" and len(stack) >= 3 and stack[-2] == "Term" and stack[-3] == "TermList":
                    if el.text:
                        terms.add(el.text)
                elif tag == "DescriptorRecord":
                    if ui and name:
                        recs[ui] = {"name": name, "terms": sorted(terms)}
                    el.clear()
                stack.pop()
    return recs


def load_loterre_bilingual() -> dict[str, str]:
    """Return {lowercased_en_prefLabel: french_prefLabel} for JVR descriptors.

    Also folds in each concept's single English altLabel (from the index) so more
    English wordings resolve to the French preferred term.
    """
    en_by_uri: dict[str, dict] = {}
    fr_by_uri: dict[str, dict] = {}
    for letter in LOTERRE_LETTERS:
        q = urllib.parse.quote(letter)
        for lang, bucket in (("en", en_by_uri), ("fr", fr_by_uri)):
            url = f"{LOTERRE_INDEX}/{q}?lang={lang}&limit=1000000"
            data = json.loads(_fetch(url, f"jvr_{lang}_{letter.replace('*','star').replace('!','x')}.json"))
            for c in data.get("indexConcepts", []):
                bucket[c["uri"]] = c

    en2fr: dict[str, str] = {}
    for uri, e in en_by_uri.items():
        en_pref = e.get("prefLabel")
        fr = fr_by_uri.get(uri, {}).get("prefLabel")
        if not en_pref or not fr:
            continue
        if en_pref.endswith("(Qualifier)"):  # skip MeSH qualifiers
            continue
        en2fr[en_pref.strip().lower()] = fr
        alt = e.get("altLabel")
        if alt:
            en2fr.setdefault(alt.strip().lower(), fr)
    return en2fr


def build() -> None:
    print("Downloading NLM MeSH descriptors ...", file=sys.stderr)
    nlm = load_nlm_descriptors()
    print(f"  descriptors: {len(nlm)}", file=sys.stderr)

    print("Downloading Le MeSH bilingue (Loterre JVR) ...", file=sys.stderr)
    en2fr = load_loterre_bilingual()
    print(f"  bilingual descriptor pairs: {len(en2fr)}", file=sys.stderr)

    lookup: dict[str, str] = {}

    def add(en_text: str, fr_text: str) -> None:
        if not en_text or not fr_text:
            return
        key = en_text.strip().lower()
        if len(key) < 2 or _NUM_RE.match(key) or _CAS_RE.search(key) or key in _STOP:
            return
        lookup.setdefault(key, fr_text)

    # Layer 1: every bilingual descriptor pair (+ Loterre English altLabels).
    for en_key, fr in en2fr.items():
        add(en_key, fr)

    # Layer 2: NLM entry-term synonyms -> French, joined on descriptor name.
    matched = 0
    for rec in nlm.values():
        fr = en2fr.get(rec["name"].strip().lower())
        if not fr:
            continue
        matched += 1
        for term in rec["terms"]:
            add(term, fr)

    print(f"  NLM descriptors matched for synonym enrichment: {matched}", file=sys.stderr)
    print(f"  total English keys: {len(lookup)}", file=sys.stderr)
    print(f"  distinct French preferred terms: {len(set(lookup.values()))}", file=sys.stderr)

    artifact = {
        "source": "NLM MeSH 2026 descriptors joined with Le MeSH bilingue French labels (Loterre JVR, Inserm/Inist-CNRS)",
        "sources": [DESC_URL, f"{LOTERRE_INDEX}/{{letter}}?lang={{en|fr}}"],
        "release": "MeSH 2026 (desc2026) + Loterre JVR bilingual thesaurus",
        "license": "CC-BY-NC 4.0; attribution to NLM and Inserm (see NOTICE)",
        "scope": "main descriptors only; Supplementary Concept Records (SCRs) excluded",
        "lookup": lookup,
    }
    payload = json.dumps(artifact, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    with gzip.open(OUT_PATH, "wb", compresslevel=9) as f:
        f.write(payload)
    print(f"Wrote {OUT_PATH} ({OUT_PATH.stat().st_size / 1_000_000:.2f} MB compressed, "
          f"{len(payload) / 1_000_000:.1f} MB raw)", file=sys.stderr)


if __name__ == "__main__":
    build()
