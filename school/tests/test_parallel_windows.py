"""并行下载 (user, 2026-11-29): a batch's papers at once, each in a window of its own of the one browser.

What the windows share and what each keeps: one window at a time asks for the user (browser/user_turn.py); a skip or
work queued for one window's paper stays with its thread (browser/watchdog.py); each window's paper on the progress
card (progress_reporter.py); the settings' 同时下载 as the batch asks for it (server.school_switch_state)."""
import json
import os
import tempfile
import threading
import time
import unittest
from types import SimpleNamespace
from unittest.mock import MagicMock, patch

from paper_search_school.ui import progress_reporter, progress_view
from paper_search_school.entrypoints import server
from paper_search_school.settings import user_settings
from paper_search_school.browser import user_turn, watchdog
from paper_search_school.engine.article import Article, Settings
from paper_search_school.publishers.profiles import ACS_PROFILE


class TurnTests(unittest.TestCase):
    def setUp(self):
        user_turn.start(True)
        self.addCleanup(user_turn.start, False)

    def in_window(self, window, work):
        def run():
            token = user_turn.bind(window)
            try:
                work()
            finally:
                user_turn.release_all()
                user_turn.unbind(token)
        thread = threading.Thread(target=run)
        thread.start()
        return thread

    def test_one_window_at_a_time_asks_for_the_user_the_next_after_it(self):
        events, first_in, first_out = [], threading.Event(), threading.Event()

        def first():
            user_turn.acquire()
            events.append("first asks")
            first_in.set()
            first_out.wait(5)
            events.append("first done")
            user_turn.release()

        pumped = []

        def second():
            first_in.wait(5)
            waited = user_turn.acquire(lambda: (pumped.append(1), time.sleep(0.02)))
            events.append("second asks")
            self.assertGreater(waited, 0.05)
            user_turn.release()

        threads = [self.in_window(0, first), self.in_window(1, second)]
        time.sleep(0.15)
        self.assertEqual(events, ["first asks"])  # the second waits, its page answering meanwhile
        self.assertTrue(pumped)
        first_out.set()
        for thread in threads:
            thread.join(5)
        self.assertEqual(events, ["first asks", "first done", "second asks"])

    def test_a_step_within_a_step_keeps_the_turn_and_a_paper_ending_lets_it_go(self):
        holders = []

        def window():
            user_turn.acquire()
            user_turn.acquire()  # a verification within the school's login
            user_turn.release()
            holders.append(user_turn.holder())
            # the paper ends with its turn still held: release_all (in_window) lets it go

        self.in_window(3, window).join(5)
        self.assertEqual(holders, [3])
        self.assertIsNone(user_turn.holder())

    def test_no_turns_one_paper_after_another(self):
        user_turn.start(False)
        token = user_turn.bind(0)
        try:
            self.assertFalse(user_turn.active())
            self.assertEqual(user_turn.acquire(), 0.0)
            self.assertIsNone(user_turn.holder())
        finally:
            user_turn.unbind(token)

    def test_an_absent_users_wait_run_out_is_known_to_the_window_after_it(self):
        # Seen even when the clock has not moved between the two (Windows' monotonic clock moves in steps of about
        # 16 ms; there the expiry right after the start of the wait was missed every time, 2026-12-09).
        with patch.object(time, "monotonic", return_value=1_000.0):
            mark = user_turn.expiry_mark()
            self.assertFalse(user_turn.expired_since(mark))
            user_turn.note_expired()
            self.assertTrue(user_turn.expired_since(mark))
            self.assertFalse(user_turn.expired_since(user_turn.expiry_mark()))


