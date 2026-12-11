"""The settings window's Zotero page asks PaperSearch's own command (`paper-search zotero`) and keeps
the supplementary files' switch, and the journal's metrics with their choices, in PaperSearch's config file."""
import json
import os
import subprocess
import threading
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from paper_search_school.ui import zotero_page
from paper_search_school.ui.progress_capsule import Api


def answered(reply, code=0):
    return subprocess.CompletedProcess([], code, stdout=json.dumps(reply, ensure_ascii=False) + "\n", stderr="")


class ZoteroPageTests(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory(); self.addCleanup(tmp.cleanup)
        self.config = Path(tmp.name) / "config.json"
        self.config.write_text(json.dumps({"DEFAULT_DOWNLOAD_PATH": "/papers"}))
        env = patch.dict(os.environ, {"PAPER_SEARCH_CONFIG_FILE": str(self.config), "PAPER_SEARCH_CLI": json.dumps(["node", "cli.js"])})
        env.start(); self.addCleanup(env.stop)
        os.environ.pop("EASYSCHOLAR_KEY", None)
        zotero_page._asking.update(now=False, problem="")
        self.api = Api(None, None, None)

    def test_the_state_is_what_the_command_says(self):
        reply = {"ok": True, "running": True, "version": "10.0.9", "read": True, "write": "allowed", "supplements": True,
                 "library": {"items": 3, "collections": 1}}
        with patch.object(subprocess, "run", return_value=answered(reply)) as run:
            state = self.api.zotero_state()
        self.assertEqual(state, {"running": True, "version": "10.0.9", "read": True, "write": "allowed", "supplements": True,
                                 "metrics": {"on": False, "fields": {"impact": "libraryCatalog", "zone": "callNumber", "citations": "archiveLocation"}},
                                 "easyscholar": False, "asking": False, "problem": ""})
        command, options = run.call_args.args[0], run.call_args.kwargs
        self.assertEqual(command, ["node", "cli.js", "zotero"])
        # Asking about Zotero neither updates the Skill nor checks for a new version.
        self.assertEqual((options["env"]["PAPER_SEARCH_SKILL_AUTO_UPDATE"], options["env"]["PAPER_SEARCH_UPDATE_NOTIFY"]), ("false", "false"))
        self.assertEqual(options["encoding"], "utf-8")

    def test_no_command_no_answer_and_a_broken_answer_are_told_apart(self):
        with patch.object(zotero_page, "paper_search_command", return_value=None):
            self.assertEqual(self.api.zotero_state()["problem"], "command_missing")
        with patch.object(subprocess, "run", side_effect=subprocess.TimeoutExpired("x", 30)):
            self.assertEqual(self.api.zotero_state()["problem"], "timeout")
        with patch.object(subprocess, "run", return_value=subprocess.CompletedProcess([], 1, stdout="not json", stderr="")):
            state = self.api.zotero_state()
        self.assertEqual((state["problem"], state["running"], state["write"]), ("failed", False, "unknown"))

    def test_open_starts_zotero_through_the_command(self):
        closed = {"ok": False, "code": "zotero_not_running", "message": "…", "next": "…"}
        with patch.object(subprocess, "run", return_value=answered(closed, 1)) as run:
            self.assertEqual(self.api.zotero_open()["problem"], "zotero_not_running")
        self.assertEqual(run.call_args.args[0], ["node", "cli.js", "zotero", "open"])
        opened = {"ok": True, "running": True, "version": "10.0.8", "read": False, "write": "unknown", "opened": True}
        with patch.object(subprocess, "run", return_value=answered(opened)):
            self.assertEqual(self.api.zotero_open(), {"running": True, "version": "10.0.8", "read": False, "write": "unknown",
                                                      "supplements": True, "easyscholar": False, "asking": False, "problem": "",
                                                      "metrics": {"on": False, "fields": {"impact": "libraryCatalog", "zone": "callNumber", "citations": "archiveLocation"}}})

    def test_allow_waits_for_zoteros_dialog_beside_the_window(self):
        release = threading.Event()
        calls = []

        def run(command, **options):
            calls.append((command, options["timeout"]))
            if command[-1] == "allow":
                release.wait(5)
                return answered({"ok": False, "code": "zotero_write_denied"}, 1)
            return answered({"ok": True, "running": True, "version": "10.0.9", "read": True, "write": "none"})

        with patch.object(subprocess, "run", side_effect=run):
            self.assertEqual(self.api.zotero_allow(), {"asking": True})
            # Asked again while the dialog is open: not a second dialog.
            self.assertEqual(self.api.zotero_allow(), {"asking": True})
            self.assertTrue(self.api.zotero_state()["asking"])
            release.set()
            for _ in range(200):
                if not zotero_page._asking["now"]:
                    break
                threading.Event().wait(0.01)
            state = self.api.zotero_state()
        self.assertEqual((state["asking"], state["problem"], state["write"]), (False, "zotero_write_denied", "none"))
        self.assertEqual([call for call in calls if call[0][-1] == "allow"], [(["node", "cli.js", "zotero", "allow"], zotero_page.ALLOW_TIMEOUT)])
        # Allowed later: what the last asking came to is no longer said.
        with patch.object(subprocess, "run", return_value=answered({"ok": True, "running": True, "version": "10.0.9", "read": True, "write": "allowed"})):
            self.assertEqual(self.api.zotero_state()["problem"], "")

    def test_the_switch_saves_at_once_in_papersearchs_config(self):
        self.assertTrue(zotero_page.supplements())
        self.assertEqual(self.api.set_zotero_supplements(False), {"ok": True, "supplements": False})
        saved = json.loads(self.config.read_text())
        self.assertEqual(saved, {"DEFAULT_DOWNLOAD_PATH": "/papers", "PAPER_SEARCH_ZOTERO_SUPPLEMENTS": "false"})
        self.assertFalse(zotero_page.supplements())
        # On is how it is without the value: nothing is left in the file.
        self.assertEqual(self.api.set_zotero_supplements(True), {"ok": True, "supplements": True})
        self.assertEqual(json.loads(self.config.read_text()), {"DEFAULT_DOWNLOAD_PATH": "/papers"})
        self.assertEqual(self.api.set_zotero_supplements("yes")["ok"], False)


    def test_the_metrics_switch_and_its_choices_save_at_once(self):
        usual = {"impact": "libraryCatalog", "zone": "callNumber", "citations": "archiveLocation"}
        self.assertEqual(zotero_page.metrics(), {"on": False, "fields": usual})
        # On, with the zone the page started on, and two of them on lines of Extra: what is the default is not written.
        wanted = {"on": True, "zone": "xr", "fields": {"impact": "extra", "zone": "callNumber", "citations": "extra"}}
        self.assertEqual(self.api.set_zotero_metrics(wanted), {"ok": True, "metrics": wanted})
        self.assertEqual(json.loads(self.config.read_text()), {"DEFAULT_DOWNLOAD_PATH": "/papers", "PAPER_SEARCH_ZOTERO_METRICS": "true",
                                                               "PAPER_SEARCH_ZOTERO_ZONE": "xr", "PAPER_SEARCH_ZOTERO_IMPACT_FIELD": "extra",
                                                               "PAPER_SEARCH_ZOTERO_CITATIONS_FIELD": "extra"})
        # Two in one field, a table or a field there is not: nothing saved, said why.
        before = self.config.read_text()
        self.assertEqual(self.api.set_zotero_metrics({**wanted, "fields": {"impact": "rights", "zone": "rights"}}), {"ok": False, "error": "两项不能写到同一个字段"})
        self.assertEqual(self.api.set_zotero_metrics({**wanted, "zone": "scopus"}), {"ok": False, "error": "没有这个分区"})
        self.assertEqual(self.api.set_zotero_metrics({**wanted, "fields": {"impact": "title"}}), {"ok": False, "error": "没有这个字段"})
        self.assertEqual(self.api.set_zotero_metrics({"on": "yes"})["ok"], False)
        self.assertEqual(self.config.read_text(), before)
        # Off: the switch's value goes, the choices stay for when it is turned on again.
        self.assertEqual(self.api.set_zotero_metrics({**wanted, "on": False})["metrics"]["on"], False)
        self.assertNotIn("PAPER_SEARCH_ZOTERO_METRICS", json.loads(self.config.read_text()))
        self.assertEqual(zotero_page.metrics()["zone"], "xr")
        # The page says when EasyScholar's key is there (the impact factor and the zone need it).
        self.assertFalse(zotero_page.easyscholar())
        self.config.write_text(json.dumps({**json.loads(self.config.read_text()), "EASYSCHOLAR_KEY": "k"}))
        self.assertTrue(zotero_page.easyscholar())


if __name__ == "__main__":
    unittest.main()
