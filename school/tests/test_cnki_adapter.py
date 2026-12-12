"""CNKI (中国知网): its profile and adapter in the shared download engine."""
import unittest
from types import SimpleNamespace
from unittest.mock import MagicMock, patch

from paper_search_school.adapters import adapter_class
from paper_search_school.adapters import cnki
from paper_search_school.adapters.cnki import CnkiAdapter, fsso_login_url
from paper_search_school.engine.batch import PublisherBatchDownloader
from paper_search_school.engine.browser_session import BrowserSession
from paper_search_school.publishers.profiles import get_publisher_profile, infer_publisher_profile_from_url
from paper_search_school.publishers.site import site_profile
from paper_search_school.engine.webpage.kinds import PageKinds
from tests.support.components import stand_in_methods
from tests.thread_clock import SleepOnThisThread

ENTITY = "https://idp.example.edu.cn/idp/shibboleth"
ARTICLE = "https://kns.cnki.net/kcms2/article/abstract?v=abc&uniplatform=NZKPT"
SIGN_IN = "https://login.cnki.net/login/?platform=nxgp&returnUrl=https%3A%2F%2Fbar.cnki.net%2Fbar%2Fdownload%2Forder%3Fid%3Dx"


def downloader(**config):
    d = PublisherBatchDownloader({"school_name": "红木兰大学", **config}, profile=get_publisher_profile("cnki"))
    return d


def page_at(url, *, ip_login_shown=False):
    page = SimpleNamespace(url=url)
    control = MagicMock()
    control.count.return_value = 1 if ip_login_shown else 0
    control.is_visible.return_value = ip_login_shown
    page.locator = MagicMock(return_value=SimpleNamespace(first=control))
    return page


class ProfileTests(unittest.TestCase):
    def test_cnki_has_its_own_profile_and_adapter(self):
        profile = get_publisher_profile("知网")
        self.assertEqual(profile.name, "CNKI")
        self.assertIs(infer_publisher_profile_from_url(ARTICLE), profile)
        self.assertIs(infer_publisher_profile_from_url("https://oversea.cnki.net/kcms2/article/abstract?v=x"), profile)
        self.assertIs(adapter_class(profile.name), CnkiAdapter)
        # No longer among the sites the engine refuses (publishers/site.py).
        self.assertIsNotNone(site_profile("10.19378/x", ARTICLE))

    def test_pages_of_the_site(self):
        adapter = CnkiAdapter(downloader().adapter_context)
        self.assertTrue(adapter.is_success_article_url(ARTICLE))
        self.assertFalse(adapter.is_success_article_url("https://kns.cnki.net/kns8s/defaultresult/index"))
        self.assertTrue(adapter.is_article_pdf_url("https://bar.cnki.net/bar/download/order?id=x"))
        self.assertIsNone(adapter.is_article_pdf_url("https://o.oversea.cnki.net/barnew/download/order?id=x"))  # not used
        self.assertIsNone(adapter.is_article_pdf_url("https://piccache.cnki.net/guide.pdf"))
        self.assertTrue(adapter.is_institution_chooser("https://fsso.cnki.net/"))
        self.assertFalse(adapter.is_institution_chooser(fsso_login_url(ENTITY)))


