"""After a paper of a batch waited on the user in vain, the batch's later waits on them are short (60 s, the caller's
``user_wait: short``). The progress window says so on its prompt, and a press in it is the user back: the later papers
wait on them as usual (2026-12-10). It also says why the school's sign-in is not filled in this time, as PaperSearch
tells the backend (PAPER_SEARCH_PRO_SCHOOL_LOGIN_OFF)."""
from __future__ import annotations

import json
import os
import time
import unittest
from unittest.mock import MagicMock, patch

from paper_search_school.engine.batch_common import AWAY_WAIT_SEC
from paper_search_school.entrypoints import server
from paper_search_school.settings import entitlements
from paper_search_school.ui import progress_reporter as pr
from paper_search_school.ui import progress_view
from paper_search_school.ui.progress_capsule import Api

WAITED_OUT = {"success": False, "error_type": "login_timeout", "reason": "login_timeout"}


class AwayTests(unittest.TestCase):
    def setUp(self):
        pr.progress_path().unlink(missing_ok=True)
        entitlements.away_again()
        self.addCleanup(entitlements.away_again)
        pr._STATE = {}
        self.calls = []

    def download(self, index: int, answer=None, user_wait="short"):
        def fetched(identifier, output_dir, **kwargs):
            self.calls.append(kwargs.get("user_wait"))
            return dict(answer or {"success": True, "file": "x.pdf"})

        pr._STATE = {}  # each paper in a backend process of its own
        with patch.object(server, "download", side_effect=fetched):
            server.school_download(f"10.1000/{index}", None, batch_id="b-away", batch_index=index, batch_total=5,
                                   user_wait=user_wait)
        return json.loads(pr.progress_path().read_text(encoding="utf-8"))

    def test_the_window_says_the_short_wait_and_a_press_in_it_ends_it(self):
        state = self.download(2)
        self.assertEqual((self.calls[-1], state["away"]), ("short", AWAY_WAIT_SEC))
        self.assertEqual(progress_view.view({**state, "status": "running"}, time.time())["away"], AWAY_WAIT_SEC)
        # A press in the window while the batch is short of the user: they are back.
        api = Api(MagicMock(), MagicMock(), MagicMock())
        with patch("paper_search_school.ui.progress_capsule.read_state", return_value={**state, "status": "running"}):
            api.act("skip_item", "10.1000/2", str(state.get("run_id") or ""))
            with patch("paper_search_school.ui.progress_capsule.take_settings_request", return_value=None):
                self.assertEqual(api.state()["away"], 0)  # said at once, before the next paper
        self.assertTrue(entitlements.came_back("b-away"))
        # The caller still asks for short waits: the later papers wait as usual.
        state = self.download(3)
        self.assertEqual((self.calls[-1], state["away"]), (None, 0))
        # One of them waits on the user in vain again: short again from the next.
        self.download(4, WAITED_OUT)
        self.assertFalse(entitlements.came_back("b-away"))
        state = self.download(5)
        self.assertEqual((self.calls[-1], state["away"]), ("short", AWAY_WAIT_SEC))

    def test_no_short_wait_nothing_said_and_a_press_changes_nothing(self):
        state = self.download(2, user_wait=None)
        self.assertEqual((self.calls[-1], state["away"]), (None, 0))
        api = Api(MagicMock(), MagicMock(), MagicMock())
        with patch("paper_search_school.ui.progress_capsule.read_state", return_value={**state, "status": "running"}):
            api.act("skip_item", "10.1000/2", str(state.get("run_id") or ""))
        self.assertFalse(entitlements.came_back("b-away"))

    def test_the_backend_is_told_why_the_sign_in_is_not_filled_in(self):
        with patch.dict(os.environ, {"PAPER_SEARCH_PRO_SCHOOL_LOGIN_OFF": "markdown_pro_key_required"}):
            state = self.download(2, user_wait=None)
        self.assertEqual(state["login_off"], "markdown_pro_key_required")
        self.assertEqual(progress_view.view({**state, "status": "running"}, time.time())["login_off"], "markdown_pro_key_required")
        os.environ.pop("PAPER_SEARCH_PRO_SCHOOL_LOGIN_OFF", None)
        self.assertEqual(self.download(3, user_wait=None)["login_off"], "")
        # Only a code goes to the window.
        self.assertEqual(progress_view.view({**state, "status": "running", "login_off": "<b>x</b>"}, time.time())["login_off"], "")


if __name__ == "__main__":
    unittest.main()
