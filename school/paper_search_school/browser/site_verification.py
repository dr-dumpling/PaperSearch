"""One window at a time passes a site's verification (并行下载, user 2026-12-05).

A batch downloading several papers at once runs each in a window of its own in the one download browser, and the
windows share its cookies. Two windows that open the same site at once and both get its verification page
(Cloudflare's) can each pass it, and then one of them goes on at the other's article: two PNAS papers at once, in
Chrome and in Edge alike (2026-12-05; the identity check kept the wrong PDF out). So the site's verification is passed
in one window at a time: a window that meets it while another window is passing it leaves the site, waits for the
other to end, and opens its own page again, which the verification passed now lets through; a window about to open
a site another window is passing waits for it first. Whichever browser runs, the same.

Only in a batch whose windows run at once (``user_turn.window()``); a paper on its own, or a batch one paper after
another, never waits.
"""
from __future__ import annotations

import threading
import time
from typing import Callable
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit

from . import user_turn

_cond = threading.Condition()
#: The site whose verification a window is passing → that window.
_passing: dict[str, int] = {}
#: How often a window waiting for another's verification lets its page answer (its pump).
POLL_SEC = 0.25


def site(host: str) -> str:
    """A host as one site: lower case, without ``www.`` (the verification's cookies cover both)."""
    host = (host or "").lower().strip(".")
    return host[4:] if host.startswith("www.") else host


def begin(host: str) -> bool:
    """The current window starts passing ``host``'s verification: True when no other window is passing it (it is
    then this window's until ``end``), False when another one is."""
    me, key = user_turn.window(), site(host)
    if me is None or not key:
        return True
    with _cond:
        holder = _passing.get(key)
        if holder is None or holder == me:
            _passing[key] = me
            return True
        return False


def busy(host: str) -> bool:
    """Whether another window is passing ``host``'s verification now."""
    me, key = user_turn.window(), site(host)
    if me is None or not key:
        return False
    with _cond:
        return _passing.get(key) not in (None, me)


def wait(host: str, pump: Callable[[], None], until: float) -> float:
    """Wait while another window passes ``host``'s verification, at most until ``until`` (``time.time()``), ``pump``
    called meanwhile (the page answering). Returns the seconds waited."""
    started = time.monotonic()
    while busy(host) and time.time() < until:
        pump()
    return time.monotonic() - started


def end(host: str) -> None:
    """The current window's verification of ``host`` ended (passed or not)."""
    me, key = user_turn.window(), site(host)
    if me is None or not key:
        return
    with _cond:
        if _passing.get(key) == me:
            del _passing[key]
            _cond.notify_all()


def end_all() -> None:
    """The current window's paper ended: whatever verification it was passing ends with it."""
    me = user_turn.window()
    if me is None:
        return
    with _cond:
        for key in [key for key, holder in _passing.items() if holder == me]:
            del _passing[key]
        _cond.notify_all()


def own_address(url: str) -> str:
    """The page's own address under its verification page: the verification's query parameters (``__cf_chl…``)
    taken off."""
    parts = urlsplit(url)
    query = [(name, value) for name, value in parse_qsl(parts.query, keep_blank_values=True)
             if not name.startswith("__cf_chl")]
    return urlunsplit(parts._replace(query=urlencode(query)))
