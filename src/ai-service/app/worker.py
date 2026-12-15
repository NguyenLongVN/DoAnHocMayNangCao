import os
from celery import Celery
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
import redis

from app.config import settings
from app.pipeline import process_ai_job

celery_app = Celery("aiclassroom_ai", broker=settings.celery_broker_url, backend=settings.celery_result_backend)

_engine = create_engine(settings.database_url, pool_pre_ping=True)
_SessionLocal = sessionmaker(bind=_engine, autoflush=False, autocommit=False)


@celery_app.task(name="ai.analyze_attempt")
def analyze_job_task(job_id: str) -> dict:
    r = redis.Redis.from_url(settings.redis_url, decode_responses=True)
    with _SessionLocal() as db:
        return process_ai_job(job_id, db, r)
