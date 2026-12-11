"""Download an article's supplementary files with the browser session.

The adapter lists the links (``supplement_links``); this module fetches them
through the page's own request context, so the institution login and
Cloudflare clearance apply, and saves them next to the main text:

    <output dir>/<DOI>_supplements/<original file name>
    <output dir>/<DOI>_supplements/manifest.json

Every file is recorded, including the ones that failed or were skipped, with
the reason. Limits keep one article from stalling a batch.

``Supplements`` (``d.supplements``, plan §5.4) is the downloader's step for them: the article's page opened in a new
tab, the links read there once the page has parsed (``wait_page_parsed``), ``collect`` run, a file the browser
downloads or shows taken from a tab of its own.
"""
from __future__ import annotations

import json
import mimetypes
import re
import tempfile
import time
from pathlib import Path
from typing import Any, Callable, Iterable
from urllib.parse import unquote, urlparse

from ..adapters.base import SupplementLink
from ..browser.watchdog import BrowserUnresponsive, BrowserOperationTimeout
from ..browser import watchdog
from ..ui import progress_reporter
from ..settings.entitlements import UserMarkedNoEntitlement, UserSkippedArticle, UserStoppedBatch
from ..adapters import page_rules
from . import access_rules
from .article import Events
from .supplement_transfer import SupplementTooLarge
from .batch_common import (DownloadResult, PublisherAccessBlocked, PublisherContentError, PublisherServerError,
                           _is_browser_error, _is_network_failure, goto_retrying, open_page, settle, wait_until_parsed)

MAX_FILES = 50
# No size cap on a file written to disk (user, 2026-11-17: a 310 MB data file is the paper's too,
# and 2 of ARD's and AR's files were left for it). A file the browser's own PDF viewer holds is
# read out of its memory: at most this much.
VIEWER_MAX_BYTES = 1024 * 1024 * 1024
# No progress for this long ends the collection; active transfers refresh it.
TIME_BUDGET_SEC = 180
# Still bounded even when a server trickles bytes forever; below PaperSearch's limit for one call.
MAX_COLLECTION_SEC = 900
REQUEST_TIMEOUT_MS = 60_000
# The connection dropped before any answer: worth one more request.
_DROPPED_CONNECTION = ("socket disconnected", "socket hang up", "ECONNRESET", "EPIPE")


def supplements_dir(output_dir: Path, doi: str) -> Path:
    return Path(output_dir) / (re.sub(r"[^A-Za-z0-9._-]+", "_", doi) + "_supplements")


def _file_name(url: str, disposition: str, taken: set[str], label: str = "", content_type: str = "") -> str:
    match = re.search(r"filename\*=(?:UTF-8'')?([^;]+)|filename=\"?([^\";]+)\"?", disposition or "", re.I)
    raw = unquote((match.group(1) or match.group(2)).strip()) if match else ""
    if not raw:
        parsed = urlparse(url)
        file_param = re.search(r"(?:^|&)file=([^&]+)", parsed.query)
        raw = unquote(file_param.group(1)) if file_param else unquote(parsed.path.rsplit("/", 1)[-1])
    if not re.search(r"\.[A-Za-z0-9]{1,5}$", raw):
        # A short link without the file's name (links.lww.com/CORR/B539): the
        # name in the link's text ("..._SDC1.docx (46.34 KB)"), else the type's extension.
        named = re.search(r"[\w\-()+.]+\.[A-Za-z0-9]{2,5}(?=\s|$|\()", label or "")
        extension = mimetypes.guess_extension((content_type or "").split(";")[0].strip()) or ""
        raw = named.group(0) if named else f"{raw or 'supplement'}{extension}"
    name = re.sub(r"[^\w.\-()+ ]+", "_", raw).strip(" ._") or "supplement"
    stem, dot, ext = name.rpartition(".")
    candidate, n = name, 2
    while candidate.lower() in taken:
        candidate = f"{stem or name}_{n}{dot}{ext}" if dot else f"{name}_{n}"
        n += 1
    taken.add(candidate.lower())
    return candidate


