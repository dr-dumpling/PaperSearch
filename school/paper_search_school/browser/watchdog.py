"""End an item whose browser call never returns.

A driver call can wait forever for an answer (2026-10-31, on the earlier
Firefox-based browser, after a Cloudflare check had passed): the backend sits at CPU 0 and the batch
waits for its 20-minute item timeout. Every sync Playwright call is timed
here; one still running after ``LIMIT_SEC`` is logged with its caller and
cancelled, and it and every later browser call of this process raise
:class:`BrowserUnresponsive`. The item ends as ``browser_unresponsive``; the
backend process then exits, which closes the browser it launched.

Stopping the Playwright driver instead does not work: the pending sync call
never learns about it and spins at full CPU.

The same wrapper carries the progress window's buttons into the browser
thread: :func:`interrupt` ends the item at once (the running call is cancelled
and every later call raises the given exception until :func:`clear_interrupt`),
and :func:`run_soon` runs work, such as handling a problem report, on the
browser thread before its next call.

Each browser thread has its own: a batch downloading several papers at once runs
one browser thread per window (并行下载, user 2026-11-29), and a skip, a slow call
or work queued for one paper stays with its window. A thread a browser thread
starts for its paper (the window's requests) says whose it is (:func:`adopt`).
``fired`` is the process's: a call that never returns ends the backend. In a window
of a batch whose papers run at once (:func:`in_window`) it is that window's: its
paper ends as ``browser_unresponsive`` and the other windows' papers go on; the
client takes the batch's next papers to a new backend once they are done. Ending
them all, or stopping the watch after the first, left another window's stuck call
waiting for the 20-minute item timeout (Windows, 2026-11-30).

Patchright, cancelling a call, sends the driver an abort and waits for the driver's
answer; a step of the driver the abort does not reach never answers it (Playwright's
screenshot waits for every frame's utility world with neither its timeout nor the
abort), and the call never returned. A call cancelled here that has not returned
``ABORT_GRACE_SEC`` later is cancelled again (:func:`_cancel_again`), which ends that
wait: the call returns as cancelled, its paper ends, the driver keeps the step it
never finishes. A call that still has not returned ``CANCEL_GRACE_SEC`` after the first
cancel means the thread itself no longer answers: the backend exits
(:func:`_stuck_past_cancel`), its browser closing with the driver, and the client takes
the batch's next papers to a new backend.
"""
from __future__ import annotations

import asyncio
import logging
import os
import sys
import threading
import types
import time
import traceback
from contextlib import contextmanager
from typing import Any

log = logging.getLogger(__name__)

# The longest legitimate call is a page load (60 s, the engine's longest
# timeout); waits for the user are made of short calls.
LIMIT_SEC = 90
# A call already sent when its step's budget ran out may finish within this; the
# next call then is not sent (BrowserBudgetExhausted) and the browser goes on. A
# 0 s title read or wait cut at the deadline was taken for a stalled browser and
# lost the PDF in hand (Science, 2026-11-09).
OPERATION_GRACE_SEC = 5

_inflight: dict[int, tuple[float, str, list[str], Any, Any, Any]] = {}
_call_deadlines: dict[int, tuple[float, str]] = {}
# Calls dropped by :func:`abandon`: they end in :class:`CallAbandoned`.
_abandoned: set[int] = set()
# Each greenlet's limits (:func:`call_limit`) in force, each an Event set once its time has run out: a call the greenlet
# starts after that is abandoned before it is sent.
_limits: dict[Any, list[threading.Event]] = {}
_local = threading.local()
_installed = False
# A browser call longer than this is reported to ``on_slow_call(name, seconds,
# ended, caller)``, set by the downloader for the article it runs (its thread's,
# _ThreadState): a Playwright default timeout of 30 s otherwise passes without a
# trace (Sage, 2026-11-02).
SLOW_CALL_SEC = 10
# A call cancelled for running past its time (check) that has still not returned after this: the driver no longer
# answers. A JCI window's Page.screenshot cancelled at 90 s never returned, the other window's call neither, and the
# batch stood still for the client's 20-minute item timeout (Windows, 2026-12-04). The backend exits instead.
CANCEL_GRACE_SEC = 30
#: The backend's exit code then, for its log and the client.
STUCK_EXIT_CODE = 75
# A cancelled call not returned after this is cancelled again (and again, until CANCEL_GRACE_SEC): the driver had not
# answered patchright's abort. A diagnostic's Page.screenshot, cancelled at its page budget, never returned, and 30 s
# later the backend exited with three other windows' papers (Windows, 2026-12-07).
ABORT_GRACE_SEC = 5
fired: dict[str, Any] | None = None


