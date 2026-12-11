"""Acting on the page and reading it plainly (``d.webpage.controls``): its text and title, whether a control is
visible or an input editable, clicking a control (by script when a plain click does not reach it), and closing
cookie banners and advertisement overlays.

Part of the web page (plan §5.4, layer 1): it reads the article's settings, paper and places and records its events;
it never waits for the user."""

from __future__ import annotations

import re
from typing import Any

from ..batch_common import DownloadResult, _is_browser_error, _is_navigation_cut, page_title


class PageControls:
    """Acting on the page and reading it plainly (see the module)."""

    def __init__(self, article: Any) -> None:
        self.article = article

    title = staticmethod(page_title)

    @staticmethod
    def body_text(page: Any, limit: int = 2_000) -> str:
        from ...browser.preview import observe_page
        observe_page(page)
        try:
            text = page.locator("body").inner_text(timeout=3_000)
        except Exception as exc:
            if not _is_browser_error(exc):
                raise
            return ""
        return re.sub(r"\s+", " ", text).strip()[:limit]

    @staticmethod
    def any_visible(page: Any, selectors: tuple[str, ...]) -> bool:
        """Whether any of ``selectors`` shows on the page now (no waiting)."""
        for selector in selectors:
            try:
                if page.locator(selector).first.is_visible() is True:
                    return True
            except Exception as exc:
                if not _is_browser_error(exc):
                    raise
        return False

    @staticmethod
    def left_page(page: Any, url: str, timeout_ms: int = 5_000) -> bool:
        """True once the page has gone on from ``url`` by itself."""
        try:
            page.wait_for_url(lambda now: now != url, timeout=timeout_ms)
            return True
        except Exception as exc:
            if _is_browser_error(exc, "TimeoutError"):
                return False
            if not _is_browser_error(exc):
                raise
            # The wait was cut off by the navigation itself (an aborted
            # navigation, a detached frame: an Atypon chooser going on to the
            # school failed the article, 2026-11-01): the page has gone on.
            return True

    def has_visible_editable_input(self, page: Any, ours: bool = False) -> bool:
        """Someone may be typing here: a visible editable field holds a value. Read
        on every pass of the login wait; a page navigating meanwhile ("Execution
        context was destroyed") ended the item as an unexpected error (review
        2026-11-02). Cut off by a navigation: True, the answer on which every
        caller leaves the page to the user (no entry, menu or link is opened, a
        password box stays the user's login), and the read is recorded. Other
        browser errors (a closed page) are the caller's, as before.

        ``ours``: a field holding only a name of the configured school, as the school search typed it
        (``Places.search_queries``), is not someone typing."""
        names = sorted({name.strip().lower() for name in (*self.article.places.institution_names(),
                                                           *self.article.places.search_queries(list(self.article.places.institution_names())))
                        if name and name.strip()}) if ours else []
        try:
            return bool(page.evaluate('''(ours) => [...document.querySelectorAll('input,textarea')]
                .some(el => !el.disabled && !el.readOnly && el.checkVisibility()
                    && (el.tagName==='TEXTAREA' || ['text','search','email','password','url','tel',
                        'number','date','time','datetime-local','month','week'].includes(el.type))
                    && String(el.value||'').length>0
                    && !ours.includes(String(el.value).trim().toLowerCase()))''', names))
        except Exception as exc:
            if not _is_navigation_cut(exc):
                raise
            self.article.events.event(self.article.paper.item_result, "page_read_interrupted",
                                      f"typed fields, taken as typing: {type(exc).__name__}: {(str(exc).splitlines() or [''])[0][:160]}")
            return True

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

    def close_advertisement_overlay(self, page: Any, result: DownloadResult | None = None) -> bool:
        """Close an advertisement over the page (``_AD_OVERLAY_JS``), at most
        ``AD_CLOSES`` times per page, never on the school's or a federation's
        pages; True when one was closed."""
        item = result if result is not None else self.article.paper.item_result
        where = str(getattr(page, "url", "") or "").split("#", 1)[0]
        if not where.startswith("http") or self.article.places.school_or_federation_page(where, item):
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
        self.article.events.event(result, "advertisement_closed", f"{closed[:120]} | {where[:160]}")
        return True

    def dismiss_cookie_banners(self, page: Any, result: DownloadResult | None = None, *,
                                blocking: bool = False) -> bool:
        """Answer a cookie banner (``_COOKIE_BANNER_JS``) in the page or one of its
        frames, at most ``BANNER_ANSWERS`` times per banner and page. The school's
        and external federation pages stay protected; a publisher-owned chooser
        may answer its own cookie prompt (``Places.school_or_federation_page``).
        ``blocking``: the banner covered a control the engine clicked. An
        advertisement over the page is closed first (``PageControls.close_advertisement_overlay``).
        True when either was done."""
        closed = self.close_advertisement_overlay(page, result)
        item = result if result is not None else self.article.paper.item_result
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
            if self.article.places.school_or_federation_page(where, item, include_publisher_chooser=False):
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
                self.article.events.event(result, "cookie_banner_dismissed", f'{clicked.get("kind")} "{clicked.get("label")}" in {banner}')
                return True
            if clicked.get("left") and (where, "left " + str(clicked["left"])) not in answered:
                answered[(where, "left " + str(clicked["left"]))] = 0  # recorded once
                self.article.events.event(result, "cookie_banner_left",
                                          f'{clicked["left"]} still shown after {self.BANNER_ANSWERS} answers; left alone | {where[:160]}')
        return closed

    @staticmethod
    def point_at(control: Any, timeout_ms: int = 2_000) -> None:
        """The pointer onto ``control`` before its press: the first mouse event into a frame of another site, just
        drawn, is lost now and then (SeamlessAccess's button in its own frame, 1 run in 4 on a test page, 2026-12-07;
        its press 10 s later covered it). A hover that does not land changes nothing: the press is tried all the same."""
        try:
            control.hover(timeout=timeout_ms)
        except Exception as exc:
            if not _is_browser_error(exc):
                raise

    def click_control(self, page: Any, control: Any, result: DownloadResult | None, what: str, *,
                       timeout_ms: int = 5_000, expect: str = "") -> bool:
        """Click ``control`` as the user would. When another element takes the click
        (Playwright: "... intercepts pointer events", a cookie banner over BMJ's
        "Log in via institution", 2026-11-02), answer the banner and click once
        more, then fall back to the script's click. A click that never happens in
        time (ASCO's "/action/ssostart" button, visible and enabled, 2026-11-02)
        is the script's click at once. Other failures are raised. True when
        clicked or the page moved on meanwhile; False when nothing was clicked
        (``_script_click``). ``expect``: the control's words as they were found; the script's
        click goes only to a control that still says them (``_script_click``)."""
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
                return self._script_click(page, control, result, f"{what} (the click timed out)", timeout_ms, before, expect)
            blocker = next((line.strip(" -") for line in str(exc).splitlines() if "intercepts pointer events" in line), "")
        self.article.events.event(result, "click_intercepted", f"{what}: {blocker}"[:300])
        if self.dismiss_cookie_banners(page, result, blocking=True):
            try:
                control.click(timeout=timeout_ms, no_wait_after=True)
                return True
            except Exception as again:
                if not _is_browser_error(again):
                    raise
        return self._script_click(page, control, result, what, timeout_ms, before, expect)

    # The script's click, on a control that still says what it said when found (``expect``, its first 120 characters):
    # what it says and where it leads come back for the record either way.
    _SCRIPT_CLICK_JS = r"""(el, expect) => {
        const label = (el.innerText || el.getAttribute('aria-label') || el.value || '').replace(/\s+/g, ' ').trim().slice(0, 120);
        const href = el.tagName === 'A' ? (el.getAttribute('href') || '') : '';
        if (expect && label !== expect) return {clicked: false, label, href};
        el.click();
        return {clicked: true, label, href};
    }"""

    def _script_click(self, page: Any, control: Any, result: DownloadResult | None, what: str, timeout_ms: int,
                      before: str, expect: str = "") -> bool:
        """The script's click on ``control``; True when done. When it fails, the
        control gone (nothing matches it any more) or the page at another address
        than ``before`` is the page moving on after the first click (Thieme's
        Shibboleth Continue, whose click timed out while the page left,
        2026-11-02): recorded, True. Otherwise nothing was clicked
        (``script_click_failed``): False, and the caller does not go on as if it
        had been (review 2026-11-02).

        Never on another control than the one meant (review 2026-12-08): not
        once the page has left ``before`` (it went on: ``click_target_gone``, True); with
        ``expect``, only a control that still says it, and one gone from a page still at
        ``before`` is no click (``click_target_gone``, False: looked for again). The record
        says what the control clicked says and where it leads."""
        if str(getattr(page, "url", "") or "") != before:
            self.article.events.event(result, "click_target_gone", f"{what}: the page went on"[:200])
            return True
        try:
            done = control.evaluate(self._SCRIPT_CLICK_JS, expect[:120], timeout=timeout_ms)
        except Exception as exc:
            if not _is_browser_error(exc):
                raise
            if self._control_gone(page, control, before):
                if expect and str(getattr(page, "url", "") or "") == before:
                    self.article.events.event(result, "click_target_gone", f"{what}: no longer on the page; nothing clicked"[:200])
                    return False
                self.article.events.event(result, "click_target_gone", what[:200])
                return True
            self.article.events.event(result, "script_click_failed",
                                      f"{what}: {type(exc).__name__}: {(str(exc).splitlines() or [''])[0]}"[:300])
            return False
        said = (f'"{str(done.get("label") or "")[:80]}"' + (f' -> {str(done.get("href") or "")[:120]}' if done.get("href") else "")
                if isinstance(done, dict) else "")
        if not isinstance(done, dict) or done.get("clicked") is not True:
            self.article.events.event(result, "script_click_failed", f"{what}: it says {said or 'nothing readable'} now; not clicked"[:300])
            return False
        self.article.events.event(result, "script_click", f"{what}: clicked {said}"[:300])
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

    @staticmethod
    def visible_text_excerpt(body: str | bytes | None, limit: int = 600) -> str:
        if not body:
            return ""
        if isinstance(body, bytes):
            body = body[:65536].decode("utf-8", errors="ignore")
        text = re.sub(r"(?is)<(script|style)[^>]*>.*?</\1>", " ", body[:65536])
        text = re.sub(r"(?s)<[^>]+>", " ", text)
        return re.sub(r"\s+", " ", text).strip()[:limit]
