"""The institution login (``d.login``), its parts built, and its own steps from the article's page: the article's
page opened and the login started when it asks for one (``ensure_login``; CNKI's driver finds its article by a search
first, through the downloader's ``_ensure_login``); the login from the current page (``complete_login_from_current_page``:
another window's turn at the school's login waited for, ``LoginFlow`` run, the tab back on the article); on the way,
the publisher's terms agreed to and its offer of a personal account skipped, the tab back from a login on another
site; the holds a maintainer sets after a login or a run.

Plan §5.4, layer 3: Login is given the article, the web page, the waits, the run's captcha budget and the PDF probe
of the login's wait (``probe_pdf``, PdfFetcher's, given by the downloader so the login and the PDF step never call
each other). Its parts, each calling only those below it: ``school_search`` (school_search.py), ``choose_school``
(choose_school.py), ``entry_finder`` (entry_finder.py), ``endings`` (endings.py), ``school_sign_in``
(school_sign_in.py); ``LoginFlow`` (login_flow.py) is given the Login."""

from __future__ import annotations

import time
from typing import Any, Callable
from urllib.parse import urlparse

from ..batch_common import DownloadResult, PublisherAccessBlocked, _is_browser_error, open_page, settle
from . import publishers_without_route
from .choose_school import ChooseSchool
from .endings import LoginEndings
from .entry_finder import EntryFinder
from .login_for_adapters import LoginForAdapters
from .login_flow import GENERIC_ENTRY_MISSING, NO_INSTITUTION_ENTRY, UNKNOWN_PAGE_PROMPT, LoginFlow, LoginTiming  # noqa: F401 (theirs)
from .school_search import SchoolSearch
from .school_sign_in import SchoolSignIn


