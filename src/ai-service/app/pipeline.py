from __future__ import annotations

import hashlib
import json
import logging
import re
import uuid
from datetime import datetime, timezone
from typing import Any
from zoneinfo import ZoneInfo
from pydantic import ValidationError
from redis import exceptions as redis_exc
from sqlalchemy import exc as sa_exc, text
from sqlalchemy.orm import Session

try:
    import httpx
    _HTTPX_TRANSIENT: tuple[type[BaseException], ...] = (httpx.TransportError,)
except ImportError:
    _HTTPX_TRANSIENT = ()

from app.anonymizer import build_anonymized_input, strip_pii
from app.config import settings
from app.dag import analyze_root_knowledge_gaps, load_knowledge_dag_from_db
from app.llm_provider import (
    CircuitBreaker,
    GeminiStructuredLlmProvider,
    LearningPathRecommendation,
    LlmProvider,
    build_phase3_fallback_recommendation,
    generate_phase3_recommendations_with_retry,
    recommendation_to_ai_path_output,
)
from app.mastery import TopicMasteryResult
from app.scoring.replay import replay_student_class_from_db

logger = logging.getLogger(__name__)

VN_TZ = ZoneInfo("Asia/Ho_Chi_Minh")
TERMINAL_JOB_STATUSES = ("CANCELLED", "DONE", "FALLBACK", "FAILED")

_PERMANENT_SA_ERRORS = (sa_exc.DataError, sa_exc.IntegrityError, sa_exc.ProgrammingError)
_TRANSIENT_SA_ERRORS = (sa_exc.OperationalError, sa_exc.InterfaceError, sa_exc.TimeoutError)
_SECRET_RE = re.compile(
    r"(?i)\b(bearer\s+[a-z0-9._\-]+|(?:api[_-]?key|token|password|pwd|secret)\s*[:=]\s*[^\s,;]+)"
)


class TransientJobError(Exception):
    """Explicit transient infrastructure error eligible for bounded outbox retry."""


def classify_job_exception(exc: BaseException) -> tuple[bool, str]:
    """Classify runtime exceptions into retryable infrastructure vs permanent logic/data failures."""
    if isinstance(exc, _PERMANENT_SA_ERRORS):
        return False, "NON_RETRYABLE"
    if isinstance(
        exc,
        (
            TransientJobError,
            *_TRANSIENT_SA_ERRORS,
            redis_exc.RedisError,
            TimeoutError,
            ConnectionError,
            *_HTTPX_TRANSIENT,
        ),
    ):
        return True, "RETRYABLE"
    return False, "NON_RETRYABLE"


def sanitize_job_error_message(
    exc: BaseException,
    prefix: str,
    known_names: list[str | None] | None = None,
    max_len: int = 500,
) -> str:
    """Build an investigative error summary stripped of secrets and PII."""
    raw = f"{type(exc).__name__}: {exc}"
    redacted = _SECRET_RE.sub("[REDACTED]", raw)
    cleaned = strip_pii(redacted, known_names)
    msg = f"[{prefix}] {cleaned}".strip()
    return msg[:max_len]


def _for_update_clause(db: Session) -> str:
    return " FOR UPDATE" if (db.bind is not None and db.bind.dialect.name == "postgresql") else ""


