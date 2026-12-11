"""A broken Chrome launch must leave the owner thread able to start its next sync driver."""
import asyncio
import json
import sys
import threading
from pathlib import Path
from unittest.mock import MagicMock

import pytest
from patchright.sync_api import BrowserType, Error

from paper_search_school.browser import backend, batch_session
from paper_search_school.browser.challenge.local import interaction
from paper_search_school.engine import bridge
from paper_search_school.engine.batch import DownloadResult, PublisherBatchDownloader
from paper_search_school.entrypoints import server
from paper_search_school.publishers.profiles import SPRINGER_PROFILE


@pytest.fixture
def windows(monkeypatch, tmp_path):
    first = batch_session.BatchBrowser()
    first.parallel = True
    first.starter = server._start_first_window
    other = batch_session.BatchBrowser(1, first=first)
    owner = batch_session.BatchThread(first.pump)
    peer = batch_session.BatchThread(other.pump)
    monkeypatch.setattr(server, "_batch_browser", first)
    monkeypatch.setattr(server, "_batch_worker", owner)
    monkeypatch.setattr(backend, "find_chrome", lambda config=None: tmp_path / "chrome")
    monkeypatch.setattr(backend, "devtools_endpoint", lambda *_: "http://127.0.0.1:3210")
    monkeypatch.setattr(backend, "_scope_to_own_tabs", lambda *_a, **_kw: set())
    monkeypatch.setattr(backend, "open_window_page", lambda *_: MagicMock())
    monkeypatch.setattr(backend, "connect_window", lambda *_: (MagicMock(), MagicMock()))

    def fetch(self, page, record, run_dir):
        return DownloadResult(doi=record.doi, status="failed", state="sso_required", reason="sso_required")

    monkeypatch.setattr(PublisherBatchDownloader, "fetch_one", fetch)

    def download(window):
        config = {"chrome_profile_dir": str(tmp_path / "profile"), "browser_preview": False}
        doi = f"10.1007/test-{window}"
        return bridge._try_browser_batch_download(doi, tmp_path / "test.pdf", config, SPRINGER_PROFILE)

    def run(window):
        worker = peer if window else owner
        return worker.submit(server._with_batch_browser, first.id, lambda: download(window), window, True).result(15)

    # Use the real starter and its worker, but no windows belonging to another test.
    monkeypatch.setattr(server, "_other_windows", {1: (other, peer)})
    try:
        yield first, owner, run
    finally:
        owner.submit(server._close_batch_browser).result(10)
        owner.shutdown()
        peer.shutdown()


def test_failed_setup_releases_the_real_sync_loop_before_the_next_starter(windows, monkeypatch):
    """The reported failure was after launch_persistent_context returned, before BatchBrowser saw the context."""
    first, owner, run = windows
    attempts = []

    def launch(self, profile, **options):
        attempts.append(threading.get_ident())
        context = MagicMock()
        context.pages = []
        if len(attempts) <= 2:
            context.browser.new_browser_cdp_session.side_effect = Error(
                "Browser.new_browser_cdp_session: Target page, context or browser has been closed")
        return context

    # Only the browser is a fixture. Patchright starts and stops its actual dispatcher on the worker.
    monkeypatch.setattr(BrowserType, "launch_persistent_context", launch)
    # Closed at start, then once more without its own sandbox and closed again (record 732).
    closed = run(0)
    assert closed["error_type"] == "browser_closed" and closed["artifacts"]["chrome_sandbox_blocked"] is True
    diagnostic = json.loads(Path(closed["artifacts"]["diagnostic"]).read_text(encoding="utf-8"))
    assert diagnostic["state"] == "browser_closed" and "new_browser_cdp_session" in diagnostic["traceback"]
    assert run(1)["error_type"] == "paywall"  # got as far as the article
    assert first.ready.is_set()
    assert attempts == [owner._thread.ident] * 3


def test_setup_after_the_backend_returns_also_releases_the_driver(windows, monkeypatch):
    first, owner, run = windows
    context = MagicMock()
    context.pages = []
    monkeypatch.setattr(BrowserType, "launch_persistent_context", lambda *a, **kw: context)
    monkeypatch.setattr(interaction, "prepare_context", MagicMock(side_effect=ValueError("invalid observer")))
    assert run(0)["error_type"] == "source_exception"  # unrelated bugs keep their own classification
    assert first.context is None and not first.ready.is_set()
    with pytest.raises(RuntimeError, match="no running event loop"):
        owner.submit(asyncio.get_running_loop).result(3)


