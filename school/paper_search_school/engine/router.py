"""PDF routing: a publisher profile's PDF candidates for an article, in order (the adapter's own derived from the
DOI and page, the profile's source-path and DOI templates, then the links found on the page), and which addresses are
PDFs or supplementary files.

Generic: each publisher's own address rules are its adapter's (adapters/<publisher>), reached through the
profile-level hooks of ``adapters/base.py`` (``profile_pdf_candidates``, ``profile_pdf_candidate_url``,
``keeps_pdf_candidate``, ``names_supplement``, ``belongs_to_article``).
"""

from __future__ import annotations

import html
import re
from collections.abc import Sequence
from urllib.parse import parse_qs, quote, unquote, urljoin, urlparse, urlunparse

from bs4 import BeautifulSoup

from ..publishers.profiles import PublisherProfile

PDF_LINK_TEXT_MARKERS = ("pdf", "download pdf", "full text pdf", "view pdf")
PDF_URL_MARKERS = (".pdf", "/pdf", "/epdf", "/pdfdirect", "/pdfft", "download=true")
# Open Journal Systems' galley file: /<journal>/article/download/<article>/<galley>[/<file>],
# an address with no "pdf" in it. Its citation_pdf_url and the galley's Download link are this
# address; the article's "View PDF" (/article/view/<article>/<galley>) is a page around the PDF
# (Via Medica's Reports of Practical Oncology and Radiotherapy: the click ended on that page and
# nothing was tried after it, 2026-11-23). The article part can be the article's name instead of
# its number (Fringe Global's JSIHS: /article/download/ai-and-edge-analytics-.../239/1341, 2026-11-24).
GALLEY_DOWNLOAD_PATH = re.compile(r"/article/download/[^/]+/\d+(?:/\d+)?/?$")
# An Open Journal Systems article page or its galley's page: /article/view/<article>[/<galley>].
OJS_VIEW_PATH = re.compile(r"/article/view/([^/]+)(?:/\d+)?/?$")
# bepress Digital Commons' file: /cgi/viewcontent.cgi?article=<n>&context=<journal>, its
# bepress_citation_pdf_url (Osgoode Hall Law Journal: not taken as a PDF address, 2026-11-24).
VIEWCONTENT_PATH = re.compile(r"/cgi/viewcontent\.cgi$")
# Platform paths that serve the article's file with no "pdf" in them.
PLATFORM_FILE_PATH = re.compile(f"{GALLEY_DOWNLOAD_PATH.pattern}|{VIEWCONTENT_PATH.pattern}")
PDF_JS_DEFAULT_URL_RE = re.compile(
    r"PDFViewerApplicationOptions\.set\(\s*['\"]defaultUrl['\"]\s*,\s*['\"]([^'\"]+)['\"]",
    flags=re.IGNORECASE,
)


def discover_pdf_candidates_from_html(html_text: str, source_url: str) -> list[str]:
    """Extract likely PDF URLs from publisher HTML without committing to a provider."""
    candidates: list[str] = []
    soup = BeautifulSoup(html_text, "lxml")

    for meta in soup.find_all("meta"):
        key = _clean(meta.get("name") or meta.get("property") or meta.get("itemprop")).lower()
        content = _clean(meta.get("content"))
        if content and ("citation_pdf_url" in key or key.endswith("pdf_url") or key == "pdf_url"):
            _append_candidate(candidates, content, source_url=source_url)
            _append_query_pdf_candidates(candidates, content, source_url=source_url)

    for node in soup.find_all(["a", "link", "iframe", "embed", "object"]):
        target = _clean(node.get("href") or node.get("src") or node.get("data"))
        if not target:
            continue
        label = _clean(
            " ".join(
                filter(
                    None,
                    [node.get_text(" ", strip=True), node.get("title"), node.get("aria-label")],
                )
            )
        ).lower()
        content_type = _clean(node.get("type")).lower()
        lower_target = target.lower()
        if (
            any(marker in lower_target for marker in PDF_URL_MARKERS)
            or any(marker in label for marker in PDF_LINK_TEXT_MARKERS)
            or "pdf" in content_type
        ):
            _append_candidate(candidates, target, source_url=source_url)
            _append_query_pdf_candidates(candidates, target, source_url=source_url)

    for script in soup.find_all("script"):
        text = script.string if script.string is not None else script.get_text(" ", strip=False)
        for match in PDF_JS_DEFAULT_URL_RE.finditer(str(text or "")):
            target = html.unescape(match.group(1))
            if any(marker in target.lower() for marker in PDF_URL_MARKERS):
                _append_candidate(candidates, target, source_url=source_url)
                _append_query_pdf_candidates(candidates, target, source_url=source_url)

    return candidates


def build_pdf_candidates(
    profile: PublisherProfile,
    doi: str,
    *,
    source_url: str = "",
    discovered_urls: Sequence[str] = (),
) -> list[str]:
    """Build ordered, de-duplicated official PDF candidates for a publisher profile."""
    adapter = _adapter_class(profile)
    candidates: list[str] = []
    for url in adapter.profile_pdf_candidates(doi, source_url):
        _append_candidate(candidates, url)

    _append_source_path_candidates(candidates, profile, doi, source_url)

    for url in profile.pdf_urls(doi):
        _append_candidate(candidates, url)

    for url in discovered_urls:
        if not _clean(url):
            continue
        if is_supplementary_url(profile, url):
            continue
        if not is_pdf_candidate_url(profile, url):
            continue
        if not belongs_to_current_article(profile, url, doi=doi, source_url=source_url):
            continue
        _append_candidate(candidates, url, source_url=source_url)

    return [url for url in candidates if adapter.keeps_pdf_candidate(profile, url, doi)]


