"""CNKI (中国知网): its site in mainland China, kns.cnki.net (its overseas site is not used: cnki.py).

An article's page is ``/kcms2/article/abstract?v=<token>`` (the token changes from visit to visit);
``link.cnki.net/doi/<DOI>`` leads to it. Its PDF control ``#pdfDown`` opens
``bar.cnki.net/bar/download/order?id=...``, which sends a reader without access to CNKI's own
sign-in page ``login.cnki.net``. That page offers "IP 登录" (the school's network, ``#Button2``)
and "校外访问" (``fsso.cnki.net``: CNKI's Shibboleth service, CARSI among its federations). The
saved school's IdP entityID opens the school's own sign-in from there straight away
(``Shibboleth.sso/Login?entityID=``), without CNKI's school list (2026-12-06). The rest is the
shared engine's: the school's sign-in filled in, the way back, the PDF.
"""
from __future__ import annotations

from typing import Any
from urllib.parse import urlencode, urlparse

from ...engine.batch_common import _is_browser_error, open_page, settle
from ..base import PublisherAdapter, register
from . import pages

LOGIN_HOST = "login.cnki.net"
FSSO_HOST = "fsso.cnki.net"
FSSO_LOGIN = f"https://{FSSO_HOST}/Shibboleth.sso/Login"
_ARTICLE_PATHS = ("/kcms2/article/abstract", "/kcms/detail/")
# The PDF control's address (2026-12-06).
_DOWNLOAD_ORDERS = (("bar.cnki.net", "/bar/download/order"),)
# The article page's own PDF control, by its text: a journal article's is #pdfDown; a thesis's "PDF下载" carries the id
# of its CAJ control, as do "CAJ下载" and "章节下载" (2026-12-06: theses found no PDF and went to the school's login
# again and again). The page has each twice (a toolbar's and the download box's). CAJ is not taken.
_PDF_CONTROL = "#pdfDown, a#cajDown"
#: An article page offering CAJ and no PDF: the article is not downloaded, and no school's login is tried for it.
CAJ_ONLY = "cnki_caj_only"
# "IP 登录" on CNKI's sign-in page.
_IP_LOGIN = "#Button2.toiplogin, #Button2"
_IP_LOGIN_TRIED = "cnki_ip_login"


def on_cnki(url: str) -> bool:
    host = (urlparse(str(url or "")).hostname or "").lower()
    return host == "cnki.net" or host.endswith(".cnki.net")


def fsso_login_url(entity_id: str) -> str:
    """CNKI's Shibboleth sign-in for the school whose IdP is ``entity_id`` (a WAYFless link)."""
    return FSSO_LOGIN + "?" + urlencode({"entityID": entity_id})


# Tencent's box over CNKI's search page: preloaded hidden (top -1000000 px), a verification only when shown.
_TENCENT_SHOWN_JS = r"""() => [...document.querySelectorAll('#tcaptcha_transform_dy, #tCaptchaDyMainWrap, #tcaptcha_iframe')]
  .some(el => { const r = el.getBoundingClientRect(), s = getComputedStyle(el);
                return r.top >= 0 && r.width > 2 && r.height > 2 && s.visibility !== 'hidden' && s.display !== 'none'; })"""


