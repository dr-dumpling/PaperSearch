"""Getting the tab back to this article (``d.waits.navigation``): from another article's page, after the login,
to the article the record names; waiting for a page's text, past a redirect page and a gateway error; the site's
root opened once before its first article (the session warm-up); the article page reopened.

Part of the waits (plan §5.4, layer 2): it reads and drives the page through ``webpage``, records in the article,
waits out a verification on the way through ``verification`` and takes the page wait from ``deadlines``. A site's
own driver may name its subclass (``navigation_class``, cnki.py)."""

from __future__ import annotations

import time
from contextlib import contextmanager
from typing import Any, Iterator
from urllib.parse import urlparse

from ..batch_common import (POLL_MS, DownloadResult, PublisherContentError, PublisherServerError, _is_browser_error, open_page,
                            pump_until, settle)




class Navigation:
    """Getting the tab back to this article (see the module)."""

    def __init__(self, article: Any, webpage: Any, verification: Any, deadlines: Any) -> None:
        self.article = article
        self.webpage = webpage
        self.verification = verification
        self.deadlines = deadlines

    @property
    def adapter(self) -> Any:
        """The current article's adapter (the one Places asks the downloader for)."""
        return self.article.places.adapter

    def return_from_other_article(self, page: Any, result: DownloadResult) -> None:
        """Open this article again, once, when the page shows another article: the login
        came back to another article's page (an identity provider can keep an earlier
        item's return URL), or a verification passed in two windows at once sent this
        one on to the other's (并行下载, 2026-12-05)."""
        if any(e["state"] == "other_article_return" for e in result.events):
            return
        stale_login = self.adapter.is_other_article(page, result.doi)
        sent_on = not stale_login and self.webpage.access.sent_to_another_article(page, result)
        if not (stale_login or sent_on):
            return
        self.article.events.event(result, "other_article_return", str(getattr(page, "url", "") or "")[:160])
        try:
            open_page(page, result.article_url, timeout_ms=60_000)
            settle(page, 3_000)
            if sent_on:
                self.verification.wait_for_challenge(page, result)
            self.webpage.controls.dismiss_cookie_banners(page, result)
        except Exception as exc:
            if not _is_browser_error(exc):
                raise
            self.article.events.event(result, "other_article_return_error", type(exc).__name__)

    def return_to_article_after_login(self, page: Any, result: DownloadResult) -> None:
        """After this item's school login the tab may rest on another page of the
        publisher: JAMA's login came back to store.jamanetwork.com/index.aspx and
        the PDF step read that page's metadata (2026-11-02), Wiley's once to
        /search/advanced. Open the article again, once, before the PDF is tried."""
        url = str(getattr(page, "url", "") or "")
        if (getattr(result, "_article_reopened_after_login", False) or not self.article.places.school_login_done()
                or not url.startswith("http") or self.article.places.is_auth_page(url) or self.webpage.kinds.challenge_shell(page)
                or self.webpage.access.on_this_article(page, result)):
            return
        result._article_reopened_after_login = True
        self.article.events.event(result, "record_article_return",
                                  f"after the school login: {url[:160]} | {self.webpage.controls.title(page)[:80]} -> {result.article_url[:160]}")
        try:
            open_page(page, result.article_url)
        except Exception as exc:
            if not _is_browser_error(exc):
                raise
            self.article.events.event(result, "record_article_return_error", f"{type(exc).__name__}: {str(exc)[:160]}")
            return
        settle(page, 3_000)
        self.wait_past_redirect_page(page, result)
        self.verification.wait_for_challenge(page, result)
        self.webpage.controls.dismiss_cookie_banners(page, result)

    def return_to_record_article_if_needed(self, page: Any, result: DownloadResult, doi: str) -> bool:
        if not self.adapter.returns_to_record_article and not self.adapter.returns_from_home_page:
            return False
        current_url = str(getattr(page, "url", "") or "")
        if not current_url or self.article.identity.url_matches_record(current_url, doi):
            return False
        if self.adapter.returns_from_home_page:
            # A completed login may land at the publisher homepage. Return
            # once, without treating that homepage as an accessible article
            # or interfering with the institution chooser / active login.
            if (urlparse(current_url).path not in {"", "/"}
                    or any(e["state"] == "record_article_return" for e in result.events)):
                return False
        host = (urlparse(current_url).netloc or "").lower()
        if not any(host == domain or host.endswith(f".{domain}") for domain in self.article.settings.profile.base_domains):
            return False
        try:
            open_page(page, result.article_url, timeout_ms=60_000)
            self.article.events.event(result, "record_article_return", result.article_url)
            settle(page, 3_000)
            if not self.verification.wait_for_challenge(page, result):
                return False
            self.webpage.controls.dismiss_cookie_banners(page, result)
            return True
        except Exception as exc:
            self.article.events.event(result, "record_article_return_error", f"{type(exc).__name__}: {exc}")
            return False

    # Readiness only needs a text node. body.innerText lays out the entire
    # article, which can exhaust the page budget on a long document.
    _PAGE_TEXT_JS = """() => {
        if (document.contentType !== 'text/html') return -1;
        if (!document.body) return 0;
        const excluded = el => el.matches('script, style, noscript, template, [hidden]')
            || el.style.display === 'none' || el.style.visibility === 'hidden';
        if (excluded(document.body)) return 0;
        const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
            acceptNode: node => node.nodeType === Node.ELEMENT_NODE
                ? (excluded(node) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_SKIP)
                : (node.nodeValue.trim() ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP)
        });
        const text = walker.nextNode();
        return text ? text.nodeValue.trim().length : 0;
    }"""

    def wait_for_page_text(self, page: Any, result: DownloadResult) -> None:
        """Wait for the document before judging access, within the page budget.

        A verification can disappear before the article draws. The old fixed
        20 s cut this wait short even with automation time left (AIP,
        2026-11-04). The enclosing page operation still bounds the whole step.
        """
        def shown() -> bool:
            try:
                return page.evaluate(self._PAGE_TEXT_JS) != 0
            except Exception as exc:
                if not _is_browser_error(exc):
                    raise
                return False  # a document being replaced has not been read yet
        started = time.time()
        if shown():
            return
        timeout_sec = self.deadlines.page_wait_sec
        drawn = pump_until(page, shown, int(timeout_sec * 1000), step_ms=500)
        # Recorded however short: a blank page is worth knowing about.
        self.article.events.event(result, "wait", f"blank page: {time.time() - started:.0f} s, ended: "
                                    f"{'text shown' if drawn else f'its {timeout_sec:g} s'}")
        if not drawn:
            url = str(getattr(page, "url", "") or "")
            raise PublisherContentError(f"publisher_page_blank: {url[:160]} showed no text for {timeout_sec:g} s")

    def wait_past_redirect_page(self, page: Any, result: DownloadResult, timeout_sec: float = 20) -> None:
        """Let a publisher's script redirect page (linkinghub "Redirecting") move on
        before the access check: it is neither the article nor a login page. A
        verification shown there is waited for by the challenge wait instead, and a
        page saying the site throttles or blocks this address, at the redirect's own
        address (Optica's reader, 2026-11-26), is not waited on: the access check
        reads it as such."""
        started = time.time()
        deadline = started + timeout_sec
        waited = False
        looked = started  # a look at the page's words once a second, the first after a second
        while (self.adapter.is_redirect_page(str(getattr(page, "url", "") or "")) and time.time() < deadline
               and not self.webpage.kinds.challenge_shell(page)):
            if time.time() - looked >= 1:
                looked = time.time()
                if self.webpage.kinds.ip_blocked_text(self.webpage.controls.body_text(page, 20_000)):
                    break
            waited = True
            page.wait_for_timeout(POLL_MS)
        if waited:
            self.article.events.note_wait(result, "redirect page", started, "left" if time.time() < deadline else "its 20 s")
            self.article.events.event(result, "redirect_page_passed", str(getattr(page, "url", "") or "")[:160])

    @contextmanager
    def first_entry(self, page: Any, result: DownloadResult) -> Iterator[None]:
        """并行下载: the article opened inside, the publisher's first in this batch made by one window
        (browser/site_entry.py): a window about to open one while another window makes the first entry waits for it,
        at most ``ENTRY_WAIT_SEC``, its page answering and the page wait not counting it."""
        from ...browser import site_entry, watchdog

        key = str(getattr(self.article.settings.profile, "name", "") or "").lower()
        role = site_entry.begin(key)
        if role == "wait":
            with watchdog.pause_operation():
                held = site_entry.wait(key, lambda: page.wait_for_timeout(int(site_entry.POLL_SEC * 1000)),
                                       time.time() + site_entry.ENTRY_WAIT_SEC)
            self.article.events.event(result, "site_first_entry_wait", f"{key}: opened after another window's first entry ({held:.0f} s)")
        try:
            yield
        finally:
            if role == "first":
                site_entry.end(key)

    def reopen_after_gateway_error(self, page: Any, result: DownloadResult) -> None:
        """Open the article again, once, when the publisher's front proxy answered
        with its bare error page instead (its server did not answer in time), or the
        site with its own page for a fault on its side (``PageKinds.gateway_error_text``, the adapter's
        ``server_error_page``), or with its home page (the way from the DOI lost the article: ScienceDirect, three windows
        opening it at once, Windows 2026-12-11; the article opened a minute later). The same error page again is the
        publisher's error, reported as such (``PublisherServerError``: publisher_temporarily_unavailable, the batch's later try)."""
        error = self.server_error_text(page)
        home = "" if error else self._home_page_for_article(page, result)
        if not (error or home):
            return
        self.article.events.event(result, "gateway_error_page" if error else "home_page_for_article", (error or home)[:160])
        time.sleep(5)  # the publisher's server did not answer: give it a moment before asking again
        open_page(page, result.article_url, timeout_ms=60_000)
        settle(page, 3_000)
        self.wait_past_redirect_page(page, result)
        error = self.server_error_text(page)
        if error:
            raise PublisherServerError(f"publisher_gateway_error: {error[:120]}")

    @staticmethod
    def _home_page_for_article(page: Any, result: DownloadResult) -> str:
        """The page's address when it is a site's home page (no path, no query) and the article's address has a path; ""
        otherwise."""
        url = str(getattr(page, "url", "") or "")
        here = urlparse(url)
        return url if (here.scheme in ("http", "https") and not here.path.strip("/") and not here.query
                       and urlparse(str(result.article_url or "")).path.strip("/")) else ""

    def server_error_text(self, page: Any) -> str:
        """The publisher's error page in place of the one asked for (``PageKinds.gateway_error_text``, the adapter's
        ``server_error_page``): its words; "" for any other page."""
        return self.webpage.kinds.gateway_error_text(page) or self.adapter.server_error_page(page)

    def warm_session(self, page: Any, result: DownloadResult) -> None:
        """Open the article site's root once per run before its first article there.

        Gives the site a first-party document before the deep article URL, so the
        session it reads starts on the root. One visit per site per process; the
        outcome is recorded and never blocks the article. Off with
        ``browser_session_warmup: false``.
        """
        if not self.article.settings.config.get("browser_session_warmup", True):
            return
        from ...browser.challenge import warmup as session_warmup

        url = result.article_url or ""
        outcome = session_warmup.warm(page, url)
        if outcome != "skipped":
            self.article.events.event(result, "session_warmup", f"{session_warmup.site_root(url)}: {outcome}")

    def reopen_article_page(self, page: Any, result: DownloadResult) -> None:
        """Back to the article page the PDF was tried from, for its login entry."""
        target = str(result.final_url or result.article_url)
        try:
            open_page(page, target)
        except Exception as exc:
            if not _is_browser_error(exc):
                raise
            self.article.events.event(result, "article_reopen_error", f"{type(exc).__name__}: {str(exc)[:160]}")
            return
        settle(page, 3_000)
        self.wait_past_redirect_page(page, result)
        self.webpage.controls.dismiss_cookie_banners(page, result)
