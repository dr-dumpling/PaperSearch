"""Finding the user's school in an institution search (``d.login.school_search``): the boxes it may be typed into,
its name typed (again by another of its names while the results show nothing or other schools), the entries read, the
school's own entry clicked and the chooser's "continue" after it; SeamlessAccess's and OpenAthens' choosers and the
federation's own discovery page; whether an address may be opened as the school's entry.

Plan §5.4, layer 3 (Login), its lowest part: the page through ``webpage``, the school and the site's rules through
``article``."""

from __future__ import annotations

import re
import time
from typing import Any
from urllib.parse import parse_qs, unquote, urlencode, urljoin, urlparse

from ..batch_common import DownloadResult, _is_browser_error, open_page, pump_until, settle
from ..webpage.kinds import PageKinds

# Institution search input selectors, tried in order on WAYF pages
_INSTITUTION_SEARCH_SELECTORS: list[str] = [
    "#searchInstitution", "#bdd-email", 'input[name="institution"]',
    "#institution-search", 'input[placeholder*="institution"]',
    'input[placeholder*="University"]',
]


class SchoolSearch:
    """Finding the user's school in an institution search (see the module)."""

    def __init__(self, article: Any, webpage: Any) -> None:
        self.article = article
        self.webpage = webpage

    @property
    def adapter(self) -> Any:
        """The current article's adapter (the one Places asks the downloader for)."""
        return self.article.places.adapter

    # The chooser's own submit: the nearest control around what was chosen,
    # the first after it. A custom UI can hide both its school list and native
    # submit; a unique nearby native Select/Continue still belongs to it.
    # What was chosen is a list (its index among document.querySelectorAll('select')) or
    # an entry (a selector), whose form's controls only, or with no form none of
    # another form's; ``controls`` names the controls that count (null: any button
    # or link-button). Never a control of the page outside the chooser, such as the
    # header's search (review 2026-11-02).
    LIST_SUBMIT_JS = r"""([anchor, controls]) => {
        const s = typeof anchor === 'number' ? document.querySelectorAll('select')[anchor] : document.querySelector(anchor);
        if (!s) return null;
        const own = s.form || s.closest('form');
        const shown = el => el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden' && !el.disabled;
        const text = el => (el.innerText || el.value || el.textContent || el.getAttribute('aria-label') || el.getAttribute('title') || '')
            .replace(/\s+/g, ' ').trim();
        const CONTROL = controls || ('button, input[type="submit"], input[type="button"], input[type="image"], '
            + 'a[href^="javascript" i], a[role="button"], [role="button"], a.button, a.btn');
        const NOT = /cancel|back|reset|clear|register|personal|sign ?up|help|close|remember|forgot|subscribe|purchase|\bbuy\b/i;
        const NATIVE_ACTION = /^(?:select|continue|go|next|sign\s*in|log\s*in|选择|继续|登录)$|access.*institut/i;
        for (let box = s.parentElement, n = 0; box && n < 6; box = box.parentElement, n++) {
            const candidates = [...box.querySelectorAll(CONTROL)].filter(c => !s.contains(c) && !c.disabled && text(c).length <= 60
                && !NOT.test(text(c)) && (('form' in c ? c.form : c.closest('form')) === own));
            const found = candidates.filter(shown);
            const native = typeof anchor === 'number' && !shown(s) && own
                ? candidates.filter(c => c.type === 'submit' && c.form === own && !shown(c) && NATIVE_ACTION.test(text(c))) : [];
            if (!found.length && native.length !== 1) continue;
            const pick = native.length === 1 ? native[0]
                : (found.find(c => s.compareDocumentPosition(c) & Node.DOCUMENT_POSITION_FOLLOWING) || found[found.length - 1]);
            document.querySelectorAll('[data-paper-search-submit]').forEach(e => e.removeAttribute('data-paper-search-submit'));
            pick.setAttribute('data-paper-search-submit', '');
            return text(pick).slice(0, 80) || pick.tagName;
        }
        return null;
    }"""

    def searched_instead(self, page: Any, result: DownloadResult, lists: Any, lacking: dict, detail: str) -> bool:
        """A school list without the school, hidden, on a page showing an institution search
        box: the list settles nothing, the box is searched instead (True, with the event
        ``institution_list_lacks_school``). JAMA's hidden CARSI list named 7 schools while its
        search box found the school it lacked (2026-11-17)."""
        hidden = [s for s in lists or () if str(s.get("name")) in lacking]
        if not hidden or any(s.get("shown") for s in hidden):
            return False
        if not self.webpage.controls.any_visible(page, self.institution_search_selectors(page)):
            return False
        self.article.events.event(result, "institution_list_lacks_school", f"hidden; the search box is used: {detail}")
        return True

    _ENTRY_SELECTOR = "li, a, button, [role=option], [role=button]"

    # An entry's own identifiers: its link, its onclick (JAMA's search entries name their entityID
    # only there, 2026-11-17) and data attributes, and the hidden fields and data attributes of the
    # elements around it that hold no other entry (Elsevier keeps each result's entityID in a hidden
    # field, 2026-10-31).
    ENTRIES_JS = """(sel) => {
                const all = [...document.querySelectorAll(sel)];
                const visible = el => el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';
                const cands = all.filter(visible);
                const inner = cands.filter(el => !cands.some(o => o !== el && el.contains(o)));
                const ids = el => {
                    const out = [el.href || el.getAttribute('href') || '', el.getAttribute('onclick') || ''];
                    for (let row = el, up = 0; row && up < 4; up++) {
                        for (const a of row.attributes || []) if (a.name.startsWith('data-')) out.push(a.value);
                        for (const h of row.querySelectorAll('input[type=hidden]')) out.push(h.value || '');
                        const parent = row.parentElement;
                        if (!parent || inner.some(o => o !== el && parent.contains(o))) break;
                        row = parent;
                    }
                    return out.filter(Boolean).join(' ').slice(0, 4000);
                };
                return inner.map(el => ({i: all.indexOf(el), t: (el.innerText || el.textContent || '').replace(/\\s+/g, ' ').trim(),
                                         h: el.href || el.getAttribute('href') || '', ids: ids(el)}))
                    .filter(it => it.t && it.t.length <= 160);
            }"""

    def _users_own_search(self, page: Any) -> bool:
        """A shown institution search box holding text the program did not type: the user is choosing."""
        queries = {" ".join(q.split()).lower() for q in self.article.places.search_queries(list(self.article.places.institution_names()))}
        for selector in self._INSTITUTION_INPUTS:  # the institution boxes only, the page not read for them
            try:
                boxes = page.locator(selector).all()
                if not isinstance(boxes, list):
                    continue
                for box in boxes[:4]:
                    if box.is_visible(timeout=300) is not True:
                        continue
                    value = " ".join(str(box.input_value(timeout=800) or "").split()).lower()
                    if value and value not in queries:
                        return True
            except Exception as exc:
                if not _is_browser_error(exc):
                    raise
        return False

    # Words a unit of the school itself may add to its name (its library, campus,
    # hospital): such an entry may be the school's, so the search settles nothing.
    # A campus by its own name too ("<school> - Campus <name>", 2026-11-13).
    _OWN_UNIT = re.compile(r"^(?:graduate school|school of|faculty of|department of|institute of|cent(?:er|re) for|campus)\b"
                           r"|^(?:(?:the|main|central|university|univ|library|libraries|campus|branch|hospital|"
                           r"medical|medicine|dentistry|nursing|pharmacy|law|business|graduate|department|"
                           r"health|engineering|center|centre|faculty|school|college|of|and)\b\s*)+$")

    # A search's own word that it found nothing (Elsevier's "Can't find your
    # institution?" is always there and does not count).
    _NO_RESULTS = re.compile(r"\bno (?:results?|matches|matching (?:institutions?|organi[sz]ations?)|"
                             r"(?:institutions?|organi[sz]ations?) (?:were )?found)\b|\b0 results\b|"
                             r"没有找到|无结果|未找到|找不到(?:相关|匹配)", re.I)

    # How long the results must stay the same before they settle the school's absence.
    SEARCH_SETTLED_SEC = 4

    # Entries enough to be a search's results, not a page's own links.
    UNRELATED_RESULTS = 3

    def _search_lists_no_school(self, page: Any, result: DownloadResult, url: str, scored: list) -> bool:
        """The school's name was searched on this page, the results are shown and
        have not changed for ``SEARCH_SETTLED_SEC``, and none is the school: other
        schools whose names contain its own ("<school> of Advanced Science",
        Elsevier 2026-11-11), or the search saying it found none. Then the publisher has no entry for the school: the login ends at
        once (``_institution_not_listed``), not at the end of the wait."""
        def searched_here(event: dict) -> bool:
            # A record keeps 500 characters: a long address (Elsevier ID's) is cut short in it.
            where = str(event.get("detail", "")).split(" @ ", 1)[-1]
            return event["state"] == "auto_institution_search" and self._same_address(where, url)

        searches = [index for index, e in enumerate(result.events) if searched_here(e)]
        if not searches:
            return False  # nothing searched here: a page's other lists say nothing
        if any(e["state"] == "institution_selected" for e in result.events[searches[-1]:]):
            # Its entry was chosen after that search: the list has the school, and the
            # page is on its way to the school's login (Science sent its login page back,
            # the second choice was still leaving it, 2026-11-15).
            return False
        others = sorted({str(it.get("t") or "")[:80] for score, it in scored if score == 1})
        # A unit of the school (its library, campus, a faculty) may be its way in,
        # unless its publisher marks it as signing in no one (IP, VPN, email).
        may_sign_in = [str(it.get("t") or "") for score, it in scored if score == 1
                       and self.adapter.institution_entry_signs_in(unquote(str(it.get("ids") or ""))) is not False]
        residues = [self.article.places.name_residue(o) for o in may_sign_in]
        if any(r is not None and self._OWN_UNIT.match(r) for r in residues):
            return False  # perhaps the school's own library or campus: left to the user
        settled = self.SEARCH_SETTLED_SEC
        if others:
            evidence = f"{len(others)} other entries: " + "; ".join(others[:3])
        else:
            try:
                said = self._NO_RESULTS.search(self.webpage.controls.body_text(page, 4_000) or "")
            except Exception as exc:
                if not _is_browser_error(exc):
                    raise
                return False
            baseline = getattr(result, "_search_baseline", None)
            before = baseline[1] if isinstance(baseline, tuple) and self._same_address(baseline[0], url) else set()
            # Only what the search added: the page's own links listed before it are no results
            # (2026-11-13: "About Elsevier", "Cookie settings" ended four searches still loading).
            unrelated = sorted({str(it.get("t") or "")[:60] for score, it in scored if score == 0
                                and str(it.get("t") or "").strip() and str(it.get("t") or "")[:60] not in before})
            if said:
                evidence = f'"{said.group(0)}"'
            elif len(unrelated) >= self.UNRELATED_RESULTS and not self._search_list_closed(page, result, url):
                # A fuzzy search listing only schools of other names, none carrying
                # the school's entityID (2026-11-13: "University of <town>" for one
                # school, 20 of them): longer, a slow search may still be replacing them.
                evidence, settled = f"{len(unrelated)} unrelated entries: " + "; ".join(unrelated[:3]), 2 * settled
            else:
                return False  # results not shown yet: looked at again next pass
        now = time.time()
        seen = getattr(result, "_search_miss", None)
        if not seen or not self._same_address(seen[0], url) or seen[1] != evidence:
            result._search_miss = (url, evidence, now)
            return False
        if now - seen[2] < settled:
            return False
        # The publisher may list the school by another of its names (2026-11-13: a
        # Swedish name found twenty other schools; the school is listed in English).
        if self.search_again_by_another_name(page, result, url, list(self.article.places.institution_names()), settled=True):
            return False
        self.article.events.event(result, "auto_institution_not_found",
                                  f"{self.article.settings.institution_query} (search: {evidence[:160]}) @ {url}")
        result._institution_not_listed = True
        return True

    # How long a search by one of the school's names may show nothing before the next is typed.
    SEARCH_RETRY_SEC = 6

    # Every name searched: this long with nothing shown, the search gave no answer (a slow one answers within it).
    SEARCH_NOTHING_SEC = 30

    # The attribute marking the institution search box the school was typed into.
    SEARCH_BOX_MARK = "data-paper-search-box"

    @staticmethod
    def _same_address(recorded: str, url: str) -> bool:
        """``url`` is the page at ``recorded`` (a record may cut a long address
        short), percent-encoding aside: a chooser rewrote its own address without
        it once the school was typed (2026-11-14)."""
        recorded, url = unquote(str(recorded or "")), unquote(str(url or ""))
        return len(recorded) > 10 and url.startswith(recorded)

    def _searched_here(self, result: DownloadResult, url: str) -> bool:
        """The school's name was typed into a search on the page at ``url``."""
        return any(e.get("state") == "auto_institution_search"
                   and self._same_address(str(e.get("detail", "")).split(" @ ", 1)[-1], url) for e in result.events)

    def search_again_by_another_name(self, page: Any, result: DownloadResult, url: str, names: list[str],
                                      settled: bool = False) -> bool:
        """The search by one of the school's names has shown nothing for
        ``SEARCH_RETRY_SEC`` (its list closed, or no entry beyond the page's own),
        or ``settled`` results without the school (``_search_lists_no_school``):
        the box is cleared and the next name typed, once each (2026-11-13: a school
        listed by its French name, searched by its English one, found nothing).
        A box holding anything but our own query is the user's and stays."""
        box_at = getattr(result, "_search_box", None)
        if (not isinstance(box_at, tuple) or not self._same_address(box_at[0], url)
                or (not settled and time.time() - float(getattr(result, "_search_typed_at", 0) or 0)
                    < self.SEARCH_RETRY_SEC)):
            return False
        tried = []
        for event in result.events:
            query, _, where = str(event.get("detail", "")).partition(" @ ")
            if event["state"] == "auto_institution_search" and self._same_address(where, url):
                tried.append(query)
        left = [q for q in self.article.places.search_queries(names) if q not in tried]
        baseline = getattr(result, "_search_baseline", None)
        before = baseline[1] if isinstance(baseline, tuple) and self._same_address(baseline[0], url) else set()
        if not left:
            # Every name searched, and nothing listed since the last was typed (no entry the search added, or the
            # box's own list empty, its list said closed or not): the search may still be answering. Sage's
            # (wintest43 #91) was said not listed 10 s after the name, and named the school in the next paper's
            # denial. Nothing by SEARCH_NOTHING_SEC is no answer, not the school's absence (user, 2026-12-11): the
            # login ends as not reached (``institution_search_empty``). The publisher's own answer, an explicit
            # "no results" or a settled list of other schools, says the school is not listed
            # (``_search_lists_no_school``). Never once the school's entry was shown and chosen here: it is listed
            # (Science for a school tested, 2026-11-19).
            chosen = any(e["state"] == "auto_institution_entry"
                         and self._same_address(str(e.get("detail", "")).partition(" @ ")[2], url) for e in result.events)
            if (not settled and not chosen and not getattr(result, "_institution_not_listed", False)
                    and not any(e["state"] == "institution_search_empty" for e in result.events)
                    and time.time() - float(getattr(result, "_search_typed_at", 0) or 0) >= self.SEARCH_NOTHING_SEC
                    and (self._search_list_empty(page, result, url) or not self.entry_texts(page) - before)):
                if self._retype_lost_search(page, result, url, tried[-1]):
                    return True
                self.article.events.event(result, "institution_search_empty",
                                          f"机构搜索 {self.SEARCH_NOTHING_SEC} 秒内没有任何结果"
                                          f"（{', '.join(tried)[:120]} @ {url.split('?', 1)[0][:160]}）")
            return False
        if (not settled and not self._search_list_closed(page, result, url) and not self._search_list_empty(page, result, url)
                and self.entry_texts(page) - before):
            return False  # results shown: they decide
        box = page.locator(box_at[1]).first
        try:
            marked = page.locator(f"[{self.SEARCH_BOX_MARK}]").first
            if marked.is_visible(timeout=500) is True:
                box = marked  # the box typed in, whatever it shows now
            value = str(box.input_value(timeout=2_000) or "").strip()
            # Our query, or, once the page has answered it, an empty box (Atypon's empties
            # itself showing "no result", Science 2026-11-17); anything else is the user's.
            if value not in tried and not (settled and not value):
                if settled:
                    self.article.events.event(result, "institution_search_retry_skipped", f"box holds {value[:60]!r} @ {url[:200]}")
                return False
            self.clear_before_typing(page, result)
            box.fill("")
            box.press_sequentially(left[0], delay=40)
        except Exception as exc:
            if not _is_browser_error(exc):
                raise
            if settled:
                # Why the next name was not searched, for the record (Science, 2026-11-17).
                self.article.events.event(result, "institution_search_retry_skipped",
                                          f"{box_at[1]}: {type(exc).__name__}: {str(exc)[:120]} @ {url[:200]}")
            return False
        result._search_typed_at = time.time()
        result._search_miss = None
        self.article.events.event(result, "auto_institution_search", f"{left[0]} @ {url}")
        return True

    def clear_before_typing(self, page: Any, result: DownloadResult | None) -> None:
        """Before the school's name is typed into a page, wherever: a cookie banner over it answered first
        (``PageControls.dismiss_cookie_banners``). One keeping the focus takes the keys typed behind it (Springer Nature's
        chooser, 2026-11-22: the box stayed empty and the school was said not listed); the school's and the
        federations' own pages stay as they are."""
        if self.webpage.controls.dismiss_cookie_banners(page, result):
            settle(page, 1_000)

    def _retype_lost_search(self, page: Any, result: DownloadResult, url: str, query: str) -> bool:
        """Before the school is said not listed: the box typed in is empty, nothing chosen or
        answered there, so the keys went elsewhere (a cookie banner over Springer Nature's chooser
        took them, 2026-11-22). Any banner answered, the name is typed again, once per page. True
        when typed; a box holding anything is left as it is."""
        box_at = getattr(result, "_search_box", None)
        if (not query or not isinstance(box_at, tuple)
                or any(e["state"] == "institution_search_lost"
                       and self._same_address(str(e.get("detail", "")).partition(" @ ")[2], url) for e in result.events)):
            return False
        try:
            box = page.locator(f"[{self.SEARCH_BOX_MARK}]").first
            if box.is_visible(timeout=500) is not True:
                box = page.locator(box_at[1]).first
            if box.is_visible(timeout=500) is not True or str(box.input_value(timeout=2_000) or "").strip():
                return False
            self.clear_before_typing(page, result)
            box.fill("")
            box.press_sequentially(query, delay=40)
        except Exception as exc:
            if not _is_browser_error(exc):
                raise
            return False
        result._search_typed_at = time.time()
        self.article.events.event(result, "institution_search_lost", f"{query} @ {url}")
        return True

    def _search_list_closed(self, page: Any, result: DownloadResult, url: str) -> bool:
        """The search box typed in says its list is closed (``aria-expanded="false"``):
        no results are shown, whatever else the page lists (2026-11-13: a search
        showing nothing, its page's links taken for results)."""
        box = getattr(result, "_search_box", None)
        if not isinstance(box, tuple) or not self._same_address(box[0], url):
            return False
        try:
            return page.evaluate("""(selector) => {
                const el = document.querySelector(selector);
                return !!el && el.getAttribute('aria-expanded') === 'false';
            }""", box[1]) is True
        except Exception as exc:
            if not _is_browser_error(exc):
                raise
            return True  # not readable now: nothing concluded from it

    def _search_list_empty(self, page: Any, result: DownloadResult, url: str) -> bool:
        """The search box typed in names its own list of suggestions (``aria-controls`` or ``aria-owns``, as a combobox
        does) and that list shows none: no results, whatever else appeared on the page meanwhile. Sage's institution
        search (Windows 2026-11-24): its list open and empty, the school not listed; the page's other controls drawn
        after the name was typed (its first visit, past a verification) were taken for results and the login waited
        its whole page wait, 原因不明; the next visit said 没权限 in 10 s. False when the box names no list."""
        box = getattr(result, "_search_box", None)
        if not isinstance(box, tuple) or not self._same_address(box[0], url):
            return False
        try:
            return page.evaluate("""(selector) => {
                const el = document.querySelector(selector);
                const id = el && (el.getAttribute('aria-controls') || el.getAttribute('aria-owns'));
                const list = id && document.getElementById(id.trim().split(' ')[0]);
                if (!list) return false;
                const shown = (o) => o.getClientRects().length > 0 && (o.textContent || '').trim();
                return ![...list.querySelectorAll('[role=option], li, a, button')].some(shown) && !(list.textContent || '').trim();
            }""", box[1]) is True
        except Exception as exc:
            if not _is_browser_error(exc):
                raise
            return False

    # The site's own line naming the institution it serves the reader for ("brought to
    # you by <school>" in Science's header, 2026-11-15) is no entry of a list.
    _SESSION_BANNER = re.compile(r"\s*(?:brought to you by|access (?:provided|funded) by)", re.I)

    def _listed_entries(self, page: Any) -> Any:
        """The entries a page lists now (``SchoolSearch.ENTRIES_JS``), the site's session banner aside."""
        items = page.evaluate(self.ENTRIES_JS, self._ENTRY_SELECTOR)
        if not isinstance(items, list):
            return items
        return [it for it in items if not (isinstance(it, dict) and self._SESSION_BANNER.match(str(it.get("t") or "")))]

    def entry_texts(self, page: Any) -> set[str]:
        """The entries a page lists now, by their text (``SchoolSearch.ENTRIES_JS``)."""
        try:
            items = self._listed_entries(page)
        except Exception as exc:
            if not _is_browser_error(exc):
                raise
            return set()
        return {str(it.get("t") or "")[:60] for it in items if isinstance(it, dict)} if isinstance(items, list) else set()

    # How long a list must stay the same before what it lacks counts. Elsevier's search
    # showed the school's IP-only entry a second after the name was typed, its sign-in
    # entry not yet: "not listed" was said then, kept 30 minutes for the publisher, and
    # every later article skipped (2026-11-21; the same search found it on another try).
    LIST_SETTLE_SEC = 6

    def _list_settled(self, result: DownloadResult, items: list[Any]) -> bool:
        """The entries listed now unchanged for ``LIST_SETTLE_SEC`` (the first sight starts the count)."""
        listed = tuple(sorted(f"{it.get('t') or ''}\n{it.get('ids') or ''}" for it in items if isinstance(it, dict)))
        seen = getattr(result, "_list_seen", None)
        now = time.time()
        if not isinstance(seen, tuple) or seen[0] != listed:
            result._list_seen = (listed, now)
            return False
        return now - seen[1] >= self.LIST_SETTLE_SEC

    def click_unique_institution_entry(self, page: Any, result: DownloadResult, url: str) -> bool:
        """Click the single best visible entry for the configured school.

        An entry carrying the school's entityID wins (several such entries are
        the same school); otherwise the entry naming it. Only innermost
        candidates count (a list item and its link are one entry). Several entries
        with the same best name score are taken one after another, the orchestrator's
        ``institution_entry_turn`` saying which (user, 2026-11-22); only partial
        matches are left to the user; the same text with the same link (an actual
        link, not two buttons) is one school (SAMS Sigma's "Recently Chosen" above
        its full list, 2026-11-01).
        """
        try:
            items = self._listed_entries(page)
        except Exception:
            return False
        if not isinstance(items, list):
            return False
        entity_id = self.article.places.entity_id()

        scored = [(self.article.places.institution_entry_score(it, entity_id), it) for it in items if isinstance(it, dict)]
        # The school's name with another of its sign-ins than the saved one (its library's OpenAthens account beside
        # its CARSI sign-in: all Sage and JAMA list of a test school, its login page asking for a picture code; Windows
        # 2026-11-22). On such a page an entry by the school's name carrying nothing to tell its sign-in by may be that
        # one too (Sage's "Recent institution": what SeamlessAccess kept of an earlier choice of it): not clicked either.
        another = [it for score, it in scored if score == 1 and self.article.places.names_another_sign_in(str(it.get("ids") or ""), entity_id)
                   and self.article.places.institution_match_score(str(it.get("t") or "")) >= 2]
        if another:
            result._another_sign_in_at = url
        another_here = bool(another) or self._same_address(str(getattr(result, "_another_sign_in_at", "") or ""), url)
        if another_here and not any(score == 4 for score, _ in scored):
            scored = [(1 if score >= 2 and not str(it.get("ids") or "").strip() else score, it) for score, it in scored]
        if self.article.places.federation is not None:
            # An entry its publisher marks as signing in no school (Elsevier's
            # entries carry their route: IP, VPN or a work email, no entityID) is
            # not the school's sign-in, whatever its name (2026-11-11).
            without = [it for score, it in scored if score >= 2
                       and self.adapter.institution_entry_signs_in(unquote(str(it.get("ids") or ""))) is False]
            if without:
                scored = [(score, it) for score, it in scored if not any(it is w for w in without)]
            # Listed only so, the school has no route here: 没权限, another saved school tried at a batch's end.
            if (without or another_here) and not any(score >= 2 for score, _ in scored):
                if not self._list_settled(result, items):
                    return False  # the search may still be adding entries
                if getattr(result, "_institution_not_listed", False) is not True:  # once, not every pass
                    count = len(without) or max(len(another), 1)
                    kind = "without a school sign-in" if without else "with another of its sign-ins"
                    self.article.events.event(result, "auto_institution_not_found",
                                              f"{self.article.settings.institution_query} (listed only {kind}: "
                                              f"{count} entr{'y' if count == 1 else 'ies'}) @ {url}")
                result._institution_not_listed = True
                return False
        top = max([score for score, _ in scored] or [0])
        best = [it for score, it in scored if score == top]
        if top < 2 and self.article.places.federation is not None and self._search_lists_no_school(page, result, url, scored):
            return False
        same = (len(best) == 1 or top == 4
                or (len({(it.get("t"), it.get("h")) for it in best}) == 1 and best[0].get("h")))
        if top < 2 or not same:
            # The entries' names first (all of them), then what each carries.
            seen = (" | ".join(str(it.get("t") or "")[:50] for it in best[:8]) + " :: "
                    + "; ".join(unquote(str(it.get("ids") or ""))[:600] for it in best[:4]))
            if top >= 1 and not any(e["state"] == "institution_entries_ambiguous"
                                    and str(e.get("detail", "")).startswith(seen) for e in result.events):
                # Which entries were alike, and what each carries: the record to
                # tell the school's entry from the others by (Elsevier listed two
                # entries with one school's name, neither its federation's, 2026-11-11).
                self.article.events.event(result, "institution_entries_ambiguous", f"{seen} @ {url[:200]}")
            # Several entries by the school's name on OpenAthens' wayfinder (its CARSI sign-in and
            # its library's OpenAthens account, Karger and Optica, 2026-11-19): the one of its
            # configured sign-in, by its entityID, the one this browser keeps the session of.
            if top >= 2 and len(best) > 1 and self.select_openathens_wayfinder(page, result):
                return True
            if top < 2 or len(best) < 2 or self._users_own_search(page):
                return False  # the user typing a search of their own chooses (typed input is never replaced)
            # Several entries by the school's name, nothing else to tell them apart by (JAMA's search: a test school's name
            # two or three times, its CARSI sign-in and its library's proxy, Windows 2026-11-22): one after another in
            # the page's order, the next when the one before did not do (user, 2026-11-18 and 2026-11-22; the turn is
            # the orchestrator's, ``institution_entry_turn``).
            turn = int(self.article.settings.config.get("institution_entry_turn") or 0)
            result._same_name_entries = len(best)
            if turn >= len(best):
                return False
            target = best[turn]
            self.article.events.event(result, "institution_same_name_choice",
                                      f"{turn + 1}/{len(best)}: {str(target.get('t') or '')[:60]} @ {url[:200]}")
        else:
            target = best[0]
        if (top in (2, 3) and entity_id and not str(target.get("ids") or "").strip()
                and self._searched_here(result, url) and not self._list_settled(result, items)):
            # An entry by the school's name carrying nothing to tell its sign-in by, where its name was searched: taken
            # once the list has settled, the search's own entries (each with its sign-in) shown by then (Sage's "Recent
            # institution" was clicked a second before its search showed that entry's other sign-in, Windows 2026-11-22).
            return False
        before = str(getattr(page, "url", "") or "")
        try:
            # By its index, checked by its words: the page may have drawn other entries before it since it was read.
            marked = page.evaluate("""([sel, idx, text]) => {
                const el = document.querySelectorAll(sel)[idx];
                if (!el || el.getClientRects().length === 0) return false;
                if ((el.innerText || el.textContent || '').replace(/\\s+/g, ' ').trim() !== text) return false;
                document.querySelectorAll('[data-paper-search-entry]').forEach(e => e.removeAttribute('data-paper-search-entry'));
                el.setAttribute('data-paper-search-entry', ''); return true;
            }""", [self._ENTRY_SELECTOR, target["i"], str(target.get("t") or "")])
        except Exception:
            return False
        if marked is not True:
            return False
        try:
            # A real click, as the user's: the GWT rows of OpenAthens Wayfinder
            # (Wolters Kluwer OneID) ignore a script's click() (cold start, 2026-11-01).
            # Not waiting for the navigation it starts (``PageControls.left_page`` below waits): Oxford's
            # went on to the school after 3 s, the click counted as failed and the script's
            # click on the leaving page stalled 34 s (2026-11-17).
            page.locator("[data-paper-search-entry]").first.click(timeout=3_000, no_wait_after=True)
        except Exception as exc:
            if not _is_browser_error(exc):
                raise
            # Custom listboxes can commit their option on mousedown (Cambridge
            # WAYF), before blur closes the list. HTMLElement.click() alone
            # leaves the option unselected even though no error is raised.
            # This is only the already matched institution, never a challenge
            # widget, credential field or another default choice.
            # Omit MouseEventInit.view: an isolated evaluation world's window
            # can be rejected as a Window, and the selection does not need it.
            try:
                clicked = page.evaluate("""() => {
                    const el = document.querySelector('[data-paper-search-entry]');
                    if (!el || !el.getClientRects().length || el.closest('[disabled], [aria-disabled="true"]'))
                        return false;
                    const options = {bubbles:true, cancelable:true, button:0};
                    el.dispatchEvent(new MouseEvent('mousedown', {...options, buttons:1}));
                    el.dispatchEvent(new MouseEvent('mouseup', options));
                    el.click();
                    return true;
                }""")
                if clicked is not True:
                    return False
                self.article.events.event(result, "institution_entry_dispatched", "mouse sequence after native click failure")
            except Exception as again:
                if not _is_browser_error(again):
                    raise
                self.article.events.event(result, "institution_select_error", str(again).split("\n", 1)[0][:200])
                return False
        self.article.events.event(result, "auto_institution_entry", f"{target['t'][:80]} @ {url}")
        self.article.events.event(result, "institution_selected", target["t"][:80] + (" (entityID)" if top == 4 else ""))
        if top < 4:
            # Chosen by its name: what the entry carries, to tell later whether it
            # was the school's sign-in (Elsevier's entries carry their route, 2026-11-11).
            self.article.events.event(result, "institution_entry_data", unquote(str(target.get("ids") or ""))[:480])
        if not self.webpage.controls.left_page(page, before):
            # Elsevier ID's entry goes straight on to the school; its page's other
            # "Submit and continue" belongs to something else.
            self.click_optional_continue(page, result, after_selection=True)
        return True

    # The school's name may follow "for" with no space: RSNA writes
    # "for<em>Example University</em>" (2026-11-07).
    _NO_INSTITUTION_SEARCH_RESULTS = re.compile(
        r"^(?:no (?:institutions?|results?|matches) found(?:[.!]?$|\s+for)"
        r"|we couldn['’]t find any results? for)", re.I)

    _INSTITUTION_LIST_LINK = re.compile(r"^(?:select|choose) (?:your|an) institution from (?:a|the) list$", re.I)

    def handle_institution_search_miss(self, page: Any, result: DownloadResult, url: str) -> bool:
        """Use a visible negative result for our search, and try an offered list first."""
        if (not (self.article.places.on_publisher_host(url) or self.article.places.is_federation_chooser(url))
                or self.webpage.kinds.is_challenge_page(page)
                or any(e["state"] == "auto_institution_list_opened" and e.get("detail") == url for e in result.events)):
            return False
        queries = {e.get("detail", "") for e in result.events if e["state"] == "auto_institution_search"}
        try:
            notice = page.get_by_text(self._NO_INSTITUTION_SEARCH_RESULTS).filter(visible=True).first
            if notice.is_visible() is not True:
                return False  # no candidate yet does not establish an empty result
            message = notice.inner_text(timeout=800)
            named = re.split(r"\bfor", message, maxsplit=1, flags=re.I)[1:]
            ours = {q.rsplit(" @ ", 1)[0] for q in queries if q.endswith(f" @ {url}")}
            typed = [str(box.input_value(timeout=800) or "").strip()
                     for box in (page.locator(selector).first for selector in self.institution_search_selectors(page))
                     if box.is_visible() is True]
            if any(typed) and not any(value in ours for value in typed):
                return False  # the box holds another query now: the reply is not about ours
            if named:
                # The reply names the query it answers. RSNA's box, once it held the
                # name, had lost the placeholder it was found by, and the miss went
                # unseen until the page wait ran out (2026-11-08).
                if not any(self.article.places.canonical_school_name(named[0]) == self.article.places.canonical_school_name(q) for q in ours):
                    return False  # the reply names a different query
            elif not any(value in ours for value in typed):
                return False
            # The reply is about the one name typed: the school's next name is searched
            # before a list is opened or the school called missing ("The University of
            # <town>" found as "University of <town>": PNAS, Science, 2026-11-17).
            if self.search_again_by_another_name(page, result, url, list(self.article.places.institution_names()), settled=True):
                return True
            listing = page.get_by_role("link", name=self._INSTITUTION_LIST_LINK).filter(visible=True).first
            if listing.is_visible() is True:
                href = listing.get_attribute("href", timeout=800)
                if (href and self.manual_institution_target_allowed(urljoin(url, href))
                        and self.webpage.controls.click_control(page, listing, result, "open institution list")):
                    self.article.events.event(result, "auto_institution_list_opened", url)
                    return True
                if not any(e["state"] == "auto_institution_list_refused" and e.get("detail", "").endswith(url)
                           for e in result.events):
                    self.article.events.event(result, "auto_institution_list_refused", f"{str(href)[:160]} @ {url}")
                return False  # there is another route; don't call the school missing
            self.article.events.event(result, "auto_institution_not_found", f"{message[:120]} @ {url}")
            result._institution_not_listed = True
            return False
        except Exception as exc:
            if not _is_browser_error(exc):
                raise
            self.article.events.event(result, "institution_step_interrupted", type(exc).__name__)
        return False

    # SeamlessAccess's "Access through your institution" button: RSC's own class, and
    # the standard one ("ra21-button", De Gruyter's LibLynx page, 2026-11-02).
    SA_BUTTON = "button.js-sa-federated-login, button.ra21-button"

    _SA_GENERIC_LABELS = frozenset({"access through your institution", "access through your organization",
                                    "access through your organisation"})

    def open_seamlessaccess_chooser(self, page: Any, result: DownloadResult) -> bool:
        """Open the institution search behind a SeamlessAccess button; nothing is chosen here.

        The generic "Access through your institution" button is pressed. A button
        naming another remembered school is changed through its "change
        institution" link; the configured school's button is clicked by
        _assist_configured_institution. The button does nothing until the
        SeamlessAccess frame has loaded (RSC, 2026-11-01): it is pressed only
        then, and once more when the page has not moved on 10 seconds later.
        SeamlessAccess's newer button sits in its own frame (``/cta/``): looked for
        there when the page has none (AIP's institutional login, 2026-11-03); a
        button there naming the configured school is pressed as it is.
        """
        url = str(getattr(page, "url", "") or "")
        tries = sum(e["state"] == "seamlessaccess_chooser_opened" and e.get("detail") == url for e in result.events)
        if tries >= 2:
            return False
        try:
            where, change = page, ".js-sa-change-institution"
            button = page.locator(self.SA_BUTTON).first
            if button.is_visible() is not True:
                frames = page.frames if isinstance(page.frames, (list, tuple)) else []
                where = next((f for f in frames if str(getattr(f, "url", "") or "").startswith(PageKinds.SA_CTA_FRAME)), None)
                if where is None:
                    return False
                button, change = where.locator(self.SA_BUTTON).first, "#dsbutton"
                if button.is_visible() is not True:
                    return False
            label = " ".join(str(button.inner_text(timeout=1_000) or "").split()).lower()
            target = button
            if label not in self._SA_GENERIC_LABELS:
                ours = self.article.places.institution_match_score(re.sub(r"^access through\s+", "", label)) >= 2
                if tries or (ours and where is page):
                    return False
                if not ours:
                    target = where.locator(change).first
                    if target.is_visible() is not True:
                        return False
            if where is page and not any("seamlessaccess.org/ps" in str(getattr(frame, "url", "")) for frame in page.frames):
                return False
            if where is not page:  # the first mouse event into its frame, just drawn, is lost now and then
                self.webpage.controls.point_at(target)
            target.click(timeout=5_000, no_wait_after=True)
        except Exception as exc:
            if not _is_browser_error(exc):
                raise
            return False
        self.article.events.event(result, "seamlessaccess_chooser_opened", url)
        if target is button:
            self.webpage.controls.left_page(page, url, timeout_ms=10_000)
        return True

    def assist_federation_discovery(self, page: Any, result: DownloadResult) -> bool:
        """On the school's federation's own discovery page (CARSI's), type the
        configured institution and click its entry.

        Publisher federation choosers are left alone: there the only automatic
        step is selecting the federation. Nothing is submitted here; the
        user confirms in the window. Without a match the page is left as is.
        """
        federation = self.article.places.federation
        if federation is None or not federation.on_discovery_page(str(getattr(page, "url", "") or "")):
            return False
        if any(event["state"] == "institution_selected" for event in result.events):
            return False
        for selector in (*_INSTITUTION_SEARCH_SELECTORS, "input[type='search']", "input[type='text']"):
            try:
                box = page.locator(selector).first
                if not box.is_visible(timeout=1_500):
                    continue
                if (box.input_value(timeout=2_000) or "").strip():
                    return False  # the user already typed; never overwrite
                self.clear_before_typing(page, result)
                box.fill(self.article.places.typed_school_name())
                self.article.events.event(result, "institution_search", f"{federation.code}:{selector}")
                pump_until(page, lambda: self.webpage.controls.any_visible(page, self.institution_result_selectors()), 2_000)
                for result_selector in self.institution_result_selectors():
                    try:
                        option = page.locator(result_selector).first
                        if option.is_visible(timeout=1_500):
                            option.click(timeout=5_000, no_wait_after=True)
                            self.article.events.event(result, "institution_selected", result_selector)
                            return True
                    except Exception:
                        continue
                return False
            except Exception:
                continue
        return False

    def click_institution_search_result(self, page: Any, result: DownloadResult) -> bool:
        for result_selector in self.institution_result_selectors():
            try:
                page.locator(result_selector).first.click(timeout=5_000)
                self.article.events.event(result, "institution_selected", result_selector)
                self.click_optional_continue(page, result, after_selection=True)
                return True
            except Exception:
                continue
        try:
            clicked = page.evaluate(
                """
                (query) => {
                  const needle = (query || '').toLowerCase();
                  if (!needle) return null;
                  const visible = (el) => {
                    const rect = el.getBoundingClientRect();
                    const style = window.getComputedStyle(el);
                    return rect.width > 0 && rect.height > 0 && style.visibility !== 'hidden' && style.display !== 'none';
                  };
                  const textOf = (el) => [
                    el.innerText || '',
                    el.textContent || '',
                    el.getAttribute('aria-label') || '',
                    el.getAttribute('title') || ''
                  ].join(' ').replace(/\\s+/g, ' ').trim();
                  const candidates = [...document.querySelectorAll('a,button,[role="button"],[role="option"],li,div,span')]
                    .filter(visible)
                    .filter((el) => {
                      const text = textOf(el).toLowerCase();
                      return text.includes(needle) && text.length < 300;
                    });
                  const target = candidates.find((el) => textOf(el).toLowerCase().includes(needle));
                  if (!target) return null;
                  const clickable = target.closest('a,button,[role="button"],[role="option"],li') || target;
                  const detail = textOf(clickable).slice(0, 160);
                  clickable.click();
                  return detail;
                }
                """,
                self.article.settings.institution_query,
            )
            if clicked:
                self.article.events.event(result, "institution_selected", str(clicked))
                self.click_optional_continue(page, result, after_selection=True)
                return True
        except Exception:
            return False
        return False

    def institution_result_selectors(self) -> tuple[str, ...]:
        """Result locators built from the configured institution name.

        Profile ``institution_result_selectors`` are templates: ``{institution}``
        is the only school they may name. Without a configured institution there
        is nothing to click, so the user picks by hand.
        """
        names = self.article.places.institution_names()
        if not names:
            return ()
        selectors: list[str] = []
        templates = tuple(self.article.settings.profile.institution_result_selectors)
        for name in names:
            literal = name.replace("\\", "\\\\").replace("'", "\\'")
            selectors.extend((
                f"text={name}",
                f"button:has-text('{literal}')",
                f"a:has-text('{literal}')",
                f"[role='button']:has-text('{literal}')",
                f"[role='option']:has-text('{literal}')",
                f"li:has-text('{literal}')",
                f"div:has-text('{literal}')",
            ))
            selectors.extend(t.replace("{institution}", literal) for t in templates if "{institution}" in t)
        selectors.extend(t for t in templates if "{institution}" not in t)
        return tuple(dict.fromkeys(selectors))

    def select_openathens_wayfinder(self, page: Any, result: DownloadResult) -> bool:
        current_url = str(getattr(page, "url", "") or "")
        parsed = urlparse(current_url)
        host = (parsed.netloc or "").lower()
        if not host.endswith("wayfinder.openathens.net"):
            return False
        entity_id = self.article.places.entity_id()
        if not entity_id.startswith("https://"):
            return False  # no configured IdP entityID: the user picks in the wayfinder
        return_url = parse_qs(parsed.query).get("return", [""])[0]
        if not return_url.startswith("https://connect.openathens.net/"):
            return False
        sep = "&" if "?" in return_url else "?"
        direct_url = return_url + sep + urlencode(
            {
                "entityID": entity_id,
                "target": current_url,
            }
        )
        try:
            open_page(page, direct_url, timeout_ms=30_000)
            self.article.events.event(result, "institution_selected", "OpenAthens entityID: configured idp_entity_id")
            return True
        except Exception as exc:
            self.article.events.event(result, "institution_select_error", f"{type(exc).__name__}: {exc}")
            return False

    # A search box naming an institution in its placeholder or label, or in its id or
    # name (De Gruyter's LibLynx box has neither placeholder nor label, 2026-11-02), or
    # an institution search in its class (JAMA's box has nothing else, 2026-11-17).
    # Last, a box whose own label or description names an institution though its placeholder and aria-label do not
    # (``_mark_named_boxes``): only where none of the others is shown.
    _NAMED_BOX = "data-paper-search-named-box"

    _INSTITUTION_INPUTS = ("input[placeholder*='nstitution']", "input[placeholder*='rganization']",
                           "input[placeholder*='机构']", "input[aria-label*='nstitution']",
                           "input[type='search'][id*='nstitution']", "input[type='search'][name*='nstitution']",
                           "input[class*='institution-search']:not([type='hidden']):not([type='checkbox'])",
                           f"input[{_NAMED_BOX}]")

    # A text or search box whose <label>, aria-labelledby or aria-describedby text names an institution or an
    # organisation. A react-select search draws its placeholder as an element of its own, the box described by it:
    # a site's school list (#provider, aria-label "Search", "Search for Institution Name", 2026-12-08), beside the site's
    # own search box; Springer's WAYF box is labelled "Find your institution". On 7 choosers (Atypon's on four sites,
    # Wiley's, Springer's WAYF, one more site's) it named only each one's institution box, and no input of 213 saved article
    # pages of 46 sites (2026-12-08).
    _NAMED_BOX_JS = """(mark) => {
        const about = /institution|organi[sz]ation/i;
        const named = (ids) => (ids || '').split(/\\s+/).filter(Boolean).map((id) => document.getElementById(id))
            .filter(Boolean).map((el) => el.textContent || '').join(' ');
        let count = 0;
        for (const el of document.querySelectorAll('input')) {
            const type = (el.getAttribute('type') || 'text').toLowerCase();
            const labels = el.labels ? [...el.labels].map((label) => label.textContent || '').join(' ') : '';
            const said = [labels, named(el.getAttribute('aria-labelledby')), named(el.getAttribute('aria-describedby'))].join(' ');
            if (['text', 'search'].includes(type) && about.test(said)) {
                el.setAttribute(mark, '');
                count += 1;
            } else {
                el.removeAttribute(mark);
            }
        }
        return count;
    }"""

    def _mark_named_boxes(self, page: Any) -> None:
        """Marks the boxes ``_NAMED_BOX_JS`` finds, for the last of ``_INSTITUTION_INPUTS``."""
        try:
            page.evaluate(self._NAMED_BOX_JS, self._NAMED_BOX)
        except Exception as exc:
            if not _is_browser_error(exc):
                raise

    def institution_search_selectors(self, page: Any) -> tuple[str, ...]:
        """Inputs the school may be typed into. A publisher's broad selectors
        (``input[type='search']``, even ``input``) only on a page that asks for an
        institution: elsewhere they take the site's search box (jacc.org, 2026-10-31)."""
        self._mark_named_boxes(page)
        if self.article.settings.profile.institution_input_selectors and self.webpage.kinds.page_has_institution_chooser(page):
            return (*self.article.settings.profile.institution_input_selectors, *self._INSTITUTION_INPUTS)
        return self._INSTITUTION_INPUTS

    def manual_institution_target_allowed(self, href: str) -> bool:
        target = urlparse(href)
        if (target.scheme != "https" or target.username or target.password
                or not any(target.hostname == domain or (target.hostname or "").endswith("." + domain)
                           for domain in self.article.settings.profile.base_domains)):
            return False
        # Reject remembered IdPs, including selected entities in nested return URLs.
        lowered = unquote(unquote(href)).lower()
        if re.search(r"(?:[?&;]|^)(?:entityid|idp|institutionid|organizationid|homeorg|providerid)=", lowered):
            return False
        return not any(part in target.path.lower() for part in
                       ("/institutionlogin", "/idp/", "/entity/"))

    # A button named exactly "Next" (RSC's institution search: <button aria-label="Next">
    # around a <span>Next</span>, which button:text-is('Next') misses, 2026-11-01).
    _NEXT_BUTTON = "role=button[name=Next]"

    def click_optional_continue(self, page: Any, result: DownloadResult, *, after_selection: bool = False) -> None:
        """Click a Continue/Yes/consent button, but never on an institution chooser.

        ``after_selection`` is set only right after this code clicked an entry
        matching the user's configured institution; otherwise a chooser page is
        left entirely to the user (no default option is ever submitted).
        """
        if self.article.places.federation is not None and not after_selection:
            return
        if not after_selection and self.webpage.kinds.page_has_institution_chooser(page):
            if not any(e["state"] == "institution_continue_withheld" for e in result.events):
                self.article.events.event(result, "institution_continue_withheld", "institution chooser is left to the user")
            return
        selectors = (
            "button:has-text('提交并继续')",
            "button:has-text('继续')",
            "button:has-text('Submit and continue')",
            self._CONTINUE_BUTTON,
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
                    if "continue reading" in text or self._LANGUAGE_BAR.fullmatch(text):
                        continue
                    if self.webpage.controls.click_control(page, button, result, "institution continue"):
                        self.article.events.event(result, "institution_continue", selector)
                        return
            except Exception as exc:
                if after_selection:
                    # Our own selection's Continue failed: keep why (RSC's Next, 2026-11-01).
                    self.article.events.event(result, "institution_continue_error", f"{selector}: {type(exc).__name__}: {str(exc)[:300]}")
                continue
        if after_selection:
            self._click_chosen_entry_submit(page, result)

    # A site's language bar, not a step of the login: "Continue in English" on every page of one site (2026-12-08), before
    # any other "Continue" there may be.
    _LANGUAGE_BAR = re.compile(r"continue in \S+", re.I)

    _CONTINUE_BUTTON = r"button:has-text('Continue'):not(:text-matches('^\\s*continue in \\S+\\s*$', 'i'))"

    # The entry this code chose (``SchoolSearch.click_unique_institution_entry`` marks it).
    _CHOSEN_ENTRY = "[data-paper-search-entry]"

    # What the control by the searched box says when it goes on with the choice ("Go to Login", 2026-12-08), not a
    # search of its own.
    _GOES_ON = re.compile(r"^(?:continue|go|next|proceed|select|submit|sign ?in|log ?in|login)\b|\baccess\b", re.I)

    def _click_chosen_entry_submit(self, page: Any, result: DownloadResult) -> None:
        """The chooser's own submit button after this code chose the school ("Access
        through your institution", Springer Nature's WAYF): only one inside the
        chosen entry's own form or box (``SchoolSearch.LIST_SUBMIT_JS``), never the first submit
        of the page, which can be the header's search (review 2026-11-02). An entry gone
        with its list once chosen: the control in the searched box's own form or box that
        says it goes on (``_GOES_ON``), whatever its type (review 2026-12-08)."""
        try:
            submit = page.evaluate(self.LIST_SUBMIT_JS, [self._CHOSEN_ENTRY, "button[type='submit']"])
            by = "button[type='submit'] by the chosen entry"
            if not submit and not page.locator(self._CHOSEN_ENTRY).count():
                # The entry went with its list: a react-select menu closes on the choice, the school then shown in its
                # box (a site's school list, 2026-12-08). The control by the box the school's name was typed into, when it
                # says it goes on.
                submit = page.evaluate(self.LIST_SUBMIT_JS, [f"[{self.SEARCH_BOX_MARK}]", None])
                by = "the control by the searched box"
                if submit and not self._GOES_ON.search(str(submit)):
                    return
            if not submit:
                return
            page.locator("[data-paper-search-submit]").first.click(timeout=5_000, no_wait_after=True)
        except Exception as exc:
            if not _is_browser_error(exc):
                raise
            self.article.events.event(result, "institution_continue_error",
                                      f"the chosen entry's submit: {type(exc).__name__}: {(str(exc).splitlines() or [''])[0][:300]}")
            return
        self.article.events.event(result, "institution_continue", f"{by}: {submit}"[:200])
