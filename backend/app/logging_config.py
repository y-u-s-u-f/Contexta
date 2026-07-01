"""Application logging setup.

One place to configure Python logging with a structured, readable format for
operational visibility (score/status/mode + cache hit/miss — rule 6). Called
once from the app lifespan on startup. Never logs secrets or the API key.
"""

from __future__ import annotations

import logging

_FORMAT = "%(asctime)s %(levelname)s %(name)s %(message)s"


def configure_logging(level: int = logging.INFO) -> None:
    """Attach a stream handler with the structured format (idempotent).

    Named loggers under `contexta.*` inherit this root config, so modules just
    call `logging.getLogger("contexta.<area>")` and emit — no per-module setup.
    """
    logging.basicConfig(level=level, format=_FORMAT)
