"""What kind of page this is (``d.webpage.kinds``): a verification page or a publisher's block page (and the words
it blocks with), and where a login stands: an institution chooser, the school's sign-in with its own controls or a
confirmation, the publisher's account sign-in alone, a browser error page, the login's landing page.

Part of the web page (plan §5.4, layer 1): it only reads the page (through ``controls`` where the page's text or
title is wanted), never waits and never asks the user. A site's own verification box counts too, by its adapter's
``own_verification_shown_js`` (CNKI's Tencent box, adapters/cnki/__init__.py)."""

from __future__ import annotations

import re
from typing import Any
from urllib.parse import urlparse

from ... import federations
from ...browser.challenge import detection as challenges
from ...browser.challenge.local import interaction as challenge_interaction
from ..batch_common import (DownloadResult, PublisherAccessBlocked, PublisherContentError, PublisherPlatformUnsupported,
                            PublisherServerError, _IP_BLOCK_STATUS_CODES, _is_browser_error, _is_navigation_cut)


# The bare body a publisher's front proxy serves when the server behind it did
# not answer: Envoy, nginx and similar. Nothing else is on such a page.
# A publisher's own page for a blocked address: "Your IP has been blocked.", "Your IP
# 69.63.193.18 has been blocked." (Science, 2026-11-16), "your IP address … has been blocked".
# Taylor & Francis (2026-11-25), a page titled "Error" for the article, its PDF and its institution entry alike:
# "The IP address of 203.0.113.7 has not been recognised to access this page. Please contact … quoting the IP address".
# Not recognised, the driver took its sign-in button for the school's login and waited on the user each paper,
# then wrote 没权限. A web firewall's page in Chinese, under that line as the title (Sage's sage.cnpereading.com, HTTP
# 592, 2026-11-25: "您的访问请求可能对网站造成安全威胁，请求已被阻断"): taken for an article page without a login entry,
# each paper written 待适配.
_IP_BLOCKED = re.compile(r"\byour ip(?: address)?(?: [0-9a-f.:]+)? (?:has been|is) blocked\b"
                         r"|\bthe ip address (?:of )?[0-9a-f.:]+ has not been recogni[sz]ed to access\b"
                         r"|访问请求可能对网站造成安全威胁"
                         # A throttle, any site's words for it (Optica, 2026-11-26: "This IP address is subject to a
                         # downloading timeout based on heavy usage. Please try again in a few minutes."): by the address,
                         r"|\b(?:this|your) ip(?: address)?(?: [0-9a-f.:]+)? (?:has been |is |was )?(?:temporarily )?"
                         r"(?:subject to|limited|throttled|rate[- ]limited|restricted|suspended|banned)\b"
                         # or by the use, with the time to come back,
                         r"|\b(?:heavy|excessive|unusually high|unusual)\s+(?:usage|use|downloading|downloads|requests|traffic"
                         r"|activity)\b[^.!?]{0,100}[.!?]?\s*(?:please\s+)?(?:try again|come back|retry)\s+(?:later|in\b|after\b)"
                         r"|(?:访问|请求|下载)(?:过于|太|过度)频繁", re.I)


_GATEWAY_ERROR_MARKERS = (
    "upstream connect error or disconnect/reset before headers",
    "502 bad gateway", "503 service unavailable", "503 service temporarily unavailable",
    "504 gateway time-out", "504 gateway timeout",
)
# A front server's page in other words (Google's front end before PLOS, 2026-12-10: "502 Server Error", "Error: Server
# Error / The server encountered a temporary error and could not complete your request. Please try again in 30
# seconds.", 379 bytes): the document's own status, 5xx, or a title saying one, on a page of a few lines.
_SERVER_ERROR_STATE_JS = """() => {
  const entry = performance.getEntriesByType('navigation')[0];
  return {status: (entry && entry.responseStatus) || 0, title: document.title || ''};
}"""
_SERVER_ERROR_TITLE = re.compile(r"^\s*(?:error\s*:?\s*)?5\d\d\b|\b(?:bad gateway|service (?:temporarily )?unavailable"
                                 r"|gateway time-?out|internal server error|server error)\b", re.I)