class _Downloaded:
    """A file the browser downloaded itself, shaped like Playwright's APIResponse."""

    def __init__(self, body: bytes | Path, name: str):
        self._body = body
        self.status = 200
        self.ok = True
        self.headers = {"content-type": mimetypes.guess_type(name)[0] or "application/octet-stream",
                        "content-disposition": f'attachment; filename="{name}"',
                        "content-length": str(body.stat().st_size if isinstance(body, Path) else len(body))}

    def chunks(self):
        if isinstance(self._body, Path):
            with self._body.open("rb") as fh:
                while chunk := fh.read(64 * 1024):
                    yield chunk
        else:
            yield self._body

    def dispose(self):
        if isinstance(self._body, Path):
            self._body.unlink(missing_ok=True)


def _check_interrupted() -> None:
    if watchdog.interrupted is not None:
        raise watchdog.interrupted


def _get(request: Any, url: str, entry: dict[str, Any], sleep) -> Any:
    """GET the file; once more after the connection dropped before any answer
    (a CDN's TLS handshake cut off midway, Oxford Academic 2026-11-01)."""
    _check_interrupted()
    try:
        return request.get(url, timeout=REQUEST_TIMEOUT_MS)
    except (BrowserUnresponsive, UserMarkedNoEntitlement):
        raise
    except Exception as exc:
        if not any(marker in str(exc) for marker in _DROPPED_CONNECTION):
            raise
        entry["retried"] = "socket disconnected before response"
    _check_interrupted()
    sleep(2)
    _check_interrupted()
    return request.get(url, timeout=REQUEST_TIMEOUT_MS)


# Response headers that name what answered instead of the file (a CDN's or a
# firewall's challenge, a login service), kept for the record.
_PAGE_HEADERS = ("server", "x-amzn-waf-action", "cf-mitigated", "location")


def _page_evidence(response: Any) -> dict[str, Any]:
    """What a page received instead of a file was: its status, final address
    (no query), title and telling headers. Figshare's download address answered a
    page and nothing said which (AIP, Royal Society, AACR; 2026-11-08)."""
    evidence: dict[str, Any] = {"http_status": getattr(response, "status", None)}
    url = str(getattr(response, "url", "") or "")
    if url:
        evidence["final_url"] = url.split("?", 1)[0][:300]
    headers = getattr(response, "headers", None) or {}
    named = {key: str(headers.get(key))[:120] for key in _PAGE_HEADERS if headers.get(key)}
    if named:
        evidence["page_headers"] = named
    try:
        text = response.body()[:65536].decode("utf-8", "replace")
    except Exception:
        return evidence
    title = re.search(r"<title[^>]*>(.*?)</title>", text, re.I | re.S)
    if title:
        from html import unescape

        evidence["page_title"] = " ".join(unescape(title.group(1)).split())[:160]
    return evidence


def _is_verification_page(response: Any) -> bool:
    """A firewall's human verification page instead of the file (Figshare's AWS WAF,
    Cloudflare): the site stopped a scripted request, the file may well exist."""
    headers = getattr(response, "headers", None) or {}
    return ("text/html" in str(headers.get("content-type") or "").lower()
            and "challenge" in (headers.get("x-amzn-waf-action"), headers.get("cf-mitigated")))


class _StillVerifying(Exception):
    """The browser, too, did not get the file past a site's verification page."""

    def __init__(self, evidence: dict[str, Any]):
        super().__init__("verification_page")
        self.evidence = evidence


