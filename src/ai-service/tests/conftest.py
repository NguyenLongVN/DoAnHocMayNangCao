import sys
from pathlib import Path

import pytest

_TESTS_DIR = Path(__file__).resolve().parent
_AI_SERVICE_ROOT = _TESTS_DIR.parent
for _p in (str(_TESTS_DIR), str(_AI_SERVICE_ROOT)):
    if _p not in sys.path:
        sys.path.insert(0, _p)

_NON_UNIT_MARKERS = frozenset(
    {"integration_pg", "integration_redis", "docker_e2e", "live"}
)


def pytest_collection_modifyitems(items):
    """Tag any test without an external-dependency marker as `unit`."""
    for item in items:
        item_markers = {mark.name for mark in item.iter_markers()}
        if not (item_markers & _NON_UNIT_MARKERS):
            item.add_marker(pytest.mark.unit)
