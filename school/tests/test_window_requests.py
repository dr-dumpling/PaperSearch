"""The progress window's buttons act while the article runs (engine/waits/user_requests.py, watchdog.py)."""
import os
import tempfile
import time
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

from paper_search_school.settings import entitlements
from paper_search_school.diagnostics import issues
from paper_search_school.ui import progress_reporter
from paper_search_school.browser import watchdog
from paper_search_school.settings.entitlements import UserSkippedArticle
from paper_search_school.engine.batch import DownloadResult, PublisherBatchDownloader
from paper_search_school.engine.batch_common import UserProvidedPdf
from paper_search_school.engine.waits.user_requests import UserRequests
from paper_search_school.publishers.profiles import ELSEVIER_PROFILE

DOI = "10.1016/j.example.2026.000001"
ARTICLE = "https://doi.org/" + DOI


class FakePage:
    """Just enough of a Playwright page for capturing and acting on a report."""

    def __init__(self, url="https://www.sciencedirect.com/science/article/pii/S0000000000000001"):
        self.url = url
        self.context = self
        self.pages = [self]
        self.calls = []
        self.main_frame = object()

    def on(self, event, handler):
        pass

    def remove_listener(self, event, handler):
        pass

    def is_closed(self):
        return False

    def title(self):
        return "Some page"

    def locator(self, selector):
        if selector == "input, textarea, select, [contenteditable]":
            return Mock()
        if selector != "head > title":
            raise AssertionError(selector)
        return Mock(first=Mock(text_content=Mock(return_value=self.title())))

    def evaluate(self, script, *args):
        return "page text"

    def screenshot(self, path=None, **kw):
        Path(path).write_bytes(b"png")

    def goto(self, url, **kw):
        self.calls.append(("goto", url))

    def reload(self, **kw):
        self.calls.append(("reload",))


class DataDirTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        env = patch.dict(os.environ, {"SCHOOL_DATA_DIR": tmp.name, "SCHOOL_PROGRESS_BAR": "0"})
        env.start()
        self.addCleanup(env.stop)
        for name, value in (("fired", None), ("interrupted", None), ("_soon", []), ("_running_soon", False)):
            p = patch.object(watchdog, name, value)
            p.start()
            self.addCleanup(p.stop)


class WatchdogRequestTests(DataDirTest):
    def install_on(self, fake):
        from patchright._impl import _sync_base
        for p in (patch.object(_sync_base, "SyncBase", fake), patch.object(watchdog, "_installed", False),
                  patch.object(watchdog.threading, "Thread")):
            p.start()
            self.addCleanup(p.stop)
        watchdog.install()

    @staticmethod
    async def call():
        return None

    def test_an_interrupt_ends_every_browser_call_until_cleared(self):
        class Fake:
            def _sync(self, coro):
                coro.close()
                return "done"

        self.install_on(Fake)
        watchdog.interrupt(UserSkippedArticle("skip_item"))
        for _ in range(2):  # one swallowed somewhere does not let the article go on
            with self.assertRaises(UserSkippedArticle):
                Fake()._sync(self.call())
        watchdog.clear_interrupt()
        self.assertEqual(Fake()._sync(self.call()), "done")

    def test_work_runs_on_the_browser_thread_before_its_next_call(self):
        order = []

        class Fake:
            def _sync(self, coro):
                coro.close()
                order.append("call")
                return "done"

        self.install_on(Fake)
        watchdog.run_soon(lambda: (order.append("work"), Fake()._sync(self.call())))
        Fake()._sync(self.call())
        self.assertEqual(order, ["work", "call", "call"])  # the work's own call does not run it again