class SignInTests(unittest.TestCase):
    def test_the_saved_schools_entity_id_opens_its_sign_in_through_fsso(self):
        self.assertEqual(fsso_login_url(ENTITY), "https://fsso.cnki.net/Shibboleth.sso/Login?entityID="
                         "https%3A%2F%2Fidp.example.edu.cn%2Fidp%2Fshibboleth")
        d = downloader(idp_entity_id=ENTITY)
        result = SimpleNamespace(events=[], article_url=ARTICLE)
        d.article.events.event = lambda r, state, detail="": r.events.append({"state": state, "detail": detail})
        page = page_at(SIGN_IN)
        with patch.object(cnki, "open_page") as opened:
            self.assertTrue(CnkiAdapter(d.adapter_context).own_institution_entry(page, result))
            opened.assert_called_once_with(page, fsso_login_url(ENTITY), timeout_ms=60_000)
            states = [e["state"] for e in result.events]
            # "IP 登录" not on the page: noted once, then the school's sign-in.
            self.assertEqual(states, ["cnki_ip_login", "login_page_opened", "institution_selected"])
            # Once per article.
            self.assertFalse(CnkiAdapter(d.adapter_context).own_institution_entry(page, result))
            opened.assert_called_once()

    def test_without_a_saved_school_cnkis_school_list_is_the_users(self):
        d = downloader()
        result = SimpleNamespace(events=[{"state": "cnki_ip_login", "detail": ""}], article_url=ARTICLE)
        d.article.events.event = lambda r, state, detail="": r.events.append({"state": state, "detail": detail})
        with patch.object(cnki, "open_page") as opened:
            self.assertTrue(CnkiAdapter(d.adapter_context).own_institution_entry(page_at(SIGN_IN), result))
        self.assertEqual(opened.call_args.args[1], "https://fsso.cnki.net/")
        self.assertNotIn("institution_selected", [e["state"] for e in result.events])

    def test_other_sites_are_the_engines(self):
        d = downloader(idp_entity_id=ENTITY)
        result = SimpleNamespace(events=[], article_url=ARTICLE)
        self.assertIsNone(CnkiAdapter(d.adapter_context).own_institution_entry(page_at("https://idp.example.edu.cn/login"), result))
        self.assertIsNone(CnkiAdapter(d.adapter_context).own_institution_entry(page_at("https://fsso.cnki.net/"), result))


EXPORT = {"code": 1, "msg": "返回成功", "data": [
    {"key": "GB/T 7714-2025 格式引文", "mode": "GBTREFER", "value": [
        "[1]王某,李某,等.一种检索测试[J].某某杂志,2026,37(11):2223-2233.DOI:10.19378/j.issn.1003-9783.2026.11.017.<br>"]},
    {"key": "知网研学（原E-Study）", "mode": "ELEARNING", "value": [
        "DataType: 1<br>Title-题名: 一种检索测试<br>Author-作者:王某;李某;<br>Source-刊名: 某某杂志<br>Year-年: 2026<br>"
        "PubTime-出版时间: 2026-11-20<br>Keyword-关键词: 甲;乙<br>Summary-摘要: 目的 测试 60 g·L<sup>-1</sup>。<br>Period-期: 11<br>"
        "Roll-卷: 37<br>Page-页码: 2223-2233<br>Link-链接: https://link.cnki.net/doi/10.19378/j.issn.1003-9783.2026.11.017<br><br>"]},
    {"key": "EndNote", "mode": "ENDNOTE", "value": ["%0 Journal Article<br>%T 一种检索测试<br>%@ 1003-9783<br>"]}]}


