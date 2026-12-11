"""The chrome backend: the installed Google Chrome, driven by Patchright, public switches only."""
import os
import re
import sys
import types
from pathlib import Path

import pytest

from paper_search_school.browser import backend, chrome_switches, driver


@pytest.fixture
def chrome(tmp_path, monkeypatch):
    executable = tmp_path / "Google Chrome"
    executable.write_text("")
    monkeypatch.setattr(backend, "find_chrome", lambda config=None: executable)
    monkeypatch.setattr(backend, "patchright_version", lambda: "1.64.4")
    monkeypatch.setattr(chrome_switches, "WITHOUT_CODE_SIGN_CLONE", False)  # macOS's switch: its own tests below
    return executable


def test_installed_chrome_is_selected_and_keeps_its_window(chrome):
    config = {"browser_backend": "chrome"}
    assert backend.resolve_backend(config) == backend.BACKEND_CHROME
    assert backend.supports("batch_window", config)


def test_chrome_is_the_default_and_without_a_browser_the_launch_says_how_to_get_one(chrome, monkeypatch):
    assert backend.DEFAULT_BACKEND == backend.BACKEND_CHROME
    assert backend.is_available()
    monkeypatch.setattr(backend, "find_chrome", lambda config=None: None)
    assert backend.resolve_backend({}) == backend.BACKEND_CHROME and not backend.is_available()
    with pytest.raises(RuntimeError, match="https://www.google.com/chrome/"):
        backend._chrome_options(True, None, [], {})


def test_a_configured_executable_is_used_only_when_it_exists(tmp_path):
    executable = tmp_path / "chrome"
    executable.write_text("")
    assert backend.find_chrome({"chrome_executable": str(executable)}) == executable
    assert backend.find_chrome({"chrome_executable": str(tmp_path / "missing")}) is None
    from paper_search_school.settings.config import DEFAULT_CONFIG

    # A known key: `config set chrome_executable` does not warn; Chrome is the default.
    assert DEFAULT_CONFIG["chrome_executable"] == "" and DEFAULT_CONFIG["browser_backend"] == "chrome"


def test_launch_options_are_public_chrome_switches(chrome):
    options = backend._chrome_options(False, {"server": "http://proxy.test:1"},
                                      ["--disable-features=CrossOriginOpenerPolicy,HttpsFirstBalancedModeAutoEnable",
                                       "--proxy-server=http://proxy.test:1"], {})
    assert options == {"executable_path": str(chrome), "headless": False,
                       "args": ["--disable-features=CrossOriginOpenerPolicy,HttpsFirstBalancedModeAutoEnable", "--test-type", "--lang=en-US",
                                "--accept-lang=en-US,en"],
                       "chromium_sandbox": True,
                       "proxy": {"server": "http://proxy.test:1"}, "no_viewport": True}


def test_on_macos_chrome_starts_without_its_code_sign_clone_the_drivers_own_features_kept(chrome, monkeypatch):
    # 2026-12-11: a Chrome ended with the backend left its clone behind (630 on one Mac), and another Chrome's being
    # deleted ended a Chrome at launch. Chrome takes the last --disable-features: one names the driver's, the caller's
    # and the clone's, where the caller's was.
    driver = chrome_switches.driver_disabled_features()
    assert driver and all(re.fullmatch(r"[A-Za-z0-9_]+", feature) for feature in driver)
    monkeypatch.setattr(chrome_switches, "WITHOUT_CODE_SIGN_CLONE", True)
    args = backend._chrome_options(True, None, ["--no-proxy-server", "--disable-features=Mine,Translate"], {})["args"]
    switched = [a for a in args if a.startswith("--disable-features=")]
    assert len(switched) == 1 and args.index(switched[0]) == 1 and args[0] == "--no-proxy-server"
    assert switched[0].split("=", 1)[1].split(",") == list(dict.fromkeys([*driver, "Mine", "Translate", "MacAppCodeSignClone"]))
    assert backend._chrome_options(True, None, [], {})["args"][0] == "--disable-features=" + ",".join([*driver, "MacAppCodeSignClone"])
    # The driver's own list unread: no switch of ours, which would turn its features back on.
    monkeypatch.setattr(chrome_switches, "driver_disabled_features", lambda: ())
    assert not any(a.startswith("--disable-features=") for a in backend._chrome_options(True, None, [], {})["args"])
    monkeypatch.setattr(chrome_switches, "WITHOUT_CODE_SIGN_CLONE", False)
    assert "--disable-features=Mine" in backend._chrome_options(True, None, ["--disable-features=Mine"], {})["args"]


@pytest.mark.skipif(sys.platform != "darwin" or os.environ.get("SCHOOL_LOCAL_BROWSER_TEST") != "1",
                    reason="Chrome's code-sign clone is macOS's; local Chrome opt-in")
