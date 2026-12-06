"""Task progress reporting via a well-known JSON file.

Writers (server / batch) report per-paper progress here; readers (the
floating progress window, ``paper-search-school progress``) watch the file. The two
are decoupled on purpose: a headless background task stays GUI-free while the
floating bar makes its progress visible on the desktop.

File: <data_dir>/progress/current.json — atomically replaced (tmp + rename)
on every update, so readers never see a torn write.
"""

from __future__ import annotations

import html
import json
import os
import re
import tempfile
import threading
import time
import uuid
from contextlib import contextmanager
from dataclasses import dataclass
from contextvars import ContextVar
from datetime import datetime
from pathlib import Path
from typing import Any, Callable

# progress_status.py also runs this file on its own, outside the package.
if __package__:
    from .data_home import default_data_dir
else:
    from data_home import default_data_dir

_LOCK = threading.Lock()
_STATE: dict[str, Any] = {}
_STARTED_MONO: float = 0.0
_STAGE_LISTENER: ContextVar[tuple[str, Callable[[str], None]] | None] = ContextVar(
    "school_request_stage_listener", default=None)
#: 并行下载 (user, 2026-11-29): the window of a batch whose papers run at once that the current download runs in
#: (server.py binds it); None for a download on its own or a batch one paper after another.
_WINDOW: ContextVar[int | None] = ContextVar("school_progress_window", default=None)
#: What the card says of the paper downloading. In a batch whose papers run at once, each window's paper keeps its own
#: under ``papers`` (by window), and the card's own fields are those of the paper it shows (``_show``). The browser's
#: processes (``browser_pid``, ``browser_pids``) are the batch's: its windows are one Chrome (user's Mac, 2026-11-29: a
#: click on a row said 未能切到下载浏览器, the paper shown being one whose window had none to say).
PAPER_KEYS = ("current", "title", "journal", "publisher", "notice", "stage", "phase", "part", "transfer",
              "supplements_saved", "supplements_total", "page_reading", "content", "markdown")

STAGES = frozenset({
    "starting", "opening_article", "waiting_login", "waiting_verification",
    # switching_school (没权限时换下一所学校): no step of its own, the card's line says "没权限，换××" (a school's name can
    # be long: the step bar's label would squeeze the bars; the line ends in … and says it all on hover).
    "checking_access", "fetching_pdf", "pdf_captured", "switching_school",
    "saved_pending_verification", "access_ready", "supplements_checked", "route_failed", "failed", "cancelled", "interrupted", "unknown",
})
_IDENTITY_FIELDS = frozenset({"schema_version", "run_id", "revision", "owner_pid"})

STALE_SECONDS = 120  # legacy reports expire; a living owner's stalled task stays visible
# Between two items of a serial batch no backend process owns the task; the
# caller is running its own (open-access) stages. Give up after this long.
BATCH_WAIT_STALE_SECONDS = 1800


def _progress_dir() -> Path:
    data_dir = default_data_dir()
    return data_dir / "progress"


def progress_path() -> Path:
    return _progress_dir() / "current.json"


def _atomic_write(payload: dict[str, Any], path: Path | None = None) -> None:
    path = path or progress_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(dir=str(path.parent), suffix=".tmp")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as fh:
            json.dump(payload, fh, ensure_ascii=False, indent=2)
        os.replace(tmp, path)
    except Exception:
        try:
            os.unlink(tmp)
        except OSError:
            pass
        raise


def _pid_alive(pid: int, *, created_before: float | None = None) -> bool:
    """Windows-safe liveness probe. NEVER use os.kill(pid, 0) on Windows —
    any signal value there calls TerminateProcess and would murder the bar."""
    if pid <= 0:
        return False
    try:
        if os.name != "nt":
            os.kill(pid, 0)
            return True
        import ctypes
        from ctypes import wintypes

        kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
        kernel32.OpenProcess.argtypes = [wintypes.DWORD, wintypes.BOOL, wintypes.DWORD]
        kernel32.OpenProcess.restype = wintypes.HANDLE
        kernel32.WaitForSingleObject.argtypes = [wintypes.HANDLE, wintypes.DWORD]
        kernel32.WaitForSingleObject.restype = wintypes.DWORD
        kernel32.CloseHandle.argtypes = [wintypes.HANDLE]
        kernel32.CloseHandle.restype = wintypes.BOOL
        access = 0x00100000 | (0x1000 if created_before is not None else 0)
        handle = kernel32.OpenProcess(access, False, int(pid))
        if not handle:
            return False
        try:
            # A terminated process can remain openable while another process
            # retains a handle. Only WAIT_TIMEOUT means it is still running.
            if kernel32.WaitForSingleObject(handle, 0) != 258:
                return False
            if created_before is not None:
                kernel32.GetProcessTimes.argtypes = [wintypes.HANDLE, *([ctypes.POINTER(wintypes.FILETIME)] * 4)]
                kernel32.GetProcessTimes.restype = wintypes.BOOL
                times = [wintypes.FILETIME() for _ in range(4)]
                if not kernel32.GetProcessTimes(handle, *(ctypes.byref(t) for t in times)):
                    return False
                created = ((times[0].dwHighDateTime << 32) | times[0].dwLowDateTime) / 10_000_000 - 11644473600
                if created > created_before:
                    return False  # the old window's PID was reused
            return True
        finally:
            kernel32.CloseHandle(handle)
    except Exception:
        return False


def ensure_progress_bar(config: dict[str, Any] | None = None) -> None:
    """Spawn the floating progress window once (no-op when one is already up).

    Called whenever a download task starts so the user sees progress without
    launching anything by hand; PaperSearch additionally prints the same
    stages to stderr. The window is an independent process guarded by
    ``progress/bar.pid``; a stale lock (dead window) is reclaimed.

    Disabled by config ``progress_bar_auto: false``, env
    ``SCHOOL_PROGRESS_BAR=0``, and always under pytest so test runs never
    open windows.
    """
    if os.environ.get("SCHOOL_PROGRESS_BAR") == "0":
        return
    if os.environ.get("SCHOOL_PROGRESS_BAR_CHILD") == "1":
        return
    if "PYTEST_CURRENT_TEST" in os.environ:
        return
    if config is not None and config.get("progress_bar_auto") is False:
        return
    if _window_up() is False:
        _spawn_window()


def _window_up() -> bool | None:
    """Whether a progress window is open; None when its lock cannot be read.
    A stale lock (the window died) counts as none: the next window takes it over."""
    lock = _progress_dir() / "bar.pid"
    try:
        if lock.exists():
            pid = int(lock.read_text(encoding="utf-8").strip() or 0)
            if _pid_alive(pid, created_before=lock.stat().st_mtime + 1):
                return True
        return False
    except (ValueError, OSError):
        return None


_SPAWNED: Any = None  # the window this process started last (close_unshown_window)


def _spawn_window() -> bool:
    global _SPAWNED
    try:
        import subprocess
        import sys

        kwargs = {"creationflags": 0x08000000} if os.name == "nt" else {}
        env = {**os.environ, "SCHOOL_PROGRESS_BAR_CHILD": "1"}
        command = [sys.executable, "-m", "paper_search_school.progress_capsule"]
        _SPAWNED = subprocess.Popen(
            command,
            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, stdin=subprocess.DEVNULL,
            env=env, start_new_session=(os.name != "nt"), **kwargs,
        )
        return True
    except Exception:
        return False


