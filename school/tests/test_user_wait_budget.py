"""Waits on the user share one budget per article; when the user seems away they are short."""
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import MagicMock, Mock, patch

from paper_search_school.browser import watchdog
from paper_search_school.engine import batch, bridge
from paper_search_school.engine.waits import verification as batch_waits
from paper_search_school.engine.article import events as article_events
from paper_search_school.engine.waits import deadlines as wait_deadlines, user_requests as waits_user_requests
from paper_search_school.engine.login import endings as login_endings, login_steps as batch_login, login_flow
from paper_search_school.engine.login import school_sign_in as login_school_sign_in
from paper_search_school.engine.batch import DownloadResult, PublisherBatchDownloader
from paper_search_school.engine.batch_common import PublisherContentError
from paper_search_school.publishers.profiles import ELSEVIER_PROFILE, get_publisher_profile
from paper_search_school.engine import batch_common
import time

ARTICLE = "https://www.sciencedirect.com/science/article/pii/S0002916525005908"


class BlankPageTests(unittest.TestCase):
    """De Gruyter's article page showed no text for 9 s (2026-11-02): it is waited for."""

    def page(self, lengths):
        clock = [1000.0]
        page = Mock(url="https://www.degruyterbrill.com/document/doi/10.1515/x/html")
        def read_text(script):
            value = lengths.pop(0) if lengths else 0
            if isinstance(value, BaseException):
                raise value
            return value
        page.evaluate.side_effect = read_text
        page.wait_for_timeout.side_effect = lambda ms: clock.__setitem__(0, clock[0] + ms / 1000)
        clock_patch = patch.object(time, "time", lambda: clock[0])
        clock_patch.start()
        self.addCleanup(clock_patch.stop)
        return page, clock

    def test_a_page_drawing_its_text_late_is_waited_for(self):
        d, result = PublisherBatchDownloader(config={}, profile=ELSEVIER_PROFILE), DownloadResult(doi="10.1515/x", status="failed")
        page, clock = self.page([0] * 19 + [11521])
        d.waits.navigation.wait_for_page_text(page, result)
        self.assertEqual(clock[0], 1009)
        self.assertEqual(result.events[-1]["detail"], "blank page: 9 s, ended: text shown")

    def test_a_page_with_text_or_a_pdf_is_not_waited_for(self):
        d, result = PublisherBatchDownloader(config={}, profile=ELSEVIER_PROFILE), DownloadResult(doi="10.1515/x", status="failed")
        for first in (120, -1):
            page, clock = self.page([first])
            d.waits.navigation.wait_for_page_text(page, result)
            self.assertEqual((clock[0], result.events), (1000.0, []))

    def test_a_page_drawing_after_twenty_seconds_is_still_allowed_to_load(self):
        # AIP passed verification but was discarded before its article appeared.
        d = PublisherBatchDownloader(config={}, profile=ELSEVIER_PROFILE)
        result = DownloadResult(doi="10.1515/x", status="failed")
        page, clock = self.page([0] * 51 + [11521])
        d.waits.navigation.wait_for_page_text(page, result)
        self.assertEqual(clock[0], 1025)
        self.assertEqual(result.events[-1]["detail"], "blank page: 25 s, ended: text shown")

    def test_navigation_during_the_text_probe_does_not_mean_the_page_is_ready(self):
        from patchright.sync_api import Error
        d = PublisherBatchDownloader(config={}, profile=ELSEVIER_PROFILE)
        result = DownloadResult(doi="10.1515/x", status="failed")
        page, clock = self.page([Error("Execution context was destroyed, most likely because of a navigation"), 0, 120])
        d.waits.navigation.wait_for_page_text(page, result)
        self.assertEqual(clock[0], 1000.5)

    def test_a_page_still_blank_is_the_publisher_s_page_not_loading(self):
        d, result = PublisherBatchDownloader(config={}, profile=ELSEVIER_PROFILE), DownloadResult(doi="10.1515/x", status="failed")
        page, clock = self.page([])
        with self.assertRaisesRegex(PublisherContentError, r"publisher_page_blank: .*degruyterbrill.* no text for 60 s"):
            d.waits.navigation.wait_for_page_text(page, result)
        self.assertEqual(clock[0], 1060)

    def test_a_permanently_blank_page_obeys_the_configured_page_wait(self):
        d = PublisherBatchDownloader(config={"browser_page_wait_timeout": 15}, profile=ELSEVIER_PROFILE)
        result = DownloadResult(doi="10.1515/x", status="failed")
        page, clock = self.page([])
        with self.assertRaisesRegex(PublisherContentError, r"no text for 15 s"):
            d.waits.navigation.wait_for_page_text(page, result)
        self.assertEqual(clock[0], 1015)


