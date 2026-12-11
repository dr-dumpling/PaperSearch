"""Network session management and HTTP helpers."""

from __future__ import annotations

import os
import threading
import time
from typing import Any

import requests
from requests.adapters import HTTPAdapter

from .log import get_logger

log = get_logger()

# Check SOCKS proxy support
try:
    import socks  # noqa: F401
    HAS_SOCKS = True
except ImportError:
    HAS_SOCKS = False

# The backend's one User-Agent for its own requests: a browser's, which sites answer as they answer a reader, ending in
# PaperSearch's name as PaperSearch gives it (src/config/constants.ts). Not another project's name.
USER_AGENT = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
    "AppleWebKit/537.36 (KHTML, like Gecko) "
    "Chrome/124.0 Safari/537.36 PaperSearch/0.4"
)


_thread_local = threading.local()


def configured_proxy(config: dict[str, Any] | None = None) -> str:
    """The one explicit proxy setting: SCHOOL_PROXY env > network_proxy config.

    HTTP_PROXY/HTTPS_PROXY are ignored: sessions run trust_env=False, and the
    package __init__ adds NO_PROXY='*' only in the IDE-proxy situation it was
    written for. Campus-bound traffic (Elsevier/Springer TDM entitlement is
    IP-based) must go through THIS setting or it egresses off-campus.
    """
    return os.environ.get("SCHOOL_PROXY") or (config or {}).get("network_proxy") or ""


def _new_pooled_session(proxies: dict[str, str] | None) -> requests.Session:
    session = requests.Session()
    session.trust_env = False
    adapter = HTTPAdapter(pool_connections=20, pool_maxsize=20, max_retries=0)
    session.mount("https://", adapter)
    session.mount("http://", adapter)
    session.headers.update({"User-Agent": USER_AGENT})
    if proxies:
        if not HAS_SOCKS and any(v.startswith("socks") for v in proxies.values()):
            log.warning("SOCKS proxy configured but PySocks not installed. Install: pip install requests[socks]")
        session.proxies = dict(proxies)
    return session


def thread_session(proxies: dict[str, str] | None = None) -> requests.Session:
    """A pooled Session owned by the calling thread.

    Batch downloads and batch validation run on a ThreadPoolExecutor.
    requests.Session is not documented as thread-safe, so handing every worker
    one shared session is not right -- but building a fresh session per request
    costs a TCP + TLS handshake per PDF, measured at 40 connections for a 40-PDF
    loopback run against 4 when the session is reused (#72).

    One session per thread gets both: connections are reused within a worker,
    and no session state is shared across workers.
    """
    key = tuple(sorted((proxies or {}).items())) or ("__direct__",)
    sessions = getattr(_thread_local, "sessions", None)
    if sessions is None:
        sessions = _thread_local.sessions = {}
    session = sessions.get(key)
    if session is None:
        session = _new_pooled_session(proxies)
        sessions[key] = session
    return session


def _get_session(config: dict[str, Any]) -> requests.Session:
    """A pooled session for the configured proxy, owned by the calling thread.

    Kept under its existing name because it is what the rest of the package
    calls, but it no longer hands the *same* object to every caller. `fetch`
    reaches it from the batch worker pools, so a module-level pool here meant one
    `requests.Session` behind every worker -- the shared-session question from
    #71 item 4. Delegating to `thread_session` fixes every caller at once,
    including any that is not obviously concurrent today.
    """
    return thread_session(proxy_dict(configured_proxy(config)))


def request_timeout(config: dict[str, Any]) -> tuple[int, int]:
    return (int(config.get("connect_timeout", 3)), int(config.get("read_timeout", 7)))


def proxy_dict(proxy: str | None) -> dict[str, str] | None:
    if not proxy:
        return None
    return {"http": proxy, "https": proxy}


