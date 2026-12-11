"""并行下载 (user, 2026-11-29) in the installed Chrome: one browser, a window and a driver of its own for each paper.

The first window launches Chrome as a serial batch does, with its remote-debugging port and the downloads' folder the
drivers share; another window's driver connects to it and opens a window of its own. Each sees only its own pages,
both have the profile's cookies (one school login), and a file downloaded in either window arrives whole in that
window's hands (the second driver's connection had taken the profile's downloads to its own folder: an empty PDF)."""
import http.server
import os
import socketserver
import tempfile
import threading
import time
import unittest
from pathlib import Path
from unittest.mock import patch

from paper_search_school.browser.batch_session import BatchBrowser, BatchThread, forget_downloads
from paper_search_school.engine.article import Article, Settings
from paper_search_school.publishers.profiles import ACS_PROFILE


class Handler(http.server.BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_GET(self):
        if self.path.startswith("/file"):
            name = self.path.split("=")[-1]
            time.sleep(0.8)  # both downloads in flight at once
            body = f"%PDF-1.4 {name}\n".encode()
            self.send_response(200)
            self.send_header("Content-Type", "application/pdf")
            self.send_header("Content-Disposition", f'attachment; filename="{name}.pdf"')
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        cookie = self.headers.get("Cookie", "")
        self.send_response(200)
        if self.path.startswith("/login"):
            self.send_header("Set-Cookie", "school=signed-in; Path=/")
        self.send_header("Content-Type", "text/html")
        self.end_headers()
        name = self.path.strip("/").split("?")[0] or "x"
        self.wfile.write(f'<p id="c">{cookie}</p><a id="a" href="/file?n={name}">get</a>'.encode())


class Downloader:
    """What BatchBrowser asks of a downloader: its config, and its browser session (``Session``)."""

    def __init__(self, config):
        self.article = Article(Settings(dict(config), ACS_PROFILE))
        self.browser_session = Session(self.article)


class Session:
    """What BatchBrowser asks of the downloader's browser session: its launch, the browser it ran in, the launch's
    record."""

    def __init__(self, article):
        self.article = article
        self.browser = None
        self.browser_start = None

    def launch_context(self, relaunch=""):
        from paper_search_school.browser.engine import get_persistent_context
        from paper_search_school.engine.batch_common import _resolve_profile_dir

        config = self.article.settings.config
        context = get_persistent_context(_resolve_profile_dir(config, None), config)
        self.browser = {"backend": "chrome"}
        return context


@unittest.skipUnless(os.environ.get("SCHOOL_LOCAL_BROWSER_TEST") == "1", "opt-in local Chrome test")
class ParallelWindowsTests(unittest.TestCase):
    def setUp(self):
        self.server = socketserver.ThreadingTCPServer(("127.0.0.1", 0), Handler)
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        self.addCleanup(self.server.shutdown)
        self.base = f"http://127.0.0.1:{self.server.server_address[1]}"
        profile = tempfile.TemporaryDirectory()
        self.addCleanup(profile.cleanup)
        self.out = Path(tempfile.mkdtemp(prefix="parallel-out-"))
        self.config = {"chrome_profile_dir": str(Path(profile.name) / "publisher"), "browser_headless": True,
                       "browser_preview": False}

    def test_a_peer_reopens_the_real_browser_on_the_first_windows_thread(self):
        from paper_search_school.entrypoints import server

        first = BatchBrowser()
        first.parallel = True
        first.starter = server._start_first_window
        peer = BatchBrowser(1, first=first)
        with BatchThread(first.pump) as owner, BatchThread(peer.pump) as other, \
                patch.object(server, "_batch_browser", first), patch.object(server, "_batch_worker", owner):
            def visit(window):
                window.open(Downloader(self.config))
                window.page.goto(f"{self.base}/article")
                return window.page.inner_text("#a")

            try:
                self.assertEqual(owner.submit(visit, first).result(60), "get")
                self.assertEqual(other.submit(visit, peer).result(60), "get")
                original = first.context
                owner.submit(lambda: original.browser.close()).result(30)
                self.assertFalse(first.ready.is_set())
                self.assertEqual(other.submit(visit, peer).result(60), "get")
                self.assertIsNot(first.context, original)
                self.assertEqual(owner.submit(visit, first).result(60), "get")
            finally:
                other.submit(peer.disconnect).result(30)
                owner.submit(first.close).result(30)
                if first.downloads:
                    forget_downloads(first.downloads)

    def test_two_windows_one_browser_their_own_pages_its_cookies_their_downloads(self):
        first = BatchBrowser()
        first.parallel = True
        second = BatchBrowser(1, first=first)
        threads = {0: BatchThread(first.pump), 1: BatchThread(second.pump, name="school-batch-1")}
        on = lambda window, work: threads[window].submit(work).result(timeout=120)
        try:
            on(0, lambda: first.open(Downloader(self.config)))
            on(0, lambda: first.page.goto(f"{self.base}/login"))
            on(1, lambda: second.open(Downloader(self.config)))
            self.assertTrue(first.endpoint.startswith("http://127.0.0.1:"))
            # Each driver sees its own window's page only.
            self.assertEqual(on(0, lambda: len(first.context.pages)), 1)
            self.assertEqual(on(1, lambda: len(second.context.pages)), 1)

            def download(browser, name):
                page = browser.page
                page.goto(f"{self.base}/{name}")
                cookie = page.inner_text("#c")
                with page.expect_download(timeout=30_000) as info:
                    page.click("#a")
                target = self.out / f"{name}.pdf"
                info.value.save_as(str(target))
                return cookie, target.read_text().strip()

            results = {}
            both = [threading.Thread(target=lambda w, b, n: results.__setitem__(n, on(w, lambda: download(b, n))),
                                     args=(w, b, n)) for w, b, n in ((0, first, "alpha"), (1, second, "beta"))]
            for thread in both:
                thread.start()
            for thread in both:
                thread.join(90)
            self.assertEqual(results["alpha"], ("school=signed-in", "%PDF-1.4 alpha"))
            self.assertEqual(results["beta"], ("school=signed-in", "%PDF-1.4 beta"))
            # The second window closes (its pages), its driver stays: the first one's downloads still arrive.
            on(1, second.close)
            self.assertIsNone(second.page)
            self.assertEqual(on(0, lambda: download(first, "gamma")), ("school=signed-in", "%PDF-1.4 gamma"))
            # Opened again for the next paper: a window of its own again.
            on(1, lambda: second.open(Downloader(self.config)))
            self.assertEqual(on(1, lambda: download(second, "delta")), ("school=signed-in", "%PDF-1.4 delta"))
        finally:
            downloads = first.downloads
            on(1, second.disconnect)
            on(0, first.close)
            for thread in threads.values():
                thread.shutdown()
            if downloads:
                forget_downloads(downloads)


if __name__ == "__main__":
    unittest.main()
