from __future__ import annotations

import itertools
import json
import sys
from pathlib import Path

import numpy as np
import pytest

PHASE5_ROOT = Path(__file__).resolve().parents[1]
REPO_ROOT = PHASE5_ROOT.parents[1]
AI_SERVICE_ROOT = REPO_ROOT / "src" / "ai-service"

for p in (str(PHASE5_ROOT), str(AI_SERVICE_ROOT)):
    if p not in sys.path:
        sys.path.insert(0, p)

from app.scoring.bkt_engine import BktParams, step_bkt  # noqa: E402
from bkt.forward_backward import forward_backward_sequence  # noqa: E402
from bkt.forget_em import (  # noqa: E402
    Bkt5Params,
    ForgetEmConfig,
    ForgetSequenceData,
    batched_forward_backward_5param,
    check_5param_constraints,
    evaluate_5param_on_packed,
    fit_forget_bkt_em_single,
    forward_backward_5param_sequence,
    pack_forget_sequences,
    step_forget_bkt_filter,
)
from bkt.schemas import Bkt4Params, SequenceData  # noqa: E402
from bkt.synthetic_forget import (  # noqa: E402
    SyntheticScenarioSpec,
    generate_synthetic_forget_dataset,
    split_forget_sequences_by_df,
)


def _bruteforce_5param_hmm(
    seq: ForgetSequenceData,
    params: Bkt5Params,
    missing_mode: str = "learn",
) -> tuple[float, np.ndarray]:
    """
    Exact O(2^T) enumeration over all binary state sequences s_{0..T-1} to validate
    scaled Forward-Backward (emissions, Forget decay, Learn transition, missing labels).
    """
    t_len = len(seq.student_interaction_index)
    all_states = list(itertools.product([0, 1], repeat=t_len))
    joint_probs = np.zeros(len(all_states), dtype=np.float64)

    for idx, path in enumerate(all_states):
        prob = params.p_l0 if path[0] == 1 else (1.0 - params.p_l0)
        for t in range(t_len):
            st = path[t]
            if seq.label_observed[t]:
                corr = int(seq.correct[t])
                if corr == 1:
                    prob *= (1.0 - params.p_s) if st == 1 else params.p_g
                else:
                    prob *= params.p_s if st == 1 else (1.0 - params.p_g)
            if t < t_len - 1:
                st_next = path[t + 1]
                dt = float(seq.delta_days[t + 1])
                phi = 1.0 if (dt == 0.0 or params.p_f == 0.0) else ((1.0 - params.p_f) ** dt)
                triggers_learn = bool(seq.label_observed[t]) or (missing_mode == "learn")
                if st == 0:
                    p_trans = (params.p_t * phi) if (triggers_learn and st_next == 1) else (
                        (1.0 - params.p_t * phi) if (triggers_learn and st_next == 0) else (
                            1.0 if st_next == 0 else 0.0
                        )
                    )
                else:
                    p_trans = phi if st_next == 1 else (1.0 - phi)
                prob *= p_trans
        joint_probs[idx] = prob

    total_p = float(np.sum(joint_probs))
    ll = float(np.log(total_p))
    gamma = np.zeros((t_len, 2), dtype=np.float64)
    for path, jp in zip(all_states, joint_probs):
        w = jp / total_p
        for t, st in enumerate(path):
            gamma[t, st] += w
    return ll, gamma


def test_forget_filtering_matches_production_bkt_engine_exact() -> None:
    prod_params = BktParams(p_l0=0.25, p_t=0.15, p_g=0.25, p_s=0.10, p_f=0.03)
    bkt5_params = Bkt5Params(p_l0=0.25, p_t=0.15, p_g=0.25, p_s=0.10, p_f=0.03)

    obs_seq = [(1, 0.0), (0, 2.5), (1, 0.0), (1, 14.0), (0, 3.25)]
    p_prod = prod_params.p_l0
    p_exp = bkt5_params.p_l0

    for t, (corr, dt) in enumerate(obs_seq):
        tr = step_bkt(p_prod, corr, dt, prod_params, is_first_observation=(t == 0))
        p_af, p_post, p_al, _ = step_forget_bkt_filter(
            p_exp, True, corr, dt, bkt5_params, is_first_observation=(t == 0)
        )
        assert abs(p_af - tr.p_after_forget) < 1e-12
        assert abs(p_post - tr.p_posterior) < 1e-12
        assert abs(p_al - tr.p_after_learn) < 1e-12
        p_prod = tr.p_after_learn
        p_exp = p_al


