"""Browser backends: Chrome (default) or ego-lite, both driven by Patchright.

Two backends are supported, selected by the ``browser_backend`` config key:

* ``chrome`` (default) — the user's installed, self-updating Google Chrome
  (Microsoft Edge when there is no Chrome), launched with a profile of its own by Patchright
  (Playwright with Chromium's automation traces removed). Only Chrome's public
  switches: automated clicks do not activate its window, and the default
  switches keep a covered window rendering, so it needs no helper.
* ``ego`` — the user's own, already running ego-lite browser (a Chromium
  fork), reached over the Chrome DevTools Protocol with Patchright's
  ``connect_over_cdp``. The user turns this on once (ego keeps it in Local
  State, devtools.remote_debugging.user-enabled) at
  ``chrome://inspect/#remote-debugging`` ("Allow remote debugging for this
  browser instance"); ego then writes ``DevToolsActivePort`` in its user data
  directory. The same engine and adapters run on it, with the user's logins.
  The package only ever sees and closes the tabs it opened (and their popups),
  never closes the browser, and does not save or restore cookies there.

The retired values ``camoufox``, ``patchright`` and ``cloakbrowser`` are
accepted for old configs, logged once, and mapped to ``chrome``; the config
file is left as it is.
"""

from __future__ import annotations

import json
import logging
import os
import re
import shutil
import sys
import time
from pathlib import Path
from typing import Any

from .chrome_switches import accept_languages, no_code_sign_clone_on_macos, outer_sandbox
# Compatibility exports: existing launchers and cold-start tooling use these names.
# Their implementation is owned solely by profiles.py.
from .profiles import (
    PROFILE_RELEASE_TIMEOUT_SEC,
    SESSION_COOKIES_FILE,
    SESSION_COOKIES_MAX_AGE_SEC,
    _lock_file_held,
    _pid_alive,
    _profile_owner_pid,
    _restore_session_cookies,
    _save_session_cookies,
    cross_site_login,
    profile_holder,
    school_login_hosts,
    wait_for_profile_release,
)

logger = logging.getLogger(__name__)

BACKEND_CHROME = "chrome"
BACKEND_EGO = "ego"
#: A Chrome the user started: connected over its remote debugging port, not launched.
BACKEND_ATTACH = "attach"
# The browser and version the last launch in this process used (browser_info).
_launched: dict[str, str] = {}
DEFAULT_BACKEND = BACKEND_CHROME
SUPPORTED_BACKENDS = (BACKEND_CHROME, BACKEND_EGO, BACKEND_ATTACH)
_RETIRED_BACKENDS = ("camoufox", "patchright", "cloakbrowser")
_retired_noted: set[str] = set()

# Chrome keeps its own profile, never the profile of the user's everyday Chrome.
CHROME_PROFILE_SUFFIX = "-chrome"
CHROME_DOWNLOAD_URL = "https://www.google.com/chrome/"
CHROME_MISSING = (f"Neither Google Chrome nor Microsoft Edge was found: install Chrome from {CHROME_DOWNLOAD_URL} "
                  "(or set chrome_executable to the path of a Chrome installed elsewhere)")
# What a download or CNKI search ends with when neither is found: the front end names it 需要安装 Chrome (2026-12-07).
BROWSER_MISSING = "browser_missing"
# The Chrome version this release was tested with (0.9.2: the Windows release runs'; the Mac's ran 158). A browser on
# an older engine (its major version, the Chromium one, the same numbering in Chrome and Edge) is reported.
TESTED_CHROME = "157.0.8103.81"


class EgoUnavailable(RuntimeError):
    """The running ego-lite browser cannot be reached over remote debugging."""


class AttachUnavailable(RuntimeError):
    """The Chrome named by ``browser_attach_url`` cannot be reached over remote debugging."""


EGO_CONNECT_TIMEOUT_MS = 90_000  # the user may have to approve the connection in ego
EGO_START_TIMEOUT_SEC = 45.0
# Shorter than ego's: a Chrome started with --remote-debugging-port answers at once.
ATTACH_CONNECT_TIMEOUT_MS = 30_000


# ---------------------------------------------------------------------------
# Availability / resolution
# ---------------------------------------------------------------------------

def attach_url(config: dict[str, Any] | None = None) -> str:
    """The remote-debugging address of a Chrome the user started, or "" (config ``browser_attach_url``)."""
    return str((config or {}).get("browser_attach_url") or "").strip()


def attach_endpoint(config: dict[str, Any] | None = None) -> str:
    """``attach_url`` as a CDP endpoint: a bare ``host:port`` gets ``http://``."""
    url = attach_url(config)
    if url and "://" not in url:
        return "http://" + url
    return url


def ego_user_data_dir(config: dict[str, Any] | None = None) -> Path:
    """ego-lite's user data directory (config ``ego_user_data_dir`` overrides)."""
    configured = str((config or {}).get("ego_user_data_dir") or "").strip()
    if configured:
        return Path(configured).expanduser()
    if sys.platform == "darwin":
        return Path.home() / "Library" / "Application Support" / "Citro Labs" / "ego lite"
    if os.name == "nt":
        return Path(os.environ.get("LOCALAPPDATA", str(Path.home()))) / "Citro Labs" / "ego lite" / "User Data"
    return Path.home() / ".config" / "Citro Labs" / "ego lite"


def find_ego_app(config: dict[str, Any] | None = None) -> Path | None:
    """The ego-lite application (config ``ego_app`` overrides)."""
    configured = str((config or {}).get("ego_app") or "").strip()
    candidates = [Path(configured).expanduser()] if configured else [
        Path.home() / "Applications" / "ego lite.app",
        Path("/Applications/ego lite.app"),
    ]
    return next((c for c in candidates if c.exists()), None)


def ego_app_version(config: dict[str, Any] | None = None) -> str:
    """ego lite's own version (its Info.plist); the user's browser, recorded, not pinned (ADR 0013)."""
    app = find_ego_app(config)
    if app is None:
        return ""
    import plistlib

    try:
        with open(app / "Contents" / "Info.plist", "rb") as handle:
            return str(plistlib.load(handle).get("CFBundleShortVersionString") or "")
    except (OSError, plistlib.InvalidFileException):
        return ""