class PagesTests(unittest.TestCase):
    def test_an_export_answer_is_the_articles_record(self):
        import json
        from paper_search_school.adapters.cnki import pages

        record = pages.parse_export(json.dumps(EXPORT, ensure_ascii=False))
        self.assertEqual(record["title"], "一种检索测试")
        self.assertEqual(record["authors"], ["王某", "李某"])
        self.assertEqual(record["keywords"], ["甲", "乙"])
        self.assertEqual((record["journal"], record["year"], record["volume"], record["issue"], record["pages"]),
                         ("某某杂志", "2026", "37", "11", "2223-2233"))
        self.assertEqual(record["doi"], "10.19378/j.issn.1003-9783.2026.11.017")
        self.assertEqual(record["issn"], "1003-9783")
        self.assertEqual(record["abstract"], "目的 测试 60 g·L-1。")
        self.assertTrue(record["reference"].startswith("王某,李某,等.一种检索测试[J]"))
        self.assertEqual(pages.parse_export('{"code": 0, "msg": "x"}'), {})
        self.assertEqual(pages.parse_export("<html>"), {})

    def test_ids_titles_sites_and_rows(self):
        from paper_search_school.adapters.cnki import pages
        from paper_search_school.cnki import is_cnki_id

        export_id = "Pe2nFq1PBOM11SpCErZ-LwM1UHjV0uMR_icN4IXwgic5GVUwpRTwGN-Nl8iafvJyZq3L8pUaCKS0eVdY57IACInDa1x0Roidi_RcpyaNH-4!"
        self.assertEqual(pages.export_id_of(pages.cnki_id(export_id)), export_id)
        self.assertTrue(is_cnki_id("cnki:" + export_id))
        for other in ("10.19378/x", "cnki:", "cnki:short", "cnki:" + export_id + " x", "CNKI:" + export_id):
            self.assertFalse(is_cnki_id(other), other)
        # Some titles carry invisible characters.
        self.assertEqual(pages.clean("Ana\u2064lys\u200bis  on\ufeff x"), "Analysis on x")
        self.assertEqual(pages.title_key("基于“异病同治”理论的 研究："), pages.title_key("基于异病同治理论的研究"))
        self.assertEqual(pages.site_of("https://oversea.cnki.net/kns8s/x"), "oversea")
        self.assertEqual(pages.site_of("https://kns.cnki.net/kcms2/x"), "cn")
        self.assertEqual(pages.site_of("https://example.org/"), "")
        # A title's Chinese runs: "IL-6…" searched "IL" and not the rest; "PARP 1…TGF β1/Smad…" found nothing (2026-12-06).
        self.assertEqual(pages.title_words("IL-6通过线粒体活性氧介导（ROS）软骨细胞衰老+进展"),
                         "通过线粒体活性氧介导 软骨细胞衰老 进展")
        self.assertEqual(pages.title_words("PARP-1介导原发性膝骨关节炎中软骨细胞TGF-β1/Smad通路失衡的机制探究"),
                         "介导原发性膝骨关节炎中软骨细胞 通路失衡的机制探究")
        self.assertEqual(pages.title_words("Knee osteoarthritis (OA)-related pain"), "Knee osteoarthritis OA related pain")
        self.assertEqual(len(pages.title_words("题" * 300)), 100)
        self.assertEqual(pages.total_of("共找到 1,387 条结果"), 1387)
        self.assertEqual(pages.total_of("Total: 319 articles"), 319)
        row = pages.row_record({"exportId": export_id, "title": "题\u200b名", "authors": "王某; 李某;",
                                "source": "某某杂志", "date": "2026-11-20", "cited": "", "downloads": "143"})
        self.assertEqual(row, {"id": "cnki:" + export_id, "title": "题名", "authors": ["王某", "李某"],
                               "source": "某某杂志", "date": "2026-11-20", "downloads": "143"})

    def test_cnkis_own_ids_go_to_its_profile_and_driver(self):
        from paper_search_school.adapters.base import PublisherAdapter, publisher_naming
        from paper_search_school.cnki import CnkiDownloader

        self.assertEqual(publisher_naming("cnki:Pe2nFq1PBOM11SpCErZ-LwM1UHjV0uMR_icN4IXwgic5GVUwpRTwGN"), "cnki")
        self.assertEqual(publisher_naming("10.19378/j.issn.1003-9783.2026.11.017"), "")
        self.assertIs(CnkiAdapter.downloader_class(), CnkiDownloader)
        self.assertIsNone(PublisherAdapter.downloader_class())

    def test_a_cnki_article_needs_its_title_or_doi(self):
        from paper_search_school.orchestrator import download_institutional

        export_id = "Pe2nFq1PBOM11SpCErZ-LwM1UHjV0uMR_icN4IXwgic5GVUwpRTwGN"
        with patch("paper_search_school.orchestrator._download_impl", return_value={"success": True}) as run:
            refused = download_institutional("cnki:" + export_id)
            self.assertEqual((refused["success"], refused["action"]), (False, "give_title"))
            run.assert_not_called()
            download_institutional("cnki:" + export_id, title="一种检索测试")
            self.assertNotIn("cnki_doi", run.call_args.kwargs)
            download_institutional("cnki:" + export_id, article_doi="https://doi.org/10.19378/X.1")
            self.assertEqual(run.call_args.kwargs["cnki_doi"], "10.19378/X.1")
            self.assertEqual(run.call_args.args[0], "cnki:" + export_id)


class OverseasSiteTests(unittest.TestCase):
    def test_cnkis_overseas_site_stops_the_search_and_the_download(self):
        """A network CNKI sends to oversea.cnki.net (a proxy's global mode): its schools do not sign in there
        (2026-12-06), so nothing is tried; the reason says to turn the global mode off."""
        from paper_search_school import cnki
        from paper_search_school.engine.batch import DownloadResult

        d = cnki.CnkiDownloader({})
        page = SimpleNamespace(url="https://oversea.cnki.net/index/")
        self.addCleanup(setattr, cnki, "_site", cnki._site)
        cnki._site = "oversea"
        result = DownloadResult(doi="cnki:x", status="failed")
        with patch.object(cnki, "open_page") as opened:
            self.assertIsNone(d.search(page, result, "骨关节炎"))
            opened.assert_not_called()
        self.assertEqual(result.reason, cnki.OVERSEAS)
        self.assertEqual(result.events[-1]["state"], cnki.OVERSEAS)
        export_id = "Pe2nFq1PBOM11SpCErZ-LwM1UHjV0uMR_icN4IXwgic5GVUwpRTwGN-Nl8iafvJyZq3L8pUaCKS0eVdY57IACInDa1x0Roidi_RcpyaNH-4!"
        result = DownloadResult(doi="cnki:" + export_id, status="failed")
        self.assertFalse(d._ensure_login(page, result))
        self.assertEqual(result.reason, cnki.OVERSEAS)
        cnki._site = "cn"
        self.assertTrue(d._in_china(page, DownloadResult(doi="cnki:x", status="failed")))


