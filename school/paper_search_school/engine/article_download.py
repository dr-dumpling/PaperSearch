"""One article's download in the publisher's browser, step by step (``PublisherBatchDownloader.fetch_one`` runs it):
the article opened and its access read, the PDF tried, the school's login when the page asks for it (or when the PDF
did not come), the PDF again, and how it ended — the PDF saved, or the reason, with the article's diagnostic.

Its steps, in the order they run: ``begin`` (the item's record and what it shows), ``run`` (the steps, and every way
they can end early: the user's decisions, a publisher's error, the browser), ``open_and_capture`` (first
``_prepare_article``: the article opened and the login done when the page asks for one, or why not, ``_login_failed``),
``after_pdf_missed`` (why no PDF, and whether the school's login can change that), ``login_then_pdf``,
``end_without_pdf``, ``_save_captured_pdf`` (the PDF checked to be this article's and saved with its record), and
``end`` (what every article does last); with --fulltext, the article page read again after a school's login
(``_fulltext_after_login_only``, ``_fulltext_after_pdf_login``). The components it works with are the downloader's
(``d``); a site's driver opens its article its own way in the downloader's ``_ensure_login`` (CNKI's, by a search).
"""

from __future__ import annotations

import json
import time
import traceback
from pathlib import Path
from typing import Any

from ..diagnostics.download_diagnostics import serialize_download_result
from ..extractors import pdf_extractor
from ..ui import progress_reporter
from ..browser import watchdog
from ..settings.entitlements import UserMarkedNoEntitlement, UserSkippedArticle, UserStoppedBatch
from .batch_common import (ArticleNotYetPublished, DownloadResult, PaperRecord, PublisherAccessBlocked, PublisherContentError,
                           PdfFoundWhileWaiting, PublisherPlatformUnsupported, PublisherServerError, UserProvidedPdf, _block_state,
                           _is_network_failure, browser_closed, browser_gone, page_operation, safe_name, settle)
from .login.login_flow import GENERIC_ENTRY_MISSING, NO_INSTITUTION_ENTRY

# Why a school login that ended without the article ended, set by the login itself: kept as the
# article's reason, not "PDF not captured". DBpia's institution search had no entry for the school
# (institution_federation_unavailable, its wait ended so), and the article was reported as 原因不明 ·
# 没取到 PDF (Windows 2026-11-24).
_LOGIN_ENDINGS = frozenset({GENERIC_ENTRY_MISSING, NO_INSTITUTION_ENTRY, "institution_federation_unavailable",
                            "publisher_institution_entry_missing", "idp_no_return_to_publisher"})
# An article open to all that its site gives as a web page only (``PdfStep.page_offers_no_pdf``).
PDF_NOT_OFFERED = "pdf_not_offered"


def _verification_states() -> frozenset[str]:
    """Events of a verification left unpassed in an article (waits/verification.py)."""
    return frozenset({"challenge_unresolved", "challenge_or_viewer_timeout"})


