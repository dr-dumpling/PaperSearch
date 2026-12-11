"""What happened to the article, written into its record (``DownloadResult``): its events, the time
spent in each phase, long waits, and which kind of verification its pages showed. The progress window
gets an event's fixed phase text, never its detail.

Events keep nothing themselves; everything goes into the record."""

from __future__ import annotations

import time
from datetime import datetime
from typing import Any

from ...ui import progress_reporter
from ..batch_common import DownloadResult


class Events:
    """The article's events (``d.article.events``)."""

    # A step after more than this much silence says so ("gap"), and a wait this
    # long says what it waited for and why it ended (Sage's silent 60 s and 30 s,
    # 2026-11-02).
    LONG_WAIT_SEC = 10

    @staticmethod
    def event(result: DownloadResult | None, state: str, detail: str = "") -> None:
        if result is not None:
            now = time.monotonic()
            item = {"state": state, "detail": detail[:500], "at": datetime.now().strftime("%H:%M:%S")}
            last = getattr(result, "_last_event_at", None)
            from ...browser import watchdog
            spent = watchdog.take_period()
            if last is not None and now - last > Events.LONG_WAIT_SEC:
                item["gap"] = round(now - last)
                if spent["calls"]:
                    item["browser_time"] = (f"{spent['calls']} browser calls, {spent['seconds']:.0f} s; slowest "
                                            f"{spent['slowest']} {spent['slowest_sec']:.0f} s")
            result._last_event_at = now
            result.events.append(item)
            activity = getattr(result, "_page_activity", None)
            if activity is not None and state in {
                "article_open", "institution_federation_selected", "article_access_ready",
                "pdf_capture_started", "browser_pdf_response_captured", "pdf_saved",
                "supplements_found", "supplements_saved", "challenge_resolved",
                # The login steps the program takes itself: while it is still
                # choosing the school the page is not waiting for the user (JBJS on
                # OpenAthens, 2026-11-06: five remembered-school clicks in 25 s, no
                # main-frame navigation, and a "no progress" reminder in between).
                "sso_entry_clicked", "sso_entry_opened", "openathens_entry", "seamlessaccess_chooser_opened",
                "auto_remembered_entry", "institution_selected", "auto_institution_search",
                "institution_search_submitted", "institution_search_retyped",
                "institution_list_submitted", "institution_continue",
                "login_round_trip_returned", "redirect_page_passed",
                "publisher_terms_accepted", "download_terms_agreed", "idp_confirmation_accepted", "personal_account_offer_skipped",
            }:
                activity.progress()
            # Only publish fixed phase text; event details can contain signed URLs.
            report = {
                "article_open": ("打开论文页面", "opening_article"),
                "sso_start": ("正在查找机构登录入口", "checking_access"),
                "institution_federation_selected": ("已进入所选机构认证联盟", "checking_access"),
                "institution_selection_required": ("检查学校选择入口", "checking_access"),
                "institution_entry_unresolved": ("官方机构入口尚未确认所属联盟", "checking_access"),
                "login_state": ("检查机构登录页面", "checking_access"),
                "idp_confirmation_required": ("请在浏览器里确认学校认证页的提示（信息发送同意、使用条款或二次验证）", "waiting_login"),
                "idp_confirmation_accepted": ("已确认学校认证页的提示", "checking_access"),
                "publisher_terms_accepted": ("已同意出版社的条款", "checking_access"),
                "download_terms_agreed": ("已勾选同意网站的下载条款", "fetching_pdf"),
                "login_attempt_started": ("正在尝试机构登录", "checking_access"),
                "login_retry_wait": ("机构登录暂未完成，准备重试", "checking_access"),
                "login_navigation_interrupted": ("登录跳转中断，检查是否可重试", "checking_access"),
                "login_stopped": ("机构登录未完成", "route_failed"),
                "challenge_manual_wait": ("等待人工安全验证", "waiting_verification"),
                "challenge_wait": ("正在检查安全验证", "checking_access"),
                "challenge_interaction": ("正在操作安全验证复选框", "checking_access"),
                "challenge_resolved": ("安全验证已结束，继续检查页面", "checking_access"),
                "article_access_ready": ("论文页面已就绪，检查正文入口", "checking_access"),
                "publisher_content_error": ("出版社返回内容服务错误", "route_failed"),
                "publisher_access_blocked": ("网站已阻止当前访问，此路径已停止", "route_failed"),
                "pdf_capture_started": ("读取 PDF", "fetching_pdf"),
                "browser_pdf_response_captured": ("PDF 已捕获，正在保存", "pdf_captured"),
                "pdf_saved": ("PDF 已保存，待内容核验", "saved_pending_verification"),
            }.get(state)
            if state == "login_state" and getattr(result, "_login_attention", ""):
                report = ("等待在浏览器完成机构登录", "waiting_login")
            if state == "challenge_manual_wait" or state == "challenge_wait" and detail.startswith("manual "):
                report = (("等待人工安全验证", "waiting_verification")
                          if getattr(result, "_verification_attention", False)
                          else ("正在检查安全验证", "checking_access"))
            if state == "login_attempt_started" and detail in {"1/3", "2/3", "3/3"}:
                report = (f"机构登录：第 {detail[0]} 次尝试，共 3 次", "checking_access")
            if state == "login_observed":
                if detail == "verification":
                    report = ("正在检查安全验证", "checking_access")
                elif detail == "human_login":
                    report = ("等待在浏览器完成机构登录", "waiting_login")
                else:
                    report = ("检查机构登录页面", "checking_access")
            # A click can finish after a synchronous PDF response was captured;
            # capture_started supplies its stage without moving it backwards.
            if report:
                phase, stage = report
                progress_reporter.report_stage(stage, current=result.doi)
                progress_reporter.update(phase=phase)

    @staticmethod
    def phase(result: DownloadResult | None, name: str) -> str:
        """Count the time from now on to phase ``name`` (open, verification, login,
        pdf, supplements); the previous phase's name, to go back to it."""
        if result is None:
            return ""
        now = time.monotonic()
        current = getattr(result, "_phase_now", None)
        activity = getattr(result, "_page_activity", None)
        if activity is not None and name and (current is None or current[0] != name):
            activity.progress()
        if current:
            result.phases[current[0]] = round(result.phases.get(current[0], 0.0) + now - current[1], 1)
        result._phase_now = (name, now) if name else None
        return current[0] if current else ""

    def close_phase(self, result: DownloadResult) -> None:
        """Bring the phase durations up to now (the phase goes on)."""
        current = getattr(result, "_phase_now", None)
        if current:
            self.phase(result, current[0])

    def note_wait(self, result: DownloadResult | None, what: str, started: float, why: str) -> None:
        """A wait of more than ``LONG_WAIT_SEC``: what it waited for and why it ended."""
        took = time.time() - started
        if result is not None and took > self.LONG_WAIT_SEC:
            self.event(result, "wait", f"{what}: {took:.0f} s, ended: {why}")

    def note_challenge_type(self, page: Any, result: DownloadResult, *, title_and_url_only: bool = False) -> dict:
        """Which kind of verification the page is (``browser.challenge.kinds``), in the
        record: an event when it is first seen or changes (a reCAPTCHA box that asks its
        picture puzzle), and ``result.challenge_type``, which the failure record and the
        CLI's summary name (the user, 2026-11-25). Only read, never acted on. A later look that tells less keeps
        what an earlier one told on the same page; another page's is its own (Oxford Academic, 2026-12-10: Cloudflare's
        check, passed, then its own picture code, the record kept saying Cloudflare). Returns the look
        (``kinds.read``) and its ``kind``."""
        from urllib.parse import urlsplit
        from ...browser.challenge import kinds

        seen = kinds.read(page, title_and_url_only=title_and_url_only)
        seen["kind"] = kind = kinds.classify(seen)
        address = urlsplit(str(getattr(page, "url", "") or ""))
        here = f"{address.hostname or ''}{address.path}"
        if kind == "other" and result.challenge_type and getattr(result, "_challenge_type_page", here) == here:
            return seen
        result._challenge_type_page, result._challenge_host = here, (address.hostname or "").lower()
        if kind != result.challenge_type:
            result.challenge_type = kind
            self.event(result, "challenge_type", f"{kind}: {kinds.LABELS[kind]}")
        return seen
