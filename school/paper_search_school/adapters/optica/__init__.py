"""Optica (formerly OSA): journals on opg.optica.org.

Without access the article page says "Not Accessible" with "Your library or
personal account may give you access" (an offer of the shared access rule).
Its LOGIN modal holds a personal
email/password form and the "Institutional Login" link (auth.optica.org's
``/connect/authorize``, then OpenAthens).
"""
from __future__ import annotations

import re
from typing import Any
from urllib.parse import parse_qs, urlencode, urljoin, urlparse

from ...engine.batch_common import _is_navigation_cut, open_page, pump_until
from ...engine.fulltext_page import MATHJAX_SOURCES_JS, paragraph_text_js
from ..base import PublisherAdapter, SupplementLink, register

# --fulltext (PaperSearch's sites/templates/optica.ts). The article page (abstract.cfm, as
# fulltext.cfm) shows a reader with access the full text: div#articleBody holds the abstract
# and <article>, the body with its figures, formulas, back matter and references. A figure's
# <img> is lazy (its src a loader until in view); its "Download Full Size" link
# (viewmedia.cfm ...&imagetype=full) is the full-size image, taken as the converter does; the
# general sample rules had the loader (Optics Letters, a page saved after a school login,
# 2026-11-15).
FULLTEXT_SHOWN_JS = paragraph_text_js("p", ".back, .figure-image, .text-plus-thumb", "> 500", root="div#articleBody > article")
FULLTEXT_IMAGES_JS = """() => [...document.querySelectorAll('div#articleBody div.figure-image')].map((figure) => {
  const full = [...figure.querySelectorAll('a[href]')].find((a) => /[?&]imagetype=full(?:&|$)/i.test(a.getAttribute('href') || ''));
  if (full) return full.getAttribute('href');
  const img = figure.querySelector('img');
  return img ? img.getAttribute('data-src') || img.getAttribute('src') || '' : '';
}).filter((src) => src && !src.startsWith('data:') && !/ajax-loader/i.test(src))
  .map((src) => new URL(src, location.href).href)"""

# The access box beside the abstract: div.access-permissions "inaccessible" ("Not Accessible / Your
# library or personal account may give you access"), "accessible" (a subscriber, after a school
# login) or "open". Not accessible, the page is the abstract alone (no <article> in div#articleBody):
# the read said so after waiting 15 s for a body (Applied Optics, a page saved before any login,
# 2026-11-18; "accessible" or "open" on 18 pages read after a login or open, 2026-11-26).
FULLTEXT_WITHHELD_JS = """() => {
  const box = document.querySelector('div.access-permissions.inaccessible');
  return box && !document.querySelector('div#articleBody > article') ? (box.textContent || '').replace(/\\s+/g, ' ').trim() : '';
}"""

# Its supplementary material: the article page with its full text lists it in div#articleSupplMat
# ("Supplementary Material (1)", a table of a.view_media rows: "Supplement 1", "Visualization 1",
# viewmedia.cfm?...&seq=s001 / v001), the sidebar saying "Suppl. Mat. (1)"; the files are on
# Figshare, linked from the body as doi.org/10.6084/m9.figshare.<id> under the same name. An article
# without any has neither (18 pages after a login or open, 2026-11-26: 4 with one, 14 with none). The
# abstract alone (not accessible) lists none of it either way: it says nothing then.
_SUPPLEMENT_LISTING_JS = """() => ({
  doi: document.querySelector('meta[name="citation_doi"]')?.content || '',
  full: !!document.querySelector('div#articleBody > article') && !!document.querySelector('a.sidebar-nav-link'),
  rows: [...document.querySelectorAll('#articleSupplMat a.view_media')].map((a) => (a.textContent || '').replace(/\\s+/g, ' ').trim()),
})"""


# Back on Optica after the school's login, its home page saying the organisation the login named
# has no access through SSO (a CARSI school through the OpenAthens chooser, 2026-11-18): the login
# cannot go on. It was taken for the article, and the page and the PDF waited until they ran out.
_SSO_REFUSED = re.compile(r"your organi[sz]ation does not have access via sso", re.I)


def _home_page(url: str) -> bool:
    target = urlparse(url)
    return (target.hostname or "").lower() == "opg.optica.org" and target.path.lower() in ("", "/", "/default.cfm", "/index.cfm")


