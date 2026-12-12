"""One article's institution login, once its page asked for one (``Login._complete_login_steps`` hands it here):
find the way to the school's login (the site's own entry, an access menu, OpenAthens, the school chosen), then watch
the pages the login goes through, one pass a second, until the article is given, the login comes back, or there is
nothing left to wait for. True: the article's page now gives the reader access; False: the login ended, ``result``
says why (its state, reason and events).

Its inputs are given to it: the page and the article's ``result``, the publisher's ``profile``, the ``config`` and the
configured school's ``institution_query``, where its events go (``event``) and its ``timing``. The rest it reads of
the ``login`` it is given (login_steps.py), there each time, because it changes as the login goes on: the adapter
(picked again by the host the page is on), the page through ``login.webpage``, the waits (the page waits from the
config, the user's away state, the verification) through ``login.waits``, the login's parts (choosing the school,
the entry, why it ends, the school's side), its own steps and the PDF probe (``login.probe_pdf``).

Each pass is five steps in the order they always ran: the page's standing (``_pass_page``), the user's own step
(``_pass_users_step``), where the page is (``_pass_where``), what the page asks (``_pass_page_state``), and choosing
the school (``_pass_choose``). A step answers ``None`` (go on with this pass), ``NEXT`` (the next pass), ``STOP`` (the
wait is over) or the login's result.
"""

from __future__ import annotations

import time
from dataclasses import dataclass
from typing import Any, Callable
from urllib.parse import urlparse

from ..batch_common import AWAY_WAIT_SEC, DownloadResult, open_page, settle

# A site without a publisher profile (publishers/site.py) whose article page
# offered no institution entry the shared rules know.
GENERIC_ENTRY_MISSING = "generic_institution_entry_missing"
# A site whose page shows no way to any school's login (no institution entry, search or
# list, no federation chooser), or only the publisher's own account sign-in: an open-access
# site, a site with personal accounts only. No school login is started there (user,
# 2026-11-18: an MDPI page went on to MDPI's own account login and waited for the user).
NO_INSTITUTION_ENTRY = "no_institution_entry"
#: A page the login wait does not know (not the school's sign-in, a chooser or the publisher's), standing
#: ``browser_stall_notify_after``: the user is asked; still loading or changing then, at the latest halfway to the page
#: wait's end (user, 2026-12-06: what the program cannot do is the user's).
UNKNOWN_PAGE_PROMPT = "没认出当前页面，请在浏览器窗口检查并完成机构登录"

NEXT = object()  # this pass is done: the next one
STOP = object()  # the wait is over (its deadline came)


@dataclass(frozen=True)
class LoginTiming:
    """The login's fixed times and lists (the Login's and its parts', which a test may set on them)."""

    entry_look_sec: float
    prompt_grace_sec: float
    probe_every_sec: float
    school_site_stay_sec: float
    idp_accepted_confirmations: tuple[str, ...]

    @classmethod
    def of(cls, login: Any) -> "LoginTiming":
        return cls(login.endings.ENTRY_LOOK_SEC, login.LOGIN_PROMPT_GRACE_SEC, login.WAIT_PROBE_EVERY_SEC,
                   login.waits.deadlines.SCHOOL_SITE_STAY_SEC, tuple(login.school_sign_in.IDP_ACCEPTED_CONFIRMATIONS))


