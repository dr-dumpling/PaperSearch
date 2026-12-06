"""Institution login: the publisher's sign-in entry, a login on another site, SSO, waiting for the login to finish.

Part of ``PublisherBatchDownloader`` (batch.py), which combines the mixins."""

from __future__ import annotations

import json
import os
import re
import time
from contextlib import contextmanager
from typing import Any
from types import SimpleNamespace
from urllib.parse import unquote, urljoin, urlparse

from . import access_rules
from .login_wait import LoginWait
from .. import federations, progress_reporter
from .batch_common import (AWAY_WAIT_SEC, POLL_MS, DownloadResult, PublisherAccessBlocked, PublisherContentError, _is_browser_error,
                           _is_navigation_cut, logger, open_page, pump_until, settle)

# A site without a publisher profile (publishers/site.py) whose article page
# offered no institution entry the shared rules know.
GENERIC_ENTRY_MISSING = "generic_institution_entry_missing"
# A site whose page shows no way to any school's login (no institution entry, search or
# list, no federation chooser), or only the publisher's own account sign-in: an open-access
# site, a site with personal accounts only. No school login is started there (user,
# 2026-11-18: an MDPI page went on to MDPI's own account login and waited for the user).
NO_INSTITUTION_ENTRY = "no_institution_entry"


# PaperSearch Pro's school sign-in (school_login.py): the reminder when it leaves a step to the user.
#: How long the captcha service may take over one image code on a school's sign-in page (its form waits).
SCHOOL_CODE_SEC = 30.0
SIGN_IN_REFUSED = "学校没有接受保存的密码，自动登录已关闭：请在浏览器窗口完成机构登录，并在设置里更新密码"
SIGN_IN_SECOND_STEP = "学校还要再验证一步（如微信扫码），请在浏览器窗口完成"
SIGN_IN_FOR_THE_USER = "学校登录页要你本人操作（验证码、扫码或另一个账号），请在浏览器窗口完成"
#: A school's login page whose certificate Chrome will not take, and not the one Pro's survey saw there.
SIGN_IN_CERTIFICATE = "学校登录页的证书和之前记下的不一样，没有自动填写：请确认是学校的网站后，在浏览器窗口完成机构登录"
#: Every school is tried, tested or not (user, 2026-11-28: what fails is told, never decided for the user in advance);
#: what kept it from being filled in, said to the user. The next sign-in tries again; only a wrong password stops it.
SIGN_IN_NO_FORM = "学校登录页上没认出账号密码框，没有自动填写：请在浏览器窗口完成机构登录"
SIGN_IN_UNCLEAR = "学校登录页的表单不明确（有几个密码框），没有自动填写：请在浏览器窗口完成机构登录"
SIGN_IN_NO_REPLY = "已自动填写并提交，但学校没有说账号是否正确（可能是学校服务器出错或网络问题）：请在浏览器窗口检查，需要的话自己登录"
SIGN_IN_UNTRUSTED = "学校登录页的证书有问题（过期或不受信任），没有自动填写：请确认是学校的网站后，在浏览器窗口完成机构登录"
SIGN_IN_HOURLY = "这所学校一小时内自动填写的次数已满，这次没有填写：请在浏览器窗口完成机构登录"
#: A sign-in page with no form read for this long is said to have none (a page still being drawn is not).
NO_FORM_NOTE_SEC = 8.0
#: A page the login wait does not know (not the school's sign-in, a chooser or the publisher's), standing
#: ``browser_stall_notify_after``: the user is asked; still loading or changing then, at the latest halfway to the page
#: wait's end (user, 2026-12-06: what the program cannot do is the user's).
UNKNOWN_PAGE_PROMPT = "没认出当前页面，请在浏览器窗口检查并完成机构登录"
UNKNOWN_PAGE_KINDS = ("authentication_redirect", "other")
#: The note naming the check the school's page asks for (Pro's school sign-in tells which, 2026-11-19).
SIGN_IN_ASKS = {
    "image_code": "学校登录页要输入图片验证码，请在浏览器窗口完成",
    "slider": "学校登录页要拖动滑块拼图，请在浏览器窗口完成",
    "click_select": "学校登录页要按顺序点选图中文字，请在浏览器窗口完成",
    "sms_code": "学校登录页要短信或动态验证码，请在浏览器窗口完成",
    "qr_scan": "学校登录页要扫码，请在浏览器窗口完成",
    "site_check": "学校登录页要完成人机检查，请在浏览器窗口完成",
    "second_factor": "学校还要二次验证，请在浏览器窗口完成",
    # Pro's site_refused (2026-11-28): the sent form turned away by the school's site, no word about the account.
    "site_refused": "学校网站的安全防护拦下了这次自动登录，请在浏览器窗口自己登录",
}


def _school_code_ask(config: dict, budget: Any, say: Any) -> Any:
    """Give Pro a budgeted transport for the user's configured image service.

    Only image bytes and task options cross this boundary, never form fields.
    """
    from ..browser.challenge.services import solver

    if not solver.configured(config):
        return None
    seconds = min(SCHOOL_CODE_SEC, float(config.get("captcha_timeout") or SCHOOL_CODE_SEC))

    def ask(image: bytes, **options: Any) -> str:
        if budget is not None and not budget.take():
            say("image code: the captcha service's budget for this run is used up")
            return ""
        return str(solver.solve_image(image, config, timeout=seconds, **options) or "")

    return ask