SETTINGS_REQUEST_SECONDS = 60  # a request no window has picked up by then is dropped


def _settings_request_path() -> Path:
    return _progress_dir() / "open-settings.json"


def open_settings(page: str = "home", service: str = "") -> str:
    """Show the progress window's settings (``paper-search-school settings``).

    An open window switches to them ("existing"). Otherwise a window starts on
    them ("opened"); it closes when they are closed with no download running,
    and a download that starts meanwhile shows in it. RuntimeError when no
    window could start."""
    up = _window_up()
    request = {"page": page, "service": service, "new_window": up is not True, "at": time.time()}
    path = _settings_request_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(dir=str(path.parent), suffix=".tmp")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as fh:
            json.dump(request, fh)
        os.replace(tmp, path)
    finally:
        Path(tmp).unlink(missing_ok=True)
    if up is True:
        return "existing"
    if not _spawn_window():
        path.unlink(missing_ok=True)
        raise RuntimeError("进度窗口没能启动")
    return "opened"


#: A window started for the settings takes them within this, once its page has loaded (it asks every second).
SETTINGS_SHOWN_SECONDS = 20


def settings_shown(timeout: float = SETTINGS_SHOWN_SECONDS) -> bool:
    """Whether the window's page took the settings request (take_settings_request) within ``timeout``. A page that
    never loaded never asks: an AI tool's sandbox left the window blank, its web engine kept from running
    (WorkBuddy on Windows, 2026-12-05)."""
    path = _settings_request_path()
    deadline = time.monotonic() + timeout
    while path.exists():
        if time.monotonic() >= deadline:
            return False
        time.sleep(0.2)
    return True


def close_unshown_window() -> None:
    """Close the window whose page never took the settings, and drop its request: opened from the user's own
    terminal next, the settings then start a window that works instead of going to this blank one."""
    import signal

    _settings_request_path().unlink(missing_ok=True)
    try:
        pid = int((_progress_dir() / "bar.pid").read_text(encoding="utf-8").strip() or 0)
    except (OSError, ValueError):
        pid = 0
    # The window's own process (it writes bar.pid before its page loads); on Windows os.kill ends it at once.
    if pid > 0 and _pid_alive(pid):
        try:
            os.kill(pid, signal.SIGTERM)
        except OSError:
            pass
    # And the process started for it, when that is another (a launcher), or bar.pid was not written yet.
    if _SPAWNED is not None and _SPAWNED.poll() is None:
        try:
            _SPAWNED.terminate()
        except OSError:
            pass


def take_settings_request() -> dict[str, Any] | None:
    """The pending request to show the settings, once; None when there is none
    or it is too old (the window it was meant for never came up)."""
    path = _settings_request_path()
    try:
        request = json.loads(path.read_text(encoding="utf-8"))
        path.unlink()
        fresh = time.time() - float(request["at"]) <= SETTINGS_REQUEST_SECONDS
    except (OSError, ValueError, TypeError, KeyError):
        return None
    if not fresh:
        return None
    return {"page": str(request.get("page") or "home"), "service": str(request.get("service") or ""),
            "new_window": request.get("new_window") is True}


@dataclass(frozen=True)
class BatchContext:
    """Position of one download inside a caller's serial batch.

    The counts are the caller's totals *before* this item, so items the caller
    finished without the backend (open access, Sci-Hub) are still counted.
    """

    batch_id: str
    index: int
    total: int
    done: int | None = None
    succeeded: int | None = None
    failed: int | None = None

    @classmethod
    def from_args(cls, batch_id: Any, index: Any, total: Any, done: Any = None,
                  succeeded: Any = None, failed: Any = None) -> "BatchContext | None":
        """Validated context, or None (then the download is reported on its own)."""
        def count(value: Any) -> int | None:
            return value if isinstance(value, int) and not isinstance(value, bool) and value >= 0 else None

        if not isinstance(batch_id, str) or not batch_id.strip() or len(batch_id) > 128:
            return None
        if count(index) is None or count(total) is None or not 1 <= index <= total <= 100_000:
            return None
        counts = [count(v) for v in (done, succeeded, failed)]
        return cls(batch_id.strip(), index, total, *counts)


def _batch_state(batch_id: str) -> dict[str, Any] | None:
    """This batch's report, if an earlier item or stretch left one.

    A finished stretch counts too: the institutional stretch of a batch ends
    before its supplementary files and the caller's final summary, and the
    batch keeps its start time (and run) across them."""
    try:
        state = json.loads(progress_path().read_text(encoding="utf-8"))
    except Exception:
        return None
    if isinstance(state, dict) and state.get("batch_id") == batch_id and state.get("status") in ("running", "done"):
        return state
    return None


#: What the card says of the paper it shows, which another paper does not keep (_adopt_batch).
PAPER_FIELDS = ("title", "journal", "publisher", "notice")


def bind_window(window: int | None):
    """The current download's window in a batch whose papers run at once (None: none); the token to unbind."""
    return _WINDOW.set(window)


def unbind_window(token) -> None:
    _WINDOW.reset(token)


def _window_paper() -> dict[str, Any] | None:
    """Under _LOCK: the current window's paper in a batch whose papers run at once ({} once it has left the card:
    what it says then goes nowhere); None for a download that is no window's."""
    window = _WINDOW.get()
    if window is None or not _STATE:
        return None
    papers = _STATE.get("papers")
    return papers.get(str(window), {}) if isinstance(papers, dict) else {}


def _show() -> None:
    """Under _LOCK: the card shows one of the papers downloading at once: the one asking for the user, else the one
    downloading longest (it stays until it ends). Its fields become the card's."""
    papers = _STATE.get("papers") if _STATE else None
    if not isinstance(papers, dict) or not papers:
        return
    asking = [str(entry.get("current") or "") for entry in (_STATE.get("attention") or {}).values() if isinstance(entry, dict)]
    shown = next((paper for paper in papers.values() if asking and paper.get("current") in asking), None)
    if shown is None:
        shown = min(papers.values(), key=lambda paper: paper.get("since") or 0)
    for key in PAPER_KEYS:
        if key in shown:
            _STATE[key] = shown[key]
        elif key not in ("current", "stage", "phase"):
            _STATE.pop(key, None)