class LoginFlow:
    def __init__(self, login: Any, page: Any, result: DownloadResult, *, profile: Any, config: dict,
                 institution_query: str, event: Callable[..., None], timing: LoginTiming):
        self.login = login
        self.page = page
        self.result = result
        self.profile = profile
        self.config = config
        self.institution_query = institution_query
        self.event = event
        self.timing = timing

    def run(self) -> bool:
        own = self.login.adapter.complete_login(self.page, self.result, self.login.for_adapters)
        if own is not None:
            return own
        ended = self._find_way_in()
        if ended is not None:
            return ended
        return self._wait()

    # --- the way to the school's login --------------------------------------------------------------------------------

    def _find_way_in(self) -> bool | None:
        """The site's entry opened, and the school chosen where it can be; False: the login ends here."""
        page, result, login = self.page, self.result, self.login
        if self.profile.no_school_login:
            # A site with no school login at all (the profile's ``no_school_login``): nothing to look for or wait on,
            # and no other school can help; its PDF was tried before this, as on the campus network (review 2026-12-08).
            result.state = "sso_required"
            result.reason = NO_INSTITUTION_ENTRY
            self.event(result, NO_INSTITUTION_ENTRY, f"{self.profile.name}: {self.profile.no_school_login}")
            return False
        self.manual_selection = login.article.places.federation is not None
        if login.webpage.access.institution_pdf_entitlement_missing(page):
            return False
        result.state = "sso_required"
        if self.manual_selection:
            from . import publishers_without_route
            earlier = publishers_without_route.missing_since(getattr(self.profile, "name", ""), publishers_without_route.school_key(self.config))
            if earlier:
                # An earlier article of this publisher found no route for the school:
                # nothing to wait for here (Science, BMJ; the user, 2026-11-11).
                result.reason = "institution_federation_unavailable"
                self.event(result, result.reason, f"no route for the school at this publisher earlier ({earlier})")
                return False
        self.event(result, "sso_start", page.url)
        login.webpage.controls.dismiss_cookie_banners(page, result)
        if login.endings.no_entry_earlier(page, result):
            return False
        sites_opened = sum(e["state"] == "login_page_opened" for e in result.events)
        entry_opened = login.entry_finder.click_sso_entry(page, result)
        if not entry_opened and self.profile.generic and login.endings.may_offer_entry(page):
            # No rule knows when this site draws its entry: one more look once
            # the page has loaded (access boxes built by script).
            settle(page, 5_000)
            page.wait_for_timeout(2_000)
            login.webpage.controls.dismiss_cookie_banners(page, result)
            entry_opened = login.entry_finder.click_sso_entry(page, result)
        if entry_opened:
            # The entry often lands on a Cloudflare check: leave it untouched
            # until it clears, then run the page assistance below.
            settle(page, 2_000)
            if login.webpage.kinds.challenge_shell(page) and not login.waits.verification.wait_for_challenge(page, result):
                return False
        if sum(e["state"] == "login_page_opened" for e in result.events) > sites_opened:
            # Signing in on another site (ScienceDirect for a journal): that
            # site's own entry is still to be opened (signed out there, 2026-10-31).
            entry_opened = False
        if not entry_opened and self.profile.generic and login.endings.may_offer_entry(page):
            # A site without rules of its own: the shared rules found no way to the
            # school's login on its page, and there is nothing for the user to do here.
            # A page whose only sign-in is the site's own account (a password field, no sign
            # of a school route) has no school login: mathnet.ru's Sbornik: Mathematics, only
            # "Personal entry: Login, Password", ended as 暂未适配 (Windows, 2026-11-25). Not in
            # the login after a failed PDF, whose ending is the PDF's.
            if self._ended_on_gone_page():
                return False
            personal = "" if getattr(result, "_pdf_retry_login", False) else login.webpage.kinds.personal_sign_in_only(page, result)
            result.reason = NO_INSTITUTION_ENTRY if personal else GENERIC_ENTRY_MISSING
            looked_for, controls = login.endings.entry_lookup_evidence(page)
            if personal:
                self.event(result, NO_INSTITUTION_ENTRY, personal)
            self.event(result, "login_entry_missing", looked_for)
            self.event(result, "login_entry_controls", controls)
            login.webpage.access.snapshot(page, result, "personal account sign-in only" if personal else "login entry missing")
            login.endings.remember_no_entry(page, result, result.reason)
            return False
        if (self.manual_selection and login.adapter.requires_institution_entry and not entry_opened
                and not login.webpage.kinds.is_human_login_page(page)):
            result.reason = "publisher_institution_entry_missing"
            self.event(result, result.reason)
            login.webpage.access.snapshot(page, result, "login entry missing")
            return False
        if (getattr(result, "_pdf_retry_login", False) and not entry_opened
                and sum(e["state"] == "login_page_opened" for e in result.events) == sites_opened
                and not login.webpage.kinds.is_human_login_page(page) and not login.article.places.is_auth_page(str(page.url))):
            # The login after a failed PDF: a page without an institution entry
            # has no login to wait for (an open article whose PDF did not come).
            self.event(result, "login_entry_missing",
                       f"{str(page.url)[:160]} | no institution entry, access menu entry or institution sign-in link")
            login.webpage.access.snapshot(page, result, "login entry missing")
            login.endings.no_login_off_publisher(page, result)
            return False
        settle(page, 5_000)
        login.webpage.controls.dismiss_cookie_banners(page, result)
        if login.entry_finder.click_openathens_entry(page, result):
            settle(page, 2_000)
        if not (login.article.places.on_login_site(page, result) and login.webpage.access.article_access_available(page)):
            # On the login site's article, already given to the reader, there is no school to
            # choose: the wait's first pass ends there. ScienceDirect's open article for
            # jacc.org was taken as a page to choose the school on (institution_selection_required,
            # then a page wait), Windows 2026-11-23.
            login.choose_school.select_institution(page, result)
        if not entry_opened and login.endings.no_school_route(page, result, sites_opened):
            return False
        self.entry_opened = entry_opened
        self.sites_opened = sites_opened
        return None

    # --- the wait on the login's pages --------------------------------------------------------------------------------

    def _wait(self) -> bool:
        page, result, login = self.page, self.result, self.login
        deadline = login.waits.deadlines.school_login_deadline(result)
        with login.waits.user_requests.login_wait_budget(result, "_school_login_deadline", deadline, time.time) as wait:
            self.wait = wait
            self.last_state = ""
            self.last_auto_action = ""
            self.last_auto_action_at = 0.0
            self.visited_idp = False
            self.page_since = time.time()
            self.outside_since = time.time()  # last seen on the user's own login step
            self.article_returns = 0
            self.session_returns = 0
            self.no_entry_since = 0.0  # since when the page has stood as the article's own, nothing to open on it
            self.away_from_publisher = False  # on an IdP, federation or chooser page since the last probe
            self.returned = False  # back on the publisher's site after such a page: try the PDF
            self.last_probe = time.time()
            self.step_since = 0.0  # since when the page has been the user's step (the reminder's grace)
            self.unknown_since = 0.0  # since when the page has been one this wait does not know (UNKNOWN_PAGE_KINDS)
            self.asked_at = 0.0  # when that page was asked of the user: so it stays, whatever they do on it
            while True:
                outcome = self._one_pass()
                if outcome is NEXT:
                    continue
                if outcome is STOP:
                    break
                return outcome
            if not self.manual_selection and login.webpage.access.has_publisher_institution_session(page):
                try:
                    open_page(page, result.article_url, timeout_ms=60_000)
                    self.event(result, "institution_session_return_article", result.article_url)
                    settle(page, 3_000)
                    login.webpage.controls.dismiss_cookie_banners(page, result)
                    return not login.webpage.access.looks_logged_out(page)
                except Exception as exc:
                    self.event(result, "institution_session_return_error", f"{type(exc).__name__}: {exc}")
            login.waits.deadlines.wait_ran_out(result)
            return False

    def _one_pass(self) -> Any:
        for step in (self._pass_page, self._pass_users_step, self._pass_where, self._pass_page_state, self._pass_choose):
            outcome = step()
            if outcome is not None:
                return outcome
        return NEXT

    def _pass_page(self) -> Any:
        """The user's decisions, the page's standing against the waits, and the article without an entry."""
        page, result, login, wait = self.page, self.result, self.login, self.wait
        login.waits.user_requests.check_user_decision(result, page)
        if login.endings.ended_on_personal_sign_in(page, result):
            return False
        user_step = login.webpage.kinds.users_login_step(page)
        self.unknown_since = login.waits.deadlines.unknown_login_page_since(page, user_step, self.unknown_since)
        if not self.unknown_since:
            self.asked_at = 0.0
        elif not self.asked_at and login.waits.deadlines.unknown_page_asked(page, self.unknown_since):
            self.asked_at = time.time()
        # Asked of the user: the page counts as their step, its time stopping while they act.
        self.asked = bool(self.asked_at)
        wait.observe(page, user_step or self.asked)
        self.deadline = wait.deadline
        if time.time() >= self.deadline:
            return STOP
        time.sleep(1)  # each pass checks the page again: a step done goes on within a second
        if self.manual_selection and self.institution_query and not getattr(result, "_institution_not_listed", False):
            # The federation's school list without the school ends the wait whatever this pass
            # would do next (Science, 2026-11-11: the list stood a whole page wait).
            login.choose_school.check_federation_school_links(page, result, str(getattr(page, "url", "") or ""))
        if getattr(result, "_institution_not_listed", False):
            # The publisher's institution search has no entry for the school.
            result.reason = "institution_federation_unavailable"
            self.event(result, result.reason, "the school is not in the publisher's institution list")
            return False
        if any(e["state"] == "institution_search_empty" for e in result.events):
            # The institution search listed nothing in its time (SchoolSearch.search_again_by_another_name): the login
            # was not reached, and nothing shows the school is not listed (中途卡住, tried again by 接着下).
            result.reason = "login_not_reached"
            return False
        earlier = self._route_missing_meanwhile()
        if earlier:
            result.reason = "institution_federation_unavailable"
            self.event(result, result.reason, f"no route for the school at this publisher, found meanwhile ({earlier})")
            return False
        over, self.outside_since = login.waits.deadlines.page_wait_over(page, self.outside_since)
        if over and isinstance(getattr(result, "_user_reminded_at", None), float) and login.waits.deadlines.reminded_lately(result):
            over = False  # reminded lately: a whole page wait from the reminder
        if over and self.unknown_since and (wait.paused or time.time() - self.unknown_since < login.waits.deadlines.page_wait_sec):
            # A page the wait does not know has a page wait of its own, from when it came: it is asked of
            # the user within it (WaitDeadlines.unknown_page_asked), and it holds while they act.
            over = False
        if over:
            # Off the school's login page for a whole page wait (a publisher
            # page, a chooser, a redirect that goes nowhere): nobody is typing.
            self.event(result, "page_wait_ended", f"{login.webpage.kinds.login_wait_page(page)} after {login.waits.deadlines.page_wait_sec:.0f} s")
            login.waits.deadlines.wait_ran_out(result)
            return False
        if not self.entry_opened and login.endings.article_without_entry(page, result, self.sites_opened):
            # Looked for again on every pass below (an entry drawn late): none for ENTRY_LOOK_SEC, the
            # login has nothing to wait for (LoginEndings.end_without_entry), not the whole page wait.
            self.no_entry_since = self.no_entry_since or time.time()
            if time.time() - self.no_entry_since >= self.timing.entry_look_sec:
                login.endings.end_without_entry(page, result)
                return False
        else:
            self.no_entry_since = 0.0
        return None

    def _ended_on_gone_page(self) -> bool:
        """Where the shared rules found no school entry: the page says the article or the site is not there
        (``PageKinds.article_gone_text``: a 404, a removed record, a site taken down), the site's fault for now; not an
        entry the rules miss nor a site for the batch to remember as one without (audit of the Windows runs 12-07–12-11:
        two journals' 404s, Zenodo's tombstone and a site taken down each said 待适配 · 网站暂未适配)."""
        gone = self.login.webpage.kinds.article_gone_text(self.page)
        if not gone:
            return False
        self.result.reason = "publisher_temporarily_unavailable"
        self.event(self.result, "article_page_gone", gone)
        self.login.webpage.access.snapshot(self.page, self.result, "article page gone")
        return True

    def _route_missing_meanwhile(self) -> str:
        """Another article of this publisher found no route for the school while this one waited: its DOI, or "".
        并行下载, Science (§3.7 rerun, Windows 2026-12-10): a window stood on the institution chooser a whole page wait
        after another's complete CARSI list had no entry for the school (``_find_way_in`` reads the same record, but only
        before the login starts)."""
        if not self.manual_selection:
            return ""
        from . import publishers_without_route
        earlier = publishers_without_route.missing_since(getattr(self.profile, "name", ""),
                                                         publishers_without_route.school_key(self.config))
        return earlier if earlier != self.result.doi else ""

    def _pass_users_step(self) -> Any:
        """The school's own login page: Pro's sign-in, and the reminder to the user."""
        page, result, login, wait = self.page, self.result, self.login, self.wait
        # Navigation and auto-submit can finish during the preceding
        # wait. Never publish the classification of the old document.
        user_step = login.webpage.kinds.users_login_step(page)
        wait.observe(page, user_step or self.asked)
        self.deadline = wait.deadline
        if login.school_sign_in.past_school_certificate_warning(page, result):
            return NEXT  # the school's login page, its certificate the one surveyed: the next pass fills it
        if user_step and login.school_sign_in.school_sign_in(page, result):
            # PaperSearch Pro sent the school's form: the next pass reads where it went, the school
            # noted as visited as the passes below do, so a publisher landing elsewhere than the
            # article afterwards has it opened again (ACS's home page, a school tested, 2026-11-19).
            self.visited_idp = self.away_from_publisher = True
            result._visited_idp = True
            return NEXT
        if getattr(result, "_survey_finished", False):
            # A maintainer's survey (school_login.SURVEY_ENV): the school's page recorded, on to
            # the next school without waiting out the login (user, 2026-11-19).
            result.reason = "survey_done"
            return False
        # The reminder once the user's step has stood LOGIN_PROMPT_GRACE_SEC: the school's
        # consent page the program accepts itself, and a sign-in page the school's own
        # session moves past by itself, go by without one (user, 2026-11-19).
        self.step_since = (self.step_since or time.time()) if user_step else 0.0
        message = ""
        if user_step and (time.time() - self.step_since >= self.timing.prompt_grace_sec
                          or getattr(result, "_login_attention", "")
                          or getattr(result, "_school_page_blocked", "")):
            kind = login.webpage.kinds.login_wait_page(page)
            message = ("请在浏览器窗口选择学校并完成机构登录" if kind in {"school_choice", "institution_chooser"}
                       else getattr(result, "_sign_in_note", "") or "请在浏览器窗口完成机构登录")
        elif self.asked and not user_step:
            message = UNKNOWN_PAGE_PROMPT
            self.deadline = min(self.deadline, self.unknown_since + login.waits.deadlines.page_wait_sec)  # the page's own wait, unless they act
        login.waits.user_requests.set_login_attention(result, message, self.deadline, page=page)
        return None

    def _pass_where(self) -> Any:
        """Where the page is: the school's side, back on the publisher's, the article to try or to open again."""
        page, result, login = self.page, self.result, self.login
        self.marker = f"{login.webpage.controls.title(page)} | {getattr(page, 'url', '')[:160]}"
        here = urlparse(str(getattr(page, "url", "") or ""))
        on_publisher = login.article.places.on_publisher_host(here.geturl())
        if here.hostname and (not on_publisher or login.article.places.is_idp_host(here.netloc)):
            self.visited_idp = True
            if login.article.places.is_idp_host(here.netloc):
                result._visited_idp = True  # the school's own login: a denial now is the school's
        if here.hostname and (not on_publisher or login.article.places.is_auth_page(here.geturl())):
            self.away_from_publisher = True
        elif here.hostname and self.away_from_publisher:
            self.away_from_publisher, self.returned = False, True
            if getattr(result, "_visited_idp", False):
                result._login_round_trip = True
                self.event(result, "login_round_trip_returned", here.geturl()[:160])
        if getattr(result, "_route_round_trip", False):
            # Back from the school's side by the login's route, unseen by this wait (_note_route_hop): the
            # next try of the PDF is the one after the login, as when the wait saw it come back, and a page
            # other than the article has the article opened again below. ACS (10.1021/jacs.6c10351, Windows
            # 2026-11-26): the school's sign-in kept from the paper before, the login came back to its home
            # page, taken for one to choose the school on until the page wait ran out (login_not_reached).
            result._route_round_trip, self.returned, self.visited_idp = False, True, True
        if (on_publisher and login.article.identity.is_success_article_url(here.geturl())
                and not login.article.places.is_auth_page(here.geturl()) and not login.webpage.kinds.challenge_shell(page)
                and (self.returned or time.time() - self.last_probe >= self.timing.probe_every_sec)
                and login.webpage.access.looks_logged_out(page)):
            # Whoever signed in (this program or the user), the article page may
            # give its PDF although it still looks signed out to the rules (ASCE's
            # "GET ACCESS" after the login waited out five minutes, 2026-11-02): try it.
            after_login, self.returned, self.last_probe = self.returned and login.article.places.school_login_done(), False, time.time()
            if login.probe_pdf(page, result, after_login=after_login):
                return False  # signed in, and the page still offers or denies the article
        elif (on_publisher and self.article_returns < 2
              and (self.visited_idp or login.webpage.kinds.at_login_landing(here.geturl(), result))
              and not login.article.identity.is_success_article_url(here.geturl())
              and not login.article.places.is_auth_page(here.geturl())
              and not login.webpage.kinds.challenge_shell(page)):
            # Back from the IdP on a publisher page that is neither the
            # article nor a login/chooser page (Taylor & Francis drops the
            # redirect and lands on its home page): open the article. So too
            # on the page a publisher's login ends on once the school was chosen,
            # its sign-in still valid and the IdP passed unseen between two
            # passes (Science: choosing the school again there was no login).
            self.article_returns += 1
            try:
                open_page(page, result.article_url, timeout_ms=60_000)
                self.event(result, "idp_return_article", here.geturl()[:160])
                settle(page, 3_000)
                if not login.webpage.kinds.challenge_shell(page) and not login.webpage.access.looks_logged_out(page):
                    # The login went round, if unseen: a session at the federation's
                    # service passed the school's own server by (PNAS via OpenAthens,
                    # 2026-11-17), and the page read before it is read again.
                    result._login_round_trip = True
                    return True
                if login.webpage.kinds.at_login_landing(here.geturl(), result):
                    # From the login landing the login went round as well, though the article
                    # is still offered or denied: the next pass tries the PDF and, with the
                    # page's evidence, ends the wait as not subscribed. NEJM Catalyst
                    # (10.1056/cat.25.0121, Windows 2026-11-23): the school's sign-in kept from
                    # the paper before, authenticateSharedSP, "Get Access" again; the wait ran
                    # out on the article (login_not_reached).
                    result._login_round_trip = self.returned = True
            except Exception as exc:
                self.event(result, "idp_return_article_error", type(exc).__name__)
            return NEXT
        return None

    def _pass_page_state(self) -> Any:
        """What the page asks: a verification, terms, a confirmation, a chooser, the school's own login page."""
        page, result, login, wait = self.page, self.result, self.login, self.wait
        if self.marker != self.last_state:
            self.event(result, "login_state", self.marker)
            self.last_state = self.marker
            confirmation = login.webpage.kinds.idp_confirmation(page)
            if confirmation and confirmation not in self.timing.idp_accepted_confirmations:
                # A second factor (Duo) is the user's; the agreements are
                # accepted below (SchoolSignIn.accept_idp_confirmation).
                self.event(result, "idp_confirmation_required", confirmation)
            self.page_since = time.time()
        elif login.waits.user_requests.user_away:
            if wait.paused:
                self.page_since = time.time()
            elif time.time() - self.page_since >= AWAY_WAIT_SEC:
                # Nothing moved on this page and the user seems away.
                login.waits.deadlines.wait_ran_out(result)
                return False
        if login.webpage.kinds.challenge_shell(page):
            if not login.waits.verification.wait_for_challenge(page, result, deadline=self.deadline):
                return False
            return NEXT
        if login.return_from_login_site(page, result):
            return NEXT
        if (login.accept_publisher_terms(page, result) or login.school_sign_in.accept_idp_confirmation(page, result)
                or login.skip_personal_account_offer(page, result)):
            return NEXT
        if self.manual_selection:
            if login.webpage.kinds.is_challenge_page(page):
                if not login.waits.verification.wait_for_challenge(page, result, deadline=self.deadline):
                    return False
                return NEXT
            block_reason = login.endings.login_block_reason(page)
            if block_reason:
                self.event(result, block_reason, login.endings.block_evidence)
                return False
        stuck = login.waits.deadlines.stuck_on_school_site(page, result)
        if stuck:
            result.reason = result.state = "idp_no_return_to_publisher"
            result._stopped_host = urlparse(stuck).hostname or ""
            self.event(result, "idp_no_return_to_publisher",
                       f"{stuck[:200]} | {login.webpage.controls.title(page)[:80]} | {self.timing.school_site_stay_sec} s without returning")
            login.webpage.access.snapshot(page, result, "login stopped on the school's site")
            return False
        if login.entry_finder.follow_federated_login_option(page, result):
            return NEXT
        if login.webpage.kinds.is_human_login_page(page):
            if not any(s["why"] == "waiting for the user: school login" for s in result.snapshots):
                login.webpage.access.snapshot(page, result, "waiting for the user: school login")
            return NEXT
        if self.manual_selection and login.adapter.institution_chooser_open(page):
            # The publisher's own chooser: choose there; no generic
            # Continue/SSO action while the user may be interacting.
            login.choose_school.select_institution(page, result)
            return NEXT
        login.webpage.controls.dismiss_cookie_banners(page, result)
        login.school_search.click_optional_continue(page, result)
        if login.webpage.kinds.is_challenge_page(page):
            if login.waits.verification.wait_for_challenge(page, result, deadline=self.deadline):
                return NEXT
            self.event(result, "challenge_or_viewer_timeout", login.webpage.controls.body_text(page, 500))
            return False
        if login.waits.navigation.return_to_record_article_if_needed(page, result, result.doi):
            if not login.webpage.access.looks_logged_out(page):
                return True
            return NEXT
        if login.webpage.access.article_access_available(page):
            return True
        # After the IdP some publishers (Taylor & Francis) land on their
        # home page with the institution session active: go back to the
        # article. CARSI is automated too, so this applies in every mode.
        if (self.session_returns < 2 and login.webpage.access.has_publisher_institution_session(page)
                and not login.article.identity.is_success_article_url(getattr(page, "url", ""))):
            # Bounded: a page type the rules do not know as an article
            # (ScienceDirect book chapters, 2026-10-31) reloaded forever.
            self.session_returns += 1
            try:
                open_page(page, result.article_url, timeout_ms=60_000)
                self.event(result, "institution_session_return_article", result.article_url)
                settle(page, 3_000)
                login.webpage.controls.dismiss_cookie_banners(page, result)
                if not login.webpage.access.looks_logged_out(page):
                    return True
                return NEXT
            except Exception as exc:
                self.event(result, "institution_session_return_error", f"{type(exc).__name__}: {exc}")
        block_reason = login.endings.login_block_reason(page)
        if block_reason:
            self.event(result, block_reason, login.endings.block_evidence or login.webpage.controls.body_text(page, 500))
            return False
        return None

    def _pass_choose(self) -> Any:
        """Choosing the school: the user's own choice when the school is configured, else the program's actions."""
        page, result, login = self.page, self.result, self.login
        if self.manual_selection:
            if login.entry_finder.open_adapter_login_page(page, result):
                self.entry_opened = False  # the next site's own entry is still to be opened
                return NEXT
            if (not self.entry_opened and login.article.identity.is_success_article_url(str(page.url))
                    and not login.webpage.controls.has_visible_editable_input(page)):
                # The first entry lookup can run before the article page has
                # rendered its entry (a publisher's silent redirect; ScienceDirect
                # right after linkinghub, 2026-10-31). Open the official entry
                # once it appears, then leave the user's institution selection alone.
                self.entry_opened = login.entry_finder.click_sso_entry(page, result)
                if self.entry_opened:
                    return NEXT
            login.choose_school.select_institution(page, result)
            return NEXT
        if self.marker != self.last_auto_action or time.time() - self.last_auto_action_at > 10:
            if login.choose_school.select_institution(page, result):
                settle(page, 2_000)
                self._auto_action_done()
                return NEXT
            if login.webpage.access.looks_logged_out(page) and login.entry_finder.click_sso_entry(page, result):
                settle(page, 2_000)
                login.choose_school.select_institution(page, result)
                self._auto_action_done()
                return NEXT
            if login.entry_finder.click_openathens_entry(page, result):
                settle(page, 2_000)
                login.choose_school.select_institution(page, result)
                self._auto_action_done()
                return NEXT
            login.choose_school.select_institution(page, result)
            self._auto_action_done()
        if login.webpage.access.article_access_available(page):
            return True
        return None

    def _auto_action_done(self) -> None:
        self.last_auto_action = self.marker
        self.last_auto_action_at = time.time()