class WatchdogPerWindowTests(unittest.TestCase):
    def test_a_skip_and_queued_work_stay_with_their_windows_thread(self):
        seen = {}
        ready, go = threading.Event(), threading.Event()

        def window(name):
            if name == "a":
                watchdog.interrupt(RuntimeError("skip a"))
                watchdog.run_soon(lambda: seen.setdefault("a work", True))
                ready.set()
            go.wait(5)
            seen[name] = (watchdog.interrupted, list(watchdog._soon))
            watchdog.clear_interrupt()
            watchdog._run_soon_calls()

        threads = [threading.Thread(target=window, args=(name,)) for name in ("a", "b")]
        for thread in threads:
            thread.start()
        ready.wait(5)
        go.set()
        for thread in threads:
            thread.join(5)
        self.assertEqual(str(seen["a"][0]), "skip a")
        self.assertEqual(len(seen["a"][1]), 1)
        self.assertEqual(seen["b"], (None, []))  # the other window's paper goes on
        self.assertTrue(seen["a work"])

    def test_a_thread_working_for_a_window_interrupts_that_window(self):
        owner, got = threading.get_ident(), {}

        def watch():
            watchdog.adopt(owner)
            watchdog.interrupt(RuntimeError("decided in the window"))
            watchdog.run_soon(lambda: got.setdefault("ran", True))

        thread = threading.Thread(target=watch)
        thread.start()
        thread.join(5)
        try:
            self.assertEqual(str(watchdog.interrupted), "decided in the window")
            watchdog._run_soon_calls()
            self.assertTrue(got["ran"])
        finally:
            watchdog.clear_interrupt()


class WindowJoinTests(unittest.TestCase):
    def test_a_window_joins_the_first_windows_chrome_again_once_it_started_anew(self):
        """Another school at the batch's end starts the first window's Chrome again (the last school's sign-in
        forgotten): another window's driver was on the Chrome that closed, and its next paper failed at once as
        浏览器被关闭 (user's Mac, 2026-11-29, once in each school's round). It joins the new one."""
        from paper_search_school.browser import batch_session

        first = batch_session.BatchBrowser()
        first.endpoint, first.downloads, first.context = "http://127.0.0.1:1111", "/tmp/downloads", object()
        first.ready.set()
        other = batch_session.BatchBrowser(1, first=first)
        joined = []

        def connect(endpoint, downloads):
            driver, context = MagicMock(), MagicMock()
            context.browser.is_connected.return_value = True
            context.pages = []
            joined.append((endpoint, driver))
            return driver, context

        downloader = SimpleNamespace(browser_session=SimpleNamespace(browser=None, browser_start=None))
        with patch.object(batch_session, "_backend", return_value=SimpleNamespace(connect_window=connect)), \
                patch("paper_search_school.browser.challenge.local.interaction.prepare_context"), \
                patch.object(watchdog, "install"):
            other.open(downloader)
            other.open(downloader)  # the same Chrome: the same driver
            first.endpoint = "http://127.0.0.1:2222"  # started again
            other.open(downloader)
        self.assertEqual([endpoint for endpoint, _ in joined], ["http://127.0.0.1:1111", "http://127.0.0.1:2222"])
        joined[0][1].stop.assert_called_once()
        joined[1][1].stop.assert_not_called()