def ego_running(config: dict[str, Any] | None = None) -> bool:
    """Whether ego holds its user data directory (Chromium's SingletonLock)."""
    pid = _profile_owner_pid(str(ego_user_data_dir(config)))
    return pid is not None and _pid_alive(pid)


def _start_ego(config: dict[str, Any] | None) -> bool:
    """Open the user's ego normally and wait for its remote-debugging port.

    Remote debugging is a saved ego setting, so a fresh start opens the port
    again and rewrites DevToolsActivePort. Returns True when it did.
    """
    import subprocess

    app = find_ego_app(config)
    if app is None:
        return False
    port_file = ego_user_data_dir(config) / "DevToolsActivePort"
    started = time.time()
    command = ["open", "-a", str(app)] if sys.platform == "darwin" else [str(app)]
    logger.info("browser_backend: ego-lite is not running; starting it")
    subprocess.Popen(command, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True)
    while time.time() - started < EGO_START_TIMEOUT_SEC:
        time.sleep(1)
        try:
            if port_file.stat().st_mtime >= started - 1 and ego_endpoint(config):
                return True
        except OSError:
            continue
    return False


def ego_endpoint(config: dict[str, Any] | None = None) -> str | None:
    """WebSocket endpoint from ego's DevToolsActivePort, or None when remote debugging is off."""
    try:
        lines = (ego_user_data_dir(config) / "DevToolsActivePort").read_text().split()
    except OSError:
        return None
    if len(lines) < 2 or not lines[0].isdigit() or not lines[1].startswith("/devtools/"):
        return None
    return f"ws://127.0.0.1:{lines[0]}{lines[1]}"


def find_chrome(config: dict[str, Any] | None = None) -> Path | None:
    """The browser of the ``chrome`` backend: the installed Google Chrome, or
    Microsoft Edge when there is no Chrome (user, 2026-12-05: the same engine,
    driven the same way; Chrome first when both are there).

    Config ``chrome_executable`` (the path of a Chrome, or an Edge, installed
    elsewhere) overrides. The browser is the user's stable, self-updating one;
    the backend runs it with a profile of its own.
    """
    configured = str((config or {}).get("chrome_executable") or "").strip()
    if configured:
        path = Path(configured).expanduser()
        return path if path.exists() else None
    return next((path for _, path in _browser_candidates() if path.exists()), None)


def windows_program_roots(environ: Any) -> list[str]:
    """Where Windows programs install themselves: Program Files, Program Files (x86) (Edge's place) and the
    user's LOCALAPPDATA. Started with part of its parent's environment only (an MCP client passes PROGRAMFILES on
    and not PROGRAMFILES(X86), 2026-12-07), it still looks in both Program Files folders of the system drive."""
    drive = environ.get("SYSTEMDRIVE") or "C:"
    roots = (environ.get("PROGRAMFILES") or f"{drive}\\Program Files",
             environ.get("PROGRAMFILES(X86)") or f"{drive}\\Program Files (x86)",
             environ.get("LOCALAPPDATA") or "")
    return list(dict.fromkeys(root for root in roots if root))


def _browser_candidates() -> list[tuple[str, Path]]:
    """Where the browsers install themselves, in the order they are taken: Google Chrome, then Microsoft Edge."""
    if sys.platform == "darwin":
        bases = ("/Applications", str(Path.home() / "Applications"))
        return [(name, Path(base) / f"{name}.app" / "Contents" / "MacOS" / name)
                for name in ("Google Chrome", "Microsoft Edge") for base in bases]
    if sys.platform == "win32":
        roots = windows_program_roots(os.environ)
        return [(name, Path(root) / vendor / product / "Application" / program)
                for name, vendor, product, program in (("Google Chrome", "Google", "Chrome", "chrome.exe"),
                                                       ("Microsoft Edge", "Microsoft", "Edge", "msedge.exe"))
                for root in roots]
    commands = (("Google Chrome", "google-chrome"), ("Google Chrome", "google-chrome-stable"),
                ("Microsoft Edge", "microsoft-edge"), ("Microsoft Edge", "microsoft-edge-stable"))
    return [(name, Path(found)) for name, command in commands if (found := shutil.which(command))]


def browser_name(executable: str | Path) -> str:
    """The browser's name, as the place it was found names it; a program elsewhere (chrome_executable), its own."""
    path = Path(executable)
    return next((name for name, candidate in _browser_candidates() if candidate == path), path.stem)


def _version_key(version: str) -> tuple[int, ...]:
    return tuple(int(part) for part in re.findall(r"\d+", version)[:4])


def chrome_version(executable: str | Path | None) -> str:
    """The installed Chrome's version, read without starting it ("" when unknown).

    macOS: the app bundle's Info.plist. Windows: the version folder next to the
    program (``Application/156.0.8078.80``; the newest after an update). Linux:
    ``--version``.
    """
    if executable is None:
        return ""
    path = Path(executable)
    if sys.platform == "darwin":
        import plistlib

        bundle = next((p for p in path.parents if p.suffix == ".app"), None)
        try:
            with open((bundle or path) / "Contents" / "Info.plist", "rb") as handle:
                return str(plistlib.load(handle).get("CFBundleShortVersionString") or "")
        except (OSError, plistlib.InvalidFileException):
            return ""
    if sys.platform == "win32":
        try:
            folders = [p.name for p in path.parent.iterdir() if p.is_dir() and re.fullmatch(r"\d+(?:\.\d+){3}", p.name)]
        except OSError:
            return ""
        return max(folders, key=_version_key, default="")
    import subprocess

    try:
        answer = subprocess.run([str(path), "--version"], capture_output=True, text=True, timeout=10).stdout
    except (OSError, subprocess.SubprocessError):
        return ""
    found = re.search(r"\d+(?:\.\d+){1,3}", answer or "")
    return found.group(0) if found else ""


def patchright_version() -> str:
    """The installed Patchright, which drives both backends; "" when missing."""
    try:
        from importlib.metadata import version

        return version("patchright")
    except Exception:
        return ""


