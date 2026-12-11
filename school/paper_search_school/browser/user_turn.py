"""One window at a time asks for the user (并行下载, user 2026-11-29).

A batch downloading several papers at once runs each in a window of its own in the one download browser
(``batch_session.BatchBrowser``). The school's login and a verification the user has to complete come up in one of
them only: a window that needs the user while another one does waits for its turn, its page answering meanwhile, and
the other windows go on with their papers. Its time to wait for the user starts when its turn comes, not before.

Turns are taken only in a batch whose windows run at once (``start``); a paper on its own, or a batch one paper after
another, takes none and waits for nobody.

A turn is the window's from the step that may ask the user (the school's login, a verification handed to the user)
to that step's end, nested steps counted (``acquire``/``release``), and never past its paper (``release_all``). A turn
whose wait on the user ran out unanswered says so (``note_expired``): a window whose turn came after it was waiting
for an absent user too, and waits for the user only briefly (the batch's ``user_wait`` "short").
"""
from __future__ import annotations

import threading
import time
from contextvars import ContextVar
from typing import Callable

_cond = threading.Condition()
_holder: int | None = None
_depth = 0
_parallel = False
#: How many waits on the user ran out unanswered (``note_expired``): counted, not timed, so one that runs out just after
#: a window began to wait is seen whatever the clock's resolution (Windows' monotonic clock moves in steps of about
#: 16 ms, and an expiry in the same step as the start of the wait was missed).
_expired_count = 0
_window: ContextVar[int | None] = ContextVar("papersearch_batch_window", default=None)
#: How often a window waiting for its turn lets its page answer (its pump).
POLL_SEC = 0.25


def start(parallel: bool) -> None:
    """A batch begins (server.py): its windows take turns when it runs several at once."""
    global _parallel, _holder, _depth
    with _cond:
        _parallel = bool(parallel)
        _holder, _depth = None, 0
        _cond.notify_all()


def bind(window: int | None):
    """The window the current download runs in (server.py, on the window's own thread); returns the token to reset."""
    return _window.set(window)


def unbind(token) -> None:
    _window.reset(token)


def window() -> int | None:
    """The window of the current download in a batch whose windows run at once; None otherwise."""
    found = _window.get()
    return found if _parallel and found is not None else None


def active() -> bool:
    """Whether the current download takes turns with other windows."""
    return window() is not None


def acquire(pump: Callable[[], None] | None = None) -> float:
    """The current window's turn to ask for the user: at once when no other window has it (or this one already
    does, a step within a step), else once the other's ends, ``pump`` called meanwhile (its page answering, the
    user's buttons read). Returns the seconds waited."""
    global _holder, _depth
    me = window()
    if me is None:
        return 0.0
    started = time.monotonic()
    while True:
        with _cond:
            if _holder is None or _holder == me:
                _holder = me
                _depth += 1
                return time.monotonic() - started
            if pump is None:
                _cond.wait(POLL_SEC)
                continue
        pump()


def release() -> None:
    """The current window's step that asked for the user ended: its turn ends with its outermost one."""
    global _holder, _depth
    me = window()
    if me is None:
        return
    with _cond:
        if _holder != me:
            return
        _depth -= 1
        if _depth <= 0:
            _holder, _depth = None, 0
            _cond.notify_all()


def release_all() -> None:
    """The current window's paper ended: whatever turn it held ends with it."""
    global _holder, _depth
    me = window()
    if me is None:
        return
    with _cond:
        if _holder == me:
            _holder, _depth = None, 0
            _cond.notify_all()


def holder() -> int | None:
    """The window whose turn it is, or None."""
    with _cond:
        return _holder


def note_expired() -> None:
    """A wait on the user ran out unanswered: the user seems away."""
    global _expired_count
    with _cond:
        _expired_count += 1


def expiry_mark() -> int:
    """Where the waits run out stand now, for ``expired_since``."""
    with _cond:
        return _expired_count


def expired_since(mark: int) -> bool:
    """Whether a wait on the user ran out after ``mark`` (``expiry_mark``)."""
    with _cond:
        return _expired_count > mark