def _adopt_batch(batch_id: str, total: int, counts: tuple[int | None, int | None, int | None],
                 *, beside_download: bool = False, **fields: Any) -> bool | None:
    """Continue this batch's report in the current process, or start it (True).

    ``beside_download``: an update from the caller's other lane. While a download
    of this batch runs here, only the totals and ``lanes`` change (False); while
    one runs in another process, nothing is written (None). Decided under the
    lock a starting download takes too, so neither overwrites the other."""
    global _STATE, _STARTED_MONO
    try:
        from .config import load_config

        ensure_progress_bar(load_config())
    except Exception:
        try:
            ensure_progress_bar()
        except Exception:
            pass
    previous = _batch_state(batch_id)
    with _LOCK:
        if (not beside_download and _STATE.get("batch_id") == batch_id and _STATE.get("status") == "running"
                and _STATE.get("papers") and _WINDOW.get() is None):
            # Papers downloading at once: a report of the caller changes the totals and its lines only.
            beside_download = True
        if beside_download:
            if (_STATE.get("batch_id") == batch_id and _STATE.get("status") == "running"
                    and not _STATE.get("awaiting_next")):
                done, succeeded, failed = counts
                _STATE.update(total=int(total), lanes=fields.get("lanes", ""),
                              **({"held": fields["held"]} if "held" in fields else {}),
                              **({"held_wait": fields["held_wait"]} if "held_wait" in fields else {}),
                              **({"later": fields["later"]} if "later" in fields else {}),
                              **({"done": done} if done is not None else {}),
                              **({"success": succeeded} if succeeded is not None else {}),
                              **({"failed": failed} if failed is not None else {}))
                _write_state()
                return False
            owner = previous.get("owner_pid") if previous else None
            if (previous is not None and previous.get("status") == "running" and not previous.get("awaiting_next")
                    and isinstance(owner, int) and owner != os.getpid() and _pid_alive(owner)):
                return None
        _STARTED_MONO = time.monotonic()
        if previous is not None and fields.get("current") and str(fields["current"]).lower() != str(previous.get("current") or "").lower():
            # Another paper: the last one's title, journal, publisher and notice go with it (user, 2026-11-21: the card kept
            # one paper's title, and its publisher in place of 开放下载, while the open-access lane went through others).
            previous = {key: value for key, value in previous.items() if key not in PAPER_FIELDS}
        if previous is None:
            previous = {
                # A lone download comes as a batch of one (its finished card gets the reason).
                "task": "机构 PDF 批量下载" if total > 1 else "机构 PDF 下载",
                "done": 0, "success": 0, "failed": 0,
                "started_at": datetime.now().isoformat(timespec="seconds"),
                "schema_version": 1,
                "run_id": str(uuid.uuid4()),
                "revision": 0,
            }
        done, succeeded, failed = counts
        window = _WINDOW.get()
        if _STATE.get("batch_id") == batch_id and _STATE.get("status") in ("running", "done"):
            previous = _STATE  # this process's own report, newer than the file it read above
        if window is not None and previous is not None and previous.get("status") == "running":
            # A window's paper of a batch whose papers run at once: the others' papers and prompts stay, and the counts
            # its download came with (the caller's when it started) never take back what was counted since.
            papers = previous.get("papers") if isinstance(previous.get("papers"), dict) else {}
            paper = {"since": time.time(), **{k: v for k, v in fields.items() if k in PAPER_KEYS}}
            _STATE = {
                **previous,
                "batch_id": batch_id,
                "total": int(total),
                "status": "running",
                "awaiting_next": False,
                "owner_pid": os.getpid(),
                "papers": {**papers, str(window): paper},
                **{k: v for k, v in fields.items() if k not in PAPER_KEYS},
                **{key: max(int(previous.get(key) or 0), value)
                   for key, value in (("done", done), ("success", succeeded), ("failed", failed)) if value is not None},
            }
            _STATE.pop("finished_at", None)
            _STATE.pop("results", None)
            _show()
            _write_state()
            return True
        _STATE = {
            **previous,
            "batch_id": batch_id,
            "total": int(total),
            "status": "running",
            "awaiting_next": False,
            "attention": {},
            "owner_pid": os.getpid(),
            **({"done": done} if done is not None else {}),
            **({"success": succeeded} if succeeded is not None else {}),
            **({"failed": failed} if failed is not None else {}),
            **fields,
        }
        if window is not None:
            _STATE["papers"] = {str(window): {"since": time.time(), **{k: v for k, v in fields.items() if k in PAPER_KEYS}}}
        _STATE.pop("finished_at", None)
        _STATE.pop("results", None)
        _write_state()
    return True


def _held_key(value: Any) -> str:
    """A held publisher's key as the caller sent it, which 登录并继续 sends back unchanged: the
    publisher's name ("Science"), else its DOI prefix ("10.1126/"); empty when it is not one short line.
    The batch keys them by name since 2026-11-17 (a publisher's other DOI prefixes wait with it); a
    check for DOI prefixes alone dropped every one of them, and the window showed no 登录并继续 (2026-11-23)."""
    if not isinstance(value, str) or not 0 < len(value) <= 120 or not value.isprintable() or value != value.strip():
        return ""
    return value


def _held(raw: Any) -> list[dict[str, Any]]:
    """The publishers whose papers the caller holds (their school login stopped working
    mid-batch): [{key (``_held_key``), name, count}], at most four, checked for the window."""
    held: list[dict[str, Any]] = []
    for entry in raw if isinstance(raw, list) else []:
        if not isinstance(entry, dict) or not _held_key(entry.get("key")):
            continue
        count = entry.get("count")
        if not isinstance(count, int) or isinstance(count, bool) or not 0 < count <= 1_000_000:
            continue
        name = _short_line(entry.get("name"), 40) or entry["key"]
        held.append({"key": entry["key"], "name": name, "count": count})
    return held[:4]


#: Why the caller holds a paper for a later try (``sync_batch``'s ``later``).
LATER_KINDS = ("no_access", "unexplained", "blocked", "login")


def _later(raw: Any) -> dict[str, Any]:
    """The papers the caller holds for a later try, by why (LATER_KINDS), and when the blocked ones are tried
    again (``blocked_at``, epoch seconds), checked for the window."""
    raw = raw if isinstance(raw, dict) else {}

    def count(value: Any) -> int:
        return value if isinstance(value, int) and not isinstance(value, bool) and 0 <= value <= _MAX_BATCH_PAPERS else 0

    later: dict[str, Any] = {kind: count(raw.get(kind)) for kind in LATER_KINDS}
    at = raw.get("blocked_at")
    if later["blocked"] and isinstance(at, (int, float)) and not isinstance(at, bool) and at > 0:
        later["blocked_at"] = float(at)
    # Each kind's papers by DOI (user, 2026-11-24: the window's 重试 list names them; 剩余 lists the others), as many as
    # it counts at most; none from a caller that does not send them.
    papers = raw.get("papers")
    if isinstance(papers, dict):
        later["papers"] = {kind: [doi for doi in papers.get(kind) if isinstance(doi, str) and 0 < len(doi) <= 300][:later[kind]]
                           for kind in LATER_KINDS if isinstance(papers.get(kind), list)}
    return later


