"""Where the article's PDF may be, and whether an answer is it (``d.article.pdf``): the candidate addresses (the
page's citation PDF, its links, the publisher's rules), whether a response or a downloaded body is this article's PDF
(the identity check; a partial or refused answer), and how this site's PDF answers are handled (read later, opened by
script navigation, bound to the article's own address).

Part of the article (plan §5.4, the bottom layer). It asks the article's identity (identity.py) what the article is;
the identity part never asks this one."""

from __future__ import annotations

import re
from fnmatch import fnmatch
from typing import Any
from urllib.parse import unquote, urlparse

from ...adapters.base import known_article_pdf_url
from ..batch_common import MIN_PDF_BYTES, _IP_BLOCK_STATUS_CODES
from ..router import PLATFORM_FILE_PATH, build_pdf_candidates, is_pdf_candidate_url, is_supplementary_url


# A link is never this article's PDF when its path is a sharing, login,
# password, registration, purchase or advertising action, whatever its query
# carries (Taylor & Francis J Nat Hist 1975 tried addtoany.com/share,
# /action/showLogin, /action/clickThrough and /action/requestResetPassword as
# PDFs for 80 s, their return addresses naming the PDF, 2026-11-02).
_NOT_PDF_LINK = re.compile(
    r"/action/(?:showlogin|clickthrough|requestresetpassword|ssostart|registration|showpurchase)"
    r"|/(?:login|logon|signin|sign-in|register|registration|share|sharer|cart|checkout|purchase|subscribe)(?:[/.]|$)"
    r"|password|/ads?/|doubleclick|addtoany", re.I)


# A path that serves a PDF: a .pdf file or a PDF view (Wiley /doi/pdf|epdf|pdfdirect/,
# ScienceDirect /pdfft, RSC /articlepdf/, Elsevier journals' /action/showPdf, IEEE's
# stamp.jsp and stampPDF, Optica's viewmedia.cfm, PLOS's /article/file), or a platform's file
# (router.PLATFORM_FILE_PATH: an Open Journal Systems galley, bepress's viewcontent.cgi).
_PDF_PATH = re.compile(
    r"\.pdf$|/(?:pdf|epdf|pdfdirect|pdfft|articlepdf|stamppdf)(?:/|$)|/action/showpdf$|/stamp/stamp\.jsp$"
    r"|viewmedia\.cfm$|/article/file$|" + PLATFORM_FILE_PATH.pattern, re.I)


# An object store's answer that the file is not there (Amazon S3's and Google Cloud Storage's NoSuchKey, Azure's
# BlobNotFound): Nature's news, video and highlight items answer their PDF address so, signed in or not, while its
# papers redirect a reader without access to the article page (2026-12-12).
_STORE_MISSING = re.compile(
    rb"<Code>\s*(?:NoSuchKey|NoSuchObject|BlobNotFound)\s*</Code>|The specified (?:key|blob) does not exist", re.I)


def _plain_url(url: str) -> str:
    return str(url or "").split("#", 1)[0].split("?", 1)[0]