class BrowserMissingTests(unittest.TestCase):
    def test_without_chrome_or_edge_the_search_says_so_before_any_browser(self):
        from paper_search_school import cnki as search

        with patch("paper_search_school.browser.backend.find_chrome", return_value=None), \
                patch.object(BrowserSession, "launch_context") as launched:
            answer = search.search("骨关节炎", config={"output_dir": "/tmp"})
        launched.assert_not_called()
        self.assertEqual((answer["success"], answer["reason"]), (False, "browser_missing"))


class FailureKindTests(unittest.TestCase):
    def test_its_own_ends_reach_the_front_end_by_name(self):
        """cnki.py's states, not download_failed ("原因不明"): the front end names its failure by error_type."""
        from paper_search_school import cnki as downloader_module
        from paper_search_school.adapters.base import adapter_class_for
        from paper_search_school.engine import bridge

        kinds = {**bridge._FAILURE_KINDS, **adapter_class_for(get_publisher_profile("cnki")).failure_kinds}
        for code in (downloader_module.OVERSEAS, downloader_module.NOT_FOUND, downloader_module.VERIFICATION_REPEATED):
            result = SimpleNamespace(state=code, reason=code)
            self.assertEqual(kinds[bridge._failure_reason_code(result, kinds)][0], code)
        self.assertNotIn("cnki_overseas_site", bridge._FAILURE_KINDS)  # the engine names no publisher


class FieldTests(unittest.TestCase):
    def test_the_field_is_set_as_its_list_sets_it_and_a_miss_is_recorded(self):
        from paper_search_school import cnki
        from paper_search_school.adapters.cnki import pages
        from paper_search_school.engine.batch import DownloadResult

        d = cnki.CnkiDownloader({})
        for shown, missed in (("作者", False), ("主题", True), ("", True)):
            result = DownloadResult(doi="cnki-search", status="failed")
            page = SimpleNamespace(evaluate=MagicMock(return_value=shown))
            d._choose_field(page, result, "AU")
            page.evaluate.assert_called_once_with(pages.FIELD_SET_JS, "AU")
            self.assertEqual(any(e["state"] == "cnki_field_not_chosen" for e in result.events), missed)


class CajOnlyTests(unittest.TestCase):
    def test_an_article_offered_as_caj_only_ends_without_the_schools_login(self):
        """CAJ下载 and no PDF下载 (user, 2026-12-06): cnki_caj_only, one of the adapter's failure kinds, which the
        engine ends the article on instead of going to the school's login."""
        from paper_search_school.adapters import cnki as adapter_module
        from paper_search_school.engine.batch import DownloadResult

        def control(text):
            c = MagicMock()
            c.is_visible.return_value = True
            c.inner_text.return_value = text
            return c

        d = downloader()
        d.article.events.event = lambda r, state, detail="": r.events.append({"state": state, "detail": detail})
        for texts, ended in ((["CAJ下载", "章节下载"], True), (["章节下载"], False)):
            result = DownloadResult(doi="cnki:x", status="failed")
            page = SimpleNamespace(url=ARTICLE, locator=MagicMock(return_value=SimpleNamespace(
                all=lambda texts=texts: [control(t) for t in texts])))
            self.assertFalse(CnkiAdapter(d.adapter_context).open_pdf_entry(page, result))
            self.assertEqual(result.reason == adapter_module.CAJ_ONLY, ended)
        self.assertIn(adapter_module.CAJ_ONLY, CnkiAdapter.failure_kinds)