class LoginMixin:
    """Institution login: the publisher's sign-in entry, a login on another site, SSO, waiting for the login to finish."""

    # While the login waits on a publisher's article page, its PDF is tried this
    # often, and at once when the page comes back from an IdP or a chooser.
    WAIT_PROBE_EVERY_SEC = 15

    def _hold_after_login(self, page: Any, result: DownloadResult) -> None:
        if not self.post_login_hold_sec:
            return
        self._event(result, "post_login_hold", f"{self.post_login_hold_sec}s")
        deadline = time.time() + self.post_login_hold_sec
        while time.time() < deadline:
            if self._is_human_login_page(page):
                self._event(result, "post_login_hold_login_page", getattr(page, "url", ""))
            elif self._looks_logged_out(page):
                self._event(result, "post_login_hold_auth_wall", getattr(page, "url", ""))
            else:
                self._event(result, "post_login_hold_article_access", getattr(page, "url", ""))
            time.sleep(min(5, max(1, int(deadline - time.time()))))

    def _hold_after_run(self, page: Any, result: DownloadResult) -> None:
        if not self.post_run_hold_sec:
            return
        self._event(result, "post_run_hold", f"{self.post_run_hold_sec}s")
        deadline = time.time() + self.post_run_hold_sec
        while time.time() < deadline:
            time.sleep(min(5, max(1, int(deadline - time.time()))))

    def _ensure_login(self, page: Any, result: DownloadResult) -> bool:
        own = self.adapter.ensure_login(page, result)
        if own is not None:
            return own
        open_page(page, result.article_url, timeout_ms=60_000)
        settle(page, 3_000)
        self._wait_past_redirect_page(page, result)
        self._reopen_after_gateway_error(page, result)
        self._raise_on_publisher_content_error(page)
        if not self._wait_for_challenge(page, result):
            return False
        self._wait_for_page_text(page, result)
        # A verification can let the page through to the publisher's redirect
        # page (RSC's silent sign-in check, judged as the article, 2026-11-01).
        self._wait_past_redirect_page(page, result)
        # A blank document may draw its verification panel only while waiting
        # for text. Handle it before interpreting the panel as article access
        # or looking for an institution entry that cannot exist on it.
        if not self._wait_for_challenge(page, result):
            return False
        self._note_article_host(page)
        self._raise_on_publisher_content_error(page)
        self._dismiss_cookie_banners(page, result)
        snapshot = self._access_snapshot(page) if not self._is_auth_page(str(page.url)) else None
        if snapshot is not None and self._ip_blocked_text(snapshot.text):
            # Science, 2026-11-16: the driver went on to the school's login and waited out its time.
            self._event(result, "ip_blocked_page", self._ip_blocked_words(snapshot.text)[:240])
            raise PublisherAccessBlocked("publisher_access_blocked")
        if self._institution_pdf_entitlement_missing(page, snapshot=snapshot):
            return False
        if self._pdf_first_unless_signed_out(page, result, snapshot=snapshot):
            return True
        return self._complete_login_from_current_page(page, result)

    def _pdf_first_unless_signed_out(self, page: Any, result: DownloadResult,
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
        verdict, basis, evidence = self._access_decision(page, snapshot) if snapshot is not None else self._access_decision(page)
        if verdict != access_rules.UNKNOWN:
            detail = f"{verdict} ({basis}): {evidence}"[:240]
            if next((e["detail"] for e in reversed(result.events) if e["state"] == "access_decision"), None) != detail:
                self._event(result, "access_decision", detail)
        if verdict == access_rules.OUT:
            return False
        open_to_all = (evidence if basis == "reader" and access_rules.OPEN_TO_ALL.search(evidence.split("badge: ", 1)[-1])
                       else "")
        if not open_to_all and basis != "session":
            # Said in the page's metadata only (an open article whose page shows no badge).
            open_to_all = self._open_access_signal(page)
            if open_to_all and not any(e["state"] == "open_access_signal" and e.get("detail") == open_to_all
                                       for e in result.events):
                self._event(result, "open_access_signal", open_to_all)
        result._open_access_current = bool(open_to_all)
        if open_to_all:
            # Kept past navigation: batch.py's login after a gated PDF entry, and the
            # login for a page read without its full text (_fulltext_after_login_only).
            result._taken_as_open = open_to_all
        if (basis != "session" and not open_to_all and not getattr(result, "_pdf_first", False)
                and not self._school_login_done()):
            result._pdf_first = True
            self._event(result, "access_unknown_pdf_first",
                        f"reader access without the institution's session: {evidence}" if verdict == access_rules.IN
                        else f"no access evidence either way; {self._checks_found_nothing(page, evidence)}")
        return True

    def _checks_found_nothing(self, page: Any, unread: str = "") -> str:
        """What the access rule looked for on a page that said nothing either way;
        ``unread`` (``_access_snapshot``): its text could not be read, and only its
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

    def _decision_text(self, page: Any) -> str:
        """The page and the access rule that judged it: ``<url> | out (closed): Buy this article``."""
        url = str(getattr(page, "url", "") or "")
        try:
            verdict, basis, evidence = self._access_decision(page)
        except Exception as exc:
            if not _is_browser_error(exc):
                raise
            return url[:200]
        return f"{url[:200]} | {verdict} ({basis or 'no rule'}): {evidence[:160]}"

    # Readiness only needs a text node. body.innerText lays out the entire
    # article, which can exhaust the page budget on a long document.
    _PAGE_TEXT_JS = """() => {
        if (document.contentType !== 'text/html') return -1;
        if (!document.body) return 0;
        const excluded = el => el.matches('script, style, noscript, template, [hidden]')
            || el.style.display === 'none' || el.style.visibility === 'hidden';
        if (excluded(document.body)) return 0;
        const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
            acceptNode: node => node.nodeType === Node.ELEMENT_NODE
                ? (excluded(node) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_SKIP)
                : (node.nodeValue.trim() ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP)
        });
        const text = walker.nextNode();
        return text ? text.nodeValue.trim().length : 0;
    }"""

    def _wait_for_page_text(self, page: Any, result: DownloadResult) -> None:
        """Wait for the document before judging access, within the page budget.

        A verification can disappear before the article draws. The old fixed
        20 s cut this wait short even with automation time left (AIP,
        2026-11-04). The enclosing page operation still bounds the whole step.
        """
        def shown() -> bool:
            try:
                return page.evaluate(self._PAGE_TEXT_JS) != 0
            except Exception as exc:
                if not _is_browser_error(exc):
                    raise
                return False  # a document being replaced has not been read yet
        started = time.time()
        if shown():
            return
        timeout_sec = self.page_wait_sec
        drawn = pump_until(page, shown, int(timeout_sec * 1000), step_ms=500)
        # Recorded however short: a blank page is worth knowing about.
        self._event(result, "wait", f"blank page: {time.time() - started:.0f} s, ended: "
                                    f"{'text shown' if drawn else f'its {timeout_sec:g} s'}")
        if not drawn:
            url = str(getattr(page, "url", "") or "")
            raise PublisherContentError(f"publisher_page_blank: {url[:160]} showed no text for {timeout_sec:g} s")

    def _wait_past_redirect_page(self, page: Any, result: DownloadResult, timeout_sec: float = 20) -> None:
        """Let a publisher's script redirect page (linkinghub "Redirecting") move on
        before the access check: it is neither the article nor a login page. A
        verification shown there is waited for by the challenge wait instead, and a
        page saying the site throttles or blocks this address, at the redirect's own
        address (Optica's reader, 2026-11-26), is not waited on: the access check
        reads it as such."""
        started = time.time()
        deadline = started + timeout_sec
        waited = False
        looked = started  # a look at the page's words once a second, the first after a second
        while (self.adapter.is_redirect_page(str(getattr(page, "url", "") or "")) and time.time() < deadline
               and not self._challenge_shell(page)):
            if time.time() - looked >= 1:
                looked = time.time()
                if self._ip_blocked_text(self._body_text(page, 20_000)):
                    break
            waited = True
            page.wait_for_timeout(POLL_MS)
        if waited:
            self._note_wait(result, "redirect page", started, "left" if time.time() < deadline else "its 20 s")
            self._event(result, "redirect_page_passed", str(getattr(page, "url", "") or "")[:160])

    def _reopen_after_gateway_error(self, page: Any, result: DownloadResult) -> None:
        """Open the article again, once, when the publisher's front proxy answered
        with its bare error page instead (its server did not answer in time), or the
        site with its own page for a fault on its side (the adapter's
        ``server_error_page``). The same page again is the publisher's error,
        reported as such."""
        error = self._server_error_text(page)
        if not error:
            return
        self._event(result, "gateway_error_page", error[:160])
        time.sleep(5)  # the publisher's server did not answer: give it a moment before asking again
        open_page(page, result.article_url, timeout_ms=60_000)
        settle(page, 3_000)
        self._wait_past_redirect_page(page, result)
        error = self._server_error_text(page)
        if error:
            raise PublisherContentError(f"publisher_gateway_error: {error[:120]}")

    def _server_error_text(self, page: Any) -> str:
        return self._gateway_error_text(page) or self.adapter.server_error_page(page)

    def _complete_login_from_current_page(self, page: Any, result: DownloadResult) -> bool:
        """The school's login from the current page (``_complete_login_steps``), then
        back to the article if it ended on another page (``_return_to_article_after_login``);
        a wait of more than 10 s records how it ended."""
        self._phase(result, "login")
        started, signed_in = time.time(), False

        def observe_login_navigation(frame):
            # A reused school session can cross the IdP and return between two
            # polling passes. Observe only the main-frame host, never form data.
            if frame == page.main_frame and self._is_idp_host(urlparse(str(frame.url)).netloc):
                result._visited_idp = True

        page.on("framenavigated", observe_login_navigation)
        turn = False
        try:
            from ..browser import watchdog
            # Human authentication has its own budget, not the automation's.
            with watchdog.pause_operation():
                # Another window at the school's login or a verification first (并行下载): this one waits for its
                # turn before it opens the school's login, then goes through on the login the other one made.
                turn = self._take_user_turn(page, result) is not None
                signed_in = self._complete_login_steps(page, result)
                if signed_in:
                    self._return_to_article_after_login(page, result)
            return signed_in
        finally:
            if turn:
                self._give_user_turn()
            page.remove_listener("framenavigated", observe_login_navigation)
            self._set_login_attention(result, "")
            last = next((e["state"] for e in reversed(result.events) if e["state"] != "wait"), "")
            self._note_wait(result, "school login", started, "signed in" if signed_in else (result.reason or last))

    def _set_login_attention(self, result: DownloadResult, message: str, deadline: float | None = None,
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
    def _login_wait_budget(self, result: DownloadResult, attribute: str, deadline: float, clock):
        wait = result._login_wait = LoginWait(deadline, clock, attribute=attribute, idle_limit=self.login_timeout_sec)
        try:
            yield wait
        finally:
            try:
                setattr(result, attribute, wait.close())
            finally:
                result._login_wait = None
                self._set_login_attention(result, "")

    def _at_login_landing(self, url: str, result: DownloadResult) -> bool:
        """The publisher's own page its login ends on (``is_login_landing``), after
        this paper chose the school."""
        return (self.adapter.is_login_landing(url)
                and any(e.get("state") in self._SCHOOL_CHOSEN for e in result.events))

    def _school_side_steps(self, page: Any, result: DownloadResult) -> bool:
        """What the program does itself on the school's side of a login, wherever the login waits
        (this general wait, or a publisher's own: Oxford's): the school's attribute release or terms
        agreed to, its sign-in filled in by PaperSearch Pro. True when one was done and the page
        goes on. One place, so a publisher with its own wait has them all (user, 2026-11-19: the
        school's 信息释放 was agreed to everywhere but on Oxford's way, which waited for the user)."""
        return (self._past_school_certificate_warning(page, result) or self._accept_idp_confirmation(page, result)
                or self._school_sign_in(page, result))

    def _past_school_certificate_warning(self, page: Any, result: DownloadResult) -> bool:
        """PaperSearch Pro, for a school whose login page has a certificate Chrome will not take (expired, not
        trusted; school_login.pro_certificates): Chrome's warning for that page passed, then the page's own
        certificate compared with the one Pro's survey saw there (user, 2026-11-20: fill those in too). Only
        with the school's sign-in on, once a paper for each page. True when the page went on to the school's."""
        from .. import school_login

        if not str(getattr(page, "url", "") or "").startswith(school_login.WARNING_PAGES):
            return False
        entity_id = str(self.config.get("idp_entity_id") or "").strip()
        account = school_login.saved(self.config, entity_id)
        pro = school_login.module() if account and account.get("enabled") else None
        pins = school_login.pro_certificates(pro, entity_id) if pro is not None else {}
        passed = getattr(result, "_warnings_passed", frozenset())
        host = school_login.warning_for(page, tuple(h for h in pins if h not in passed))
        if not host:
            return False
        result._warnings_passed = passed | {host}
        # The certificate offered, read on the warning itself: the warning passed only for the one surveyed,
        # and the page that then loads has to have it too.
        error, digest = school_login.page_certificate(page)
        if school_login.warning_certificate(host, error, digest, pins):
            if not school_login.pass_warning(page, host):
                self._event(result, "school_certificate", f"{host}: Chrome's warning would not let the page through")
                return False
            error, digest = school_login.page_certificate(page)
            if school_login.certificate_allows(host, error, digest, pins):
                self._event(result, "school_certificate", f"{host}: {error or 'certificate'} taken, the one surveyed")
                return True
        # Another certificate than the survey's: nothing typed there, the warning left to the user.
        result._sign_in_tried = True
        result._sign_in_note = SIGN_IN_CERTIFICATE
        self._event(result, "school_certificate", f"{host}: {error or 'unread'}, not the certificate surveyed")
        return False

    def _fill_school_places(self, entity_id: str) -> bool:
        """The saved school's domains and login pages when the version that saved it kept none (a school set
        up with 0.6: only its entityID's host counted, its CAS login page on another host "not the school's page",
        2026-11-20): read once a batch from its federation's list by its entityID, only the missing ones added,
        written back to the config for the next batches too. Whether any was added."""
        if getattr(self, "_school_places_tried", False) or not entity_id or self.config.get("idp_domains"):
            return False
        self._school_places_tried = True
        from ..config import DATA_DIR, load_config, save_config
        from ..schools import lookup
        try:
            found = lookup.find(entity_id, self.config, DATA_DIR)
        except Exception:
            return False  # its list not read now: the user signs in as before
        if found.school is None or found.school.entity_id != entity_id:
            return False
        places: dict[str, Any] = {}
        lookup.save(places, found.school)
        added = {key: places[key] for key in ("idp_domains", "idp_login_hosts", "idp_login_pages")
                 if places.get(key) and not self.config.get(key)}
        if not added:
            return False
        self.config.update(added)
        try:
            config = load_config()
            entries = [config] if str(config.get("idp_entity_id") or "").strip() == entity_id else []
            entries += [entry for entry in config.get("saved_schools") or []
                        if isinstance(entry, dict) and str(entry.get("idp_entity_id") or "").strip() == entity_id]
            for entry in entries:
                entry.update({key: value for key, value in added.items() if not entry.get(key)})
            if entries:
                save_config(config)
        except Exception:
            pass  # added for this batch all the same
        return True

    def _school_sign_in(self, page: Any, result: DownloadResult) -> bool:
        """PaperSearch Pro fills the school's sign-in in for the user (its tests and survey in the Pro repository):
        on the school's own https page, for any school (tested or not, user 2026-11-28), with the account the user
        saved, once a paper and at most school_login.PER_HOUR times an hour. True when the form
        was sent. What keeps it from filling in is said to the user (_sign_in_note); the next paper tries again.
        A wrong password turns it off for the school: the user signs in and saves the
        account again. Never the account in an event."""
        from .. import school_login

        if os.environ.get(school_login.SURVEY_ENV) in {"1", "press"}:
            return self._school_sign_in_survey(page, result)
        entity_id = str(self.config.get("idp_entity_id") or "").strip()
        account = school_login.saved(self.config, entity_id)
        pro = school_login.module()
        if pro is None:
            return False
        continuation = getattr(result, "_sign_in_continuation", None)
        if not hasattr(result, "_sign_in_continuation"):
            factory = getattr(pro, "entry_continuation", None)
            continuation = factory(entity_id) if callable(factory) else None
            result._sign_in_continuation = continuation
        resume = False
        inspector = getattr(pro, "inspect_entry", None)
        if callable(inspector) and (self._login_wait_page(page) == "school_login" or getattr(result, "_visited_idp", False)):
            also = school_login.pro_login_hosts(pro, entity_id) + tuple(sorted(getattr(self, "_shared_from_school", ()) or ()))
            plain = school_login.pro_plain_hosts(pro, entity_id)
            allowed = lambda address: school_login.may_fill(address, self.config, also, plain)
            address = str(getattr(page, "url", "") or "")
            probed = getattr(result, "_entry_probed", frozenset())
            switched = []
            blocked = inspector(page, allowed, school=entity_id, switch=address not in probed,
                                on_switch=switched.append)
            if continuation is not None:
                resume = continuation.observe(page, allowed, tried=getattr(result, "_sign_in_tried", False),
                                              blocked=blocked)
            # A loading page with no candidate has not used its switch budget.
            # Only an actual attempt makes this URL ineligible for another three-step search.
            if switched:
                result._entry_probed = probed | {address}
            if blocked:
                detail = "qr(" + str(blocked.get("app") or "") + ")" if blocked.get("entry") == "qr_only" else "sms"
                if blocked.get("sms_alternative"):
                    detail += ",sms"
                if detail != getattr(result, "_school_page_blocked", ""):
                    self._event(result, "school_page_blocked", detail)
                result._school_page_blocked = detail
                result._sign_in_note = school_login.entry_notice(blocked)
                return False
            if getattr(result, "_school_page_blocked", ""):
                result._school_page_blocked = ""
                result._sign_in_note = ""
        if not account or not account.get("enabled") or (getattr(result, "_sign_in_tried", False) and not resume):
            return False

        def skipped(why: str) -> bool:
            # Why nothing was filled in, once a paper for each reason: what a school's test reads
            # (a school tested, 2026-11-19: the first run filled nothing and said nothing).
            seen = getattr(result, "_sign_in_skipped", frozenset())
            if why not in seen:
                result._sign_in_skipped = seen | {why}
                self._event(result, "school_sign_in_skipped", why)
            return False

        if not school_login.fills_for(entity_id, pro):
            return skipped(f"not tested: {school_login.school_status(entity_id, pro) or 'not listed'}")
        url = str(getattr(page, "url", "") or "")
        also = school_login.pro_login_hosts(pro, entity_id) + tuple(sorted(getattr(self, "_shared_from_school", ()) or ()))  # its login page on another domain of its own
        plain = school_login.pro_plain_hosts(pro, entity_id)  # its login page on plain http, as its survey found
        if not school_login.may_fill(url, self.config, also, plain) and not (
                self._fill_school_places(entity_id) and school_login.may_fill(url, self.config, also, plain)):
            return skipped(f"not the school's page: {urlparse(url).scheme}://{urlparse(url).hostname or ''}")
        kind = self._login_wait_page(page)
        if kind != "school_login":
            return skipped(f"not a sign-in page: {kind}")
        if self._idp_confirmation(page):
            return False  # the school's consent or terms: agreed to by _accept_idp_confirmation, no form
        allowed = lambda address: school_login.may_fill(address, self.config, also, plain)  # noqa: E731
        strict_reply = bool(school_login.entry_for(entity_id, pro))
        if strict_reply and not pro.entry_ready(page, allowed, school=entity_id):
            return skipped("waiting for the account and password form")
        try:
            if not pro.ready(page, allowed, school=entity_id):
                # A consent page, a chooser, a form already being typed in: what Pro saw. Said to the user once the
                # page has shown none for NO_FORM_NOTE_SEC (a page still being drawn is not one without a form).
                since = getattr(result, "_sign_in_no_form_since", 0.0) or time.time()
                result._sign_in_no_form_since = since
                if time.time() - since >= NO_FORM_NOTE_SEC and not getattr(result, "_sign_in_tried", False):
                    result._sign_in_note = SIGN_IN_NO_FORM
                describe = getattr(pro, "describe", None)
                return skipped("no form to fill: " + (describe(page, allowed, school=entity_id) if describe else "?"))
            result._sign_in_no_form_since = 0.0
            if getattr(result, "_sign_in_note", "") == SIGN_IN_NO_FORM:
                result._sign_in_note = ""  # the form has come since
        except Exception as exc:
            if not _is_browser_error(exc):
                raise
            return skipped(f"page unreadable: {type(exc).__name__}")
        # Never the account to a page whose certificate Chrome will not take (the user went past the warning),
        # but for the very certificate Pro's survey saw there (_past_school_certificate_warning).
        pins = school_login.pro_certificates(pro, entity_id)
        error, digest = school_login.page_certificate(page)
        if not school_login.certificate_allows(urlparse(url).hostname or "", error, digest, pins):
            result._sign_in_tried = True
            result._sign_in_note = SIGN_IN_CERTIFICATE if digest and pins else SIGN_IN_UNTRUSTED
            return skipped(f"certificate not taken: {error or 'unread'}")
        result._sign_in_tried = True
        if continuation is not None:
            continuation.consume()
        if not school_login.take_turn(entity_id):
            self._event(result, "school_sign_in", f"not filled: {school_login.PER_HOUR} in the last hour")
            result._sign_in_note = SIGN_IN_HOURLY
            return False
        secrets = (str(account["password"]), str(account["username"]))
        attempt = school_login.Attempt(
            username=str(account["username"]), password=str(account["password"]), allowed=allowed,
            event=lambda state, detail="": self._event(result, state, school_login.hide(str(detail), secrets)),
            hidden=secrets, school=entity_id, strict_reply=strict_reply,
            ask_code=_school_code_ask(self.config, getattr(self, "_captcha_budget", None),
                                          lambda detail: self._event(result, "school_sign_in_step", detail)),
            # A reCAPTCHA, hCaptcha or Turnstile box on the school's page: the publishers' handlers (user, 2026-11-28).
            pass_check=school_login.check_passer(self.config, getattr(self, "_captcha_budget", None),
                                                 lambda detail: self._event(result, "school_challenge", detail),
                                                 lambda: self._check_user_decision(result, page)),
            # A sign-in chooser's way, picked in the progress window once and pressed again after (user, 2026-11-29).
            way=str(account.get("way") or ""),
            choose_way=self._choose_way(page, result, str(self.config.get("school_name") or "")),
            remember_way=lambda way: school_login.set_way(entity_id, way))
        try:
            outcome = str(pro.sign_in(page, attempt) or "failed")
        except Exception as exc:
            from ..entitlements import UserMarkedNoEntitlement
            from ..browser import watchdog as browser_watchdog
            if isinstance(exc, (UserMarkedNoEntitlement, browser_watchdog.BrowserUnresponsive)):
                raise  # the user's decision during a box's check (pass_check), or the browser gone: not the sign-in's
            if not _is_browser_error(exc):
                logger.warning("PaperSearch Pro's school sign-in failed: %s", type(exc).__name__)
            outcome = "failed"
        self._event(result, "school_sign_in", outcome if outcome in school_login.OUTCOMES else "failed")
        if outcome == "rejected":
            school_login.turn_off(entity_id, "rejected")
            result._sign_in_note = SIGN_IN_REFUSED
        elif outcome == "failed":
            result._sign_in_note = SIGN_IN_NO_REPLY
        elif outcome == "no_form":
            result._sign_in_note = SIGN_IN_NO_FORM
        elif outcome == "unsafe_form":
            result._sign_in_note = SIGN_IN_UNCLEAR
        elif outcome == "submitted":
            # A step only the user can take may follow (a WeChat scan, a code: a new account, or one
            # not used for long; user, 2026-11-19): the wait goes on, its reminder saying so.
            result._sign_in_note = SIGN_IN_SECOND_STEP
        elif outcome == "needs_user":
            result._sign_in_note = (school_login.entry_notice(attempt.blocked_entry) if attempt.blocked_entry
                                    else SIGN_IN_ASKS.get(str(attempt.asks or ""), SIGN_IN_FOR_THE_USER))
            if attempt.blocked_entry:
                result._school_page_blocked = attempt.asks
                if continuation is not None:
                    continuation.observe(page, allowed, tried=True, blocked=attempt.blocked_entry)
        return outcome == "submitted"

    def _choose_way(self, page: Any, result: DownloadResult, school: str):
        """Pro's ``attempt.choose_way``: the ways a sign-in chooser offers, picked from in the progress window, which
        opens on them (user, 2026-11-29); within the school login's own time. The pick's index, -1 once the chooser
        is gone (the user pressed a way in the browser), None when none was picked in time. 跳过本篇 and 终止 on the
        card end the paper or the batch as anywhere else (_check_user_decision)."""
        def choose(names: list[str], still: Any) -> int | None:
            from .. import entitlements

            key = f"choose-way:{id(self)}:{result.doi}"
            since, deadline = time.time(), self._school_login_deadline(result)
            progress_reporter.set_attention(key, f"选择 {school} 的登录方式" if school else "选择登录方式",
                                            current=result.doi, phase="机构登录", deadline=deadline,
                                            ways=names, school=school)
            try:
                while time.time() < deadline:
                    picked = entitlements.take_way(result.doi, since)
                    if picked is not None:
                        return picked
                    self._check_user_decision(result, page)
                    if not still():
                        return -1
                    time.sleep(POLL_MS / 1000)
                return None
            finally:
                progress_reporter.clear_attention(key)
        return choose

    def _school_sign_in_survey(self, page: Any, result: DownloadResult) -> bool:
        """A maintainer's survey of a school's sign-in page without its account (school_login.SURVEY_ENV):
        what Pro finds on the school's page, recorded once a paper; never the user's account. "press"
        types a made-up one and presses for real, once, to read the school's answer."""
        from .. import school_login

        pro = school_login.module()
        if pro is None or not hasattr(pro, "survey") or getattr(result, "_sign_in_surveyed", False):
            return False
        url = str(getattr(page, "url", "") or "")
        if self._login_wait_page(page) != "school_login":
            return False
        result._sign_in_surveyed = result._survey_finished = True
        also = school_login.pro_login_hosts(pro, str(self.config.get("idp_entity_id") or "").strip()) + tuple(sorted(getattr(self, "_shared_from_school", ()) or ()))
        plain = school_login.pro_plain_hosts(pro, str(self.config.get("idp_entity_id") or "").strip())
        if not school_login.may_fill(url, self.config, also, plain):
            self._event(result, "school_sign_in_survey", f"not the school's page: {urlparse(url).scheme}://{urlparse(url).hostname or ''}")
            return False
        try:
            said = str(pro.survey(page, lambda address: school_login.may_fill(address, self.config, also, plain),
                                  press=os.environ.get(school_login.SURVEY_ENV) == "press",
                                  school=str(self.config.get("idp_entity_id") or "").strip()))
        except Exception as exc:
            if not _is_browser_error(exc):
                raise
            said = f"page unreadable: {type(exc).__name__}"
        self._event(result, "school_sign_in_survey", said)
        return False

    def _complete_login_steps(self, page: Any, result: DownloadResult) -> bool:
        own = self.adapter.complete_login(page, result)
        if own is not None:
            return own
        manual_selection = self.federation is not None
        if self._institution_pdf_entitlement_missing(page):
            return False
        result.state = "sso_required"
        if manual_selection:
            from .. import login_routes
            earlier = login_routes.missing_since(getattr(self.profile, "name", ""), login_routes.school_key(self.config))
            if earlier:
                # An earlier article of this publisher found no route for the school:
                # nothing to wait for here (Science, BMJ; the user, 2026-11-11).
                result.reason = "institution_federation_unavailable"
                self._event(result, result.reason, f"no route for the school at this publisher earlier ({earlier})")
                return False
        self._event(result, "sso_start", page.url)
        self._dismiss_cookie_banners(page, result)
        if self._no_entry_earlier(page, result):
            return False
        sites_opened = sum(e["state"] == "login_page_opened" for e in result.events)
        entry_opened = self._click_sso_entry(page, result)
        if not entry_opened and self.profile.generic and self._may_offer_entry(page):
            # No rule knows when this site draws its entry: one more look once
            # the page has loaded (access boxes built by script).
            settle(page, 5_000)
            page.wait_for_timeout(2_000)
            self._dismiss_cookie_banners(page, result)
            entry_opened = self._click_sso_entry(page, result)
        if entry_opened:
            # The entry often lands on a Cloudflare check: leave it untouched
            # until it clears, then run the page assistance below.
            settle(page, 2_000)
            if self._challenge_shell(page) and not self._wait_for_challenge(page, result):
                return False
        if sum(e["state"] == "login_page_opened" for e in result.events) > sites_opened:
            # Signing in on another site (ScienceDirect for a journal): that
            # site's own entry is still to be opened (signed out there, 2026-10-31).
            entry_opened = False
        if not entry_opened and self.profile.generic and self._may_offer_entry(page):
            # A site without rules of its own: the shared rules found no way to the
            # school's login on its page, and there is nothing for the user to do here.
            # A page whose only sign-in is the site's own account (a password field, no sign
            # of a school route) has no school login: mathnet.ru's Sbornik: Mathematics, only
            # "Personal entry: Login, Password", ended as 暂未适配 (Windows, 2026-11-25). Not in
            # the login after a failed PDF, whose ending is the PDF's.
            personal = "" if getattr(result, "_pdf_retry_login", False) else self._personal_sign_in_only(page, result)
            result.reason = NO_INSTITUTION_ENTRY if personal else GENERIC_ENTRY_MISSING
            looked_for, controls = self._entry_lookup_evidence(page)
            if personal:
                self._event(result, NO_INSTITUTION_ENTRY, personal)
            self._event(result, "login_entry_missing", looked_for)
            self._event(result, "login_entry_controls", controls)
            self._snapshot(page, result, "personal account sign-in only" if personal else "login entry missing")
            self._remember_no_entry(page, result, result.reason)
            return False
        if (manual_selection and self.adapter.requires_institution_entry and not entry_opened
                and not self._is_human_login_page(page)):
            result.reason = "publisher_institution_entry_missing"
            self._event(result, result.reason)
            self._snapshot(page, result, "login entry missing")
            return False
        if (getattr(result, "_pdf_retry_login", False) and not entry_opened
                and sum(e["state"] == "login_page_opened" for e in result.events) == sites_opened
                and not self._is_human_login_page(page) and not self._is_auth_page(str(page.url))):
            # The login after a failed PDF: a page without an institution entry
            # has no login to wait for (an open article whose PDF did not come).
            self._event(result, "login_entry_missing",
                        f"{str(page.url)[:160]} | no institution entry, access menu entry or institution sign-in link")
            self._snapshot(page, result, "login entry missing")
            self._no_login_off_publisher(page, result)
            return False
        settle(page, 5_000)
        self._dismiss_cookie_banners(page, result)
        if self._click_openathens_entry(page, result):
            settle(page, 2_000)
        if not (self._on_login_site(page, result) and self._article_access_available(page)):
            # On the login site's article, already given to the reader, there is no school to
            # choose: the wait's first pass ends there. ScienceDirect's open article for
            # jacc.org was taken as a page to choose the school on (institution_selection_required,
            # then a page wait), Windows 2026-11-23.
            self._select_institution(page, result)
        if not entry_opened and self._no_school_route(page, result, sites_opened):
            return False

        deadline = self._school_login_deadline(result)
        with self._login_wait_budget(result, "_school_login_deadline", deadline, time.time) as wait:
            last_state = ""
            last_auto_action = ""
            last_auto_action_at = 0.0
            visited_idp = False
            page_since = time.time()
            outside_since = time.time()  # last seen on the user's own login step
            article_returns = 0
            session_returns = 0
            no_entry_since = 0.0  # since when the page has stood as the article's own, nothing to open on it
            away_from_publisher = False  # on an IdP, federation or chooser page since the last probe
            returned = False  # back on the publisher's site after such a page: try the PDF
            last_probe = time.time()
            step_since = 0.0  # since when the page has been the user's step (the reminder's grace)
            unknown_since = 0.0  # since when the page has been one this wait does not know (UNKNOWN_PAGE_KINDS)
            asked_at = 0.0  # when that page was asked of the user: so it stays, whatever they do on it
            while True:
                self._check_user_decision(result, page)
                if self._ended_on_personal_sign_in(page, result):
                    return False
                user_step = self._users_login_step(page)
                unknown_since = self._unknown_login_page_since(page, user_step, unknown_since)
                if not unknown_since:
                    asked_at = 0.0
                elif not asked_at and self._unknown_page_asked(page, unknown_since):
                    asked_at = time.time()
                # Asked of the user: the page counts as their step, its time stopping while they act.
                asked = bool(asked_at)
                wait.observe(page, user_step or asked)
                deadline = wait.deadline
                if time.time() >= deadline:
                    break
                time.sleep(1)  # each pass checks the page again: a step done goes on within a second
                if manual_selection and self.institution_query and not getattr(result, "_institution_not_listed", False):
                    # The federation's school list without the school ends the wait whatever this pass
                    # would do next (Science, 2026-11-11: the list stood a whole page wait).
                    self._check_federation_school_links(page, result, str(getattr(page, "url", "") or ""))
                if getattr(result, "_institution_not_listed", False):
                    # The publisher's institution search has no entry for the school.
                    result.reason = "institution_federation_unavailable"
                    self._event(result, result.reason, "the school is not in the publisher's institution list")
                    return False
                over, outside_since = self._page_wait_over(page, outside_since)
                if over and unknown_since and (wait.paused or time.time() - unknown_since < self.page_wait_sec):
                    # A page the wait does not know has a page wait of its own, from when it came: it is asked of
                    # the user within it (_unknown_page_asked), and it holds while they act.
                    over = False
                if over:
                    # Off the school's login page for a whole page wait (a publisher
                    # page, a chooser, a redirect that goes nowhere): nobody is typing.
                    self._event(result, "page_wait_ended",
                                f"{self._login_wait_page(page)} after {self.page_wait_sec:.0f} s")
                    self._wait_ran_out(result)
                    return False
                if not entry_opened and self._article_without_entry(page, result, sites_opened):
                    # Looked for again on every pass below (an entry drawn late): none for ENTRY_LOOK_SEC, the
                    # login has nothing to wait for (_end_without_entry), not the whole page wait.
                    no_entry_since = no_entry_since or time.time()
                    if time.time() - no_entry_since >= self.ENTRY_LOOK_SEC:
                        self._end_without_entry(page, result)
                        return False
                else:
                    no_entry_since = 0.0
                # Navigation and auto-submit can finish during the preceding
                # wait. Never publish the classification of the old document.
                user_step = self._users_login_step(page)
                wait.observe(page, user_step or asked)
                deadline = wait.deadline
                if self._past_school_certificate_warning(page, result):
                    continue  # the school's login page, its certificate the one surveyed: the next pass fills it
                if user_step and self._school_sign_in(page, result):
                    # PaperSearch Pro sent the school's form: the next pass reads where it went, the school
                    # noted as visited as the passes below do, so a publisher landing elsewhere than the
                    # article afterwards has it opened again (ACS's home page, a school tested, 2026-11-19).
                    visited_idp = away_from_publisher = True
                    result._visited_idp = True
                    continue
                if getattr(result, "_survey_finished", False):
                    # A maintainer's survey (school_login.SURVEY_ENV): the school's page recorded, on to
                    # the next school without waiting out the login (user, 2026-11-19).
                    result.reason = "survey_done"
                    return False
                # The reminder once the user's step has stood LOGIN_PROMPT_GRACE_SEC: the school's
                # consent page the program accepts itself, and a sign-in page the school's own
                # session moves past by itself, go by without one (user, 2026-11-19).
                step_since = (step_since or time.time()) if user_step else 0.0
                message = ""
                if user_step and (time.time() - step_since >= self.LOGIN_PROMPT_GRACE_SEC
                                  or getattr(result, "_login_attention", "")
                                  or getattr(result, "_school_page_blocked", "")):
                    kind = self._login_wait_page(page)
                    message = ("请在浏览器窗口选择学校并完成机构登录" if kind in {"school_choice", "institution_chooser"}
                               else getattr(result, "_sign_in_note", "") or "请在浏览器窗口完成机构登录")
                elif asked and not user_step:
                    message = UNKNOWN_PAGE_PROMPT
                    deadline = min(deadline, unknown_since + self.page_wait_sec)  # the page's own wait, unless they act
                self._set_login_attention(result, message, deadline, page=page)
                marker = f"{self._title(page)} | {getattr(page, 'url', '')[:160]}"
                here = urlparse(str(getattr(page, "url", "") or ""))
                on_publisher = self._on_publisher_host(here.geturl())
                if here.hostname and (not on_publisher or self._is_idp_host(here.netloc)):
                    visited_idp = True
                    if self._is_idp_host(here.netloc):
                        result._visited_idp = True  # the school's own login: a denial now is the school's
                if here.hostname and (not on_publisher or self._is_auth_page(here.geturl())):
                    away_from_publisher = True
                elif here.hostname and away_from_publisher:
                    away_from_publisher, returned = False, True
                    if getattr(result, "_visited_idp", False):
                        result._login_round_trip = True
                        self._event(result, "login_round_trip_returned", here.geturl()[:160])
                if getattr(result, "_route_round_trip", False):
                    # Back from the school's side by the login's route, unseen by this wait (_note_route_hop): the
                    # next try of the PDF is the one after the login, as when the wait saw it come back, and a page
                    # other than the article has the article opened again below. ACS (10.1021/jacs.6c10351, Windows
                    # 2026-11-26): the school's sign-in kept from the paper before, the login came back to its home
                    # page, taken for one to choose the school on until the page wait ran out (login_not_reached).
                    result._route_round_trip, returned, visited_idp = False, True, True
                if (on_publisher and self._is_success_article_url(here.geturl())
                        and not self._is_auth_page(here.geturl()) and not self._challenge_shell(page)
                        and (returned or time.time() - last_probe >= self.WAIT_PROBE_EVERY_SEC)
                        and self._looks_logged_out(page)):
                    # Whoever signed in (this program or the user), the article page may
                    # give its PDF although it still looks signed out to the rules (ASCE's
                    # "GET ACCESS" after the login waited out five minutes, 2026-11-02): try it.
                    after_login, returned, last_probe = returned and self._school_login_done(), False, time.time()
                    if self._probe_pdf_while_waiting(page, result, after_login=after_login):
                        return False  # signed in, and the page still offers or denies the article
                elif (on_publisher and article_returns < 2
                      and (visited_idp or self._at_login_landing(here.geturl(), result))
                      and not self._is_success_article_url(here.geturl())
                      and not self._is_auth_page(here.geturl())
                      and not self._challenge_shell(page)):
                    # Back from the IdP on a publisher page that is neither the
                    # article nor a login/chooser page (Taylor & Francis drops the
                    # redirect and lands on its home page): open the article. So too
                    # on the page a publisher's login ends on once the school was chosen,
                    # its sign-in still valid and the IdP passed unseen between two
                    # passes (Science: choosing the school again there was no login).
                    article_returns += 1
                    try:
                        open_page(page, result.article_url, timeout_ms=60_000)
                        self._event(result, "idp_return_article", here.geturl()[:160])
                        settle(page, 3_000)
                        if not self._challenge_shell(page) and not self._looks_logged_out(page):
                            # The login went round, if unseen: a session at the federation's
                            # service passed the school's own server by (PNAS via OpenAthens,
                            # 2026-11-17), and the page read before it is read again.
                            result._login_round_trip = True
                            return True
                        if self._at_login_landing(here.geturl(), result):
                            # From the login landing the login went round as well, though the article
                            # is still offered or denied: the next pass tries the PDF and, with the
                            # page's evidence, ends the wait as not subscribed. NEJM Catalyst
                            # (10.1056/cat.25.0121, Windows 2026-11-23): the school's sign-in kept from
                            # the paper before, authenticateSharedSP, "Get Access" again; the wait ran
                            # out on the article (login_not_reached).
                            result._login_round_trip = returned = True
                    except Exception as exc:
                        self._event(result, "idp_return_article_error", type(exc).__name__)
                    continue
                if marker != last_state:
                    self._event(result, "login_state", marker)
                    last_state = marker
                    confirmation = self._idp_confirmation(page)
                    if confirmation and confirmation not in self.IDP_ACCEPTED_CONFIRMATIONS:
                        # A second factor (Duo) is the user's; the agreements are
                        # accepted below (_accept_idp_confirmation).
                        self._event(result, "idp_confirmation_required", confirmation)
                    page_since = time.time()
                elif self._user_away:
                    if wait.paused:
                        page_since = time.time()
                    elif time.time() - page_since >= AWAY_WAIT_SEC:
                        # Nothing moved on this page and the user seems away.
                        self._wait_ran_out(result)
                        return False
                if self._challenge_shell(page):
                    if not self._wait_for_challenge(page, result, deadline=deadline):
                        return False
                    continue
                if self._return_from_login_site(page, result):
                    continue
                if (self._accept_publisher_terms(page, result) or self._accept_idp_confirmation(page, result)
                        or self._skip_personal_account_offer(page, result)):
                    continue
                if manual_selection:
                    if self._is_challenge_page(page):
                        if not self._wait_for_challenge(page, result, deadline=deadline):
                            return False
                        continue
                    block_reason = self._login_block_reason(page)
                    if block_reason:
                        self._event(result, block_reason, getattr(self, "_block_evidence", ""))
                        return False
                stuck = self._stuck_on_school_site(page, result)
                if stuck:
                    result.reason = result.state = "idp_no_return_to_publisher"
                    result._stopped_host = urlparse(stuck).hostname or ""
                    self._event(result, "idp_no_return_to_publisher",
                                f"{stuck[:200]} | {self._title(page)[:80]} | {self.SCHOOL_SITE_STAY_SEC} s without returning")
                    self._snapshot(page, result, "login stopped on the school's site")
                    return False
                if self._follow_federated_login_option(page, result):
                    continue
                if self._is_human_login_page(page):
                    if not any(s["why"] == "waiting for the user: school login" for s in result.snapshots):
                        self._snapshot(page, result, "waiting for the user: school login")
                    continue
                if manual_selection and self.adapter.institution_chooser_open(page):
                    # The publisher's own chooser: choose there; no generic
                    # Continue/SSO action while the user may be interacting.
                    self._select_institution(page, result)
                    continue
                self._dismiss_cookie_banners(page, result)
                self._click_optional_continue(page, result)
                if self._is_challenge_page(page):
                    if self._wait_for_challenge(page, result, deadline=deadline):
                        continue
                    self._event(result, "challenge_or_viewer_timeout", self._body_text(page, 500))
                    return False
                if self._return_to_record_article_if_needed(page, result, result.doi):
                    if not self._looks_logged_out(page):
                        return True
                    continue
                if self._article_access_available(page):
                    return True
                # After the IdP some publishers (Taylor & Francis) land on their
                # home page with the institution session active: go back to the
                # article. CARSI is automated too, so this applies in every mode.
                if (session_returns < 2 and self._has_publisher_institution_session(page)
                        and not self._is_success_article_url(getattr(page, "url", ""))):
                    # Bounded: a page type the rules do not know as an article
                    # (ScienceDirect book chapters, 2026-10-31) reloaded forever.
                    session_returns += 1
                    try:
                        open_page(page, result.article_url, timeout_ms=60_000)
                        self._event(result, "institution_session_return_article", result.article_url)
                        settle(page, 3_000)
                        self._dismiss_cookie_banners(page, result)
                        if not self._looks_logged_out(page):
                            return True
                        continue
                    except Exception as exc:
                        self._event(result, "institution_session_return_error", f"{type(exc).__name__}: {exc}")
                block_reason = self._login_block_reason(page)
                if block_reason:
                    self._event(result, block_reason, getattr(self, "_block_evidence", "") or self._body_text(page, 500))
                    return False
                if manual_selection:
                    if self._open_adapter_login_page(page, result):
                        entry_opened = False  # the next site's own entry is still to be opened
                        continue
                    if (not entry_opened and self._is_success_article_url(str(page.url))
                            and not self._has_visible_editable_input(page)):
                        # The first entry lookup can run before the article page has
                        # rendered its entry (a publisher's silent redirect; ScienceDirect
                        # right after linkinghub, 2026-10-31). Open the official entry
                        # once it appears, then leave the user's institution selection alone.
                        entry_opened = self._click_sso_entry(page, result)
                        if entry_opened:
                            continue
                    self._select_institution(page, result)
                    continue
                if marker != last_auto_action or time.time() - last_auto_action_at > 10:
                    if self._select_institution(page, result):
                        settle(page, 2_000)
                        last_auto_action = marker
                        last_auto_action_at = time.time()
                        continue
                    if self._looks_logged_out(page) and self._click_sso_entry(page, result):
                        settle(page, 2_000)
                        self._select_institution(page, result)
                        last_auto_action = marker
                        last_auto_action_at = time.time()
                        continue
                    if self._click_openathens_entry(page, result):
                        settle(page, 2_000)
                        self._select_institution(page, result)
                        last_auto_action = marker
                        last_auto_action_at = time.time()
                        continue
                    self._select_institution(page, result)
                    last_auto_action = marker
                    last_auto_action_at = time.time()
                if self._article_access_available(page):
                    return True
            if not manual_selection and self._has_publisher_institution_session(page):
                try:
                    open_page(page, result.article_url, timeout_ms=60_000)
                    self._event(result, "institution_session_return_article", result.article_url)
                    settle(page, 3_000)
                    self._dismiss_cookie_banners(page, result)
                    return not self._looks_logged_out(page)
                except Exception as exc:
                    self._event(result, "institution_session_return_error", f"{type(exc).__name__}: {exc}")
            self._wait_ran_out(result)
            return False

    # The school's account cannot sign in (login state J). Shibboleth's own
    # words ("Your account is locked.", "Your password has expired.") and the
    # Chinese ones a CAS prints; "账号被锁定怎么办" help links name no state.
    _IDP_ACCOUNT_LOCKED_RE = re.compile(r"your account is locked|(?:账号|帐号|账户|帐户)(?:已经被|已被|已)锁定", re.I)
    _IDP_PASSWORD_EXPIRED_RE = re.compile(r"your password has expired|密码已(?:经)?过期", re.I)
    # The school's IdP asks the user to agree before it goes on (login state K):
    # Shibboleth's attribute-release and terms-of-use forms, whatever the language.
    # By their forms' fixed field names, whatever the page's language: Shibboleth's terms of use
    # and attribute release; SimpleSAMLphp's and Apereo CAS's attribute release (schools of other
    # sign-in software, user 2026-11-19: what a school asks after its sign-in passes by itself).
    _IDP_CONFIRMATION_JS = """() => document.querySelector('[name="_eventId_TermsRejected"]') ? 'terms-of-use'
        : document.querySelector('[name="_shib_idp_consentOptions"], [name="_shib_idp_consentIds"]') ? 'attribute-release'
        : document.querySelector('form input[name="StateId"]') && document.querySelector('form [name="yes"]')
          ? 'attribute-release-simplesamlphp'
        : document.querySelector('form [name="_eventId_confirm"]') ? 'attribute-release-cas' : ''"""
    # Shibboleth's "Message Security Error": the identity provider could not trust the
    # publisher's request (a school's IdP to Elsevier, 2026-11-12); AD FS's "An error
    # occurred. Contact your administrator" (two schools' AD FS, 2026-11-13).
    _IDP_ERROR_RE = re.compile(r"未知错误|系统错误|服务异常|认证失败|出错了|\b5\d{4}\b.{0,20}错误|an unexpected error|error code|system error"
                               r"|message security error|an error occurred\. contact your administrator", re.I)

    # A publisher's own terms form on the way to the school: SIAM's SAML consent
    # ("I have read and agree to the Terms and Conditions and Privacy Policy.",
    # Atypon's /action/saml2post) held the login until the page wait ran out
    # (2026-11-07). The user asked to have such forms accepted (2026-11-08). Only
    # on the publisher's site; the school's own: ``_accept_idp_confirmation``.
    _PUBLISHER_TERMS_JS = r"""() => {
        const visible = el => !!el && el.getClientRects().length > 0;
        for (const form of document.querySelectorAll('form')) {
            if (!visible(form)) continue;
            const text = (form.innerText || '').replace(/\s+/g, ' ').trim();
            if (text.length > 300 || !/^I (?:have read and )?(?:agree|accept) to the ?Terms\b/i.test(text)) continue;
            const yes = [...form.querySelectorAll('input[type=submit], button[type=submit], button:not([type])')]
                .find(el => visible(el) && !/^\s*(?:no|cancel|decline)\b/i.test(el.value || el.innerText || ''));
            if (!yes) continue;
            yes.setAttribute('data-papersearch-terms', '1');
            return text.slice(0, 120);
        }
        return '';
    }"""
    PUBLISHER_TERMS_TRIES = 2

    def _accept_publisher_terms(self, page: Any, result: DownloadResult) -> bool:
        """Agree to a publisher's terms form shown during the login; True when clicked."""
        url = str(getattr(page, "url", "") or "")
        if (not self._on_publisher_host(url) or self._is_idp_host(urlparse(url).netloc)
                or sum(e["state"] == "publisher_terms_accepted" for e in result.events) >= self.PUBLISHER_TERMS_TRIES):
            return False
        try:
            terms = page.evaluate(self._PUBLISHER_TERMS_JS)
        except Exception as exc:
            if not _is_browser_error(exc):
                raise
            return False
        if not terms or not self._click_control(page, page.locator('[data-papersearch-terms="1"]').first,
                                                 result, "accept the publisher's terms"):
            return False
        self._event(result, "publisher_terms_accepted", f"{terms} @ {url[:160]}")
        settle(page, 2_000)
        return True

    # After the school's sign-in, the publisher's offer of an account of the user's own (Elsevier ID's
    # "Personalize your experience. We now know you're from <school>. … enter your email to sign in or
    # create an Elsevier account", 2026-11-22, once the browser kept no Elsevier account's sign-in): the
    # school's access needs none, so it is skipped (user, 2026-11-22). Its empty email field, and a
    # "Skip", "Not now" or "No thanks", else its close (×), marked for the click.
    _ACCOUNT_OFFER_JS = r"""() => {
        const shown = el => !!el && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';
        const words = el => [el.innerText || el.value || '', el.getAttribute('aria-label') || '', el.getAttribute('title') || '']
            .join(' ').replace(/\s+/g, ' ').trim();
        const body = ((document.body && document.body.innerText) || '').replace(/\s+/g, ' ').slice(0, 4000);
        const OFFER = /personali[sz]e your experience|\b(?:sign|log) in or (?:create|register)\b|\bcreate (?:an?|your)(?: free)?(?: [\w-]+)? account\b|\bregister for (?:an?|your)(?: free)? account\b|创建(?:个人)?账[号户]|注册(?:个人)?账[号户]/i;
        if (!OFFER.test(body)) return null;
        const email = [...document.querySelectorAll('input')].filter(el => shown(el) && !el.disabled && !el.readOnly
            && (el.type === 'email' || /e-?mail|邮箱/i.test([el.name, el.id, el.autocomplete, el.placeholder,
                el.getAttribute('aria-label'), el.labels && [...el.labels].map(l => l.innerText).join(' ')].join(' '))));
        if (!email.length || email.some(el => String(el.value || '').length > 0)) return null;  // someone typing: theirs
        const controls = [...document.querySelectorAll('button, a, [role="button"], input[type="button"], input[type="submit"]')]
            .filter(el => shown(el) && !el.disabled);
        const SKIP = /^(?:skip(?: for now| this step)?|not now|no,? thanks?|maybe later|remind me later|later|continue without(?: an?)?(?: account| signing in| sign-?in| registering)|continue as (?:a )?guest|跳过|暂不|以后再说|稍后再说)$/i;
        const named = el => `${el.getAttribute('aria-label') || ''} ${el.getAttribute('title') || ''}`;
        let kind = 'skip', pick = controls.find(el => SKIP.test(words(el)));
        if (!pick) {
            kind = 'close';
            pick = controls.find(el => /^(?:close|dismiss|关闭|[×✕✖xX])$/i.test((el.innerText || el.value || '').trim())
                || /\bclose\b|\bdismiss\b|关闭/i.test(named(el))
                || (!(el.innerText || '').trim() && /(?:^|[-_ ])close(?:$|[-_ ])/i.test(`${el.id} ${el.getAttribute('class') || ''}`)));
        }
        if (pick) pick.setAttribute('data-papersearch-offer', '1');
        const heading = ((document.querySelector('h1, h2') || {}).innerText || '').replace(/\s+/g, ' ').trim();
        return {kind: pick ? kind : '', label: pick ? words(pick).slice(0, 60) : '', heading: heading.slice(0, 80)};
    }"""
    ACCOUNT_OFFER_SKIPS = 2

    def _skip_personal_account_offer(self, page: Any, result: DownloadResult) -> bool:
        """After the school's sign-in, on the publisher's site or its sign-in service: skip its offer
        of a personal account (``_ACCOUNT_OFFER_JS``). Still offered after ``ACCOUNT_OFFER_SKIPS``
        clicks, or with nothing to skip it by, the article is opened again, once. True when done."""
        url = str(getattr(page, "url", "") or "")
        if (not self._school_login_done() or not (self._on_publisher_host(url) or self._is_auth_page(url))
                or self._is_idp_host(urlparse(url).netloc) or self._on_school_login_page(url)):
            return False
        try:
            offer = page.evaluate(self._ACCOUNT_OFFER_JS)
        except Exception as exc:
            if not _is_browser_error(exc):
                raise
            return False
        if not isinstance(offer, dict):
            return False
        where = f"{offer.get('heading') or ''} @ {url[:160]}"
        skips = sum(e["state"] == "personal_account_offer_skipped" for e in result.events)
        if offer.get("kind") and skips < self.ACCOUNT_OFFER_SKIPS and self._click_control(
                page, page.locator('[data-papersearch-offer="1"]').first, result, "skip the publisher's account offer"):
            self._event(result, "personal_account_offer_skipped", f"{offer['kind']} \"{offer.get('label') or ''}\" | {where}")
            settle(page, 3_000)
            return True
        if not result.article_url or any(e["state"] == "personal_account_offer_left" for e in result.events):
            return False
        open_page(page, result.article_url, timeout_ms=60_000)
        self._event(result, "personal_account_offer_left", where)
        settle(page, 3_000)
        return True

    # The school's IdP asking to agree before it goes on (Shibboleth's attribute
    # release and terms of use): accepted for the user too, as they asked
    # (2026-11-08). The release keeps the choices the school preselected; the
    # terms' own "I accept" box is ticked. A second factor (Duo) stays the user's,
    # and so does a confirmation still shown after two accepts in one article.
    IDP_ACCEPTED_CONFIRMATIONS = ("attribute-release", "terms-of-use", "attribute-release-simplesamlphp",
                                  "attribute-release-cas")
    IDP_CONFIRMATION_TRIES = 2
    # Its "agree" control; SimpleSAMLphp's "remember" box ticked too, as Shibboleth's preselected
    # "ask again only if it changes" (that publisher is not asked about again).
    _IDP_ACCEPT_JS = r"""(kind) => {
        const visible = el => !!el && el.getClientRects().length > 0;
        const agree = {'attribute-release-simplesamlphp': '[name="yes"]',
                       'attribute-release-cas': '[name="_eventId_confirm"]'}[kind] || '[name="_eventId_proceed"]';
        const proceed = [...document.querySelectorAll(agree)].find(visible);
        if (!proceed) return false;
        const boxes = {'terms-of-use': '_shib_idp_consentIds', 'attribute-release-simplesamlphp': 'saveconsent'}[kind];
        if (boxes && proceed.form)
            for (const box of proceed.form.querySelectorAll(`input[type=checkbox][name="${boxes}"]`))
                if (!box.checked && visible(box)) box.setAttribute('data-papersearch-idp', 'tick');
        proceed.setAttribute('data-papersearch-idp', 'proceed');
        return true;
    }"""

    def _accept_idp_confirmation(self, page: Any, result: DownloadResult) -> bool:
        """Agree to the school's attribute release or terms of use; True when clicked.
        Otherwise the user is told once that the page waits for them."""
        kind = self._idp_confirmation(page)
        if kind not in self.IDP_ACCEPTED_CONFIRMATIONS:
            return False
        url = str(getattr(page, "url", "") or "").split("?", 1)[0]
        if sum(e["state"] == "idp_confirmation_accepted" for e in result.events) < self.IDP_CONFIRMATION_TRIES:
            try:
                ready = page.evaluate(self._IDP_ACCEPT_JS, kind)
            except Exception as exc:
                if not _is_browser_error(exc):
                    raise
                ready = False
            if ready:
                for box in page.locator('[data-papersearch-idp="tick"]').all():
                    self._click_control(page, box, result, "tick the school's terms of use")
                if self._click_control(page, page.locator('[data-papersearch-idp="proceed"]').first,
                                       result, "accept the school's confirmation"):
                    self._event(result, "idp_confirmation_accepted", f"{kind} @ {url[:160]}")
                    settle(page, 2_000)
                    return True
        if getattr(result, "_idp_confirmation_left", "") != kind:
            result._idp_confirmation_left = kind
            self._event(result, "idp_confirmation_required", kind)
        return False

    def _idp_confirmation(self, page: Any) -> str:
        """What the school's IdP asks the user to agree to, if anything: Shibboleth's
        attribute release or terms of use, or a Duo second factor."""
        if not self._is_idp_host(urlparse(str(getattr(page, "url", "") or "")).netloc):
            return ""
        try:
            kind = page.evaluate(self._IDP_CONFIRMATION_JS)
        except Exception as exc:
            if not _is_browser_error(exc):
                raise
            return ""
        if kind:
            return str(kind)
        text = self._body_text(page, 2_000)
        if "authentication with duo is required" in text.lower():
            return "duo"
        return "second_factor" if self._SECOND_FACTOR_RE.search(text) else ""

    # The school's page asking for a second factor before it lets the login go on: a
    # choice of ways (WeCom scan, a code) with no field or code shown yet was taken for a
    # page the login had ended on, the item ended in 13 s and the user was never told
    # (a school's CAS, "访问【联邦身份认证】需要二次验证", 2026-11-21). By the words naming
    # the second step; a first login page offering to sign in by a scan or a code names none.
    _SECOND_FACTOR_RE = re.compile(
        r"二次(?:验证|认证)|双因素|双因子|多因素|两步验证|双重(?:验证|认证)"
        r"|two[- ]step verification|2-step verification|two[- ]factor|multi[- ]?factor|second factor"
        r"|approve (?:the )?sign[- ]?in request|verify your identity", re.I)

    def _federation_list_lacks_ours(self, page: Any) -> str:
        """A federation list without the school's federation: no route for the school, so waiting
        for a login cannot succeed. One rule for every chooser: a <select> named a
        federation (its id or name, or its placeholder: BMJ's #shib-fed-select,
        AACR's #FederationDropdown "--Select a Federation--" listing only the UK,
        US and German federations, 2026-11-02) with two or more entries, none of
        them the school's federation. The list and its entries, or "" (a list with it, or none)."""
        federation = self.federation
        if federation is None:
            return ""
        for select in self._page_selects(page):
            options = [o for o in select.get("options") or () if isinstance(o, (list, tuple)) and len(o) == 2]
            name = str(select.get("name") or "")
            placeholder = str(options[0][1]) if options else ""
            entries = [str(label) for value, label in options if str(value).strip() and str(label).strip()]
            if (not (re.search(r"fed", name, re.I) or re.search(r"federation", placeholder, re.I)) or len(entries) < 2
                    or any(federation.matches(label) for label in entries)):
                continue
            return f"{name}: {', '.join(label[:40] for label in entries[:6])}"
        if self._on_publisher_host(str(getattr(page, "url", "") or "")):
            listing = page.locator(self._FEDERATION_LINK_LIST).first
            try:
                if listing.is_visible() is True:
                    entries = [label.strip() for label in listing.get_by_role("link").all_text_contents() if label.strip()]
                    if len(entries) >= 2 and not any(federation.matches(label) for label in entries):
                        return f"federation links: {', '.join(label[:40] for label in entries[:6])}"
            except Exception as exc:
                # A read the browser could not answer while the page changed (a
                # publisher's chooser, 2026-11-14): settles nothing, looked at again next pass.
                if not _is_browser_error(exc):
                    raise
        return ""

    def _openathens_lacks_school(self, page: Any) -> bool:
        """OpenAthens's "Find your institution" answers "No institutions found" for
        the configured school: it lists OpenAthens members, not CARSI schools
        (Sage's OpenAthens route: no CARSI school is listed, 2026-11-01)."""
        if (self.federation is None
                or urlparse(str(getattr(page, "url", "") or "")).hostname != "login.openathens.net"):
            return False
        try:
            if page.get_by_text("No institutions found", exact=True).first.is_visible() is not True:
                return False
            typed = " ".join(str(page.locator("input[type='text']:visible").first.input_value(timeout=2_000) or "").split())
        except Exception as exc:
            if not _is_browser_error(exc):
                raise
            return False
        queries = [q.lower() for q in self._search_queries(list(self._institution_names()))]
        if typed.lower() not in queries:
            return False  # the user's own search
        # A name followed by another of the school's in Latin letters, the one OpenAthens lists
        # by, is searched by that one first ("The University of <town>" listed as "University
        # of <town>", 2026-11-17).
        return not any(q.isascii() for q in queries[queries.index(typed.lower()) + 1:])

    # The words that made a block decision, for its record.
    _BLOCK_WORDS = re.compile(
        r"your account is locked|your password has expired|密码已(?:经)?过期|(?:账号|帐号|账户|帐户)(?:已经被|已被|已)锁定"
        r"|未知错误|系统错误|服务异常|认证失败|出错了|an unexpected error|error code|system error"
        r"|sorry, you have been blocked|no institutions found|not registered for use with this service"
        r"|application you have accessed is not registered|may not be enabled for this type of authentication"
        r"|can't find your institution|access to this resource has been restricted by your organization|oa-ap-4032"
        r"|不支持的请求|does not have access to this resource|message security error|reported an idp error"
        r"|an error occurred\. contact your administrator|application not authorized to use cas"
        r"|metadata ?not ?found|没有找到元信息"
        r"|temporarily unavailable|verify you are human|are you a robot|checking your browser|正在进行安全验证", re.I)

    def _login_block_reason(self, page: Any) -> str:
        """Why the login cannot go on here ("" = it can); the words or rule that
        decided are kept in ``_block_evidence`` for the event."""
        code = self._login_block_check(page)
        self._block_evidence = self._block_evidence_for(code, page) if code else ""
        return code

    def _block_evidence_for(self, code: str, page: Any) -> str:
        if code == "login_page_closed":
            return "the browser window was closed"
        if code == "idp_login_error" and self._on_browser_error_page(page):
            return f"the school's login server could not be reached: {self._school_unreachable}"
        if code == "institution_pdf_entitlement_missing":
            line = self._denial_line(page)
            if line:
                return line
        lists = self._federation_list_lacks_ours(page) if code == "institution_federation_unavailable" else ""
        if lists:
            return f"the federation list has no {self.federation.name} entry ({lists})"[:240]
        url = urlparse(str(getattr(page, "url", "") or ""))
        text = f"{self._title(page)}\n{self._body_text(page, 2_000)}"
        found = self._BLOCK_WORDS.search(text)
        if found:
            quoted = " ".join(text[max(0, found.start() - 60):found.end() + 60].split())
            return f'{url.hostname or ""}: "{quoted[:200]}"'
        return f"{url.hostname or ''}{url.path[:80]} | {self._title(page)[:80]} ({type(self.adapter).__name__} rule)"

    def _on_browser_error_page(self, page: Any) -> bool:
        """The browser's own error page after a navigation to the school's login
        server failed (``_follow_login_route``): nobody can sign in there."""
        return bool(getattr(self, "_school_unreachable", "")) and str(getattr(page, "url", "") or "").startswith(
            "chrome-error://")

    def _login_block_check(self, page: Any) -> str:
        if page.is_closed() is True:
            return "login_page_closed"  # the user closed the window
        if self._on_browser_error_page(page):
            # Two schools' login servers did not answer from abroad (2026-11-12).
            return "idp_login_error"
        try:
            parsed_idp = urlparse(str(getattr(page, "url", "") or ""))
            if self._is_idp_host(parsed_idp.netloc):
                said = f"{self._title(page)} {self._body_text(page, 1_500)}"
                if self._IDP_ACCOUNT_LOCKED_RE.search(said):
                    return "idp_account_locked"
                if self._IDP_PASSWORD_EXPIRED_RE.search(said):
                    return "idp_password_expired"
            if self._is_idp_host(parsed_idp.netloc) and (
                    "error" in parsed_idp.path.lower()
                    or self._IDP_ERROR_RE.search(f"{self._title(page)} {self._body_text(page, 1_500)}")):
                # The school's identity provider rejected this sign-in (a school's
                # CAS answering "50000 未知错误"): waiting longer cannot help.
                return "idp_login_error"
        except Exception:
            pass
        if self._publisher_access_blocked(page):
            return "publisher_access_blocked"
        if self._federation_list_lacks_ours(page) or self._openathens_lacks_school(page):
            return "institution_federation_unavailable"
        current_url = str(getattr(page, "url", "") or "").lower()
        haystack = f"{self._title(page)} {self._body_text(page, 2_000)}".lower()
        if self._is_challenge_page(page):
            return "challenge_or_viewer_timeout"
        if (
            "are you a robot" in haystack
            or "verify you are human" in haystack
            or "checking your browser" in haystack
            or "正在进行安全验证" in haystack
            or ("ray id:" in haystack and "cloudflare" in haystack)
        ):
            return "challenge_or_viewer_timeout"
        chooser = self.adapter.chooser_block_reason(page, current_url, haystack)
        if chooser is not None:
            return chooser
        if self._institution_pdf_entitlement_missing(page):
            return "institution_pdf_entitlement_missing"
        override = self.adapter.login_block_reason(page, haystack)
        if override is not None:
            return override
        if "unsupported request" in haystack and "not registered for use with this service" in haystack:
            return "institution_not_registered"
        # A publisher's Shibboleth saying the school's identity provider answered with
        # an error ("SAML response reported an IdP error ... AuthnFailed", 2026-11-12).
        if "saml response reported an idp error" in haystack:
            return "idp_login_error"
        # The same Shibboleth page in Chinese: "Web登陆服务 - 不支持的请求" on the
        # school's IdP, the school has not enabled this publisher (JAMA, 2026-11-07).
        if "不支持的请求" in haystack and self._is_idp_host(urlparse(current_url).netloc):
            return "institution_not_registered"
        # LibLynx (De Gruyter's chooser) after the school was chosen: "<school> does
        # not have access to this resource", the publisher denies the school (2026-11-07).
        if ("does not have access to this resource" in haystack
                and any(name.lower() in haystack for name in self._institution_names() if name)):
            return "institution_pdf_entitlement_missing"
        if "application you have accessed is not registered" in haystack:
            return "institution_not_registered"
        # Apereo CAS as the school's identity provider, the publisher not enabled there
        # ("Application Not Authorized to Use CAS", 2026-11-13).
        if "application not authorized to use cas" in haystack and self._is_idp_host(urlparse(current_url).netloc):
            return "institution_not_registered"
        # SimpleSAMLphp as the school's identity provider, the publisher not listed there:
        # "Metadata not found" in the browser's language, its "MetadataNotFound" line in
        # any ("没有找到元信息" on a Chinese browser, 2026-11-13).
        if (re.search(r"metadata ?not ?found|没有找到元信息", haystack)
                and self._is_idp_host(urlparse(current_url).netloc)):
            return "institution_not_registered"
        if "your institution may not be enabled for this type of authentication" in haystack:
            return "institution_not_registered"
        if "can't find your institution" in haystack and "institution sign in" in haystack:
            return "institution_not_registered"
        # OpenAthens: the user's organisation has not granted this resource
        # (error OA-AP-4032, the second test school on AHA journals, 2026-11-01).
        if (urlparse(current_url).hostname or "").endswith(".openathens.net") and (
                "access to this resource has been restricted by your organization" in haystack
                or "oa-ap-4032" in haystack):
            return "institution_not_registered"
        return ""

    # After its login the school's IdP may leave the browser on the school's own
    # site instead of sending it back: a test school's CAS ended on its portal
    # home page (…/login/home.do), nothing more happened
    # and nothing there said why: the IdP does not release to a publisher the
    # school has not enabled (2026-11-02). A page there that is no login form, no
    # SAML hand-over and no "please wait" page, unchanged this long, ends the item.
    SCHOOL_SITE_STAY_SEC = 12
    # A username-first page (Okta's "identifier" field, no password box yet: a
    # school's login was taken for its portal and ended, 2026-11-12) is a login;
    # a portal's search box is not. A QR or code login shows its code (a square
    # image or canvas, or the frame that draws it) or the box for the code: a page
    # that only mentions them is none (a school's portal home, whose notice spoke of
    # signing in by scanning a code, was waited on as its login page, 2026-11-18).
    _SCHOOL_PAGE_STATE_JS = r"""() => {
        const editable = el => el.getClientRects().length > 0 && !el.disabled && !el.readOnly;
        const text = (document.body && document.body.innerText || '').slice(0, 4000);
        const qrShown = () => [...document.querySelectorAll('canvas, img, iframe')].some(el => {
            const box = el.getBoundingClientRect();
            return el.tagName === 'IFRAME' ? box.width >= 200 && box.height >= 200
                : box.width >= 100 && Math.abs(box.width - box.height) <= 0.1 * box.width;
        });
        const codeBox = () => [...document.querySelectorAll('input')].some(el => editable(el)
            && /code|captcha|otp|验证码|校验码|动态码/i.test(`${el.name} ${el.id} ${el.placeholder || ''} ${el.autocomplete || ''}`));
        return {
        ready: document.readyState === 'complete',
        login: !!document.querySelector('input[type="password"], input[autocomplete="one-time-code"]')
            || [...document.querySelectorAll('input')].some(el => editable(el) && ['text', 'email'].includes(el.type)
                && (el.type === 'email'
                || /username|email/i.test(el.autocomplete || '')
                || /user|login|identifier|account|email|netid|学号|工号|账号|帐号/i.test(`${el.name} ${el.id}`)))
            || (/扫码|二维码|QR ?code/i.test(text) && qrShown())
            || (/验证码|verification code/i.test(text) && codeBox())
            // SimpleSAMLphp's page for choosing how to sign in, one box per way (its
            // "multiauth" module; the buttons hidden in the boxes, 2026-11-13).
            || !!document.querySelector('form [name^="sourceChoice["]'),
        handover: !!document.querySelector('input[name="SAMLResponse"], input[name="SAMLRequest"], input[name="RelayState"]')
            || /^\s*(?:loading|please wait|redirecting|正在跳转|跳转中|请稍候|处理中)/i.test(document.title || '')};
    }"""

    def _school_domain(self, result: DownloadResult | None) -> str:
        """The school's own registrable domain: its entityID's, else the IdP's this item visited."""
        host = urlparse(self._entity_id()).hostname or getattr(result, "_idp_host", "")
        return access_rules.registrable_domain(host) if host else ""

    def _school_or_federation_page(self, url: str, result: DownloadResult | None = None, *,
                                   include_publisher_chooser: bool = True) -> bool:
        """The school's IdP or another page of its own site (its registrable domain),
        or a federation's school chooser. Publisher-owned choosers are included
        by default; their cookie prompts can be answered separately. The school's
        own pages remain protected even if an adapter calls one a chooser."""
        host = (urlparse(url).hostname or "").lower()
        if not host:
            return False
        if self._is_idp_host(host):
            return True
        school = self._school_domain(result)
        if school and access_rules.registrable_domain(host) == school:
            return True
        if not include_publisher_chooser and self.adapter.is_institution_chooser(url):
            return False
        return self._is_federation_chooser(url)

    def _stuck_on_school_site(self, page: Any, result: DownloadResult) -> str:
        """The page's URL when the login has stayed on a page of the school's own
        site, after the school's login, for ``SCHOOL_SITE_STAY_SEC`` (see above)."""
        url = str(getattr(page, "url", "") or "")
        host = (urlparse(url).hostname or "").lower()
        if self._is_idp_host(host):
            result._idp_host = getattr(result, "_idp_host", "") or host
        school = self._school_domain(result)
        if (not school or access_rules.registrable_domain(host) != school or self._on_publisher_host(url)
                or self._idp_confirmation(page)):
            result._school_page = None
            return ""
        try:
            state = page.evaluate(self._SCHOOL_PAGE_STATE_JS)
        except Exception as exc:
            if not _is_browser_error(exc):
                raise
            state = None
        if isinstance(state, dict) and state.get("login"):
            result._school_login_seen = True  # the school's login form: the login has started
        if (not isinstance(state, dict) or not state.get("ready") or state.get("login") or state.get("handover")
                or not (getattr(result, "_visited_idp", False) or getattr(result, "_school_login_seen", False))):
            result._school_page = None
            return ""
        seen = getattr(result, "_school_page", None)
        if not seen or seen[0] != url:
            result._school_page = (url, time.time())
            return ""
        return url if time.time() - seen[1] >= self.SCHOOL_SITE_STAY_SEC else ""

    def _open_adapter_login_page(self, page: Any, result: DownloadResult | None) -> bool:
        """Go to the adapter's next login page, each once per item (an Elsevier
        journal's own institution login, then ScienceDirect's same article);
        True when navigated."""
        opened = ({e.get("detail") for e in result.events if e["state"] == "login_page_opened"}
                  if result is not None else set())
        target = next((url for url in self.adapter.login_page_urls(page) if url not in opened), None)
        if not target:
            return False
        if result is not None:
            result._login_site_from = str(getattr(page, "url", "") or "")
        open_page(page, target, timeout_ms=60_000)
        if result is not None:
            self._event(result, "login_page_opened", target)
        return True

    @staticmethod
    def _on_login_site(page: Any, result: DownloadResult | None) -> bool:
        """The page is on the site the adapter sent this item's login to
        (``_open_adapter_login_page``: ScienceDirect's same article for an Elsevier
        journal's own site), not on the site the login came from."""
        source = str(getattr(result, "_login_site_from", "") or "") if result is not None else ""
        host = (urlparse(str(getattr(page, "url", "") or "")).hostname or "").lower()
        return bool(source and host and host != (urlparse(source).hostname or "").lower())

    def _return_from_login_site(self, page: Any, result: DownloadResult) -> bool:
        """The adapter sent the login to another site (an Elsevier journal site's
        institution login is ScienceDirect's). Once that site shows the institution
        session or full-text access (also through ClinicalKey or a personal account,
        2026-10-31), open the article again on the journal's own site: whether the school
        has access, and which PDF to take, is that site's to answer. If the journal
        site still gives only the abstract, go back once to the login site's
        article, which then decides as before. True when navigated.

        Not in the login after a failed PDF: the journal's site has refused that PDF
        already, and the login site's article decides. Giving the article, its PDF is
        taken there (``_article_access_available``); denying it to the school's session,
        the school has no access (``_login_block_reason``). jacc.org
        (10.1016/j.jcmg.2025.09.021, Windows 2026-11-23): "This is an Open Access Article"
        by "GET ACCESS", its PDF 403; ScienceDirect's same article showed "Open access" and
        its full text, and the login waited a page wait there and ended as pdf_not_captured."""
        url = str(getattr(page, "url", "") or "")
        host = (urlparse(url).hostname or "").lower()
        source = getattr(result, "_login_site_from", "")
        fallback = getattr(result, "_login_site_fallback", "")
        if source and host != (urlparse(source).hostname or "").lower():
            if getattr(result, "_pdf_retry_login", False):
                return False
            if not (self._has_publisher_institution_session(page) or self._article_access_available(page)):
                return False
            result._login_site_from, result._login_site_fallback = "", url
            target, state = result.article_url or source, "login_site_left"
        elif (fallback and host != (urlparse(fallback).hostname or "").lower()
                and self.adapter.is_article_page_url(url) and self._looks_logged_out(page)):
            result._login_site_fallback = ""
            target, state = fallback, "login_site_fallback"
        else:
            return False
        open_page(page, target, timeout_ms=60_000)
        self._event(result, state, target[:160])
        settle(page, 3_000)
        self._wait_past_redirect_page(page, result)
        return True

    def _click_sso_entry(self, page: Any, result: DownloadResult | None = None) -> bool:
        """Open the institution login from this page: its entry, one inside the
        site's access menu (``_open_entry_from_access_menu``), or a hidden link to
        the site's institution sign-in (``_follow_hidden_institution_link``)."""
        return (self._click_page_sso_entry(page, result) or self._open_entry_from_access_menu(page, result)
                or self._follow_hidden_institution_link(page, result))

    # A link to the site's institution sign-in, shown or not, by its address or its
    # words: JAMA keeps "Sign In" (/signinshibboleth?returnUrl=<the article>) in an
    # account menu whose toggle is an icon without words, De Gruyter "Add
    # institutional access" (/login, its WAYF) in a closed menu (2026-11-02). Never a
    # personal account's, an OAuth sign-in or a registration.
    _HIDDEN_INSTITUTION_LINK_JS = r"""() => {
        const PATH = /shibboleth|\/wayf|ssostart|institutional-login|institution-login/i;
        const WORDS = /\binstitutional (?:login|log in|sign in|access)\b|\baccess through your (?:institution|organi[sz]ation)\b|\b(?:log|sign) ?in (?:via|through|with) (?:an |your )?institution\b/i;
        const NOT = /personal|individual|regist|oauth|sign-?up|purchase|subscribe|log-?out|sign-?out/i;
        for (const a of document.querySelectorAll('a[href]')) {
            let target;
            try { target = new URL(a.getAttribute('href'), location.href); } catch (_) { continue; }
            const label = (a.textContent || a.getAttribute('aria-label') || '').replace(/\s+/g, ' ').trim();
            if (!/^https?:$/.test(target.protocol) || !(PATH.test(target.pathname) || WORDS.test(label))
                    || NOT.test(target.pathname + ' ' + label)) continue;
            return {href: target.href, label: label.slice(0, 80), shown: a.getClientRects().length > 0};
        }
        return null;
    }"""

    def _follow_hidden_institution_link(self, page: Any, result: DownloadResult | None) -> bool:
        """When no institution entry shows: a link on the page, even hidden, whose
        address is the site's own institution sign-in is opened by its address,
        once per page. Only the publisher's own address that selects no IdP."""
        url = str(getattr(page, "url", "") or "")
        tried = getattr(result, "_hidden_entries", set()) if result is not None else set()
        if (result is None or url in tried or urlparse(url).scheme != "https" or not self._on_publisher_host(url)
                or self._is_auth_page(url) or self._is_human_login_page(page)
                or self._has_visible_editable_input(page)
                or page.locator('input[name*="institution" i]:visible, input[placeholder*="institution" i]:visible, '
                                'input[name*="school" i]:visible, input[placeholder*="school" i]:visible').count()):
            return False  # never while the user may be choosing or typing here
        result._hidden_entries = tried | {url}
        try:
            link = page.evaluate(self._HIDDEN_INSTITUTION_LINK_JS)
        except Exception as exc:
            if not _is_browser_error(exc):
                raise
            return False
        href = str(link.get("href") or "") if isinstance(link, dict) else ""
        if not href:
            return False
        if not self._manual_institution_target_allowed(href):
            self._event(result, "hidden_entry_refused", href[:200])
            return False
        open_page(page, href, timeout_ms=30_000)
        self._event(result, "sso_entry_clicked",
                    f"hidden institution link{'' if not link.get('shown') else ' (shown)'}: "
                    f"\"{link.get('label') or ''}\" -> {href}"[:300])
        return True

    # Controls that open a site's access menu or login panel instead of a page:
    # "GET ACCESS" and "Login / Register" on ascelibrary.org (2026-11-02), "Access
    # options", "Sign in". A link to a login page is not one of them. An access
    # menu comes first: SIAM's "Register / Sign In", earlier on the page than its
    # "Get Access", went to its personal account sign-in (2026-11-08).
    _ACCESS_MENU_JS = r"""() => {
        const shown = el => el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';
        const MENUS = [/^(?:get access|access options)$/i,
                       /^(?:(?:log ?in|sign ?in)(?: ?\/ ?register)?|register ?\/ ?(?:log ?in|sign ?in))$/i];
        const TOGGLES = ['aria-haspopup', 'aria-expanded', 'aria-controls', 'data-toggle', 'data-bs-toggle', 'data-target'];
        for (const MENU of MENUS) {
            for (const el of document.querySelectorAll('button, [role="button"], a')) {
                if (!shown(el) || el.closest('form')) continue;
                const label = (el.innerText || el.getAttribute('aria-label') || '').replace(/\s+/g, ' ').trim();
                // A screen-reader hint can be part of innerText ("Sign In Open Menu").
                const menuLabel = label.replace(/\s+open menu$/i, '');
                if (!MENU.test(menuLabel)) continue;
                const href = (el.getAttribute('href') || '').trim();
                if (el.tagName === 'A' && href && !href.startsWith('#') && !/^javascript:/i.test(href)
                        && !TOGGLES.some(name => el.hasAttribute(name))) continue;
                el.click();
                return label;
            }
        }
        return '';
    }"""
    # The institution entry, by its words or its address: never a personal login,
    # a registration or a purchase, never a control of a form with a password field.
    _INSTITUTION_ENTRY_JS = r"""() => {
        const shown = el => el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';
        const WORDS = /\b(?:institutional (?:login|log in|sign in|access|users)|access through your (?:institution|organi[sz]ation)|(?:log|sign) ?in (?:via|through|with) (?:an |your )?institution|shibboleth|openathens)\b|^institution(?:al)?$/i;
        const PATHS = /\/action\/ssostart|\/wayf|shibboleth|\/sso\/|openathens/i;
        const NOT = /personal|individual|register|purchase|\bbuy\b|subscribe|member/i;
        const controls = [...document.querySelectorAll('a, button, [role="button"]')];
        for (const [index, el] of controls.entries()) {
            if (!shown(el)) continue;
            // A link inside a login form opens a page and submits nothing (BMJ's
            // "Log in via institution" sits in its login box, 2026-11-02).
            const form = el.closest('form');
            if (el.tagName !== 'A' && form && form.querySelector('input[type="password"]')) continue;
            const label = (el.innerText || el.getAttribute('aria-label') || '').replace(/\s+/g, ' ').trim();
            const href = el.tagName === 'A' && el.href && !/^javascript:/i.test(el.href) ? el.href : '';
            let path = '';
            try { path = href ? new URL(href).pathname : ''; } catch (_) {}
            if (NOT.test(label) || !(WORDS.test(label) || PATHS.test(path))) continue;
            return {label: label.slice(0, 120), href, index};
        }
        return null;
    }"""

    # In an opened access menu only: its "Check Access" when the panel around it says the access is an
    # institution's. APA PsycNET's "Get Access" panel: "You may have access to this content with your personal
    # login credentials or through your institutional subscription. CHECK ACCESS", which opens its sign-in page
    # with the institutions' list (select#entityID); no entry was found there (2026-11-24). Elsewhere "Check
    # Access" is an offer (access_rules.OFFER_LABEL).
    _MENU_CHECK_ACCESS_JS = r"""() => {
        const shown = el => el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';
        const controls = [...document.querySelectorAll('a, button, [role="button"]')];
        for (const [index, el] of controls.entries()) {
            const label = (el.innerText || el.getAttribute('aria-label') || '').replace(/\s+/g, ' ').trim();
            if (!shown(el) || !/^check access$/i.test(label)) continue;
            for (let panel = el.parentElement, n = 0; panel && panel !== document.body && n < 6; panel = panel.parentElement, n++) {
                const text = (panel.innerText || '').replace(/\s+/g, ' ');
                if (text.length > 1500) break;
                if (/\binstitution(?:al)?\b/i.test(text)) {
                    const href = el.tagName === 'A' && el.href && !/^javascript:/i.test(el.href) ? el.href : '';
                    return {label: label.slice(0, 120), href, index};
                }
            }
        }
        return null;
    }"""

    def _open_entry_from_access_menu(self, page: Any, result: DownloadResult | None) -> bool:
        """Open the site's access menu once per page and take the institution entry
        inside it: the adapter's own rule, else ``_INSTITUTION_ENTRY_JS``. An
        address is opened only when it is the publisher's own and selects no IdP."""
        url = str(getattr(page, "url", "") or "")
        tried = getattr(result, "_access_menus", set()) if result is not None else set()
        if (result is None or url in tried or not self._on_publisher_host(url) or self._is_auth_page(url)
                or self._is_human_login_page(page) or self._has_visible_editable_input(page)):
            return False
        try:
            label = page.evaluate(self._ACCESS_MENU_JS)
            if not label:
                return False
            result._access_menus = tried | {url}  # opened once: a second click would close it
            self._event(result, "access_menu_opened", str(label)[:120])
            entry = None
            if pump_until(page, lambda: bool(page.evaluate(self._INSTITUTION_ENTRY_JS)
                                             or page.evaluate(self._MENU_CHECK_ACCESS_JS)), 2_500):
                if self.adapter.open_institution_entry(page, result):
                    return True
                entry = page.evaluate(self._INSTITUTION_ENTRY_JS) or page.evaluate(self._MENU_CHECK_ACCESS_JS)
            if not isinstance(entry, dict):
                return False
            href = str(entry.get("href") or "")
            if href and not self._manual_institution_target_allowed(href):
                self._event(result, "access_menu_entry_refused", href[:200])
                return False
            if href:
                open_page(page, href, timeout_ms=30_000)
            elif not self._click_control(page, page.locator('a, button, [role="button"]').nth(int(entry.get("index") or 0)),
                                         result, f"access-menu entry: {entry.get('label') or ''}"[:120]):
                return False  # nothing was clicked (script_click_failed)
        except Exception as exc:
            if not _is_browser_error(exc):
                raise
            self._event(result, "access_menu_error", f"{type(exc).__name__}: {str(exc)[:160]}")
            return False
        self._event(result, "sso_entry_clicked", f"access-menu: {entry.get('label') or href}"[:200])
        return True

    def _click_page_sso_entry(self, page: Any, result: DownloadResult | None = None) -> bool:
        own = self.adapter.own_institution_entry(page, result)
        if own is not None:
            return own
        if self._open_adapter_login_page(page, result):
            return True
        if self._is_human_login_page(page):
            return False
        parsed = urlparse(str(getattr(page, "url", "") or ""))
        host = (parsed.hostname or "").lower()
        opened = self.adapter.open_institution_entry(page, result)
        if opened is not None:
            return opened
        if host == "openathens.net" or host.endswith(".openathens.net"):
            # The federation page is already an SSO step. Generic OpenAthens
            # text/ancestor matching can click its logo or account sign-in.
            return False
        if self.federation is not None:
            return self._click_manual_institution_entry(page, result)
        sso_selectors = (
            "button:has-text('Access Through Your Institution')",
            "button:has-text('Access through your institution')",
            "a:has-text('Access Through Your Institution')",
            "a:has-text('Access through your institution')",
            "[role='button']:has-text('Access Through Your Institution')",
            "[role='button']:has-text('Access through your institution')",
            "button:has-text('Institutional Access')",
            "a:has-text('Institutional Access')",
            "button:has-text('Institutional Sign In')",
            "a:has-text('Change institution')",
            "button:has-text('Change institution')",
        )
        sso_selectors = (*self.adapter.sso_selectors, *sso_selectors)
        for selector in sso_selectors:
            try:
                control = page.locator(selector).first
                if not control.is_visible(timeout=1_500):
                    continue
                text = ""
                href = ""
                try:
                    text = control.inner_text(timeout=1_000)
                except Exception:
                    pass
                try:
                    href = control.get_attribute("href", timeout=1_000) or ""
                except Exception:
                    pass
                detail = {"selector": selector, "text": text[:200], "href": href[:300]}
                try:
                    clicked = self._click_control(page, control, result, f"institution entry: {selector}")
                except Exception:
                    control.click(timeout=10_000, no_wait_after=True, force=True)
                    clicked = True
                if not clicked:
                    continue  # nothing was clicked (script_click_failed)
                if result is not None:
                    self._event(result, "sso_entry_clicked", json.dumps(detail, ensure_ascii=False))
                return True
            except Exception:
                continue
        if self.adapter.click_institution_control(page, result):
            return True
        markers = [marker.lower() for marker in self.profile.sso_text_markers]
        try:
            clicked = page.evaluate(
                """
                (markers) => {
                  const visible = (el) => {
                    const rect = el.getBoundingClientRect();
                    const style = window.getComputedStyle(el);
                    return rect.width > 0 && rect.height > 0 && style.visibility !== 'hidden' && style.display !== 'none';
                  };
                  const candidates = [...document.querySelectorAll('a,button,[role="button"],input[type="button"],input[type="submit"],div,span')]
                    .filter(visible);
                  const exactMarkers = [
                    'access through your institution',
                    'access through institution',
                    'access through your organization',
                    'institutional login',
                    'log in through your institution',
                    'log in via your institution',
                    'provided by your institution',
                    'username/password provided by your institution',
                    'log in with username/password provided by your institution',
                    'change institution'
                  ];
                  const clickableSelector = 'a,button,[role="button"],input[type="button"],input[type="submit"]';
                  const textOf = (el) => [
                    el.innerText || '',
                    el.textContent || '',
                    el.value || '',
                    el.getAttribute('aria-label') || '',
                    el.getAttribute('title') || ''
                  ].join(' ').replace(/\\s+/g, ' ').trim().toLowerCase();
                  const detailOf = (el) => ({
                    text: textOf(el).slice(0, 180),
                    href: ((el.href || el.getAttribute('href') || '') + '').toLowerCase().slice(0, 240)
                  });
                  const matches = (el) => {
                    const text = textOf(el);
                    const href = ((el.href || el.getAttribute('href') || el.getAttribute('formaction') || '') + '').toLowerCase();
                    return exactMarkers.some(marker => text.includes(marker) || href.includes(marker))
                        || markers.some(marker => text.includes(marker) || href.includes(marker))
                        || href.includes('ssostart');
                  };
                  const clickMatched = (el) => {
                    const target = el.matches(clickableSelector)
                      ? el
                      : (el.closest(clickableSelector) || el.querySelector(clickableSelector));
                    if (!target) return null;
                    const detail = detailOf(el);
                    target.click();
                    return detail;
                  };
                  for (const el of candidates.filter((candidate) => candidate.matches(clickableSelector))) {
                    const matched = matches(el);
                    if (matched) {
                      const detail = clickMatched(el);
                      if (detail) return detail;
                    }
                  }
                  for (const el of candidates) {
                    const matched = matches(el);
                    if (matched) {
                      const detail = clickMatched(el);
                      if (detail) return detail;
                    }
                  }
                  return null;
                }
                """,
                markers,
            )
            if clicked:
                if result is not None:
                    self._event(result, "sso_entry_clicked", json.dumps(clicked, ensure_ascii=False))
                return True
        except Exception as exc:
            if result is not None:
                self._event(result, "sso_entry_error", f"{type(exc).__name__}: {exc}")
            return False
        return False

    def _may_offer_entry(self, page: Any) -> bool:
        """A page of the publisher's own where its institution entry would be: not
        a login, IdP or chooser page, no verification, no school login form."""
        url = str(getattr(page, "url", "") or "")
        return (url.startswith("http") and self._on_landing_site(url) and not self._is_auth_page(url)
                and not self._challenge_shell(page) and not self._is_human_login_page(page))

    # The page's own sign-in and access controls, for the record of a missing entry.
    _SIGN_IN_CONTROLS_JS = r"""() => {
        const WORDS = /institution|log ?in|sign ?in|access|athens|shibboleth|wayf|sso|机构|登录/i;
        const seen = [];
        for (const el of document.querySelectorAll('a, button, [role="button"]')) {
            if (seen.length >= 8) break;
            if (!el.getClientRects().length) continue;
            const label = (el.innerText || el.getAttribute('aria-label') || '').replace(/\s+/g, ' ').trim().slice(0, 60);
            const href = el.tagName === 'A' ? (el.getAttribute('href') || '').slice(0, 120) : '';
            if (WORDS.test(label + ' ' + href)) seen.push(href ? `"${label}" -> ${href}` : `"${label}"`);
        }
        return seen;
    }"""

    def _entry_lookup_evidence(self, page: Any) -> tuple[str, str]:
        """``(looked for, found)``: what the entry lookup looked for, and the page
        with its own sign-in and access controls (where a rule for the site starts)."""
        try:
            controls = page.evaluate(self._SIGN_IN_CONTROLS_JS)
        except Exception as exc:
            if not _is_browser_error(exc):
                raise
            controls = []
        labels = (sorted(self._INSTITUTION_ENTRY_LABELS) if self.federation is not None
                  else list(self.profile.sso_text_markers))
        found = "; ".join(str(c) for c in controls[:8]) if isinstance(controls, list) and controls else "none"
        return (f"looked for: entries ({', '.join(labels)}); access menus (get access, access options, "
                f"log in / register); sign-in links (shibboleth, /wayf, ssostart, institutional-login)",
                f"{str(getattr(page, 'url', '') or '')[:160]} | sign-in or access controls: {found}")

    # ---- a school login only through a school route (user, 2026-11-18)
    #
    # The school's login starts only from a way to it: an institution entry, sign-in link
    # or access menu holding one, the adapter's own entry or login page, an institution
    # search or list, a federation, WAYF, SeamlessAccess or OpenAthens chooser, or the
    # entry a publisher remembers ("Access through <school>"). A personal account sign-in
    # (e-mail and password, ORCID, "Register") is none. A page without any ends the login
    # at once (NO_INSTITUTION_ENTRY), and so do the same site's later papers in the batch.

    # The page's signs of a way to some school's login, for every engine step that would
    # follow one (``_click_sso_entry``, ``_select_institution``, the wait's own steps).
    # Generous on purpose: a sign not followed leaves the wait as it was, a sign missed
    # ends the login. Controls (and links, shown or not: a hidden institution sign-in is
    # followed too) by their words or address; clickable text; institution search boxes
    # and lists; SeamlessAccess and chooser frames. Reference and related-article lists
    # are other works' (a title naming single sign-on is no entry).
    # Also whether the page holds a sign-in form (``password``, ``credential``: an e-mail
    # or user name field) or a sign-in with another account (``social``: ORCID, Google).
    _SCHOOL_ROUTE_JS = r"""(markers) => {
        const shown = el => { const r = el.getBoundingClientRect(), s = getComputedStyle(el);
            return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none'; };
        const WHERE = '(?:an?\\s+|your\\s+|my\\s+|the\\s+)?(?:institution|organi[sz]ation|university|library|school|campus|athens)';
        const WORDS = new RegExp([
            '\\binstitution(?:al)?\\s+(?:login|log[\\s-]?in|sign[\\s-]?in|access|users?|accounts?|credentials|subscribers?)\\b',
            '\\borgani[sz]ation(?:al)?\\s+(?:login|log[\\s-]?in|sign[\\s-]?in|access|accounts?)\\b',
            '\\b(?:librar(?:y|ies)|campus)\\s+(?:login|log[\\s-]?in|sign[\\s-]?in|access|card)\\b',
            '\\b(?:log|sign)[\\s-]?in\\s+(?:via|through|with|using|at|from)\\s+' + WHERE,
            '\\baccess\\s+(?:through|via)\\s+\\S', '\\bprovided\\s+by\\s+' + WHERE,
            '\\b(?:find|select|choose|search(?:\\s+for)?)\\s+(?:your|my|an?)\\s+(?:institution|organi[sz]ation)',
            'shibboleth', 'open\\s?athens', '\\bathens\\s+(?:login|log[\\s-]?in|sign[\\s-]?in|account)', 'seamless\\s?access',
            '\\bwayf\\b', 'single\\s+sign[\\s-]?on', '\\bsso\\b', '\\bsaml\\b', 'ezproxy', '\\bremote\\s+access\\b',
            '\\bfederated\\s+(?:login|log[\\s-]?in|sign[\\s-]?in|access|identity)',
            '^(?:my\\s+)?institution(?:al)?(?:\\s+(?:login|access))?$',
            '机构(?:登录|用户|访问|认证)', '(?:学校|校园|图书馆)(?:登录|账号|帐号|认证)', '校外访问', '统一身份认证',
            '通过(?:机构|学校|图书馆)'].join('|'), 'i');
        const PATHS = /ssostart|\/wayf|shibboleth|\/shib(?:\/|$)|openathens|\/saml|\/sso(?:\/|$)|institution(?:al)?[-_]?(?:log-?in|sign-?in|access)|\/idp(?:\/|$)|seamlessaccess/i;
        // An identity provider asked for by its entityID (a URL or URN), not any "entityid".
        const QUERY = /(?:^|[?&])(?:entityid|idp|providerid)=(?:https?(?::|%3a)|urn(?::|%3a))/i;
        const ELSEWHERE = '[class*="reference" i], [id*="reference" i], #references, .references, [class*="citation" i], '
            + '[class*="related" i], [id*="related" i], [class*="recommend" i], [id*="recommend" i]';
        const CLICKABLE = 'a[href], button, [role="button"], [role="link"], [role="menuitem"], [onclick], label, summary';
        const extra = (markers || []).map(m => String(m || '').toLowerCase()).filter(Boolean);
        const text = el => (el.innerText || el.value || el.getAttribute('aria-label') || el.getAttribute('title')
            || el.textContent || '').replace(/\s+/g, ' ').trim();
        const signs = [];
        const add = s => { if (signs.length < 6 && !signs.includes(s)) signs.push(s); };
        for (const el of document.querySelectorAll('a[href], button, [role="button"], [role="link"], [role="menuitem"], '
                + 'input[type="button"], input[type="submit"], input[type="image"], [onclick]')) {
            if (signs.length >= 6) break;
            if (el.closest(ELSEWHERE) || (el.tagName !== 'A' && !shown(el))) continue;
            const label = text(el).slice(0, 160);
            let target = '', where = '', query = '';
            try {
                const raw = el.tagName === 'A' ? el.getAttribute('href') : el.getAttribute('formaction');
                if (raw && !/^\s*(?:javascript|mailto|tel):/i.test(raw)) {
                    const u = new URL(raw, document.baseURI);
                    target = u.href; where = u.hostname + u.pathname; query = u.search;
                }
            } catch (_) {}
            const lower = `${label} ${target}`.toLowerCase();
            if ((label.length <= 120 && WORDS.test(label)) || PATHS.test(where) || QUERY.test(query)
                    || extra.some(m => lower.includes(m)))
                add(`control "${label.slice(0, 60)}"${target ? ' -> ' + target.slice(0, 120) : ''}`);
        }
        const walker = document.createTreeWalker(document.body || document.documentElement, NodeFilter.SHOW_TEXT);
        for (let n = 0; signs.length < 6 && n < 60000 && walker.nextNode(); n++) {
            const t = (walker.currentNode.nodeValue || '').replace(/\s+/g, ' ').trim();
            if (!t || t.length > 120 || !WORDS.test(t)) continue;
            const el = walker.currentNode.parentElement;
            if (!el || !shown(el) || el.closest(ELSEWHERE)) continue;
            if (el.closest(CLICKABLE) || getComputedStyle(el).cursor === 'pointer'
                    || ((el.textContent || '').length <= 200 && el.querySelector(CLICKABLE)))
                add(`text "${t.slice(0, 60)}"`);
        }
        const ABOUT = /institution|organi[sz]ation|university|school|federation|\bidp\b|wayf|机构|学校|单位|联盟/i;
        for (const el of document.querySelectorAll('input, select')) {
            if (signs.length >= 6) break;
            if (!shown(el) || el.disabled) continue;
            const type = (el.getAttribute('type') || 'text').toLowerCase();
            if (el.tagName === 'INPUT' && !['text', 'search'].includes(type)) continue;
            const about = [el.getAttribute('placeholder'), el.getAttribute('name'), el.id, el.getAttribute('aria-label'),
                el.getAttribute('title'), el.labels && [...el.labels].map(l => l.innerText).join(' ')].join(' ');
            if (ABOUT.test(about)) add(`${el.tagName.toLowerCase()} "${about.replace(/\s+/g, ' ').trim().slice(0, 60)}"`);
        }
        if (document.querySelector('button.js-sa-federated-login, button.ra21-button')) add('SeamlessAccess button');
        for (const frame of document.querySelectorAll('iframe[src]')) {
            if (/seamlessaccess|wayf|openathens|shibboleth|discovery/i.test(frame.src)) add(`frame ${frame.src.slice(0, 120)}`);
        }
        const editable = el => shown(el) && !el.disabled && !el.readOnly;
        const inputs = [...document.querySelectorAll('input')].filter(editable);
        const password = inputs.some(el => el.type === 'password');
        const credential = password || inputs.some(el => el.type === 'email' || /username|email/i.test(el.autocomplete || '')
            || (['text', ''].includes(el.type) && /e-?mail|user ?name|login|account/i.test(`${el.name} ${el.id}`)));
        const social = [...document.querySelectorAll('a[href], button, [role="button"]')].some(el => shown(el)
            && (/orcid\.org\/(?:oauth|signin)/i.test(el.href || '')
                || /^(?:(?:log|sign)\s*in|continue)\s+(?:with|via|using)\s+(?:orcid|google|apple|facebook|linkedin|microsoft|wechat|github)\b|^orcid$/i.test(text(el))));
        return {signs, password, credential, social, ready: document.readyState === 'complete'};
    }"""

    def _route_probe(self, page: Any) -> dict | None:
        """``_SCHOOL_ROUTE_JS`` on the page: ``signs`` (the ways to a school's login it
        shows, the adapter's own entry controls included), ``password``, ``credential``,
        ``social``, ``ready`` (the document has loaded). None when the page could not be
        read: then nothing is concluded."""
        try:
            found = page.evaluate(self._SCHOOL_ROUTE_JS, [str(m).lower() for m in self.profile.sso_text_markers])
        except Exception as exc:
            if not _is_browser_error(exc):
                raise
            return None
        if not isinstance(found, dict) or not isinstance(found.get("signs"), list):
            return None
        probe = {"signs": [str(sign) for sign in found["signs"]],
                 **{key: found.get(key) is True for key in ("password", "credential", "social", "ready")}}
        if not probe["signs"]:
            # The adapter's own entry controls (Playwright selectors, not the page script's).
            for selector in self.adapter.sso_selectors:
                try:
                    if page.locator(selector).first.is_visible() is True:
                        probe["signs"].append(f"adapter entry {selector}"[:120])
                        break
                except Exception as exc:
                    if not _is_browser_error(exc):
                        raise
        return probe

    # How long a page without any sign of a school route may take to draw one, after
    # the entry lookups and the school choice found nothing (access boxes built late).
    ROUTE_LOOK_SEC = 5

    def _no_school_route(self, page: Any, result: DownloadResult, sites_opened: int) -> bool:
        """The publisher's own page, no entry opened, nothing chosen: when it shows no sign of
        a school route (``_SCHOOL_ROUTE_JS``) for ``ROUTE_LOOK_SEC`` more, the login ends at
        once (``NO_INSTITUTION_ENTRY``) and the site is kept for the batch; True then. Not
        when an adapter login page was opened, the login is the one after a failed PDF (it
        ends such pages itself), the flow already decided (the school not listed), the page
        is a redirect, the institution's session shows, the publisher's own chooser is open
        or someone is typing, or the page cannot be read or has not finished loading (a
        document still loading may yet draw its entry: the wait goes on as before)."""
        url = str(getattr(page, "url", "") or "")
        if (sum(e["state"] == "login_page_opened" for e in result.events) > sites_opened
                or getattr(result, "_pdf_retry_login", False) or getattr(result, "_institution_not_listed", False)
                or any(e["state"] in self._SCHOOL_CHOSEN for e in result.events) or self._school_login_done()
                or self.adapter.is_redirect_page(url) or not self._may_offer_entry(page)):
            return False
        probe = self._route_probe(page)
        if probe is None or probe["signs"]:
            return False
        if (self._has_visible_editable_input(page) or self._institution_session(page) is not None
                or self.adapter.institution_chooser_open(page)):
            return False

        def drawn() -> bool:
            again = self._route_probe(page)
            return again is None or bool(again["signs"]) or not self._may_offer_entry(page)

        if pump_until(page, drawn, self.ROUTE_LOOK_SEC * 1000, step_ms=1_000):
            return False
        last = self._route_probe(page)
        if last is None or last["signs"] or not last["ready"]:
            return False
        result.reason = NO_INSTITUTION_ENTRY
        looked_for, controls = self._entry_lookup_evidence(page)
        self._event(result, NO_INSTITUTION_ENTRY,
                    f"{url[:160]} | no institution entry, sign-in link, institution search or list, or chooser "
                    f"after {self.ROUTE_LOOK_SEC} s more; {looked_for}")
        self._event(result, "login_entry_controls", controls)
        self._snapshot(page, result, "no school login entry")
        self._remember_no_entry(page, result, NO_INSTITUTION_ENTRY)
        return True

    def _no_login_off_publisher(self, page: Any, result: DownloadResult) -> None:
        """The login after a failed PDF found no institution entry on a site its publisher's rules do not
        name and the page shows no sign of a school route (``_route_probe``): the reason is the site's
        (``NO_INSTITUTION_ENTRY``), kept for the batch, not the PDF's. The PDF was looked for by the
        publisher's rules, on its own site, which says nothing of this one: Springer Nature's DOIs that
        open springermedizin.de, springerprofessional.de or scientificamerican.com (the PDF address 404,
        no school login) ended as 原因不明 · 没取到 PDF, the next paper of the same site as 网站不提供学校登录
        (Windows 2026-11-24). On the publisher's own site the PDF's reason stays: its rules may be at fault."""
        url = str(getattr(page, "url", "") or "")
        if (not url.startswith("http") or self.profile.generic or self._on_publisher_host(url)
                or not self._on_landing_site(url) or self._is_auth_page(url) or self._school_login_done()):
            return
        probe = self._route_probe(page)
        if probe is None or probe["signs"]:
            return
        result.reason = NO_INSTITUTION_ENTRY
        self._event(result, NO_INSTITUTION_ENTRY,
                    f"{url[:160]} | a site the publisher's rules do not name: no PDF, no school login entry")
        self._remember_no_entry(page, result, NO_INSTITUTION_ENTRY)

    # The controls a school is searched for in, on a publisher's page (the CARSI-mode entry's own check).
    _INSTITUTION_SEARCH_BOX = ('input[name*="institution" i]:visible, input[placeholder*="institution" i]:visible, '
                               'input[name*="school" i]:visible, input[placeholder*="school" i]:visible')

    # How long the article's own page may stand with no entry opened on it and nothing chosen before the
    # login ends (``_end_without_entry``): the entry is looked for again on every pass of the wait meanwhile
    # (one drawn late, ScienceDirect's after linkinghub), and the PDF tried once (WAIT_PROBE_EVERY_SEC).
    ENTRY_LOOK_SEC = 20

    def _article_without_entry(self, page: Any, result: DownloadResult, sites_opened: int) -> bool:
        """The page is still the article's own on the publisher's site, no login page was opened, no school
        chosen or reached, and it shows no chooser, no institution search box and nobody typing: nothing for
        a school's login there. Not a redirect, a login, chooser or verification page."""
        url = str(getattr(page, "url", "") or "")
        if (sum(e["state"] == "login_page_opened" for e in result.events) > sites_opened
                or getattr(result, "_institution_not_listed", False)
                or any(e["state"] in self._SCHOOL_CHOSEN for e in result.events) or self._school_login_done()
                or not url.startswith("http") or self.adapter.is_redirect_page(url) or self._is_auth_page(url)
                or not self._on_landing_site(url) or not self._is_success_article_url(url)
                or self._is_human_login_page(page) or self._challenge_shell(page)):
            return False
        try:
            searching = page.locator(self._INSTITUTION_SEARCH_BOX).count()
        except Exception as exc:
            if not _is_browser_error(exc):
                raise
            return False
        return not ((isinstance(searching, int) and searching > 0) or self._has_visible_editable_input(page)
                    or self.adapter.institution_chooser_open(page))

    def _end_without_entry(self, page: Any, result: DownloadResult) -> None:
        """The login ends on the article's own page that stood ``ENTRY_LOOK_SEC`` with no entry the rules
        could open (``_article_without_entry``): ``publisher_institution_entry_missing``, PaperSearch's to fix.
        nature.com's Nature Cities (Windows 2026-11-24) stood the whole page wait on its article, its entry
        not one the rules knew, then 原因不明 · 没进入学校登录页."""
        url = str(getattr(page, "url", "") or "")
        result.reason = "publisher_institution_entry_missing"
        looked_for, controls = self._entry_lookup_evidence(page)
        self._event(result, "login_entry_missing",
                    f"{url[:160]} | no entry opened on the article's page in {self.ENTRY_LOOK_SEC} s; {looked_for}")
        self._event(result, "login_entry_controls", controls)
        self._snapshot(page, result, "login entry missing")

    # The publisher's own account sign-in, with no school entry on it, is never the school's
    # login: the wait ends once it has stood this long (time for an institutional option
    # drawn late by script to show).
    PERSONAL_SIGN_IN_SEC = 5

    # How long a page must stay the user's step (a school's sign-in, a choice of school) before
    # the window asks the user: a consent page is accepted, a kept sign-in goes on, within it.
    LOGIN_PROMPT_GRACE_SEC = 5

    def _personal_sign_in_only(self, page: Any, result: DownloadResult | None) -> str:
        """The publisher's own account sign-in and nothing for a school (evidence, else ""): on
        the publisher's site (its account host too, auth.<publisher>), before this paper chose
        a school or reached the school's side; a password field, or on a sign-in address an
        e-mail or user name field or an ORCID-style sign-in; no sign of a school route; nobody
        typing. A form the user fills stays theirs."""
        url = str(getattr(page, "url", "") or "")
        parsed = urlparse(url)
        if (parsed.scheme not in ("http", "https") or not self._on_landing_site(url)
                or self._is_idp_host(parsed.netloc) or self._on_school_login_page(url)
                or self._is_federation_chooser(url) or self._school_login_done()
                or (result is not None and any(e.get("state") in self._SCHOOL_CHOSEN for e in result.events))):
            return ""
        auth = self._is_auth_page(url)
        if not auth:
            try:
                boxes = page.locator(self._CREDENTIAL_BOX).count()
            except Exception as exc:
                if not _is_browser_error(exc):
                    raise
                return ""
            if not (isinstance(boxes, int) and boxes > 0):
                return ""
        probe = self._route_probe(page)
        if probe is None or probe["signs"]:
            return ""
        if not (probe["password"] or (auth and (probe["credential"] or probe["social"]))):
            return ""
        if self._has_visible_editable_input(page):
            return ""
        what = ", ".join(key for key in ("password", "credential", "social") if probe[key])
        return f"{url[:200]} | the publisher's own account sign-in ({what}); no school login entry on it"

    def _ended_on_personal_sign_in(self, page: Any, result: DownloadResult) -> bool:
        """One pass of the login wait: the page has been the publisher's own account sign-in
        (``_personal_sign_in_only``) for ``PERSONAL_SIGN_IN_SEC``: the login ends at once
        (``NO_INSTITUTION_ENTRY``); until then it is not the user's step."""
        personal = self._personal_sign_in_only(page, result)
        if not personal:
            result._personal_page = None
            return False
        url = str(getattr(page, "url", "") or "")
        held = getattr(result, "_personal_page", None)
        if not held or held[0] != url:
            result._personal_page = (url, time.time())
            return False
        if time.time() - held[1] < self.PERSONAL_SIGN_IN_SEC:
            return False
        result.reason = NO_INSTITUTION_ENTRY
        self._event(result, NO_INSTITUTION_ENTRY, personal)
        self._snapshot(page, result, "personal account sign-in only")
        return True

    def _no_entry_earlier(self, page: Any, result: DownloadResult) -> bool:
        """An earlier paper of this batch found no school login entry on this site's page
        (``login_routes.no_entry_since``) and this page shows none either: ended at once,
        nothing looked for or clicked, with that paper's reason. The login after a failed PDF
        ends as it does on the page itself (``_complete_login_steps``): on a site without rules
        the shared rules found no entry (``GENERIC_ENTRY_MISSING``), elsewhere the PDF's reason
        is kept. jle.com (10.1684/ndt.2025.156, Windows 2026-11-23): the first paper ended so,
        the second, its PDF 403 "Accès refusé", as pdf_not_captured, tried again at the end."""
        from .. import login_routes, progress_reporter

        host = (urlparse(str(getattr(page, "url", "") or "")).hostname or "").lower()
        batch = progress_reporter.batch_id()
        earlier = login_routes.no_entry_since(host, batch) if host and batch else {}
        if not earlier or not self._may_offer_entry(page):
            return False
        probe = self._route_probe(page)
        if probe is None or probe["signs"]:
            return False
        reason = earlier["reason"] if earlier["reason"] in (NO_INSTITUTION_ENTRY, GENERIC_ENTRY_MISSING) \
            else NO_INSTITUTION_ENTRY
        self._event(result, NO_INSTITUTION_ENTRY,
                    f"{host}: no school login entry on an earlier paper of this batch ({earlier['doi']}), "
                    f"none on this page either")
        if not getattr(result, "_pdf_retry_login", False):
            result.reason = reason
        elif self.profile.generic:
            result.reason = GENERIC_ENTRY_MISSING
        elif not self._on_publisher_host(str(getattr(page, "url", "") or "")):
            # A site its publisher's rules do not name: the PDF was looked for by those rules, on the publisher's own
            # site, which says nothing of this one; the reason is the site's (Scientific American in Springer Nature's
            # list, Windows 2026-11-24: nature.com's address 404, then 原因不明 · 没取到 PDF).
            result.reason = reason
        return True

    def _remember_no_entry(self, page: Any, result: DownloadResult, reason: str) -> None:
        """Keep the page's site as showing no school login entry for this batch
        (``login_routes.remember_no_entry``); nothing for a download on its own."""
        from .. import login_routes, progress_reporter

        host = (urlparse(str(getattr(page, "url", "") or "")).hostname or "").lower()
        batch = progress_reporter.batch_id()
        if host and batch and login_routes.remember_no_entry(host, batch, result.doi, reason):
            self._event(result, "no_institution_entry_remembered", f"{host}, for the rest of this batch")

    def _manual_institution_target_allowed(self, href: str) -> bool:
        target = urlparse(href)
        if (target.scheme != "https" or target.username or target.password
                or not any(target.hostname == domain or (target.hostname or "").endswith("." + domain)
                           for domain in self.profile.base_domains)):
            return False
        # Reject remembered IdPs, including selected entities in nested return URLs.
        lowered = unquote(unquote(href)).lower()
        if re.search(r"(?:[?&;]|^)(?:entityid|idp|institutionid|organizationid|homeorg|providerid)=", lowered):
            return False
        return not any(part in target.path.lower() for part in
                       ("/institutionlogin", "/idp/", "/entity/"))

    # The labels of an institution entry, the whole label in lower case (CARSI mode).
    # "Change institution": a site that knows the reader's institution and denies the article to it
    # (nature.com's "Access to this article via <consortium> is not available", Nature Cities, Windows
    # 2026-11-24) opens its chooser from there; the school's own login then tells whether the school has it.
    _INSTITUTION_ENTRY_LABELS = frozenset({
        "access through your institution", "access through institution",
        "access through your organization", "institutional access",
        "institutional login", "institutional sign in", "log in via an institution",
        "log in through your institution", "log in via your institution", "log in via institution",
        "change institution",
    })

    def _click_manual_institution_entry(self, page: Any, result: DownloadResult | None) -> bool:
        """Open a generic publisher chooser without selecting an institution."""
        if page.locator('input[name*="institution" i]:visible, input[placeholder*="institution" i]:visible, '
                        'input[name*="school" i]:visible, input[placeholder*="school" i]:visible').count():
            return False
        for control in page.locator('a,button,[role="button"],input[type="button"]').all():
            try:
                if not control.is_visible():
                    continue
                label = (control.inner_text(timeout=2_000) or control.get_attribute("aria-label", timeout=2_000)
                         or control.get_attribute("value", timeout=2_000) or "")
                if re.sub(r"\s+", " ", label).strip().lower() not in self._INSTITUTION_ENTRY_LABELS:
                    continue
                # Default submit buttons can inherit a form action and hidden
                # selected IdP fields. Never submit a form in manual mode; a link
                # opens its (checked) address and submits nothing.
                if control.evaluate("el => el.tagName !== 'A' && Boolean(el.form || el.closest('form'))"):
                    continue
                href = control.get_attribute("href", timeout=2_000) or control.get_attribute("formaction", timeout=2_000) or ""
                # A link whose address only the site's script follows (ASCO's
                # <a data-href="/action/ssostart">, 2026-11-25).
                scripted = "" if href else (control.get_attribute("data-href", timeout=2_000) or "")
            except Exception as exc:
                if not _is_browser_error(exc):
                    raise
                continue  # gone or changed while the page moved on (JAMA Pediatrics, 2026-11-02)
            if href and not self._manual_institution_target_allowed(urljoin(str(page.url), href)):
                continue
            before = str(getattr(page, "url", "") or "")
            if not self._click_control(page, control, result, f"institution entry: {label.strip()[:80]}"):
                continue  # nothing was clicked (script_click_failed)
            if result is not None:
                self._event(result, "sso_entry_clicked", "generic-institution-chooser")
            if scripted:
                self._follow_scripted_entry(page, result, before, urljoin(before, scripted))
            return True
        return False

    # How long a clicked entry whose address only the site's script follows may leave the page on its own.
    SCRIPTED_ENTRY_WAIT_MS = 5_000

    def _follow_scripted_entry(self, page: Any, result: DownloadResult | None, before: str, target: str) -> None:
        """The entry's own address opened when its click left the page where it was:
        ASCO's "INSTITUTIONAL LOGIN" (``data-href="/action/ssostart"``) answered a
        click that timed out, then the script's click, only now and then; the other
        times the login wait ran its minute on the article page (2026-11-25). Only
        an address the chooser may open (``_manual_institution_target_allowed``)."""
        pump_until(page, lambda: str(getattr(page, "url", "") or "") != before, self.SCRIPTED_ENTRY_WAIT_MS)
        if str(getattr(page, "url", "") or "") != before or not self._manual_institution_target_allowed(target):
            return
        open_page(page, target, timeout_ms=30_000)
        if result is not None:
            self._event(result, "sso_entry_opened", f"the entry's own address: {urlparse(target).path[:80]}")

    def _has_visible_editable_input(self, page: Any) -> bool:
        """Someone may be typing here: a visible editable field holds a value. Read
        on every pass of the login wait; a page navigating meanwhile ("Execution
        context was destroyed") ended the item as an unexpected error (review
        2026-11-02). Cut off by a navigation: True, the answer on which every
        caller leaves the page to the user (no entry, menu or link is opened, a
        password box stays the user's login), and the read is recorded. Other
        browser errors (a closed page) are the caller's, as before."""
        try:
            return bool(page.evaluate('''() => [...document.querySelectorAll('input,textarea')]
                .some(el => !el.disabled && !el.readOnly && el.checkVisibility()
                    && (el.tagName==='TEXTAREA' || ['text','search','email','password','url','tel',
                        'number','date','time','datetime-local','month','week'].includes(el.type))
                    && String(el.value||'').length>0)'''))
        except Exception as exc:
            if not _is_navigation_cut(exc):
                raise
            self._event(getattr(self, "_item_result", None), "page_read_interrupted",
                        f"typed fields, taken as typing: {type(exc).__name__}: {(str(exc).splitlines() or [''])[0][:160]}")
            return True

    # Institution choosers on another host. The school choice there is
    # automated like on the publisher's own pages; a password field on them
    # still means the page belongs to the user. A publisher's own chooser on
    # another host of its own is its adapter's ``is_institution_chooser``.
    _FEDERATION_CHOOSERS = (
        ("wayfinder.openathens.net", "/"),
        # "Find your institution" (Sage's OpenAthens route, 2026-11-01); the
        # OpenAthens account form there has a password field and stays the user's.
        ("login.openathens.net", "/auth"),
        # The federations' own discovery pages (CARSI's) come from the federation layer.
        # SeamlessAccess's discovery page behind its button (AIP, 2026-11-03): it was
        # taken for the user's own login and the school was typed by hand.
        ("service.seamlessaccess.org", "/ds"),
    )

    def _is_federation_chooser(self, url: str) -> bool:
        if self._on_school_login_page(url):
            return False  # the school's own sign-in page on a shared service is the user's
        if self.adapter.is_institution_chooser(url):
            return True
        parsed = urlparse(url)
        return parsed.scheme == "https" and (federations.on_discovery_page(url) or any(
            parsed.hostname == host and parsed.path.startswith(path) for host, path in self._FEDERATION_CHOOSERS))

    def _on_publisher_host(self, url: str) -> bool:
        """The publisher's own site: a profile domain, or an article page its
        adapter recognises on another host (Elsevier journals' own sites)."""
        host = (urlparse(url).hostname or "").lower()
        if any(host == domain or host.endswith("." + domain) for domain in self.profile.base_domains):
            return True
        return self.adapter.is_article_page_url(url) is True

    def _on_landing_site(self, url: str) -> bool:
        """The publisher's own site (``_on_publisher_host``), or the site this paper's article opened on
        past its DOI's redirects (``_note_article_host``), which no profile may name: Nature Digest's
        natureasia.com in Springer Nature's list, whose personal subscribers' sign-in was taken for the
        school's login page and held the publisher's 73 other papers, again after each 登录并继续
        (Windows, 2026-11-24)."""
        host = (urlparse(url).hostname or "").lower()
        return self._on_publisher_host(url) or bool(host) and host == getattr(self, "_article_host", "")

    def _note_article_host(self, page: Any) -> None:
        """The site the article opened on (``_on_landing_site``): not one on the school's side, a
        login, chooser or federation page, nor one this paper's login has gone on to."""
        url = str(getattr(page, "url", "") or "")
        parsed = urlparse(url)
        host = (parsed.hostname or "").lower()
        if (parsed.scheme not in ("http", "https") or not host or getattr(self, "_route_away", False)
                or self._is_idp_host(host) or self._on_school_login_page(url) or self._is_auth_page(url)
                or self._is_federation_chooser(url) or self._school_login_done()):
            return
        self._article_host = host

    def _unknown_login_page_since(self, page: Any, user_step: bool, since: float) -> float:
        """Since when the login wait has stood on a page it does not know (UNKNOWN_PAGE_KINDS); 0 on any other."""
        if user_step:
            return 0.0
        try:
            kind = self._login_wait_page(page)
        except Exception as exc:
            if not _is_navigation_cut(exc):
                raise
            return since  # the page went on: the next pass reads the new one
        if kind not in UNKNOWN_PAGE_KINDS:
            return 0.0
        if not since:
            from ..browser.challenge.local import interaction as challenge_interaction

            challenge_interaction.page_still_for(page)  # its changes counted from now (still_working)
        return since or time.time()

    def _unknown_page_asked(self, page: Any, since: float) -> bool:
        """A page the wait does not know, standing ``browser_stall_notify_after`` (30 s), is the user's; still loading or
        changing then, at the latest halfway to the end of its page wait."""
        if not since:
            return False
        after = float((getattr(self, "config", None) or {}).get("browser_stall_notify_after", 30))
        stood = time.time() - since
        if stood < after:
            return False
        if stood >= after + max(0.0, self.page_wait_sec - after) / 2:
            return True
        from ..browser.challenge.local import interaction as challenge_interaction

        return not challenge_interaction.still_working(page)

    def _page_wait_over(self, page: Any, outside_since: float) -> tuple[bool, float]:
        """Whether a login wait has been off the user's own login step for a whole
        page wait, and when that step was last seen (now, when on it)."""
        now = time.time()
        if self._users_login_step(page):
            return False, now
        return now - outside_since >= self.page_wait_sec, outside_since

    def _users_login_step(self, page: Any) -> bool:
        """Require a current credential/consent control, not just an IdP URL. Never the
        publisher's own account sign-in (``_ended_on_personal_sign_in``)."""
        url = str(getattr(page, "url", "") or "")
        held = getattr(getattr(self, "_item_result", None), "_personal_page", None)
        if held and held[0] == url:
            return False
        if self._is_human_login_page(page):
            return True
        return (not self._is_idp_host(urlparse(url).netloc) and self._is_auth_page(url)
                and (not self.institution_query or bool(getattr(self, "_manual_school", False))))

    def _idp_user_action(self, page: Any) -> bool:
        url = str(getattr(page, "url", "") or "")
        if self._on_school_login_page(url):
            # The school's own page on a shared service: choosing how to sign in
            # there is the user's step too (a school's OpenAthens page offering
            # staff and guest sign-in, no field, 2026-11-11).
            return True
        if not self._is_idp_host(urlparse(url).netloc):
            return False
        if self._idp_confirmation(page):
            return True
        # Username-first and QR login pages may have no password box. Inspect
        # only visibility and labels; never collect input or QR contents.
        try:
            return self._idp_controls(page)
        except Exception as exc:
            if not _is_navigation_cut(exc):
                raise
            return self._read_cut_as_users_step("login controls", exc)

    def _read_cut_as_users_step(self, what: str, exc: BaseException) -> bool:
        """A read cut off by the page navigating (Ovid right after the remembered
        school, on Chrome, 2026-11-07): this pass leaves the page to the user, as
        ``_has_visible_editable_input`` does, and the next pass reads the new page."""
        self._event(getattr(self, "_item_result", None), "page_read_interrupted",
                    f"{what}, taken as the user's step: {type(exc).__name__}: {(str(exc).splitlines() or [''])[0][:160]}")
        return True

    @staticmethod
    def _idp_controls(page: Any) -> bool:
        return page.evaluate("""() => {
            const visible = el => el.getClientRects().length > 0;
            const input = [...document.querySelectorAll('input')].some(el => visible(el)
                && !el.disabled && !el.readOnly && ['text','email','tel'].includes(el.type));
            const qr = [...document.querySelectorAll('img,canvas,[role="img"]')].some(el => visible(el)
                && /qr|二维码|扫码/i.test([el.id,el.className,el.getAttribute('alt'),el.getAttribute('aria-label')].join(' ')));
            // A button the identity provider waits on (set up a passkey, choose an
            // account: a school's Okta page, 2026-11-11).
            const button = [...document.querySelectorAll('button,input[type=submit],input[type=button],[role=button]')]
                .some(el => visible(el) && !el.disabled && (el.innerText || el.value || el.getAttribute('aria-label') || '').trim());
            // SimpleSAMLphp's choice of ways to sign in: boxes whose buttons are hidden (2026-11-13).
            const choice = !!document.querySelector('form [name^="sourceChoice["]');
            return input || qr || button || choice;
        }""") is True

    def _login_wait_page(self, page: Any) -> str:
        """Where a login that waited on the user ended (ADR 0012):

        - ``school_login``: the school's own login page, the user's step;
        - ``school_choice``: a school chooser with no school configured, also the user's;
        - ``institution_chooser``: a chooser where the configured school was to be chosen;
        - ``authentication_redirect``: the school's site, its login not shown (yet);
        - ``publisher``: the publisher's own pages: the login was never reached;
        - ``other`` or ``closed``.
        """
        if page.is_closed() is True:
            return "closed"
        url = str(getattr(page, "url", "") or "")
        # The school's own page, by the same test as the long wait: a publisher's
        # SSO hub (iam.atypon.com) is no school login (2026-11-03).
        if self._school_password_box(page, url) or self._idp_user_action(page):
            return "school_login"
        if self._is_idp_host(urlparse(url).netloc):
            return "authentication_redirect"
        if self._is_auth_page(url):
            return "institution_chooser" if self.institution_query else "school_choice"
        return "publisher" if self._on_landing_site(url) else "other"

    def _is_human_login_page(self, page: Any) -> bool:
        url = str(getattr(page, "url", "") or "")
        return self._school_password_box(page, url) or self._idp_user_action(page)

    _CREDENTIAL_BOX = 'input[type="password"]:visible, input[autocomplete="one-time-code"]:visible'

    def _school_password_box(self, page: Any, url: str) -> bool:
        """A password or one-time-code field that is not a personal account's box on the
        publisher's site; on the school's side also one in a frame of its page (a
        school's login form shown in a frame, its page's own copy hidden: 2026-11-13)."""
        try:
            if page.locator(self._CREDENTIAL_BOX).count() and not self._personal_login_box(page, url):
                return True
            frames = page.frames if isinstance(getattr(page, "frames", None), list) else []
            return (len(frames) > 1 and self._is_idp_host(urlparse(url).netloc)
                    and any(frame.locator(self._CREDENTIAL_BOX).count() for frame in frames[1:]))
        except Exception as exc:
            if not _is_navigation_cut(exc):
                raise
            return self._read_cut_as_users_step("password box", exc)

    def _personal_login_box(self, page: Any, url: str) -> bool:
        """A publisher account form can be on an article, login page or SSO host.

        An untouched form next to a separate institutional entry is not the
        school's credentials step, nor one on the publisher's own sign-in page
        with no school login entry at all (``_personal_sign_in_only``). Preserve a
        known IdP and any form the user is already filling; return only field
        presence/activity, never values.
        """
        if self._is_idp_host(urlparse(url).netloc) or self._has_visible_editable_input(page):
            return False
        return ((self._on_publisher_host(url) and self._is_success_article_url(url) and not self._is_auth_page(url))
                or isinstance(page.evaluate(self._INSTITUTION_ENTRY_JS), dict)
                or bool(self._personal_sign_in_only(page, getattr(self, "_item_result", None))))

    def _follow_federated_login_option(self, page: Any, result: DownloadResult) -> bool:
        """The publisher's login page offers an institutional option next to the
        personal form (Wolters Kluwer's "OpenAthens | Institutional")."""
        return bool(self.adapter.follow_federated_login(page, result))

    # Cookie and consent banners, in the page, its open shadow roots and its
    # frames. A banner is a box below <body> whose own text is about cookies,
    # consent, privacy or tracking and which offers a consent choice (accept,
    # reject, only necessary). A menu's or panel's close "X" is not one: on ACS
    # the class "gdpr-visible" of <body> made its off-canvas menu a banner, and its
    # "X" was clicked 60 times in 90 s (2026-11-02). In a banner the privacy-
    # preserving choice comes first (OneTrust's "Reject All", then "Reject"/
    # "Decline"/"Only necessary"/"拒绝"), its own close button next, and an
    # accepting button only when it offers neither and covers the page or a
    # control the engine had to click (BMJ's OneTrust banner over "Log in via
    # institution", 2026-11-02). Banners in ``skip`` (answered twice on this page)
    # are left alone. A school's IdP form is never touched.
    _COOKIE_BANNER_JS = r"""({blocking, skip}) => {
        if (document.querySelector('[name^="_eventId_"], [name="_shib_idp_consentIds"]')) return null;
        const REJECT = /^(?:reject(?: all)?(?: cookies)?|reject (?:all )?(?:non-essential|optional|additional)(?: cookies)?|decline(?: all)?(?: cookies)?|refuse(?: all)?(?: cookies)?|deny(?: all)?|(?:only|use only) (?:necessary|essential|required)(?: cookies)?|(?:necessary|essential|required) (?:cookies )?only|use (?:only )?(?:necessary|essential) cookies(?: only)?|continue without accepting|拒绝(?:全部|所有)?(?:cookies?)?|仅(?:限)?(?:接受)?必要(?:的)?(?:cookies?)?)$/i;
        const CLOSE = /^(?:close|close banner|dismiss|×|✕|x)$/i;
        const ACCEPT = /^(?:accept(?: all)?(?: cookies)?|i accept|accept and (?:close|continue)|allow(?: all)?(?: cookies)?|agree|i agree|agree and (?:close|continue)|got it|同意|接受(?:全部|所有)?(?:cookies?)?)$/i;
        // What a consent prompt's own text is about, in the languages met so far.
        const ABOUT = /cookie|consent|privacy|gdpr|tracking|tracker|隐私|隱私|クッキー|쿠키|datenschutz|confidentialit|privacidad|einwillig/i;
        const CONTROLS = 'button,a,[role="button"],input[type="button"],input[type="submit"]';
        // A box holding the site's navigation or main content is the page, not a prompt.
        const PAGE_PARTS = 'nav,main,[role="navigation"],[role="menu"],[role="menubar"],[role="main"]';
        const shown = el => { const r = el.getBoundingClientRect(), s = getComputedStyle(el);
            return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none'; };
        const label = el => (el.innerText || el.value || el.getAttribute('aria-label') || el.getAttribute('title')
            || el.textContent || '').replace(/\s+/g, ' ').trim();
        const up = node => node.parentElement || (node.getRootNode && node.getRootNode() !== document && node.getRootNode().host) || null;
        const roots = [document];
        for (let i = 0; i < roots.length && roots.length < 40; i++)
            for (const el of roots[i].querySelectorAll('*')) if (el.shadowRoot) roots.push(el.shadowRoot);
        const consentChoice = el => /^onetrust-(?:reject-all|accept-btn)-handler$/.test(el.id || '')
            || REJECT.test(label(el)) || ACCEPT.test(label(el));
        // The banner around a control: the nearest box below <body>, at most a few
        // thousand characters, about cookies or consent and offering a consent choice.
        // Each box is judged once per call: a page has hundreds of links.
        const judged = new Map();
        const judge = node => {
            if (!judged.has(node)) {
                let verdict = 'no';
                const text = (node.textContent || '').length > 20000 || node.matches(PAGE_PARTS)
                    || node.querySelector(PAGE_PARTS) ? null : (node.innerText || '');
                if (text === null || text.length > 8000) verdict = 'page';
                else if (ABOUT.test(text) && [...node.querySelectorAll(CONTROLS)].some(c => shown(c) && consentChoice(c)))
                    verdict = 'banner';
                judged.set(node, verdict);
            }
            return judged.get(node);
        };
        const bannerOf = el => {
            for (let node = up(el), n = 0; node && n < 12; node = up(node), n++) {
                if (node === document.body || node === document.documentElement) return null;
                const verdict = judge(node);
                if (verdict !== 'no') return verdict === 'banner' ? node : null;
            }
            return null;
        };
        // Over the page: a fixed or sticky box around the control, a tenth of the window or more.
        const covers = el => {
            for (let node = up(el), n = 0; node && n < 14; node = up(node), n++) {
                if (node.nodeType !== 1 || !['fixed', 'sticky'].includes(getComputedStyle(node).position)) continue;
                const r = node.getBoundingClientRect();
                if (r.width * r.height >= 0.1 * window.innerWidth * window.innerHeight) return true;
            }
            return false;
        };
        const keyOf = box => (box.id ? '#' + box.id
            : box.tagName.toLowerCase() + '.' + String(box.className || '').trim().split(/\s+/).slice(0, 3).join('.')).slice(0, 80);
        const found = roots.flatMap(root => [...root.querySelectorAll(CONTROLS)])
            .filter(shown).map(el => ({el, text: label(el), box: bannerOf(el)}))
            .filter(c => c.box && c.text && c.text.length <= 60).map(c => ({...c, key: keyOf(c.box)}));
        const open = found.filter(c => !skip.includes(c.key));
        const onetrust = open.find(c => c.el.id === 'onetrust-reject-all-handler');
        let choice = onetrust ? {...onetrust, kind: 'reject'} : null;
        for (const [kind, re] of [['reject', REJECT], ['close', CLOSE], ['accept', ACCEPT]]) {
            if (choice) break;
            const c = open.find(c => re.test(c.text) && (kind !== 'accept' || blocking || covers(c.el)));
            if (c) choice = {...c, kind};
        }
        if (!choice) {
            const left = found.find(c => skip.includes(c.key));
            return left ? {left: left.key} : null;
        }
        choice.el.click();
        return {kind: choice.kind, label: choice.text.slice(0, 80), banner: choice.key};
    }"""

    # Answers per banner and page; one still shown after them is left alone
    # (ACS's misread menu was clicked 60 times in 90 s, 2026-11-02).
    BANNER_ANSWERS = 2

    # An advertisement over the page (NEJM's lightbox over the article, 2026-11-03):
    # a fixed layer under the window's centre, over at least half the window, with
    # its own close control, and without a form, an embedded page, or sign-in,
    # institution or cookie words. Closed by that control; its text is returned.
    _AD_OVERLAY_JS = r"""() => {
        const vw = innerWidth, vh = innerHeight;
        const KEEP = /institution|log ?in|sign ?in|athens|shibboleth|password|cookie|consent|privacy|机构|登录/i;
        const CLOSER = /close|dismiss|关闭/i;
        const layers = new Set();
        for (const hit of document.elementsFromPoint(vw / 2, vh / 2)) {
            for (let el = hit; el && el !== document.body && el !== document.documentElement; el = el.parentElement) {
                if (getComputedStyle(el).position === 'fixed') layers.add(el);
            }
        }
        for (const el of layers) {
            const cs = getComputedStyle(el);
            if (cs.display === 'none' || cs.visibility === 'hidden' || +cs.opacity === 0) continue;
            const r = el.getBoundingClientRect();
            const w = Math.min(r.right, vw) - Math.max(r.left, 0), h = Math.min(r.bottom, vh) - Math.max(r.top, 0);
            if (w <= 0 || h <= 0 || w * h < 0.5 * vw * vh) continue;
            if (el.querySelector('input, select, textarea, iframe')) continue;
            const text = (el.innerText || '').replace(/\s+/g, ' ').trim();
            if (!text || KEEP.test(text)) continue;
            const close = [...el.querySelectorAll('a, button, [role="button"]')].find(c => c.getClientRects().length && (
                CLOSER.test([c.getAttribute('aria-label'), c.getAttribute('title'), String(c.className)].join(' '))
                || /^[×✕✖xX]$/.test((c.innerText || '').trim())));
            if (!close) continue;
            close.click();
            return text.slice(0, 120);
        }
        return '';
    }"""
    AD_CLOSES = 2

    def _close_advertisement_overlay(self, page: Any, result: DownloadResult | None = None) -> bool:
        """Close an advertisement over the page (``_AD_OVERLAY_JS``), at most
        ``AD_CLOSES`` times per page, never on the school's or a federation's
        pages; True when one was closed."""
        item = result if result is not None else getattr(self, "_item_result", None)
        where = str(getattr(page, "url", "") or "").split("#", 1)[0]
        if not where.startswith("http") or self._school_or_federation_page(where, item):
            return False
        closes = getattr(item, "_ad_closes", None)
        if closes is None:
            closes = {}
            if item is not None:
                item._ad_closes = closes
        if closes.get(where, 0) >= self.AD_CLOSES:
            return False
        try:
            closed = page.evaluate(self._AD_OVERLAY_JS)
        except Exception as exc:
            if not _is_browser_error(exc):
                raise
            return False  # the page moved on meanwhile
        if not closed or not isinstance(closed, str):
            return False
        closes[where] = closes.get(where, 0) + 1
        self._event(result, "advertisement_closed", f"{closed[:120]} | {where[:160]}")
        return True

    def _dismiss_cookie_banners(self, page: Any, result: DownloadResult | None = None, *,
                                blocking: bool = False) -> bool:
        """Answer a cookie banner (``_COOKIE_BANNER_JS``) in the page or one of its
        frames, at most ``BANNER_ANSWERS`` times per banner and page. The school's
        and external federation pages stay protected; a publisher-owned chooser
        may answer its own cookie prompt (``_school_or_federation_page``).
        ``blocking``: the banner covered a control the engine clicked. An
        advertisement over the page is closed first (``_close_advertisement_overlay``).
        True when either was done."""
        closed = self._close_advertisement_overlay(page, result)
        item = result if result is not None else getattr(self, "_item_result", None)
        answered = getattr(item, "_banner_answers", None)
        if answered is None:
            answered = {}
            if item is not None:
                item._banner_answers = answered
        targets = [page]
        try:
            frames = page.frames
            if isinstance(frames, (list, tuple)):
                targets += [frame for frame in list(frames)[1:12]
                            if str(getattr(frame, "url", "") or "").startswith("http")]
        except Exception:
            pass
        for target in targets:
            where = str(getattr(target, "url", "") or "").split("#", 1)[0]
            if self._school_or_federation_page(where, item, include_publisher_chooser=False):
                continue
            skip = [key for (url, key), count in answered.items() if url == where and count >= self.BANNER_ANSWERS]
            try:
                clicked = target.evaluate(self._COOKIE_BANNER_JS, {"blocking": bool(blocking), "skip": skip})
            except Exception as exc:
                if not _is_browser_error(exc):
                    raise
                continue  # a frame gone meanwhile; the banner is a convenience, never the item's end
            if not isinstance(clicked, dict):
                continue
            if clicked.get("label"):
                banner = str(clicked.get("banner") or "banner")
                answered[(where, banner)] = answered.get((where, banner), 0) + 1
                self._event(result, "cookie_banner_dismissed", f'{clicked.get("kind")} "{clicked.get("label")}" in {banner}')
                return True
            if clicked.get("left") and (where, "left " + str(clicked["left"])) not in answered:
                answered[(where, "left " + str(clicked["left"]))] = 0  # recorded once
                self._event(result, "cookie_banner_left",
                            f'{clicked["left"]} still shown after {self.BANNER_ANSWERS} answers; left alone | {where[:160]}')
        return closed

    def _click_control(self, page: Any, control: Any, result: DownloadResult | None, what: str, *,
                       timeout_ms: int = 5_000) -> bool:
        """Click ``control`` as the user would. When another element takes the click
        (Playwright: "... intercepts pointer events", a cookie banner over BMJ's
        "Log in via institution", 2026-11-02), answer the banner and click once
        more, then fall back to the script's click. A click that never happens in
        time (ASCO's "/action/ssostart" button, visible and enabled, 2026-11-02)
        is the script's click at once. Other failures are raised. True when
        clicked or the page moved on meanwhile; False when nothing was clicked
        (``_script_click``)."""
        before = str(getattr(page, "url", "") or "")
        try:
            control.click(timeout=timeout_ms, no_wait_after=True)
            return True
        except Exception as exc:
            if not _is_browser_error(exc):
                raise
            if "intercepts pointer events" not in str(exc):
                if not _is_browser_error(exc, "TimeoutError"):
                    raise
                return self._script_click(page, control, result, f"{what} (the click timed out)", timeout_ms, before)
            blocker = next((line.strip(" -") for line in str(exc).splitlines() if "intercepts pointer events" in line), "")
        self._event(result, "click_intercepted", f"{what}: {blocker}"[:300])
        if self._dismiss_cookie_banners(page, result, blocking=True):
            try:
                control.click(timeout=timeout_ms, no_wait_after=True)
                return True
            except Exception as again:
                if not _is_browser_error(again):
                    raise
        return self._script_click(page, control, result, what, timeout_ms, before)

    def _script_click(self, page: Any, control: Any, result: DownloadResult | None, what: str, timeout_ms: int,
                      before: str) -> bool:
        """The script's click on ``control``; True when done. When it fails, the
        control gone (nothing matches it any more) or the page at another address
        than ``before`` is the page moving on after the first click (Thieme's
        Shibboleth Continue, whose click timed out while the page left,
        2026-11-02): recorded, True. Otherwise nothing was clicked
        (``script_click_failed``): False, and the caller does not go on as if it
        had been (review 2026-11-02)."""
        try:
            control.evaluate("el => el.click()", timeout=timeout_ms)
        except Exception as exc:
            if not _is_browser_error(exc):
                raise
            if self._control_gone(page, control, before):
                self._event(result, "click_target_gone", what[:200])
                return True
            self._event(result, "script_click_failed",
                        f"{what}: {type(exc).__name__}: {(str(exc).splitlines() or [''])[0]}"[:300])
            return False
        self._event(result, "script_click", what[:200])
        return True

    @staticmethod
    def _control_gone(page: Any, control: Any, before: str) -> bool:
        """The page has left ``before``, or ``control`` matches nothing any more.
        A count that cannot be read says neither."""
        if str(getattr(page, "url", "") or "") != before:
            return True
        try:
            return control.count() == 0
        except Exception as exc:
            if not _is_browser_error(exc):
                raise
            return False

    def _click_openathens_entry(self, page: Any, result: DownloadResult) -> bool:
        # A federation's school does not sign in through OpenAthens, unless that
        # is its route (the federation layer's ``openathens_entries``).
        if self.federation is not None and not self.federation.openathens_entries:
            return False
        current_url = str(getattr(page, "url", "") or "")
        lower_url = current_url.lower()
        parsed = urlparse(current_url)
        host = (parsed.netloc or "").lower()
        if self.adapter.is_institution_chooser(current_url):
            # Keep the publisher's own chooser. OpenAthens is a separate
            # account route, not a required step before selection.
            return False
        if host.endswith("openathens.net") or self._is_idp_host(host):
            return False
        own = self.adapter.openathens_entry(page, result)
        if own is not None:
            return own

        try:
            clicked = page.evaluate(
                """
                () => {
                  const candidates = [...document.querySelectorAll('a,button,input[type="button"],input[type="submit"]')];
                  for (const el of candidates) {
                    const text = [
                      el.innerText || '',
                      el.textContent || '',
                      el.value || '',
                      el.getAttribute('aria-label') || '',
                      el.getAttribute('title') || ''
                    ].join(' ').toLowerCase();
                    const href = ((el.href || el.getAttribute('formaction') || '') + '').toLowerCase();
                    if ((text.includes('openathens') || href.includes('openathens'))
                        && !text.includes('shibboleth')) {
                      el.click();
                      return {text: text.slice(0, 160), href: href.slice(0, 240)};
                    }
                  }
                  return null;
                }
                """
            )
            if clicked:
                self._event(result, "openathens_entry", json.dumps(clicked, ensure_ascii=False))
                return True
        except Exception:
            return False
        return False

    # A button named exactly "Next" (RSC's institution search: <button aria-label="Next">
    # around a <span>Next</span>, which button:text-is('Next') misses, 2026-11-01).
    _NEXT_BUTTON = "role=button[name=Next]"

    def _click_optional_continue(self, page: Any, result: DownloadResult, *, after_selection: bool = False) -> None:
        """Click a Continue/Yes/consent button, but never on an institution chooser.

        ``after_selection`` is set only right after this code clicked an entry
        matching the user's configured institution; otherwise a chooser page is
        left entirely to the user (no default option is ever submitted).
        """
        if self.federation is not None and not after_selection:
            return
        if not after_selection and self._page_has_institution_chooser(page):
            if not any(e["state"] == "institution_continue_withheld" for e in result.events):
                self._event(result, "institution_continue_withheld", "institution chooser is left to the user")
            return
        selectors = (
            "button:has-text('提交并继续')",
            "button:has-text('继续')",
            "button:has-text('Submit and continue')",
            "button:has-text('Continue')",
            self._NEXT_BUTTON,
            "button:has-text('Yes')",
            "[role='button']:has-text('Yes')",
            "a:has-text('Yes')",
            "input[value='Yes']",
            "input[type='submit']",
        )
        for selector in selectors:
            try:
                button = (page.get_by_role("button", name="Next", exact=True) if selector == self._NEXT_BUTTON
                          else page.locator(selector)).first
                if button.is_visible(timeout=1_500) and button.is_enabled():
                    try:
                        text = (button.inner_text(timeout=1_000) or "").strip().lower()
                    except Exception:
                        text = ""
                    if "continue reading" in text:
                        continue
                    if self._click_control(page, button, result, "institution continue"):
                        self._event(result, "institution_continue", selector)
                        return
            except Exception as exc:
                if after_selection:
                    # Our own selection's Continue failed: keep why (RSC's Next, 2026-11-01).
                    self._event(result, "institution_continue_error", f"{selector}: {type(exc).__name__}: {str(exc)[:300]}")
                continue
        if after_selection:
            self._click_chosen_entry_submit(page, result)

    # The entry this code chose (``_click_unique_institution_entry`` marks it).
    _CHOSEN_ENTRY = "[data-paper-search-entry]"

    def _click_chosen_entry_submit(self, page: Any, result: DownloadResult) -> None:
        """The chooser's own submit button after this code chose the school ("Access
        through your institution", Springer Nature's WAYF): only one inside the
        chosen entry's own form or box (``_LIST_SUBMIT_JS``), never the first submit
        of the page, which can be the header's search (review 2026-11-02)."""
        try:
            submit = page.evaluate(self._LIST_SUBMIT_JS, [self._CHOSEN_ENTRY, "button[type='submit']"])
            if not submit:
                return
            page.locator("[data-paper-search-submit]").first.click(timeout=5_000, no_wait_after=True)
        except Exception as exc:
            if not _is_browser_error(exc):
                raise
            self._event(result, "institution_continue_error",
                        f"the chosen entry's submit: {type(exc).__name__}: {(str(exc).splitlines() or [''])[0][:300]}")
            return
        self._event(result, "institution_continue", f"button[type='submit'] by the chosen entry: {submit}"[:200])
