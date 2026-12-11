"""Back-to-back downloads wait for the previous browser to release the persistent profile."""
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

from paper_search_school.browser import backend
from paper_search_school.engine.browser_session import BrowserSession


def remove_folder(path):
    """The test's folder removed; on Windows the file a killed process held open is let go a moment after the
    process has ended, so a removal meanwhile is tried again for up to 5 s (the lockfile tests failed at their
    cleanup now and then, "being used by another process", 2026-12-09)."""
    import shutil
    import time

    for _ in range(50):
        try:
            shutil.rmtree(path)
            return
        except FileNotFoundError:
            return
        except PermissionError:
            time.sleep(0.1)
    shutil.rmtree(path)


class ProfileReleaseTests(unittest.TestCase):
    def setUp(self):
        self.dir = Path(tempfile.mkdtemp())
        self.addCleanup(remove_folder, self.dir)

    def lock(self, pid):
        os.symlink(f"host.local-{pid}", self.dir / "SingletonLock")

    def test_unlocked_or_stale_profile_launches_immediately(self):
        self.assertTrue(backend.wait_for_profile_release(str(self.dir), timeout=0))
        self.lock(999999)
        self.assertTrue(backend.wait_for_profile_release(str(self.dir), timeout=0))

    @unittest.skipIf(sys.platform == "win32", "SingletonLock is Chromium's profile lock on macOS and Linux; "
                     "on Windows it keeps lockfile open (the lockfile tests below)")
    def test_waits_until_the_owner_exits(self):
        import threading
        owner = subprocess.Popen([sys.executable, "-c", "import time; time.sleep(1.2)"])
        self.addCleanup(owner.kill)
        # Reap the child as soon as it exits (a real previous browser is reaped
        # by the system once its own parent has gone); a zombie still answers kill -0.
        threading.Thread(target=owner.wait, daemon=True).start()
        self.lock(owner.pid)
        self.assertTrue(backend.wait_for_profile_release(str(self.dir), timeout=10))

    def test_gives_up_after_the_timeout_and_still_lets_the_launch_report(self):
        owner = subprocess.Popen([sys.executable, "-c", "import time; time.sleep(30)"])
        self.addCleanup(owner.kill)
        self.lock(owner.pid)
        self.assertFalse(backend.wait_for_profile_release(str(self.dir), timeout=0.6))

    def launched(self):
        context = Mock(pages=[])
        return patch.object(backend, "_launch_chrome_persistent", return_value=context), context

    def test_launch_persistent_context_waits_first(self):
        launching, context = self.launched()
        with patch.object(backend, "wait_for_profile_release") as wait, launching as launch, \
             patch.object(backend, "_keep_session_cookies"):
            self.assertIs(backend.launch_persistent_context(str(self.dir), config={}), context)
        wait.assert_called_once_with(str(backend.chrome_profile_dir(self.dir)))
        launch.assert_called_once()

    def hold_lockfile(self, seconds):
        """Another process holding the profile's lockfile: an fcntl lock, or on Windows the file
        kept open without sharing, as Chrome keeps it."""
        import threading
        lock = self.dir / "lockfile"
        lock.touch()
        if sys.platform == "win32":
            code = ("import ctypes, sys, time; k = ctypes.WinDLL('kernel32', use_last_error=True); "
                    "k.CreateFileW.restype = ctypes.c_void_p; "
                    "h = k.CreateFileW(sys.argv[1], 0xC0000000, 0, None, 3, 0, None); "  # read/write, no sharing
                    "assert h not in (None, ctypes.c_void_p(-1).value), ctypes.get_last_error(); "
                    "print('held', flush=True); time.sleep(float(sys.argv[2]))")
        else:
            code = ("import fcntl, os, sys, time; fd = os.open(sys.argv[1], os.O_RDWR); "
                    "fcntl.lockf(fd, fcntl.LOCK_EX); print('held', flush=True); time.sleep(float(sys.argv[2]))")
        owner = subprocess.Popen([sys.executable, "-c", code, str(lock), str(seconds)], stdout=subprocess.PIPE, text=True)
        self.addCleanup(owner.stdout.close)
        self.addCleanup(owner.wait)  # gone before the folder is removed: Windows keeps an open file
        self.addCleanup(owner.kill)
        self.assertEqual(owner.stdout.readline().strip(), "held")
        threading.Thread(target=owner.wait, daemon=True).start()
        return owner

    def test_a_held_lockfile_is_waited_for_until_released(self):
        (self.dir / "lockfile").touch()
        self.assertEqual(backend.profile_holder(str(self.dir)), "")  # a file left behind holds nothing
        self.hold_lockfile(1.2)
        self.assertEqual(backend.profile_holder(str(self.dir)), "lockfile held")
        self.assertTrue(backend.wait_for_profile_release(str(self.dir), timeout=10))
        self.assertEqual(backend.profile_holder(str(self.dir)), "")

    def test_a_lockfile_held_too_long_lets_the_launch_report(self):
        self.hold_lockfile(30)
        self.assertFalse(backend.wait_for_profile_release(str(self.dir), timeout=0.6))

    def test_the_launch_records_who_held_the_profile(self):
        launching, _context = self.launched()
        with patch.object(backend, "profile_holder", return_value="lockfile held"), \
             patch.object(backend, "wait_for_profile_release", return_value=True), launching, \
             patch.object(backend, "_keep_session_cookies"):
            backend.launch_persistent_context(str(self.dir), config={})
        self.assertEqual(backend.LAST_LAUNCH["holder"], "lockfile held")
        self.assertTrue(backend.LAST_LAUNCH["released"])
        self.assertIn("waited", backend.LAST_LAUNCH)