class ArticlePdf:
    """Where the article's PDF may be, and whether an answer is it (see the module)."""

    def __init__(self, article: Any) -> None:
        self.article = article

    @property
    def adapter(self) -> Any:
        """The current article's adapter (the one Places asks the downloader for)."""
        return self.article.places.adapter

    def should_defer_response_body(self, url: str) -> bool:
        return self.adapter.defers_pdf_response_body and self.is_pdf_candidate_url(url)

    def should_use_async_pdf_navigation(self, url: str) -> bool:
        return self.adapter.async_pdf_navigation and self.is_pdf_candidate_url(url)

    @staticmethod
    def missing_in_store(response: Any) -> bool:
        """A 404 whose body is the file store saying there is no such file (``_STORE_MISSING``): the publisher keeps
        no PDF at that address for anyone, which no school's login changes."""
        try:
            if getattr(response, "status", None) != 404:
                return False
            kind = str((getattr(response, "headers", None) or {}).get("content-type", "")).lower()
            if kind and "xml" not in kind and "text" not in kind:
                return False
            return bool(_STORE_MISSING.search(response.body()[:4096]))
        except Exception:
            return False

    @staticmethod
    def is_download_navigation_abort(exc: Exception) -> bool:
        message = str(exc)
        return "Download is starting" in message or "net::ERR_ABORTED" in message

    def uses_article_pdf_validation(self) -> bool:
        return self.adapter.validates_article_pdf

    @staticmethod
    def refusal_answer(response: Any) -> bool:
        """A 403/429: a block or a human check at the address (``suspect_block``),
        no answer about whose PDF it serves. It never refuses the address: the
        check loads the same address again and the PDF comes (Karger behind
        Cloudflare answered 200 application/pdf after its 403, and the refused
        address kept that PDF from being read, 2026-11-02)."""
        status = getattr(response, "status", None)
        if status is None:
            status = getattr(response, "status_code", None)
        return status in _IP_BLOCK_STATUS_CODES

    @staticmethod
    def is_partial_pdf_response(response: Any) -> bool:
        status = getattr(response, "status", None)
        if status is None:
            status = getattr(response, "status_code", None)
        headers = getattr(response, "headers", {}) or {}
        return status == 206 or any(
            isinstance(value, str) and bool(value.strip())
            for value in (headers.get("content-range"), headers.get("Content-Range"))
        )

    def accept_pdf_body(self, body: bytes, url: str) -> bool:
        """A complete PDF from a non-supplementary URL whose front matter names
        this article (its DOI or exact title). A PDF without either is kept as
        the capture's fallback; one that labels another article is refused."""
        if not body.startswith(b"%PDF-") or len(body) <= MIN_PDF_BYTES:
            return False
        if self.is_supplementary_url(url):
            return False
        if self.adapter.requires_complete_pdf:
            # Never label a truncated or damaged transfer as saved.
            from ...utils import pdf_text

            if not pdf_text.complete(body):
                return False
            try:
                if not pdf_text.page_count(body):
                    return False
            except pdf_text.PdfError:
                return False
        from .pdf_identity_check import classify_with_evidence

        verdict, found = classify_with_evidence(body, self.article.paper.capture.doi or "",
                                                self.article.paper.capture.expected_title or "")
        if verdict == "match":
            return True
        self.article.paper.capture.last_identity = {"verdict": verdict, **({"doi": found.get("doi"), "title": found.get("title"),
                                                                            "other_dois": list(found.get("other_dois") or ())[:5],
                                                                            "not_article": found.get("not_article")} if found else {})}
        if verdict == "unknown" and self.article.paper.capture.fallback_pdf is None:
            self.article.paper.capture.fallback_pdf = (body, url)
        return False

    def _citation_pdf_urls(self, page: Any, doi: str, found: dict | None = None) -> list[str]:
        """The page's own ``citation_pdf_url`` when its ``citation_doi`` is this DOI
        and no other: on the article's site, a PDF address, no attachment. One rule
        for every publisher (it was ACS's, JAMA's and Silverchair's three copies)."""
        page_url = str(getattr(page, "url", "") or "")
        found = self.article.identity.page_pdf_links(page) if found is None else found
        dois = {re.sub(r"^(?:https?://(?:dx\.)?doi\.org/|doi:\s*)", "", str(value).strip().lower())
                for value in found.get("dois") or ()}
        if not doi or dois != {doi.strip().lower()}:
            return []
        return [str(url) for url in dict.fromkeys(found.get("pdfs") or ())
                if self.article.identity.on_article_site(str(url), page_url)
                and not _NOT_PDF_LINK.search(urlparse(str(url)).path)
                and (_PDF_PATH.search(urlparse(str(url)).path)
                     or self.adapter.profile_pdf_candidate_url(str(url)) is True)
                and not self.is_supplementary_url(str(url))]

    def bound_pdf_urls(self, page: Any, doi: str) -> list[str] | None:
        """For a site whose PDF paths name no article (``binds_pdf_to_citation``):
        the article page's citation PDF, the only candidate and the only PDF
        accepted ([] = none: nothing is fetched). None for other sites."""
        if not self.adapter.binds_pdf_to_citation:
            return None
        if not self.article.identity.is_success_article_url(str(getattr(page, "url", "") or "")):
            return []
        return list(dict.fromkeys(_plain_url(url) for url in self._citation_pdf_urls(page, doi)))

    def citation_pdf_missing(self, page: Any, doi: str) -> tuple[bool, str]:
        """``(metadata missing, why)``: why the page gives no citation PDF for ``doi``.
        True only on an article page that carries no ``citation_doi`` at all."""
        url = str(getattr(page, "url", "") or "")
        if not self.article.identity.is_success_article_url(url):
            return False, f"not an article page: {url[:160]}"
        found = self.article.identity.page_pdf_links(page)
        dois = list(found.get("dois") or ())
        return not dois, (f"no citation PDF for this DOI (citation_doi: {', '.join(dois) or 'none'}; "
                          f"citation_pdf_url: {', '.join(found.get('pdfs') or ())[:160] or 'none'})")

    def article_pdf_links_on_page(self, page: Any, doi: str) -> list[str]:
        """The page's own PDF links naming this article (its DOI or the page's
        article id, ``ArticlePdf.article_pdf_link``), without their query and fragment."""
        url = str(getattr(page, "url", "") or "")
        keys = self.article.identity.article_keys(url, doi)
        links = [str(link) for link in self.article.identity.page_pdf_links(page).get("links") or ()
                 if self.article_pdf_link(str(link), keys, url)]
        return list(dict.fromkeys(_plain_url(link) for link in links))

    def metadata_pdf_urls(self, page: Any, doi: str) -> list[str]:
        """The citation PDF among the site's own PDF addresses (``metadata_pdf_patterns``,
        ACS): once known, it comes first and every other PDF response is refused."""
        patterns = self.adapter.metadata_pdf_patterns
        if not patterns:
            return []
        return list(dict.fromkeys(url for url in (_plain_url(u) for u in self._citation_pdf_urls(page, doi))
                                  if any(fnmatch(url, pattern) for pattern in patterns)))

    def article_pdf_link(self, url: str, keys: list[str], page_url: str) -> bool:
        """A link to this article's PDF: on its site, a PDF path, naming the article,
        and no sharing, login, password, purchase or advertising action."""
        path = urlparse(url).path
        if (not self.article.identity.on_article_site(url, page_url) or _NOT_PDF_LINK.search(path)
                or not _PDF_PATH.search(path) or self.is_supplementary_url(url)
                or self.adapter.profile_pdf_candidate_url(url) is False):
            return False
        try:
            decoded = unquote(url).lower()
        except Exception:
            decoded = url.lower()
        return any(key in decoded or key in url.lower() for key in keys)

    def pdf_candidates(self, page: Any, doi: str) -> list[str]:
        """This article's PDF addresses: a bound citation PDF alone; otherwise the
        adapter's and profile's formulas, then the citation PDF and the page's
        own PDF links (``_citation_pdf_urls``, ``ArticlePdf.article_pdf_link``)."""
        bound = self.bound_pdf_urls(page, doi)
        if bound is not None:
            return bound
        page_url = str(getattr(page, "url", "") or "")
        found = self.article.identity.page_pdf_links(page)
        keys = self.article.identity.article_keys(page_url, doi)
        discovered = [*self._citation_pdf_urls(page, doi, found),
                      *(str(url) for url in found.get("links") or () if self.article_pdf_link(str(url), keys, page_url))]
        urls = build_pdf_candidates(self.article.settings.profile, doi, source_url=page_url, discovered_urls=discovered)
        if self.adapter.article_pdf_candidates_only:
            return [url for url in urls if self.article_pdf_url_matches(url, doi)]
        return urls

    def is_pdf_candidate_url(self, url: str) -> bool:
        return is_pdf_candidate_url(self.article.settings.profile, url)

    def is_supplementary_url(self, url: str) -> bool:
        return is_supplementary_url(self.article.settings.profile, url)

    def article_pdf_url_matches(self, url: str, doi: str = "", *,
                                 article_pdf_urls: frozenset[str] | None = None) -> bool:
        own = self.adapter.is_article_pdf_url(url, doi)
        if own is not None:
            return own
        if self.adapter.binds_pdf_to_citation:
            # Only the citation PDF bound by this capture, for this DOI.
            return (bool(doi) and urlparse(url).scheme == "https" and not self.is_supplementary_url(url)
                    and _plain_url(url) in (article_pdf_urls or ()))
        return known_article_pdf_url(url, doi)

    def response_matches_article(self, response: Any, doi: str, *,
                                  article_pdf_urls: frozenset[str] | None = None) -> bool:
        if not self.uses_article_pdf_validation():
            return True
        status = getattr(response, "status", None)
        if status is None:
            status = getattr(response, "status_code", 0)
        if not doi or not 200 <= status < 300:
            return False
        article_options = {"article_pdf_urls": article_pdf_urls} if article_pdf_urls is not None else {}
        final = str(getattr(response, "url", "") or "")
        if (self.adapter.binds_response_url and not self.article_pdf_url_matches(final, doi, **article_options)
                and not self.bound_pdf_copy(final, response, doi, article_options)):
            return False
        if (self.adapter.pdf_cdn_redirects
                and not (self.article_pdf_url_matches(str(getattr(response, "url", "") or ""), doi)
                         or self.adapter.is_pdf_cdn_url(str(getattr(response, "url", "") or ""), doi))):
            return False
        for hop in [*(getattr(response, "history", ()) or ()), response]:
            headers = {name.lower(): value for name, value in (getattr(hop, "headers", {}) or {}).items()}
            if self.is_supplementary_url(headers.get("content-disposition", "")):
                return False
        # A PDF subresource is not proof of article identity. Accept only the
        # current DOI endpoint or its HTTP redirect chain, never an incidental PDF.
        urls = self.response_urls(response)
        return (not any(self.is_supplementary_url(url) for url in urls)
                and not any(self.article_pdf_url_matches(url) and not self.article_pdf_url_matches(url, doi, **article_options) for url in urls)
                and any(self.article_pdf_url_matches(url, doi, **article_options) for url in urls))

    def bound_pdf_copy(self, final: str, response: Any, doi: str, article_options: dict) -> bool:
        """The bound PDF's own file served by the delivery host its address redirects
        to: the chain starts at this article's PDF, and the final address is on
        another host and keeps its file name (JAMA's articlepdf ->
        watermark02.silverchair.com/<the same name>.pdf, refused by the
        final-address rule although it was the article, 2026-11-02). Another
        article's file, an attachment or a login page has another name or stays
        on the publisher's own host."""
        def name(url: str) -> str:
            return unquote(urlparse(url).path).rsplit("/", 1)[-1].lower()

        own, host = name(final), urlparse(final).hostname
        return own.endswith(".pdf") and any(
            name(url) == own and urlparse(url).hostname != host
            and self.article_pdf_url_matches(url, doi, **article_options)
            for url in self.response_urls(response)[1:])

    @staticmethod
    def response_urls(response: Any) -> list[str]:
        """Read Playwright redirects or requests history without following links."""
        urls = [str(getattr(response, "url", "") or "")]
        urls.extend(str(getattr(hop, "url", "") or "") for hop in (getattr(response, "history", ()) or ()))
        request = getattr(response, "request", None)
        seen: set[int] = set()
        while request is not None and id(request) not in seen and len(seen) < 20:
            seen.add(id(request))
            urls.append(str(getattr(request, "url", "") or ""))
            request = getattr(request, "redirected_from", None)
        return urls
