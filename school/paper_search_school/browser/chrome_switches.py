"""Chrome's own switches the backend sets beyond the driver's: the languages its pages read, and on macOS no
code-sign clone (2026-12-11).

Chrome on macOS (125 and later, the feature MacAppCodeSignClone) clones its app at each start into the user's
temporary folder, ``…/X/com.google.Chrome.code_sign_clone/code_sign_clone.XXXXXX/Google Chrome.app.bundle``, its main
executable a hard link to the one in /Applications, and a helper of its own deletes the clone once that Chrome has
ended (Chromium's code_sign_clone_manager: it keeps a running Chrome's code signature valid while an update is
staged). A Chrome ended without that helper (the backend's process killed, its browser with it) leaves its clone
behind, which keeps the files of the Chrome version it was made from once Chrome has updated (630 of them on the
maintainer's Mac by 2026-12-11). And a Chrome started while another Chrome's clone was being deleted was given that
clone as its executable's place, its libraries gone or no longer valid there (dyld: ``libaperitif.dylib`` "library
load denied by system policy"), and ended at once: ``TargetClosedError`` at launch (the tests' parallel runs, nine of
them 2026-12-09 to 12-11). The backend's Chrome, a download browser with the driver's mock keychain, needs neither.

Chrome takes the last ``--disable-features`` it is given, and the driver gives its own (Playwright's
chromiumSwitches, as Patchright bundles it): one switch names them all, or none is added.
"""
from __future__ import annotations

import functools
import logging
import os
import re
import sys
from pathlib import Path
from typing import Any

log = logging.getLogger(__name__)

FEATURE = "MacAppCodeSignClone"
#: Whether the backend's Chrome starts without its code-sign clone: macOS's (Windows' and Linux's Chrome make none).
WITHOUT_CODE_SIGN_CLONE = sys.platform == "darwin"
_SWITCH = "--disable-features="


def outer_sandbox(platform: str = sys.platform) -> str:
    """Why this process is known to run inside another sandbox, where Chrome's own cannot start; "" when not known.

    One of the inputs of the launch's rule (backend._chrome_persistent, record 732): macOS forbids the process to set up
    a sandbox of its own (record 730); a Windows token is an AppContainer's or a restricted one, or below medium
    integrity. Nothing else is checked: elsewhere a Chrome that ends at start says it. Unanswered, nothing is known.
    """
    if platform == "darwin":
        return _macos_sandboxed()
    if platform == "win32":
        token = _windows_token()
        if not token:
            return ""
        if token["app_container"]:
            return "windows_appcontainer"
        if token["restricted"]:
            return "windows_restricted_token"
        return "windows_low_integrity" if token["integrity"] < _MEDIUM_INTEGRITY else ""
    return ""


def _macos_sandboxed() -> str:
    """macOS forbids this process the sandbox Chrome's helpers set up as they start (forbidden-sandbox-reinit)."""
    import ctypes

    try:
        check = ctypes.CDLL("/usr/lib/libsandbox.dylib").sandbox_check
    except (OSError, AttributeError):
        return ""
    check.argtypes = [ctypes.c_int, ctypes.c_char_p, ctypes.c_int]
    return "macos_sandbox" if check(os.getpid(), b"forbidden-sandbox-reinit", 0) == 1 else ""


#: GetTokenInformation's classes read, and the mandatory level of a normal user's process.
_TOKEN_INTEGRITY_LEVEL, _TOKEN_IS_APP_CONTAINER, _TOKEN_IS_RESTRICTED = 25, 29, 40
_MEDIUM_INTEGRITY = 0x2000


