"""Environment-based settings. No secrets are hardcoded here."""
from __future__ import annotations

import os
from dataclasses import dataclass, field
from functools import lru_cache

# Dimension of the deterministic offline (demo-fallback) embeddings.
OFFLINE_EMBEDDING_DIM = 384

# Known OpenAI embedding sizes (used only before the first real response;
# the real dimension is always taken from the returned vector).
_KNOWN_OPENAI_DIMS = {
    "text-embedding-3-small": 1536,
    "text-embedding-3-large": 3072,
    "text-embedding-ada-002": 1536,
}

# Common Ollama embedding sizes (real dim always taken from the returned vector).
_KNOWN_OLLAMA_DIMS = {
    "nomic-embed-text": 768,
    "mxbai-embed-large": 1024,
    "all-minilm": 384,
    "snowflake-arctic-embed": 1024,
}

# LLM_PROVIDER values: which live backend to prefer before demo-fallback.
LLM_PROVIDER_AUTO = "auto"
LLM_PROVIDER_OPENAI = "openai"
LLM_PROVIDER_OLLAMA = "ollama"


def _env(name: str, default: str = "") -> str:
    value = os.getenv(name)
    return default if value is None or value.strip() == "" else value.strip()


def _env_int(name: str, default: int) -> int:
    try:
        return int(_env(name, str(default)))
    except ValueError:
        return default


def _env_float(name: str, default: float) -> float:
    try:
        return float(_env(name, str(default)))
    except ValueError:
        return default


def _env_bool(name: str, default: bool = False) -> bool:
    return _env(name, "true" if default else "false").lower() in {"1", "true", "yes", "on"}


def _default_database_url() -> str:
    user = _env("POSTGRES_USER", "hragent")
    password = _env("POSTGRES_PASSWORD")
    db = _env("POSTGRES_DB", "hragent")
    auth = f"{user}:{password}" if password else user
    return f"postgresql://{auth}@localhost:5432/{db}"


@dataclass(frozen=True)
class Settings:
    database_url: str
    qdrant_url: str
    qdrant_collection: str
    qdrant_demo_collection: str
    redis_url: str
    openai_api_key: str = field(repr=False)
    openai_model: str
    openai_embedding_model: str
    openai_embedding_dimensions: int | None
    openai_base_url: str
    openai_chat_timeout: float
    openai_embedding_timeout: float
    openai_chat_attempts: int
    openai_seed_attempts: int
    openai_cooldown_seconds: float
    openai_long_cooldown_seconds: float
    openai_input_cost_per_1m: float
    openai_output_cost_per_1m: float
    llm_provider: str
    ollama_enabled: bool
    ollama_base_url: str
    ollama_chat_model: str
    ollama_embedding_model: str
    ollama_embedding_dimensions: int | None
    ollama_timeout: float
    qdrant_reseed_interval: float
    qdrant_recreate_on_mismatch: bool
    cors_origins: tuple[str, ...]
    log_level: str
    minio_endpoint: str = "minio:9000"
    minio_access_key: str = field(default="minioadmin", repr=False)
    minio_secret_key: str = field(default="minioadmin123", repr=False)
    minio_bucket: str = "hr-documents"
    minio_secure: bool = False
    migrations_path: str = "/app/migrations"
    local_storage_dir: str = "/tmp/hr-docs"
    max_upload_mb: int = 25
    redmine_url: str = ""
    redmine_api_key: str = field(default="", repr=False)
    gitlab_url: str = ""
    gitlab_token: str = field(default="", repr=False)

    @property
    def openai_configured(self) -> bool:
        return bool(self.openai_api_key)

    @property
    def offline_dimensions(self) -> int:
        return OFFLINE_EMBEDDING_DIM

    @property
    def expected_openai_dimensions(self) -> int:
        return self.openai_embedding_dimensions or _KNOWN_OPENAI_DIMS.get(self.openai_embedding_model, 1536)

    @property
    def expected_ollama_dimensions(self) -> int:
        return self.ollama_embedding_dimensions or _KNOWN_OLLAMA_DIMS.get(self.ollama_embedding_model, 768)

    @property
    def provider_preference(self) -> str:
        value = (self.llm_provider or LLM_PROVIDER_AUTO).strip().lower()
        if value in {LLM_PROVIDER_AUTO, LLM_PROVIDER_OPENAI, LLM_PROVIDER_OLLAMA}:
            return value
        return LLM_PROVIDER_AUTO


