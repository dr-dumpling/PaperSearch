"""Continue a publisher verification in the same browser with a typed service task."""
from __future__ import annotations

import time
from dataclasses import dataclass
from typing import Any

from .services import solver
from . import pro


class Expired(Exception):
    """The existing verification deadline has elapsed."""


#: How long one browser call of a handler (a read, a click, a picture) may take, within the wait's own time. Several
#: browsers at work answer slower: a read limited to 1 s and a click to 2 s timed out 5 times in 720 hCaptcha runs
#: with six at once (Mac, 2026-12-10; backlog 33 ②).
CALL_SEC = 5.0


@dataclass
class Limits:
    deadline: float
    budget: solver.Budget
    checkpoint: Any = None
    cleanup: Any = None

    def remaining(self) -> float:
        if self.checkpoint:
            self.checkpoint()
        left = self.deadline - time.monotonic()
        if left <= 0:
            raise Expired
        return left

    def call_ms(self, seconds: float = CALL_SEC) -> int:
        """One browser call's timeout in milliseconds: ``seconds`` at most, never past the wait's end."""
        return max(1, int(min(seconds, self.remaining()) * 1000))

    def sleep(self, seconds: float) -> None:
        until = time.monotonic() + seconds
        while time.monotonic() < until:
            time.sleep(min(0.2, self.remaining(), max(0, until - time.monotonic())))
        self.remaining()


def resume(page: Any, config: dict, *, kind: str, limits: Limits, observation: Any) -> bool:
    """True means return to the outer page check, never that the site passed.

    This dispatcher is entered only for publisher pages. The engine checks the
    IdP boundary before local actions and before every service continuation.
    """
    note = observation
    extension = pro.verification()
    handler = extension.HANDLERS.get(kind) if extension is not None else None
    if not callable(handler) and kind not in {"awswaf", "recaptcha", "hcaptcha", "image_code", "turnstile"}:
        note(f"service unsupported: {kind}; no handler")
        return False
    if not solver.configured(config):
        note("service not configured")
        return False
    try:
        limits.remaining()
        if callable(handler):
            try:
                result = handler(page, config, kind=kind, limits=limits, observation=note)
                if not isinstance(result, bool):
                    raise TypeError('invalid Pro handler result')
                return result
            except Expired:
                raise
            except Exception as exc:
                limits.remaining()  # Cancellation and expiry remain authoritative.
                pro.log.warning("PaperSearch Pro verification handler failed (%s); using public handler",
                                type(exc).__name__)
        if kind not in {"awswaf", "recaptcha", "hcaptcha", "image_code", "turnstile"}:
            note(f"service unsupported: {kind}; no public fallback")
            return False
        if kind == "turnstile":
            from .handlers import turnstile
            return turnstile.solve(page, config, limits=limits, observation=note)
        if kind == "awswaf":
            from .handlers import aws_waf
            return aws_waf.solve(page, config, observation=note, limits=limits)
        if kind == "image_code":
            from .handlers import text_captcha
            return text_captcha.solve(page, config, limits=limits, observation=note)
        from .handlers import recaptcha_hcaptcha
        return recaptcha_hcaptcha.solve(page, config, kind=kind, limits=limits, observation=note)
    except Expired:
        note("service deadline exhausted")
        return False
