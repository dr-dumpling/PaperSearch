"""Old module paths kept after the backend's grouping (docs/INTERNALS.zh.md 3.5): what starts or imports them by
name still reaches the real modules. PaperSearch's installer imports paper_search_school.config; launchers and an
earlier backend still running start ``python -m paper_search_school.cli`` and ``-m paper_search_school.progress_capsule``."""
import runpy
import subprocess
import sys
from pathlib import Path
from unittest.mock import patch

import paper_search_school

PACKAGE = Path(paper_search_school.__file__).resolve().parent


def test_the_installers_import_reaches_the_settings_config():
    from paper_search_school.config import load_config
    from paper_search_school.settings import config
    import paper_search_school.config as old

    assert old is config and load_config is config.load_config


def test_the_old_entry_points_run_the_real_modules_as_main():
    for old, real in (("cli", "paper_search_school.entrypoints.cli"),
                      ("progress_capsule", "paper_search_school.ui.progress_capsule")):
        with patch("runpy.run_module") as run:
            runpy.run_path(str(PACKAGE / f"{old}.py"), run_name="__main__")
        run.assert_called_once_with(real, run_name="__main__", alter_sys=True)


def test_python_m_the_old_command_line_path_works():
    school = PACKAGE.parent
    old = subprocess.run([sys.executable, "-m", "paper_search_school.cli", "--help"], cwd=school,
                         capture_output=True, text=True, timeout=60)
    new = subprocess.run([sys.executable, "-m", "paper_search_school.entrypoints.cli", "--help"], cwd=school,
                         capture_output=True, text=True, timeout=60)
    assert old.returncode == new.returncode == 0, old.stderr + new.stderr
    assert old.stdout == new.stdout
