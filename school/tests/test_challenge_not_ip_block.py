"""A human-verification page on the PDF step is waited for, never reported as an IP block."""
import unittest

from paper_search_school.engine.batch import PublisherBatchDownloader
from paper_search_school.publishers.profiles import ELSEVIER_PROFILE
from tests.support.components import set_settings
from paper_search_school.engine.webpage.controls import PageControls
from paper_search_school.engine.webpage.kinds import PageKinds
from paper_search_school.engine.waits.deadlines import WaitDeadlines
from paper_search_school.engine.waits.verification import VerificationWaits

CLOUDFLARE = """<!DOCTYPE html><html><head><title>Just a moment...</title>
<script src="https://challenges.cloudflare.com/turnstile/v0/api.js"></script></head>
<body><h1>pdf.sciencedirectassets.com</h1><p>Verify you are human by completing the action below.</p></body></html>"""
ELSEVIER_ROBOT = "<html><title>ScienceDirect</title><body>Are you a robot? Please confirm you are a human.</body></html>"
CHINESE = "<html><body>请完成安全验证后继续访问</body></html>"
ACS_BLOCK = "<html><title>IP Address Blocked</title><body>Your IP address has been blocked. ipblock@acs.org</body></html>"


class ChallengeIsNotIpBlockTests(unittest.TestCase):
    def setUp(self):
        self.d = PublisherBatchDownloader({}, profile=ELSEVIER_PROFILE)

    def test_challenge_pages_with_403_or_429_are_not_blocks(self):
        for body in (CLOUDFLARE, ELSEVIER_ROBOT, CHINESE, CLOUDFLARE.encode()):
            for status in (403, 429, 503, 200):
                with self.subTest(status=status, body=str(body)[:30]):
                    self.assertFalse(self.d.webpage.kinds.is_ip_block_response(status, body))

    def test_real_blocks_are_still_detected(self):
        self.assertTrue(self.d.webpage.kinds.is_ip_block_response(403, ""))
        self.assertTrue(self.d.webpage.kinds.is_ip_block_response(429, None))
        self.assertTrue(self.d.webpage.kinds.is_ip_block_response(403, "<html>Forbidden</html>"))
        self.assertTrue(self.d.webpage.kinds.is_ip_block_response(200, ACS_BLOCK))
        self.assertTrue(self.d.webpage.kinds.is_ip_block_response(None, ACS_BLOCK.encode()))
        self.assertFalse(self.d.webpage.kinds.is_ip_block_response(200, "<html>ordinary article</html>"))


    def test_a_plain_http_403_is_not_the_publisher_blocking_the_browser(self):
        # 2026-10-31: the refetch of a ScienceDirect PDF got 403 and stopped the batch.
        from unittest.mock import Mock, patch
        self.d.pdf_fetcher._pdf_request_headers = Mock(return_value={})
        for status, body, block in ((403, "<html>Forbidden</html>", None), (403, ACS_BLOCK, "ip_blocked")):
            resp = Mock(status_code=status, text=body, url="https://www.sciencedirect.com/x/pdfft", content=b"")
            with patch("requests.get", return_value=resp):
                self.assertEqual(self.d.pdf_fetcher._fetch_pdf_url("https://www.sciencedirect.com/x/pdfft")[2], block)

    def test_a_403_showing_the_articles_own_page_is_not_a_verification(self):
        # World Scientific's PDF answered 403 with the abstract page (2026-11-03).
        self.d.article.paper.capture.expected_title = "Dual Multi-RAG: Multi-View Contrastive Learning for Code Completion"
        page = ("Dual Multi-RAG: Multi-View Contrastive Learning for Code Completion | International Journal of "
                "Software Engineering and Knowledge Engineering Purchase this article")
        self.assertTrue(self.d.pdf_step.article_page_answer(page))
        self.assertFalse(self.d.pdf_step.article_page_answer("Just a moment... Verify you are human"))
        self.d.article.paper.capture.expected_title = ""
        self.assertFalse(self.d.pdf_step.article_page_answer(page))  # without the title nothing is known


