import base64
import unittest
from unittest.mock import Mock, patch

from paper_search_school.engine.batch import DownloadResult, PublisherBatchDownloader
from paper_search_school.publishers.profiles import ELSEVIER_PROFILE


def article_pdf():
    """A readable PDF naming the fixture DOI (main-text evidence)."""
    import pymupdf

    with pymupdf.open() as document:
        for index in range(12):
            document.new_page().insert_text((40, 50), "Fixture article\nDOI: 10.0000/example\n" + "Results\n" * 40)
        return document.tobytes(deflate=False)


class ChromiumPDFCaptureTests(unittest.TestCase):
    def test_stream_preserves_utf8_text_and_base64_binary_chunks(self):
        # Real Chrome IO.read returns UTF-8 text when base64Encoded is false.
        # A non-Latin PDF comment used to raise before the remaining bytes arrived.
        from paper_search_school.browser import watchdog

        plain = "%PDF-1.7\n% 测试 π €\n"
        binary = b"\x00\xff\x80\n%%EOF\n"
        chunks = iter([
            {"data": plain, "base64Encoded": False, "eof": False},
            {"data": base64.b64encode(binary).decode(), "base64Encoded": True, "eof": False},
            {"data": "", "eof": True},
        ])
        session = Mock()

        def send(method, params=None):
            if method == "Fetch.takeResponseBodyAsStream":
                return {"stream": "utf8-stream"}
            if method == "IO.read":
                return next(chunks)
            return {}

        session.send.side_effect = send
        downloader = PublisherBatchDownloader(config={}, profile=ELSEVIER_PROFILE)
        result = DownloadResult(doi="10.0000/example", status="failed")
        captured = {}
        with patch.object(watchdog, "extend_operation"):
            body = downloader.pdf_step.read_paused_pdf(session, "request", result, captured)
        self.assertEqual(body, plain.encode("utf-8") + binary)
        self.assertFalse(captured["receiving"])
        session.send.assert_any_call("IO.close", {"handle": "utf8-stream"})

    def test_the_stream_is_read_in_small_pieces_each_said_on_the_card(self):
        # Optica (2026-11-26): 4 MB pieces came in 41 and 44 s at about 100 KB/s and the third went past the
        # stall limit; small ones come back every few seconds, and each is said on the window's card.
        from paper_search_school.browser import watchdog
        from paper_search_school.engine.capture import capture_steps as batch_capture

        seen = []

        class Arriving:
            def __init__(self, kind, size=0, **kw):
                seen.append(("start", kind, size))

            def __enter__(self):
                return self

            def __exit__(self, *exc):
                seen.append(("end",))

            def add(self, count):
                seen.append(("add", count))

        chunks = iter([{"data": base64.b64encode(b"%PDF-1.7 ").decode(), "base64Encoded": True, "eof": False},
                       {"data": base64.b64encode(b"x" * 10).decode(), "base64Encoded": True, "eof": True}])
        session = Mock()
        session.send.side_effect = lambda method, params=None: (
            {"stream": "pieces"} if method == "Fetch.takeResponseBodyAsStream" else next(chunks) if method == "IO.read" else {})
        downloader = PublisherBatchDownloader(config={}, profile=ELSEVIER_PROFILE)
        result = DownloadResult(doi="10.0000/example", status="failed")
        with patch.object(watchdog, "extend_operation"), patch.object(batch_capture.progress_reporter, "Transfer", Arriving):
            body = downloader.pdf_step.read_paused_pdf(session, "request", result, {}, 19)
        self.assertEqual(body, b"%PDF-1.7 " + b"x" * 10)
        self.assertEqual(seen, [("start", "pdf", 19), ("add", 9), ("add", 10), ("end",)])
        self.assertEqual({call.args[1]["size"] for call in session.send.call_args_list if call.args[0] == "IO.read"},
                         {256 * 1024})

    def capture(self, status=200, content_type="application/pdf", body=None, body_error=False, title=None,
                disposition=None, length="its own", another_copy=False):
        pdf_bytes = body if body is not None else article_pdf()
        pdf_url = "https://pdf.sciencedirectassets.com/example/main.pdf"
        downloader = PublisherBatchDownloader(config={}, profile=ELSEVIER_PROFILE)
        downloader.waits.navigation.return_to_record_article_if_needed = Mock()
        downloader.pdf_step.click_pdf_entry = Mock(return_value=True)
        downloader.article.pdf.pdf_candidates = Mock(return_value=[])
        downloader.pdf_fetcher.fetch_page_state_pdf = Mock(return_value=(None, "", None))
        if title is not None:
            downloader.article.identity.citation_title = Mock(return_value=title)
        page = self.page = Mock()
        page.context.browser.browser_type.name = "chromium"
        # An ordinary page, not a verification page: its title and text are read as a browser gives them, strings
        # (the PDF step looks for a verification page of its own since 2026-11-23, 0df29dbf).
        page.title.return_value = ""
        page.locator.return_value.inner_text.return_value = ""
        session = page.context.new_cdp_session.return_value

        stream = {"at": 0}

        def send(method, params=None):
            if method == "Fetch.getResponseBody":
                if body_error:
                    raise RuntimeError("Browser response unavailable")
                return {"body": base64.b64encode(pdf_bytes).decode(), "base64Encoded": True}
            if method == "Fetch.takeResponseBodyAsStream":
                return {"stream": "body-stream"}
            if method == "IO.read":
                if body_error:
                    raise RuntimeError("Browser response unavailable")
                if another_copy and stream["at"] == 0:
                    # The same PDF paused again while this copy is read (IEEE, 2026-11-19).
                    session.on.call_args.args[1]({"requestId": "another-copy", "request": {"url": pdf_url},
                                                  "responseStatusCode": 200,
                                                  "responseHeaders": [{"name": "Content-Type", "value": content_type}]})
                at = stream["at"]
                piece = pdf_bytes[at:at + 1500]
                stream["at"] = at + len(piece)
                return {"data": base64.b64encode(piece).decode(), "base64Encoded": True,
                        "eof": stream["at"] >= len(pdf_bytes)}
            return {}

        session.send.side_effect = send

        def deliver_response(milliseconds):
            callback = session.on.call_args.args[1]
            callback({
                "requestId": "test-response",
                "request": {"url": pdf_url},
                "responseStatusCode": status,
                "responseHeaders": [{"name": "Content-Type", "value": content_type}]
                + ([{"name": "Content-Disposition", "value": disposition}] if disposition else [])
                + ([{"name": "Content-Length", "value": str(len(pdf_bytes) if length == "its own" else length)}]
                   if length else []),
            })

        page.wait_for_timeout.side_effect = deliver_response
        result = DownloadResult(doi="10.0000/example", status="failed")
        captured = downloader.pdf_step.capture_pdf(page, result.doi, result)
        return captured, downloader, session, pdf_bytes, pdf_url

    def test_the_page_the_click_opened_is_not_tried_again(self):
        # JCI (Windows 2026-12-03): its PDF control opens /pdf, a page around the PDF whose download is a form to
        # .../pdf/render.pdf. /pdf, read again there without a PDF, was tried once more as an address and took the
        # step's minute; the page's other PDF address is next.
        wrapper = "https://www.jci.org/articles/view/211451/pdf"
        render = "https://www.jci.org/articles/view/211451/version/1/pdf/render.pdf"
        downloader = PublisherBatchDownloader(config={}, profile=ELSEVIER_PROFILE)
        downloader.waits.navigation.return_to_record_article_if_needed = Mock()
        downloader.pdf_step.click_pdf_entry = Mock(return_value=True)
        downloader.article.pdf.pdf_candidates = Mock(return_value=[wrapper, render])
        downloader.pdf_fetcher.fetch_page_state_pdf = Mock(return_value=(None, "", None))
        downloader.article.pdf.should_use_async_pdf_navigation = Mock(return_value=True)
        downloader.pdf_step.capture_pdf_via_async_navigation = Mock(return_value=(None, ""))
        page = Mock()
        page.url = wrapper
        page.context.browser.browser_type.name = "chromium"
        page.title.return_value = ""
        page.locator.return_value.inner_text.return_value = ""
        result = DownloadResult(doi="10.1172/jci211451", status="failed")
        downloader.pdf_step.capture_pdf(page, result.doi, result)
        tried = [call.args[1] for call in downloader.pdf_step.capture_pdf_via_async_navigation.call_args_list]
        self.assertEqual(tried, [render])
        self.assertIn("pdf_candidate_skipped", [event["state"] for event in result.events])

    def test_authorized_browser_response_is_saved_without_http_replay(self):
        captured, downloader, session, body, url = self.capture()
        self.assertEqual(captured, (body, url, None))
        downloader.pdf_fetcher.fetch_page_state_pdf.assert_not_called()
        session.send.assert_any_call("Fetch.continueRequest", {"requestId": "test-response"})
        session.send.assert_any_call("Fetch.disable")
        session.detach.assert_called_once()

    def test_a_pdf_sent_as_an_attachment_is_kept_out_of_the_browsers_downloads(self):
        # Science's ?download=true (2026-11-15): Chrome also downloaded the PDF the capture
        # held, a full copy in its download list. Taken, it is answered with nothing; a PDF
        # shown in the browser goes on as before.
        captured, _, session, body, url = self.capture(disposition='attachment; filename="example.pdf"')
        self.assertEqual(captured, (body, url, None))
        session.send.assert_any_call("Fetch.fulfillRequest", {
            "requestId": "test-response", "responseCode": 204, "responseHeaders": [], "body": ""})
        self.assertNotIn(("Fetch.continueRequest", {"requestId": "test-response"}),
                         [call.args for call in session.send.call_args_list])
        captured, _, session, body, url = self.capture(disposition="inline")
        self.assertEqual(captured, (body, url, None))
        session.send.assert_any_call("Fetch.continueRequest", {"requestId": "test-response"})
        # Not taken (not a PDF of this article): the browser has it as before.
        captured, _, session, _, _ = self.capture(disposition="attachment", content_type="application/pdf", body=b"<html>" + b"x" * 6000)
        self.assertIsNone(captured[0])
        session.send.assert_any_call("Fetch.continueRequest", {"requestId": "test-response"})

    def test_a_large_pdf_is_read_in_pieces_its_step_going_on_meanwhile(self):
        # Cell (2026-11-18): a 108 MB PDF read in one call was cut at the step's minute.
        from paper_search_school.browser import watchdog
        from paper_search_school.engine.capture import capture_channels

        extended = []
        real = watchdog.extend_operation
        watchdog.extend_operation = lambda seconds: extended.append(seconds)
        try:
            captured, downloader, session, body, url = self.capture(length=capture_channels.STREAM_PDF_BYTES + 1)
        finally:
            watchdog.extend_operation = real
        self.assertEqual(captured, (body, url, None))
        calls = [call.args[0] for call in session.send.call_args_list]
        self.assertNotIn("Fetch.getResponseBody", calls)
        self.assertGreater(calls.count("IO.read"), 1)
        self.assertEqual(len(extended), calls.count("IO.read"))
        session.send.assert_any_call("IO.close", {"handle": "body-stream"})
        # Its body taken, the request is answered empty, never continued.
        session.send.assert_any_call("Fetch.fulfillRequest", {
            "requestId": "test-response", "responseCode": 204, "responseHeaders": [], "body": ""})
        self.assertNotIn(("Fetch.continueRequest", {"requestId": "test-response"}),
                         [call.args for call in session.send.call_args_list])
        # A read that fails still answers the request.
        captured, _, session, _, _ = self.capture(length=capture_channels.STREAM_PDF_BYTES + 1, body_error=True)
        self.assertIsNone(captured[0])
        session.send.assert_any_call("Fetch.fulfillRequest", {
            "requestId": "test-response", "responseCode": 204, "responseHeaders": [], "body": ""})

    def test_a_copy_of_the_pdf_paused_while_one_is_read_is_answered_empty_unread(self):
        # IEEE (2026-11-19): the stamp.jsp frame's getPDF.jsp and the address tried after it each
        # read the 37 MB PDF, 36 s each.
        from paper_search_school.browser import watchdog

        real = watchdog.extend_operation
        watchdog.extend_operation = lambda seconds: None
        try:
            captured, downloader, session, body, url = self.capture(length=None, another_copy=True)
        finally:
            watchdog.extend_operation = real
        self.assertEqual(captured, (body, url, None))
        calls = [call.args for call in session.send.call_args_list]
        self.assertEqual([args[0] for args in calls].count("Fetch.takeResponseBodyAsStream"), 1)
        self.assertIn(("Fetch.fulfillRequest", {"requestId": "another-copy", "responseCode": 204,
                                                "responseHeaders": [], "body": ""}), calls)
        self.assertNotIn(("Fetch.continueRequest", {"requestId": "another-copy"}), calls)

    def test_a_pdf_without_its_size_or_over_2_mb_is_read_in_pieces(self):
        # IEEE (2026-11-18): getPDF.jsp sent a 31.8 MB PDF and a 37 MB one without a size, each
        # read in one call (46 and 57 s of the step's 60); the step ran out. Over 2 MB since 2026-11-26
        # (8 before): an 8 MB one at 100 KB/s took the step's minute too.
        from paper_search_school.browser import watchdog
        from paper_search_school.engine.capture import capture_channels

        self.assertEqual(capture_channels.STREAM_PDF_BYTES, 2 * 1024 * 1024)
        real = watchdog.extend_operation
        watchdog.extend_operation = lambda seconds: None
        try:
            for length in (None, capture_channels.STREAM_PDF_BYTES + 1):
                with self.subTest(length=length):
                    captured, _, session, body, url = self.capture(length=length)
                    self.assertEqual(captured, (body, url, None))
                    calls = [call.args[0] for call in session.send.call_args_list]
                    self.assertNotIn("Fetch.getResponseBody", calls)
                    self.assertIn("IO.read", calls)
            # A PDF that says its size, under the limit: one call, and the browser has it as before.
            captured, _, session, body, url = self.capture()
            self.assertEqual(captured, (body, url, None))
            calls = [call.args[0] for call in session.send.call_args_list]
            self.assertIn("Fetch.getResponseBody", calls)
            self.assertNotIn("IO.read", calls)
            session.send.assert_any_call("Fetch.continueRequest", {"requestId": "test-response"})
        finally:
            watchdog.extend_operation = real

    def test_a_pdf_document_goes_on_without_patchrights_script(self):
        # Cell (2026-11-18): Patchright read a 108 MB PDF whole to write its init script in,
        # and the tab went down; during the capture a PDF address is sent on as it is.
        self.capture()
        matcher, handler = self.page.route.call_args.args
        self.assertTrue(matcher("https://www.cell.com/action/showPdf?pii=S0092-8674%2826%2900165-0"))
        self.assertFalse(matcher("https://www.cell.com/cell/fulltext/S0092-8674(26)00165-0"))
        document, image = Mock(), Mock()
        document.request.resource_type, image.request.resource_type = "document", "image"
        handler(document)
        handler(image)
        document.continue_.assert_called_once_with()
        document.fallback.assert_not_called()
        image.fallback.assert_called_once_with()
        self.page.unroute.assert_called_once_with(matcher, handler)

    def test_a_pdf_naming_neither_doi_nor_title_is_saved_at_once_unconfirmed(self):
        # Science (2026-11-09): its PDF names neither on the first pages; trying the
        # page's other addresses for a confirmed copy took the rest of the minute.
        import pymupdf

        with pymupdf.open() as document:
            for _ in range(12):
                document.new_page().insert_text((40, 50), "Research article\n" + "Results\n" * 40)
            unknown = document.tobytes(deflate=False)
        (body, url, block), downloader, _, _, pdf_url = self.capture(body=unknown, title="A fixture title found nowhere")
        self.assertEqual((body, url, block), (unknown, pdf_url, None))
        downloader.pdf_fetcher.fetch_page_state_pdf.assert_not_called()

    def test_denied_response_is_not_treated_as_pdf(self):
        captured, downloader, session, body, url = self.capture(status=403)
        self.assertIsNone(captured[0])
        self.assertNotIn("Fetch.getResponseBody", [call.args[0] for call in session.send.call_args_list])
        session.send.assert_any_call("Fetch.continueRequest", {"requestId": "test-response"})

    def test_native_partial_response_is_released_without_saving_a_chunk(self):
        captured, _, session, _, _ = self.capture(status=206)
        self.assertIsNone(captured[0])
        self.assertNotIn("Fetch.getResponseBody", [call.args[0] for call in session.send.call_args_list])
        session.send.assert_any_call("Fetch.continueRequest", {"requestId": "test-response"})

    def test_html_and_invalid_pdf_are_not_saved(self):
        for content_type, body in (
            ("text/html", b"<html>Sign in</html>"),
            ("application/pdf", b"<html>" + b"x" * 6000),
        ):
            with self.subTest(content_type=content_type):
                captured, downloader, session, _, _ = self.capture(content_type=content_type, body=body)
                self.assertIsNone(captured[0])
                session.send.assert_any_call("Fetch.continueRequest", {"requestId": "test-response"})

    def test_body_error_releases_the_paused_response(self):
        captured, downloader, session, body, url = self.capture(body_error=True)
        self.assertIsNone(captured[0])
        session.send.assert_any_call("Fetch.continueRequest", {"requestId": "test-response"})
        session.send.assert_any_call("Fetch.disable")
        session.detach.assert_called_once()



