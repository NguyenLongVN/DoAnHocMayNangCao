from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

DagValidationStatus = Literal[
    "VALID",
    "EMPTY",
    "INVALID_CYCLE",
    "INVALID_SELF_LOOP",
    "INVALID_MISSING_NODE",
    "INVALID_CROSS_SUBJECT",
    "INVALID_DUPLICATE_EDGE",
]


class TopicMetadata(BaseModel):
    model_config = ConfigDict(frozen=True)

    topic_id: str
    name: str
    subject_id: str | None = None
    is_active: bool = True
    description: str | None = None


class DagEdge(BaseModel):
    model_config = ConfigDict(frozen=True)

    prerequisite_topic_id: str
    topic_id: str
    subject_id: str | None = None


class DagValidationIssue(BaseModel):
    model_config = ConfigDict(frozen=True)

    code: str
    message: str
    topic_ids: list[str] = Field(default_factory=list)


class KnowledgeDagResult(BaseModel):
    model_config = ConfigDict(frozen=True)

    subject_id: str | None = None
    graph_validation_status: DagValidationStatus
    is_valid: bool
    issues: list[DagValidationIssue] = Field(default_factory=list)
    node_ids: list[str] = Field(default_factory=list)
    edges: list[DagEdge] = Field(default_factory=list)
    isolated_topics: list[str] = Field(default_factory=list)
    topological_order: list[str] = Field(default_factory=list)


class RootGap(BaseModel):
    model_config = ConfigDict(frozen=True)

    topic_id: str
    topic_name: str
    mastery_score: float
    confidence_level: float
    bkt_state: str
    has_configured_prerequisites: bool
    affected_topics: list[str] = Field(default_factory=list)
    prerequisite_path: list[list[str]] = Field(default_factory=list)
    reason: str


class DownstreamGap(BaseModel):
    model_config = ConfigDict(frozen=True)

    topic_id: str
    topic_name: str
    mastery_score: float
    confidence_level: float
    bkt_state: str
    weak_prerequisites: list[str] = Field(default_factory=list)
    prerequisite_path: list[list[str]] = Field(default_factory=list)
    reason: str


class TopicStatusSummary(BaseModel):
    model_config = ConfigDict(frozen=True)

    topic_id: str
    topic_name: str
    mastery_score: float
    confidence_level: float
    bkt_state: str
    classification: str
    total_attempts: int
    has_configured_prerequisites: bool
    has_observations: bool


class RootGapAnalysis(BaseModel):
    model_config = ConfigDict(frozen=True)

    student_id: str
    class_id: str
    subject_id: str
    root_gaps: list[RootGap] = Field(default_factory=list)
    downstream_gaps: list[DownstreamGap] = Field(default_factory=list)
    shaky_topics: list[TopicStatusSummary] = Field(default_factory=list)
    insufficient_data_topics: list[TopicStatusSummary] = Field(default_factory=list)
    strong_topics: list[TopicStatusSummary] = Field(default_factory=list)
    recommended_learning_order: list[str] = Field(default_factory=list)
    dag_topological_order: list[str] = Field(default_factory=list)
    graph_validation_status: DagValidationStatus
    graph_issues: list[DagValidationIssue] = Field(default_factory=list)
