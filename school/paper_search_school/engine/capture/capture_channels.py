"""One PDF capture on an article's page (``PdfStep._capture_pdf_channels`` runs it): the listeners that catch
the PDF wherever the browser answers with it, and the channels tried in order until one has it.

The listeners, on while the capture runs: the browser's paused responses (Chrome, ``on_paused_response``) and the
requests that led to them (``on_native_request``), the page's responses (``on_response``) and failed requests
(``on_request_failed``). Whichever catches the PDF puts it in ``captured``; the channels stop when they see it.
The channels, in order: the PDF a login already opened (``pdf_already_open``), the article's PDF control
(``click_pdf_control``), then the PDF addresses one by one (``try_pdf_addresses``). See docs/INTERNALS.zh.md 3.5.
"""

from __future__ import annotations

import base64
import re
import time
from types import SimpleNamespace
from typing import Any
from urllib.parse import unquote, urljoin

from ...browser import watchdog
from ..batch_common import _IP_BLOCK_STATUS_CODES, DownloadResult, goto_retrying, pump_until
from ..page_activity import transfer


def _sent_as_attachment(headers: dict[str, str]) -> bool:
    """The site sends the PDF to be saved, not shown (Content-Disposition: attachment):
    Chrome downloads it besides the capture, which holds it already."""
    return headers.get("content-disposition", "").strip().lower().startswith("attachment")


# A PDF larger than this is read in pieces (Fetch.takeResponseBodyAsStream), the step's time
# going on while pieces arrive: read whole in one call it was cut at the step's minute, and the
# page's own copy then fetched in its place took the tab down (Cell, 108 MB, 2026-11-18).
# A PDF over this, or one whose size is not given, is read in pieces, the PDF step's time going on
# while they arrive: IEEE's getPDF.jsp sent a 31.8 MB PDF and a 37 MB one without a size, read in one
# call in 46 and 57 s of the step's 60 (2026-11-18; 32 MB before).
# Over 2 MB since 2026-11-26 (8 before), in pieces of 256 KB (4 MB before): Optica's 4 MB pieces came in 41 and 44 s
# at about 100 KB/s and the third went past STREAM_STALL_SEC (two reviews of tens of MB lost after five minutes); a
# small piece comes back every few seconds on a slow line, so only a real stop ends the read, and the window shows
# the file's size and how far it has come (progress_reporter.Transfer).
STREAM_PDF_BYTES = 2 * 1024 * 1024
STREAM_PIECE_BYTES = 256 * 1024
# How long a piece may take before the read counts as stalled.
STREAM_STALL_SEC = 45
# A PDF whose size is given has the time its size takes at this rate, at the least (0.25 MB/s): a piece that stalls
# while the rest is still to come waits as long as the rest would take, not STREAM_STALL_SEC alone. Nature's 69 MB PDF,
# read beside another window's 40 MB one in the same browser, waited 50 s on one piece and the step's time ran out
# (原因不明; alone, 24.5 s, 2026-12-12).
STREAM_MIN_RATE = 256 * 1024
# A PDF this large is read one at a time per browser: another window's large PDF waits until it has come, at most
# LARGE_PDF_WAIT_SEC (then read beside it); smaller files are never held.
LARGE_PDF_BYTES = 30 * 1024 * 1024
LARGE_PDF_WAIT_SEC = 180


def _content_length(headers: dict[str, str]) -> int:
    try:
        return int(headers.get("content-length", "") or 0)
    except ValueError:
        return 0