# A site's own page for a fault, in place of the page asked for, by its address or its title on a page of a few
# paragraphs (Windows, 2026-12-11): a page titled "Error" at /Error?500 and at the article's own address, read for the
# files and the full text (没有附录, 文章页没有正文); "Client Request Error" at /user/error/ATN-20 ("Cookies required
# for authentication weren't found", 657 characters) after three windows opened the site at once (原因不明 · 没取到
# PDF; the article opened a minute later). A path segment named error, or a title that is an error's name and nothing
# more (before the site's name after "|" or " - "). A block or a limit under such a title is the block's.
_ERROR_PAGE_PATH = re.compile(r"/errors?(?:\.\w+)?(?:/|$)", re.I)
_ERROR_PAGE_TITLE = re.compile(r"(?:(?:client|server|request|application|internal|unexpected|system)\s+){0,2}error"
                               r"(?:\s*[:#-]?\s*\d{3})?", re.I)
_ERROR_PAGE_TEXT = 2000
# A page saying the article, or the site, is not there (audit of the Windows runs 12-07–12-11: two journals' "404 Not
# Found", Zenodo's "Tombstone … Gone, the record you are trying to access was removed from Zenodo", a university's
# "This application has been taken down as a precaution"; each said 待适配 · 网站暂未适配 for no school entry on it).
_GONE_WORDS = re.compile(r"\b404\b[^.]{0,20}\bnot found\b|\bnot found\b[^.]{0,20}\b404\b|\btombstone\b"
                         r"|\b(?:record|article|page|item|paper)\b[^.]{0,40}\b(?:was|has been) (?:removed|withdrawn|taken down)\b"
                         r"|\bthis application (?:is temporarily unavailable|has been taken down)\b", re.I)  # not "the tumour has been removed"

# Pages that look like a verification and are none, ruled out before any wait on one (the Windows runs of 12-07 to
# 12-10, some 240 verifications: the user, 2026-12-10, none of these asks the user):
# - a site's limit on requests (BMJ behind Cloudflare, "Attention Required | Cloudflare": "We have received a high number
#   of requests from this session … this page will reload automatically in 30 seconds"), and Cloudflare's 1xxx error box
#   in a site's own error page (ScienceDirect for the society journals, "There was a problem providing the content you
#   requested", CPE00002, "::CLOUDFLARE_ERROR_1000S_BOX::"): blocked for now, the publisher's papers paused and tried later;
_SITE_LIMITED = re.compile(r"\bwe have received a high number of requests from this\b|::cloudflare_error_1000s_box::")
# - Cloudflare's page for the site's server failing ("bmj.com | 504: Gateway time-out", "Error code 504 … cloudflare.com"),
#   longer than a front proxy's bare one: the site's error, tried again later;
_CLOUDFLARE_SERVER_ERROR = re.compile(r"error code 5\d\d\b")  # "time-outError code 504": its spans run together
# - Cloudflare's check passed and the site not answering yet ("Verification successful. Waiting for karger.com to
#   respond", in the page's shown text: every such page holds the words, hidden, until its check passes): waited on.
_VERIFICATION_PASSED = re.compile(r"\bverification successful\.?\s*waiting for \S+ to respond\b")