def sync_batch(batch_id: str, total: int, done: int, succeeded: int, failed: int, *,
               current: str = "", finished: bool = False, results: Any = None,
               phase: str = "", channel: str = "", lanes: str = "", held: Any = None,
               held_wait: bool = False, later: Any = None, switch_to: str = "") -> bool:
    """Record batch totals for items finished without the backend, or the batch end.

    ``results`` (the batch end only) is the caller's summary of every item,
    for the finished window: see ``_batch_results``. It updates an existing
    report and never opens a window for a batch the backend did not show.
    ``phase`` replaces the waiting line and ``channel`` names where the caller
    fetches from (its open-access stretch, before any publisher); both are
    short single lines and are dropped at the batch end. ``lanes`` is one line on
    what each lane got in a batch whose open-access checks run beside its downloads;
    it may come while a download of the batch runs, which then keeps its paper,
    stage and prompts (``_adopt_batch``). ``held``: the publishers the caller holds
    (``_held``), each with a button to go on with them; an empty list clears them.
    ``held_wait``: nothing else is left and the batch waits for the user to go on with
    them or end it (each report says it again; any other report, or a download, ends it).
    ``later``: the papers the caller holds for a later try (``_later``), kept until the next
    report that says them; dropped at the batch end. ``switch_to``: the school the caller now
    tries its papers without access with, which the card names for a moment (``switch_note``)."""
    ctx = BatchContext.from_args(batch_id, max(1, min(done, total)), total, done, succeeded, failed)
    if ctx is None or done > total:
        return False
    summary = _batch_results(results) if finished and results is not None else None
    previous = _batch_state(ctx.batch_id)
    if finished and previous is None and (done == 0 or summary is not None):
        return False
    phase, channel, lanes = _short_line(phase), _short_line(channel), _short_line(lanes)
    school = _short_line(switch_to, 40)
    if finished:
        with _LOCK:
            if _STATE.get("batch_id") == ctx.batch_id:
                _STATE.pop("papers", None)  # the batch's end: no window's paper is left on the card
    adopted = _adopt_batch(ctx.batch_id, total, (done, succeeded, failed),
                           beside_download=bool(lanes) and not finished,
                           **({"current": current} if current else {}),
                           **({"lanes": lanes} if lanes or finished else {}),
                           **({"held": [] if finished else _held(held)} if held is not None or finished else {}),
                           held_wait=bool(held_wait) and not finished,
                           **({"later": {} if finished else _later(later)} if later is not None or finished else {}),
                           **({"switch_note": {"school": school, "at": time.time()}} if school and not finished else {}),
                           stage="saved_pending_verification" if finished else "starting",
                           channel="" if finished else channel,
                           phase=(f"批量下载结束：成功 {succeeded}，失败 {failed}" if finished
                                  else phase or f"已完成 {done}/{total} 篇，等待下一篇"))
    if not adopted:
        return adopted is False  # beside a download: written here, or left to its process
    with _LOCK:
        if finished:
            _STATE.update(status="done", awaiting_next=False,
                          finished_at=datetime.now().isoformat(timespec="seconds"))
            if summary is not None:
                started = summary.pop("started", None)
                if started is not None and started < str(_STATE.get("started_at") or "~"):
                    _STATE["started_at"] = started  # the caller's open stages ran before the window
                if summary.pop("stopped", False):
                    _STATE["status"] = "cancelled"
                folder = summary.pop("folder", None)
                if folder:
                    _STATE["output_dir"] = folder  # the whole batch, not the last paper's folder
                _STATE["results"] = summary
        else:
            _STATE.update(awaiting_next=True)
        _write_state()
    return True


def _short_line(value: Any, limit: int = 80) -> str:
    """A caller's display text as one short line (empty when it is not text)."""
    if not isinstance(value, str):
        return ""
    return " ".join(value.split())[:limit]


# The five failure classes (PaperSearch's failureClass.ts; docs/contracts/failure-reasons.zh.md), and the eight before
# 2026-11-22 as they map to them (a PaperSearch older than this backend may still send those).
FAILURE_CLASSES = ("no_access", "user_side", "external", "unsupported", "unexplained")
_OLD_CLASSES = {"school_side": "external", "publisher_or_network": "external", "article_or_site": "external",
                "adaptation": "unsupported"}


def _failure_class(value: Any) -> str:
    value = _OLD_CLASSES.get(value, value) if isinstance(value, str) else value
    return value if value in FAILURE_CLASSES else "unexplained"

_RESULT_CONTENTS = ("main", "supplements", "both", "markdown")
# A bound against malformed input only: a batch has no limit since 7a38a068 (user, 2026-11-17). Left at its old 1000,
# a batch's papers after the 1000th were left out of the lists (user, 2026-11-21: 失败 1 on the card, the list empty,
# the failed paper the 1211th of 1551; 成功 and 剩余 stopped at 1000 too).
_MAX_BATCH_PAPERS = 100_000
_MAX_RESULT_TEXT = 300


def _display_text(value: Any) -> str:
    """A caller's text for the window: plain, one line, bounded.

    Crossref's titles and journals can keep HTML entities ("Arthritis &amp; Rheumatology")
    and markup ("<i>Glossostemon bruguieri</i>"); the card shows plain text."""
    if not isinstance(value, str):
        return ""
    return " ".join(re.sub(r"<[^<>]{1,40}>", "", html.unescape(value)).split())[:_MAX_RESULT_TEXT]


def _batch_results(raw: Any) -> dict[str, Any] | None:
    """The caller's end-of-batch summary, checked and bounded for the window.

    Wire shape (PaperSearch writes it, the window only lays it out):
    ``content``; ``folder`` (the batch's download folder, absolute);
    ``started`` (epoch seconds the batch began); ``stopped``;
    ``main`` (main texts saved), ``supplements`` (attachment files saved),
    ``no_supplements`` (pages that listed none); ``markdown`` (papers whose Markdown was
    saved, when the batch asked for it beside the PDF or the files); ``sources`` ([label, count]);
    ``source_details`` ([label, text]: a label's sources, shown in brackets after its count);
    ``failures`` ([{cls, reason, title, journal, doi, note}]) with ``cls`` one
    of FAILURE_CLASSES and a short ``reason`` text; ``supplement_failures``, the
    same for papers whose main text was saved but not every supplementary file
    (content "both"); ``markdown_failures``, the same for papers saved without the
    Markdown the batch asked for. A failure from a site not yet supported adds
    ``unverified`` (true), its ``note`` saying where it fell short. Anything else is dropped.
    """
    if not isinstance(raw, dict):
        return None

    def count(value: Any) -> int:
        return value if isinstance(value, int) and not isinstance(value, bool) and 0 <= value <= 1_000_000 else 0

    text = _display_text
    summary: dict[str, Any] = {
        "content": raw.get("content") if raw.get("content") in _RESULT_CONTENTS else "main",
        "main": count(raw.get("main")),
        "supplements": count(raw.get("supplements")),
        "no_supplements": count(raw.get("no_supplements")),
        **({"markdown": count(raw.get("markdown"))} if "markdown" in raw else {}),
        "sources": [[text(s[0]), count(s[1])] for s in (raw.get("sources") or [])[:8]
                    if isinstance(s, list) and len(s) == 2 and text(s[0]) and count(s[1])]
        if isinstance(raw.get("sources"), list) else [],
        "source_details": {text(s[0]): text(s[1]) for s in (raw.get("source_details") or [])[:8]
                           if isinstance(s, list) and len(s) == 2 and text(s[0]) and text(s[1])}
        if isinstance(raw.get("source_details"), list) else {},
        "failures": [],
        "supplement_failures": [],
        "markdown_failures": [],
        "stopped": raw.get("stopped") is True,
    }
    for key in ("failures", "supplement_failures", "markdown_failures"):
        listed = raw.get(key)
        for item in (listed if isinstance(listed, list) else [])[:_MAX_BATCH_PAPERS]:
            if not isinstance(item, dict) or not text(item.get("reason")):
                continue
            summary[key].append({
                "cls": _failure_class(item.get("cls")),
                **{field: text(item.get(field)) for field in ("reason", "title", "journal", "doi", "note")},
                # A site not yet supported (its note says where it fell short).
                **({"unverified": True} if item.get("unverified") is True else {}),
            })
    if not summary["markdown_failures"]:
        del summary["markdown_failures"]  # only a batch with papers saved without their Markdown has it
    folder = raw.get("folder")
    if isinstance(folder, str) and 0 < len(folder) <= 4096 and os.path.isabs(folder):
        summary["folder"] = folder
    started = raw.get("started")
    if isinstance(started, (int, float)) and not isinstance(started, bool) and 0 < time.time() - started < 31 * 86400:
        summary["started"] = datetime.fromtimestamp(started).isoformat(timespec="seconds")
    return summary


