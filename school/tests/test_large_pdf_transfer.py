"""A large PDF's transfer (2026-12-12, Nature): a 69 MB PDF read beside another window's 40 MB one waited 50 s on one
piece, the step's time ran out and it was said 原因不明; alone it came in 24.5 s. Each piece now has the time the rest
of a PDF of known size would take at a slow rate, one large PDF is read at a time per browser (the wait bounded), and
a time running out while a PDF was coming is said as a slow large PDF, with its size, in every window language."""
import threading
import time
import unittest
from types import SimpleNamespace

from paper_search_school.engine import bridge
from paper_search_school.engine.batch import DownloadResult
from paper_search_school.engine.capture import capture_steps
from paper_search_school.engine.capture.capture_channels import LARGE_PDF_BYTES, STREAM_STALL_SEC
from paper_search_school.ui import i18n

MB = 1024 * 1024


class StallAllowanceTests(unittest.TestCase):
    def test_a_piece_has_the_time_the_rest_would_take(self):
        self.assertEqual(capture_steps.stall_allowance(0, 0), STREAM_STALL_SEC)
        self.assertEqual(capture_steps.stall_allowance(3 * MB, MB), STREAM_STALL_SEC)
        self.assertAlmostEqual(capture_steps.stall_allowance(69 * MB, 20 * MB), 196.0)


class LargeTransferTests(unittest.TestCase):
    def setUp(self):
        self.events = SimpleNamespace(said=[], event=lambda result, state, detail="": self.events.said.append((state, detail)))

    def test_a_small_or_unsized_pdf_never_waits(self):
        with capture_steps._large_reading:
            for size in (0, 5 * MB, LARGE_PDF_BYTES - 1):
                with capture_steps.large_transfer(size, sleep=lambda seconds: self.fail("waited")) as gate:
                    self.assertFalse(gate.held)

    def test_another_large_pdf_waits_for_the_one_coming_then_goes_on(self):
        capture_steps._large_reading.acquire()
        threading.Timer(0.3, capture_steps._large_reading.release).start()
        with capture_steps.large_transfer(40 * MB, sleep=time.sleep, events=self.events, result=object(), wait_sec=5) as gate:
            self.assertTrue(gate.held)
        self.assertEqual(self.events.said[0][0], "large_pdf_waited")
        self.assertTrue(capture_steps._large_reading.acquire(blocking=False))
        capture_steps._large_reading.release()

    def test_the_wait_has_a_limit_and_never_outlasts_the_page_s_time(self):
        capture_steps._large_reading.acquire()
        try:
            started = time.monotonic()
            with capture_steps.large_transfer(69 * MB, sleep=time.sleep, events=self.events, result=object(), wait_sec=0.4) as gate:
                self.assertFalse(gate.held)
            self.assertLess(time.monotonic() - started, 2)
            self.assertEqual(self.events.said[-1][0], "large_pdf_wait_over")
            # 12 s of the page's time left: 2 s of waiting at most (10 s kept for the calls already sent).
            started = time.monotonic()
            with capture_steps.watchdog.operation(12, "capture_pdf"), \
                    capture_steps.large_transfer(69 * MB, sleep=time.sleep, wait_sec=60) as gate:
                self.assertFalse(gate.held)
            self.assertLess(time.monotonic() - started, 4)
        finally:
            capture_steps._large_reading.release()


class TransferTimeoutTests(unittest.TestCase):
    def test_a_time_run_out_while_a_pdf_came_is_a_slow_large_pdf(self):
        result = DownloadResult(doi="10.1038/s41586-026-11504-5", status="failed", state="browser_operation_timeout",
                                reason="browser_operation_timeout")
        self.assertFalse(bridge.pdf_transfer_cut(result))
        result._pdf_transfer = {"size": 72_351_234, "received": 30 * MB}
        self.assertTrue(bridge.pdf_transfer_cut(result))
        self.assertEqual(bridge.pdf_size_mb(result), 69)
        result.state = result.reason = "pdf_transfer_timeout"
        self.assertEqual(bridge._FAILURE_KINDS["pdf_transfer_timeout"][0], "pdf_transfer_timeout")
        self.assertEqual(bridge._browser_artifacts(result, SimpleNamespace(name="x"))["pdf_size_mb"], "69")
        result._pdf_transfer = {"size": 0, "received": 3 * MB}
        self.assertEqual(bridge.pdf_size_mb(result), 3)

    def test_its_words_in_every_window_language(self):
        for lang in i18n.LANGUAGES:
            said = i18n.translate("PDF 很大（69 MB），传输超时", lang)
            alone = i18n.translate("PDF 很大传输超时", lang)
            self.assertIn("69", said, lang)
            if lang in ("en", "fr", "ko"):
                self.assertNotRegex(said + alone, r"[\u4e00-\u9fff]", lang)
            elif lang != "zh":
                self.assertNotIn("传输超时", said + alone, lang)
        self.assertEqual(i18n.translate("PDF 很大（69 MB），传输超时", "en"), "Large PDF (69 MB) timed out")


if __name__ == "__main__":
    unittest.main()