@register
class CnkiAdapter(PublisherAdapter):
    publisher = "cnki"
    #: Fixed, not a setting (the user, 2026-12-06): CNKI complains to a school for bulk downloading.
    hourly_limit_cap = 50
    #: Tencent's verification box over CNKI's pages (preloaded hidden: a verification only when shown).
    own_verification_shown_js = _TENCENT_SHOWN_JS
    #: 10 to 20 s between articles (user, 2026-12-06): a few in a row and CNKI asked for its click-word on each.
    article_gap_sec = (10.0, 20.0)
    #: cnki.py's own ends (2026-12-06: they were reported as download_failed, "原因不明").
    failure_kinds = {"cnki_article_not_found": ("cnki_article_not_found", "search_again"),
                     "cnki_verification_repeated": ("cnki_verification_repeated", "retry_later"),
                     "cnki_overseas_site": ("cnki_overseas_site", "use_mainland_network"),
                     CAJ_ONLY: (CAJ_ONLY, "")}

    @classmethod
    def names_identifier(cls, identifier: str) -> bool:
        """``cnki:<export id>``, as CNKI's search names an article (adapters/cnki/pages.py)."""
        return bool(pages.export_id_of(identifier))

    @classmethod
    def downloader_class(cls) -> type | None:
        from ...cnki import CnkiDownloader

        return CnkiDownloader

    def is_success_article_url(self, url: str) -> bool | None:
        parsed = urlparse(str(url or ""))
        return on_cnki(url) and any(parsed.path.startswith(path) for path in _ARTICLE_PATHS)

    def is_article_pdf_url(self, url: str, doi: str = "") -> bool | None:
        parsed = urlparse(str(url or ""))
        host = (parsed.hostname or "").lower()
        if any(host == h and parsed.path.startswith(path) for h, path in _DOWNLOAD_ORDERS):
            return True
        return None

    def is_institution_chooser(self, url: str) -> bool:
        """CNKI's own school list (fsso.cnki.net), not its Shibboleth handler."""
        parsed = urlparse(str(url or ""))
        return (parsed.hostname or "").lower() == FSSO_HOST and not parsed.path.startswith("/Shibboleth.sso/")

    def open_pdf_entry(self, page: Any, result: Any) -> bool | None:
        """The article page's "PDF下载" (``#pdfDown``), in the tab whose responses are watched. On an article
        page without it (CAJ only) nothing else is clicked: a page's other PDF links are CNKI's guides (the
        generic rule took "使用指南", 2026-12-06)."""
        if not self.is_success_article_url(str(getattr(page, "url", "") or "")):
            return None
        try:
            control = self._shown_pdf_control(page)
            if control is None and self._shown_pdf_control(page, "CAJ") is not None:
                # CAJ only (user, 2026-12-06): said so, and the engine ends the article (its failure_kinds).
                result.reason = result.state = CAJ_ONLY
                self.ctx.article.events.event(result, CAJ_ONLY, "cnki: CAJ下载 and no PDF下载 on the article page")
                return False
            if control is None:
                self.ctx.article.events.event(result, "pdf_entry_missing", "cnki: no PDF下载 on the article page")
                return False
            href = control.get_attribute("href", timeout=1_000) or ""
            control.evaluate("el => el.setAttribute('target', '_self')")
            if not self.ctx.webpage.controls.click_control(page, control, result, "cnki-pdf"):
                return False
        except Exception as exc:
            if not _is_browser_error(exc):
                raise
            self.ctx.article.events.event(result, "pdf_button_error", f"cnki: {type(exc).__name__}")
            return False
        self.ctx.article.events.event(result, "pdf_button_clicked", f"cnki #pdfDown {href[:200]}")
        return True

    @staticmethod
    def _shown_pdf_control(page: Any, kind: str = "PDF") -> Any:
        """The page's shown download control whose text names ``kind`` (PDF, or CAJ)."""
        for control in page.locator(_PDF_CONTROL).all()[:8]:
            if control.is_visible() and kind in (control.inner_text(timeout=1_000) or "").upper():
                return control
        return None

    def own_institution_entry(self, page: Any, result: Any) -> bool | None:
        """From CNKI's pages: "IP 登录" once on its sign-in page, then the school's sign-in through
        fsso.cnki.net with the saved school's entityID, once per article. Without a saved entityID,
        CNKI's school list for the user. None off CNKI's site (the engine's lookup)."""
        if result is None or not on_cnki(str(getattr(page, "url", "") or "")):
            return None
        host = (urlparse(str(page.url)).hostname or "").lower()
        if host == FSSO_HOST:
            return None
        if host == LOGIN_HOST and not any(e["state"] == _IP_LOGIN_TRIED for e in result.events):
            if self._ip_login(page, result):
                return True
        entity_id = str(self.ctx.settings.config.get("idp_entity_id") or "").strip()
        target = fsso_login_url(entity_id) if entity_id.startswith(("https://", "http://", "urn:")) \
            else f"https://{FSSO_HOST}/"
        if any(e["state"] == "login_page_opened" and e.get("detail") == target for e in result.events):
            return False
        open_page(page, target, timeout_ms=60_000)
        self.ctx.article.events.event(result, "login_page_opened", target)
        if entity_id and target != f"https://{FSSO_HOST}/":
            school = str(self.ctx.settings.config.get("school_name") or self.ctx.settings.institution_query or entity_id)
            self.ctx.article.events.event(result, "institution_selected", f"{school[:80]} (entityID, CNKI fsso)")
        return True

    def _ip_login(self, page: Any, result: Any) -> bool:
        """"IP 登录" on CNKI's sign-in page: on the school's network it signs the reader in and goes
        back to the download. True when the page left the sign-in page; the article is opened again."""
        try:
            control = page.locator(_IP_LOGIN).first
            if not control.count() or not control.is_visible(timeout=2_000):
                self.ctx.article.events.event(result, _IP_LOGIN_TRIED, "no IP 登录 on the page")
                return False
            before = str(page.url)
            self.ctx.webpage.controls.click_control(page, control, result, "cnki-ip-login")
            page.wait_for_timeout(4_000)
            settle(page, 5_000)
        except Exception as exc:
            if not _is_browser_error(exc):
                raise
            self.ctx.article.events.event(result, _IP_LOGIN_TRIED, f"error: {type(exc).__name__}")
            return False
        here = str(page.url)
        if (urlparse(here).hostname or "").lower() == LOGIN_HOST:
            note = " ".join(self.ctx.webpage.controls.body_text(page, 300).split())
            self.ctx.article.events.event(result, _IP_LOGIN_TRIED, f"stayed on the sign-in page | {note[:200]}")
            return False
        self.ctx.article.events.event(result, _IP_LOGIN_TRIED, f"left the sign-in page: {here[:160]} (from {before[:80]})")
        # Signed in by the network: the login went round without the school's own page.
        result._login_round_trip = True
        open_page(page, result.article_url, timeout_ms=60_000)
        settle(page, 3_000)
        return True