def _write_failure_record(
    sess: Session,
    job_id: str,
    exc: BaseException,
    max_retries: int,
    known_names: list[str | None] | None,
) -> dict:
    for_update = _for_update_clause(sess)
    locked_job = sess.execute(
        text(f"SELECT id, status, retry_count FROM ai_analysis_jobs WHERE id = :job_id{for_update}"),
        {"job_id": job_id},
    ).mappings().first()

    if not locked_job:
        return {"status": "NOT_FOUND"}
    if locked_job["status"] in TERMINAL_JOB_STATUSES:
        return {"status": locked_job["status"]}
    if locked_job["status"] != "RUNNING":
        return {"status": locked_job["status"]}

    is_retryable, _ = classify_job_exception(exc)
    cur_retry = int(locked_job["retry_count"] or 0)

    if not is_retryable:
        next_retry = cur_retry + 1
        err_msg = sanitize_job_error_message(exc, f"NON_RETRYABLE retry={next_retry}", known_names)
        sess.execute(
            text(
                """
                UPDATE ai_analysis_jobs
                SET status = 'FAILED',
                    retry_count = :next_retry,
                    error_message = :err_msg,
                    locked_at = NULL,
                    completed_at = now(),
                    updated_at = now()
                WHERE id = :job_id AND status = 'RUNNING'
                """
            ),
            {"job_id": job_id, "next_retry": next_retry, "err_msg": err_msg},
        )
        sess.commit()
        logger.exception("AI job failed permanently (non-retryable): job_id=%s retry_count=%s", job_id, next_retry)
        return {"status": "FAILED", "retry_count": next_retry, "error_category": "NON_RETRYABLE", "error_message": err_msg}

    if cur_retry >= max_retries:
        err_msg = sanitize_job_error_message(exc, f"RETRY_EXHAUSTED {cur_retry}/{max_retries}", known_names)
        sess.execute(
            text(
                """
                UPDATE ai_analysis_jobs
                SET status = 'FAILED',
                    retry_count = :cur_retry,
                    error_message = :err_msg,
                    locked_at = NULL,
                    completed_at = now(),
                    updated_at = now()
                WHERE id = :job_id AND status = 'RUNNING'
                """
            ),
            {"job_id": job_id, "cur_retry": cur_retry, "err_msg": err_msg},
        )
        sess.commit()
        logger.exception("AI job failed permanently (retry exhausted): job_id=%s retry_count=%s", job_id, cur_retry)
        return {"status": "FAILED", "retry_count": cur_retry, "error_category": "RETRY_EXHAUSTED", "error_message": err_msg}

    next_retry = cur_retry + 1
    err_msg = sanitize_job_error_message(exc, f"RETRYABLE {next_retry}/{max_retries}", known_names)
    sess.execute(
        text(
            """
            UPDATE ai_analysis_jobs
            SET status = 'PENDING',
                retry_count = :next_retry,
                error_message = :err_msg,
                locked_at = NULL,
                updated_at = now()
            WHERE id = :job_id AND status = 'RUNNING'
            """
        ),
        {"job_id": job_id, "next_retry": next_retry, "err_msg": err_msg},
    )
    sess.commit()
    logger.exception(
        "AI job failed with retryable error; returned to PENDING: job_id=%s retry_count=%s/%s",
        job_id,
        next_retry,
        max_retries,
    )
    return {"status": "PENDING", "retry_count": next_retry, "error_category": "RETRYABLE", "error_message": err_msg}


def _handle_job_failure(
    db: Session,
    job_id: str,
    exc: BaseException,
    max_retries: int,
    known_names: list[str | None] | None = None,
) -> dict:
    db.rollback()
    try:
        return _write_failure_record(db, job_id, exc, max_retries, known_names)
    except Exception:
        if db.bind is None:
            raise
        with Session(bind=db.bind) as fallback_sess:
            return _write_failure_record(fallback_sess, job_id, exc, max_retries, known_names)


def process_ai_job(
    job_id: str,
    db: Session,
    redis_client=None,
    llm_provider: LlmProvider | None = None,
) -> dict:
    cb = CircuitBreaker(redis_client)
    for_update = _for_update_clause(db)

    job = db.execute(
        text(
            f"""
            SELECT id, student_id, class_id, attempt_id, submission_id, status
            FROM ai_analysis_jobs
            WHERE id = :job_id{for_update}
            """
        ),
        {"job_id": job_id},
    ).mappings().first()

    if not job:
        return {"status": "NOT_FOUND"}

    if job["status"] in TERMINAL_JOB_STATUSES:
        return {"status": job["status"]}

    retry_row = db.execute(
        text("SELECT retry_count, locked_at FROM ai_analysis_jobs WHERE id = :job_id"),
        {"job_id": job_id},
    ).mappings().first()

    if job["status"] == "RUNNING" and retry_row is not None and retry_row["locked_at"] is not None:
        raw_locked = retry_row["locked_at"]
        locked_dt = (
            datetime.fromisoformat(raw_locked)
            if isinstance(raw_locked, str)
            else raw_locked
        )
        if locked_dt.tzinfo is None:
            locked_dt = locked_dt.replace(tzinfo=timezone.utc)
        if (datetime.now(timezone.utc) - locked_dt).total_seconds() < 120.0:
            return {"status": "ALREADY_RUNNING"}

    max_retries = settings.ai_job_max_retries
    current_retry_count = int((retry_row["retry_count"] if retry_row else 0) or 0)
    if current_retry_count > max_retries:
        err_msg = f"[RETRY_EXHAUSTED {current_retry_count}/{max_retries}] Exceeded maximum retries prior to execution."
        db.execute(
            text(
                """
                UPDATE ai_analysis_jobs
                SET status = 'FAILED',
                    error_message = COALESCE(NULLIF(error_message, ''), :err_msg),
                    locked_at = NULL,
                    completed_at = now(),
                    updated_at = now()
                WHERE id = :job_id
                """
            ),
            {"job_id": job_id, "err_msg": err_msg},
        )
        db.commit()
        return {"status": "FAILED", "retry_count": current_retry_count, "error_message": err_msg}

    db.execute(
        text("UPDATE ai_analysis_jobs SET status = 'RUNNING', locked_at = now(), updated_at = now() WHERE id = :job_id"),
        {"job_id": job_id},
    )
    db.commit()

    known_names: list[str | None] = []
    try:
        return _execute_running_ai_job(job_id, job, db, redis_client, llm_provider, cb, known_names)
    except Exception as exc:
        return _handle_job_failure(db, job_id, exc, max_retries=max_retries, known_names=known_names)


