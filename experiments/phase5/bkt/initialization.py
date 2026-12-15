from __future__ import annotations

import numpy as np

from bkt.schemas import Bkt4Params


def generate_initial_params_list(
    n_initializations: int = 5,
    *,
    random_seed: int = 42,
    include_neutral_center: bool = True,
) -> list[Bkt4Params]:
    """
    Generate deterministic, well-spread initializations in valid BKT region:
    0 < p < 1 and p_g + p_s < 0.85 (avoids label-switched starting points).
    """
    if n_initializations < 1:
        raise ValueError("n_initializations must be >= 1.")

    inits: list[Bkt4Params] = []
    if include_neutral_center:
        inits.append(Bkt4Params(p_l0=0.30, p_t=0.20, p_g=0.20, p_s=0.10))

    rng = np.random.default_rng(random_seed)
    while len(inits) < n_initializations:
        p_l0 = float(rng.uniform(0.08, 0.65))
        p_t = float(rng.uniform(0.05, 0.50))
        p_g = float(rng.uniform(0.05, 0.38))
        p_s = float(rng.uniform(0.03, 0.35))
        if p_g + p_s < 0.85:
            inits.append(Bkt4Params(p_l0=p_l0, p_t=p_t, p_g=p_g, p_s=p_s))

    return inits
