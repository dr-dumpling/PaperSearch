"""The same site's concurrency limit in both halves: PaperSearch's (src/infrastructure/http/hostGate.ts,
HOST_CONCURRENCY) and the school download backend's (network.py, _DEFAULT_HOST_CONCURRENCY). Two tables, kept
equal here (architecture plan §2.3); where src/ is not beside this package the check is skipped."""
import re
from pathlib import Path

import pytest

from paper_search_school.utils import network

HOST_GATE = Path(__file__).resolve().parents[2] / "src" / "infrastructure" / "http" / "hostGate.ts"


def _ts_table() -> dict[str, int]:
    text = HOST_GATE.read_text(encoding="utf-8")
    start = text.index("export const HOST_CONCURRENCY")
    body = text[text.index("{", start):text.index("};", start)]
    return {host: int(limit) for host, limit in re.findall(r'"([^"]+)"\s*:\s*(\d+)', body)}


@pytest.mark.skipif(not HOST_GATE.exists(), reason="src/ is not beside the backend here")
def test_both_halves_limit_each_site_alike():
    ts = _ts_table()
    assert ts, "no table read from hostGate.ts"
    assert ts == network._DEFAULT_HOST_CONCURRENCY