def _windows_token() -> dict[str, Any] | None:
    """This process's token: whether an AppContainer's, whether restricted, its integrity level; None unread."""
    import ctypes
    from ctypes import wintypes

    try:
        advapi32 = ctypes.WinDLL("advapi32", use_last_error=True)
        kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
    except (OSError, AttributeError):
        return None
    kernel32.GetCurrentProcess.restype = wintypes.HANDLE
    kernel32.CloseHandle.argtypes = [wintypes.HANDLE]
    advapi32.OpenProcessToken.argtypes = [wintypes.HANDLE, wintypes.DWORD, ctypes.POINTER(wintypes.HANDLE)]
    advapi32.GetTokenInformation.argtypes = [wintypes.HANDLE, ctypes.c_int, ctypes.c_void_p, wintypes.DWORD,
                                             ctypes.POINTER(wintypes.DWORD)]
    advapi32.GetSidSubAuthorityCount.argtypes = [ctypes.c_void_p]
    advapi32.GetSidSubAuthorityCount.restype = ctypes.POINTER(ctypes.c_ubyte)
    advapi32.GetSidSubAuthority.argtypes = [ctypes.c_void_p, wintypes.DWORD]
    advapi32.GetSidSubAuthority.restype = ctypes.POINTER(wintypes.DWORD)
    token = wintypes.HANDLE()
    if not advapi32.OpenProcessToken(kernel32.GetCurrentProcess(), 0x0008, ctypes.byref(token)):  # TOKEN_QUERY
        return None
    try:
        def flag(info: int) -> bool | None:
            value, size = wintypes.DWORD(), wintypes.DWORD()
            if not advapi32.GetTokenInformation(token, info, ctypes.byref(value), ctypes.sizeof(value), ctypes.byref(size)):
                return None
            return bool(value.value)

        size = wintypes.DWORD()
        advapi32.GetTokenInformation(token, _TOKEN_INTEGRITY_LEVEL, None, 0, ctypes.byref(size))
        label = ctypes.create_string_buffer(size.value or 1)
        if not advapi32.GetTokenInformation(token, _TOKEN_INTEGRITY_LEVEL, label, size, ctypes.byref(size)):
            return None
        # TOKEN_MANDATORY_LABEL begins with the label's SID; its last sub-authority is the level.
        sid = ctypes.cast(label, ctypes.POINTER(ctypes.c_void_p))[0]
        count = advapi32.GetSidSubAuthorityCount(sid).contents.value
        integrity = advapi32.GetSidSubAuthority(sid, count - 1).contents.value
        app_container, restricted = flag(_TOKEN_IS_APP_CONTAINER), flag(_TOKEN_IS_RESTRICTED)
        if app_container is None or restricted is None:
            return None
        return {"app_container": app_container, "restricted": restricted, "integrity": integrity}
    finally:
        kernel32.CloseHandle(token)


def accept_languages(language: str) -> str:
    """The language list a browser set to ``language`` sends: ``en-US`` -> ``en-US,en``."""
    base = language.split("-")[0]
    return language if base == language else f"{language},{base}"


@functools.lru_cache(maxsize=1)
def driver_disabled_features() -> tuple[str, ...]:
    """The features the driver turns off itself; () when its bundle does not say (another driver version)."""
    try:
        import patchright
    except ImportError:
        return ()
    lib = Path(patchright.__file__).parent / "driver" / "package" / "lib"
    for source in (lib / "coreBundle.js", lib / "server" / "chromium" / "chromiumSwitches.js"):
        try:
            text = source.read_text(encoding="utf-8")
        except OSError:
            continue
        found = re.search(r"disabledFeatures\s*=\s*\[(.*?)\]\s*(\.filter\([^;]*)?", text, re.S)
        if not found:
            continue
        listed = re.findall(r'"([A-Za-z0-9_]+)"', re.sub(r"//[^\n]*", "", found.group(1)))
        dropped = set(re.findall(r'feature\s*!==\s*"([A-Za-z0-9_]+)"', found.group(2) or ""))
        features = tuple(f for f in listed if f not in dropped)
        if features:
            return features
    return ()


def without_code_sign_clone(args: list[str] | None) -> list[str]:
    """``args`` with one ``--disable-features``, where theirs was (else first): the driver's own, any of ``args``' own,
    and the clone's. ``args`` as they are when the driver's own cannot be read: a switch of ours would turn them on."""
    args = list(args or [])
    driver = driver_disabled_features()
    if not driver:
        log.warning("Chrome's code-sign clone left on: the browser driver's own --disable-features was not found")
        return args
    given = [a[len(_SWITCH):] for a in args if a.startswith(_SWITCH)]
    features = dict.fromkeys([*driver, *(f for v in given for f in v.split(",") if f), FEATURE])
    at = next((i for i, a in enumerate(args) if a.startswith(_SWITCH)), 0)
    rest = [a for a in args if not a.startswith(_SWITCH)]
    place = sum(1 for a in args[:at] if not a.startswith(_SWITCH))
    return rest[:place] + [_SWITCH + ",".join(features)] + rest[place:]


def no_code_sign_clone_on_macos(args: list[str]) -> list[str]:
    """The backend's Chrome switches, on macOS without the code-sign clone (WITHOUT_CODE_SIGN_CLONE)."""
    return without_code_sign_clone(args) if WITHOUT_CODE_SIGN_CLONE else list(args)