def collect(request: Any, links: Iterable[SupplementLink], output_dir: Path, doi: str, *,
            clock=time.monotonic, sleep=time.sleep,
            manifest_dir: Path | None = None,
            target_dir: Path | None = None,
            download: Callable[[str], tuple[bytes | Path, str]] | None = None,
            progress: Callable[[int], None] | None = None,
            activity: Callable[[], None] | None = None) -> list[dict[str, Any]]:
    """Fetch ``links`` with ``request`` (a Playwright APIRequestContext). A file
    refused with 403 is taken through ``download`` when given: the browser
    opens it and downloads it itself (Taylor & Francis behind Cloudflare
    refused every scripted request with ego, the page's own fetch included,
    and let the browser's own navigation through, 2026-11-01). ``progress`` is
    told how many files are saved after each one (the progress window)."""
    unique: list[SupplementLink] = []
    for link in links:
        if link.url and link.url not in {u.url for u in unique}:
            unique.append(link)
    if not unique:
        return []
    target = target_dir or supplements_dir(output_dir, doi)
    target.mkdir(parents=True, exist_ok=True)
    started = last_progress = clock()
    taken: set[str] = set()
    files: list[dict[str, Any]] = []
    stopped_reason = ""
    for index, link in enumerate(unique):
        entry: dict[str, Any] = {"url": link.url, "label": link.label}
        if stopped_reason:
            entry.update(status="skipped", reason=stopped_reason)
        elif link.error:
            entry.update(status="failed", reason=link.error)
        elif index >= MAX_FILES:
            entry.update(status="skipped", reason="file_limit")
        elif clock() - started > MAX_COLLECTION_SEC or clock() - last_progress > TIME_BUDGET_SEC:
            entry.update(status="skipped", reason="time_budget")
        else:
            try:
                response = None
                response = _get(request, link.url, entry, sleep)
                _check_interrupted()
                # A firewall's verification page goes to the browser as a 403 does: it
                # opens the link as a reader would and runs the page's own check
                # (Figshare's AWS WAF answered every scripted request, 2026-11-08).
                challenged = download is not None and _is_verification_page(response)
                if (response.status == 403 and download is not None) or challenged:
                    evidence = _page_evidence(response) if challenged else {}
                    if callable(getattr(response, "dispose", None)):
                        response.dispose()
                    response = None
                    try:
                        response = _Downloaded(*download(link.url))
                    except (BrowserUnresponsive, UserMarkedNoEntitlement):
                        raise
                    except Exception:
                        if not challenged:
                            raise
                        raise _StillVerifying(evidence)
                    entry["via"] = "browser_download"
                    _check_interrupted()
                content_type = str(response.headers.get("content-type", "") or "")
                length = int(response.headers.get("content-length") or 0)
                if not response.ok:
                    entry.update(status="failed", reason=f"http_{response.status}")
                elif "text/html" in content_type.lower():
                    # A login wall or landing page instead of the file: which one, for the record.
                    # A firewall's human verification page is told apart (Figshare's AWS WAF,
                    # 2026-11-08): the site stopped the request, the file may well exist.
                    entry.update(status="failed", reason="verification_page" if _is_verification_page(response)
                                 else "html_page", **_page_evidence(response))
                else:
                    name = _file_name(link.url, str(response.headers.get("content-disposition", "") or ""), taken,
                                      link.label, content_type)
                    path = target / name
                    temporary = None
                    size = 0
                    try:
                        chunks = response.chunks() if callable(getattr(response, "chunks", None)) else [response.body()]
                        # Which file of how many, its size and how far it has come, on the window's card (user,
                        # 2026-11-26: a big one is seen coming, or seen stopped).
                        with tempfile.NamedTemporaryFile(dir=target, prefix=".supplement-", suffix=".part", delete=False) as fh, \
                                progress_reporter.Transfer("supplement", length, index=index + 1, count=len(unique),
                                                           name=name) as arriving:
                            temporary = Path(fh.name)
                            for chunk in chunks:
                                _check_interrupted()
                                now = clock()
                                if now - started > MAX_COLLECTION_SEC:
                                    raise TimeoutError("attachment collection time budget exhausted")
                                if not chunk:
                                    continue
                                size += len(chunk)
                                fh.write(chunk)
                                arriving.add(len(chunk))
                                last_progress = now
                                if activity is not None:
                                    activity()
                        _check_interrupted()
                        if not size or (length and not response.headers.get("content-encoding") and size != length):
                            entry.update(status="failed", reason="incomplete_body", size=size)
                        else:
                            temporary.replace(path)
                            entry.update(status="saved", file=str(path), size=size,
                                         content_type=content_type.split(";")[0].strip())
                    finally:
                        if temporary is not None:
                            temporary.unlink(missing_ok=True)
            except SupplementTooLarge as exc:
                entry.update(status="skipped", reason="too_large", size=exc.size)
            except _StillVerifying as exc:
                entry.update(status="failed", reason="verification_page", via="browser_download", **exc.evidence)
            except (BrowserUnresponsive, UserMarkedNoEntitlement) as exc:
                stopped_reason = ("batch_stopped" if isinstance(exc, UserStoppedBatch) else
                                  "user_skipped" if isinstance(exc, UserSkippedArticle) else
                                  "user_marked_no_entitlement" if isinstance(exc, UserMarkedNoEntitlement) else
                                  "browser_operation_timeout" if isinstance(exc, BrowserOperationTimeout) else
                                  "browser_unresponsive")
                entry.update(status="skipped" if isinstance(exc, UserMarkedNoEntitlement) else "failed",
                             reason=stopped_reason)
            except Exception as exc:
                # Network exception messages may carry signed URLs or credentials.
                entry.update(status="failed", reason=f"{type(exc).__name__}: attachment transfer failed")
            finally:
                if response is not None and callable(getattr(response, "dispose", None)):
                    response.dispose()
        files.append(entry)
        if entry.get("status") == "saved":
            last_progress = clock()
        manifest_target = manifest_dir or target
        manifest_target.mkdir(parents=True, exist_ok=True)
        manifest = manifest_target / "manifest.json"
        temporary_manifest = manifest.with_suffix(".json.tmp")
        temporary_manifest.write_text(json.dumps({"doi": doi, "files": files}, ensure_ascii=False, indent=2), encoding="utf-8")
        temporary_manifest.replace(manifest)
        if progress is not None:
            progress(sum(1 for f in files if f.get("status") == "saved"))
    return files


