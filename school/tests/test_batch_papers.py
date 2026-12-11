"""The lists behind the window's 成功, 失败 and 剩余: each paper of a batch as the
caller sends it (papers.json), grouped for the window, and its PDF shown in its
folder (user, 2026-11-10), wherever the batch put it (2026-11-11)."""
import json
import os
import tempfile
import unittest
from contextlib import contextmanager
from pathlib import Path
from unittest.mock import MagicMock, patch

from paper_search_school.ui import progress_capsule as capsule
from paper_search_school.ui import progress_reporter as pr
from paper_search_school.ui import progress_view as pv
from paper_search_school.entrypoints import server


def paper(index, state, **fields):
    return {"index": index, "doi": f"10.1000/{index}", "title": f"Paper {index}", "journal": "Nature",
            "state": state, **fields}


class SyncPapersTests(unittest.TestCase):
    def setUp(self):
        pr.papers_path().unlink(missing_ok=True)

    def listed(self):
        return json.loads(pr.papers_path().read_text(encoding="utf-8"))

    def test_every_paper_once_then_the_changed_ones(self):
        self.assertTrue(pr.sync_papers("b1", "/papers", [paper(1, "open"), paper(2, "open"), paper(3, "open")]))
        self.assertTrue(pr.sync_papers("b1", "", [paper(2, "school")]))
        self.assertTrue(pr.sync_papers("b1", "", [paper(1, "ok", via="开放下载", detail="出版社 API",
                                                            path="/papers/1/Paper 1.pdf")]))
        listed = self.listed()
        self.assertEqual((listed["batch_id"], listed["folder"]), ("b1", "/papers"))
        self.assertEqual({k: p["state"] for k, p in listed["papers"].items()}, {"1": "ok", "2": "school", "3": "open"})
        self.assertEqual(listed["papers"]["1"]["path"], "/papers/1/Paper 1.pdf")

    def test_a_saved_paper_missing_supplementary_files_says_why(self):
        pr.sync_papers("b1", "/papers", [paper(1, "ok", via="机构下载")])
        pr.sync_papers("b1", "/papers", [paper(1, "ok", via="机构下载", supplement_cls="no_access",
                                               supplement_reason="附录<b>要</b>单独订阅")])
        pr.sync_papers("b1", "/papers", [paper(2, "ok", supplement_cls="bogus", supplement_reason="附录没下载成功")])
        listed = self.listed()["papers"]
        self.assertEqual((listed["1"]["supplement_cls"], listed["1"]["supplement_reason"]), ("no_access", "附录要单独订阅"))
        self.assertEqual(listed["2"]["supplement_cls"], "unexplained")
        pr.sync_papers("b1", "/papers", [paper(3, "failed", cls="no_access", reason="本校没有订阅",
                                               supplement_cls="no_access", supplement_reason="x")])
        self.assertNotIn("supplement_reason", self.listed()["papers"]["3"])

    def test_the_files_a_paper_got_and_a_stop_are_kept(self):
        self.assertTrue(pr.sync_papers("b1", "/papers", [paper(1, "ok", supplements_saved=0, path="/papers/1.pdf"),
                                                         paper(2, "stopped"), paper(3, "ok", supplements_saved=True)]))
        papers = self.listed()["papers"]
        self.assertEqual((papers["1"]["supplements_saved"], papers["1"]["path"], papers["2"]["state"]), (0, "/papers/1.pdf", "stopped"))
        self.assertNotIn("supplements_saved", papers["3"])

    def test_a_page_from_a_site_not_yet_supported_is_kept_with_its_note(self):
        # ard.eular.org before its rules (user, 2026-11-16).
        pr.sync_papers("b1", "/papers", [
            paper(1, "ok", markdown_cls="unsupported", markdown_reason="图或表没取到", markdown_host="ard.eular.org",
                  markdown_saved=False, markdown_note="ard.eular.org · 不完整：参考文献少 1 条",
                  markdown_report="/runs/r/records/10.1000_1_markdown-report.json"),
            paper(2, "ok", markdown_host="ard.eular.org", markdown_saved=True),
            # An older PaperSearch's wording (2026-12-11 merged): said as now.
            paper(3, "failed", cls="unsupported", reason="网站暂不支持转换", markdown_host="ard.eular.org",
                  markdown_skipped=True, markdown_report="relative_markdown-report.json"),
            paper(4, "ok", markdown_host="not a host", markdown_report="/etc/passwd"),
            paper(5, "ok", markdown_host="www.jacc.org", markdown_saved=True, markdown_rules="<b>Atypon</b>"),
            paper(6, "ok", markdown_doubt_reason="参考文献可能不全", markdown_doubt_note="可能缺：<i>参考文献少 2 条</i>"),
        ])
        papers = self.listed()["papers"]
        self.assertEqual({k: v for k, v in papers["1"].items() if k.startswith("markdown")}, {
            "markdown_cls": "unsupported", "markdown_reason": "图或表没取到", "markdown_host": "ard.eular.org",
            "markdown_saved": False, "markdown_note": "ard.eular.org · 不完整：参考文献少 1 条",
            "markdown_report": "/runs/r/records/10.1000_1_markdown-report.json"})
        self.assertEqual((papers["2"]["markdown_saved"], "markdown_reason" in papers["2"]), (True, False))
        self.assertEqual((papers["3"]["markdown_skipped"], "markdown_report" in papers["3"], papers["3"]["reason"]), (True, False, "网站暂未适配"))
        self.assertFalse([k for k in papers["4"] if k.startswith("markdown")])
        self.assertEqual(papers["5"]["markdown_rules"], "Atypon")
        self.assertEqual((papers["6"]["markdown_doubt_reason"], papers["6"]["markdown_doubt_note"]), ("参考文献可能不全", "可能缺：参考文献少 2 条"))

    def test_a_late_report_never_takes_a_paper_back(self):
        pr.sync_papers("b1", "/papers", [paper(1, "failed", cls="no_access", reason="本校没有订阅")])
        pr.sync_papers("b1", "/papers", [paper(1, "school"), paper(2, "school")])
        pr.sync_papers("b1", "/papers", [paper(2, "open")])
        listed = self.listed()["papers"]
        self.assertEqual((listed["1"]["state"], listed["1"]["reason"]), ("failed", "本校没有订阅"))
        self.assertEqual(listed["2"]["state"], "school")

    def test_another_batch_starts_a_new_list(self):
        pr.sync_papers("b1", "/one", [paper(1, "ok"), paper(2, "ok")])
        pr.sync_papers("b2", "/two", [paper(1, "open")])
        listed = self.listed()
        self.assertEqual((listed["batch_id"], listed["folder"], list(listed["papers"])), ("b2", "/two", ["1"]))

    def test_what_is_kept_is_checked_and_bounded(self):
        pr.sync_papers("b1", "relative/folder", [
            paper(1, "failed", cls="bogus", reason="<i>x</i> &amp; y", title="T" * 900),
            paper(2, "ok", path="relative.pdf"), paper(0, "ok"), paper(True, "ok"), paper(3, "done"), "junk",
            {**paper(4, "school"), "extra": "dropped", "path": "/not/kept.pdf"}])
        listed = self.listed()
        self.assertEqual(listed["folder"], "")
        self.assertEqual(sorted(listed["papers"]), ["1", "2", "4"])
        failed = listed["papers"]["1"]
        self.assertEqual((failed["cls"], failed["reason"], len(failed["title"])), ("unexplained", "x & y", 300))
        self.assertNotIn("path", listed["papers"]["2"])
        self.assertEqual(set(listed["papers"]["4"]), {"index", "state", "doi", "title", "journal"})
        for bad in (("", "/f", []), ("b" * 129, "/f", []), ("b1", "/f", "papers"), (None, "/f", [])):
            self.assertFalse(pr.sync_papers(*bad))

    def test_the_server_tool_merges_without_touching_the_progress(self):
        pr.progress_path().unlink(missing_ok=True)
        self.assertEqual(json.loads(server.school_batch_papers("b9", "/papers", [paper(1, "open")])), {"updated": True})
        self.assertEqual(pr.read_papers()["papers"]["1"]["state"], "open")
        self.assertFalse(pr.progress_path().exists())


