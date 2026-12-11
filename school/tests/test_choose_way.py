"""选择登录方式 (user, 2026-11-29): a sign-in chooser's ways (OpenAthens's "Choose how to sign in") picked in the
progress window once a school, the pick pressed in the browser by the download and kept with the school's account
until the school is cleared. The window's channel, the prompt it reads, the account's way, and the sign-in's
question; Pro's part in pro/school/tests, the card in test_capsule_page_browser.py."""
from __future__ import annotations

import time
from types import SimpleNamespace
from unittest.mock import Mock, patch

from paper_search_school.settings import config as config_mod
from paper_search_school.settings import entitlements
from paper_search_school.ui import progress_reporter, progress_view
from paper_search_school.schools import school_login
from paper_search_school.engine.login import school_sign_in
from tests.support.components import set_settings, stand_in_article
from tests.test_school_login import ENTITY, PASSWORD, TempConfig
from paper_search_school.engine.login.school_sign_in import SchoolSignIn
from tests.thread_clock import SleepOnThisThread

WAYS = ["红木兰大学 - Staff", "红木兰大学 - Students", "All Other Users"]


class TheWindowsPick(TempConfig):
    def test_taken_once_for_its_paper_and_not_before_it_was_asked(self):
        entitlements.request_way("10.1000/x", 1, "run")
        self.assertIsNone(entitlements.take_way("10.1000/y", time.time() - 5))  # another paper's
        self.assertIsNone(entitlements.take_way("10.1000/x", time.time() + 5))  # picked before this ask
        self.assertEqual(entitlements.take_way("10.1000/x", time.time() - 5), 1)
        self.assertIsNone(entitlements.take_way("10.1000/x", time.time() - 5))  # once

    def test_the_prompt_carries_the_ways_and_the_school(self):
        progress_reporter.start_task("论文下载", total=1)
        self.addCleanup(progress_reporter.finish)
        progress_reporter.set_attention("choose-way:x", "选择 红木兰大学 的登录方式", current="10.1000/x",
                                        deadline=time.time() + 60, ways=WAYS, school="红木兰大学")
        prompt = progress_view.view(progress_reporter.read_state(), time.time())["attention"]
        self.assertEqual((prompt["short"], prompt["ways"], prompt["school"], prompt["login"]),
                         ("选择登录方式", WAYS, "红木兰大学", True))
        progress_reporter.clear_attention("choose-way:x")
        self.assertIsNone(progress_view.view(progress_reporter.read_state(), time.time())["attention"])


class TheAccountsWay(TempConfig):
    def test_kept_while_the_school_is_and_gone_with_it(self):
        school_login.set_way(ENTITY, "红木兰大学 - Students")  # no account yet: nothing to keep it with
        self.assertIsNone(school_login.saved(config_mod.load_config(), ENTITY))
        school_login.save(ENTITY, "20261234", PASSWORD)
        school_login.set_way(ENTITY, "红木兰大学 - Students")
        self.assertEqual(school_login.saved(config_mod.load_config(), ENTITY)["way"], "红木兰大学 - Students")
        school_login.save(ENTITY, "20261234", "a-new-password")  # the password changed: the way stays
        self.assertEqual(school_login.saved(config_mod.load_config(), ENTITY)["way"], "红木兰大学 - Students")
        school_login.clear(ENTITY)  # the school cleared: asked again next time
        self.assertIsNone(school_login.saved(config_mod.load_config(), ENTITY))


class TheSignInsQuestion(TempConfig):
    """``SchoolSignIn._choose_way`` and what ``SchoolSignIn.school_sign_in`` gives Pro, with a stand-in for Pro's part (as
    test_school_login.TheLoginWaitsTry)."""

    def setUp(self):
        super().setUp()
        school_login.save(ENTITY, "20261234", PASSWORD)
        self.pro = SimpleNamespace(school_status=Mock(return_value="verified"), ready=Mock(return_value=True),
                                   sign_in=Mock(return_value="submitted"))
        self.enterContext(patch.object(school_login, "module", return_value=self.pro))
        self.enterContext(patch.object(school_login, "_turns_file", return_value=self.dir / "turns.json"))
        self.d = SimpleNamespace(webpage=SimpleNamespace(kinds=SimpleNamespace(login_wait_page=Mock(return_value="school_login"),
                                                                                 idp_confirmation=Mock(return_value=""))),
                                 article=stand_in_article(config=config_mod.load_config(),
                                                          event=lambda result, state, detail="": None))
        self.d._school_sign_in_survey = lambda page, result: SchoolSignIn._school_sign_in_survey(self.d, page, result)
        self.d._fill_school_places = lambda entity_id: SchoolSignIn._fill_school_places(self.d, entity_id)
        self.d._choose_way = lambda page, result, school: SchoolSignIn._choose_way(self.d, page, result, school)
        self.page = SimpleNamespace(url="https://cas.hongmulan.example/cas/login?service=x")
        self.result = SimpleNamespace(doi="10.1000/x")
        self.d.waits = SimpleNamespace(user_requests=SimpleNamespace(check_user_decision=Mock()),
                                       deadlines=SimpleNamespace(school_login_deadline=lambda result: time.time() + 30))
        self.shown = self.enterContext(patch.object(school_sign_in.progress_reporter, "set_attention"))
        self.cleared = self.enterContext(patch.object(school_sign_in.progress_reporter, "clear_attention"))
        self.enterContext(patch.object(school_sign_in.time, "sleep", new=SleepOnThisThread()))

    def ask(self, still=lambda: True):
        return SchoolSignIn._choose_way(self.d, self.page, self.result, "红木兰大学")(WAYS, still)

    def test_the_window_asked_and_its_pick_returned(self):
        with patch.object(entitlements, "take_way", side_effect=[None, None, 2]):
            self.assertEqual(self.ask(), 2)
        self.shown.assert_called_once()
        args, kwargs = self.shown.call_args
        self.assertEqual(args[1], "选择 红木兰大学 的登录方式")
        self.assertEqual((kwargs["ways"], kwargs["school"], kwargs["current"]), (WAYS, "红木兰大学", "10.1000/x"))
        self.cleared.assert_called_once_with(args[0])
        self.assertEqual(self.d.waits.user_requests.check_user_decision.call_count, 2)  # 跳过本篇, 终止 heard while it waits

    def test_pressed_in_the_browser_or_not_at_all(self):
        with patch.object(entitlements, "take_way", return_value=None):
            self.assertEqual(self.ask(still=lambda: False), -1)
            self.d.waits.deadlines.school_login_deadline = lambda result: time.time() - 1  # the school login's time is up
            self.assertIsNone(self.ask())
        self.assertEqual(self.cleared.call_count, 2)

    def test_the_attempt_carries_the_way_kept_and_keeps_the_pick(self):
        seen = []

        def sign_in(page, attempt):
            seen.append(attempt.way)
            attempt.remember_way("红木兰大学 - Students")
            return "submitted"
        self.pro.sign_in = Mock(side_effect=sign_in)
        SchoolSignIn.school_sign_in(self.d, self.page, self.result)
        set_settings(self.d, config=config_mod.load_config())
        self.result = SimpleNamespace(doi="10.1000/y")
        SchoolSignIn.school_sign_in(self.d, self.page, self.result)
        self.assertEqual(seen, ["", "红木兰大学 - Students"])
