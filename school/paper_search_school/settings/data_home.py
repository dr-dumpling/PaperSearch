"""Where the backend keeps its data: the school, logins, progress and runs."""
from __future__ import annotations

import json
import os
import re
from pathlib import Path

#: The directory's name before PaperSearch 0.6.1, named for CARSI, the first federation.
LEGACY_NAME = "carsi"


def default_data_dir() -> Path:
    """``SCHOOL_DATA_DIR``, as PaperSearch passes it (``CARSI_DATA_DIR`` before 0.6.1).
    Without it (the backend run by hand) the directory PaperSearch uses (paperSearchDataHome in
    SchoolBackendClient.ts): ``school`` in ``$XDG_DATA_HOME/paper-search-cli``, by default
    ``~/.local/share/paper-search-cli``, or 0.6.0's ``carsi`` directory beside it while PaperSearch
    has not renamed it yet."""
    given = os.environ.get("SCHOOL_DATA_DIR") or os.environ.get("CARSI_DATA_DIR")
    if given:
        return Path(given)
    xdg = os.environ.get("XDG_DATA_HOME")
    base = (Path(os.path.abspath(xdg)) if xdg else Path.home() / ".local" / "share") / "paper-search-cli"
    current, legacy = base / "school", base / LEGACY_NAME
    return legacy if not current.exists() and legacy.exists() else current


def misplaced(data_dir: Path) -> str | None:
    """Why ``data_dir`` cannot be the backend's, else None: its config.json is PaperSearch's own config file (that
    file, or one with PaperSearch's keys, upper case; the backend's are lower case), which the backend's settings
    would be written into.
    An AI tool pointed SCHOOL_DATA_DIR there (2026-12-05): its school was saved where nothing reads it."""
    from . import cli_config

    try:
        same = (data_dir / "config.json").resolve() == cli_config.config_path().resolve()
    except OSError:
        same = False
    try:
        existing = json.loads((data_dir / "config.json").read_text(encoding="utf-8-sig"))
    except (OSError, ValueError):
        existing = None
    theirs = isinstance(existing, dict) and any(re.fullmatch(r"[A-Z][A-Z0-9_]*", str(key)) for key in existing)
    if not (same or theirs):
        return None
    return (f"后端的数据目录 {data_dir} 是 PaperSearch 自己的配置文件夹，后端不在这里读写设置。"
            "不要设置 SCHOOL_DATA_DIR：通过 paper-search 命令使用时，它会把数据目录告诉后端；"
            "设置已经写错位置时，运行 paper-search school install --force 修复")
