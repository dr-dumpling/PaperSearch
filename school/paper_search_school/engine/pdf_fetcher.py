"""Getting this article's PDF without capturing it (``d.pdf_fetcher``): fetched with the browser's session (the
article page fetching the address itself, or a request with the browser's cookies and headers through the context's
proxy), from the addresses the page state shows, through the browser's own download; tried while the login waits;
and whether the PDF attempts were sent to the article's own web page.

Plan §5.4, layer 2: it reads the page through ``webpage`` and the article's PDF rules, identity and record through
``article``. The proxy a browser context goes through is the downloader's to know; it is given as
``context_proxy(context)``."""

from __future__ import annotations

import base64
import inspect
import time
from collections.abc import Callable
from pathlib import Path
from typing import Any
from urllib.parse import urlparse

import requests

from ..utils.network import USER_AGENT
from .batch_common import PDF_URL_RE, DownloadResult, _IP_BLOCK_STATUS_CODES, _is_browser_error, goto_retrying
from .page_activity import transfer


class PdfFetcher:
    """Getting this article's PDF without capturing it (see the module)."""

    def __init__(self, article: Any, webpage: Any, context_proxy: Callable[[Any], str | None]) -> None:
        self.article = article
        self.webpage = webpage
        self.context_proxy = context_proxy

    @property
    def adapter(self) -> Any:
        """The current article's adapter (the one Places asks the downloader for)."""
        return self.article.places.adapter

    # A probe of the PDF while the login waits: its whole time, and how often one
    # address is asked in one item (a publisher may block repeated PDF requests).
    WAIT_PROBE_SEC = 20

    _PROBE_TRIES_PER_URL = 3

    def probe_pdf_while_waiting(self, page: Any, result: DownloadResult, *, after_login: bool) -> bool:
        """While the login waits: this article's PDF from an open tab or fetched
        with the browser's session (``_probe_pdf``); found, the item ends with it
        (``PdfFoundWhileWaiting``). Not found right after the school's login while
        the page still denies or offers the article: True, the item ends as not
        subscribed. Otherwise False: the wait goes on."""
        from .batch_common import PdfFoundWhileWaiting

        self.article.events.event(result, "pdf_probe", "after the login round trip" if after_login else "while waiting")
        found = self._probe_pdf(page, result)
        if found:
            raise PdfFoundWhileWaiting(*found)
        if not after_login:
            return False
        evidence = self.webpage.access.no_access_after_login(page, result)
        if not evidence:
            return False
        result.reason = "institution_pdf_entitlement_missing"
        self.article.events.event(result, "no_access_after_login", evidence[:300])
        self.webpage.access.snapshot(page, result, "not subscribed")
        return True

    # PDF attempts that came back as a web page (``PdfStep.record_pdf_attempt``).
    _WEB_PAGE_OUTCOMES = frozenset({"html page", "paywall"})

    def pdf_sent_to_article(self, page: Any, result: DownloadResult, since: int) -> list[dict[str, Any]]:
        """The PDF attempts from ``since`` on that were sent to the article's own web page:
        redirected there, or the PDF address showing that page (the adapter's
        ``pdf_address_shows_article_page``, or its 403/429 answer printing the article's
        title, ``pdf_step_article_page``). [] unless every attempt came back as a web page
        or nothing, and the tab is on no login or verification page. JAMA's ``/articlepdf/``
        answered with ``/fullarticle/`` (10.1001/jama.2025.19316), jacc.org's ``/doi/pdf/``
        with the article's page and a 403 (10.1016/j.jcmg.2025.09.021; Windows 2026-11-23)."""
        def plain(url: Any) -> str:
            parsed = urlparse(str(url or ""))
            return f"{parsed.hostname}{parsed.path}".lower().rstrip("/")

        answered = {plain(str(e.get("detail") or "").split(" | ", 1)[0].split(" ", 1)[-1])
                    for e in result.events if e.get("state") == "pdf_step_article_page"}
        attempts = result.pdf_attempts[since:]
        sent_back = [a for a in attempts if a.get("outcome") in self._WEB_PAGE_OUTCOMES
                     and (plain(a.get("final_url")) != plain(a.get("url")) or self.adapter.pdf_address_shows_article_page
                          or plain(a.get("final_url")) in answered)
                     and self.article.identity.is_success_article_url(str(a.get("final_url") or ""))]
        url = str(getattr(page, "url", "") or "")
        if (not sent_back
                or any(a.get("outcome") not in self._WEB_PAGE_OUTCOMES | {"no pdf"} for a in attempts)
                or self.article.places.is_auth_page(url) or self.webpage.kinds.is_challenge_page(page)):
            return []
        return sent_back

    def pdf_sent_to_article_after_login(self, page: Any, result: DownloadResult, since: int) -> bool:
        """After this item's school login, or with the school's session shown on the
        page (signed in by an earlier item), the PDF attempts from ``since`` on were
        sent to the article's own web page (``PdfFetcher.pdf_sent_to_article``). Missing
        entitlement additionally requires the page's denial, purchase offer or
        abstract-only evidence. A redirect alone can also happen on a freely
        readable article and does not prove missing access.
        NEJM Catalyst (10.1056/cat.24.0478, Windows 2026-11-23): "Welcome: <school>"
        in the header, "Get Access" over the abstract, the PDF address answering
        with that page; it ended as pdf_not_captured, the school never switched."""
        sent_back = self.pdf_sent_to_article(page, result, since)
        if not sent_back:
            return False
        signed_in = self.article.places.school_login_done()
        session = not signed_in and self.webpage.access.institution_session(page) == "ours"
        if not (signed_in or session):
            return False
        evidence = self.webpage.access.no_access_after_login(page, result, session_shown=session)
        if not evidence:
            return False
        last = sent_back[-1]
        result.reason = "institution_pdf_entitlement_missing"
        self.article.events.event(result, "no_access_after_login",
                                  f"PDF {'with the school signed in' if session else 'after the school login'} sent to the "
                                  f"article's web page: {str(last.get('url'))[:120]} -> "
                                  f"{str(last.get('final_url'))[:160]} | {evidence[:160]}")
        self.webpage.access.snapshot(page, result, "not subscribed")
        return True

    # The article page fetches a PDF address itself: the browser's own session,
    # network and TLS, the tab left where it is. Only a PDF's body comes back.
    _FETCH_PDF_JS = r"""async ({url, timeout}) => {
        const control = new AbortController();
        const timer = setTimeout(() => control.abort(), timeout);
        try {
            const response = await fetch(url, {credentials: 'include', redirect: 'follow', signal: control.signal});
            const type = response.headers.get('content-type') || '';
            if (!response.ok || !/pdf|octet-stream/i.test(type)) return {status: response.status, url: response.url, body: ''};
            const bytes = new Uint8Array(await response.arrayBuffer());
            let binary = '';
            for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
            return {status: response.status, url: response.url, body: btoa(binary)};
        } catch (error) {
            return {status: 0, url, body: '', error: String(error).slice(0, 200)};
        } finally {
            clearTimeout(timer);
        }
    }"""

    def _probe_pdf(self, page: Any, result: DownloadResult) -> tuple[bytes, str] | None:
        """This article's PDF without navigating the tab and without waiting on the
        user: what an open tab's PDF viewer shows, or one of the article's PDF
        candidates (``ArticlePdf.pdf_candidates``) fetched by the article page itself,
        within ``WAIT_PROBE_SEC``. Only a PDF whose first pages name this
        article counts (pdf_guard). A 403/429 ends probing for the item."""
        doi = result.doi
        probe_started = time.time()
        deadline = probe_started + self.WAIT_PROBE_SEC
        saved = self.article.paper.begin_probe((doi or "").lower(),
                                               self.article.identity.citation_title(page) or self.article.paper.record_title)
        self.article.identity.show_title(page)
        try:
            try:
                tabs = [tab for tab in list(page.context.pages) if not tab.is_closed()]
            except Exception:
                tabs = [page]
            if not self.webpage.pdf_viewer.is_chromium(page):
                for tab in tabs[:8]:
                    body = self.webpage.pdf_viewer.viewer_pdf_for_record(tab, doi)
                    if body:
                        self.article.events.event(result, "pdf_probe_captured", f"viewer {len(body)} bytes")
                        return body, str(getattr(tab, "url", "") or "")
            if getattr(result, "_probe_refused", False):
                return None
            tries = getattr(result, "_probe_tries", None)
            if tries is None:
                tries = result._probe_tries = {}
            for url in self.article.pdf.pdf_candidates(page, doi)[:4]:
                remaining = deadline - time.time()
                if remaining < 1:
                    break
                if tries.get(url, 0) >= self._PROBE_TRIES_PER_URL or self.article.pdf.is_supplementary_url(url):
                    continue
                tries[url] = tries.get(url, 0) + 1
                try:
                    with transfer(result):
                        fetched = page.evaluate(self._FETCH_PDF_JS, {"url": url, "timeout": int(min(10, remaining) * 1000)})
                except Exception as exc:
                    if not _is_browser_error(exc):
                        raise
                    continue  # the page moved on meanwhile
                if not isinstance(fetched, dict):
                    continue
                if fetched.get("status") in _IP_BLOCK_STATUS_CODES:
                    # Never ask again in this item: a publisher's block must not grow.
                    result._probe_refused = True
                    self.article.events.event(result, "pdf_probe_refused", f"{fetched.get('status')} {url}"[:300])
                    return None
                try:
                    body = base64.b64decode(str(fetched.get("body") or ""), validate=True)
                except (ValueError, TypeError):
                    continue
                final = str(fetched.get("url") or url)
                if body and self.article.pdf.accept_pdf_body(body, final):
                    self.article.events.event(result, "pdf_probe_captured", f"{len(body)} bytes {final}"[:300])
                    return body, final
            return None
        finally:
            self.article.events.note_wait(result, "a PDF probe", probe_started, "done")
            self.article.paper.end_probe(saved)

    def fetch_page_state_pdf(
        self,
        page: Any,
        response: Any | None = None,
        extra_urls: list[str] | None = None,
        *,
        doi: str = "",
        rejected_urls: set[str] | None = None,
        article_pdf_urls: frozenset[str] | None = None,
    ) -> tuple[bytes | None, str, str | None]:
        """Try to fetch a PDF from URLs visible in the page state.

        Returns ``(body, url, block_reason)`` — ``block_reason`` is propagated
        up from :meth:`_fetch_pdf_url` so an IP block observed on the plain-HTTP
        fallback path is not lost.
        """
        if self.webpage.kinds.is_challenge_page(page) or self.webpage.access.institution_pdf_entitlement_missing(page):
            return None, "", None
        validate_article = self.article.pdf.uses_article_pdf_validation()
        article_options = {"article_pdf_urls": article_pdf_urls} if article_pdf_urls is not None else {}
        if validate_article and not doi:
            return None, "", None
        for fallback_url in self.page_state_pdf_urls(page, response, extra_urls):
            if not self.article.pdf.is_pdf_candidate_url(fallback_url) or self.article.pdf.is_supplementary_url(fallback_url):
                continue
            if validate_article and (fallback_url in (rejected_urls or ())
                          or not self.article.pdf.article_pdf_url_matches(fallback_url, doi, **article_options)):
                continue
            body, final_url, block_reason = self.fetch_pdf_url_with_browser_state(
                fallback_url, page, **({"doi": doi, **article_options} if validate_article else {}))
            if validate_article and final_url in (rejected_urls or ()):
                continue
            if body and self.article.pdf.accept_pdf_body(body, final_url):
                return body, final_url, None
            if block_reason:
                # Keep trying only the URL that produced a real PDF; but remember
                # the block signal so the caller can escalate even if no PDF is
                # ever captured.
                return None, final_url, block_reason
        return None, "", None

    def page_state_pdf_urls(
        self,
        page: Any,
        response: Any | None = None,
        extra_urls: list[str] | None = None,
    ) -> list[str]:
        raw_values: list[str] = list(extra_urls or [])
        if response is not None:
            raw_values.append(str(getattr(response, "url", "") or ""))
        raw_values.append(str(getattr(page, "url", "") or ""))
        raw_values.append(self.webpage.controls.title(page))

        urls: list[str] = []
        for value in raw_values:
            if value.startswith("http"):
                urls.append(value)
            urls.extend(match.group(0).rstrip(").,;") for match in PDF_URL_RE.finditer(value))
        return list(dict.fromkeys(url for url in urls if url.startswith("http")))

    def capture_browser_download(
        self, page: Any, pdf_url: str, result: DownloadResult, *,
        doi: str = "", rejected_urls: set[str] | None = None,
        article_pdf_urls: frozenset[str] | None = None,
    ) -> tuple[bytes | None, str]:
        article_options = {"article_pdf_urls": article_pdf_urls} if article_pdf_urls is not None else {}
        if self.article.pdf.uses_article_pdf_validation() and (
            not doi or not self.article.pdf.article_pdf_url_matches(pdf_url, doi, **article_options)
            or pdf_url in (rejected_urls or ())
        ):
            return None, pdf_url
        expect_download = getattr(page, "expect_download", None)
        if expect_download is None:
            return None, pdf_url
        try:
            with expect_download(timeout=self.article.settings.pdf_timeout_ms) as download_info:
                try:
                    goto_retrying(page, pdf_url, timeout_ms=self.article.settings.pdf_timeout_ms)
                except Exception as exc:
                    if not self.article.pdf.is_download_navigation_abort(exc):
                        raise
            download = download_info.value
            if (self.article.pdf.uses_article_pdf_validation()
                    and self.article.pdf.is_supplementary_url(str(getattr(download, "suggested_filename", "") or ""))):
                return None, pdf_url
            with transfer(result):
                path = download.path()
            body = Path(path).read_bytes()
            final_url = str(getattr(download, "url", "") or pdf_url)
            if self.article.pdf.uses_article_pdf_validation() and (
                not self.article.pdf.article_pdf_url_matches(final_url, doi, **article_options)
                or pdf_url in (rejected_urls or ()) or final_url in (rejected_urls or ())
            ):
                return None, final_url
            if self.article.pdf.accept_pdf_body(body, final_url):
                return body, final_url
        except Exception as exc:
            self.article.events.event(result, "download_capture_error", f"{type(exc).__name__}: {exc}")
        return None, pdf_url

    def fetch_pdf_url_with_browser_state(self, url: str, page: Any, *, doi: str = "",
                                         article_pdf_urls: frozenset[str] | None = None) -> tuple[bytes | None, str, str | None]:
        if self.article.pdf.uses_article_pdf_validation():
            article_options = {"article_pdf_urls": article_pdf_urls} if article_pdf_urls is not None else {}
            return self._fetch_pdf_url(url, page=page, doi=doi, **article_options)
        try:
            signature = inspect.signature(self._fetch_pdf_url)
        except (TypeError, ValueError):
            return self._fetch_pdf_url(url)
        accepts_page = "page" in signature.parameters or any(
            param.kind == inspect.Parameter.VAR_KEYWORD for param in signature.parameters.values()
        )
        if accepts_page:
            return self._fetch_pdf_url(url, page=page)
        return self._fetch_pdf_url(url)

    def _fetch_pdf_url(self, url: str, *, page: Any | None = None, doi: str = "",
                       article_pdf_urls: frozenset[str] | None = None) -> tuple[bytes | None, str, str | None]:
        """Fetch a PDF URL with the browser's cookies/headers.

        Returns ``(body, final_url, block_reason)``. ``block_reason`` is
        ``"ip_blocked"`` when the publisher returned a 403/429 or an IP-block
        page (so the caller can stop the batch instead of churning); ``None``
        otherwise.
        """
        article_options = {"article_pdf_urls": article_pdf_urls} if article_pdf_urls is not None else {}
        if self.article.pdf.uses_article_pdf_validation() and (not doi or not self.article.pdf.article_pdf_url_matches(url, doi, **article_options)):
            return None, url, None
        headers = self._pdf_request_headers(url, page)
        # Resolve the egress proxy for this page's context so plain-HTTP
        # requests go through the same proxy as the browser.  When no
        # proxy-pool is configured the lookup returns None (direct IP).
        proxies = None
        if page is not None:
            ctx = getattr(page, "context", None)
            if ctx is not None:
                ctx_proxy = self.context_proxy(ctx)
                if ctx_proxy:
                    from ..utils.network import proxy_dict
                    proxies = proxy_dict(ctx_proxy)
        try:
            with transfer(self.article.paper.item_result):
                resp = requests.get(
                    url,
                    headers=headers,
                    timeout=(10, 60),
                    allow_redirects=True,
                    proxies=proxies,
                )
            # This request is not the browser: a 403/429 here (bot protection,
            # ScienceDirect's challenge, 2026-10-31) says nothing about the
            # browser's access and must not stop the batch. Only a block page counts.
            if self.webpage.kinds.is_ip_block_response(None, resp.text):
                return None, resp.url, "ip_blocked"
            if self.article.pdf.is_partial_pdf_response(resp):
                return None, resp.url, None
            if not self.article.pdf.response_matches_article(resp, doi, **article_options):
                return None, resp.url, None
            body = resp.content
            if self.article.pdf.accept_pdf_body(body, resp.url):
                return body, resp.url, None
        except Exception:
            return None, url, None
        return None, resp.url, None

    def _pdf_request_headers(self, url: str, page: Any | None = None) -> dict[str, str]:
        headers: dict[str, str] = {"User-Agent": USER_AGENT}
        if page is None:
            return headers

        try:
            user_agent = page.evaluate("() => navigator.userAgent")
            if isinstance(user_agent, str) and user_agent.strip():
                headers["User-Agent"] = user_agent.strip()
        except Exception:
            pass

        referer = str(getattr(page, "url", "") or "")
        if referer.startswith("http"):
            headers["Referer"] = referer

        try:
            context = getattr(page, "context", None)
            cookies = context.cookies(url) if context is not None else []
            cookie_header = "; ".join(
                f"{cookie.get('name')}={cookie.get('value')}"
                for cookie in cookies
                if cookie.get("name") and cookie.get("value") is not None
            )
            if cookie_header:
                headers["Cookie"] = cookie_header
        except Exception:
            pass
        return headers
