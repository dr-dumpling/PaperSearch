"""Ensure tests import the repo's own source tree, not an installed copy."""
import sys
from pathlib import Path

SRC = Path(__file__).resolve().parents[1]
if str(SRC) not in sys.path:
    sys.path.insert(0, str(SRC))
import atexit
import logging
import os
import shutil
import tempfile
import threading

import pytest

os.environ.setdefault("SCHOOL_PROGRESS_BAR", "0")  # pytest 不得弹出 GUI
# Progress state, previews and config live under the data dir; tests get a
# throwaway one so they never overwrite or prune the user's real runs. Removed
# when the run ends, only this run's own (hundreds had piled up in $TMPDIR, 2026-11-02).
_DATA_DIR = tempfile.mkdtemp(prefix="school-test-data-")
os.environ["SCHOOL_DATA_DIR"] = _DATA_DIR
def _cleanup_test_data():
    # Windows cannot unlink an open backend log. pytest imports logging before
    # this hook, so its automatic shutdown otherwise runs after our cleanup.
    logging.shutdown()
    # Nor the stack log, which a test reaching the command line's entry opens and keeps open (enable_stack_dump):
    # the folder was left behind with a PermissionError at the end of Windows' runs (2026-12-10).
    log = sys.modules.get("paper_search_school.utils.log")
    if log is not None and getattr(log, "_stack_file", None) is not None:
        log._stack_file.close()
    shutil.rmtree(_DATA_DIR)


atexit.register(_cleanup_test_data)

# The tests' Chromes on macOS start without Chrome's code-sign clone: a clone being deleted ended other Chromes at
# launch in parallel runs (tests/chrome_launch.py).
from tests import chrome_launch  # noqa: E402

chrome_launch.install()


@pytest.fixture(autouse=True)
def _chrome_sandbox_as_on_a_normal_machine(monkeypatch):
    """Chrome starts with its own sandbox, whatever sandbox this test process runs in; a test that turns it off for its
    process gets it back (record 732)."""
    from paper_search_school.browser import backend

    monkeypatch.setattr(backend, "outer_sandbox", lambda: "", raising=False)
    monkeypatch.setattr(backend, "_sandbox_off", "", raising=False)


@pytest.fixture(autouse=True)
def _each_test_on_a_new_browser_thread():
    """Each test starts as a new browser thread would: the watchdog's state of this thread fresh (no work queued for
    it, no skip or stop, no slow-call callback, not a window's). A worker process runs all its tests on one thread:
    a paper's idle reminder queued as its test ended stayed queued (up to 7 of them) and ran before a later test's
    first browser call, and a test waiting for its own reminder took them for it; a test of a batch's windows left
    the thread marked as a window's (Mac, 2026-12-10)."""
    watchdog = sys.modules.get("paper_search_school.browser.watchdog")
    if watchdog is not None:
        watchdog._states.pop(threading.get_ident(), None)
    yield
