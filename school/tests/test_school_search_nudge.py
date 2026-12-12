"""Elsevier ID listed nothing for "Hong Mu-lan University" typed key by key (2026-12-12): the chooser's minute ran out
with the user asked after 32 s, 原因不明. The search is nudged as a person would (the last key typed again, twice at
most), the page's wait counts from when the user was asked, and the ending says the school list did not show."""
import time
import unittest
from types import SimpleNamespace
from unittest.mock import MagicMock, Mock, patch

from paper_search_school.engine import bridge
from paper_search_school.engine.batch import DownloadResult
from paper_search_school.engine.login import choose_school
from paper_search_school.engine.waits.deadlines import WaitDeadlines
from paper_search_school.ui import i18n

QUERY = "Hong Mu-lan University"


def chooser(listed_after_nudge: int | None):
    """A chooser whose search answers only after ``listed_after_nudge`` nudges (None: never)."""
    nudges = {"n": 0}
    box = MagicMock()
    box.input_value.return_value = QUERY
    box.press.side_effect = lambda key: nudges.__setitem__("n", nudges["n"] + 1) if key == "Backspace" else None
    page = MagicMock()
    page.evaluate.side_effect = lambda script, *a: 0  # no option shown
    self = SimpleNamespace(article=SimpleNamespace(events=SimpleNamespace(said=[])), webpage=MagicMock(), school_search=MagicMock())
    self.article.events.event = lambda result, state, detail="": self.article.events.said.append((state, detail))
    self.webpage.controls.body_text.return_value = "Find your organization"
    self.school_search._NO_RESULTS = __import__("re").compile(r"no results", __import__("re").I)
    self.school_search.click_unique_institution_entry = lambda *a: listed_after_nudge is not None and nudges["n"] >= listed_after_nudge
    self.article.places = SimpleNamespace(search_queries=lambda names: [QUERY])
    self._note_search_state = lambda *a: None
    self._OPTIONS_SHOWN_JS = choose_school.ChooseSchool._OPTIONS_SHOWN_JS
    self._search_unanswered = lambda page_: choose_school.ChooseSchool._search_unanswered(self, page_)
    return self, page, box, nudges


class NudgeTests(unittest.TestCase):
    def run_search(self, listed_after_nudge):
        flow, page, box, nudges = chooser(listed_after_nudge)
        with patch.object(choose_school, "pump_until", side_effect=lambda page, check, ms: check()), \
                patch.object(choose_school, "settle"):
            chosen = choose_school.ChooseSchool._search_in_box(flow, page, DownloadResult(doi="10.1016/x", status="failed"), "https://id.example",
                                                               box, "input#bdd-email", ["Hong Mu-lan University"])
        return chosen, nudges["n"], [s for s, _ in flow.article.events.said]

    def test_a_search_that_did_not_answer_is_nudged_and_the_school_chosen(self):
        chosen, nudged, said = self.run_search(1)
        self.assertTrue(chosen)
        self.assertEqual(nudged, 1)
        self.assertIn("institution_search_nudged", said)

    def test_nudged_twice_at_most_then_the_usual_way(self):
        chosen, nudged, said = self.run_search(None)
        self.assertFalse(chosen)
        self.assertEqual(nudged, 2)
        self.assertEqual(said[-1], "institution_list_not_ready")

    def test_never_nudged_when_the_page_said_it_found_nothing_or_lists_options(self):
        flow, page, box, nudges = chooser(None)
        self.assertTrue(choose_school.ChooseSchool._search_unanswered(flow, page))
        flow.webpage.controls.body_text.return_value = "No results for your search"
        self.assertFalse(choose_school.ChooseSchool._search_unanswered(flow, page))
        flow.webpage.controls.body_text.return_value = ""
        page.evaluate.side_effect = lambda script, *a: 3
        self.assertFalse(choose_school.ChooseSchool._search_unanswered(flow, page))
        # Keys lost while typing (the box not holding the name): never nudged.
        page.evaluate.side_effect = lambda script, *a: 0
        box.input_value.return_value = "Hong Mu-lan Univ"
        with patch.object(choose_school, "pump_until", return_value=False), patch.object(choose_school, "settle"):
            choose_school.ChooseSchool._search_in_box(flow, page, DownloadResult(doi="10.1016/x", status="failed"),
                                                      "https://id.example", box, "input#bdd-email", [QUERY])
        self.assertEqual(nudges["n"], 0)


class WholeWaitTests(unittest.TestCase):
    def test_the_page_wait_counts_from_when_the_user_was_asked(self):
        deadlines = WaitDeadlines(SimpleNamespace(settings=SimpleNamespace(config={})), MagicMock(), MagicMock())
        deadlines.webpage.kinds.users_login_step.return_value = False
        now = time.time()
        self.assertTrue(deadlines.page_wait_over(object(), now - 61)[0])
        result = DownloadResult(doi="10.1016/x", status="failed")
        self.assertFalse(deadlines.reminded_lately(result))
        # Reminded 35 s after the chooser came: a whole minute from then, not the 25 s left.
        result._user_reminded_at = now - 26
        self.assertTrue(deadlines.reminded_lately(result))
        result._user_reminded_at = now - 61
        self.assertFalse(deadlines.reminded_lately(result))


class ReasonTests(unittest.TestCase):
    def result(self, *states):
        result = DownloadResult(doi="10.1016/j.jaut.2026.103622", status="failed", state="sso_required", reason="sso_required")
        result.login_wait_page = "institution_chooser"
        result.events = [{"state": s, "detail": d} for s, d in states]
        return result

    def test_a_chooser_whose_search_listed_nothing_says_so(self):
        listed_nothing = self.result(("institution_search_state", 'pending: box "Hong Mu-lan University"; focus input; 0 options'),
                                     ("institution_list_not_ready", "search selection pending @ x"))
        self.assertEqual(bridge._failure_reason_code(listed_nothing), "institution_list_not_shown")
        self.assertEqual(bridge._FAILURE_KINDS["institution_list_not_shown"][0], "institution_list_not_shown")
        listed = self.result(("institution_search_state", 'pending: box "x"; focus input; 4 options'),
                             ("institution_list_not_ready", "4 options @ x"))
        self.assertEqual(bridge._failure_reason_code(listed), "login_not_reached")

    def test_its_words_in_every_window_language(self):
        for lang in i18n.LANGUAGES:
            said = i18n.translate("学校列表没有出来（出版社的机构搜索没有返回结果）", lang)
            if lang in ("en", "fr", "ko"):
                self.assertNotRegex(said, r"[\u4e00-\u9fff]", lang)
            elif lang != "zh":
                self.assertNotEqual(said, "学校列表没有出来（出版社的机构搜索没有返回结果）", lang)
        self.assertEqual(i18n.translate("学校列表没有出来", "en"), "School list did not load")


if __name__ == "__main__":
    unittest.main()
