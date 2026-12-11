"""Finding and opening the institution login's entry from the article's page (``d.login.entry_finder``): the page's
own entry (the site's rule, else the shared labels, a component the page draws, a scripted link followed to its
address), one inside the site's access menu, a hidden link to the site's institution sign-in, SeamlessAccess's button;
the adapter's own login pages, OpenAthens' entry, an institutional option beside a personal sign-in form.

Plan §5.4, layer 3 (Login): whether an address may be opened as the school's entry and SeamlessAccess's chooser through
``school_search``, the page through ``webpage``, the school and the site's rules through ``article``."""

from __future__ import annotations

import json
import re
from typing import Any
from urllib.parse import urldefrag, urljoin, urlparse

from ..batch_common import DownloadResult, _is_browser_error, open_page, pump_until
from ..webpage.kinds import PageKinds


class EntryFinder:
    """Finding and opening the institution login's entry (see the module)."""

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

    def open_adapter_login_page(self, page: Any, result: DownloadResult | None) -> bool:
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
            self.article.events.event(result, "login_page_opened", target)
        return True

    def click_sso_entry(self, page: Any, result: DownloadResult | None = None) -> bool:
        """Open the institution login from this page: its entry, one inside the
        site's access menu (``_open_entry_from_access_menu``), a hidden link to
        the site's institution sign-in (``_follow_hidden_institution_link``), or, last,
        SeamlessAccess's button (``_open_seamlessaccess_entry``): a publisher's own entry
        always comes first."""
        return (self._click_page_sso_entry(page, result) or self._open_entry_from_access_menu(page, result)
                or self._follow_hidden_institution_link(page, result) or self._open_seamlessaccess_entry(page, result))

    def _open_seamlessaccess_entry(self, page: Any, result: DownloadResult | None) -> bool:
        """SeamlessAccess's "Access through your institution", on the page or in its own /cta/ frame, pressed by
        ``SchoolSearch.open_seamlessaccess_chooser`` when no entry of the publisher's own was found: Emerald's "Sign In" menu had
        only that beside its account form, and the login ended as an entry missing before the wait that presses it
        (k-07-2023-1244, Windows 2026-12-08; review F17b). A button shown but not pressed is said
        (``seamlessaccess_entry_not_pressed``), never left to end silently as an entry missing."""
        if result is None:
            return False
        if self.school_search.open_seamlessaccess_chooser(page, result):
            self.article.events.event(result, "sso_entry_clicked", "seamlessaccess")
            return True
        shown = self.webpage.kinds.seamlessaccess_frame_sign(page)
        if not shown:
            try:
                if page.locator(self.school_search.SA_BUTTON).first.is_visible() is True:
                    shown = "SeamlessAccess button on the page"
            except Exception as exc:
                if not _is_browser_error(exc):
                    raise
        if shown and not any(e["state"] == "seamlessaccess_entry_not_pressed" for e in result.events):
            pressed = sum(e["state"] == "seamlessaccess_chooser_opened" for e in result.events)
            self.article.events.event(result, "seamlessaccess_entry_not_pressed",
                                      f"{shown}; pressed before on this paper: {pressed}; its button not shown, or naming another school "
                                      "without a change link"[:300])
        return False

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
        once per page. Only the publisher's own address that selects no IdP.

        The page's own password box is not checked (``_school_password_box``): on the publisher's host, which this step
        requires, a password box is the publisher's account form, never the school's step, since the school signs in
        on its IdP and a publisher page whose address is a sign-in page (``Places.is_auth_page``) is left out above. Emerald's
        "Sign In" menu draws its account form and, hidden, "Sign in via your Institution"; the form was taken for the
        user's login, the link left without a word, and the login ended as no school entry for the whole batch
        (Windows 2026-12-08). The school's own steps (``PageKinds.idp_user_action``) still hold it, and so do someone typing and a
        school search shown (said once per page)."""
        url = str(getattr(page, "url", "") or "")
        tried = getattr(result, "_hidden_entries", set()) if result is not None else set()
        if (result is None or url in tried or urlparse(url).scheme != "https" or not self.article.places.on_publisher_host(url)
                or self.article.places.is_auth_page(url) or self.webpage.kinds.idp_user_action(page)):
            return False
        try:
            link = page.evaluate(self._HIDDEN_INSTITUTION_LINK_JS)
        except Exception as exc:
            if not _is_browser_error(exc):
                raise
            return False
        href = str(link.get("href") or "") if isinstance(link, dict) else ""
        if not href:
            return False
        held = ("someone may be typing here" if self.webpage.controls.has_visible_editable_input(page)
                else "a school search is shown" if page.locator(
                    'input[name*="institution" i]:visible, input[placeholder*="institution" i]:visible, '
                    'input[name*="school" i]:visible, input[placeholder*="school" i]:visible').count()
                else "")
        if held:  # never while the user may be choosing or typing here
            said = getattr(result, "_hidden_entries_held", set())
            if url not in said:
                result._hidden_entries_held = said | {url}
                self.article.events.event(result, "hidden_entry_held", f"{held} | {href[:200]}")
            return False
        result._hidden_entries = tried | {url}
        if not self.school_search.manual_institution_target_allowed(href):
            self.article.events.event(result, "hidden_entry_refused", href[:200])
            return False
        open_page(page, href, timeout_ms=30_000)
        self.article.events.event(result, "sso_entry_clicked",
                                  f"hidden institution link{'' if not link.get('shown') else ' (shown)'}: "
                                  f"\"{link.get('label') or ''}\" -> {href}"[:300])
        return True

    # Controls that open a site's access menu or login panel instead of a page:
    # "GET ACCESS" and "Login / Register" on ascelibrary.org (2026-11-02), "Access
    # options", "Sign in". A link to a login page is not one of them. An access
    # menu comes first: an Atypon site's "Register / Sign In", earlier on the page than its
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

    # In an opened access menu only: its "Check Access" when the panel around it says the access is an
    # institution's. APA PsycNET's "Get Access" panel: "You may have access to this content with your personal
    # login credentials or through your institutional subscription. CHECK ACCESS", which opens its sign-in page
    # with the institutions' list (select#entityID); no entry was found there (2026-11-24). Elsewhere "Check
    # Access" is an offer (access_rules.OFFER_LABEL).
    _MENU_CHECK_ACCESS_JS = r"""() => {
        const shown = el => el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';
        document.querySelectorAll('[data-paper-search-menu-entry]').forEach(e => e.removeAttribute('data-paper-search-menu-entry'));
        const controls = [...document.querySelectorAll('a, button, [role="button"]')];
        for (const [index, el] of controls.entries()) {
            const label = (el.innerText || el.getAttribute('aria-label') || '').replace(/\s+/g, ' ').trim();
            if (!shown(el) || !/^check access$/i.test(label)) continue;
            for (let panel = el.parentElement, n = 0; panel && panel !== document.body && n < 6; panel = panel.parentElement, n++) {
                const text = (panel.innerText || '').replace(/\s+/g, ' ');
                if (text.length > 1500) break;
                if (/\binstitution(?:al)?\b/i.test(text)) {
                    const href = el.tagName === 'A' && el.href && !/^javascript:/i.test(el.href) ? el.href : '';
                    el.setAttribute('data-paper-search-menu-entry', '');
                    return {label: label.slice(0, 120), href, index};
                }
            }
        }
        return null;
    }"""

    # The entry _INSTITUTION_ENTRY_JS or _MENU_CHECK_ACCESS_JS found, marked (each call clears the last marks).
    _MENU_ENTRY_MARK = "data-paper-search-menu-entry"

    def _open_entry_from_access_menu(self, page: Any, result: DownloadResult | None) -> bool:
        """Open the site's access menu once per page and take the institution entry
        inside it: the adapter's own rule, else ``_INSTITUTION_ENTRY_JS``. An
        address is opened only when it is the publisher's own and selects no IdP."""
        url = str(getattr(page, "url", "") or "")
        tried = getattr(result, "_access_menus", set()) if result is not None else set()
        # The menu opened on this page, its entry gone before it was clicked: looked for again, the menu not toggled.
        again = result is not None and url in tried and getattr(result, "_menu_entry_again", "") == url
        if (result is None or (url in tried and not again) or not self.article.places.on_publisher_host(url) or self.article.places.is_auth_page(url)
                or self.webpage.kinds.is_human_login_page(page) or self.webpage.controls.has_visible_editable_input(page)):
            return False
        try:
            if again:
                result._menu_entry_again = ""
            else:
                label = page.evaluate(self._ACCESS_MENU_JS)
                if not label:
                    return False
                result._access_menus = tried | {url}  # opened once: a second click would close it
                self.article.events.event(result, "access_menu_opened", str(label)[:120])
            entry = None
            if pump_until(page, lambda: bool(page.evaluate(PageKinds.INSTITUTION_ENTRY_JS)
                                             or page.evaluate(self._MENU_CHECK_ACCESS_JS)), 2_500):
                if self.adapter.open_institution_entry(page, result, self.for_adapters):
                    return True
                entry = page.evaluate(PageKinds.INSTITUTION_ENTRY_JS) or page.evaluate(self._MENU_CHECK_ACCESS_JS)
            if not isinstance(entry, dict):
                return False
            href = str(entry.get("href") or "")
            if href and not self.school_search.manual_institution_target_allowed(href):
                self.article.events.event(result, "access_menu_entry_refused", href[:200])
                return False
            if href:
                open_page(page, href, timeout_ms=30_000)
            else:
                # The entry as the script marked it, not the control at its index among the page's controls: the
                # page drew others before it while a click waited (Windows 2026-12-08: the
                # script's click went to "Macroeconomics" and the page to /business-ed/macroeconomics).
                wanted = str(entry.get("label") or "")
                if not self.webpage.controls.click_control(page, page.locator(f"[{self._MENU_ENTRY_MARK}]").first, result,
                                                           f"access-menu entry: {wanted}"[:120], expect=wanted):
                    if str(getattr(page, "url", "") or "") == url:
                        result._menu_entry_again = url
                    return False  # nothing was clicked (script_click_failed, click_target_gone)
        except Exception as exc:
            if not _is_browser_error(exc):
                raise
            self.article.events.event(result, "access_menu_error", f"{type(exc).__name__}: {str(exc)[:160]}")
            return False
        self.article.events.event(result, "sso_entry_clicked", f"access-menu: {entry.get('label') or href}"[:200])
        return True

    def _click_page_sso_entry(self, page: Any, result: DownloadResult | None = None) -> bool:
        own = self.adapter.own_institution_entry(page, result)
        if own is not None:
            return own
        if self.open_adapter_login_page(page, result):
            return True
        if self.webpage.kinds.is_human_login_page(page):
            return False
        parsed = urlparse(str(getattr(page, "url", "") or ""))
        host = (parsed.hostname or "").lower()
        opened = self.adapter.open_institution_entry(page, result, self.for_adapters)
        if opened is not None:
            return opened
        if host == "openathens.net" or host.endswith(".openathens.net"):
            # The federation page is already an SSO step. Generic OpenAthens
            # text/ancestor matching can click its logo or account sign-in.
            return False
        if self.article.places.federation is not None:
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
                    clicked = self.webpage.controls.click_control(page, control, result, f"institution entry: {selector}")
                except Exception:
                    control.click(timeout=10_000, no_wait_after=True, force=True)
                    clicked = True
                if not clicked:
                    continue  # nothing was clicked (script_click_failed)
                if result is not None:
                    self.article.events.event(result, "sso_entry_clicked", json.dumps(detail, ensure_ascii=False))
                return True
            except Exception:
                continue
        if self.adapter.click_institution_control(page, result):
            return True
        markers = [marker.lower() for marker in self.article.settings.profile.sso_text_markers]
        try:
            clicked = page.evaluate(self._PAGE_ENTRY_JS, markers)
            if clicked:
                if result is not None:
                    self.article.events.event(result, "sso_entry_clicked", json.dumps(clicked, ensure_ascii=False))
                return True
        except Exception as exc:
            if result is not None:
                self.article.events.event(result, "sso_entry_error", f"{type(exc).__name__}: {exc}")
            return False
        return False

    # The page's institution entry by its words, its address or "ssostart", clicked in the page: the page's
    # own controls first, then its components' (open shadow roots, custom elements named as links or buttons:
    # one site draws "Log in through your library" as one, 2026-12-08). Entry words added 2026-12-08: a library's,
    # "institutional credentials" (Project Euclid), "Single Sign-On (SSO)".
    _PAGE_ENTRY_JS = """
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
                    'change institution',
                    'log in through your library',
                    'log in through your school or library',
                    'institutional credentials',
                    'continue with single sign-on',
                    'single sign-on (sso)',
                    'continue with sso'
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
                  // Only when the page's own controls gave no entry: controls drawn as the page's
                  // components, outside its document tree (links and buttons in open shadow roots, and
                  // custom elements named as links or buttons, whose words are their own).
                  const components = [];
                  const walk = (root) => {
                    for (const el of root.querySelectorAll('*')) {
                      if (/-(?:link|button)$/i.test(el.tagName)) components.push(el);
                      if (el.shadowRoot) {
                        components.push(...el.shadowRoot.querySelectorAll(clickableSelector));
                        walk(el.shadowRoot);
                      }
                    }
                  };
                  walk(document);
                  for (const el of components.filter(visible)) {
                    if (!matches(el)) continue;
                    const inner = el.shadowRoot && el.shadowRoot.querySelector('a[href],button,[role="button"]');
                    const detail = detailOf(el);
                    (inner || el).click();
                    return {...detail, component: true};
                  }
                  return null;
                }
                """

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
        # 2026-12-08: a library's sign-in (drawn as a page component on some sites), "institutional credentials",
        # and an SSO button on the publisher's own sign-in page that leads to its school list.
        "log in through your library", "log in through your school or library",
        "sign in with your institutional credentials", "continue with single sign-on (sso)",
        "continue with single sign-on", "continue with sso",
        # Emerald's "Sign In" menu (2026-12-08).
        "sign in via your institution", "sign in via institution",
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
            if href and not self.school_search.manual_institution_target_allowed(urljoin(str(page.url), href)):
                continue
            before = str(getattr(page, "url", "") or "")
            if not self.webpage.controls.click_control(page, control, result, f"institution entry: {label.strip()[:80]}"):
                continue  # nothing was clicked (script_click_failed)
            if result is not None:
                self.article.events.event(result, "sso_entry_clicked", "generic-institution-chooser")
            if scripted:
                self._follow_scripted_entry(page, result, before, urljoin(before, scripted))
            elif self._entry_address(before, href):
                # A link whose click did not take the page anywhere (a closed menu's link: an Atypon site's
                # "INSTITUTIONAL LOGIN", the click timed out and the script's click went nowhere, 2026-12-08).
                self._follow_scripted_entry(page, result, before, urljoin(before, href))
            return True
        return self._click_component_entry(page, result)

    @staticmethod
    def _entry_address(page_url: str, href: str) -> bool:
        """``href`` names another page (not this page's own anchor or a script)."""
        href = (href or "").strip()
        if not href or href.startswith("#") or href.lower().startswith("javascript:"):
            return False
        return urldefrag(urljoin(page_url, href))[0] != urldefrag(page_url)[0]

    # An institution entry drawn as a page component, its whole label one of ``labels``: a custom element named as a
    # link or button, or a link or button in an open shadow root. ``click``: clicked (the link or button inside it).
    _COMPONENT_ENTRY_JS = r"""({labels, click}) => {
        const shown = el => { const r = el.getBoundingClientRect(), s = getComputedStyle(el);
            return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none'; };
        const found = [];
        const walk = root => { for (const el of root.querySelectorAll('*')) {
            if (/-(?:link|button)$/i.test(el.tagName)) found.push(el);
            if (el.shadowRoot) { found.push(...el.shadowRoot.querySelectorAll('a, button, [role="button"]')); walk(el.shadowRoot); } } };
        walk(document);
        for (const el of found) {
            if (!shown(el)) continue;
            const label = (el.innerText || el.textContent || el.getAttribute('aria-label') || '').replace(/\s+/g, ' ').trim().toLowerCase();
            if (!labels.includes(label)) continue;
            const inner = el.shadowRoot && el.shadowRoot.querySelector('a[href], button, [role="button"]');
            const target = inner || el;
            const href = target.getAttribute('href') || el.getAttribute('href') || '';
            if (click) target.click();
            return {label, href};
        }
        return null;
    }"""

    def _click_component_entry(self, page: Any, result: DownloadResult | None) -> bool:
        """The institution entry drawn as a page component (``_COMPONENT_ENTRY_JS``), when the page's own links and
        buttons have none: one site's "Log in through your library" (2026-12-08). Its address is checked as any entry's."""
        labels = sorted(self._INSTITUTION_ENTRY_LABELS)
        try:
            found = page.evaluate(self._COMPONENT_ENTRY_JS, {"labels": labels, "click": False})
            if not isinstance(found, dict):
                return False
            href = str(found.get("href") or "")
            if href and not self.school_search.manual_institution_target_allowed(urljoin(str(page.url), href)):
                return False
            if not isinstance(page.evaluate(self._COMPONENT_ENTRY_JS, {"labels": labels, "click": True}), dict):
                return False
        except Exception as exc:
            if not _is_browser_error(exc):
                raise
            return False
        if result is not None:
            self.article.events.event(result, "sso_entry_clicked", f"page component: {str(found.get('label'))[:80]}")
        return True

    # How long a clicked entry whose address only the site's script follows may leave the page on its own.
    SCRIPTED_ENTRY_WAIT_MS = 5_000

    def _follow_scripted_entry(self, page: Any, result: DownloadResult | None, before: str, target: str) -> None:
        """The entry's own address opened when its click left the page where it was:
        ASCO's "INSTITUTIONAL LOGIN" (``data-href="/action/ssostart"``) answered a
        click that timed out, then the script's click, only now and then; the other
        times the login wait ran its minute on the article page (2026-11-25). So too
        a link's ``href`` (an Atypon site, 2026-12-08). Only an address the chooser may
        open (``SchoolSearch.manual_institution_target_allowed``)."""
        pump_until(page, lambda: str(getattr(page, "url", "") or "") != before, self.SCRIPTED_ENTRY_WAIT_MS)
        if str(getattr(page, "url", "") or "") != before or not self.school_search.manual_institution_target_allowed(target):
            return
        open_page(page, target, timeout_ms=30_000)
        if result is not None:
            self.article.events.event(result, "sso_entry_opened", f"the entry's own address: {urlparse(target).path[:80]}")

    def follow_federated_login_option(self, page: Any, result: DownloadResult) -> bool:
        """The publisher's login page offers an institutional option next to the
        personal form (Wolters Kluwer's "OpenAthens | Institutional")."""
        return bool(self.adapter.follow_federated_login(page, result))

    def click_openathens_entry(self, page: Any, result: DownloadResult) -> bool:
        # A federation's school does not sign in through OpenAthens, unless that
        # is its route (the federation layer's ``openathens_entries``).
        if self.article.places.federation is not None and not self.article.places.federation.openathens_entries:
            return False
        current_url = str(getattr(page, "url", "") or "")
        lower_url = current_url.lower()
        parsed = urlparse(current_url)
        host = (parsed.netloc or "").lower()
        if self.adapter.is_institution_chooser(current_url):
            # Keep the publisher's own chooser. OpenAthens is a separate
            # account route, not a required step before selection.
            return False
        if host.endswith("openathens.net") or self.article.places.is_idp_host(host):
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
                self.article.events.event(result, "openathens_entry", json.dumps(clicked, ensure_ascii=False))
                return True
        except Exception:
            return False
        return False