def browser_check(config: dict[str, Any] | None = None) -> dict[str, Any]:
    """The browser the chrome backend would run, for health checks: its name,
    where, its version against the version this release was tested with, and
    the driver. ``outdated``: an older engine (major version) than the tested one."""
    found = find_chrome(config)
    driver = patchright_version()
    report: dict[str, Any] = {"browser": "", "path": "", "version": "", "tested": TESTED_CHROME,
                              "outdated": False, "driver": f"patchright {driver}" if driver else ""}
    if found is None:
        return report
    version = chrome_version(found)
    report.update(browser=browser_name(found), path=str(found), version=version,
                  outdated=bool(version) and _version_key(version)[:1] < _version_key(TESTED_CHROME)[:1])
    return report


def is_available(name: str | None = None, config: dict[str, Any] | None = None) -> bool:
    """Whether a backend is installed. None → the default backend."""
    name = name or DEFAULT_BACKEND
    if name == BACKEND_EGO:
        return ego_user_data_dir(config).exists() and bool(patchright_version())
    if name == BACKEND_ATTACH:
        return bool(attach_url(config)) and bool(patchright_version())
    if name == BACKEND_CHROME:
        return find_chrome(config) is not None and bool(patchright_version())
    return False


def browser_missing(config: dict[str, Any] | None = None) -> bool:
    """The chrome backend, with neither Google Chrome nor Microsoft Edge where it looks (CHROME_MISSING)."""
    return resolve_backend(config) == BACKEND_CHROME and find_chrome(config) is None


def resolve_backend(config: dict[str, Any] | None = None) -> str:
    """Effective backend from config.

    Retired values (camoufox, patchright, cloakbrowser) map to chrome, logged
    once per process; unknown values map to chrome with a warning. ``ego``
    without an ego-lite installation falls back to chrome with a warning; an
    installed ego whose remote debugging is off stays selected and the launch
    explains how to turn it on. A missing Chrome is not swapped for anything:
    the launch says how to install it.
    """
    cfg = config or {}
    requested = str(cfg.get("browser_backend", DEFAULT_BACKEND) or DEFAULT_BACKEND).strip().lower()
    if requested in _RETIRED_BACKENDS:
        if requested not in _retired_noted:
            _retired_noted.add(requested)
            logger.warning("browser_backend: '%s' is retired, using %s (set browser_backend to 'chrome' or 'ego')",
                           requested, DEFAULT_BACKEND)
        return DEFAULT_BACKEND
    if requested not in SUPPORTED_BACKENDS:
        logger.warning("browser_backend: unknown backend '%s', using %s", requested, DEFAULT_BACKEND)
        return DEFAULT_BACKEND
    if requested == BACKEND_EGO and not ego_user_data_dir(cfg).exists():
        logger.warning("browser_backend: ego-lite is not installed, using %s", DEFAULT_BACKEND)
        return DEFAULT_BACKEND
    if requested == BACKEND_ATTACH and not attach_url(cfg):
        logger.warning("browser_backend: attach needs browser_attach_url (e.g. http://127.0.0.1:9222), "
                       "using %s", DEFAULT_BACKEND)
        return DEFAULT_BACKEND
    return requested

# What a backend offers beyond plain Playwright. Callers ask for a capability,
# never for a backend's name, so a new backend only declares its own entry.
#   batch_window: a serial batch keeps one browser window and tab from paper
#     to paper (browser/batch_session.py); without it every paper opens and
#     closes its own browser, as before.
#   parallel_windows: a batch downloads several papers at once, each in a
#     window of its own of the one browser, the other windows' drivers coming in
#     on its remote-debugging port (并行下载, user 2026-11-29); without it a
#     batch downloads one paper after another whatever the settings say.
BACKEND_CAPABILITIES: dict[str, frozenset[str]] = {
    BACKEND_CHROME: frozenset({"batch_window", "parallel_windows"}),
    # The user's own running browser: one tab per paper until a batch there
    # has been tried.
    BACKEND_EGO: frozenset(),
    # The user's own running Chrome: the tabs are the user's window, so a batch
    # opens one per paper, as with ego.
    BACKEND_ATTACH: frozenset(),
}


def supports(capability: str, config: dict[str, Any] | None = None) -> bool:
    """Whether the effective backend declares ``capability``."""
    return capability in BACKEND_CAPABILITIES.get(resolve_backend(config), frozenset())


def uses_playwright(config: dict[str, Any] | None = None) -> bool:
    """Every backend is driven through the Playwright API (Patchright's)."""
    return resolve_backend(config) in SUPPORTED_BACKENDS


# ---------------------------------------------------------------------------
# ego-lite: the user's running browser over remote debugging
# ---------------------------------------------------------------------------

_EGO_HINT = ("在 ego 中打开 chrome://inspect/#remote-debugging，勾选 "
             "\"Allow remote debugging for this browser instance\"（勾选一次即保存在 ego 设置中）")


def _connect_ego(config: dict[str, Any] | None) -> tuple[Any, Any]:
    """(driver, browser) connected to the running ego-lite."""
    from patchright.sync_api import sync_playwright

    if not ego_running(config) and not _start_ego(config):
        raise EgoUnavailable(f"ego-lite is not running and could not be started with remote "
                             f"debugging. {_EGO_HINT}")
    upstream = ego_endpoint(config)
    if not upstream:
        raise EgoUnavailable(f"ego-lite remote debugging is off. {_EGO_HINT}")
    endpoint = _relay_endpoint(upstream)
    pw = sync_playwright().start()
    for attempt in (1, 2):
        try:
            browser = pw.chromium.connect_over_cdp(endpoint, timeout=EGO_CONNECT_TIMEOUT_MS)
            _launched.clear()
            _launched.update(backend=BACKEND_EGO, app=ego_app_version(config),
                             chromium=str(getattr(browser, "version", "") or ""))
            return pw, browser
        except Exception as exc:
            # ego keeps running with every window closed (macOS); without a
            # window no profile is loaded and Chromium answers "Browser context
            # management is not supported". Opening the app again opens a window.
            if attempt == 1 and "browser context management is not supported" in str(exc).lower() \
                    and _reopen_ego_window(config):
                continue
            pw.stop()
            raise EgoUnavailable(f"cannot reach ego-lite at its remote-debugging port "
                                 f"({type(exc).__name__}). Is ego running? {_EGO_HINT}") from exc
    raise AssertionError("unreachable")