class SkipThisPaperTests(DataDirTest):
    def test_show_browser_is_consumed_without_recording_an_entitlement(self):
        with patch.object(entitlements, "record") as record:
            entitlements.request_action(DOI, entitlements.SHOW_BROWSER)
            self.assertEqual(entitlements.apply_user_decision(DOI, "Elsevier", 0), entitlements.SHOW_BROWSER)
            record.assert_not_called()
        self.assertIsNone(entitlements.take_action(DOI, 0))

    def test_browser_focus_request_is_handled_on_the_current_page(self):
        d = PublisherBatchDownloader(config={}, profile=ELSEVIER_PROFILE)
        result = DownloadResult(doi=DOI, status="failed")
        page = Mock()
        page.is_closed.return_value = False
        entitlements.request_action(DOI, entitlements.SHOW_BROWSER)
        with patch('paper_search_school.browser.foreground.show') as show:
            d.waits.user_requests.check_user_decision(result, page)
            show.assert_called_once_with(page, d.article.settings.config)
        self.assertEqual(entitlements.load(), {})
        self.assertIn('browser_shown', [e['state'] for e in result.events])

    def test_closed_browser_is_not_reopened_and_focus_errors_are_reported(self):
        d = PublisherBatchDownloader(config={})
        result = DownloadResult(doi=DOI, status="failed")
        page = Mock()
        page.is_closed.return_value = True
        d.waits.user_requests._show_download_browser(page, result)
        page.bring_to_front.assert_not_called()
        page.is_closed.return_value = False
        result._verification_wait = Mock()
        with patch('paper_search_school.browser.foreground.show', side_effect=RuntimeError('fixture focus failure')):
            d.waits.user_requests._show_download_browser(page, result)
        result._verification_wait.take_over.assert_not_called()
        self.assertIn('browser_focus_failed', [e['state'] for e in result.events])

    def test_focus_uses_the_tab_waiting_for_the_user_when_it_is_a_popup(self):
        d = PublisherBatchDownloader(config={})
        result = DownloadResult(doi=DOI, status="failed")
        article, login = Mock(), Mock()
        login.is_closed.return_value = False
        result._attention_page = login
        with patch('paper_search_school.browser.foreground.show') as show:
            d.waits.user_requests._show_download_browser(article, result)
            show.assert_called_once_with(login, d.article.settings.config)
        article.bring_to_front.assert_not_called()

    def test_skip_this_paper_ends_it_and_remembers_nothing(self):
        entitlements.request_action(DOI, "skip_item")
        with self.assertRaises(UserSkippedArticle):
            entitlements.apply_user_decision(DOI, "Elsevier", 0)
        self.assertEqual(entitlements.load(), {})