# A paper's states in the order it moves through them: open access not checked
# yet, waiting for (or in) the institutional download, then its result.
# stopped: left undone by the user's stop, an end state as ok and failed (2026-11-16).
PAPER_STATES = {"open": 0, "school": 1, "ok": 2, "failed": 2, "stopped": 2}
# A site's host as the caller names it (ard.eular.org).
_HOST = re.compile(r"[a-z0-9](?:[a-z0-9-]{0,62}\.)+[a-z]{2,63}")
_PAPERS_LOCK = threading.Lock()


def papers_path() -> Path:
    return _progress_dir() / "papers.json"


def _paper(raw: Any) -> dict[str, Any] | None:
    """One paper as the caller sent it, checked and bounded (see ``sync_papers``)."""
    if not isinstance(raw, dict) or raw.get("state") not in PAPER_STATES:
        return None
    index = raw.get("index")
    if not isinstance(index, int) or isinstance(index, bool) or not 1 <= index <= _MAX_BATCH_PAPERS:
        return None
    paper = {"index": index, "state": raw["state"],
             **{field: _display_text(raw.get(field)) for field in ("doi", "title", "journal")}}
    if paper["state"] == "ok":
        paper.update(via=_display_text(raw.get("via")), detail=_display_text(raw.get("detail")))
        path = raw.get("path")
        if isinstance(path, str) and 0 < len(path) <= 4096 and os.path.isabs(path):
            paper["path"] = path
        # A batch of the supplementary files alone: how many this paper got (0: its page listed none).
        files = raw.get("supplements_saved")
        if isinstance(files, int) and not isinstance(files, bool) and 0 <= files <= 100_000:
            paper["supplements_saved"] = files
        if raw.get("supplement_reason"):  # saved, but not every supplementary file
            paper.update(supplement_cls=_failure_class(raw.get("supplement_cls")),
                         supplement_reason=_display_text(raw.get("supplement_reason")))
        if raw.get("markdown_reason"):  # saved, without the Markdown asked for
            paper.update(markdown_cls=_failure_class(raw.get("markdown_cls")),
                         markdown_reason=_display_text(raw.get("markdown_reason")))
        # Saved with a Markdown its checks found short, from a registered site's page (user, 2026-11-17).
        if _display_text(raw.get("markdown_doubt_reason")):
            paper.update(markdown_doubt_reason=_display_text(raw.get("markdown_doubt_reason")),
                         markdown_doubt_note=_display_text(raw.get("markdown_doubt_note")))
    elif paper["state"] == "failed":
        paper.update(cls=_failure_class(raw.get("cls")), reason=_display_text(raw.get("reason")))
    # Its page from a site not yet supported (user, 2026-11-16): the site, whether its Markdown
    # was kept or the batch gave the site up, a note on what it lacked, the kept report.
    host = raw.get("markdown_host")
    if paper["state"] in ("ok", "failed") and isinstance(host, str) and _HOST.fullmatch(host):
        paper.update(markdown_host=host, markdown_saved=raw.get("markdown_saved") is True)
        if raw.get("markdown_skipped") is True:
            paper["markdown_skipped"] = True
        if _display_text(raw.get("markdown_rules")):
            paper["markdown_rules"] = _display_text(raw.get("markdown_rules"))
        if _display_text(raw.get("markdown_note")):
            paper["markdown_note"] = _display_text(raw.get("markdown_note"))
        report = raw.get("markdown_report")
        if isinstance(report, str) and 0 < len(report) <= 4096 and os.path.isabs(report) and report.endswith("_markdown-report.json"):
            paper["markdown_report"] = report
    return paper


def sync_papers(batch_id: str, folder: str, papers: Any) -> bool:
    """Each paper of a batch, for the lists behind the window's 成功, 失败 and 剩余.

    The caller sends every paper once, then the ones that changed; they are merged
    into ``papers.json`` by ``index`` (1..N), and a paper's state only moves forward
    (``PAPER_STATES``). Another batch starts a new list. Wire shape of a paper:
    ``index``, ``doi``, ``title``, ``journal``, ``state``; a saved one adds ``via``
    (开放下载 or 机构下载), ``detail`` (the open source when not open access: 出版社 API,
    Sci-Hub, 预印本), ``path`` (the PDF, absolute, wherever the paper was sent),
    ``supplements_saved`` (a batch of the supplementary files alone: how many it got) and,
    missing supplementary files, ``supplement_cls`` and ``supplement_reason``; a failed
    one ``cls`` (one of FAILURE_CLASSES) and ``reason``; a saved one without the Markdown
    asked for, ``markdown_cls`` and ``markdown_reason``; either, its page from a site not
    yet supported, ``markdown_host``, ``markdown_saved``, ``markdown_skipped`` (the batch
    gave the site up), ``markdown_note`` and ``markdown_report`` (the page and its checks
    kept for a report, absolute). ``folder`` is the batch's
    download folder. Kept apart from the progress file, which the downloading process
    rewrites every moment."""
    if not isinstance(batch_id, str) or not 0 < len(batch_id) <= 128 or not isinstance(papers, list):
        return False
    with _PAPERS_LOCK:
        try:
            listed = json.loads(papers_path().read_text(encoding="utf-8"))
        except Exception:
            listed = None
        if not isinstance(listed, dict) or listed.get("batch_id") != batch_id or not isinstance(listed.get("papers"), dict):
            listed = {"batch_id": batch_id, "folder": "", "papers": {}}
        if isinstance(folder, str) and 0 < len(folder) <= 4096 and os.path.isabs(folder):
            listed["folder"] = folder
        known = listed["papers"]
        for raw in papers[:_MAX_BATCH_PAPERS]:
            paper = _paper(raw)
            if paper is None:
                continue
            before = known.get(str(paper["index"]))
            if before and PAPER_STATES.get(before.get("state"), 0) > PAPER_STATES[paper["state"]]:
                continue  # a late report never takes a paper back
            known[str(paper["index"])] = paper
        try:
            _atomic_write(listed, papers_path())
        except Exception:
            return False  # the lists are optional; the download goes on
    return True


def read_papers() -> dict[str, Any] | None:
    try:
        listed = json.loads(papers_path().read_text(encoding="utf-8"))
    except Exception:
        return None
    return listed if isinstance(listed, dict) and isinstance(listed.get("papers"), dict) else None


def hourly_phase(publisher: str, limit: Any, until: float) -> str:
    """The status line while an article waits for the hourly limit the user set."""
    resume = time.strftime("%H:%M", time.localtime(until))
    return f"{publisher} 一小时内已打开 {limit} 篇（每小时上限），{resume} 继续这一篇"