class PaperListsTests(unittest.TestCase):
    state = {"batch_id": "b1", "status": "running", "current": "10.1000/5"}

    def lists(self, *papers, state=None):
        return pv.paper_lists({"batch_id": "b1", "folder": "/papers",
                               "papers": {str(p["index"]): p for p in papers}}, state or self.state)

    def test_the_papers_held_for_a_later_try_are_behind_retry_not_failed_or_left(self):
        # 重试 (user, 2026-11-24): by why, each paper opening its article page; 失败 and 剩余 without them.
        state = {**self.state, "later": {"no_access": 1, "unexplained": 1, "blocked": 1, "blocked_at": 1_800_000_000, "login": 0,
                                         "papers": {"no_access": ["10.1000/2"], "unexplained": ["10.1000/3"], "blocked": ["10.1000/4"]}}}
        lists = self.lists(paper(1, "failed", cls="no_access", reason="本校没有订阅"), paper(2, "school"),
                           paper(3, "failed", cls="unexplained", reason="没取到 PDF"), paper(4, "school"), paper(5, "school"),
                           paper(6, "school"), state=state)
        retry = lists["retry"]
        import time
        at = time.strftime("%H:%M", time.localtime(1_800_000_000))
        self.assertEqual([(g["label"], g["count"], g["open"]) for g in retry["groups"]],
                         [("换学校再试 · 没权限", 1, True), ("最后再试一次 · 原因不明", 1, False), (at + " 再试 · 被网站拦截", 1, False)])
        self.assertEqual((retry["count"], retry["groups"][0]["papers"][0]["doi"]), (3, "10.1000/2"))
        self.assertEqual(lists["failed"]["count"], 1)
        self.assertEqual(sorted(p["index"] for g in lists["left"]["groups"] for p in g["papers"]), [5, 6])
        # A finished batch holds none.
        self.assertEqual(self.lists(paper(2, "school"), state={**state, "status": "done"})["retry"]["count"], 0)
        # Neither 失败后自动重试 nor 没权限时换下一所学校 on (the card without 重试, user 2026-11-24): each where its state puts it.
        off = pv.paper_lists({"batch_id": "b1", "folder": "/papers", "papers": {"2": paper(2, "school"), "5": paper(5, "school")}},
                             state, holds=False)
        self.assertEqual(off["retry"]["count"], 0)
        self.assertEqual(sorted(p["index"] for g in off["left"]["groups"] for p in g["papers"]), [2, 5])

    def test_saved_papers_by_the_way_they_came(self):
        lists = self.lists(paper(1, "ok", via="开放下载"), paper(2, "ok", via="开放下载", detail="出版社 API"),
                           paper(3, "ok", via="机构下载"), paper(4, "ok", via="开放下载", journal=""),
                           paper(6, "ok", via="开放下载", detail="出版社 API"))
        ok = lists["ok"]
        self.assertEqual(ok["count"], 5)
        self.assertEqual([(g["label"], g["count"], g["open"]) for g in ok["groups"]],
                         [("开放下载（出版社 API 2）", 4, True), ("机构下载", 1, False)])
        self.assertEqual([(p["index"], p["where"]) for p in ok["groups"][0]["papers"]],
                         [(1, "Nature · 开放获取"), (2, "Nature · 出版社 API"), (4, "开放获取"), (6, "Nature · 出版社 API")])
        self.assertEqual(ok["groups"][1]["papers"][0]["where"], "Nature")

    def test_a_paper_another_saved_school_got_names_it(self):
        # 没权限时换下一所学校 (user, 2026-11-21): the group says how many each school got, the row which one.
        lists = self.lists(paper(1, "ok", via="机构下载"), paper(2, "ok", via="机构下载", detail="乙大学"),
                           paper(3, "ok", via="机构下载", detail="乙大学"))
        group = lists["ok"]["groups"][0]
        self.assertEqual((group["label"], group["count"]), ("机构下载（乙大学 2）", 3))
        self.assertEqual([p["where"] for p in group["papers"]], ["Nature", "Nature · 乙大学", "Nature · 乙大学"])

    def test_failed_papers_by_reason_like_the_finished_card(self):
        lists = self.lists(paper(1, "failed", cls="no_access", reason="本校没有订阅"),
                           paper(2, "failed", cls="user_side", reason="等学校登录到时限"),
                           paper(3, "failed", cls="no_access", reason="本校没有订阅", doi="not a doi"))
        failed = lists["failed"]
        self.assertEqual(failed["count"], 3)
        self.assertEqual([(g["cls"], g["label"], g["count"], g["open"]) for g in failed["groups"]],
                         [("no_access", "本校没有订阅", 2, True), ("user_side", "等学校登录到时限", 1, False)])
        self.assertEqual([p["doi"] for p in failed["groups"][0]["papers"]], ["10.1000/1", ""])

    def test_saved_papers_missing_supplementary_files_follow_the_failed_ones(self):
        lists = self.lists(paper(1, "failed", cls="no_access", reason="本校没有订阅"),
                           paper(2, "ok", supplement_cls="unsupported", supplement_reason="附录在外部网站"),
                           paper(3, "ok", supplement_cls="unsupported", supplement_reason="附录在外部网站"),
                           paper(4, "ok", supplement_cls="no_access", supplement_reason="附录要单独订阅"),
                           paper(5, "ok"))
        failed = lists["failed"]
        self.assertEqual((failed["count"], failed["supplement_count"]), (1, 3))
        self.assertEqual([(g["label"], g["count"], g.get("supplement", False), g["open"]) for g in failed["groups"]],
                         [("本校没有订阅", 1, False, True), ("附录在外部网站", 2, True, False),
                          ("附录要单独订阅", 1, True, False)])
        self.assertEqual([p["doi"] for p in failed["groups"][1]["papers"]], ["10.1000/2", "10.1000/3"])
        self.assertEqual(lists["ok"]["count"], 4)  # their main text is still saved
        # Nothing failed yet: the shortfalls alone, the first one open.
        only = self.lists(paper(2, "ok", supplement_cls="unsupported", supplement_reason="附录在外部网站"))["failed"]
        self.assertEqual((only["count"], only["supplement_count"], only["groups"][0]["open"]), (0, 1, True))

    def test_saved_papers_without_their_markdown_follow_the_files_with_a_sites_note(self):
        note = "ard.eular.org · 不完整：参考文献少 1 条"
        lists = self.lists(paper(1, "failed", cls="no_access", reason="本校没有订阅"),
                           paper(2, "ok", supplement_cls="unsupported", supplement_reason="附录在外部网站"),
                           paper(3, "ok", markdown_cls="unsupported", markdown_reason="内容不完整",
                                 markdown_host="ard.eular.org", markdown_note=note),
                           paper(4, "ok", markdown_cls="external", markdown_reason="图片没下载成功"),
                           paper(5, "ok", markdown_host="ard.eular.org", markdown_saved=True))
        failed = lists["failed"]
        self.assertEqual((failed["count"], failed["supplement_count"], failed["markdown_count"]), (1, 1, 2))
        self.assertEqual([(g["label"], bool(g.get("markdown")), bool(g.get("unverified"))) for g in failed["groups"]],
                         [("本校没有订阅", False, False), ("附录在外部网站", False, False),
                          ("图片没下载成功", True, False), ("内容不完整", True, True)])
        # The site's note in place of the journal.
        self.assertEqual(failed["groups"][3]["papers"][0]["where"], note)
        self.assertEqual(failed["groups"][2]["papers"][0]["where"], "Nature")

    def test_the_failed_papers_title_says_what_they_did_not_get(self):
        # "未完成" beside "Markdown 未生成" did not say it was the PDF (user, 2026-11-17).
        for content, title in (("main", "PDF 未下到"), ("both", "PDF 未下到"), ("markdown", "Markdown 未生成"),
                               ("supplements", "补充材料未下到"), (None, "PDF 未下到")):
            lists = self.lists(paper(1, "failed", cls="no_access", reason="本校没有订阅"), state={**self.state, "content": content})
            self.assertEqual(lists["failed"]["failed_title"], title, content)
            self.assertEqual(pv.summary_view({"content": content, "failures": []})["failed_title"], title, content)
        # The batch's own content, not the running article's: its end asks for the Markdown alone of those short of
        # figures, and the heading said "Markdown 未生成" a while (Windows, 2026-11-24).
        state = {**self.state, "content": "markdown", "batch_content": "both"}
        self.assertEqual(self.lists(paper(1, "failed", cls="no_access", reason="本校没有订阅"), state=state)["failed"]["failed_title"],
                         "PDF 未下到")

    def test_saved_markdown_its_checks_found_short_is_listed_last_to_look_over(self):
        # A registered site's page whose checks against it found something short (user, 2026-11-17).
        lists = self.lists(paper(1, "failed", cls="no_access", reason="本校没有订阅"),
                           paper(2, "ok", markdown_cls="external", markdown_reason="图片没下载成功"),
                           paper(3, "ok", markdown_doubt_reason="参考文献可能不全", markdown_doubt_note="可能缺：参考文献少 2 条"),
                           paper(4, "ok", markdown_doubt_reason="参考文献可能不全", markdown_doubt_note="可能缺：参考文献少 1 条，正文缺约 12%"),
                           paper(5, "ok"))
        failed = lists["failed"]
        self.assertEqual((failed["count"], failed["markdown_count"], failed["doubt_count"]), (1, 1, 2))
        self.assertEqual([(g["label"], bool(g.get("doubt"))) for g in failed["groups"]],
                         [("本校没有订阅", False), ("图片没下载成功", False), ("参考文献可能不全", True)])
        self.assertEqual([p["where"] for p in failed["groups"][2]["papers"]],
                         ["Nature · 可能缺：参考文献少 2 条", "Nature · 可能缺：参考文献少 1 条，正文缺约 12%"])
        self.assertEqual(lists["ok"]["count"], 4)
        # The finished card: a section of their own.
        shown = pv.summary_view({"markdown_doubts": [{"reason": "正文可能不全", "note": "可能缺：正文缺约 15%", "title": "T", "doi": "10.1000/9"}]})
        self.assertEqual((shown["markdown_doubtful"], shown["doubt_groups"][0]["reason"], shown["doubt_groups"][0]["papers"][0]["where"]),
                         (1, "正文可能不全", "可能缺：正文缺约 15%"))
        self.assertEqual(pv.summary_view({})["doubt_groups"], [])
        # A PDF its first page did not confirm: saved, a section of its own too (PDF 待核对, user 2026-12-11).
        shown = pv.summary_view({"pdf_reviews": [{"reason": "首页没认出这篇", "note": "", "title": "C", "journal": "Spine", "doi": "10.1000/5"}]})
        self.assertEqual((shown["pdf_to_review"], shown["review_groups"][0]["cls"], shown["review_groups"][0]["reason"],
                          shown["review_groups"][0]["papers"][0]["where"]), (1, "doubt", "首页没认出这篇", "Spine"))
        self.assertEqual((pv.summary_view({})["review_groups"], pv.summary_view({})["pdf_to_review"]), ([], 0))

    def test_a_batch_of_the_markdown_alone_flags_the_failed_group_of_a_site_not_yet_supported(self):
        note = "journals.example.org · 没有规则能读出正文"
        lists = self.lists(paper(1, "failed", cls="unsupported", reason="网站暂不支持转换", markdown_host="journals.example.org",
                                 markdown_note=note),
                           paper(2, "failed", cls="external", reason="图片没下载成功"),
                           state={**self.state, "content": "markdown"})
        groups = lists["failed"]["groups"]
        self.assertEqual([(g["label"], bool(g.get("unverified"))) for g in groups],
                         [("图片没下载成功", False), ("网站暂不支持转换", True)])
        self.assertEqual(groups[1]["papers"][0]["where"], note)
        # Beside the PDF, a failed paper's reason is its PDF's: no site note on it.
        both = self.lists(paper(1, "failed", cls="no_access", reason="本校没有订阅", markdown_host="journals.example.org",
                                markdown_note=note))["failed"]["groups"]
        self.assertEqual((both[0]["papers"][0]["where"], bool(both[0].get("unverified"))), ("Nature", False))

    def test_the_rest_by_lane_with_the_paper_being_downloaded_first(self):
        lists = self.lists(paper(4, "open"), paper(5, "school", journal="Digestion"), paper(6, "school"), paper(7, "open"),
                           paper(8, "ok"))
        left = lists["left"]
        self.assertEqual(left["count"], 4)
        self.assertEqual([(g["label"], g["count"], g["open"]) for g in left["groups"]],
                         [("正在下载", 1, True), ("排队等机构下载", 1, False), ("开放下载还没查", 2, False)])
        self.assertEqual(left["groups"][0]["papers"][0]["where"], "Digestion · 机构下载")
        # The open lane's paper, when no institutional download runs.
        lists = self.lists(paper(4, "open"), state={**self.state, "current": "10.1000/4"})
        self.assertEqual(lists["left"]["groups"][0]["papers"][0]["where"], "Nature · 开放下载")
        # Once the batch is over nothing is being downloaded.
        lists = self.lists(paper(5, "school"), state={**self.state, "status": "done"})
        self.assertEqual([g["label"] for g in lists["left"]["groups"]], ["未处理"])

    def test_the_papers_a_stop_left_undone_on_their_own(self):
        # A stopped batch said 失败 69 (Windows, 2026-11-16): those papers are told apart.
        lists = self.lists(paper(4, "stopped"), paper(5, "school"), paper(6, "ok"),
                           state={**self.state, "status": "cancelled"})
        self.assertEqual([(g["label"], g["count"]) for g in lists["left"]["groups"]], [("已终止，未处理", 2)])
        self.assertEqual(lists["failed"]["count"], 0)

    def test_a_batch_of_the_files_alone_by_what_each_got(self):
        # They showed as 开放下载 · 开放获取, and one listing none said 这篇没有保存的文件 (2026-11-16).
        lists = self.lists(paper(1, "ok", supplements_saved=3), paper(2, "ok", supplements_saved=0),
                           paper(3, "ok", supplements_saved=0, journal=""))
        self.assertEqual([(g["label"], g["count"]) for g in lists["ok"]["groups"]],
                         [("补上补充材料", 1), ("没有补充材料（已核对）", 2)])
        self.assertEqual([p["where"] for p in lists["ok"]["groups"][1]["papers"]], ["Nature · 没有补充材料", "没有补充材料"])

    def test_a_resume_lists_the_pdf_its_first_batch_saved_beside_the_files_of_the_others(self):
        # D4, Windows 2026-12-10: 接着下 saved one PDF, then the files and Markdown of six papers saved before; 成功 listed
        # the six alone (补上补充材料 5, 没有补充材料（已核对） 1), the PDF of 10.1016/j.joca.2025.12.009 left out.
        lists = self.lists(paper(1, "ok", via="机构下载"), *(paper(n, "ok", supplements_saved=1) for n in range(2, 7)),
                           paper(7, "ok", supplements_saved=0))
        self.assertEqual(lists["ok"]["count"], 7)
        self.assertEqual([(g["label"], g["count"]) for g in lists["ok"]["groups"]],
                         [("补上补充材料", 5), ("没有补充材料（已核对）", 1), ("机构下载", 1)])

    def test_another_batchs_papers_are_not_shown(self):
        self.assertEqual(self.lists(paper(1, "ok"), state={**self.state, "batch_id": "b2"}), {})
        self.assertEqual(pv.paper_lists(None, self.state), {})
        self.assertEqual(pv.paper_lists({"batch_id": "b1", "papers": {}}, None), {})
        self.assertEqual(self.lists()["ok"], {"count": 0, "groups": []})

    def test_a_paper_without_title_or_doi_still_has_a_line(self):
        lists = self.lists({"index": 9, "state": "open", "doi": "", "title": "", "journal": ""})
        self.assertEqual(lists["left"]["groups"][0]["papers"][0]["title"], "第 9 篇")


class OpenPaperTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(os.path.realpath(tmp.name))
        self.folder = self.root / "batch"
        (self.folder / "papers" / "1").mkdir(parents=True)
        self.pdf = self.folder / "papers" / "1" / "Paper 1.pdf"
        self.pdf.write_bytes(b"%PDF-1.7")
        self.outside = self.root / "other.pdf"
        self.outside.write_bytes(b"%PDF-1.7")
        self.api = capsule.Api(MagicMock(), MagicMock(), MagicMock())
        state = patch.object(capsule, "read_state", return_value={"batch_id": "b1", "status": "running"})
        state.start()
        self.addCleanup(state.stop)

    def listed(self, *papers, batch="b1"):
        return patch.object(capsule, "read_papers", return_value={
            "batch_id": batch, "folder": str(self.folder), "papers": {str(p["index"]): p for p in papers}})

    @staticmethod
    @contextmanager
    def opening():
        """What opens a folder or shows a file: Popen's command, or os.startfile on Windows (``_open``)."""
        with patch("subprocess.Popen") as shown, patch("os.startfile", shown, create=True):
            yield shown

    @staticmethod
    def opened(shown) -> str:
        """The command or path it was opened with, as plain text (a repr doubles Windows' backslashes)."""
        command = shown.call_args.args[0]
        return command if isinstance(command, str) else " ".join(map(str, command))

    def test_the_folder_button_opens_the_batch_folder_not_the_last_papers(self):
        # Windows, 2026-11-16: each article's visit set its own folder as the task's.
        paper_dir = self.folder / "papers" / "1"
        with patch.object(capsule, "read_state", return_value={"batch_id": "b1", "status": "running",
                                                               "output_dir": str(paper_dir)}):
            with self.listed(paper(1, "open")), self.opening() as shown:
                self.assertTrue(self.api.open_folder())
            self.assertIn(str(self.folder), self.opened(shown))
            self.assertNotIn(str(paper_dir), self.opened(shown))
            # Another batch's list, or none: the task's own folder.
            for listed in ({"batch_id": "b0", "folder": str(self.root), "papers": {}}, None):
                with self.subTest(listed=bool(listed)), patch.object(capsule, "read_papers", return_value=listed), \
                        self.opening() as shown:
                    self.assertTrue(self.api.open_folder())
                    self.assertIn(str(paper_dir), self.opened(shown))

    def test_a_saved_pdf_of_the_batch_is_shown_in_its_folder(self):
        with self.listed(paper(1, "ok", path=str(self.pdf))), self.opening() as shown:
            self.assertEqual(self.api.show_paper(1), "已打开所在文件夹")
        shown.assert_called_once()
        self.assertIn(str(self.pdf.parent), self.opened(shown))

    def test_the_folder_comes_up_with_the_file_selected(self):
        cases = [("darwin", "posix", ["open", "-R", str(self.pdf)]),
                 ("win32", "nt", f'explorer /select,"{self.pdf}"'),
                 ("linux", "posix", ["xdg-open", str(self.pdf.parent)])]
        for platform, name, command in cases:
            with self.subTest(platform=platform), patch.object(pv.sys, "platform", platform), \
                    patch.object(pv.os, "name", name), patch("subprocess.Popen") as shown:
                self.assertTrue(pv.reveal_file(str(self.pdf)))
                self.assertEqual(shown.call_args.args[0], command)
        self.assertFalse(pv.reveal_file(str(self.folder / "gone.pdf")))

    def test_a_pdf_the_batch_put_in_a_folder_of_its_own_opens(self):
        # Papers sent to folders by topic in one batch (Windows, 2026-11-11).
        for path in (self.outside, self.folder / ".." / "other.pdf"):
            with self.subTest(path=str(path)), self.listed(paper(1, "ok", path=str(path))), \
                    self.opening() as shown:
                self.assertEqual(self.api.show_paper(1), "已打开所在文件夹")
                self.assertIn(str(self.root), self.opened(shown))

    def test_a_paper_saved_without_a_pdf_opens_at_what_it_saved(self):
        # A batch of the supplementary files or the Markdown alone (Windows, 2026-11-16).
        for name in ("supplements/table S1.xlsx", "markdown/article.md"):
            saved = self.folder / "papers" / "1" / name
            saved.parent.mkdir(parents=True, exist_ok=True)
            saved.write_text("x")
            with self.subTest(name=name), self.listed(paper(1, "ok", path=str(saved))), self.opening() as shown:
                self.assertEqual(self.api.show_paper(1), "已打开所在文件夹")
                self.assertIn(str(saved.parent), self.opened(shown))

    def test_only_a_saved_paper_of_this_batch_opens(self):
        cases = [
            (paper(1, "ok"), 1, "打开失败：这篇没有保存的文件"),
            (paper(1, "ok", path=str(self.folder / "papers" / "1" / "gone.pdf")), 1, "打开失败：文件已被移走或删除"),
            (paper(1, "failed", path=str(self.pdf)), 1, "打开失败：这篇没有保存的文件"),
            (paper(1, "ok", path=str(self.pdf)), 2, "打开失败：这篇没有保存的文件"),
            (paper(1, "ok", path=str(self.pdf)), True, "打开失败：这篇没有保存的文件"),
            (paper(1, "ok", path=str(self.pdf)), "1", "打开失败：这篇没有保存的文件"),
        ]
        for item, index, expected in cases:
            with self.subTest(path=item.get("path"), index=index), self.listed(item), self.opening() as shown:
                self.assertEqual(self.api.show_paper(index), expected)
                shown.assert_not_called()
        with self.listed(paper(1, "ok", path=str(self.pdf)), batch="b0"), self.opening() as shown:
            self.assertEqual(self.api.show_paper(1), "打开失败：这篇没有保存的文件")
            shown.assert_not_called()

    def test_the_counts_open_lists_only_for_this_batchs_papers(self):
        pr.papers_path().unlink(missing_ok=True)
        with patch.object(capsule.progress_view, "view", side_effect=lambda *_: {"mode": "running"}):
            self.assertNotIn("lists", self.api.state())
            pr.sync_papers("b1", str(self.folder), [paper(1, "open")])
            self.assertTrue(self.api.state()["lists"])
            pr.sync_papers("b2", str(self.folder), [paper(1, "open")])
            os.utime(pr.papers_path(), ns=(1, 1))  # another write, whatever the clock says
            self.assertNotIn("lists", self.api.state())


if __name__ == "__main__":
    unittest.main()
