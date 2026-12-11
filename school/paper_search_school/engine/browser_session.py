"""The downloader's browser (``d.browser_session``): the persistent browser context launched (its profile, a
proxy of its own, a visible browser for a login by hand, the publisher's saved cookies put back) and the launch's
record for the first article in it; which browser it is; the proxy each context goes through; cookies handed from
a closing context to the next one, the publisher's session saved after a PDF, and one login whose cookies the
workers of a run share (a copy of the browser profile for each).

Plan §5.4, the Downloader's own part: built with the article and the web page."""

from __future__ import annotations

import json
import shutil
import time
from pathlib import Path
from typing import Any
from urllib.parse import urlparse

from .batch_common import DownloadResult, _resolve_profile_dir, logger




class BrowserSession:
    """The downloader's browser (see the module)."""

    def __init__(self, article: Any, webpage: Any) -> None:
        self.article = article
        self.webpage = webpage
        #: Which browser and version the articles run in (ADR 0013): set when it launches.
        self.browser: dict = {}
        #: The launch's record (``browser_start``), kept for the first article that runs in it.
        self.browser_start: dict | None = None
        # Maps id(context) → proxy string so _fetch_pdf_url can look up the
        # egress proxy for a page's context and pass it to requests.get().
        self.context_proxy: dict[int, str] = {}
        # Cookies exported from a closing browser context, re-injected into the
        # next one when browser_restart_every segments a long run. Session
        # cookies (no Expires) do not survive a persistent-context restart on
        # disk, so the hand-off must go through memory.
        self._handoff_cookies: list[dict[str, Any]] | None = None

    @property
    def adapter(self) -> Any:
        """The current article's adapter (the one Places asks the downloader for)."""
        return self.article.places.adapter

    def launch_context(self, profile_dir: str | Path | None = None, *, proxy: str | None = None,
                        relaunch: str = ""):
        """The persistent browser context; ``relaunch``: why the item's first
        browser was replaced (kept for the item's record with the launch's own)."""
        from ..browser import watchdog
        from ..browser.driver import close_on_error
        from ..browser.engine import get_persistent_context

        watchdog.install()

        profile_path = _resolve_profile_dir(self.article.settings.config, profile_dir)
        profile_path.mkdir(parents=True, exist_ok=True)
        # Overlay a per-launch proxy without mutating the shared config object.
        config = dict(self.article.settings.config)
        if proxy:
            config["browser_static_proxy"] = proxy
        if self.article.settings.require_interactive_browser:
            # This flow drives a manual SSO/2FA login, which a headless browser
            # cannot complete. The institutional downloader this replaced was
            # always visible, so keep it that way regardless of the config.
            if config.get("browser_headless"):
                logger.info(
                    "require_interactive_browser: forcing a visible browser "
                    "(browser_headless=%s) for the interactive login",
                    config.get("browser_headless"),
                )
            config["browser_headless"] = False
        started = time.time()
        ctx = get_persistent_context(profile_path, config)
        with close_on_error(ctx.close):
            self._prepare_context(ctx, config, started, relaunch, proxy)
        return ctx

    def _prepare_context(self, ctx: Any, config: dict, started: float, relaunch: str, proxy: str | None) -> None:
        from ..browser import backend as browser_backend
        from ..browser.challenge.local.interaction import prepare_context
        prepare_context(ctx)
        self.browser_start = {**dict(getattr(browser_backend, "LAST_LAUNCH", {}) or {}),
                               "seconds": round(time.time() - started, 1), **({"relaunch": relaunch} if relaunch else {})}
        from ..browser.backend import browser_info
        # Which browser and version this article ran in (ADR 0013).
        self.browser = browser_info(config)
        from ..browser.preview import ensure_enabled
        ensure_enabled(ctx, config)
        if self.article.settings.profile.base_domains:
            # Chromium drops session cookies when its process exits. Reuse the
            # existing publisher-only cache without overwriting live values.
            from ..browser.cookies import _restore_cookies_to_context
            _restore_cookies_to_context(ctx, config, preserve_existing=True)
        # Record the binding so _fetch_pdf_url can route plain-HTTP requests
        # through the same proxy as this context's browser traffic.
        if proxy:
            self.context_proxy[id(ctx)] = proxy

    @staticmethod
    def browser_start_line(start: dict) -> str:
        """``browser_start``'s detail: "profile free; launch 3.1 s", or the holder,
        the wait for it and its release, and a relaunch's reason."""
        holder = str(start.get("holder") or "")
        parts = [f"relaunch: {start['relaunch']}"] if start.get("relaunch") else []
        if start.get("chrome_sandbox_off"):
            parts.append(f"Chrome's own sandbox off: {start['chrome_sandbox_off']}")
        if holder and holder != "free":
            parts.append(f"profile {holder}, waited {start.get('waited', 0)} s, "
                         + ("released" if start.get("released") else "still held"))
        elif holder:
            parts.append("profile free")
        parts.append(f"launch {start.get('seconds', 0)} s")
        return "; ".join(parts)

    def prepare_worker_profile(self, source: Path, target: Path) -> Path:
        if target.exists():
            shutil.rmtree(target, ignore_errors=True)
        target.parent.mkdir(parents=True, exist_ok=True)
        if not source.exists():
            target.mkdir(parents=True, exist_ok=True)
            return target
        ignored_names = {
            "SingletonCookie",
            "SingletonLock",
            "SingletonSocket",
            "BrowserMetrics",
            "Cache",
            "Code Cache",
            "Crashpad",
            "DawnCache",
            "GPUCache",
            "GrShaderCache",
            "ShaderCache",
        }

        def ignore(_directory: str, names: list[str]) -> set[str]:
            return {name for name in names if name in ignored_names}

        try:
            shutil.copytree(source, target, ignore=ignore)
        except Exception:
            target.mkdir(parents=True, exist_ok=True)
        return target

    def login_and_export_cookies(self, run_dir: Path, profile_dir: Path) -> list[dict]:
        """Login once and export cookies for all workers to share.

        This ensures the user only needs to complete SSO/login once,
        while each worker still gets its own browser fingerprint.

        Returns list of cookies that can be injected via context.add_cookies().
        """
        cookie_cache = run_dir / "shared_cookies.json"

        # Check for cached cookies from previous run
        if cookie_cache.exists():
            try:
                cookies = json.loads(cookie_cache.read_text(encoding="utf-8"))
                if cookies and isinstance(cookies, list):
                    self.article.events.event(None, "shared_cookies_loaded", f"{len(cookies)} cookies from cache")
                    return cookies
            except Exception:
                pass

        # Launch a dedicated login context
        self.article.events.event(None, "login_phase_start", "Launching browser for authentication...")
        context = self.launch_context(profile_dir=profile_dir)
        try:
            # Navigate to the publisher's institutional login page
            login_url = self._get_login_url()
            if not login_url:
                return []

            page = context.new_page()
            try:
                page.goto(login_url, wait_until="domcontentloaded", timeout=30000)
                # Wait for user to complete login
                login_timeout = self.article.settings.login_timeout_sec
                self.article.events.event(None, "login_waiting", f"Complete login in browser (timeout={login_timeout}s)")
                print(f"\n  🔐 Complete login in the browser window")
                print(f"     Timeout: {login_timeout}s")
                print(f"     Cookies will be shared with all download workers\n")

                deadline = time.time() + login_timeout
                while time.time() < deadline:
                    time.sleep(1)
                    try:
                        current_url = page.url
                    except Exception:
                        break
                    # Check if login is complete
                    if self._looks_like_logged_in(page, current_url):
                        break

                # Export cookies
                cookies = context.cookies()
                if cookies:
                    cookie_cache.write_text(
                        json.dumps(cookies, ensure_ascii=False, indent=2),
                        encoding="utf-8",
                    )
                    self.article.events.event(None, "shared_cookies_exported", f"{len(cookies)} cookies saved")
                    print(f"  ✅ Login successful! Exported {len(cookies)} cookies for {len(cookies)} workers")
                return cookies
            finally:
                try:
                    page.close()
                except Exception:
                    pass
        finally:
            try:
                context.close()
            except Exception:
                pass

    def inject_cookies(self, context: Any, cookies: list[dict]) -> None:
        """Inject previously exported cookies into a context (Playwright add_cookies).

        Used by the IP-rotation path: login once in one context, then spread the
        session cookies across per-proxy contexts so each can reuse the login
        without the user re-authenticating. ``add_cookies`` is a no-op when the
        context is already authenticated for those domains.
        """
        if not cookies:
            return
        try:
            context.add_cookies(cookies)
        except Exception as exc:
            self.article.events.event(None, "cookie_inject_failed", f"{type(exc).__name__}: {exc}")

    def _get_login_url(self) -> str:
        """The page the proxy pool's one login per exit address opens: the profile's
        or its adapter's ``login_url``, else the publisher's own site (its article
        address, else its first domain). The upstream guess "https://www.<name>.com/"
        was mostly another site; the step itself is kept (the user, 2026-11-02)."""
        profile = self.article.settings.profile
        # Profiles carry no login_url field today; an extension profile may add one.
        login_url = getattr(profile, "login_url", "") or self.adapter.login_url()
        if login_url:
            return login_url
        host = urlparse(str(getattr(profile, "article_url_template", "") or "")).hostname or ""
        if not host or host in ("doi.org", "dx.doi.org"):
            host = next(iter(getattr(profile, "base_domains", ()) or ()), "")
        return f"https://{host}/" if host else ""

    def _looks_like_logged_in(self, page: Any, current_url: str) -> bool:
        """Check if the page looks like a successful login."""
        url_lower = current_url.lower()
        # If we're no longer on a login/CAS page, consider it done
        if not any(kw in url_lower for kw in ("login", "cas", "sso", "signin", "sign-in")):
            return True
        # Check for SSO-specific indicators
        title = self.webpage.controls.title(page).lower()
        return any(kw in title for kw in ("登录成功", "welcome", "dashboard"))

    def save_publisher_session(self, page: Any, result: DownloadResult) -> None:
        if not self.article.settings.profile.base_domains:
            return
        try:
            from ..browser.cookies import merge_cookies, PUBLISHER_DOMAINS
            # Declared hosts admit new publishers; known publisher parents
            # retain legitimate cookies such as .acs.org for pubs.acs.org.
            domains = set(self.article.settings.profile.base_domains)
            domains.update(domain for domain in PUBLISHER_DOMAINS
                           if any(host == domain or host.endswith("." + domain)
                                  for host in self.article.settings.profile.base_domains))
            merge_cookies(page.context.cookies(), self.article.settings.config, publisher_domains=tuple(domains))
            self.article.events.event(result, "publisher_session_saved")
        except Exception:
            # The PDF is still valid, but reuse must not silently claim success.
            self.article.events.event(result, "publisher_session_save_failed")
            logger.warning("publisher_session_save_failed")

    def apply_handoff_cookies(self, context: Any) -> None:
        """Inject cookies exported from the previous context (segment restarts)."""
        cookies = self._handoff_cookies
        if not cookies:
            return
        try:
            context.add_cookies(cookies)
            logger.info("Restored %d cookies from previous browser context", len(cookies))
        except Exception as exc:
            logger.warning("Cookie hand-off injection failed: %s", exc)
        finally:
            self._handoff_cookies = None

    def export_handoff_cookies(self, context: Any) -> None:
        """Snapshot cookies before a context closes so the next one stays logged in."""
        try:
            self._handoff_cookies = context.cookies()
        except Exception:
            self._handoff_cookies = None
