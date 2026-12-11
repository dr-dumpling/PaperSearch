"""The school's side of the institution login (``d.login.school_sign_in``): what the program does itself there,
wherever the login waits (the shared wait or a publisher's own, Oxford's): a school login page whose certificate
Chrome will not take passed for the certificate PaperSearch Pro surveyed; the school's attribute release or terms of
use agreed to; the school's sign-in filled in by Pro (the saved account, an image code read by the captcha service
within the run's budget, a chooser of ways offered in the progress window), or why it was left to the user; the
saved school's domains and login pages filled in once when its saved record lacks them.

Plan §5.4, layer 3 (Login): the user's turns and answers through ``waits``, the page through ``webpage``, the school
and its settings through ``article``; the run's captcha budget given when built."""

from __future__ import annotations

import os
import time
from typing import Any
from urllib.parse import urlparse

from ...ui import progress_reporter
from ..batch_common import POLL_MS, DownloadResult, _is_browser_error, logger, settle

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


# What the progress window says after Pro's sign-in, by its outcome (``needs_user``: what the page asks, in
# SchoolSignIn.school_sign_in). "submitted": a step only the user can take may follow (a WeChat scan, a code: a new account,
# or one not used for long; user, 2026-11-19): the wait goes on, its reminder saying so.
_SIGN_IN_NOTES = {"rejected": SIGN_IN_REFUSED, "failed": SIGN_IN_NO_REPLY, "no_form": SIGN_IN_NO_FORM,
                  "unsafe_form": SIGN_IN_UNCLEAR, "submitted": SIGN_IN_SECOND_STEP}


SIGN_IN_UNTRUSTED = "学校登录页的证书有问题（过期或不受信任），没有自动填写：请确认是学校的网站后，在浏览器窗口完成机构登录"


#: A sign-in page with no form read for this long is said to have none (a page still being drawn is not).
NO_FORM_NOTE_SEC = 8.0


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
    from ...browser.challenge.services import solver

    if not solver.configured(config):
        return None
    seconds = min(SCHOOL_CODE_SEC, float(config.get("captcha_timeout") or SCHOOL_CODE_SEC))

    def ask(image: bytes, **options: Any) -> str:
        if budget is not None and not budget.take():
            say("image code: the captcha service's budget for this run is used up")
            return ""
        # The service's polls end with the paper, as Pro's own waits do (paper_checkpoint).
        return str(solver.solve_image(image, config, timeout=seconds, checkpoint=paper_checkpoint, **options) or "")

    return ask


def paper_checkpoint() -> None:
    """Raise what ends this paper, once the user has asked for it: 终止, 跳过 or 无权限 in the progress window, which the
    watch of the window's requests sets for this browser thread within a second of the press (watchdog.interrupt).
    Pro's sign-in looks at it before each step and in its pauses and polls (``Attempt.checkpoint``): a stop during the
    school's auto-fill took 5 s, Pro's pauses sleeping on (0.9.2 release test, wintest45 N6, 2026-12-11)."""
    from ...browser import watchdog

    ended = watchdog.interrupted
    if ended is not None:
        raise ended