class ReportTests(DataDirTest):
    def setUp(self):
        super().setUp()
        progress_reporter.start_task("机构 PDF 下载", total=1, current=DOI)
        self.d = PublisherBatchDownloader(config={}, profile=ELSEVIER_PROFILE, login_timeout_sec=300)
        self.result = DownloadResult(doi=DOI, status="failed", article_url=ARTICLE)

    def report(self, kind, page=None, act=True):
        folder = issues.report(DOI, kind, {})
        page = page or FakePage()
        self.d.waits.user_requests.capture_reported_issues(page, self.result, act=act)
        return issues._load(folder), page

    def test_each_report_is_captured_and_acted_on(self):
        data, page = self.report("wrong_school")
        self.assertTrue(self.d.article.paper.manual_school)
        self.assertIs(self.d.login.choose_school.select_institution(page, self.result), False)
        self.assertEqual(data["handled"]["action"], "manual_school")
        self.assertEqual(data["page"]["tabs"][0]["title"], "Some page")
        self.assertEqual(progress_reporter.read_state()["notice"]["text"], "已停止自动选校，请在浏览器里选择学校")

        data, page = self.report("stuck_loading")
        self.assertEqual(page.calls, [("reload",)])

        data, page = self.report("personal_login")
        self.assertEqual(page.calls, [("goto", ARTICLE)])
        data, page = self.report("wrong_redirect")
        self.assertEqual(page.calls, [])  # back to the article once per article
        self.assertEqual(data["handled"]["action"], "captured")

    def test_wrong_page_on_the_school_login_page_is_answered_there(self):
        # ACS, 2026-11-02: the report sent the tab back while the user was at the school's CAS page.
        login = "https://cas.school.edu.cn/esc-sso/login/page"
        data, page = self.report("wrong_redirect", FakePage(login))
        self.assertEqual(page.calls, [])
        self.assertEqual(data["handled"]["action"], "login_page_kept")
        self.assertEqual(progress_reporter.read_state()["notice"]["text"], UserRequests.LOGIN_PAGE_NOTICE)
        self.assertIn("当前是学校登录页", UserRequests.LOGIN_PAGE_NOTICE)
        self.assertIn(login, self.result.events[-1]["detail"])
        data, page = self.report("wrong_redirect", FakePage(login + "?retry=1"))  # the same page, again
        self.assertEqual(page.calls, [("goto", ARTICLE)])
        self.assertEqual(data["handled"]["action"], "returned")

    def test_a_late_second_report_or_a_chooser_explains_again(self):
        chooser = "https://ds.carsi.edu.cn/discovery/carsi?entityID=x"
        data, page = self.report("wrong_redirect", FakePage(chooser))
        self.assertEqual((page.calls, data["handled"]["action"]), ([], "login_page_kept"))
        self.result._login_page_report = (self.result._login_page_report[0], time.time() - 301)
        data, page = self.report("wrong_redirect", FakePage(chooser))
        self.assertEqual((page.calls, data["handled"]["action"]), ([], "login_page_kept"))
        data, page = self.report("personal_login", FakePage(chooser))  # other kinds act as before
        self.assertEqual(page.calls, [("goto", ARTICLE)])

    def test_an_open_pdf_of_this_article_ends_the_article_with_it(self):
        self.d.waits.user_requests._open_pdf_for_record = lambda page, doi: (b"%PDF-1.7 body", "https://host/article.pdf")
        with self.assertRaises(UserProvidedPdf) as raised:
            self.report("pdf_not_captured")
        self.assertEqual(raised.exception.url, "https://host/article.pdf")
        self.assertIsInstance(watchdog.interrupted, UserProvidedPdf)

    def test_a_report_is_handled_once_when_its_own_browser_calls_run_queued_work(self):
        real_attach = issues.attach_page

        def attach(folder, page, events=None):
            self.d.waits.user_requests.capture_reported_issues(page, self.result)  # what a queued run_soon would do
            real_attach(folder, page, events)

        with patch.object(issues, "attach_page", attach):
            self.report("other")
        self.assertEqual([e["state"] for e in self.result.events].count("user_issue_report"), 1)

    def test_after_the_article_ended_a_report_is_only_captured(self):
        data, page = self.report("stuck_loading", act=False)
        self.assertEqual(page.calls, [])
        self.assertFalse(data["needs_page_capture"])
        self.assertNotIn("handled", data)


class WatchReportsTests(DataDirTest):
    def test_watch_returns_the_next_report_once_its_page_is_captured_and_acted_on(self):
        start = time.time() - 1
        folder = issues.report(DOI, "other", {})
        self.assertIsNone(issues.wait_for_new(start, 0, settle=30, poll=0.01))  # page not captured yet
        issues.attach_page(folder, FakePage(), [])
        self.assertIsNone(issues.wait_for_new(start, 0, settle=30, poll=0.01))  # not acted on yet
        issues.mark_handled(folder, "captured", "已记录页面")
        row = issues.wait_for_new(start, 0, poll=0.01)
        summary = issues.summary(row)
        self.assertEqual((summary["kind"], summary["doi"], summary["handled"]["action"]), ("other", DOI, "captured"))
        self.assertTrue(summary["tabs"][0]["screenshot"].endswith("tab1.png"))
        self.assertIsNone(issues.wait_for_new(row["reported_ts"], 0, poll=0.01))  # nothing newer


