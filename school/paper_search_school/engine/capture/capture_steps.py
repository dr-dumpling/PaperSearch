"""The PDF step (``d.pdf_step``, the design's Capture): the article's PDF captured on its page. The PDF addresses
waited for while the page may still offer them; the capture run (``capture_pdf``: ``PdfCapture``, capture_channels.py,
its listeners and channels; a PDF without the article's DOI or title used only when nothing better came); what the
channels ask of it: the site's download terms agreed to, the citation metadata waited for, the files the page lists
read before the PDF takes the tab, the article's PDF control clicked and its navigation followed until it ends on the
PDF, a web page or a wall, a large paused PDF read in pieces, each attempt recorded (a block page, a download limit);
and whether the page offers no PDF at all.

Plan §5.4, layer 3: built with the article, the web page, the waits and the PdfFetcher; ``PdfCapture`` is given the
PdfStep. Named PdfStep, not Capture: the paper's state of one capture is ``Capture`` (engine/article/paper.py)."""

from __future__ import annotations

from ...ui import progress_reporter
from ...browser import watchdog

import base64
import json
import re
import threading
import time
from typing import Any
from urllib.parse import urljoin, urlparse

from ...adapters import page_rules
from .. import access_rules
from ..page_activity import transfer
from .capture_channels import (LARGE_PDF_BYTES, LARGE_PDF_WAIT_SEC, STREAM_MIN_RATE, STREAM_PIECE_BYTES, STREAM_STALL_SEC,
                               PdfCapture)
from ..batch_common import (page_operation, POLL_MS, pump_until, settle, DownloadResult, _IN_REFERENCES_JS,
                            _REFERENCE_AREA, _is_browser_error)

# A PDF control's link that opens a new tab opens in this one, whose PDF responses are watched.
_SAME_TAB_JS = """el => { const a = el.closest('a[target]');
    if (a && (a.getAttribute('target') || '').toLowerCase() === '_blank') a.setAttribute('target', '_self'); }"""


# PdfStep.click_pdf_entry's last resort: the page's first visible control that reads as its PDF (not a reference's, a
# supplement's, a login's or another site's), clicked in this tab, whose PDF responses are watched.
_FIRST_PDF_CONTROL_JS = """
() => {
  const REFERENCE_AREA = "#references, .references, #bibliography, .bibliography, .ref-list, .biblioentry, .citations, .citation, .c-article-references";
  const visible = (el) => {
    const rect = el.getBoundingClientRect();
    const style = window.getComputedStyle(el);
    return rect.width > 0 && rect.height > 0 && style.visibility !== 'hidden' && style.display !== 'none';
  };
  const textOf = (el) => [
    el.innerText || '',
    el.textContent || '',
    el.value || '',
    el.getAttribute('aria-label') || '',
    el.getAttribute('title') || '',
    el.className || '',
    el.id || ''
  ].join(' ').replace(/\\s+/g, ' ').trim();
  const controls = [...document.querySelectorAll('a,button,[role="button"],input[type="button"],input[type="submit"]')]
    .filter(visible);
  // Sharing, login, password, purchase and advertising actions, and
  // other sites, are never the PDF (_NOT_PDF_LINK in article/pdf.py).
  const NOT_PDF = /\\/action\\/(?:showlogin|clickthrough|requestresetpassword|ssostart|registration|showpurchase)|\\/(?:login|logon|signin|sign-in|register|registration|share|sharer|cart|checkout|purchase|subscribe)(?:[\\/.]|$)|password|\\/ads?\\/|doubleclick|addtoany/i;
  const isPdfControl = (el) => {
    const haystack = textOf(el).toLowerCase();
    const raw = ((el.href || el.getAttribute('href') || el.getAttribute('formaction') || '') + '');
    let target = null;
    try { target = raw && !/^javascript:/i.test(raw) ? new URL(raw, location.href) : null; } catch (_) {}
    const site = (host) => host.split('.').slice(-2).join('.');
    if (target && (site(target.hostname) !== site(location.hostname) || NOT_PDF.test(target.pathname))) return false;
    const href = target ? (target.pathname + target.search).toLowerCase() : '';
    if (href.includes('/servlet/linkout') || el.closest(REFERENCE_AREA)) return false;
    if (/supplement|supporting.information|disclosure.form|moesm/.test(haystack + ' ' + href)
        || href.includes('/mediaobjects/') || href.includes('/esm/')) return false;
    if (haystack.includes('reference') || haystack.includes('citation')) return false;
    if (haystack.includes('download references')) return false;
    return /(^|\\s)pdf(\\s|$)/i.test(textOf(el))
      || haystack.includes('download pdf')
      || haystack.includes('xpl-btn-pdf')
      || href.includes('/pdf')
      || href.includes('stamppdf')
      || href.includes('/stamp/');
  };
  const target = controls.find(isPdfControl);
  if (!target) return null;
  const detail = {
    text: textOf(target).slice(0, 200),
    href: ((target.href || target.getAttribute('href') || target.getAttribute('formaction') || '') + '').slice(0, 300)
  };
  // In this tab, whose PDF responses are watched (_SAME_TAB_JS).
  const link = target.closest('a[target]');
  if (link && (link.getAttribute('target') || '').toLowerCase() === '_blank') link.setAttribute('target', '_self');
  target.click();
  return detail;
}
"""



def stall_allowance(size: int, received: int) -> float:
    """How long the next piece of a PDF being read may take: STREAM_STALL_SEC, or for a PDF of known size, as long as
    what is still to come would take at STREAM_MIN_RATE (a 69 MB PDF with 49 MB to come: 196 s)."""
    left = max(0, int(size or 0) - int(received or 0))
    return max(float(STREAM_STALL_SEC), left / STREAM_MIN_RATE) if size else float(STREAM_STALL_SEC)


