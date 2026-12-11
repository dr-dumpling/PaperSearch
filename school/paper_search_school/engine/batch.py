"""The downloader, ``PublisherBatchDownloader``: the composer of plan §5.4. It builds the components (the article,
the web page, the browser session, the waits, the PdfFetcher, the FulltextReader, the PdfStep, the supplements, the
login), chooses the current article's adapter, and runs one article (``fetch_one``, its steps in ``ItemDownload``,
article_download.py) or many (``run_records``: one browser or workers with a page each, a pool of proxies, the
result files). Shared definitions live in ``batch_common.py``."""

from __future__ import annotations

import json
import threading
from concurrent.futures import ThreadPoolExecutor, as_completed
from dataclasses import asdict
from datetime import datetime
from pathlib import Path
from typing import Any
from urllib.parse import urlparse

from ..adapters import PublisherAdapter, adapter_class
from ..adapters.base import AdapterContext
from ..diagnostics.download_diagnostics import serialize_download_result, serialize_download_summary
from ..publishers.profiles import ACS_PROFILE, PublisherProfile
from ..settings.config import load_config, parse_proxy_pool
from ..ui import progress_reporter
from .article import Article, Settings
from .article_download import ItemDownload
from .batch_common import (IP_BLOCK_STOP_THRESHOLD, MAX_BROWSER_CONCURRENCY, RETRYABLE_REASONS, DownloadResult,
                           PaperRecord, _PagePool, _resolve_profile_dir, logger)
from .browser_session import BrowserSession
from .capture.capture_steps import PdfStep
from .fulltext_reader import FulltextReader
from .login import Login
from .pdf_fetcher import PdfFetcher
from .supplements import Supplements
from .waits import Waits
from .waits.navigation import Navigation
from .waits.verification import VerificationWaits
from .webpage import WebPage


