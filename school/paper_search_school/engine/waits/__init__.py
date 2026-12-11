"""Waiting, for a verification or for the user, and getting back to the article (plan §5.4, layer 2), built on the
article and the web page. Its parts: ``user_requests`` (user_requests.py), what the user asks and is asked while an
article runs; ``deadlines`` (deadlines.py), how long each wait may last; ``verification`` (verification.py), waiting
out a human verification; ``navigation`` (navigation.py), getting the tab back to this article. The last two are of
the classes the downloader names (a site's own driver may name its subclasses). A login's wait on the user has its
deadline in login_deadline.py (``LoginWait``, paused while the user works on the sign-in page)."""

from __future__ import annotations

from typing import Any

from .deadlines import WaitDeadlines
from .navigation import Navigation
from .user_requests import UserRequests
from .verification import VerificationWaits


class Waits:
    """Waiting for a verification or the user: ``user_requests``, what the user asks and is asked; ``deadlines``, how
    long each wait may last; ``verification``, waiting out a human verification (the run's captcha budget given);
    ``navigation``, getting the tab back to this article."""

    def __init__(self, article: Any, webpage: Any, captcha_budget: Any, *,
                 verification_class: type[VerificationWaits] = VerificationWaits,
                 navigation_class: type[Navigation] = Navigation) -> None:
        self.user_requests = UserRequests(article, webpage)
        self.deadlines = WaitDeadlines(article, webpage, self.user_requests)
        self.verification = verification_class(article, webpage, self.user_requests, self.deadlines, captcha_budget)
        self.navigation = navigation_class(article, webpage, self.verification, self.deadlines)