class CaptureListenerBranchTests(unittest.TestCase):
    """The capture's listeners on the branches the tests above do not reach: a redirect noted from the browser's
    requests, a PDF the article's page does not bind, one the page's citation_pdf_url does not name, one the article
    check refuses, and a PDF or a block page answering on the page itself (Playwright's response event). They pin
    what the listeners do before they leave _capture_pdf_channels for an object of their own (architecture plan
    §5.2, step 3b)."""

    PDF_URL = "https://pdf.sciencedirectassets.com/example/main.pdf"

    def setUp(self):
        self.downloader = PublisherBatchDownloader(config={}, profile=ELSEVIER_PROFILE)
        d = self.downloader
        d.waits.navigation.return_to_record_article_if_needed = Mock()
        d.pdf_step.click_pdf_entry = Mock(return_value=True)
        d.article.pdf.pdf_candidates = Mock(return_value=[])
        d.pdf_fetcher.fetch_page_state_pdf = Mock(return_value=(None, "", None))
        d.article.pdf.should_use_async_pdf_navigation = Mock(return_value=True)
        d.pdf_step.capture_pdf_via_async_navigation = Mock(return_value=(None, ""))
        d.waits.verification.wait_for_challenge = Mock(return_value=True)
        self.page = page = Mock()
        page.url = "https://www.sciencedirect.com/science/article/pii/S0000000000000000"
        page.context.browser.browser_type.name = "chromium"
        page.title.return_value = ""
        page.locator.return_value.inner_text.return_value = ""
        self.session = session = page.context.new_cdp_session.return_value
        self.pdf = article_pdf()

        def send(method, params=None):
            if method == "Fetch.getResponseBody":
                return {"body": base64.b64encode(self.pdf).decode(), "base64Encoded": True}
            return {}

        session.send.side_effect = send
        self.result = DownloadResult(doi="10.0000/example", status="failed")

    def handler(self, event):
        return next(call.args[1] for call in self.session.on.call_args_list if call.args[0] == event)

    def page_listener(self, event):
        return next(call.args[1] for call in self.page.on.call_args_list if call.args[0] == event)

    def paused(self, url=None, status=200, content_type="application/pdf", **extra):
        return {"requestId": "paused", "request": {"url": url or self.PDF_URL}, "responseStatusCode": status,
                "responseHeaders": [{"name": "Content-Type", "value": content_type},
                                    {"name": "Content-Length", "value": str(len(self.pdf))}], **extra}

    def run_capture(self, deliver):
        self.page.wait_for_timeout.side_effect = lambda milliseconds: deliver()
        return self.downloader.pdf_step.capture_pdf(self.page, self.result.doi, self.result)

    def sent(self):
        return [call.args for call in self.session.send.call_args_list]

    def states(self):
        return [(event["state"], event.get("detail", "")) for event in self.result.events]

    def test_a_pdf_the_article_page_does_not_bind_is_refused_and_kept_out_of_downloads(self):
        d = self.downloader
        d.article.pdf.article_pdf_url_matches = Mock(return_value=False)
        d.article.pdf.bound_pdf_copy = Mock(return_value=False)
        with patch.object(type(d.adapter), "discards_unbound_pdfs", True):
            captured = self.run_capture(lambda: self.handler("Fetch.requestPaused")(self.paused()))
        self.assertIsNone(captured[0])
        self.assertIn(("pdf_response_passed_over", f"not this article's bound PDF | {self.PDF_URL}"), self.states())
        self.assertIn(("Fetch.fulfillRequest", {"requestId": "paused", "responseCode": 204, "responseHeaders": [],
                                                "body": ""}), self.sent())
        self.assertNotIn(("Fetch.continueRequest", {"requestId": "paused"}), self.sent())
        self.assertNotIn("Fetch.getResponseBody", [args[0] for args in self.sent()])

    def test_a_pdf_the_pages_citation_pdf_url_does_not_name_is_passed_over(self):
        self.downloader.article.pdf.metadata_pdf_urls = Mock(return_value=["https://pdf.sciencedirectassets.com/example/other.pdf"])
        captured = self.run_capture(lambda: self.handler("Fetch.requestPaused")(self.paused()))
        self.assertIsNone(captured[0])
        self.assertIn(("pdf_response_passed_over", f"not the page's citation_pdf_url | {self.PDF_URL}"), self.states())
        self.assertIn(("Fetch.continueRequest", {"requestId": "paused"}), self.sent())
        self.assertNotIn("Fetch.getResponseBody", [args[0] for args in self.sent()])

    def test_a_pdf_the_article_check_refuses_is_passed_over_and_not_read(self):
        d = self.downloader
        d.article.pdf.uses_article_pdf_validation = Mock(return_value=True)
        d.article.pdf.article_pdf_url_matches = Mock(return_value=True)
        d.article.pdf.response_matches_article = Mock(return_value=False)
        captured = self.run_capture(lambda: self.handler("Fetch.requestPaused")(self.paused()))
        self.assertIsNone(captured[0])
        self.assertIn(("pdf_response_passed_over", f"does not match the article | {self.PDF_URL}"), self.states())
        self.assertIn(("Fetch.continueRequest", {"requestId": "paused"}), self.sent())
        self.assertNotIn("Fetch.getResponseBody", [args[0] for args in self.sent()])

    def redirect_only_by_request(self):
        """The PDF's redirect is known only from the browser's request events (not by its address), and the article
        check passes only a response that carries it."""
        d = self.downloader
        d.article.pdf.uses_article_pdf_validation = Mock(return_value=True)
        d.article.pdf.article_pdf_url_matches = Mock(return_value=True)
        d.article.pdf.bound_pdf_copy = Mock(return_value=False)
        d.article.pdf.response_matches_article = Mock(side_effect=lambda response, doi, **options: bool(
            [hop.url for hop in getattr(response, "history", None) or ()] == [self.HOP]))
        return patch.object(type(d.adapter), "is_pdf_cdn_url", lambda adapter, url, doi: False)

    HOP = "https://www.sciencedirect.com/science/article/pii/S0000000000000000/pdfft"

    def redirect(self):
        self.handler("Network.requestWillBeSent")({"requestId": "net-1", "request": {"url": self.PDF_URL},
                                                   "redirectResponse": {"url": self.HOP, "headers": {"x": "1"}}})

    def test_a_redirect_seen_in_the_browsers_requests_goes_with_the_pdf_it_led_to(self):
        def deliver():
            self.redirect()
            self.handler("Fetch.requestPaused")(self.paused(networkId="net-1"))

        with self.redirect_only_by_request():
            captured = self.run_capture(deliver)
        self.assertEqual(captured, (self.pdf, self.PDF_URL, None))
        self.assertEqual([c.args[0] for c in self.session.on.call_args_list],
                         ["Network.requestWillBeSent", "Fetch.requestPaused"])

    def test_a_request_without_a_redirect_forgets_the_earlier_ones_under_its_id(self):
        def deliver():
            self.redirect()
            self.handler("Network.requestWillBeSent")({"requestId": "net-1", "request": {"url": self.PDF_URL}})
            self.handler("Fetch.requestPaused")(self.paused(networkId="net-1"))

        with self.redirect_only_by_request():
            captured = self.run_capture(deliver)
        self.assertIsNone(captured[0])
        self.assertIn(("pdf_response_passed_over", f"does not match the article | {self.PDF_URL}"), self.states())

    def response(self, status=200, content_type="application/pdf", body=None, text=""):
        response = Mock()
        response.url, response.status = self.PDF_URL, status
        response.headers = {"content-type": content_type}
        response.body.return_value = self.pdf if body is None else body
        response.text.return_value = text
        response.request.resource_type = "document"
        response.frame = self.page.main_frame
        response.history = ()
        return response

    def test_a_pdf_answering_on_the_page_itself_is_taken(self):
        self.downloader.article.pdf.response_matches_article = Mock(return_value=True)
        self.downloader.article.pdf.should_defer_response_body = Mock(return_value=False)
        captured = self.run_capture(lambda: self.page_listener("response")(self.response()))
        self.assertEqual(captured, (self.pdf, self.PDF_URL, None))
        # The listeners are let go when the capture ends.
        removed = [call.args[0] for call in self.page.remove_listener.call_args_list]
        self.assertEqual(removed, ["response", "requestfailed"])

    def test_a_pdf_whose_body_is_read_later_is_fetched_again_by_its_address(self):
        # ScienceDirect's PDF host: its body is not read from the page's response (ArticlePdf.should_defer_response_body).
        self.downloader.article.pdf.response_matches_article = Mock(return_value=True)
        self.assertTrue(self.downloader.article.pdf.should_defer_response_body(self.PDF_URL))
        captured = self.run_capture(lambda: self.page_listener("response")(self.response()))
        self.assertIsNone(captured[0])
        self.assertIn(self.PDF_URL, self.downloader.pdf_fetcher.fetch_page_state_pdf.call_args_list[0].kwargs["extra_urls"])

    def test_a_block_page_answering_the_pdf_ends_the_capture_as_blocked(self):
        self.downloader.article.pdf.response_matches_article = Mock(return_value=True)
        blocked = self.response(status=403, content_type="text/html", body=b"<html>Your IP address has been blocked</html>",
                                text="<html>Your IP address has been blocked</html>")
        captured = self.run_capture(lambda: self.page_listener("response")(blocked))
        self.assertEqual(captured, (None, "", "ip_blocked"))
        self.assertIn("ip_blocked_response", [state for state, _ in self.states()])

    def test_a_response_after_the_capture_ended_reads_nothing(self):
        # A body read that never returned after the capture was over stopped the watchdog for the whole process
        # (Chicago, browser_unresponsive, 2026-11-07): the listener reads nothing once the capture is closed.
        self.downloader.article.pdf.response_matches_article = Mock(return_value=True)
        self.downloader.article.pdf.should_defer_response_body = Mock(return_value=False)
        self.run_capture(lambda: None)
        late = self.response()
        self.page_listener("response")(late)
        late.body.assert_not_called()

    def test_a_failed_pdf_request_is_noted_with_what_the_browser_said(self):
        failed = Mock()
        failed.url, failed.failure, failed.timing = self.PDF_URL, "net::ERR_ABORTED", {}
        self.run_capture(lambda: self.page_listener("requestfailed")(failed))
        self.assertIn(("pdf_request_failed", f"{self.PDF_URL} | net::ERR_ABORTED"), self.states())


if __name__ == "__main__":
    unittest.main()
