"""What the article is (``d.article.identity``): its keys (DOI forms and the like), the citation metadata its page
gives, whether an address, a page or a text is this article, and its title (the one a PDF must name, the one the
progress window shows).

Part of the article (plan §5.4, the bottom layer). The article's PDF part (pdf.py) asks this one, never the other way
round. Three methods read the page they are handed (page.evaluate); none holds page state."""

from __future__ import annotations

import re
from typing import Any
from urllib.parse import unquote, urlparse

from ...adapters.base import url_article_keys
from ..batch_common import PaperRecord, _REFERENCE_AREA, _is_browser_error
from ..router import OJS_VIEW_PATH


# Article views that are not an article id ("/article/123/fulltext").
_VIEWS = frozenset({"fulltext", "abstract", "full", "abs", "html", "pdf", "epdf", "summary", "info", "references"})


# The page's citation metadata and its visible links outside the references, in one round trip. A form with a
# control shown counts as a link to its address (with its own fields when it is sent by GET): Brepols's PDF button is
# a link to "#" in <form action="/deliver/fulltext/.../<article>.pdf">, sent by the page's script; the click gave no
# PDF and its address was never tried (Centaurus, Windows 2026-11-24). Its address still has to pass as this
# article's PDF (ArticlePdf.article_pdf_link). A form's captcha token (g-recaptcha-response, h-captcha-response,
# cf-turnstile-response) is filled by the page's script, not sent as it stands: JCI's "Download PDF" form to
# .../pdf/render.pdf answered its page with ?g-recaptcha-response=empty and the PDF without it (2026-12-03).
# A page without citation_doi names its DOI elsewhere: bepress Digital Commons in bepress_citation_doi (with
# its PDF in bepress_citation_pdf_url, Osgoode Hall Law Journal), Tellus B's site in DC.Identifier (its
# citation_pdf_url never tried, 2026-11-24). Those are read only when the citation_ names are missing.
_PAGE_PDF_LINKS_JS = """() => {
    const shown = el => el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';
    const meta = name => [...document.querySelectorAll('meta[name="' + name + '" i]')]
        .map(el => (el.content || '').trim()).filter(Boolean);
    const first = (...lists) => lists.find(list => list.length) || [];
    const doiLike = values => values.map(value => value.replace(/^(?:https?:\\/\\/(?:dx\\.)?doi\\.org\\/|doi:\\s*)/i, ''))
        .filter(value => /^10\\.\\d{4,9}\\/\\S+$/.test(value));
    const absolute = value => { try { return new URL(value, location.href).href; } catch (_) { return ''; } };
    const links = [...document.querySelectorAll('a[href]')]
        .filter(a => shown(a) && !a.closest(REFERENCES)).map(a => a.href).filter(href => /^https?:/i.test(href));
    const forms = [...document.querySelectorAll('form[action]')]
        .filter(f => !f.closest(REFERENCES) && [...f.querySelectorAll('a, button, input[type=submit], [role=button]')].some(shown))
        .map(f => {
            let target;
            try { target = new URL(f.getAttribute('action'), location.href); } catch (_) { return ''; }
            if ((f.getAttribute('method') || 'get').toLowerCase() === 'get') {
                for (const [name, value] of new FormData(f))
                    if (typeof value === 'string' && !/captcha|turnstile/i.test(name)) target.searchParams.append(name, value);
            }
            return target.href;
        }).filter(href => /^https?:/i.test(href));
    return {dois: first(meta('citation_doi'), meta('bepress_citation_doi'), doiLike(meta('DC.Identifier.DOI')),
                        doiLike(meta('DC.Identifier'))),
            pdfs: first(meta('citation_pdf_url'), meta('bepress_citation_pdf_url')).map(absolute).filter(Boolean),
            links: [...new Set([...links, ...forms])].slice(0, 800)};
}""".replace("REFERENCES", repr(_REFERENCE_AREA))