class PageKinds:
    """What kind of page this is (see the module)."""

    def __init__(self, article: Any, webpage: Any) -> None:
        self.article = article
        self.webpage = webpage

    @property
    def adapter(self) -> Any:
        """The current article's adapter (the one Places asks the downloader for)."""
        return self.article.places.adapter

    # SeamlessAccess's newer button sits in a frame of its own, with its "change" link (#dsbutton).
    SA_CTA_FRAME = "https://service.seamlessaccess.org/cta"

    _CHOOSER_URL_MARKERS = ("shibboleth.htm", "/action/ssostart", "wayfinder.openathens.net",
                            "/wayf", "/discovery", "/ds/", "institution-search")

    def page_has_institution_chooser(self, page: Any) -> bool:
        """True while the page asks the user to pick or type an institution.

        A long dropdown, an institution/organisation search field, a password
        field, or a known chooser URL means the user may still be choosing.
        A plain site-search box does not count. Errors count as "choosing": a missed
        Continue is harmless, a wrong one submits somebody else's school.
        """
        try:
            url = str(getattr(page, "url", "") or "").lower()
            if (any(marker in url for marker in self._CHOOSER_URL_MARKERS)
                    or any(domain in url for domain in federations.service_domains())):
                return True
            return bool(page.evaluate('''() => {
                const visible = (el) => !el.disabled && el.checkVisibility();
                const about = /institution|organi[sz]ation|university|school|federation|idp|机构|学校|单位|组织|联盟/i;
                const label = (el) => [el.getAttribute('placeholder'), el.getAttribute('name'), el.id,
                    el.getAttribute('aria-label'), el.getAttribute('title'),
                    el.labels && [...el.labels].map(l => l.innerText).join(' ')].join(' ');
                return [...document.querySelectorAll('select,input')].filter(visible).some(el => {
                    if (el.tagName === 'SELECT') return el.options.length >= 5 || about.test(label(el));
                    const type = (el.getAttribute('type') || 'text').toLowerCase();
                    if (type === 'password') return true;  // a login form is never submitted for the user
                    return ['text', 'search'].includes(type) && !el.readOnly && about.test(label(el));
                });
            }'''))
        except Exception:
            return True

    def at_login_landing(self, url: str, result: DownloadResult) -> bool:
        """The publisher's own page its login ends on (``is_login_landing``), after
        this paper chose the school."""
        return (self.adapter.is_login_landing(url)
                and any(e.get("state") in self.SCHOOL_CHOSEN for e in result.events))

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

    def idp_confirmation(self, page: Any) -> str:
        """What the school's IdP asks the user to agree to, if anything: Shibboleth's
        attribute release or terms of use, or a Duo second factor."""
        if not self.article.places.is_idp_host(urlparse(str(getattr(page, "url", "") or "")).netloc):
            return ""
        try:
            kind = page.evaluate(self._IDP_CONFIRMATION_JS)
        except Exception as exc:
            if not _is_browser_error(exc):
                raise
            return ""
        if kind:
            return str(kind)
        text = self.webpage.controls.body_text(page, 2_000)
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

    def on_browser_error_page(self, page: Any) -> bool:
        """The browser's own error page after a navigation to the school's login
        server failed (``Places.follow_login_route``): nobody can sign in there."""
        return bool(self.article.paper.route.school_unreachable) and str(getattr(page, "url", "") or "").startswith(
            "chrome-error://")

    # The institution entry, by its words or its address: never a personal login,
    # a registration or a purchase, never a control of a form with a password field.
    INSTITUTION_ENTRY_JS = r"""() => {
        const shown = el => el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';
        const WORDS = /\b(?:institutional (?:login|log in|sign in|access|users|credentials)|access through your (?:institution|organi[sz]ation)|(?:log|sign) ?in (?:via|through|with) (?:an |your )?institution|log in through your (?:school or )?library|continue with (?:single sign-on|sso)|shibboleth|openathens)\b|^institution(?:al)?$/i;
        const PATHS = /\/action\/ssostart|\/wayf|shibboleth|\/sso\/|openathens/i;
        const NOT = /personal|individual|register|purchase|\bbuy\b|subscribe|member/i;
        document.querySelectorAll('[data-paper-search-menu-entry]').forEach(e => e.removeAttribute('data-paper-search-menu-entry'));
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
            el.setAttribute('data-paper-search-menu-entry', '');
            return {label: label.slice(0, 120), href, index};
        }
        return null;
    }"""

    # The page's signs of a way to some school's login, for every engine step that would
    # follow one (``EntryFinder.click_sso_entry``, ``ChooseSchool.select_institution``, the wait's own steps).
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
        // The page's components: links and buttons in open shadow roots, custom elements named as links or buttons.
        const components = [];
        const walk = root => { for (const el of root.querySelectorAll('*')) {
            if (/-(?:link|button)$/i.test(el.tagName)) components.push(el);
            if (el.shadowRoot) { components.push(...el.shadowRoot.querySelectorAll('a[href], button, [role="button"], [role="link"]')); walk(el.shadowRoot); } } };
        walk(document);
        for (const el of components) {
            if (signs.length >= 6) break;
            if (!shown(el) || el.closest(ELSEWHERE)) continue;
            const label = text(el).slice(0, 160);
            const lower = label.toLowerCase();
            if ((label.length <= 120 && WORDS.test(label)) || extra.some(m => lower.includes(m)))
                add(`component "${label.slice(0, 60)}"`);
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

    def route_probe(self, page: Any) -> dict | None:
        """``_SCHOOL_ROUTE_JS`` on the page: ``signs`` (the ways to a school's login it
        shows, the adapter's own entry controls included), ``password``, ``credential``,
        ``social``, ``ready`` (the document has loaded). None when the page could not be
        read: then nothing is concluded."""
        try:
            found = page.evaluate(self._SCHOOL_ROUTE_JS, [str(m).lower() for m in self.article.settings.profile.sso_text_markers])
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
        if not probe["signs"]:
            sign = self.seamlessaccess_frame_sign(page)
            if sign:
                probe["signs"].append(sign)
        return probe

    # SeamlessAccess's button drawn in a frame of its own (thiss-cta), which the page script cannot see into.
    _SA_FRAME_BOX = "#seamlessAccessLogin iframe, .widget-SeamlessAccess iframe, .seamless-access-button iframe"

    def seamlessaccess_frame_sign(self, page: Any) -> str:
        """SeamlessAccess's "Access through your institution" button in its own frame: the page has its /cta/
        frame, or a shown frame in a SeamlessAccess box. Emerald's "Sign In" menu had only that beside its own
        account form, which was taken for the publisher's account sign-in alone and the site for one without a
        school login (k-07-2023-1244, Windows 2026-12-08). The button is pressed by SchoolSearch.open_seamlessaccess_chooser.
        "" without; nothing concluded from a page that cannot be read."""
        frames = getattr(page, "frames", None)
        if isinstance(frames, (list, tuple)):
            cta = next((str(getattr(frame, "url", "") or "") for frame in frames
                        if str(getattr(frame, "url", "") or "").startswith(self.SA_CTA_FRAME)), "")
            if cta:
                return f"SeamlessAccess button frame {cta[:80]}"
        try:
            if page.locator(self._SA_FRAME_BOX).first.is_visible() is True:
                return "SeamlessAccess button frame (in its box)"
        except Exception as exc:
            if not _is_browser_error(exc):
                raise
        return ""

    def personal_sign_in_only(self, page: Any, result: DownloadResult | None) -> str:
        """The publisher's own account sign-in and nothing for a school (evidence, else ""): on
        the publisher's site (its account host too, auth.<publisher>), before this paper chose
        a school or reached the school's side; a password field, or on a sign-in address an
        e-mail or user name field or an ORCID-style sign-in; no sign of a school route; nobody
        typing. A form the user fills stays theirs."""
        url = str(getattr(page, "url", "") or "")
        parsed = urlparse(url)
        if (parsed.scheme not in ("http", "https") or not self.article.places.on_landing_site(url)
                or self.article.places.is_idp_host(parsed.netloc) or self.article.places.on_school_login_page(url)
                or self.article.places.is_federation_chooser(url) or self.article.places.school_login_done()
                or (result is not None and any(e.get("state") in self.SCHOOL_CHOSEN for e in result.events))):
            return ""
        auth = self.article.places.is_auth_page(url)
        if not auth:
            try:
                boxes = page.locator(self.CREDENTIAL_BOX).count()
            except Exception as exc:
                if not _is_browser_error(exc):
                    raise
                return ""
            if not (isinstance(boxes, int) and boxes > 0):
                return ""
        probe = self.route_probe(page)
        if probe is None or probe["signs"]:
            return ""
        if not (probe["password"] or (auth and (probe["credential"] or probe["social"]))):
            return ""
        if self.webpage.controls.has_visible_editable_input(page):
            return ""
        what = ", ".join(key for key in ("password", "credential", "social") if probe[key])
        return f"{url[:200]} | the publisher's own account sign-in ({what}); no school login entry on it"

    def users_login_step(self, page: Any) -> bool:
        """Require a current credential/consent control, not just an IdP URL. Never the
        publisher's own account sign-in (``LoginEndings.ended_on_personal_sign_in``)."""
        url = str(getattr(page, "url", "") or "")
        held = getattr(self.article.paper.item_result, "_personal_page", None)
        if held and held[0] == url:
            return False
        if url and url == getattr(self.article.paper.item_result, "_handed_to_user", ""):
            return True  # left to the user by the school's sign-in (a slider it could not pass)
        if self.is_human_login_page(page):
            return True
        return (not self.article.places.is_idp_host(urlparse(url).netloc) and self.article.places.is_auth_page(url)
                and (not self.article.settings.institution_query or bool(self.article.paper.manual_school)))

    def idp_user_action(self, page: Any) -> bool:
        url = str(getattr(page, "url", "") or "")
        if self.article.places.on_school_login_page(url):
            # The school's own page on a shared service: choosing how to sign in
            # there is the user's step too (a school's OpenAthens page offering
            # staff and guest sign-in, no field, 2026-11-11).
            return True
        if not self.article.places.is_idp_host(urlparse(url).netloc):
            return False
        if self.idp_confirmation(page):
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
        ``PageControls.has_visible_editable_input`` does, and the next pass reads the new page."""
        self.article.events.event(self.article.paper.item_result, "page_read_interrupted",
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

    def login_wait_page(self, page: Any) -> str:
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
        if self._school_password_box(page, url) or self.idp_user_action(page):
            return "school_login"
        if self.article.places.is_idp_host(urlparse(url).netloc):
            return "authentication_redirect"
        if self.article.places.is_auth_page(url):
            return "institution_chooser" if self.article.settings.institution_query else "school_choice"
        return "publisher" if self.article.places.on_landing_site(url) else "other"

    def is_human_login_page(self, page: Any) -> bool:
        url = str(getattr(page, "url", "") or "")
        return self._school_password_box(page, url) or self.idp_user_action(page)

    CREDENTIAL_BOX = 'input[type="password"]:visible, input[autocomplete="one-time-code"]:visible'

    def _school_password_box(self, page: Any, url: str) -> bool:
        """A password or one-time-code field that is not a personal account's box on the
        publisher's site; on the school's side also one in a frame of its page (a
        school's login form shown in a frame, its page's own copy hidden: 2026-11-13)."""
        try:
            if page.locator(self.CREDENTIAL_BOX).count() and not self._personal_login_box(page, url):
                return True
            frames = page.frames if isinstance(getattr(page, "frames", None), list) else []
            return (len(frames) > 1 and self.article.places.is_idp_host(urlparse(url).netloc)
                    and any(frame.locator(self.CREDENTIAL_BOX).count() for frame in frames[1:]))
        except Exception as exc:
            if not _is_navigation_cut(exc):
                raise
            return self._read_cut_as_users_step("password box", exc)

    def _personal_login_box(self, page: Any, url: str) -> bool:
        """A publisher account form can be on an article, login page or SSO host.

        An untouched form next to a separate institutional entry is not the
        school's credentials step, nor one on the publisher's own sign-in page
        with no school login entry at all (``PageKinds.personal_sign_in_only``). Preserve a
        known IdP and any form the user is already filling; return only field
        presence/activity, never values.
        """
        # The school's name the school search typed is not someone typing: an Atypon site's chooser has a "Shared
        # user login" form beside its institution search, and once the school's name was typed there the form was
        # taken for the school's login, the page for the user's step, and no school list or federation was looked at
        # (Windows 2026-12-08; another site's chooser, without such a form, ended at once).
        if self.article.places.is_idp_host(urlparse(url).netloc) or self.webpage.controls.has_visible_editable_input(page, ours=True):
            return False
        return ((self.article.places.on_publisher_host(url) and self.article.identity.is_success_article_url(url) and not self.article.places.is_auth_page(url))
                or isinstance(page.evaluate(self.INSTITUTION_ENTRY_JS), dict)
                or bool(self.personal_sign_in_only(page, self.article.paper.item_result)))

    def gateway_error_text(self, page: Any) -> str:
        """The text of a front proxy's bare error page (the publisher's server did not answer in time, or failed): its
        words (``_GATEWAY_ERROR_MARKERS``), else the document's 5xx status or a title saying one, on a page of a few
        lines; or the site's own error page, by its address or its title (``_ERROR_PAGE_PATH``, ``_ERROR_PAGE_TITLE``),
        on a page of a few paragraphs, unless it is a block or a limit. Empty for any other page."""
        text = self.webpage.controls.body_text(page, limit=_ERROR_PAGE_TEXT + 1)
        if self._server_error_words(text[:400]):
            return text[:400]
        if len(text) > _ERROR_PAGE_TEXT:
            return ""
        try:
            state = page.evaluate(_SERVER_ERROR_STATE_JS)
        except Exception as exc:
            if not _is_browser_error(exc):
                raise
            return ""
        if not isinstance(state, dict):
            return ""
        status, title, said = int(state.get("status") or 0), " ".join(str(state.get("title") or "").split()), " ".join(text.split())
        if len(text) <= 300 and (500 <= status <= 599 or _SERVER_ERROR_TITLE.search(title)):
            return " | ".join(part for part in (f"HTTP {status}" if status else "", title, said) if part)
        path = urlparse(str(getattr(page, "url", "") or "")).path
        if ((_ERROR_PAGE_PATH.search(path) or _ERROR_PAGE_TITLE.fullmatch(re.split(r"\s+[|\u2013\u2014-]\s+", title)[0]))
                and status != 429 and not self.ip_blocked_words(text) and not _SITE_LIMITED.search(said.lower())):
            return " | ".join(part for part in (f"HTTP {status}" if status >= 400 else "", title, path, said[:160]) if part)
        return ""

    def article_gone_text(self, page: Any) -> str:
        """The site's page saying the article or the site is not there, on a page of a few paragraphs: the document's
        status 404 or 410, or its words (``_GONE_WORDS``). Its status, title, address and first words; "" for any other
        page. Not for a PDF's address, whose 404 is no page of the article's (``gateway_error_text`` leaves 404 alone)."""
        text = self.webpage.controls.body_text(page, limit=_ERROR_PAGE_TEXT + 1)
        if len(text) > _ERROR_PAGE_TEXT:
            return ""
        try:
            state = page.evaluate(_SERVER_ERROR_STATE_JS)
        except Exception as exc:
            if not _is_browser_error(exc):
                raise
            return ""
        state = state if isinstance(state, dict) else {}
        status, title = int(state.get("status") or 0), " ".join(str(state.get("title") or "").split())
        if status not in (404, 410) and not _GONE_WORDS.search(f"{title} {text}"):
            return ""
        return " | ".join(part for part in (f"HTTP {status}" if status >= 400 else "", title,
                                            str(getattr(page, "url", "") or "")[:160], " ".join(text.split())[:160]) if part)

    @staticmethod
    def _server_error_words(text: str) -> bool:
        lowered = text.lower()
        return (("cloudflare" in lowered and bool(_CLOUDFLARE_SERVER_ERROR.search(lowered)))
                or (len(text) <= 300 and any(marker in lowered for marker in _GATEWAY_ERROR_MARKERS)))

    def server_error_words(self, page: Any) -> str:
        """``gateway_error_text`` by the page's own words only (a front proxy's, Cloudflare's error page), not by its
        status: a verification served with a 5xx status stays a verification."""
        text = self.webpage.controls.body_text(page, limit=400)
        return text if self._server_error_words(text) else ""

    def raise_on_publisher_content_error(self, page: Any) -> None:
        self.raise_on_publisher_access_blocked(page)
        platform = self.adapter.unsupported_platform(page)
        if platform:
            raise PublisherPlatformUnsupported(platform)
        if self.adapter.content_error(page):
            raise PublisherContentError(self.webpage.controls.title(page)[:160] or "publisher_content_error")

    def publisher_access_blocked(self, page: Any) -> bool:
        title = self.webpage.controls.title(page).lower()
        text = " ".join(self.webpage.controls.body_text(page, 4000).lower().split())
        if "cloudflare" in title and "sorry, you have been blocked" in text and "you are unable to access" in text:
            return True
        return bool(_SITE_LIMITED.search(text))  # a limit on requests, Cloudflare's error box: no verification

    def verification_passed(self, page: Any) -> bool:
        """Cloudflare's check passed and the site has not answered yet (``_VERIFICATION_PASSED``): a page to wait on,
        nothing for anyone to do."""
        return bool(_VERIFICATION_PASSED.search(self.webpage.controls.body_text(page, 1500).lower()))

    def raise_on_not_a_verification(self, page: Any, *, site_slow: bool = False) -> None:
        """A page that looks like a verification and is none: blocked or limited (``PublisherAccessBlocked``,
        ``publisher_access_blocked``), or the site's server failing (``PublisherServerError``,
        ``publisher_temporarily_unavailable``). ``site_slow``: the wait ends on a verification passed whose site has not
        answered (``VerificationWaits._automatic_challenge_step``), the site's fault for now, tried again later."""
        self.raise_on_publisher_access_blocked(page)
        error = self.server_error_words(page)
        if error:
            raise PublisherServerError(" ".join(error.split())[:160])
        if site_slow and self.verification_passed(page):
            raise PublisherServerError("verification passed; the site did not respond")

    def site_limit_text(self, page: Any) -> str:
        """The site's limit on requests, or its block of this address, in place of the page asked for: the site's words
        for it (``ip_blocked_words``: "429 Too Many Requests" among them), else the document's own status 429 (PLOS,
        2026-12-10: a page titled "429" read for the supplementary files, which counted none, 没有附录); "" for any
        other page."""
        text = self.webpage.controls.body_text(page, 4000)
        words = self.ip_blocked_words(text)
        if words:
            return words
        try:
            state = page.evaluate(_SERVER_ERROR_STATE_JS)
        except Exception as exc:
            if not _is_browser_error(exc):
                raise
            return ""
        if isinstance(state, dict) and int(state.get("status") or 0) == 429:
            return " | ".join(part for part in ("HTTP 429", str(state.get("title") or ""), text[:160]) if part)
        return ""

    @staticmethod
    def ip_blocked_words(text: str) -> str:
        """The publisher's own words that it blocks or throttles this address, under its usual
        title (Science, 2026-11-16: "Your IP 69.63.193.18 has been blocked."; Optica, 2026-11-26:
        "This IP address is subject to a downloading timeout based on heavy usage. Please try
        again in a few minutes."): no login opens it, and the site's other addresses answer the
        same; "" for any other page. Read from the page's text: the article page's, which the
        access check reads anyway (``PageAccess.access_snapshot``), and the page a PDF attempt ended on."""
        # Its start, and its end: Taylor & Francis writes it after the site's whole header, Optica before its footer.
        text = str(text or "")
        window = " ".join((text if len(text) <= 6000 else text[:4000] + "\n" + text[-2000:]).split())  # a short page once
        found = _IP_BLOCKED.search(window)
        if found:
            return window[max(0, found.start() - 60):found.end() + 80]
        # A bare 429 page ("Too Many Requests"), not an article that names the status.
        return window[:200] if len(window) <= 1500 and "too many requests" in window.lower() else ""

    @classmethod
    def ip_blocked_text(cls, text: str) -> bool:
        return bool(cls.ip_blocked_words(text))

    def raise_on_publisher_access_blocked(self, page: Any) -> None:
        if self.publisher_access_blocked(page):
            raise PublisherAccessBlocked(self.block_evidence(page))

    def block_evidence(self, page: Any) -> str:
        """What a page blocking or limiting this address showed, for the record (BMJ, Windows 2026-12-11: two papers
        ended as blocked in 0.6 s, no address, status or words said): its status, title, address and first words."""
        try:
            state = page.evaluate(_SERVER_ERROR_STATE_JS)
        except Exception as exc:
            if not _is_browser_error(exc):
                raise
            state = None
        status = int(state.get("status") or 0) if isinstance(state, dict) else 0
        parts = (f"HTTP {status}" if status else "", self.webpage.controls.title(page)[:80],
                 str(getattr(page, "url", "") or "")[:160], self.webpage.controls.body_text(page, 160))
        return " | ".join(part for part in parts if part)

    # Events after which this paper has chosen the configured school itself.
    SCHOOL_CHOSEN = frozenset({"institution_selected", "auto_institution_entry"})

    @staticmethod
    def is_explicit_block_page(body: str | bytes | None, markers: tuple[str, ...] = ()) -> bool:
        """Only an unmistakable block page ends the route without asking the user:
        "IP address ... blocked", or the site's own words (``markers``, its
        adapter's ``block_page_markers``)."""
        if not body:
            return False
        if isinstance(body, bytes):
            body = body[:8192].decode("utf-8", errors="ignore")
        text = body[:65536].lower()
        return any(marker in text for marker in markers) or ("ip address" in text and "block" in text)

    _CHALLENGE_BODY_MARKERS = (
        "just a moment", "verify you are human", "checking your browser", "are you a robot",
        "please confirm you are a human", "attention required", "cf-chl", "cf_chl_opt",
        "challenge-platform", "challenges.cloudflare.com", "turnstile", "captcha",
        "人机验证", "安全验证", "请完成验证",
    )

    def is_ip_block_response(self, status_code: int | None, body_or_text: str | bytes | None) -> bool:
        """Return True if this response looks like a publisher IP block.

        Detects two independent signals so a block is caught whichever path it
        surfaces on:
        - HTTP status 403 (ACS serves its block page with 403) or 429
        - Body text of a block page, e.g. "IP Address Blocked", "your IP
          address has been blocked", or the site's own words (the adapter's
          ``block_page_markers``: ACS's contact mailbox)

        A human-verification page (Cloudflare/Turnstile/captcha) is NOT a
        block even when served with 403/429: the user can complete it in the
        visible window, so the caller must wait for the challenge instead of
        ending the route. ``body_or_text`` may be bytes or str; only a prefix
        is inspected.
        """
        text = ""
        if body_or_text:
            if isinstance(body_or_text, bytes):
                try:
                    text = body_or_text[:8192].decode("utf-8", errors="ignore")
                except Exception:
                    text = ""
            else:
                text = body_or_text[:8192]
        text = text.lower()
        if text and any(marker in text for marker in self._CHALLENGE_BODY_MARKERS):
            return False
        if status_code is not None and status_code in _IP_BLOCK_STATUS_CODES:
            return True
        if not text:
            return False
        if any(marker in text for marker in self.adapter.block_page_markers):
            return True
        # "ip address" near "blocked" covers "IP Address Blocked" and
        # "your IP address has been blocked automatically".
        if "ip address" in text and "block" in text:
            return True
        # The site's words for a blocked or throttled address in the page's visible text, which may
        # come after a long header (Optica's, 2026-11-26: 41 KB into its 200 answer to the PDF address).
        return self.ip_blocked_text(self.webpage.controls.visible_text_excerpt(body_or_text, 20_000))

    def challenge_continues(self, page: Any) -> bool:
        # Only after a recognized challenge: the outer page can change title
        # before its second, user-operated prompt is gone.
        return (challenges.continues_manual_challenge(self.webpage.controls.title(page))
                or challenge_interaction.has_visible_recaptcha(page))

    def challenge_shell(self, page: Any) -> bool:
        """Read only URL/title while a verification interstitial is active."""
        try:
            url = str(getattr(page, "url", "") or "")
        except Exception:
            url = ""
        return challenges.looks_like_challenge(url, self.webpage.controls.title(page))

    def is_challenge_page(self, page: Any) -> bool:
        """Apply engine block precedence before the independent recogniser.

        Read lazily: an interstitial or crawl-prevention URL needs no body read;
        an explicit publisher block must never turn into a verification wait.
        A site's own verification box the recogniser does not know shows by its adapter's script.
        """
        script = self.adapter.own_verification_shown_js
        if script:
            try:
                if page.evaluate(script) is True:
                    return True
            except Exception as exc:
                if not _is_browser_error(exc):
                    raise
        if self.challenge_shell(page):
            return True
        if self.publisher_access_blocked(page):
            return False
        if challenges.is_challenge_path(str(getattr(page, "url", "") or "")):
            return True
        if self.server_error_words(page):
            return False  # Cloudflare's page for a failing server names a Ray ID as its checks do
        title = self.webpage.controls.title(page)
        return (challenges.has_challenge_text(title, self.webpage.controls.body_text(page, 1_200))
                or (challenges.continues_manual_challenge(title)
                    and challenge_interaction.is_image_verification(page))
                or self.verification_widget_page(page))

    def verification_widget_page(self, page: Any) -> bool:
        """Another provider's verification widget makes up the page (reCAPTCHA, hCaptcha,
        sliders; ``challenge_interaction.verification_widget``). Not on the school's own
        sign-in, where a captcha is part of the login the user does."""
        host = (urlparse(str(getattr(page, "url", "") or "")).hostname or "").lower()
        return not self.article.places.is_idp_host(host) and bool(challenge_interaction.verification_widget(page))
