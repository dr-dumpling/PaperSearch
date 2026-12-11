"""A browser call that never returns ends the item, not the batch (2026-10-31)."""
import tempfile
import time
import unittest
from pathlib import Path
from unittest.mock import MagicMock, patch

from paper_search_school.browser import watchdog
from paper_search_school.engine import bridge
from paper_search_school.engine.batch import DownloadResult
from paper_search_school.publishers.profiles import get_publisher_profile


class WatchdogTests(unittest.TestCase):
    def setUp(self):
        self.addCleanup(watchdog._inflight.clear)
        self.addCleanup(watchdog._call_deadlines.clear)
        self.addCleanup(watchdog._abandoned.clear)
        self.addCleanup(watchdog._cancelling.clear)
        patcher = patch.object(watchdog, "fired", None)
        patcher.start(); self.addCleanup(patcher.stop)

    def test_a_call_past_the_limit_is_cancelled_once(self):
        now = time.monotonic()
        loop = MagicMock(); loop.is_closed.return_value = False
        stuck = object()
        watchdog._inflight.update({1: (now - 10, "Page.goto", [], loop, object(), None),
                                   2: (now - 300, "Page.title", ["  caller\n"], loop, stuck, None)})
        with patch("paper_search_school.utils.log.dump_stacks") as dump:
            self.assertTrue(watchdog.check(240))
            self.assertTrue(watchdog.check(240))
        loop.call_soon_threadsafe.assert_called_once_with(watchdog._cancel, stuck)
        self.assertEqual(watchdog.fired["call"], "Page.title")
        dump.assert_called_once()  # every thread's stack, once
        self.assertIn("Page.title", dump.call_args.args[0])

    def test_a_windows_call_past_its_time_ends_that_windows_paper_alone(self):
        """Windows, 2026-11-30 (并行下载): one window's call past its time ended every window's browser calls, and the
        watch stopped there; another window's stuck call then waited for the 20-minute item timeout. Each window's
        call is cancelled and its paper ends; the process's browser and the watch go on."""
        now = time.monotonic()
        loop = MagicMock(); loop.is_closed.return_value = False
        first, second, fine = object(), object(), object()
        for thread in (901, 902):
            watchdog._states[thread] = watchdog._ThreadState()
            watchdog._states[thread].window = True
            self.addCleanup(watchdog._states.pop, thread, None)
        self.addCleanup(watchdog._window_cancelled.clear)
        watchdog._inflight.update({1: (now - 300, "Page.screenshot", [], loop, first, None, 901),
                                   2: (now - 5, "Page.title", [], loop, fine, None, 903)})
        with patch("paper_search_school.utils.log.dump_stacks") as dump:
            self.assertFalse(watchdog.check(90))
            watchdog._inflight[3] = (now - 200, "Page.goto", [], loop, second, None, 902)
            self.assertFalse(watchdog.check(90))  # the watch goes on: the other window's stuck call too
            self.assertFalse(watchdog.check(90))
        self.assertIsNone(watchdog.fired)
        self.assertEqual(watchdog._states[901].fired["call"], "Page.screenshot")
        self.assertEqual(watchdog._states[902].fired["call"], "Page.goto")
        self.assertEqual([c.args[1] for c in loop.call_soon_threadsafe.call_args_list], [first, second])  # each once
        self.assertEqual(dump.call_count, 2)
        # A paper not in a window: the process's, as before.
        watchdog._inflight[4] = (now - 300, "Page.evaluate", [], loop, object(), None, 904)
        with patch("paper_search_school.utils.log.dump_stacks"):
            self.assertTrue(watchdog.check(90))
        self.assertEqual(watchdog.fired["call"], "Page.evaluate")

    def test_a_cancelled_call_that_never_returns_ends_the_backend(self):
        """Windows, 2026-12-04 (JCI): a window's Page.screenshot ran 90 s and was cancelled, and never returned; the
        backend stood still for the client's 20-minute item timeout. A call still running CANCEL_GRACE_SEC after
        its cancel ends the backend, once; a cancelled call that returned, or one not yet past the grace, does not."""
        self.addCleanup(watchdog._cancelled_at.clear)
        self.addCleanup(watchdog._window_cancelled.clear)
        now = time.monotonic()
        loop = MagicMock(); loop.is_closed.return_value = False
        watchdog._states[905] = watchdog._ThreadState()
        watchdog._states[905].window = True
        self.addCleanup(watchdog._states.pop, 905, None)
        watchdog._inflight[1] = (now - 100, "Page.screenshot", [], loop, object(), None, 905)
        with patch("paper_search_school.utils.log.dump_stacks"), patch.object(watchdog, "_exit_stuck") as exit_stuck:
            self.assertFalse(watchdog.check(90))
            self.assertIn(1, watchdog._cancelled_at)
            self.assertFalse(watchdog._stuck_past_cancel(now + watchdog.CANCEL_GRACE_SEC - 1))
            exit_stuck.assert_not_called()
            self.assertTrue(watchdog._stuck_past_cancel(now + watchdog.CANCEL_GRACE_SEC + 1))
            exit_stuck.assert_called_once()
            # A cancelled call that returned is no longer in flight: nothing to end.
            watchdog._inflight.pop(1)
            self.assertFalse(watchdog._stuck_past_cancel(now + 600))
        # The process's own stuck call (not a window's) is watched the same way.
        watchdog._inflight[2] = (now - 100, "Page.evaluate", [], loop, object(), None, 906)
        with patch("paper_search_school.utils.log.dump_stacks"), patch.object(watchdog, "_exit_stuck") as exit_stuck:
            self.assertTrue(watchdog.check(90))
            self.assertTrue(watchdog._stuck_past_cancel(now + watchdog.CANCEL_GRACE_SEC + 1))
            exit_stuck.assert_called_once()

    def test_a_cancel_the_driver_never_answers_is_sent_again_and_the_call_returns(self):
        """Windows, 2026-12-07 (并行下载): a window's Page.screenshot ran past its page's budget and was cancelled;
        patchright, cancelling a call, sends the driver an abort and waits for its answer, and the driver never
        answered (Playwright's screenshot waits for every frame's utility world with neither its timeout nor the
        abort). 30 s later the backend exited, and three other windows' papers with it. Cancelled again, the call
        returns: that window's paper ends, the process goes on."""
        import threading

        real_thread = threading.Thread
        self.addCleanup(watchdog._cancelled_at.clear)
        self.addCleanup(watchdog._window_cancelled.clear)
        self.install_on(DriverCall)
        seen, started = {}, threading.Event()
        call, never = DriverCall(), answer_never_comes()

        def window():
            watchdog.in_window(True)
            started.set()
            try:
                seen["call"] = call._sync(never)
            except watchdog.BrowserUnresponsive as exc:
                seen["call"] = (type(exc).__name__, watchdog.failure_code())

        worker = real_thread(target=window, daemon=True)
        worker.start()
        self.addCleanup(lambda: watchdog._states.pop(worker.ident, None))

        def release():
            # Whatever failed below, the call is cancelled twice (the second cancel ends its wait) and the worker
            # ends: a failed assertion left it waiting for good, and the run never ended (Windows, 2026-12-10).
            for _ in range(2):
                if worker.is_alive() and not call._loop.is_closed():
                    call._loop.call_soon_threadsafe(watchdog._cancel, never)
                    worker.join(1)

        self.addCleanup(release)
        started.wait(5)
        self.assertTrue(wait_until(lambda: len(watchdog._inflight) == 1))
        # The call has to be older than 0 s for check(0): Windows' monotonic clock moves in steps of about 16 ms, and
        # a check in the step the call began found it 0 s old, cancelled nothing, and the second cancel below was 0.
        began = next(iter(watchdog._inflight.values()))[0]
        self.assertTrue(wait_until(lambda: time.monotonic() > began))
        with patch("paper_search_school.utils.log.dump_stacks"):
            self.assertFalse(watchdog.check(0))  # past its time: that window's paper ends, its call cancelled
        worker.join(0.5)
        self.assertTrue(worker.is_alive())  # the driver never answers the abort: the call waits on
        now = time.monotonic()
        self.assertEqual(watchdog._cancel_again(now), 0)  # not yet: the driver has ABORT_GRACE_SEC to answer
        self.assertEqual(watchdog._cancel_again(now + watchdog.ABORT_GRACE_SEC), 1)
        worker.join(5)
        self.assertFalse(worker.is_alive())
        self.assertEqual(seen["call"], ("BrowserUnresponsive", "browser_unresponsive"))
        self.assertIsNone(watchdog.fired)
        self.assertEqual((watchdog._inflight, watchdog._cancelling), ({}, {}))
        with patch.object(watchdog, "_exit_stuck") as exit_stuck:
            self.assertFalse(watchdog._stuck_past_cancel(now + watchdog.CANCEL_GRACE_SEC + 1))
        exit_stuck.assert_not_called()

    def test_a_diagnostic_screenshot_that_does_not_come_is_dropped_and_the_paper_goes_on(self):
        """Windows, 2026-12-07 (并行下载): a PDF attempt's record took the page's screenshot, which never came (neither
        its 3 s timeout nor the cancel reached it); the page's budget ran out, the cancel was never answered, and the
        backend exited with three other windows' papers. A diagnostic's screenshot is outside the page's budget and
        dropped after its own limit; the page is not asked for another; the paper goes on."""
        import threading

        from paper_search_school.diagnostics import page_snapshot

        real_thread = threading.Thread
        self.addCleanup(watchdog._cancelled_at.clear)
        self.addCleanup(watchdog._window_cancelled.clear)

        class Page(DriverCall):
            def locator(self, selector):
                return selector

            def screenshot(self, **options):
                return self._sync(answer_never_comes())

        self.install_on(Page)
        restore = patch.object(watchdog.threading, "Thread", real_thread)  # call_limit's timer is real
        restore.start(); self.addCleanup(restore.stop)
        limit = patch.object(page_snapshot, "SCREENSHOT_LIMIT_SEC", 0.2)
        limit.start(); self.addCleanup(limit.stop)
        grace = patch.object(watchdog, "OPERATION_GRACE_SEC", 0)
        grace.start(); self.addCleanup(grace.stop)
        seen = {}

        def window():
            watchdog.in_window(True)
            page = Page()
            with tempfile.TemporaryDirectory() as folder, watchdog.operation(0.3, "_capture_pdf"):
                shot = Path(folder) / "attempt.jpg"
                seen["first"] = page_snapshot.masked_screenshot(page, shot)
                seen["again"] = page_snapshot.masked_screenshot(page, shot)
            seen["ended"] = watchdog.fired

        worker = real_thread(target=window, daemon=True)  # a run never waits for it at its end
        worker.start()
        self.addCleanup(lambda: watchdog._states.pop(worker.ident, None))
        with patch("paper_search_school.utils.log.dump_stacks"):
            deadline = time.monotonic() + 10
            while worker.is_alive() and time.monotonic() < deadline:
                watchdog.check(90)  # past the page's budget, a call within it would end the window's paper
                watchdog._cancel_again(time.monotonic(), grace_sec=0.2)
                time.sleep(0.05)
        worker.join(1)
        self.assertEqual(seen["first"], {"screenshot_omitted": "screenshot_timeout"})
        self.assertEqual(seen["again"], {"screenshot_omitted": "screenshot_stuck"})
        self.assertIsNone(seen["ended"])
        self.assertIsNone(watchdog.fired)

    def test_a_window_whose_call_ran_past_its_time_raises_there_alone(self):
        import threading

        class Fake:
            def _sync(self, coro):
                coro.close()
                return "done"

        async def evaluate():
            return None

        seen = {}

        def window(name, stuck):
            watchdog.in_window(True)
            if stuck:
                watchdog._states[threading.get_ident()].fired = {"call": "Page.screenshot", "seconds": 91}
            try:
                seen[name] = Fake()._sync(evaluate())
            except watchdog.BrowserUnresponsive as exc:
                seen[name] = (type(exc).__name__, watchdog.failure_code())
            seen[name + " next paper"] = watchdog.in_window(True)  # its last paper's call ran past its time

        # Made before install_on, which stands a mock in for threading.Thread (the watch's).
        threads = [threading.Thread(target=window, args=(name, name == "a")) for name in ("a", "b")]
        self.install_on(Fake)
        for thread in threads:
            thread.start()
        for thread in threads:
            thread.join(5)
            self.addCleanup(watchdog._states.pop, thread.ident, None)
        self.assertEqual(seen["a"], ("BrowserUnresponsive", "browser_unresponsive"))
        self.assertEqual(seen["b"], "done")
        self.assertEqual((seen["a next paper"], seen["b next paper"]), (True, False))
        self.assertIsNone(watchdog.fired)

    def test_operation_deadline_cancels_a_call_shorter_than_the_global_limit(self):
        now = time.monotonic()
        loop = MagicMock(); loop.is_closed.return_value = False
        coro = object()
        watchdog._inflight[1] = (now - 20, "Page.evaluate", [], loop, coro, None)
        watchdog._call_deadlines[1] = (now - watchdog.OPERATION_GRACE_SEC - 1, "article preparation")
        with patch("paper_search_school.utils.log.dump_stacks"):
            self.assertTrue(watchdog.check(90))
        self.assertEqual(watchdog.failure_code(), "browser_operation_timeout")
        self.assertEqual(watchdog.fired["operation"], "article preparation")
        loop.call_soon_threadsafe.assert_called_once_with(watchdog._cancel, coro)

    def test_a_call_sent_just_before_the_deadline_may_finish(self):
        # Science's PDF step (2026-11-09): a title read sent as the budget ran out
        # was cut at once ("waited 0s") and ended the article as a stalled browser.
        now = time.monotonic()
        loop = MagicMock(); loop.is_closed.return_value = False
        watchdog._inflight[1] = (now - 0.5, "Locator.text_content", [], loop, object(), None)
        watchdog._call_deadlines[1] = (now - 0.1, "_capture_pdf")
        self.assertFalse(watchdog.check(90))
        self.assertIsNone(watchdog.fired)
        loop.call_soon_threadsafe.assert_not_called()

    def test_calls_share_one_budget_and_late_candidates_are_not_sent(self):
        clock, sent = [100.0], []

        class Fake:
            def _sync(self, coro):
                sent.append(list(watchdog._call_deadlines.values())[0][0])
                clock[0] += 4
                coro.close()

        async def evaluate():
            return None

        self.install_on(Fake)
        with patch.object(watchdog.time, "monotonic", side_effect=lambda: clock[0]), \
                patch("paper_search_school.utils.log.dump_stacks"):
            with watchdog.operation(6, "pdf candidates"):
                Fake()._sync(evaluate())
                Fake()._sync(evaluate())
                late = evaluate()
                with self.assertRaises(watchdog.BrowserBudgetExhausted):
                    Fake()._sync(late)
            with watchdog.operation(6, "next article"):
                Fake()._sync(evaluate())
        self.assertEqual(sent, [106, 106, 114])  # the expired call was skipped; the next article still runs
        self.assertIsNone(watchdog.fired)
        self.assertIsNone(late.cr_frame)
        self.assertEqual(watchdog._call_deadlines, {})
        self.assertEqual(watchdog._inflight, {})

    def test_human_wait_pauses_automation_and_nested_budgets_do_not_extend_it(self):
        clock = [100.0]
        with patch.object(watchdog.time, "monotonic", side_effect=lambda: clock[0]):
            with watchdog.operation(60, "article"):
                clock[0] = 110
                with watchdog.pause_operation(), watchdog.operation(180, "school login"):
                    self.assertEqual(watchdog._local.budgets, [[290, "school login"]])
                    clock[0] = 210
                self.assertEqual(watchdog._local.budgets, [[260, "article"]])
                with watchdog.operation(600, "nested"):
                    self.assertEqual(min(b[0] for b in watchdog._local.budgets), 260)
            self.assertEqual(watchdog._local.budgets, [])

    def test_data_still_arriving_extends_every_budget_never_shortens_one(self):
        clock = [100.0]
        with patch.object(watchdog.time, "monotonic", side_effect=lambda: clock[0]):
            with watchdog.operation(60, "_capture_pdf"), watchdog.operation(300, "outer"):
                clock[0] = 150
                watchdog.extend_operation(45)
                self.assertEqual(watchdog._local.budgets, [[195, "_capture_pdf"], [400, "outer"]])
            watchdog.extend_operation(45)  # no budget: nothing to extend
            self.assertEqual(watchdog._local.budgets, [])

    def test_stacks_go_to_the_stack_file(self):
        from paper_search_school.utils import log
        with patch.object(log, "_stack_file", None):
            self.assertFalse(log.dump_stacks("nothing registered"))
        with tempfile.TemporaryFile("w+") as stacks, patch.object(log, "_stack_file", stacks):
            self.assertTrue(log.dump_stacks("browser_unresponsive: Page.title waited 300s"))
            stacks.seek(0)
            text = stacks.read()
        self.assertIn("browser_unresponsive: Page.title", text)
        self.assertIn("in dump_stacks", text)  # the stack itself, innermost frame first

    def test_calls_within_the_limit_are_left_alone(self):
        loop = MagicMock()
        watchdog._inflight[1] = (time.monotonic() - 100, "Page.goto", [], loop, object(), None)
        self.assertFalse(watchdog.check(240))
        loop.call_soon_threadsafe.assert_not_called()

    def install_on(self, fake):
        from patchright._impl import _sync_base
        patches = [patch.object(_sync_base, "SyncBase", fake), patch.object(watchdog, "_installed", False),
                   patch.object(watchdog.threading, "Thread")]
        for p in patches:
            p.start(); self.addCleanup(p.stop)
        watchdog.install()

    def test_sync_calls_are_timed_while_running(self):
        seen = {}

        class Fake:
            def _sync(self, coro):
                seen.update(watchdog._inflight)
                return "done"

        async def evaluate():
            return None

        self.install_on(Fake)
        coro = evaluate()
        try:
            self.assertEqual(Fake()._sync(coro), "done")
        finally:
            coro.close()
        self.assertEqual([entry[1] for entry in seen.values()],
                         ["WatchdogTests.test_sync_calls_are_timed_while_running.<locals>.evaluate"])
        self.assertEqual(watchdog._inflight, {})

    def test_a_cancelled_call_and_every_later_call_raise(self):
        import asyncio

        class Fake:
            def _sync(self, coro):
                coro.close()
                watchdog.fired = {"call": "Page.evaluate", "seconds": 241}
                raise asyncio.CancelledError()

        async def evaluate():
            return None

        self.install_on(Fake)
        with self.assertRaises(watchdog.BrowserUnresponsive):
            Fake()._sync(evaluate())
        later = evaluate()
        with self.assertRaises(watchdog.BrowserUnresponsive):
            Fake()._sync(later)
        self.assertIsNone(later.cr_frame)  # closed, never sent

    def test_an_abandoned_read_ends_in_its_handler_and_the_browser_goes_on(self):
        """A response read in an event handler that never returns is dropped when its
        capture ends; 90 s later it ended the next article (JAMA after AIAA, 2026-11-08)."""
        import asyncio
        from greenlet import greenlet, getcurrent
        test = getcurrent()

        class Fake:
            def _sync(self, coro):
                coro.close()
                if getcurrent() is not test:
                    test.switch()  # the handler waits for an answer that does not come
                    raise asyncio.CancelledError()
                return "answered"

        async def body():
            return b""

        self.install_on(Fake)
        readers, ended = set(), []

        def on_response():
            try:
                with watchdog.owned_by(readers):
                    Fake()._sync(body())
            except Exception as exc:
                ended.append(type(exc).__name__)

        handler = greenlet(on_response)
        handler.switch()
        self.assertEqual(len(watchdog._inflight), 1)
        self.assertEqual(watchdog.abandon(set()), 0)  # another capture's readers: left alone
        self.assertEqual(watchdog.abandon(readers), 1)
        self.assertEqual(watchdog._inflight, {})
        self.assertFalse(watchdog.check(0))  # nothing left to time out
        handler.switch()
        self.assertEqual(ended, ["CallAbandoned"])
        self.assertEqual(readers, set())
        self.assertIsNone(watchdog.fired)
        self.assertEqual(Fake()._sync(body()), "answered")  # the next article's calls go through

    def test_a_late_optional_call_is_abandoned_within_its_own_limit(self):
        """A preview frame that never came was cancelled by the watchdog after 90 s and
        ended the article as browser_unresponsive (Thieme after the login, 2026-11-08)."""
        import asyncio

        class Fake:
            delay = 5.0

            def _sync(self, coro):
                coro.close()
                deadline = time.monotonic() + self.delay
                while not watchdog._abandoned and time.monotonic() < deadline:
                    time.sleep(0.01)
                if watchdog._abandoned:
                    raise asyncio.CancelledError()
                return "frame"

        async def capture():
            return b""

        real_thread = watchdog.threading.Thread
        self.install_on(Fake)
        # install_on stubs Thread to keep the watch thread away; the limit's timer is real.
        restore = patch.object(watchdog.threading, "Thread", real_thread)
        restore.start(); self.addCleanup(restore.stop)
        started = time.monotonic()
        with self.assertRaises(watchdog.CallAbandoned), watchdog.call_limit(0.2):
            Fake()._sync(capture())
        self.assertLess(time.monotonic() - started, 2)
        self.assertIsNone(watchdog.fired)
        self.assertEqual(watchdog._inflight, {})
        Fake.delay = 0.05
        with watchdog.call_limit(1):
            self.assertEqual(Fake()._sync(capture()), "frame")
        time.sleep(0.05)
        self.assertEqual(watchdog._abandoned, set())

    def test_a_call_started_after_its_limit_ran_out_is_abandoned_unsent(self):
        """A parallel test run (2026-12-10): the thread busy past a 0.1 s limit before its call, a page's never-answered
        read went on without one; the maintainers' audit, timing its own steps, ended the worker's process 90 s later."""
        import asyncio

        sent = []

        class Fake:
            def _sync(self, coro):
                sent.append(coro)
                coro.close()
                deadline = time.monotonic() + 5.0  # an answer that never comes, but for the limit
                while not watchdog._abandoned and time.monotonic() < deadline:
                    time.sleep(0.01)
                if watchdog._abandoned:
                    raise asyncio.CancelledError()
                return "answered after 5 s"

        async def read():
            return None

        real_thread = watchdog.threading.Thread
        self.install_on(Fake)
        restore = patch.object(watchdog.threading, "Thread", real_thread)  # the limit's timer is real
        restore.start(); self.addCleanup(restore.stop)
        self.addCleanup(watchdog._limits.clear)
        started = time.monotonic()
        with self.assertRaises(watchdog.CallAbandoned), watchdog.call_limit(0.05):
            time.sleep(0.2)  # busy past the limit
            Fake()._sync(read())
        self.assertLess(time.monotonic() - started, 1)
        self.assertEqual(sent, [])  # never sent
        self.assertEqual(watchdog._inflight, {})
        self.assertEqual(watchdog._limits, {})  # the limit gone with its block


