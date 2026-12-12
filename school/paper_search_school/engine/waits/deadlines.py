"""How long each wait may last (``d.waits.deadlines``): the page wait, the article's deadline for waits on the user
and the school login's own, the end of a wait that starts now, a wait that ran out; and how long a login wait has
stood on one page (a page of the school's own site after its login, a page the wait does not know, off the user's
own login step).

Part of the waits (plan §5.4, layer 2): it reads the page through ``webpage`` and the settings and the school's
places through the article, and asks ``user_requests`` whether the user seems away."""

from __future__ import annotations

import time
from typing import Any
from urllib.parse import urlparse

from .. import access_rules
from ..batch_common import AWAY_WAIT_SEC, DownloadResult, _is_browser_error, _is_navigation_cut

UNKNOWN_PAGE_KINDS = ("authentication_redirect", "other")


class WaitDeadlines:
    """How long each wait may last (see the module)."""

    def __init__(self, article: Any, webpage: Any, user_requests: Any) -> None:
        self.article = article
        self.webpage = webpage
        self.user_requests = user_requests

    # A wait off the school's login page (verification, the publisher's pages and
    # choosers, the PDF step): config ``browser_page_wait_timeout``, else this.
    PAGE_WAIT_SEC = 60

    @property
    def page_wait_sec(self) -> float:
        """How long a wait that is not the user's own login step may last; the
        school's login page has ``login_timeout_sec`` (user's choice, 2026-11-03)."""
        value = self.article.settings.config.get("browser_page_wait_timeout")
        return self.PAGE_WAIT_SEC if value is None else max(10.0, float(value))

    def user_wait_deadline(self, result: DownloadResult) -> float:
        """One deadline for the verification waits in this article (at the article,
        the PDF step): ``login_timeout_sec`` from the first of them. The school
        login has its own (``_school_login_deadline``)."""
        deadline = getattr(result, "_user_wait_deadline", None)
        if deadline is None:
            deadline = result._user_wait_deadline = time.time() + self.article.settings.login_timeout_sec
        return deadline

    def school_login_deadline(self, result: DownloadResult) -> float:
        """The school login's own time: ``login_timeout_sec`` from when this article
        first reaches it, however often it is entered. A verification and the
        program's own steps before it never shorten it (Elsevier: a 22 s
        verification and choosing the school left 1 s of 30 on the school's login
        page, 2026-11-09; OUP's login has had its own since 2026-11-02)."""
        deadline = getattr(result, "_school_login_deadline", None)
        if deadline is None:
            deadline = result._school_login_deadline = time.time() + self.article.settings.login_timeout_sec
        return deadline

    def wait_deadline(self, result: DownloadResult, deadline: float | None = None) -> float:
        """End of a wait on the user that starts now, off the school's login page
        (verification pages): the caller's bound, the article's total, the page
        wait, and when the user seems away the short wait."""
        bounds = [self.user_wait_deadline(result), time.time() + self.page_wait_sec]
        if deadline is not None:
            bounds.append(deadline)
        if self.user_requests.user_away:
            bounds.append(time.time() + AWAY_WAIT_SEC)
        return min(bounds)

    def wait_ran_out(self, result: DownloadResult) -> None:
        """A wait on the user ended unanswered: the article reports a timeout (and a window waiting for its turn
        to ask for the user knows the user seems away)."""
        if not getattr(result, "_user_wait_expired", False):
            result._user_wait_expired = True
            self.article.events.event(result, "user_wait_expired", "short wait" if self.user_requests.user_away else "")
            from ...browser import user_turn

            user_turn.note_expired()

    # After its login the school's IdP may leave the browser on the school's own
    # site instead of sending it back: a test school's CAS ended on its portal
    # home page (…/login/home.do), nothing more happened
    # and nothing there said why: the IdP does not release to a publisher the
    # school has not enabled (2026-11-02). A page there that is no login form, no
    # SAML hand-over and no "please wait" page, unchanged this long, ends the item.
    SCHOOL_SITE_STAY_SEC = 12

    # A username-first page (Okta's "identifier" field, no password box yet: a
    # school's login was taken for its portal and ended, 2026-11-12) is a login;
    # a portal's search box is not. A QR or code login shows its code (a square
    # image or canvas, or the frame that draws it) or the box for the code: a page
    # that only mentions them is none (a school's portal home, whose notice spoke of
    # signing in by scanning a code, was waited on as its login page, 2026-11-18).
    _SCHOOL_PAGE_STATE_JS = r"""() => {
        const editable = el => el.getClientRects().length > 0 && !el.disabled && !el.readOnly;
        const text = (document.body && document.body.innerText || '').slice(0, 4000);
        const qrShown = () => [...document.querySelectorAll('canvas, img, iframe')].some(el => {
            const box = el.getBoundingClientRect();
            return el.tagName === 'IFRAME' ? box.width >= 200 && box.height >= 200
                : box.width >= 100 && Math.abs(box.width - box.height) <= 0.1 * box.width;
        });
        const codeBox = () => [...document.querySelectorAll('input')].some(el => editable(el)
            && /code|captcha|otp|验证码|校验码|动态码/i.test(`${el.name} ${el.id} ${el.placeholder || ''} ${el.autocomplete || ''}`));
        return {
        ready: document.readyState === 'complete',
        login: !!document.querySelector('input[type="password"], input[autocomplete="one-time-code"]')
            || [...document.querySelectorAll('input')].some(el => editable(el) && ['text', 'email'].includes(el.type)
                && (el.type === 'email'
                || /username|email/i.test(el.autocomplete || '')
                || /user|login|identifier|account|email|netid|学号|工号|账号|帐号/i.test(`${el.name} ${el.id}`)))
            || (/扫码|二维码|QR ?code/i.test(text) && qrShown())
            || (/验证码|verification code/i.test(text) && codeBox())
            // SimpleSAMLphp's page for choosing how to sign in, one box per way (its
            // "multiauth" module; the buttons hidden in the boxes, 2026-11-13).
            || !!document.querySelector('form [name^="sourceChoice["]'),
        handover: !!document.querySelector('input[name="SAMLResponse"], input[name="SAMLRequest"], input[name="RelayState"]')
            || /^\s*(?:loading|please wait|redirecting|正在跳转|跳转中|请稍候|处理中)/i.test(document.title || '')};
    }"""

    def stuck_on_school_site(self, page: Any, result: DownloadResult) -> str:
        """The page's URL when the login has stayed on a page of the school's own
        site, after the school's login, for ``SCHOOL_SITE_STAY_SEC`` (see above)."""
        url = str(getattr(page, "url", "") or "")
        host = (urlparse(url).hostname or "").lower()
        if self.article.places.is_idp_host(host):
            result._idp_host = getattr(result, "_idp_host", "") or host
        if url and url == getattr(result, "_handed_to_user", ""):
            result._school_page = None
            return ""  # the page the school's sign-in left to the user: their step (SchoolSignIn.school_sign_in)
        school = self.article.places.school_domain(result)
        if (not school or access_rules.registrable_domain(host) != school or self.article.places.on_publisher_host(url)
                or self.webpage.kinds.idp_confirmation(page)):
            result._school_page = None
            return ""
        try:
            state = page.evaluate(self._SCHOOL_PAGE_STATE_JS)
        except Exception as exc:
            if not _is_browser_error(exc):
                raise
            state = None
        if isinstance(state, dict) and state.get("login"):
            result._school_login_seen = True  # the school's login form: the login has started
        if (not isinstance(state, dict) or not state.get("ready") or state.get("login") or state.get("handover")
                or not (getattr(result, "_visited_idp", False) or getattr(result, "_school_login_seen", False))):
            result._school_page = None
            return ""
        seen = getattr(result, "_school_page", None)
        if not seen or seen[0] != url:
            result._school_page = (url, time.time())
            return ""
        return url if time.time() - seen[1] >= self.SCHOOL_SITE_STAY_SEC else ""

    def unknown_login_page_since(self, page: Any, user_step: bool, since: float) -> float:
        """Since when the login wait has stood on a page it does not know (UNKNOWN_PAGE_KINDS); 0 on any other."""
        if user_step:
            return 0.0
        try:
            kind = self.webpage.kinds.login_wait_page(page)
        except Exception as exc:
            if not _is_navigation_cut(exc):
                raise
            return since  # the page went on: the next pass reads the new one
        if kind not in UNKNOWN_PAGE_KINDS:
            return 0.0
        if not since:
            from ...browser.challenge.local import interaction as challenge_interaction

            challenge_interaction.page_still_for(page)  # its changes counted from now (still_working)
        return since or time.time()

    def unknown_page_asked(self, page: Any, since: float) -> bool:
        """A page the wait does not know, standing ``browser_stall_notify_after`` (30 s), is the user's; still loading or
        changing then, at the latest halfway to the end of its page wait."""
        if not since:
            return False
        after = float(self.article.settings.config.get("browser_stall_notify_after", 30))
        stood = time.time() - since
        if stood < after:
            return False
        if stood >= after + max(0.0, self.page_wait_sec - after) / 2:
            return True
        from ...browser.challenge.local import interaction as challenge_interaction

        return not challenge_interaction.still_working(page)

    def page_wait_over(self, page: Any, outside_since: float) -> tuple[bool, float]:
        """Whether a login wait has been off the user's own login step for a whole
        page wait, and when that step was last seen (now, when on it)."""
        now = time.time()
        if self.webpage.kinds.users_login_step(page):
            return False, now
        return now - outside_since >= self.page_wait_sec, outside_since

    def reminded_lately(self, result: DownloadResult) -> bool:
        """The user was reminded to look at the page (``_user_reminded_at``) less than a page wait ago: the page's wait
        then counts from the reminder, a whole one (a chooser whose search listed nothing left the user 25 s of its
        minute, Elsevier 2026-12-12; as record 722 gave a rejected password a whole login wait)."""
        reminded = float(getattr(result, "_user_reminded_at", 0.0) or 0.0)
        return reminded > 0 and time.time() - reminded < self.page_wait_sec