class FirstWindowStartTests(unittest.TestCase):
    """Windows, 2026-12-07: the batch's backend started again (another window's call ran past its time), and its first
    papers came in windows 1, 2 and 4, none in window 0: each waited 180 s for a first window that had no paper, and
    failed (the batch's first window has no browser to join). The first window starts its Chrome for them."""

    def setUp(self):
        from paper_search_school.browser import batch_session

        self.batch_session = batch_session
        self.first = server._batch_browser
        fresh = patch.multiple(self.first, id="batch-restarted", parallel=True, context=None, endpoint="", downloads="")
        fresh.start()
        self.addCleanup(fresh.stop)
        self.first.ready.clear()
        self.addCleanup(self.first.ready.clear)
        # A first window's thread of its own: the backend's, shared by the whole test run, may still be busy with
        # another test's work (the start then waits past WINDOW_READY_SEC: failed in a full run, 2026-12-08).
        worker = batch_session.BatchThread(lambda: time.sleep(0.01), name="test-first-window")
        self.addCleanup(worker.shutdown)
        own = patch.object(server, "_batch_worker", worker)
        own.start()
        self.addCleanup(own.stop)
        # The first window's thread counts its calls as a window's from the start on (watchdog.in_window).
        self.addCleanup(lambda: watchdog._states.pop(worker._thread.ident, None))
        self.joined = []

        def connect(endpoint, downloads):
            driver, context = MagicMock(), MagicMock()
            context.browser.is_connected.return_value = True
            context.pages = []
            self.joined.append(endpoint)
            return driver, context

        for started in (patch.object(batch_session, "_backend", return_value=SimpleNamespace(connect_window=connect)),
                        patch("paper_search_school.browser.challenge.local.interaction.prepare_context"),
                        patch.object(watchdog, "install"),
                        patch.object(batch_session, "WINDOW_READY_SEC", 3)):
            started.start()
            self.addCleanup(started.stop)

    def test_a_later_window_with_no_first_window_paper_gets_its_chrome_started_there(self):
        threads = []

        def launch(downloader, *, relaunch=""):
            threads.append(threading.get_ident())
            self.first.context, self.first.endpoint, self.first.downloads = object(), "http://127.0.0.1:3333", "/tmp/dl"
            self.first.ready.set()
            return self.first.context

        other = self.batch_session.BatchBrowser(1, first=self.first)
        with patch.object(self.first, "open", side_effect=launch):
            other.open(SimpleNamespace(browser_session=SimpleNamespace(browser=None, browser_start=None)))
            # The next window finds it started: it joins at once, nothing started again.
            self.batch_session.BatchBrowser(2, first=self.first).open(SimpleNamespace(browser_session=SimpleNamespace(browser=None, browser_start=None)))
        self.assertEqual(self.joined, ["http://127.0.0.1:3333", "http://127.0.0.1:3333"])
        self.assertEqual(threads, [server._batch_worker._thread.ident])  # on the first window's own thread, once

    def test_a_start_that_fails_says_why_at_once(self):
        def no_browser(downloader, *, relaunch=""):
            raise RuntimeError("no browser backend available")

        other = self.batch_session.BatchBrowser(3, first=self.first)
        started = time.monotonic()
        with patch.object(self.first, "open", side_effect=no_browser), \
                self.assertRaisesRegex(RuntimeError, "no browser backend available"):
            other.open(SimpleNamespace(browser_session=SimpleNamespace(browser=None, browser_start=None)))
        self.assertLess(time.monotonic() - started, 2)
        self.assertEqual(self.joined, [])


