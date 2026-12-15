import os
from pydantic_settings import BaseSettings


class Settings(BaseSettings):
    database_url: str = os.getenv(
        "DATABASE_URL",
        "postgresql+psycopg://aiclassroom:aiclassroom_dev_pwd@localhost:5434/aiclassroom",
    )
    redis_url: str = os.getenv("REDIS_URL", "redis://:redis_dev_pwd@localhost:6379/0")
    celery_broker_url: str = os.getenv("CELERY_BROKER_URL", "redis://:redis_dev_pwd@localhost:6379/1")
    celery_result_backend: str = os.getenv("CELERY_RESULT_BACKEND", "redis://:redis_dev_pwd@localhost:6379/2")
    ai_internal_api_key: str = os.getenv("AI_INTERNAL_API_KEY", "dev_internal_ai_key")
    anonymization_salt: str = os.getenv("AI_ANON_SALT", "aiclassroom_dev_anon_salt")
    llm_api_key: str = os.getenv("LLM_API_KEY", "")
    llm_model: str = os.getenv("LLM_MODEL", "gpt-4o-mini")
    # Phase 3: Centralized Gemini Structured Output configuration
    gemini_api_key: str = os.getenv("GEMINI_API_KEY", "") or os.getenv("LLM_API_KEY", "")
    gemini_model: str = os.getenv("GEMINI_MODEL") or (
        os.getenv("LLM_MODEL")
        if os.getenv("LLM_MODEL") and "gemini" in os.getenv("LLM_MODEL", "").lower()
        else "gemini-2.5-flash"
    )
    gemini_api_base_url: str = os.getenv(
        "GEMINI_API_BASE_URL",
        "https://generativelanguage.googleapis.com/v1beta",
    )
    gemini_timeout_seconds: float = float(os.getenv("GEMINI_TIMEOUT_SECONDS", "20.0"))
    gemini_temperature: float = float(os.getenv("GEMINI_TEMPERATURE", "0.2"))
    bkt_correct_threshold: float = float(os.getenv("BKT_CORRECT_THRESHOLD", "0.70"))

    # Phase 2: BKT 4 Parameters + Forget + Confidence + Classification thresholds
    bkt_p_l0: float = float(os.getenv("BKT_P_L0", "0.25"))
    bkt_p_t: float = float(os.getenv("BKT_P_T", "0.15"))
    bkt_p_g: float = float(os.getenv("BKT_P_G", "0.25"))
    bkt_p_s: float = float(os.getenv("BKT_P_S", "0.10"))
    bkt_p_f: float = float(os.getenv("BKT_P_F", "0.03"))

    bkt_gap_threshold: float = float(os.getenv("BKT_GAP_THRESHOLD", "0.50"))
    bkt_strong_threshold: float = float(os.getenv("BKT_STRONG_THRESHOLD", "0.80"))
    bkt_min_confidence: float = float(os.getenv("BKT_MIN_CONFIDENCE", "0.30"))

    bkt_confidence_volume_k: float = float(os.getenv("BKT_CONFIDENCE_VOLUME_K", "3.0"))
    bkt_confidence_diversity_k: float = float(os.getenv("BKT_CONFIDENCE_DIVERSITY_K", "3.0"))
    bkt_confidence_diversity_weight: float = float(os.getenv("BKT_CONFIDENCE_DIVERSITY_WEIGHT", "0.50"))
    bkt_confidence_consistency_weight: float = float(os.getenv("BKT_CONFIDENCE_CONSISTENCY_WEIGHT", "0.50"))

    # Phase 4: Material Auto-Tagging (Metadata-based)
    material_tagging_prompt_version: str = os.getenv("MATERIAL_TAGGING_PROMPT_VERSION", "material-tag-v1")
    material_tagging_max_topics: int = int(os.getenv("MATERIAL_TAGGING_MAX_TOPICS", "50"))
    material_tagging_max_suggestions: int = int(os.getenv("MATERIAL_TAGGING_MAX_SUGGESTIONS", "5"))
    material_tagging_timeout_seconds: float = float(os.getenv("MATERIAL_TAGGING_TIMEOUT_SECONDS", "10.0"))
    material_tagging_total_budget_seconds: float = float(os.getenv("MATERIAL_TAGGING_TOTAL_BUDGET_SECONDS", "25.0"))
    material_tagging_max_attempts: int = int(os.getenv("MATERIAL_TAGGING_MAX_ATTEMPTS", "3"))

    # Phase 6 / F-11: AI Analysis Job Retry Policy
    ai_job_max_retries: int = int(os.getenv("AI_JOB_MAX_RETRIES", "3"))


settings = Settings()