class WatchTests(DataDirTest):
    def test_a_click_reaches_the_article_within_seconds(self):
        d = PublisherBatchDownloader(config={}, profile=ELSEVIER_PROFILE, login_timeout_sec=300)
        d.article.paper.item_started = time.time() - 1
        result = DownloadResult(doi=DOI, status="failed", article_url=ARTICLE)
        seen = []
        identity = {"journal": "Example Journal", "issn": ["0000-0000"]}
        with patch.object(watchdog, "interrupt", seen.append), \
                patch.object(entitlements, "journal_identity", return_value=identity):
            stop = d.waits.user_requests.start_user_watch(FakePage(), result)
            self.addCleanup(stop.set)
            entitlements.request_action(DOI, "skip_journal")
            deadline = time.time() + 5
            while not seen and time.time() < deadline:
                time.sleep(0.1)
        self.assertEqual([type(e).__name__ for e in seen], ["UserMarkedNoEntitlement"])
        self.assertEqual(next(iter(entitlements.load().values()))["decision"], "skip")

    def test_a_report_queued_as_the_article_ends_does_nothing_after_it(self):
        # Its capture is queued for the browser thread's next call; one that came after the article's end ran in the
        # next paper's first call, a report's action (an open PDF, the article's end with it) on that paper.
        d = PublisherBatchDownloader(config={}, profile=ELSEVIER_PROFILE, login_timeout_sec=300)
        result = DownloadResult(doi=DOI, status="failed", article_url=ARTICLE)
        handled = []

        def queued_for(seconds=5):
            deadline = time.time() + seconds
            while not watchdog._soon and time.time() < deadline:
                time.sleep(0.05)
            return bool(watchdog._soon)

        with patch.object(d.waits.user_requests, "_handle_report",
                          lambda folder, page, result, act=True: handled.append(folder.name)):
            stop = d.waits.user_requests.start_user_watch(FakePage(), result)
            self.addCleanup(stop.set)
            first = issues.report(DOI, "other", {})
            self.assertTrue(queued_for())
            watchdog._run_soon_calls()  # the browser thread's next call, while the article runs
            self.assertEqual(handled, [first.name])
            issues.report(DOI, "pdf_not_captured", {})
            self.assertTrue(queued_for())
            stop.set()  # the article ends first
            watchdog._run_soon_calls()  # the next paper's first call
        self.assertEqual(handled, [first.name])

    def test_a_report_left_by_an_article_that_ended_skipped_does_not_end_the_next(self):
        # "PDF 没抓到" pressed with the PDF open as the article ended skipped (no capture at its end): its handling,
        # queued, took that PDF as the next article's and ended the next one with it (UserProvidedPdf).
        d = PublisherBatchDownloader(config={}, profile=ELSEVIER_PROFILE, login_timeout_sec=300)
        d.waits.user_requests._open_pdf_for_record = lambda page, doi: (b"%PDF-1.7 body", "https://host/article.pdf")
        skipped = DownloadResult(doi=DOI, status="failed", article_url=ARTICLE)
        stop = d.waits.user_requests.start_user_watch(FakePage(), skipped)
        self.addCleanup(stop.set)
        issues.report(DOI, "pdf_not_captured", {})
        deadline = time.time() + 5
        while not watchdog._soon and time.time() < deadline:
            time.sleep(0.05)
        self.assertTrue(watchdog._soon)
        stop.set()  # ItemDownload.end(): the watch stopped, the interrupt cleared
        watchdog.clear_interrupt()
        following = DownloadResult(doi="10.1016/j.example.2026.000002", status="failed", article_url=ARTICLE)
        watch = d.waits.user_requests.start_user_watch(FakePage(), following)
        self.addCleanup(watch.set)
        watchdog._run_soon_calls()  # the next article's first browser call
        self.assertIsNone(watchdog.interrupted)
        self.assertEqual([e for e in skipped.events + following.events if e["state"] == "user_issue_report"], [])


if __name__ == "__main__":
    unittest.main()
