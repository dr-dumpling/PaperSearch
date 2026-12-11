from pathlib import Path
import tempfile
import unittest
from unittest.mock import Mock, patch

from paper_search_school.browser import watchdog
from paper_search_school.engine.batch import PublisherBatchDownloader, DownloadResult, PaperRecord
from paper_search_school.publishers.profiles import ELSEVIER_PROFILE
from tests.support.components import set_settings, stand_in_methods
from tests.thread_clock import SleepOnThisThread


class PublisherManualWaitTests(unittest.TestCase):
    def setUp(self):
        self.downloader = PublisherBatchDownloader(config={}, profile=ELSEVIER_PROFILE, login_timeout_sec=1)
        self.page = Mock(url='https://www.sciencedirect.com/science/article/pii/S0002916525005908')
        self.page.frames = []
        del self.page.new_page
        self.downloader.webpage.controls.title = Mock(return_value='Just a moment...')
        self.downloader.webpage.controls.body_text = Mock(return_value='Verify you are human')
        self.downloader.webpage.access.write_diagnostic = Mock()
        self.downloader.login.hold_after_run = Mock()

    def test_a_page_that_waits_for_the_user_asks_them(self):
        set_settings(self.downloader, login_timeout_sec=1)
        self.downloader.waits.user_requests.verification_attention = Mock()
        self.downloader.waits.verification._automatic_challenge_step = Mock(return_value=False)
        result = DownloadResult(doi='10.1000/test', status='failed')
        self.assertFalse(self.downloader.waits.verification.wait_for_challenge(self.page, result))
        self.downloader.waits.user_requests.verification_attention.assert_called()
        self.page.reload.assert_not_called()  # a publisher's page: not loaded again

    def test_a_check_on_the_schools_own_page_is_loaded_once_more_before_the_user_is_asked(self):
        # User, 2026-11-28: a Cloudflare check on the school's page the program's steps did not pass is tried once more.
        self.page.url = 'https://login.hongmulan.example/cas/login'
        self.downloader.article.places.is_idp_host = Mock(side_effect=lambda host: host == 'login.hongmulan.example')
        self.downloader.waits.user_requests.verification_attention = Mock()
        self.downloader.waits.verification._automatic_challenge_step = Mock(return_value=False)

        def reload(**_kwargs):
            self.downloader.webpage.controls.title.return_value = '统一身份认证'
            self.downloader.webpage.controls.body_text.return_value = '用户名 密码 登录'
        self.page.reload.side_effect = reload
        result = DownloadResult(doi='10.1000/test', status='failed')
        self.assertTrue(self.downloader.waits.verification.wait_for_challenge(self.page, result))
        self.page.reload.assert_called_once()
        self.assertIn('school page reloaded once for its check', [event.get('detail') for event in result.events])

    def test_challenge_at_article_url_is_not_fulltext_access(self):
        self.downloader.webpage.access.looks_logged_out = Mock(return_value=False)
        self.assertFalse(self.downloader.webpage.access.article_access_available(self.page))
        self.downloader.webpage.access.looks_logged_out.assert_not_called()

    def test_expired_verification_never_attempts_pdf_or_relogin(self):
        stand_in_methods(self.downloader, _ensure_login=Mock(return_value=False))
        self.downloader.pdf_step.capture_pdf = Mock()
        self.downloader.login.complete_login_from_current_page = Mock()
        with tempfile.TemporaryDirectory() as temp, patch('time.sleep', new=SleepOnThisThread()):
            result = self.downloader.fetch_one(self.page, PaperRecord(doi='10.1000/test'), Path(temp))
        self.assertFalse(result.ok)
        self.assertEqual(result.state, 'challenge_or_viewer_timeout')
        self.downloader.pdf_step.capture_pdf.assert_not_called()
        self.downloader.login.complete_login_from_current_page.assert_not_called()
        self.assertNotIn('login_completed_after_timeout', [event['state'] for event in result.events])

    def test_manual_completion_processes_events_then_continues_same_page(self):
        set_settings(self.downloader, login_timeout_sec=60)
        def browser_wait(_milliseconds):
            self.downloader.webpage.controls.title.return_value = 'Article title'
            self.downloader.webpage.controls.body_text.return_value = 'Research article'
            # ScienceDirect's "Full text access" label by the title (access_rules.PROBE_JS)
            self.downloader.webpage.access._access_probe = Mock(return_value={'badges': ['Full text access']})
        self.page.wait_for_timeout.side_effect = browser_wait
        result = DownloadResult(doi='10.1000/test', status='failed')
        self.assertTrue(self.downloader.waits.verification.wait_for_challenge(self.page, result))
        self.page.wait_for_timeout.assert_called_once_with(1000)
        self.page.goto.assert_not_called()
        self.assertTrue(self.downloader.webpage.access.article_access_available(self.page))
        self.assertIn('challenge_resolved', [event['state'] for event in result.events])

    def test_spent_article_budget_during_verification_is_not_a_browser_failure(self):
        set_settings(self.downloader, login_timeout_sec=60)
        def verify_near_deadline(page, result):
            with watchdog.operation(0.5, "_prepare_article"):
                return self.downloader.waits.verification.wait_for_challenge(page, result)
        stand_in_methods(self.downloader, _ensure_login=verify_near_deadline)
        with tempfile.TemporaryDirectory() as temp:
            result = self.downloader.fetch_one(self.page, PaperRecord(doi='10.1000/test'), Path(temp))
        self.page.wait_for_timeout.assert_not_called()
        self.assertEqual(result.reason, 'challenge_or_viewer_timeout')
        self.assertEqual(result.state, 'challenge_or_viewer_timeout')
        self.assertNotIn('browser_operation_timeout', [event['state'] for event in result.events])

    def test_a_call_cancelled_at_the_page_budget_in_a_verification_not_passed_is_the_verification(self):
        # wt43 run 20261210-171150 #41 bmjsrh-2025-202944, #43 ejhpharm-2025-004525: Cloudflare's check not passed,
        # Page.evaluate in it cancelled at the article's page budget, and the paper said 中途卡住
        # (browser_operation_timeout); kept only when the time ran out between calls (BrowserBudgetExhausted).
        set_settings(self.downloader, login_timeout_sec=60)
        cancelled = watchdog.BrowserOperationTimeout('_prepare_article exceeded its page budget during Page.evaluate')
        self.page.wait_for_timeout.side_effect = cancelled
        stand_in_methods(self.downloader, _ensure_login=self.downloader.waits.verification.wait_for_challenge)
        with tempfile.TemporaryDirectory() as temp:
            result = self.downloader.fetch_one(self.page, PaperRecord(doi='10.1000/test'), Path(temp))
        self.assertEqual((result.reason, result.state), ('challenge_or_viewer_timeout', 'challenge_or_viewer_timeout'))
        self.assertIn(('challenge_or_viewer_timeout', str(cancelled)), [(e['state'], e.get('detail')) for e in result.events])
        self.assertNotIn('browser_operation_timeout', [event['state'] for event in result.events])

        # A verification passed, the time run out after it: the page's time, as before.
        def article_shows(_milliseconds):
            self.downloader.webpage.controls.title.return_value = 'Article title'
            self.downloader.webpage.controls.body_text.return_value = 'Research article'

        def passed_then_cut(page, result):
            self.assertTrue(self.downloader.waits.verification.wait_for_challenge(page, result))
            raise cancelled
        self.downloader.webpage.controls.title.return_value = 'Just a moment...'
        self.downloader.webpage.controls.body_text.return_value = 'Verify you are human'
        self.page.wait_for_timeout.side_effect = article_shows
        stand_in_methods(self.downloader, _ensure_login=passed_then_cut)
        with tempfile.TemporaryDirectory() as temp:
            result = self.downloader.fetch_one(self.page, PaperRecord(doi='10.1000/test'), Path(temp))
        self.assertEqual((result.reason, result.state), ('browser_operation_timeout', 'browser_operation_timeout'))

    def test_content_error_at_landing_page_stops_before_login(self):
        self.downloader.webpage.controls.body_text.return_value = 'CPE00001 There was a problem providing the content you requested'
        self.downloader.login.complete_login_from_current_page = Mock()
        self.downloader.pdf_step.capture_pdf = Mock()
        with tempfile.TemporaryDirectory() as temp, patch('time.sleep', new=SleepOnThisThread()):
            result = self.downloader.fetch_one(self.page, PaperRecord(doi='10.1000/test'), Path(temp))
        self.assertEqual(result.state, 'publisher_content_error')
        self.page.goto.assert_called_once()
        self.downloader.login.complete_login_from_current_page.assert_not_called()
        self.downloader.pdf_step.capture_pdf.assert_not_called()