class Login:
    """The institution login (see the module): its parts, and its own steps from the article's page."""

    def __init__(self, article: Any, webpage: Any, waits: Any, captcha_budget: Any,
                 probe_pdf: Callable[..., bool]) -> None:
        self.article = article
        self.webpage = webpage
        self.waits = waits
        self.probe_pdf = probe_pdf
        # The operations the adapters' login hooks may use, read from the parts when used.
        self.for_adapters = LoginForAdapters(self)
        self.school_search = SchoolSearch(article, webpage)
        self.choose_school = ChooseSchool(article, webpage, self.school_search, self.for_adapters)
        self.entry_finder = EntryFinder(article, webpage, self.school_search, self.for_adapters)
        self.endings = LoginEndings(article, webpage, self.choose_school)
        self.school_sign_in = SchoolSignIn(article, webpage, waits, captcha_budget)

    @property
    def adapter(self) -> Any:
        """The current article's adapter (the one Places asks the downloader for)."""
        return self.article.places.adapter

    # While the login waits on a publisher's article page, its PDF is tried this
    # often, and at once when the page comes back from an IdP or a chooser.
    WAIT_PROBE_EVERY_SEC = 15

    def hold_after_login(self, page: Any, result: DownloadResult) -> None:
        if not self.article.settings.post_login_hold_sec:
            return
        self.article.events.event(result, "post_login_hold", f"{self.article.settings.post_login_hold_sec}s")
        deadline = time.time() + self.article.settings.post_login_hold_sec
        while time.time() < deadline:
            if self.webpage.kinds.is_human_login_page(page):
                self.article.events.event(result, "post_login_hold_login_page", getattr(page, "url", ""))
            elif self.webpage.access.looks_logged_out(page):
                self.article.events.event(result, "post_login_hold_auth_wall", getattr(page, "url", ""))
            else:
                self.article.events.event(result, "post_login_hold_article_access", getattr(page, "url", ""))
            time.sleep(min(5, max(1, int(deadline - time.time()))))

    def hold_after_run(self, page: Any, result: DownloadResult) -> None:
        if not self.article.settings.post_run_hold_sec:
            return
        self.article.events.event(result, "post_run_hold", f"{self.article.settings.post_run_hold_sec}s")
        deadline = time.time() + self.article.settings.post_run_hold_sec
        while time.time() < deadline:
            time.sleep(min(5, max(1, int(deadline - time.time()))))

    def ensure_login(self, page: Any, result: DownloadResult) -> bool:
        own = self.adapter.ensure_login(page, result, self.for_adapters)
        if own is not None:
            return own
        with self.waits.navigation.first_entry(page, result):  # 并行下载: the publisher's first article, one window
            open_page(page, result.article_url, timeout_ms=60_000)
            settle(page, 3_000)
            self.waits.navigation.wait_past_redirect_page(page, result)
            self.waits.navigation.reopen_after_gateway_error(page, result)
        self.webpage.kinds.raise_on_publisher_content_error(page)
        if not self.waits.verification.wait_for_challenge(page, result):
            return False
        self.waits.navigation.wait_for_page_text(page, result)
        # A verification can let the page through to the publisher's redirect
        # page (RSC's silent sign-in check, judged as the article, 2026-11-01).
        self.waits.navigation.wait_past_redirect_page(page, result)
        # A blank document may draw its verification panel only while waiting
        # for text. Handle it before interpreting the panel as article access
        # or looking for an institution entry that cannot exist on it.
        if not self.waits.verification.wait_for_challenge(page, result):
            return False
        self.article.places.note_article_host(page)
        self.webpage.kinds.raise_on_publisher_content_error(page)
        self.webpage.controls.dismiss_cookie_banners(page, result)
        snapshot = self.webpage.access.access_snapshot(page) if not self.article.places.is_auth_page(str(page.url)) else None
        if snapshot is not None and self.webpage.kinds.ip_blocked_text(snapshot.text):
            # Science, 2026-11-16: the driver went on to the school's login and waited out its time.
            self.article.events.event(result, "ip_blocked_page", self.webpage.kinds.ip_blocked_words(snapshot.text)[:240])
            raise PublisherAccessBlocked("publisher_access_blocked")
        if self.webpage.access.institution_pdf_entitlement_missing(page, snapshot=snapshot):
            return False
        if self.webpage.access.pdf_first_unless_signed_out(page, result, snapshot=snapshot):
            return True
        return self.complete_login_from_current_page(page, result)

    def complete_login_from_current_page(self, page: Any, result: DownloadResult) -> bool:
        """The school's login from the current page (``_complete_login_steps``), then
        back to the article if it ended on another page (``Navigation.return_to_article_after_login``);
        a wait of more than 10 s records how it ended."""
        self.article.events.phase(result, "login")
        started, signed_in = time.time(), False

        def observe_login_navigation(frame):
            # A reused school session can cross the IdP and return between two
            # polling passes. Observe only the main-frame host, never form data.
            if frame == page.main_frame and self.article.places.is_idp_host(urlparse(str(frame.url)).netloc):
                result._visited_idp = True

        page.on("framenavigated", observe_login_navigation)
        turn = False
        try:
            from ...browser import watchdog
            # Human authentication has its own budget, not the automation's.
            with watchdog.pause_operation():
                # Another window at the school's login or a verification first (并行下载): this one waits for its
                # turn before it opens the school's login, then goes through on the login the other one made.
                turn = self.waits.user_requests.take_user_turn(page, result) is not None
                signed_in = self._complete_login_steps(page, result)
                if signed_in:
                    self.waits.navigation.return_to_article_after_login(page, result)
            return signed_in
        finally:
            if (not signed_in and result.reason == "institution_federation_unavailable" and self.article.places.federation is not None
                    and publishers_without_route.seen_missing(result)):
                # Written before this window gives up its turn, for the window that waits for it to read before it opens
                # the publisher's login (并行下载, Science, wintest46: written at the item's end, after its files, the
                # next window had opened the chooser meanwhile and stood on it 8 s). The bridge writes it again then.
                publishers_without_route.remember(getattr(self.article.settings.profile, "name", ""),
                                                  publishers_without_route.school_key(self.article.settings.config), result.doi)
            if turn:
                self.waits.user_requests.give_user_turn()
            page.remove_listener("framenavigated", observe_login_navigation)
            self.waits.user_requests.set_login_attention(result, "")
            last = next((e["state"] for e in reversed(result.events) if e["state"] != "wait"), "")
            self.article.events.note_wait(result, "school login", started, "signed in" if signed_in else (result.reason or last))

    def _complete_login_steps(self, page: Any, result: DownloadResult) -> bool:
        """The institution login once the page asked for one: ``LoginFlow`` (login/login_flow.py), given what it reads."""
        return LoginFlow(self, page, result, profile=self.article.settings.profile, config=self.article.settings.config,
                         institution_query=self.article.settings.institution_query, event=self.article.events.event, timing=LoginTiming.of(self)).run()

    # A publisher's own terms form on the way to the school: an Atypon site's SAML consent
    # ("I have read and agree to the Terms and Conditions and Privacy Policy.",
    # Atypon's /action/saml2post) held the login until the page wait ran out
    # (2026-11-07). The user asked to have such forms accepted (2026-11-08). Only
    # on the publisher's site; the school's own: ``SchoolSignIn.accept_idp_confirmation``.
    _PUBLISHER_TERMS_JS = r"""() => {
        const visible = el => !!el && el.getClientRects().length > 0;
        for (const form of document.querySelectorAll('form')) {
            if (!visible(form)) continue;
            const text = (form.innerText || '').replace(/\s+/g, ' ').trim();
            if (text.length > 300 || !/^I (?:have read and )?(?:agree|accept) to the ?Terms\b/i.test(text)) continue;
            const yes = [...form.querySelectorAll('input[type=submit], button[type=submit], button:not([type])')]
                .find(el => visible(el) && !/^\s*(?:no|cancel|decline)\b/i.test(el.value || el.innerText || ''));
            if (!yes) continue;
            yes.setAttribute('data-papersearch-terms', '1');
            return text.slice(0, 120);
        }
        return '';
    }"""

    PUBLISHER_TERMS_TRIES = 2

    def accept_publisher_terms(self, page: Any, result: DownloadResult) -> bool:
        """Agree to a publisher's terms form shown during the login; True when clicked."""
        url = str(getattr(page, "url", "") or "")
        if (not self.article.places.on_publisher_host(url) or self.article.places.is_idp_host(urlparse(url).netloc)
                or sum(e["state"] == "publisher_terms_accepted" for e in result.events) >= self.PUBLISHER_TERMS_TRIES):
            return False
        try:
            terms = page.evaluate(self._PUBLISHER_TERMS_JS)
        except Exception as exc:
            if not _is_browser_error(exc):
                raise
            return False
        if not terms or not self.webpage.controls.click_control(page, page.locator('[data-papersearch-terms="1"]').first,
                                                 result, "accept the publisher's terms"):
            return False
        self.article.events.event(result, "publisher_terms_accepted", f"{terms} @ {url[:160]}")
        settle(page, 2_000)
        return True

    # After the school's sign-in, the publisher's offer of an account of the user's own (Elsevier ID's
    # "Personalize your experience. We now know you're from <school>. … enter your email to sign in or
    # create an Elsevier account", 2026-11-22, once the browser kept no Elsevier account's sign-in): the
    # school's access needs none, so it is skipped (user, 2026-11-22). Its empty email field, and a
    # "Skip", "Not now" or "No thanks", else its close (×), marked for the click.
    _ACCOUNT_OFFER_JS = r"""() => {
        const shown = el => !!el && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';
        const words = el => [el.innerText || el.value || '', el.getAttribute('aria-label') || '', el.getAttribute('title') || '']
            .join(' ').replace(/\s+/g, ' ').trim();
        const body = ((document.body && document.body.innerText) || '').replace(/\s+/g, ' ').slice(0, 4000);
        const OFFER = /personali[sz]e your experience|\b(?:sign|log) in or (?:create|register)\b|\bcreate (?:an?|your)(?: free)?(?: [\w-]+)? account\b|\bregister for (?:an?|your)(?: free)? account\b|创建(?:个人)?账[号户]|注册(?:个人)?账[号户]/i;
        if (!OFFER.test(body)) return null;
        const email = [...document.querySelectorAll('input')].filter(el => shown(el) && !el.disabled && !el.readOnly
            && (el.type === 'email' || /e-?mail|邮箱/i.test([el.name, el.id, el.autocomplete, el.placeholder,
                el.getAttribute('aria-label'), el.labels && [...el.labels].map(l => l.innerText).join(' ')].join(' '))));
        if (!email.length || email.some(el => String(el.value || '').length > 0)) return null;  // someone typing: theirs
        const controls = [...document.querySelectorAll('button, a, [role="button"], input[type="button"], input[type="submit"]')]
            .filter(el => shown(el) && !el.disabled);
        const SKIP = /^(?:skip(?: for now| this step)?|not now|no,? thanks?|maybe later|remind me later|later|continue without(?: an?)?(?: account| signing in| sign-?in| registering)|continue as (?:a )?guest|跳过|暂不|以后再说|稍后再说)$/i;
        const named = el => `${el.getAttribute('aria-label') || ''} ${el.getAttribute('title') || ''}`;
        let kind = 'skip', pick = controls.find(el => SKIP.test(words(el)));
        if (!pick) {
            kind = 'close';
            pick = controls.find(el => /^(?:close|dismiss|关闭|[×✕✖xX])$/i.test((el.innerText || el.value || '').trim())
                || /\bclose\b|\bdismiss\b|关闭/i.test(named(el))
                || (!(el.innerText || '').trim() && /(?:^|[-_ ])close(?:$|[-_ ])/i.test(`${el.id} ${el.getAttribute('class') || ''}`)));
        }
        if (pick) pick.setAttribute('data-papersearch-offer', '1');
        const heading = ((document.querySelector('h1, h2') || {}).innerText || '').replace(/\s+/g, ' ').trim();
        return {kind: pick ? kind : '', label: pick ? words(pick).slice(0, 60) : '', heading: heading.slice(0, 80)};
    }"""

    ACCOUNT_OFFER_SKIPS = 2

    def skip_personal_account_offer(self, page: Any, result: DownloadResult) -> bool:
        """After the school's sign-in, on the publisher's site or its sign-in service: skip its offer
        of a personal account (``_ACCOUNT_OFFER_JS``). Still offered after ``ACCOUNT_OFFER_SKIPS``
        clicks, or with nothing to skip it by, the article is opened again, once. True when done."""
        url = str(getattr(page, "url", "") or "")
        if (not self.article.places.school_login_done() or not (self.article.places.on_publisher_host(url) or self.article.places.is_auth_page(url))
                or self.article.places.is_idp_host(urlparse(url).netloc) or self.article.places.on_school_login_page(url)):
            return False
        try:
            offer = page.evaluate(self._ACCOUNT_OFFER_JS)
        except Exception as exc:
            if not _is_browser_error(exc):
                raise
            return False
        if not isinstance(offer, dict):
            return False
        where = f"{offer.get('heading') or ''} @ {url[:160]}"
        skips = sum(e["state"] == "personal_account_offer_skipped" for e in result.events)
        if offer.get("kind") and skips < self.ACCOUNT_OFFER_SKIPS and self.webpage.controls.click_control(
                page, page.locator('[data-papersearch-offer="1"]').first, result, "skip the publisher's account offer"):
            self.article.events.event(result, "personal_account_offer_skipped", f"{offer['kind']} \"{offer.get('label') or ''}\" | {where}")
            settle(page, 3_000)
            return True
        if not result.article_url or any(e["state"] == "personal_account_offer_left" for e in result.events):
            return False
        open_page(page, result.article_url, timeout_ms=60_000)
        self.article.events.event(result, "personal_account_offer_left", where)
        settle(page, 3_000)
        return True

    def return_from_login_site(self, page: Any, result: DownloadResult) -> bool:
        """The adapter sent the login to another site (an Elsevier journal site's
        institution login is ScienceDirect's). Once that site shows the institution
        session or full-text access (also through ClinicalKey or a personal account,
        2026-10-31), open the article again on the journal's own site: whether the school
        has access, and which PDF to take, is that site's to answer. If the journal
        site still gives only the abstract, go back once to the login site's
        article, which then decides as before. True when navigated.

        Not in the login after a failed PDF: the journal's site has refused that PDF
        already, and the login site's article decides. Giving the article, its PDF is
        taken there (``PageAccess.article_access_available``); denying it to the school's session,
        the school has no access (``LoginEndings.login_block_reason``). jacc.org
        (10.1016/j.jcmg.2025.09.021, Windows 2026-11-23): "This is an Open Access Article"
        by "GET ACCESS", its PDF 403; ScienceDirect's same article showed "Open access" and
        its full text, and the login waited a page wait there and ended as pdf_not_captured."""
        url = str(getattr(page, "url", "") or "")
        host = (urlparse(url).hostname or "").lower()
        source = getattr(result, "_login_site_from", "")
        fallback = getattr(result, "_login_site_fallback", "")
        if source and host != (urlparse(source).hostname or "").lower():
            if getattr(result, "_pdf_retry_login", False):
                return False
            if not (self.webpage.access.has_publisher_institution_session(page) or self.webpage.access.article_access_available(page)):
                return False
            # Back to later: the login site's article, this page or the one the login was sent to, never a step on the way
            # (jacc.org, Windows 2026-12-10: id.elsevier.com's one-time resume address, a second visit to it "Sorry").
            opened = [e.get("detail") for e in result.events if e["state"] == "login_page_opened"]
            result._login_site_from = ""
            result._login_site_fallback = url if self.adapter.is_article_page_url(url) or not opened else opened[-1]
            target, state = result.article_url or source, "login_site_left"
        elif (fallback and host != (urlparse(fallback).hostname or "").lower()
                and self.adapter.is_article_page_url(url) and self.webpage.access.looks_logged_out(page)):
            result._login_site_fallback = ""
            target, state = fallback, "login_site_fallback"
        else:
            return False
        open_page(page, target, timeout_ms=60_000)
        self.article.events.event(result, state, target[:160])
        settle(page, 3_000)
        self.waits.navigation.wait_past_redirect_page(page, result)
        return True

    # How long a page must stay the user's step (a school's sign-in, a choice of school) before
    # the window asks the user: a consent page is accepted, a kept sign-in goes on, within it.
    LOGIN_PROMPT_GRACE_SEC = 5