def hourly_limit_now(publisher: str, limit: int, until: float) -> bool:
    """The window's hold for ``publisher`` with the limit as the user set it now: changed in the
    settings window while the batch waits and still over it (2026-11-19). True when it changed."""
    with _LOCK:
        hold = _STATE.get("hourly_wait")
        if not isinstance(hold, dict) or hold.get("publisher") != publisher or hold.get("limit") == limit:
            return False
        phase = hourly_phase(publisher, limit, until)
        if _STATE.get("phase") == hold.get("phase"):
            _STATE["phase"] = phase
        _STATE["hourly_wait"] = {**hold, "limit": limit, "until": until, "phase": phase}
        _write_state()
    return True


@contextmanager
def tracked_download(current: str, output_dir: Any = None, batch: BatchContext | None = None,
                     content: str = "main", markdown: bool = False, title: str = ""):
    """One institutional download as a reported task (progress window + live preview).

    Every single-paper entry point (MCP tool, ``publisher-check``) runs inside
    this, so the floating window and the browser preview start the same way.
    The caller stores the result dict under ``outcome["result"]`` and may set
    ``outcome["failure_phase"]``. Inside a serial batch the item continues the
    batch's report (``k / N``) and the window stays open between items.
    ``content`` (main / supplements / both / markdown) is shown as a small label, with
    "+Markdown" when ``markdown`` (the page is read too).
    ``outcome["paused"]`` (a phase text) means the article has not run yet and
    the batch tries it again later (publisher's hourly limit): nothing is
    counted and the window stays open; ``outcome["hourly_wait"]`` (publisher,
    limit, until) keeps the window saying so until then, whatever the batch's
    other lane reports meanwhile. The next article clears it.
    """
    if batch is None:
        start_task("机构 PDF 下载", total=1, current=current, phase="进入机构访问")
    else:
        done = batch.done if batch.done is not None else (None if _batch_state(batch.batch_id) else batch.index - 1)
        _adopt_batch(batch.batch_id, batch.total, (done, batch.succeeded, batch.failed),
                     current=current, stage="starting", channel="",
                     phase=f"第 {batch.index}/{batch.total} 篇：进入机构访问" if batch.total > 1 else "进入机构访问")
        _notify_stage("starting", current)
    with _LOCK:
        _STATE.pop("hourly_wait", None)  # this article runs: no longer held by the hourly limit
        _STATE.pop("held_wait", None)  # nor waiting for the user to go on with held publishers
    update(content=content if content in ("main", "supplements", "both", "markdown") else "main",
           markdown=bool(markdown), page_reading=False)
    if batch is not None:
        with _LOCK:
            # What the batch was asked for, kept from its first article: its lists say what its failed papers did not
            # get by it. ``content`` is the running article's (the card's label), and the batch's end asks for the
            # Markdown alone of those short of figures: the failed list's heading said "Markdown 未生成" a while
            # (Windows, 2026-11-24).
            if _STATE and _STATE.get("batch_content_of") != batch.batch_id:
                _STATE["batch_content"] = _STATE.get("content")
                _STATE["batch_content_of"] = batch.batch_id
                _write_state()
    if output_dir:
        set_output_dir(output_dir)
    name_journal(current, title=title)
    outcome: dict[str, Any] = {}
    try:
        yield outcome
    finally:
        if _WINDOW.get() is not None and batch is not None:
            _leave_window(outcome)
        elif outcome.get("paused") and batch is not None:
            with _LOCK:
                if _STATE:
                    _STATE.update(awaiting_next=True, phase=str(outcome["paused"]),
                                  **({"hourly_wait": outcome["hourly_wait"]} if outcome.get("hourly_wait") else {}))
                    _write_state()
        else:
            _finish_download(outcome, current, batch, content)


def _leave_window(outcome: dict[str, Any]) -> None:
    """A window's paper of a batch whose papers run at once ended (or waits for its publisher's hour): it leaves the
    card, which shows another one downloading; with none left the card waits for the next, as between two papers of
    a batch. The caller counts it (its next report)."""
    with _LOCK:
        if not _STATE:
            return
        papers = _STATE.get("papers") if isinstance(_STATE.get("papers"), dict) else {}
        papers.pop(str(_WINDOW.get()), None)
        attention = _STATE.get("attention") if isinstance(_STATE.get("attention"), dict) else {}
        current = str(((outcome.get("result") or {}).get("identifier")) or "")
        for key in [key for key, entry in attention.items() if isinstance(entry, dict) and current
                    and str(entry.get("current") or "").lower() == current.lower()]:
            attention.pop(key, None)
        if papers:
            _show()
        else:
            _STATE.pop("papers", None)
            _STATE.update(awaiting_next=True, transfer=None, phase=str(outcome.get("paused") or "")
                          or f"已完成 {int(_STATE.get('done') or 0)}/{int(_STATE.get('total') or 0)} 篇，等待下一篇")
        _write_state()


def _finish_download(outcome: dict[str, Any], current: str, batch: BatchContext | None,
                     content: str = "main") -> None:
    """Count the download and show how it ended (end of ``tracked_download``)."""
    result = outcome.get("result") or {}
    succeeded = result.get("success") is True
    # `login` and the full-text page alone stop at the article's access: no PDF was taken.
    access_only = succeeded and isinstance(result.get("login"), dict) and not result.get("file")
    phase = ("全文网页已读取" if access_only and result.get("fulltext_page")
             else "已确认全文访问，未取 PDF" if access_only else "PDF 已保存，待内容核验" if succeeded
             else outcome.get("failure_phase", "下载未完成"))
    stage = "access_ready" if access_only else "saved_pending_verification" if succeeded else "failed"
    files = (outcome.get("result") or {}).get("supplements")
    checked = (content == "supplements" and isinstance(files, list)
               and (files or succeeded or (outcome.get("result") or {}).get("error_type") == "supplements_only")
               and all(isinstance(f, dict) and f.get("status") == "saved" for f in files))
    if checked:
        succeeded = True  # A completed empty check is not a failed download.
        stage = "supplements_checked"
        phase = f"补充材料已保存 {len(files)} 个" if files else "已检查，页面未列出补充材料"
    report_stage(stage, current=current)
    # A saved PDF is the caller's to count once it has checked the article's
    # identity; its totals come with the next item. Counted here, an article
    # left for review showed as a success, then a failure (RSC, Windows 2026-11-08).
    pending = (stage == "saved_pending_verification" and batch is not None
               and batch.succeeded is not None and batch.index < batch.total)
    advance(succeeded, current=current, phase=phase, pending=pending)
    if batch is not None and batch.index < batch.total:
        with _LOCK:
            if _STATE:
                _STATE.update(awaiting_next=True,
                              phase=f"第 {batch.index}/{batch.total} 篇{'已检查' if checked else '已保存' if succeeded else '未完成'}，等待下一篇")
                _write_state()
    else:
        finish()


