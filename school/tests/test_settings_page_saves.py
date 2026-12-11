"""What the settings window's 保存 writes (2026-12-10): only what was changed on the page; the download folder in
effect sent back unchanged is not written, so a folder never set stays unset."""
from __future__ import annotations

import json
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import MagicMock, patch

from paper_search_school.settings import config as config_mod
from paper_search_school.settings import download_directory
from paper_search_school.ui.progress_capsule import Api


class SaveSettingsTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.dir = Path(folder.name)
        self.cli = self.dir / "cli.json"
        self.enterContext(patch.object(config_mod, "DATA_DIR", self.dir))
        self.enterContext(patch.object(config_mod, "CONFIG_FILE", self.dir / "config.json"))
        self.enterContext(patch.dict("os.environ", {"PAPER_SEARCH_CONFIG_FILE": str(self.cli), "HOME": str(self.dir)}))
        os.environ.pop(download_directory.KEY, None)  # restored with the rest of the environment

    def test_the_folder_in_effect_sent_back_is_not_written(self):
        api = Api(MagicMock(), MagicMock(), MagicMock())
        self.assertEqual(api.save_settings({}, download_directory.current()), {"ok": True})
        self.assertFalse(self.cli.exists())  # a folder never set stays unset: the default follows the user's home
        self.assertEqual(api.save_settings({}, str(self.dir / "papers")), {"ok": True})
        self.assertEqual(json.loads(self.cli.read_text(encoding="utf-8"))[download_directory.KEY], str(self.dir / "papers"))

    def test_nothing_sent_nothing_written(self):
        self.assertEqual(Api(MagicMock(), MagicMock(), MagicMock()).save_settings({}, None, None), {"ok": True})
        self.assertFalse((self.dir / "config.json").exists())
        self.assertFalse(self.cli.exists())


if __name__ == "__main__":
    unittest.main()
