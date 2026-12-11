"""How the backend's config.json is read and written (2026-12-10): a byte-order mark is no fault; a file that cannot be
read is never written over; a save writes only what was set and keeps what another writer changed meanwhile; every
writer, in any process, takes its turn."""
from __future__ import annotations

import json
import subprocess
import sys
import tempfile
import threading
import time
import unittest
from pathlib import Path
from unittest.mock import MagicMock, patch

from paper_search_school.entrypoints import cli
from paper_search_school.schools import school_login
from paper_search_school.settings import config as config_mod
from paper_search_school.settings import user_settings
from paper_search_school.ui.progress_capsule import Api

ROOT = Path(__file__).resolve().parents[1]
RED = "https://idp.redmagnolia.example/idp/shibboleth"
HERON = "https://idp.greyheron.example/idp/shibboleth"
SAVED = {"school_name": "红木兰大学", "idp_entity_id": RED, "publisher_institution_federation": "carsi",
         "saved_schools": [{"school_name": "红木兰大学", "idp_entity_id": RED}],
         "school_logins": {RED: {"username": "u1", "password": "p1", "enabled": True, "off": ""}},
         "publisher_hourly_limit": 30}


class ConfigFileCase(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.dir = Path(folder.name)
        self.file = self.dir / "config.json"
        self.enterContext(patch.object(config_mod, "DATA_DIR", self.dir))
        self.enterContext(patch.object(config_mod, "CONFIG_FILE", self.file))
        # PaperSearch's own config (the download folder, the keys) in the test's folder too.
        self.enterContext(patch.dict("os.environ", {"PAPER_SEARCH_CONFIG_FILE": str(self.dir / "cli.json"),
                                                    "SCHOOL_DATA_DIR": str(self.dir)}))

    def saved(self) -> dict:
        return json.loads(self.file.read_text(encoding="utf-8"))


class ByteOrderMarkTests(ConfigFileCase):
    def test_a_file_with_a_byte_order_mark_is_read_and_kept(self):
        # As an editor or Windows PowerShell 5.1's Set-Content -Encoding UTF8 writes it.
        self.file.write_text(json.dumps(SAVED, ensure_ascii=False), encoding="utf-8-sig")
        loaded = config_mod.load_config()
        self.assertEqual((loaded["school_name"], loaded["publisher_hourly_limit"]), ("红木兰大学", 30))
        user_settings.set_notify(True)  # the window's 系统通知 switch
        saved = self.saved()
        self.assertEqual(saved["school_logins"], SAVED["school_logins"])
        self.assertEqual((saved["school_name"], saved["publisher_hourly_limit"], saved["progress_notify"]), ("红木兰大学", 30, True))


class UnreadableFileTests(ConfigFileCase):
    BROKEN = '{"school_name": "红木兰大学", "school_logins": {'

    def setUp(self):
        super().setUp()
        self.file.write_text(self.BROKEN, encoding="utf-8")

    def assert_untouched(self):
        self.assertEqual(self.file.read_text(encoding="utf-8"), self.BROKEN)

    def test_reading_falls_back_to_the_defaults_and_strict_reading_says_why(self):
        self.assertEqual(config_mod.load_config()["school_name"], "")
        with self.assertRaises(config_mod.ConfigUnreadable) as said:
            config_mod.load_config(strict=True)
        self.assertIn(str(self.file), str(said.exception))

    def test_no_writer_saves_over_it(self):
        writers = [
            lambda: config_mod.update_config("publisher_hourly_limit", "50"),
            lambda: config_mod.save_config({**config_mod.load_config(), "progress_notify": True}),
            lambda: user_settings.set_notify(True),
            lambda: user_settings.save({"login": 200}),
            lambda: user_settings.set_language("en"),
            lambda: school_login.save(RED, "u1", "p1"),
        ]
        for write in writers:
            with self.subTest(write=write), self.assertRaises(config_mod.ConfigUnreadable):
                write()
            self.assert_untouched()
        with self.assertRaises(config_mod.ConfigUnreadable):
            with config_mod.editing() as cfg:
                cfg["progress_notify"] = True
        self.assert_untouched()

    def test_the_window_says_so_and_saves_nothing(self):
        api = Api(MagicMock(), MagicMock(), MagicMock())
        for answer in (api.set_notifications(True), api.set_retry(True), api.set_language("en")):
            self.assertFalse(answer["ok"])
            self.assertTrue(answer["error"].startswith("设置文件读不出来，没有保存："), answer)
        answer = api.save_settings({"login": "200"})
        self.assertTrue(answer["errors"][""].startswith("设置文件读不出来，没有保存："), answer)
        self.assert_untouched()

    def test_the_command_line_says_so_and_saves_nothing(self):
        from contextlib import redirect_stdout
        from io import StringIO

        for args in (["config", "set", "publisher_hourly_limit", "50"], ["setup", "--carsi"], ["use", "红木兰大学"]):
            out = StringIO()
            with self.subTest(args=args), redirect_stdout(out):
                self.assertEqual(cli.main(args), 2)
            said = json.loads(out.getvalue().strip().splitlines()[-1])
            self.assertEqual(said["error"], "config_unreadable")
            self.assert_untouched()


class OnlyWhatIsSetTests(ConfigFileCase):
    def test_a_save_writes_what_was_set_and_no_default(self):
        user_settings.set_notify(True)
        self.assertEqual(self.saved(), {"progress_notify": True})
        user_settings.save({"login": 200})
        self.assertEqual(self.saved(), {"progress_notify": True, "browser_login_timeout": 200})
        # A value the user sets is kept even when it is the default.
        config_mod.update_config("publisher_hourly_limit", "100")
        self.assertEqual(self.saved()["publisher_hourly_limit"], 100)
        self.assertNotIn("progress_language", self.saved())

    def test_a_key_removed_from_a_loaded_config_goes_back_to_its_default(self):
        config_mod.update_config("publisher_hourly_limit", "40")
        loaded = config_mod.load_config()
        loaded.pop("publisher_hourly_limit")
        config_mod.save_config(loaded)
        self.assertNotIn("publisher_hourly_limit", self.saved())


class ChangedMeanwhileTests(ConfigFileCase):
    def setUp(self):
        super().setUp()
        self.file.write_text(json.dumps(SAVED, ensure_ascii=False), encoding="utf-8")

    def test_a_save_keeps_what_another_writer_changed_since_it_read(self):
        mine = config_mod.load_config()
        school_login.turn_off(RED, "rejected")  # another writer, meanwhile
        mine["publisher_hourly_limit"] = 60
        config_mod.save_config(mine)
        saved = self.saved()
        self.assertEqual((saved["school_logins"][RED]["enabled"], saved["publisher_hourly_limit"]), (False, 60))

    def test_use_keeps_an_auto_sign_in_turned_off_while_it_looked_the_school_up(self):
        def found(cfg, query, also):
            # While `use` asks the federations' lists, a download's refusal turns the default school's account off.
            school_login.turn_off(RED, "rejected")
            cfg.update(school_name="灰鹭学院", school_name_en="Grey Heron College", school_entry_name="",
                       idp_entity_id=HERON, idp_login_hosts=[], idp_login_pages=[], idp_domains=["greyheron.example"],
                       publisher_institution_federation="carsi", carsi_enabled=True)
            return None

        from contextlib import redirect_stdout
        from io import StringIO

        with patch.object(cli, "_find_school", side_effect=found), redirect_stdout(StringIO()):
            self.assertEqual(cli.main(["use", "灰鹭学院"]), 0)
        saved = self.saved()
        self.assertEqual(saved["idp_entity_id"], HERON)
        self.assertFalse(saved["school_logins"][RED]["enabled"])
        self.assertEqual([entry["idp_entity_id"] for entry in saved["saved_schools"]], [RED, HERON])

    def test_setup_keeps_a_school_added_in_the_window_while_it_looked_one_up(self):
        def found(cfg, query, also):
            listed = config_mod.load_config()
            with config_mod.editing() as other:  # the window's 添加学校, meanwhile
                other["saved_schools"] = [*listed["saved_schools"], {"school_name": "青松学院", "idp_entity_id": "https://idp.pine.example"}]
            cfg.update(school_name="灰鹭学院", idp_entity_id=HERON, publisher_institution_federation="carsi")
            return None

        from contextlib import redirect_stdout
        from io import StringIO

        with patch.object(cli, "_find_school", side_effect=found), redirect_stdout(StringIO()):
            self.assertEqual(cli.main(["setup", "--institution", "灰鹭学院"]), 0)
        names = [entry["school_name"] for entry in self.saved()["saved_schools"]]
        self.assertEqual(names, ["红木兰大学", "青松学院", "灰鹭学院"])


class OneWriterAtATimeTests(ConfigFileCase):
    def test_a_writer_in_another_thread_waits_for_the_one_writing(self):
        started, release = threading.Event(), threading.Event()

        def hold():
            with config_mod.writing():
                started.set()
                release.wait(5)

        holder = threading.Thread(target=hold)
        holder.start()
        started.wait(5)
        done = []
        writer = threading.Thread(target=lambda: done.append(config_mod.update_config("publisher_hourly_limit", "70")))
        writer.start()
        writer.join(0.3)
        self.assertFalse(done)  # still waiting
        release.set()
        holder.join(5)
        writer.join(5)
        self.assertEqual(self.saved()["publisher_hourly_limit"], 70)

    def test_a_writer_in_another_process_waits_for_the_one_writing(self):
        script = (
            "import sys, time\n"
            "from pathlib import Path\n"
            "from paper_search_school.settings import config\n"
            "config.DATA_DIR = Path(sys.argv[1]); config.CONFIG_FILE = config.DATA_DIR / 'config.json'\n"
            "with config.writing():\n"
            "    print('held', flush=True); time.sleep(1.0)\n")
        holder = subprocess.Popen([sys.executable, "-c", script, str(self.dir)], cwd=ROOT, stdout=subprocess.PIPE, text=True)
        self.addCleanup(holder.wait, 10)
        self.assertEqual(holder.stdout.readline().strip(), "held")
        began = time.monotonic()
        config_mod.update_config("publisher_hourly_limit", "80")
        self.assertGreater(time.monotonic() - began, 0.5)
        self.assertEqual(self.saved()["publisher_hourly_limit"], 80)
        holder.stdout.close()


if __name__ == "__main__":
    unittest.main()