class KindTests(unittest.TestCase):
    def test_a_kind_without_its_tab_ends_the_search(self):
        from paper_search_school import cnki
        from paper_search_school.adapters.cnki import pages
        from paper_search_school.engine.batch import DownloadResult

        self.assertEqual(set(pages.KINDS), {"journal", "thesis", "conference", "newspaper"})
        d = cnki.CnkiDownloader({})
        result = DownloadResult(doi="cnki-search", status="failed")
        page = page_at("https://kns.cnki.net/kns8s/defaultresult/index")  # count() 0: no such tab
        self.assertFalse(d._keep_to_kind(page, result, "thesis"))
        page.locator.assert_any_call(pages.KIND_TAB.format(resource="DISSERTATION"))
        self.assertEqual(result.reason, cnki.KIND_MISSING)


class HourlyLimitTests(unittest.TestCase):
    def test_cnki_never_more_than_50_an_hour_whatever_the_setting(self):
        from paper_search_school.engine import rate_limit

        for setting, cnki, other in ((100, 50, 100), (1000, 50, 1000), (30, 30, 30), (0, 50, 0)):
            config = {"publisher_hourly_limit": setting}
            self.assertEqual(rate_limit.limit_for("CNKI", config), cnki, setting)
            self.assertEqual(rate_limit.limit_for("Elsevier", config), other, setting)
        self.assertEqual(rate_limit.limit_for("CNKI", {}), 50)

    def test_the_hourly_wait_tool_says_cnkis_limit(self):
        import json
        import tempfile
        from paper_search_school.engine import rate_limit
        from paper_search_school.entrypoints import server

        with tempfile.TemporaryDirectory() as data, \
                patch.object(server, "load_config", return_value={"publisher_hourly_limit": 200}), \
                patch.object(rate_limit, "ledger_path", return_value=__import__("pathlib").Path(data) / "rate.json"):
            self.assertEqual(json.loads(server.school_hourly_wait("CNKI"))["limit"], 50)
            self.assertEqual(json.loads(server.school_hourly_wait("Elsevier"))["limit"], 200)


class VerificationTests(unittest.TestCase):
    def test_cnkis_verification_page_is_one(self):
        from paper_search_school.browser.challenge import detection, kinds

        url = "https://kns.cnki.net/verify/home?captchaType=clickWord&ident=x&returnUrl=y"
        self.assertTrue(detection.is_challenge_path(url))
        self.assertTrue(detection.is_challenge_path("https://oversea.cnki.net/verify/home?captchaType=blockPuzzle"))
        self.assertFalse(detection.is_challenge_path("https://example.org/verify/home"))
        self.assertFalse(detection.is_challenge_path(ARTICLE))
        self.assertEqual(kinds.classify({"url": url, "title": "安全验证"}), "aj_captcha")
        self.assertEqual(kinds.classify({"url": ARTICLE, "title": "x", "aj_captcha": True}), "aj_captcha")
        self.assertIn("aj_captcha", kinds.LABELS)

    def test_a_second_verification_within_ten_minutes_ends_the_run(self):
        from paper_search_school import cnki
        from paper_search_school.engine.batch import DownloadResult
        from paper_search_school.engine.waits.verification import VerificationWaits

        d = cnki.CnkiDownloader({})
        d.webpage.access.snapshot = lambda *a, **k: None
        result = DownloadResult(doi="cnki:x", status="failed")
        page = SimpleNamespace(url="https://kns.cnki.net/verify/home?captchaType=blockPuzzle")
        self.addCleanup(cnki._verifications.clear)
        cnki._verifications.clear()
        with patch.object(PageKinds, "is_challenge_page", return_value=True), \
                patch.object(VerificationWaits, "wait_for_challenge", return_value=True) as shared:
            self.assertTrue(d.waits.verification.wait_for_challenge(page, result))
            # The same article's again (its PDF step after the school's login): counted once an article.
            self.assertTrue(d.waits.verification.wait_for_challenge(page, result))
            following = DownloadResult(doi="cnki:y", status="failed")
            self.assertFalse(d.waits.verification.wait_for_challenge(page, following))
        self.assertEqual(shared.call_count, 2)
        self.assertEqual(following.reason, cnki.VERIFICATION_REPEATED)


