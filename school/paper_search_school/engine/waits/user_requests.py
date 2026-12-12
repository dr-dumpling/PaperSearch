"""What the user asks and is asked while an article runs (``d.waits.user_requests``): the progress window's
buttons (skip, stop, a reported problem, a PDF of their own) acting on the running article, whose turn it is to ask
the user when several windows run, reminders on a page the program does not know, the attention the window shows
(a verification, the school's login), the login wait's budget, and the reports the user filed, captured from the
live page.

Part of the waits (plan §5.4, layer 2): it reads the page through ``webpage`` and records in the article; it is the
part of the waits the others ask about the user."""

from __future__ import annotations

import os
import sys
import threading
import time
from contextlib import contextmanager
from pathlib import Path
from typing import Any, Callable
from urllib.parse import urlparse

from ...settings.entitlements import UserMarkedNoEntitlement
from ...ui import progress_reporter
from ..batch_common import DownloadResult, open_page, UserProvidedPdf
from .login_deadline import LoginWait
from ..page_activity import PageActivity


class _UserWatch(threading.Event):
    def __init__(self, activity: PageActivity):
        super().__init__()
        self.activity = activity

    def set(self) -> None:
        super().set()
        self.activity.close()


class UserRequests:
    """What the user asks and is asked while an article runs (see the module)."""

    def __init__(self, article: Any, webpage: Any) -> None:
        self.article = article
        self.webpage = webpage
        self._handling_reports = False  # a report's own browser calls may run this again: once

    def capture_reported_issues(self, page: Any, result: DownloadResult | None, *, act: bool = True) -> None:
        """Problem reports the user filed for this paper: capture the live page and,
        while the article still runs (``act``), do what each asks (``_handle_report``)."""
        # A report's own browser calls run queued work, which may be this again: once.
        if result is None or page is None or getattr(self, "_handling_reports", False):
            return
        try:
            from ...diagnostics import issues
            folders = issues.pending_captures(result.doi)
        except Exception:
            return
        self._handling_reports = True
        try:
            for folder in folders:
                self._handle_report(folder, page, result, act=act)
        finally:
            self._handling_reports = False

    def set_login_attention(self, result: DownloadResult, message: str, deadline: float | None = None,
                             *, page: Any = None) -> None:
        """A user step, once per prompt; automatic SSO keeps its ordinary progress."""
        if page is not None and message:
            result._attention_page = page
        elif not message:
            result._attention_page = None
        key = f"publisher-login:{id(self)}:{result.doi}"
        wait = getattr(result, "_login_wait", None)
        if wait is not None and wait.paused:
            deadline = None
        if message == getattr(result, "_login_attention", ""):
            if message:
                progress_reporter.update_attention_deadline(key, deadline)
            return
        if message:
            progress_reporter.set_attention(key, message, current=result.doi, phase="机构登录", deadline=deadline)
            progress_reporter.report_stage("waiting_login", current=result.doi)
        else:
            progress_reporter.clear_attention(key)
            if (progress_reporter.read_state() or {}).get("stage") == "waiting_login":
                progress_reporter.report_stage("checking_access", current=result.doi)
        result._login_attention = message

    @contextmanager
    def login_wait_budget(self, result: DownloadResult, attribute: str, deadline: float, clock):
        wait = result._login_wait = LoginWait(deadline, clock, attribute=attribute, idle_limit=self.article.settings.login_timeout_sec)
        try:
            yield wait
        finally:
            try:
                setattr(result, attribute, wait.close())
            finally:
                result._login_wait = None
                self.set_login_attention(result, "")

    # "跳到了无关页面" on the school's login page or a chooser of this login is
    # answered there, the login left alone; a second one on the same page within
    # this time goes back to the article. ACS, 2026-11-02: the user took the
    # school's CAS page for a wrong one and the return cut the login off.
    LOGIN_PAGE_REPORT_SEC = 300

    LOGIN_PAGE_NOTICE = ("已记录。当前是学校登录页，这是正常的一步，请在这里登录；"
                         "如果确实不对，再点一次“跳到了无关页面”即可返回文章。")

    def start_user_watch(self, page: Any, result: DownloadResult) -> threading.Event:
        """Watch the window's requests for this article; set the returned event to stop."""
        from ...settings import entitlements
        from ...diagnostics import issues
        from ...browser import watchdog

        activity, _ = self.observe_page_activity(page, result)
        stop = _UserWatch(activity)
        publisher = str(getattr(self.article.settings.profile, "name", "") or "")
        since = self.article.paper.item_started
        scheduled: set[str] = set()
        from ...browser import user_turn

        # A window after the first (并行下载) joined the first's Chrome: its driver sees none of its processes; the
        # first window's stand for all of them.
        joined = bool(user_turn.window())
        if sys.platform == "darwin" and not joined:
            from ...browser.foreground import mac_browser_pid

            try:
                pid = mac_browser_pid(page, self.article.settings.config)
            except Exception as exc:
                self.article.events.event(result, "browser_focus_unavailable", type(exc).__name__)
                pid = 0
            progress_reporter.update(browser_pid=pid)
        elif os.name == "nt" and not joined:
            # The window raises the browser itself, as on macOS: a request left for this
            # article's watch was lost once the watch had ended (Windows, 2026-11-16).
            from ...browser.foreground import browser_pids

            try:
                pids = browser_pids(page, self.article.settings.config)
            except Exception as exc:
                self.article.events.event(result, "browser_focus_unavailable", type(exc).__name__)
                pids = []
            progress_reporter.update(browser_pids=pids)

        # This article's browser thread: what the watch asks for runs there (a batch's windows each have theirs).
        owner = threading.get_ident()

        def soon(work: Callable[[], None]) -> None:
            # Before the browser thread's next call, while this article runs: one queued as the article ended stays
            # queued past its end and ran in the next paper's first call, a report's action on that paper included.
            watchdog.run_soon(lambda: None if stop.is_set() else work())

        def watch() -> None:
            watchdog.adopt(owner)
            while not stop.wait(1.0):
                activity.check()
                try:
                    action = entitlements.apply_user_decision(result.doi, publisher, since)
                    if action == entitlements.SHOW_BROWSER:
                        soon(lambda: self._show_download_browser(page, result))
                except UserMarkedNoEntitlement as decision:
                    self.article.events.event(result, "user_entitlement_decision", str(decision))
                    watchdog.interrupt(decision)
                    return
                except Exception:
                    pass
                try:
                    new = [f for f in issues.pending_captures(result.doi) if f.name not in scheduled]
                except Exception:
                    new = []
                if new:
                    scheduled.update(f.name for f in new)
                    soon(lambda: self.capture_reported_issues(page, result))

        threading.Thread(target=watch, name="user-requests", daemon=True).start()
        return stop

    def take_user_turn(self, page: Any, result: DownloadResult) -> float | None:
        """并行下载 (user, 2026-11-29): this window's turn to ask for the user (browser/user_turn.py), before the
        school's login or a verification handed to the user. Waits while another window has it, its page answering
        and the user's buttons read; the article's waits on the user start after it (their deadlines move on by the
        time waited). An absent user's wait run out meanwhile makes this one's short. None: no turns taken (not a
        batch of windows at once); else the seconds waited."""
        from ...browser import user_turn

        if not user_turn.active():
            return None
        mark = user_turn.expiry_mark()

        def pump() -> None:
            self.check_user_decision(result, page)
            page.wait_for_timeout(int(user_turn.POLL_SEC * 1000))

        if user_turn.holder() not in (None, user_turn.window()):
            self.article.events.event(result, "user_turn_wait", "another window is asking for you first")
        waited = user_turn.acquire(pump)
        if waited >= 1:
            self.article.events.event(result, "user_turn", f"its turn after {waited:.0f} s")
            for attribute in ("_user_wait_deadline", "_school_login_deadline"):
                if isinstance(getattr(result, attribute, None), (int, float)):
                    setattr(result, attribute, getattr(result, attribute) + waited)
            if user_turn.expired_since(mark) and not self.user_away:
                from ...settings.entitlements import away_again

                away_again()  # another window's wait ran out: back to short waits, a press in the window since or not
                self.article.settings.remember_user_wait("short")
                self.article.events.event(result, "user_seems_away", "another window's wait on you ran out meanwhile")
        return waited

    def give_user_turn(self) -> None:
        """The step that took this window's turn ended (``UserRequests.take_user_turn``)."""
        from ...browser import user_turn

        user_turn.release()

    def observe_page_activity(self, page: Any, result: DownloadResult) -> tuple[PageActivity, bool]:
        activity = getattr(result, "_page_activity", None)
        owned = activity is None or activity.closed
        if owned:
            from ...browser import watchdog

            result._page_activity = activity = PageActivity(result.doi, self.article.settings.config)
            watched = activity
            owner = threading.get_ident()  # its reminder runs on this article's browser thread, from any thread
            watched.on_idle = lambda: watchdog.run_soon(lambda: self._remind_on_unknown_page(watched, result), thread=owner)
        if page is not None:
            activity.observe(page)
        return activity, owned

    UNKNOWN_PAGE_NOTICE = "页面可能需要你处理，请查看浏览器窗口"

    # Something to click on a short page that is not an article or a PDF: a prompt the
    # program does not know (an unrecognised verification). The longest such page.
    _UNKNOWN_PAGE_TEXT = 2000

    _UNKNOWN_PAGE_CONTROL_JS = r"""(longest) => {
        if (document.contentType === 'application/pdf'
            || document.querySelector('meta[name="citation_doi"], meta[name="citation_title"]')) return '';
        if ((document.body?.innerText || '').trim().length > longest) return '';
        const shown = el => { const r = el.getBoundingClientRect(), s = getComputedStyle(el);
            return r.width >= 12 && r.height >= 12 && s.visibility !== 'hidden' && s.display !== 'none'; };
        // A control's words: its text, label or title, its value only when it says something (Elsevier's button
        // value "true" was said as the page's control, 2026-12-12).
        const words = el => [el.innerText, el.getAttribute('aria-label'), el.title, el.value]
            .map(t => (t || '').replace(/\s+/g, ' ').trim()).find(t => t && !/^(true|false|on|off|\d+)$/i.test(t)) || '';
        const controls = [...document.querySelectorAll(
            'input[type=checkbox], [role=checkbox], iframe, canvas, button, [role=button], input[type=submit]')]
            .filter(el => shown(el) && (el.tagName !== 'IFRAME' || el.getBoundingClientRect().height >= 30));
        const control = controls.find(el => words(el)) || controls[0];
        if (!control) return '';
        const kind = control.getAttribute('role') || control.tagName.toLowerCase();
        const label = words(control);
        const page = (document.title || '').replace(/\s+/g, ' ').trim().slice(0, 40);
        return (kind + (label ? ' "' + label.slice(0, 40) + '"' : '') + (page ? ' on "' + page + '"' : '')).slice(0, 120);
    }"""

    def _remind_on_unknown_page(self, activity: PageActivity, result: DownloadResult) -> None:
        """On the browser thread, after ``browser_stall_notify_after`` seconds without
        progress: a page the program does not know, short and with something to click,
        asks the user to look (an unrecognised verification; the user, 2026-11-11).
        Recognised verification and the school's login remind the user themselves; an
        article, a PDF or a long page asks nothing, and the program's own steps count as
        progress (2026-11-06). A reminder is optional: a failed look never ends the article."""
        from ...browser import watchdog

        if activity.closed or not activity.stalled():
            return
        page = activity.page
        if page is None or progress_reporter.has_attention(current=result.doi, excluding=activity.key):
            return
        try:
            # The whole look within 5 s: its reads of a page that does not answer were not bounded but by the 90 s
            # watch, which ended the article as the browser not answering (wintest47: Locator.count, 90 s, Science).
            with watchdog.call_limit(5):
                if page.is_closed() or self.webpage.kinds.is_challenge_page(page) or self.webpage.kinds.users_login_step(page):
                    return
                url = str(getattr(page, "url", "") or "")
                control = page.evaluate(self._UNKNOWN_PAGE_CONTROL_JS, self._UNKNOWN_PAGE_TEXT)
        except watchdog.CallAbandoned:
            return
        except (watchdog.BrowserUnresponsive, UserMarkedNoEntitlement):
            raise
        except Exception as exc:
            if exc is watchdog.interrupted:
                raise  # the window's skip or stop: it ends the article, not this look
            first = str(exc).splitlines()[0][:160] if str(exc) else ""
            self.article.events.event(result, "unknown_page_check_error", f"{type(exc).__name__}: {first}")
            return
        if isinstance(control, str) and control:
            self.article.events.event(result, "unknown_page_attention", f"{control} @ {url[:160]}")
            activity.remind(self.UNKNOWN_PAGE_NOTICE)
            # The user asked to look now: the page's own wait counts from here (WaitDeadlines.page_wait_over).
            result._user_reminded_at = time.time()

    def _show_download_browser(self, page: Any, result: DownloadResult) -> None:
        """Focus the existing task page only after the user requests it."""
        from ...browser import watchdog

        try:
            page = getattr(result, "_attention_page", None) or page
            activity = getattr(result, "_page_activity", None)
            if not getattr(result, "_attention_page", None) and activity is not None and not activity.closed:
                page = activity.page or page
            if page is None or page.is_closed():
                self.tell_user("下载浏览器已关闭", result)
                return
            from ...browser.foreground import show

            show(page, self.article.settings.config)
            wait = getattr(result, "_login_wait", None)
            if wait is not None and getattr(result, "_login_attention", ""):
                wait.take_over()
                self.set_login_attention(result, result._login_attention, page=page)
            verification_wait = getattr(result, "_verification_wait", None)
            if verification_wait is not None:
                verification_wait.take_over()
        except (watchdog.BrowserUnresponsive, UserMarkedNoEntitlement):
            raise
        except Exception as exc:
            self.article.events.event(result, "browser_focus_failed", type(exc).__name__)
            self.tell_user("未能切到下载浏览器，请从程序坞或任务栏打开", result)
            return
        self.article.events.event(result, "browser_shown", "requested from progress capsule")
        self.tell_user("已切到下载浏览器", result)

    def _handle_report(self, folder: Path, page: Any, result: DownloadResult, *, act: bool = True) -> None:
        """Capture the live page for a report and, while the article runs (``act``),
        do what it asks. Raises only to end the article (an open PDF that is this
        article's, or another button pressed meanwhile)."""
        from ...diagnostics import issues
        from ...browser import watchdog

        kind = issues.kind_of(folder)
        issues.attach_page(folder, page, result.events)
        self.article.events.event(result, "user_issue_report", f"{kind} {folder.name}")
        if not act:
            return
        text, action = "已记录页面，留给 agent 分析", "captured"
        try:
            if kind == "pdf_not_captured":
                found = self._open_pdf_for_record(page, result.doi)
                if found:
                    issues.mark_handled(folder, "pdf_found", "从打开的标签页读到本文的 PDF")
                    self.tell_user("已从打开的 PDF 读取，正在核对并保存", result)
                    watchdog.interrupt(UserProvidedPdf(*found))
                    raise watchdog.interrupted
                text, action = "没在打开的标签页里找到本文的 PDF，已记录页面", "pdf_not_found"
            elif kind == "wrong_redirect" and self._first_report_on_login_page(page, result):
                text, action = self.LOGIN_PAGE_NOTICE, "login_page_kept"
            elif kind in ("wrong_redirect", "personal_login", "no_institution_page"):
                if getattr(result, "_report_returned", False):
                    text = "已记录页面；已经回过一次文章，请在浏览器里自己点到学校登录"
                else:
                    result._report_returned = True
                    open_page(page, result.article_url, timeout_ms=60_000)
                    text, action = "已记录页面，已回到文章重新进入；也可以在浏览器里自己点到学校登录", "returned"
            elif kind == "wrong_school":
                self.article.paper.manual_school = True
                text, action = "已停止自动选校，请在浏览器里选择学校", "manual_school"
            elif kind == "stuck_loading":
                page.reload(wait_until="commit", timeout=60_000)
                text, action = "已记录页面并刷新", "reloaded"
        except Exception as exc:
            if watchdog.interrupted is not None or watchdog.fired is not None:
                raise
            text, action = f"已记录页面；处理时出错（{type(exc).__name__}）", "error"
        issues.mark_handled(folder, action, text)
        where = f" | {str(getattr(page, 'url', '') or '')[:160]}" if action == "login_page_kept" else ""
        self.article.events.event(result, "user_issue_handled", f"{kind}: {action}{where}")
        self.tell_user(text, result)

    def _first_report_on_login_page(self, page: Any, result: DownloadResult) -> bool:
        """The tab is on the school's login page or a chooser of this login
        (``Places.school_or_federation_page``) and no "wrong page" report came on this
        page in the last ``LOGIN_PAGE_REPORT_SEC``. The next one there goes back."""
        url = str(getattr(page, "url", "") or "")
        if not self.article.places.school_or_federation_page(url, result):
            return False
        parsed = urlparse(url)
        here = f"{parsed.hostname}{parsed.path}"
        seen = getattr(result, "_login_page_report", None)
        if seen and seen[0] == here and time.time() - seen[1] < self.LOGIN_PAGE_REPORT_SEC:
            result._login_page_report = None
            return False
        result._login_page_report = (here, time.time())
        return True

    def _open_pdf_for_record(self, page: Any, doi: str) -> tuple[bytes, str] | None:
        """This article's PDF from an open tab: what the browser's PDF viewer shows,
        or a PDF address fetched with the browser's session. None when no tab has it."""
        from ..article.pdf_identity_check import names_other_article

        try:
            tabs = [p for p in list(page.context.pages) if not p.is_closed()]
        except Exception:
            tabs = [page]
        for tab in tabs[:8]:
            url = str(getattr(tab, "url", "") or "")
            try:
                body = self.webpage.pdf_viewer.viewer_pdf_for_record(tab, doi)
            except Exception:
                body = None
            if not body and url.startswith("http") and "pdf" in url.lower():
                try:
                    response = tab.context.request.get(url, timeout=60_000)
                    body = response.body() if response.ok else None
                except Exception:
                    body = None
            if body and body.startswith(b"%PDF-") and not names_other_article(body, doi, self.article.identity.identity_title()):
                return body, url
        return None

    @staticmethod
    def tell_user(text: str, result: DownloadResult) -> None:
        """Show the outcome of a click in the progress window."""
        try:
            progress_reporter.update(notice={"text": text, "current": result.doi, "at": time.time()})
        except Exception:
            pass

    def check_user_decision(self, result: DownloadResult | None, page: Any = None) -> None:
        """Apply a button the user pressed in the progress window for this paper."""
        if result is None:
            return
        activity = getattr(result, "_page_activity", None)
        if activity is not None and not activity.closed:
            if page is not None:
                activity.observe(page)
        self.capture_reported_issues(page, result)
        try:
            from ...settings import entitlements
        except Exception:
            return
        try:
            action = entitlements.apply_user_decision(
                result.doi, str(getattr(self.article.settings.profile, "name", "") or ""),
                self.article.paper.item_started)
        except UserMarkedNoEntitlement as decision:
            self.article.events.event(result, "user_entitlement_decision", str(decision))
            raise
        if action:
            if action == entitlements.SHOW_BROWSER:
                self._show_download_browser(page, result)
                return
            self.article.events.event(result, "user_entitlement_decision", action)

    @property
    def user_away(self) -> bool:
        """The batch waits only a short while on the user (``user_wait: short``), until they press something in the
        progress window during it (entitlements.came_back): this paper's waits are as usual from then, not only the
        next papers' (2026-12-10)."""
        if self.article.settings.config.get("user_wait") != "short":
            return False
        from ...settings.entitlements import came_back

        if came_back(progress_reporter.batch_id()):
            self.article.settings.remember_user_wait(None)
            return False
        return True

    def verification_attention(self, result: DownloadResult, deadline: float | None) -> None:
        from ...ui import progress_reporter
        key = f"verification:{id(self)}:{result.doi}"
        if deadline is None:
            if getattr(result, "_verification_attention", False):
                progress_reporter.clear_attention(key)
                progress = progress_reporter.read_state() or {}
                if progress.get("stage") == "waiting_verification":
                    progress_reporter.update(stage="checking_access", phase="安全验证等待已结束，正在检查页面")
            result._verification_attention = False
        elif time.time() < getattr(result, "_verification_notify_at", 0):
            return
        elif not getattr(result, "_verification_attention", False):
            progress_reporter.set_attention(key, "自动验证尚未完成，请在浏览器中检查并完成验证",
                                           current=result.doi, phase="安全验证", deadline=deadline)
            progress_reporter.report_stage("waiting_verification", current=result.doi)
            result._verification_attention = True
        else:
            progress_reporter.update_attention_deadline(key, deadline)
