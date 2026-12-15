from __future__ import annotations

import sys
from pathlib import Path

EXP_ROOT = Path(__file__).resolve().parents[1]
if str(EXP_ROOT) not in sys.path:
    sys.path.insert(0, str(EXP_ROOT))

from bkt.diagnostics import generate_synthetic_bkt_sequences
from bkt.em import fit_bkt_em_multiseed
from bkt.initialization import generate_initial_params_list
from bkt.schemas import Bkt4Params, EmConfig


def test_em_convergence_monotonic_ll_and_multiseed_distinct() -> None:
    gt = Bkt4Params(p_l0=0.30, p_t=0.20, p_g=0.20, p_s=0.10)
    seqs = generate_synthetic_bkt_sequences(gt, n_students=300, seq_len=10, seed=55)

    inits = generate_initial_params_list(4, random_seed=42)
    assert len({(x.p_l0, x.p_t, x.p_g, x.p_s) for x in inits}) == 4

    cfg = EmConfig(
        missing_label_transition="learn",
        max_iterations=100,
        tolerance=1e-6,
        random_seed=42,
        n_initializations=4,
    )
    ms = fit_bkt_em_multiseed(seqs, cfg, initial_params_list=inits)

    assert ms.converged_run_count >= 1
    assert ms.valid_run_count >= 1
    assert ms.best_run is not None
    assert ms.best_run.ll_monotonic_violations == 0
    assert len(ms.best_run.history) >= 2
    # Log-likelihood is monotonically non-decreasing up to numerical epsilon
    lls = [h.log_likelihood for h in ms.best_run.history]
    for idx in range(1, len(lls)):
        assert lls[idx] >= lls[idx - 1] - cfg.ll_drop_tolerance