class DriverCall:
    """A sync call as patchright makes it (_sync_base.SyncBase._sync; _connection.Channel._inner_send and
    Connection._abort): the call is a task on the thread's own event loop, and its thread waits until it is done."""

    def __init__(self):
        import asyncio

        self._loop = asyncio.new_event_loop()

    def _sync(self, coro):
        import asyncio

        task = self._loop.create_task(coro)
        self._loop.run_until_complete(asyncio.wait({task}))
        return task.result()


async def answer_never_comes():
    """A driver step that neither answers nor hears the abort: cancelled, patchright sends the driver an abort and waits
    for its answer, which does not come either (Connection._abort); only a second cancel ends that wait."""
    import asyncio

    answer = asyncio.get_running_loop().create_future()
    try:
        await asyncio.wait({answer})
    except asyncio.CancelledError:
        await asyncio.wait({answer})
        raise


def wait_until(condition, seconds=5.0):
    deadline = time.monotonic() + seconds
    while not condition() and time.monotonic() < deadline:
        time.sleep(0.01)
    return condition()


class BridgeTests(unittest.TestCase):
    def test_an_unresponsive_browser_is_reported_as_such(self):
        downloader = MagicMock()
        downloader.fetch_one.return_value = DownloadResult(doi="10.1/x", status="failed", state="unexpected_error",
                                                           reason="Error: Connection closed")
        with patch.object(watchdog, "fired", {"call": "Page.title", "seconds": 245}), \
                patch("paper_search_school.engine.batch.PublisherBatchDownloader", return_value=downloader), \
                patch("paper_search_school.browser.backend.is_available", return_value=True):
            out = bridge._try_browser_batch_download("10.1/x", Path("/tmp/out/x.pdf"), {"supplements": "with"},
                                                     get_publisher_profile("elsevier"))
        self.assertEqual(out["error_type"], "browser_unresponsive")
        self.assertEqual(out["supplements"][0]["reason"], "browser_unresponsive")
        downloader.supplements.collect_supplements.assert_not_called()

    def test_without_chrome_or_edge_the_download_says_so(self):
        # Not "需要机构登录" (login_required, 2026-12-07): the user installs Chrome.
        with patch("paper_search_school.engine.batch.PublisherBatchDownloader") as downloader, \
                patch("paper_search_school.browser.backend.is_available", return_value=False), \
                patch("paper_search_school.browser.backend.find_chrome", return_value=None):
            out = bridge._try_browser_batch_download("10.1/x", Path("/tmp/out/x.pdf"), {},
                                                     get_publisher_profile("elsevier"))
        downloader.assert_not_called()
        self.assertEqual((out["success"], out["error_type"], out["action"]), (False, "browser_missing", "install_browser"))

    def test_an_ego_install_without_chrome_still_downloads(self):
        downloader = MagicMock()
        downloader.fetch_one.return_value = DownloadResult(doi="10.1/x", status="failed", state="pdf_not_captured",
                                                           reason="pdf_not_captured")
        with patch("paper_search_school.engine.batch.PublisherBatchDownloader", return_value=downloader), \
                patch("paper_search_school.browser.backend.is_available", return_value=False), \
                patch("paper_search_school.browser.engine.resolve_backend", return_value="ego"):
            out = bridge._try_browser_batch_download("10.1/x", Path("/tmp/out/x.pdf"), {"browser_backend": "ego"},
                                                     get_publisher_profile("taylor & francis"))
        downloader.fetch_one.assert_called_once()
        self.assertEqual(out["error_type"], "download_failed")

    def test_a_failure_before_the_article_still_leaves_its_cause(self):
        import json
        import tempfile
        downloader = MagicMock()
        downloader.browser_session.launch_context.side_effect = RuntimeError("ego relay closed the connection")
        out_dir = Path(tempfile.mkdtemp())
        with patch("paper_search_school.engine.batch.PublisherBatchDownloader", return_value=downloader), \
                patch("paper_search_school.browser.backend.is_available", return_value=True):
            out = bridge._try_browser_batch_download("10.1002/art.70156", out_dir / "x.pdf", {},
                                                     get_publisher_profile("wiley"))
        self.assertEqual(out["error_type"], "source_exception")
        self.assertEqual((out["artifacts"]["publisher"], out["artifacts"]["state"]), ("Wiley", "unexpected_error"))
        saved = json.loads(Path(out["artifacts"]["diagnostic"]).read_text(encoding="utf-8"))
        self.assertEqual(saved["events"], [{"state": "unexpected_exception",
                                            "detail": "RuntimeError: ego relay closed the connection"}])
        self.assertIn("RuntimeError", saved["traceback"])

    def test_a_lost_driver_is_reported_so_the_client_starts_a_new_backend(self):
        """Windows, 2026-11-18: the driver went away under a Cell paper, and every later
        call of the process failed at once; both errors are builtin classes."""
        import tempfile
        for error in (Exception("Locator.text_content: Connection closed while reading from the driver"),
                      RuntimeError(": no running event loop")):
            with self.subTest(error=str(error)), tempfile.TemporaryDirectory() as tmp:
                downloader = MagicMock()
                downloader.fetch_one.side_effect = error
                with patch("paper_search_school.engine.batch.PublisherBatchDownloader", return_value=downloader), \
                        patch("paper_search_school.browser.backend.is_available", return_value=True):
                    out = bridge._try_browser_batch_download("10.1016/j.cell.2025.06.001", Path(tmp) / "x.pdf",
                                                             {}, get_publisher_profile("elsevier"))
                self.assertEqual((out["error_type"], out["artifacts"]["state"], out["action"]),
                                 ("browser_connection_lost", "browser_connection_lost", "review_browser"))

    def test_startup_watchdog_keeps_its_specific_failure_class(self):
        import json
        import tempfile
        for error, code in ((watchdog.BrowserUnresponsive("browser launch stalled"), "browser_unresponsive"),
                            (watchdog.BrowserOperationTimeout("launch budget"), "browser_operation_timeout")):
            with self.subTest(code=code), tempfile.TemporaryDirectory() as tmp:
                downloader = MagicMock()
                downloader.browser_session.launch_context.side_effect = error
                with patch("paper_search_school.engine.batch.PublisherBatchDownloader", return_value=downloader), \
                        patch("paper_search_school.browser.backend.is_available", return_value=True):
                    out = bridge._try_browser_batch_download("10.1175/jcli-d-22-0924.1", Path(tmp) / "x.pdf",
                                                             {"supplements": "with"}, get_publisher_profile("ams"))
                self.assertEqual((out["error_type"], out["artifacts"]["state"]), (code, code))
                self.assertEqual(out["action"], "review_browser")
                saved = json.loads(Path(out["artifacts"]["diagnostic"]).read_text())
                self.assertEqual((saved["state"], saved["reason"]), (code, code))
                self.assertIn(type(error).__name__, saved["traceback"])
                downloader.fetch_one.assert_not_called()
                downloader.supplements.collect_supplements.assert_not_called()


if __name__ == "__main__":
    unittest.main()
