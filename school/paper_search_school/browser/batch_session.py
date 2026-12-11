"""One browser window and tab kept for a serial batch from PaperSearch, on its Playwright
worker thread. Used when the backend declares ``batch_window``
(browser/backend.py); only plain Playwright calls, no backend of its own.

并行下载 (user, 2026-11-29): a batch downloading several papers at once has a
window for each, in the one Chrome (one profile, one school login), each driven
by a driver of its own on a thread of its own (``BatchThread``). The first
window launches Chrome as a serial batch does, with a remote-debugging port on
127.0.0.1 and a downloads' folder every driver shares (``shared_downloads``);
the others connect to it (``backend.connect_window``) and open a window of
their own. A window's driver sees only the pages it opened."""
import json
import logging
import queue
import shutil
import tempfile
import threading
import time
from pathlib import Path
from concurrent.futures import Executor, Future
from contextvars import ContextVar
from urllib.parse import urlsplit
from urllib.request import ProxyHandler, Request, build_opener

from .challenge import detection as challenges
from .driver import BrowserClosed, Error, close_on_error
from .preview import ensure_enabled
from .watchdog import BrowserUnresponsive


# How long a keep-alive load of the article page may take, and how long the page then
# has to settle back on the article's site (a Cloudflare check cleared, a sign-in the
# publisher runs by itself); the client waits up to a minute for all of it.
KEEP_SESSION_TIMEOUT_MS = 25_000
KEEP_SESSION_SETTLE_SECONDS = 20
# Between papers, how long each pass lets the browser's events through, and how long the
# thread waits for the next job first.
IDLE_PASS_MS = 200
IDLE_POLL_SEC = 0.05

_log = logging.getLogger(__name__)
# The batch's Chrome on 127.0.0.1: never through a proxy the environment names.
_LOCAL = build_opener(ProxyHandler({}))


