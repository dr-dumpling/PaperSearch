"""CNKI (中国知网): its search, and the download of an article it names (``cnki:<export id>``).

Both run in the download browser on CNKI's own pages (adapters/cnki/pages.py), with the publisher driver's
waits, verification hand-over and records: CNKI is one more publisher there (builtin/cnki.json,
adapters/cnki/). This module adds what a DOI-led download has no need of:

- CNKI's home page first, once per process (``www.cnki.net``). A network CNKI takes for one abroad (a
  proxy's global mode, or a reader abroad) is sent to its overseas site ``oversea.cnki.net``, which is not
  used: the schools' sign-in servers do not serve CNKI's overseas service (2026-12-06), so the run stops
  there (``OVERSEAS``) and asks for a mainland China network;
- the search itself, one request after another, at least ``SEARCH_GAP_SEC`` apart plus a little at random,
  each results page's records from CNKI's export API;
- an article's page from a search made just before: CNKI sends an article address that does not come
  from a search a moment earlier to its "安全验证" page (2026-12-06). Only an article with a DOI opens by
  its fixed link ``link.cnki.net/doi/<DOI>``;
- CNKI's own verification pages and Tencent's box over its search page, waited on as any other
  verification; a second within ``REPEAT_WINDOW_SEC`` ends the run (CNKI blocks a school's whole
  network for bulk downloading).
"""
from __future__ import annotations

import random
import time
from pathlib import Path
from typing import Any
from urllib.parse import quote

from .adapters.cnki import pages
from .engine.batch import DownloadResult, PublisherBatchDownloader
from .engine.batch_common import _is_browser_error, open_page, settle
from .engine.waits.navigation import Navigation
from .engine.waits.verification import VerificationWaits
from .ui import progress_reporter
from .utils.log import get_logger

log = get_logger()

SEARCH_GAP_SEC = 3.0
SEARCH_JITTER_SEC = 2.0
EXPORT_GAP_MS = 400
MAX_PAGES = 5
RESULTS_WAIT_SEC = 40
REPEAT_WINDOW_SEC = 600
#: A second verification within REPEAT_WINDOW_SEC of the first ends the run.
VERIFICATION_REPEATED = "cnki_verification_repeated"
NOT_FOUND = "cnki_article_not_found"
#: The results page had no tab of the kind of literature asked for.
KIND_MISSING = "cnki_kind_missing"
#: CNKI sent this network to its overseas site.
OVERSEAS = "cnki_overseas_site"
#: The 专业检索 page had no 出版年度 boxes for the years asked for.
DATE_BOXES_MISSING = "cnki_date_boxes_missing"
# How long the 出版年度 boxes are waited for on the 专业检索 page.
DATE_BOXES_WAIT_MS = 6_000
#: A combined search's conditions, years or degree it cannot take (pages.expert_expression).
BAD_CONDITIONS = "cnki_bad_conditions"

# The site this process's browser reaches (``cn`` or ``oversea``), learnt from the home page.
_site = ""
# When CNKI last asked for a verification in this process (``_note_verification``).
_verifications: list[float] = []



def is_cnki_id(identifier: str) -> bool:
    return bool(pages.export_id_of(identifier))


class CnkiVerificationWaits(VerificationWaits):
    """The waits' verification part on CNKI (``d.waits.verification``; ``CnkiDownloader.verification_waits_class``):
    the shared wait, after counting the verification once an article."""

    def wait_for_challenge(self, page: Any, result: DownloadResult, **options: Any) -> bool:
        """The shared wait, after counting the verification, once an article: a second one within
        REPEAT_WINDOW_SEC ends the run instead (``VERIFICATION_REPEATED``)."""
        if not getattr(result, "_cnki_verification_counted", False) and self.webpage.kinds.is_challenge_page(page):
            result._cnki_verification_counted = True
            now = time.time()
            recent = [at for at in _verifications if now - at < REPEAT_WINDOW_SEC]
            _verifications[:] = [*recent, now]
            if recent:
                result.reason = result.state = VERIFICATION_REPEATED
                self.article.events.event(result, VERIFICATION_REPEATED,
                                          f"second verification in {now - recent[-1]:.0f} s: {str(page.url)[:160]}")
                self.webpage.access.snapshot(page, result, "CNKI verification again")
                return False
        return super().wait_for_challenge(page, result, **options)


