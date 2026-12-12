"""CNKI's search in the progress window (WorkBuddy, 2026-12-12: three searches ran with no window, CNKI's blockPuzzle
slider stood unseen in the browser): the search starts its own task, says its pages, and a verification on the way asks
the user there as a download's does (the shared wait's attention needs a task to show in); one not passed says so."""
import unittest
from unittest.mock import MagicMock, patch

from paper_search_school import cnki
from paper_search_school.engine.batch import DownloadResult
from paper_search_school.ui import i18n


class SearchWindowTests(unittest.TestCase):
    def run_search(self, search, challenge=False, batch=""):
        downloader = MagicMock()
        downloader.search.side_effect = lambda page, result, *a, **k: search(downloader, result)
        downloader._start.return_value = MagicMock(reason="", state="", events=[])
        downloader.webpage.kinds.is_challenge_page.return_value = challenge
        self.downloader_seen = downloader
        reporter = MagicMock()
        reporter.batch_id.return_value = batch
        with patch.object(cnki, "CnkiDownloader", return_value=downloader), patch.object(cnki, "progress_reporter", reporter), \
                patch("paper_search_school.browser.backend.browser_missing", return_value=False), \
                patch("paper_search_school.browser.backend.supports", return_value=False):
            answer = cnki.search("骨关节炎 肠道菌群", pages_wanted=5, config={"output_dir": "/tmp/cnki-window-test"})
        return answer, reporter

    def test_the_search_starts_its_task_and_ends_it(self):
        answer, reporter = self.run_search(lambda d, r: {"site": "cn", "field": "SU", "kind": "all", "rows": [], "total": 0})
        reporter.start_task.assert_called_once_with("知网检索", total=1, current="骨关节炎 肠道菌群", phase="正在打开知网")
        reporter.advance.assert_called_once_with(True, current="骨关节炎 肠道菌群", phase="知网检索完成")
        reporter.finish.assert_called_once()
        self.assertTrue(answer["success"])
        self.assertIs(self.downloader_seen.search.call_args.kwargs["report_pages"], True)

    def test_a_verification_asks_the_user_in_the_window_and_one_not_passed_says_so(self):
        def stopped_by_slider(downloader, result):
            # The shared wait asks the user in the window while the search's task is there.
            cnki.progress_reporter.set_attention("verify", "请在浏览器窗口完成人机验证", current="骨关节炎 肠道菌群")
            return None
        answer, reporter = self.run_search(stopped_by_slider, challenge=True)
        reporter.start_task.assert_called_once()
        reporter.set_attention.assert_called_once()
        self.assertEqual((answer["success"], answer["reason"]), (False, cnki.VERIFICATION_NOT_PASSED))
        reporter.advance.assert_called_once_with(False, current="骨关节炎 肠道菌群", phase="知网检索未完成")

    def test_inside_a_batch_its_window_is_the_batch_s(self):
        answer, reporter = self.run_search(lambda d, r: {"site": "cn", "field": "SU", "kind": "all", "rows": []}, batch="batch-1")
        reporter.start_task.assert_not_called()
        reporter.finish.assert_not_called()

    def test_its_words_in_every_window_language(self):
        for lang in ("en", "fr", "ko"):
            for text in ("知网检索", "知网检索第 2/5 页", "知网检索未完成"):
                self.assertNotRegex(i18n.translate(text, lang), r"[一-鿿]", (lang, text))
        self.assertEqual(i18n.translate("知网检索第 2/5 页", "en"), "CNKI search, page 2/5")
        self.assertNotEqual(i18n.translate("知网检索", "zh-Hant"), "知网检索")


if __name__ == "__main__":
    unittest.main()


class FormAfterVerificationTests(unittest.TestCase):
    """After the user passed CNKI's slider, the search ended as cnki_date_boxes_missing on the page the verification
    returned to (…/AdvSearch?type=expert&captchaId=…, WorkBuddy 2026-12-12): the page is opened again clean, and its
    year boxes are waited for, the page opened once more without them, before they are said missing."""

    def downloader(self, challenged, boxes):
        from tests.support.components import stand_in_methods
        d = cnki.CnkiDownloader({})
        shown = iter(boxes)
        stand_in_methods(d, _passed_verification=lambda page, result: True, _date_boxes_shown=lambda page: next(shown))
        d.webpage.controls.click_control = MagicMock()
        seen = iter(list(challenged) + [False] * 10)
        self.enterContext(patch.object(d.webpage.kinds, "is_challenge_page", side_effect=lambda page: next(seen)))
        return d

    def test_the_form_is_opened_again_after_a_verification_and_the_years_are_set(self):
        d = self.downloader([True], [True])
        page = MagicMock(url="https://kns.cnki.net/kns8s/AdvSearch?type=expert&captchaId=1")
        page.evaluate.return_value = True
        with patch.object(cnki, "open_page") as opened, patch.object(cnki, "settle"):
            self.assertTrue(d._search_on_expert_page(page, DownloadResult(doi="cnki-search", status="failed"), "SU=骨关节炎", (2024, 0)))
        self.assertEqual(opened.call_count, 2)

    def test_year_boxes_missing_twice_are_said_missing(self):
        d = self.downloader([False, False], [False, False])
        page = MagicMock(url="https://kns.cnki.net/kns8s/AdvSearch?type=expert")
        page.evaluate.return_value = False
        result = DownloadResult(doi="cnki-search", status="failed")
        with patch.object(cnki, "open_page") as opened, patch.object(cnki, "settle"):
            self.assertFalse(d._search_on_expert_page(page, result, "SU=骨关节炎", (2024, 0)))
        self.assertEqual(opened.call_count, 2)
        self.assertEqual(result.reason, cnki.DATE_BOXES_MISSING)
