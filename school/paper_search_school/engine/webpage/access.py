"""What the page says about access to the article (``d.webpage.access``), and the page's record when a step needs
one: signed in or out, the institution's session (and whether it names another school), no entitlement after a
login, the article's own page or another, open access; snapshots of the page and the diagnostic files of a failure.

Part of the web page (plan §5.4, layer 1): it reads the page (through ``controls`` and ``kinds``) and the article,
writes the article's record and diagnostics, never waits and never asks the user."""

from __future__ import annotations

import csv
import json
import re
from dataclasses import asdict
from datetime import datetime
from pathlib import Path
from types import SimpleNamespace
from typing import Any, Callable
from urllib.parse import unquote

from ...browser import user_turn
from ...diagnostics.download_diagnostics import serialize_download_result
from ...extractors import pdf_extractor
from .. import access_rules
from ..article.places import Places
from ..batch_common import (ArticleNotYetPublished, DownloadResult, PaperRecord, _ACCESS_GATE_JS, _is_browser_error,
                            safe_name)
from .kinds import PageKinds


class PageAccess:
    """What the page says about access, and its snapshots and diagnostic files (see the module)."""

    def __init__(self, article: Any, webpage: Any, browser: Callable[[], dict] | None = None) -> None:
        self.article = article
        self.webpage = webpage
        self._browser = browser

    @property
    def browser(self) -> dict:
        """The browser this run uses (the downloader's ``browser``, set when it starts), for the diagnostic files."""
        return self._browser() if self._browser is not None else {}

    @property
    def adapter(self) -> Any:
        """The current article's adapter (the one Places asks the downloader for)."""
        return self.article.places.adapter

    # A few pictures per article, at its decision points: not subscribed, no login
    # entry, a PDF attempt that failed, waiting for the user, a stopped login.
    MAX_SNAPSHOTS = 5

    def snapshot(self, page: Any, result: DownloadResult | None, why: str) -> None:
        """The page's URL and title, and a small picture of the window with every
        form field masked (never their values), in the article's diagnostics folder."""
        from ...browser import watchdog
        if watchdog.fired:
            return
        if (result is None or len(result.snapshots) >= self.MAX_SNAPSHOTS
                or (self.article.settings.config.get("supplements") == "with" and len(result.snapshots) >= self.MAX_SNAPSHOTS - 1
                    and not why.startswith("supplements"))):
            return
        url = str(getattr(page, "url", "") or "")
        entry = {"at": datetime.now().strftime("%H:%M:%S"), "why": why, "url": url[:500],
                 "title": self.webpage.controls.title(page)[:200]}
        run_dir = self.article.paper.run_dir
        if run_dir is not None:
            folder = Path(run_dir) / "diagnostics" / safe_name(result.doi)
            path = folder / f"snapshot-{len(result.snapshots) + 1}-{re.sub(r'[^a-z0-9]+', '-', why.lower())[:40]}.jpg"
            from ...diagnostics.page_snapshot import capture_structure, masked_screenshot
            entry.update(capture_structure(page, path.with_suffix(".html"), self.article.settings.config))
            entry.update(masked_screenshot(page, path))
        result.snapshots.append(entry)
        self.article.events.event(result, "snapshot", f"{why} | {url[:160]} | {entry['title'][:80]}")

    def drop_snapshot_pictures(self, result: DownloadResult) -> None:
        """A successful article keeps its snapshots' URLs and titles, not their
        pictures (the live preview's frames go the same way)."""
        for entry in result.snapshots:
            for key in ("screenshot", "html"):
                artifact = entry.pop(key, None)
                if artifact:
                    Path(artifact).unlink(missing_ok=True)

    def write_diagnostic(self, page: Any, result: DownloadResult, run_dir: Path) -> None:
        diag_dir = run_dir / "diagnostics" / safe_name(result.doi)
        diag_dir.mkdir(parents=True, exist_ok=True)
        self.article.events.close_phase(result)
        if (result.state == "institution_pdf_entitlement_missing"
                and not any(e["state"] == "entitlement_denied" for e in result.events)):
            # The evidence for "no access" (ADR 0012): the page's own words.
            self.article.events.event(result, "entitlement_denied", self.denial_line(page))
        # Persist fixed classifications, without changing the live workflow state.
        packet = serialize_download_result({**asdict(result),
            "final_url": getattr(page, "url", result.final_url)}, diagnostic=True)
        import platform
        packet["capture_system"] = platform.system()
        packet["adapter"] = type(self.adapter).__name__
        packet["browser"] = getattr(self, "browser", {})
        from ...browser import watchdog
        stopped = bool(watchdog.fired) or result.state in {
            "browser_unresponsive", "browser_operation_timeout", "user_skipped", "batch_stopped", "user_marked_no_entitlement"}
        if stopped:
            packet["access_state"], packet["access_evidence"] = "unknown", ["probe skipped: item stopped"]
        else:
            try:
                packet["access_state"], packet["access_evidence"] = self._access_state(page)
            except Exception as exc:
                packet["access_state"], packet["access_evidence"] = "unknown", [f"probe failed: {type(exc).__name__}"]
        packet_path = diag_dir / "diagnostic.json"
        if not stopped and result.reason != "publisher_access_blocked":
            from ...diagnostics.page_snapshot import capture_structure, masked_screenshot
            pages = []
            try:
                pages = [p for p in list(page.context.pages) if p is not page and not p.is_closed()][:2]
            except Exception:
                pass  # The working page is still captured; no other tab is known.
            packet["pages"] = []
            for index, tab in enumerate([page] + pages):
                stem = "screenshot" if index == 0 else f"screenshot-tab{index}"
                row = {"url": str(getattr(tab, "url", "") or ""), "title": self.webpage.controls.title(tab)[:200], "why": "download failed"}
                row.update(capture_structure(tab, diag_dir / f"{stem}.html", self.article.settings.config))
                if self.adapter.diagnostic_screenshots:
                    row.update(masked_screenshot(tab, diag_dir / f"{stem}.png"))
                packet["pages"].append(row)
        packet_path.write_text(json.dumps(packet, ensure_ascii=False, indent=2), encoding="utf-8")
        result.diagnostic_path = str(packet_path)

    def denial_line(self, page: Any) -> str:
        """The page's denial (access_rules.denial_evidence), else its offer, for the
        diagnostic, and why it is the school's: ``denial line: "<the page's words>"
        (after this item's school login)``."""
        try:
            snap = self.access_snapshot(page)
        except Exception:
            return ""  # a probe for the diagnostic; the failure is reported either way
        evidence, named = access_rules.denial_evidence(snap.url, snap.lines, snap.probe)
        if not evidence:
            # An offer decided, the school signed in (``PageAccess.no_access_after_login``: NEJM Catalyst's
            # "Get Access", Taylor & Francis's "Purchase options"): its words, not "nothing saved".
            offer = access_rules.offer_evidence(snap.lines, snap.probe, gate=False)
            evidence = f'offer: "{offer}"' if offer else ""
        if not evidence:
            return ""
        try:
            whose = ("after this item's school login" if self.article.places.school_login_done()
                     else "the institution's session" if self.institution_session(page, snap) == "ours"
                     else "names the configured school" if named and self.article.places.names_configured_school(named) else "")
        except Exception:
            whose = ""
        return f"{evidence} ({whose})" if whose else evidence

    def write_complete_artifacts(
        self,
        records: list[PaperRecord],
        results: list[DownloadResult],
        run_dir: Path,
        *,
        missing_reasons: dict[str, str] | None = None,
    ) -> dict[str, Any]:
        complete_dir = run_dir / "complete"
        pdf_dir = complete_dir / "pdfs"
        pdf_dir.mkdir(parents=True, exist_ok=True)
        missing_reasons = missing_reasons or {}
        result_by_doi = {result.doi.lower(): result for result in results if result.ok}
        manifest: list[dict[str, Any]] = []

        for record in records:
            result = result_by_doi.get(record.doi.lower())
            item = {
                "doi": record.doi,
                "published": record.published,
                "title": record.title,
                "status": "missing",
                "reason": missing_reasons.get(record.doi.lower(), ""),
                "pdf_path": "",
                "size_bytes": 0,
                "text_length": 0,
                "verified_match": False,
            }
            if result and result.pdf_path:
                src = Path(result.pdf_path)
                dst = pdf_dir / src.name
                if src.exists():
                    dst.write_bytes(src.read_bytes())
                    text = pdf_extractor.extract_text(dst)
                    verified_match = self.article.identity.text_matches_record(text, record, fallback_title=result.title)
                    item.update(
                        {
                            "status": "success" if verified_match else "unverified",
                            "reason": result.reason,
                            "pdf_path": str(dst),
                            "size_bytes": dst.stat().st_size,
                            "text_length": len(text or ""),
                            "verified_match": verified_match,
                        }
                    )
            manifest.append(item)

        complete_dir.mkdir(parents=True, exist_ok=True)
        # Keep the generated local PDF path for the batch consumer. Never copy
        # observed browser titles, URLs, exception text, or event payloads here.
        public_manifest = []
        for item in manifest:
            packet = serialize_download_result(item, include_events=False)
            packet["pdf_path"] = item["pdf_path"]
            public_manifest.append(packet)
        (complete_dir / "manifest.json").write_text(
            json.dumps(public_manifest, ensure_ascii=False, indent=2),
            encoding="utf-8",
        )
        with (complete_dir / "manifest.csv").open("w", newline="", encoding="utf-8-sig") as handle:
            fields = list(serialize_download_result({}, include_events=False)) + ["pdf_path"]
            writer = csv.DictWriter(handle, fieldnames=fields)
            writer.writeheader()
            writer.writerows(public_manifest)

        return {
            "count": len(manifest),
            "success": sum(1 for item in manifest if item["status"] == "success"),
            "missing": sum(1 for item in manifest if item["status"] == "missing"),
            "unverified": sum(1 for item in manifest if item["status"] == "unverified"),
            "verified_match": sum(1 for item in manifest if item["verified_match"]),
            "pdf_dir": str(pdf_dir),
            "manifest": str(complete_dir / "manifest.csv"),
        }

    # Labels that name no institution; never treated as a remembered school.
    GENERIC_INSTITUTION_LABELS = frozenset({
        "your institution", "your organization", "your organisation", "another organization",
        "another organisation", "another institution", "university", "institution",
    })

    def pdf_first_unless_signed_out(self, page: Any, result: DownloadResult,
                                   snapshot: SimpleNamespace | None = None) -> bool:
        """True unless the page says the reader is signed out (access_rules OUT).

        With the institution's session, or an open-access article, the PDF is
        taken. With nothing either way, or with only the reader's access (also
        a personal account's or ClinicalKey's, J Hepatol 2026-10-31), the PDF is
        tried first and the school's login follows once if it fails (batch.py).

        Open to all (a badge or licence the access rule read, or the page's own
        metadata saying so: ``_open_access_signal``): the PDF is taken with no school
        login after it, unless its entry asks for access (batch.py)."""
        result._open_access_current = False
        verdict, basis, evidence = self.access_decision(page, snapshot) if snapshot is not None else self.access_decision(page)
        if verdict != access_rules.UNKNOWN:
            detail = f"{verdict} ({basis}): {evidence}"[:240]
            if next((e["detail"] for e in reversed(result.events) if e["state"] == "access_decision"), None) != detail:
                self.article.events.event(result, "access_decision", detail)
        if verdict == access_rules.OUT:
            return False
        open_to_all = (evidence if basis == "reader" and access_rules.OPEN_TO_ALL.search(evidence.split("badge: ", 1)[-1])
                       else "")
        if not open_to_all and basis != "session":
            # Said in the page's metadata only (an open article whose page shows no badge).
            open_to_all = self._open_access_signal(page)
            if open_to_all and not any(e["state"] == "open_access_signal" and e.get("detail") == open_to_all
                                       for e in result.events):
                self.article.events.event(result, "open_access_signal", open_to_all)
        result._open_access_current = bool(open_to_all)
        if open_to_all:
            # Kept past navigation: batch.py's login after a gated PDF entry, and the
            # login for a page read without its full text (_fulltext_after_login_only).
            result._taken_as_open = open_to_all
        if (basis != "session" and not open_to_all and not getattr(result, "_pdf_first", False)
                and not self.article.places.school_login_done()):
            result._pdf_first = True
            self.article.events.event(result, "access_unknown_pdf_first",
                                      f"reader access without the institution's session: {evidence}" if verdict == access_rules.IN
                                      else f"no access evidence either way; {self._checks_found_nothing(page, evidence)}")
        return True

    def _checks_found_nothing(self, page: Any, unread: str = "") -> str:
        """What the access rule looked for on a page that said nothing either way;
        ``unread`` (``PageAccess.access_snapshot``): its text could not be read, and only its
        elements were looked at."""
        try:
            probe = self._access_probe(page)
        except Exception:
            probe = {}  # a record only
        labels = ", ".join(str(label)[:40] for label in (probe.get("labels") or ())[:3]) or "none"
        badges = ", ".join(str(badge)[:30] for badge in (probe.get("badges") or ())[:3]) or "none"
        if unread:
            return (f"{unread}; only the page's elements were checked: institution labels ({labels}), "
                    f"badges ({badges}), offers and gates none")
        return (f"checked: login page no; institution session no (labels: {labels}); abstract-only view no; "
                f"reader access no (badges: {badges}; no licence or full-text sections); "
                f"{type(self.adapter).__name__} page rule none; password field, denial line, offer or gate none")

    def decision_text(self, page: Any) -> str:
        """The page and the access rule that judged it: ``<url> | out (closed): Buy this article``."""
        url = str(getattr(page, "url", "") or "")
        try:
            verdict, basis, evidence = self.access_decision(page)
        except Exception as exc:
            if not _is_browser_error(exc):
                raise
            return url[:200]
        return f"{url[:200]} | {verdict} ({basis or 'no rule'}): {evidence[:160]}"

    @staticmethod
    def access_gate_visible(page: Any) -> bool:
        try:
            return page.evaluate(_ACCESS_GATE_JS) is True
        except Exception as exc:
            if not _is_browser_error(exc):
                raise
            return False

    def on_this_article(self, page: Any, result: DownloadResult) -> bool:
        """The tab shows this item's article: its address names the DOI, or the PII
        or article id of a page this item already had as its article (``final_url``,
        where its login started), or the page's citation metadata names the DOI."""
        url = str(getattr(page, "url", "") or "")
        if self.article.identity.url_matches_record(url, result.doi):
            return True
        address = unquote(url).lower()
        had = [result.final_url] + [str(e.get("detail") or "") for e in result.events if e["state"] == "sso_start"]
        doi = result.doi.lower()
        for known in dict.fromkeys(u for u in had if u.startswith("http") and self.article.identity.is_success_article_url(u)):
            if any(key in address for key in self.article.identity.article_keys(known, doi)):
                return True
        return doi in self.article.identity.citation_dois(page)

    def sent_to_another_article(self, page: Any, result: DownloadResult) -> bool:
        """In a batch whose windows run at once, the page's citation metadata names an article, and not this one
        (any publisher; its DOI, or a version of it, ``….3``, counts as this one): another window's verification
        sent this one on (browser/site_verification.py). One window at a time never looks."""
        if not user_turn.active():
            return False
        doi = result.doi.lower()
        dois = self.article.identity.citation_dois(page)
        return bool(dois) and not any(
            found == doi or found.startswith(doi + ".") or doi.startswith(found + ".") for found in dois)

    def _access_probe(self, page: Any) -> dict:
        """The page's labels, badges, access boxes and fields (access_rules.PROBE_JS)."""
        try:
            probe = page.evaluate(access_rules.PROBE_JS)
        except Exception as exc:
            if not _is_browser_error(exc):
                raise
            return {}
        return probe if isinstance(probe, dict) else {}

    def _open_access_signal(self, page: Any) -> str:
        """The page's own word that its article is open to all (access_rules.OPEN_SIGNS_JS:
        a Creative Commons licence in its metadata or licence block, a world-readable
        flag); "" without, or when the page cannot be read."""
        try:
            return access_rules.open_access_evidence(page.evaluate(access_rules.OPEN_SIGNS_JS))
        except Exception as exc:
            if not _is_browser_error(exc):
                raise
            return ""

    def access_snapshot(self, page: Any) -> SimpleNamespace:
        """The page's whole visible text, by lines, and its probe, read once. Text the
        browser could not give (the page navigating) is said so in ``unreadable``:
        a page not read is not a page without evidence (review 2026-11-02)."""
        from ...browser.preview import observe_page
        observe_page(page)
        unreadable = ""
        try:
            text = page.locator("body").inner_text(timeout=3_000)
        except Exception as exc:
            if not _is_browser_error(exc):
                raise
            text = ""
            unreadable = f"page text unreadable ({type(exc).__name__}: {(str(exc).splitlines() or [''])[0][:120]})"
        text = text if isinstance(text, str) else ""
        return SimpleNamespace(url=str(getattr(page, "url", "") or ""), text=text, unreadable=unreadable,
                               lines=access_rules.lines_of(text), probe=self._access_probe(page))

    def access_decision(self, page: Any, snapshot: SimpleNamespace | None = None) -> tuple[str, str, str]:
        """``(verdict, basis, evidence)`` for the page (access_rules), in this order:
        out on a login, IdP or chooser page (basis ``login_page``); in with the
        institution's session (``session``); out on an abstract-only view
        (``abstract``); in when the page lets the reader read (``reader``); the
        adapter's own rule for a page type it knows (``site``); out on a password
        field, a denial or an offer (``closed``); otherwise unknown (the PDF decides),
        whose evidence says when the page's text could not be read."""
        url = str(getattr(page, "url", "") or "")
        if self.article.places.is_auth_page(url):
            return access_rules.OUT, "login_page", url[:160]
        snap = snapshot or self.access_snapshot(page)
        if access_rules.not_yet_published(str(getattr(snap, "text", "") or "")):
            raise ArticleNotYetPublished(url[:160])
        if self.institution_session(page, snap) == "ours":
            names = access_rules.session_names(snap.lines)
            label = next((str(l) for l in snap.probe.get("labels") or () if not access_rules.is_generic_label(str(l))), "")
            return access_rules.IN, "session", (f"session line: {names[0]}" if names else f"institution label: {label}")[:200]
        if access_rules.abstract_only(url):
            return access_rules.OUT, "abstract", url[:160]
        reader = access_rules.reader_access(snap.lines, snap.text, snap.probe)
        if reader:
            return access_rules.IN, "reader", reader
        special = self.adapter.looks_logged_out(page, url, " ".join(snap.text.split()).lower())
        if special is not None:
            return (access_rules.OUT if special else access_rules.IN), "site", type(self.adapter).__name__
        closed = (("password field" if snap.probe.get("password") else "")
                  or access_rules.denial_evidence(url, snap.lines, snap.probe)[0]
                  or access_rules.offer_evidence(snap.lines, snap.probe))
        if closed:
            return access_rules.OUT, "closed", closed
        return access_rules.UNKNOWN, "", getattr(snap, "unreadable", "")

    def access_verdict(self, page: Any, snapshot: SimpleNamespace | None = None) -> str:
        """``in``, ``out`` or ``unknown`` (``PageAccess.access_decision``)."""
        return self.access_decision(page, snapshot)[0]

    def looks_logged_out(self, page: Any) -> bool:
        return self.access_verdict(page) == access_rules.OUT

    def article_access_available(self, page: Any) -> bool:
        """The article page no longer says the reader is signed out: the PDF
        decides. In the login that follows a failed PDF, only the institution's
        session or a completed login round trip count, and on the site the adapter
        sent the login to (``Places.on_login_site``) also access every reader has there
        (``access_rules.OPEN_TO_ALL``: an open-access badge or licence): that page is
        not the one whose PDF failed. Not "Full text access" alone: ScienceDirect
        shows it for full text through ClinicalKey or a personal account, with no PDF
        (J Hepatol, 2026-10-31), and the school's login there is still to be done."""
        # A verification/error page can retain the exact article URL. Its
        # lack of a sign-in button is not evidence of full-text access.
        if page.is_closed() is True:
            return False
        self.webpage.kinds.raise_on_publisher_content_error(page)
        if self.webpage.kinds.is_challenge_page(page):
            return False
        if self.institution_pdf_entitlement_missing(page):
            return False
        url = str(getattr(page, "url", "") or "")
        if not self.article.identity.is_success_article_url(url):
            return False
        verdict, basis, evidence = self.access_decision(page)
        if verdict == access_rules.OUT:
            return False
        if basis == "session" or self.article.places.school_login_done():
            return True
        # The login that follows a failed PDF waits for the school's login itself.
        result = self.article.paper.item_result
        if not getattr(result, "_pdf_retry_login", False):
            return True
        # Its sign-in sent to this article on another site, open to every reader there:
        # the PDF is taken there (ScienceDirect's "Open access" for jacc.org's 403, 2026-11-23).
        if (verdict != access_rules.IN or not access_rules.OPEN_TO_ALL.search(evidence.split("badge: ", 1)[-1])
                or not self.article.places.on_login_site(page, result)):
            return False
        if not any(e["state"] == "login_site_article_readable" for e in result.events):
            self.article.events.event(result, "login_site_article_readable", f"{url[:160]} | {verdict} ({basis}): {evidence[:160]}")
        return True

    def institution_pdf_entitlement_missing(self, page: Any, snapshot: SimpleNamespace | None = None) -> bool:
        """The article page denies access (access_rules.denial_evidence) to a
        reader who is the institution: its session shows, this item has been
        through the school's login, or the denial names the configured school."""
        url = str(getattr(page, "url", "") or "")
        if not self.article.identity.is_success_article_url(url) or self.article.places.is_auth_page(url):
            return False
        if snapshot is None and self.webpage.kinds.is_challenge_page(page):
            return False
        snap = snapshot or self.access_snapshot(page)
        evidence, named = access_rules.denial_evidence(url, snap.lines, snap.probe)
        if not evidence:
            return False
        # A supplied snapshot already rules out a denial without live reads.
        # Only a possible denial needs the verification guard; re-reading a
        # slow article here otherwise delays even confirmed public access.
        if snapshot is not None and self.webpage.kinds.is_challenge_page(page):
            return False
        if self.article.places.school_login_done() or self.institution_session(page, snap) == "ours":
            return True
        return bool(named) and self.article.places.names_configured_school(named)

    def no_access_after_login(self, page: Any, result: DownloadResult, *, session_shown: bool = False) -> str:
        """Evidence that the article page, after this item's school login (or with
        the school's session shown on it, ``session_shown``: signed in by an earlier
        item), still denies the article, shows only its abstract, offers it for sale
        or is the site's signed-out page type; "" otherwise, and while the site's own
        login pages remain to be opened (an Elsevier journal's site signs in on itself,
        then on ScienceDirect) or the login site's own article remains to be tried
        (``Login.return_from_login_site``). Not the "Access through <school>" gate: that
        is a remembered school not signed in on this site."""
        url = str(getattr(page, "url", "") or "")
        if (not self.article.identity.is_success_article_url(url) or self.article.places.is_auth_page(url)
                or self.webpage.kinds.is_challenge_page(page) or not (session_shown or self.article.places.school_login_done())):
            return ""
        opened = {e.get("detail") for e in result.events if e["state"] == "login_page_opened"}
        if any(target not in opened for target in self.adapter.login_page_urls(page)):
            return ""
        if getattr(result, "_login_site_fallback", ""):
            # Back on the journal's site after signing in on the login site: only its
            # abstract there, and the login site's article not tried yet. jacc.org's
            # abstract after ScienceDirect's login ended the item before the fallback
            # took ScienceDirect's PDF (2026-11-03).
            return ""
        snap = self.access_snapshot(page)
        if access_rules.reader_access(snap.lines, snap.text, snap.probe):
            return ""
        denial = access_rules.denial_evidence(url, snap.lines, snap.probe)[0]
        if denial:
            return denial
        if access_rules.abstract_only(url):
            return f"abstract-only view: {url[:160]}"
        offer = access_rules.offer_evidence(snap.lines, snap.probe, gate=False)
        if offer:
            return offer
        # The site's own signed-out page type (Atypon's access box still offering
        # this article's institution login).
        if self.adapter.looks_logged_out(page, url, " ".join(snap.text.split()).lower()) is True:
            return f"{type(self.adapter).__name__}: still shown without access"
        return ""

    def denied_after_login(self, page: Any) -> bool:
        """After this item's school login the PDF request ended on a denial address
        (Thieme sends it to its login page with type=auth_denied)."""
        url = str(getattr(page, "url", "") or "").lower()
        return self.article.places.school_login_done() and any(marker in url for marker in access_rules.DENIAL_URL_MARKERS)

    def _session_names_other_institution(self, label: str) -> bool:
        """Login state E: the publisher's session names an institution that is not
        the configured school ("Brought to you by: Other University").

        Without a configured school, or once this paper has chosen the school
        itself, the session is accepted: a publisher's abbreviation must not send
        the paper round the login again."""
        label = " ".join(str(label or "").translate(Places.QUOTES).split()).lower().strip(" .,:;")
        if (not self.article.places.school_names() or not re.search(r"[^\W\d_]{2}", label)
                or label in self.GENERIC_INSTITUTION_LABELS):
            return False
        result = self.article.paper.item_result
        if result is not None and any(e.get("state") in PageKinds.SCHOOL_CHOSEN for e in result.events):
            return False
        if self.article.places.names_configured_school(label):
            return False
        if result is not None and not any(e.get("state") == "institution_session_other" and e.get("detail") == label[:200]
                                          for e in result.events):
            self.article.events.event(result, "institution_session_other", label[:200])
        return True

    def has_publisher_institution_session(self, page: Any) -> bool:
        return self.institution_session(page) == "ours"

    def institution_session(self, page: Any, snapshot: SimpleNamespace | None = None) -> str | None:
        """Whose institution session the publisher's page shows: ``"ours"``, another
        school's (``"other"``, login state E), or None.

        A session line ("Brought to you by <school>", access_rules.session_names),
        or an institution label in the page header (ACS's dropdown, Thieme's
        #institutionName, Wiley's name by its logo) that names the configured
        school or, failing that, an institution at all. Affiliations, help copy
        and generic labels ("Institutional login") are no evidence."""
        url = str(getattr(page, "url", "") or "")
        if not self.article.places.on_publisher_host(url) or self.article.places.is_auth_page(url):
            return None
        snap = snapshot or self.access_snapshot(page)
        found = None
        for name in access_rules.session_names(snap.lines):
            if not self._session_names_other_institution(name):
                return "ours"
            found = "other"
        for label in snap.probe.get("labels") or ():
            label = str(label)
            if access_rules.is_generic_label(label):
                continue
            if self.article.places.names_configured_school(label):
                return "ours"
            if access_rules.INSTITUTION_WORD.search(label):
                if not self._session_names_other_institution(label):
                    return "ours"
                found = "other"
        return found

    # The diagnostic's access states, from the most telling down.
    _ACCESS_STATES = ("logged_in_no_entitlement", "logged_in", "readable", "not_logged_in", "unknown")

    def _access_state(self, page: Any) -> tuple[str, list[str]]:
        """For the diagnostic, the engine's own judgement of the open tabs, the
        working tab first (at most six), and no words of its own (review 2026-11-02:
        a second set of patterns here could disagree with the run):

        - ``logged_in_no_entitlement``: a tab denies the article to the school
          (``PageAccess.institution_pdf_entitlement_missing``);
        - else by ``PageAccess.access_decision``: ``logged_in`` (the institution's session),
          ``readable`` (the reader may read without it), ``not_logged_in`` (a login
          page, an abstract-only view, an offer, a gate or a denial), ``unknown``.

        The most telling tab's state, and each tab's decision as evidence
        (``<url> | <verdict> (<rule>): <the page's words>``). Diagnostic only: it
        never changes the workflow."""
        tabs = [page]
        try:
            tabs += [p for p in list(page.context.pages) if p is not page and not p.is_closed()]
        except Exception as exc:
            if not _is_browser_error(exc):
                raise
        state, evidence = "unknown", []
        for tab in tabs[:6]:
            url = str(getattr(tab, "url", "") or "")[:200]
            if self.institution_pdf_entitlement_missing(tab):
                tab_state, line = "logged_in_no_entitlement", f"{url} | no entitlement: {self.denial_line(tab)}"
            else:
                verdict, basis, said = self.access_decision(tab)
                tab_state = {access_rules.IN: "logged_in" if basis == "session" else "readable",
                             access_rules.OUT: "not_logged_in"}.get(verdict, "unknown")
                line = f"{url} | {verdict} ({basis or 'no rule'}): {said[:160]}"
            evidence.append(line)
            if self._ACCESS_STATES.index(tab_state) < self._ACCESS_STATES.index(state):
                state = tab_state
        return state, evidence