class BrowserStartRecordTests(unittest.TestCase):
    def test_the_start_line_says_who_held_the_profile_and_a_relaunch(self):
        from paper_search_school.engine.batch import PublisherBatchDownloader
        line = BrowserSession.browser_start_line
        self.assertEqual(line({"holder": "free", "waited": 0.0, "released": True, "seconds": 3.1}),
                         "profile free; launch 3.1 s")
        self.assertEqual(line({"holder": ".parentlock held", "waited": 4.2, "released": True, "seconds": 2.9,
                               "relaunch": "the browser closed at the first page"}),
                         "relaunch: the browser closed at the first page; profile .parentlock held, "
                         "waited 4.2 s, released; launch 2.9 s")

    def test_a_browser_closed_at_the_first_page_is_relaunched_once(self):
        from pathlib import Path as P
        from unittest.mock import MagicMock
        from paper_search_school.engine import bridge
        from paper_search_school.engine.batch import DownloadResult
        from paper_search_school.publishers.profiles import get_publisher_profile
        doi = "10.1093/oxfordjournals.aje.a114096"
        closed = DownloadResult(doi=doi, status="failed", state="browser_closed", events=[
            {"state": "browser_start", "detail": "profile free; launch 3.0 s"},
            {"state": "article_open", "detail": "https://doi.org/" + doi},
            {"state": "browser_closed", "detail": "TargetClosedError: Page.goto: Target page, context or browser has been closed"}])
        later = DownloadResult(doi=doi, status="failed", state="sso_required", reason="sso_required")
        first, second = MagicMock(), MagicMock()
        downloader = MagicMock()
        downloader.browser_session.launch_context.side_effect = [first, second]
        downloader.fetch_one.side_effect = [closed, later]
        with tempfile.TemporaryDirectory() as tmp, \
             patch("paper_search_school.engine.batch.PublisherBatchDownloader", return_value=downloader), \
             patch("paper_search_school.browser.backend.is_available", return_value=True):
            bridge._try_browser_batch_download(doi, P(tmp) / "x.pdf", {}, get_publisher_profile("oxfordacademic"))
        self.assertEqual(downloader.fetch_one.call_count, 2)
        self.assertEqual(downloader.browser_session.launch_context.call_args_list[1].kwargs, {"relaunch": "the browser closed at the first page"})
        first.close.assert_called()
        second.close.assert_called_once()
        # Any other failure, or a later TargetClosedError, is not relaunched.
        self.assertFalse(bridge._browser_closed_at_start(later))
        self.assertFalse(bridge._browser_closed_at_start(DownloadResult(doi=doi, status="failed", state="browser_closed", events=[
            {"state": "article_open"}, {"state": "sso_start"}, {"state": "browser_closed", "detail": "TargetClosedError: x"}])))


if __name__ == "__main__":
    unittest.main()