class _ThreadState:
    """One browser thread's: its paper's skip or stop (``interrupted``), the callback for its slow calls
    (``on_slow_call``), its calls since the paper's previous step (``period``, :func:`take_period`), the work queued
    for it (:func:`run_soon`)."""

    def __init__(self) -> None:
        self.interrupted: BaseException | None = None
        self.on_slow_call: Any = None
        self.period: dict[str, Any] = _new_period()
        self.soon: list[Any] = []
        self.running_soon = False
        #: A window's paper in a batch whose papers run at once (:func:`in_window`), and what ended its calls.
        self.window = False
        self.fired: dict[str, Any] | None = None


def _new_period() -> dict[str, Any]:
    return {"calls": 0, "seconds": 0.0, "slowest": "", "slowest_sec": 0.0}


_states: dict[int, _ThreadState] = {}
# A window's calls already cancelled (check): each once.
_window_cancelled: set[int] = set()
# When each call was cancelled by check (window or process), while it has not returned.
_cancelled_at: dict[int, float] = {}
# Each call cancelled here (check, abandon, interrupt) while it has not returned: when it was last cancelled, its
# event loop and coroutine, its name (_cancel_again).
_cancelling: dict[int, tuple[float, Any, Any, str]] = {}


def _thread() -> int:
    """The browser thread the caller works for: its own, or the one that adopted it."""
    return getattr(_local, "owner", None) or threading.get_ident()


def _state(thread: int | None = None) -> _ThreadState:
    key = _thread() if thread is None else thread
    found = _states.get(key)
    if found is None:
        found = _states.setdefault(key, _ThreadState())
    return found


def adopt(thread: int) -> None:
    """This thread works for the browser thread ``thread`` (a paper's watch of the window's requests): its
    :func:`interrupt`, :func:`run_soon` and ``interrupted`` are that thread's."""
    _local.owner = thread


def take_period() -> dict[str, Any]:
    """The browser calls since the last time asked (count, seconds, the slowest), and start again."""
    state = _state()
    taken, state.period = state.period, _new_period()
    return taken


def _thread_attribute(name: str, default: Any) -> property:
    """A module attribute that is the calling thread's ``name`` (its _ThreadState); deleting it puts back ``default()``."""
    def get(self: Any) -> Any:
        return getattr(_state(), name)

    def put(self: Any, value: Any) -> None:
        setattr(_state(), name, value)

    def reset(self: Any) -> None:
        setattr(_state(), name, default())

    return property(get, put, reset)


class _Module(types.ModuleType):
    """``interrupted``, ``on_slow_call`` and the queued work and call counts (``_soon``, ``_running_soon``, ``_period``),
    read and set as module attributes, are the calling thread's."""

    interrupted = _thread_attribute("interrupted", lambda: None)
    on_slow_call = _thread_attribute("on_slow_call", lambda: None)
    _soon = _thread_attribute("soon", list)
    _running_soon = _thread_attribute("running_soon", lambda: False)
    _period = _thread_attribute("period", _new_period)

    @property
    def fired(self) -> dict[str, Any] | None:
        """What ended the browser calls: the process's, else the calling thread's window's (:func:`in_window`)."""
        return _fired_of()

    @fired.setter
    def fired(self, value: dict[str, Any] | None) -> None:
        globals()["fired"] = value