class SchoolSignIn:
    """The school's side of the institution login (see the module)."""

    def __init__(self, article: Any, webpage: Any, waits: Any, captcha_budget: Any) -> None:
        self.article = article
        self.webpage = webpage
        self.waits = waits
        # The run's budget for the captcha service (the downloader's, shared with the waits), read by the sign-in.
        self._captcha_budget = captcha_budget
        # The saved school's places filled in once per run (``_fill_school_places``).
        self._school_places_tried = False

    def school_side_steps(self, page: Any, result: DownloadResult) -> bool:
        """What the program does itself on the school's side of a login, wherever the login waits
        (this general wait, or a publisher's own: Oxford's): the school's attribute release or terms
        agreed to, its sign-in filled in by PaperSearch Pro. True when one was done and the page
        goes on. One place, so a publisher with its own wait has them all (user, 2026-11-19: the
        school's 信息释放 was agreed to everywhere but on Oxford's way, which waited for the user)."""
        return (self.past_school_certificate_warning(page, result) or self.accept_idp_confirmation(page, result)
                or self.school_sign_in(page, result))

    def past_school_certificate_warning(self, page: Any, result: DownloadResult) -> bool:
        """PaperSearch Pro, for a school whose login page has a certificate Chrome will not take (expired, not
        trusted; school_login.pro_certificates): Chrome's warning for that page passed, then the page's own
        certificate compared with the one Pro's survey saw there (user, 2026-11-20: fill those in too). Only
        with the school's sign-in on, once a paper for each page. True when the page went on to the school's."""
        from ...schools import school_login

        if not str(getattr(page, "url", "") or "").startswith(school_login.WARNING_PAGES):
            return False
        entity_id = str(self.article.settings.config.get("idp_entity_id") or "").strip()
        account = school_login.saved(self.article.settings.config, entity_id)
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
                self.article.events.event(result, "school_certificate", f"{host}: Chrome's warning would not let the page through")
                return False
            error, digest = school_login.page_certificate(page)
            if school_login.certificate_allows(host, error, digest, pins):
                self.article.events.event(result, "school_certificate", f"{host}: {error or 'certificate'} taken, the one surveyed")
                return True
        # Another certificate than the survey's: nothing typed there, the warning left to the user.
        result._sign_in_tried = True
        result._sign_in_note = SIGN_IN_CERTIFICATE
        self.article.events.event(result, "school_certificate", f"{host}: {error or 'unread'}, not the certificate surveyed")
        return False

    def _fill_school_places(self, entity_id: str) -> bool:
        """The saved school's domains and login pages when the version that saved it kept none (a school set
        up with 0.6: only its entityID's host counted, its CAS login page on another host "not the school's page",
        2026-11-20): read once a batch from its federation's list by its entityID, only the missing ones added,
        written back to the config for the next batches too. Whether any was added."""
        if getattr(self, "_school_places_tried", False) or not entity_id or self.article.settings.config.get("idp_domains"):
            return False
        self._school_places_tried = True
        from ...settings.config import DATA_DIR, load_config, save_config
        from ...schools import lookup
        try:
            found = lookup.find(entity_id, self.article.settings.config, DATA_DIR)
        except Exception:
            return False  # its list not read now: the user signs in as before
        if found.school is None or found.school.entity_id != entity_id:
            return False
        places: dict[str, Any] = {}
        lookup.save(places, found.school)
        added = {key: places[key] for key in ("idp_domains", "idp_login_hosts", "idp_login_pages")
                 if places.get(key) and not self.article.settings.config.get(key)}
        if not added:
            return False
        self.article.settings.add_school_details(added)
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

    def school_sign_in(self, page: Any, result: DownloadResult) -> bool:
        """PaperSearch Pro fills the school's sign-in in for the user (its tests and survey in the Pro repository):
        on the school's own https page, for any school (tested or not, user 2026-11-28), with the account the user
        saved, once a paper, however many papers an hour (user, 2026-12-10). True when the form
        was sent. What keeps it from filling in is said to the user (_sign_in_note); the next paper tries again.
        A wrong password turns it off for the school: the user signs in and saves the
        account again. Never the account in an event."""
        from ...schools import school_login

        if os.environ.get(school_login.SURVEY_ENV) in {"1", "press"}:
            return self._school_sign_in_survey(page, result)
        entity_id = str(self.article.settings.config.get("idp_entity_id") or "").strip()
        account = school_login.saved(self.article.settings.config, entity_id)
        pro = school_login.module()
        if pro is None:
            return False
        continuation = getattr(result, "_sign_in_continuation", None)
        if not hasattr(result, "_sign_in_continuation"):
            factory = getattr(pro, "entry_continuation", None)
            continuation = factory(entity_id) if callable(factory) else None
            result._sign_in_continuation = continuation
        # The school's login page on another domain of its own, or on plain http, as its survey found: where Pro may fill.
        also = school_login.pro_login_hosts(pro, entity_id) + tuple(sorted(self.article.paper.route.shared_from_school or ()))
        plain = school_login.pro_plain_hosts(pro, entity_id)
        allowed = lambda address: school_login.may_fill(address, self.article.settings.config, also, plain)  # noqa: E731
        resume = False
        inspector = getattr(pro, "inspect_entry", None)
        if callable(inspector) and (self.webpage.kinds.login_wait_page(page) == "school_login" or getattr(result, "_visited_idp", False)):
            address = str(getattr(page, "url", "") or "")
            probed = getattr(result, "_entry_probed", frozenset())
            switched = []
            with school_login.pro_watching(pro, paper_checkpoint):  # its tabs' waits end with the paper too
                blocked = inspector(page, allowed, school=entity_id, switch=address not in probed,
                                    on_switch=switched.append)
            if continuation is not None:
                resume = continuation.observe(page, allowed, tried=getattr(result, "_sign_in_tried", False),
                                              blocked=blocked)
            # A loading page with no candidate has not used its switch budget.
            # Only an actual attempt makes this URL ineligible for another three-step search.
            if switched:
                result._entry_probed = probed | {address}
            refused = getattr(result, "_sign_in_rejected", False) is True
            if blocked:
                detail = "qr(" + str(blocked.get("app") or "") + ")" if blocked.get("entry") == "qr_only" else "sms"
                if blocked.get("sms_alternative"):
                    detail += ",sms"
                if detail != getattr(result, "_school_page_blocked", ""):
                    self.article.events.event(result, "school_page_blocked", detail)
                result._school_page_blocked = detail
                # The refused password stays what the user is told (wintest49: the school's page offered its QR
                # code after the refusal, and the window said only 请在浏览器窗口完成机构登录).
                result._sign_in_note = SIGN_IN_REFUSED if refused else school_login.entry_notice(blocked)
                return False
            if getattr(result, "_school_page_blocked", ""):
                result._school_page_blocked = ""
                result._sign_in_note = SIGN_IN_REFUSED if refused else ""
        if not account or not account.get("enabled") or (getattr(result, "_sign_in_tried", False) and not resume):
            return False

        def skipped(why: str) -> bool:
            # Why nothing was filled in, once a paper for each reason: what a school's test reads
            # (a school tested, 2026-11-19: the first run filled nothing and said nothing).
            seen = getattr(result, "_sign_in_skipped", frozenset())
            if why not in seen:
                result._sign_in_skipped = seen | {why}
                self.article.events.event(result, "school_sign_in_skipped", why)
            return False

        if not school_login.fills_for(entity_id, pro):
            return skipped(f"not tested: {school_login.school_status(entity_id, pro) or 'not listed'}")
        url = str(getattr(page, "url", "") or "")
        if not school_login.may_fill(url, self.article.settings.config, also, plain) and not (
                self._fill_school_places(entity_id) and school_login.may_fill(url, self.article.settings.config, also, plain)):
            return skipped(f"not the school's page: {urlparse(url).scheme}://{urlparse(url).hostname or ''}")
        kind = self.webpage.kinds.login_wait_page(page)
        if kind != "school_login":
            return skipped(f"not a sign-in page: {kind}")
        if self.webpage.kinds.idp_confirmation(page):
            return False  # the school's consent or terms: agreed to by SchoolSignIn.accept_idp_confirmation, no form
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
        # but for the very certificate Pro's survey saw there (SchoolSignIn.past_school_certificate_warning).
        pins = school_login.pro_certificates(pro, entity_id)
        error, digest = school_login.page_certificate(page)
        if not school_login.certificate_allows(urlparse(url).hostname or "", error, digest, pins):
            result._sign_in_tried = True
            result._sign_in_note = SIGN_IN_CERTIFICATE if digest and pins else SIGN_IN_UNTRUSTED
            return skipped(f"certificate not taken: {error or 'unread'}")
        result._sign_in_tried = True
        if continuation is not None:
            continuation.consume()
        school_login.note_fill(entity_id)  # what a school's test reads (school_test._signed_in_since)
        secrets = (str(account["password"]), str(account["username"]))
        attempt = school_login.Attempt(
            username=str(account["username"]), password=str(account["password"]), allowed=allowed,
            event=lambda state, detail="": self.article.events.event(result, state, school_login.hide(str(detail), secrets)),
            hidden=secrets, school=entity_id, strict_reply=strict_reply,
            ask_code=_school_code_ask(self.article.settings.config, getattr(self, "_captcha_budget", None),
                                          lambda detail: self.article.events.event(result, "school_sign_in_step", detail)),
            # A reCAPTCHA, hCaptcha or Turnstile box on the school's page: the publishers' handlers (user, 2026-11-28).
            pass_check=school_login.check_passer(self.article.settings.config, getattr(self, "_captcha_budget", None),
                                                 lambda detail: self.article.events.event(result, "school_challenge", detail),
                                                 lambda: self.waits.user_requests.check_user_decision(result, page)),
            # A sign-in chooser's way, picked in the progress window once and pressed again after (user, 2026-11-29).
            way=str(account.get("way") or ""),
            choose_way=self._choose_way(page, result, str(self.article.settings.config.get("school_name") or "")),
            remember_way=lambda way: school_login.set_way(entity_id, way), checkpoint=paper_checkpoint)
        try:
            outcome = str(pro.sign_in(page, attempt) or "failed")
        except Exception as exc:
            from ...settings.entitlements import UserMarkedNoEntitlement
            from ...browser import watchdog as browser_watchdog
            if isinstance(exc, (UserMarkedNoEntitlement, browser_watchdog.BrowserUnresponsive)) or exc is browser_watchdog.interrupted:
                raise  # the user's decision (checkpoint, a box's check), another end of the paper, the browser gone: not the sign-in's
            if not _is_browser_error(exc):
                logger.warning("PaperSearch Pro's school sign-in failed: %s", type(exc).__name__)
            outcome = "failed"
        self.article.events.event(result, "school_sign_in", outcome if outcome in school_login.OUTCOMES else "failed")
        result._school_page = None  # the sign-in's own time is no stay on the school's site (stuck_on_school_site)
        if outcome == "rejected":
            school_login.turn_off(entity_id, "rejected")
            # The refusing page is the user's to sign in on, else the paper says the account (wintest48: ended in 12 s).
            result._handed_to_user, result._sign_in_rejected = str(getattr(page, "url", "") or ""), True
            # Their turn begins now: a whole login wait from the refusal, the sign-in's own time (its slider, the
            # school's answer) no part of it (wintest49: refused 33 s into the wait).
            wait = getattr(result, "_login_wait", None)
            if wait is not None:
                wait.hand_to_user(self.article.settings.login_timeout_sec)
        if outcome in _SIGN_IN_NOTES:
            result._sign_in_note = _SIGN_IN_NOTES[outcome]
        elif outcome == "needs_user":
            result._handed_to_user = str(getattr(page, "url", "") or "")  # the user's step (PageKinds.users_login_step)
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
        card end the paper or the batch as anywhere else (UserRequests.check_user_decision)."""
        def choose(names: list[str], still: Any) -> int | None:
            from ...settings import entitlements

            key = f"choose-way:{id(self)}:{result.doi}"
            since, deadline = time.time(), self.waits.deadlines.school_login_deadline(result)
            progress_reporter.set_attention(key, f"选择 {school} 的登录方式" if school else "选择登录方式",
                                            current=result.doi, phase="机构登录", deadline=deadline,
                                            ways=names, school=school)
            try:
                while time.time() < deadline:
                    picked = entitlements.take_way(result.doi, since)
                    if picked is not None:
                        return picked
                    self.waits.user_requests.check_user_decision(result, page)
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
        from ...schools import school_login

        pro = school_login.module()
        if pro is None or not hasattr(pro, "survey") or getattr(result, "_sign_in_surveyed", False):
            return False
        url = str(getattr(page, "url", "") or "")
        if self.webpage.kinds.login_wait_page(page) != "school_login":
            return False
        result._sign_in_surveyed = result._survey_finished = True
        also = school_login.pro_login_hosts(pro, str(self.article.settings.config.get("idp_entity_id") or "").strip()) + tuple(sorted(self.article.paper.route.shared_from_school or ()))
        plain = school_login.pro_plain_hosts(pro, str(self.article.settings.config.get("idp_entity_id") or "").strip())
        if not school_login.may_fill(url, self.article.settings.config, also, plain):
            self.article.events.event(result, "school_sign_in_survey", f"not the school's page: {urlparse(url).scheme}://{urlparse(url).hostname or ''}")
            return False
        try:
            said = str(pro.survey(page, lambda address: school_login.may_fill(address, self.article.settings.config, also, plain),
                                  press=os.environ.get(school_login.SURVEY_ENV) == "press",
                                  school=str(self.article.settings.config.get("idp_entity_id") or "").strip()))
        except Exception as exc:
            if not _is_browser_error(exc):
                raise
            said = f"page unreadable: {type(exc).__name__}"
        self.article.events.event(result, "school_sign_in_survey", said)
        return False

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

    def accept_idp_confirmation(self, page: Any, result: DownloadResult) -> bool:
        """Agree to the school's attribute release or terms of use; True when clicked.
        Otherwise the user is told once that the page waits for them."""
        kind = self.webpage.kinds.idp_confirmation(page)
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
                    self.webpage.controls.click_control(page, box, result, "tick the school's terms of use")
                if self.webpage.controls.click_control(page, page.locator('[data-papersearch-idp="proceed"]').first,
                                                       result, "accept the school's confirmation"):
                    self.article.events.event(result, "idp_confirmation_accepted", f"{kind} @ {url[:160]}")
                    settle(page, 2_000)
                    return True
        if getattr(result, "_idp_confirmation_left", "") != kind:
            result._idp_confirmation_left = kind
            self.article.events.event(result, "idp_confirmation_required", kind)
        return False