def test_only_the_owner_reopens_after_a_close_notification(windows, monkeypatch):
    first, owner, run = windows
    starts, closed = [], []

    def launch(self, profile, **options):
        starts.append(threading.get_ident())
        context = MagicMock()
        context.pages = []
        context.on.side_effect = lambda event, fn: closed.append(fn) if event == "close" else None
        return context

    monkeypatch.setattr(BrowserType, "launch_persistent_context", launch)
    assert run(0)["error_type"] == "paywall"
    old = first.context
    old.browser.is_connected.return_value = False
    for notify in closed:
        owner.submit(notify, old).result(3)
    assert not first.ready.is_set()
    assert starts == [owner._thread.ident]  # no launch from a Playwright callback
    assert run(1)["error_type"] == "paywall"
    assert first.context is not old and starts == [owner._thread.ident] * 2


def test_first_page_failure_is_not_published_as_a_ready_browser(windows, monkeypatch):
    first, owner, run = windows
    context = MagicMock()
    context.pages = []
    monkeypatch.setattr(BrowserType, "launch_persistent_context", lambda *a, **kw: context)
    monkeypatch.setattr(backend, "open_window_page", MagicMock(side_effect=Error(
        "Target page, context or browser has been closed")))
    assert run(0)["error_type"] == "browser_closed"
    assert not first.ready.is_set() and first.context is None and not first.endpoint
    with pytest.raises(RuntimeError, match="no running event loop"):
        owner.submit(asyncio.get_running_loop).result(3)


def test_a_live_browser_without_a_debug_port_is_unresponsive(windows, monkeypatch):
    first, _, run = windows
    context = MagicMock()
    context.pages = []
    monkeypatch.setattr(BrowserType, "launch_persistent_context", lambda *a, **kw: context)
    monkeypatch.setattr(backend, "devtools_endpoint", lambda *_: "")
    assert run(1)["error_type"] == "browser_unresponsive"
    assert not first.ready.is_set() and first.context is None


def test_chrome_disappears_while_a_peer_is_joining(windows, monkeypatch):
    first, _, run = windows
    context = MagicMock()
    context.pages = []
    monkeypatch.setattr(BrowserType, "launch_persistent_context", lambda *a, **kw: context)
    assert run(0)["error_type"] == "paywall"
    refused = Error("BrowserType.connect_over_cdp: connect ECONNREFUSED 127.0.0.1:3210")
    monkeypatch.setattr(backend, "connect_window", MagicMock(side_effect=refused))
    assert run(1)["error_type"] == "browser_closed"
    assert not first.ready.is_set()


@pytest.mark.parametrize(("reconnect_error", "code"), [
    (Error("BrowserType.connect_over_cdp: connect ECONNREFUSED 127.0.0.1:3210"), "browser_closed"),
    (ValueError("invalid connection settings"), "source_exception"),
])
def test_finish_item_preserves_the_failed_reconnect(windows, monkeypatch, reconnect_error, code):
    # Windows: closed on the first navigation, then no listener when the same paper tried again.
    # The old context has already been detached. Cleanup must not overwrite the connection error.
    _, _, run = windows
    context = MagicMock()
    context.pages = []
    monkeypatch.setattr(BrowserType, "launch_persistent_context", lambda *a, **kw: context)
    peer = MagicMock()
    peer.browser.is_connected.return_value = False
    driver = MagicMock()
    connect = MagicMock(side_effect=[(driver, peer), reconnect_error])
    monkeypatch.setattr(backend, "connect_window", connect)
    closed = DownloadResult(doi="10.1007/test-1", status="failed", state="browser_closed",
                            events=[{"state": "article_open"}, {"state": "browser_closed"}])
    monkeypatch.setattr(PublisherBatchDownloader, "fetch_one", MagicMock(return_value=closed))
    result = run(1)
    assert connect.call_count == 2
    driver.stop.assert_called_once()
    assert result["error_type"] == code
    diagnostic = json.loads(Path(result["artifacts"]["diagnostic"]).read_text(encoding="utf-8"))
    assert str(reconnect_error) in diagnostic["traceback"]
    assert "AttributeError" not in diagnostic["traceback"]


def test_failure_preparing_a_peer_releases_its_driver(windows, monkeypatch):
    _, _, run = windows
    context = MagicMock()
    context.pages = []
    monkeypatch.setattr(BrowserType, "launch_persistent_context", lambda *a, **kw: context)
    assert run(0)["error_type"] == "paywall"
    peer_driver = MagicMock()
    monkeypatch.setattr(backend, "connect_window", lambda *_: (peer_driver, MagicMock()))
    monkeypatch.setattr(interaction, "prepare_context", MagicMock(side_effect=Error(
        "Target page, context or browser has been closed")))
    assert run(1)["error_type"] == "browser_closed"
    peer_driver.stop.assert_called_once()