def select_proxy_for_url(url: str, config: dict[str, Any]) -> str | None:
    # Some hosts rate-limit by egress IP, and every proxy user shares ONE exit
    # — so proxied requests get walled quickly (measured live on sci-hub.ru,
    # 2026-08-30: proxied = standing verification wall, direct = clean). These
    # hosts route DIRECT by default; ``direct_domains`` extends the set,
    # ``scihub_direct: false`` disables the behavior.
    from urllib.parse import urlparse

    try:
        host = (urlparse(url).hostname or "").lower()
    except Exception:
        host = ""
    direct_hosts = {"sci-hub.ru"}
    direct_hosts |= {str(d).lower().lstrip(".") for d in (config.get("direct_domains") or [])}
    if config.get("scihub_direct", True) and any(
        host == h or host.endswith("." + h) for h in direct_hosts if h
    ):
        return None

    explicit = configured_proxy(config)
    if explicit:
        return explicit
    return None


def fetch(
    url: str,
    config: dict[str, Any],
    *,
    headers: dict[str, str] | None = None,
    stream: bool = False,
    method: str = "GET",
) -> requests.Response:
    domain_rate_limit(url)
    host_concurrency_acquire(url, config)
    try:
        merged_headers = {"User-Agent": USER_AGENT}
        if headers:
            merged_headers.update(headers)
        session = _get_session(config)
        proxies = proxy_dict(select_proxy_for_url(url, config))
        return session.request(
            method,
            url,
            headers=merged_headers,
            timeout=request_timeout(config),
            proxies=proxies,
            allow_redirects=True,
            stream=stream,
        )
    finally:
        host_concurrency_release(url, config)


# ============================================================
# Per-domain rate limiting: max 1 request per domain per interval
# ============================================================
_domain_locks: dict[str, threading.Lock] = {}
_domain_last_request: dict[str, float] = {}
_DOMAIN_RATE_LIMIT = 0.5  # seconds between requests to same domain


def _extract_domain(url: str) -> str:
    from urllib.parse import urlparse
    try:
        return urlparse(url).netloc.lower()
    except Exception:
        return url


def domain_rate_limit(url: str) -> None:
    """Wait if needed to respect per-domain rate limit."""
    domain = _extract_domain(url)
    if not domain:
        return
    if domain not in _domain_locks:
        _domain_locks[domain] = threading.Lock()
    with _domain_locks[domain]:
        now = time.time()
        last = _domain_last_request.get(domain, 0)
        elapsed = now - last
        if elapsed < _DOMAIN_RATE_LIMIT:
            time.sleep(_DOMAIN_RATE_LIMIT - elapsed)
        _domain_last_request[domain] = time.time()


# ============================================================
# Per-host concurrency control (scimesh-style)
# ============================================================
_DEFAULT_HOST_CONCURRENCY: dict[str, int] = {
    "unpaywall.org": 3,
    "api.openalex.org": 5,
    "content.openalex.org": 3,
    "api.crossref.org": 5,
    "api.openaire.eu": 3,
    "doaj.org": 3,
    "api.semanticscholar.org": 3,
    "api.core.ac.uk": 3,
    "europepmc.org": 3,
    "www.ebi.ac.uk": 3,
    "arxiv.org": 2,
    "export.arxiv.org": 2,
    # Open-access PDFs by plain request in PaperSearch since 2026-12-07 (oaHosts.ts): two at once.
    "mdpi.com": 2,
    "springer.com": 2,
}

_host_semaphores: dict[str, threading.Semaphore] = {}


def _get_host_concurrency(host: str, config: dict[str, Any]) -> int:
    """Get max concurrent requests for a host."""
    custom = config.get("host_concurrency", {})
    if isinstance(custom, dict) and host in custom:
        return int(custom[host])
    # Match by suffix (e.g., "sci-hub.ru" matches default)
    for pattern, limit in _DEFAULT_HOST_CONCURRENCY.items():
        if host == pattern or host.endswith("." + pattern):
            return limit
    return 0


def host_concurrency_acquire(url: str, config: dict[str, Any]) -> None:
    """Acquire a per-host concurrency slot. Blocks if at limit."""
    host = _extract_domain(url)
    if not host:
        return
    limit = _get_host_concurrency(host, config)
    if limit <= 0:
        return
    if host not in _host_semaphores:
        _host_semaphores[host] = threading.Semaphore(limit)
    _host_semaphores[host].acquire()


def host_concurrency_release(url: str, config: dict[str, Any]) -> None:
    """Release a per-host concurrency slot."""
    host = _extract_domain(url)
    if not host:
        return
    if host in _host_semaphores:
        _host_semaphores[host].release()
