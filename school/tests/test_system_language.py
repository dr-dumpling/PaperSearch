"""The windows' language (user, 2026-12-09): the one the user picked, else the system's display language, else English;
only a pick saves one. PaperSearch's command line decides the same (tests/services/WindowLanguage.test.ts reads the
same cases, fixtures/system_languages.json)."""
import json
import os
import subprocess
import unittest
from contextlib import contextmanager
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import MagicMock, patch

from paper_search_school.settings import config, system_language, user_settings
from paper_search_school.ui import i18n
from paper_search_school.ui.progress_capsule import Api, Notifier

CASES = json.loads((Path(__file__).parent / "fixtures" / "system_languages.json").read_text(encoding="utf-8"))
#: A system in each of the windows' languages.
SYSTEMS = {"zh": "zh-Hans-CN", "zh-Hant": "zh-Hant-TW", "en": "en-CN", "ja": "ja-JP", "ko": "ko-KR", "fr": "fr-FR"}
MAC_LANGUAGES = '(\n    "en-CN",\n    "zh-Hans-CN"\n)\n'


@contextmanager
def backend_settings(saved=None):
    """The backend's config.json in a scratch folder (its path is fixed when it is imported); ``saved``: the language
    in it, None for no file."""
    with TemporaryDirectory() as tmp, patch.object(config, "DATA_DIR", Path(tmp)), \
         patch.object(config, "CONFIG_FILE", Path(tmp) / "config.json"):
        if saved is not None:
            (Path(tmp) / "config.json").write_text(json.dumps({"progress_language": saved, "school_name": "红木兰大学"}),
                                                   encoding="utf-8")
        yield Path(tmp) / "config.json"


def system(locale: str):
    return patch.object(system_language, "system_locale", return_value=locale)


def saved_language(file: Path):
    return json.loads(file.read_text(encoding="utf-8")).get("progress_language") if file.exists() else None


class SharedCasesTests(unittest.TestCase):
    """The cases PaperSearch's command line checks too: both give the same answers."""

    def test_a_locales_language(self):
        for locale, expected in CASES["locales"]:
            with self.subTest(locale=locale):
                self.assertEqual(system_language.language_of(locale), expected)

    def test_the_windows_language_from_a_choice_and_the_system(self):
        for saved, locale, expected in CASES["windows"]:
            with self.subTest(saved=saved, system=locale), backend_settings(saved), system(locale):
                self.assertEqual(user_settings.language(), expected)
                api = Api(MagicMock(), MagicMock(), MagicMock())
                self.assertEqual(api.settings()["language"], expected)

    def test_every_language_of_the_windows_is_reached(self):
        self.assertEqual({expected for _, expected in CASES["locales"]} - {None}, set(i18n.LANGUAGES))
        windows = CASES["windows"]
        for language in i18n.LANGUAGES:
            with self.subTest(language=language):
                # Picked, and followed from the system with none picked.
                self.assertTrue([case for case in windows if case[0] == language and case[2] == language])
                self.assertTrue([case for case in windows if case[0] in (None, "") and case[2] == language])


class FirstUseTests(unittest.TestCase):
    def test_none_picked_the_windows_follow_the_system_and_no_setting_saves_a_language(self):
        with backend_settings() as file, system("ja-JP"):
            api = Api(MagicMock(), MagicMock(), MagicMock())
            with patch("paper_search_school.ui.progress_capsule.read_state", return_value=None), \
                 patch("paper_search_school.ui.progress_capsule.take_settings_request", return_value=None):
                self.assertEqual(api.state()["lang"], "ja")
            # The settings window shows the language it speaks, and opening it saves nothing.
            self.assertEqual(api.settings()["language"], "ja")
            self.assertFalse(file.exists())
            # Other settings saved: only they are written (2026-12-10), no language among them.
            user_settings.set_notify(True)
            user_settings.save({"login": 200})
            api.set_notifications(False)
            self.assertTrue(file.exists())
            self.assertNotIn("progress_language", json.loads(file.read_text(encoding="utf-8")))
            self.assertEqual(user_settings.language(), "ja")

    def test_the_system_changed_before_a_pick_the_windows_change_with_it(self):
        with backend_settings() as file, system("ko-KR"):
            user_settings.set_retry(True)
            self.assertEqual(user_settings.language(), "ko")
            with system("fr-CA"):
                self.assertEqual(user_settings.language(), "fr")
                self.assertEqual(Api(MagicMock(), MagicMock(), MagicMock()).settings()["language"], "fr")
            self.assertIsNone(saved_language(file))

    def test_a_pick_stays_whatever_the_system_says(self):
        for language in i18n.LANGUAGES:
            other = next(locale for code, locale in SYSTEMS.items() if code != language)
            with self.subTest(language=language), backend_settings() as file, system(SYSTEMS[language]):
                api = Api(MagicMock(), MagicMock(), MagicMock())
                self.assertEqual(api.set_language(language), {"ok": True, "language": language})
                self.assertEqual(saved_language(file), language)
                with system(other):
                    user_settings.set_notify(True)
                    self.assertEqual(user_settings.language(), language)
                    self.assertEqual(saved_language(file), language)

    def test_a_language_saved_before_stays_picked(self):
        # Both of the user's machines hold "zh", written by the old default: they stay Chinese (no migration).
        with backend_settings("zh"), system("en-CN"):
            self.assertEqual(user_settings.language(), "zh")

    def test_only_the_windows_languages_can_be_picked(self):
        with backend_settings() as file, system("ko-KR"):
            with self.assertRaises(ValueError):
                user_settings.set_language("de")
            self.assertFalse(Api(MagicMock(), MagicMock(), MagicMock()).set_language("de")["ok"])
            self.assertFalse(file.exists())

    def test_a_notification_speaks_the_systems_language_with_none_picked(self):
        state = {"status": "running", "run_id": "r", "current": "10.1/x",
                 "attention": {"login": {"message": "请在浏览器窗口完成机构登录", "since": 1}}}
        for language, locale in SYSTEMS.items():
            sent = []
            with self.subTest(language=language), backend_settings(), system(locale), \
                 patch.object(user_settings, "notify_enabled", return_value=True), \
                 patch("threading.Thread", side_effect=lambda target, args, daemon: MagicMock(start=lambda: target(*args))):
                Notifier(send=lambda title, body, state: sent.append(body)).observe(state)
            self.assertEqual(sent, [i18n.translate("请在浏览器窗口完成机构登录", language)])