class BatchBrowser:
    def __init__(self, window=0, first=None):
        self.context = None
        self.page = None
        self.info = None
        self.id = ""
        #: The publisher's article page of the last paper, when that paper saved its PDF.
        self.article_url = ""
        #: 并行下载: this window's number (0, the first, launches Chrome) and the first window (for the others).
        self.window = window
        self.first = self if first is None else first
        #: The first window: its batch runs papers at once (Chrome launched for other windows to connect to).
        self.parallel = False
        self.endpoint = ""
        self.downloads = ""
        self.ready = threading.Event()
        #: The first window: how a later window gets its Chrome started when no paper of its own has
        #: (``starter(downloader)`` -> a Future of that start on the first window's thread; server._start_first_window).
        self.starter = None
        self._driver = None  # another window's own driver, connected until the batch ends
        self._joined = ""  # the first window's Chrome (its remote-debugging address) this one is connected to
        self._page_target = ""  # 并行下载: its tab's DevTools target id (``drop_stuck_page``)

    def open(self, downloader, *, relaunch=""):
        if self.window:
            return self._open_another(downloader)
        # A parallel Chrome can have no page of ours and still be serving the other windows.
        if self.context is not None and self._needs_restart():
            self.close()
        if self.context is None:
            if self.parallel:
                self.downloads = self.downloads or tempfile.mkdtemp(prefix="papersearch-downloads-")
                shared_downloads(self.downloads)
                downloader.article.settings.use_shared_downloads(self.downloads)
            started = time.time()
            self.context = downloader.browser_session.launch_context(relaunch=relaunch)
            with close_on_error(self.close):
                self.info = downloader.browser_session.browser
                if self.parallel:
                    from ..engine.batch_common import _resolve_profile_dir

                    self.context.on("close", self._closed)
                    profile = _resolve_profile_dir(downloader.article.settings.config, None)
                    self.endpoint = _backend().devtools_endpoint(profile, started)
                    if not self.endpoint:
                        if not _connected(self.context):
                            raise BrowserClosed("Chrome closed before opening its debugging port")
                        raise BrowserUnresponsive("Chrome did not publish its debugging port")
                self._ensure_page()
                if self.parallel:
                    if not _connected(self.context):
                        raise BrowserClosed("Chrome closed while preparing its first window")
                    self.ready.set()
        else:
            downloader.browser_session.browser = self.info
            ensure_enabled(self.context, downloader.article.settings.config)
            self._ensure_page()
        return self.context

    def _needs_restart(self):
        if self.parallel:
            return not self.ready.is_set() or not _connected(self.context)
        return not self.context.pages

    def _closed(self, context):
        # Playwright callback: signal only. Closing the driver and starting another belong to the
        # next job on the owner thread, outside the dispatcher's running event loop.
        if context is self.context:
            self.ready.clear()

    def _ensure_page(self):
        if self.page is None or self.page.is_closed():
            self.page = self.context.new_page()
            self._page_target = _page_target(self.context, self.page) if self.first.endpoint else ""

    def _open_another(self, downloader):
        """A window after the first: its driver connected to the first window's Chrome, its page a window of its own.
        Waits for the first window's Chrome while it starts; the first window starts it for this one when no paper of
        its own has (``starter``): after the batch's backend started again its first papers came in other windows,
        and each waited 180 s for a first window that had no paper (Windows, 2026-12-07)."""
        first = self.first
        starting = first.starter(downloader) if first.starter is not None and not first.ready.is_set() else None
        if not _first_ready(first, starting):
            raise BrowserUnresponsive("the batch's first window did not become ready")
        endpoint = first.endpoint
        if not endpoint or first.context is None:
            raise BrowserClosed("the batch's first window closed before joining")
        # Gone, or the first window started Chrome again (another school, its last sign-in forgotten): this one's
        # Chrome closed with it. A paper going on with it failed at once as 浏览器被关闭 (user's Mac, 2026-11-29).
        if self.context is not None and (not _connected(self.context) or self._joined != endpoint):
            self.disconnect()
        if self.context is None:
            from . import watchdog

            watchdog.install()
            try:
                self._driver, self.context = _backend().connect_window(endpoint, first.downloads)
            except Error as exc:
                if "connect ECONNREFUSED 127.0.0.1:" not in str(exc):
                    raise
                # The local DevTools listener vanished between the ready signal and this connection.
                if first.endpoint == endpoint:
                    first.ready.clear()
                raise BrowserClosed("the batch's Chrome refused its debugging connection") from exc
            self._joined = endpoint
            from .challenge.local.interaction import prepare_context

            with close_on_error(self.disconnect):
                prepare_context(self.context)
        downloader.browser_session.browser = first.info
        downloader.browser_session.browser_start = {"window": self.window}
        self._ensure_page()
        return self.context

    def keep_session(self):
        """While the batch waits (the hourly limit the user set): the last paper's
        article page, loaded again in the batch's tab, so the publisher's institutional
        session does not lapse for want of a request (Wiley: about half an hour,
        2026-11-12). Only after a paper that saved its PDF: a tab left on a school's
        login page is never taken away from the user.

        A Cloudflare check met on the way is cleared as a download clears it (its
        checkbox only). A page that does not come back to the article's site (a check
        that does not clear, the publisher's own sign-in, a load that hangs) leaves the
        tab blank, and no keep-alive runs again until a paper saves; the next paper signs
        in as a download does. The tab sat spinning on a Cloudflare check, and on
        Elsevier's sign-in page (id.elsevier.com) that never loaded, for the rest of the
        wait (Windows, 2026-11-13)."""
        page = self.page
        if self.context is None or page is None or page.is_closed() or not self.article_url:
            return {"kept": False, "reason": "no_publisher_page"}
        try:
            page.goto(self.article_url, wait_until="domcontentloaded", timeout=KEEP_SESSION_TIMEOUT_MS)
            reason = _settle(page, _site(self.article_url))
        except Exception as exc:
            reason = type(exc).__name__
        if not reason:
            return {"kept": True}
        self.article_url = ""
        try:
            page.goto("about:blank", timeout=5_000)
        except Exception:
            pass
        return {"kept": False, "reason": reason}

    def pump(self):
        """Between papers (the batch waiting for 登录并继续, for its hourly limit): the batch's
        tab goes on answering. Patchright sends every request of a tab with an init script
        through this process first, and a sync driver hears it only during a call of its
        own: with no paper running, the school's login page did not move after 登录
        (Windows, 2026-11-18).

        A window with no page answers through its context: in a batch whose papers run at
        once, a window whose paper is done and whose pages are closed keeps its driver until
        the batch ends, and that driver hears the requests of every window opened after it
        first. Sleeping instead, it held them: Wiley's papers in the windows opened after the
        other publishers' windows fell idle never loaded (Windows, 2026-11-30: a new window's
        Wiley article did not load in 60 s, and loaded in 0.3 s with the idle window answering)."""
        page, context = self.page, self.context
        if context is None:
            time.sleep(IDLE_PASS_MS / 1000)
            return
        from patchright.sync_api import TimeoutError as Waited

        from . import watchdog

        try:
            if page is not None and not page.is_closed():
                page.wait_for_timeout(IDLE_PASS_MS)
                return
            context.wait_for_event("close", timeout=IDLE_PASS_MS)
            return
        except Waited:
            return  # its time answering is over
        except Exception:
            pass  # the next paper finds the browser as it is and says so
        finally:
            watchdog.take_period()  # not the next paper's browser calls
        time.sleep(IDLE_PASS_MS / 1000)

    def drop_stuck_page(self) -> bool:
        """A browser call of this window never returned (the watchdog ended it): its tab, whose page may still hang,
        is closed from the browser's side (DevTools' /json/close, no driver needed), so a window connecting meanwhile
        does not wait on it: a driver connecting waits for every page in the browser to answer (two EKB pages hung for
        90 s and more held another paper's window up twice, Windows, 2026-12-08). The browser's last tab gets
        a blank one beside it first: closing it alone would close the browser under every window (the first window's
        stuck tab, the only one, stayed, and a window connecting waited its four tries out: Windows, 2026-12-08). Each
        reason it is not closed is in the log."""
        endpoint, target = self.first.endpoint, self._page_target
        if not endpoint:
            return False  # one paper after another: no window waits on it
        if not target:
            _log.info("batch window %s: its stuck tab not closed (its target unknown)", self.window)
            return False
        try:
            with _LOCAL.open(f"{endpoint}/json/list", timeout=5) as answer:
                pages = [str(t.get("id")) for t in json.load(answer) if t.get("type") == "page"]
            if target not in pages:
                _log.info("batch window %s: its stuck tab not closed (not among the browser's %d tabs)",
                          self.window, len(pages))
                return False
            if len(pages) < 2:
                _LOCAL.open(Request(f"{endpoint}/json/new?about:blank", method="PUT"), timeout=5).close()
            _LOCAL.open(f"{endpoint}/json/close/{target}", timeout=5).close()
        except Exception as exc:
            _log.info("batch window %s: its stuck tab not closed (%s)", self.window, type(exc).__name__)
            return False
        _log.info("batch window %s: its stuck tab closed", self.window)  # what a run's log shows it by
        self._page_target = ""
        self.page = None
        return True

    def finish_item(self):
        # A failed relaunch can leave no context. Preserve its exception through the bridge's finally.
        context = self.context
        if context is None:
            return
        # Keep the original tab and its native window. Article/PDF/login
        # popups cannot leak into the next publisher's page detection.
        for page in context.pages:
            if page is not self.page and not page.is_closed():
                page.close()

    def close(self):
        if self.window:
            # Its pages only: its driver stays until the batch ends (``disconnect``), Chrome keeps the profile's
            # downloads where the drivers share them only while every driver that set it is there.
            for page in list(getattr(self.context, "pages", []) or []):
                try:
                    if not page.is_closed():
                        page.close()
                except Exception:
                    pass
            self.page = None
            return
        context, self.context, self.page, self.info = self.context, None, None, None
        self.ready.clear()
        self.endpoint = ""
        self._page_target = ""
        if context is not None:
            context.close()

    def disconnect(self):
        """Another window's driver leaves (the batch's end, or Chrome gone): its pages closed first."""
        driver, self._driver = self._driver, None
        try:
            self.close()
        finally:
            self.context = self.page = None
            if driver is not None:
                try:
                    driver.stop()
                except Exception:
                    pass