def name_journal(current: str, look_up: Callable[[str], dict[str, Any]] | None = None,
                 title: str = "") -> threading.Thread | None:
    """The paper's journal on the card, where PaperSearch gave none (a list of DOIs; user, 2026-11-21: the card said
    Elsevier, the publisher, for a paper of Metabolism): looked up beside the download (Crossref, kept by
    entitlements.journal_identity), said once known, while the card is still on that paper."""
    if look_up is None and os.environ.get("SCHOOL_PROGRESS_BAR") == "0":
        return None  # no card to say it on (and no lookups from the tests)
    with _LOCK:
        paper = _window_paper()
        if paper is not None:
            if paper.get("journal") or str(paper.get("current") or "") != current or not current:
                return None
        elif not _STATE or _STATE.get("journal") or str(_STATE.get("current") or "") != current or not current:
            return None
        # The title the download was given (the card shows it only once the article's page is open, 2026-12-06).
        title = str(title or (paper if paper is not None else _STATE).get("title") or "").strip()

    def look() -> None:
        try:
            if not _DOI_NAME.match(current):
                # Named otherwise (CNKI's cnki:<export id>): no lookup knows it; the batch's list gave its journal
                # (or its university), by the paper's title (2026-12-06).
                name = _listed_journal(title)
            elif look_up is None:
                from .entitlements import journal_identity

                name = str(journal_identity(current).get("journal") or "").strip()
            else:
                name = str(look_up(current).get("journal") or "").strip()
        except Exception:
            return  # the card keeps the publisher
        if not name:
            return
        with _LOCK:
            papers = _STATE.get("papers") if _STATE and isinstance(_STATE.get("papers"), dict) else {}
            for paper in papers.values():
                if str(paper.get("current") or "") == current and not paper.get("journal"):
                    paper["journal"] = name
                    _show()
                    _write_state()
                    return
            if _STATE and str(_STATE.get("current") or "") == current and not _STATE.get("journal"):
                _STATE["journal"] = name
                _write_state()

    thread = threading.Thread(target=look, name="journal-name", daemon=True)
    thread.start()
    return thread


_DOI_NAME = re.compile(r"10\.\d{4,9}/")


def _listed_journal(title: str) -> str:
    """The journal the batch's list (``read_papers``) gives the paper of this title; "" when none."""
    listed = read_papers() or {}
    for paper in (listed.get("papers") or {}).values():
        if isinstance(paper, dict) and title and str(paper.get("title") or "").strip() == title:
            return str(paper.get("journal") or "").strip()
    return ""


def _write_state() -> None:
    """Called under _LOCK; revisions count successful atomic replacements only."""
    payload = {
        **_STATE,
        "updated_at": datetime.now().isoformat(timespec="seconds"),
        "revision": _STATE.get("revision", 0) + 1,
    }
    try:
        _atomic_write(payload)
    except Exception:
        # Progress is best-effort; never fail the download because of its UI.
        return
    _STATE.update(payload)


@contextmanager
def listen_for_stages(identifier: str, listener: Callable[[str], None]):
    """Bind live events to this operation, without consulting shared GUI state.

    asyncio.to_thread copies this context. Unbound source-pool threads are
    deliberately excluded; their caller must explicitly propagate the context.
    """
    from .identifiers import normalize_doi

    token = _STAGE_LISTENER.set((normalize_doi(identifier).lower(), listener))
    try:
        yield
    finally:
        _STAGE_LISTENER.reset(token)


def _notify_stage(stage: str, current: str = "") -> None:
    bound = _STAGE_LISTENER.get()
    if bound is None:
        return
    from .identifiers import normalize_doi

    identifier, listener = bound
    if current and normalize_doi(current).lower() != identifier:
        return
    # Optional observers cannot turn a download into a failure. Never log
    # observer exceptions, which may carry transport or authentication data.
    try:
        listener(stage)
    except Exception:
        pass


def report_stage(stage: str, *, current: str = "") -> None:
    """Report an explicit machine stage, independently of GUI prose.

    saved_pending_verification means bytes were saved, not that the product
    verified the article's identity; access_ready, that the article opened in
    full and no PDF was asked for (``login``, the full-text page alone). route_failed leaves the task running for
    other routes. No stage is inferred from phase text.
    """
    if not isinstance(stage, str) or stage not in STAGES:
        raise ValueError("invalid progress stage")
    # Stage-only callers (e.g. a wait on the user's login) must retain the DOI
    # already bound by start_task; otherwise filtered monitors lose the run.
    update(stage=stage, **({"current": current} if current else {}))
    _notify_stage(stage, current)


def start_task(task: str, total: int, **extra: Any) -> None:
    """Begin (or restart) the reported task with a known total."""
    global _STATE, _STARTED_MONO
    try:
        from .config import load_config

        ensure_progress_bar(load_config())
    except Exception:
        try:
            ensure_progress_bar()
        except Exception:
            pass
    with _LOCK:
        _STARTED_MONO = time.monotonic()
        _STATE = {
            "task": task,
            "total": int(total),
            "done": 0,
            "success": 0,
            "failed": 0,
            "current": "",
            "phase": "",
            "status": "running",
            "attention": {},
            "started_at": datetime.now().isoformat(timespec="seconds"),
            **extra,
            "schema_version": 1,
            "run_id": str(uuid.uuid4()),
            "revision": 0,
            "owner_pid": os.getpid(),
            "stage": "starting",
        }
        _write_state()

    _notify_stage("starting", str(extra.get("current", "")))


def update(**kw: Any) -> None:
    """Merge fields into the current report (done/success/failed/current/...)."""
    if _IDENTITY_FIELDS.intersection(kw):
        raise ValueError("progress identity fields are managed by start_task")
    if "stage" in kw and (not isinstance(kw["stage"], str) or kw["stage"] not in STAGES):
        raise ValueError("invalid progress stage")
    with _LOCK:
        if not _STATE:
            return
        paper = _window_paper()
        if paper is not None:
            paper.update({k: v for k, v in kw.items() if k in PAPER_KEYS})
            _STATE.update({k: v for k, v in kw.items() if k not in PAPER_KEYS})
            _show()
        else:
            _STATE.update(kw)
        _write_state()


#: A file arriving is written into the report at most this often (the window reads it twice a second).
TRANSFER_WRITE_SEC = 0.5


class Transfer:
    """One file arriving, said on the window's card (``transfer``: the PDF or a supplementary file, which of
    how many, its name, the bytes so far and in all, when it started and when bytes last came). User,
    2026-11-26: a big file's size and how far it has come, so that a slow one is not taken for a stuck
    one. A context manager: the report forgets it when it ends (another's, started since, is kept)."""

    def __init__(self, kind: str, size: int = 0, *, index: int = 0, count: int = 0, name: str = "") -> None:
        self.kind, self.index, self.count, self.name = kind, int(index or 0), int(count or 0), str(name or "")[:120]
        self.size = max(0, int(size or 0))
        self.done = 0
        self.started = self.at = time.time()
        self._written = 0.0
        self._id = uuid.uuid4().hex[:12]

    def __enter__(self) -> "Transfer":
        self._write()
        return self

    def __exit__(self, *exc: Any) -> None:
        self.close()

    def add(self, count: int) -> None:
        """``count`` more bytes have come."""
        if count <= 0:
            return
        self.done += count
        self.at = time.time()
        if self.at - self._written >= TRANSFER_WRITE_SEC:
            self._write()

    def _write(self) -> None:
        self._written = time.time()
        update(transfer={"id": self._id, "kind": self.kind, "index": self.index, "count": self.count,
                         "name": self.name, "size": self.size, "done": self.done,
                         "started": self.started, "at": self.at})

    def close(self) -> None:
        with _LOCK:
            holder = _window_paper()
            holder = _STATE if holder is None else holder
            current = holder.get("transfer")
            if not (isinstance(current, dict) and current.get("id") == self._id):
                return
            holder["transfer"] = None
            if holder is not _STATE:
                _show()
            _write_state()