class PdfCapture:
    """One capture: what it was given (the PDF step ``step``, d.pdf_step, through which it reads the article, the
    page, the waits, the PdfFetcher and the adapter; the page, the DOI, the result), what its parts share
    (``captured``, the addresses refused or bound, the redirects seen), its listeners and its channels."""

    def __init__(self, step: Any, page: Any, doi: str, result: DownloadResult) -> None:
        self.step, self.page, self.doi, self.result = step, page, doi, result

    def run(self) -> tuple[bytes | None, str, str | None]:
        """``(body, url, block_reason)``: ``block_reason`` is ``"ip_blocked"`` if a publisher IP-block signal
        (403/429 or block page) was observed during the capture, else ``None``."""
        ended = self.prepare()
        if ended is not None:
            return ended
        self.page.on("response", self.on_response)
        self.page.on("requestfailed", self.on_request_failed)
        # PDF requests come from the article page, as a reader's click would
        # (Ovid answers one without that Referer with a redirect, 2026-11-01).
        self.article_page = str(getattr(self.page, "url", "") or "")
        try:
            self.start_listeners()
            self.step.waits.navigation.return_to_record_article_if_needed(self.page, self.result, self.doi)
            for channel in (self.pdf_already_open, self.click_pdf_control, self.try_pdf_addresses):
                ended = channel()
                if ended is not None:
                    return ended
        finally:
            self.stop_listeners()
        return self.captured["bytes"], str(self.captured["url"]), self.captured["block_reason"]

    def prepare(self) -> tuple[bytes | None, str, str | None] | None:
        """What the page says before anything is tried: its terms, its listed files, the PDF addresses it binds to the
        article. An ending when there is nothing to try (no bound address, no entitlement), else None."""
        self.step.article.events.event(self.result, "pdf_capture_started")
        self.step.agree_to_download_terms(self.page, self.result)
        self.step.remember_listed_supplements(self.page, self.doi, self.result)
        self.captured: dict[str, Any] = {"bytes": None, "url": "", "deferred_url": "", "block_reason": None, "receiving": False,
                                    "suspect_block": None, "closed": False, "readers": set()}
        self.cdp_session = None
        self.native_redirects: dict[str, list[Any]] = {}
        self.cdn_redirects: dict[str, list[Any]] = {}
        if self.step.adapter.binds_pdf_to_citation or self.step.adapter.metadata_pdf_patterns:
            self.step.await_citation_metadata(self.page, self.result)
        self.metadata_pdf_urls = set(self.step.article.pdf.metadata_pdf_urls(self.page, self.doi))
        bound = self.step.article.pdf.bound_pdf_urls(self.page, self.doi)
        if bound == []:
            # The article page without citation metadata: its own links naming the
            # article (its DOI or its article id) are this capture's candidates.
            # A page whose metadata names another DOI is not this article's.
            missing, why = self.step.article.pdf.citation_pdf_missing(self.page, self.doi)
            bound = self.step.article.pdf.article_pdf_links_on_page(self.page, self.doi) if missing else []
            self.step.article.events.event(self.result, "publisher_pdf_link_unverified",
                        why + ("" if not missing else f"; {len(bound)} link(s) naming the article: {', '.join(bound)[:300]}"
                               if bound else "; no link names the article"))
        self.bound_pdf_urls = frozenset(bound) if bound is not None else None
        self.captured["article_pdf_urls"] = self.bound_pdf_urls  # a viewer's PDF is judged by it while waiting too
        self.article_options = {"article_pdf_urls": self.bound_pdf_urls} if self.bound_pdf_urls is not None else {}
        if self.bound_pdf_urls is not None and not self.bound_pdf_urls:
            return None, "", None
        # Rejected browser attachments must not be retried as plain HTTP PDFs.
        # Keep this evidence local to this capture, never on the downloader/session.
        self.rejected_pdf_urls: set[str] = set()
        self.fallback_options = ({"doi": self.doi, "rejected_urls": self.rejected_pdf_urls}
                            if self.step.article.pdf.uses_article_pdf_validation() else {})
        self.fallback_options.update(self.article_options)
        if self.entitlement_denied():
            return None, "", None
        self.pending: dict[str, Any] = {}
        self.plain_pdf_route = False
        return None

    def start_listeners(self) -> None:
        """Chrome's paused PDF responses and the requests behind them; a PDF address opened in the tab goes on as sent."""
        native_pdf_patterns = ((self.step.adapter.metadata_pdf_patterns if self.metadata_pdf_urls else ())
                               or self.step.adapter.native_pdf_patterns)
        browser = getattr(self.page.context, "browser", None)
        if browser is not None and browser.browser_type.name == "chromium":
            self.cdp_session = self.page.context.new_cdp_session(self.page)
            if self.step.article.pdf.uses_article_pdf_validation():
                self.cdp_session.on("Network.requestWillBeSent", self.on_native_request)
                self.cdp_session.send("Network.enable")
            self.cdp_session.on("Fetch.requestPaused", self.on_paused_response)
            self.cdp_session.send("Fetch.enable", {"patterns": self.step.chromium_pdf_patterns(native_pdf_patterns)})
            self.page.route(self.pdf_address, self.as_sent)
            self.plain_pdf_route = True

    def pdf_already_open(self) -> tuple[bytes | None, str, str | None] | None:
        """Channel 1: the login came back on the PDF itself (outside Chrome, read in the viewer)."""
        # A login can return directly to a PDF before these listeners were
        # installed. PDF.js has no article button or metadata to discover.
        self.current_pdf_url = str(getattr(self.page, "url", "") or "")
        if (self.step.article.pdf.is_pdf_candidate_url(self.current_pdf_url) and not self.step.article.pdf.is_supplementary_url(self.current_pdf_url)
                and self.step.webpage.pdf_viewer.native_viewer_pdf_allowed(self.current_pdf_url, **self.fallback_options)):
            if self.entitlement_denied():
                return None, "", None
            if not self.step.webpage.pdf_viewer.is_chromium(self.page):
                self.begin("url", self.current_pdf_url, time.time())
                body, final_url = self.step.webpage.pdf_viewer.capture_native_viewer_pdf(self.page, self.current_pdf_url, self.result, **self.fallback_options)
                if body:
                    self.captured["bytes"], self.captured["url"] = body, final_url
                    return body, final_url, None
                self.finish()
        else:
            self.current_pdf_url = ""
        return None

    def click_pdf_control(self) -> tuple[bytes | None, str, str | None] | None:
        """Channel 2: the article page's PDF control, then what the click led to (a redirect page, a suspect block, a
        login wall, a verification page, Firefox's viewer, the page's state fetched again)."""
        # The article page's own PDF links, read before the click: the click can
        # end on a reader page that links no PDF (ASM's "PDF/EPUB", while the
        # article page shows "Download PDF", 2026-11-02).
        self.before_click = self.step.article.pdf.pdf_candidates(self.page, self.doi) if self.bound_pdf_urls is None else []
        click_started = time.time()
        fallback = self.step.article.paper.capture.fallback_pdf
        self.refetched_page = ""  # the page the click ended on, read again without a PDF
        if self.step.click_pdf_entry(self.page, self.result, doi=self.doi, bound=self.bound_pdf_urls):
            self.begin("click", self.step.clicked_pdf_control(self.result), click_started)
            # Until the PDF (or a block) arrives, or Firefox shows one it may
            # read in its viewer. OUP's watermarked PDF URL names no article,
            # so its response is what counts (BJS, 2026-11-01).
            pump_until(self.page, lambda: bool(self.captured["bytes"] or self.captured["block_reason"]
                                          or self.step.article.paper.capture.fallback_pdf is not fallback) or (
                not self.step.webpage.pdf_viewer.is_chromium(self.page) and self.step.webpage.pdf_viewer.pdf_viewer_present(self.page)
                and self.step.webpage.pdf_viewer.native_viewer_pdf_allowed(str(getattr(self.page, "url", "") or ""), **self.fallback_options)), 5_000)
            self.wait_for_read()
            if self.captured["bytes"] or self.captured["block_reason"]:
                return self.captured["bytes"], str(self.captured["url"]), self.captured["block_reason"]
            if self.store_missing_shown():
                return None, str(getattr(self.page, "url", "") or ""), None
            if self.step.article.paper.capture.fallback_pdf is not fallback:
                # The article's own PDF link gave a PDF naming neither DOI nor title.
                # The page's other addresses give the same file (Science's reader and
                # PDF addresses took the rest of the minute every time, 2026-11-09):
                # it is saved now, unconfirmed, for PaperSearch to check.
                return None, "", None
            self.step.waits.navigation.wait_past_redirect_page(self.page, self.result)  # e.g. a sign-in round trip first
            if not self.step.waits.verification.resolve_suspect_block(self.page, self.result, self.captured):
                return None, "", self.captured["block_reason"]
            if self.captured["block_reason"]:
                return None, "", self.captured["block_reason"]
            if not self.captured["bytes"] and self.step.pdf_step_hit_wall(self.page, self.result):
                return None, "", None
            if not self.captured["bytes"]:
                if self.step.webpage.kinds.is_challenge_page(self.page) or self.step.webpage.kinds.challenge_shell(self.page):
                    # The PDF link itself opened a verification page: the same
                    # wait as anywhere else. It gets nothing? Then stop the
                    # capture as at a login wall, so the article's school
                    # login runs and the PDF is asked for again with the
                    # session, instead of waiting on the user here (the PDF
                    # address itself answers empty to Bright Data, 2026-11-25).
                    if not self.step.waits.verification.wait_for_challenge(self.page, self.result, hand_over_only=True):
                        if self.captured is not None:
                            self.captured["login_wall"] = True
                        return None, "", None
                    if not self.captured["bytes"]:
                        return None, "", self.captured["block_reason"]
                if (not self.captured["bytes"] and self.step.article.pdf.uses_article_pdf_validation()
                        and not self.step.waits.verification.wait_for_challenge(self.page, self.result)):
                    return None, "", self.captured["block_reason"]
                if self.entitlement_denied():
                    return None, "", None
                self.step.webpage.kinds.raise_on_publisher_content_error(self.page)
                if not self.step.webpage.pdf_viewer.is_chromium(self.page) and self.step.webpage.pdf_viewer.pdf_viewer_present(self.page):
                    # Firefox shows the clicked PDF in PDF.js: read it there
                    # instead of downloading it again (ARD, 8 MB: ~50 s).
                    body, final_url = self.step.webpage.pdf_viewer.capture_native_viewer_pdf(
                        self.page, str(getattr(self.page, "url", "") or ""), self.result, **self.fallback_options)
                    if body:
                        self.captured["bytes"] = body
                        self.captured["url"] = final_url
            if not self.captured["bytes"] and not self.captured["block_reason"]:
                self.step.article.events.event(self.result, "pdf_http_refetch", str(self.captured["deferred_url"] or getattr(self.page, "url", ""))[:200])
                body, final_url, block_reason = self.step.pdf_fetcher.fetch_page_state_pdf(
                    self.page, extra_urls=[str(self.captured["deferred_url"])], **self.fallback_options)
                if body:
                    self.captured["bytes"] = body
                    self.captured["url"] = final_url
                if block_reason and not self.captured["block_reason"]:
                    self.captured["block_reason"] = block_reason
                if not self.captured["bytes"]:
                    self.refetched_page = str(getattr(self.page, "url", "") or "").split("#", 1)[0]
        # A validated PDF is already in hand. Reading the viewer DOM for
        # more links can block (Royal Society, 2026-11-04) and turn this
        # successful capture into a page-budget timeout.
        if self.captured["bytes"] or self.captured["block_reason"]:
            return self.captured["bytes"], str(self.captured["url"]), self.captured["block_reason"]
        return None

    def try_pdf_addresses(self) -> tuple[bytes | None, str, str | None] | None:
        """Channel 3: each PDF address once (the current page, the bound or citation addresses, the page's links, those
        read before the click), until one gives the PDF."""
        candidates = [self.current_pdf_url, *(list(self.bound_pdf_urls) if self.bound_pdf_urls is not None
                      else [*self.metadata_pdf_urls, *self.step.article.pdf.pdf_candidates(self.page, self.doi), *self.before_click])]
        # In-page anchors (#pane-pcw-references, #addtoany …) are the same
        # document; try each URL once.
        candidates = list(dict.fromkeys(str(url).split("#", 1)[0] for url in candidates if url))
        for pdf_url in candidates:
            self.wait_for_read()
            if self.captured["bytes"] or self.captured["block_reason"] or self.step.article.paper.capture.fallback_pdf is not None:
                break  # a PDF naming neither DOI nor title is in hand: saved unconfirmed, as after the click
            if pdf_url in self.rejected_pdf_urls:
                continue
            if pdf_url == self.refetched_page:
                # The click opened this address and it gave a page, read again above without a PDF:
                # the page's own PDF links are next. JCI's /pdf is a page around the PDF, its download
                # a form to .../pdf/render.pdf; /pdf tried again took the step's minute (2026-12-03).
                self.step.article.events.event(self.result, "pdf_candidate_skipped", f"the click's page, no PDF | {pdf_url[:200]}")
                continue
            if self.entitlement_denied():
                return None, "", None
            if self.step.paywall_answered_before_login(self.result):
                # The school's login first, then every address again (PdfStep.paywall_answered_before_login).
                self.step.article.events.event(self.result, "pdf_candidates_after_login",
                            f"{len(candidates) - candidates.index(pdf_url)} left: a PDF address answered with the "
                            f"article's own page; the school's login first")
                return None, "", None
            self.step.webpage.kinds.raise_on_publisher_content_error(self.page)
            self.step.article.events.event(self.result, "pdf_candidate", pdf_url)
            self.begin("url", pdf_url, time.time())
            if self.step.article.pdf.should_use_async_pdf_navigation(pdf_url):
                body, final_url = self.step.capture_pdf_via_async_navigation(self.page, pdf_url, self.result, self.captured)
                if body:
                    self.captured["bytes"] = body
                    self.captured["url"] = final_url
                    break
                if self.captured.get("login_wall"):
                    return None, "", None
                if self.step.webpage.kinds.is_challenge_page(self.page):
                    # The same wait as everywhere else; nothing came? The
                    # article's school login runs and the PDF is asked for
                    # again with the session.
                    if not self.step.waits.verification.wait_for_challenge(self.page, self.result, hand_over_only=True):
                        self.captured["login_wall"] = True
                    return None, final_url, self.captured["block_reason"]
                continue
            try:
                response = goto_retrying(self.page, pdf_url, timeout_ms=self.step.article.settings.pdf_timeout_ms,
                                         **({"referer": self.article_page} if self.article_page.startswith("https://") else {}))
                self.wait_for_read()
                if not self.step.waits.verification.resolve_suspect_block(self.page, self.result, self.captured):
                    return None, "", self.captured["block_reason"]
                if self.captured["block_reason"]:
                    return None, "", self.captured["block_reason"]
                if not self.captured["bytes"] and self.step.pdf_step_hit_wall(self.page, self.result):
                    return None, "", None
                if response is not None and not self.captured["bytes"] and self.step.article.pdf.missing_in_store(response):
                    # The publisher's file store has no file there (Nature's news and video items): nothing to wait
                    # for at that address. At the article's own PDF address, no PDF anywhere (pdf_not_offered).
                    self.rejected_pdf_urls.add(pdf_url)
                    if self.missing_at_publisher(pdf_url):
                        return None, str(getattr(self.page, "url", "") or ""), None
                    continue
                if response is not None and not self.captured["bytes"]:
                    response_url = str(getattr(response, "url", "") or "")
                    if self.step.article.pdf.is_partial_pdf_response(response) or self.step.article.pdf.should_defer_response_body(response_url):
                        self.captured["deferred_url"] = response_url
                    elif getattr(response, "status", None) == 304:
                        # Revalidated cache hit: no body to check, while the
                        # browser shows its cached copy. Not a rejection;
                        # the viewer copy is read (and validated) below.
                        self.step.article.events.event(self.result, "pdf_cached_response", response_url)
                    elif not self.step.article.pdf.response_matches_article(response, self.doi, **self.article_options):
                        if not self.step.article.pdf.refusal_answer(response):
                            self.rejected_pdf_urls.update(self.step.article.pdf.response_urls(response))
                    else:
                        with transfer(self.result):
                            body = response.body()
                        if self.step.article.pdf.accept_pdf_body(body, response_url):
                            self.captured["bytes"] = body
                            self.captured["url"] = response.url
                        elif self.step.article.pdf.uses_article_pdf_validation() and body.startswith(b"%PDF-"):
                            self.rejected_pdf_urls.update(self.step.article.pdf.response_urls(response))
                            self.step.article.events.event(self.result, self.step.adapter.pdf_rejected_event, "non_article_or_invalid_pdf")
                if not self.captured["bytes"] and pdf_url not in self.rejected_pdf_urls:
                    body, final_url = self.step.webpage.pdf_viewer.capture_native_viewer_pdf(self.page, pdf_url, self.result, **self.fallback_options)
                    if body:
                        self.captured["bytes"] = body
                        self.captured["url"] = final_url
                if not self.captured["bytes"]:
                    body, final_url, block_reason = self.step.pdf_fetcher.fetch_page_state_pdf(
                        self.page, response, [str(self.captured["deferred_url"])], **self.fallback_options)
                    if body:
                        self.captured["bytes"] = body
                        self.captured["url"] = final_url
                    if block_reason and not self.captured["block_reason"]:
                        self.captured["block_reason"] = block_reason
            except Exception as exc:
                self.step.article.events.event(self.result, "pdf_navigation_error", f"{type(exc).__name__}: {exc}")
                self.wait_for_read()
                if (not self.captured["bytes"] and not self.captured["block_reason"] and pdf_url not in self.rejected_pdf_urls
                        and not self.step.article.pdf.is_download_navigation_abort(exc)):
                    # e.g. Firefox "Response body ... was evicted" while PDF.js shows the file
                    body, final_url = self.step.webpage.pdf_viewer.capture_native_viewer_pdf(self.page, pdf_url, self.result, **self.fallback_options)
                    if body:
                        self.captured["bytes"] = body
                        self.captured["url"] = final_url
                if (not self.captured["bytes"] and not self.captured["block_reason"] and pdf_url not in self.rejected_pdf_urls
                        and self.step.article.pdf.is_download_navigation_abort(exc)):
                    body, final_url = self.step.pdf_fetcher.capture_browser_download(self.page, pdf_url, self.result, **self.fallback_options)
                    if body:
                        self.captured["bytes"] = body
                        self.captured["url"] = final_url
            if self.captured["block_reason"]:
                return None, "", self.captured["block_reason"]
            if self.captured["bytes"]:
                # In hand, as after the click: the tab may still show the check,
                # Chrome's PDF having been kept out of it (a check at the PDF
                # address, 2026-11-02).
                break
            response_before_wait = self.captured.get("nav")
            if not self.step.waits.verification.wait_for_challenge(self.page, self.result):
                return None, str(getattr(self.page, "url", "") or ""), self.captured["block_reason"]
            if self.entitlement_denied():
                return None, "", None
            pump_until(self.page, lambda: bool(self.captured["bytes"]), 3_000)
            if not self.captured["bytes"]:
                # A new PDF during verification can leave the tab on its
                # completion page. Only that new response warrants retrying
                # the candidate through the existing validated fallback.
                response_after_wait = self.captured.get("nav") or {}
                retry = ([pdf_url] if response_after_wait is not response_before_wait
                         and str(response_after_wait.get("type", "")).lower() == "application/pdf" else [])
                body, final_url, block_reason = self.step.pdf_fetcher.fetch_page_state_pdf(
                    self.page, extra_urls=[*retry, str(self.captured["deferred_url"])], **self.fallback_options)
                if body:
                    self.captured["bytes"] = body
                    self.captured["url"] = final_url
                    break
                if block_reason and not self.captured["block_reason"]:
                    self.captured["block_reason"] = block_reason
        return None

    def missing_at_publisher(self, url: str, *, clicked: bool = False) -> bool:
        """The publisher's file store has no file at ``url`` (a 404 NoSuchKey): recorded; True at the article's own PDF
        (the page's PDF control clicked, its citation PDF, the publisher's PDF address for it, an address naming its
        DOI), where it means no PDF for anyone (``ArticleDownload`` ends it as pdf_not_offered, no school's login)."""
        plain = url.split("#", 1)[0].split("?", 1)[0]
        own = (clicked or plain in self.metadata_pdf_urls or bool(self.doi) and self.doi.lower() in unquote(url).lower()
               or self.step.article.pdf.article_pdf_url_matches(url, self.doi, **self.article_options))
        self.step.article.events.event(self.result, "pdf_missing_at_publisher",
                                       f"{'the article PDF address' if own else 'a PDF address'}: 404, no such file in the "
                                       f"publisher's store | {url[:200]}")
        if own:
            self.result._pdf_not_at_publisher = url
        return own

    # A file store's not-found page as the tab shows it (its XML as text).
    _STORE_MISSING_TEXT = re.compile(r"NoSuchKey|NoSuchObject|BlobNotFound|The specified (?:key|blob) does not exist")

    def store_missing_shown(self) -> bool:
        """After the click: the tab answered 404 with the file store's not-found page at the article's PDF address."""
        nav = self.captured.get("nav") or {}
        if self.captured["bytes"] or nav.get("status") != 404 or not nav.get("url"):
            return False
        if not self._STORE_MISSING_TEXT.search(self.step.webpage.controls.body_text(self.page, 4_000)):
            return False
        return self.missing_at_publisher(str(nav["url"]), clicked=True)

    def wait_for_read(self) -> None:
        # The PDF is arriving: nothing else is tried meanwhile (the page fetching its own
        # copy of a 108 MB PDF took the tab down, Cell 2026-11-18; IEEE's address tried
        # while its frame's copy was read read it again, 2026-11-19). A read in pieces keeps
        # the step's time going; a read in one call ends within the watchdog's limit.
        while self.captured["receiving"] and not (self.captured["bytes"] or self.captured["block_reason"]):
            pump_until(self.page, lambda: bool(self.captured["bytes"] or self.captured["block_reason"]
                                          or not self.captured["receiving"]), 5_000)

    def entitlement_denied(self) -> bool:
        if not self.step.webpage.access.institution_pdf_entitlement_missing(self.page):
            return False
        self.result.reason = self.result.state = "institution_pdf_entitlement_missing"
        return True

    def on_native_request(self, event: dict[str, Any]) -> None:
        # Network events retain redirect provenance even when Chrome hands
        # the final response to its PDF viewer or download manager.
        request_id = event["requestId"]
        redirect = event.get("redirectResponse")
        if not redirect:
            self.native_redirects.pop(request_id, None)
            return
        history = self.native_redirects.setdefault(request_id, [])
        if len(history) <= 20:
            history.append(SimpleNamespace(
                url=redirect.get("url", ""), headers=redirect.get("headers", {}),
            ))
        url = event.get("request", {}).get("url", "")
        response = SimpleNamespace(url=url, status=200, headers={}, history=history)
        urls = self.step.article.pdf.response_urls(response)
        # Kept by address too: Chrome can answer the final PDF under another
        # request id. The bound PDF's own file on its CDN is one (RSC, 2026-11-07).
        if ((self.step.adapter.is_pdf_cdn_url(url, self.doi) or self.step.article.pdf.bound_pdf_copy(url, response, self.doi, self.article_options))
                and self.step.article.pdf.response_matches_article(response, self.doi, **self.article_options)):
            self.cdn_redirects[url] = list(history)
        if (any(hop in self.rejected_pdf_urls for hop in urls)
                or (self.step.article.pdf.article_pdf_url_matches(url, self.doi, **self.article_options)
                    and (len(history) > 20 or not self.step.article.pdf.response_matches_article(response, self.doi, **self.article_options)))):
            # Chrome may restart the final PDF under a new networkId.
            # Keep rejection by URL for this capture, across that restart.
            self.rejected_pdf_urls.update(urls)

    def on_paused_response(self, event: dict[str, Any]) -> None:
        request_id = event["requestId"]
        response_completed = False
        headers: dict[str, str] = {}
        url = ""
        try:
            headers = {
                header["name"].lower(): header["value"]
                for header in event.get("responseHeaders", [])
            }
            url = event.get("request", {}).get("url", "")
            history = self.native_redirects.get(event.get("networkId", ""), []) or self.cdn_redirects.get(url, [])
            is_pdf = "application/pdf" in headers.get("content-type", "").lower()

            def passed_over(why: str) -> None:
                # A PDF the browser showed, not taken, and why: a 108 MB Cell PDF went to the
                # viewer with nothing said, and the step stalled there (2026-11-18).
                if is_pdf:
                    self.step.article.events.event(self.result, "pdf_response_passed_over", f"{why} | {url[:200]}")
            if is_pdf and self.captured["receiving"]:
                # A PDF already being read: another copy answered empty, not read (IEEE's stamp.jsp
                # frame and its getPDF.jsp address each read a 37 MB PDF, 2026-11-19).
                passed_over("another copy is being read")
                self.cdp_session.send("Fetch.fulfillRequest", {
                    "requestId": request_id, "responseCode": 204, "responseHeaders": [], "body": "",
                })
                response_completed = True
                return
            if (self.step.adapter.discards_unbound_pdfs
                    and "application/pdf" in headers.get("content-type", "").lower()
                    and (url in self.rejected_pdf_urls or self.step.article.pdf.is_supplementary_url(url)
                         or self.step.article.pdf.is_supplementary_url(headers.get("content-disposition", ""))
                         or not (self.step.article.pdf.article_pdf_url_matches(url, self.doi, **self.article_options)
                                 # The bound PDF's own file on the host its address redirects
                                 # to (RSC's article-pdf -> rscj.silverchair-cdn.com, 2026-11-07).
                                 or self.step.article.pdf.bound_pdf_copy(url, SimpleNamespace(url=url, history=history),
                                                         self.doi, self.article_options)))):
                self.rejected_pdf_urls.add(url)
                passed_over("not this article's bound PDF")
                return
            if ("application/pdf" in headers.get("content-type", "").lower()
                    and self.step.article.pdf.is_partial_pdf_response(SimpleNamespace(
                        status=event.get("responseStatusCode"), headers=headers))):
                self.captured["deferred_url"] = url
                self.step.article.events.event(self.result, "partial_pdf_response", "native")
                return
            if url in self.rejected_pdf_urls:
                passed_over("refused before")
                return
            if self.metadata_pdf_urls and (url.split("?", 1)[0] not in self.metadata_pdf_urls
                    or self.step.article.pdf.is_supplementary_url(headers.get("content-disposition", ""))):
                self.rejected_pdf_urls.add(url)
                passed_over("not the page's citation_pdf_url")
                return
            if (
                not self.captured["bytes"]
                and 200 <= event.get("responseStatusCode", 0) < 300
                and "application/pdf" in headers.get("content-type", "").lower()
                and not self.step.article.pdf.is_supplementary_url(url)
            ):
                # Native Chrome PDF responses may be unreadable through
                # response.body(). Apply the same article/attachment guards
                # before reading the response through CDP instead.
                if self.step.article.pdf.uses_article_pdf_validation():
                    response = SimpleNamespace(
                        url=url, headers=headers,
                        status=event.get("responseStatusCode", 0), history=history,
                    )
                    final_pdf = (self.step.article.pdf.article_pdf_url_matches(url, self.doi, **self.article_options)
                                 or self.step.adapter.is_pdf_cdn_url(url, self.doi)
                                 # The bound PDF's own file on the host its address redirects
                                 # to, as ArticlePdf.response_matches_article accepts it (JAMA's
                                 # articlepdf -> Silverchair's watermarked copy, 2026-11-07).
                                 or self.step.article.pdf.bound_pdf_copy(url, response, self.doi, self.article_options))
                    if (len(history) > 20 or not final_pdf
                            or not self.step.article.pdf.response_matches_article(response, self.doi, **self.article_options)):
                        self.rejected_pdf_urls.update(self.step.article.pdf.response_urls(response))
                        passed_over("not this article's PDF address" if not final_pdf
                                    else "redirects" if len(history) > 20 else "does not match the article")
                        return
                size = _content_length(headers)
                if not size or size > STREAM_PDF_BYTES:
                    try:
                        body = self.step.read_paused_pdf(self.cdp_session, request_id, self.result, self.captured, size)
                    finally:
                        # Its body taken, the request cannot go on as it was: answered empty,
                        # the tab stays on the article page (as for an attachment below).
                        self.cdp_session.send("Fetch.fulfillRequest", {
                            "requestId": request_id, "responseCode": 204, "responseHeaders": [], "body": "",
                        })
                        response_completed = True
                else:
                    self.captured["receiving"] = True
                    try:
                        with transfer(self.result):
                            payload = self.cdp_session.send("Fetch.getResponseBody", {"requestId": request_id})
                    finally:
                        self.captured["receiving"] = False
                    body = (
                        base64.b64decode(payload["body"], validate=True)
                        if payload.get("base64Encoded")
                        else payload["body"].encode("latin-1")
                    )
                if self.step.article.pdf.accept_pdf_body(body, url):
                    if not response_completed and (self.step.adapter.keeps_pdf_out_of_downloads
                                                   or _sent_as_attachment(headers)):
                        # We own the validated bytes and save them under the
                        # DOI below. Do not also hand the response to Chrome's
                        # download manager, which exposes a UUID temp file and,
                        # for a PDF sent as an attachment, a full second copy in
                        # its download list (Science's ?download=true, 2026-11-15).
                        self.cdp_session.send("Fetch.fulfillRequest", {
                            "requestId": request_id, "responseCode": 204,
                            "responseHeaders": [], "body": "",
                        })
                        response_completed = True
                    self.captured["bytes"] = body
                    self.captured["url"] = url
                    self.step.article.events.event(self.result, "browser_pdf_response_captured", f"{len(body)} bytes")
                elif self.step.article.pdf.uses_article_pdf_validation():
                    self.rejected_pdf_urls.add(url)
        except Exception as exc:
            self.step.article.events.event(self.result, "browser_pdf_response_error", type(exc).__name__)
        finally:
            if (not response_completed and self.step.adapter.discards_unbound_pdfs
                    and url in self.rejected_pdf_urls and "application/pdf" in headers.get("content-type", "").lower()):
                # A rejected attachment must not reach Chrome's download
                # manager while the capture reports that it was refused.
                try:
                    self.cdp_session.send("Fetch.fulfillRequest", {
                        "requestId": request_id, "responseCode": 204,
                        "responseHeaders": [], "body": "",
                    })
                    response_completed = True
                except Exception as exc:
                    self.step.article.events.event(self.result, "browser_response_discard_error", type(exc).__name__)
            if not response_completed:
                try:
                    self.cdp_session.send("Fetch.continueRequest", {"requestId": request_id})
                except Exception as exc:
                    self.step.article.events.event(self.result, "browser_response_continue_error", type(exc).__name__)

    def on_response(self, response: Any) -> None:
        # A response handled after this capture is over reads nothing: a body
        # read that never returned there (after AIAA's blocked PDF) stopped the
        # watchdog for the whole process, and the next article with it
        # (Chicago, browser_unresponsive, 2026-11-07).
        if self.captured["closed"]:
            return
        # The tab's own document answers, for the attempt's record.
        try:
            request = getattr(response, "request", None)
            if (request is not None and getattr(request, "resource_type", "") == "document"
                    and getattr(response, "frame", None) is self.page.main_frame):
                headers = getattr(response, "headers", None) or {}
                self.captured["nav"] = {"url": str(response.url), "status": response.status,
                                   "type": str(headers.get("content-type") or "").split(";")[0],
                                   "size": str(headers.get("content-length") or "")}
        except Exception:
            pass
        if self.captured["bytes"] or self.captured["block_reason"]:
            return
        try:
            url = response.url
            if url in self.rejected_pdf_urls:
                return
            if self.metadata_pdf_urls and "pdf" in (response.headers.get("content-type") or "").lower() and url.split("?", 1)[0] not in self.metadata_pdf_urls:
                self.rejected_pdf_urls.add(url)
                return
            status = getattr(response, "status", None)
            if self.step.adapter.pdf_cdn_redirects and status is not None and 300 <= status < 400:
                # A redirect has no PDF body. Remember only an observed
                # current-DOI endpoint redirect, then validate its final PDF.
                target = urljoin(url, response.headers.get("location", ""))
                history = [SimpleNamespace(url=url, headers=response.headers)]
                candidate = SimpleNamespace(url=target, status=200, headers={}, history=history)
                if self.step.article.pdf.response_matches_article(candidate, self.doi):
                    self.cdn_redirects[target] = history
                return
            if self.step.adapter.passes_over_redirects and status is not None and 300 <= status < 400:
                return
            # Detect a publisher IP-block response before anything else:
            # a 403/429 on a PDF/article endpoint means our IP is blocked,
            # and continuing to churn只会加深封锁。
            if (status in _IP_BLOCK_STATUS_CODES and not self.captured["block_reason"]
                    and self.step.article.pdf.is_pdf_candidate_url(url) and not self.step.article.pdf.is_supplementary_url(url)):
                provenance = SimpleNamespace(url=url, status=200, headers=response.headers,
                    request=getattr(response, "request", None), history=getattr(response, "history", ()))
                relevant = (self.step.article.pdf.response_matches_article(provenance, self.doi, **self.article_options)
                            if self.step.article.pdf.uses_article_pdf_validation() else True)
                if relevant:
                    try:
                        with watchdog.owned_by(self.captured["readers"]):
                            snippet = response.text()[:8192] if hasattr(response, "text") else response.body()
                    except Exception:
                        snippet = ""
                    text = self.step.webpage.controls.visible_text_excerpt(snippet)
                    if self.step.webpage.kinds.is_explicit_block_page(snippet, self.step.adapter.block_page_markers):
                        self.captured["block_reason"] = "ip_blocked"
                        self.step.article.events.event(self.result, "ip_blocked_response", f"{status} {url} | {text}")
                    elif self.step.article_page_answer(text):
                        # The article's own page (its title) answered: a paywall,
                        # no verification to wait for; the attempt ends as a page.
                        self.step.article.events.event(self.result, "pdf_step_article_page", f"{status} {url} | {text}")
                    elif not self.captured["suspect_block"]:
                        # A 403/429 on the PDF step is often a human-verification
                        # page (rendered in the PDF tab). Never end the route
                        # here: the capture loop waits for the user first.
                        self.captured["suspect_block"] = f"{status} {url}"
                        self.step.article.events.event(self.result, "suspect_block_response", f"{status} {url} | {text}")
            content_type = (response.headers.get("content-type") or "").lower()
            if self.step.article.pdf.is_supplementary_url(url):
                return
            if self.step.article.pdf.is_partial_pdf_response(response):
                if "pdf" in content_type or self.step.article.pdf.is_pdf_candidate_url(url):
                    self.captured["deferred_url"] = url
                    self.step.article.events.event(self.result, "partial_pdf_response", "browser")
                return
            checked_response = response
            if url in self.cdn_redirects:
                checked_response = SimpleNamespace(url=url, status=status, headers=response.headers,
                    request=getattr(response, "request", None), history=self.cdn_redirects[url])
            if not self.step.article.pdf.response_matches_article(checked_response, self.doi, **self.article_options):
                if not self.step.article.pdf.refusal_answer(response):
                    self.rejected_pdf_urls.update(self.step.article.pdf.response_urls(response))
                return
            if "pdf" not in content_type and not self.step.article.pdf.is_pdf_candidate_url(url):
                return
            if self.step.article.pdf.should_defer_response_body(url):
                self.captured["deferred_url"] = url
                return
            with transfer(self.result), watchdog.owned_by(self.captured["readers"]):
                body = response.body()
            # Body-level block-page detection (some block pages are 200
            # with an HTML "IP Address Blocked" body).
            if not body[:5] == b"%PDF-" and not self.captured["block_reason"]:
                if self.step.webpage.kinds.is_ip_block_response(None, body):
                    self.captured["block_reason"] = "ip_blocked"
                    self.step.article.events.event(self.result, "ip_blocked_body", url)
            if self.step.article.pdf.accept_pdf_body(body, url):
                self.captured["bytes"] = body
                self.captured["url"] = url
            elif self.step.article.pdf.uses_article_pdf_validation() and body.startswith(b"%PDF-"):
                self.rejected_pdf_urls.update(self.step.article.pdf.response_urls(response))
                self.step.article.events.event(self.result, self.step.adapter.pdf_rejected_event, "non_article_or_invalid_pdf")
        except Exception:
            return

    def on_request_failed(self, request: Any) -> None:
        # A request for a PDF address that ended without an answer: what the
        # browser said and after how long, for the record (Karger's PDF
        # navigation ended aborted after 46 s, and whether the click's own
        # request had failed was not known, 2026-11-02).
        try:
            url = str(request.url)
            if not self.step.article.pdf.is_pdf_candidate_url(url) or self.step.article.pdf.is_supplementary_url(url):
                return
            started = float((request.timing or {}).get("startTime") or 0) / 1000
            lasted = f" after {time.time() - started:.1f} s" if started > 0 else ""
            self.step.article.events.event(self.result, "pdf_request_failed", f"{url[:200]} | {request.failure or 'failed'}{lasted}"[:300])
        except Exception:
            pass  # the record never ends the capture

    def begin(self, how: str, url: str, started: float) -> None:
        """A new PDF attempt: the previous one goes to the record first."""
        self.finish()
        self.captured["nav"] = None
        self.step.article.paper.capture.last_identity = None
        self.pending.update(how=how, url=url, started=started)

    def finish(self) -> None:
        if self.pending:
            self.step.record_pdf_attempt(self.result, self.page, dict(self.pending), self.captured)
            self.pending.clear()

    def pdf_address(self, url: str) -> bool:
        return self.step.article.pdf.is_pdf_candidate_url(url) and not self.step.article.pdf.is_supplementary_url(url)

    def as_sent(self, route: Any) -> None:
        # A PDF address opened in the tab goes on untouched: Patchright reads the whole body
        # of every document of a tab with an init script to write the script in, and a
        # 108 MB Cell PDF took the tab down that way, never reaching on_paused_response
        # (2026-11-18). A verification page met there is observed when it is read
        # (challenge_interaction.observe_checkbox).
        try:
            if route.request.resource_type == "document":
                route.continue_()
            else:
                route.fallback()
        except Exception:
            pass  # the request ended meanwhile

    def stop_listeners(self) -> None:
        """The capture is over: its attempt recorded, its listeners and Chrome's interception let go."""
        self.captured["closed"] = True
        # A response still being read is not wanted any more (see watchdog.abandon).
        if watchdog.abandon(self.captured["readers"]):
            self.step.article.events.event(self.result, "pdf_response_read_abandoned", "capture ended")
        self.finish()
        if self.cdp_session is not None:
            try:
                self.cdp_session.send("Fetch.disable")
            except Exception as exc:
                self.step.article.events.event(self.result, "browser_capture_disable_error", type(exc).__name__)
            finally:
                try:
                    self.cdp_session.detach()
                except Exception as exc:
                    self.step.article.events.event(self.result, "browser_capture_detach_error", type(exc).__name__)
        for event, listener in (("response", self.on_response), ("requestfailed", self.on_request_failed)):
            try:
                self.page.remove_listener(event, listener)
            except Exception:
                pass
        if self.plain_pdf_route:
            try:
                self.page.unroute(self.pdf_address, self.as_sent)
            except Exception:
                pass