class CnkiNavigation(Navigation):
    """The waits' navigation part on CNKI (``d.waits.navigation``; ``CnkiDownloader.navigation_class``): its warm-up
    opens CNKI's home page, which tells the site this network gets."""

    def warm_session(self, page: Any, result: DownloadResult) -> None:
        """CNKI's home page once per process (the shared warm-up, at www.cnki.net): the site it leads to
        is the one this network gets."""
        global _site
        if not self.article.settings.config.get("browser_session_warmup", True) and _site:
            return
        from .browser.challenge import warmup as session_warmup

        outcome = session_warmup.warm(page, pages.HOME)
        if outcome != "skipped":
            self.article.events.event(result, "session_warmup", f"{pages.HOME}: {outcome}")
            _site = pages.site_of(str(getattr(page, "url", "") or "")) or _site
            self.webpage.controls.close_advertisement_overlay(page, result)


class CnkiDownloader(PublisherBatchDownloader):
    """The publisher driver on CNKI, with its search (``search``) and its way to an article (``_ensure_login``)."""

    verification_waits_class = CnkiVerificationWaits
    navigation_class = CnkiNavigation
    # The time of this downloader's last request to CNKI (``_gap``).
    __slots__ = ("_last_request",)

    def __init__(self, config: dict | None = None, *, profile: Any = None, **options: Any) -> None:
        from .publishers.profiles import get_publisher_profile

        super().__init__(config, profile=profile or get_publisher_profile("cnki"), **options)
        self._last_request = 0.0

    # --- The site, its home page and the spacing of requests -----------------------------------

    def site(self, page: Any, result: DownloadResult) -> str:
        """``cn`` or ``oversea``: from the home page, opened once when this process has not seen it."""
        global _site
        if not _site:
            self._gap()
            open_page(page, pages.HOME, timeout_ms=60_000)
            settle(page, 3_000)
            _site = pages.site_of(str(page.url)) or "cn"
            self.article.events.event(result, "cnki_site", f"{_site}: {str(page.url)[:120]}")
        return _site

    def _in_china(self, page: Any, result: DownloadResult) -> bool:
        """The site is CNKI's in mainland China; else the run stops (``OVERSEAS``)."""
        if self.site(page, result) != "oversea":
            return True
        result.reason = result.state = OVERSEAS
        self.article.events.event(result, OVERSEAS, f"www.cnki.net led to {str(getattr(page, 'url', '') or '')[:120]}")
        return False

    def _gap(self) -> None:
        """At least SEARCH_GAP_SEC since this downloader's last request to CNKI, plus a little at random."""
        wait = self._last_request + SEARCH_GAP_SEC + random.uniform(0, SEARCH_JITTER_SEC) - time.monotonic()
        if wait > 0:
            time.sleep(wait)
        self._last_request = time.monotonic()

    # --- An article named by its export id --------------------------------------------------------

    def _article_url(self, doi: str) -> str:
        given = self._article_urls.get(doi.strip().lower())
        if given or not is_cnki_id(doi):
            return super()._article_url(doi)
        return pages.HOME  # found by a search when the article opens (_ensure_login)

    def _ensure_login(self, page: Any, result: DownloadResult) -> bool:
        """An article named ``cnki:<export id>``: its page from a search for its title just before (or, with
        a DOI, its fixed link), then the shared steps from that page."""
        export_id = pages.export_id_of(result.doi)
        if export_id:
            if not self._in_china(page, result):
                return False
            doi = str(self.article.settings.config.get("cnki_doi") or "").strip()
            if doi:
                url = "https://link.cnki.net/doi/" + quote(doi, safe="/")
            else:
                url = self._locate(page, result, export_id, str(self.article.paper.record_title or ""), doi)
                if url is None:
                    return False
            result.article_url = url
            self._article_urls[result.doi.strip().lower()] = url
            self._gap()
        return super()._ensure_login(page, result)

    def _locate(self, page: Any, result: DownloadResult, export_id: str, title: str, doi: str) -> str | None:
        """The page address of the article ``export_id`` from a search for its title (its DOI when given),
        or None (``NOT_FOUND``, a verification not passed)."""
        found = self.search(page, result, pages.title_words(title) if title else doi, field="TI" if title else "DOI",
                            pages_wanted=1, records=False)
        if found is None:
            return None
        rows = found.get("rows") or []
        match = next((r for r in rows if r.get("exportId") == export_id), None)
        if match is None and title:
            key = pages.title_key(title)
            match = next((r for r in rows if pages.title_key(str(r.get("title") or "")) == key), None)
        if match is None or not match.get("href"):
            result.reason = result.state = NOT_FOUND
            self.article.events.event(result, NOT_FOUND, f"{len(rows)} rows for {(doi or title)[:80]!r}; none is {export_id[:24]}…")
            return None
        self.article.events.event(result, "cnki_article_found", f"row {rows.index(match) + 1} of {len(rows)}")
        return str(match["href"])

    # --- The search -------------------------------------------------------------------------------

    def search(self, page: Any, result: DownloadResult, query: str, *, field: str = "SU", pages_wanted: int = 1,
               records: bool = True, kind: str = "all", expression: str = "", years: tuple[int, int] = (0, 0),
               degree: str = "", report_pages: bool = False) -> dict[str, Any] | None:
        """CNKI's search for ``query`` in ``field`` (pages.FIELDS), or for an ``expression`` (pages.expert_expression) on
        its 专业检索 page, ``years`` (from, to; 0 = open) in its 出版年度 boxes; ``pages_wanted`` results pages of 20:
        their rows and, with ``records``, each row's record from the export API. ``kind`` (pages.KINDS) keeps to one kind
        of literature, ``degree`` (pages.DEGREES) to the thesis tab's 博士 or 硕士, their tabs clicked as a reader does.
        None when the site is CNKI's overseas one (``OVERSEAS``), a verification was not passed or the results never
        came."""
        if not self._in_china(page, result):
            return None
        self._gap()
        shown = (self._search_on_expert_page(page, result, expression, years) if expression
                 else self._search_on_search_page(page, result, query, field))
        if not shown or not self._results_shown(page, result):
            return None
        if kind in pages.KINDS and not self._keep_to_kind(page, result, kind):
            return None
        if degree in pages.DEGREES and not self._keep_to_degree(page, result, degree):
            return None
        found: dict[str, Any] = {"site": "cn", "query": query, "field": field, "kind": kind if kind in pages.KINDS else "all",
                                 "rows": []}
        if expression:
            found.update(expression=expression, **({"years": list(years)} if any(years) else {}))
        if degree in pages.DEGREES:
            found["degree"] = degree
        last = max(1, min(int(pages_wanted), MAX_PAGES))
        for number in range(1, last + 1):
            if report_pages:
                progress_reporter.update(phase=f"知网检索第 {number}/{last} 页")
            data = page.evaluate(pages.ROWS_JS)
            found.setdefault("total", pages.total_of(data.get("total")))
            rows = [r for r in data.get("rows") or () if isinstance(r, dict)]
            if records and rows:
                self._gap()
                self._add_records(page, rows)
            found["rows"].extend(rows)
            if number >= pages_wanted or not self._next_page(page, result, str(data.get("page") or "")):
                break
        self.article.events.event(result, "cnki_search", f"{expression[:120] or found['field']} {query[:60]!r}: "
                                           f"{len(found['rows'])} of {found.get('total')}")
        return found

    def _open_form(self, page: Any, result: DownloadResult, url: str) -> bool:
        """A search page of CNKI's opened and its verification passed; after one, opened again clean: the page the
        verification returns to (``…&captchaId=…``) lacked the 专业检索 page's year boxes, and the search ended as
        cnki_date_boxes_missing right after the user passed the slider (WorkBuddy, 2026-12-12)."""
        open_page(page, url, timeout_ms=60_000)
        settle(page, 3_000)
        verified = self.webpage.kinds.is_challenge_page(page) is True
        if not self._passed_verification(page, result):
            return False
        if verified or "captchaid=" in str(page.url).lower():
            self.article.events.event(result, "cnki_form_reopened", f"after the verification: {str(page.url)[:120]}")
            open_page(page, url, timeout_ms=60_000)
            settle(page, 3_000)
            return self._passed_verification(page, result)
        return True

    def _date_boxes_shown(self, page: Any) -> bool:
        """The 出版年度 boxes there, waited for a few seconds (drawn after the expression box)."""
        try:
            page.locator(pages.DATE_BOXES[0]).first.wait_for(state="attached", timeout=DATE_BOXES_WAIT_MS)
            return True
        except Exception as exc:
            if not _is_browser_error(exc):
                raise
            return False

    def _search_on_search_page(self, page: Any, result: DownloadResult, query: str, field: str) -> bool:
        if not self._open_form(page, result, pages.SEARCH_PAGE):
            return False
        box = page.locator(pages.SEARCH_INPUT).first
        box.wait_for(state="visible", timeout=20_000)
        if field != "SU" and field in pages.FIELDS:
            self._choose_field(page, result, field)
        box.fill(query[:100])  # the box takes 100 characters
        page.wait_for_timeout(600)
        self.webpage.controls.click_control(page, page.locator(pages.SEARCH_BUTTON).first, result, "cnki-search")
        return True

    def _search_on_expert_page(self, page: Any, result: DownloadResult, expression: str, years: tuple[int, int]) -> bool:
        """The expression in the 专业检索 box, the years in its 出版年度 boxes, then its search button. False on a
        verification not passed, or (``DATE_BOXES_MISSING``) a page without its year boxes: years asked for are never
        left out unsaid."""
        # The year boxes waited for, and the page opened once more without them, before they are said missing.
        for attempt in (1, 2):
            if not self._open_form(page, result, pages.EXPERT_PAGE):
                return False
            box = page.locator(pages.EXPERT_INPUT).first
            box.wait_for(state="visible", timeout=20_000)
            box.fill(expression)
            if not any(years) or self._date_boxes_shown(page):
                break
            self.article.events.event(result, "cnki_date_boxes_waited", f"attempt {attempt}: {str(page.url)[:120]}")
        dates = (f"{years[0]}-01-01" if years[0] else "", f"{years[1]}-12-31" if years[1] else "")
        for selector, value in zip(pages.DATE_BOXES, dates):
            if value and page.evaluate(pages.DATE_SET_JS, [selector, value]) is not True:
                result.reason = result.state = DATE_BOXES_MISSING
                self.article.events.event(result, DATE_BOXES_MISSING, f"{selector} on {str(page.url)[:120]}")
                return False
        page.wait_for_timeout(600)
        self.webpage.controls.click_control(page, page.locator(pages.EXPERT_BUTTON).first, result, "cnki-expert-search")
        self.article.events.event(result, "cnki_expert", f"{expression[:300]}" + (f" | {dates[0] or '…'} to {dates[1] or '…'}" if any(years) else ""))
        return True

    def _keep_to_degree(self, page: Any, result: DownloadResult, degree: str) -> bool:
        """The thesis tab's 博士 or 硕士 tab (in its drop-down: pressed by script), then its rows waited for."""
        tab = page.locator(pages.DEGREE_TAB.format(classid=pages.DEGREES[degree])).first
        return self._narrow_results(page, result, tab, degree, lambda: tab.evaluate("el => el.click()"))

    def _keep_to_kind(self, page: Any, result: DownloadResult, kind: str) -> bool:
        """The results' tab of ``kind`` clicked, then its rows waited for (``_narrow_results``)."""
        tab = page.locator(pages.KIND_TAB.format(resource=pages.KINDS[kind])).first
        return self._narrow_results(page, result, tab, kind,
                                    lambda: self.webpage.controls.click_control(page, tab, result, f"cnki-{kind}"))

    def _narrow_results(self, page: Any, result: DownloadResult, tab: Any, kind: str, press: Any) -> bool:
        """A results' tab pressed (``press``), then its rows waited for: the total changes as the table refills (not when
        every result was of that kind). False (``KIND_MISSING``) without such a tab, or a verification not passed."""
        try:
            present = tab.count() > 0
            before = page.locator(pages.TOTAL).first.inner_text(timeout=2_000).strip() if present else ""
        except Exception as exc:
            if not _is_browser_error(exc):
                raise
            present, before = False, ""
        if not present:
            result.reason = result.state = KIND_MISSING
            self.article.events.event(result, KIND_MISSING, f"{kind}: no {pages.KINDS.get(kind) or pages.DEGREES.get(kind)} tab "
                                              f"on {str(page.url)[:120]}")
            return False
        self._gap()
        press()
        deadline = time.monotonic() + 15
        while time.monotonic() < deadline:
            page.wait_for_timeout(800)
            if self.webpage.kinds.is_challenge_page(page) and not self.waits.verification.wait_for_challenge(page, result):
                return False
            try:
                now = page.locator(pages.TOTAL).first.inner_text(timeout=1_000).strip()
            except Exception as exc:
                if not _is_browser_error(exc):
                    raise
                now = ""
            if now and now != before:
                break
        if not self._results_shown(page, result):
            return False
        self.article.events.event(result, "cnki_kind", f"{kind}: {pages.total_of(page.locator(pages.TOTAL).first.inner_text(timeout=2_000))}")
        return True

    def _choose_field(self, page: Any, result: DownloadResult, field: str) -> None:
        """The field set as its list's item sets it (``pages.FIELD_SET_JS``); recorded when the page has no such
        list (the search then goes on in the field the page shows)."""
        shown = page.evaluate(pages.FIELD_SET_JS, field)
        if shown != pages.FIELDS[field]:
            self.article.events.event(result, "cnki_field_not_chosen", f"{field}: the box shows {shown or 'nothing'}")

    def _passed_verification(self, page: Any, result: DownloadResult) -> bool:
        return not self.webpage.kinds.is_challenge_page(page) or self.waits.verification.wait_for_challenge(page, result)

    def _results_shown(self, page: Any, result: DownloadResult) -> bool:
        """The results table, a total of 0, or the page's 暂无数据 seen twice in a row (a search that found nothing:
        taken for one never shown before, the download went on to the school's login, 2026-12-06), within
        RESULTS_WAIT_SEC; a verification on the way is waited on."""
        deadline = time.monotonic() + RESULTS_WAIT_SEC
        empty = 0
        while time.monotonic() < deadline:
            if self.webpage.kinds.is_challenge_page(page):
                if not self.waits.verification.wait_for_challenge(page, result):
                    return False
                deadline = time.monotonic() + RESULTS_WAIT_SEC
            try:
                if page.locator(pages.RESULT_ROWS).count() or pages.total_of(
                        page.locator(".pagerTitleCell").first.inner_text(timeout=1_000)
                        if page.locator(".pagerTitleCell").count() else "") == 0:
                    page.wait_for_timeout(1_500)
                    return True
                empty = empty + 1 if page.locator(pages.NO_RESULTS).first.is_visible() else 0
                if empty >= 2:
                    self.article.events.event(result, "cnki_no_results", str(page.url)[:160])
                    return True
            except Exception as exc:
                if not _is_browser_error(exc):
                    raise
            page.wait_for_timeout(1_000)
        self.article.events.event(result, "cnki_results_missing", str(page.url)[:160])
        self.webpage.access.snapshot(page, result, "CNKI results not shown")
        return False

    def _next_page(self, page: Any, result: DownloadResult, mark: str) -> bool:
        """The results' next page ("下一页"), as a click; True once its page mark changed."""
        control = page.locator(".pages a", has_text="下一页").first
        try:
            if not control.count() or not control.is_visible():
                return False
        except Exception as exc:
            if not _is_browser_error(exc):
                raise
            return False
        self._gap()
        self.webpage.controls.click_control(page, control, result, "cnki-next-page")
        deadline = time.monotonic() + 20
        while time.monotonic() < deadline:
            page.wait_for_timeout(800)
            if self.webpage.kinds.is_challenge_page(page) and not self.waits.verification.wait_for_challenge(page, result):
                return False
            try:
                now = page.locator(".countPageMark").first.inner_text(timeout=1_000).strip()
            except Exception as exc:
                if not _is_browser_error(exc):
                    raise
                now = ""
            if now and now != mark:
                return True
        return False

    def _add_records(self, page: Any, rows: list[dict[str, Any]]) -> None:
        ids = [str(r.get("exportId") or "") for r in rows if r.get("exportId")]
        answers = page.evaluate(pages.EXPORT_JS, {"ids": ids, "plat": pages.UNIPLATFORM, "gap": EXPORT_GAP_MS})
        by_id = {a.get("id"): pages.parse_export(str(a.get("body") or "")) for a in answers or () if a.get("status") == 200}
        for row in rows:
            record = by_id.get(row.get("exportId"))
            if record:
                row["record"] = record

    # --- One search, for the server's tool ---------------------------------------------------------

    def _start(self, page: Any, run_dir: Path) -> DownloadResult:
        """What fetch_one sets up for an item, for a search that is none (its waits and records read it)."""
        result = DownloadResult(doi="cnki-search", status="failed", state="cnki_search", article_url=pages.HOME)
        self.article.start_paper(result, started=time.time(), run_dir=run_dir)
        self._track_article_for_adapter(page, "")
        return result