def build_structured_goal_summary(
    path_schema: Any,
    topic_names: dict[str, str],
) -> str:
    """Serialize summary, strengths, weaknesses, and ADD/REINFORCE topic groups into goal_summary JSON."""
    if path_schema is None:
        return "Chưa có chủ đề hoạt động để tạo lộ trình học tập."

    weaknesses_payload = []
    for w in getattr(path_schema, "weaknesses", []) or []:
        tid = str(getattr(w, "topic_id", "")).strip()
        explanation = str(getattr(w, "explanation", "")).strip()
        mistakes = [str(m).strip() for m in (getattr(w, "common_mistakes", []) or []) if str(m).strip()]
        if not explanation:
            continue
        weaknesses_payload.append(
            {
                "topic_id": tid,
                "topic_name": topic_names.get(tid, ""),
                "explanation": explanation,
                "common_mistakes": mistakes,
            }
        )

    strengths_payload = [
        str(s).strip() for s in (getattr(path_schema, "strengths", []) or []) if str(s).strip()
    ]
    step_groups = {
        str(step.topic_id): str(step.type)
        for step in (getattr(path_schema, "path", []) or [])
        if getattr(step, "topic_id", None) and getattr(step, "type", None) in ("ADD", "REINFORCE")
    }

    payload = {
        "summary": str(path_schema.summary).strip(),
        "strengths": strengths_payload,
        "weaknesses": weaknesses_payload,
        "step_groups": step_groups,
    }
    return json.dumps(payload, ensure_ascii=False)