active_batch: ContextVar[BatchBrowser | None] = ContextVar("active_browser_batch", default=None)

#: How long a window after the first waits for the first one's Chrome to start.
WINDOW_READY_SEC = 180


def _first_ready(first, starting=None) -> bool:
    """Whether the first window's Chrome is up within WINDOW_READY_SEC, started by a paper of the first window or by
    ``starting`` (its start for another window, a Future): a start that failed raises its error at once, as the first
    window's own paper would have (no Chrome or Edge, say)."""
    deadline = time.monotonic() + WINDOW_READY_SEC
    while not first.ready.wait(max(0.0, min(0.2, deadline - time.monotonic()))):
        if starting is not None and starting.done():
            starting.result()
            if not first.ready.is_set():
                raise BrowserClosed("the batch's Chrome closed before joining")
        if time.monotonic() >= deadline:
            return False
    return True


def _backend():
    from . import backend

    return backend


def _page_target(context, page) -> str:
    """The tab's DevTools target id ("" when it cannot be read)."""
    from .backend import _target_of

    return _target_of(context, page)


def _connected(context) -> bool:
    try:
        browser = context.browser
        return browser is None or browser.is_connected()
    except Exception:
        return False


# The downloads' folders of the batches whose windows share one (``shared_downloads``).
_SHARED: list[Path] = []
_SHARED_LOCK = threading.Lock()


