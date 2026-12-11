"""What keeps an AI tool from setting the backend up wrong (2026-12-05): the settings window whose page never loaded
is reported, not taken for open, and PaperSearch's own config folder is refused as the backend's data directory."""
import argparse
import contextlib
import io
import json
import os
import sys
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import mock

from paper_search_school.entrypoints import cli
from paper_search_school.settings import config, data_home
from paper_search_school.ui import progress_reporter


class SettingsPageNotLoadedTests(unittest.TestCase):
    def settings(self, target, shown):
        out = io.StringIO()
        with mock.patch.dict(os.environ, {"SSH_CONNECTION": ""}), contextlib.redirect_stdout(out), \
                mock.patch.object(sys, "platform", "darwin"), mock.patch.dict(sys.modules, {"webview": mock.Mock()}), \
                mock.patch.object(progress_reporter, "open_settings", return_value="opened"), \
                mock.patch.object(progress_reporter, "settings_shown", return_value=shown), \
                mock.patch.object(progress_reporter, "close_unshown_window") as closed:
            code = cli._cmd_settings(argparse.Namespace(target=target))
        return code, json.loads(out.getvalue()), closed

    def test_a_blank_window_is_closed_and_the_user_sent_to_their_own_terminal(self):
        code, reply, closed = self.settings("keys", False)
        self.assertEqual((code, reply["ok"]), (1, False))
        self.assertIn("系统终端", reply["error"])
        self.assertIn("paper-search settings keys", reply["error"])
        closed.assert_called_once_with()

    def test_a_window_that_shows_the_settings_is_left_open(self):
        code, reply, closed = self.settings("home", True)
        self.assertEqual((code, reply), (0, {"ok": True, "window": "opened", "page": "home"}))
        closed.assert_not_called()


class DataDirectoryGuardTests(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.dir = Path(tmp.name)
        self.env = mock.patch.dict(os.environ, {"PAPER_SEARCH_CONFIG_FILE": str(self.dir / "cli" / "config.json")})
        self.env.start()
        self.addCleanup(self.env.stop)

    def test_the_backends_own_folder_passes(self):
        self.assertIsNone(data_home.misplaced(self.dir))
        (self.dir / "config.json").write_text(json.dumps({"browser_backend": "chrome", "school_name": "x"}))
        self.assertIsNone(data_home.misplaced(self.dir))

    def test_paper_searchs_config_file_is_refused_by_its_keys_or_its_place(self):
        (self.dir / "config.json").write_text(json.dumps({"PAPER_SEARCH_SCHOOL_ENABLED": "true", "browser_backend": "chrome"}))
        self.assertIn("SCHOOL_DATA_DIR", data_home.misplaced(self.dir))
        cli_dir = self.dir / "cli"
        cli_dir.mkdir()
        self.assertIn("paper-search school install --force", data_home.misplaced(cli_dir))

    def test_commands_and_saving_stop_there(self):
        (self.dir / "config.json").write_text(json.dumps({"EASYSCHOLAR_KEY": "k"}))
        out = io.StringIO()
        with mock.patch.object(config, "DATA_DIR", self.dir), contextlib.redirect_stdout(out):
            self.assertEqual(cli.main(["config", "get", "browser_backend"]), 2)
            with self.assertRaises(ValueError):
                config.save_config({"browser_backend": "chrome"})
        self.assertFalse(json.loads(out.getvalue())["ok"])
        self.assertEqual(json.loads((self.dir / "config.json").read_text()), {"EASYSCHOLAR_KEY": "k"})


class DefaultDataDirectoryTests(unittest.TestCase):
    def test_run_by_hand_the_backend_uses_paper_searchs_data_directory(self):
        with TemporaryDirectory() as tmp, mock.patch.dict(os.environ, {"XDG_DATA_HOME": tmp}):
            for name in ("SCHOOL_DATA_DIR", "CARSI_DATA_DIR"):
                os.environ.pop(name, None)
            self.assertEqual(data_home.default_data_dir(), Path(tmp) / "paper-search-cli" / "school")
            os.environ.pop("XDG_DATA_HOME")
            self.assertEqual(data_home.default_data_dir().parent, Path.home() / ".local" / "share" / "paper-search-cli")


if __name__ == "__main__":
    unittest.main()
