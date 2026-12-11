"""A login deadline that stops while the user owns the authentication step.

Only events inside the dedicated login document are counted. No field values,
key contents, system input hooks or foreground-window observations are used.

The stop has a limit (``idle_limit``, the login wait): once that long has passed
since the user's last input, the time since that input counts again, so a stray
click on the login page cannot hold a batch forever (the user, 2026-11-11).
"""
from __future__ import annotations

from typing import Any, Callable
from uuid import uuid4

from ...browser import watchdog
from ..batch_common import _is_browser_error


_READ_ACTIVITY = """token => {
    const key = Symbol.for('paper-search:login-activity');
    let state = window[key];
    if (!state || state.token !== token) {
        if (state) state.dispose();
        state = {token, count: 0};
        // Some automation marks script events trusted. Require native input
        // metadata as well; submit/change alone cannot establish takeover.
        const events = ['input', 'keydown', 'pointerdown'];
        const record = event => {
            if (!event.isTrusted || !(event.target instanceof Element)) return;
            if (!event.composed) return;
            const input = event.type === 'input' && event instanceof InputEvent && !!event.inputType;
            const keyboard = event.type === 'keydown' && event instanceof KeyboardEvent
                && !!event.code && event.keyCode > 0;
            const pointer = event.type === 'pointerdown' && event instanceof PointerEvent
                && ['mouse', 'touch', 'pen'].includes(event.pointerType);
            if (!input && !keyboard && !pointer) return;
            const control = event.target.closest(
                'input:not([type=hidden]),textarea,select,button,label,a[href],[role=button],[contenteditable=true],form');
            if (control) state.count++;
        };
        state.dispose = () => {
            events.forEach(name => document.removeEventListener(name, record, true));
            delete window[key];
        };
        events.forEach(name => document.addEventListener(name, record, true));
        window[key] = state;
    }
    return state.count;
}"""
_REMOVE_ACTIVITY = """token => {
    const state = window[Symbol.for('paper-search:login-activity')];
    if (state && state.token === token) state.dispose();
}"""


class LoginWait:
    #: How long one frame's read of the user's activity may take (a few milliseconds when it answers). A frame that
    #: does not answer by then is left out for the rest of this wait: a third-party frame on an Atypon site's chooser
    #: (sup.scienceconnect.io's teaser) never answered, and the login wait stood there until the 90 s watchdog ended
    #: the article as a stuck page (Windows, 0.9.2-wintest35).
    FRAME_READ_SEC = 2

    def __init__(self, deadline: float, clock: Callable[[], float], *, attribute: str = "",
                 idle_limit: float | None = None):
        self._deadline = deadline
        self._clock = clock
        self._paused_at: float | None = None
        self._last_input: float | None = None
        self._idle_limit = idle_limit
        self._token = uuid4().hex
        self._frames: dict[Any, int] = {}
        # Frames that did not answer a read within FRAME_READ_SEC: not asked again in this wait.
        self._silent: set[Any] = set()
        self.user_step = False
        self.attribute = attribute

    def _account(self) -> None:
        if self._paused_at is not None:
            now = self._clock()
            self._deadline += max(0, now - self._paused_at)
            self._paused_at = now

    @property
    def deadline(self) -> float:
        self._account()
        return self._deadline

    @property
    def paused(self) -> bool:
        return self._paused_at is not None

    def take_over(self) -> None:
        """An explicit capsule request counts only during a human login step."""
        if self.user_step:
            now = self._clock()
            self._last_input = now
            if not self.paused:
                self._paused_at = now

    def _resume_when_idle(self) -> None:
        """No input for ``idle_limit``: the stop ends at the last input, and the
        time since then counts as waiting."""
        if self._paused_at is None or self._idle_limit is None or self._last_input is None:
            return
        now = self._clock()
        if now - self._last_input >= self._idle_limit:
            self._account()
            self._deadline -= now - self._last_input
            self._paused_at = None

    def hand_to_user(self, seconds: float) -> None:
        """The user's turn begins now (the program's own sign-in gave the page over): ``seconds`` from now."""
        self._deadline, self._paused_at, self._last_input = self._clock() + seconds, None, None

    def exclude_elapsed(self, seconds: float) -> None:
        """A nested manual verification already accounted for this time."""
        self._deadline += max(0, seconds)

    def observe(self, page: Any, user_step: bool) -> None:
        self._account()
        self.user_step = user_step
        if not user_step:
            self._paused_at = None
            self._remove_listeners()
            return
        for frame in page.frames:
            if frame in self._silent:
                continue
            try:
                count = self._evaluate(frame, _READ_ACTIVITY)
            except watchdog.CallAbandoned:
                self._silent.add(frame)
                continue
            except Exception as exc:
                if not _is_browser_error(exc):
                    raise
                continue  # navigation replaced this document; retry on the next pass
            if type(count) is not int:
                continue
            previous = self._frames.get(frame, 0)
            self._frames[frame] = count
            if count > 0 and count != previous:
                self.take_over()
        self._resume_when_idle()

    def _evaluate(self, frame: Any, script: str) -> Any:
        """``script`` in ``frame`` with this wait's token, given up after FRAME_READ_SEC (``CallAbandoned``)."""
        with watchdog.call_limit(self.FRAME_READ_SEC):
            return frame.evaluate(script, self._token)

    def _remove_listeners(self) -> None:
        frames, self._frames = self._frames, {}
        # An interrupted browser cannot accept further calls. The document's
        # small counter dies on navigation, or is replaced by the next token.
        if watchdog.fired is not None or watchdog.interrupted is not None:
            return
        for frame in frames:
            if frame in self._silent:
                continue
            try:
                self._evaluate(frame, _REMOVE_ACTIVITY)
            except watchdog.CallAbandoned:
                self._silent.add(frame)
            except Exception as exc:
                if not _is_browser_error(exc):
                    raise

    def close(self) -> float:
        self._account()
        self._paused_at = None
        self.user_step = False
        self._remove_listeners()
        return self._deadline
