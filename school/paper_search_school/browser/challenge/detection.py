"""Browser-independent verification-page recognition from observed page data.

These predicates do not read the browser, wait, report progress or decide
article access. The caller checks explicit publisher blocks before the broader
path/text predicates. No match means no recognised challenge, not verified
access or a successfully completed check.
"""
from __future__ import annotations

from urllib.parse import urlparse


CHALLENGE_TITLES = ("just a moment", "请稍候")
_TEXT_MARKERS = (
    "just a moment",
    "attention required",
    "verify you are human",
    "checking your browser",
    "verifying your request",
    "automated-traffic protection",
    "are you a robot",
    "please confirm you are a human",
    "confirm that you are not a robot",
)
_CLOUDFLARE_MARKERS = (
    "ray id:",
    "security verification",
    "security service",
    "not a robot",
    "安全验证", 
)


def looks_like_challenge(url: str, title: str) -> bool:
    """Recognise an interstitial without requiring a DOM/body read.

    Reading the body of an active check can interfere with it. In particular,
    'Attention Required! | Cloudflare' is not this lightweight shell: the engine
    must first check whether it is an explicit block.
    """
    url = str(url or "").lower()
    return ("__cf_chl" in url or "/cdn-cgi/challenge-platform/" in url
            or str(title or "").strip().lower().startswith(CHALLENGE_TITLES))


def is_challenge_path(url: str) -> bool:
    """Verification routes, excluding links in queries and article topic paths. CNKI's "安全验证"
    page, ``kns.cnki.net/verify/home?captchaType=…`` (AJ-Captcha: a puzzle to slide or words to
    click), on any of its hosts (2026-12-06)."""
    parsed = urlparse(url)
    path = parsed.path.lower()
    host = (parsed.hostname or "").lower()
    if (host == "cnki.net" or host.endswith(".cnki.net")) and path.startswith("/verify/"):
        return True
    return "/crawlprevention/" in path or path == "/captcha" or path.startswith("/captcha/")


def continues_manual_challenge(title: str) -> bool:
    """An already recognised image challenge keeps its title between puzzle steps."""
    return str(title or "").strip().lower() == "human verification"


def has_challenge_text(title: str, text: str) -> bool:
    """Recognise verification wording after explicit access blocks are excluded."""
    haystack = f"{title} {text}".lower()
    if str(title or "").strip().lower() == "human verification":
        body = " ".join(str(text or "").lower().split())
        # Image-only verification screens can expose no body text until the
        # user presses Begin. Keep the exact interstitial title requirement:
        # an article discussing human verification is not a challenge.
        if body in {"", "begin", "begin english"}:
            return True
        if "complete the security check" in body and "you are not a bot" in body:
            return True
    return (any(marker in haystack for marker in _TEXT_MARKERS)
            or ("cloudflare" in haystack
                and any(marker in haystack for marker in _CLOUDFLARE_MARKERS)))
