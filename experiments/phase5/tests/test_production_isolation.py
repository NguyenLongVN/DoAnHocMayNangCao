from __future__ import annotations

import json
import sys
from pathlib import Path

import numpy as np
import pytest

EXP_ROOT = Path(__file__).resolve().parents[1]
REPO_ROOT = EXP_ROOT.parents[1]
AI_SERVICE_ROOT = REPO_ROOT / "src" / "ai-service"

for p in (str(EXP_ROOT), str(AI_SERVICE_ROOT)):
    if p not in sys.path:
        sys.path.insert(0, p)

from app.config import settings
from app.scoring.bkt_engine import BktParams as ProdBktParams
from app.scoring.bkt_engine import step_bkt as prod_step_bkt
from bkt.forward_backward import forward_backward_sequence
from bkt.schemas import Bkt4Params, SequenceData


def test_production_bkt_baseline_params_and_formula_equivalence() -> None:
    # Verify production baseline parameters are completely unchanged
    assert settings.bkt_p_l0 == 0.25
    assert settings.bkt_p_t == 0.15
    assert settings.bkt_p_g == 0.25
    assert settings.bkt_p_s == 0.10
    assert settings.bkt_p_f == 0.03
    assert settings.bkt_correct_threshold == 0.70

    # Verify mathematical equivalence between Phase 5 Stage 3 Forward pass (prior_mastery)
    # and production step_bkt when P(F)=0.0 on binary sequence
    prod_p = ProdBktParams(p_l0=0.25, p_t=0.15, p_g=0.25, p_s=0.10, p_f=0.0)
    exp_p = Bkt4Params(p_l0=0.25, p_t=0.15, p_g=0.25, p_s=0.10)
    obs_seq = [1, 0, 1, 1, 0, 1]

    prod_priors = []
    cur = prod_p.p_l0
    for idx, y in enumerate(obs_seq):
        prod_priors.append(cur)
        tr = prod_step_bkt(cur, y, delta_days=0.0, params=prod_p, is_first_observation=(idx == 0))
        cur = tr.p_after_learn

    seq = SequenceData(
        student_id=1,
        skill_id=1,
        student_interaction_index=np.arange(1, len(obs_seq) + 1, dtype=np.int64),
        correct=np.array(obs_seq, dtype=np.int8),
        label_observed=np.ones(len(obs_seq), dtype=np.bool_),
    )
    fb = forward_backward_sequence(seq, exp_p, missing_label_transition="learn")
    np.testing.assert_allclose(fb.prior_mastery, np.array(prod_priors), atol=1e-12)


def test_stage_1_and_stage_2_artifacts_intact() -> None:
    c11_summary = EXP_ROOT / "outputs" / "assistments" / "split_metadata" / "checkpoint1_1_summary.json"
    c12_summary = EXP_ROOT / "outputs" / "checkpoint_1_2" / "metadata" / "sequence_summary.json"
    if c11_summary.exists():
        with open(c11_summary, "r", encoding="utf-8") as f:
            s11 = json.load(f)
        assert s11["validation"]["rows"] == 708631
        assert s11["common_cohort"]["students_common_eligible"] == 19350
    if c12_summary.exists():
        with open(c12_summary, "r", encoding="utf-8") as f:
            s12 = json.load(f)
        assert s12["timeline_a_stats"]["rows"] == 707954
        assert s12["timeline_b_stats"]["unlabeled_fractional_rows"] == 24643
