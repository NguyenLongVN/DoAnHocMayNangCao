import os
from celery import Celery
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
import redis

from app.config import settings
from app.pipeline import process_ai_job

celery_app = Celery("aiclassroom_ai", broker=settings.celery_broker_url, backend=settings.celery_result_backend)
celery_app.conf.update(
    worker_prefetch_multiplier=int(os.getenv("CELERY_PREFETCH_MULTIPLIER", "1")),
    worker_max_tasks_per_child=int(os.getenv("CELERY_MAX_TASKS_PER_CHILD", "100")),
    task_acks_late=True,
    broker_connection_retry_on_startup=True,
)

_pool_size = int(os.getenv("DB_POOL_SIZE", "3"))
_max_overflow = int(os.getenv("DB_MAX_OVERFLOW", "5"))
_engine = create_engine(
    settings.database_url,
    pool_pre_ping=True,
    pool_size=_pool_size,
    max_overflow=_max_overflow,
    pool_recycle=1800,
)
_SessionLocal = sessionmaker(bind=_engine, autoflush=False, autocommit=False)


@celery_app.task(name="ai.analyze_attempt")
def analyze_job_task(job_id: str) -> dict:
    r = redis.Redis.from_url(settings.redis_url, decode_responses=True)
    with _SessionLocal() as db:
        return process_ai_job(job_id, db, r)
