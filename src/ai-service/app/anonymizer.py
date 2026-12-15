from __future__ import annotations

import hashlib
import hmac
import re
from typing import Any

_EMAIL_RE = re.compile(r"[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}", re.IGNORECASE)
_URL_RE = re.compile(r"https?://\S+", re.IGNORECASE)
_PHONE_RE = re.compile(r"(?:\+?\d{1,3}[\s.-]?)?(?:\(?\d{2,4}\)?[\s.-]?)?\d{3,4}[\s.-]?\d{3,4}")
_LONG_DIGITS_RE = re.compile(r"\b\d{9,14}\b")


def anonymize_student_ref(student_id: str, salt: str) -> str:
    digest = hmac.new(salt.encode("utf-8"), student_id.encode("utf-8"), hashlib.sha256).hexdigest()
    return f"stu_{digest[:12]}"


def strip_pii(text: str | None, known_names: list[str] | None = None) -> str:
    if not text:
        return ""
    cleaned = _EMAIL_RE.sub("[EMAIL_REDACTED]", text)
    cleaned = _URL_RE.sub("[URL_REDACTED]", cleaned)
    cleaned = _PHONE_RE.sub(
        lambda m: "[PHONE_REDACTED]" if sum(c.isdigit() for c in m.group(0)) >= 8 else m.group(0),
        cleaned,
    )
    cleaned = _LONG_DIGITS_RE.sub("[ID_REDACTED]", cleaned)
    if known_names:
        for name in known_names:
            if name and len(name.strip()) >= 2:
                cleaned = re.sub(re.escape(name.strip()), "[STUDENT]", cleaned, flags=re.IGNORECASE)
    return cleaned


def build_anonymized_input(
    student_id: str,
    salt: str,
    subject_name: str,
    topics_payload: list[dict[str, Any]],
    root_gaps: list[str],
    available_materials: list[dict[str, Any]],
    practice_pool: list[dict[str, Any]],
    known_names: list[str] | None = None,
    prompt_version: str = "path-v1",
    root_gap_analysis: dict[str, Any] | None = None,
    recommended_learning_order: list[str] | None = None,
    prerequisite_edges: list[tuple[str, str]] | None = None,
) -> dict[str, Any]:
    """Builds anonymized JSON payload with zero PII (Section 5.3 + Phase 3 DAG context)."""
    payload: dict[str, Any] = {
        "prompt_version": prompt_version,
        "student_ref": anonymize_student_ref(student_id, salt),
        "subject": strip_pii(subject_name, known_names),
        "language": "vi",
        "topics": [
            {
                "topic_id": t["topic_id"],
                "name": strip_pii(t["name"], known_names),
                "mastery": t["mastery"],
                "status": t["status"],
                "confidence": t["confidence"],
                "trend": t["trend"],
                "top_errors": [strip_pii(err, known_names) for err in t.get("top_errors", [])],
                "prerequisites": t.get("prerequisites", []),
            }
            for t in topics_payload
        ],
        "root_gaps": root_gaps,
        "available_materials": [
            {
                "material_id": m["material_id"],
                "title": strip_pii(m["title"], known_names),
                "topic_ids": m["topic_ids"],
            }
            for m in available_materials
        ],
        "practice_pool": [
            {
                "set_id": p["set_id"],
                "topic_id": p["topic_id"],
                "difficulty": p["difficulty"],
                "size": p["size"],
            }
            for p in practice_pool
        ],
    }

    if recommended_learning_order is not None:
        payload["recommended_learning_order"] = list(recommended_learning_order)
    if prerequisite_edges is not None:
        payload["prerequisite_edges"] = [
            {"prerequisite_topic_id": p, "topic_id": c} for p, c in prerequisite_edges
        ]
    if root_gap_analysis is not None:
        payload["root_gap_analysis"] = {
            "graph_validation_status": root_gap_analysis.get("graph_validation_status", "VALID"),
            "root_gaps": [
                {
                    "topic_id": g["topic_id"],
                    "topic_name": strip_pii(g.get("topic_name", ""), known_names),
                    "mastery_score": g["mastery_score"],
                    "confidence_level": g["confidence_level"],
                    "affected_topics": g.get("affected_topics", []),
                    "prerequisite_path": g.get("prerequisite_path", []),
                    "reason": strip_pii(g.get("reason", ""), known_names),
                }
                for g in root_gap_analysis.get("root_gaps", [])
            ],
            "downstream_gaps": [
                {
                    "topic_id": d["topic_id"],
                    "topic_name": strip_pii(d.get("topic_name", ""), known_names),
                    "mastery_score": d["mastery_score"],
                    "confidence_level": d["confidence_level"],
                    "weak_prerequisites": d.get("weak_prerequisites", []),
                    "prerequisite_path": d.get("prerequisite_path", []),
                    "reason": strip_pii(d.get("reason", ""), known_names),
                }
                for d in root_gap_analysis.get("downstream_gaps", [])
            ],
            "shaky_topics": [
                {
                    "topic_id": s["topic_id"],
                    "topic_name": strip_pii(s.get("topic_name", ""), known_names),
                    "mastery_score": s["mastery_score"],
                    "confidence_level": s["confidence_level"],
                }
                for s in root_gap_analysis.get("shaky_topics", [])
            ],
            "insufficient_data_topics": [
                {
                    "topic_id": ins["topic_id"],
                    "topic_name": strip_pii(ins.get("topic_name", ""), known_names),
                    "confidence_level": ins["confidence_level"],
                    "has_observations": ins.get("has_observations", False),
                }
                for ins in root_gap_analysis.get("insufficient_data_topics", [])
            ],
        }
    return payload