def _execute_running_ai_job(
    job_id: str,
    job: Any,
    db: Session,
    redis_client,
    llm_provider: LlmProvider | None,
    cb: CircuitBreaker,
    failure_known_names: list[str | None] | None = None,
) -> dict:
    student_id = str(job["student_id"])
    class_id = str(job["class_id"])

    cls_row = db.execute(
        text(
            """
            SELECT c.subject_id, s.name AS subject_name, c.settings, u.full_name, u.email
            FROM classes c
            JOIN subjects s ON s.id = c.subject_id
            JOIN users u ON u.id = :student_id
            WHERE c.id = :class_id
            """
        ),
        {"class_id": class_id, "student_id": student_id},
    ).mappings().first()

    if not cls_row:
        db.execute(
            text(
                """
                UPDATE ai_analysis_jobs
                SET status = 'FAILED',
                    retry_count = retry_count + 1,
                    error_message = '[NON_RETRYABLE] Class or student not found',
                    locked_at = NULL,
                    completed_at = now(),
                    updated_at = now()
                WHERE id = :job_id AND status = 'RUNNING'
                """
            ),
            {"job_id": job_id},
        )
        db.commit()
        return {"status": "FAILED"}

    class_settings = cls_row["settings"] if isinstance(cls_row["settings"], dict) else json.loads(cls_row["settings"] or "{}")
    ai_auto_approve = bool(class_settings.get("ai_auto_approve", False))
    ai_daily_quota = int(class_settings.get("ai_daily_quota", 50))
    subject_id = str(cls_row["subject_id"])
    known_names = [cls_row["full_name"], cls_row["email"]]
    if failure_known_names is not None:
        failure_known_names.extend(known_names)

    # Concurrency guard: serialize BKT replay + mastery writes per (student_id, class_id)
    if db.bind is not None and db.bind.dialect.name == "postgresql":
        db.execute(
            text("SELECT pg_advisory_xact_lock(hashtext('bkt:' || :student_id || ':' || :class_id))"),
            {"student_id": student_id, "class_id": class_id},
        )

    topic_rows = db.execute(
        text("SELECT id, name FROM topics WHERE subject_id = :subject_id AND is_active = true"),
        {"subject_id": subject_id},
    ).mappings().all()
    topic_names = {str(r["id"]): r["name"] for r in topic_rows}

    norm_result, bkt_by_topic = replay_student_class_from_db(db, student_id, class_id)
    for issue in norm_result.issues:
        logger.warning(
            "BKT data quality issue [%s] source_id=%s: %s",
            issue.code,
            issue.source_id,
            issue.message,
        )

    masteries: dict[str, TopicMasteryResult] = {}
    for tid in topic_names:
        ev = bkt_by_topic.get(tid)
        if ev is None:
            continue
        res = TopicMasteryResult(
            topic_id=tid,
            mastery_score=ev.mastery_score,
            previous_mastery_score=ev.previous_mastery_score,
            trend=ev.trend,
            confidence_level=ev.confidence_level,
            classification=ev.classification,
            total_attempts=ev.total_attempts,
            correct_count=ev.correct_count,
        )
        masteries[tid] = res
        strong_cnt = ev.consecutive_strong_count
        db.execute(
            text(
                """
                INSERT INTO student_topic_mastery
                    (id, student_id, class_id, topic_id, mastery_score, previous_mastery_score, trend,
                     consecutive_strong_count, confidence_level, total_attempts, correct_count, last_assessed_at, updated_at)
                VALUES
                    (gen_random_uuid(), :student_id, :class_id, :topic_id, :mastery, :prev, :trend,
                     :strong_cnt, :conf, :total, :correct, now(), now())
                ON CONFLICT (student_id, class_id, topic_id) DO UPDATE
                SET previous_mastery_score = EXCLUDED.previous_mastery_score,
                    mastery_score = EXCLUDED.mastery_score,
                    trend = EXCLUDED.trend,
                    consecutive_strong_count = EXCLUDED.consecutive_strong_count,
                    confidence_level = EXCLUDED.confidence_level,
                    total_attempts = EXCLUDED.total_attempts,
                    correct_count = EXCLUDED.correct_count,
                    last_assessed_at = now(),
                    updated_at = now()
                """
            ),
            {
                "student_id": student_id,
                "class_id": class_id,
                "topic_id": tid,
                "mastery": res.mastery_score,
                "prev": res.previous_mastery_score,
                "trend": res.trend,
                "strong_cnt": strong_cnt,
                "conf": res.confidence_level,
                "total": res.total_attempts,
                "correct": res.correct_count,
            },
        )
        # UC-05: auto-complete learning path items when Mastery >= 0.80 two consecutive times
        if strong_cnt >= 2:
            db.execute(
                text(
                    """
                    UPDATE learning_path_items lpi
                    SET status = 'COMPLETED', completed_at = now(), updated_at = now()
                    FROM learning_paths lp
                    WHERE lp.id = lpi.learning_path_id
                      AND lp.student_id = :student_id
                      AND lp.class_id = :class_id
                      AND lp.status = 'PUBLISHED'
                      AND lpi.topic_id = :topic_id
                      AND lpi.status <> 'COMPLETED'
                    """
                ),
                {"student_id": student_id, "class_id": class_id, "topic_id": tid},
            )

    # Phase 3.1: Build & validate Knowledge DAG from database for subject_id
    dag = load_knowledge_dag_from_db(db, subject_id)
    if not dag.is_valid:
        logger.warning(
            "Job %s: invalid Knowledge DAG (%s) for subject_id=%s; issues=%s",
            job_id,
            dag.validation.graph_validation_status,
            subject_id,
            [i.code for i in dag.validation.issues],
        )

    prereqs_by_topic: dict[str, list[str]] = {}
    prerequisite_edges: list[tuple[str, str]] = []
    for edge in dag.validation.edges:
        prereqs_by_topic.setdefault(edge.topic_id, []).append(edge.prerequisite_topic_id)
        prerequisite_edges.append((edge.prerequisite_topic_id, edge.topic_id))

    # Phase 3.2: Analyze Root Knowledge Gaps using BKT evaluations + validated DAG
    root_gap_analysis = analyze_root_knowledge_gaps(
        student_id=student_id,
        class_id=class_id,
        subject_id=subject_id,
        evaluations=bkt_by_topic,
        dag=dag,
        topic_names=topic_names,
    )
    root_gaps = [g.topic_id for g in root_gap_analysis.root_gaps]
    actionable_order = list(root_gap_analysis.recommended_learning_order)
    topo_order = list(root_gap_analysis.dag_topological_order or actionable_order or sorted(masteries.keys()))

    mat_rows = db.execute(
        text(
            """
            SELECT m.id, m.title, array_agg(mt.topic_id) AS topic_ids
            FROM materials m
            JOIN material_topics mt ON mt.material_id = m.id
            WHERE m.class_id = :class_id AND m.is_active = true AND m.scan_status = 'CLEAN'
            GROUP BY m.id, m.title
            """
        ),
        {"class_id": class_id},
    ).mappings().all()
    available_materials = [
        {"material_id": str(r["id"]), "title": r["title"], "topic_ids": [str(t) for t in r["topic_ids"]]}
        for r in mat_rows
    ]

    quiz_rows = db.execute(
        text("SELECT id, title FROM quizzes WHERE class_id = :class_id AND status = 'PUBLISHED'"),
        {"class_id": class_id},
    ).mappings().all()
    pool_topics = actionable_order[:3] if actionable_order else topo_order[:3]
    practice_pool = [
        {"set_id": str(q["id"]), "topic_id": tid, "difficulty": 1, "size": 5}
        for q in quiz_rows
        for tid in pool_topics
    ]

    topics_payload = [
        {
            "topic_id": tid,
            "name": topic_names.get(tid, ""),
            "mastery": res.mastery_score,
            "status": res.classification,
            "confidence": res.confidence_level,
            "trend": res.trend,
            "top_errors": [],
            "prerequisites": prereqs_by_topic.get(tid, []),
        }
        for tid, res in sorted(masteries.items())
    ]
    topic_status_map = {t["topic_id"]: t["status"] for t in topics_payload}

    anonymized = build_anonymized_input(
        student_id=student_id,
        salt=settings.anonymization_salt,
        subject_name=cls_row["subject_name"],
        topics_payload=topics_payload,
        root_gaps=root_gaps,
        available_materials=available_materials,
        practice_pool=practice_pool,
        known_names=known_names,
        prompt_version="path-v2-dag",
        root_gap_analysis=root_gap_analysis.model_dump(mode="json"),
        recommended_learning_order=actionable_order,
        prerequisite_edges=prerequisite_edges,
    )

    fp_data = {
        "prompt_version": "path-v2-dag",
        "graph_validation_status": root_gap_analysis.graph_validation_status,
        "topics": [
            (
                t["topic_id"],
                round(round(t["mastery"] / 0.05) * 0.05, 2),
                t["status"],
                1 if t["trend"] > 0 else (-1 if t["trend"] < 0 else 0),
            )
            for t in topics_payload
        ],
        "root_gaps": root_gaps,
        "downstream_gaps": [d.topic_id for d in root_gap_analysis.downstream_gaps],
        "recommended_learning_order": actionable_order,
    }
    fingerprint = hashlib.sha256(json.dumps(fp_data, sort_keys=True).encode("utf-8")).hexdigest()

    has_actionable_data = bool(
        root_gap_analysis.root_gaps
        or root_gap_analysis.downstream_gaps
        or root_gap_analysis.shaky_topics
    )

    all_topics_strong = (
        bool(root_gap_analysis.strong_topics)
        and not has_actionable_data
        and not root_gap_analysis.insufficient_data_topics
    )

    quota_remaining = ai_daily_quota
    vn_today = datetime.now(VN_TZ).strftime("%Y%m%d")
    cached_rec: LearningPathRecommendation | None = None
    if redis_client is not None and has_actionable_data:
        cached_raw = redis_client.get(f"ai:cache:{fingerprint}")
        if cached_raw:
            try:
                candidate = LearningPathRecommendation.model_validate(json.loads(cached_raw))
                if not candidate.fallback_used and all(
                    r.topic_id in topic_names for r in candidate.recommendations
                ):
                    cached_rec = candidate
            except Exception:
                cached_rec = None
        used = int(redis_client.get(f"ai:quota:{class_id}:{vn_today}") or 0)
        quota_remaining = max(0, ai_daily_quota - used)

    validation_notes: list[str] = []
    if not topics_payload:
        path_rec = None
        path_schema = None
        source = "RULE_BASED"
        llm_status = "SKIPPED_NO_ACTIONABLE_DATA"
    elif cached_rec is not None:
        path_rec = cached_rec
        path_schema = recommendation_to_ai_path_output(path_rec, topic_status_map)
        source = "AI"
        llm_status = "AI_SUCCESS"
    elif all_topics_strong:
        # All topics mastered (STRONG): no GAP/SHAKY, no LLM error -> DONE with MAINTENANCE recommendations
        path_rec = build_phase3_fallback_recommendation(
            anonymized,
            topo_order,
            fallback_used=False,
            maintenance_only=True,
        )
        path_schema = recommendation_to_ai_path_output(path_rec, topic_status_map)
        source = "RULE_BASED"
        llm_status = "SKIPPED_ALL_STRONG"
    elif not has_actionable_data:
        # Only INSUFFICIENT_DATA topics: do not call Gemini; emit diagnostic recommendations
        path_rec = build_phase3_fallback_recommendation(anonymized, topo_order)
        path_schema = recommendation_to_ai_path_output(path_rec, topic_status_map)
        source = "RULE_BASED"
        llm_status = "SKIPPED_NO_ACTIONABLE_DATA"
    else:
        effective_provider: LlmProvider | None = llm_provider
        if effective_provider is None and settings.gemini_api_key.strip():
            effective_provider = GeminiStructuredLlmProvider()
        path_rec, path_schema, source, validation_notes = generate_phase3_recommendations_with_retry(
            anonymized_input=anonymized,
            provider=effective_provider,
            valid_topic_ids=set(topic_names.keys()),
            valid_material_ids={m["material_id"] for m in available_materials},
            valid_practice_set_ids={p["set_id"] for p in practice_pool},
            topo_order=topo_order,
            quota_remaining=quota_remaining,
            circuit_breaker=cb,
            known_names=known_names,
        )
        llm_status = "AI_SUCCESS" if (source == "AI" and not path_rec.fallback_used) else "FALLBACK_RULE_BASED"
        if redis_client is not None and source == "AI" and not path_rec.fallback_used:
            redis_client.setex(f"ai:cache:{fingerprint}", 7 * 86400, path_rec.model_dump_json())
            q_key = f"ai:quota:{class_id}:{vn_today}"
            redis_client.incr(q_key)
            redis_client.expire(q_key, 48 * 3600)

    db.execute(
        text("SELECT pg_advisory_xact_lock(hashtext('lp:' || :student_id || ':' || :class_id))"),
        {"student_id": student_id, "class_id": class_id},
    )

    existing_lp = db.execute(
        text("SELECT id FROM learning_paths WHERE generated_by_job_id = :job_id LIMIT 1"),
        {"job_id": job_id},
    ).mappings().first()

    items_count = len(path_schema.path) if path_schema is not None else 0
    if existing_lp is not None:
        lp_id = str(existing_lp["id"])
    else:
        has_teacher_published = (
            db.execute(
                text(
                    """
                    SELECT 1 FROM learning_paths
                    WHERE student_id = :student_id
                      AND class_id = :class_id
                      AND status = 'PUBLISHED'
                      AND source = 'TEACHER_EDITED'
                    LIMIT 1
                    """
                ),
                {"student_id": student_id, "class_id": class_id},
            ).scalar()
            is not None
        )
        # Never overwrite or compete with a teacher-edited PUBLISHED learning path
        target_status = "PUBLISHED" if (ai_auto_approve and not has_teacher_published) else "DRAFT"
        if target_status == "PUBLISHED":
            db.execute(
                text(
                    """
                    UPDATE learning_paths
                    SET status = 'SUPERSEDED', updated_at = now()
                    WHERE student_id = :student_id
                      AND class_id = :class_id
                      AND status = 'PUBLISHED'
                      AND source <> 'TEACHER_EDITED'
                    """
                ),
                {"student_id": student_id, "class_id": class_id},
            )

        lp_id = str(uuid.uuid4())
        mastery_snapshot_json = json.dumps({t["topic_id"]: t["mastery"] for t in topics_payload})
        goal_summary = build_structured_goal_summary(path_schema, topic_names)
        db.execute(
            text(
                """
                INSERT INTO learning_paths
                    (id, student_id, class_id, generated_by_job_id, title, goal_summary, status, source, mastery_snapshot, fingerprint, published_at, row_version, created_at, updated_at)
                VALUES
                    (:id, :student_id, :class_id, :job_id, :title, :goal, :status, :source, CAST(:mastery_snap AS jsonb), :fp,
                     CASE WHEN :is_published THEN now() ELSE NULL END, 1, now(), now())
                """
            ),
            {
                "id": lp_id,
                "student_id": student_id,
                "class_id": class_id,
                "job_id": job_id,
                "title": "Lộ trình học tập cá nhân hóa",
                "goal": goal_summary,
                "status": target_status,
                "is_published": target_status == "PUBLISHED",
                "source": source,
                "mastery_snap": mastery_snapshot_json,
                "fp": fingerprint,
            },
        )

        if path_schema is not None:
            for step in path_schema.path:
                mat_id = step.material_ids[0] if step.material_ids else None
                quiz_id = step.practice_set_ids[0] if step.practice_set_ids else None
                item_type = "REVIEW_MATERIAL" if mat_id else "PRACTICE_QUIZ"
                db.execute(
                    text(
                        """
                        INSERT INTO learning_path_items
                            (id, learning_path_id, topic_id, target_material_id, target_quiz_id, item_type, priority_order, reason, status, created_at, updated_at)
                        VALUES
                            (gen_random_uuid(), :lp_id, :topic_id, :mat_id, :quiz_id, :item_type, :prio, :reason, 'TODO', now(), now())
                        """
                    ),
                    {
                        "lp_id": lp_id,
                        "topic_id": step.topic_id,
                        "mat_id": mat_id,
                        "quiz_id": quiz_id,
                        "item_type": item_type,
                        "prio": step.order,
                        "reason": step.reason,
                    },
                )

    final_job_status = "DONE" if (source == "AI" or llm_status == "SKIPPED_ALL_STRONG") else "FALLBACK"
    recommendation_types = [r.recommendation_type for r in path_rec.recommendations] if path_rec is not None else []
    result_summary_payload = {
        "learning_path_id": lp_id,
        "source": source,
        "llm_status": llm_status,
        "fallback_used": bool(path_rec.fallback_used) if path_rec is not None else True,
        "recommendation_types": recommendation_types,
        "dag_validation_status": root_gap_analysis.graph_validation_status,
        "root_gaps_count": len(root_gap_analysis.root_gaps),
        "downstream_gaps_count": len(root_gap_analysis.downstream_gaps),
        "shaky_topics_count": len(root_gap_analysis.shaky_topics),
        "insufficient_data_count": len(root_gap_analysis.insufficient_data_topics),
        "validation_notes": validation_notes,
        "items_count": items_count,
    }
    db.execute(
        text(
            """
            UPDATE ai_analysis_jobs
            SET status = :status,
                input_anonymized = CAST(:anon AS jsonb),
                fingerprint = :fp,
                result_summary = CAST(:summary AS jsonb),
                error_message = NULL,
                locked_at = NULL,
                completed_at = now(),
                updated_at = now()
            WHERE id = :job_id
            """
        ),
        {
            "job_id": job_id,
            "status": final_job_status,
            "anon": json.dumps(anonymized),
            "fp": fingerprint,
            "summary": json.dumps(result_summary_payload),
        },
    )
    db.commit()
    logger.info(
        "AI job completed: job_id=%s student_ref=%s subject_id=%s dag_status=%s llm_status=%s fallback_used=%s validation_notes=%s",
        job_id,
        anonymized.get("student_ref"),
        subject_id,
        root_gap_analysis.graph_validation_status,
        llm_status,
        result_summary_payload["fallback_used"],
        validation_notes,
    )
    return {
        "status": final_job_status,
        "learning_path_id": lp_id,
        "source": source,
        "llm_status": llm_status,
        "fallback_used": result_summary_payload["fallback_used"],
        "recommendation_types": recommendation_types,
        "dag_validation_status": root_gap_analysis.graph_validation_status,
    }