def _reopen_ego_window(config: dict[str, Any] | None) -> bool:
    import subprocess

    app = find_ego_app(config)
    if app is None or sys.platform != "darwin":
        return False
    logger.info("browser_backend: ego has no open window; opening one")
    subprocess.run(["open", "-a", str(app)], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=20)
    time.sleep(4)
    return True


def _relay_state_file() -> Path:
    from ..settings.data_home import default_data_dir

    base = default_data_dir()
    base.mkdir(parents=True, exist_ok=True)
    return base / "ego-relay.json"


def _relay_endpoint(upstream: str) -> str:
    """Local endpoint of the relay that holds the one connection to ego.

    ego asks the user to allow each new remote-debugging connection; every
    paper runs in a new backend process. A running relay for the same ego
    endpoint is reused; otherwise one is started (the user allows it once).
    """
    import subprocess

    state_file = _relay_state_file()

    def current() -> str | None:
        try:
            state = json.loads(state_file.read_text())
        except (OSError, ValueError):
            return None
        if state.get("upstream") != upstream or not _pid_alive(int(state.get("pid") or 0)):
            return None
        return f"ws://127.0.0.1:{int(state['port'])}/devtools/browser/relay"

    found = current()
    if found:
        return found
    try:
        import websockets  # noqa: F401
    except ImportError:
        logger.info("browser_backend: websockets not installed; connecting to ego directly")
        return upstream
    log_path = state_file.with_suffix(".log")
    log_start = log_path.stat().st_size if log_path.exists() else 0
    with open(log_path, "ab") as log:
        relay = subprocess.Popen([sys.executable, "-m", "paper_search_school.browser.ego_relay",
                                  "--upstream", upstream, "--state", str(state_file)],
                                 stdout=log, stderr=log, stdin=subprocess.DEVNULL, start_new_session=True)
    logger.info("browser_backend: started the ego relay (allow its connection in ego once)")
    deadline = time.time() + EGO_CONNECT_TIMEOUT_MS / 1000
    while time.time() < deadline:
        time.sleep(0.5)
        found = current()
        if found:
            return found
        if relay.poll() is not None:
            # The relay gave up: ego refused it (HTTP 403 two seconds in, with
            # its window in the background, 2026-11-01). Waiting longer helps nothing.
            raise EgoUnavailable(f"ego refused the relay's connection ({_relay_failure(log_path, log_start)}). "
                                 f"Bring ego to the front and allow the connection when it asks. {_EGO_HINT}")
    raise EgoUnavailable(f"the ego relay could not connect (was the connection allowed in ego?). {_EGO_HINT}")


def _relay_failure(log_path: Path, start: int) -> str:
    """The last line the relay wrote before it stopped (its exception)."""
    try:
        with open(log_path, "rb") as log:
            log.seek(start)
            text = log.read().decode("utf-8", "replace")
    except OSError:
        return "no log"
    lines = [line for line in text.splitlines() if line.strip() and not line[:1].isspace()]
    return lines[-1][:200] if lines else "no log"


def _scope_to_own_tabs(context: Any, existing: bool = False) -> set:
    """Make ``context`` show only the tabs this package opened (and their popups).

    The user's own tabs live in the same browser context. Every place that
    walks ``context.pages`` (diagnostic screenshots, tab scans, previews) and
    every ``context.on("page")`` listener must ignore them, and ``page.context``
    returns this same object, so its class is swapped for a subclass whose
    ``pages`` and ``on("page")`` see only owned tabs.
    """
    owned: set = set(base_pages(context) if existing else ())
    base = type(context)

    def track(page: Any) -> None:
        try:
            opener = page.opener()
        except Exception:
            opener = None
        if opener is not None and opener in owned:
            owned.add(page)

    base.on(context, "page", track)
    open_page = context.new_page

    def new_page(*a: Any, **kw: Any) -> Any:
        page = open_page(*a, **kw)
        owned.add(page)
        return page

    def on(self: Any, event: str, handler: Any) -> Any:
        if event != "page":
            return base.on(self, event, handler)

        def own_only(page: Any) -> None:
            track(page)
            if page in owned:
                handler(page)

        return base.on(self, event, own_only)

    scoped = type("EgoScopedContext", (base,), {
        "pages": property(lambda self: [p for p in base.pages.fget(self) if p in owned]),
        "on": on,
    })
    context.__class__ = scoped
    context.new_page = new_page  # type: ignore[method-assign]
    context.paper_search_owned = owned
    return owned


def base_pages(context: Any) -> list:
    """Every page of ``context``, its tabs scoped to ours or not (``_scope_to_own_tabs``)."""
    for cls in type(context).__mro__:
        if cls.__name__ != "EgoScopedContext" and "pages" in vars(cls):
            return list(vars(cls)["pages"].fget(context))
    return list(context.pages)


# ---------------------------------------------------------------------------
# 并行下载 (user, 2026-11-29): one Chrome, a window and a driver of its own for each paper downloading at once
# ---------------------------------------------------------------------------
#: Config keys the batch's first window launches Chrome with when its papers run at once (batch_session.py): a
#: remote-debugging port on 127.0.0.1 for the other windows' drivers, and the downloads' folder every driver shares.
PARALLEL_DOWNLOADS_KEY = "browser_parallel_downloads"
WINDOW_CONNECT_TIMEOUT_MS = 30_000
#: How many times another window connects, WINDOW_CONNECT_TIMEOUT_MS each, while the browser's pages hold it up.
WINDOW_CONNECT_TRIES = 4
_ENDPOINT_WAIT_SEC = 10.0