def test_forget_properties_zero_pf_zero_delta_and_monotonic_decay() -> None:
    # 1. P(F) = 0 matches Stage 3 4-parameter Forward-Backward identically
    deltas = np.array([0.0, 2.0, 5.5, 0.0, 10.0], dtype=np.float64)
    obs = np.array([True, True, False, True, True], dtype=np.bool_)
    corr = np.array([1, 0, -1, 1, 1], dtype=np.int8)

    seq5 = ForgetSequenceData(1, 1, np.arange(1, 6), deltas, corr, obs)
    seq4 = SequenceData(1, 1, np.arange(1, 6), corr, obs)

    for mode in ("learn", "no_learn"):
        fb5 = forward_backward_5param_sequence(
            seq5, Bkt5Params(0.30, 0.20, 0.22, 0.11, 0.0), missing_label_transition=mode
        )
        fb4 = forward_backward_sequence(
            seq4, Bkt4Params(0.30, 0.20, 0.22, 0.11), missing_label_transition=mode
        )
        assert abs(fb5.log_likelihood - fb4.log_likelihood) < 1e-12
        np.testing.assert_allclose(fb5.gamma, fb4.gamma, atol=1e-12)
        np.testing.assert_allclose(fb5.xi, fb4.xi, atol=1e-12)
        np.testing.assert_allclose(fb5.prior_mastery, fb4.prior_mastery, atol=1e-12)

    # 2. delta_days = 0 causes zero forget even when P(F) = 0.25
    seq_zero_dt = ForgetSequenceData(1, 1, np.arange(1, 6), np.zeros(5), corr, obs)
    fb_zero_dt = forward_backward_5param_sequence(
        seq_zero_dt, Bkt5Params(0.30, 0.20, 0.22, 0.11, 0.25), missing_label_transition="learn"
    )
    fb4_ref = forward_backward_sequence(
        seq4, Bkt4Params(0.30, 0.20, 0.22, 0.11), missing_label_transition="learn"
    )
    assert abs(fb_zero_dt.log_likelihood - fb4_ref.log_likelihood) < 1e-12

    # 3. Longer gap produces strictly lower pre-observation prior mastery and stays in [0, 1]
    p5 = Bkt5Params(0.30, 0.20, 0.22, 0.11, 0.08)
    _, _, _, _ = step_forget_bkt_filter(0.8, True, 1, 0.0, p5, is_first_observation=True)
    af_1, _, _, _ = step_forget_bkt_filter(0.8, True, 1, 1.0, p5, is_first_observation=False)
    af_7, _, _, _ = step_forget_bkt_filter(0.8, True, 1, 7.0, p5, is_first_observation=False)
    af_30, _, _, _ = step_forget_bkt_filter(0.8, True, 1, 30.0, p5, is_first_observation=False)
    assert 0.0 <= af_30 < af_7 < af_1 < 0.8


@pytest.mark.parametrize("mode", ["learn", "no_learn"])
def test_forward_backward_5param_and_batched_match_bruteforce_exact(mode: str) -> None:
    params = Bkt5Params(p_l0=0.28, p_t=0.19, p_g=0.23, p_s=0.11, p_f=0.06)
    seqs = [
        ForgetSequenceData(
            student_id=10,
            skill_id=1,
            student_interaction_index=np.arange(1, 7),
            delta_days=np.array([0.0, 1.5, 0.0, 5.0, 12.0, 2.5]),
            correct=np.array([1, 0, -1, 1, -1, 0], dtype=np.int8),
            label_observed=np.array([True, True, False, True, False, True], dtype=np.bool_),
        ),
        ForgetSequenceData(
            student_id=11,
            skill_id=2,
            student_interaction_index=np.arange(1, 5),
            delta_days=np.array([0.0, 0.0, 7.0, 14.0]),
            correct=np.array([0, 1, 0, 1], dtype=np.int8),
            label_observed=np.array([True, True, True, True], dtype=np.bool_),
        ),
    ]

    total_bf_ll = 0.0
    for s in seqs:
        bf_ll, bf_gamma = _bruteforce_5param_hmm(s, params, missing_mode=mode)
        fb = forward_backward_5param_sequence(s, params, missing_label_transition=mode)
        assert abs(fb.log_likelihood - bf_ll) < 1e-12
        np.testing.assert_allclose(fb.gamma, bf_gamma, atol=1e-12)
        np.testing.assert_allclose(fb.gamma.sum(axis=1), np.ones(len(s.correct)), atol=1e-12)
        assert np.all((fb.prior_mastery >= 0.0) & (fb.prior_mastery <= 1.0))
        total_bf_ll += bf_ll

    packed = pack_forget_sequences(seqs)
    batched_ll, prior_list, gamma1_list, _, _, _ = batched_forward_backward_5param(
        packed, params, missing_label_transition=mode
    )
    assert abs(batched_ll - total_bf_ll) < 1e-12
    for t in range(packed.max_len):
        assert np.all((prior_list[t] >= 0.0) & (prior_list[t] <= 1.0))
        assert np.all((gamma1_list[t] >= 0.0) & (gamma1_list[t] <= 1.0))


