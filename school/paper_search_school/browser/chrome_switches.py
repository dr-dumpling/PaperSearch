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
import re
import sys
from pathlib import Path

log = logging.getLogger(__name__)

FEATURE = "MacAppCodeSignClone"
#: Whether the backend's Chrome starts without its code-sign clone: macOS's (Windows' and Linux's Chrome make none).
WITHOUT_CODE_SIGN_CLONE = sys.platform == "darwin"
_SWITCH = "--disable-features="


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