def devtools_endpoint(user_data_dir: str | Path, since: float = 0.0) -> str:
    """The remote-debugging address the batch's Chrome wrote into its profile (DevToolsActivePort), once it is newer
    than ``since``; waits up to a few seconds after a launch. "" when there is none."""
    path = chrome_profile_dir(user_data_dir) / "DevToolsActivePort"
    until = time.monotonic() + _ENDPOINT_WAIT_SEC
    while True:
        try:
            if path.stat().st_mtime >= since - 1:
                port = path.read_text().split()[0]
                if port.isdigit():
                    return f"http://127.0.0.1:{port}"
        except (OSError, IndexError):
            pass
        if time.monotonic() >= until:
            return ""
        time.sleep(0.1)


def _target_of(context: Any, page: Any) -> str:
    """A page's DevTools target id ("" when it cannot be read)."""
    try:
        session = context.new_cdp_session(page)
        try:
            return str(session.send("Target.getTargetInfo")["targetInfo"]["targetId"])
        finally:
            session.detach()
    except Exception:
        return ""


def open_window_page(context: Any, session: Any, timeout_sec: float = 15.0) -> Any:
    """A page in a window of its own, behind the window the user is in (a background tab would be slowed down by
    Chrome: sliders, verification pictures and Cloudflare's check misbehave there; user, 2026-11-29). Found among the
    context's pages by its target id: other windows' drivers open pages at the same time."""
    before = {id(page) for page in base_pages(context)}
    target = str(session.send("Target.createTarget", {"url": "about:blank", "newWindow": True, "background": True})["targetId"])
    until = time.monotonic() + timeout_sec
    while time.monotonic() < until:
        for page in base_pages(context):
            if id(page) not in before and _target_of(context, page) == target:
                return page
            before.add(id(page))
        try:
            context.wait_for_event("page", timeout=500)
        except Exception:
            pass
    raise RuntimeError("the new window's page did not come")


def _windows_of_their_own(context: Any, owned: set) -> None:
    """``context.new_page()`` opens a window of its own and counts it as ours (``open_window_page``)."""
    session = context.browser.new_browser_cdp_session() if context.browser is not None else None
    open_page = context.new_page

    def new_page(*args: Any, **kwargs: Any) -> Any:
        if args or kwargs or session is None:
            page = open_page(*args, **kwargs)
        else:
            page = open_window_page(context, session)
        owned.add(page)
        return page

    context.new_page = new_page  # type: ignore[method-assign]
    context.paper_search_session = session


def connect_window(endpoint: str, downloads: str) -> tuple[Any, Any]:
    """Another window's driver on the batch's Chrome (``endpoint``, the first window's remote-debugging address):
    (its driver, the browser's context as this driver sees it, scoped to the pages it opens; ``new_page`` opens a
    window of its own). Every driver's downloads go to ``downloads`` (batch_session.shared_downloads): Chrome keeps one
    folder for the profile, set by the driver that connected last. The driver stays connected until the batch ends:
    one leaving resets the profile's downloads for every window.

    A driver connecting waits for every page in the browser to answer (Playwright's connectOverCDP waits for all
    pages to be initialized), so a page hung in another window holds it up: it tries again, WINDOW_CONNECT_TRIES
    times, as long as that window's stuck call takes to end and its tab to be closed (batch_session's
    ``drop_stuck_page``); then the browser is unresponsive (``BrowserUnresponsive``), not an unexplained error
    (Windows, 2026-12-08: a paper's window waited 30 s twice while two EKB pages hung, 原因不明)."""
    from patchright.sync_api import TimeoutError as Waited, sync_playwright

    from .watchdog import BrowserUnresponsive

    pw = sync_playwright().start()
    try:
        for attempt in range(1, WINDOW_CONNECT_TRIES + 1):
            try:
                browser = pw.chromium.connect_over_cdp(endpoint, timeout=WINDOW_CONNECT_TIMEOUT_MS)
                break
            except Waited:
                logger.info("browser_backend: a window's connection waited on the browser's pages (%d/%d)",
                            attempt, WINDOW_CONNECT_TRIES)
                if attempt == WINDOW_CONNECT_TRIES:
                    raise BrowserUnresponsive(
                        f"a window's connection: the browser's pages did not answer in {WINDOW_CONNECT_TRIES} tries") from None
        context = browser.contexts[0]
        owned = _scope_to_own_tabs(context)
        browser.new_browser_cdp_session().send("Browser.setDownloadBehavior", {
            "behavior": "allowAndName", "downloadPath": downloads, "eventsEnabled": True})
        _windows_of_their_own(context, owned)
    except Exception:
        pw.stop()
        raise
    return pw, context


def _launch_ego_persistent(config: dict[str, Any] | None) -> Any:
    """The running ego's own context (the user's logins), scoped to our tabs."""
    pw, browser = _connect_ego(config)
    context = browser.contexts[0] if browser.contexts else browser.new_context()
    owned = _scope_to_own_tabs(context)

    def close(*_a: Any, **_kw: Any) -> None:
        for page in list(owned):
            try:
                if not page.is_closed():
                    page.close()
            except Exception:
                pass
        try:
            # The driver took over downloads for this context; give them back.
            browser.new_browser_cdp_session().send("Browser.setDownloadBehavior", {"behavior": "default"})
        except Exception as exc:
            logger.info("browser_backend: ego download behaviour not reset (%s)", type(exc).__name__)
        pw.stop()  # disconnects; the user's browser keeps running

    context.close = close  # type: ignore[method-assign]
    logger.info("browser_backend: attached to the running ego-lite")
    return context


def _launch_ego(config: dict[str, Any] | None) -> Any:
    """A separate, empty context in the running ego (no user cookies or tabs)."""
    pw, browser = _connect_ego(config)
    contexts: list = []
    open_context = browser.new_context

    def new_context(*a: Any, **kw: Any) -> Any:
        context = open_context(*a, **kw)
        contexts.append(context)
        return context

    def close(*_a: Any, **_kw: Any) -> None:
        for context in contexts:
            try:
                context.close()
            except Exception:
                pass
        pw.stop()

    browser.new_context = new_context  # type: ignore[method-assign]
    browser.close = close  # type: ignore[method-assign]
    return browser


# ---------------------------------------------------------------------------
# attach: a Chrome the user started, over its remote debugging port
# ---------------------------------------------------------------------------