class ArticleIdentity:
    """What the article is (see the module)."""

    def __init__(self, article: Any) -> None:
        self.article = article

    @property
    def adapter(self) -> Any:
        """The current article's adapter (the one Places asks the downloader for)."""
        return self.article.places.adapter

    def identity_title(self) -> str:
        """The article's title for an identity check: the page's citation title, else the record's."""
        return self.article.paper.capture.expected_title or self.article.paper.record_title or ""

    @staticmethod
    def citation_title(page: Any) -> str:
        """The article page's own title metadata (citation_title)."""
        try:
            value = page.evaluate(
                "() => (document.querySelector('meta[name=\"citation_title\"]') || {}).content || ''")
        except Exception:
            return ""
        return " ".join(value.split()) if isinstance(value, str) else ""

    @staticmethod
    def _dublin_core_title(page: Any) -> str:
        """The article page's Dublin Core title (dc.Title), which some Atypon sites
        give without a citation_title (2026-11-08). For display only."""
        try:
            value = page.evaluate(
                "() => (document.querySelector('meta[name=\"dc.title\" i]') || {}).content || ''")
        except Exception:
            return ""
        return " ".join(value.split()) if isinstance(value, str) else ""

    def show_title(self, page: Any = None) -> None:
        """The article's title in the progress window, once its page names it: the
        title the identity check uses, else the page's Dublin Core title (only shown,
        never checked against: the capsule showed the DOI instead, 2026-11-08)."""
        title = self.article.paper.capture.expected_title or (self._dublin_core_title(page) if page is not None else "")
        if not title or title == self.article.paper.shown_title:
            return
        self.article.paper.shown_title = title
        try:
            from ...ui import progress_reporter

            progress_reporter.update(title=title)
        except Exception:
            pass

    def page_pdf_links(self, page: Any) -> dict:
        try:
            found = page.evaluate(_PAGE_PDF_LINKS_JS)
        except Exception as exc:
            if not _is_browser_error(exc):
                raise
            return {}
        return found if isinstance(found, dict) else {}

    def on_article_site(self, url: str, page_url: str) -> bool:
        """An https address on the page's own host or the publisher's domains."""
        target = urlparse(url)
        host = (target.hostname or "").lower()
        domains = [*self.article.settings.profile.base_domains, (urlparse(page_url).hostname or "").lower()]
        return (target.scheme == "https" and not target.username and not target.password
                and any(domain and (host == domain or host.endswith("." + domain)) for domain in domains))

    @staticmethod
    def article_keys(page_url: str, doi: str) -> list[str]:
        """What names this article in an address: its DOI (as is, %2F-escaped, its
        suffix), the page's publisher identifier (Elsevier's PII: ``url_article_keys``) and the page's own
        numeric article id."""
        doi = (doi or "").strip().lower()
        keys = [doi, doi.replace("/", "%2f")] if doi else []
        suffix = doi.split("/", 1)[-1]
        if len(suffix) >= 6 and re.search(r"\d", suffix):
            keys.append(suffix)
        keys += [key.lower() for key in url_article_keys(page_url or "")]
        segments = [part for part in urlparse(page_url or "").path.lower().split("/") if part and part not in _VIEWS]
        ids = [part for part in segments if re.fullmatch(r"\d{5,}", part)]
        if ids:
            keys.append(ids[-1])
        # On an Open Journal Systems article or galley page, that article's galley files: its
        # "PDF" opens /article/view/<article>/<galley>, a page around the PDF whose Download is
        # /article/download/<article>/<galley>/<file>; the article number was too short to name it
        # (AJPR's 442) or a name (JSIHS), and that Download was never tried (2026-11-24).
        ojs = OJS_VIEW_PATH.search(urlparse(page_url or "").path.lower())
        if ojs:
            keys.append(f"/article/download/{ojs.group(1)}/")
        return [key for key in dict.fromkeys(keys) if key]

    @staticmethod
    def text_matches_record(text: str, record: PaperRecord, fallback_title: str = "") -> bool:
        """The saved PDF names this article, by the one identity rule (pdf_guard)."""
        from .pdf_identity_check import assess

        title = record.title.strip()
        if not title and fallback_title:
            # The page title "Article title | Journal - Publisher".
            title = re.split(r"\s+\|\s+|\s+-\s+", fallback_title.strip(), maxsplit=1)[0]
            if title.lower().startswith("loading "):
                title = ""
        return assess((text or "")[:15_000], record.doi, title) == "verified"

    def citation_dois(self, page: Any) -> set[str]:
        """The page's ``citation_doi`` values, lower case, without a resolver prefix."""
        return {re.sub(r"^(?:https?://(?:dx\.)?doi\.org/|doi:\s*)", "", str(value).strip().lower())
                for value in self.page_pdf_links(page).get("dois") or ()}

    @staticmethod
    def url_matches_record(url: str, doi: str) -> bool:
        lower_url = str(url or "").lower()
        doi_lower = doi.lower()
        return doi_lower in lower_url or doi_lower.replace("/", "%2f") in lower_url

    def is_success_article_url(self, url: str) -> bool:
        verdict = self.adapter.is_article_page_url(url)
        if verdict is None:
            verdict = self.adapter.is_success_article_url(url)
        if verdict is None and self.article.settings.profile.success_url_markers:
            lower = url.lower()
            verdict = any(marker in lower for marker in self.article.settings.profile.success_url_markers)
        if verdict is None:
            return self._names_this_article(url)
        # A rule of the publisher's that does not take the page still yields to an address ending
        # in this item's DOI: a rule written for the publisher's own DOI prefix missed a journal it
        # took over, which kept its prefix (Thieme's Thrombosis and Haemostasis, 10.1160, 2026-11-22).
        return verdict or self._address_ends_with_this_doi(url)

    def _address_ends_with_this_doi(self, url: str) -> bool:
        """A page of the publisher's site, not a login page, whose path ends with this
        item's DOI (as is or %2F-escaped, in any case): how article pages are addressed by
        DOI. A PDF or a supplementary file has more after the DOI."""
        doi = str(self.article.paper.adapter_doi or "").strip().lower()
        if (not doi or not str(url or "").startswith("http") or not self.article.places.on_publisher_host(url)
                or self.article.places.is_auth_page(url)):
            return False
        return unquote(urlparse(url).path).lower().rstrip("/").endswith("/" + doi)

    def _names_this_article(self, url: str) -> bool:
        """The article page for a profile without article-page markers of its own
        (a site's run-time profile, publishers/site.py): a page of the site, not a
        login page, whose address carries this item's DOI (as is or %2F-escaped,
        in any case), or which carried ``citation_doi`` equal to the DOI while it
        was open (remembered for the item: Cambridge's and ASH's article addresses
        name no DOI, 2026-11-02)."""
        doi = str(self.article.paper.adapter_doi or "").strip().lower()
        if (not doi or not str(url or "").startswith("http") or not self.article.places.on_publisher_host(url)
                or self.article.places.is_auth_page(url)):
            return False
        address = url.lower().split("#", 1)[0]
        if doi in address or doi.replace("/", "%2f") in address or doi in unquote(address):
            return True
        seen = self.article.paper.citation_pages
        if not seen or seen[0] != doi:
            seen = self.article.paper.citation_pages = (doi, set())
        if address in seen[1]:
            return True
        page = self.article.paper.adapter_page
        if page is None or str(getattr(page, "url", "") or "").lower().split("#", 1)[0] != address:
            return False
        if self.citation_dois(page) != {doi}:
            return False
        seen[1].add(address)
        return True
