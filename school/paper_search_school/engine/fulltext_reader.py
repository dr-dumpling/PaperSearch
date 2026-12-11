"""--fulltext: reading the article's full-text page during its download (``d.fulltext_reader``): on the article
page before the PDF step, under a time budget of its own (``fulltext_page.read_page``, once more when a browser error
cut it), in a tab of its own when the adapter names another address; the browser's session kept for the page's
images; and what the read said: the page shows no full text, a paywall or a denial, the text in the PDF alone.
Saving the page after the PDF is the bridge's (``fulltext_page.save_page``).

Plan §5.4, layer 2: it reads the page through ``webpage`` and the adapter's rules, records in the article."""

from __future__ import annotations

from typing import Any
from urllib.parse import urlparse

from ..browser import watchdog
from ..ui import progress_reporter
from . import access_rules
from .batch_common import DownloadResult, _is_browser_error, browser_closed, settle

def _browser_error_said(exc: BaseException) -> str:
    """A browser error for the record: its class and the first line of what it said."""
    said = (str(exc).strip().splitlines() or [""])[0][:160]
    return f"{type(exc).__name__}: {said}" if said else type(exc).__name__


class FulltextReader:
    """Reading the article's full-text page during its download (see the module)."""

    def __init__(self, article: Any, webpage: Any) -> None:
        self.article = article
        self.webpage = webpage

    @property
    def adapter(self) -> Any:
        """The current article's adapter (the one Places asks the downloader for)."""
        return self.article.places.adapter

    # Reading the page waits for its body (at most 8 + 15 + 8 s, fulltext_page.py) and runs
    # the adapter's preparation (Springer Nature fetches its tables, at most 12 s); a budget
    # of its own, so the PDF step's is not spent on it (Wiley ran out of it, 2026-11-14).
    FULLTEXT_READ_SEC = 50

    def remember_fulltext_page(self, page: Any, doi: str, result: DownloadResult, *, target: str = "") -> None:
        """--fulltext: the article's full-text page, read on the article page before the
        PDF step (``fulltext_page.read_page``), under its own time budget; its images are
        fetched after the PDF, in the bridge, with the browser's session, or with the session
        kept here once the browser can no longer be asked then (``_fulltext_session``).
        ``target``: an address to read in a tab of its own instead (the article page again,
        once the school's login came later). The address the adapter names for the full text
        is opened only when the page the browser is on does not show it already."""
        if not self.article.settings.config.get("fulltext") or getattr(result, "_fulltext_read", None):
            return

        named = self.adapter.fulltext_page_url(doi, str(getattr(page, "url", "") or ""))
        target = named or target
        tab = None
        # The window says the Markdown's page is being read, then goes back to the part it was on.
        before = progress_reporter.current_part()
        progress_reporter.update(part="markdown", page_reading=True)
        try:
            with watchdog.operation(self.FULLTEXT_READ_SEC, "fulltext_page"):
                if named and self._fulltext_shown_here(page):
                    # The article page shows its full text already: read here, not at the other
                    # address, which may serve less (MDPI, 2026-11-22: for 6 of 80 articles the
                    # article page was a full one by its size, the address with a query the abstract alone).
                    target = ""
                gone = None
                if target:
                    # The full text is another page than the article's (Thieme): a tab of its own.
                    from .batch_common import open_page

                    tab = page.context.new_page()
                    gone = self._page_not_found(open_page(tab, target, timeout_ms=30_000))
                if gone:
                    # No such page: the article has no full text there (J-STAGE's articles with their
                    # PDF alone, whose full-text address is a 404), not a page to wait 15 s on.
                    read, why = None, f"fulltext_not_shown: {urlparse(target).hostname or ''} answered {gone}"
                else:
                    read, why = self._read_fulltext_page(tab or page, doi, result)
                if read is None and not gone and why.startswith("fulltext_not_shown") and not self._pdf_only(why):
                    # No full text on the page: the site's error page is the site's fault for now (a page titled
                    # "Error", said 文章页没有正文, Windows 2026-12-11), a paywall or a denial there is no access, not a
                    # page without its text (pnas.org's "Get full access to this article",
                    # said 文章页没有正文, 2026-11-17). The shared rules, as the access check reads them.
                    error = self.webpage.kinds.gateway_error_text(tab or page) or self.adapter.server_error_page(tab or page)
                    closed = "" if error else self._page_closed(tab or page)
                    if error:
                        why = f"publisher_temporarily_unavailable: {error[:160]}"
                    elif closed:
                        why = f"fulltext_denied: {closed}"
                if read is not None:
                    result._fulltext_session = self._fulltext_session(tab or page)
        except watchdog.BrowserBudgetExhausted:
            # Between browser calls: the browser is fine, only the page is not saved.
            read, why = None, "time_limit"
        except Exception as exc:
            if not _is_browser_error(exc):
                raise
            read, why = None, f"browser: {_browser_error_said(exc)}"
        finally:
            progress_reporter.update(part=before or "main", page_reading=False)
            if tab is not None:
                try:
                    tab.close()
                except Exception:
                    pass  # the browser closes it with the context
        if read is None:
            self.article.events.event(result, "fulltext_page_not_saved", why)
            return
        result._fulltext_read = read
        prepared = f"; prepared: {read['prepared']}" if read.get("prepared") else ""
        general = "; general rules (the site has no page scripts)" if read.get("general") else ""
        self.article.events.event(result, "fulltext_page_read",
                                  f"{len(read['html'])} chars, {len(read['image_urls'])} images{prepared}{general}")

    def _fulltext_shown_here(self, page: Any) -> bool:
        """Whether the page shows the full text now, by the adapter's own rule: one look, no
        wait; False when the browser cannot say."""
        shown_js = getattr(self.adapter, "fulltext_shown_js", None)
        if not shown_js:
            return False
        try:
            return page.evaluate(shown_js) is True
        except Exception as exc:
            if not _is_browser_error(exc):
                raise
            return False

    # The longest wait for the page to load again before the second read.
    FULLTEXT_REREAD_SETTLE_MS = 5_000

    def _read_fulltext_page(self, page: Any, doi: str, result: DownloadResult) -> tuple[dict[str, Any] | None, str]:
        """``fulltext_page.read_page``, once more when a browser error cut it and the page is
        still there: read right after the school's login, the page went on loading meanwhile
        (IEEE, 2026-11-18: a call of the read ended in an error after 11 s, the PDF step found
        the page fine a second later, and the page was not saved). Both reads share the
        read's one budget (``FULLTEXT_READ_SEC``); a page closed under it is not read again."""
        from .fulltext_page import read_page

        sample = self.article.settings.config.get("fulltext") == "sample"
        try:
            return read_page(page, doi, self.adapter, sample=sample)
        except Exception as exc:
            if not _is_browser_error(exc) or browser_closed(exc):
                raise
            self.article.events.event(result, "fulltext_page_read_again", _browser_error_said(exc))
        settle(page, self.FULLTEXT_REREAD_SETTLE_MS)
        return read_page(page, doi, self.adapter, sample=sample)

    @staticmethod
    def _fulltext_session(page: Any) -> dict[str, Any] | None:
        """The browser's session as the page was read (its user agent and cookies), for the
        page's images after the PDF when the browser can no longer be asked then: a PDF step
        past its time ends every browser call of the process (``watchdog.fired``), and the page
        read before it was dropped (IEEE's 32 and 37 MB PDFs, 2026-11-18). None when the browser
        cannot say now; the page read stays."""
        from .supplement_transfer import browser_session

        try:
            return browser_session(page)
        except watchdog.BrowserBudgetExhausted:
            return None
        except Exception as exc:
            if not _is_browser_error(exc):
                raise
            return None

    def _page_closed(self, page: Any) -> str:
        """Evidence the page shows a reader without access (a denial, an offer to buy, a
        paywall box), by the shared rules, or by the site's own rule for its signed-out page (in a
        language the shared rules do not read: a site's translated pages, 2026-12-10); "" without,
        or when the page cannot be read."""
        try:
            snap = self.webpage.access.access_snapshot(page)
            url = str(getattr(page, "url", "") or "")
            closed = (access_rules.denial_evidence(url, snap.lines, snap.probe)[0]
                      or access_rules.offer_evidence(snap.lines, snap.probe, gate=False))
            if not closed and self.adapter.looks_logged_out(page, url, " ".join(snap.text.split()).lower()) is True:
                closed = f"{type(self.adapter).__name__}: shown without access"
            return closed[:200]
        except Exception as exc:
            if not _is_browser_error(exc):
                raise
            return ""

    @staticmethod
    def _page_not_found(response: Any) -> int | None:
        """The status of a page that does not exist (404, 410), from its navigation's response;
        None for any other, or when there is no response to ask."""
        status = getattr(response, "status", None)
        return status if isinstance(status, int) and status in (404, 410) else None

    @staticmethod
    def _pdf_only(why: str) -> bool:
        """The page is the PDF, or sends the reader to it for the text (``fulltext_page.PDF_ONLY``)."""
        from .fulltext_page import PDF_ONLY

        return why.startswith(f"fulltext_not_shown: {PDF_ONLY}")

    def fulltext_hidden(self, result: DownloadResult) -> bool:
        """The page was read for its full text and showed none (``fulltext_not_shown``), when
        the school's login might show it: not a page whose text is in its PDF alone (a
        one-page figure article read twice with a login between, a minute for nothing,
        2026-11-18)."""
        if not self.article.settings.config.get("fulltext") or getattr(result, "_fulltext_read", None):
            return False
        missed = [event for event in result.events if event.get("state") == "fulltext_page_not_saved"]
        # A paywall on it too (fulltext_denied): the school's login may be what is missing.
        why = str(missed[-1].get("detail", "")) if missed else ""
        return why.startswith(("fulltext_not_shown", "fulltext_denied")) and not self._pdf_only(why)

    @staticmethod
    def fulltext_denied(result: DownloadResult) -> bool:
        """The page read for its full text showed a paywall or a denial (``fulltext_denied``)."""
        missed = [event for event in result.events if event.get("state") == "fulltext_page_not_saved"]
        return bool(missed) and str(missed[-1].get("detail", "")).startswith("fulltext_denied")