def _connect_attach(config: dict[str, Any] | None) -> tuple[Any, Any]:
    """(driver, browser) connected to the Chrome named by ``browser_attach_url``."""
    from patchright.sync_api import sync_playwright

    endpoint = attach_endpoint(config)
    if not endpoint:
        raise AttachUnavailable("browser_attach_url is empty: start Chrome with "
                                "--remote-debugging-port=9222 and set browser_attach_url")
    pw = sync_playwright().start()
    try:
        browser = pw.chromium.connect_over_cdp(endpoint, timeout=ATTACH_CONNECT_TIMEOUT_MS)
    except Exception as exc:
        pw.stop()
        raise AttachUnavailable(
            f"cannot reach the Chrome at {endpoint}: {type(exc).__name__}. Start one with "
            f"--remote-debugging-port=9222 and a NON-default --user-data-dir (Chrome 136+ ignores "
            f"the port on the default data directory): quit every other window of that Chrome first. "
            f"That profile keeps its own logins and clearances between runs.") from exc
    _launched.clear()
    _launched.update(backend=BACKEND_ATTACH, app="Google Chrome",
                     version=str(getattr(browser, "version", "") or ""))
    logger.info("browser_backend: attached to the Chrome at %s", endpoint)
    return pw, browser


def _launch_attach(config: dict[str, Any] | None) -> Any:
    """The user's own Chrome context, scoped to the tabs this package opened.

    The browser is one the user started with remote debugging, so its profile,
    cookies and sessions are the ones the site has already seen — that is the
    point of attaching: Cloudflare reads a browser's history and keeps a
    precursor clearance from session behaviour, which a fresh profile has none
    of. (Chrome 136+ only honours the port together with a non-default
    ``--user-data-dir``, so it is that profile's logins that carry over, not the
    everyday Chrome's.) Closing the returned object closes only our tabs and
    detaches; the browser and the user's own tabs keep running.
    """
    pw, browser = _connect_attach(config)
    context = browser.contexts[0] if browser.contexts else browser.new_context()
    owned = _scope_to_own_tabs(context)

    def close(*_a: Any, **_kw: Any) -> None:
        for page in list(owned):
            try:
                if not page.is_closed():
                    page.close()
            except Exception:
                pass
        try:
            # The driver took over downloads for this context; give them back.
            browser.new_browser_cdp_session().send("Browser.setDownloadBehavior", {"behavior": "default"})
        except Exception as exc:
            logger.info("browser_backend: attach download behaviour not reset (%s)", type(exc).__name__)
        pw.stop()  # disconnects; the user's Chrome keeps running

    context.close = close  # type: ignore[method-assign]

    def new_context(*_a: Any, **_kw: Any) -> Any:
        # One profile here, the user's: every caller gets that context. A second,
        # empty one would carry none of the history that made attaching useful.
        return context

    browser.new_context = new_context  # type: ignore[method-assign]
    browser.close = close  # type: ignore[method-assign]
    return browser


# ---------------------------------------------------------------------------
# Chrome launchers
# ---------------------------------------------------------------------------

def _proxy_from_config(config: dict[str, Any] | None) -> Any:
    """The driver's proxy dict from config, or None: the configured egress
    (browser_static_proxy, else network_proxy)."""
    cfg = config or {}
    proxy = (str(cfg.get("browser_static_proxy", "") or "").strip()
             or str(cfg.get("network_proxy", "") or "").strip())
    return {"server": proxy} if proxy else None


def _close_with_driver(target: Any, pw: Any) -> Any:
    """Stop the driver when the browser/context closes."""
    original_close = target.close

    def _close_with_cleanup(*a: Any, **kw: Any) -> None:
        try:
            original_close(*a, **kw)
        finally:
            try:
                pw.stop()
            except Exception:
                pass

    target.close = _close_with_cleanup  # type: ignore[method-assign]
    return target


def chrome_profile_dir(user_data_dir: str | Path) -> Path:
    """Chrome's own profile directory next to the given one."""
    path = Path(user_data_dir)
    if path.name.endswith(CHROME_PROFILE_SUFFIX):
        return path
    return path.with_name(path.name + CHROME_PROFILE_SUFFIX)


#: Why Chrome starts without its own sandbox for the rest of this process (record 732); "" while it starts with it.
_sandbox_off = ""


def _own_sandbox_off() -> str:
    """Chrome's own sandbox is off once this process is known to run inside another sandbox (outer_sandbox), or once
    Chrome ended at start with it (_chrome_persistent); kept for the rest of the process, the batch's."""
    global _sandbox_off
    if not _sandbox_off:
        _sandbox_off = outer_sandbox()
    return _sandbox_off


def _chrome_options(headless: bool, proxy: Any, args: list[str] | None,
                    config: dict[str, Any] | None) -> dict[str, Any]:
    """Launch options for the installed Chrome: its public switches only.

    The driver's defaults already include --disable-backgrounding-occluded-windows,
    --disable-renderer-backgrounding and --disable-background-timer-throttling,
    so a covered window keeps rendering, and CDP input does not activate it.
    Patchright itself adds --disable-blink-features=AutomationControlled and
    drops --enable-automation.
    """
    executable = find_chrome(config)
    if executable is None:
        raise RuntimeError(f"browser_backend chrome: {CHROME_MISSING}")
    switches = [arg for arg in (args or []) if not (proxy and arg.startswith("--proxy-server="))]
    # Patchright's --disable-blink-features=AutomationControlled is on Chrome's
    # list of unsupported flags, shown on a warning bar; Chrome's own
    # --test-type switch skips that prompt.
    switches = list(dict.fromkeys([*switches, "--test-type"]))
    # Choose Chrome's language through its own switch. A context locale override
    # also replaces its native language list and request headers; the 2026-11-21
    # publisher comparison failed with that override and passed without it.
    # --lang alone does not reach the pages on a Mac (they follow the system's
    # language there) nor in a profile that already saved its languages: Chrome's
    # own --accept-lang sets the languages the pages read, as the language setting
    # in Chrome's settings does (2026-11-21, Chinese system: zh-CN without it).
    language = str((config or {}).get("browser_language", "en-US") or "").strip()
    if language and not any(arg.startswith("--lang=") for arg in switches):
        switches.append(f"--lang={language}")
    if language and not any(arg.startswith("--accept-lang=") for arg in switches):
        switches.append(f"--accept-lang={accept_languages(language)}")
    downloads = str((config or {}).get(PARALLEL_DOWNLOADS_KEY) or "")
    if downloads and not any(arg.startswith("--remote-debugging-port") for arg in switches):
        # 并行下载: the other windows' drivers come in on 127.0.0.1 (a port Chrome chooses).
        switches.append("--remote-debugging-port=0")
    opts: dict[str, Any] = {"executable_path": str(executable), "headless": headless, "args": no_code_sign_clone_on_macos(switches),
                            # Without it the driver adds --no-sandbox, and Chrome shows a warning bar. Off only
                            # where Chrome's own sandbox cannot start (_own_sandbox_off, record 732).
                            "chromium_sandbox": not _own_sandbox_off()}
    if downloads:
        opts["downloads_path"] = downloads
    if proxy:
        opts["proxy"] = proxy
    if not headless:
        opts["no_viewport"] = True  # the window's own size, as the user sees it
    return opts


