"""`paper-search-school config set` takes only values a key takes, as the settings window does, and the reminder of a
page that stands still must come before that page's wait ends (2026-12-10): a value refused is said and nothing is
written, not coerced or put back to its default without a word."""
from __future__ import annotations

import json
import tempfile
import unittest
from contextlib import redirect_stdout
from io import StringIO
from pathlib import Path
from unittest.mock import MagicMock, patch

from paper_search_school.entrypoints import cli
from paper_search_school.settings import config as config_mod
from paper_search_school.settings import user_settings
from paper_search_school.ui.progress_capsule import Api


class ConfigSetCase(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.dir = Path(folder.name)
        self.file = self.dir / "config.json"
        self.enterContext(patch.object(config_mod, "DATA_DIR", self.dir))
        self.enterContext(patch.object(config_mod, "CONFIG_FILE", self.file))
        self.enterContext(patch.dict("os.environ", {"PAPER_SEARCH_CONFIG_FILE": str(self.dir / "cli.json"),
                                                    "SCHOOL_DATA_DIR": str(self.dir)}))
        self.file.write_text(json.dumps({"school_name": "红木兰大学"}, ensure_ascii=False), encoding="utf-8")

    def config_set(self, key: str, value: str) -> tuple[int, dict]:
        out = StringIO()
        with redirect_stdout(out):
            code = cli.main(["config", "set", key, value])
        return code, json.loads(out.getvalue().strip().splitlines()[-1])

    def saved(self) -> dict:
        return json.loads(self.file.read_text(encoding="utf-8"))


class RefusedValuesTests(ConfigSetCase):
    def test_a_value_the_key_does_not_take_is_refused_and_nothing_written(self):
        before = self.file.read_text(encoding="utf-8")
        for key, value in (("browser_stall_notify_after", "900"),  # was put back to 30 without a word
                           ("progress_notify", "maybe"),  # was read as off
                           ("browser_login_timeout", "5"),  # under the window's 30
                           ("publisher_hourly_limit", "-1"),
                           ("batch_parallel_publishers", "0"),
                           ("progress_language", "fr-FR"),  # stored and never used
                           ("connect_timeout", "999"),
                           ("browser_page_wait_timeout", "soon")):
            with self.subTest(key=key, value=value):
                code, said = self.config_set(key, value)
                self.assertEqual((code, said["error"], said["key"]), (2, "invalid_value", key))
                self.assertTrue(said["message"])
                self.assertEqual(self.file.read_text(encoding="utf-8"), before)

    def test_the_numbers_of_the_window_are_refused_in_its_own_words(self):
        code, said = self.config_set("browser_login_timeout", "5")
        self.assertEqual(said["message"], "browser_login_timeout: 请输入 30 到 1800 之间的整数")

    def test_values_the_keys_take_are_saved(self):
        for key, value, saved in (("progress_notify", "on", True), ("progress_notify", "Off", False),
                                  ("progress_notify", "yes", True), ("browser_login_timeout", "30", 30),
                                  ("batch_parallel_publishers", "12", 12), ("progress_language", "fr", "fr"),
                                  ("connect_timeout", "60", 60)):
            with self.subTest(key=key, value=value):
                self.assertEqual(self.config_set(key, value), (0, {"updated": key}))
                self.assertEqual(self.saved()[key], saved)


class ReminderBeforeThePageWaitTests(ConfigSetCase):
    def test_a_reminder_at_or_after_the_page_wait_is_refused(self):
        code, said = self.config_set("browser_stall_notify_after", "60")  # the page wait is 60 by default
        self.assertEqual((code, said["message"]), (2, "browser_stall_notify_after: 需小于其他页面最多等的 60 秒"))
        code, said = self.config_set("browser_page_wait_timeout", "20")  # the reminder is 30 by default
        self.assertEqual((code, said["message"]), (2, "browser_stall_notify_after: 需小于其他页面最多等的 20 秒"))
        self.assertEqual(self.config_set("browser_stall_notify_after", "59"), (0, {"updated": "browser_stall_notify_after"}))
        self.assertNotIn("browser_page_wait_timeout", self.saved())

    def test_saved_together_they_are_checked_together(self):
        user_settings.save({"page": 20, "stalled": 10})
        self.assertEqual((self.saved()["browser_page_wait_timeout"], self.saved()["browser_stall_notify_after"]), (20, 10))
        with self.assertRaises(ValueError):
            user_settings.save({"stalled": 20})
        self.assertEqual(self.saved()["browser_stall_notify_after"], 10)

    def test_another_setting_is_saved_whatever_these_two_hold(self):
        # Saved before the check (by hand, or an older version): other settings still save; the window shows these two.
        self.file.write_text(json.dumps({"browser_stall_notify_after": 600, "browser_page_wait_timeout": 60}), encoding="utf-8")
        self.assertEqual(self.config_set("publisher_hourly_limit", "50"), (0, {"updated": "publisher_hourly_limit"}))

    def test_the_window_says_it_under_the_reminder_and_saves_nothing(self):
        api = Api(MagicMock(), MagicMock(), MagicMock())
        before = self.file.read_text(encoding="utf-8")
        self.assertEqual(api.save_settings({"stalled": "60"}), {"ok": False, "errors": {"stalled": "需小于其他页面最多等的 60 秒"}})
        self.assertEqual(api.save_settings({"login": "200", "page": "30"}), {"ok": False, "errors": {"stalled": "需小于其他页面最多等的 30 秒"}})
        self.assertEqual(self.file.read_text(encoding="utf-8"), before)
        self.assertEqual(api.save_settings({"page": "40", "stalled": "35"}), {"ok": True})
        self.assertEqual(user_settings.current()["stalled"], 35)


if __name__ == "__main__":
    unittest.main()