# A search that ended on CNKI's verification, not passed (its wait asked the user, as a download's does).
VERIFICATION_NOT_PASSED = "cnki_verification_not_passed"


def _still_verifying(downloader: Any, page: Any) -> bool:
    """The page is still CNKI's verification (its slider, its own check page)."""
    try:
        return bool(downloader.webpage.kinds.is_challenge_page(page))
    except Exception as exc:
        if not _is_browser_error(exc):
            raise
        return False


def search(query: str, *, field: str = "SU", pages_wanted: int = 1, config: dict | None = None,
           diagnostics_dir: str | None = None, kind: str = "all", conditions: Any = None, year_from: int = 0,
           year_to: int = 0, degree: str = "") -> dict[str, Any]:
    """CNKI's search, in the download browser (the batch's, when one is open): ``{"success", "site",
    "query", "field", "total", "results": [{"id": "cnki:<export id>", "title", "authors", "source",
    "date", "cited", "downloads", "doi", "journal", "year", ...}]}``; ``reason`` when it did not end.
    ``conditions`` (pages.expert_expression), years or a degree: a combined search on the 专业检索 page, ``query`` its
    first condition in ``field`` when given; a degree keeps to theses."""
    from uuid import uuid4

    from .browser.backend import supports
    from .browser.batch_session import active_batch
    from .settings.config import load_config

    query = " ".join(str(query or "").split())
    if not query and not conditions:
        return {"success": False, "reason": "empty_query"}
    field = field if field in pages.FIELDS else "SU"
    expression, years = "", (0, 0)
    try:
        years = (int(year_from or 0), int(year_to or 0))
        if any(y and not 1900 <= y <= 2100 for y in years) or (all(years) and years[0] > years[1]):
            raise ValueError(f"years {years[0] or '…'} to {years[1] or '…'}: from 1900 to 2100, the first not after the second")
        if degree and degree not in pages.DEGREES:
            raise ValueError(f"degree {degree}: doctoral or master")
        if degree and kind not in ("all", "thesis"):
            raise ValueError(f"degree {degree} with kind {kind}: a degree is a thesis's")
        if conditions or any(years):
            expression = pages.expert_expression(([{"field": field, "values": [query]}] if query else [])
                                                 + list(conditions or ()))
    except (TypeError, ValueError) as exc:
        return {"success": False, "query": query, "reason": BAD_CONDITIONS, "detail": str(exc)}
    kind = "thesis" if degree else kind
    config = load_config() if config is None else config
    from .browser.backend import BROWSER_MISSING, browser_missing

    if browser_missing(config):
        # Neither Chrome nor Edge: said by name, not as an error the front end cannot read (2026-12-07).
        return {"success": False, "query": query, "reason": BROWSER_MISSING}
    run_dir = Path(diagnostics_dir or config.get("diagnostics_dir") or Path(config["output_dir"]) / "diagnostics") / (
        "cnki-search-" + uuid4().hex[:8])
    run_dir.mkdir(parents=True, exist_ok=True)
    downloader = CnkiDownloader(config, require_interactive_browser=True)
    batch = active_batch.get() if supports("batch_window", config) else None
    # The search in the progress window, as a download is (its own task, none of a batch's running): what it searches,
    # page by page, and a verification on the way asks the user there (需要你操作), as for a download. A search ran
    # with no window, and CNKI's slider stood unseen in the browser (WorkBuddy, 2026-12-12).
    shown = batch is None and not progress_reporter.batch_id()
    said = (query or expression)[:60]
    if shown:
        progress_reporter.start_task("知网检索", total=1, current=said, phase="正在打开知网")
    context = batch.open(downloader) if batch is not None else downloader.browser_session.launch_context()
    page = batch.page if batch is not None else context.new_page()
    result = downloader._start(page, run_dir)
    try:
        downloader.waits.navigation.warm_session(page, result)
        found = downloader.search(page, result, query, field=field, pages_wanted=pages_wanted, kind=kind,
                                  expression=expression, years=years, degree=degree, report_pages=shown)
        if found is None:
            downloader.webpage.access.write_diagnostic(page, result, run_dir)
    except Exception as exc:
        if not _is_browser_error(exc):
            raise
        found = None
        result.reason = result.reason or f"browser_error: {type(exc).__name__}"
    finally:
        if found is None and not result.reason and _still_verifying(downloader, page):
            # Ended on CNKI's verification, not passed: said so, not an empty search.
            result.reason = VERIFICATION_NOT_PASSED
        if batch is None:
            try:
                context.close()
            except Exception:
                pass
        if shown:
            progress_reporter.advance(found is not None, current=said, phase="知网检索完成" if found is not None else "知网检索未完成")
            progress_reporter.finish()
    if found is None:
        return {"success": False, "query": query, "reason": result.reason or result.state or "cnki_search_failed",
                "events": [f"{e['state']}: {e.get('detail', '')}"[:200] for e in result.events[-8:]]}
    results = []
    for row in found["rows"]:
        item = pages.row_record(row)
        record = row.get("record") or {}
        # The export names every author; the results row only those it shows.
        for key in ("authors", "doi", "journal", "issn", "year", "volume", "issue", "pages", "published", "keywords", "abstract",
                    "affiliations", "reference", "database"):
            if record.get(key):
                item[key] = record[key]
        if item.get("id"):
            results.append(item)
    return {"success": True, "site": found["site"], "query": query, "field": found["field"], "kind": found["kind"],
            **{key: found[key] for key in ("expression", "years", "degree") if key in found},
            "total": found.get("total"), "results": results}