def _note_chrome_launch(version: str, executable: str) -> None:
    _launched.clear()
    _launched.update(backend=BACKEND_CHROME, app=Path(executable).stem, version=str(version or ""),
                     driver=f"patchright {patchright_version()}")
    if _sandbox_off:
        # Which way it ran, in the download's record and its browser_start event.
        _launched["chrome_sandbox"] = f"off ({_sandbox_off})"
        LAST_LAUNCH["chrome_sandbox_off"] = _sandbox_off


def _launch_chrome(headless: bool, proxy: Any, args: list[str] | None, config: dict[str, Any] | None) -> Any:
    from patchright.sync_api import sync_playwright

    opts = _chrome_options(headless, proxy, args, config)
    opts.pop("no_viewport", None)  # a context option, not a launch option
    pw = sync_playwright().start()
    try:
        browser = pw.chromium.launch(**opts)
    except Exception:
        pw.stop()
        raise
    _note_chrome_launch(browser.version, opts["executable_path"])
    return _close_with_driver(browser, pw)


def _launch_chrome_persistent(profile: Path, headless: bool, proxy: Any, args: list[str] | None,
                              config: dict[str, Any] | None) -> Any:
    from patchright.sync_api import sync_playwright
    from .driver import close_on_error

    opts = _chrome_options(headless, proxy, args, config)
    pw = sync_playwright().start()
    with close_on_error(pw.stop):
        context = pw.chromium.launch_persistent_context(str(profile), **opts)
        _note_chrome_launch(getattr(context.browser, "version", ""), opts["executable_path"])
        return _close_with_driver(context, pw)


def _chrome_persistent(user_data_dir: str, *, headless: bool, proxy: Any, args: list[str] | None,
                       config: dict[str, Any] | None) -> Any:
    """Chrome as it always starts. Where this process is known to run inside another sandbox, or once Chrome ended at
    start before its first page, it starts without its own sandbox, once more and for the rest of the process (record
    732; WorkBuddy, 2026-12-11: macOS forbade its helpers their sandbox). Ending at start that way too, it cannot start
    here: ChromeSandboxBlocked stops the batch's school stage, the command line says to run it in the system terminal."""
    from .driver import ChromeSandboxBlocked, ended_at_start

    global _sandbox_off
    profile = chrome_profile_dir(user_data_dir)
    profile.mkdir(parents=True, exist_ok=True)
    holder = profile_holder(str(profile))
    waited_from = time.monotonic()
    released = wait_for_profile_release(str(profile))
    LAST_LAUNCH.update(holder=holder or "free", waited=round(time.monotonic() - waited_from, 1), released=released)
    if proxy is None:
        proxy = _proxy_from_config(config)
    for _ in range(2):
        try:
            return _start_chrome_persistent(profile, headless, proxy, args, config)
        except Exception as exc:
            if not ended_at_start(exc):
                raise
            if _sandbox_off:
                raise ChromeSandboxBlocked(f"Chrome ended at start without its own sandbox ({_sandbox_off})") from exc
            logger.warning("browser_backend: Chrome ended at start (%s); once more without its own sandbox", type(exc).__name__)
            _sandbox_off = "chrome_ended_at_start"
            wait_for_profile_release(str(profile))
    raise AssertionError("unreachable")


def _start_chrome_persistent(profile: Path, headless: bool, proxy: Any, args: list[str] | None,
                             config: dict[str, Any] | None) -> Any:
    from .driver import close_on_error

    context = _launch_chrome_persistent(profile, headless, proxy, args, config)
    # A CDP call can fail after launch returned. The caller has no context to close yet, and the sync
    # driver keeps its asyncio loop running on this thread until context.close() stops it.
    with close_on_error(context.close):
        _keep_session_cookies(context, profile, config)
        if (config or {}).get(PARALLEL_DOWNLOADS_KEY):
            owned = _scope_to_own_tabs(context, existing=True)
            _windows_of_their_own(context, owned)
        elif not headless:
            _open_tabs_in_background(context)
        _reuse_startup_page(context)
        return context


def _open_tabs_in_background(context: Any) -> None:
    """New tabs leave Chrome where the user put it.

    The driver opens a page with Target.createTarget, which Chrome shows in the
    foreground, bringing its window to the front: 3 of 3 times on macOS
    (2026-11-07), once per supplements page and file. The same public command
    with ``background`` left the user's front app in front 3 of 3 times, and
    clicks in the new tab still worked.
    """
    session = context.browser.new_browser_cdp_session()
    open_page = context.new_page

    def new_page(*args: Any, **kwargs: Any) -> Any:
        if args or kwargs:
            return open_page(*args, **kwargs)
        with context.expect_page() as created:
            session.send("Target.createTarget", {"url": "about:blank", "background": True})
        return created.value

    context.new_page = new_page  # type: ignore[method-assign]


# ---------------------------------------------------------------------------
# Public entry points (Playwright sync API, through Patchright)
# ---------------------------------------------------------------------------

