import json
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
from app.llm_schemas import AiPathOutputSchema, PathStepSchema, WeaknessSchema
from app.pipeline import build_structured_goal_summary, process_ai_job
from integration_helpers import require_pg_engine


def test_build_structured_goal_summary_preserves_strengths_weaknesses_and_step_groups():
    schema = AiPathOutputSchema(
        summary="Cần ôn tập kiến thức nền trước khi luyện nâng cao.",
        strengths=["Nắm vững chủ đề Số học cơ bản."],
        weaknesses=[
            WeaknessSchema(
                topic_id="t1",
                explanation="Chưa vững cách biến đổi phương trình bậc nhất.",
                common_mistakes=["Nhầm dấu khi chuyển vế"],
            )
        ],
        path=[
            PathStepSchema(order=1, type="ADD", topic_id="t1", reason="Bổ sung kiến thức gốc"),
            PathStepSchema(order=2, type="REINFORCE", topic_id="t2", reason="Củng cố chủ đề chưa vững"),
        ],
    )
    raw = build_structured_goal_summary(schema, {"t1": "Phương trình bậc nhất", "t2": "Hàm số bậc nhất"})
    parsed = json.loads(raw)

    assert parsed["summary"] == "Cần ôn tập kiến thức nền trước khi luyện nâng cao."
    assert parsed["strengths"] == ["Nắm vững chủ đề Số học cơ bản."]
    assert len(parsed["weaknesses"]) == 1
    assert parsed["weaknesses"][0]["topic_id"] == "t1"
    assert parsed["weaknesses"][0]["topic_name"] == "Phương trình bậc nhất"
    assert parsed["weaknesses"][0]["common_mistakes"] == ["Nhầm dấu khi chuyển vế"]
    assert parsed["step_groups"] == {"t1": "ADD", "t2": "REINFORCE"}


