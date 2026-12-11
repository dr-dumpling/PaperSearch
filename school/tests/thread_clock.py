"""A fake clock for the test's own thread only.

``time.time`` and ``time.sleep`` belong to every thread: patched for one test, they are
patched for any thread an earlier test left running as well. The browser watchdog sleeps
0.25 s in a loop; when it woke during such a test, its sleep moved the test's fake clock
on and the test failed now and then (Windows, 2026-11-18). The backend's own threads live as
long as the test process too: the server's batch thread (made when entrypoints/server.py is
imported) and the watchdog. A stand-in for ``time.sleep`` that raised killed the batch thread,
one that returned at once kept both spinning and counted their sleeps as the test's (2026-12-10).
"""
import threading
import time
from typing import Any, Callable
from unittest.mock import Mock


def this_thread_only(fake_time: Callable[[], float],
                     fake_sleep: Callable[[float], Any]) -> tuple[Callable[[], float], Callable[[float], None]]:
    """``(time, sleep)`` to patch in: the fakes on the thread that calls this, the real
    functions on every other thread."""
    own, real_time, real_sleep = threading.get_ident(), time.time, time.sleep

    def time_() -> float:
        return fake_time() if threading.get_ident() == own else real_time()

    def sleep(seconds: float) -> None:
        if threading.get_ident() == own:
            fake_sleep(seconds)
        else:
            real_sleep(seconds)

    return time_, sleep


class SleepOnThisThread:
    """A stand-in for ``time.sleep`` (``patch.object(time, "sleep", new=SleepOnThisThread())``): on the thread
    that made it, a Mock that returns at once and keeps what it was asked (``side_effect`` as a Mock's, and its
    asserts and calls read here); on every other thread, the real sleep."""

    def __init__(self, side_effect: Any = None) -> None:
        self.mock = Mock(side_effect=side_effect)
        self._own, self._real = threading.get_ident(), time.sleep

    def __call__(self, seconds: float) -> Any:
        if threading.get_ident() == self._own:
            return self.mock(seconds)
        return self._real(seconds)

    def __getattr__(self, name: str) -> Any:
        return getattr(self.mock, name)