class StuckPageTests(unittest.TestCase):
    """Windows, 2026-12-08: two EKB pages hung for 90 s and more, and a window connecting meanwhile waited 30 s twice
    and failed as 原因不明 (a driver connecting waits for every page in the browser to answer)."""

    def setUp(self):
        from paper_search_school.browser import batch_session

        self.batch_session = batch_session
        first = batch_session.BatchBrowser()
        first.endpoint = "http://127.0.0.1:9222"
        self.window = batch_session.BatchBrowser(1, first=first)
        self.window.page, self.window._page_target = MagicMock(), "T1"
        self.asked = []

    def browser_with(self, *targets):
        def answer(url, timeout=None):
            self.asked.append(url if isinstance(url, str) else f"{url.get_method()} {url.full_url}")
            body = json.dumps([{"id": target, "type": "page"} for target in targets]).encode()
            response = MagicMock()
            response.__enter__.return_value = response
            response.read.return_value = body
            return response
        return patch.object(self.batch_session._LOCAL, "open", side_effect=answer)

    def test_its_stuck_tab_is_closed_from_the_browsers_side(self):
        with self.browser_with("T1", "T2"):
            self.assertTrue(self.window.drop_stuck_page())
        self.assertEqual(self.asked, ["http://127.0.0.1:9222/json/list", "http://127.0.0.1:9222/json/close/T1"])
        self.assertIsNone(self.window.page)  # the next paper opens a tab of its own

    def test_the_browsers_last_tab_gets_a_blank_one_beside_it_first(self):
        # The first window's stuck tab was the browser's only one: closing it alone would close the browser.
        with self.browser_with("T1"):
            self.assertTrue(self.window.drop_stuck_page())
        self.assertEqual(self.asked, ["http://127.0.0.1:9222/json/list", "PUT http://127.0.0.1:9222/json/new?about:blank",
                                      "http://127.0.0.1:9222/json/close/T1"])

    def test_a_tab_not_closed_says_why(self):
        self.window._page_target = ""
        with self.browser_with("T1", "T2"), self.assertLogs(self.batch_session._log, "INFO") as said:
            self.assertFalse(self.window.drop_stuck_page())
        self.assertIn("its target unknown", said.output[0])
        self.window._page_target = "T9"
        with self.browser_with("T1", "T2"), self.assertLogs(self.batch_session._log, "INFO") as said:
            self.assertFalse(self.window.drop_stuck_page())
        self.assertIn("not among the browser's 2 tabs", said.output[0])

    def test_the_first_window_keeps_its_tabs_target(self):
        first = self.batch_session.BatchBrowser()
        first.parallel = True
        context = MagicMock()
        context.pages = []
        downloader = SimpleNamespace(article=Article(Settings({}, ACS_PROFILE)), browser_session=SimpleNamespace(
            browser=None, browser_start=None, launch_context=lambda relaunch="": context))
        backend = SimpleNamespace(PARALLEL_DOWNLOADS_KEY="parallel_downloads",
                                  devtools_endpoint=lambda profile, since: "http://127.0.0.1:9222")
        with patch.object(self.batch_session, "_backend", return_value=backend), \
                patch.object(self.batch_session, "shared_downloads"), \
                patch("paper_search_school.engine.batch_common._resolve_profile_dir", return_value="/tmp/profile"), \
                patch.object(self.batch_session, "_page_target", return_value="T0"):
            first.open(downloader)
        import shutil
        self.addCleanup(shutil.rmtree, first.downloads, True)
        self.assertEqual(first._page_target, "T0")

    def test_a_batch_one_paper_after_another_has_no_tab_to_give_up(self):
        self.window.first.endpoint = ""
        with self.browser_with("T1", "T2"):
            self.assertFalse(self.window.drop_stuck_page())
        self.assertEqual(self.asked, [])

    def test_a_window_whose_call_never_returned_gives_its_tab_up(self):
        from pathlib import Path

        from paper_search_school.engine import bridge
        from paper_search_school.engine.batch import DownloadResult
        from paper_search_school.publishers.profiles import get_publisher_profile

        batch = MagicMock()
        downloader = MagicMock()
        downloader.fetch_one.return_value = DownloadResult(doi="10.1/x", status="failed", state="unexpected_error",
                                                           reason="Error: Connection closed")
        token = self.batch_session.active_batch.set(batch)
        self.addCleanup(self.batch_session.active_batch.reset, token)
        with patch.object(watchdog, "fired", {"call": "Page.goto", "seconds": 90}), \
                patch("paper_search_school.engine.batch.PublisherBatchDownloader", return_value=downloader), \
                patch("paper_search_school.browser.backend.is_available", return_value=True), \
                patch("paper_search_school.browser.backend.supports", return_value=True):
            bridge._try_browser_batch_download("10.1/x", Path(tempfile.mkdtemp()) / "x.pdf", {},
                                               get_publisher_profile("elsevier"))
        batch.drop_stuck_page.assert_called_once_with()
        batch.finish_item.assert_not_called()


class WindowConnectTests(unittest.TestCase):
    def connect(self, failures):
        from patchright.sync_api import TimeoutError as Waited

        from paper_search_school.browser import backend

        calls = []

        def connect_over_cdp(endpoint, timeout=None):
            calls.append(endpoint)
            if len(calls) <= failures:
                raise Waited("BrowserType.connect_over_cdp: Timeout 30000ms exceeded.")
            return SimpleNamespace(contexts=[MagicMock()], new_browser_cdp_session=MagicMock())

        pw = MagicMock()
        pw.chromium.connect_over_cdp.side_effect = connect_over_cdp
        with patch("patchright.sync_api.sync_playwright", return_value=SimpleNamespace(start=lambda: pw)), \
                patch.object(backend, "_scope_to_own_tabs", return_value=set()), \
                patch.object(backend, "_windows_of_their_own"):
            try:
                return backend.connect_window("http://127.0.0.1:9222", "/tmp/dl"), calls, pw
            except Exception as exc:  # noqa: BLE001 - the test looks at it
                return exc, calls, pw

    def test_a_connection_held_up_by_a_hung_page_tries_again(self):
        out, calls, pw = self.connect(failures=2)
        self.assertIs(out[0], pw)
        self.assertEqual(len(calls), 3)
        pw.stop.assert_not_called()

    def test_still_held_up_the_browser_is_unresponsive_not_unexplained(self):
        from paper_search_school.browser import backend

        out, calls, pw = self.connect(failures=99)
        self.assertIsInstance(out, watchdog.BrowserUnresponsive)
        self.assertEqual(len(calls), backend.WINDOW_CONNECT_TRIES)
        pw.stop.assert_called_once()


class ProgressPerWindowTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        env = patch.dict(os.environ, {"SCHOOL_DATA_DIR": tmp.name, "SCHOOL_PROGRESS_BAR": "0"})
        env.start()
        self.addCleanup(env.stop)
        progress_reporter._STATE.clear()
        self.addCleanup(progress_reporter._STATE.clear)

    def download(self, window, doi, index, done, **fields):
        token = progress_reporter.bind_window(window)
        try:
            batch = progress_reporter.BatchContext("batch-1", index, 10, done, done, 0)
            context = progress_reporter.tracked_download(doi, None, batch)
            outcome = context.__enter__()
            if fields:
                progress_reporter.update(**fields)
            return context, outcome
        finally:
            progress_reporter.unbind_window(token)

    def end(self, window, context, outcome, doi):
        token = progress_reporter.bind_window(window)
        try:
            outcome["result"] = {"success": True, "identifier": doi}
            context.__exit__(None, None, None)
        finally:
            progress_reporter.unbind_window(token)

    def test_each_windows_paper_keeps_its_own_and_the_card_shows_one(self):
        a, out_a = self.download(0, "10.1016/a", 4, 3, title="Paper A", stage="fetching_pdf")
        b, out_b = self.download(1, "10.1002/b", 5, 2, title="Paper B", stage="checking_access")
        state = progress_reporter.read_state()
        self.assertEqual({w: p["current"] for w, p in state["papers"].items()}, {"0": "10.1016/a", "1": "10.1002/b"})
        self.assertEqual(state["papers"]["1"]["title"], "Paper B")
        # The card: the paper downloading longest, A; the counts B's download came with do not take back A's.
        self.assertEqual((state["current"], state["title"], state["stage"]), ("10.1016/a", "Paper A", "fetching_pdf"))
        self.assertEqual(state["done"], 3)
        # B asks for the user: the card shows B, and a paper starting in another window keeps B's prompt.
        token = progress_reporter.bind_window(1)
        progress_reporter.set_attention("login:b", "请在浏览器窗口完成机构登录", current="10.1002/b")
        progress_reporter.unbind_window(token)
        state = progress_reporter.read_state()
        self.assertEqual(state["current"], "10.1002/b")
        c, out_c = self.download(2, "10.1007/c", 6, 3)
        self.assertIn("login:b", progress_reporter.read_state()["attention"])
        # A ends: it leaves the card; nothing is counted here (the batch counts it), no wait for the next while B runs.
        self.end(0, a, out_a, "10.1016/a")
        state = progress_reporter.read_state()
        self.assertEqual(set(state["papers"]), {"1", "2"})
        self.assertEqual(state["done"], 3)
        self.assertFalse(state.get("awaiting_next"))
        self.end(1, b, out_b, "10.1002/b")
        self.assertNotIn("login:b", progress_reporter.read_state()["attention"])
        self.end(2, c, out_c, "10.1007/c")
        state = progress_reporter.read_state()
        self.assertNotIn("papers", state)
        self.assertTrue(state["awaiting_next"])
        self.assertEqual(state["status"], "running")

    def test_the_card_lists_the_papers_from_two_on_the_one_asking_first(self):
        """The card's rows (user, 2026-11-29, 乙): from two papers on, each its journal (else its publisher) and its step,
        in its window's order; the one asking for the user first, with what it asks and no step; one with neither step
        nor file says what it is doing. The line under the headline names what the batch fetches."""
        view = lambda: progress_view.view(progress_reporter.read_state(), time.time())
        a, out_a = self.download(0, "10.1016/a", 4, 3, title="Paper A", journal="Journal A", stage="fetching_pdf",
                                 part="main")
        self.assertEqual(view()["papers"], [])  # one alone: the card's own paper
        b, out_b = self.download(1, "10.1002/b", 5, 3, title="Paper B", publisher="Wiley", stage="checking_access",
                                 part="main")
        c, out_c = self.download(2, "10.1007/c", 6, 3, title="Paper C", journal="Journal C", part="supplements",
                                 supplements_total=5, supplements_saved=2)
        shown = view()
        self.assertEqual([(r["current"], r["title"], r["journal"], r["step"]["label"]) for r in shown["papers"]],
                         [("10.1016/a", "Paper A", "Journal A", "取 PDF"), ("10.1002/b", "Paper B", "Wiley", "检查权限"),
                          ("10.1007/c", "Paper C", "Journal C", "补充材料 2/5")])
        self.assertEqual(shown["part"], "PDF")
        token = progress_reporter.bind_window(1)
        progress_reporter.set_attention("login:b", "请在浏览器窗口完成机构登录", current="10.1002/b", deadline=time.time() + 90)
        progress_reporter.unbind_window(token)
        token = progress_reporter.bind_window(0)
        progress_reporter.update(stage="switching_school", phase="没权限，换红木兰大学")
        progress_reporter.unbind_window(token)
        shown = view()
        self.assertEqual((shown["mode"], shown["current"]), ("attention", "10.1002/b"))
        rows = shown["papers"]
        self.assertEqual([r["current"] for r in rows], ["10.1002/b", "10.1016/a", "10.1007/c"])
        self.assertEqual((rows[0]["ask"]["short"], rows[0]["ask"]["login"], rows[0]["step"]), ("请登录学校", True, None))
        self.assertIn(rows[0]["ask"]["remaining"], ("1:30", "1:29"))
        self.assertEqual((rows[1]["step"], rows[1]["line"], rows[1]["ask"]), (None, "没权限，换红木兰大学", None))
        for window, context, outcome, doi in ((0, a, out_a, "10.1016/a"), (1, b, out_b, "10.1002/b"), (2, c, out_c, "10.1007/c")):
            self.end(window, context, outcome, doi)
        self.assertEqual(view()["papers"], [])

    def test_the_browsers_process_is_the_batchs_whichever_paper_the_card_shows(self):
        """User's Mac, 2026-11-29: a click on a row said 未能切到下载浏览器. The browser's process (for the window to
        raise it) was kept with the first window's paper, and the card showing another paper had none."""
        a, out_a = self.download(0, "10.1016/a", 1, 0, title="Paper A")
        token = progress_reporter.bind_window(0)
        progress_reporter.update(browser_pid=4321)
        progress_reporter.unbind_window(token)
        b, out_b = self.download(1, "10.1002/b", 2, 0, title="Paper B")
        token = progress_reporter.bind_window(1)
        progress_reporter.set_attention("login:b", "请在浏览器窗口完成机构登录", current="10.1002/b")
        progress_reporter.unbind_window(token)
        state = progress_reporter.read_state()
        self.assertEqual((state["current"], state["browser_pid"]), ("10.1002/b", 4321))
        self.assertNotIn("browser_pid", state["papers"]["0"])
        self.end(0, a, out_a, "10.1016/a")
        self.end(1, b, out_b, "10.1002/b")

    def test_the_batchs_reports_meanwhile_change_its_counts_and_lines_only(self):
        a, out_a = self.download(0, "10.1016/a", 1, 0, title="Paper A")
        progress_reporter.sync_batch("batch-1", 10, 4, 4, 0, lanes="开放下载 3 篇 · 机构下载 1 篇")
        progress_reporter.sync_batch("batch-1", 10, 5, 5, 0)  # without its lanes line too
        state = progress_reporter.read_state()
        self.assertEqual((state["done"], state["success"], state["current"], state["title"]), (5, 5, "10.1016/a", "Paper A"))
        self.assertFalse(state.get("awaiting_next"))
        self.end(0, a, out_a, "10.1016/a")


