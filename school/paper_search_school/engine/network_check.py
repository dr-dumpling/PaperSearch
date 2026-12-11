"""Whether the network is down (``offline``), whether a browser run's failure may be the network's (``maybe_lost``),
and what it then is (``network_or_site``).

The DOI's lookup asks first: neither doi.org nor PubMed answering is the network gone, the paper ``network_unavailable``,
which a batch waits out and does again (the Mac's Wi-Fi gone for 100 s, 2026-11-17). A paper already in the browser when
the network went ended otherwise (wintest48, the user cutting the network: its PDF's requests answered
net::ERR_CONNECTION_CLOSED, its page went to Chrome's own error page, its PDF step ran out of time,
browser_operation_timeout, said 原因不明 · 中途卡住 and not done again). Such an end is the network's when the same check
then finds it gone; with the network there, it stays what it was.
"""
from __future__ import annotations

from typing import Any

#: PubMed's E-utilities, which answer whatever doi.org does.
_EINFO = "https://eutils.ncbi.nlm.nih.gov/entrez/eutils/einfo.fcgi"
#: A browser run's ends that a network gone gives too: its page budget or the driver's watch run out, the publisher's
#: site not reached.
_MAYBE_LOST = frozenset({"browser_operation_timeout", "browser_unresponsive", "publisher_unreachable"})


def offline() -> bool:
    """No answer at all, of any status, from doi.org or PubMed's E-utilities: the network is
    down. A DOI doi.org does not know is told apart from a network that reaches nothing."""
    import requests
    for url in ("https://doi.org/", _EINFO):
        try:
            requests.head(url, timeout=8, allow_redirects=False)
            return False
        except requests.RequestException:
            continue
    return True


#: The ends a site closing the connection gives, its page left on Chrome's error page: its PDF not had, its step's time
#: run out, its verification ended there (wt30: IEEE's getPDF.jsp and Karger's PDF, net::ERR_CONNECTION_CLOSED).
_CUT_BY_SITE = frozenset({"browser_operation_timeout", "pdf_not_captured", "download_failed", "request_failed",
                          "challenge_or_viewer_timeout", ""})


def network_or_site(result: dict[str, Any] | None, offline: Any = offline) -> str:
    """Why a browser run's failure ended when the network or the site may be behind it (``maybe_lost``):
    ``network_unavailable`` when the network is gone (``offline``), ``publisher_unreachable`` (网站出错) when the network
    answers and the page was left on Chrome's error page at an end of ``_CUT_BY_SITE``; "" when neither, the failure
    staying what it was (a page stuck with the network there is still 中途卡住)."""
    if not maybe_lost(result):
        return ""
    if offline():
        return "network_unavailable"
    artifacts = (result or {}).get("artifacts") or {}
    return "publisher_unreachable" if artifacts.get("chrome_error_page") and artifacts.get("state", "") in _CUT_BY_SITE else ""


def maybe_lost(result: dict[str, Any] | None) -> bool:
    """A browser run's failure the network may be behind: its page left on Chrome's own error page, or an end of
    ``_MAYBE_LOST``. Whether it was is ``offline``'s to say."""
    artifacts = (result or {}).get("artifacts")
    artifacts = artifacts if isinstance(artifacts, dict) else {}
    return bool(artifacts.get("chrome_error_page")) or artifacts.get("state") in _MAYBE_LOST