def launch(
    *,
    headless: bool = True,
    proxy: Any = None,
    args: list[str] | None = None,
    humanize: bool = True,
    config: dict[str, Any] | None = None,
) -> Any:
    """Launch Chrome (or attach to ego / a running Chrome); returns a ``Browser``. ``humanize`` is kept for callers."""
    backend = resolve_backend(config)
    if backend == BACKEND_EGO:
        return _launch_ego(config)
    if backend == BACKEND_ATTACH:
        return _launch_attach(config)
    if proxy is None:
        proxy = _proxy_from_config(config)
    return _launch_chrome(headless, proxy, args, config)


# The last launch of this process, for the article's record: who held the
# profile, how long the launch waited for it, whether it was released.
LAST_LAUNCH: dict[str, Any] = {}


def launch_persistent_context(
    user_data_dir: str,
    *,
    headless: bool = True,
    proxy: Any = None,
    args: list[str] | None = None,
    humanize: bool = True,
    config: dict[str, Any] | None = None,
) -> Any:
    """Chrome with a persistent profile, or the running ego; returns a ``BrowserContext``.

    Chrome: the profile lives in a ``-chrome`` sibling of ``user_data_dir``;
    waits (bounded) for a previous browser process to release it. ego: the
    user's running browser and its own profile (``user_data_dir`` unused).
    ``humanize`` is kept for callers.
    """
    LAST_LAUNCH.clear()
    backend = resolve_backend(config)
    if backend == BACKEND_EGO:
        return _launch_ego_persistent(config)
    if backend == BACKEND_ATTACH:
        return _launch_attach(config).new_context()
    return _chrome_persistent(user_data_dir, headless=headless, proxy=proxy, args=args, config=config)


LOGIN_SESSION_HOURS = 720


def _login_session_window_sec(config: dict[str, Any] | None) -> float:
    """How long a saved school login is restored: ``browser_login_session_max_age_hours``."""
    given = (config or {}).get("browser_login_session_max_age_hours", LOGIN_SESSION_HOURS)
    try:
        hours = int(given)
    except (TypeError, ValueError):
        hours = 0
    if hours < 1:
        logger.warning("browser_backend: browser_login_session_max_age_hours %r is not a number of hours; %d used",
                       given, LOGIN_SESSION_HOURS)
        hours = LOGIN_SESSION_HOURS
    return hours * 3600.0


def _keep_session_cookies(context: Any, profile: Path, config: dict[str, Any] | None = None) -> None:
    """Session cookies (a school login) survive a browser that closes between runs: restored
    when saved within the window, saved when the browser closes and, through
    ``paper_search_keep_login``, after each paper (engine/batch.py): a browser closed by its
    window, or a backend that is killed, never runs ``close`` (user, 2026-11-19). The school
    IdP's cookies are made to go with a publisher's SAML POST too (``cross_site_login``), when
    restored and after each paper."""
    restored = _restore_session_cookies(context, profile, _login_session_window_sec(config))
    if restored:
        logger.info("browser_backend: restored %d session cookie(s) from the previous run", restored)
    hosts, domains = school_login_hosts(config)
    cross_site_login(context, hosts, domains)
    close = context.close

    def _close_keeping_session(*a: Any, **kw: Any) -> None:
        _save_session_cookies(context, profile)
        close(*a, **kw)

    def _keep_login(reached: set[str] = frozenset()) -> None:
        """After a paper: ``reached``, the school's hosts its sign-in went through (a shared
        service's, its own on another domain), are the school's too."""
        cross_site_login(context, hosts | set(reached), domains)
        _save_session_cookies(context, profile)

    context.close = _close_keeping_session  # type: ignore[method-assign]
    context.paper_search_keep_login = _keep_login


def _reuse_startup_page(context: Any) -> None:
    """A persistent profile opens with one blank window; callers then ask for a
    page and got a second window. The first ``new_page()`` now returns that
    untouched startup page instead.

    Closing the last open page first opens a blank one, which the next
    ``new_page()`` returns, so the browser keeps its window between steps (the
    earlier Firefox-based browser could not open one on Windows once its last
    had closed: "window is null", 2026-11-01)."""
    spare = [page for page in list(getattr(context, "pages", None) or [])
             if str(getattr(page, "url", "")) in ("about:blank", "")]
    open_page = context.new_page
    kept: list[Any] = []

    def _keeping_a_window(page: Any) -> Any:
        if any(page is k for k in kept):
            return page
        kept.append(page)
        close = page.close

        def _close(*a: Any, **kw: Any) -> Any:
            last = not page.is_closed() and not any(
                other is not page and not other.is_closed() for other in list(context.pages))
            if last:
                try:
                    spare.append(_keeping_a_window(open_page()))
                except Exception as e:
                    logger.debug("browser_backend: no blank window kept before closing the last page: %s", e)
            return close(*a, **kw)

        page.close = _close
        return page

    def _new_page(*a: Any, **kw: Any) -> Any:
        while spare and not a and not kw:
            page = spare.pop(0)
            if not page.is_closed() and str(page.url) in ("about:blank", ""):
                return _keeping_a_window(page)
        return _keeping_a_window(open_page(*a, **kw))

    context.new_page = _new_page  # type: ignore[method-assign]


def browser_info(config: dict[str, Any] | None = None) -> dict[str, str]:
    """The browser and version of this process's last launch, else what a launch
    would use; kept with each download's record (ADR 0013).

    Chrome: ``{"backend", "app", "version", "driver"}`` (the user's browser,
    recorded, not pinned); ego: ``{"backend", "app", "chromium"}``.
    """
    if _launched:
        return dict(_launched)
    backend = resolve_backend(config)
    if backend == BACKEND_EGO:
        return {"backend": BACKEND_EGO, "app": ego_app_version(config), "chromium": ""}
    if backend == BACKEND_ATTACH:
        return {"backend": BACKEND_ATTACH, "app": "Google Chrome", "version": "",
                "driver": f"patchright {patchright_version()}"}
    found = find_chrome(config)
    return {"backend": BACKEND_CHROME, "app": found.stem if found else "", "version": chrome_version(found),
            "driver": f"patchright {patchright_version()}"}