def test_synthetic_generator_reproducibility_and_invariants() -> None:
    spec = SyntheticScenarioSpec(
        name="S_test",
        label="Test",
        p_l0=0.25,
        p_t=0.15,
        p_g=0.25,
        p_s=0.10,
        p_f=0.04,
        n_students=80,
        seq_len=10,
        n_skills=2,
        gap_profile="mixed_realistic",
        missing_rate=0.2,
    )
    seqs1, df1 = generate_synthetic_forget_dataset(spec, seed=777)
    seqs2, df2 = generate_synthetic_forget_dataset(spec, seed=777)

    assert len(seqs1) == 160
    assert df1.equals(df2)
    assert set(df1["split"].unique()) == {"train", "val", "test"}
    # Student-grouped split invariant
    stu_splits = df1.groupby("student_id")["split"].nunique()
    assert int(stu_splits.max()) == 1
    assert np.all(df1["delta_days"] >= 0.0)
    assert np.all((df1["true_mastery_prob"] >= 0.0) & (df1["true_mastery_prob"] <= 1.0))
    assert np.all(df1.loc[df1["within_skill_step"] == 1, "delta_days"] == 0.0)


@pytest.mark.parametrize("mode", ["learn", "no_learn"])
def test_5param_em_monotonic_ll_and_ground_truth_recovery(mode: str) -> None:
    spec = SyntheticScenarioSpec(
        name="S_rec",
        label="Recovery",
        p_l0=0.25,
        p_t=0.15,
        p_g=0.25,
        p_s=0.10,
        p_f=0.05,
        n_students=450,
        seq_len=14,
        n_skills=1,
        gap_profile="mixed_realistic",
        missing_rate=0.15 if mode == "learn" else 0.0,
        missing_transition=mode,  # type: ignore[arg-type]
    )
    seqs, df = generate_synthetic_forget_dataset(spec, seed=2025)
    splits = split_forget_sequences_by_df(seqs, df)
    tr_packed = pack_forget_sequences(splits["train"])
    va_packed = pack_forget_sequences(splits["val"])

    cfg = ForgetEmConfig(
        missing_label_transition=mode,  # type: ignore[arg-type]
        max_iterations=120,
        tolerance=1e-7,
        fit_forget=True,
    )
    init = Bkt5Params(p_l0=0.40, p_t=0.25, p_g=0.18, p_s=0.15, p_f=0.12)
    res = fit_forget_bkt_em_single(tr_packed, init, cfg, init_index=0)

    assert res.ll_monotonic_violations == 0
    assert res.is_valid_constraint
    assert not res.is_degenerate
    assert res.converged
    # Accurate recovery under valid identifiability
    assert abs(res.final_params.p_f - 0.05) < 0.015
    assert abs(res.final_params.p_t - 0.15) < 0.04
    val_m = evaluate_5param_on_packed(va_packed, res.final_params, missing_label_transition=mode)  # type: ignore[arg-type]
    assert np.isfinite(val_m["nll"]) and 0.0 <= val_m["ece"] <= 1.0


def test_zero_timestamps_renders_pf_unidentifiable_and_degenerate_guard() -> None:
    spec = SyntheticScenarioSpec(
        name="S_zero_ts",
        label="Zero TS",
        p_l0=0.25,
        p_t=0.15,
        p_g=0.25,
        p_s=0.10,
        p_f=0.05,
        n_students=120,
        seq_len=10,
        n_skills=1,
        gap_profile="mixed_realistic",
    )
    seqs, _ = generate_synthetic_forget_dataset(spec, seed=11)
    # Zero out all delta_days to simulate ASSISTments missing timestamps
    zero_seqs = [
        ForgetSequenceData(
            s.student_id,
            s.skill_id,
            s.student_interaction_index,
            np.zeros_like(s.delta_days),
            s.correct,
            s.label_observed,
        )
        for s in seqs
    ]
    packed = pack_forget_sequences(zero_seqs)
    cfg = ForgetEmConfig(max_iterations=20, fit_forget=True)
    init = Bkt5Params(p_l0=0.35, p_t=0.20, p_g=0.20, p_s=0.12, p_f=0.09)
    res = fit_forget_bkt_em_single(packed, init, cfg)
    # When all delta_days == 0, EM has zero information on P(F) -> unchanged & warned
    assert abs(res.final_params.p_f - 0.09) < 1e-12
    assert any("unidentifiable" in w.lower() for w in res.diagnostic_warnings)

    deg = check_5param_constraints(Bkt5Params(0.3, 0.2, 0.6, 0.45, 0.03))
    assert deg.is_degenerate and not deg.is_valid


def test_production_bkt_config_remains_unchanged() -> None:
    from app.config import settings

    assert settings.bkt_p_l0 == 0.25
    assert settings.bkt_p_t == 0.15
    assert settings.bkt_p_g == 0.25
    assert settings.bkt_p_s == 0.10
    assert settings.bkt_p_f == 0.03
    assert settings.bkt_correct_threshold == 0.70

    # Verify Stage 4 outputs are still intact on disk
    s4_comp = PHASE5_ROOT / "outputs" / "checkpoint_1_2" / "stage_4" / "test" / "final_comparison.json"
    assert s4_comp.exists()
    data = json.loads(s4_comp.read_text(encoding="utf-8"))
    assert "common_binary_subset_test" in data
