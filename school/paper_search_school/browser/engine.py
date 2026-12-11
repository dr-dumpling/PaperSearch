"""Browser engine: the batch downloader's persistent browser (``get_persistent_context``) and whether a browser
backend can serve here (``is_available``), over the configured backend's Playwright API (backend.py: Chrome or
ego-lite, both through Patchright).

The shared per-thread browser, its tabs and the page helpers that once served the routes outside the batch downloader
went with those routes (0.9.2, nothing called them).
"""

from __future__ import annotations

import logging
from pathlib import Path
from typing import Any

from .backend import CHROME_MISSING, launch_persistent_context, resolve_backend

logger = logging.getLogger(__name__)


def _check_browser_backend(config: dict[str, Any] | None = None) -> bool:
    """True when the resolved backend can serve the Playwright API here.

    Chrome when installed; ego always (whether its remote
    debugging is on is checked, with a hint for the user, when the browser is
    attached).
    """
    from .backend import BACKEND_EGO, is_available

    backend = resolve_backend(config)
    return backend == BACKEND_EGO or is_available(backend, config)


def _build_browser_args(config: dict[str, Any] | None = None) -> list[str]:
    """Build Chromium launch args from config (proxy, flags, etc.)."""
    # HttpsFirstBalancedModeAutoEnable (user, 2026-11-28): Chrome 158 turns HTTPS-First's balanced mode on by
    # itself, and in a browser a program drives a school's login page on plain http (two schools' login pages: no
    # https there) is tried on https, blocked with ERR_BLOCKED_BY_CLIENT, and never opened on http.
    args = ["--disable-features=CrossOriginOpenerPolicy,HttpsFirstBalancedModeAutoEnable"]
    if config:
        proxy = config.get("browser_static_proxy", "")
        if proxy:
            args.append(f"--proxy-server={proxy}")
    return args


def get_persistent_context(
    profile_dir: str | Path,
    config: dict[str, Any] | None = None,
):
    """Get or create a persistent browser context for fingerprint consistency.

    Unlike launch() + cookie restore, persistent context preserves:
    - Browser fingerprint (canvas, WebGL, audio, fonts)
    - Cookies and localStorage across restarts
    - Login sessions without re-authentication

    This is the recommended approach for publisher sessions that need
    stable identity across multiple download runs.
    """
    if not _check_browser_backend(config):
        raise RuntimeError(f"no browser backend available: {CHROME_MISSING}")

    headless = False
    humanize = True
    if config:
        headless = config.get("browser_headless", False)
        humanize = config.get("browser_humanize", True)

    args = _build_browser_args(config)
    profile_path = Path(profile_dir)
    profile_path.mkdir(parents=True, exist_ok=True)

    ctx = launch_persistent_context(
        str(profile_path),
        headless=headless,
        humanize=humanize,
        args=args,
        config=config,
    )
    logger.info(f"browser_engine: persistent context ready at {profile_path}")
    return ctx


def is_available(config: dict[str, Any] | None = None) -> bool:
    """Check if the resolved browser backend is available (importable)."""
    return _check_browser_backend(config)