class UserWaitBudgetTests(unittest.TestCase):
    def downloader(self, **config):
        d = PublisherBatchDownloader(config=config, profile=ELSEVIER_PROFILE, login_timeout_sec=180)
        d.waits.user_requests.check_user_decision = Mock()
        d.webpage.kinds.raise_on_publisher_access_blocked = Mock()
        d.webpage.kinds.raise_on_not_a_verification = Mock()
        d.webpage.kinds.verification_passed = Mock(return_value=False)
        return d

    def verification_page(self):
        """A page that stays on a verification check; waiting advances a fake clock."""
        clock = [1000.0]
        page = Mock(url=ARTICLE)
        page.frames = []
        page.wait_for_timeout.side_effect = lambda ms: clock.__setitem__(0, clock[0] + ms / 1000)
        clock_patch = patch.object(time, "time", lambda: clock[0])
        clock_patch.start()
        self.addCleanup(clock_patch.stop)
        return page, clock

    def test_waits_on_the_user_share_one_budget_per_article(self):
        d = self.downloader()
        d.webpage.kinds.challenge_shell = Mock(return_value=True)
        d.webpage.kinds.is_challenge_page = Mock(return_value=True)
        page, clock = self.verification_page()
        result = DownloadResult(doi="10.1016/x", status="failed")
        # A verification page waits a page wait (60 s); later ones in the same article
        # (e.g. after the school login) each get one, within the article's 180 s.
        for end in (1060, 1120, 1180, 1180):
            self.assertFalse(d.waits.verification.wait_for_challenge(page, result))
            self.assertEqual(clock[0], end)
        self.assertTrue(result._user_wait_expired)

    def test_when_the_user_seems_away_each_wait_is_short(self):
        d = self.downloader(user_wait="short")
        page, clock = self.verification_page()
        result = DownloadResult(doi="10.1016/x", status="failed")
        # A verification that passes on its own after 25 s (checked every second) ...
        d.webpage.kinds.challenge_shell = Mock(side_effect=[True] * 25 + [False] * 2)
        d.webpage.kinds.is_challenge_page = Mock(return_value=False)
        self.assertTrue(d.waits.verification.wait_for_challenge(page, result))
        self.assertEqual(clock[0], 1025)
        # ... and the next wait gets its own short wait, not the rest of a shared one.
        d.webpage.kinds.challenge_shell = Mock(return_value=True)
        d.webpage.kinds.is_challenge_page = Mock(return_value=True)
        self.assertFalse(d.waits.verification.wait_for_challenge(page, result))
        self.assertEqual(clock[0], 1025 + batch_common.AWAY_WAIT_SEC)
        self.assertTrue(result._user_wait_expired)

    def test_manual_verification_input_pauses_the_page_and_article_budgets(self):
        d = self.downloader()
        page, clock = self.verification_page()
        # Input on the verification from 1005 s on, one every minute (within the idle limit).
        page.frames = [Mock(evaluate=Mock(side_effect=lambda *a: int(clock[0] >= 1005) + int((clock[0] - 1000) // 60)))]
        d.webpage.kinds.challenge_shell = Mock(side_effect=lambda p: clock[0] < 1400)
        d.webpage.kinds.is_challenge_page = Mock(side_effect=lambda p: clock[0] < 1400)
        d.waits.verification._automatic_challenge_step = Mock(return_value=False)
        result = DownloadResult(doi="10.1/fixture", status="failed")
        self.assertTrue(d.waits.verification.wait_for_challenge(page, result))
        self.assertGreaterEqual(clock[0], 1400)
        self.assertGreater(result._user_wait_deadline, clock[0])
        self.assertIsNone(result._verification_wait)
        self.assertFalse(getattr(result, "_user_wait_expired", False))

    def login_loop(self, d, page, result, clock):
        for name in ("click_openathens_entry", "click_sso_entry", "follow_federated_login_option"):
            setattr(d.login.entry_finder, name, Mock(return_value=False))
        d.login.choose_school.select_institution = Mock(return_value=False)
        d.login.school_search.click_optional_continue = Mock(return_value=False)
        d.waits.navigation.return_to_record_article_if_needed = Mock(return_value=False)
        for name in ("institution_pdf_entitlement_missing", "article_access_available",
                     "has_publisher_institution_session", "looks_logged_out"):
            setattr(d.webpage.access, name, Mock(return_value=False))
        for name in ("challenge_shell", "is_challenge_page"):
            setattr(d.webpage.kinds, name, Mock(return_value=False))
        d.webpage.controls.dismiss_cookie_banners = Mock(return_value=False)
        for name in ("on_publisher_host", "is_idp_host"):
            setattr(d.article.places, name, Mock(return_value=False))
        d.article.identity.is_success_article_url = Mock(return_value=False)
        d.login.endings.login_block_reason = Mock(return_value=None)
        d.webpage.controls.title = Mock(return_value="Sign in")
        d.webpage.kinds.is_human_login_page = Mock(return_value=True)
        # Only the login flow advances this clock; a browser watchdog thread
        # from another test must keep its real sleep.
        login_clock = SimpleNamespace(time=lambda: clock[0], monotonic=lambda: clock[0],
                                      sleep=lambda sec: clock.__setitem__(0, clock[0] + sec))
        with patch.object(batch_login, "time", login_clock), patch.object(login_flow, "time", login_clock), \
             patch.object(login_endings, "time", login_clock), patch.object(login_school_sign_in, "time", login_clock), \
             patch.object(batch_waits, "time", login_clock), \
             patch.object(waits_user_requests, "time", login_clock), patch.object(wait_deadlines, "time", login_clock), \
             patch.object(article_events, "time", login_clock):
            return d.login.complete_login_from_current_page(page, result)

    def test_when_the_user_seems_away_an_untouched_login_page_ends_after_the_short_wait(self):
        d = self.downloader(user_wait="short")
        clock = [1000.0]
        page = Mock(url="https://cas.school.example/login")
        page.frames = []
        result = DownloadResult(doi="10.1002/x", status="failed", article_url=ARTICLE)
        self.assertFalse(self.login_loop(d, page, result, clock))
        self.assertTrue(result._user_wait_expired)
        # 9 s of entry steps, then a minute on the same page; far short of the 180-second total.
        self.assertLess(clock[0] - 1000, 9 + batch_common.AWAY_WAIT_SEC + 6)

    def test_a_press_in_the_progress_window_mid_wait_gives_this_wait_its_usual_time(self):
        # 2026-12-10: the batch short of the user, a press in the progress window (Api._user_here) made only the next
        # papers' waits usual; this one's untouched login page ended after the short wait all the same.
        from paper_search_school.settings import entitlements
        from paper_search_school.ui import progress_reporter

        d = self.downloader(user_wait="short")
        clock = [1000.0]
        page = Mock(url="https://cas.school.example/login")
        page.frames = []
        d.webpage.kinds.users_login_step = Mock(return_value=True)  # the school's own login form, untouched

        def pressed_at_20_s(*args):
            if clock[0] >= 1020:
                entitlements.note_back("batch-away")
        d.waits.user_requests.check_user_decision.side_effect = pressed_at_20_s
        self.addCleanup(entitlements.away_again)
        result = DownloadResult(doi="10.1002/x", status="failed", article_url=ARTICLE)
        with patch.object(progress_reporter, "batch_id", return_value="batch-away"):
            self.assertFalse(self.login_loop(d, page, result, clock))
        self.assertNotIn("user_wait", d.article.settings.config)
        # Not ended after the short wait: the login's own time (180 s) from its first wait, as for a user not away.
        self.assertGreater(clock[0] - 1000, 9 + batch_common.AWAY_WAIT_SEC + 6)
        self.assertGreaterEqual(clock[0] - 1000, 180)

    def test_someone_typing_on_the_login_page_is_waited_for(self):
        d = self.downloader(user_wait="short")
        clock = [1000.0]
        page = Mock(url="https://cas.school.example/login")
        # Real input from 1012 s on, one every minute (within the idle limit).
        page.frames = [Mock(evaluate=Mock(side_effect=lambda *a: int(clock[0] >= 1012) + int((clock[0] - 1000) // 60)))]
        d.webpage.kinds.users_login_step = Mock(return_value=True)
        def finish_login(*args):
            if clock[0] >= 1400:
                d.webpage.kinds.users_login_step.return_value = False
                d.webpage.kinds.is_human_login_page.return_value = False
                d.webpage.access.article_access_available.return_value = True
        d.waits.user_requests.check_user_decision.side_effect = finish_login
        result = DownloadResult(doi="10.1002/x", status="failed", article_url=ARTICLE)
        self.assertTrue(self.login_loop(d, page, result, clock))
        # Input keeps the countdown off past the login's own time.
        self.assertGreaterEqual(clock[0] - 1000, 400)
        self.assertFalse(getattr(result, "_user_wait_expired", False))
        self.assertIsNone(result._login_wait)

    def test_a_stray_click_on_the_login_page_holds_it_only_for_the_login_wait(self):
        # The user, 2026-11-11: one click and nobody there must not hold the batch forever.
        d = self.downloader(user_wait="short")
        clock = [1000.0]
        page = Mock(url="https://cas.school.example/login")
        page.frames = [Mock(evaluate=Mock(side_effect=lambda *a: int(clock[0] >= 1012)))]
        d.webpage.kinds.users_login_step = Mock(return_value=True)
        def finish_login(*args):
            if clock[0] >= 1400:
                d.webpage.kinds.users_login_step.return_value = False
                d.webpage.kinds.is_human_login_page.return_value = False
                d.webpage.access.article_access_available.return_value = True
        d.waits.user_requests.check_user_decision.side_effect = finish_login
        result = DownloadResult(doi="10.1002/x", status="failed", article_url=ARTICLE)
        self.assertFalse(self.login_loop(d, page, result, clock))
        self.assertGreaterEqual(clock[0] - 1012, d.article.settings.login_timeout_sec)
        self.assertLess(clock[0], 1400)

    def test_a_verification_before_the_school_login_leaves_it_all_its_time(self):
        # Elsevier, 2026-11-09: a 22 s verification and choosing the school used up
        # 30 s before the school's login page had drawn; the login ended at once.
        d = self.downloader()
        clock = [1000.0]
        page = Mock(url="https://cas.school.example/login")
        page.frames = []
        d.webpage.kinds.users_login_step = Mock(return_value=True)
        result = DownloadResult(doi="10.1016/x", status="failed", article_url=ARTICLE)
        result._user_wait_deadline = clock[0]  # the article's verification waits are spent
        self.assertFalse(self.login_loop(d, page, result, clock))
        self.assertTrue(result._user_wait_expired)
        self.assertGreaterEqual(clock[0] - 1000, 180)
        self.assertLess(clock[0] - 1000, 180 + 15)

    def test_a_login_that_waited_out_on_the_user_is_reported_as_a_login_timeout(self):
        result = DownloadResult(doi="10.1016/x", status="failed")
        result.state = result.reason = "sso_required"
        result._user_wait_expired = True
        engine = MagicMock()
        engine.fetch_one.return_value = result
        with patch.object(watchdog, "fired", None), \
                patch.object(batch, "PublisherBatchDownloader", return_value=engine), \
                patch("paper_search_school.browser.backend.is_available", return_value=True):
            out = bridge._try_browser_batch_download("10.1016/x", Path("/tmp/out/x.pdf"), {"user_wait": "short"},
                                                     get_publisher_profile("elsevier"))
        self.assertEqual(out["error_type"], "login_timeout")


if __name__ == "__main__":
    unittest.main()