def _closing_with_its_sandbox(sandboxes):
    """A launch whose Chrome ends at start while its own sandbox is on, as macOS's did inside WorkBuddy (record 730)."""
    def launch(self, profile, **options):
        sandboxes.append(options["chromium_sandbox"])
        context = MagicMock()
        context.pages = []
        if options["chromium_sandbox"]:
            context.browser.new_browser_cdp_session.side_effect = Error(
                "Browser.new_browser_cdp_session: Target page, context or browser has been closed")
        return context
    return launch


def test_chrome_ending_at_start_goes_once_more_without_its_own_sandbox_for_the_batch(windows, monkeypatch):
    # Every system (record 732): nothing known about another sandbox, Chrome launched as always ended before its first
    # page; once more without its own sandbox it starts, and stays so for the rest of the batch, said in its records.
    _, _, run = windows
    sandboxes = []
    monkeypatch.setattr(BrowserType, "launch_persistent_context", _closing_with_its_sandbox(sandboxes))
    assert run(0)["error_type"] == "paywall"
    assert sandboxes == [True, False]
    assert backend.browser_info()["chrome_sandbox"] == "off (chrome_ended_at_start)"
    assert backend.LAST_LAUNCH["chrome_sandbox_off"] == "chrome_ended_at_start"
    assert backend._chrome_options(False, None, [], {})["chromium_sandbox"] is False


def test_inside_another_sandbox_chrome_starts_without_its_own_at_once(windows, monkeypatch):
    _, _, run = windows
    monkeypatch.setattr(backend, "outer_sandbox", lambda: "macos_sandbox")
    sandboxes = []
    monkeypatch.setattr(BrowserType, "launch_persistent_context", _closing_with_its_sandbox(sandboxes))
    assert run(0)["error_type"] == "paywall"
    assert sandboxes == [False]
    assert backend.browser_info()["chrome_sandbox"] == "off (macos_sandbox)"


def test_chrome_that_cannot_start_without_its_own_sandbox_either_stops_with_its_reason(windows, monkeypatch):
    _, _, run = windows
    monkeypatch.setattr(backend, "outer_sandbox", lambda: "macos_sandbox")
    sandboxes = []

    def launch(self, profile, **options):
        sandboxes.append(options["chromium_sandbox"])
        raise Error("BrowserType.launch_persistent_context: Target page, context or browser has been closed")

    monkeypatch.setattr(BrowserType, "launch_persistent_context", launch)
    for window in (0, 1):
        result = run(window)
        assert result["error_type"] == result["artifacts"]["state"] == "browser_closed"
        assert result["artifacts"]["chrome_sandbox_blocked"] is True
        assert "without its own sandbox (macos_sandbox)" in Path(result["artifacts"]["diagnostic"]).read_text(encoding="utf-8")
    assert sandboxes and not any(sandboxes)


def test_macos_asks_for_the_sandbox_operation_chrome_needs(monkeypatch):
    import ctypes

    from paper_search_school.browser import chrome_switches

    check = MagicMock(return_value=1)
    monkeypatch.setattr(ctypes, "CDLL", lambda *_a, **_kw: MagicMock(sandbox_check=check))
    assert chrome_switches.outer_sandbox("darwin") == "macos_sandbox"
    assert check.call_args.args[1] == b"forbidden-sandbox-reinit"
    check.return_value = 0
    assert chrome_switches.outer_sandbox("darwin") == ""
    assert chrome_switches.outer_sandbox("linux") == ""


@pytest.mark.parametrize(("token", "reason"), [
    ({"app_container": True, "restricted": False, "integrity": 0x1000}, "windows_appcontainer"),
    ({"app_container": False, "restricted": True, "integrity": 0x2000}, "windows_restricted_token"),
    ({"app_container": False, "restricted": False, "integrity": 0x1000}, "windows_low_integrity"),
    ({"app_container": False, "restricted": False, "integrity": 0x2000}, ""),
    ({"app_container": False, "restricted": False, "integrity": 0x3000}, ""),
    (None, ""),
])
def test_a_windows_token_says_whether_the_process_runs_inside_another_sandbox(monkeypatch, token, reason):
    from paper_search_school.browser import chrome_switches

    monkeypatch.setattr(chrome_switches, "_windows_token", lambda: token)
    assert chrome_switches.outer_sandbox("win32") == reason


@pytest.mark.skipif(sys.platform != "win32", reason="the token of a Windows process")
def test_a_normal_windows_process_is_not_inside_another_sandbox():
    from paper_search_school.browser import chrome_switches

    token = chrome_switches._windows_token()
    assert token is not None and chrome_switches.outer_sandbox() == ""
