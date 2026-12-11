"""Explicit Cloudflare block pages stop; interactive verification remains a wait."""
from pathlib import Path
from types import SimpleNamespace
import tempfile
import unittest
from unittest.mock import Mock, patch
from tests.support.components import stand_in_methods
import time

BODY = 'Sorry, you have been blocked\nYou are unable to access bmj.com'


class PublisherAccessBlockedTests(unittest.TestCase):
    def setUp(self):
        import test_wiley_capture as fixtures
        h = fixtures.WileyCaptureTests(methodName='runTest')
        self.addCleanup(h.doCleanups)
        h.setUp()
        self.batch = h.batch
        import importlib
        self.common = importlib.import_module(self.batch.__package__ + '.batch_common')
        self.d = self.batch.PublisherBatchDownloader({},profile=h.profiles.SCIENCE_PROFILE)
        self.d.webpage.controls.title = Mock(return_value='Attention Required! | Cloudflare')
        self.d.webpage.controls.body_text = Mock(return_value=BODY)
        self.page = SimpleNamespace(on=Mock(), remove_listener=Mock(), url='https://journals.fixture.example/article',wait_for_load_state=Mock(),goto=Mock(),close=Mock(),is_closed=Mock(return_value=False),evaluate=Mock(return_value=None),title=Mock(return_value='Attention Required! | Cloudflare'))
        self.page.frames = []
        self.page.locator = Mock(return_value=SimpleNamespace(
            first=SimpleNamespace(text_content=Mock(return_value='Attention Required! | Cloudflare'))))
        self.result = self.batch.DownloadResult(doi='10.1000/fixture',status='failed')

    def test_explicit_block_is_not_a_verification_wait(self):
        self.assertTrue(self.d.webpage.kinds.publisher_access_blocked(self.page))
        self.assertFalse(self.d.webpage.kinds.is_challenge_page(self.page))
        with self.assertRaises(self.common.PublisherAccessBlocked):
            self.d.waits.verification.wait_for_challenge(self.page,self.result)
        self.assertNotIn('challenge_manual_wait',[e['state'] for e in self.result.events])

    def test_initial_block_stops_before_login_and_pdf_capture(self):
        self.d.waits.verification.wait_for_challenge = Mock()
        self.d.login.complete_login_from_current_page = Mock()
        self.d.pdf_step.capture_pdf = Mock()
        self.d.login.hold_after_run = Mock()
        with tempfile.TemporaryDirectory() as tmp:
            result=self.d.fetch_one(self.page,self.batch.PaperRecord(doi='10.1000/fixture'),Path(tmp))
        self.assertEqual(result.state,'publisher_access_blocked')
        self.d.waits.verification.wait_for_challenge.assert_not_called()
        self.d.login.complete_login_from_current_page.assert_not_called()
        self.d.pdf_step.capture_pdf.assert_not_called()
        self.batch.progress_reporter.report_stage.assert_called_with('route_failed',current='10.1000/fixture')
        phases=[call.kwargs.get('phase','') for call in self.batch.progress_reporter.update.call_args_list]
        self.assertIn('网站已阻止当前访问，此路径已停止',phases)

    def test_a_block_says_what_the_site_showed_and_keeps_its_page(self):
        # BMJ (Windows, 2026-12-11): two papers ended as blocked in 0.6 s, the record saying no address, status or words
        # and keeping no snapshot (record 659).
        self.page.evaluate = Mock(side_effect=lambda script, *args, **kw: {'status': 429, 'title': 'Attention Required! | Cloudflare'}
                                  if 'responseStatus' in str(script) else None)
        with self.assertRaises(self.common.PublisherAccessBlocked) as raised:
            self.d.webpage.kinds.raise_on_publisher_access_blocked(self.page)
        self.assertEqual(str(raised.exception), 'HTTP 429 | Attention Required! | Cloudflare | '
                         'https://journals.fixture.example/article | ' + BODY)
        self.d.waits.verification.wait_for_challenge = Mock()
        self.d.login.hold_after_run = Mock()
        self.d.webpage.access.snapshot = Mock()
        with tempfile.TemporaryDirectory() as tmp:
            result = self.d.fetch_one(self.page, self.batch.PaperRecord(doi='10.1000/fixture'), Path(tmp))
        blocked = [e for e in result.events if e['state'] == 'publisher_access_blocked']
        self.assertEqual([e['detail'] for e in blocked], [str(raised.exception)])
        self.d.webpage.access.snapshot.assert_any_call(self.page, result, 'publisher access blocked')

    def test_the_school_login_is_kept_after_the_paper(self):
        # Saved, not only when the browser closes, and sent with a SAML POST (browser/backend.py, 2026-11-19).
        self.d.waits.verification.wait_for_challenge = Mock()
        self.d.login.complete_login_from_current_page = Mock()
        self.d.pdf_step.capture_pdf = Mock()
        self.d.login.hold_after_run = Mock()
        save = Mock()
        self.page.context = SimpleNamespace(paper_search_keep_login=save)
        with tempfile.TemporaryDirectory() as tmp:
            self.d.fetch_one(self.page, self.batch.PaperRecord(doi='10.1000/fixture'), Path(tmp))
        save.assert_called_once()

    def test_a_publishers_own_ip_block_page_is_a_block(self):
        # Science, 2026-11-16: its own page under its usual title; the driver had gone on to
        # the school's login, waited out its time, and the next article did the same.
        for body in ('Your IP has been blocked.\nYour IP 69.63.193.18 has been blocked. Please contact membership for assistance.',
                     'Access denied: your IP address 2001:db8::1 has been blocked by the publisher.',
                     # Taylor & Francis, 2026-11-25: after the site's header, the article's page and its PDF alike.
                     'Journals Close Journals Menu Browse all journals ' * 120 + '\nError\nThe IP address of 203.0.113.7 has not '
                     'been recognised to access this page. Please contact the help desk quoting the IP address of 203.0.113.7.',
                     # Sage's other platform, sage.cnpereading.com: its web firewall's page (HTTP 592, 2026-11-25).
                     '您的访问请求可能对网站造成安全威胁，请求已被阻断。\n事件ID：0000000000'):
            with self.subTest(body=body[:30]):
                self.assertTrue(self.d.webpage.kinds.ip_blocked_text(body))
        for body in ('Abstract. Blocking the IP3 receptor has been shown to...', 'Log in through your institution', ''):
            with self.subTest(body=body[:30]):
                self.assertFalse(self.d.webpage.kinds.ip_blocked_text(body))

    def test_a_site_throttling_the_address_is_a_block_whatever_its_words(self):
        # Optica, 2026-11-26: after sixteen PDFs its pages, the article's and the PDF's alike, said this before the
        # footer; twelve articles each spent the PDF step's minute on its other addresses (页面或浏览器卡住).
        header = 'Your token has expired or is invalid. Please log in again to continue. All Publications ' * 60
        optica = (header + 'Optica Publishing Group > Advances in Optics and Photonics This IP address is subject to a '
                  'downloading timeout based on heavy usage. Please try again in a few minutes. Top Publishing Home')
        for body in (optica,
                     'Your IP address has been temporarily restricted due to excessive downloading.',
                     'Access suspended. Excessive usage was detected from your network. Please try again later.',
                     'We have detected unusual activity from your network; please come back in an hour.',
                     'Too Many Requests',
                     '您的访问过于频繁，请稍后再试。', '请求过于频繁'):
            with self.subTest(body=body[-60:]):
                self.assertTrue(self.d.webpage.kinds.ip_blocked_text(body))
        self.assertIn('This IP address is subject to a downloading timeout', self.d.webpage.kinds.ip_blocked_words(optica))
        # An article's own words: its subject, not a notice to its reader.
        for body in ('Abstract. Under heavy usage the cache must wait for the slow disk before the client retries.',
                     'Results. Excessive use of antibiotics in livestock; we try again with a larger sample.',
                     'Abstract. Web servers answer Too Many Requests (HTTP 429) when ' + 'clients poll too often. ' * 80,
                     'Your token has expired or is invalid. Please log in again to continue.'):
            with self.subTest(body=body[:60]):
                self.assertFalse(self.d.webpage.kinds.ip_blocked_text(body))

    def test_the_pdf_step_ends_as_blocked_on_a_throttle_page_without_its_other_addresses(self):
        page = SimpleNamespace(url='https://opg.optica.org/viewmedia.cfm?r=1&uri=10.1364/aop.559742', evaluate=Mock(return_value=''))
        self.d.webpage.controls.body_text = Mock(return_value='Optica Publishing Group This IP address is subject to a downloading timeout '
                                              'based on heavy usage. Please try again in a few minutes.')
        captured = {'nav': {'url': page.url, 'status': 200, 'type': 'text/html'}, 'bytes': None, 'block_reason': None}
        self.d.webpage.access.snapshot = Mock()
        self.d.pdf_step.record_pdf_attempt(self.result, page, {'how': 'url', 'url': page.url, 'started': 0}, captured)
        self.assertEqual(captured['block_reason'], 'ip_blocked')
        self.assertIn('ip_blocked_page', [e['state'] for e in self.result.events])
        # The article's page, not a notice: the step goes on to the next address.
        self.d.webpage.controls.body_text.return_value = 'Abstract. We report coherent interactions of free electrons and matter.'
        captured = {'nav': {'url': page.url}, 'bytes': None, 'block_reason': None}
        self.d.pdf_step.record_pdf_attempt(self.batch.DownloadResult(doi='10.1000/fixture', status='failed'), page,
                                           {'how': 'url', 'url': page.url, 'started': 0}, captured)
        self.assertIsNone(captured['block_reason'])

    def test_a_throttle_page_answering_the_pdf_address_is_a_block_however_long_its_header(self):
        body = ('<html><head><script>var x = 1;</script></head><body><nav>' + '<a href="#">Journals</a> ' * 2000
                + '</nav><main><p>This IP address is subject to a downloading timeout based on heavy usage. '
                  'Please try again in a few minutes.</p></main></body></html>').encode()
        self.assertGreater(body.find(b'downloading timeout'), 8192)
        self.assertTrue(self.d.webpage.kinds.is_ip_block_response(200, body))
        self.assertFalse(self.d.webpage.kinds.is_ip_block_response(200, b'<html><title>Just a moment...</title>Verify you are human</html>'))

    def test_the_article_page_blocking_the_address_stops_before_the_login(self):
        from types import SimpleNamespace as NS
        self.d.webpage.controls.title.return_value = 'Science | AAAS'
        # Science's adapter leaves the login step to the driver (base ensure_login: None).
        for name in ('wait_past_redirect_page', 'reopen_after_gateway_error', 'wait_for_page_text'):
            setattr(self.d.waits.navigation, name, Mock())
        self.d.webpage.kinds.raise_on_publisher_content_error = Mock()
        self.d.webpage.controls.dismiss_cookie_banners = Mock()
        self.d.waits.verification.wait_for_challenge = Mock(return_value=True)
        self.d.article.places.is_auth_page = Mock(return_value=False)
        self.d.webpage.access.access_snapshot = Mock(return_value=NS(text='Science\nYour IP has been blocked.\nYour IP 69.63.193.18 has been blocked.'))
        self.d.webpage.access.institution_pdf_entitlement_missing = Mock()
        import paper_search_school.engine.login.login_steps as login_module
        with patch.object(login_module, 'open_page', Mock()), patch.object(login_module, 'settle', Mock()):
            with self.assertRaises(self.common.PublisherAccessBlocked):
                self.d._ensure_login(self.page, self.result)
        self.d.webpage.access.institution_pdf_entitlement_missing.assert_not_called()

    def test_interactive_challenge_still_waits(self):
        self.d.webpage.controls.title.return_value='Just a moment...'
        self.d.webpage.controls.body_text.return_value='Verify you are human'
        self.assertFalse(self.d.webpage.kinds.publisher_access_blocked(self.page))
        self.assertTrue(self.d.webpage.kinds.is_challenge_page(self.page))

    def test_verification_changing_to_block_at_wait_deadline_stops(self):
        self.d.webpage.controls.title.return_value = 'Just a moment...'
        self.d.webpage.controls.body_text.return_value = 'Verify you are human'
        clock = [0.0]
        def blocked_after_wait(_milliseconds):
            clock[0] = 0.25
            self.d.webpage.controls.title.return_value = 'Attention Required! | Cloudflare'
            self.d.webpage.controls.body_text.return_value = BODY
        self.page.wait_for_timeout = Mock(side_effect=blocked_after_wait)
        with patch.object(self.batch.progress_reporter, 'set_attention', create=True), \
             patch.object(self.batch.progress_reporter, 'clear_attention', create=True) as clear, \
             patch.object(time, 'time', side_effect=lambda: clock[0]), \
             self.assertRaises(self.common.PublisherAccessBlocked):
            self.d.waits.verification.wait_for_challenge(self.page, self.result, deadline=0.25)
        clear.assert_not_called()  # the short automatic phase never opened an attention
        self.page.wait_for_timeout.assert_called_once_with(250.0)
        self.assertNotIn('challenge_resolved', [e['state'] for e in self.result.events])

    def test_expired_verification_deadline_never_waits_or_claims_resolution(self):
        self.d.webpage.controls.title.return_value = 'Just a moment...'
        self.d.webpage.controls.body_text.return_value = 'Verify you are human'
        self.page.wait_for_timeout = Mock()
        with patch.object(self.batch.progress_reporter, 'set_attention', create=True), \
             patch.object(self.batch.progress_reporter, 'clear_attention', create=True) as clear, \
             patch.object(time, 'time', return_value=1.0):
            self.assertFalse(self.d.waits.verification.wait_for_challenge(self.page, self.result, deadline=1.0))
        clear.assert_not_called()  # an expired wait must not ask for manual interaction
        self.page.wait_for_timeout.assert_not_called()
        self.assertNotIn('challenge_resolved', [e['state'] for e in self.result.events])

    def test_article_url_retained_by_block_page_is_not_ready(self):
        self.d.article.identity.is_success_article_url = Mock(return_value=True)
        with self.assertRaises(self.common.PublisherAccessBlocked):
            self.d.webpage.access.article_access_available(self.page)

    def test_an_article_quoting_the_block_message_is_not_a_block_page(self):
        self.d.webpage.controls.title.return_value='A study of web access failures'
        self.assertFalse(self.d.webpage.kinds.publisher_access_blocked(self.page))
        self.d.webpage.kinds.raise_on_publisher_access_blocked(self.page)

    def test_403_without_explicit_block_text_does_not_infer_a_subscription_denial(self):
        self.d.webpage.controls.title.return_value='Forbidden'
        self.d.webpage.controls.body_text.return_value='HTTP 403'
        self.assertFalse(self.d.webpage.kinds.publisher_access_blocked(self.page))


