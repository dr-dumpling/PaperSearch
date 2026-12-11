"""A saved file that is a whole PDF (``is_pdf_file``), and the failure result every route returns (``fail``)."""

from __future__ import annotations

from pathlib import Path
from typing import Any


def is_pdf_file(path: Path) -> bool:
    try:
        size = path.stat().st_size
        if size < 1000:
            return False
        with path.open("rb") as fh:
            header = fh.read(5)
            if header != b"%PDF-":
                return False
            fh.seek(max(0, size - 1024))
            tail = fh.read()
            return b"%%EOF" in tail
    except OSError:
        return False


def fail(
    identifier: str,
    reason: str = "not found",
    extra: dict[str, Any] | None = None,
    *,
    error_type: str = "",
    action: str = "",
) -> dict[str, Any]:
    result = {"success": False, "identifier": identifier, "doi": identifier, "reason": reason}
    if error_type:
        result["error_type"] = error_type
    if action:
        result["action"] = action
    if extra:
        result.update(extra)
    return result