def wait_page_parsed(page: Any, result: Any = None) -> None:
    """A page's HTML parsed through before its supplementary files are read (``wait_until_parsed``); a wait is in the
    run log, how long, or that it ran out (no silent 15 s)."""
    outcome, seconds = wait_until_parsed(page)
    if outcome == "waited":
        Events.event(result, "supplements_page_parsed", f"waited {seconds:.1f} s for the rest of the page")
    elif outcome == "script":
        Events.event(result, "supplements_page_parse_script",
                     f"waited {seconds:.1f} s; the rest of the page waits on a script that has not loaded")
    elif outcome == "timed_out":
        Events.event(result, "supplements_page_parse_timeout",
                     f"{seconds:.0f} s without the whole page; its links read as they were")


class Supplements:
    """An article's supplementary files, collected after its main text (``d.supplements``): its page opened in a
    new tab of the logged-in context, the files the adapter lists there (or read on the article page before its PDF)
    fetched with the browser's session (``collect``), a file the browser downloads or shows in its viewer taken from
    a tab of its own.

    Plan §5.4, layer 3: built with the article, the web page, the waits and the FulltextReader, and given the
    downloader's own as functions read when called: the proxy of a browser context (``context_proxy``), the article
    recorded for choosing the adapter (``track_article_for_adapter``), the article's page (``article_url``, which
    CNKI's driver overrides)."""

    def __init__(self, article: Any, webpage: Any, waits: Any, fulltext_reader: Any, *,
                 context_proxy: Callable[[Any], str | None], track_article_for_adapter: Callable[[Any, str], None],
                 article_url: Callable[[str], str]) -> None:
        self.article = article
        self.webpage = webpage
        self.waits = waits
        self.fulltext_reader = fulltext_reader
        self.context_proxy = context_proxy
        self.track_article_for_adapter = track_article_for_adapter
        self.article_url = article_url

    @property
    def adapter(self) -> Any:
        """The current article's adapter (the one Places asks the downloader for)."""
        return self.article.places.adapter

    def _download_in_new_tab(self, page: Any, url: str, *, result: DownloadResult | None = None) -> tuple[Path, str]:
        """Open the file in a new tab, as typed in the address bar, and take what
        the browser downloads. Clicks on the page were flaky after the first
        file (a later file's download never started); new tabs took 8 of 8
        (Taylor & Francis with ego, 2026-11-01)."""
        from .page_activity import transfer

        tab = page.context.new_page()
        path = None
        completed = False
        try:
            activity = getattr(result, "_page_activity", None)
            if activity is not None:
                activity.observe(tab)
            downloads = []
            tab.on("download", lambda item: downloads.append(item))
            deadline = time.monotonic() + 60
            try:
                referer = str(page.url)
                goto_retrying(tab, url, timeout_ms=60_000, wait_until="load",
                              **({"referer": referer} if referer.startswith(("http://", "https://")) else {}))
            except Exception as exc:
                if not _is_browser_error(exc):
                    raise
            with tempfile.NamedTemporaryFile(prefix="papersearch-supplement-", suffix=".part", delete=False) as fh:
                path = Path(fh.name)
            while time.monotonic() < deadline:
                if result is not None:
                    self.waits.user_requests.check_user_decision(result, tab)
                if downloads:
                    download = downloads[0]
                    with transfer(result):
                        download.save_as(str(path))
                    name = download.suggested_filename
                    download.delete()
                    completed = True
                    return path, name
                if self.webpage.pdf_viewer.pdf_viewer_present(tab):
                    # Inline attachments produce no download event. Reuse the
                    # native reader, copying at most 1 MiB across each bridge
                    # call directly to disk, under the attachment size limit.
                    with transfer(result):
                        saved = self.webpage.pdf_viewer.capture_loaded_pdf_viewer(tab, url, output=path, max_bytes=VIEWER_MAX_BYTES)
                    if saved == path:
                        completed = True
                        return path, Path(unquote(urlparse(url).path)).name or "supplement.pdf"
                tab.wait_for_timeout(min(250, max(1, int((deadline - time.monotonic()) * 1000))))
            raise TimeoutError("attachment download or native PDF was not ready")
        finally:
            if path is not None and not completed:
                path.unlink(missing_ok=True)
            tab.close()

    def collect_supplements(self, context: Any, doi: str, output_dir: Path,
                            result: "DownloadResult", *, manifest_dir: Path | None = None) -> list[dict[str, Any]]:
        """Open the article page in a new tab of ``context`` (already logged in)
        and download every supplementary file the adapter lists there."""
        from .supplement_transfer import browser_request

        self.article.paper.run_dir = manifest_dir or self.article.paper.run_dir
        self.article.events.phase(result, "supplements")
        main_state = result.state
        progress_reporter.update(part="supplements", supplements_saved=0, supplements_total=None)
        try:
            page = context.new_page()
        except Exception as exc:
            if not _is_browser_error(exc):
                raise
            # The browser was closed meanwhile (during the login wait, SID Symposium
            # Digest 2026-11-02): no supplements, and the article keeps its result.
            self.article.events.event(result, "supplements_skipped", f"browser closed: {type(exc).__name__}")
            return [{"status": "skipped", "reason": "browser_closed", "url": "", "label": ""}]
        user_watch = self.waits.user_requests.start_user_watch(page, result)
        try:
            with watchdog.operation(self.waits.deadlines.page_wait_sec, "supplement_discovery"):
                self.track_article_for_adapter(page, doi)
                links: list = []
                # The journal's own article page the main text came from (cell.com,
                # journal-of-hepatology.eu) lists every file it has: no detour to the
                # platform, also when it lists none.
                final_url = str(getattr(result, "final_url", "") or "")
                own_page = [final_url] if final_url and self.adapter.is_article_page_url(final_url) else []
                candidates = self.adapter.supplements_page_urls(doi) or [self.article_url(doi)]
                incomplete = ""
                listed = getattr(result, "_listed_supplements", None)
                if listed is not None:
                    # Read on the article page before its PDF: no second load (none when it
                    # listed none: Optica's articles without any, 8 to 27 s each, 2026-11-26).
                    links = list(listed)
                    self.article.events.event(result, "supplements_listed_on_article", str(len(links)))
                for url in ([] if listed is not None else dict.fromkeys(own_page + candidates)):
                    open_page(page, url, timeout_ms=60_000)
                    if self.webpage.kinds.challenge_shell(page) or self.webpage.kinds.is_challenge_page(page):
                        if not self._passed_verification(page, result):
                            self.article.events.event(result, "supplements_failed", "verification not completed")
                            return [{"status": "failed", "reason": "challenge_timeout", "url": url, "label": ""}]
                    settle(page, 2_000)
                    while True:
                        # The initial check can finish on a blank redirect, and
                        # the adapter can trigger a later navigation. Neither is
                        # evidence that the article has no supplementary files.
                        self.waits.navigation.wait_for_page_text(page, result)
                        if not self._passed_verification(page, result):
                            self.article.events.event(result, "supplements_failed", "verification not completed")
                            return [{"status": "failed", "reason": "challenge_timeout", "url": url, "label": ""}]
                        self.waits.navigation.wait_for_page_text(page, result)
                        if self.webpage.kinds.challenge_shell(page) or self.webpage.kinds.is_challenge_page(page):
                            continue
                        links = self._settled_supplement_links(page, doi, result)
                        if not (self.webpage.kinds.challenge_shell(page) or self.webpage.kinds.is_challenge_page(page)):
                            break
                    self.webpage.access.snapshot(page, result, "supplements page")
                    if links is None:
                        self.article.events.event(result, "supplements_not_supported", self.article.settings.profile.name)
                        return [{"status": "skipped", "reason": "supplements_not_supported", "url": url, "label": ""}]
                    # An identity-provider redirect can finish after verification.
                    # An empty login page is no evidence about the article's files.
                    limited = "" if links else self.webpage.kinds.site_limit_text(page)
                    if limited:  # the site's limit on requests, not a page without files (PLOS's 429, 2026-12-10)
                        incomplete = f"http_429: {limited[:160]}"
                        continue  # its other pages may answer
                    if not links:
                        again, server = self._past_server_error(page, doi, url, result)
                        if server:
                            incomplete = f"publisher_temporarily_unavailable: {server[:160]}"
                            continue  # its other pages may answer
                        links = again or links
                    if not links and self.article.places.is_auth_page(str(getattr(page, "url", "") or "")):
                        incomplete = "login_required"
                        continue  # The next journal/platform entry may still work.
                    closed = self._closed_to_a_visit_for_files(page) if not links else ""
                    if closed:
                        incomplete = f"login_required: {closed}"
                        continue
                    incomplete = ""
                    if links or url in own_page:
                        break
                if incomplete:
                    self.article.events.event(result, "supplements_failed", incomplete)
                    return [{"status": "failed", "reason": incomplete.split(":", 1)[0], "url": "", "label": ""}]
                self.article.events.event(result, "supplements_found", str(len(links)))
                progress_reporter.update(supplements_total=len(links))
            if self.article.settings.config.get("fulltext") and listed is None:
                # --fulltext on a visit for the attachments alone: the article page it opened (none
                # was when the files were read before the PDF: a blank tab is no page to read).
                self.fulltext_reader.remember_fulltext_page(page, doi, result)
            files = []
            if links:
                with browser_request(page, self.article.settings.config, proxy=self.context_proxy(context)) as request:
                    files = collect(request, links, Path(output_dir), doi,
                                                manifest_dir=manifest_dir,
                                                target_dir=Path(output_dir) / "supplements" if self.article.settings.config.get("diagnostics_dir") else None,
                                                download=lambda url: self._download_in_new_tab(page, url, result=result),
                                                activity=user_watch.activity.progress,
                                                progress=lambda saved: progress_reporter.update(supplements_saved=saved))
            saved = sum(1 for f in files if f.get("status") == "saved")
            self.article.events.event(result, "supplements_saved", f"{saved}/{len(files)}")
            return files
        except PublisherContentError as exc:
            # The site's server failing (PublisherServerError: its error page, a verification passed and never answered) is
            # tried again later; the publisher's own content error is not.
            self.article.events.event(result, "supplements_failed", str(exc))
            reason = "publisher_temporarily_unavailable" if isinstance(exc, PublisherServerError) else "publisher_content_error"
            return [{"status": "failed", "reason": reason, "url": "", "label": ""}]
        except watchdog.BrowserUnresponsive as exc:
            reason = ("browser_operation_timeout" if isinstance(exc, watchdog.BrowserOperationTimeout)
                      else "browser_unresponsive")
            self.article.events.event(result, "supplements_failed", reason)
            return [{"status": "failed", "reason": reason, "url": "", "label": ""}]
        except UserMarkedNoEntitlement as exc:
            reason = ("batch_stopped" if isinstance(exc, UserStoppedBatch) else
                      "user_skipped" if isinstance(exc, UserSkippedArticle) else "user_marked_no_entitlement")
            self.article.events.event(result, "supplements_skipped", reason)
            if not result.ok:
                result.reason = result.state = reason
            return [{"status": "skipped", "reason": reason, "url": "", "label": ""}]
        except PublisherAccessBlocked as blocked:
            # The publisher paused access (BJSM, 2026-11-01): the article ends as
            # blocked when its main text failed, so the batch stops as for any block.
            self.article.events.event(result, "publisher_access_blocked", f"supplements: {str(blocked)[:300]}")
            self.webpage.access.snapshot(page, result, "supplements: publisher access blocked")
            if not result.ok:
                result.reason = result.state = "publisher_access_blocked"
            return [{"status": "failed", "reason": "publisher_access_blocked", "url": "", "label": ""}]
        except Exception as exc:
            if not _is_browser_error(exc):
                raise
            self.article.events.event(result, "supplements_failed", f"{type(exc).__name__}: {str(exc)[:160]}")
            # The site did not answer, not the error's class name ("Error": pubs.acs.org
            # closed the connection on every try, Windows 2026-11-07).
            reason = "publisher_unreachable" if _is_network_failure(exc) else type(exc).__name__
            return [{"status": "failed", "reason": reason, "url": "", "label": ""}]
        finally:
            user_watch.set()
            watchdog.clear_interrupt()
            if result.ok:
                result.state = main_state
            self.article.events.close_phase(result)
            try:
                page.close()
            except Exception:
                pass

    def files_of_visit(self, downloader: Any, context: Any, batch: Any, record: Any, output_dir: Path, result: Any,
                       run_dir: Path) -> list:
        """The article's files (``collect_supplements``). The article page closed to a visit for its files alone
        (``_closed_to_a_visit_for_files``): the download's own steps up to the article's access first (``login``: the
        school's login, no PDF), then the files again; without access after it, they fail with the login's reason
        (``entitlement_missing``: 没权限, the batch's other saved schools tried at its end; Windows 2026-12-10, OUP and
        another site said 没有附录 behind their paywalls). Once a visit."""
        files = self.collect_supplements(context, record.doi, output_dir, result, manifest_dir=run_dir)
        if not (str(self.article.settings.config.get("supplements") or "") == "only" and len(files) == 1
                and files[0].get("status") == "failed" and files[0].get("reason") == "login_required"):
            return files
        with self.article.settings.access_only():
            signed = downloader.fetch_one(batch.page if batch is not None else context, record, run_dir)
        result.events.extend(signed.events)  # what the login did, in the files' record
        if signed.state != "access_ready":
            return [{"status": "failed", "reason": signed.reason or signed.state or "login_required", "url": "", "label": ""}]
        return self.collect_supplements(context, record.doi, output_dir, result, manifest_dir=run_dir)

    def _passed_verification(self, page: Any, result: Any) -> bool:
        """A verification on the page read for the files, waited out on its own time (its deadline): not on the 60 s
        the step has to find them (ACS, wintest44 2026-12-10: Cloudflare's check took 28 s of them, the step ran out
        of time as browser_operation_timeout). The step's time goes on after it."""
        with watchdog.pause_operation():
            return self.waits.verification.wait_for_challenge(page, result)

    def _past_server_error(self, page: Any, doi: str, url: str, result: Any) -> tuple[list | None, str]:
        """The page read for the files is the publisher's error page (PLOS behind Google's front end, 2026-12-10: its
        502 page counted no file, 没有附录, while each article had 1 to 38): opened once more after 5 s. ``(files, "")``
        when it answers then, ``(None, its words)`` when the error stays, ``(None, "")`` for any other page."""
        error = self.waits.navigation.server_error_text(page)
        if not error:
            return None, ""
        self.article.events.event(result, "gateway_error_page", error[:160])
        time.sleep(5)  # the publisher's server did not answer: a moment before asking again
        open_page(page, url, timeout_ms=60_000)
        settle(page, 2_000)
        self.waits.navigation.wait_for_page_text(page, result)
        error = self.waits.navigation.server_error_text(page)
        return (None, error) if error else (self._settled_supplement_links(page, doi, result), "")

    def _closed_to_a_visit_for_files(self, page: Any) -> str:
        """On a visit for the files alone (no school login before it), why the article page listing none shows no access
        (``PageAccess.access_decision``): a paywall, an abstract-only view, the site's signed-out page; "" otherwise.
        Its files may be behind it: not 没有附录 (Windows 2026-12-10: OUP's "You do not currently have access to this
        article." and another site's preview said so, and 15 minutes later, the publisher's session still in the browser, each
        article had a file)."""
        if str(self.article.settings.config.get("supplements") or "") != "only":
            return ""
        verdict, basis, evidence = self.webpage.access.access_decision(page)
        return f"{basis}: {evidence}"[:200] if verdict == access_rules.OUT and basis != "login_page" else ""

    def _settled_supplement_links(self, page: Any, doi: str, result: Any = None) -> Any:
        """The adapter's links once the page has stopped navigating (ScienceDirect
        moves /pii/ to /abs/pii/ by script after the document has loaded). A site
        without a rule of its own gets the shared one (``page_supplements``); a
        Figshare resource set aside is recorded on ``result``, not returned."""
        wait_page_parsed(page, result)
        for attempt in range(3):
            try:
                from .page_supplements import listed_files

                own = self.adapter.supplement_links(page, doi)
                if own is None:
                    own = listed_files(page, doi) or None
                external = page_rules.external_supplement_links(page, doi)
                if result is not None:
                    for link in external or ():
                        if link.set_aside:
                            self.article.events.event(result, "supplements_set_aside", f"{link.set_aside} {link.url}")
                external = [link for link in external or () if not link.set_aside] or None
                if own and external and result is not None:
                    # The page's own files listed: a shared repository's resource that could not be read is another place
                    # of the files, not one missing (PLOS, 2026-12-10: Figshare's API refusing this network, every paper
                    # said 附录未下全 though its own S files were all saved). Only without the page's own is it said.
                    for link in external:
                        if link.error:
                            self.article.events.event(result, "supplements_external_unread", f"{link.error} {link.url}")
                    external = [link for link in external if not link.error] or None
                if own is None and external is None:
                    # No rule found files, but the page itself may say there are none.
                    return [] if page_rules.declares_no_supplements(page, doi) else None
                return list(dict.fromkeys([*(own or []), *(external or [])]))
            except Exception as exc:
                if (attempt == 2 or not _is_browser_error(exc)
                        or "Execution context was destroyed" not in str(exc)):
                    raise
                page.wait_for_load_state("domcontentloaded", timeout=30_000)
                settle(page, 2_000)
        return None