class BatchStartTests(unittest.TestCase):
    """A batch's first papers come in at once, each on its window's thread: whichever comes in first starts the batch."""

    on = {"browser_backend": "chrome", "batch_parallel": True, "batch_parallel_publishers": 3,
          "batch_parallel_per_publisher": 2}

    def setUp(self):
        fresh = patch.multiple(server._batch_browser, id="", parallel=False, context=None)
        fresh.start()
        self.addCleanup(fresh.stop)
        self.addCleanup(self.forget_windows)
        self.addCleanup(user_turn.start, False)
        self.closed = []
        for started in (patch.object(user_settings._config, "load_config", return_value=self.on),
                        patch.object(server, "load_config", return_value=self.on),
                        patch("paper_search_school.browser.backend.resolve_backend", return_value="chrome"),
                        patch.object(server, "_close_batch_browser", side_effect=lambda: self.closed.append(True))):
            started.start()
            self.addCleanup(started.stop)

    @staticmethod
    def forget_windows():
        for _, worker in list(server._other_windows.values()):
            worker.shutdown(wait=False)
        server._other_windows.clear()

    def test_a_later_window_coming_in_first_starts_the_batch_at_once(self):
        """Windows, 2026-11-30: the first paper (window 0, sent before the client knew 同时下载) and the second
        (window 1) came in together, window 1 first. It took its own window, registered for its thread a moment
        before, for one the last batch left open: the batch was not marked as running papers at once, and window 1
        waited on window 0's thread to close that browser. Window 0 opened Chrome for one paper after another;
        windows 2 to 5 waited 180 s to join it and failed."""
        server._window(1)  # school_download takes each window's thread before the paper comes in
        server._window(2)
        later = server._with_batch_browser("batch-2", lambda: server._batch_browser.parallel, 1, True, True)
        first = server._with_batch_browser("batch-2", lambda: server._batch_browser.parallel, 0, False, True)
        self.assertEqual(self.closed, [])
        self.assertTrue(later)
        self.assertTrue(first)

    def test_the_next_batch_closes_what_the_last_one_left_open(self):
        server._batch_browser.id = "batch-1"
        server._batch_browser.context = object()
        server._with_batch_browser("batch-2", lambda: None, 0, False, False)
        self.assertEqual(self.closed, [True])
        self.closed.clear()
        # A window's connection of the last batch, the first window's browser gone.
        server._batch_browser.context = None
        other, _ = server._window(1)
        other.context = object()
        server._with_batch_browser("batch-3", lambda: None, 0, False, False)
        self.assertEqual(self.closed, [True])