def _adapter_class(profile: PublisherProfile):
    """The publisher's adapter class, for its profile-level rules. Imported here:
    adapter modules import this one."""
    from ..adapters.base import adapter_class_for

    return adapter_class_for(profile)


def is_pdf_candidate_url(profile: PublisherProfile, url: str) -> bool:
    verdict = _adapter_class(profile).profile_pdf_candidate_url(url)
    if verdict is not None:
        return verdict
    lower = url.lower()
    return (lower.endswith(".pdf") or any(marker.lower() in lower for marker in profile.pdf_url_markers)
            or bool(PLATFORM_FILE_PATH.search(urlparse(url).path)))


# Supplementary-file paths used the same way across publishers (ACS, SAGE,
# T&F, JAMA, LWW "/suppl/", Wiley "/supinfo/" and "downloadSupplement"),
# plus site CMS uploads (user guides, brochures).
_UNIVERSAL_SUPPLEMENT_MARKERS = ("/suppl/", "/supinfo/", "downloadsupplement", "/wp-content/")
# A supplement issue in the path ("/article-pdf/28/Supplement_11/suag119.023/...",
# a journal's supplement issue on Oxford Academic, 2026-11-01) names the issue,
# not supplementary material: it is left out before the publisher's markers.
_ISSUE_SUPPLEMENT = re.compile(r"/supplement[_-]?\d+/")


def is_supplementary_url(profile: PublisherProfile, url: str) -> bool:
    lower = url.lower()
    if any(marker in unquote(lower) for marker in _UNIVERSAL_SUPPLEMENT_MARKERS):
        return True
    adapter = _adapter_class(profile)
    if adapter.unquotes_supplement_urls:
        lower = unquote(lower)
    if adapter.names_supplement(lower):
        return True
    lower = _ISSUE_SUPPLEMENT.sub("/", lower)
    return any(marker.lower() in lower for marker in profile.supplementary_url_markers)


def belongs_to_current_article(profile: PublisherProfile, url: str, *, doi: str, source_url: str = "") -> bool:
    verdict = _adapter_class(profile).belongs_to_article(url, doi, source_url)
    return True if verdict is None else verdict


def _append_source_path_candidates(
    candidates: list[str],
    profile: PublisherProfile,
    doi: str,
    source_url: str,
) -> None:
    normalized = _clean(source_url)
    if not normalized:
        return
    parsed = urlparse(normalized)
    host = (parsed.hostname or "").lower()
    source_path = parsed.path.rstrip("/")
    if parsed.scheme not in {"http", "https"} or not host or not source_path:
        return
    for template in profile.pdf_source_path_templates:
        domain = template.domain.lower()
        if host != domain and not host.endswith(f".{domain}"):
            continue
        path_prefix = _clean(template.path_prefix)
        if path_prefix and not source_path.startswith(path_prefix):
            continue
        candidate_path = _format_template(
            template.path_template,
            doi=doi,
            source_path=source_path,
            source_path_after_prefix=source_path[len(path_prefix):].lstrip("/") if path_prefix else source_path.lstrip("/"),
        )
        if not candidate_path:
            continue
        parsed_candidate = urlparse(candidate_path)
        if parsed_candidate.scheme in {"http", "https"}:
            _append_candidate(candidates, candidate_path)
            continue
        if not candidate_path.startswith("/"):
            candidate_path = f"/{candidate_path}"
        _append_candidate(candidates, urlunparse((parsed.scheme, parsed.netloc, candidate_path, "", "", "")))


def _format_template(
    template: str,
    *,
    doi: str,
    source_path: str = "",
    source_path_after_prefix: str = "",
) -> str:
    doi_suffix = doi.split("/", 1)[-1] if "/" in doi else doi
    return template.format(
        doi=doi,
        doi_quoted=quote(doi, safe=""),
        doi_suffix=doi_suffix,
        doi_suffix_quoted=quote(doi_suffix, safe=""),
        source_path=source_path,
        source_path_quoted=quote(source_path, safe="/"),
        source_path_after_prefix=source_path_after_prefix,
        source_path_after_prefix_quoted=quote(source_path_after_prefix, safe="/"),
    )


def _append_candidate(candidates: list[str], candidate: str | None, *, source_url: str = "") -> None:
    normalized = _clean(candidate)
    if not normalized:
        return
    if source_url:
        normalized = urljoin(source_url, normalized)
    parsed = urlparse(normalized)
    if parsed.scheme not in {"http", "https"} or not parsed.netloc:
        return
    if normalized not in candidates:
        candidates.append(normalized)


def _append_query_pdf_candidates(candidates: list[str], candidate: str, *, source_url: str) -> None:
    absolute = urljoin(source_url, _clean(candidate))
    parsed = urlparse(absolute)
    for key, values in parse_qs(parsed.query, keep_blank_values=True).items():
        if _clean(key).lower() not in {"file", "pdf", "src", "url"}:
            continue
        for value in values:
            if any(marker in value.lower() for marker in PDF_URL_MARKERS):
                _append_candidate(candidates, value, source_url=absolute)


def _clean(value: object) -> str:
    return re.sub(r"\s+", " ", str(value or "")).strip()
