"""A publisher's first article in a batch of windows at once is opened by one window (并行下载, wintest46 2026-12-11).

The windows of one batch share the download browser's profile, its cookies with it. The way from a DOI to the article
goes through the publisher's own redirects, which set the site's cookies as they go. Three windows opened one
publisher's articles through their DOIs within 3 s (Windows, 2026-12-11): one reached its article, one the site's
"Cookies required for authentication weren't found" (ScienceDirect's ATN-20), one the site's home page; the same
articles opened a minute later. Seen: those times, pages and outcomes. Taken from them, not shown: the three ways at
once in one profile took each other's cookies.

So a publisher's first article in this process is opened by one window: another about to open an article of the same
publisher meanwhile waits until that window's way to its article has ended, at most ``ENTRY_WAIT_SEC``, then opens its
own; from then on none waits. Only in a batch whose windows run at once (``user_turn.window()``); a paper on its own,
or a batch one paper after another, never waits. An error page or a home page in place of the article is still opened
once more (``Navigation.reopen_after_gateway_error``).
"""
from __future__ import annotations

import threading
import time
from typing import Callable

from . import user_turn

#: Longest wait for another window's first entry: its way through the redirects took 4–6 s (2026-12-11).
ENTRY_WAIT_SEC = 15.0
#: How often a waiting window lets its page answer (its pump).
POLL_SEC = 0.25

_cond = threading.Condition()
#: Publishers whose first article has been opened in this process.
_entered: set[str] = set()
#: The publisher a window is making the first entry to → that window.
_entering: dict[str, int] = {}


def begin(key: str) -> str:
    """Before the current window opens an article of ``key`` (a publisher): "first" when it makes the first entry (the
    entry is its until ``end``), "wait" when another window is making it, "" when there is nothing to wait for."""
    me = user_turn.window()
    if me is None or not key:
        return ""
    with _cond:
        if key in _entered:
            return ""
        holder = _entering.get(key)
        if holder is None or holder == me:
            _entering[key] = me
            return "first"
        return "wait"


def wait(key: str, pump: Callable[[], None], until: float) -> float:
    """Wait while another window makes ``key``'s first entry, at most until ``until`` (``time.time()``), ``pump``
    called meanwhile (the page answering). Returns the seconds waited."""
    started = time.monotonic()
    while time.time() < until:
        with _cond:
            if key in _entered or key not in _entering:
                break
        pump()
    return time.monotonic() - started


def end(key: str) -> None:
    """The current window's first entry to ``key`` ended (on the article or not): the others go on."""
    me = user_turn.window()
    with _cond:
        if _entering.get(key) == me:
            del _entering[key]
            _entered.add(key)
            _cond.notify_all()


def end_all() -> None:
    """The current window's paper ended: a first entry it was making ends with it, the next window makes one."""
    me = user_turn.window()
    if me is None:
        return
    with _cond:
        for key in [key for key, holder in _entering.items() if holder == me]:
            del _entering[key]
        _cond.notify_all()


def reset() -> None:
    """Forget every entry (tests)."""
    with _cond:
        _entered.clear()
        _entering.clear()
