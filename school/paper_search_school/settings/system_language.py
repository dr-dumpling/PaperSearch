"""The system's display language: the windows' until the user picks one (user, 2026-12-09: they follow the system on
first use and stay as picked, user_settings.language).

The display language is the one the system's own menus are in, not its regional format: on macOS the first of
AppleLanguages (System Settings, Language & Region, Preferred Languages); on Windows the user's preferred UI language
(Windows display language); elsewhere, and where those cannot be read, the first of LC_ALL, LC_MESSAGES, LANGUAGE and
LANG that is set. ``language_of`` names the windows' language for it, None when it is none of them (English then).
PaperSearch's command line decides the same way (src/infrastructure/school/windowLanguage.ts); both are checked
against tests/fixtures/system_languages.json.
"""
from __future__ import annotations

import os
import re
import subprocess
import sys
from collections.abc import Callable, Mapping

#: The windows' language when the system's is none of theirs.
FALLBACK = "en"

#: Chinese of these regions is written in traditional characters when its script is not named.
_TRADITIONAL_REGIONS = frozenset({"tw", "hk", "mo"})
_LANGUAGES = {"en": "en", "ja": "ja", "ko": "ko", "fr": "fr"}
#: Where macOS keeps AppleLanguages: the user's settings, else the computer's (set when it was installed).
_MAC_DOMAINS = ("-g", "/Library/Preferences/.GlobalPreferences")
_LOCALE_VARIABLES = ("LC_ALL", "LC_MESSAGES", "LANGUAGE", "LANG")
_MUI_LANGUAGE_NAME = 0x8
_LOCALE_NAME_MAX_LENGTH = 85


def language_of(locale: str | None) -> str | None:
    """The windows' language for a locale's name ("zh-Hans-CN", "zh_TW.UTF-8", "fr-CA"): Chinese by its script, else
    by its region (Taiwan, Hong Kong and Macao traditional); None for another language or none ("C", "")."""
    tag = re.split(r"[.@]", str(locale or "").strip(), maxsplit=1)[0].replace("_", "-").lower()
    parts = [part for part in tag.split("-") if part]
    if not parts:
        return None
    if parts[0] == "zh":
        rest = parts[1:]
        if "hant" in rest or "cht" in rest:
            return "zh-Hant"
        if "hans" in rest or "chs" in rest:
            return "zh"
        return "zh-Hant" if _TRADITIONAL_REGIONS.intersection(rest) else "zh"
    return _LANGUAGES.get(parts[0])


def first_listed(text: str) -> str:
    """The first entry of an array as ``defaults read`` prints it: ``(\\n    "en-CN",\\n    "zh-Hans-CN"\\n)``."""
    for line in text.splitlines():
        entry = line.strip().rstrip(",").strip().strip('"')
        if entry and entry not in ("(", ")"):
            return entry
    return ""


def _run(args: list[str]) -> str:
    """What a command printed; "" when it could not run or failed."""
    try:
        done = subprocess.run(args, capture_output=True, text=True, timeout=5)
    except (OSError, subprocess.SubprocessError):
        return ""
    return done.stdout if done.returncode == 0 else ""


def _mac_locale(run: Callable[[list[str]], str]) -> str:
    for domain in _MAC_DOMAINS:
        found = first_listed(run(["/usr/bin/defaults", "read", domain, "AppleLanguages"]))
        if found:
            return found
    return ""


def _windows_locale() -> str:
    """The first of the user's preferred UI languages, else the user's default UI language."""
    import ctypes
    from ctypes import wintypes

    kernel32 = ctypes.WinDLL("kernel32")
    count, size = wintypes.ULONG(0), wintypes.ULONG(0)
    if kernel32.GetUserPreferredUILanguages(_MUI_LANGUAGE_NAME, ctypes.byref(count), None, ctypes.byref(size)) and size.value:
        names = ctypes.create_unicode_buffer(size.value)
        if kernel32.GetUserPreferredUILanguages(_MUI_LANGUAGE_NAME, ctypes.byref(count), names, ctypes.byref(size)) and names.value:
            return names.value  # the list's first name: the buffer holds them one after another, each ended by a NUL
    name = ctypes.create_unicode_buffer(_LOCALE_NAME_MAX_LENGTH)
    if kernel32.LCIDToLocaleName(kernel32.GetUserDefaultUILanguage(), name, _LOCALE_NAME_MAX_LENGTH, 0):
        return name.value
    return ""


def _env_locale(env: Mapping[str, str]) -> str:
    for variable in _LOCALE_VARIABLES:
        value = str(env.get(variable) or "").strip()
        if value:
            return value.split(":")[0]  # LANGUAGE lists several: "zh_CN:en"
    return ""


def system_locale(platform: str | None = None, env: Mapping[str, str] | None = None,
                  run: Callable[[list[str]], str] = _run) -> str:
    """The name of the system's display language ("en-CN", "zh-CN"); "" when nothing says it."""
    platform = sys.platform if platform is None else platform
    found = ""
    if platform == "darwin":
        found = _mac_locale(run)
    elif platform == "win32":
        try:
            found = _windows_locale()
        except (ImportError, OSError, AttributeError, ValueError):
            found = ""  # ctypes or the call not there: the locale variables, as elsewhere
    return found or _env_locale(os.environ if env is None else env)


def system_language() -> str:
    """The windows' language for the system's display language; English for a language they do not speak."""
    return language_of(system_locale()) or FALLBACK