class SuspectBlockResolutionTests(unittest.TestCase):
    """A 403/429 on the PDF step waits for the user before it may become ip_blocked."""

    def setUp(self):
        from unittest.mock import MagicMock
        from paper_search_school.engine.batch import DownloadResult
        self.d = PublisherBatchDownloader({}, profile=ELSEVIER_PROFILE, require_interactive_browser=True)
        set_settings(self.d, login_timeout_sec=300)
        self.article, self.pdf_tab = MagicMock(), MagicMock()
        self.article.url = "https://www.sciencedirect.com/science/article/pii/S1"
        self.pdf_tab.url = "https://pdf.sciencedirectassets.com/1/main.pdf"
        for p in (self.article, self.pdf_tab):
            p.is_closed.return_value = False
        self.article.context.pages = [self.article, self.pdf_tab]
        self.result = DownloadResult(doi="10.1016/x", status="failed")
        self.captured = {"block_reason": None, "bytes": None,
                         "suspect_block": "403 https://pdf.sciencedirectassets.com/1/main.pdf"}
        self.attention = {}
        import paper_search_school.ui.progress_reporter as pr
        self.patches = [unittest.mock.patch.object(pr, "set_attention", side_effect=lambda k, m, **kw: self.attention.update({k: m})),
                        unittest.mock.patch.object(pr, "clear_attention", side_effect=lambda k: self.attention.pop(k, None)),
                        unittest.mock.patch.object(pr, "report_stage")]
        for p in self.patches:
            p.start(); self.addCleanup(p.stop)
        self.d.waits.verification._pdf_step_needs_login = lambda p: False
        self.d.webpage.controls.body_text = MagicMock(return_value="")  # the stand-in pages have no text

    def test_suspect_tab_that_advances_quickly_does_not_request_intervention(self):
        ticks = []
        def user_completes(ms):
            ticks.append(ms)
            self.assertFalse(self.attention)  # a short automatic redirect stays quiet
            if len(ticks) == 2:
                self.pdf_tab.url = "https://www.sciencedirect.com/science/article/pii/S1"  # verification done, tab moved on
        self.article.wait_for_timeout.side_effect = user_completes
        self.d.webpage.kinds.is_challenge_page = lambda p: False  # unknown wording: the suspect host alone keeps us waiting
        self.assertTrue(self.d.waits.verification.resolve_suspect_block(self.article, self.result, self.captured))
        self.assertIsNone(self.captured["block_reason"])
        self.assertEqual(len(ticks), 2)
        self.pdf_tab.bring_to_front.assert_not_called()
        states = [e["state"] for e in self.result.events]
        self.assertIn("pdf_step_unknown_wait", states)
        self.assertIn("challenge_resolved", states)
        self.assertEqual(self.attention, {})  # the reminder is cleared afterwards

    def test_pdf_captured_during_the_wait_is_success(self):
        def captured_now(ms):
            self.captured["bytes"] = b"%PDF-1.7 ..."
        self.article.wait_for_timeout.side_effect = captured_now
        self.d.webpage.kinds.is_challenge_page = lambda p: p is self.pdf_tab
        self.assertTrue(self.d.waits.verification.resolve_suspect_block(self.article, self.result, self.captured))
        self.assertIsNone(self.captured["block_reason"])

    def test_a_pdf_let_through_as_a_download_ends_the_wait_unconfirmed(self):
        # Science, a fresh profile (2026-11-09): past the check the PDF came as a
        # download and the tab kept "Verification successful. Waiting for ...". It
        # named neither DOI nor title, so it was the capture's fallback, lost when
        # the wait ran out. Now the wait ends, with no block, for it to be saved.
        self.d.article.paper.capture.fallback_pdf = None
        def arrives(ms):
            self.d.article.paper.capture.fallback_pdf = (b"%PDF-1.4 ...", self.pdf_tab.url)
        self.article.wait_for_timeout.side_effect = arrives
        self.d.webpage.kinds.is_challenge_page = lambda p: p is self.pdf_tab
        self.assertFalse(self.d.waits.verification.resolve_suspect_block(self.article, self.result, self.captured))
        self.assertIsNone(self.captured["block_reason"])
        resolved = [e["detail"] for e in self.result.events if e["state"] == "challenge_resolved"]
        self.assertEqual(resolved, ["pdf arrived while waiting, unconfirmed"])
        # One that was already there before the wait does not end it.
        self.d.article.paper.capture.fallback_pdf, self.captured["suspect_block"] = (b"%PDF-1.4 earlier", "x"), "403 https://pdf.sciencedirectassets.com/1/main.pdf"
        self.article.wait_for_timeout.side_effect = lambda ms: self.captured.update(bytes=b"%PDF-1.7 ...")
        self.assertTrue(self.d.waits.verification.resolve_suspect_block(self.article, self.result, self.captured))

    def test_unfinished_verification_is_a_timeout_not_a_block(self):
        # The page's wait is 0.05 s here, on a clock of this thread alone that moves 5 ms with every read: the wait
        # takes its looks however slowly the test runs. By the real clock, under load (Windows, -n 10, 2026-12-09),
        # its first look came after the deadline, it saw nothing, and the ending was ip_blocked.
        import time
        from tests.thread_clock import this_thread_only

        clock = [1_000.0]

        def read():
            clock[0] += 0.005
            return clock[0]

        now, _ = this_thread_only(read, time.sleep)
        self.d.waits.deadlines.PAGE_WAIT_SEC = 0.05
        set_settings(self.d, login_timeout_sec=0)
        self.d.webpage.kinds.is_challenge_page = lambda p: p is self.pdf_tab
        with unittest.mock.patch.object(WaitDeadlines, "PAGE_WAIT_SEC", 0.05), unittest.mock.patch.object(time, "time", now):
            self.article.wait_for_timeout.side_effect = lambda ms: None
            self.assertFalse(self.d.waits.verification.resolve_suspect_block(self.article, self.result, self.captured))
        self.assertEqual(self.captured["block_reason"], "challenge_or_viewer_timeout")
        self.assertIn("challenge_unresolved", [e["state"] for e in self.result.events])
        self.assertEqual(self.attention, {})

    def test_only_after_the_bounded_wait_is_an_unexplained_403_an_ip_block(self):
        set_settings(self.d, login_timeout_sec=0)
        self.d.webpage.kinds.is_challenge_page = lambda p: False
        with unittest.mock.patch.object(WaitDeadlines, "PAGE_WAIT_SEC", 0.05), \
                unittest.mock.patch.object(VerificationWaits, "SUSPECT_UNKNOWN_GRACE_SEC", 60):
            self.article.wait_for_timeout.side_effect = lambda ms: __import__("time").sleep(0.03)
            self.assertFalse(self.d.waits.verification.resolve_suspect_block(self.article, self.result, self.captured))
        self.assertEqual(self.captured["block_reason"], "ip_blocked")

    def test_terminal_state_of_a_blocked_capture(self):
        from paper_search_school.engine.batch_common import _block_state
        self.assertEqual(_block_state("challenge_or_viewer_timeout"), "challenge_or_viewer_timeout")
        self.assertEqual(_block_state("ip_blocked"), "ip_blocked")

    def test_no_verification_or_suspect_tab_hands_back_to_the_capture_loop(self):
        self.pdf_tab.url = "https://www.sciencedirect.com/other"
        self.d.webpage.kinds.is_challenge_page = lambda p: False
        self.assertTrue(self.d.waits.verification.resolve_suspect_block(self.article, self.result, self.captured))
        self.assertIsNone(self.captured["block_reason"])
        self.article.wait_for_timeout.assert_not_called()

    def test_nothing_suspect_changes_nothing(self):
        self.captured["suspect_block"] = None
        self.assertTrue(self.d.waits.verification.resolve_suspect_block(self.article, self.result, self.captured))
        self.article.wait_for_timeout.assert_not_called()

    def test_access_wall_asks_for_institution_login_and_retries_once_logged_in(self):
        logged_in = {"done": False}
        def user_logs_in(ms):
            logged_in["done"] = True
        self.article.wait_for_timeout.side_effect = user_logs_in
        self.d.webpage.kinds.is_challenge_page = lambda p: False
        self.d.waits.verification._pdf_step_needs_login = lambda p: p is self.pdf_tab and not logged_in["done"]
        self.d.webpage.kinds.users_login_step = self.d.waits.verification._pdf_step_needs_login
        self.pdf_tab.url = "https://onlinelibrary.wiley.com/doi/epdf/10.1002/x"
        self.captured["suspect_block"] = "403 https://onlinelibrary.wiley.com/doi/pdfdirect/10.1002/x"
        with unittest.mock.patch.object(VerificationWaits, "SUSPECT_UNKNOWN_GRACE_SEC", 0):
            self.assertTrue(self.d.waits.verification.resolve_suspect_block(self.article, self.result, self.captured))
        self.assertIsNone(self.captured["block_reason"])
        self.assertIn("pdf_step_login_wait", [e["state"] for e in self.result.events])
        self.assertEqual(self.attention, {})

    def test_unknown_page_grace_is_not_a_successful_verification(self):
        self.d.webpage.kinds.is_challenge_page = lambda p: False
        with unittest.mock.patch.object(VerificationWaits, "SUSPECT_UNKNOWN_GRACE_SEC", 0):
            self.assertFalse(self.d.waits.verification.resolve_suspect_block(self.article, self.result, self.captured))
        self.assertEqual(self.captured["block_reason"], "ip_blocked")
        self.assertNotIn("challenge_resolved", [e["state"] for e in self.result.events])
        self.article.wait_for_timeout.assert_not_called()

    def test_non_interactive_browser_keeps_the_one_shot_decision(self):
        d = PublisherBatchDownloader({}, profile=ELSEVIER_PROFILE)
        d.webpage.kinds.is_challenge_page = lambda p: False
        self.assertFalse(d.waits.verification.resolve_suspect_block(self.article, self.result, self.captured))
        self.assertEqual(self.captured["block_reason"], "ip_blocked")
        self.article.wait_for_timeout.assert_not_called()

    def test_explicit_block_page_detection(self):
        self.assertTrue(PageKinds.is_explicit_block_page(ACS_BLOCK))
        self.assertFalse(PageKinds.is_explicit_block_page(CLOUDFLARE))
        self.assertFalse(PageKinds.is_explicit_block_page("<html>Forbidden</html>"))
        self.assertFalse(PageKinds.is_explicit_block_page(""))
        excerpt = PageControls.visible_text_excerpt(CLOUDFLARE)
        self.assertIn("Verify you are human", excerpt)
        self.assertNotIn("<script", excerpt)


if __name__ == "__main__":
    unittest.main()