class ArticleGapTests(unittest.TestCase):
    def test_cnkis_articles_are_10_to_20_seconds_apart(self):
        import tempfile
        from pathlib import Path
        from paper_search_school.engine import rate_limit

        self.assertEqual(adapter_class("CNKI").article_gap_sec, (10.0, 20.0))
        self.assertIsNone(adapter_class("Elsevier").article_gap_sec)
        with tempfile.TemporaryDirectory() as data, \
                patch.object(rate_limit, "gap_path", return_value=Path(data) / "gap.json"):
            gap = adapter_class("CNKI").article_gap_sec
            self.assertEqual(rate_limit.gap_wait("CNKI", gap, now=1000), 0)  # none before
            rate_limit.note_end("CNKI", gap, now=1000)
            self.assertTrue(10 <= rate_limit.gap_wait("CNKI", gap, now=1000) <= 20)
            self.assertTrue(5 <= rate_limit.gap_wait("CNKI", gap, now=1005) <= 15)
            self.assertEqual(rate_limit.gap_wait("CNKI", gap, now=1021), 0)
            self.assertEqual(rate_limit.gap_wait("Elsevier", None, now=1000), 0)  # no gap of its own

    def test_the_download_waits_its_gap_and_notes_its_end(self):
        import tempfile
        from pathlib import Path
        from paper_search_school.engine import rate_limit
        from paper_search_school.engine import bridge

        import threading

        # time.sleep is the process's: the backend's batch thread sleeps between its idle passes all through the test
        # run, so only this thread's waits count (a full run counted one more, 2026-12-08).
        here, waits = threading.get_ident(), []

        def sleep(seconds):
            if threading.get_ident() == here:
                waits.append(seconds)

        with tempfile.TemporaryDirectory() as data, \
                patch.object(rate_limit, "gap_path", return_value=Path(data) / "gap.json"), \
                patch.object(rate_limit, "ledger_path", return_value=Path(data) / "rate.json"), \
                patch.object(bridge, "_try_browser_batch_download", side_effect=[{"success": True}, RuntimeError("x")]), \
                patch.object(bridge.time, "sleep", new=SleepOnThisThread(side_effect=sleep)):
            self.assertEqual(bridge._try_publisher_identifier("cnki:" + "a" * 20, Path(data) / "a.pdf", {}, "cnki"),
                             {"success": True})
            self.assertEqual(waits, [])
            with self.assertRaises(RuntimeError):  # the end noted all the same
                bridge._try_publisher_identifier("cnki:" + "b" * 20, Path(data) / "b.pdf", {}, "cnki")
            self.assertEqual(len(waits), 1)
            self.assertTrue(9 <= waits[0] <= 20)
            self.assertTrue(rate_limit.gap_wait("CNKI", (10.0, 20.0)) > 0)


class ConferenceTests(unittest.TestCase):
    def test_a_conference_papers_meeting_is_its_source(self):
        import json
        from paper_search_school.adapters.cnki import pages

        elearning = ("DataType: 3<br>Title-题名: 从健脾调肝角度论治中老年膝骨关节炎的临床研究<br>Author-作者:赵龙;倪新丽;<br>"
                     "Source-来源: 2019楚天骨科高峰论坛论文集<br>Year-年: 2019<br>PubTime-出版时间: 2019-09-10<br>"
                     "SrcDatabase-来源库: 中国会议<br>City-会议地点: 中国湖北武汉<br>"
                     "Meeting-会议名称: 2019楚天骨科高峰论坛暨第二十六届中国中西医结合骨伤科学术年会<br>"
                     "Organ-作者机构: 山东省泰安市中医二院骨科;<br>Link-链接: https://link.cnki.net/doi/10.26914/c.cnkihy.2019.019067<br>")
        record = pages.parse_export(json.dumps({"code": 1, "data": [{"mode": "ELEARNING", "value": [elearning]}]},
                                               ensure_ascii=False))
        self.assertEqual(record["journal"], "2019楚天骨科高峰论坛暨第二十六届中国中西医结合骨伤科学术年会")
        self.assertEqual(record["year"], "2019")
        self.assertEqual(record["database"], "中国会议")
        self.assertIn("山东省泰安市中医二院骨科", record["affiliations"])
        self.assertEqual(record["doi"], "10.26914/c.cnkihy.2019.019067")
        self.assertIn("td.hy-name", pages.ROWS_JS)