def batch_id() -> str:
    """The caller's serial batch the current download belongs to; "" for a download on its own."""
    with _LOCK:
        return str(_STATE.get("batch_id") or "")


def current_part() -> str:
    """The part of the paper the window says is being fetched ("main", "supplements",
    "markdown"), or ""."""
    with _LOCK:
        paper = _window_paper()
        return str((_STATE if paper is None else paper).get("part") or "")


def advance(ok: bool, current: str = "", phase: str = "", *, pending: bool = False) -> None:
    """Record one finished item (the hot path for per-paper lanes); ``pending``:
    finished, but whether it succeeded is the caller's to count."""
    if _WINDOW.get() is not None:
        return  # papers downloading at once: the batch's caller counts each (its reports)
    with _LOCK:
        if not _STATE:
            return
        _STATE["done"] = int(_STATE.get("done", 0)) + 1
        if not pending:
            _STATE["success"] = int(_STATE.get("success", 0)) + (1 if ok else 0)
            _STATE["failed"] = int(_STATE.get("failed", 0)) + (0 if ok else 1)
        if current:
            _STATE["current"] = current
        if phase:
            _STATE["phase"] = phase
        _write_state()


def has_attention(*, current: str = "", excluding: str = "") -> bool:
    """Whether another reminder already asks this paper's user to act."""
    with _LOCK:
        return any(key != excluding and (not current or value.get("current") == current)
                   for key, value in _STATE.get("attention", {}).items())


def set_attention(key: str, message: str, *, current: str = "", phase: str = "",
                  deadline: float | None = None, ways: list[str] | None = None, school: str = "") -> None:
    """Show a manual-action reminder without stopping other workers; ``deadline``
    (epoch seconds) is when the wait ends, for the window's countdown. ``ways``: the ways a sign-in chooser
    offers, picked from in the window itself (with ``school``, whose they are; user, 2026-11-29)."""
    with _LOCK:
        if not _STATE:
            return
        attention = _STATE.setdefault("attention", {})
        if not isinstance(attention, dict):
            attention = {}
            _STATE["attention"] = attention
        attention[str(key)] = {
            "message": str(message),
            "current": str(current or ""),
            "phase": str(phase or ""),
            "since": datetime.now().isoformat(timespec="seconds"),
        }
        if deadline is not None:
            attention[str(key)]["deadline"] = float(deadline)
        if ways:
            attention[str(key)].update(ways=[str(way) for way in ways], school=str(school or ""))
        _show()  # papers downloading at once: the card shows the one asking
        _write_state()


def update_attention_deadline(key: str, deadline: float | None) -> None:
    """Change only the countdown, keeping the reminder/notification identity."""
    with _LOCK:
        attention = _STATE.get("attention", {}).get(str(key))
        if attention is None or attention.get("deadline") == deadline:
            return
        if deadline is None:
            attention.pop("deadline", None)
        else:
            attention["deadline"] = float(deadline)
        _write_state()


def set_output_dir(path) -> None:
    """Record the actual task folder for diagnostics and the window folder button."""
    with _LOCK:
        if not _STATE:
            return
        _STATE["output_dir"] = str(path)
        _write_state()


def clear_attention(key: str) -> None:
    """Remove one manual-action reminder after its browser page clears."""
    with _LOCK:
        if not _STATE:
            return
        attention = _STATE.get("attention")
        if not isinstance(attention, dict):
            return
        attention.pop(str(key), None)
        _show()
        _write_state()


def finish() -> None:
    """Mark the task done (the bar keeps the final state briefly, then idles)."""
    with _LOCK:
        if not _STATE:
            return
        _STATE["status"] = "done"
        _STATE["awaiting_next"] = False
        _STATE["attention"] = {}
        _STATE["finished_at"] = datetime.now().isoformat(timespec="seconds")
        _write_state()


def elapsed_sec() -> float:
    return max(0.0, time.monotonic() - _STARTED_MONO)


def read_snapshot() -> tuple[dict[str, Any] | None, str]:
    """Read once without writes/config/GUI; reason codes contain no raw errors."""
    try:
        raw = progress_path().read_text(encoding="utf-8")
        state = json.loads(raw)
    except FileNotFoundError:
        return None, "missing"
    except (ValueError, RecursionError):
        # Includes malformed UTF-8/JSON and Python's oversized-int guard.
        return None, "invalid_json"
    except OSError:
        return None, "unreadable"
    if not isinstance(state, dict):
        return None, "invalid_state"
    if state.get("status") == "running" and state.get("awaiting_next") is True:
        # Between batch items no process owns the task; only time ends the wait.
        allowed = BATCH_WAIT_STALE_SECONDS
        try:
            ts = datetime.fromisoformat(str(state.get("updated_at")))
            waited = (datetime.now(ts.tzinfo) - ts).total_seconds()
            # Held by the hourly limit the user set: the wait lasts until its time (up
            # to an hour; read as stopped after 30 minutes, Windows 2026-11-13).
            hold = state.get("hourly_wait")
            until = hold.get("until") if isinstance(hold, dict) else None
            if isinstance(until, (int, float)) and not isinstance(until, bool):
                allowed = max(allowed, until - ts.timestamp() + BATCH_WAIT_STALE_SECONDS)
        except Exception:
            waited = 0.0
        if waited > allowed:
            return {**state, "status": "interrupted", "stage": "interrupted", "awaiting_next": False,
                    "phase": "批量下载已停止，结果未确认", "attention": {}}, "available"
        return state, "available"
    if state.get("status") == "running" and isinstance(state.get("owner_pid"), int) and not _pid_alive(state["owner_pid"]):
        # The MCP process can be terminated before its finally block runs.
        # Do not claim success, failure, or cancellation without a result.
        return {**state, "status": "interrupted", "stage": "interrupted", "phase": "下载进程已结束，结果未确认", "attention": {}}, "available"
    if state.get("status") in ("done", "cancelled", "interrupted"):
        return state, "available"  # finished states stay visible (reader decides)
    try:
        ts = datetime.fromisoformat(str(state.get("updated_at")))
        age = (datetime.now(ts.tzinfo) - ts).total_seconds()
        if age > STALE_SECONDS:
            if state.get("status") == "running" and isinstance(state.get("owner_pid"), int):
                # The owner was checked above. A long blocking browser call
                # must not make an active download disappear from the bar.
                return {**state, "phase": "等待下载进程响应（暂无新进度）", "stale": True}, "available"
            return None, "stale"
    except Exception:
        pass
    return state, "available"


def read_state() -> dict[str, Any] | None:
    """GUI compatibility: latest report, or None when absent/invalid/stale."""
    return read_snapshot()[0]