# One large PDF read at a time in this process's browser (its windows are threads of it).
LARGE_PDF_WAIT_MARGIN_SEC = 10
_large_reading = threading.Lock()


class large_transfer:
    """A PDF of LARGE_PDF_BYTES or more read alone: one already being read in another window is waited for, at most
    ``wait_sec`` and never past the page's time less LARGE_PDF_WAIT_MARGIN_SEC (a call of this thread already sent keeps
    the deadline it was sent with); past that it is read beside it. A smaller PDF, or one whose size is not given, goes
    on at once. ``sleep``: how it waits between looks. Nothing is sent to the browser while it waits: the page's own
    document is the paused answer, and a call to it (a script, its frame tree) stood 63 s (2026-12-12)."""

    def __init__(self, size: int, sleep: Any = None, events: Any = None, result: Any = None,
                 wait_sec: float | None = None) -> None:
        self.size, self.sleep, self.events, self.result = int(size or 0), sleep, events, result
        self.wait_sec = LARGE_PDF_WAIT_SEC if wait_sec is None else wait_sec
        self.held = False

    def __enter__(self) -> "large_transfer":
        if self.size < LARGE_PDF_BYTES:
            return self
        self.held = _large_reading.acquire(blocking=False)
        if self.held or self.sleep is None:
            return self
        started = time.monotonic()
        left = watchdog.operation_remaining()
        limit = self.wait_sec if left is None else min(self.wait_sec, max(0.0, left - LARGE_PDF_WAIT_MARGIN_SEC))
        while not self.held and time.monotonic() - started < limit:
            self.sleep(0.25)
            self.held = _large_reading.acquire(blocking=False)
        if self.events is not None and self.result is not None:
            self.events.event(self.result, "large_pdf_waited" if self.held else "large_pdf_wait_over",
                              f"{self.size // (1024 * 1024)} MB; another window's large PDF; {time.monotonic() - started:.0f} s")
        return self

    def __exit__(self, *exc: Any) -> None:
        if self.held:
            self.held = False
            _large_reading.release()