class SettingsTests(unittest.TestCase):
    def setUp(self):
        no_batch = patch.multiple(server._batch_browser, id="", parallel=False)
        no_batch.start()
        self.addCleanup(no_batch.stop)

    def test_the_batch_asks_for_the_numbers_and_the_publishers_prefixes(self):
        serial = {"browser_backend": "chrome"}
        with patch.object(server, "load_config", return_value=serial), \
                patch.object(user_settings._config, "load_config", return_value=serial):
            said = json.loads(server.school_switch_state())["parallel"]
        self.assertEqual((said["publishers"], said["per_publisher"]), (1, 1))
        self.assertEqual(said["prefixes"]["10.1016"], "Elsevier")
        self.assertEqual(said["prefixes"]["10.1038"], said["prefixes"]["10.1007"])
        on = {"browser_backend": "chrome", "batch_parallel": True, "batch_parallel_publishers": 3,
              "batch_parallel_per_publisher": 2}
        with patch.object(server, "load_config", return_value=on), \
                patch.object(user_settings._config, "load_config", return_value=on), \
                patch("paper_search_school.browser.backend.resolve_backend", return_value="chrome"):
            said = json.loads(server.school_switch_state())["parallel"]
        self.assertEqual((said["publishers"], said["per_publisher"]), (3, 2))
        # A browser the backend does not launch (the user's own, over remote debugging): one paper after another.
        with patch.object(server, "load_config", return_value={**on, "browser_backend": "attach"}), \
                patch.object(user_settings._config, "load_config", return_value=on), \
                patch("paper_search_school.browser.backend.resolve_backend", return_value="attach"):
            said = json.loads(server.school_switch_state())["parallel"]
        self.assertEqual((said["publishers"], said["per_publisher"]), (1, 1))
        # A batch whose browser opened for one paper after another goes on so, whatever the setting says since.
        with patch.object(server, "load_config", return_value=on), \
                patch.object(user_settings._config, "load_config", return_value=on), \
                patch("paper_search_school.browser.backend.resolve_backend", return_value="chrome"), \
                patch.multiple(server._batch_browser, id="batch-1", parallel=False):
            said = json.loads(server.school_switch_state())["parallel"]
        self.assertEqual((said["publishers"], said["per_publisher"]), (1, 1))

    def test_the_running_batch_says_how_it_runs_for_the_settings_window(self):
        # 2026-12-10: the settings' home line said 并行 3 家 × 2 篇 while an attach browser's batch ran one at a time.
        from paper_search_school.ui.progress_capsule import Api

        on = {"browser_backend": "attach", "batch_parallel": True, "batch_parallel_publishers": 3,
              "batch_parallel_per_publisher": 2}
        written = []
        with patch.dict(progress_reporter._STATE, {"batch_id": "batch-1", "status": "running"}, clear=True), \
                patch.object(progress_reporter, "_PARALLEL", None), \
                patch.object(progress_reporter, "_write_state", side_effect=lambda: written.append(dict(progress_reporter._STATE))), \
                patch.object(server, "load_config", return_value=on), \
                patch.object(user_settings._config, "load_config", return_value=on), \
                patch("paper_search_school.browser.backend.resolve_backend", return_value="attach"):
            server.school_switch_state()
            self.assertEqual(written[-1]["parallel"], {"publishers": 1, "per_publisher": 1})
            # The batch's next report keeps it; the window reads it while the batch runs, and none once it is over.
            with patch("paper_search_school.ui.progress_capsule.read_state", return_value=written[-1]):
                self.assertEqual(Api._parallel_running(), {"publishers": 1, "per_publisher": 1})
            with patch("paper_search_school.ui.progress_capsule.read_state", return_value={**written[-1], "status": "done"}):
                self.assertIsNone(Api._parallel_running())
            # A batch the caller starts after it was told: its report starts with it.
            progress_reporter._STATE.clear()
            with patch.object(progress_reporter, "ensure_progress_bar"), patch.object(progress_reporter, "_batch_state", return_value=None):
                progress_reporter.sync_batch("batch-2", 4, 0, 0, 0, phase="开放下载")
            self.assertEqual(written[-1]["parallel"], {"publishers": 1, "per_publisher": 1})

    def test_a_batchs_first_paper_in_a_window_opens_the_browser_as_the_settings_say(self):
        """The client sends the batch's first paper in window 0 before it knows the setting: the backend decides."""
        on = {"batch_parallel": True, "batch_parallel_publishers": 2, "batch_parallel_per_publisher": 1}
        with patch.object(user_settings._config, "load_config", return_value=on), \
                patch.object(server, "load_config", return_value=on), \
                patch("paper_search_school.browser.backend.resolve_backend", return_value="chrome"):
            self.assertTrue(server._parallel_batch(False, True))
            self.assertFalse(server._parallel_batch(False, False))  # an older client: no window, one after another
            self.assertTrue(server._parallel_batch(True, True))
        with patch.object(user_settings._config, "load_config", return_value={**on, "batch_parallel": False}), \
                patch.object(server, "load_config", return_value=on), \
                patch("paper_search_school.browser.backend.resolve_backend", return_value="chrome"):
            self.assertFalse(server._parallel_batch(False, True))

    def test_parallel_off_is_serial_whatever_its_numbers(self):
        config = {"batch_parallel": False, "batch_parallel_publishers": 4, "batch_parallel_per_publisher": 3}
        with patch.object(user_settings._config, "load_config", return_value=config):
            self.assertEqual(user_settings.parallel(), {"publishers": 1, "per_publisher": 1})
        with patch.object(user_settings._config, "load_config", return_value={**config, "batch_parallel": True}):
            self.assertEqual(user_settings.parallel(), {"publishers": 4, "per_publisher": 3})

    def test_its_numbers_are_whole_and_at_least_one_with_no_upper_bound(self):
        pubs = next(f for f in user_settings.FIELDS if f.name == "pubs")
        self.assertEqual(user_settings.check(pubs, "250"), (250, ""))
        for bad in ("0", "-1", "1.5", "", "两"):
            self.assertEqual(user_settings.check(pubs, bad), (None, "请输入不小于 1 的整数"), bad)


if __name__ == "__main__":
    unittest.main()
