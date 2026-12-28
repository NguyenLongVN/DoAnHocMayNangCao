import sys
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path

import pytest
from sqlalchemy import text
from sqlalchemy.orm import Session

sys.path.insert(0, str(Path(__file__).resolve().parent))
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.config import settings
from app.scoring.normalizer import (
    _normalize_assignment_question_type,
    load_and_normalize_assignment_observations,
    load_and_normalize_student_class_observations,
)
from app.scoring.replay import replay_student_class_from_db
from integration_helpers import require_pg_engine


def _pg_engine_or_skip():
    return require_pg_engine(settings.database_url)


def test_normalize_assignment_question_type_mapping():
    assert _normalize_assignment_question_type("SINGLE") == "SINGLE"
    assert _normalize_assignment_question_type("TRUE_FALSE") == "SINGLE"
    assert _normalize_assignment_question_type("MULTI") == "MULTI"
    assert _normalize_assignment_question_type("SHORT") == "SHORT"
    assert _normalize_assignment_question_type("ESSAY") == "SHORT"
    assert _normalize_assignment_question_type("FILE") == "SHORT"
    assert _normalize_assignment_question_type(None) == "SHORT"


@pytest.mark.integration_pg
def test_assignment_submissions_and_answers_update_bkt_full_replay():
    engine = _pg_engine_or_skip()
    tag = uuid.uuid4().hex[:8]
    teacher_id = str(uuid.uuid4())
    student_id = str(uuid.uuid4())
    subj_id = str(uuid.uuid4())
    cls_id = str(uuid.uuid4())
    t1_id = str(uuid.uuid4())
    t2_id = str(uuid.uuid4())
    asg_simple_id = str(uuid.uuid4())
    asg_q_id = str(uuid.uuid4())
    asg_draft_id = str(uuid.uuid4())
    aq1_id = str(uuid.uuid4())
    aq2_id = str(uuid.uuid4())
    primary_failed = False

    now = datetime.now(timezone.utc)

    try:
        with Session(engine) as db:
            db.execute(
                text(
                    """
                    INSERT INTO users (id, google_sub, email, full_name, sys_role, status)
                    VALUES (:tid, :tg, :te, 'GV BKT Test', 'TEACHER', 'ACTIVE'),
                           (:sid, :sg, :se, 'HS BKT Test', 'STUDENT', 'ACTIVE')
                    """
                ),
                {
                    "tid": teacher_id,
                    "tg": f"asgt-{tag}",
                    "te": f"asgt-{tag}@gmail.com",
                    "sid": student_id,
                    "sg": f"asgs-{tag}",
                    "se": f"asgs-{tag}@gmail.com",
                },
            )
            db.execute(
                text("INSERT INTO subjects (id, code, name, is_active) VALUES (:id, :code, :name, true)"),
                {"id": subj_id, "code": f"AS{tag}".upper(), "name": f"Mon BKT {tag}"},
            )
            db.execute(
                text(
                    """
                    INSERT INTO classes (id, subject_id, owner_teacher_id, join_code, join_code_expires_at, name, status)
                    VALUES (:cid, :sub, :tid, :jc, now() + interval '7 days', 'Lop BKT Assign', 'ACTIVE')
                    """
                ),
                {"cid": cls_id, "sub": subj_id, "tid": teacher_id, "jc": f"A{tag[:7]}".upper()},
            )
            db.execute(
                text(
                    """
                    INSERT INTO topics (id, subject_id, name, slug, depth, sort_order, is_active)
                    VALUES (:t1, :sub, 'Chu de 1', :s1, 1, 1, true),
                           (:t2, :sub, 'Chu de 2', :s2, 1, 2, true)
                    """
                ),
                {"t1": t1_id, "t2": t2_id, "sub": subj_id, "s1": f"asg-t1-{tag}", "s2": f"asg-t2-{tag}"},
            )

            # 1. Simple file/text assignment mapped to t1 (weight 0.7) and t2 (weight 0.3) -> primary topic MUST be t1
            db.execute(
                text(
                    """
                    INSERT INTO assignments (id, class_id, created_by, title, assignment_type, max_score, status, is_active, row_version)
                    VALUES (:aid, :cid, :tid, 'Bai tap tu luan', 'HOMEWORK', 10.00, 'PUBLISHED', true, 1)
                    """
                ),
                {"aid": asg_simple_id, "cid": cls_id, "tid": teacher_id},
            )
            db.execute(
                text(
                    """
                    INSERT INTO assignment_topics (assignment_id, topic_id, weight)
                    VALUES (:aid, :t1, 0.70), (:aid, :t2, 0.30)
                    """
                ),
                {"aid": asg_simple_id, "t1": t1_id, "t2": t2_id},
            )
            # Older v1 graded 2/10, newer v2 graded 9/10 -> only v2 must count!
            db.execute(
                text(
                    """
                    INSERT INTO submissions (id, assignment_id, student_id, version, scan_status, status, score, submitted_at, graded_at, row_version)
                    VALUES (:s1, :aid, :sid, 1, 'CLEAN', 'GRADED', 2.00, :t_old, :t_old, 1),
                           (:s2, :aid, :sid, 2, 'CLEAN', 'GRADED', 9.00, :t_new, :t_new, 1)
                    """
                ),
                {
                    "s1": str(uuid.uuid4()),
                    "s2": str(uuid.uuid4()),
                    "aid": asg_simple_id,
                    "sid": student_id,
                    "t_old": now - timedelta(days=5),
                    "t_new": now - timedelta(days=3),
                },
            )

            # 2. Structured question-based assignment with 2 graded answers on t1 & t2
            db.execute(
                text(
                    """
                    INSERT INTO assignments (id, class_id, created_by, title, assignment_type, max_score, status, is_active, row_version)
                    VALUES (:aid, :cid, :tid, 'Bai tap cau hoi', 'HOMEWORK', 10.00, 'PUBLISHED', true, 1)
                    """
                ),
                {"aid": asg_q_id, "cid": cls_id, "tid": teacher_id},
            )
            db.execute(
                text(
                    """
                    INSERT INTO assignment_questions (id, assignment_id, topic_id, position, question_type, content, max_points, version, is_active, row_version)
                    VALUES (:q1, :aid, :t1, 1, 'SINGLE', 'Q1', 5.00, 1, true, 1),
                           (:q2, :aid, :t2, 2, 'ESSAY', 'Q2', 5.00, 1, true, 1)
                    """
                ),
                {"q1": aq1_id, "q2": aq2_id, "aid": asg_q_id, "t1": t1_id, "t2": t2_id},
            )
            sub_q_id = str(uuid.uuid4())
            db.execute(
                text(
                    """
                    INSERT INTO submissions (id, assignment_id, student_id, version, scan_status, status, score, submitted_at, graded_at, row_version)
                    VALUES (:sid_sub, :aid, :sid, 1, 'CLEAN', 'GRADED', 5.00, :ts, :ts, 1)
                    """
                ),
                {"sid_sub": sub_q_id, "aid": asg_q_id, "sid": student_id, "ts": now - timedelta(days=1)},
            )
            db.execute(
                text(
                    """
                    INSERT INTO submission_answers (id, submission_id, assignment_question_id, question_version, question_type_snapshot, content_snapshot, max_points_snapshot, grading_status, awarded_points, is_correct)
                    VALUES (:sa1, :sub, :q1, 1, 'SINGLE', 'Q1', 5.00, 'AUTO_GRADED', 5.00, true),
                           (:sa2, :sub, :q2, 1, 'ESSAY', 'Q2', 5.00, 'GRADED', 1.00, false)
                    """
                ),
                {"sa1": str(uuid.uuid4()), "sa2": str(uuid.uuid4()), "sub": sub_q_id, "q1": aq1_id, "q2": aq2_id},
            )

            # 3. Ignored cases: DRAFT and REJECTED submissions must NEVER count
            db.execute(
                text(
                    """
                    INSERT INTO assignments (id, class_id, created_by, title, assignment_type, max_score, status, is_active, row_version)
                    VALUES (:aid, :cid, :tid, 'Bai tap bi bo qua', 'HOMEWORK', 10.00, 'PUBLISHED', true, 1)
                    """
                ),
                {"aid": asg_draft_id, "cid": cls_id, "tid": teacher_id},
            )
            db.execute(
                text("INSERT INTO assignment_topics (assignment_id, topic_id, weight) VALUES (:aid, :t2, 1.00)"),
                {"aid": asg_draft_id, "t2": t2_id},
            )
            db.execute(
                text(
                    """
                    INSERT INTO submissions (id, assignment_id, student_id, version, scan_status, status, score, submitted_at, row_version)
                    VALUES (:s1, :aid, :sid, 1, 'REJECTED', 'GRADED', 10.00, :ts, 1),
                           (:s2, :aid, :sid, 2, 'CLEAN', 'DRAFT', 10.00, :ts, 1)
                    """
                ),
                {"s1": str(uuid.uuid4()), "s2": str(uuid.uuid4()), "aid": asg_draft_id, "sid": student_id, "ts": now},
            )
            db.commit()

            asg_norm = load_and_normalize_assignment_observations(db, student_id, cls_id)
            assert len(asg_norm.issues) == 0
            # Expected: 1 simple submission (t1, correct=1) + 2 question answers (t1 correct=1, t2 correct=0) = 3 obs
            assert len(asg_norm.observations) == 3
            t1_obs = [o for o in asg_norm.observations if o.primary_topic_id == t1_id]
            t2_obs = [o for o in asg_norm.observations if o.primary_topic_id == t2_id]
            assert len(t1_obs) == 2
            assert all(o.correct == 1 for o in t1_obs)
            # Chronological delta_days between day -3 and day -1 must be ~2.0 days
            assert abs(t1_obs[1].delta_days - 2.0) < 0.01
            assert len(t2_obs) == 1
            assert t2_obs[0].correct == 0

            # Combined replay + idempotency check
            norm1, evals1 = replay_student_class_from_db(db, student_id, cls_id)
            norm2, evals2 = replay_student_class_from_db(db, student_id, cls_id)
            assert len(norm1.observations) == 3
            assert evals1[t1_id].total_attempts == 2
            assert evals1[t1_id].correct_count == 2
            assert evals1[t1_id].mastery_score > 0.25  # increased above P(L0)=0.25
            assert evals1[t2_id].total_attempts == 1
            assert evals1[t2_id].correct_count == 0
            assert evals1[t1_id].mastery_score == evals2[t1_id].mastery_score
            assert evals1[t2_id].mastery_score == evals2[t2_id].mastery_score

            # Verify combined loader matches replay loader
            comb = load_and_normalize_student_class_observations(db, student_id, cls_id)
            assert len(comb.observations) == 3
    except Exception:
        primary_failed = True
        raise
    finally:
        try:
            with Session(engine) as db:
                db.execute(text("DELETE FROM classes WHERE id = :cid"), {"cid": cls_id})
                db.execute(text("DELETE FROM topics WHERE id IN (:t1, :t2)"), {"t1": t1_id, "t2": t2_id})
                db.execute(text("DELETE FROM subjects WHERE id = :sid"), {"sid": subj_id})
                db.execute(text("DELETE FROM users WHERE id IN (:t, :s)"), {"t": teacher_id, "s": student_id})
                db.commit()
        except Exception:
            if not primary_failed:
                raise