@lru_cache
def get_settings() -> Settings:
    collection = _env("QDRANT_COLLECTION", "hr_policy_knowledge")
    origins = _env("CORS_ORIGINS", "http://localhost:5173,http://127.0.0.1:5173")
    dims = _env_int("OPENAI_EMBEDDING_DIMENSIONS", 0)
    ollama_dims = _env_int("OLLAMA_EMBEDDING_DIMENSIONS", 0)
    return Settings(
        database_url=_env("DATABASE_URL", _default_database_url()),
        qdrant_url=_env("QDRANT_URL", "http://localhost:6333"),
        qdrant_collection=collection,
        qdrant_demo_collection=_env("QDRANT_DEMO_COLLECTION", f"{collection}_demo"),
        redis_url=_env("REDIS_URL"),  # optional, unused for now
        openai_api_key=_env("OPENAI_API_KEY"),
        openai_model=_env("OPENAI_MODEL", "gpt-4.1-mini"),
        openai_embedding_model=_env("OPENAI_EMBEDDING_MODEL", "text-embedding-3-small"),
        openai_embedding_dimensions=dims or None,
        openai_base_url=_env("OPENAI_BASE_URL", "https://api.openai.com/v1").rstrip("/"),
        openai_chat_timeout=_env_float("OPENAI_CHAT_TIMEOUT", 30),
        openai_embedding_timeout=_env_float("OPENAI_EMBEDDING_TIMEOUT", 20),
        openai_chat_attempts=max(1, _env_int("OPENAI_CHAT_ATTEMPTS", 2)),
        openai_seed_attempts=max(1, _env_int("OPENAI_SEED_ATTEMPTS", 4)),
        openai_cooldown_seconds=_env_float("OPENAI_COOLDOWN_SECONDS", 60),
        openai_long_cooldown_seconds=_env_float("OPENAI_LONG_COOLDOWN_SECONDS", 300),
        openai_input_cost_per_1m=_env_float("OPENAI_INPUT_COST_PER_1M", 0),
        openai_output_cost_per_1m=_env_float("OPENAI_OUTPUT_COST_PER_1M", 0),
        llm_provider=_env("LLM_PROVIDER", LLM_PROVIDER_AUTO).lower(),
        ollama_enabled=_env_bool("OLLAMA_ENABLED", True),
        ollama_base_url=_env("OLLAMA_BASE_URL", "http://localhost:11434").rstrip("/"),
        ollama_chat_model=_env("OLLAMA_CHAT_MODEL", "llama3.2"),
        ollama_embedding_model=_env("OLLAMA_EMBEDDING_MODEL", "nomic-embed-text"),
        ollama_embedding_dimensions=ollama_dims or None,
        ollama_timeout=_env_float("OLLAMA_TIMEOUT", 300),
        qdrant_reseed_interval=_env_float("QDRANT_RESEED_INTERVAL", 120),
        qdrant_recreate_on_mismatch=_env_bool("QDRANT_RECREATE_ON_MISMATCH", False),
        cors_origins=tuple(o.strip() for o in origins.split(",") if o.strip()),
        log_level=_env("LOG_LEVEL", "INFO").upper(),
        minio_endpoint=_env("MINIO_ENDPOINT", "minio:9000"),
        minio_access_key=_env("MINIO_ACCESS_KEY", "minioadmin"),
        minio_secret_key=_env("MINIO_SECRET_KEY", "minioadmin123"),
        minio_bucket=_env("MINIO_BUCKET", "hr-documents"),
        minio_secure=_env_bool("MINIO_SECURE", False),
        migrations_path=_env("MIGRATIONS_PATH", "/app/migrations"),
        local_storage_dir=_env("LOCAL_STORAGE_DIR", "/tmp/hr-docs"),
        max_upload_mb=max(1, _env_int("MAX_UPLOAD_MB", 25)),
        redmine_url=_env("REDMINE_URL"),
        redmine_api_key=_env("REDMINE_API_KEY"),
        gitlab_url=_env("GITLAB_URL"),
        gitlab_token=_env("GITLAB_TOKEN"),
    )