@pytest.mark.integration_pg
def test_process_ai_job_persists_structured_goal_summary_in_postgres():
    engine = require_pg_engine(settings.database_url)
    tag = uuid.uuid4().hex[:8]
    teacher_id = str(uuid.uuid4())
    student_id = str(uuid.uuid4())
    subj_id = str(uuid.uuid4())
    cls_id = str(uuid.uuid4())
    t_strong = str(uuid.uuid4())
    t_gap = str(uuid.uuid4())
    t_shaky = str(uuid.uuid4())
    quiz_id = str(uuid.uuid4())
    job_id = str(uuid.uuid4())
    q_ids = [str(uuid.uuid4()) for _ in range(9)]
    primary_failed = False

    try:
        with Session(engine) as db:
            db.execute(
                text(
                    """
                    INSERT INTO users (id, google_sub, email, full_name, sys_role, status)
                    VALUES (:tid, :tg, :te, 'GV Insights', 'TEACHER', 'ACTIVE'),
                           (:sid, :sg, :se, 'HS Insights', 'STUDENT', 'ACTIVE')
                    """
                ),
                {
                    "tid": teacher_id,
                    "tg": f"inst-{tag}",
                    "te": f"inst-{tag}@gmail.com",
                    "sid": student_id,
                    "sg": f"inss-{tag}",
                    "se": f"inss-{tag}@gmail.com",
                },
            )
            db.execute(
                text("INSERT INTO subjects (id, code, name, is_active) VALUES (:id, :code, :name, true)"),
                {"id": subj_id, "code": f"IN{tag}".upper(), "name": f"Mon Insights {tag}"},
            )
            db.execute(
                text(
                    """
                    INSERT INTO classes (id, subject_id, owner_teacher_id, join_code, join_code_expires_at, name, status)
                    VALUES (:cid, :sub, :tid, :jc, now() + interval '7 days', 'Lop Insights', 'ACTIVE')
                    """
                ),
                {"cid": cls_id, "sub": subj_id, "tid": teacher_id, "jc": f"I{tag[:7]}".upper()},
            )
            db.execute(
                text(
                    """
                    INSERT INTO topics (id, subject_id, name, slug, depth, sort_order, is_active)
                    VALUES (:ts, :sub, 'Chu de Manh', :ss, 1, 1, true),
                           (:tg, :sub, 'Chu de Hong', :sg, 1, 2, true),
                           (:tk, :sub, 'Chu de Chua Vung', :sk, 1, 3, true)
                    """
                ),
                {
                    "ts": t_strong,
                    "tg": t_gap,
                    "tk": t_shaky,
                    "sub": subj_id,
                    "ss": f"ins-s-{tag}",
                    "sg": f"ins-g-{tag}",
                    "sk": f"ins-k-{tag}",
                },
            )
            for idx, qid in enumerate(q_ids):
                db.execute(
                    text(
                        """
                        INSERT INTO questions (id, subject_id, created_by, type, content, difficulty, status, visibility)
                        VALUES (:qid, :sub, :tid, 'SINGLE', :c, 2, 'ACTIVE', 'PRIVATE')
                        """
                    ),
                    {"qid": qid, "sub": subj_id, "tid": teacher_id, "c": f"Q {idx}"},
                )
            db.execute(
                text(
                    """
                    INSERT INTO quizzes (id, class_id, created_by, title, selection_mode, max_score, duration_minutes, status)
                    VALUES (:qz, :cid, :tid, 'Quiz Insights', 'MANUAL', 10, 30, 'PUBLISHED')
                    """
                ),
                {"qz": quiz_id, "cid": cls_id, "tid": teacher_id},
            )

            now = datetime.now(timezone.utc)
            opts = '[{"id":"00000000-0000-0000-0000-000000000001","label":"A","content":"1"}]'
            # Seed STRONG (6 correct), GAP (6 wrong), SHAKY (alternating 6)
            data_plan = [
                (t_strong, [1.0, 1.0, 1.0, 1.0, 1.0, 1.0], 0),
                (t_gap, [0.0, 0.0, 0.0, 0.0, 0.0, 0.0], 3),
                (t_shaky, [1.0, 1.0, 1.0, 0.0], 6),
            ]
            att_num = 0
            for tid, scores, q_offset in data_plan:
                for i, pts in enumerate(scores):
                    att_num += 1
                    att_id = str(uuid.uuid4())
                    snap_id = str(uuid.uuid4())
                    sub_ts = now - timedelta(days=6 - i, minutes=att_num)
                    db.execute(
                        text(
                            """
                            INSERT INTO quiz_attempts (id, quiz_id, student_id, attempt_number, attempt_mode, seed, status, started_at, deadline_at, submitted_at, max_score, decision)
                            VALUES (:aa, :qz, :sid, :num, 'GRADED', :seed, 'SUBMITTED', :st, :dl, :sub, 1, 'VALID')
                            """
                        ),
                        {
                            "aa": att_id,
                            "qz": quiz_id,
                            "sid": student_id,
                            "num": att_num,
                            "seed": f"in{att_num}",
                            "st": sub_ts - timedelta(minutes=5),
                            "dl": sub_ts + timedelta(minutes=5),
                            "sub": sub_ts,
                        },
                    )
                    tw = json.dumps([{"topic_id": tid, "weight": 1.0}])
                    db.execute(
                        text(
                            """
                            INSERT INTO attempt_question_snapshots (id, attempt_id, source_question_id, position, type, content_snapshot, options_snapshot, max_points, topic_weights_snapshot)
                            VALUES (:sa, :aa, :qid, 1, 'SINGLE', 'Q', CAST(:opts AS jsonb), 1.00, CAST(:tw AS jsonb))
                            """
                        ),
                        {"sa": snap_id, "aa": att_id, "qid": q_ids[q_offset + (i % 3)], "opts": opts, "tw": tw},
                    )
                    db.execute(
                        text(
                            """
                            INSERT INTO attempt_answers (id, attempt_id, snapshot_id, status, awarded_points, is_correct)
                            VALUES (:an, :aa, :sa, 'GRADED', :pts, :ok)
                            """
                        ),
                        {"an": str(uuid.uuid4()), "aa": att_id, "sa": snap_id, "pts": pts, "ok": pts >= 0.7},
                    )

            db.execute(
                text("INSERT INTO ai_analysis_jobs (id, student_id, class_id, status) VALUES (:jid, :sid, :cid, 'PENDING')"),
                {"jid": job_id, "sid": student_id, "cid": cls_id},
            )
            db.commit()

            res = process_ai_job(job_id, db, redis_client=None, llm_provider=None)
            assert res["status"] == "FALLBACK"

            raw_goal = db.execute(
                text("SELECT goal_summary FROM learning_paths WHERE id = :id"),
                {"id": res["learning_path_id"]},
            ).scalar()
            parsed = json.loads(raw_goal)
            assert parsed["summary"]
            assert any("Chu de Manh" in s for s in parsed["strengths"])
            weak_ids = {w["topic_id"] for w in parsed["weaknesses"]}
            assert t_gap in weak_ids
            assert parsed["step_groups"].get(t_gap) == "ADD"
            assert parsed["step_groups"].get(t_shaky) == "REINFORCE"
            assert "HS Insights" not in raw_goal
    except Exception:
        primary_failed = True
        raise
    finally:
        try:
            with Session(engine) as db:
                db.execute(text("DELETE FROM learning_paths WHERE class_id = :cid"), {"cid": cls_id})
                db.execute(text("DELETE FROM ai_analysis_jobs WHERE class_id = :cid"), {"cid": cls_id})
                db.execute(text("DELETE FROM student_topic_mastery WHERE class_id = :cid"), {"cid": cls_id})
                db.execute(text("DELETE FROM classes WHERE id = :cid"), {"cid": cls_id})
                for qid in q_ids:
                    db.execute(text("DELETE FROM questions WHERE id = :qid"), {"qid": qid})
                db.execute(
                    text("DELETE FROM topics WHERE id IN (:a, :b, :c)"),
                    {"a": t_strong, "b": t_gap, "c": t_shaky},
                )
                db.execute(text("DELETE FROM subjects WHERE id = :sid"), {"sid": subj_id})
                db.execute(text("DELETE FROM users WHERE id IN (:t, :s)"), {"t": teacher_id, "s": student_id})
                db.commit()
        except Exception:
            if not primary_failed:
                raise