class PdfStep:
    """The PDF step (see the module)."""

    def __init__(self, article: Any, webpage: Any, waits: Any, pdf_fetcher: Any) -> None:
        self.article = article
        self.webpage = webpage
        self.waits = waits
        self.pdf_fetcher = pdf_fetcher

    @property
    def adapter(self) -> Any:
        """The current article's adapter (the one Places asks the downloader for)."""
        return self.article.places.adapter

    def pdf_step_hit_wall(self, page: Any, result: DownloadResult, captured: dict[str, Any] | None = None) -> bool:
        """The PDF step's tab landed on a login, IdP or chooser page, an offer, a
        gate or a denial (access_rules OUT) instead of the PDF: stop the capture
        at once, so that fetch_one signs in and tries again, instead of waiting
        for a 403 (Taylor & Francis /action/showLogin, ScienceDirect's "Access
        through <school>", 2026-11-02)."""
        url = str(getattr(page, "url", "") or "")
        if (not url.startswith("http") or self.adapter.is_redirect_page(url)
                or self.webpage.kinds.challenge_shell(page) or self.webpage.pdf_viewer.pdf_viewer_present(page)):
            return False
        verdict, basis, evidence = self.webpage.access.access_decision(page)
        if verdict != access_rules.OUT or self.webpage.access.institution_pdf_entitlement_missing(page):
            return False
        self.article.events.event(result, "pdf_step_login_required", f"{url[:240]} | {basis}: {evidence[:160]}")
        if captured is not None:
            captured["login_wall"] = True
        return True

    def paywall_answered_before_login(self, result: DownloadResult) -> bool:
        """This capture, the PDF tried first before the school's login (access not known, ``_pdf_first``), had a PDF
        address answer 403/429 with the article's own page (``pdf_step_article_page``): the site's other addresses
        answer the same until the login, which comes next, then every address is tried again. Wiley's Angewandte
        (10.1002/anie.202516998, Windows 2026-11-24): epdf, pdfdirect and pdf each answered its paywall page in about
        20 s and the PDF step's page budget ran out before the login, 原因不明 · 页面处理超时; the next paper of the
        journal went through the login and was saved."""
        if not getattr(result, "_pdf_first", False) or self.article.places.school_login_done():
            return False
        started = max((i for i, e in enumerate(result.events) if e.get("state") == "pdf_capture_started"), default=-1)
        return any(e.get("state") == "pdf_step_article_page" for e in result.events[started + 1:])

    @page_operation
    def capture_pdf(self, page: Any, doi: str, result: DownloadResult) -> tuple[bytes | None, str, str | None]:
        """Run the capture channels; a PDF without DOI/title evidence is used
        only when nothing better arrived, and is marked unconfirmed."""
        self.article.events.phase(result, "pdf")
        self.article.paper.begin_capture((doi or "").lower(),
                                         self.article.identity.citation_title(page) or self.article.paper.record_title)
        self.article.identity.show_title(page)
        tried_before = len(result.pdf_attempts)
        try:
            from ...browser.preview import pause as pause_preview

            with pause_preview(getattr(page, "context", None)):
                try:
                    body, url, block = self._capture_pdf_channels(page, doi, result)
                    if (body is None and not block and len(result.pdf_attempts) == tried_before
                            and not result.reason and self._wait_for_pdf_candidates(page, doi, result)):
                        body, url, block = self._capture_pdf_channels(page, doi, result)
                except watchdog.BrowserBudgetExhausted as exc:
                    # The step's time ran out between browser calls, so the browser is fine. A PDF
                    # the article's own link already gave is saved unconfirmed for PaperSearch to
                    # check, not lost with the time (Science, 2026-11-09).
                    if self.article.paper.capture.fallback_pdf is None:
                        raise
                    self.article.events.event(result, "pdf_budget_exhausted", str(exc))
                    body, url, block = None, "", None
            if body is None and not block and self.article.paper.capture.fallback_pdf is not None:
                body, url = self.article.paper.capture.fallback_pdf
                self.article.events.event(result, "pdf_saved_unconfirmed", f"{url} | no DOI or title on the first pages")
            if body is None and not block and len(result.pdf_attempts) == tried_before and not result.reason:
                # Nothing was tried: say what the page offered (Thieme after the school
                # login ended "PDF not captured" without a trace, 2026-11-02).
                self.article.events.event(result, "pdf_step_nothing_tried", self._nothing_tried_evidence(page, doi))
            return body, url, block
        finally:
            self.article.paper.end_capture()

    @staticmethod
    def chromium_pdf_patterns(native: tuple[str, ...]) -> list[dict[str, str]]:
        """Responses Chrome pauses during the PDF step: the adapter's PDF addresses,
        and every document the tab opens wherever it is served. A PDF address can
        redirect to a delivery host no adapter lists (JAMA's articlepdf to
        Silverchair's watermark host, 2026-11-07); the checks on each paused
        response decide, and other documents go on at once."""
        return [*({"urlPattern": pattern, "requestStage": "Response"} for pattern in native),
                {"urlPattern": "*", "resourceType": "Document", "requestStage": "Response"}]

    PDF_CANDIDATE_WAIT_MS = 8_000

    def _wait_for_pdf_candidates(self, page: Any, doi: str, result: DownloadResult) -> bool:
        """A page that offered no PDF address may still be loading or about to move
        on: Thieme right after the school login, on its token address before the
        article (2026-11-02 on Firefox, 2026-11-07 on Chrome). Look again for a
        while; True once it offers one."""
        def offered() -> bool:
            try:
                return bool(self.article.pdf.pdf_candidates(page, doi))
            except Exception as exc:
                if not _is_browser_error(exc):
                    raise
                return False  # the page is moving on: look at it again

        started = time.time()
        if not pump_until(page, offered, self.PDF_CANDIDATE_WAIT_MS, step_ms=500):
            return False
        self.article.events.event(result, "pdf_candidates_appeared",
                                  f"after {time.time() - started:.1f} s at {str(getattr(page, 'url', ''))[:160]}")
        return True

    # Anything on the page naming a PDF: a citation PDF address, a link's or control's address,
    # title or label, the page's text.
    _NAMES_A_PDF_JS = """() => !!document.querySelector('meta[name$="pdf_url" i]')
        || [...document.querySelectorAll('a, button, [role="button"]')].some(el => /pdf/i.test(
            [el.getAttribute('href'), el.getAttribute('title'), el.getAttribute('aria-label')].join(' ')))
        || /pdf/i.test(document.body ? document.body.innerText || '' : '')"""

    def page_offers_no_pdf(self, page: Any) -> bool:
        """Nothing on the article's page names a PDF (``_NAMES_A_PDF_JS``): the site gives this
        article as a web page only. CAA Reviews' open reviews have no PDF at all, and were reported
        as "PDF not captured" with no reason (2026-11-24). A page that names one and gave none
        is not this."""
        try:
            return page.evaluate(self._NAMES_A_PDF_JS) is False
        except Exception as exc:
            if not _is_browser_error(exc):
                raise
            return False

    # A box the reader ticks to agree to the site's terms before its download links work, on the
    # article's own page. ufn.ru (Physics-Uspekhi, 2026-11-25): "By downloading this file I agree
    # with the terms of use" beside an unticked box; until it is ticked the site's script takes the
    # PDF link's address away and greys it (ufn.js: copyright-agree, data-ehref), and the click on it
    # gave nothing. The user asked for such boxes to be ticked for them, in the shared rules
    # (2026-11-25), as the publisher's terms form on the way to the school is accepted (2026-11-08).
    # Its words (its labels, else the nearest enclosing text up to 4 levels, at most 600 characters)
    # agree to terms, conditions, a licence or copyright and speak of the download, the PDF or the
    # full text, or the page has a download control held back (disabled, greyed, a link with no
    # address). Never a box in a form with a password, nor one about newsletters, offers, cookies,
    # privacy, staying signed in or an account.
    _DOWNLOAD_TERMS_JS = r"""() => {
        const shown = el => !!el && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';
        const words = el => (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim();
        const AGREE = /\b(?:agree|accept)\b|同意|接受/i;
        const TERMS = /\bterms\b|\bconditions\b|copyright|\blicen[cs]e\b|条款|协议|版权|许可/i;
        const DOWNLOAD = /download|\bpdf\b|full[ -]?text|下载|全文/i;
        const NOT = /newsletter|subscri|marketing|promot|\boffers?\b|cookie|privacy|remember me|keep me|signed in|sign ?up|regist|account|password|订阅|营销|推广|隐私|记住|注册|账号|账户|密码/i;
        const held = [...document.querySelectorAll('a, button, [role="button"]')].some(el => shown(el)
            && DOWNLOAD.test(`${words(el)} ${el.getAttribute('class') || ''} ${el.getAttribute('aria-label') || ''}`)
            && (el.disabled || el.getAttribute('aria-disabled') === 'true' || /\bdisabled\b/i.test(el.getAttribute('class') || '')
                || (el.tagName === 'A' && !el.hasAttribute('href'))));
        for (const box of document.querySelectorAll('input[type="checkbox"]')) {
            if (box.checked || box.disabled) continue;
            const labels = [...(box.labels || [])].filter(shown);
            if (!shown(box) && !labels.length) continue;
            const form = box.closest('form');
            if (form && form.querySelector('input[type="password"]')) continue;
            let text = labels.map(words).join(' ');
            for (let el = box.parentElement, up = 0; el && up < 4 && !text; el = el.parentElement, up++) text = words(el);
            if (!text || text.length > 600 || !AGREE.test(text) || !TERMS.test(text) || NOT.test(text)) continue;
            if (!DOWNLOAD.test(text) && !held) continue;
            document.querySelectorAll('[data-papersearch-download-terms]')
                .forEach(el => el.removeAttribute('data-papersearch-download-terms'));
            (shown(box) ? box : labels[0]).setAttribute('data-papersearch-download-terms', '1');
            return text.slice(0, 200);
        }
        return '';
    }"""

    def agree_to_download_terms(self, page: Any, result: DownloadResult) -> bool:
        """Tick the site's box agreeing to its terms that holds back its download links
        (``_DOWNLOAD_TERMS_JS``), on the article's own page, never a school's or a federation's;
        True when ticked. The links are read after it, once the site's script has given them their
        addresses."""
        url = str(getattr(page, "url", "") or "")
        if (not url.startswith("http") or self.article.places.is_idp_host(urlparse(url).netloc)
                or self.article.places.school_or_federation_page(url.split("#", 1)[0], result, include_publisher_chooser=False)):
            return False
        try:
            terms = page.evaluate(self._DOWNLOAD_TERMS_JS)
        except Exception as exc:
            if not _is_browser_error(exc):
                raise
            return False
        if not terms or not isinstance(terms, str) or not self.webpage.controls.click_control(
                page, page.locator('[data-papersearch-download-terms="1"]').first, result, "agree to the download terms",
                timeout_ms=3_000):
            return False
        self.article.events.event(result, "download_terms_agreed", f"{terms[:160]} @ {url[:160]}")
        settle(page, 1_000)
        return True

    def _nothing_tried_evidence(self, page: Any, doi: str) -> str:
        """The page and its access verdict, and the PDF addresses it offered."""
        try:
            candidates = self.article.pdf.pdf_candidates(page, doi)
        except Exception as exc:
            if not _is_browser_error(exc):
                raise
            candidates = []
        return (f"{self.webpage.access.decision_text(page)} | candidates: "
                f"{', '.join(str(url)[:120] for url in candidates[:3]) or 'none'}")[:400]

    _CITATION_DOI_JS = "() => !!document.querySelector('meta[name=\"citation_doi\"]')"

    def await_citation_metadata(self, page: Any, result: DownloadResult) -> None:
        """The citation metadata, read once the page has loaded: Karger's was read
        right after the login's return and the PDF step gave up within 6 s while
        the page carried it (2026-11-02). At most 10 s for the load, 5 s more for
        the tags; nothing waits when they are there."""
        def present() -> bool:
            try:
                return page.evaluate(self._CITATION_DOI_JS) is True
            except Exception as exc:
                if not _is_browser_error(exc):
                    raise
                return False  # the page is still moving

        if present():
            return
        started = time.time()
        settle(page, 10_000)
        found = pump_until(page, present, 5_000)
        waited = time.time() - started
        self.article.events.event(result, "wait" if waited > 10 else "citation_metadata_wait",
                                  f"citation metadata: {waited:.0f} s, ended: {'citation_doi present' if found else 'still missing'}")

    def remember_listed_supplements(self, page: Any, doi: str, result: DownloadResult) -> None:
        """The files the article page lists, read before the PDF takes its tab: the
        attachment step then need not load the page again (AHA's page took more
        than that step's 60 s once, 2026-11-08). Only from an adapter that reads
        them without leaving the page (its ``listed_supplement_links``: the files, [] when
        the page lists none, None when it cannot say), and not beside Figshare
        resources, whose files Figshare's API gives in the attachment step (Optica's are
        linked as doi.org/10.6084/m9.figshare.<id>, 2026-11-26)."""
        read = getattr(self.adapter, "listed_supplement_links", None)
        if read is None or getattr(result, "_listed_supplements", None) is not None:
            return
        try:
            links = read(page, doi)
            if links is not None:
                if not page_rules.links_external_resources(page):
                    result._listed_supplements = list(links)
        except Exception as exc:
            if not _is_browser_error(exc):
                raise

    def read_paused_pdf(self, cdp_session: Any, request_id: str, result: DownloadResult,
                         captured: dict[str, Any], size: int = 0) -> bytes:
        """A large paused PDF response, read in pieces: while they arrive, the PDF step's time goes on
        (``watchdog.extend_operation``), each piece given ``stall_allowance`` (a PDF of known size, as long as the
        rest would take at STREAM_MIN_RATE). A PDF of LARGE_PDF_BYTES or more is read after another window's large
        one has come (``large_transfer``). ``size``: its stated length, shown with what has come on the window's card.
        What has come is kept on the result (``_pdf_transfer``): a time running out then is a slow large PDF
        (pdf_transfer_timeout, bridge.py), not 原因不明."""
        captured["receiving"] = True
        handle = ""
        pieces: list[bytes] = []
        received = 0
        result._pdf_transfer = {"size": int(size or 0), "received": 0}
        try:
            with large_transfer(size, time.sleep, self.article.events, result):
                started = time.monotonic()
                with transfer(result), progress_reporter.Transfer("pdf", size) as arriving:
                    handle = cdp_session.send("Fetch.takeResponseBodyAsStream", {"requestId": request_id})["stream"]
                    while True:
                        watchdog.extend_operation(stall_allowance(size, received))
                        piece = cdp_session.send("IO.read", {"handle": handle, "size": STREAM_PIECE_BYTES})
                        data = piece.get("data") or ""
                        if data:
                            # CDP's plain stream chunks are UTF-8 text, not Latin-1 bytes.
                            pieces.append(base64.b64decode(data) if piece.get("base64Encoded") else data.encode("utf-8"))
                            received += len(pieces[-1])
                            result._pdf_transfer["received"] = received
                            arriving.add(len(pieces[-1]))
                        if piece.get("eof"):
                            break
            body = b"".join(pieces)
            self.article.events.event(result, "pdf_read_in_pieces", f"{len(body)} bytes in {time.monotonic() - started:.0f} s")
            return body
        finally:
            captured["receiving"] = False
            if handle:
                try:
                    cdp_session.send("IO.close", {"handle": handle})
                except Exception:
                    pass

    def _capture_pdf_channels(self, page: Any, doi: str, result: DownloadResult) -> tuple[bytes | None, str, str | None]:
        """Capture the PDF for ``doi`` from ``page``: ``PdfCapture`` (capture_channels.py), its listeners and its
        channels in order.

        Returns ``(body, url, block_reason)`` where ``block_reason`` is
        ``"ip_blocked"`` if a publisher IP-block signal (403/429 or block page)
        was observed during capture, else ``None``.
        """
        return PdfCapture(self, page, doi, result).run()

    def article_page_answer(self, text: str) -> bool:
        """A 403/429 answer to the PDF step that is the article's own page: it prints
        the article's title, which no verification page does. World Scientific's PDF
        answered 403 with the article's abstract page and was waited on for 31 s,
        twice (2026-11-03)."""
        from ..article.pdf_identity_check import title_printed

        return title_printed(text, self.article.paper.capture.expected_title or "")

    @staticmethod
    def clicked_pdf_control(result: DownloadResult) -> str:
        """The control the PDF step just clicked, from its event: its address, else its label."""
        detail = next((e.get("detail", "") for e in reversed(result.events) if e.get("state") == "pdf_button_clicked"), "")
        try:
            clicked = json.loads(detail)
        except (TypeError, ValueError):
            return str(detail)[:300]
        return str(clicked.get("href") or clicked.get("text") or detail)[:300] if isinstance(clicked, dict) else str(detail)[:300]

    def record_pdf_attempt(self, result: DownloadResult, page: Any, attempt: dict[str, Any],
                            captured: dict[str, Any]) -> None:
        """One PDF attempt in the record (``pdf_attempts`` and a ``pdf_attempt``
        event): the address or control, where the tab ended, the answer's status,
        type and size, how it ended and the seconds spent. A PDF refused by the
        identity rule keeps pdf_guard's evidence (doi, title, other_dois)."""
        try:
            nav = captured.get("nav") or {}
            final = str(nav.get("url") or getattr(page, "url", "") or "")
            identity = self.article.paper.capture.last_identity
            if captured.get("bytes"):
                outcome = "pdf ok"
            elif captured.get("block_reason"):
                outcome = f"blocked ({captured['block_reason']})"
            elif identity and identity.get("verdict") in ("other", "invalid"):
                outcome = "identity rejected" if identity.get("verdict") == "other" else "invalid pdf"
            elif captured.get("login_wall") or self.article.places.is_auth_page(final):
                outcome = "login page"
            elif self.webpage.kinds.is_challenge_page(page):
                outcome = "verification page"
            elif captured.get("landed_html") or "html" in str(nav.get("type") or ""):
                outcome = "paywall" if self.webpage.access.access_verdict(page) == access_rules.OUT else "html page"
            elif identity:
                outcome = "pdf without DOI or title (kept as fallback)"
            else:
                outcome = "no pdf"
            entry = {"how": attempt.get("how", ""), "url": str(attempt.get("url") or "")[:300],
                     "final_url": final[:300], "status": nav.get("status"), "type": nav.get("type") or "",
                     "size": nav.get("size") or (str(len(captured["bytes"])) if captured.get("bytes") else ""),
                     "outcome": outcome, "seconds": round(time.time() - float(attempt.get("started") or time.time()), 1)}
            if identity:
                entry["identity"] = identity
            result.pdf_attempts.append(entry)
            self.article.events.event(result, "pdf_attempt",
                                      f"{entry['how']} {entry['url'][:160]} -> {outcome}; {entry['status'] or '-'} "
                                      f"{entry['type'] or '-'} {entry['size'] or '-'} bytes; ended at {final[:160]}; {entry['seconds']} s")
            if outcome != "pdf ok":
                self._note_download_limit(page, result)
            if outcome != "pdf ok" and not any(s["why"] == "pdf attempt failed" for s in result.snapshots):
                self.webpage.access.snapshot(page, result, "pdf attempt failed")
            if outcome != "pdf ok":
                self._note_blocked_page(page, result, captured)
        except Exception as exc:  # the record never ends the capture
            self.article.events.event(result, "pdf_attempt_record_error", f"{type(exc).__name__}: {str(exc)[:160]}")

    # The text of the dialogs over the page (a react-modal's content is role="dialog").
    _DIALOG_TEXT_JS = """() => [...document.querySelectorAll(
        '[role="dialog"], [role="alertdialog"], [aria-modal="true"], dialog[open], .ReactModal__Content')]
        .filter(el => el.getClientRects().length > 0)
        .map(el => el.innerText || '').join(' ').slice(0, 2000)"""

    # A site's notice that the reader has used up its downloads for now.
    _DOWNLOAD_LIMIT = re.compile(
        r"download limit|(?:exceeded|reached)\b.{0,60}\bdownloads?\b|too many (?:pdf )?downloads"
        r"|下载.{0,8}(?:达到|超过|超出).{0,4}(?:上限|限额|限制)", re.I | re.S)

    def _note_blocked_page(self, page: Any, result: DownloadResult, captured: dict[str, Any]) -> None:
        """A PDF attempt that ended on the site's own page blocking or throttling this address
        (``PageKinds.ip_blocked_words``; Optica, 2026-11-26: twelve articles in a row each tried the
        page's other PDF addresses, all answering the same, until the step's minute ran out, and
        ended as 页面或浏览器卡住): the step ends as blocked, its other addresses not asked for,
        and the batch waits on the site (three in a row) instead of going on into it."""
        if captured.get("bytes") or captured.get("block_reason"):
            return
        from ...browser import watchdog
        try:
            words = self.webpage.kinds.ip_blocked_words(self.webpage.controls.body_text(page, 20_000))
        except Exception as exc:
            if exc is watchdog.interrupted:
                raise  # the window's skip or stop
            return  # a look for the record: the attempt is recorded either way
        if not words:
            return
        captured["block_reason"] = "ip_blocked"
        host = urlparse(str(getattr(page, "url", "") or "")).hostname or ""
        self.article.events.event(result, "ip_blocked_page", f'{host}: "{words[:200]}"')

    def _note_download_limit(self, page: Any, result: DownloadResult) -> None:
        """A PDF attempt that got no PDF, with a dialog over the page saying the downloads
        are used up (ScienceDirect's "You have reached the daily bulk download limit" after
        its View PDF, 2026-11-21: 381 articles of one journal that day). Kept on the result:
        if the article ends without its PDF, that is why (bridge ``_failure_reason_code``).
        Read only from dialogs, not the article's own text."""
        if getattr(result, "_download_limit", ""):
            return
        try:
            said = " ".join(str(page.evaluate(self._DIALOG_TEXT_JS) or "").split())
        except Exception:
            return
        found = self._DOWNLOAD_LIMIT.search(said)
        if not found:
            return
        quoted = said[max(0, found.start() - 80):found.end() + 40]
        result._download_limit = quoted
        host = urlparse(str(getattr(page, "url", "") or "")).hostname or ""
        self.article.events.event(result, "publisher_download_limit", f'{host}: "{quoted[:200]}"')

    # Every link's address, label and visibility in one round trip: asking per
    # link took ~25 s on a Nature page with hundreds of links.
    _LINKS_JS = """() => [...document.querySelectorAll('a[href]')].map(a => ({
        href: a.getAttribute('href') || '',
        label: [a.innerText, a.getAttribute('title'), a.getAttribute('aria-label')].join(' '),
        visible: a.getClientRects().length > 0 && getComputedStyle(a).visibility !== 'hidden',
        in_references: !!a.closest(REFERENCES)
    }))""".replace("REFERENCES", repr(_REFERENCE_AREA))

    def _click_article_link(self, page: Any, result: DownloadResult, matches: Any, detail: str, *,
                            drop_download: bool) -> bool:
        """Click the first visible link outside the references, not an attachment,
        whose address ``matches``; in this tab (and, with ``drop_download``,
        without the anchor's download hint). False without one."""
        try:
            links = page.evaluate(self._LINKS_JS)
        except Exception as exc:
            if not _is_browser_error(exc):
                raise
            links = []
        for link in links if isinstance(links, list) else []:
            try:
                href = urljoin(str(getattr(page, "url", "") or ""), str(link.get("href") or ""))
                label = str(link.get("label") or "").lower()
                if (not link.get("visible") or link.get("in_references") or self.article.pdf.is_supplementary_url(href)
                        or any(word in label for word in ("supplement", "supporting", "disclosure", "icmje"))
                        or not matches(href)):
                    continue
                # Bind the observed address, not its old position: dynamic pages
                # may insert/reorder anchors between discovery and clicking.
                raw_href = str(link.get("href") or "")
                escaped = "".join(f"\\{ord(char):x} " if char in '\\"\n\r\f\0' else char
                                  for char in raw_href)
                control = None
                for candidate in page.locator(f'a[href="{escaped}"]').all():
                    if not candidate.is_visible(timeout=1_500) or candidate.evaluate(_IN_REFERENCES_JS):
                        continue
                    current_label = str(candidate.evaluate(
                        "el => [el.innerText, el.getAttribute('title'), el.getAttribute('aria-label')].join(' ')"
                    ) or "").lower()
                    if any(word in current_label for word in ("supplement", "supporting", "disclosure", "icmje")):
                        continue
                    control = candidate
                    break
                if control is None:
                    continue
                control.evaluate("el => el.setAttribute('target', '_self')")
                if drop_download:
                    # A download hint makes Chrome write a UUID file even when the
                    # capture took the body (Springer, ACS).
                    control.evaluate("el => el.removeAttribute('download')")
                if not self.webpage.controls.click_control(page, control, result, f"pdf link: {detail}"):
                    continue  # nothing was clicked (script_click_failed)
                self.article.events.event(result, "pdf_button_clicked", detail)
                return True
            except Exception as exc:
                if not _is_browser_error(exc):
                    raise
                self.article.events.event(result, "pdf_button_error", f"{type(exc).__name__}: {str(exc).splitlines()[0][:160] if str(exc) else ''}")
        return False

    def click_pdf_entry(self, page: Any, result: DownloadResult, *, doi: str = "",
                         bound: frozenset[str] | None = None) -> bool:
        opened = self.adapter.open_pdf_entry(page, result)
        if opened is not None:
            return opened
        # The citation PDF bound to this DOI (ACS, JAMA, Silverchair), or this
        # capture's links naming the article (``bound``): its own control, clicked
        # so that the site's access check runs (JAMA js-pdfaccess).
        cited = frozenset(bound or self.article.pdf.bound_pdf_urls(page, doi) or self.article.pdf.metadata_pdf_urls(page, doi))
        if cited:
            return self._click_article_link(page, result, lambda href: href.split("?", 1)[0].split("#", 1)[0] in cited,
                                            "current-doi-metadata-pdf", drop_download=True)
        if self.article.pdf.uses_article_pdf_validation():
            bound = self.article.pdf.bound_pdf_urls(page, doi)
            article_options = {"article_pdf_urls": frozenset(bound)} if bound is not None else {}
            # Do not let generic first-PDF selectors click an attachment.
            # The normal candidate loop still supplies canonical DOI endpoints.
            return bool(doi) and self._click_article_link(
                page, result, lambda href: self.article.pdf.article_pdf_url_matches(href, doi, **article_options),
                "current-doi-article-pdf", drop_download=self.adapter.keeps_pdf_out_of_downloads)
        if self.webpage.access.access_gate_visible(page):
            self.article.events.event(result, "pdf_entry_gated", "get access / access through institution shown")
            return False
        # A link naming this article that serves a PDF (access_rules' D rule,
        # ``ArticlePdf.article_pdf_link``) comes before any control that merely says "PDF".
        keys = self.article.identity.article_keys(str(getattr(page, "url", "") or ""), doi)
        if doi and self._click_article_link(
                page, result, lambda href: self.article.pdf.article_pdf_link(href, keys, str(getattr(page, "url", "") or "")),
                "current-doi-pdf-link", drop_download=self.adapter.keeps_pdf_out_of_downloads):
            return True
        # A title or label naming PDF only on a control: Bioethics Open Research's "XML & PDF
        # downloads (all versions)" is the title of a counter in a list, clicked as the PDF (2026-11-24).
        selectors = (
            "a.xpl-btn-pdf",
            ".xpl-btn-pdf",
            "a.stats-document-lh-action-downloadPdf_3",
            "a[title*='PDF'], button[title*='PDF'], [role='button'][title*='PDF']",
            "a[aria-label*='PDF'], button[aria-label*='PDF'], [role='button'][aria-label*='PDF']",
            "button:has-text('PDF')",
            "a:has-text('PDF')",
        )
        for selector in selectors:
            try:
                # The first match can be a reference's "Full Text (PDF)" link.
                control = next((c for c in page.locator(selector).all()[:20]
                                if c.is_visible() and not c.evaluate(_IN_REFERENCES_JS, timeout=2_000)), None)
                if control is None:
                    continue
                text = ""
                href = ""
                try:
                    text = control.inner_text(timeout=1_000)
                except Exception as exc:
                    if not _is_browser_error(exc):
                        raise
                try:
                    href = control.get_attribute("href", timeout=1_000) or ""
                except Exception as exc:
                    if not _is_browser_error(exc):
                        raise
                if (self.article.pdf.is_supplementary_url(href)
                        or re.search(r"\b(?:supplement(?:ary|al)?|supporting information|disclosure form)\b", text, re.I)):
                    continue
                detail = {"selector": selector, "text": text[:200], "href": href[:300]}
                # In the tab whose PDF responses are watched, as ScienceDirect's: a
                # target=_blank link's PDF in a tab of its own is lost (IJOR's
                # Squarespace "PDF" button, 2026-11-25).
                try:
                    control.evaluate(_SAME_TAB_JS, timeout=2_000)
                except Exception as exc:
                    if not _is_browser_error(exc):
                        raise
                if not self.webpage.controls.click_control(page, control, result, f"pdf control: {selector}"):
                    continue  # nothing was clicked (script_click_failed)
                self.article.events.event(result, "pdf_button_clicked", json.dumps(detail, ensure_ascii=False))
                return True
            except Exception as exc:
                if not _is_browser_error(exc):
                    raise
                # Kept, not dropped: three such 10 s click timeouts made Sage's silent
                # 30 s before its PDF (a toolbar copy outside the viewport, 2026-11-02).
                self.article.events.event(result, "pdf_button_error",
                                          f"{selector}: {type(exc).__name__}: {str(exc).splitlines()[0][:160] if str(exc) else ''}")
                continue

        try:
            clicked = page.evaluate(_FIRST_PDF_CONTROL_JS)
            if isinstance(clicked, (dict, str)) and clicked:
                self.article.events.event(result, "pdf_button_clicked", json.dumps(clicked, ensure_ascii=False))
                return True
        except Exception as exc:
            if not _is_browser_error(exc):
                raise
            self.article.events.event(result, "pdf_button_error", f"{type(exc).__name__}: {exc}")
        return False

    # A new document has finished loading in the tab since the PDF navigation
    # started (the marker set before it is gone): its content type, else "".
    _NAVIGATED_DOCUMENT_JS = ("() => !window.__paperSearchPdfNavigation && document.readyState === 'complete'"
                              " ? String(document.contentType || '') : ''")

    # How long a finished HTML page may still move on by script (a redirect page)
    # before the PDF address counts as failed; longer at an address that itself
    # looks like a PDF's (ScienceDirect's /pdfft page forwards to the PDF).
    HTML_LANDING_GRACE_SEC = 3

    HTML_LANDING_GRACE_AT_PDF_ADDRESS_SEC = 10

    def _landed_on_html(self, page: Any, landing: dict[str, Any]) -> str:
        """The PDF navigation has ended on an ordinary web page, no PDF and no
        verification, for its grace time: the page's URL; "" while it may still
        become the PDF. The Lancet's /action/showPdf and /pdfs/....pdf showed the
        article's own page to a personal account and each waited out 60 s
        (2026-11-02); JAMA's articlepdf redirects to the article the same way."""
        try:
            kind = page.evaluate(self._NAVIGATED_DOCUMENT_JS)
        except Exception as exc:
            if not _is_browser_error(exc):
                raise
            return ""  # the document is changing right now
        url = str(getattr(page, "url", "") or "")
        if (not isinstance(kind, str) or "html" not in kind.lower() or self.adapter.is_redirect_page(url)
                or self.webpage.kinds.challenge_shell(page)):
            landing.clear()
            return ""
        if landing.get("url") != url:
            landing.update(url=url, since=time.time())
            return ""
        grace = (self.HTML_LANDING_GRACE_AT_PDF_ADDRESS_SEC if self.article.pdf.is_pdf_candidate_url(url)
                 else self.HTML_LANDING_GRACE_SEC)
        return url if time.time() - landing["since"] >= grace else ""

    def capture_pdf_via_async_navigation(
        self,
        page: Any,
        pdf_url: str,
        result: DownloadResult,
        captured: dict[str, Any] | None = None,
    ) -> tuple[bytes | None, str]:
        try:
            page.evaluate("(url) => { window.__paperSearchPdfNavigation = true; window.location.href = url; }", pdf_url)
            self.article.events.event(result, "pdf_async_navigation", pdf_url)
        except Exception as exc:
            self.article.events.event(result, "pdf_async_navigation_error", f"{type(exc).__name__}: {exc}")
            return None, ""

        started = time.time()
        outcome = {"why": "its time ran out"}
        try:
            return self._follow_pdf_navigation(page, pdf_url, result, captured, started, outcome)
        finally:
            self.article.events.note_wait(result, f"PDF navigation {pdf_url[:160]}", started, outcome["why"])

    def _follow_pdf_navigation(self, page: Any, pdf_url: str, result: DownloadResult, captured: dict[str, Any] | None,
                               started: float, outcome: dict[str, str]) -> tuple[bytes | None, str]:
        timeout_sec = max(10, int(self.article.settings.pdf_timeout_ms / 1000))
        deadline = started + timeout_sec
        attempted: set[str] = set()
        wall_checked = time.time()
        landing: dict[str, Any] = {}
        while time.time() < deadline:
            page.wait_for_timeout(200)
            if captured and captured["bytes"]:
                outcome["why"] = "pdf"
                return captured["bytes"], str(captured["url"])
            if time.time() - wall_checked >= 2:
                # The Lancet's showPdf, with only a personal account, waited out its
                # 60 s on a page that was no PDF (2026-11-02).
                wall_checked = time.time()
                if self.pdf_step_hit_wall(page, result, captured):
                    outcome["why"] = "login or access wall"
                    return None, ""
                landed = self._landed_on_html(page, landing)
                if landed:
                    outcome["why"] = "html page"
                    self.article.events.event(result, "pdf_candidate_html", f"{landed[:200]} | {self.webpage.controls.title(page)[:80]} "
                                              f"after {time.time() - started:.0f} s")
                    if captured is not None:
                        captured["landed_html"] = landed
                    return None, ""
            self.webpage.kinds.raise_on_publisher_content_error(page)
            if self.webpage.kinds.is_challenge_page(page):
                # Human verification gets its own budget: the user's time must
                # not use up the PDF step, and once the check clears the PDF
                # gets its full time again.
                challenge_deadline = time.time() + max(self.waits.deadlines.page_wait_sec, timeout_sec)
                # The PDF's answer can arrive while the tab still shows the check.
                arrived = (lambda: bool(captured.get("bytes"))) if captured is not None else None
                if not self.waits.verification.wait_for_challenge_with_deadline(page, result, challenge_deadline, until=arrived):
                    return None, str(getattr(page, "url", "") or "")
                deadline = time.time() + timeout_sec
                attempted.clear()
                continue
            # Firefox can leave the native PDF.js shell visible while
            # the document is already available (or while its loading task is
            # idle).  Read that document in the viewer's own realm before
            # falling back to a second HTTP request, which may lose the
            # authenticated browser session or signed URL.
            viewer_body = self.webpage.pdf_viewer.capture_loaded_pdf_viewer(page, pdf_url)
            if viewer_body:
                return viewer_body, pdf_url
            for candidate_url in self.pdf_fetcher.page_state_pdf_urls(page):
                if candidate_url in attempted:
                    continue
                attempted.add(candidate_url)
                if not self.article.pdf.is_pdf_candidate_url(candidate_url) or self.article.pdf.is_supplementary_url(candidate_url):
                    continue
                self.article.events.event(result, "pdf_state_candidate", candidate_url)
                body, final_url, _block_reason = self.pdf_fetcher.fetch_pdf_url_with_browser_state(candidate_url, page)
                if body:
                    return body, final_url
            page.wait_for_timeout(2 * POLL_MS)
        return None, ""