@register
class OpticaAdapter(PublisherAdapter):
    publisher = "optica"
    fulltext_shown_js = FULLTEXT_SHOWN_JS
    fulltext_images_js = FULLTEXT_IMAGES_JS
    # MathJax 4.1 (TeX and MathML input, SVG output): a TeX formula keeps its TeX on its
    # output (data-latex), which the shared script leaves alone; it keeps a MathML one's
    # source and waits for the first typesetting.
    fulltext_prepare_js = MATHJAX_SOURCES_JS
    fulltext_withheld_js = FULLTEXT_WITHHELD_JS

    def is_redirect_page(self, url: str) -> bool:
        """The HTML reader a DOI opens (viewmedia.cfm?…&html=true): it moves on by script to the
        article (fulltext.cfm, abstract.cfm) or to Optica's text verification. The access check
        ended on it before it moved, and the verification it then showed was left alone: the
        page read waited 23 s on it, the PDF step ran out of time (Optics Express, Windows
        2026-11-26). Throttled, Optica shows its message at this same address (the wait stops)."""
        target = urlparse(url or "")
        return (target.scheme == "https" and (target.hostname or "").lower() == "opg.optica.org"
                and target.path.lower().endswith("/viewmedia.cfm")
                and parse_qs(target.query).get("html") == ["true"])

    def supplement_links(self, page: Any, doi: str) -> list[SupplementLink] | None:
        """[] when this article's page with its full text lists no supplementary material; None
        otherwise: its files are on Figshare, which the shared rule reads (the names this page
        lists count as this article's there), or the page cannot say."""
        # The embedded reader can still be loading after the outer document
        # reports ready. Let its article metadata/links render before discovery.
        target = urlparse(str(page.url))
        if (target.scheme == "https" and target.netloc == "opg.optica.org"
                and target.path.endswith("/viewmedia.cfm") and parse_qs(target.query).get("html") == ["true"]):
            def reader_ready() -> bool:
                try:
                    return bool(page.evaluate("""() =>
                        document.readyState !== 'loading' &&
                        (!!document.querySelector('meta[name="citation_doi"]')
                         || document.querySelectorAll('a[href]').length > 0)
                    """))
                except Exception as exc:
                    # The reader's own redirect replaced the document during the read: not yet. The error ended
                    # the attachment step (Windows, 2026-12-09).
                    if _is_navigation_cut(exc):
                        return False
                    raise

            pump_until(page, reader_ready, 15_000)
        return self.listed_supplement_links(page, doi)

    def listed_supplement_links(self, page: Any, doi: str) -> list[SupplementLink] | None:
        """Read before the PDF, on the page as it is: [] when it lists none, so the attachment step
        loads no page (8 to 27 s an article, Windows 2026-11-26); None when it lists some or cannot say."""
        listing = page.evaluate(_SUPPLEMENT_LISTING_JS)
        if (not isinstance(listing, dict) or not listing.get("full")
                or str(listing.get("doi") or "").strip().lower() != (doi or "").strip().lower()):
            return None
        return None if listing.get("rows") else []

    @classmethod
    def profile_pdf_candidates(cls, doi: str, source_url: str) -> list[str]:
        source = urlparse(source_url)
        if source.scheme != "https" or source.hostname != "opg.optica.org":
            return []
        match = re.fullmatch(r"/([a-z0-9]+)/(?:abstract|fulltext|viewmedia)\.cfm", source.path)
        uri = parse_qs(source.query).get("uri", [])
        if not match or len(uri) != 1 or not re.fullmatch(rf"{match[1]}-\d+-[a-z0-9-]+", uri[0]):
            return []
        # The page's Get PDF link uses its journal/volume/issue/article URI,
        # not the DOI. html=true serves the HTML reader at this same endpoint.
        return [f"https://opg.optica.org/{match[1]}/viewmedia.cfm?" + urlencode({"uri": uri[0], "seq": "0"})]

    @classmethod
    def profile_pdf_candidate_url(cls, url: str) -> bool | None:
        target = urlparse(url)
        if target.hostname != "opg.optica.org" or not target.path.endswith("/viewmedia.cfm"):
            return None
        query = parse_qs(target.query, keep_blank_values=True)
        return (target.scheme == "https" and bool(query.get("uri"))
                and not any(key in query for key in ("html", "figure", "imagetype")))

    @classmethod
    def keeps_pdf_candidate(cls, profile: Any, url: str, doi: str) -> bool:
        return cls.profile_pdf_candidate_url(url) is not False

    @classmethod
    def belongs_to_article(cls, url: str, doi: str, source_url: str) -> bool | None:
        if cls.profile_pdf_candidate_url(url) is not True:
            return None
        uri = parse_qs(urlparse(url).query).get("uri", [])
        source_uri = parse_qs(urlparse(source_url).query).get("uri", [])
        return len(uri) == 1 and (uri == source_uri or uri[0].lower() == doi.lower())

    def looks_logged_out(self, page: Any, url: str, text: str) -> bool | None:
        """Optica's home page, where its sign-in ends, is not the article: never read as access."""
        return True if _home_page(url) else None

    def login_block_reason(self, page: Any, text: str) -> str | None:
        """Optica refused the organisation the school's login named (no access through SSO)."""
        return "institution_not_registered" if _SSO_REFUSED.search(" ".join(text.split())) else None

    def open_institution_entry(self, page: Any, result: Any, login: Any) -> bool | None:
        """The modal's "Institutional Login" link, opened directly; the personal form is never used."""
        if (urlparse(str(getattr(page, "url", "") or "")).hostname or "").lower() != "opg.optica.org":
            return None
        for control in page.locator('a[href*="auth.optica.org"]').all():
            target = urlparse(urljoin(str(page.url), control.get_attribute("href") or ""))
            if (target.scheme == "https" and target.hostname == "auth.optica.org"
                    and target.path == "/connect/authorize"):
                open_page(page, target.geturl(), timeout_ms=30_000)
                self.ctx.article.events.event(result, "sso_entry_clicked", "optica-institutional-login")
                return True
        return False
