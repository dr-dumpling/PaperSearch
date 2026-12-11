"""The tests' Chromes on macOS start without their code-sign clone (2026-12-11).

Chrome on macOS (125 and later, MacAppCodeSignClone) clones its app at each start into the user's temporary folder,
``…/X/com.google.Chrome.code_sign_clone/code_sign_clone.XXXXXX/Google Chrome.app.bundle``, its main executable a hard
link to the one in /Applications; once that Chrome has ended, a helper of its own deletes the clone. A parallel test
run starts and ends Chromes all the time, every one sharing that one executable file through hundreds of links: a
Chrome just started was given another Chrome's clone, being deleted, as its executable's place (dyld: "Referenced
from: …/code_sign_clone.9tG8AU/…/MacOS/Google Chrome"), its libraries were gone or no longer valid there
(``libaperitif.dylib``: "code signature … not valid for use in process: library load denied by system policy"), and
it ended at once: ``TargetClosedError`` at ``chromium.launch``, 135 errors of one Pro run's setUpClass. Every clone
named in those failures (2026-12-09 to 12-11, nine runs) had been deleted since; the clones left behind by killed
Chromes (630 by 2026-12-11) were none of them.

The backend's own Chrome starts without it (paper_search_school/browser/chrome_switches.py); ``install`` does the same
for every Chrome a test launches through the driver itself, with the backend's merge of the driver's own
``--disable-features`` (Chrome takes the last one it is given).
"""
from __future__ import annotations

import functools
import sys

from paper_search_school.browser.chrome_switches import without_code_sign_clone

_MARK = "_without_code_sign_clone"


def _is_chrome(options: dict) -> bool:
    channel = str(options.get("channel") or "")
    executable = str(options.get("executable_path") or "")
    return channel.startswith("chrome") or "Google Chrome" in executable


def install() -> None:
    """On macOS, the driver's launches of Chrome (``launch``, ``launch_persistent_context``) without the clone."""
    if sys.platform != "darwin":
        return
    from patchright.sync_api import BrowserType

    for name in ("launch", "launch_persistent_context"):
        original = getattr(BrowserType, name)
        if getattr(original, _MARK, False):
            continue

        @functools.wraps(original)
        def launch(self, *args, __original=original, **options):
            if _is_chrome(options):
                options["args"] = without_code_sign_clone(options.get("args"))
            return __original(self, *args, **options)

        setattr(launch, _MARK, True)
        setattr(BrowserType, name, launch)