class ItemDownload:
    """One article's download (see the module), built by ``fetch_one`` with the downloader ``d``, the article's tab,
    its record and the run's folder."""

    def __init__(self, downloader: Any, page: Any, record: PaperRecord, run_dir: Path):
        self.d = downloader
        self.page = page
        self.record = record
        self.run_dir = run_dir

    @property
    def waits(self) -> Any:
        """The downloader's waits, which bound the article step (``page_operation``)."""
        return self.d.waits

    def begin(self) -> DownloadResult:
        """The article's result, the downloader's record of it, and what the window and the run log show of it."""
        d, page, record, run_dir = self.d, self.page, self.record, self.run_dir
        result = DownloadResult(
            doi=record.doi,
            status="failed",
            state="started",
            article_url=d._article_url(record.doi),
        )
        self.result = result
        d.article.start_paper(result, started=time.time(), record_title=record.title)
        d._track_article_for_adapter(page, record.doi)

        d.article.events.phase(result, "open")
        # A visit for the page alone is the Markdown's from the start: the orchestrator keeps it as
        # fulltext and login_only (the article's access, no PDF), never "only" (Windows, 2026-11-16:
        # every such visit showed "PDF" and the PDF steps).
        page_alone = bool(d.article.settings.config.get("fulltext") and d.article.settings.config.get("login_only"))
        progress_reporter.update(part="markdown" if page_alone else "main",
                                 supplements_saved=0, supplements_total=None, page_reading=False,
                                 title=record.title or "")
        d.article.paper.run_dir = run_dir
        watchdog.on_slow_call = lambda name, seconds, ended, where: d.article.events.event(
            result, "wait", f"browser call {name}: {seconds:.0f} s, ended: {ended} ({where})")
        start = d.browser_session.browser_start
        if start:
            # Recorded with the item the browser was started for, once.
            d.browser_session.browser_start = None
            result.browser_start = dict(start)
            d.article.events.event(result, "browser_start", d.browser_session.browser_start_line(start))
        return result

    def run(self) -> DownloadResult:
        """The steps, and how each early ending is recorded."""
        d, page, record, result, run_dir = self.d, self.page, self.record, self.result, self.run_dir
        try:
            return self.open_and_capture()
        except UserProvidedPdf as provided:
            watchdog.clear_interrupt()
            d.article.events.event(result, "pdf_found_while_waiting" if isinstance(provided, PdfFoundWhileWaiting)
                                   else "pdf_from_user_report", provided.url)
            return self._save_captured_pdf(page, record, result, run_dir, provided.body, provided.url)
        except UserStoppedBatch as decision:
            watchdog.clear_interrupt()
            result.reason = result.state = "batch_stopped"
            d.article.events.event(result, "batch_stopped", str(decision))
            d.webpage.access.write_diagnostic(page, result, run_dir)
            return result
        except UserSkippedArticle as decision:
            watchdog.clear_interrupt()
            result.reason = result.state = "user_skipped"
            d.article.events.event(result, "user_skipped", str(decision))
            d.webpage.access.write_diagnostic(page, result, run_dir)
            return result
        except UserMarkedNoEntitlement as decision:
            watchdog.clear_interrupt()
            result.reason = result.state = "user_marked_no_entitlement"
            d.article.events.event(result, "user_marked_no_entitlement", str(decision))
            d.webpage.access.write_diagnostic(page, result, run_dir)
            return result
        except PublisherAccessBlocked as blocked:
            # What the site showed, and its page (BMJ, 2026-12-11: ended in 0.6 s with nothing said).
            result.reason = result.state = "publisher_access_blocked"
            d.article.events.event(result, "publisher_access_blocked", str(blocked)[:300])
            d.webpage.access.snapshot(page, result, "publisher access blocked")
            d.webpage.access.write_diagnostic(page, result, run_dir)
            return result
        except ArticleNotYetPublished as page_url:
            result.reason = result.state = "article_not_yet_published"
            d.article.events.event(result, "article_not_yet_published", str(page_url))
            progress_reporter.update(phase="出版社尚未发布这篇论文的全文，当前路径已停止")
            d.webpage.access.write_diagnostic(page, result, run_dir)
            return result
        except PublisherPlatformUnsupported as platform:
            result.reason = result.state = "unsupported_platform"
            d.article.events.event(result, "unsupported_platform", str(platform))
            progress_reporter.update(phase=f"这篇文章只在 {platform} 平台提供，PaperSearch 还没有这个平台的规则，当前路径已停止")
            d.webpage.access.write_diagnostic(page, result, run_dir)
            return result
        except PublisherServerError as error:
            # The publisher's error page again after a wait (PLOS behind Google's front end, 2026-12-10): its fault for
            # now, which the batch tries again later; not the paper's content.
            result.reason = result.state = "publisher_temporarily_unavailable"
            d.article.events.event(result, "publisher_temporarily_unavailable", str(error))
            progress_reporter.update(phase="出版社内容服务错误，当前路径已停止")
            d.webpage.access.write_diagnostic(page, result, run_dir)
            return result
        except PublisherContentError as error:
            result.reason = "publisher_content_error"
            result.state = "publisher_content_error"
            d.article.events.event(result, "publisher_content_error", str(error))
            progress_reporter.update(phase="出版社内容服务错误，当前路径已停止")
            d.webpage.access.write_diagnostic(page, result, run_dir)
            return result
        except watchdog.BrowserUnresponsive as exc:
            # The page's time run out in a verification not passed, also in a call cancelled at it (wt43, BMJ): its own.
            if isinstance(exc, watchdog.BrowserOperationTimeout) and result.state == "challenge_or_viewer_timeout":
                result.reason = result.state
            else:
                result.reason = result.state = ("browser_operation_timeout" if isinstance(exc, watchdog.BrowserOperationTimeout)
                                                else "browser_unresponsive")
            d.article.events.event(result, result.state, str(exc))
            d.webpage.access.write_diagnostic(page, result, run_dir)
            return result
        except Exception as exc:
            return self._unexpected(exc)

    def _unexpected(self, exc: Exception) -> DownloadResult:
        """An error no step expected: the site's, the browser closed, or a program error, with where it happened."""
        d, page, result, run_dir = self.d, self.page, self.result, self.run_dir
        frames = traceback.extract_tb(exc.__traceback__)
        own = [f for f in frames if "paper_search_school" in f.filename]
        frames = (own or frames)[-4:]
        where = " <- ".join(f"{Path(f.filename).name}:{f.lineno} {f.name}" for f in reversed(frames))
        if _is_network_failure(exc):
            # The site did not answer: reported as the publisher's side.
            result.reason = result.state = "publisher_unreachable"
            d.article.events.event(result, "publisher_unreachable", f"{str(exc).splitlines()[0][:300]} | {where}")
            d.webpage.access.write_diagnostic(page, result, run_dir)
            return result
        if browser_closed(exc) or browser_gone(page):
            # The user closed the download browser, or it quit: said as such, not
            # as an unexplained error (Elsevier at the school's login page, 2026-11-09); whatever the error was when
            # the browser is no longer there (a KeyError from the driver, 2026-12-12): the batch downloads it again.
            result.reason = result.state = "browser_closed"
            d.article.events.event(result, "browser_closed", f"{type(exc).__name__}: {str(exc)[:200]} | {where}")
            d.webpage.access.write_diagnostic(page, result, run_dir)
            return result
        result.reason = f"{type(exc).__name__}: {exc}"
        result.state = "unexpected_error"
        # The diagnostic normalizes reason to "unexpected_error"; keep the
        # exception and where it happened as an event so it can be fixed.
        d.article.events.event(result, "unexpected_exception", f"{type(exc).__name__}: {str(exc)[:400]} | {where}")
        d.webpage.access.write_diagnostic(page, result, run_dir)
        return result

    def open_and_capture(self) -> DownloadResult:
        """The article opened and its access read, then the PDF (the school's login in between when it takes one)."""
        d, page, record, result, run_dir = self.d, self.page, self.record, self.result, self.run_dir
        d.waits.verification.wait_while_site_verifies(page, result, result.article_url)
        d.waits.navigation.warm_session(page, result)
        preparation = self._prepare_article(page, result, run_dir)
        if preparation is not None:
            return preparation
        # --fulltext: the article page as it is now, before the PDF step moves it (also
        # for a visit for the page alone, which ends with the access below).
        d.fulltext_reader.remember_fulltext_page(page, record.doi, result)
        if d.article.settings.config.get("login_only"):
            return self._access_only()
        d.webpage.access.snapshot(page, result, "article access checked")
        result.page_kind = self._page_types(page)
        # Whether this capture comes after the school's login, and its first attempt.
        signed_in, attempts_from = d.article.places.school_login_done(), len(result.pdf_attempts)
        pdf_bytes, pdf_url, ip_block = d.pdf_step.capture_pdf(page, record.doi, result)
        if not pdf_bytes:
            ended = self.after_pdf_missed(ip_block, signed_in, attempts_from)
            if isinstance(ended, DownloadResult):
                return ended
            pdf_bytes, pdf_url = ended

        if not pdf_bytes:
            result.reason = "pdf_not_captured"
            result.state = "pdf_not_captured"
            result.final_url = page.url
            result.title = d.webpage.controls.title(page)
            d.webpage.access.write_diagnostic(page, result, run_dir)
            return result

        self._fulltext_after_pdf_login(page, record.doi, result)
        return self._save_captured_pdf(page, record, result, run_dir, pdf_bytes, pdf_url)

    # The page's own types: JSON-LD @type (the page's and its main entity's), dc.type, citation_article_type,
    # prism.section, og:type. Nature's news items say "News", "Research Highlight", "Nature Video" (2026-12-12).
    _PAGE_TYPES_JS = """() => {
      const out = [];
      const add = (v) => { if (typeof v === 'string' && v.trim()) out.push(v.trim()); else if (Array.isArray(v)) v.forEach(add); };
      const walk = (o) => { if (!o || typeof o !== 'object') return; if (Array.isArray(o)) { o.forEach(walk); return; }
        add(o['@type']); walk(o['@graph']); walk(o.mainEntity); };
      for (const s of document.querySelectorAll('script[type="application/ld+json"]')) {
        try { walk(JSON.parse(s.textContent || '')); } catch (e) {}
      }
      for (const name of ['dc.type', 'DC.type', 'citation_article_type', 'prism.section', 'og:type']) {
        for (const m of document.querySelectorAll(`meta[name="${name}"], meta[property="${name}"]`)) add(m.content);
      }
      return [...new Set(out)].slice(0, 8).join('; ').slice(0, 200);
    }"""

    def _page_types(self, page: Any) -> str:
        """The article page's own types (``_PAGE_TYPES_JS``), "" when they cannot be read."""
        try:
            return " ".join(str(page.evaluate(self._PAGE_TYPES_JS) or "").split())[:200]
        except Exception as exc:
            if exc is watchdog.interrupted:
                raise  # the window's skip or stop
            return ""

    def _access_only(self) -> DownloadResult:
        d, page, record, result = self.d, self.page, self.record, self.result
        # The article's title in the window, as the PDF step shows it (a visit for the
        # page alone given no title showed only the DOI, 2026-11-16).
        d.article.identity.show_title(page)
        self._fulltext_after_login_only(page, record.doi, result)
        # `login` (cli): the school's login and the article's access, then stop; no PDF.
        result.signed_in = d.article.places.school_login_done()
        result.state = "access_ready"
        d.article.events.event(result, "login_only_done",
                               "signed in to the school" if result.signed_in else "access without the school's login")
        # A light record of a visit that went well: its events, the page's read among them with what the site's
        # preparation did (wintest46: a batch of the Markdown alone kept none, and the tables' report could not be
        # checked). A name of its own: a PDF's record of the same paper in this run stays.
        record_path = Path(self.run_dir) / f"{safe_name(record.doi)}_page-visit.json"
        record_path.write_text(json.dumps({**serialize_download_result(result, diagnostic=True), "browser": d.browser_session.browser},
                                          ensure_ascii=False, indent=2), encoding="utf-8")
        result.record_path = str(record_path)
        return result

    def _ended(self, reason: str) -> DownloadResult:
        """The article ends without its PDF: ``reason`` as its reason and state, the page it ended on, its diagnostic."""
        d, page, result = self.d, self.page, self.result
        result.reason = result.state = reason
        result.final_url = page.url
        result.title = d.webpage.controls.title(page)
        d.webpage.access.write_diagnostic(page, result, self.run_dir)
        return result

    def _page_type_without_pdf(self, when: str) -> DownloadResult | None:
        """The publisher's page type with no PDF for anyone (``PublisherAdapter.page_offers_no_pdf``: a site's
        video-and-text entries, review 2026-12-08), no school login giving one: ``PDF_NOT_OFFERED``; else None. Not
        asked of a page that asks for a sign-in or a subscription before the school's login (wintest35: such a page,
        signed out, drew no "Download PDF" and ended as 网站没有 PDF, no school tried)."""
        d, page, result = self.d, self.page, self.result
        missing = str(getattr(result, "_pdf_not_at_publisher", "") or "")
        if not missing and not d.adapter.page_offers_no_pdf(page):
            return None
        why = (f"the publisher's store has no file at the article's PDF address {missing[:160]}" if missing
               else "the publisher's page type has no PDF")
        d.article.events.event(result, PDF_NOT_OFFERED, f"{str(getattr(page, 'url', '') or '')[:160]} | "
                               f"{d.webpage.controls.title(page)[:80]} | {why}{when}")
        return self._ended(PDF_NOT_OFFERED)

    def after_pdf_missed(self, ip_block: str | None, signed_in: bool, attempts_from: int) -> DownloadResult | tuple[Any, Any]:
        """No PDF came: the reason when nothing can change it; else the school's login and the PDF again (its bytes
        and address when it came then), or the reason without a login."""
        d, page, result = self.d, self.page, self.result
        if result.reason and result.reason in d.adapter.failure_kinds:
            # The publisher's adapter said why there is no PDF to take (an article its site gives in another
            # format only, 2026-12-06): no school's login changes that.
            result.state = result.reason
            result.final_url = page.url
            result.title = d.webpage.controls.title(page)
            d.webpage.access.write_diagnostic(page, result, self.run_dir)
            return result
        if ip_block or result.reason == "institution_pdf_entitlement_missing":
            return self._ended("institution_pdf_entitlement_missing"
                               if (result.reason == "institution_pdf_entitlement_missing"
                                   or d.webpage.access.institution_pdf_entitlement_missing(page)) else _block_state(ip_block))
        wall = d.waits.verification.pdf_step_login_required(result) or d.webpage.access.looks_logged_out(page)
        # The publisher's store said its article PDF is not there: so for everyone, signed in or not.
        ended = None if wall and not getattr(result, "_pdf_not_at_publisher", "") else self._page_type_without_pdf("")
        if ended is not None:
            return ended
        # The PDF was tried first (nothing said either way, or only the
        # reader's access showed): the school's login, once, then the PDF again.
        # So too for a page taken as open to all whose PDF entry asked for access
        # (PNAS 2026-11-17: a Creative Commons line in the copyright notes, "GET
        # ACCESS" by the title, the PDF addresses 403 until the school's login), and
        # for one whose PDF was sent to the article's web page: open for its web page
        # only, or not at all (JAMA's citation_fulltext_world_readable, 10.1001/jama.2025.19316;
        # jacc.org's "This is an Open Access Article" by "GET ACCESS", 10.1016/j.jcmg.2025.09.021;
        # both ended as pdf_not_captured, no school tried, Windows 2026-11-23).
        taken_as_open = getattr(result, "_taken_as_open", False)
        sent_back = d.pdf_fetcher.pdf_sent_to_article(page, result, attempts_from) if taken_as_open else []
        gated = bool(taken_as_open and (sent_back or any(e["state"] == "pdf_entry_gated" for e in result.events)))
        retry = (not wall and (getattr(result, "_pdf_first", False) or gated) and not d.article.places.school_login_done())
        if wall or retry:
            return self.login_then_pdf(ip_block, wall, gated, sent_back)
        return self.end_without_pdf(ip_block, signed_in, attempts_from, taken_as_open)

    def login_then_pdf(self, ip_block: str | None, wall: bool, gated: bool, sent_back: list) -> DownloadResult | tuple[Any, Any]:
        """The school's login, once, and the PDF again: its bytes and address, or why it did not come."""
        d, page, record, result = self.d, self.page, self.record, self.result
        pdf_bytes, pdf_url = None, ""
        if wall:
            d.article.events.event(result, "auth_wall_after_pdf_attempt", d.webpage.access.decision_text(page))
        else:
            url = str(getattr(page, "url", "") or "")
            d.article.events.event(result, "open_access_pdf_gated" if gated and not getattr(result, "_pdf_first", False)
                                   else "access_unknown_pdf_failed",
                                   f"{url[:160]} | PDF sent to the article's web page: {str(sent_back[-1].get('url'))[:120]}"
                                   if sent_back else url)
            d.waits.navigation.reopen_article_page(page, result)
            result._pdf_retry_login = True
        logged_in = d.login.complete_login_from_current_page(page, result)
        attempts_from = len(result.pdf_attempts)
        if logged_in:
            result.final_url = page.url
            result.title = d.webpage.controls.title(page)
            result.state = "article_loaded_after_sso"
            pdf_bytes, pdf_url, cap_block = d.pdf_step.capture_pdf(page, record.doi, result)
            ip_block = ip_block or cap_block
            if not pdf_bytes and d.webpage.access.denied_after_login(page):
                # The institution login just completed and the publisher
                # still denies the PDF (Thieme's type=auth_denied): this
                # journal is not licensed.
                d.article.events.event(result, "pdf_denied_after_institution_login", str(page.url))
                d.webpage.access.snapshot(page, result, "not subscribed")
                result.reason = "institution_pdf_entitlement_missing"
        elif d.webpage.access.article_access_available(page):
            d.article.events.event(result, "login_completed_after_timeout", getattr(page, "url", ""))
            result.final_url = page.url
            result.title = d.webpage.controls.title(page)
            result.state = "article_loaded_after_sso"
            pdf_bytes, pdf_url, cap_block = d.pdf_step.capture_pdf(page, record.doi, result)
            ip_block = ip_block or cap_block
        else:
            self._note_wait_end(page, result)
            if getattr(result, "_sign_in_rejected", False) is True and result.reason in ("", "login_timeout", "sso_required"):
                # The saved password refused, no sign-in by hand after it: the account, as _login_failed says it
                # (wintest49: the login after a PDF that asked for it said 等你登录超时).
                result._pdf_retry_login = False
                return self._ended("login_credentials_rejected")
        result._pdf_retry_login = False
        if (not pdf_bytes and not ip_block and result.reason != "institution_pdf_entitlement_missing"
                and not d.pdf_fetcher.pdf_sent_to_article_after_login(page, result, attempts_from)
                and logged_in and len(result.pdf_attempts) == attempts_from):
            # Nothing was tried after the school's login, and the page still
            # denies, offers or abstracts the article: the school has no access
            # (Thieme's Thrombosis and Haemostasis, "Buy Article", 2026-11-02).
            evidence = d.webpage.access.no_access_after_login(page, result)
            if evidence:
                result.reason = "institution_pdf_entitlement_missing"
                d.article.events.event(result, "no_access_after_login", evidence[:300])
                d.webpage.access.snapshot(page, result, "not subscribed")
        # Explicit denial and blocked requests are terminal; an
        # ordinary login failure retains its existing reason.
        if ip_block or result.reason == "institution_pdf_entitlement_missing":
            return self._ended("institution_pdf_entitlement_missing"
                               if (result.reason == "institution_pdf_entitlement_missing"
                                   or d.webpage.access.institution_pdf_entitlement_missing(page)) else _block_state(ip_block))
        ended = (self._page_type_without_pdf(", signed in")
                 if not pdf_bytes and (logged_in or getattr(result, "_pdf_not_at_publisher", "")) else None)
        if ended is not None:
            return ended
        block_reason = self._block_reason_after_login(page, result)
        if not pdf_bytes and (block_reason or d.webpage.access.looks_logged_out(page)):
            return self._ended(block_reason or result.reason or "sso_required")
        if not pdf_bytes:
            # The login's own ending says why (_LOGIN_ENDINGS): a site whose page offered no
            # institution entry, a school the publisher's list lacks. A wait on the user that ran
            # out says where it ended, as for a login that did not complete (_login_failed: the
            # bridge's login_timeout or login_not_reached): DBpia's institution search found
            # nothing for a school, the wait stood a minute on it, then 没取到 PDF (2026-11-24).
            return self._ended(result.reason if result.reason in _LOGIN_ENDINGS
                               else "sso_required" if getattr(result, "login_wait_page", "")
                               else self._server_error_without_pdf() or "pdf_not_captured")
        return pdf_bytes, pdf_url

    def end_without_pdf(self, ip_block: str | None, signed_in: bool, attempts_from: int,
                        taken_as_open: bool) -> DownloadResult:
        """No PDF, and no school's login to try: the page's reason, else pdf_not_captured."""
        d, page, result = self.d, self.page, self.result
        if ip_block:
            return self._ended(_block_state(ip_block))
        block_reason = d.login.endings.login_block_reason(page)
        # The capture came after this item's school login, or none came in this item:
        # then the school's session on the page, from an earlier item, is what counts.
        if (not block_reason and (signed_in or not d.article.places.school_login_done())
                and d.pdf_fetcher.pdf_sent_to_article_after_login(page, result, attempts_from)):
            block_reason = "institution_pdf_entitlement_missing"
        if not block_reason:
            block_reason = self._server_error_without_pdf()
        if (not block_reason and taken_as_open and len(result.pdf_attempts) == attempts_from
                and d.pdf_step.page_offers_no_pdf(page)):
            # Open to all, nothing tried, and nothing on the page names a PDF.
            block_reason = PDF_NOT_OFFERED
            d.article.events.event(result, PDF_NOT_OFFERED, f"{str(getattr(page, 'url', '') or '')[:160]} | "
                                   f"{d.webpage.controls.title(page)[:80]} | nothing on the page names a PDF")
        return self._ended(block_reason or "pdf_not_captured")

    def _server_error_without_pdf(self) -> str:
        """``publisher_temporarily_unavailable`` when this paper's PDF requests that reached the publisher all had its
        server's error (5xx), or the page it ended on is its error page; "" otherwise. PLOS behind Google's front end
        (2026-12-10): "html page; 502 text/html 332 bytes" was said 原因不明 · 没取到 PDF."""
        d, page, result = self.d, self.page, self.result
        statuses = [str(attempt.get("status") or "") for attempt in result.pdf_attempts]
        statuses = [status for status in statuses if status.isdigit()]
        error = d.waits.navigation.server_error_text(page) or (
            f"the PDF's requests answered {', '.join(statuses)}" if statuses and all(s.startswith("5") for s in statuses) else "")
        if not error:
            return ""
        d.article.events.event(result, "publisher_temporarily_unavailable", error[:200])
        return "publisher_temporarily_unavailable"

    def end(self, user_watch: Any, owns_page: bool) -> None:
        """What every article does last, however it ended: the watchers stopped, the reports, the login kept."""
        d, page, record, result = self.d, self.page, self.record, self.result
        user_watch.set()
        watchdog.on_slow_call = None
        if isinstance(watchdog.interrupted, UserMarkedNoEntitlement) and result.ok:
            # The click came while the PDF was being saved.
            d.waits.user_requests.tell_user("点击时这一篇已经保存好了，没有跳过", result)
        watchdog.clear_interrupt()
        stopped = bool(watchdog.fired) or result.state in {
            "browser_unresponsive", "browser_operation_timeout", "user_skipped", "batch_stopped", "user_marked_no_entitlement"}
        if not stopped:
            d.waits.user_requests.capture_reported_issues(page, result, act=False)
        # A visit that stops at the article's access (`login`) took no PDF and went fine:
        # not "这条路没走通，正在换路" (Windows, 2026-11-16).
        if not result.ok and result.state != "access_ready":
            progress_reporter.report_stage("route_failed", current=record.doi)
        if not stopped:
            d.login.hold_after_run(page, result)
            # The school's login kept for the next paper (browser/backend.py): saved now, not
            # only when the browser closes, and its IdP cookies made to go with a publisher's
            # SAML POST, which otherwise asked for the password again (user, 2026-11-19).
            keep_login = getattr(getattr(page, "context", None), "paper_search_keep_login", None)
            if callable(keep_login):
                keep_login(d.article.places.login_hosts_reached)
        if owns_page:
            try:
                page.close()
            except Exception:
                pass

    @staticmethod
    def _verification_left_unpassed(result: DownloadResult) -> bool:
        """Whether a verification in this article was left unpassed: a wait that ended on it."""
        return any(event.get("state") in _verification_states() for event in result.events)

    def _block_reason_after_login(self, page: Any, result: DownloadResult) -> str:
        """Why the page the login ended on blocks (``LoginEndings.login_block_reason``), unless the login ended for a reason of
        its own (_LOGIN_ENDINGS: the school not in the publisher's list) and every verification on the way passed:
        then a verification's words on that page (the site's protection named in a footer) are not why. ASME's
        institution-login page, CARSI's 24 schools without the school's, was reported as a verification not
        passed, and the batch never tried the other schools (Windows, 2026-12-08)."""
        block_reason = self.d.login.endings.login_block_reason(page)
        if (block_reason == "challenge_or_viewer_timeout" and result.reason in _LOGIN_ENDINGS
                and not self._verification_left_unpassed(result)):
            return ""
        return block_reason

    @page_operation
    def _prepare_article(self, page: Any, result: DownloadResult, run_dir: Path) -> DownloadResult | None:
        """Reach the first PDF attempt within one shared page budget."""
        self.d.article.events.event(result, "article_open", result.article_url)
        if not self.d._ensure_login(page, result):
            if self.d.webpage.access.article_access_available(page):
                self.d.article.events.event(result, "login_completed_after_timeout", getattr(page, "url", ""))
            else:
                return self._login_failed(page, result, run_dir)

        self.d.waits.navigation.return_from_other_article(page, result)
        settle(page, 2_000)
        if not (getattr(result, "_open_access_current", False)
                or self.d.webpage.access.pdf_first_unless_signed_out(page, result)):
            self.d.article.events.event(result, "auth_wall_after_article_load", self.d.webpage.access.decision_text(page))
            # This item has been through the school's login and the article still
            # denies it, shows only its abstract or offers it: the school has no
            # access, and a second login would only wait out the user's time
            # (JAMA Oncology back from the store page, 2026-11-02).
            evidence = self.d.webpage.access.no_access_after_login(page, result)
            if evidence:
                result.reason = result.state = "institution_pdf_entitlement_missing"
                self.d.article.events.event(result, "no_access_after_login", evidence[:300])
                self.d.webpage.access.snapshot(page, result, "not subscribed")
                result.final_url = page.url
                result.title = self.d.webpage.controls.title(page)
                self.d.webpage.access.write_diagnostic(page, result, run_dir)
                return result
            if not self.d.login.complete_login_from_current_page(page, result):
                if self.d.webpage.access.article_access_available(page):
                    self.d.article.events.event(result, "login_completed_after_timeout", getattr(page, "url", ""))
                else:
                    return self._login_failed(page, result, run_dir)
            settle(page, 2_000)
            if not self.d.webpage.access.pdf_first_unless_signed_out(page, result):
                return self._login_failed(page, result, run_dir)

        self.d.waits.navigation.return_from_other_article(page, result)
        result.final_url = page.url
        result.title = self.d.webpage.controls.title(page)
        result.state = "article_loaded"
        self.d.article.events.event(result, "article_access_ready")
        self.d.login.hold_after_login(page, result)
        return None

    def _fulltext_after_login_only(self, page: Any, doi: str, result: DownloadResult) -> None:
        """A visit for the page alone whose page showed no full text before any school login
        (Wiley's page says nothing either way, so no login came first, 2026-11-14): the
        school's login from the article page, then the page again. Not for an article taken
        as open to all (its badge, licence or metadata, ``_taken_as_open``, read by the
        access check before this) whose page shows no paywall either: the school's login
        adds nothing to it, and the page is said to show no full text (an MDPI page went on
        to MDPI's own account login, 2026-11-18). A paywall on it contradicts that (PNAS's
        licence line, 2026-11-17)."""
        if not self.d.fulltext_reader.fulltext_hidden(result) or self.d.article.places.school_login_done():
            return
        open_to_all = getattr(result, "_taken_as_open", "")
        if open_to_all and not self.d.fulltext_reader.fulltext_denied(result):
            self.d.article.events.event(result, "open_access_no_login",
                                      f"the page showed no full text; open to all ({str(open_to_all)[:160]}): no school login")
            return
        self.d.article.events.event(result, "fulltext_login", "the page showed no full text before the school's login")
        if self.d.login.complete_login_from_current_page(page, result):
            settle(page, 2_000)
            self.d.fulltext_reader.remember_fulltext_page(page, doi, result)

    def _fulltext_after_pdf_login(self, page: Any, doi: str, result: DownloadResult) -> None:
        """Read before the school's login, the page showed no full text; the login came for
        the PDF: the article page again, in a tab of its own (the PDF's page stays)."""
        if not self.d.fulltext_reader.fulltext_hidden(result) or not self.d.article.places.school_login_done():
            return
        self.d.fulltext_reader.remember_fulltext_page(page, doi, result, target=str(result.final_url or self.d._article_url(doi)))

    def _login_failed(self, page: Any, result: DownloadResult, run_dir: Path) -> DownloadResult:
        """The login did not complete: name the reason, and for a wait that ran
        out, where it ended (a timeout on the school's login page is the user's
        step; elsewhere the program did not reach the login, ADR 0012)."""
        result.reason = self._block_reason_after_login(page, result) or result.reason or "sso_required"
        if result.reason in ("login_timeout", "sso_required") and getattr(result, "_sign_in_rejected", False):
            result.reason = "login_credentials_rejected"  # the saved password refused, and no sign-in by hand after it
        result.state = result.reason
        if result.reason in ("login_timeout", "sso_required"):
            self._note_wait_end(page, result)
        self.d.webpage.access.write_diagnostic(page, result, run_dir)
        return result

    def _note_wait_end(self, page: Any, result: DownloadResult) -> None:
        """A wait on the user that ran out: where it ended (``login_wait_page``). Also after the login a failed PDF
        asked for (Thieme's wait ended on its school list page, JAMA's on the school's login page, and neither said
        where: both counted as the user's, Windows 2026-11-22)."""
        if result.reason == "login_timeout" or getattr(result, "_user_wait_expired", False):
            result.login_wait_page = self.d.webpage.kinds.login_wait_page(page)
            self.d.article.events.event(result, "login_wait_ended", result.login_wait_page)

    def _save_captured_pdf(self, page: Any, record: PaperRecord, result: DownloadResult, run_dir: Path,
                           pdf_bytes: bytes, pdf_url: str) -> DownloadResult:
        """Check that a captured PDF is this article's and save it with its record."""
        pdf_dir = run_dir / "pdfs"
        if not pdf_bytes.startswith(b"%PDF-") or self.d.article.pdf.is_supplementary_url(pdf_url):
            result.reason = result.state = "pdf_not_captured"
            self.d.article.events.event(result, self.d.adapter.pdf_rejected_event, "non_article_or_invalid_pdf")
            return result
        from .article.pdf_identity_check import names_other_article

        # With the title the capture judged by: a PDF it accepted by its exact title is
        # not refused here for citing another DOI (review, 2026-11-02).
        other_dois = names_other_article(pdf_bytes, record.doi, record.title or self.d.article.identity.identity_title())
        if other_dois:
            # Page 1 labels another article (e.g. a stale viewer tab): never save it.
            result.reason = result.state = "pdf_wrong_article"
            self.d.article.events.event(result, "pdf_wrong_article", f"{pdf_url} names {', '.join(other_dois)[:200]}")
            result.final_url = page.url
            result.title = self.d.webpage.controls.title(page)
            self.d.webpage.access.write_diagnostic(page, result, run_dir)
            return result
        pdf_dir.mkdir(parents=True, exist_ok=True)
        pdf_path = pdf_dir / f"{safe_name(record.doi)}.pdf"
        pdf_path.write_bytes(pdf_bytes)
        self.d.article.events.event(result, "pdf_saved")
        text = pdf_extractor.extract_from_bytes(pdf_bytes)
        result.status = "success"
        result.reason = ""
        result.state = "pdf_response_captured"
        result.pdf_url = pdf_url
        result.pdf_path = str(pdf_path)
        result.size_bytes = len(pdf_bytes)
        result.text_length = len(text or "")
        result.verified_match = self.d.article.identity.text_matches_record(
            text, record, fallback_title=self.d.article.identity.identity_title() or result.title)
        if result.verified_match and str(self.d.article.settings.config.get("supplements") or "") != "with":
            self.d.webpage.access.drop_snapshot_pictures(result)
        self.d.browser_session.save_publisher_session(page, result)
        if not any(e["state"] == "pdf_saved_unconfirmed" for e in result.events):
            from ..browser.preview import discard_frames
            discard_frames(getattr(page, "context", None))
        result.record_path = str(run_dir / f"{safe_name(record.doi)}.json")
        self.d.article.events.close_phase(result)
        packet = serialize_download_result(result, full_text=text, artifact_name=pdf_path.name, diagnostic=True)
        packet["browser"] = self.d.browser_session.browser
        (run_dir / f"{safe_name(record.doi)}.json").write_text(
            json.dumps(packet, ensure_ascii=False, indent=2), encoding="utf-8")
        return result