def test_the_backends_chrome_has_the_clone_off_and_the_drivers_features_still_off(monkeypatch):
    # Chrome's own account of the features its command line turned off (chrome://version's variations), the Chrome the
    # backend launches (the tests' own wrapper of the driver's launch, tests/chrome_launch.py, set aside).
    from patchright.sync_api import BrowserType

    monkeypatch.setattr(BrowserType, "launch", getattr(BrowserType.launch, "__wrapped__", BrowserType.launch))
    browser = backend.launch(headless=True, config={"browser_backend": "chrome"})
    try:
        page = browser.new_page()
        page.goto("chrome://version/?show-variations-cmd")
        said = page.inner_text("body")
    finally:
        browser.close()
    # Its "Command-line variations" line, not the command line itself (which names the profile's folder); quoted.
    lines = [line for line in said.splitlines() if "--disable-features=" in line and "--user-data-dir" not in line]
    assert len(lines) == 1, said[:2000]
    turned_off = set(lines[0].rsplit("--disable-features=", 1)[1].split()[0].replace('"', "").split(","))
    assert "MacAppCodeSignClone" in turned_off
    assert set(chrome_switches.driver_disabled_features()) <= turned_off


def test_the_browser_is_in_english_unless_set_otherwise(chrome):
    # User, 2026-11-19: the pages as tested, in English, on every computer; browser_language "" follows the system.
    configured = backend._chrome_options(True, None, [], {"browser_language": "zh-CN"})
    # --lang does not reach the pages on a Mac or in a profile that saved its languages; --accept-lang does.
    assert configured["args"][-2:] == ["--lang=zh-CN", "--accept-lang=zh-CN,zh"]
    assert "locale" not in configured  # keep Chrome's native language list and request headers
    assert backend.accept_languages("en") == "en"
    given = backend._chrome_options(True, None, ["--accept-lang=fr-FR,fr"], {})["args"]
    assert [a for a in given if a.startswith("--accept-lang=")] == ["--accept-lang=fr-FR,fr"]
    following = backend._chrome_options(True, None, [], {"browser_language": ""})
    assert "locale" not in following
    assert not any(a.startswith(("--lang=", "--accept-lang=")) for a in following["args"])


def test_new_tabs_open_in_the_background():
    sent, opened = [], []

    class Created:
        value = "background tab"

        def __enter__(self):
            return self

        def __exit__(self, *exc):
            return False

    class Context:
        browser = type("Browser", (), {"new_browser_cdp_session": lambda self: type(
            "Session", (), {"send": lambda self, method, params: sent.append((method, params))})()})()

        def new_page(self, *args, **kwargs):
            opened.append((args, kwargs))
            return "driver tab"

        def expect_page(self):
            return Created()

    context = Context()
    backend._open_tabs_in_background(context)
    assert context.new_page() == "background tab"
    assert sent == [("Target.createTarget", {"url": "about:blank", "background": True})]
    assert context.new_page(viewport=None) == "driver tab" and opened == [((), {"viewport": None})]


def test_the_persistent_context_is_launched_by_patchright(chrome, tmp_path, monkeypatch):
    launched = {}

    class Context:
        browser = types.SimpleNamespace(version="156.0")

        def close(self):
            launched["closed"] = True

    class Chromium:
        def launch_persistent_context(self, profile, **options):
            launched.update(profile=profile, **options)
            return Context()

    class Driver:
        chromium = Chromium()

        def stop(self):
            launched["stopped"] = True

    module = types.ModuleType("patchright.sync_api")
    module.sync_playwright = lambda: types.SimpleNamespace(start=lambda: Driver())
    monkeypatch.setitem(sys.modules, "patchright.sync_api", module)
    context = backend._launch_chrome_persistent(tmp_path / "profile-chrome", False, None, [], {})
    assert launched["profile"] == str(tmp_path / "profile-chrome")
    assert launched["executable_path"] == str(chrome) and launched["no_viewport"] is True
    assert backend.browser_info() == {"backend": "chrome", "app": "Google Chrome", "version": "156.0",
                                      "driver": "patchright 1.64.4"}
    context.close()
    assert launched["closed"] and launched["stopped"]


def test_persistent_context_uses_its_own_profile_and_keeps_session_cookies(chrome, tmp_path, monkeypatch):
    calls, saved = {}, []

    class Context:
        browser = None
        pages: list = []

        def close(self):
            calls["closed"] = True

        def new_page(self):
            return object()

    def launch(profile, headless, proxy, args, config):
        calls.update(profile=profile, headless=headless)
        return Context()

    monkeypatch.setattr(backend, "_launch_chrome_persistent", launch)
    monkeypatch.setattr(backend, "wait_for_profile_release", lambda path: True)
    monkeypatch.setattr(backend, "_restore_session_cookies", lambda *a, **k: 0)
    monkeypatch.setattr(backend, "_save_session_cookies", lambda context, profile: saved.append(profile))
    monkeypatch.setattr(backend, "_open_tabs_in_background", lambda context: calls.update(background=True))
    context = backend.launch_persistent_context(str(tmp_path / "profile"), headless=False,
                                                config={"browser_backend": "chrome"})
    assert calls == {"profile": tmp_path / "profile-chrome", "headless": False, "background": True}
    context.close()
    assert calls["closed"] and saved == [tmp_path / "profile-chrome"]


