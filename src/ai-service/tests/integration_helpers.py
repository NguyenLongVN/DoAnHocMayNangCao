import os

import pytest
from sqlalchemy import create_engine, text


def _is_truthy(env_name: str) -> bool:
    return os.getenv(env_name, "").strip().lower() in {"1", "true", "yes", "on"}


def require_pg_engine(database_url: str):
    """Connect to PostgreSQL, or fail/skip according to REQUIRE_POSTGRES_INTEGRATION."""
    engine = create_engine(database_url, pool_pre_ping=True)
    try:
        with engine.connect() as conn:
            conn.execute(text("SELECT 1"))
    except Exception as exc:
        if _is_truthy("REQUIRE_POSTGRES_INTEGRATION"):
            pytest.fail(
                f"PostgreSQL integration required (REQUIRE_POSTGRES_INTEGRATION=1) "
                f"but connection failed: {exc}"
            )
        pytest.skip(f"PostgreSQL unavailable: {exc}")
    return engine


def require_redis_client(redis_module, url: str, *, decode_responses: bool = False):
    """Ping Redis client, or fail/skip according to REQUIRE_REDIS_INTEGRATION."""
    client = redis_module.Redis.from_url(url, decode_responses=decode_responses)
    try:
        client.ping()
    except Exception as exc:
        if _is_truthy("REQUIRE_REDIS_INTEGRATION"):
            pytest.fail(
                f"Redis integration required (REQUIRE_REDIS_INTEGRATION=1) "
                f"but connection failed: {exc}"
            )
        pytest.skip(f"Redis unavailable: {exc}")
    return client