if __name__=='__main__': unittest.main()


class PublisherSideFailureTests(unittest.TestCase):
    setUp = PublisherAccessBlockedTests.setUp

    def test_a_site_that_does_not_answer_is_the_publishers_side(self):
        from patchright.sync_api import Error as PlaywrightError, TimeoutError as PlaywrightTimeout
        self.d.webpage.kinds.publisher_access_blocked = Mock(return_value=False)
        self.d.login.hold_after_run = Mock()
        for exc in (PlaywrightError("Page.goto: net::ERR_EMPTY_RESPONSE at https://www.thieme-connect.de/\nCall log:"),
                    PlaywrightTimeout("Page.goto: Timeout 60000ms exceeded.")):
            stand_in_methods(self.d, _ensure_login=Mock(side_effect=exc))
            with tempfile.TemporaryDirectory() as tmp:
                result = self.d.fetch_one(self.page, self.batch.PaperRecord(doi="10.1000/fixture"), Path(tmp))
            self.assertEqual(result.state, "publisher_unreachable")
            self.assertIn("publisher_unreachable", [e["state"] for e in result.events])
        stand_in_methods(self.d, _ensure_login=Mock(side_effect=KeyError("a program error")))
        with tempfile.TemporaryDirectory() as tmp:
            result = self.d.fetch_one(self.page, self.batch.PaperRecord(doi="10.1000/fixture"), Path(tmp))
        self.assertEqual(result.state, "unexpected_error")

    def test_a_block_met_while_fetching_supplements_ends_that_step(self):
        tab = SimpleNamespace(url="https://journals.fixture.example/article", goto=Mock(), close=Mock(),
                              context=None, on=Mock(), remove_listener=Mock(), locator=Mock(return_value=SimpleNamespace(
                                  first=SimpleNamespace(text_content=Mock(return_value="Just a moment...")))))
        context = SimpleNamespace(new_page=Mock(return_value=tab))
        self.d.webpage.kinds.challenge_shell = Mock(return_value=True)
        self.d.waits.verification.wait_for_challenge = Mock(side_effect=self.common.PublisherAccessBlocked("publisher_access_blocked"))
        with tempfile.TemporaryDirectory() as tmp:
            files = self.d.supplements.collect_supplements(context, "10.1000/fixture", Path(tmp), self.result)
        self.assertEqual(files[0]["reason"], "publisher_access_blocked")
        self.assertEqual(self.result.state, "publisher_access_blocked")  # the main text had failed

    def test_files_listed_before_the_pdf_are_not_looked_up_again(self):
        """AHA's article page took longer than the attachment step's 60 s to load a
        second time (2026-11-08): the files read on it before the PDF are used."""
        import importlib
        from contextlib import nullcontext
        from paper_search_school.adapters.base import SupplementLink
        # The modules the engine under test imports, whatever package it was loaded as.
        supplement_transfer = importlib.import_module(self.batch.__package__ + ".supplement_transfer")
        supplements = importlib.import_module(self.batch.__package__ + ".supplements")
        tab = SimpleNamespace(url="about:blank", goto=Mock(), close=Mock(), context=None, on=Mock(), remove_listener=Mock())
        context = SimpleNamespace(new_page=Mock(return_value=tab))
        link = SupplementLink("https://journals.fixture.example/doi/suppl/10.1000/fixture/suppl_file/s1.pdf", "S1")
        self.result._listed_supplements = [link]
        saved = [{"status": "saved", "url": link.url, "label": "S1"}]
        with patch.object(supplement_transfer, "browser_request", return_value=nullcontext(object())), \
                patch.object(supplements, "collect", return_value=saved) as collect, \
                tempfile.TemporaryDirectory() as tmp:
            files = self.d.supplements.collect_supplements(context, "10.1000/fixture", Path(tmp), self.result)
        self.assertEqual(files, saved)
        tab.goto.assert_not_called()
        self.assertEqual(collect.call_args.args[1], [link])
        self.assertIn("supplements_listed_on_article", [e["state"] for e in self.result.events])

    def test_listed_files_are_remembered_only_without_figshare_links(self):
        from paper_search_school.adapters.base import SupplementLink
        link = SupplementLink("https://journals.fixture.example/doi/suppl/10.1000/fixture/suppl_file/s1.pdf")
        # A Figshare article, also as its DOI (Optica's form), is found by Figshare's API in the
        # attachment step; a link to Figshare's own pages (Optica's menu, its preprints) is none.
        for listed in ([link], []):
            for links, expected in ((["https://opticapreprints.figshare.com/"], listed),
                                    (["https://doi.org/10.6084/m9.figshare.30752684"], None),
                                    (["https://figshare.com/articles/dataset/x/30752684"], None)):
                adapter = SimpleNamespace(listed_supplement_links=Mock(return_value=listed))
                with self.subTest(listed=listed, links=links), patch.object(type(self.d), "adapter", new=adapter):
                    result = self.batch.DownloadResult(doi="10.1000/fixture", status="failed")
                    page = SimpleNamespace(evaluate=Mock(return_value={"doi": "10.1000/fixture", "links": links, "labelled": []}))
                    self.d.pdf_step.remember_listed_supplements(page, "10.1000/fixture", result)
                    self.assertEqual(getattr(result, "_listed_supplements", None), expected)

    def test_a_page_that_cannot_say_leaves_the_attachment_step_its_page(self):
        adapter = SimpleNamespace(listed_supplement_links=Mock(return_value=None))
        with patch.object(type(self.d), "adapter", new=adapter):
            result = self.batch.DownloadResult(doi="10.1000/fixture", status="failed")
            self.d.pdf_step.remember_listed_supplements(SimpleNamespace(evaluate=Mock(side_effect=AssertionError)),
                                                        "10.1000/fixture", result)
        self.assertIsNone(getattr(result, "_listed_supplements", None))

    def test_a_page_that_listed_none_before_the_pdf_is_not_loaded_again(self):
        """Optica, Windows 2026-11-26: each article without supplementary material had its page
        loaded again for them, 8 to 27 s, and ended as "not supported"."""
        import importlib
        supplements = importlib.import_module(self.batch.__package__ + ".supplements")
        tab = SimpleNamespace(url="about:blank", goto=Mock(), close=Mock(), context=None, on=Mock(), remove_listener=Mock(),
                              evaluate=Mock(side_effect=AssertionError("a blank tab is not read")))
        context = SimpleNamespace(new_page=Mock(return_value=tab))
        self.result._listed_supplements = []
        self.d.article.settings.config["fulltext"] = True  # a page not read before the PDF is not read on the blank tab either
        with patch.object(supplements, "collect") as collect, tempfile.TemporaryDirectory() as tmp:
            files = self.d.supplements.collect_supplements(context, "10.1000/fixture", Path(tmp), self.result)
        self.assertEqual(files, [])
        tab.goto.assert_not_called()
        collect.assert_not_called()
        said = {e["state"]: e.get("detail") for e in self.result.events}
        self.assertEqual((said.get("supplements_listed_on_article"), said.get("supplements_found")), ("0", "0"))
        self.assertNotIn("fulltext_page_not_saved", said)

    def test_a_browser_closed_before_the_supplements_keeps_the_articles_result(self):
        # SID Symposium Digest: the window was closed during the login wait, and
        # TargetClosedError lost the item's result as source_exception (2026-11-02).
        from patchright.sync_api import Error as PlaywrightError
        context = SimpleNamespace(new_page=Mock(side_effect=PlaywrightError("Target page, context or browser has been closed")))
        self.result.state = self.result.reason = "login_page_closed"
        with tempfile.TemporaryDirectory() as tmp:
            files = self.d.supplements.collect_supplements(context, "10.1000/fixture", Path(tmp), self.result)
        self.assertEqual(files, [{"status": "skipped", "reason": "browser_closed", "url": "", "label": ""}])
        self.assertEqual(self.result.state, "login_page_closed")
        self.assertIn("supplements_skipped", [e["state"] for e in self.result.events])