class PublisherBatchDownloader:
    """The downloader: builds the components and runs one article or many (see the module)."""

    # What a downloader holds (plan §5.4.2), and nothing else: a stand-in set on it for a method of its own, or for
    # something that is a component's now, fails at once instead of replacing nothing the program calls.
    __slots__ = (
        # The components, each built once (__init__).
        "article", "webpage", "browser_session", "waits", "pdf_fetcher", "fulltext_reader", "pdf_step", "supplements",
        "login",
        # What the adapters are built with, and the current article's adapter (the property ``adapter``).
        "adapter_context", "_adapter",
        # This run's: the verification budget, the stop after IP blocks and the proxies left out, whether the
        # window counts the articles, the article pages given by DOI (``use_article_url``).
        "_captcha_budget", "_ip_block_stopped", "_proxy_blocked", "_progress_active", "_article_urls",
    )

    #: The class of the waits' verification part (``d.waits.verification``), chosen when the waits are built. A site's
    #: own driver names its subclass here (cnki.py); swapping the part after it is built would miss every holder of it.
    verification_waits_class: type = VerificationWaits
    #: The class of the waits' navigation part (``d.waits.navigation``), chosen the same way.
    navigation_class: type = Navigation


    @property
    def adapter(self) -> PublisherAdapter:
        """The most specific adapter for the current article: journal, then publisher.

        Re-selected when the profile, the article's DOI or the host the page
        landed on changes (journals served from their own sites).
        """
        name = str(getattr(self.article.settings.profile, "name", "") or "").lower()
        doi = self.article.paper.adapter_doi or ""
        page = self.article.paper.adapter_page
        try:
            host = (urlparse(str(page.url)).hostname or "") if page is not None else ""
        except Exception:
            host = ""  # a closed page keeps the last selection's host out
        issns = self.article.paper.adapter_issns or ()
        cls = adapter_class(name, doi=doi, host=host, issns=issns)
        # Adapters keep no state: the instance changes only with the class.
        if type(self._adapter) is not cls:
            self._adapter = cls(self.adapter_context)
        return self._adapter

    def _track_article_for_adapter(self, page: Any, doi: str) -> None:
        """Remember the article whose journal decides the adapter (ISSN from cache only)."""
        self.article.paper.adapter_page = page
        self.article.paper.adapter_doi = (doi or "").lower()
        try:
            from ..settings.entitlements import journal_identity

            self.article.paper.adapter_issns = tuple(journal_identity(doi, lookup=False).get("issn") or ())
        except Exception:
            self.article.paper.adapter_issns = ()

    def __init__(
        self,
        config: dict | None = None,
        *,
        profile: PublisherProfile = ACS_PROFILE,
        institution_query: str = "",
        login_timeout_sec: int = 180,
        pdf_timeout_sec: int = 60,
        post_login_hold_sec: int = 0,
        post_run_hold_sec: int = 0,
        require_interactive_browser: bool = False,
    ) -> None:
        self.article = Article(Settings(
            config=load_config() if config is None else config,
            profile=profile,
            institution_query=institution_query.strip(),
            login_timeout_sec=login_timeout_sec,
            pdf_timeout_ms=max(1, pdf_timeout_sec) * 1_000,
            post_login_hold_sec=max(0, int(post_login_hold_sec or 0)),
            post_run_hold_sec=max(0, int(post_run_hold_sec or 0)),
            require_interactive_browser=bool(require_interactive_browser),
        ), adapter=lambda: self.adapter)
        self.webpage = WebPage(self.article, browser=lambda: self.browser_session.browser)
        self.browser_session = BrowserSession(self.article, self.webpage)
        # What every adapter is built with (plan §5.4.4), and the current one (the property ``adapter``).
        self.adapter_context = AdapterContext(self.article, self.webpage)
        self._adapter: PublisherAdapter | None = None
        from ..browser.challenge.services.solver import Budget
        self._captcha_budget = Budget(config=self.article.settings.config)
        self.waits = Waits(self.article, self.webpage, self._captcha_budget,
                           verification_class=self.verification_waits_class, navigation_class=self.navigation_class)
        self.pdf_fetcher = PdfFetcher(self.article, self.webpage, context_proxy=lambda context: self.browser_session.context_proxy.get(id(context)))
        self.fulltext_reader = FulltextReader(self.article, self.webpage)
        self.pdf_step = PdfStep(self.article, self.webpage, self.waits, self.pdf_fetcher)
        self.supplements = Supplements(self.article, self.webpage, self.waits, self.fulltext_reader,
                                       context_proxy=lambda context: self.browser_session.context_proxy.get(id(context)),
                                       track_article_for_adapter=lambda page, doi: self._track_article_for_adapter(page, doi),
                                       article_url=lambda doi: self._article_url(doi))
        self.login = Login(self.article, self.webpage, self.waits, self._captcha_budget,
                           probe_pdf=self.pdf_fetcher.probe_pdf_while_waiting)
        # Set True by _run_once/_run_once_parallel when IP_BLOCK_STOP_THRESHOLD
        # consecutive ip_blocked results trip an auto-stop. Read by run_records.
        self._ip_block_stopped: bool = False
        # Populated by _run_once_parallel_rotating with proxies that were
        # excluded due to IP-block detection. Read by run_records summary.
        self._proxy_blocked: list[str] = []
        self._progress_active = False
        # Article pages by DOI not reached through doi.org (use_article_url).
        self._article_urls: dict[str, str] = {}

    def fetch_one(self, context_or_page: Any, record: PaperRecord, run_dir: Path) -> DownloadResult:
        """One article, its steps in ``ItemDownload`` (article_download.py)."""
        # Support both context (creates new page) and pre-created page (from page pool)
        if hasattr(context_or_page, "new_page") and hasattr(context_or_page, "cookies"):
            # It's a context — create a new page
            page = context_or_page.new_page()
            _owns_page = True
        else:
            # It's already a page (from page pool)
            page = context_or_page
            _owns_page = False
        item = ItemDownload(self, page, record, run_dir)
        result = item.begin()
        user_watch = self.waits.user_requests.start_user_watch(page, result)
        # Reuse confirmed public access only for this document's initial PDF
        # attempt. A redirect or reload (even at the same URL) invalidates it.
        def invalidate_open_access(frame: Any) -> None:
            if frame == page.main_frame:
                result._open_access_current = False

        page.on("framenavigated", invalidate_open_access)
        stop_following_route = self.article.places.follow_login_route(page, result)
        try:
            return item.run()
        finally:
            page.remove_listener("framenavigated", invalidate_open_access)
            stop_following_route()
            item.end(user_watch, _owns_page)

    def _ensure_login(self, page: Any, result: DownloadResult) -> bool:
        """The article's page opened, and the login done when it asks for one: the login's ``ensure_login``, from
        the article step (ItemDownload's ``_prepare_article``). On the downloader for CNKI's driver, which finds its
        article by a search before, with the downloader's own search and spacing of requests (cnki.py)."""
        return self.login.ensure_login(page, result)

    def use_article_url(self, doi: str, url: str) -> None:
        """Open ``doi``'s article at ``url``: a DOI doi.org does not know, whose page
        PubMed links to (Annals of the Rheumatic Diseases, 2026-11-16)."""
        self._article_urls[doi.strip().lower()] = url

    def _article_url(self, doi: str) -> str:
        """The article's page: the one given for it (use_article_url), else the adapter's
        (APS's journal codes), else the profile's."""
        given = self._article_urls.get(doi.strip().lower())
        return given or self.adapter.article_url(doi) or self.article.settings.profile.article_url(doi)

    # --- Runs over many records: one browser or workers with a page each, a pool of proxies, the result files

    def run_records(
        self,
        records: list[PaperRecord],
        run_dir: str | Path,
        *,
        retry_failed: bool = True,
        target_verified: int | None = None,
        attempt_cache: str | Path | None = None,
        skip_attempted: bool = False,
        concurrency: int = 1,
    ) -> dict[str, Any]:
        """Download all records and write summary/manifest artifacts."""
        run_path = Path(run_dir)
        run_path.mkdir(parents=True, exist_ok=True)
        self._progress_active = True
        progress_reporter.start_task(
            f"出版商下载 · {self.article.settings.profile.name}", total=len(records),
        )
        target = target_verified if target_verified and target_verified > 0 else None
        worker_count = min(max(1, int(concurrency or 1)), MAX_BROWSER_CONCURRENCY)
        if target:
            worker_count = 1
        attempt_cache_path = Path(attempt_cache) if attempt_cache else run_path / "attempts.jsonl"
        (run_path / "records.json").write_text(
            json.dumps([asdict(r) for r in records], ensure_ascii=False, indent=2),
            encoding="utf-8",
        )
        (run_path / "dois.txt").write_text(
            "\n".join(r.doi for r in records) + "\n",
            encoding="utf-8",
        )

        missing_reasons: dict[str, str] = {}
        records_to_run = records
        cached_skipped = 0
        if skip_attempted:
            attempted_dois = self._read_attempted_dois(attempt_cache_path)
            records_to_run = []
            for record in records:
                if record.doi.lower() in attempted_dois:
                    cached_skipped += 1
                    missing_reasons[record.doi.lower()] = "skipped_cached_attempt"
                else:
                    records_to_run.append(record)
            if cached_skipped:
                progress_reporter.update(
                    done=cached_skipped, phase="跳过已尝试",
                )

        self._ip_block_stopped = False  # reset; set by _run_once(_parallel) on trip
        self._proxy_blocked = []         # reset; set by _run_once_parallel_rotating

        restart_every = max(0, int(self.article.settings.config.get("browser_restart_every", 0) or 0))
        if restart_every and len(records_to_run) > restart_every:
            segments = [
                records_to_run[i : i + restart_every]
                for i in range(0, len(records_to_run), restart_every)
            ]
            logger.info(
                "browser_restart_every=%d: %d records in %d segments "
                "(browser context recycled between segments, cookies handed over)",
                restart_every,
                len(records_to_run),
                len(segments),
            )
        else:
            segments = [records_to_run]

        results: list[DownloadResult] = []
        for seg_index, segment in enumerate(segments):
            if target and self._count_verified(results) >= target:
                break  # cumulative verified count already reached the target
            if self._ip_block_stopped:
                break  # a previous segment tripped the IP-block auto-stop
            logger.info("Segment %d/%d: %d records", seg_index + 1, len(segments), len(segment))
            results.extend(
                self._run_once(
                    segment,
                    run_path / "primary",
                    target_verified=target,
                    attempt_cache_path=attempt_cache_path,
                    phase="primary",
                    concurrency=worker_count,
                )
            )
        primary_ip_blocked = self._ip_block_stopped
        primary_counts = self._count_results(results)
        target_reached = bool(target and self._count_verified(results) >= target)
        if target_reached and len(results) < len(records_to_run):
            for record in records_to_run[len(results):]:
                missing_reasons[record.doi.lower()] = "target_verified_reached"

        failed_records = [
            record
            for record, result in zip(records, results)
            if result.status == "failed" and result.reason in RETRYABLE_REASONS
        ]

        retry_results: list[DownloadResult] = []
        # Skip the retry pass entirely when the primary pass was auto-stopped
        # for an IP block — retrying against a still-blocked IP only deepens it.
        retry_skipped_ip_block = primary_ip_blocked
        if retry_failed and failed_records and not target_reached and not retry_skipped_ip_block:
            remaining_target = target - self._count_verified(results) if target else None
            retry_results = self._run_once(
                failed_records,
                run_path / "retry",
                target_verified=remaining_target,
                attempt_cache_path=attempt_cache_path,
                phase="retry",
                concurrency=worker_count,
            )
            retry_by_doi = {result.doi.lower(): result for result in retry_results if result.ok}
            results = [
                retry_by_doi.get(result.doi.lower(), result)
                for result in results
            ]
            target_reached = bool(target and self._count_verified(results) >= target)

        summary = self.webpage.access.write_complete_artifacts(records, results, run_path, missing_reasons=missing_reasons)
        summary["publisher"] = self.article.settings.profile.name
        summary["primary"] = primary_counts
        summary["final"] = self._count_results(results)
        summary["retry_attempted"] = len(failed_records)
        summary["retry_success"] = sum(1 for result in retry_results if result.ok)
        summary["target_verified"] = target
        summary["target_reached"] = target_reached
        summary["skipped"] = max(0, len(records) - len(results) - cached_skipped)
        summary["cached_skipped"] = cached_skipped
        summary["attempt_cache"] = str(attempt_cache_path)
        summary["concurrency"] = worker_count
        summary["browser_profile_dir"] = str(_resolve_profile_dir(self.article.settings.config))
        # Surface auto-stop so callers (the command line, the download tool) can tell a halt from a clean
        # finish. ip_block_count is how many records came back ip_blocked in the
        # primary pass (the trip trigger).
        ip_blocked_total = sum(1 for r in results if r.reason == "ip_blocked")
        summary["auto_stopped"] = bool(retry_skipped_ip_block)
        summary["stop_reason"] = "ip_blocked" if retry_skipped_ip_block else ""
        summary["ip_blocked_count"] = ip_blocked_total
        # Proxy rotation fields (empty when proxy_pool is not configured).
        summary["proxy_pool"] = parse_proxy_pool(self.article.settings.config.get("proxy_pool", ""))
        summary["proxy_blocked"] = list(dict.fromkeys(self._proxy_blocked))  # deduplicate
        (run_path / "summary.json").write_text(
            json.dumps(serialize_download_summary(summary), ensure_ascii=False, indent=2),
            encoding="utf-8",
        )
        progress_reporter.finish()
        self._progress_active = False
        return summary

    def _report_progress(self, result: DownloadResult, phase: str) -> None:
        if self._progress_active and phase == "primary":
            progress_reporter.advance(
                result.ok, current=result.doi, phase="浏览器下载",
            )

    def _run_once(
        self,
        records: list[PaperRecord],
        run_dir: Path,
        *,
        target_verified: int | None = None,
        attempt_cache_path: Path | None = None,
        phase: str = "primary",
        concurrency: int = 1,
    ) -> list[DownloadResult]:
        run_dir.mkdir(parents=True, exist_ok=True)
        worker_count = min(max(1, int(concurrency or 1)), len(records) or 1)
        if worker_count > 1 and not target_verified:
            return self._run_once_parallel(
                records,
                run_dir,
                worker_count=worker_count,
                attempt_cache_path=attempt_cache_path,
                phase=phase,
            )

        results: list[DownloadResult] = []
        verified_count = 0
        consecutive_ip_blocks = 0

        context = self.browser_session.launch_context()
        self.browser_session.apply_handoff_cookies(context)
        try:
            for record in records:
                result = self.fetch_one(context, record, run_dir)
                results.append(result)
                self._report_progress(result, phase)
                if result.ok and result.verified_match:
                    verified_count += 1
                self._append_attempt(attempt_cache_path, result, phase)
                self._write_results(run_dir / "summary_partial.json", results)
                # Auto-stop on consecutive IP blocks (serial mirror of the
                # parallel path's stop_event logic).
                if result.reason == "ip_blocked":
                    consecutive_ip_blocks += 1
                    if consecutive_ip_blocks >= IP_BLOCK_STOP_THRESHOLD:
                        self._ip_block_stopped = True
                        break
                else:
                    consecutive_ip_blocks = 0
                if target_verified and verified_count >= target_verified:
                    break
        finally:
            self.browser_session.export_handoff_cookies(context)
            try:
                context.close()
            except Exception:
                pass

        self._write_results(run_dir / "summary.json", results)
        return results

    def _run_once_parallel(
        self,
        records: list[PaperRecord],
        run_dir: Path,
        *,
        worker_count: int,
        attempt_cache_path: Path | None = None,
        phase: str = "primary",
    ) -> list[DownloadResult]:
        """Run downloads in parallel using a shared browser context + page pool.

        Architecture:
        - ONE persistent context (preserves cookies, localStorage, sessionStorage,
          HTTP connections, TLS sessions — the complete login state)
        - N worker threads, each borrows a page from the pool, downloads, returns it
        - All pages share the same context = same identity, no re-login needed

        This is the correct model: login state is NOT just cookies. It includes
        localStorage tokens, sessionStorage, connection pools, and TLS sessions.
        Exporting cookies to a new context is like "switching devices" — some
        publishers reject that. Sharing the context keeps the same device identity.
        """
        # ── proxy-pool rotation branch ──
        proxies = parse_proxy_pool(self.article.settings.config.get("proxy_pool", ""))
        if proxies:
            return self._run_once_parallel_rotating(
                records, run_dir, proxies=proxies,
                worker_count=worker_count,
                attempt_cache_path=attempt_cache_path, phase=phase,
            )

        run_dir.mkdir(parents=True, exist_ok=True)
        profile_root = run_dir / "worker-profiles"
        source_profile = _resolve_profile_dir(self.article.settings.config)
        profile_dir = self.browser_session.prepare_worker_profile(source_profile, profile_root / f"{phase}-shared")

        results_by_index: dict[int, DownloadResult] = {}
        results_lock = threading.Lock()
        attempt_lock = threading.Lock()

        # Auto-stop state: once IP_BLOCK_STOP_THRESHOLD consecutive records come
        # back ip_blocked, the remaining records are skipped. A blocked IP does
        # not unblock mid-run, so churning the rest only deepens the block.
        stop_event = threading.Event()
        ip_block_count = {"n": 0}
        count_lock = threading.Lock()

        def record_result(index: int, result: DownloadResult) -> None:
            with results_lock:
                results_by_index[index] = result
                partial = [results_by_index[item_index] for item_index in sorted(results_by_index)]
                self._write_results(run_dir / "summary_partial.json", partial)
            with attempt_lock:
                self._append_attempt(attempt_cache_path, result, phase)
            self._report_progress(result, phase)
            # Escalate to a hard stop after N consecutive IP blocks.
            if result.reason == "ip_blocked":
                with count_lock:
                    ip_block_count["n"] += 1
                    tripped = ip_block_count["n"] >= IP_BLOCK_STOP_THRESHOLD
                if tripped and not stop_event.is_set():
                    stop_event.set()
                    self._ip_block_stopped = True
            elif result.ok or result.reason:
                # A success or any non-block failure resets the streak — only
                # *consecutive* blocks should trip the stop.
                with count_lock:
                    ip_block_count["n"] = 0

        # Single shared context — login state fully preserved
        context = self.browser_session.launch_context(profile_dir=profile_dir)
        self.browser_session.apply_handoff_cookies(context)
        page_pool = _PagePool(context, max_size=worker_count)

        def run_worker(items: list[tuple[int, PaperRecord]]) -> None:
            for item_index, record in items:
                if stop_event.is_set():
                    break  # IP block tripped — skip the rest of this chunk
                page = page_pool.acquire()
                try:
                    record_result(item_index, self.fetch_one(page, record, run_dir))
                finally:
                    page_pool.release(page)

        indexed_records = list(enumerate(records))
        chunks = [indexed_records[i::worker_count] for i in range(worker_count)]

        with ThreadPoolExecutor(max_workers=worker_count) as executor:
            futures = [executor.submit(run_worker, chunk) for chunk in chunks if chunk]
            for future in as_completed(futures):
                future.result()

        page_pool.close_all()
        self.browser_session.export_handoff_cookies(context)
        try:
            context.close()
        except Exception:
            pass

        results = [results_by_index[i] for i in range(len(records)) if i in results_by_index]
        self._write_results(run_dir / "summary.json", results)
        return results

    def _run_once_parallel_rotating(
        self,
        records: list[PaperRecord],
        run_dir: Path,
        *,
        proxies: list[str],
        worker_count: int,
        attempt_cache_path: Path | None = None,
        phase: str = "primary",
    ) -> list[DownloadResult]:
        """Run downloads across multiple per-proxy contexts (IP rotation).

        - Logs in once, exports cookies, injects into each proxy context.
        - Round-robin assigns records to proxies.
        - Per-proxy IP-block tracking: when a proxy hits the block threshold,
          it's excluded; when all proxies are excluded the run auto-stops.
        """
        run_dir.mkdir(parents=True, exist_ok=True)
        profile_root = run_dir / "worker-profiles"
        source_profile = _resolve_profile_dir(self.article.settings.config)

        # ── 1. shared cookies (login once, reuse across proxies) ──
        login_profile = profile_root / f"{phase}-login"
        cookies = self.browser_session.login_and_export_cookies(run_dir, login_profile)

        # ── 2. per-proxy context + page-pool ──
        class _ProxySlot:
            __slots__ = ("proxy", "context", "pool", "blocked", "ip_blocks")
            def __init__(self, proxy: str, context, pool):
                self.proxy = proxy
                self.context = context
                self.pool = pool
                self.blocked = False
                self.ip_blocks = 0

        slots: list[_ProxySlot] = []
        self._proxy_blocked = []  # populated as proxies are excluded
        for i, proxy in enumerate(proxies):
            p_dir = self.browser_session.prepare_worker_profile(source_profile, profile_root / f"{phase}-p{i}")
            ctx = self.browser_session.launch_context(profile_dir=p_dir, proxy=proxy)
            if cookies:
                self.browser_session.inject_cookies(ctx, cookies)
            pool = _PagePool(ctx, max_size=max(1, max(1, worker_count) // len(proxies) + 1))
            slots.append(_ProxySlot(proxy, ctx, pool))

        # ── 3. shared orchestrator state ──
        results_by_index: dict[int, DownloadResult] = {}
        results_lock = threading.Lock()
        attempt_lock = threading.Lock()
        rr_lock = threading.Lock()
        rr_index = 0
        # No global consecutive-block counter here: in rotation mode each proxy
        # is tracked independently (slot.ip_blocks). The whole run only stops
        # when ALL proxies are excluded — that's the point of having a pool.
        stop_event = threading.Event()

        def _pick_slot() -> _ProxySlot | None:
            nonlocal rr_index
            with rr_lock:
                active = [s for s in slots if not s.blocked]
                if not active:
                    return None
                slot = active[rr_index % len(active)]
                rr_index += 1
                return slot

        def _record(index: int, result: DownloadResult, slot: _ProxySlot | None) -> None:
            with results_lock:
                results_by_index[index] = result
                part = [results_by_index[ii] for ii in sorted(results_by_index)]
                self._write_results(run_dir / "summary_partial.json", part)
            with attempt_lock:
                self._append_attempt(attempt_cache_path, result, phase)
            self._report_progress(result, phase)

            if result.reason == "ip_blocked":
                if slot is not None:
                    slot.ip_blocks += 1
                    if slot.ip_blocks >= IP_BLOCK_STOP_THRESHOLD and not slot.blocked:
                        slot.blocked = True
                        self._proxy_blocked.append(slot.proxy)
                        # If every proxy is now blocked, stop the whole run.
                        if all(s.blocked for s in slots) and not stop_event.is_set():
                            stop_event.set()
                            self._ip_block_stopped = True
            elif result.ok or result.reason:
                # A success (or non-block failure) resets this proxy's streak.
                if slot is not None:
                    slot.ip_blocks = 0

        def _worker(chunk: list[tuple[int, PaperRecord]]) -> None:
            for item_index, record in chunk:
                if stop_event.is_set():
                    break
                slot = _pick_slot()
                if slot is None:          # all proxies excluded
                    break
                page = slot.pool.acquire()
                try:
                    _record(item_index, self.fetch_one(page, record, run_dir), slot)
                finally:
                    slot.pool.release(page)

        # ── 4. execution ──
        indexed = list(enumerate(records))
        chunks = [indexed[i::worker_count] for i in range(worker_count)]
        with ThreadPoolExecutor(max_workers=worker_count) as executor:
            futures = [executor.submit(_worker, c) for c in chunks if c]
            for future in as_completed(futures):
                future.result()

        # ── 5. cleanup ──
        for slot in slots:
            slot.pool.close_all()
            try:
                slot.context.close()
            except Exception:
                pass

        results = [results_by_index[i] for i in range(len(records)) if i in results_by_index]
        self._write_results(run_dir / "summary.json", results)
        return results

    @staticmethod
    def _write_results(path: Path, results: list[DownloadResult]) -> None:
        summary = {
            "count": len(results),
            "success": sum(1 for result in results if result.status == "success"),
            "partial": sum(1 for result in results if result.status == "partial"),
            "failed": sum(1 for result in results if result.status == "failed"),
            "results": [serialize_download_result(result) for result in results],
        }
        path.write_text(json.dumps(summary, ensure_ascii=False, indent=2), encoding="utf-8")

    @staticmethod
    def _count_results(results: list[DownloadResult]) -> dict[str, int]:
        return {
            "count": len(results),
            "success": sum(1 for result in results if result.status == "success"),
            "failed": sum(1 for result in results if result.status == "failed"),
        }

    @staticmethod
    def _count_verified(results: list[DownloadResult]) -> int:
        return sum(1 for result in results if result.ok and result.verified_match)

    @staticmethod
    def _read_attempted_dois(path: Path) -> set[str]:
        if not path.exists():
            return set()
        attempted: set[str] = set()
        for line in path.read_text(encoding="utf-8").splitlines():
            if not line.strip():
                continue
            try:
                item = json.loads(line)
            except json.JSONDecodeError:
                continue
            doi = str(item.get("doi", "")).strip().lower()
            if doi:
                attempted.add(doi)
        return attempted

    @staticmethod
    def _append_attempt(path: Path | None, result: DownloadResult, phase: str) -> None:
        if path is None:
            return
        path.parent.mkdir(parents=True, exist_ok=True)
        item = serialize_download_result(result, phase=phase, include_events=False)
        item["created_at"] = datetime.now().isoformat(timespec="seconds")
        with path.open("a", encoding="utf-8") as handle:
            handle.write(json.dumps(item, ensure_ascii=False) + "\n")