sys.modules[__name__].__class__ = _Module


class BrowserUnresponsive(Exception):
    """A browser call did not return within the watchdog limit."""


class BrowserOperationTimeout(BrowserUnresponsive):
    """The whole page operation exhausted its budget across browser calls."""


class BrowserBudgetExhausted(BrowserOperationTimeout):
    """No time remained to send another call; the driver did not stall."""


class CallAbandoned(Exception):
    """A call whose answer is no longer wanted (:func:`abandon`)."""


def _greenlet() -> Any:
    """The greenlet making a call: the driver runs each event handler in its own."""
    try:
        from greenlet import getcurrent
    except ImportError:
        return None
    return getcurrent()


@contextmanager
def owned_by(owners: set):
    """Mark the calls this greenlet makes meanwhile as ``owners``' (see :func:`abandon`)."""
    me = _greenlet()
    owners.add(me)
    try:
        yield
    finally:
        owners.discard(me)


def abandon(owners: set) -> int:
    """Cancel the running calls of these greenlets without ending the browser: their
    answer is no longer wanted. A response read in an event handler that never
    returned was otherwise timed out 90 s later, and the article running then
    (JAMA after AIAA's blocked PDF, 2026-11-08) ended as browser_unresponsive.
    Returns how many were cancelled."""
    count = 0
    for key, entry in list(_inflight.items()):
        if entry[5] is None or entry[5] not in owners:
            continue
        _abandoned.add(key)
        _inflight.pop(key, None)
        _call_deadlines.pop(key, None)
        _cancel_call(key, entry)
        count += 1
    return count


@contextmanager
def call_limit(seconds: float):
    """Abandon this greenlet's calls still running after ``seconds`` (:func:`abandon`), and any it starts after that
    before it is sent: for calls whose answer is optional, such as a preview frame. A call started once the time had
    run out went on without a limit (the thread busy past it before its call): a page's never-answered read then
    waited for the 90 s watch, and the maintainers' audit, timing its own steps, ended the process (a parallel test
    run's worker, 2026-12-10)."""
    owners: set = set()
    passed = threading.Event()

    def run_out() -> None:
        passed.set()  # before the calls running are gathered: a call registered after that sees it
        abandon(owners)

    timer = threading.Timer(seconds, run_out)
    timer.daemon = True
    me = _greenlet()
    mine = _limits.setdefault(me, []) if me is not None else []
    mine.append(passed)
    with owned_by(owners):
        timer.start()
        try:
            yield
        finally:
            timer.cancel()
            mine.remove(passed)
            if me is not None and not mine:
                _limits.pop(me, None)


@contextmanager
def operation(seconds: float, label: str):
    """One monotonic deadline shared by all calls and retries in this scope."""
    stack = getattr(_local, "budgets", None)
    if stack is None:
        stack = _local.budgets = []
    stack.append([time.monotonic() + seconds, label])
    try:
        yield
    finally:
        stack.pop()


def extend_operation(seconds: float) -> None:
    """Data still arriving (a large PDF read in pieces): every enclosing budget lasts at
    least ``seconds`` more. Calls already sent keep the deadline they were sent with."""
    until = time.monotonic() + seconds
    for budget in getattr(_local, "budgets", []):
        budget[0] = max(budget[0], until)


def operation_remaining() -> float | None:
    """Remaining automation time, so a human handoff can happen before expiry."""
    budgets = getattr(_local, "budgets", [])
    return max(0.0, min(b[0] for b in budgets) - time.monotonic()) if budgets else None


@contextmanager
def pause_operation():
    """Explicit human interaction does not spend the enclosing automation budget."""
    stack = getattr(_local, "budgets", [])
    started = time.monotonic()
    _local.budgets = []
    try:
        yield
    finally:
        elapsed = time.monotonic() - started
        for budget in stack:
            budget[0] += elapsed
        _local.budgets = stack