def shared_downloads(folder) -> None:
    """Every window's downloads arrive in ``folder`` (Chrome keeps one downloads' folder for the profile): a driver
    whose own folder lacks a download takes it from there by its name (Playwright names each by its id). Without
    this a window's PDF was saved empty (Mac, 2026-11-29: the second driver's connection took the profile's
    downloads to its own folder)."""
    with _SHARED_LOCK:
        if Path(folder) not in _SHARED:
            _SHARED.append(Path(folder))
    _share_downloads()


def forget_downloads(folder) -> None:
    """The batch is over: its folder goes."""
    with _SHARED_LOCK:
        if Path(folder) in _SHARED:
            _SHARED.remove(Path(folder))
    shutil.rmtree(folder, ignore_errors=True)


def _shared_copy(found) -> Path | None:
    """Where a finished download is when not at ``found`` (its driver's own folder): a shared folder's file of its
    name; None when it is where its driver put it."""
    try:
        here = Path(found)
        if here.is_file() and here.stat().st_size:
            return None
    except (OSError, TypeError, ValueError):
        return None
    with _SHARED_LOCK:
        folders = list(_SHARED)
    for folder in folders:
        candidate = folder / here.name
        if candidate.is_file():
            return candidate
    return None


def _share_downloads() -> None:
    from patchright.sync_api import Download

    if getattr(Download, "_papersearch_shared", False):
        return
    original_path, original_save = Download.path, Download.save_as

    def path(self):
        found = original_path(self)
        return _shared_copy(found) or found

    def save_as(self, target):
        shared = _shared_copy(original_path(self))  # waits for the download to finish, as Playwright's does
        if shared is None:
            return original_save(self, target)
        Path(target).parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(shared, target)
        return None

    Download.path = path
    Download.save_as = save_as
    Download._papersearch_shared = True


class BatchThread(Executor):
    """The batch's one browser thread: runs its jobs in order, and with none waiting calls
    ``idle`` (BatchBrowser.pump), so the batch's tab works while no paper runs."""

    def __init__(self, idle, name="school-batch"):
        self._idle = idle
        self._jobs: queue.SimpleQueue = queue.SimpleQueue()
        self._closed = False
        self._thread = threading.Thread(target=self._run, name=name, daemon=True)
        self._thread.start()

    def submit(self, fn, /, *args, **kwargs):
        if self._closed:
            raise RuntimeError("cannot schedule new futures after shutdown")
        future = Future()
        self._jobs.put((future, fn, args, kwargs))
        return future

    def _run(self):
        while True:
            try:
                job = self._jobs.get(timeout=IDLE_POLL_SEC)
            except queue.Empty:
                try:
                    self._idle()
                except Exception:
                    time.sleep(IDLE_PASS_MS / 1000)
                continue
            if job is None:
                return
            future, fn, args, kwargs = job
            if not future.set_running_or_notify_cancel():
                continue
            try:
                future.set_result(fn(*args, **kwargs))
            except BaseException as exc:
                future.set_exception(exc)

    def shutdown(self, wait=True, *, cancel_futures=False):
        self._closed = True
        self._jobs.put(None)
        if wait:
            self._thread.join()


def _on_verification(page) -> bool:
    try:
        title = page.title()
    except Exception:
        title = ""  # mid-navigation: the URL still tells
    return challenges.looks_like_challenge(str(page.url or ""), title)


def _site(url: str) -> str:
    host = urlsplit(str(url or "")).hostname or ""
    return host[4:] if host.startswith("www.") else host


def _settle(page, site: str) -> str:
    """"" once the page has settled on the article's site, no Cloudflare check up; else,
    after KEEP_SESSION_SETTLE_SECONDS, "verification" or "signin" (another site: the
    publisher's sign-in, a school's login). A check's checkbox is clicked as in a
    download (at most three times, three seconds apart)."""
    from .challenge.local.interaction import click_checkbox
    until = time.monotonic() + KEEP_SESSION_SETTLE_SECONDS
    clicks, next_click = 0, 0.0
    page.wait_for_timeout(2000)  # a redirect the page makes once loaded
    while True:
        if _on_verification(page):
            reason = "verification"
            now = time.monotonic()
            if clicks < 3 and now >= next_click:
                if click_checkbox(page, timeout_ms=2500, checkpoint=lambda: None) == "clicked":
                    clicks, next_click = clicks + 1, time.monotonic() + 3
        elif _site(page.url) == site:
            return ""
        else:
            reason = "signin"
        if time.monotonic() >= until:
            return reason
        page.wait_for_timeout(1000)
