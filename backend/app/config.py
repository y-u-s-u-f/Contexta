"""Env-backed settings. Model IDs and keys live here, never hardcoded elsewhere.

One model plays all three chain roles for this milestone, but each role has its
own env knob so Model C (the judge) can later swap to a stronger model with no
code change.
"""

from functools import lru_cache

from pydantic_settings import BaseSettings, SettingsConfigDict

_DEFAULT_MODEL = "deepseek/deepseek-v4-flash"


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    openrouter_api_key: str = ""
    openrouter_base_url: str = "https://openrouter.ai/api/v1"

    # One model, three roles for now — separable by env so the judge can diverge.
    model_translate: str = _DEFAULT_MODEL
    model_backtranslate: str = _DEFAULT_MODEL
    model_score: str = _DEFAULT_MODEL

    # Audio (STT/TTS) — separate services, separate models. IDs from env only.
    # Audio on OpenRouter runs through /chat/completions with the gpt-audio
    # models; there are no dedicated /audio/* REST endpoints. TTS streams raw
    # pcm16 which we wrap into a WAV container before serving.
    model_stt: str = "openai/gpt-audio-mini"
    model_tts: str = "openai/gpt-audio"
    tts_voice: str = "alloy"
    tts_format: str = "pcm16"

    # Async driver by default; swap to a Postgres URL later with no code change.
    database_url: str = "sqlite+aiosqlite:///./contexta.db"


@lru_cache
def get_settings() -> Settings:
    return Settings()