def test_one_driver_package_its_errors_and_the_page_world():
    import patchright.sync_api as patchright
    from patchright._impl import _sync_base

    assert driver.Error is patchright.Error and driver.TimeoutError is patchright.TimeoutError
    assert driver.sync_bases() == [_sync_base.SyncBase]
    assert driver.main_world() == {"isolated_context": False}
    assert driver.is_driver_error(patchright.TimeoutError("t"), "TimeoutError")
    assert driver.is_driver_error(patchright.Error("e")) and not driver.is_driver_error(patchright.Error("e"), "TimeoutError")
    assert not driver.is_driver_error(RuntimeError("program bug"))


def test_the_package_imports_neither_playwright_nor_camoufox():
    root = Path(backend.__file__).resolve().parents[1]
    imports = re.compile(r"^\s*(?:from|import)\s+(?:playwright|camoufox)\b", re.M)
    assert [str(p.relative_to(root)) for p in root.rglob("*.py") if imports.search(p.read_text(encoding="utf-8"))] == []


def test_edge_when_there_is_no_chrome(tmp_path, monkeypatch):
    # Microsoft Edge when there is no Chrome (user, 2026-12-05); Chrome first when both are there. The places of a
    # Linux system, on any system (the platform is read from sys.platform alone, as this sets it).
    found = {"microsoft-edge": tmp_path / "microsoft-edge"}
    for path in found.values():
        path.write_text("")
    monkeypatch.setattr(backend.sys, "platform", "linux")
    monkeypatch.setattr(backend.shutil, "which", lambda name: str(found[name]) if name in found else None)
    assert backend.find_chrome({}) == found["microsoft-edge"]
    assert backend.browser_name(found["microsoft-edge"]) == "Microsoft Edge"
    found["google-chrome"] = tmp_path / "google-chrome"
    found["google-chrome"].write_text("")
    assert backend.find_chrome({}) == found["google-chrome"]
    assert backend.browser_name(found["google-chrome"]) == "Google Chrome"
    # A program set by chrome_executable, elsewhere: its own name.
    assert backend.browser_name(tmp_path / "chromium") == "chromium"


def test_any_browser_on_an_older_engine_is_reported(tmp_path, monkeypatch):
    # The same rule for every browser: its major (Chromium) version against the tested one.
    edge = tmp_path / "msedge.exe"
    monkeypatch.setattr(backend, "find_chrome", lambda config=None: edge)
    monkeypatch.setattr(backend, "_browser_candidates", lambda: [("Microsoft Edge", edge)])
    monkeypatch.setattr(backend, "chrome_version", lambda executable: "157.0.4300.1")
    report = backend.browser_check({})
    assert (report["browser"], report["tested"], report["outdated"]) == ("Microsoft Edge", backend.TESTED_CHROME, False)
    monkeypatch.setattr(backend, "chrome_version", lambda executable: "156.0.9999.1")
    assert backend.browser_check({})["outdated"]


def test_both_program_files_folders_even_when_the_environment_names_one(monkeypatch):
    # An MCP client passes PROGRAMFILES on and not PROGRAMFILES(X86), where Edge installs itself (2026-12-07):
    # the system drive's two Program Files folders are looked in all the same.
    assert backend.windows_program_roots({"PROGRAMFILES": "C:\\Program Files", "LOCALAPPDATA": "L", "SYSTEMDRIVE": "D:"}) \
        == ["C:\\Program Files", "D:\\Program Files (x86)", "L"]
    assert backend.windows_program_roots({}) == ["C:\\Program Files", "C:\\Program Files (x86)"]
    assert backend.windows_program_roots({"PROGRAMFILES": "P", "PROGRAMFILES(X86)": "Q"}) == ["P", "Q"]


def test_neither_chrome_nor_edge_is_said_by_name(monkeypatch, tmp_path):
    monkeypatch.setattr(backend, "find_chrome", lambda config=None: None)
    assert backend.browser_missing({}) is True
    # ego, installed, needs neither.
    monkeypatch.setattr(backend, "ego_user_data_dir", lambda config=None: tmp_path)
    assert backend.browser_missing({"browser_backend": "ego"}) is False
    monkeypatch.setattr(backend, "find_chrome", lambda config=None: tmp_path / "msedge.exe")
    assert backend.browser_missing({}) is False
