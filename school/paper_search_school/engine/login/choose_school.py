"""Choosing the user's school on a publisher's or federation's chooser (``d.login.choose_school``): what to do on a
chooser (``select_institution``: OpenAthens' wayfinder, SeamlessAccess, the adapter's own choice, the federation's
discovery page, the school typed into the site's search and its entry clicked); the school chosen in the page's select
lists, its federation first; the site's own federation links; whether the federation's list of schools lacks it; the
chooser coming back each time the school was chosen.

Plan §5.4, layer 3 (Login): searches through ``school_search``, the page through ``webpage``, the school and the site's
rules through ``article``."""

from __future__ import annotations

import re
import time
from typing import Any
from urllib.parse import urljoin, urlparse

from ..batch_common import DownloadResult, _is_browser_error, _is_navigation_cut, open_page, pump_until, settle


class ChooseSchool:
    """Choosing the user's school on a chooser (see the module)."""

    def __init__(self, article: Any, webpage: Any, school_search: Any, for_adapters: Any) -> None:
        self.article = article
        self.webpage = webpage
        self.school_search = school_search
        #: The login's operations given to the adapter's login hooks (login_for_adapters.py).
        self.for_adapters = for_adapters

    @property
    def adapter(self) -> Any:
        """The current article's adapter (the one Places asks the downloader for)."""
        return self.article.places.adapter

    # The school chosen this often on one chooser address, the chooser back each time.
    SCHOOL_CHOICE_REPEATS = 3

    @staticmethod
    def _school_choices_here(result: DownloadResult, url: str) -> int:
        return sum(e["state"] == "auto_institution_entry" and str(e.get("detail", "")).endswith(f"@ {url}")
                   for e in result.events)

    def _after_repeated_school_choice(self, page: Any, result: DownloadResult, url: str) -> bool:
        """The chooser came back each time the school was chosen on it. NEJM signed
        the school in, sent the browser back to its chooser, and the school was
        chosen there again every 4 s until the wait ran out (2026-11-03). Once per
        item the article is opened again: signed in, it gives the PDF. After that
        nothing more is chosen on the chooser; the user may still choose there."""
        if result.article_url and not any(e["state"] == "institution_choice_returned_article" for e in result.events):
            try:
                open_page(page, result.article_url, timeout_ms=60_000)
            except Exception as exc:
                if not _is_browser_error(exc):
                    raise
                self.article.events.event(result, "institution_session_return_error", f"{type(exc).__name__}: {str(exc)[:160]}")
                return False
            self.article.events.event(result, "institution_choice_returned_article",
                                      f"chosen {self.SCHOOL_CHOICE_REPEATS} times @ {url[:160]}")
            settle(page, 3_000)
            return True
        if not any(e["state"] == "institution_choice_stopped" for e in result.events):
            self.article.events.event(result, "institution_choice_stopped", url[:160])
        return False

    def select_institution(self, page: Any, result: DownloadResult) -> bool:
        if self.article.paper.manual_school:
            return False  # the user reported a wrong school: they choose it in the window
        if self.adapter.leave_email_step(page, result):
            return True  # an email field takes no school name (Elsevier ID, 2026-11-11)
        federation = self.article.places.federation
        if federation is not None:
            here = str(getattr(page, "url", "") or "")
            if self.article.places.is_idp_host(urlparse(here).netloc) or self.article.places.on_school_login_page(here):
                # The school's own login page is the user's: nothing is chosen or
                # typed there (its CAS page took the school's name in a search
                # field once, 2026-11-11).
                return False
            if self.webpage.access.has_publisher_institution_session(page):
                # The publisher already shows a signed-in school: nothing to choose
                # (RSC's account menu names it and was clicked as an entry, 2026-11-01).
                return False
            here = str(getattr(page, "url", "") or "")
            if self._school_choices_here(result, here) >= self.SCHOOL_CHOICE_REPEATS:
                return self._after_repeated_school_choice(page, result, here)
            # The OpenAthens wayfinder goes straight to the school's entity, also for a federation's school the
            # publisher sends there (LWW's Ovid, Windows 2026-11-22): its search took 40 s, and a school the wayfinder
            # remembered ("Access through <another school>") left the login waiting a minute. The entityID was what
            # its search came to anyway, its CARSI sign-in beside its library's OpenAthens account.
            if self.school_search.select_openathens_wayfinder(page, result):
                return True
            # Everything except human verification and the user's credentials is
            # automated once an institution is configured: a remembered
            # "Access through <school>" entry, the school in a publisher list or
            # search, then Continue. Without a configured school nothing is picked.
            if self.article.settings.institution_query and self._select_from_institution_lists(page, result):
                return True
            if self.article.settings.institution_query and self._assist_configured_institution(page, result):
                return True
            if self.article.settings.institution_query and self._select_federation_link(page, result, here):
                return True
            if self.article.settings.institution_query and not getattr(result, "_institution_not_listed", False):
                self.check_federation_school_links(page, result, here)
            if getattr(result, "_institution_not_listed", False):
                return False
            if self.adapter.prepare_institution_choice(page, result) is False:
                return False
            if self.school_search.open_seamlessaccess_chooser(page, result):
                return True
            try:
                chosen = self.adapter.choose_institution(page, result, self.for_adapters)
            except Exception as exc:
                if not _is_browser_error(exc):
                    raise
                # The page navigated while the publisher's step read it (Thieme's
                # Continue reloading its chooser, 2026-11-02): looked at again next pass.
                self.article.events.event(result, "institution_step_interrupted", f"{type(exc).__name__}: {str(exc).splitlines()[0][:160]}")
                return False
            if chosen is not None:
                return chosen
            if self.article.settings.institution_query and self.school_search.assist_federation_discovery(page, result):
                return True
            if not any(event["state"] == "institution_selection_required" for event in result.events):
                self.article.events.event(result, "institution_selection_required", federation.code)
            return False
        current_url = str(getattr(page, "url", "") or "")
        host = (urlparse(current_url).netloc or "").lower()
        if self.article.places.is_idp_host(host):
            return False
        if not self.article.settings.institution_query:
            self.article.events.event(result, "institution_required", "No subscription institution was configured for publisher login.")
            return False
        if host == "login.openathens.net":
            # Never fill an OpenAthens account form with an institution name.
            return False
        if self.school_search.select_openathens_wayfinder(page, result):
            return True
        if self.adapter.fill_institution_search(page, result, self.for_adapters):
            return True
        for selector in self.article.settings.profile.institution_input_selectors:
            try:
                inp = page.locator(selector).first
                if inp.is_visible(timeout=5_000):
                    self.school_search.clear_before_typing(page, result)
                    inp.fill(self.article.places.typed_school_name())
                    self.article.events.event(result, "institution_search", selector)
                    settle(page, 2_000)
                    if self.school_search.click_institution_search_result(page, result):
                        return True
                    try:
                        inp.press("Enter", timeout=3_000)
                        self.article.events.event(result, "institution_search_submitted", selector)
                        settle(page, 3_000)
                        if self.school_search.click_institution_search_result(page, result):
                            return True
                        # No entry matched the configured institution: leave the
                        # choice (and the Continue button) to the user.
                        if not any(e["state"] == "institution_selection_required" for e in result.events):
                            self.article.events.event(result, "institution_selection_required", "no matching entry")
                        return False
                    except Exception:
                        continue
            except Exception:
                continue
        return False

    @staticmethod
    def _search_again(result: DownloadResult) -> bool:
        """Once after a wrong choice was left for another (Elsevier ID's "Try another organization", whose search page
        may keep the address the school's name was typed at): the name typed there again."""
        again = bool(getattr(result, "_search_again", False))
        result._search_again = False
        return again

    def _search_in_box(self, page: Any, result: DownloadResult, url: str, box: Any, selector: str, names: Any) -> bool:
        """The school's name typed key by key into the publisher's empty institution search ``box``, then its results
        until they show the school (at most 5 s); True when it is chosen. What the box holds and where the keys go is kept
        each time (``institution_search_state``): Elsevier ID lost the name's first keys and went to a hospital named
        after the school with no click of the program's (Windows 2026-12-10)."""
        self.school_search.clear_before_typing(page, result)
        # Marked before typing: a box found by its placeholder loses it once it holds a
        # name, and the next name is typed into it again (Science, 2026-11-17).
        box.evaluate(f"el => el.setAttribute('{self.school_search.SEARCH_BOX_MARK}', '')")
        # The English name, with a straight apostrophe (CARSI writes "Xi’an", 2026-11-01).
        query = self.article.places.search_queries(names)[0]
        # What the page lists before the search (its own links): no result of it.
        result._search_baseline = (url, self.school_search.entry_texts(page))
        result._search_box = (url, selector)
        result._search_typed_at = time.time()
        # Key by key: search-as-you-type lists (SAMS Sigma, OpenAthens)
        # do not search on a filled value (2026-11-01).
        box.press_sequentially(query, delay=40)
        try:
            # Briefly: a read with the default 30 s timeout stalled every
            # school choice on AHA's and Neurology's choosers (2026-11-01).
            typed = str(box.input_value(timeout=2_000) or "")
        except Exception as exc:
            if not _is_browser_error(exc):
                raise
            typed = query  # not readable now: go on to the results
        self._note_search_state(page, result, box, "typed", url)
        if typed != query and query.endswith(typed):
            # Keys typed while the search was still loading are lost
            # (the school's name without its first word, RSC 2026-11-01).
            settle(page, 1_000)
            box.fill("")
            box.press_sequentially(query, delay=40)
            self.article.events.event(result, "institution_search_retyped", f"{typed[:40]} @ {url}")
            self._note_search_state(page, result, box, "retyped", url)
        self.article.events.event(result, "auto_institution_search", f"{query} @ {url}")
        # The results list as soon as it shows the school (at most 5 s).
        if pump_until(page, lambda: self.school_search.click_unique_institution_entry(page, result, url), 5_000):
            return True
        # The name in the box and nothing listed, nor said found nothing: the page did not search on these keys. As a
        # person does, the last letter taken off and typed again, twice at most (Elsevier ID listed nothing for the school's English name for a minute, and listed the school first as soon as the user did so, 2026-12-12).
        for attempt in (1, 2):
            if typed != query or not self._search_unanswered(page):
                break
            box.press("Backspace")
            settle(page, 300)
            box.press_sequentially(query[-1], delay=40)
            self.article.events.event(result, "institution_search_nudged", f"{attempt}: last key typed again @ {url}")
            if pump_until(page, lambda: self.school_search.click_unique_institution_entry(page, result, url), 5_000):
                return True
        # No successful selection within this short poll does not
        # prove absence: results may arrive later, be ambiguous or
        # temporarily unclickable. The login's existing page budget
        # bounds later passes, which inspect the entries again.
        self._note_search_state(page, result, box, "pending", url)
        self.article.events.event(result, "institution_list_not_ready", f"search selection pending @ {url}")
        return False

    # Options shown below a search box (as _SEARCH_STATE_JS counts them).
    _OPTIONS_SHOWN_JS = r"""() => [...document.querySelectorAll('[role=option], [role=listbox] > *')]
        .filter((el) => el.getClientRects().length).length"""

    def _search_unanswered(self, page: Any) -> bool:
        """No option shows under the box holding the name typed, and the page does not say it found nothing."""
        try:
            shown = page.evaluate(self._OPTIONS_SHOWN_JS)
            if not isinstance(shown, int) or shown:
                return False
            text = self.webpage.controls.body_text(page, 4_000)
            return not self.school_search._NO_RESULTS.search(text if isinstance(text, str) else "")
        except Exception as exc:
            if not _is_browser_error(exc):
                raise
            return False

    # The search box's value, where the keys go (the focused element) and the options shown: no input of the user's.
    _SEARCH_STATE_JS = r"""(box) => {
        const said = (el) => !el ? 'none' : el.tagName.toLowerCase() + (el.id ? '#' + el.id : '')
            + (el.getAttribute('role') ? '[' + el.getAttribute('role') + ']' : '')
            + (el === box ? ' (the box)' : ' ' + JSON.stringify((el.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 60)));
        const options = [...document.querySelectorAll('[role=option], [role=listbox] > *')].filter((el) => el.getClientRects().length);
        const marked = options.find((el) => el.getAttribute('aria-selected') === 'true' || el.matches(':focus, :focus-within'));
        return `box ${JSON.stringify((box.value || '').slice(0, 60))}; focus ${said(document.activeElement)}; ${options.length} options`
            + (marked ? `; highlighted ${said(marked)}` : '');
    }"""

    def _note_search_state(self, page: Any, result: DownloadResult, box: Any, when: str, url: str) -> None:
        try:
            state = str(box.evaluate(self._SEARCH_STATE_JS, timeout=1_000))
        except Exception as exc:
            if not _is_browser_error(exc):
                raise
            state = f"not read: {type(exc).__name__}"
        self.article.events.event(result, "institution_search_state", f"{when}: {state[:300]} @ {url}")

    # Every <select> of the page, shown or not: JAMA keeps its federation and school
    # lists hidden behind a search box, ACS leaves its school list disabled after
    # filling it (2026-11-02). Values and labels, in one round trip.
    _SELECTS_JS = r"""() => [...document.querySelectorAll('select')].slice(0, 12).map((s, i) => ({
        i, name: s.id ? '#' + s.id : (s.name || 'select'), disabled: s.disabled, value: s.value,
        shown: s.getClientRects().length > 0 && getComputedStyle(s).visibility !== 'hidden',
        options: [...s.options].slice(0, 5000).map(o => [o.value, (o.text || '').replace(/\s+/g, ' ').trim()])}))"""

    # A list that cannot be chosen in as a user would (hidden, or still disabled once
    # filled) is set as its own script would, with the events its page listens to.
    # As a reader does: focus, choose, leave the list. Some sites load the next
    # list on leaving (blur), not on change.
    _SET_SELECT_JS = r"""([index, value]) => {
        const s = document.querySelectorAll('select')[index];
        if (!s) return false;
        s.disabled = false;
        s.focus();
        s.value = value;
        s.dispatchEvent(new Event('input', {bubbles: true}));
        s.dispatchEvent(new Event('change', {bubbles: true}));
        s.blur();
        s.dispatchEvent(new FocusEvent('focusout', {bubbles: true}));
        return s.value === value;
    }"""

    # A blank overlay left over the page (a loading backdrop that never closes:
    # ACS's #globalModalOverlay after choosing the federation, 2026-11-02): large,
    # fixed, named an overlay/backdrop/modal/loading, with nothing to use inside.
    _BLANK_OVERLAY_JS = r"""() => {
        const vw = innerWidth, vh = innerHeight;
        const named = /overlay|backdrop|modal-bg|loading|spinner|mask/i;
        for (const e of document.querySelectorAll('body *')) {
            const s = getComputedStyle(e);
            if (s.position !== 'fixed' || s.display === 'none' || s.visibility === 'hidden' || Number(s.opacity) === 0) continue;
            const r = e.getBoundingClientRect();
            if (r.width * r.height < vw * vh * 0.5 || !named.test(String(e.className) + ' ' + e.id)) continue;
            const usable = [...e.querySelectorAll('a[href], button, input, select, textarea, iframe')].some(c => c.getClientRects().length);
            if (usable) continue;
            const what = e.tagName.toLowerCase() + (e.id ? '#' + e.id : '') + '.' + String(e.className).trim().split(/\s+/).slice(0, 2).join('.');
            e.click();
            document.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape', bubbles: true}));
            if (getComputedStyle(e).display !== 'none' && e.isConnected) e.style.display = 'none';
            return what;
        }
        return null;
    }"""

    FEDERATION_LINK_LIST = "ul.federation--list"

    _FEDERATION_SCHOOL_LIST = "ul.federation--list-inner"

    # How long one pass waits for the school's option once the federation is chosen
    # (ACS answered after 35-50 s, 2026-11-02; the login loop asks again).
    LIST_WAIT_SEC = 15

    def page_selects(self, page: Any) -> list[dict]:
        try:
            found = page.evaluate(self._SELECTS_JS)
        except Exception as exc:
            if not _is_browser_error(exc):
                raise
            return []
        return [s for s in found if isinstance(s, dict)] if isinstance(found, list) else []

    def _school_option(self, lists: list[dict]) -> tuple[dict, str, str, str] | None:
        """``(select, value, label, how)`` for the configured school's option: the
        one valued with its entityID, else the single one naming it."""
        entity_id = self.article.places.entity_id()
        names = {self.article.places.canonical_school_name(name) for name in self.article.places.institution_names()} - {""}
        for by_id in (True, False):
            for select in lists:
                options = [(str(o[0]), str(o[1])) for o in select.get("options") or ()
                           if isinstance(o, (list, tuple)) and len(o) == 2 and o[0]]
                if by_id:
                    hits = [o for o in options if entity_id and (o[0] == entity_id or self.article.places.carries_entity_id(o[0], entity_id))]
                else:
                    hits = [o for o in options if self.article.places.canonical_school_name(o[1]) in names]
                if len(hits) == 1 or (by_id and hits):
                    return select, hits[0][0], hits[0][1], "entityID" if by_id else "name"
        return None

    def _federation_option(self, lists: list[dict]) -> tuple[dict, str, str] | None:
        """``(select, value, label)``: a federation list's single entry for the school's federation."""
        federation = self.article.places.federation
        if federation is None:
            return None
        for select in lists:
            hits = [(str(o[0]), str(o[1])) for o in select.get("options") or ()
                    if isinstance(o, (list, tuple)) and len(o) == 2 and o[0] and federation.matches(str(o[1]))]
            if len(hits) == 1:
                return select, hits[0][0], hits[0][1]
        return None

    # A list of societies to sign in through ("Select your society"; BMJ's #society-login-select, Windows 2026-11-22):
    # not a list of schools, whatever its names ("... College of Sport and Exercise Physicians") or values (addresses).
    _SOCIETY_LIST = re.compile(r"societ", re.I)

    @classmethod
    def _society_list(cls, select: dict) -> bool:
        options = [o for o in select.get("options") or () if isinstance(o, (list, tuple)) and len(o) == 2]
        return bool(cls._SOCIETY_LIST.search(str(select.get("name") or ""))
                    or (options and cls._SOCIETY_LIST.search(str(options[0][1]))))

    @classmethod
    def _filled_lists(cls, lists: Any, federation: dict) -> dict:
        """Filled school lists, not the header's journal/language/search lists.

        Only positive institution evidence can establish that a school is
        missing. An unrelated filled dropdown says nothing about an empty
        institution list that is still loading.
        """
        school = re.compile(r"institut|school|universit|\buniv\b|college|organi[sz]ation|\bidp\b|大学|学院|研究院", re.I)
        return {str(s.get("name")): list(s.get("options") or ()) for s in lists or ()
                if s.get("i") != federation.get("i") and len(s.get("options") or ()) > 1 and not cls._society_list(s)
                and (school.search(str(s.get("name") or "")) or any(
                    school.search(str(o[1])) for o in s.get("options") or ()
                    if isinstance(o, (list, tuple)) and len(o) == 2))}

    def _set_select(self, page: Any, select: dict, value: str) -> None:
        """Choose ``value`` the way the page's own script does, shown or hidden: a
        reader-like select_option made ACS wait about 25 s for its next list, the
        script's choice fills it in a second (2026-11-02)."""
        page.evaluate(self._SET_SELECT_JS, [int(select["i"]), value])

    # The page's own load: a reload at the same address is another page.
    _PAGE_LOAD_JS = "() => performance.timeOrigin"

    def federation_choice_page(self, page: Any, result: DownloadResult) -> tuple[str, str] | None:
        """This page (its address and its load) when the school's federation may be chosen in its
        federation list now; None when not: the program chose the federation on this very
        page and it shows another federation since (the user's choice, left alone),
        or the page is navigating (looked at again next pass). A chooser that
        reloads, at the same address or another, with its first federation
        selected is a new page and is chosen again (Thieme after its Continue;
        one rule for every chooser, review 2026-11-02)."""
        try:
            here = (str(getattr(page, "url", "") or ""), str(page.evaluate(self._PAGE_LOAD_JS)))
        except Exception as exc:
            if not _is_browser_error(exc):
                raise
            self.article.events.event(result, "institution_step_interrupted",
                                      f"{type(exc).__name__}: {(str(exc).splitlines() or [''])[0][:160]}")
            return None
        if here not in getattr(result, "_federation_pages", ()):
            return here
        if not any(e["state"] == "institution_federation_user_choice" and e.get("detail") == here[0][:200]
                   for e in result.events):
            self.article.events.event(result, "institution_federation_user_choice", here[0][:200])
        return None

    def federation_chosen(self, result: DownloadResult, here: tuple[str, str], detail: str) -> None:
        """Record that the program chose the school's federation on page ``here`` (``ChooseSchool.federation_choice_page``)."""
        result._federation_pages = getattr(result, "_federation_pages", set()) | {here}
        self.article.events.event(result, "institution_federation_selected", detail)

    def _select_federation_link(self, page: Any, result: DownloadResult, url: str) -> bool:
        """A publisher's list of federation links (Atypon's): the school's federation's."""
        federation = self.article.places.federation
        if federation is None or not self.article.places.on_publisher_host(url):
            return False
        listing = page.locator(self.FEDERATION_LINK_LIST).first
        try:
            if listing.is_visible() is not True:
                return False
            links = listing.get_by_role("link", name=federation.chooser_pattern)
            if links.count() != 1:
                return False
            href = links.first.get_attribute("href", timeout=800)
            if not href or not self.school_search.manual_institution_target_allowed(urljoin(url, href)):
                return False
            here = self.federation_choice_page(page, result)
            if here is None or not self.webpage.controls.click_control(page, links.first, result, f"choose {federation.name} federation"):
                return False
        except Exception as exc:
            if not _is_browser_error(exc):
                raise
            self.article.events.event(result, "institution_step_interrupted", type(exc).__name__)
            return False
        self.federation_chosen(result, here, f"{federation.code}: federation link @ {url}")
        return True

    def check_federation_school_links(self, page: Any, result: DownloadResult, url: str) -> None:
        """Only a complete link directory can establish absence after choosing the federation."""
        federation = self.article.places.federation
        if federation is None or not self.article.places.on_publisher_host(url):
            return
        try:
            listing = page.locator(self._FEDERATION_SCHOOL_LIST).first
            if listing.is_visible() is not True:
                return
            heading = page.get_by_role("heading", level=1, name=federation.chooser_pattern).first
            if heading.is_visible() is not True or self.webpage.kinds.is_challenge_page(page):
                self._school_list_unconfirmed(result, url, f"no {federation.name} heading, or a verification page")
                return
            rows = listing.locator(":scope > li")
            entries = page.evaluate(self.school_search.ENTRIES_JS, self._FEDERATION_SCHOOL_LIST + " > li > a[href]")
            busy = listing.evaluate("""el => el.closest('[aria-busy=true]') ? 'busy' :
                (el.closest('section')?.querySelector('input:not([type=hidden]), [aria-busy=true], [rel=next]')?.outerHTML || '').slice(0, 120)""",
                                    timeout=800)
            if not entries or len(entries) != rows.count() or busy:
                self._school_list_unconfirmed(
                    result, url, f"{len(entries or [])} links, {rows.count()} rows" + (f", {busy}" if busy else ""))
                return
            # Even a partial name match is enough to leave the choice open for the user.
            entity_id = self.article.places.entity_id()
            names = {self.article.places.canonical_school_name(name) for name in self.article.places.institution_names()} - {""}
            if any(self.article.places.institution_entry_score(entry, entity_id)
                   or self.article.places.canonical_school_name(entry["t"]) in names for entry in entries):
                return
            self.article.events.event(result, "auto_institution_not_found",
                                      f"{self.article.settings.institution_query} ({federation.name} list, {len(entries)} schools) @ {url}")
            result._institution_not_listed = True
        except Exception as exc:
            if not _is_browser_error(exc):
                raise
            self.article.events.event(result, "institution_step_interrupted", type(exc).__name__)

    def _school_list_unconfirmed(self, result: DownloadResult, url: str, why: str) -> None:
        """Why a shown school list of the federation could not settle the school's absence, once per page:
        the school was left to choose by hand and the wait ran out (Science, 2026-11-11)."""
        if not any(e["state"] == "federation_school_list_unconfirmed" and str(e.get("detail", "")).endswith(f"@ {url}")
                   for e in result.events):
            self.article.events.event(result, "federation_school_list_unconfirmed", f"{why} @ {url}")

    def _close_blank_overlay(self, page: Any, result: DownloadResult) -> None:
        try:
            closed = page.evaluate(self._BLANK_OVERLAY_JS)
        except Exception as exc:
            if not _is_browser_error(exc):
                raise
            return
        if closed:
            self.article.events.event(result, "overlay_closed", str(closed)[:120])

    # A federation's school list on a page of its own, valued with the schools' entityIDs
    # (Thieme's CARSI list after its federation step: 31 schools, 2026-11-14).
    _ENTITY_VALUE = re.compile(r"(?:https?://|urn:mace:)\S+$", re.I)

    ENTITY_LIST_MIN = 5

    def _entity_lists(self, lists: Any) -> dict:
        return {str(s.get("name")): list(s.get("options") or ()) for s in lists or ()
                if not self._society_list(s)
                and sum(1 for o in s.get("options") or () if isinstance(o, (list, tuple)) and len(o) == 2
                        and self._ENTITY_VALUE.match(str(o[0]))) >= self.ENTITY_LIST_MIN}

    def _check_entity_list(self, page: Any, result: DownloadResult, lists: list[dict], url: str) -> None:
        """A filled list of schools by entityID without the configured school, the same a
        second later: the publisher has no route for it (``_institution_not_listed``), so
        the login ends instead of waiting on the user for a school that is not there."""
        found = self._entity_lists(lists)
        if not found:
            return
        page.wait_for_timeout(1_000)
        again = self.page_selects(page)
        if self._school_option(again) is not None or self._entity_lists(again) != found:
            return
        name, options = next(iter(found.items()))
        sample = ", ".join(str(o[1]) for o in options[:5])
        code = getattr(self.article.places.federation, "code", "")
        if self.school_search.searched_instead(page, result, again, found, f"{code} list {name} ({len(options)} options) @ {url}"):
            return
        self.article.events.event(result, "auto_institution_not_found", f"{code} list {name} ({len(options)} options: {sample}) @ {url}")
        result._institution_not_listed = True

    def _select_from_institution_lists(self, page: Any, result: DownloadResult) -> bool:
        """One rule for school lists in <select>s, shown or hidden: the federation
        list's entry for the school's federation, then the school's option (by entityID, the
        option's value, else by name), then the list's own submit control. Once per
        page; True when something was chosen. Without the school in a filled list
        the publisher has no route for it (``_institution_not_listed``)."""
        url = str(getattr(page, "url", "") or "")
        host = (urlparse(url).hostname or "").lower()
        if (self.article.places.is_idp_host(host) or not (self.article.places.on_publisher_host(url) or self.article.places.is_federation_chooser(url))
                or any(e["state"] in ("institution_list_submitted", "institution_list_lacks_school")
                       and e.get("detail", "").endswith(f"@ {url}") for e in result.events)):
            # Only the publisher's and the federations' choosers; a list already used, or
            # already found without the school beside a search box (not waited on again).
            return False
        lists = self.page_selects(page)
        school = self._school_option(lists)
        federation = None if school else self._federation_option(lists)
        if school is None and federation is None:
            self._check_entity_list(page, result, lists, url)
            return False
        if federation is not None:
            select, value, label = federation
            if not any(s.get("i") != select.get("i") for s in lists):
                # No school list beside it (Atypon's entries, Thieme's next page):
                # the publisher's own chooser rule and the entry assistance decide.
                return False
            if select.get("value") != value:
                here = self.federation_choice_page(page, result)
                if here is None:
                    return False
                self._set_select(page, select, value)
                self.federation_chosen(result, here, f"{self.article.places.federation.code}: {label} in {select.get('name')} @ {url}")
                page.wait_for_timeout(500)
                self._close_blank_overlay(page, result)
            started, seen = time.time(), {}

            def listed() -> bool:
                seen["lists"] = self.page_selects(page)
                seen["school"] = self._school_option(seen["lists"])
                return seen["school"] is not None

            if not pump_until(page, listed, self.LIST_WAIT_SEC * 1000, step_ms=500):
                filled = self._filled_lists(seen.get("lists"), select)
                page.wait_for_timeout(1_000)
                if filled and not listed() and self._filled_lists(seen["lists"], select) == filled:
                    # Filled, unchanged a second later, and without the school.
                    name, options = next(iter(filled.items()))
                    sample = ", ".join(str(o[1]) for o in options[1:6])
                    if self.school_search.searched_instead(page, result, seen["lists"], filled,
                                                                 f"{self.article.places.federation.code} list {name} ({len(options)} options) @ {url}"):
                        return False
                    self.article.events.event(result, "auto_institution_not_found",
                                              f"{self.article.places.federation.code} list {name} ({len(options)} options: {sample}) @ {url}")
                    result._institution_not_listed = True
                    return False
                count = max((len(s.get("options") or ()) for s in seen.get("lists") or () if s.get("i") != select.get("i")), default=0)
                if not any(e["state"] == "institution_list_not_ready" and e.get("detail") == f"{count} options @ {url}"
                           for e in result.events):
                    self.article.events.event(result, "institution_list_not_ready", f"{count} options @ {url}")
                return False
            school = seen["school"]
            if time.time() - started > 10:
                self.article.events.event(result, "wait", f"institution list: {time.time() - started:.0f} s, ended: the school's option appeared")
        select, value, label, how = school
        if select.get("value") != value:
            self._set_select(page, select, value)
        self.article.events.event(result, "institution_selected", f"{label[:80]} ({how}, {select.get('name')})")
        self._close_blank_overlay(page, result)
        try:
            submit = page.evaluate(self.school_search.LIST_SUBMIT_JS, [int(select["i"]), None])
        except Exception as exc:
            if not _is_browser_error(exc):
                raise
            submit = None
        if not submit:
            self.article.events.event(result, "institution_submit_missing", url[:200])
            return True
        if self.webpage.controls.click_control(page, page.locator("[data-paper-search-submit]").first, result,
                                               f"institution list submit: {submit}"):
            self.article.events.event(result, "institution_list_submitted", f"{submit} @ {url}")
        # Not clicked (script_click_failed): the school is chosen; the next pass submits again.
        return True

    # How long the click on a remembered entry may wait for it to be clickable (visible, enabled, steady).
    REMEMBERED_CLICK_MS = 5_000

    def _click_remembered_entry(self, page: Any, result: DownloadResult, url: str, label: str, entry: Any,
                                again: bool = False) -> bool:
        """Click the one remembered "Access through <school>" entry. False when the click did not happen: the page
        moved on by itself (OpenAthens forwards to the remembered school, 2026-11-01), nothing left to click, as
        before; or the entry is still there on the same page and the click never came (not steady within its time on
        a busy machine, 2026-12-10: the page's remembered entry was then used up unsaid). That is said, and the next
        pass tries it once more (``again``); failing again, the login's other steps take over, the user's choice."""
        self.article.events.event(result, "auto_remembered_entry", f"{label[:80]} @ {url}")
        try:
            entry.click(timeout=self.REMEMBERED_CLICK_MS, no_wait_after=True)
            return True
        except Exception as exc:
            if not _is_browser_error(exc):
                raise
            failed = type(exc).__name__
        try:
            there = str(getattr(page, "url", "") or "") == url and entry.count() > 0
        except Exception as exc:
            if not _is_browser_error(exc):
                raise
            there = False
        if there:
            self.article.events.event(result, "remembered_entry_not_clicked",
                                      f"{failed}{'; again, left to the next steps' if again else ''} @ {url}")
        return False

    def _assist_configured_institution(self, page: Any, result: DownloadResult) -> bool:
        """Pick the user's configured institution on the current page.

        Order: a remembered "Access through <school>" entry; the single best
        visible entry naming the school (lists shown after the federation is
        set, search results); the school in a dropdown; then type the school
        into an empty institution search box. Ties and partial matches between
        several entries are left to the user, typed input is never replaced,
        and Continue follows only our own selection.
        """
        names = [n for n in self.article.places.institution_names() if n]
        if not names:
            return False
        url = str(getattr(page, "url", "") or "")
        done = {(e["state"], e.get("detail", "").split(" @ ")[-1]) for e in result.events}

        def once(action: str) -> bool:
            return (f"auto_{action}", url) not in done or (action == "institution_search" and self._search_again(result))

        # 1. remembered entry on an article/access page: "Access through <school>"
        #    under any of its names ("<Chinese name>(<English name>) (...)", Elsevier ID); once more on this page
        #    when its click never came (_click_remembered_entry)
        tried = [e["state"] for e in result.events if e["state"] in ("auto_remembered_entry", "remembered_entry_not_clicked")
                 and e.get("detail", "").split(" @ ")[-1] == url]
        if tried in ([], ["auto_remembered_entry", "remembered_entry_not_clicked"]):
            entries = []
            for role in ("link", "button"):
                try:
                    for entry in page.get_by_role(role, name=re.compile(r"^\s*access through\s*\S", re.I)).all()[:10]:
                        if entry.is_visible() is True:
                            label = re.sub(r"^\s*access through\s*", "", entry.inner_text(timeout=1_000), flags=re.I)
                            entries.append((self.article.places.institution_match_score(label), label, entry))
                except Exception:
                    continue
            if not any(score >= 2 for score, _, _ in entries):
                # A widget's accessible name can differ from its visible school
                # text, or it can be a clickable div/span without a role. Use
                # the visible control text, still requiring a click affordance.
                try:
                    candidates = page.evaluate("""() => {
                        document.querySelectorAll('[data-paper-search-remembered]').forEach(e =>
                            e.removeAttribute('data-paper-search-remembered'));
                        const items = [...document.querySelectorAll('a,button,[role="button"],div,span')].filter(el => {
                            const native = el.matches('a[href],button,[role="button"]');
                            if (!native && el.closest('a,button,[role="button"]')) return false;
                            const text = (el.textContent || '').trim();
                            return text.length <= 160 && /^access through\\s*\\S/i.test(text)
                                && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden'
                                && !el.disabled && el.getAttribute('aria-disabled') !== 'true'
                                && (native || typeof el.onclick === 'function' || getComputedStyle(el).cursor === 'pointer');
                        });
                        return items.filter(el => !items.some(other => other !== el && el.contains(other)))
                            .slice(0,10).map((el,i) => {
                                el.setAttribute('data-paper-search-remembered', String(i));
                                return {i, text:(el.textContent || '').trim()};
                            });
                    }""")
                except Exception as exc:
                    if not _is_navigation_cut(exc):
                        raise
                    # The page navigated while it was read, e.g. the user chose
                    # a school (Karger's wayfinder): looked at again next pass.
                    self.article.events.event(result, "login_navigation_interrupted", "institution-entry")
                    return False
                if isinstance(candidates, list):
                    for candidate in candidates:
                        label = re.sub(r"^\s*access through\s*", "", candidate["text"], flags=re.I)
                        entries.append((self.article.places.institution_match_score(label), label,
                                        page.locator(f'[data-paper-search-remembered="{candidate["i"]}"]')))
            # A remembered entry whose link names another sign-in than the school's saved one: not clicked (Sage's
            # "Access through <the school>", idp=.../entity, sent the login straight back, Windows 2026-11-22).
            def link_of(entry: Any) -> str:
                try:
                    return str(entry.get_attribute("href", timeout=1_000) or "")
                except Exception as exc:
                    if not _is_browser_error(exc):
                        raise
                    return ""
            entries = [(1 if score >= 2 and self.article.places.names_another_sign_in(link_of(entry), self.article.places.entity_id()) else score,
                        label, entry) for score, label, entry in entries]
            top = max((score for score, _, _ in entries), default=0)
            best = [(label, entry) for score, label, entry in entries if score == top]
            if top >= 2 and len(best) == 1:
                return self._click_remembered_entry(page, result, url, *best[0], again=bool(tried))
        # 2. a visible entry carrying the school's entityID or naming it (after federation choice / search)
        if self.school_search.click_unique_institution_entry(page, result, url):
            return True
        # 3. a dropdown listing the school: _select_from_institution_lists, asked first.
        # 4. type the school into an empty institution search box (once per page);
        # never on a verification page, which the challenge wait takes first: a
        # search there found no school and ended the login (fixture, 2026-11-01).
        if not once("institution_search"):
            if self.school_search.search_again_by_another_name(page, result, url, names):
                return True
            return self.school_search.handle_institution_search_miss(page, result, url)
        if not self.webpage.kinds.is_challenge_page(page):
            if self.school_search.assist_federation_discovery(page, result):
                self.article.events.event(result, "auto_institution_search", f"{self.article.places.federation.code} @ {url}")
                return True
            for selector in self.school_search.institution_search_selectors(page):
                try:
                    box = page.locator(selector).first
                    if box.is_visible(timeout=800) is not True:
                        continue
                    if str(box.input_value(timeout=2_000) or "").strip():
                        return False  # the user is typing; never replace it
                    return self._search_in_box(page, result, url, box, selector, names)
                except Exception as exc:
                    # Kept, not dropped: this step once stalled 30 s without a trace.
                    self.article.events.event(result, "institution_search_error",
                                              f"{selector}: {type(exc).__name__}: {str(exc)[:160]} @ {url}")
                    continue
        return False