def in_window(on: bool) -> bool:
    """The calling thread begins a window's paper of a batch whose papers run at once (``on``), or another paper
    (server.py). Returns whether a call of the last paper in this window ran past its time: that page is not the next
    paper's (its call may still be waiting)."""
    state = _state(threading.get_ident())
    ended = state.fired is not None
    state.window, state.fired = bool(on), None
    return ended


def _fired_of(state: _ThreadState | None = None) -> dict[str, Any] | None:
    """What ended the calling thread's browser calls: the process's, else its window's."""
    if fired is not None:
        return fired
    return (_state() if state is None else state).fired


def failure_code() -> str:
    ended = _fired_of()
    return "browser_operation_timeout" if ended and ended.get("operation") else "browser_unresponsive"


def _timeout_error(ended: dict[str, Any] | None = None) -> BrowserUnresponsive:
    ended = ended or _fired_of()
    if ended and ended.get("operation"):
        return BrowserOperationTimeout(f"{ended['operation']} exceeded its page budget during {ended['call']}")
    return BrowserUnresponsive(f"browser unresponsive since {ended['call']}")


def install(limit_sec: float = LIMIT_SEC) -> None:
    """Time every sync driver call of this process (once)."""
    global _installed
    if _installed:
        return
    from .driver import sync_bases

    def timing(original: Any) -> Any:
        def timed_sync(self: Any, coro: Any) -> Any:
            name = getattr(coro, "__qualname__", "") or type(coro).__name__
            state = _state(threading.get_ident())
            ended_by = _fired_of(state)
            if ended_by is not None:
                coro.close()
                raise _timeout_error(ended_by)
            if state.interrupted is not None:
                coro.close()
                raise state.interrupted
            if state.soon and not state.running_soon:
                try:
                    _run_soon_calls(state)
                except BaseException:
                    coro.close()
                    raise
            key = id(coro)
            started = time.monotonic()
            budgets = getattr(_local, "budgets", [])
            if budgets:
                deadline, label = min(budgets, key=lambda budget: budget[0])
                # An unsent call cannot indicate a stalled driver. Keep the browser
                # usable outside this operation, including cleanup and the next item.
                if started >= deadline:
                    coro.close()
                    raise BrowserBudgetExhausted(f"{label} exhausted its page budget before {name}")
                _call_deadlines[key] = (deadline, label)
            caller = _greenlet()
            _inflight[key] = (started, name, traceback.format_stack(limit=8)[:-1],
                              getattr(self, "_loop", None), coro, caller, threading.get_ident())
            ended = "returned"
            try:
                # Looked at once it is in _inflight: a limit running out meanwhile abandons it there (call_limit).
                if caller is not None and any(limit.is_set() for limit in _limits.get(caller, ())):
                    coro.close()
                    raise CallAbandoned(name)
                return original(self, coro)
            except asyncio.CancelledError:
                ended = "cancelled"
                if key in _abandoned:
                    raise CallAbandoned(name) from None
                if _fired_of(state) is not None:
                    raise _timeout_error(_fired_of(state)) from None
                if state.interrupted is not None:
                    raise state.interrupted from None
                raise
            except BaseException as exc:
                ended = type(exc).__name__
                raise
            finally:
                _inflight.pop(key, None)
                _call_deadlines.pop(key, None)
                _abandoned.discard(key)
                _window_cancelled.discard(key)
                _cancelled_at.pop(key, None)
                _cancelling.pop(key, None)
                elapsed = time.monotonic() - started
                period = state.period
                period["calls"] += 1
                period["seconds"] += elapsed
                if elapsed > period["slowest_sec"]:
                    period["slowest"], period["slowest_sec"] = name, elapsed
                if elapsed > SLOW_CALL_SEC and state.on_slow_call is not None:
                    _report_slow(state.on_slow_call, name, elapsed, ended)
        return timed_sync

    for base in sync_bases():
        base._sync = timing(base._sync)
    _installed = True
    threading.Thread(target=_watch, args=(limit_sec,), name="browser-watchdog", daemon=True).start()