class SystemLocaleTests(unittest.TestCase):
    def test_on_the_mac_the_first_preferred_language(self):
        calls = []

        def run(answers):
            def answer(args):
                calls.append(args)
                return answers.get(args[2], "")
            return answer

        env = {"LANG": "fr_FR.UTF-8"}
        self.assertEqual(system_language.system_locale("darwin", env, run({"-g": MAC_LANGUAGES})), "en-CN")
        self.assertEqual(calls[0], ["/usr/bin/defaults", "read", "-g", "AppleLanguages"])
        # Not set for the user: the computer's; neither, the locale variables (which follow the regional format).
        self.assertEqual(system_language.system_locale(
            "darwin", env, run({"/Library/Preferences/.GlobalPreferences": '(\n    "ja-JP"\n)\n'})), "ja-JP")
        self.assertEqual(system_language.system_locale("darwin", env, run({})), "fr_FR.UTF-8")

    def test_what_defaults_prints(self):
        self.assertEqual(system_language.first_listed(MAC_LANGUAGES), "en-CN")
        self.assertEqual(system_language.first_listed("(\n    en,\n    \"zh-Hans\"\n)"), "en")
        self.assertEqual(system_language.first_listed("(\n)\n"), "")
        self.assertEqual(system_language.first_listed(""), "")

    def test_elsewhere_the_locale_variables_in_their_order(self):
        locale = lambda env: system_language.system_locale("linux", env)
        self.assertEqual(locale({"LANG": "ko_KR.UTF-8"}), "ko_KR.UTF-8")
        self.assertEqual(locale({"LANGUAGE": "zh_TW:en", "LANG": "en_US.UTF-8"}), "zh_TW")
        self.assertEqual(locale({"LC_MESSAGES": "ja_JP.UTF-8", "LANGUAGE": "fr", "LANG": "en_US.UTF-8"}), "ja_JP.UTF-8")
        self.assertEqual(locale({"LC_ALL": "C", "LANG": "zh_CN.UTF-8"}), "C")
        self.assertEqual(locale({"LC_ALL": " ", "LANG": "fr_FR"}), "fr_FR")
        self.assertEqual(locale({}), "")
        with patch.object(system_language, "system_locale", return_value="C"):
            self.assertEqual(system_language.system_language(), "en")
        with patch.object(system_language, "system_locale", return_value=""):
            self.assertEqual(system_language.system_language(), "en")

    @unittest.skipIf(os.name == "nt", "Windows reads its own")
    def test_windows_not_readable_the_locale_variables(self):
        self.assertEqual(system_language.system_locale("win32", {"LANG": "ko_KR"}), "ko_KR")
        # ctypes not loadable (as when a test calls itself Windows before ctypes was first imported).
        with patch.dict("sys.modules", {"ctypes": None}):
            self.assertEqual(system_language.system_locale("win32", {"LANG": "fr_FR"}), "fr_FR")

    def test_the_real_system_names_one_of_the_windows_languages(self):
        self.assertIn(system_language.system_language(), i18n.LANGUAGES)

    @unittest.skipUnless(os.name == "nt", "Windows only")
    def test_windows_says_its_display_language(self):
        shown = subprocess.run(["powershell", "-NoProfile", "-NonInteractive", "-Command",
                                "[Globalization.CultureInfo]::CurrentUICulture.Name"],
                               capture_output=True, text=True, timeout=60, check=True).stdout.strip()
        found = system_language.system_locale()
        self.assertTrue(found)
        self.assertEqual(system_language.language_of(found), system_language.language_of(shown))


if __name__ == "__main__":
    unittest.main()
