from __future__ import annotations

from typing import Any

import numpy as np
from sklearn.metrics import accuracy_score, f1_score, precision_score, recall_score, roc_auc_score

from bkt.batched_em import PackedSequences, batched_forward_backward
from bkt.schemas import Bkt4Params


def predict_pre_observation_probs(
    packed: PackedSequences,
    params: Bkt4Params,
) -> tuple[np.ndarray, np.ndarray]:
    """
    Compute pre-observation mastery P(K_t | y_{0..t-1}) and predicted correctness
    P(y_t = 1 | y_{0..t-1}) aligned 1-to-1 with original DataFrame row order.
    Strictly zero leakage: prediction for interaction t never uses y_t or future labels.
    """
    _, _, _, _, _, prior_list = batched_forward_backward(packed, params)
    prior_flat = np.empty(packed.n_total_rows, dtype=np.float64)

    for t in range(packed.max_len):
        row_idx = packed.row_indices_by_t[t]
        prior_flat[row_idx] = prior_list[t]

    p_pred = prior_flat * (1.0 - float(params.p_s)) + (1.0 - prior_flat) * float(params.p_g)
    return prior_flat, p_pred


def compute_binary_metrics(
    y_true: np.ndarray,
    y_prob: np.ndarray,
    *,
    n_bins: int = 10,
) -> dict[str, Any]:
    """Compute predictive log-likelihood, NLL, Brier, Accuracy/P/R/F1, ROC-AUC, and ECE."""
    y = np.asarray(y_true, dtype=np.int64)
    p = np.asarray(y_prob, dtype=np.float64)
    if len(y) == 0:
        raise ValueError("Cannot compute metrics on empty array.")
    if len(y) != len(p):
        raise ValueError(f"Length mismatch: y_true={len(y)}, y_prob={len(p)}.")

    p_safe = np.clip(p, 1e-15, 1.0 - 1e-15)
    pred_ll = float(np.sum(y * np.log(p_safe) + (1 - y) * np.log(1.0 - p_safe)))
    mean_ll = pred_ll / len(y)
    nll = -mean_ll
    brier = float(np.mean((p - y) ** 2))

    y_hat = (p >= 0.5).astype(np.int64)
    acc = float(accuracy_score(y, y_hat))
    prec = float(precision_score(y, y_hat, zero_division=0))
    rec = float(recall_score(y, y_hat, zero_division=0))
    f1 = float(f1_score(y, y_hat, zero_division=0))

    unique_classes = np.unique(y)
    auc: float | None = float(roc_auc_score(y, p)) if len(unique_classes) == 2 else None

    # Expected Calibration Error (equal-width bins on [0, 1])
    edges = np.linspace(0.0, 1.0, n_bins + 1)
    reliability_bins: list[dict[str, Any]] = []
    ece = 0.0
    n_total = len(y)
    for b in range(n_bins):
        lo, hi = float(edges[b]), float(edges[b + 1])
        if b == n_bins - 1:
            mask = (p >= lo) & (p <= hi)
        else:
            mask = (p >= lo) & (p < hi)
        cnt = int(np.sum(mask))
        if cnt > 0:
            mean_pred = float(np.mean(p[mask]))
            mean_obs = float(np.mean(y[mask]))
            ece += (cnt / n_total) * abs(mean_obs - mean_pred)
            reliability_bins.append(
                {
                    "bin": f"[{lo:.1f}, {hi:.1f}]",
                    "count": cnt,
                    "mean_predicted": mean_pred,
                    "empirical_positive_rate": mean_obs,
                }
            )
        else:
            reliability_bins.append(
                {
                    "bin": f"[{lo:.1f}, {hi:.1f}]",
                    "count": 0,
                    "mean_predicted": None,
                    "empirical_positive_rate": None,
                }
            )

    return {
        "n_evaluated": int(n_total),
        "positive_rate": float(np.mean(y)),
        "predictive_log_likelihood": pred_ll,
        "mean_log_likelihood": mean_ll,
        "nll": nll,
        "brier_score": brier,
        "accuracy": acc,
        "precision": prec,
        "recall": rec,
        "f1": f1,
        "roc_auc": auc,
        "ece": float(ece),
        "reliability_bins": reliability_bins,
    }