def _report_slow(on_slow_call: Any, name: str, seconds: float, ended: str) -> None:
    """Tell ``on_slow_call`` about a long call, with the engine's line that made it."""
    frames = [f for f in traceback.extract_stack(limit=16)
              if "paper_search_school" in f.filename and not f.filename.endswith("watchdog.py")]
    where = f"{frames[-1].filename.rsplit('/', 1)[-1]}:{frames[-1].lineno} {frames[-1].name}" if frames else ""
    try:
        on_slow_call(name, seconds, ended, where)
    except Exception:
        pass  # a record, never the article's end


def _watch(limit_sec: float) -> None:
    # Also after the process's calls were ended (check is True then): a cancelled call that never returns.
    while True:
        check(limit_sec)
        now = time.monotonic()
        _cancel_again(now)
        if _stuck_past_cancel(now):
            return
        time.sleep(0.25)


def _cancel_call(key: int, entry: tuple, now: float | None = None) -> None:
    """Cancel the call ``key`` (its ``_inflight`` entry), and again while it has not returned (:func:`_cancel_again`)."""
    loop, coro = entry[3], entry[4]
    if loop is None or loop.is_closed():
        return
    _cancelling[key] = (time.monotonic() if now is None else now, loop, coro, entry[1])
    loop.call_soon_threadsafe(_cancel, coro)


def _cancel_again(now: float, grace_sec: float = ABORT_GRACE_SEC) -> int:
    """Cancel once more each call cancelled ``grace_sec`` ago that has not returned. Patchright, cancelling a call,
    sends the driver an abort and waits for its answer; a driver step the abort does not reach never answers, and a
    second cancel ends that wait (patchright's Connection._abort). Returns how many were cancelled again."""
    count = 0
    for key, (at, loop, coro, name) in list(_cancelling.items()):
        if key not in _inflight and key not in _abandoned:
            _cancelling.pop(key, None)  # it returned meanwhile
            continue
        if now - at < grace_sec or loop.is_closed():
            continue
        _cancelling[key] = (now, loop, coro, name)
        log.info("browser_call_cancelled_again: %s did not end within %ss of its cancel", name, int(grace_sec))
        loop.call_soon_threadsafe(_cancel, coro)
        count += 1
    return count


def _stuck_past_cancel(now: float, grace_sec: float = CANCEL_GRACE_SEC) -> bool:
    """A call cancelled by :func:`check` that is still running ``grace_sec`` later: the driver does not answer, and
    nothing on that thread can go on. Log it with every thread's stack and end the backend (:func:`_exit_stuck`)."""
    stuck = [(key, _inflight[key], at) for key, at in list(_cancelled_at.items())
             if key in _inflight and now - at > grace_sec]
    if not stuck:
        return False
    key, entry, at = min(stuck, key=lambda found: found[2])
    started, name = entry[:2]
    log.warning("browser_stuck: %s cancelled %ss ago (running %ss) has not returned; the backend exits; caller:\n%s",
                name, int(now - at), int(now - started), "".join(entry[2]))
    try:
        from ..utils.log import dump_stacks

        dump_stacks(f"browser_stuck: {name} cancelled {int(now - at)}s ago has not returned")
    finally:
        _exit_stuck()
    return True


def _exit_stuck() -> None:
    """End the backend now: its stuck thread never returns, so nothing can end it otherwise."""
    logging.shutdown()
    os._exit(STUCK_EXIT_CODE)


def _what_ended(key: int, entry: tuple, deadlines: dict, now: float, limit_sec: float) -> dict[str, Any]:
    started, name = entry[:2]
    ended: dict[str, Any] = {"call": name, "seconds": int(now - started)}
    deadline = deadlines.get(key)
    if deadline and deadline[0] <= now and deadline[0] <= started + limit_sec:
        ended["operation"] = deadline[1]
    return ended


