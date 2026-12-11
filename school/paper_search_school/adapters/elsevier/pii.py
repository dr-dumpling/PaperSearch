"""Elsevier's article identifier (PII) in its addresses, and an article page on an Elsevier journal's own site."""

from __future__ import annotations

import re
from urllib.parse import unquote, urlparse


_ELSEVIER_FORMATTED_PII = re.compile(r"(S\d{4}-?\d{3}[\dX])(?:\(|%28)(\d{2})(?:\)|%29)(\d{5})-?([\dX])", re.I)


_PII = r"S\d{4}-?\d{3}[\dX]\(\d{2}\)\d{5}-?[\dX]"


_ELSEVIER_JOURNAL_ARTICLE = re.compile(
    rf"^/(?:journals/[^/]+/|(?:[^/]+/){{1,2}})?(?:article/(?:PII)?(?P<a>{_PII})(?:/(?P<av>fulltext|abstract|pdf|ppt))?"
    rf"|(?P<cv>fulltext|abstract|pdf)/(?P<c>{_PII})(?:\.pdf)?)/?$", re.I)


def elsevier_journal_article(url: str) -> tuple[str, str] | None:
    """``(formatted PII, view)`` for an article page on an Elsevier journal's own site.

    Cell Press, Gastroenterology, Osteoarthritis and Cartilage, The Lancet and
    other Elsevier journals are also served from their own hosts, e.g.
    ``https://www.gastrojournal.org/article/S0016-5085(24)00291-9/fulltext``,
    ``https://www.cell.com/cell-metabolism/fulltext/S1550-4131(25)00486-3``,
    ``https://www.cell.com/molecular-therapy-family/molecular-therapy/fulltext/S1525-0016(26)00767-7`` or
    ``https://www.thelancet.com/journals/lanrhe/article/PIIS2665-9913(25)00091-8/fulltext``.
    """
    parsed = urlparse(url or "")
    host = (parsed.hostname or "").lower()
    if parsed.scheme != "https" or host == "sciencedirect.com" or host.endswith(".sciencedirect.com"):
        return None
    match = _ELSEVIER_JOURNAL_ARTICLE.match(unquote(parsed.path))
    if not match:
        return None
    return match["a"] or match["c"], (match["av"] or match["cv"] or "").lower()


def extract_elsevier_pii(url: str) -> str:
    """Extract an Elsevier PII from article, retrieve, query, or signed asset URLs.

    The formatted form used by journal sites (``S1063-4584(22)00770-1``) is
    returned in ScienceDirect's compact form (``S1063458422007701``).
    """
    formatted = _ELSEVIER_FORMATTED_PII.search(url or "")
    if formatted:
        return "".join(formatted.groups()).replace("-", "").upper()
    for pattern in (
        r"/pii/([A-Z0-9]+)",
        r"/retrieve/pii/([A-Z0-9]+)",
        r"[?&]pii=([A-Z0-9]+)",
        r"1-s2\.0-([A-Z0-9]+)",
    ):
        match = re.search(pattern, url, flags=re.IGNORECASE)
        if match:
            return match.group(1)
    return ""