class CombinedSearchTests(unittest.TestCase):
    def test_conditions_make_cnkis_expert_expression(self):
        from paper_search_school.adapters.cnki import pages

        self.assertEqual(pages.expert_expression([{"field": "SU", "values": ["膝骨关节炎"]},
                                                  {"field": "ly", "values": "红木兰大学"}]),
                         "SU='膝骨关节炎' AND LY='红木兰大学'")
        # Any one of several values; NOT; brackets where the op changes (CNKI's three are of one rank).
        self.assertEqual(pages.expert_expression([{"field": "SU", "values": ["膝骨关节炎", "膝关节骨性关节炎"]},
                                                  {"field": "AU", "values": ["张三"], "op": "and"},
                                                  {"field": "TI", "values": ["综述"], "op": "NOT"},
                                                  {"field": "LY", "values": ["中华骨科杂志"], "op": "OR"}]),
                         "(((SU='膝骨关节炎' OR SU='膝关节骨性关节炎') AND AU='张三') NOT TI='综述') OR LY='中华骨科杂志'")
        self.assertEqual(pages.expert_expression([{"field": "TI", "values": ["IL-6's 作用"]}]), "TI='IL-6 s 作用'")
        for bad in ([], [{"field": "XX", "values": ["a"]}], [{"field": "SU", "values": []}],
                    [{"field": "TI", "values": ["综述"], "op": "NOT"}], [{"field": "SU", "values": ["a"], "op": "XOR"}],
                    [{"field": "SU", "values": ["a"]}] * 11, "SU='a'"):
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                pages.expert_expression(bad)

    def test_what_a_combined_search_cannot_take_ends_it_before_the_browser(self):
        from paper_search_school import cnki

        with patch.object(BrowserSession, "launch_context") as launched:
            for options in ({"conditions": [{"field": "TI", "values": ["综述"], "op": "NOT"}]},
                            {"conditions": [{"field": "SU", "values": ["x"]}], "year_from": 2024, "year_to": 2020},
                            {"conditions": [{"field": "SU", "values": ["x"]}], "degree": "master", "kind": "journal"},
                            {"conditions": [{"field": "SU", "values": ["x"]}], "degree": "phd"}):
                with self.subTest(options=options):
                    self.assertEqual(cnki.search("", **options)["reason"], cnki.BAD_CONDITIONS)
            self.assertEqual(cnki.search("")["reason"], "empty_query")
        launched.assert_not_called()

    def test_the_expert_page_takes_the_expression_and_the_years(self):
        from paper_search_school import cnki
        from paper_search_school.adapters.cnki import pages
        from paper_search_school.engine.batch import DownloadResult

        d = cnki.CnkiDownloader({})
        stand_in_methods(d, _passed_verification=lambda page, result: True)
        d.webpage.controls.click_control = MagicMock()
        self.enterContext(patch.object(d.webpage.kinds, "is_challenge_page", return_value=False))  # no verification here
        page = MagicMock(url=pages.EXPERT_PAGE)
        page.evaluate.return_value = True
        result = DownloadResult(doi="cnki-search", status="failed")
        with patch.object(cnki, "open_page") as opened, patch.object(cnki, "settle"):
            self.assertTrue(d._search_on_expert_page(page, result, "SU='膝骨关节炎'", (2022, 2024)))
        opened.assert_called_once_with(page, pages.EXPERT_PAGE, timeout_ms=60_000)
        page.locator.assert_any_call(pages.EXPERT_INPUT)
        page.locator.return_value.first.fill.assert_called_once_with("SU='膝骨关节炎'")
        page.evaluate.assert_any_call(pages.DATE_SET_JS, ["#datebox0", "2022-01-01"])
        page.evaluate.assert_any_call(pages.DATE_SET_JS, ["#datebox1", "2024-12-31"])
        # Years asked for and no year boxes: ended, never searched without them.
        page.evaluate.return_value = False
        d.webpage.controls.click_control.reset_mock()
        with patch.object(cnki, "open_page"), patch.object(cnki, "settle"):
            self.assertFalse(d._search_on_expert_page(page, result, "SU='膝骨关节炎'", (2022, 0)))
        self.assertEqual(result.reason, cnki.DATE_BOXES_MISSING)
        d.webpage.controls.click_control.assert_not_called()

    def test_the_search_tool_declares_the_combined_search(self):
        import asyncio
        from paper_search_school.entrypoints import server

        tools = asyncio.run(server.tool_server.list_tools())
        properties = next(t for t in tools if t.name == "school_cnki_search").input_schema["properties"]
        self.assertTrue({"query", "conditions", "year_from", "year_to", "degree"} <= set(properties))


if __name__ == "__main__":
    unittest.main()