def _window_of(entry: tuple) -> _ThreadState | None:
    """The state of the window whose call ``entry`` is (in_window), or None."""
    state = _states.get(entry[6]) if len(entry) > 6 else None
    return state if state is not None and state.window else None


def _end_window(state: _ThreadState, key: int, entry: tuple, deadlines: dict, now: float, limit_sec: float) -> None:
    """A window's call past its time: that window's paper ends (its calls cancelled, its later calls raise), the
    other windows go on."""
    if state.fired is None:
        state.fired = ended = _what_ended(key, entry, deadlines, now, limit_sec)
        code = "browser_operation_timeout" if ended.get("operation") else "browser_unresponsive"
        log.warning("%s (one window): %s waited %ss; operation=%s; caller:\n%s", code, ended["call"],
                    ended["seconds"], ended.get("operation", ""), "".join(entry[2]))
        from ..utils.log import dump_stacks

        dump_stacks(f"{code} (one window): {ended['call']} waited {ended['seconds']}s")
    for other_key, other in list(_inflight.items()):
        if len(other) > 6 and other[6] == entry[6] and other_key not in _window_cancelled:
            _window_cancelled.add(other_key)
            _cancelled_at.setdefault(other_key, now)
            _cancel_call(other_key, other, now)


def check(limit_sec: float) -> bool:
    """Cancel a call that has run past ``limit_sec``; True once fired for the process. A window's call
    (:func:`in_window`) ends that window's paper only, and the watch goes on."""
    global fired
    if fired is not None:
        return True
    now = time.monotonic()
    deadlines = dict(_call_deadlines)
    overdue = [(key, entry) for key, entry in list(_inflight.items())
               if now - entry[0] > limit_sec
               or (key in deadlines and now >= deadlines[key][0] + OPERATION_GRACE_SEC)]
    if not overdue:
        return False
    rest = []
    for key, entry in sorted(overdue, key=lambda pair: pair[1][0]):
        window = _window_of(entry)
        if window is not None:
            _end_window(window, key, entry, deadlines, now, limit_sec)
        else:
            rest.append((key, entry))
    if not rest:
        return False
    key, entry = rest[0]
    started, name, stack, loop, coro = entry[:5]
    fired = _what_ended(key, entry, deadlines, now, limit_sec)
    log.warning("%s: %s waited %ss; operation=%s; caller:\n%s", failure_code(), name,
                fired["seconds"], fired.get("operation", ""), "".join(stack))
    # Every thread's stack, for the cause of the hang (still unknown, 2026-11-01).
    from ..utils.log import dump_stacks

    dump_stacks(f"{failure_code()}: {name} waited {fired['seconds']}s")
    if loop is not None and not loop.is_closed():
        _cancelled_at.setdefault(key, now)
        _cancel_call(key, entry, now)
    return True


def interrupt(exc: BaseException, thread: int | None = None) -> None:
    """End the item of the browser thread at once (the caller's, or ``thread``): cancel
    its running browser call; it and every later call of that thread raise ``exc``
    until :func:`clear_interrupt`. Another window's paper goes on."""
    key = _thread() if thread is None else thread
    _state(key).interrupted = exc
    for call, entry in list(_inflight.items()):
        if entry[6] == key:
            _cancel_call(call, entry)


def clear_interrupt() -> None:
    _state().interrupted = None


def run_soon(work: Any, thread: int | None = None) -> None:
    """Run ``work()`` on the browser thread (the caller's, or ``thread``) before its next browser call."""
    _state(thread).soon.append(work)


def _run_soon_calls(state: _ThreadState | None = None) -> None:
    state = _state() if state is None else state
    state.running_soon = True
    try:
        while state.soon:
            state.soon.pop(0)()
    finally:
        state.running_soon = False


def _cancel(coro: Any) -> None:
    """Runs in the event loop: cancel the task driving ``coro``."""
    for task in asyncio.all_tasks():
        if task.get_coro() is coro:
            task.cancel()
