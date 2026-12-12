"""A browser killed while the article page opened made the driver raise a KeyError, not its TargetClosedError, and the
paper was said 原因不明 (mac59, 2026-12-12): the browser is asked whether it is still there, and a paper whose browser is
gone ends as browser_closed (which the batch downloads again at once, record 744), whatever the error."""
import tempfile
import unittest
from pathlib import Path
from unittest.mock import MagicMock, Mock

from paper_search_school.engine.batch_common import browser_gone


def page(closed=False, listed=True, connected=True, answer=1):
    p = MagicMock()
    p.is_closed.return_value = closed
    p.context.pages = [p] if listed else []
    p.context.browser.is_connected.return_value = connected
    if isinstance(answer, Exception):
        p.evaluate.side_effect = answer
    else:
        p.evaluate.return_value = answer
    return p


class BrowserGoneTests(unittest.TestCase):
    def test_a_live_browser_is_not_gone(self):
        self.assertFalse(browser_gone(page()))
        self.assertFalse(browser_gone(None))

    def test_closed_unlisted_disconnected_or_failing_at_once_is_gone(self):
        self.assertTrue(browser_gone(page(closed=True)))
        self.assertTrue(browser_gone(page(listed=False)))
        self.assertTrue(browser_gone(page(connected=False)))
        self.assertTrue(browser_gone(page(answer=KeyError("Locator.inner_text: <function wrapper_func>"))))


class EndedAsClosedTests(unittest.TestCase):
    def ended(self, the_page):
        from paper_search_school.engine.article_download import ItemDownload
        from paper_search_school.engine.batch import DownloadResult
        item = ItemDownload.__new__(ItemDownload)
        item.d = MagicMock()
        item.page, item.result = the_page, DownloadResult(doi="10.1038/s41586-026-11504-5", status="failed")
        item.run_dir = Path(tempfile.mkdtemp())
        try:
            raise KeyError("Locator.inner_text: <function ImplToApiMapping.wrap_handler.<locals>.wrapper_func>")
        except KeyError as exc:
            return item._unexpected(exc)

    def test_a_key_error_with_the_browser_gone_is_browser_closed(self):
        result = self.ended(page(closed=True))
        self.assertEqual((result.state, result.reason), ("browser_closed", "browser_closed"))

    def test_a_key_error_with_the_browser_there_stays_a_program_error(self):
        self.assertEqual(self.ended(page()).state, "unexpected_error")


if __name__ == "__main__":
    unittest.main()
