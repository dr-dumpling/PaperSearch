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

from paper_search_school import progress_reporter, progress_view, server, user_settings
from paper_search_school.browser import user_turn, watchdog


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
        since = time.monotonic()
        self.assertFalse(user_turn.expired_since(since))
        user_turn.note_expired()
        self.assertTrue(user_turn.expired_since(since))
        self.assertFalse(user_turn.expired_since(time.monotonic() + 1))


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

        downloader = SimpleNamespace(browser=None)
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
