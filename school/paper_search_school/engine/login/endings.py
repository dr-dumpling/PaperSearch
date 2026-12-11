"""Why the institution login cannot go on, and where it ends (``d.login.endings``): the school's account or
login refused it (Shibboleth's words, an IdP error page, the federation's list or OpenAthens without the school), the
words that decided kept for the event (``block_evidence``); no institution entry on the article's own page, no sign
of a school route, an earlier paper of this batch finding none on the site (remembered for the batch); the
publisher's own account sign-in standing as the only way.

Plan §5.4, layer 3 (Login): the federation's lists through ``choose_school``, the page through ``webpage``, the
school and the site's rules through ``article``."""

from __future__ import annotations

import re
import time
from typing import Any
from urllib.parse import urlparse

from ...ui import progress_reporter
from ..batch_common import DownloadResult, _is_browser_error, pump_until
from .login_flow import GENERIC_ENTRY_MISSING, NO_INSTITUTION_ENTRY
from ..webpage.kinds import PageKinds


class LoginEndings:
    """Why the institution login cannot go on, and where it ends (see the module)."""

    def __init__(self, article: Any, webpage: Any, choose_school: Any) -> None:
        self.article = article
        self.webpage = webpage
        self.choose_school = choose_school
        # The words or rule that decided the last login_block_reason ("" until one did).
        self.block_evidence = ""

    @property
    def adapter(self) -> Any:
        """The current article's adapter (the one Places asks the downloader for)."""
        return self.article.places.adapter

    # The school's account cannot sign in (login state J). Shibboleth's own
    # words ("Your account is locked.", "Your password has expired.") and the
    # Chinese ones a CAS prints; "账号被锁定怎么办" help links name no state.
    _IDP_ACCOUNT_LOCKED_RE = re.compile(r"your account is locked|(?:账号|帐号|账户|帐户)(?:已经被|已被|已)锁定", re.I)

    _IDP_PASSWORD_EXPIRED_RE = re.compile(r"your password has expired|密码已(?:经)?过期", re.I)

    # Shibboleth's "Message Security Error": the identity provider could not trust the
    # publisher's request (a school's IdP to Elsevier, 2026-11-12); AD FS's "An error
    # occurred. Contact your administrator" (two schools' AD FS, 2026-11-13).
    _IDP_ERROR_RE = re.compile(r"未知错误|系统错误|服务异常|认证失败|出错了|\b5\d{4}\b.{0,20}错误|an unexpected error|error code|system error"
                               r"|message security error|an error occurred\. contact your administrator", re.I)

    def _federation_list_lacks_ours(self, page: Any) -> str:
        """A federation list without the school's federation: no route for the school, so waiting
        for a login cannot succeed. One rule for every chooser: a <select> named a
        federation (its id or name, or its placeholder: BMJ's #shib-fed-select,
        AACR's #FederationDropdown "--Select a Federation--" listing only the UK,
        US and German federations, 2026-11-02) with two or more entries, none of
        them the school's federation. The list and its entries, or "" (a list with it, or none)."""
        federation = self.article.places.federation
        if federation is None:
            return ""
        for select in self.choose_school.page_selects(page):
            options = [o for o in select.get("options") or () if isinstance(o, (list, tuple)) and len(o) == 2]
            name = str(select.get("name") or "")
            placeholder = str(options[0][1]) if options else ""
            entries = [str(label) for value, label in options if str(value).strip() and str(label).strip()]
            if (not (re.search(r"fed", name, re.I) or re.search(r"federation", placeholder, re.I)) or len(entries) < 2
                    or any(federation.matches(label) for label in entries)):
                continue
            return f"{name}: {', '.join(label[:40] for label in entries[:6])}"
        if self.article.places.on_publisher_host(str(getattr(page, "url", "") or "")):
            listing = page.locator(self.choose_school.FEDERATION_LINK_LIST).first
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
        if (self.article.places.federation is None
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
        queries = [q.lower() for q in self.article.places.search_queries(list(self.article.places.institution_names()))]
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

    def login_block_reason(self, page: Any) -> str:
        """Why the login cannot go on here ("" = it can); the words or rule that
        decided are kept in ``LoginEndings.block_evidence`` for the event."""
        code = self._login_block_check(page)
        self.block_evidence = self._block_evidence_for(code, page) if code else ""
        return code

    def _block_evidence_for(self, code: str, page: Any) -> str:
        if code == "login_page_closed":
            return "the browser window was closed"
        if code == "idp_login_error" and self.webpage.kinds.on_browser_error_page(page):
            return f"the school's login server could not be reached: {self.article.paper.route.school_unreachable}"
        if code in ("publisher_access_blocked", "publisher_temporarily_unavailable"):
            return self.webpage.kinds.block_evidence(page)  # its status, title, address and first words (record 659)
        if code == "institution_pdf_entitlement_missing":
            line = self.webpage.access.denial_line(page)
            if line:
                return line
        lists = self._federation_list_lacks_ours(page) if code == "institution_federation_unavailable" else ""
        if lists:
            return f"the federation list has no {self.article.places.federation.name} entry ({lists})"[:240]
        url = urlparse(str(getattr(page, "url", "") or ""))
        text = f"{self.webpage.controls.title(page)}\n{self.webpage.controls.body_text(page, 2_000)}"
        found = self._BLOCK_WORDS.search(text)
        if found:
            quoted = " ".join(text[max(0, found.start() - 60):found.end() + 60].split())
            return f'{url.hostname or ""}: "{quoted[:200]}"'
        return f"{url.hostname or ''}{url.path[:80]} | {self.webpage.controls.title(page)[:80]} ({type(self.adapter).__name__} rule)"

    def _login_block_check(self, page: Any) -> str:
        if page.is_closed() is True:
            return "login_page_closed"  # the user closed the window
        if self.webpage.kinds.on_browser_error_page(page):
            # Two schools' login servers did not answer from abroad (2026-11-12).
            return "idp_login_error"
        try:
            parsed_idp = urlparse(str(getattr(page, "url", "") or ""))
            if self.article.places.is_idp_host(parsed_idp.netloc):
                said = f"{self.webpage.controls.title(page)} {self.webpage.controls.body_text(page, 1_500)}"
                if self._IDP_ACCOUNT_LOCKED_RE.search(said):
                    return "idp_account_locked"
                if self._IDP_PASSWORD_EXPIRED_RE.search(said):
                    return "idp_password_expired"
            if self.article.places.is_idp_host(parsed_idp.netloc) and (
                    "error" in parsed_idp.path.lower()
                    or self._IDP_ERROR_RE.search(f"{self.webpage.controls.title(page)} {self.webpage.controls.body_text(page, 1_500)}")):
                # The school's identity provider rejected this sign-in (a school's
                # CAS answering "50000 未知错误"): waiting longer cannot help.
                return "idp_login_error"
        except Exception:
            pass
        if self.webpage.kinds.publisher_access_blocked(page):
            return "publisher_access_blocked"
        # A site's limit on requests in place of its login or chooser (a bare "429 Too Many Requests" at the publisher's
        # Shibboleth start, wintest46: taken for its institution chooser, a page wait and the user's wait, 95 s): blocked
        # for now, as on the article. Not on the school's own sites: their limits are the school's.
        if not self.article.places.is_idp_host(urlparse(str(getattr(page, "url", "") or "")).netloc):
            if self.webpage.kinds.site_limit_text(page):
                return "publisher_access_blocked"
            if self.webpage.kinds.gateway_error_text(page):
                # The site's own error page in place of its login or chooser: its fault for now, not 没权限 or a wait.
                return "publisher_temporarily_unavailable"
        if self._federation_list_lacks_ours(page) or self._openathens_lacks_school(page):
            return "institution_federation_unavailable"
        current_url = str(getattr(page, "url", "") or "").lower()
        haystack = f"{self.webpage.controls.title(page)} {self.webpage.controls.body_text(page, 2_000)}".lower()
        if self.webpage.kinds.is_challenge_page(page):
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
        if self.webpage.access.institution_pdf_entitlement_missing(page):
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
        # A publisher's Shibboleth that does not know the school's identity provider: opensaml's MetadataException,
        # "Unable to locate metadata for identity provider (<entityID>)". A publisher's start with an entityID outside its
        # federations (read-only check, 2026-12-08): the publisher has no route for this school, nothing to wait for.
        if "unable to locate metadata for identity provider" in haystack:
            return "institution_federation_unavailable"
        # The same Shibboleth page in Chinese: "Web登陆服务 - 不支持的请求" on the
        # school's IdP, the school has not enabled this publisher (JAMA, 2026-11-07).
        if "不支持的请求" in haystack and self.article.places.is_idp_host(urlparse(current_url).netloc):
            return "institution_not_registered"
        # LibLynx (De Gruyter's chooser) after the school was chosen: "<school> does
        # not have access to this resource", the publisher denies the school (2026-11-07).
        if ("does not have access to this resource" in haystack
                and any(name.lower() in haystack for name in self.article.places.institution_names() if name)):
            return "institution_pdf_entitlement_missing"
        if "application you have accessed is not registered" in haystack:
            return "institution_not_registered"
        # Apereo CAS as the school's identity provider, the publisher not enabled there
        # ("Application Not Authorized to Use CAS", 2026-11-13).
        if "application not authorized to use cas" in haystack and self.article.places.is_idp_host(urlparse(current_url).netloc):
            return "institution_not_registered"
        # SimpleSAMLphp as the school's identity provider, the publisher not listed there:
        # "Metadata not found" in the browser's language, its "MetadataNotFound" line in
        # any ("没有找到元信息" on a Chinese browser, 2026-11-13).
        if (re.search(r"metadata ?not ?found|没有找到元信息", haystack)
                and self.article.places.is_idp_host(urlparse(current_url).netloc)):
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

    def may_offer_entry(self, page: Any) -> bool:
        """A page of the publisher's own where its institution entry would be: not
        a login, IdP or chooser page, no verification, no school login form."""
        url = str(getattr(page, "url", "") or "")
        return (url.startswith("http") and self.article.places.on_landing_site(url) and not self.article.places.is_auth_page(url)
                and not self.webpage.kinds.challenge_shell(page) and not self.webpage.kinds.is_human_login_page(page))

    # The page's own sign-in and access controls, for the record of a missing entry.
    _SIGN_IN_CONTROLS_JS = r"""() => {
        const WORDS = /institution|log ?in|sign ?in|access|athens|shibboleth|wayf|sso|机构|登录/i;
        const seen = [];
        const components = [];
        const walk = root => { for (const el of root.querySelectorAll('*')) {
            if (/-(?:link|button)$/i.test(el.tagName)) components.push(el);
            if (el.shadowRoot) { components.push(...el.shadowRoot.querySelectorAll('a, button, [role="button"]')); walk(el.shadowRoot); } } };
        walk(document);
        for (const el of [...document.querySelectorAll('a, button, [role="button"]'), ...components]) {
            if (seen.length >= 8) break;
            if (!el.getClientRects().length) continue;
            const label = (el.innerText || el.getAttribute('aria-label') || '').replace(/\s+/g, ' ').trim().slice(0, 60);
            const href = el.tagName === 'A' ? (el.getAttribute('href') || '').slice(0, 120) : '';
            if (WORDS.test(label + ' ' + href)) seen.push(href ? `"${label}" -> ${href}` : `"${label}"`);
        }
        return seen;
    }"""

    # ``_INSTITUTION_ENTRY_LABELS`` as the record says them: the words grouped, so that the line stays whole in the
    # record (under 500 characters) as the list grows (2026-12-08).
    _ENTRY_LABELS_SAID = ("access through your institution/organization, access through institution, "
                          "institutional access/login/sign in, log in via your institution, log in via (an) institution, "
                          "log in through your institution/library/school or library, "
                          "sign in with your institutional credentials, continue with single sign-on (sso)/sso, "
                          "change institution")

    def entry_lookup_evidence(self, page: Any) -> tuple[str, str]:
        """``(looked for, found)``: what the entry lookup looked for, and the page
        with its own sign-in and access controls (where a rule for the site starts)."""
        try:
            controls = page.evaluate(self._SIGN_IN_CONTROLS_JS)
        except Exception as exc:
            if not _is_browser_error(exc):
                raise
            controls = []
        said = (self._ENTRY_LABELS_SAID if self.article.places.federation is not None
                else ", ".join(self.article.settings.profile.sso_text_markers))
        found = "; ".join(str(c) for c in controls[:8]) if isinstance(controls, list) and controls else "none"
        return (f"looked for: entries ({said}); access menus (get access, access options, "
                f"log in / register); sign-in links (shibboleth, /wayf, ssostart, institutional-login)",
                f"{str(getattr(page, 'url', '') or '')[:160]} | sign-in or access controls: {found}")

    # How long a page without any sign of a school route may take to draw one, after
    # the entry lookups and the school choice found nothing (access boxes built late).
    ROUTE_LOOK_SEC = 5

    def no_school_route(self, page: Any, result: DownloadResult, sites_opened: int) -> bool:
        """The publisher's own page, no entry opened, nothing chosen: when it shows no sign of
        a school route (``_SCHOOL_ROUTE_JS``) for ``ROUTE_LOOK_SEC`` more, the login ends at
        once (``NO_INSTITUTION_ENTRY``) and the site is kept for the batch; True then. On the
        site of a publisher with rules of its own (an adapter of its own), an entry its rules
        missed: ``publisher_institution_entry_missing``, not kept (audit of the Windows runs
        12-07–12-11: such a publisher said 网站不提供学校登录, its later papers not tried). Not
        when an adapter login page was opened, the login is the one after a failed PDF (it
        ends such pages itself), the flow already decided (the school not listed), the page
        is a redirect, the institution's session shows, the publisher's own chooser is open
        or someone is typing, or the page cannot be read or has not finished loading (a
        document still loading may yet draw its entry: the wait goes on as before)."""
        url = str(getattr(page, "url", "") or "")
        if (sum(e["state"] == "login_page_opened" for e in result.events) > sites_opened
                or getattr(result, "_pdf_retry_login", False) or getattr(result, "_institution_not_listed", False)
                or any(e["state"] in PageKinds.SCHOOL_CHOSEN for e in result.events) or self.article.places.school_login_done()
                or self.adapter.is_redirect_page(url) or not self.may_offer_entry(page)):
            return False
        probe = self.webpage.kinds.route_probe(page)
        if probe is None or probe["signs"]:
            return False
        if (self.webpage.controls.has_visible_editable_input(page) or self.webpage.access.institution_session(page) is not None
                or self.adapter.institution_chooser_open(page)):
            return False

        def drawn() -> bool:
            again = self.webpage.kinds.route_probe(page)
            return again is None or bool(again["signs"]) or not self.may_offer_entry(page)

        if pump_until(page, drawn, self.ROUTE_LOOK_SEC * 1000, step_ms=1_000):
            return False
        last = self.webpage.kinds.route_probe(page)
        if last is None or last["signs"] or not last["ready"]:
            return False
        from ...adapters.base import PublisherAdapter
        own_rules = type(self.adapter) is not PublisherAdapter and self.article.places.on_publisher_host(url)
        result.reason = "publisher_institution_entry_missing" if own_rules else NO_INSTITUTION_ENTRY
        looked_for, controls = self.entry_lookup_evidence(page)
        self.article.events.event(result, "login_entry_missing" if own_rules else NO_INSTITUTION_ENTRY,
                                  f"{url[:160]} | no institution entry, sign-in link, institution search or list, or chooser "
                                  f"after {self.ROUTE_LOOK_SEC} s more; {looked_for}")
        self.article.events.event(result, "login_entry_controls", controls)
        self.webpage.access.snapshot(page, result, "login entry missing" if own_rules else "no school login entry")
        if not own_rules:
            self.remember_no_entry(page, result, NO_INSTITUTION_ENTRY)
        return True

    def no_login_off_publisher(self, page: Any, result: DownloadResult) -> None:
        """The login after a failed PDF found no institution entry on a site its publisher's rules do not
        name and the page shows no sign of a school route (``PageKinds.route_probe``): the reason is the site's
        (``NO_INSTITUTION_ENTRY``), kept for the batch, not the PDF's. The PDF was looked for by the
        publisher's rules, on its own site, which says nothing of this one: Springer Nature's DOIs that
        open springermedizin.de, springerprofessional.de or scientificamerican.com (the PDF address 404,
        no school login) ended as 原因不明 · 没取到 PDF, the next paper of the same site as 网站不提供学校登录
        (Windows 2026-11-24). On the publisher's own site the PDF's reason stays: its rules may be at fault."""
        url = str(getattr(page, "url", "") or "")
        if (not url.startswith("http") or self.article.settings.profile.generic or self.article.places.on_publisher_host(url)
                or not self.article.places.on_landing_site(url) or self.article.places.is_auth_page(url) or self.article.places.school_login_done()):
            return
        probe = self.webpage.kinds.route_probe(page)
        if probe is None or probe["signs"]:
            return
        result.reason = NO_INSTITUTION_ENTRY
        self.article.events.event(result, NO_INSTITUTION_ENTRY,
                                  f"{url[:160]} | a site the publisher's rules do not name: no PDF, no school login entry")
        self.remember_no_entry(page, result, NO_INSTITUTION_ENTRY)

    # The controls a school is searched for in, on a publisher's page (the CARSI-mode entry's own check).
    _INSTITUTION_SEARCH_BOX = ('input[name*="institution" i]:visible, input[placeholder*="institution" i]:visible, '
                               'input[name*="school" i]:visible, input[placeholder*="school" i]:visible')

    # How long the article's own page may stand with no entry opened on it and nothing chosen before the
    # login ends (``LoginEndings.end_without_entry``): the entry is looked for again on every pass of the wait meanwhile
    # (one drawn late, ScienceDirect's after linkinghub), and the PDF tried once (WAIT_PROBE_EVERY_SEC).
    ENTRY_LOOK_SEC = 20

    def article_without_entry(self, page: Any, result: DownloadResult, sites_opened: int) -> bool:
        """The page is still the article's own on the publisher's site, no login page was opened, no school
        chosen or reached, and it shows no chooser, no institution search box and nobody typing: nothing for
        a school's login there. Not a redirect, a login, chooser or verification page."""
        url = str(getattr(page, "url", "") or "")
        if (sum(e["state"] == "login_page_opened" for e in result.events) > sites_opened
                or getattr(result, "_institution_not_listed", False)
                or any(e["state"] in PageKinds.SCHOOL_CHOSEN for e in result.events) or self.article.places.school_login_done()
                or not url.startswith("http") or self.adapter.is_redirect_page(url) or self.article.places.is_auth_page(url)
                or not self.article.places.on_landing_site(url) or not self.article.identity.is_success_article_url(url)
                or self.webpage.kinds.is_human_login_page(page) or self.webpage.kinds.challenge_shell(page)):
            return False
        try:
            searching = page.locator(self._INSTITUTION_SEARCH_BOX).count()
        except Exception as exc:
            if not _is_browser_error(exc):
                raise
            return False
        return not ((isinstance(searching, int) and searching > 0) or self.webpage.controls.has_visible_editable_input(page)
                    or self.adapter.institution_chooser_open(page))

    def end_without_entry(self, page: Any, result: DownloadResult) -> None:
        """The login ends on the article's own page that stood ``ENTRY_LOOK_SEC`` with no entry the rules
        could open (``LoginEndings.article_without_entry``): ``publisher_institution_entry_missing``, PaperSearch's to fix.
        nature.com's Nature Cities (Windows 2026-11-24) stood the whole page wait on its article, its entry
        not one the rules knew, then 原因不明 · 没进入学校登录页."""
        url = str(getattr(page, "url", "") or "")
        result.reason = "publisher_institution_entry_missing"
        looked_for, controls = self.entry_lookup_evidence(page)
        self.article.events.event(result, "login_entry_missing",
                                  f"{url[:160]} | no entry opened on the article's page in {self.ENTRY_LOOK_SEC} s; {looked_for}")
        self.article.events.event(result, "login_entry_controls", controls)
        self.webpage.access.snapshot(page, result, "login entry missing")

    # The publisher's own account sign-in, with no school entry on it, is never the school's
    # login: the wait ends once it has stood this long (time for an institutional option
    # drawn late by script to show).
    PERSONAL_SIGN_IN_SEC = 5

    def ended_on_personal_sign_in(self, page: Any, result: DownloadResult) -> bool:
        """One pass of the login wait: the page has been the publisher's own account sign-in
        (``PageKinds.personal_sign_in_only``) for ``PERSONAL_SIGN_IN_SEC``: the login ends at once
        (``NO_INSTITUTION_ENTRY``); until then it is not the user's step."""
        personal = self.webpage.kinds.personal_sign_in_only(page, result)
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
        self.article.events.event(result, NO_INSTITUTION_ENTRY, personal)
        # The page's frames, for the record: a snapshot leaves frames out (Emerald's menu, 2026-12-08).
        frames = getattr(page, "frames", None)
        others = [str(getattr(f, "url", "") or "")[:120] for f in (frames if isinstance(frames, (list, tuple)) else [])][1:6]
        if others:
            self.article.events.event(result, "page_frames", " | ".join(others))
        self.webpage.access.snapshot(page, result, "personal account sign-in only")
        return True

    def no_entry_earlier(self, page: Any, result: DownloadResult) -> bool:
        """An earlier paper of this batch found no school login entry on this site's page
        (``publishers_without_route.no_entry_since``) and this page shows none either: ended at once,
        nothing looked for or clicked, with that paper's reason. The login after a failed PDF
        ends as it does on the page itself (``_complete_login_steps``): on a site without rules
        the shared rules found no entry (``GENERIC_ENTRY_MISSING``), elsewhere the PDF's reason
        is kept. jle.com (10.1684/ndt.2025.156, Windows 2026-11-23): the first paper ended so,
        the second, its PDF 403 "Accès refusé", as pdf_not_captured, tried again at the end."""
        from . import publishers_without_route
        from ...ui import progress_reporter

        host = (urlparse(str(getattr(page, "url", "") or "")).hostname or "").lower()
        batch = progress_reporter.batch_id()
        earlier = publishers_without_route.no_entry_since(host, batch) if host and batch else {}
        if not earlier or not self.may_offer_entry(page):
            return False
        probe = self.webpage.kinds.route_probe(page)
        if probe is None or probe["signs"]:
            return False
        reason = earlier["reason"] if earlier["reason"] in (NO_INSTITUTION_ENTRY, GENERIC_ENTRY_MISSING) \
            else NO_INSTITUTION_ENTRY
        self.article.events.event(result, NO_INSTITUTION_ENTRY,
                                  f"{host}: no school login entry on an earlier paper of this batch ({earlier['doi']}), "
                                  f"none on this page either")
        if not getattr(result, "_pdf_retry_login", False):
            result.reason = reason
        elif self.article.settings.profile.generic:
            result.reason = GENERIC_ENTRY_MISSING
        elif not self.article.places.on_publisher_host(str(getattr(page, "url", "") or "")):
            # A site its publisher's rules do not name: the PDF was looked for by those rules, on the publisher's own
            # site, which says nothing of this one; the reason is the site's (Scientific American in Springer Nature's
            # list, Windows 2026-11-24: nature.com's address 404, then 原因不明 · 没取到 PDF).
            result.reason = reason
        return True

    def remember_no_entry(self, page: Any, result: DownloadResult, reason: str) -> None:
        """Keep the page's site as showing no school login entry for this batch
        (``publishers_without_route.remember_no_entry``); nothing for a download on its own."""
        from . import publishers_without_route
        from ...ui import progress_reporter

        host = (urlparse(str(getattr(page, "url", "") or "")).hostname or "").lower()
        batch = progress_reporter.batch_id()
        if host and batch and publishers_without_route.remember_no_entry(host, batch, result.doi, reason):
            self.article.events.event(result, "no_institution_entry_remembered", f"{host}, for the rest of this batch")
