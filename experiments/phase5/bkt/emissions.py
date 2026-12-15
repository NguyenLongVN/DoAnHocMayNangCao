from __future__ import annotations

from bkt.schemas import Bkt4Params, MissingLabelTransitionMode


def compute_emission_probs(
    label_observed: bool,
    correct: int | None,
    params: Bkt4Params,
) -> tuple[float, float]:
    """
    Compute (P(obs | U), P(obs | K)) for a single interaction.
    State index 0 = U (Unlearned), State index 1 = K (Known).

    For unlabeled observations (`label_observed=False`):
    returns (1.0, 1.0) so no Bayesian evidence distinguishes K vs U
    and unlabeled observations never contribute to G/S statistics.
    """
    if not label_observed:
        return 1.0, 1.0

    if correct not in (0, 1):
        raise ValueError(f"Observed interaction must have correct in {{0, 1}}, got {correct!r}.")

    if correct == 1:
        return float(params.p_g), float(1.0 - params.p_s)
    return float(1.0 - params.p_g), float(params.p_s)


def should_apply_learning_transition(
    label_observed: bool,
    missing_label_transition: MissingLabelTransitionMode,
) -> bool:
    """
    Determine whether an interaction triggers learning transition P(T):
    - Labeled interactions always trigger P(T).
    - Unlabeled interactions trigger P(T) iff `missing_label_transition == "learn"`.
    """
    if label_observed:
        return True
    if missing_label_transition == "learn":
        return True
    if missing_label_transition == "no_learn":
        return False
    raise ValueError(f"Unsupported missing_label_transition mode: {missing_label_transition!r}")
