"""The progress capsule: what it shows in each state, its buttons and settings,
where it sits, its notifications, and how it starts and ends.
No window opens here: pywebview is never started."""
import importlib.util
import os
import json
import sys
import types
import unittest
from contextlib import contextmanager, nullcontext
from datetime import datetime
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import MagicMock, patch

from paper_search_school.ui import capsule_window as native_window
from paper_search_school.ui import progress_capsule as capsule
from paper_search_school.ui.capsule_placement import ScreenArea
from paper_search_school.ui import progress_view as pv

NOW = 1_800_000_000.0


def at(offset: float) -> str:
    return datetime.fromtimestamp(NOW + offset).isoformat(timespec="seconds")


def running(**changes):
    state = {
        "status": "running", "run_id": "r1", "total": 40, "done": 12, "success": 10, "failed": 1,
        "content": "both", "part": "main", "stage": "fetching_pdf", "publisher": "Wiley",
        "journal": "Eur J Heart Fail", "current": "10.1002/ejhf.1", "title": "Empagliflozin in HFpEF",
        "started_at": at(-192), "output_dir": "/tmp/out",
    }
    state.update(changes)
    return state


class OneWindowTests(unittest.TestCase):
    """Windows, 2026-11-16: two downloads asking for a window at once started three."""

    def test_only_one_window_holds_the_claim(self):
        with TemporaryDirectory() as folder, patch.object(pv, "_lock_path", return_value=Path(folder) / "bar.pid"):
            try:
                self.assertTrue(pv.claim_window())
                # Another window (another handle on the lock file) cannot claim it.
                held, pv._WINDOW_CLAIM = pv._WINDOW_CLAIM, None
                self.assertFalse(pv.claim_window())
                pv._WINDOW_CLAIM = held
                pv.release_window_claim()
                self.assertTrue(pv.claim_window())
            finally:
                pv.release_window_claim()  # before its folder goes: Windows removes no open file

    def test_a_second_window_closes_before_drawing_anything(self):
        with patch.object(pv, "claim_window", return_value=False), \
                patch.object(capsule, "page_html", side_effect=AssertionError("no window")):
            capsule.main()


class ViewTests(unittest.TestCase):
    def test_no_task_is_idle(self):
        self.assertEqual(pv.view(None, NOW), {"mode": "idle"})

    def test_running_main_text(self):
        v = pv.view(running(), NOW)
        self.assertEqual((v["mode"], v["tone"], v["headline"]), ("running", "accent", "下载中"))
        self.assertEqual((v["done"], v["total"], v["pct"], v["left"]), (12, 40, 30, 28))
        self.assertEqual((v["part"], v["publisher"], v["where"]), ("PDF", "Wiley", "Eur J Heart Fail · Wiley"))
        # A journal named as its publisher shows once (Science · Science · DOI, Windows 2026-11-23).
        self.assertEqual(pv.view(running(journal="Science", publisher="science"), NOW)["where"], "Science")
        # A site without rules of its own: never its "site:" name; its journal, else its domain (user, 2026-11-24).
        site = pv.view(running(journal="Global Discourse", publisher="site:bristoluniversitypressdigital.com"), NOW)
        self.assertEqual((site["publisher"], site["where"]), ("Global Discourse", "Global Discourse"))
        site = pv.view(running(journal="", publisher="site:bristoluniversitypressdigital.com"), NOW)
        self.assertEqual((site["publisher"], site["where"]), ("bristoluniversitypressdigital.com", "bristoluniversitypressdigital.com"))
        held = pv.view(running(held=[{"key": "site:bristoluniversitypressdigital.com", "name": "site:bristoluniversitypressdigital.com",
                                      "count": 2}]), NOW)["held"]
        self.assertEqual([(h["key"], h["name"]) for h in held],
                         [("site:bristoluniversitypressdigital.com", "bristoluniversitypressdigital.com")])
        self.assertEqual(v["step"], {"index": 2, "label": "取 PDF"})
        self.assertEqual(v["elapsed"], "3:12")
        self.assertTrue(v["actions"])
        self.assertTrue(v["browser"])  # the paper on the card shows its browser
        self.assertEqual(v["stop_left"], 27)
        self.assertTrue(v["folder"])

    def test_a_file_arriving_is_shown_with_its_size_and_how_far_it_has_come(self):
        # User, 2026-11-26: a big PDF or supplementary file shows its size and how far it has come, so that a
        # slow one is not taken for a stuck one; numbers only, the same in every language.
        mb = 1024 * 1024
        arriving = lambda **kw: running(transfer={"kind": "pdf", "size": 48 * mb, "done": int(12.4 * mb),
                                                  "started": NOW - 10, "at": NOW - 1, **kw})
        self.assertEqual(pv.view(arriving(), NOW)["transfer"], {
            "kind": "pdf", "label": "PDF", "share": 25.8, "amount": "12.4 / 48.0 MB", "stalled": False, "said": "", "name": ""})
        supplement = pv.view(arriving(kind="supplement", index=2, count=5, size=210 * mb, done=int(38.2 * mb),
                                      name="data.zip"), NOW)["transfer"]
        self.assertEqual((supplement["label"], supplement["amount"], supplement["name"]), ("2/5", "38.2 / 210 MB", "data.zip"))
        stopped = pv.view(arriving(at=NOW - 25), NOW)["transfer"]
        self.assertEqual((stopped["stalled"], stopped["said"]), (True, "25 秒没有新数据"))
        unsized = pv.view(arriving(size=0), NOW)["transfer"]
        self.assertEqual((unsized["share"], unsized["amount"]), (None, "12.4 MB"))
        self.assertIsNone(pv.view(arriving(started=NOW - 1), NOW)["transfer"])  # a small one comes and goes unshown
        self.assertIsNone(pv.view({**arriving(), "awaiting_next": True}, NOW)["transfer"])  # between two papers
        self.assertIsNone(pv.view(running(), NOW)["transfer"])

    def test_no_browser_to_show_between_papers_or_in_the_open_access_stretch(self):
        self.assertFalse(pv.view(running(awaiting_next=True), NOW)["browser"])
        self.assertFalse(pv.view(running(publisher="", channel="开放获取"), NOW)["browser"])
        self.assertFalse(pv.view(running(status="done"), NOW)["browser"])

    def test_between_papers_the_browser_shows_once_the_window_knows_its_processes(self):
        # The window raises it itself then (Windows, 2026-11-16: a click between two
        # papers' watches was lost).
        self.assertTrue(pv.view(running(awaiting_next=True, browser_pids=[201]), NOW)["browser"])
        self.assertTrue(pv.view(running(awaiting_next=True, browser_pid=101), NOW)["browser"])
        self.assertFalse(pv.view(running(awaiting_next=True, browser_pids=[201], publisher="", channel="开放获取"), NOW)["browser"])

    def test_a_visit_for_the_markdown_alone_has_its_own_steps(self):
        # Windows, 2026-11-16: the PDF's steps showed nothing for it.
        cases = [({"stage": "opening_article"}, {"index": 0, "label": "打开文章"}),
                 ({"stage": "waiting_login"}, {"index": 1, "label": "等待登录"}),
                 ({"stage": "checking_access"}, {"index": 1, "label": "检查权限"}),
                 ({"stage": "checking_access", "page_reading": True}, {"index": 2, "label": "读全文网页"}),
                 ({"stage": "access_ready"}, {"index": 2, "label": "全文网页已读取"}),
                 ({"stage": "fetching_pdf"}, None)]
        for changes, step in cases:
            with self.subTest(**changes):
                v = pv.view(running(part="markdown", content="markdown", **changes), NOW)
                self.assertEqual(v["steps"], ["打开文章", "权限", "读全文网页"])
                self.assertEqual(v["step"], step)
        self.assertEqual(len(pv.view(running(), NOW)["steps"]), 5)

    def test_supplements_part(self):
        v = pv.view(running(part="supplements", supplements_total=5, supplements_saved=2), NOW)
        self.assertEqual((v["part"], v["step"]), ("补充材料", {"index": 4, "label": "补充材料 2/5"}))
        v = pv.view(running(part="supplements", supplements_total=None), NOW)
        self.assertEqual(v["step"], {"index": 4, "label": "查找补充材料"})

    def test_between_papers_shows_the_phase_and_no_buttons(self):
        v = pv.view(running(awaiting_next=True, phase="第 13/40 篇：进入机构访问"), NOW)
        self.assertIsNone(v["step"])
        self.assertFalse(v["actions"])
        # The kinds asked for, in the order PDF、Markdown、补充材料 (user, 2026-11-15).
        self.assertEqual(v["part"], "PDF、补充材料")
        self.assertEqual(pv.view(running(awaiting_next=True, markdown=True), NOW)["part"], "PDF、Markdown、补充材料")
        self.assertEqual(pv.view(running(awaiting_next=True, content="main", markdown=True), NOW)["part"], "PDF、Markdown")
        self.assertEqual(pv.view(running(awaiting_next=True, content="markdown", markdown=True), NOW)["part"], "Markdown")
        self.assertEqual(v["line"], "第 13/40 篇：进入机构访问")

    def test_login_prompt_with_countdown(self):
        state = running(stage="waiting_login", attention={
            "k": {"message": "请在浏览器里登录学校", "current": "10.1002/ejhf.1", "since": at(-5), "deadline": NOW + 161}})
        v = pv.view(state, NOW)
        self.assertEqual((v["mode"], v["tone"], v["headline"]), ("attention", "warn", "需要你操作"))
        self.assertEqual(v["attention"], {"message": "请在浏览器里登录学校", "short": "请登录学校", "more": 0,
                                          "remaining": "2:41", "login": True})

    def test_verification_prompt_without_deadline_and_more_items(self):
        state = running(stage="", attention={
            "a": {"message": "请在浏览器窗口完成安全验证", "since": at(-9)},
            "b": {"message": "请在浏览器窗口完成安全验证", "since": at(-2)}})
        a = pv.view(state, NOW)["attention"]
        self.assertEqual((a["short"], a["remaining"], a["more"], a["login"]), ("请完成验证", "", 1, False))

    def test_attention_describes_the_request_not_the_surrounding_stage(self):
        for stage in ("waiting_login", "waiting_verification", "checking_access"):
            for message, short in (
                ("页面持续没有进展，请查看浏览器，可能需要手动操作", "页面暂时无进展"),
                ("页面持续无进展，请查看浏览器", "页面暂时无进展"),
                ("请在 CARSI 页面自行选择学校并完成登录", "请选择学校"),
                ("请在浏览器里确认学校认证页的提示（二次验证）", "请完成验证"),
                ("", "需要你处理"),
            ):
                with self.subTest(stage=stage, message=message):
                    a = pv.view(running(stage=stage, attention={"k": {"message": message}}), NOW)["attention"]
                    self.assertEqual(a["short"], short)
                    self.assertFalse(a["login"])

    def test_blocked_entry_uses_specific_titles_and_existing_login_card(self):
        from paper_search_school.schools.school_login import entry_notice
        cases = [({'entry': 'qr_only', 'app': app}, '请用' + app + '扫码')
                 for app in ('微信', '企业微信', '钉钉')]
        cases.append(({'entry': 'sms_only'}, '请用短信验证码登录'))
        for entry, title in cases:
            with self.subTest(entry=entry):
                message = entry_notice(entry)
                attention = pv.view(running(stage='waiting_login', attention={'k': {'message': message}}), NOW)['attention']
                self.assertEqual(attention['short'], title)
                self.assertEqual(attention['message'], message)
                self.assertTrue(attention['login'])

    def test_finished_states(self):
        cases = [({"success": 40, "failed": 0}, "ok", "下载完成"),
                 ({"success": 38, "failed": 2}, "warn", "下载结束，部分失败"),
                 ({"success": 0, "failed": 3}, "bad", "下载未成功")]
        for counts, tone, headline in cases:
            with self.subTest(counts=counts):
                v = pv.view(running(status="done", done=40, finished_at=at(-1), **counts), NOW)
                self.assertEqual((v["mode"], v["tone"], v["headline"]), ("done", tone, headline))
                self.assertEqual(v["elapsed"], "3:11")
                self.assertFalse(v["actions"])
        stopped = pv.view(running(status="cancelled"), NOW)
        self.assertEqual((stopped["headline"], stopped["finished"]), ("已终止任务", "已终止"))
        self.assertEqual(pv.view(running(status="done"), NOW)["finished"], "完成")
        self.assertEqual([pv.fmt_clock(s) for s in (9, 161, 3723)], ["0:09", "2:41", "1:02:03"])

    def test_the_papers_held_for_a_later_try_and_the_next_school_named_a_moment(self):
        # The ring's amber part and its card (user, 2026-11-23); the counts, 剩余 and the percentage as they were.
        import time
        later = {"no_access": 2, "unexplained": 2, "blocked": 1, "blocked_at": NOW + 600, "login": 0}
        v = pv.view(running(later=later), NOW)
        self.assertEqual(v["later"], {"total": 5, "no_access": 2, "unexplained": 2, "blocked": 1, "login": 0,
                                      "blocked_at": time.strftime("%H:%M", time.localtime(NOW + 600))})
        self.assertEqual((v["done"], v["left"], v["pct"], v["ok"], v["bad"]), (12, 28, 30, 10, 1))
        # Never more than the papers not done (one just counted may still be said held); none held, none blocked: no time.
        self.assertEqual(pv.view(running(done=39, later=later), NOW)["later"]["total"], 1)
        self.assertEqual(pv.view(running(later={"login": 3, "blocked_at": NOW}), NOW)["later"]["blocked_at"], "")
        self.assertIsNone(pv.view(running(later={"no_access": 0}), NOW)["later"])
        self.assertIsNone(pv.view(running(status="done", later=later), NOW)["later"])
        # An older PaperSearch says none of it: the ring and the line as before.
        self.assertEqual((pv.view(running(), NOW)["later"], pv.view(running(), NOW)["switch_note"]), (None, ""))
        # The next school, on the line under the title for five seconds.
        note = {"school": "红木兰大学", "at": NOW - 2}
        self.assertEqual(pv.view(running(switch_note=note), NOW)["switch_note"], "换红木兰大学再试")
        self.assertEqual(pv.view(running(switch_note=note), NOW + 4)["switch_note"], "")
        self.assertEqual(pv.view(running(switch_note=note, status="done"), NOW)["switch_note"], "")

    def test_the_papers_a_stop_left_undone_are_not_counted_as_failed(self):
        # A stopped batch said 失败 69 (Windows, 2026-11-16): 已终止 in place of the time. They come done and not failed,
        # apart (``stopped_count``, 2026-12-10).
        v = pv.view(running(status="cancelled", total=86, done=86, success=17, failed=0,
                            results={"content": "supplements", "stopped": True, "stopped_count": 69}), NOW)
        self.assertEqual((v["ok"], v["bad"], v["stopped"]), (17, 0, 69))
        v = pv.view(running(status="cancelled", total=10, done=10, success=5, failed=2,
                            results={"content": "both", "stopped": True, "stopped_count": 3}), NOW)
        self.assertEqual((v["bad"], v["stopped"]), (2, 3))
        self.assertEqual(pv.view(running(success=5, failed=5, results={"stopped_count": 3}), NOW)["stopped"], 0)

    def test_finished_card_lists_failures_by_reason_not_by_paper(self):
        def fail(cls, reason, journal="", n=1, **extra):
            return [{"cls": cls, "reason": reason, "title": f"{reason} {i}", "journal": journal, "doi": "", "note": "",
                     **extra} for i in range(n)]
        failures = (fail("user_side", "等你登录超时", "Thieme", 3)
                    + fail("no_access", "学校没有订阅", "Spine", 4) + fail("no_access", "学校没有订阅", "JBJS", 8)
                    + fail("unsupported", "网站暂未适配", "Emerald", 2)
                    + fail("unexplained", "下载时程序出错") + fail("unexplained", "页面处理超时"))
        results = {"content": "both", "main": 182, "supplements": 350, "no_supplements": 0,
                   "sources": [["机构订阅", 140], ["开放获取", 42]], "failures": failures}
        v = pv.view(running(status="done", total=200, done=200, success=182, failed=19, results=results), NOW)
        groups = v["summary"]["groups"]
        # Most papers first; past five rows the rest share one row, each paper keeping its reason.
        self.assertEqual([(g["reason"], g["count"]) for g in groups],
                         [("学校没有订阅", 12), ("等你登录超时", 3), ("网站暂未适配", 2),
                          ("下载时程序出错", 1), ("页面处理超时", 1)])
        self.assertEqual(groups[0]["where"], "JBJS 8 · Spine 4")
        self.assertEqual(len(groups[0]["papers"]), 12)
        self.assertFalse(any(g["open"] for g in groups))
        self.assertEqual(v["summary"]["saved"], ["PDF 182 篇 · 补充材料 350 个", "机构订阅 140 · 开放获取 42"])

        crowded = results | {"failures": failures + fail("unsupported", "没有有效 DOI", "", 1)}
        groups = pv.view(running(status="done", results=crowded), NOW)["summary"]["groups"]
        self.assertEqual([g["reason"] for g in groups][-1], "其他原因")
        self.assertEqual(groups[-1]["count"], 2)
        self.assertEqual(groups[-1]["papers"][0]["where"], "下载时程序出错")

    def test_a_few_failures_open_at_once_and_supplement_batches_count_files(self):
        few = {"content": "supplements", "main": 0, "supplements": 5, "no_supplements": 2, "sources": [],
               "failures": [{"cls": "unexplained", "reason": "附录没下载成功", "title": "", "journal": "Spine",
                             "doi": "10.1/x", "note": ""}]}
        summary = pv.view(running(status="done", results=few), NOW)["summary"]
        self.assertTrue(summary["groups"][0]["open"])
        # "10.1/x" is no DOI to open: the title falls back to it, the link does not.
        self.assertEqual(summary["groups"][0]["papers"], [{"title": "10.1/x", "where": "Spine", "doi": ""}])
        self.assertEqual(summary["saved"], ["补充材料 5 个 · 2 篇没有补充材料"])
        main_only = few | {"content": "main", "main": 3, "sources": [["开放下载", 3]]}
        self.assertEqual(pv.view(running(status="done", results=main_only), NOW)["summary"]["saved"],
                         ["PDF 3 篇", "开放下载 3"])
        # The Markdown beside the PDF and the files: its count between them (user, 2026-11-15).
        with_markdown = main_only | {"content": "both", "markdown": 2, "supplements": 4}
        self.assertEqual(pv.view(running(status="done", results=with_markdown), NOW)["summary"]["saved"],
                         ["PDF 3 篇 · Markdown 2 篇 · 补充材料 4 个", "开放下载 3"])
        # A batch of the Markdown alone counts its packages as Markdown.
        markdown_only = main_only | {"content": "markdown"}
        self.assertEqual(pv.view(running(status="done", results=markdown_only), NOW)["summary"]["saved"],
                         ["Markdown 3 篇", "开放下载 3"])
        # The open way's sources other than open access, in brackets (user, 2026-11-10).
        both_ways = main_only | {"main": 9, "sources": [["开放下载", 5], ["机构下载", 4]],
                                 "source_details": {"开放下载": "出版社 API 2"}}
        self.assertEqual(pv.view(running(status="done", results=both_ways), NOW)["summary"]["saved"],
                         ["PDF 9 篇", "开放下载 5（出版社 API 2） · 机构下载 4"])
        # Without the caller's summary (a single paper, an older caller) the card shows the totals only.
        self.assertIsNone(pv.view(running(status="done"), NOW)["summary"])
        self.assertIsNone(pv.view(running(results=few), NOW)["summary"])

    def test_main_text_and_supplementary_files_apart_and_short(self):
        """Papers whose main text was saved but not every file: a section of their own,
        its rows closed (user, 2026-11-08)."""
        def item(reason, cls, journal):
            return {"cls": cls, "reason": reason, "title": "T", "journal": journal, "doi": "", "note": ""}
        results = {"content": "both", "main": 7, "supplements": 4, "no_supplements": 0, "sources": [],
                   "failures": [item("学校没有订阅", "no_access", "Spine")],
                   "supplement_failures": [item("被网站拦截", "external", "APL")] * 2
                                          + [item("附录暂未适配", "unsupported", "Math J")]}
        summary = pv.view(running(status="done", results=results), NOW)["summary"]
        self.assertTrue(summary["groups"][0]["open"])  # one main-text failure: open as before
        self.assertEqual([(g["reason"], g["count"], g["open"]) for g in summary["supplement_groups"]],
                         [("被网站拦截", 2, False), ("附录暂未适配", 1, False)])
        self.assertEqual(summary["supplement_missing"], 3)
        main_only = results | {"content": "main", "supplement_failures": []}
        summary = pv.view(running(status="done", results=main_only), NOW)["summary"]
        self.assertEqual(summary["supplement_groups"], [])

    def test_the_downloads_answer_to_a_click_shows_briefly_for_the_same_paper(self):
        notice = {"text": "已跳过本篇", "at": NOW - 3, "current": "10.1002/ejhf.1"}
        self.assertEqual(pv.view(running(notice=notice), NOW)["notice"], "已跳过本篇")
        self.assertEqual(pv.view(running(notice={**notice, "at": NOW - 11}), NOW)["notice"], "")
        self.assertEqual(pv.view(running(notice={**notice, "current": "10.1/other"}), NOW)["notice"], "")

    def test_status_line_names_the_part_being_fetched(self):
        self.assertEqual(pv.status_text(running(), True), "PDF · 正在下载")
        self.assertEqual(pv.status_text(running(part="supplements", supplements_total=5, supplements_saved=2), True),
                         "补充材料 · 已保存 2/5")
        # 没权限时换下一所学校: the line in place of the steps says which school is next.
        switching = running(stage="switching_school", phase="没权限，换乙大学")
        self.assertEqual(pv.status_text(switching, True), "PDF · 没权限，换乙大学")
        self.assertEqual((pv.view(switching, NOW)["step"], pv.view(switching, NOW)["line"]), (None, "PDF · 没权限，换乙大学"))


class AutoCloseRuleTests(unittest.TestCase):
    def test_a_fully_saved_task_closes_after_the_linger(self):
        ac = pv.AutoClose(enabled=True, linger=8)
        done = running(status="done", failed=0)
        self.assertFalse(ac.should_close(done, 0))
        self.assertTrue(ac.should_close(done, 8))

    def test_failures_a_stop_or_an_interruption_stay_until_closed(self):
        for state in (running(status="done", failed=2), running(status="failed"),
                      running(status="cancelled"), running(status="interrupted")):
            with self.subTest(status=state["status"], failed=state["failed"]):
                ac = pv.AutoClose(enabled=True, linger=0)
                self.assertFalse(ac.should_close(state, 0))
                self.assertFalse(ac.should_close(state, 3600))

    def test_the_pointer_on_the_window_keeps_it_and_the_linger_restarts_after(self):
        ac = pv.AutoClose(enabled=True, linger=8)
        done = running(status="done", failed=0)
        self.assertFalse(ac.should_close(done, 0))
        self.assertFalse(ac.should_close(done, 9, hovering=True))
        self.assertFalse(ac.should_close(done, 16))
        self.assertTrue(ac.should_close(done, 17))


def api(placement=None, notifier=None, close_after=None):
    auto = pv.AutoClose(enabled=close_after is not None, linger=close_after or 0)
    return capsule.Api(placement or MagicMock(corner="top"), notifier or MagicMock(), auto)


class ApiTests(unittest.TestCase):
    def setUp(self):
        areas = patch.object(capsule, "_screen_areas", return_value=[
            ScreenArea("main", capsule.Rect(0, 0, 1440, 900), capsule.Rect(0, 24, 1440, 830))])
        areas.start()
        self.addCleanup(areas.stop)

    @staticmethod
    def generic_window():
        """The drag and animation tests move pywebview's generic window (x, y, move) by the page's
        pointer. On Windows the capsule reads the WinForms window and the pointer itself instead,
        tested on their own (``native_window._windows_*``): run these on the generic path there too."""
        return patch.object(capsule.sys, "platform", "linux") if sys.platform == "win32" else nullcontext()

    def test_notification_switch_persists_immediately_without_changing_other_settings(self):
        from paper_search_school.settings import config, user_settings
        with TemporaryDirectory() as directory, \
                patch.object(config, 'DATA_DIR', Path(directory)), \
                patch.object(config, 'CONFIG_FILE', Path(directory) / 'config.json'), \
                patch.object(capsule, 'read_state', return_value=running()):
            a = api()
            self.assertFalse(user_settings.notify_enabled())
            before = user_settings.current()
            self.assertEqual(a.set_notifications(True), {'ok': True, 'notify': True})
            self.assertTrue(user_settings.notify_enabled())
            self.assertEqual(a.set_notifications(False), {'ok': True, 'notify': False})
            self.assertFalse(user_settings.notify_enabled())
            self.assertEqual(user_settings.current(), before)
            self.assertFalse(a.set_notifications('false')['ok'])
            self.assertFalse(user_settings.notify_enabled())

    def test_the_hourly_limit_switch_is_off_by_default_and_saves_at_once(self):
        """马上生效 beside the hourly limit (user, 2026-11-19): off by default, saved by itself."""
        from paper_search_school.settings import config, user_settings
        with TemporaryDirectory() as directory, \
                patch.object(config, 'DATA_DIR', Path(directory)), \
                patch.object(config, 'CONFIG_FILE', Path(directory) / 'config.json'), \
                patch.object(capsule, 'read_state', return_value=running()):
            a = api()
            self.assertIs(a.settings()['hourly_now'], False)
            before = user_settings.current()
            self.assertEqual(a.set_hourly_now(True), {'ok': True, 'hourly_now': True})
            self.assertIs(user_settings.hourly_now(), True)
            self.assertIs(a.settings()['hourly_now'], True)
            self.assertEqual(a.set_hourly_now(False), {'ok': True, 'hourly_now': False})
            self.assertIs(user_settings.hourly_now(), False)
            self.assertEqual(user_settings.current(), before)
            self.assertFalse(a.set_hourly_now('true')['ok'])

    def test_the_retry_switch_is_off_by_default_and_saves_at_once(self):
        """失败后自动重试 on the 等待和提醒 page (user, 2026-11-24): off by default, saved by itself."""
        from paper_search_school.settings import config, user_settings
        with TemporaryDirectory() as directory, \
                patch.object(config, 'DATA_DIR', Path(directory)), \
                patch.object(config, 'CONFIG_FILE', Path(directory) / 'config.json'), \
                patch.object(capsule, 'read_state', return_value=running()):
            a = api()
            self.assertIs(a.settings()['retry'], False)
            before = user_settings.current()
            self.assertEqual(a.set_retry(True), {'ok': True, 'retry': True})
            self.assertIs(user_settings.retry_enabled(), True)
            self.assertIs(a.settings()['retry'], True)
            self.assertEqual(a.set_retry(False), {'ok': True, 'retry': False})
            self.assertIs(user_settings.retry_enabled(), False)
            self.assertEqual(user_settings.current(), before)
            self.assertFalse(a.set_retry('true')['ok'])

    def test_the_card_shows_retry_only_when_a_batch_may_hold_papers(self):
        """重试 on the running card (user, 2026-11-24): 失败后自动重试 on, or 没权限时换下一所学校 on with another saved
        school; each switch its own. Both off: no 重试, the state says so (``holds``)."""
        from paper_search_school.schools import school_switch
        from paper_search_school.settings import user_settings
        cases = [(True, True, 1, True), (False, True, 2, True), (False, True, 1, False), (False, False, 2, False)]
        for retry, switch, schools, holds in cases:
            with self.subTest(retry=retry, switch=switch, schools=schools), \
                    patch.object(capsule, 'read_state', return_value=running()), \
                    patch.object(user_settings, 'retry_enabled', return_value=retry), \
                    patch.object(school_switch, 'enabled', return_value=switch), \
                    patch.object(school_switch, 'schools', return_value=[{}] * schools):
                self.assertIs(api().state()['holds'], holds)

    def test_browser_focus_only_targets_the_current_running_prompt(self):
        state = running(attention={'login': {'message': '请登录学校'}}, run_id='r1', browser_pid=101)
        with patch.object(capsule, 'read_state', return_value=state), \
                patch('paper_search_school.browser.foreground.activate_mac', return_value=True) as activate, \
                patch('paper_search_school.settings.entitlements.request_action') as request:
            self.assertEqual(api().act('show_browser', state['current'], 'r1'), pv.ACTION_FEEDBACK['show_browser'])
            request.assert_called_once_with(state['current'], 'show_browser', 'r1')
            request.reset_mock()
            api().act('show_browser', state['current'], 'old-run')
            api().act('show_browser', '10.1000/other', 'r1')
            state['status'] = 'done'
            api().act('show_browser', state['current'], 'r1')
            request.assert_not_called()

    def test_each_paper_downloading_at_once_shows_its_own_browser(self):
        """并行下载 (user, 2026-11-29): a row's own 浏览器 for any of the papers downloading at once, not the card's only."""
        state = running(run_id='r1', browser_pid=101, papers={'0': {'current': '10.1002/ejhf.1'}, '1': {'current': '10.1000/b'}})
        with patch.object(capsule, 'read_state', return_value=state), \
                patch.object(capsule.sys, 'platform', 'darwin'), \
                patch('paper_search_school.browser.foreground.activate_mac', return_value=True), \
                patch('paper_search_school.settings.entitlements.request_action') as request:
            self.assertEqual(api().act('show_browser', '10.1000/b', 'r1'), pv.ACTION_FEEDBACK['show_browser'])
            request.assert_called_once_with('10.1000/b', 'show_browser', 'r1')
            request.reset_mock()
            self.assertIn('没有正在下载', api().act('show_browser', '10.1000/c', 'r1'))
            request.assert_not_called()

    def test_the_paper_on_the_card_shows_its_browser_without_a_reminder(self):
        """A click on the downloading paper brings its browser up at any time (user
        request, 2026-11-08), but not while the open-access stretch has none."""
        state = running(run_id='r1', browser_pid=101)
        with patch.object(capsule, 'read_state', return_value=state), \
                patch('paper_search_school.browser.foreground.activate_mac', return_value=True), \
                patch('paper_search_school.settings.entitlements.request_action') as request:
            self.assertEqual(api().act('show_browser', state['current'], 'r1'), pv.ACTION_FEEDBACK['show_browser'])
            request.assert_called_once_with(state['current'], 'show_browser', 'r1')
            request.reset_mock()
            state.update(publisher='', channel='开放获取')
            self.assertIn('没有打开浏览器', api().act('show_browser', state['current'], 'r1'))
            request.assert_not_called()

    def test_windows_raises_the_browser_from_the_window_itself(self):
        # Windows, 2026-11-16: the request alone was lost once the article's watch had
        # ended; the window raises the browser itself, as on macOS.
        state = running(run_id='r1', browser_pids=[201, 202])
        with patch.object(capsule, 'read_state', return_value=state), \
                patch.object(capsule.sys, 'platform', 'win32'), patch.object(capsule.os, 'name', 'nt'), \
                patch('paper_search_school.browser.foreground.activate_windows', return_value=True) as activate, \
                patch('paper_search_school.settings.entitlements.request_action') as request:
            self.assertEqual(api().act('show_browser', state['current'], 'r1'), pv.ACTION_FEEDBACK['show_browser'])
            activate.assert_called_once_with([201, 202])
            # The running article still brings its own tab up.
            request.assert_called_once_with(state['current'], 'show_browser', 'r1')
            request.reset_mock()
            # Between papers: raised, and no request left for an article not running.
            state['awaiting_next'] = True
            self.assertEqual(api().act('show_browser', state['current'], 'r1'), '已切到下载浏览器')
            request.assert_not_called()
            activate.return_value = False
            with patch.object(capsule, '_browser_gone', return_value=False):
                self.assertIn('未能切到', api().act('show_browser', state['current'], 'r1'))
            request.assert_not_called()
            # Its processes gone (stuck and ended, 2026-12-12): said so, not sent to the taskbar for it.
            with patch.object(capsule, '_browser_gone', return_value=True):
                self.assertEqual(api().act('show_browser', state['current'], 'r1'), capsule.BROWSER_GONE)

    def test_a_browser_that_has_quit_is_said_to_have_quit(self):
        """User's Mac, 2026-12-12: the stuck browser was ended and the card's click said 未能切到下载浏览器，请从程序坞打开,
        for a browser no longer there."""
        state = running(run_id='r1', browser_pid=os.getpid())
        with patch.object(capsule, 'read_state', return_value=state), \
                patch.object(capsule.sys, 'platform', 'darwin'), \
                patch('paper_search_school.browser.foreground.activate_mac', return_value=False), \
                patch('paper_search_school.settings.entitlements.request_action'):
            self.assertIn('未能切到', api().act('show_browser', state['current'], 'r1'))  # alive, not raised
            with patch('paper_search_school.ui.progress_reporter._pid_alive', return_value=False):
                self.assertEqual(api().act('show_browser', state['current'], 'r1'), capsule.BROWSER_GONE)

    def test_failed_native_activation_does_not_report_a_successful_request(self):
        # The browser's process alive (this one): not raised, not said to have quit.
        state = running(attention={'login': {'message': '请登录学校'}}, run_id='r1', browser_pid=os.getpid())
        with patch.object(capsule, 'read_state', return_value=state), \
                patch.object(capsule.sys, 'platform', 'darwin'), \
                patch('paper_search_school.browser.foreground.activate_mac', return_value=False), \
                patch('paper_search_school.settings.entitlements.request_action') as request:
            self.assertIn('未能切到', api().act('show_browser', state['current'], 'r1'))
            request.assert_not_called()

    def test_js_bridge_never_walks_the_native_window_object_graph(self):
        a = api()
        a._window = MagicMock()
        # pywebview recursively inspects public attributes when generating its JS API.
        public_values = [getattr(a, name) for name in dir(a) if not name.startswith("_")]
        self.assertTrue(all(callable(value) for value in public_values))

    def test_buttons_ask_the_running_download(self):
        with patch("paper_search_school.settings.entitlements.request_action") as request:
            text = api().act("skip_item", "10.1/x", "r1")
        request.assert_called_once_with("10.1/x", "skip_item", "r1")
        self.assertEqual(text, pv.ACTION_FEEDBACK["skip_item"])
        with patch("paper_search_school.settings.entitlements.request_action", side_effect=ValueError("unknown action")):
            self.assertEqual(api().act("nope", "10.1/x"), "记录失败：ValueError")

    def test_problem_report(self):
        with patch("paper_search_school.diagnostics.issues.report") as report, \
             patch.object(capsule, "read_state", return_value={"run_id": "r1"}):
            text = api().report("wrong_school", "10.1/x")
        report.assert_called_once_with("10.1/x", "wrong_school", {"run_id": "r1"})
        self.assertEqual(text, "已收到：选错了学校，正在处理")
        self.assertIn(["other", "其他问题"], api().issue_kinds())

    def test_a_settings_page_is_all_checked_before_any_of_it_is_saved(self):
        from paper_search_school.settings import user_settings

        with patch.object(user_settings, "save") as save, patch.object(user_settings, "set_notify") as set_notify:
            result = api().save_settings({"login": "5", "page": "60", "stalled": "30"})
            self.assertFalse(result["ok"])
            self.assertIn("login", result["errors"])
            save.assert_not_called()
            result = api().save_settings({"login": "240", "page": "45", "stalled": "0"})
            self.assertEqual(result["errors"], {"stalled": "请输入 1 到 600 之间的整数"})
            save.assert_not_called()
            result = api().save_settings({"login": "240", "page": "45", "stalled": "40"})
            self.assertEqual(result, {"ok": True})
            save.assert_called_once_with({"login": 240, "page": 45, "stalled": 40})  # the other page's limit untouched
            save.reset_mock()
            self.assertEqual(api().save_settings({"hourly": "0"}), {"ok": True})
            save.assert_called_once_with({"hourly": 0})
        set_notify.assert_not_called()  # the switch saves itself

    def test_settings_shown_with_their_defaults_pages_and_the_notification_switch(self):
        from paper_search_school.settings import user_settings

        with patch.object(user_settings, "current", return_value={"login": 180, "page": 60, "stalled": 30, "hourly": 100,
                                                                  "pubs": 3, "each": 2}), \
             patch.object(user_settings, "notify_enabled", return_value=True), \
             patch.object(user_settings, "parallel_enabled", return_value=True):
            shown = api().settings()
        self.assertTrue(shown["notify"])
        # 同时下载's two numbers on the 下载 page, under its own rows (user, 2026-11-29); parallel or serial beside them.
        self.assertEqual([(f["name"], f["value"], f["default"], f["page"]) for f in shown["fields"]],
                         [("login", 180, 180, "wait"), ("page", 60, 60, "wait"), ("stalled", 30, 30, "wait"),
                          ("hourly", 100, 100, "download"), ("pubs", 3, 1, "parallel"), ("each", 2, 1, "parallel")])
        self.assertIs(shown["parallel"], True)

    def test_the_settings_say_whether_this_edition_has_the_markdown_page(self):
        # PaperSearch Pro's features (edition.py): the command line says, the public edition before 1.0.0 has none.
        from paper_search_school.settings import user_settings

        with patch.object(user_settings, "current", return_value={"login": 180, "page": 60, "stalled": 30, "hourly": 100,
                                                                  "pubs": 1, "each": 1}):
            for given, pro in (("1", True), ("0", False)):
                with self.subTest(given=given), patch.dict(capsule.os.environ, {"PAPER_SEARCH_PRO_FEATURES": given}):
                    self.assertIs(api().settings()["pro"], pro)

    def test_the_settings_check_whether_the_system_lets_notifications_show(self):
        # The settings' check of system notifications (user, 2026-11-10).
        with patch.object(capsule.sys, "platform", "darwin"), \
                patch("paper_search_school.ui.progress_macos.notifications_allowed", return_value="off"):
            self.assertEqual(api().check_notifications(), {"state": "off"})
        for setting, state in (("Enabled", "ok"), ("DisabledForUser", "off"), ("DisabledForApplication", "off"),
                               ("DisabledByGroupPolicy", "off"), ("", "unknown")):
            with self.subTest(setting=setting), patch.object(capsule.sys, "platform", "win32"), \
                    patch.object(capsule.os, "name", "nt"), patch.object(capsule, "_powershell", return_value=setting) as ps:
                self.assertEqual(api().check_notifications(), {"state": state})
                self.assertTrue(ps.call_args.args[0].endswith("$n.Setting"))
        with patch.object(capsule.sys, "platform", "darwin"), \
                patch("paper_search_school.ui.progress_macos.notifications_allowed", side_effect=RuntimeError("host")):
            self.assertEqual(api().check_notifications(), {"state": "unknown"})
        with patch.object(capsule.sys, "platform", "linux"), patch.object(capsule.os, "name", "posix"):
            self.assertEqual(api().check_notifications(), {"state": "unknown"})

    # The windows in Simplified Chinese: the notification in its own words (none picked, they follow the system's).
    @patch.object(capsule.user_settings, "language", lambda: "zh")
    def test_a_test_notification_is_sent_unless_the_system_keeps_it_from_showing(self):
        with patch.object(capsule.sys, "platform", "darwin"), \
                patch("paper_search_school.ui.progress_macos.send_test") as sent:
            with patch.object(capsule, "notifications_allowed", return_value="off"):
                self.assertEqual(api().test_notification(), {"state": "off"})
            sent.assert_not_called()
            for allowed in ("ok", "unknown"):
                with patch.object(capsule, "notifications_allowed", return_value=allowed):
                    self.assertEqual(api().test_notification(), {"state": "sent"})
            self.assertEqual(sent.call_args.args, ("PaperSearch", capsule.TEST_NOTIFICATION))
            sent.side_effect = RuntimeError("host")
            with patch.object(capsule, "notifications_allowed", return_value="ok"):
                self.assertEqual(api().test_notification(), {"state": "failed", "message": "测试通知没有发出：RuntimeError"})
        with patch.object(capsule.sys, "platform", "win32"), patch.object(capsule.os, "name", "nt"), \
                patch.object(capsule, "notifications_allowed", return_value="ok"), \
                patch.object(capsule, "_windows_toast") as toast:
            self.assertEqual(api().test_notification(), {"state": "sent"})
            toast.assert_called_once_with("PaperSearch", capsule.TEST_NOTIFICATION)
        with patch.object(capsule.sys, "platform", "linux"), patch.object(capsule.os, "name", "posix"), \
                patch.object(capsule, "notifications_allowed", return_value="unknown"):
            self.assertEqual(api().test_notification()["state"], "failed")

    def test_the_system_notification_settings_open_from_the_capsule(self):
        with patch.object(capsule.sys, "platform", "darwin"), \
                patch("paper_search_school.ui.progress_macos.open_settings") as mac_settings:
            self.assertTrue(api().open_notification_settings())
        mac_settings.assert_called_once()
        with patch.object(capsule.sys, "platform", "win32"), patch.object(capsule.os, "name", "nt"), \
                patch.object(capsule.os, "startfile", create=True) as start:
            self.assertTrue(api().open_notification_settings())
        start.assert_called_once_with("ms-settings:notifications")
        with patch.object(capsule.sys, "platform", "linux"), patch.object(capsule.os, "name", "posix"):
            self.assertFalse(api().open_notification_settings())

    def test_a_request_to_show_the_settings_reaches_the_page_once(self):
        request = {"page": "keys", "service": "easyscholar", "new_window": True}
        with patch("paper_search_school.ui.progress_capsule.read_state", return_value=None), \
             patch("paper_search_school.ui.progress_capsule.take_settings_request", side_effect=[request, None]):
            a = api()
            self.assertEqual(a.state(), {"mode": "idle", "lang": a._lang, "open_settings": request})
            self.assertEqual(a.state(), {"mode": "idle", "lang": a._lang})

    def test_open_settings_keep_a_finished_auto_window(self):
        finished = running(status="done", done=40, success=40, failed=0)
        a = api(close_after=0)
        with patch("paper_search_school.ui.progress_capsule.read_state", return_value=finished), \
             patch("paper_search_school.ui.progress_capsule.take_settings_request", return_value=None):
            a.state(True)  # the page passes "keep open" while its settings show
        with patch.object(a, "close") as close:
            a.watch_once(finished, 100.0)
            close.assert_not_called()

    def test_the_watcher_notifies_and_closes_a_finished_auto_window(self):
        notifier = MagicMock()
        finished = running(status="done", done=40, success=40, failed=0)
        a = api(notifier=notifier, close_after=0)
        a._window = MagicMock()
        with patch.object(pv, "release_window_lock"):
            a.watch_once(finished, 0)
        notifier.observe.assert_called_once_with(finished)
        a._window.destroy.assert_called_once()

    def test_the_pointer_on_the_capsule_keeps_a_finished_window(self):
        a = api(close_after=0)
        a._window = MagicMock()
        with patch.object(capsule, "read_state", return_value=running(status="done", failed=0)):
            self.assertEqual(a.state(hovering=True)["mode"], "done")
        a.watch_once(running(status="done", failed=0), 0)
        a._window.destroy.assert_not_called()

    def test_page_close_reply_precedes_native_disposal(self):
        a = api()
        a._window = MagicMock()
        with patch.object(capsule.time, "monotonic", return_value=5):
            a.request_close()
        a._window.destroy.assert_not_called()
        a.watch_once(running(), 5.1)
        a._window.destroy.assert_not_called()
        with patch.object(pv, "release_window_lock"):
            a.watch_once(running(), 5.3)
        a._window.destroy.assert_called_once()

    def test_minimize_sends_it_to_the_dock_or_taskbar(self):
        a = api()
        a._window = MagicMock()
        a.minimize()
        a._window.minimize.assert_called_once()

    def test_drag_keeps_geometry_stable_and_saves_only_the_actual_drop(self):
        with TemporaryDirectory() as directory, self.generic_window():
            placement = capsule.Placement(Path(directory) / "capsule.json", "top")
            a = api(placement=placement)
            a._window = MagicMock(x=320, y=180, width=260, height=56)
            def move(x, y):
                a._window.x, a._window.y = x, y
            a._window.move.side_effect = move
            a.set_dragging(True, 340, 200)
            a.move_drag(100, 100)
            with patch.object(capsule, "_set_window_frame") as apply:
                a.resize(350, 320)
                apply.assert_not_called()
                self.assertFalse(placement.path.exists())
                # The mouse-up at the edge arrives without a final mouse-move.
                a.set_dragging(False, 18, 100)
                apply.assert_called_once_with(a._window, capsule.Rect(0, 80, 260, 56))
            self.assertEqual(placement.home, capsule.Rect(0, 80, 260, 56))

    def test_dragging_keeps_a_completed_window_from_auto_closing(self):
        a = api(close_after=0)
        a._window = MagicMock()
        done = running(status="done", failed=0)
        with self.generic_window():
            a.set_dragging(True)
            with patch.object(capsule, "read_state", return_value=done):
                a.state(hovering=False)
            a.watch_once(done, 0)
        a._window.destroy.assert_not_called()

    def test_drag_uses_pointer_delta_and_ignores_late_moves_after_release(self):
        with TemporaryDirectory() as directory, self.generic_window():
            a = api(placement=capsule.Placement(Path(directory) / "capsule.json", "top"))
            a._window = MagicMock(x=320, y=180, width=260, height=56)
            a.set_dragging(True, 500, 200)
            a.move_drag(580, 245)
            a._window.move.assert_called_once_with(400, 225)
            a.set_dragging(False)
            a.move_drag(700, 300)
            a._window.move.assert_called_once()

    @staticmethod
    def mac_appkit(handlers):
        """AppKit with one 900-point-high main screen, its local monitors kept in ``handlers``."""
        appkit = MagicMock()
        appkit.NSScreen.screens.return_value = [types.SimpleNamespace(frame=lambda:
            types.SimpleNamespace(size=types.SimpleNamespace(height=900)))]
        appkit.NSPoint.side_effect = lambda x, y: (x, y)
        appkit.NSEventTypeLeftMouseDown, appkit.NSEventTypeLeftMouseDragged, appkit.NSEventTypeLeftMouseUp = 1, 6, 2
        appkit.NSEvent.addLocalMonitorForEventsMatchingMask_handler_.side_effect = (
            lambda mask, handler: handlers.append(handler) or "monitor")
        return appkit

    @staticmethod
    def mac_event(kind, x, y, window=7):
        """A mouse event; Quartz gives its global location from the top (``mac_quartz``)."""
        return types.SimpleNamespace(type=lambda: kind, CGEvent=lambda: (x, y), windowNumber=lambda: window)

    @staticmethod
    def mac_quartz():
        quartz = MagicMock()
        quartz.CGEventGetLocation.side_effect = lambda event: types.SimpleNamespace(x=event[0], y=event[1])
        return quartz

    @contextmanager
    def mac_window(self, appkit):
        """A capsule window 260 x 56 at (320, 180), from the top of the main screen, on macOS."""
        a = api()
        a._window = MagicMock()
        a._window.native.windowNumber.return_value = 7
        a._window.native.frame.return_value = types.SimpleNamespace(
            origin=types.SimpleNamespace(x=320, y=900 - 180 - 56), size=types.SimpleNamespace(width=260, height=56))
        a._native_geometry = True
        a._mac_drag = capsule._MacDrag(a._window)
        with patch.object(capsule.sys, 'platform', 'darwin'), \
                patch.dict(sys.modules, {'AppKit': appkit, 'Quartz': self.mac_quartz()}), \
                patch.object(capsule, '_window_geometry', return_value=(320, 180, 260, 56)), \
                patch.object(capsule, '_set_window_frame'), \
                patch.object(capsule, '_cocoa_call', side_effect=lambda action: action()):
            a._mac_drag.install()
            yield a

    def test_mac_drag_follows_the_mouse_itself_and_stops_where_let_go(self):
        # Through the page and the bridge a busy Mac left the window behind, and the moves
        # still queued at the release were dropped: it stopped halfway (user's recording, 2026-11-10).
        handlers = []
        appkit = self.mac_appkit(handlers)
        with self.mac_window(appkit) as a:
            moved = a._window.native.setFrameTopLeftPoint_
            handlers[0](self.mac_event(1, 500, 200))
            a.set_dragging(True, 500, 200)
            # The page's moves (WebKit may rebase them across displays) move nothing now.
            a.move_drag(-2000, 18000)
            moved.assert_not_called()
            handlers[0](self.mac_event(6, 510, 190))
            moved.assert_called_with((330, 730))
            handlers[0](self.mac_event(6, 900, 700))  # far and fast: the window keeps up
            moved.assert_called_with((720, 220))
            handlers[0](self.mac_event(2, 910, 690))  # let go here
            moved.assert_called_with((730, 230))
            handlers[0](self.mac_event(6, 990, 650))  # the mouse moves on: the window stays
            self.assertEqual(moved.call_count, 3)
            a.set_dragging(False, 2000, 2000)  # the page's late mouse-up
        self.assertEqual(a._placement.dragged.call_args.args[2], (910, 690))

    def test_a_mac_drag_whose_start_comes_late_keeps_the_grabbed_point_under_the_mouse(self):
        # The page's drag start crosses the same busy bridge: the mouse is already far along,
        # or even let go, when it comes. The window still goes by the press.
        handlers = []
        appkit = self.mac_appkit(handlers)
        with self.mac_window(appkit) as a:
            moved = a._window.native.setFrameTopLeftPoint_
            handlers[0](self.mac_event(1, 500, 200))
            handlers[0](self.mac_event(6, 700, 500))
            moved.assert_not_called()  # not a drag until the page says so (it may be a click)
            a.set_dragging(True, 500, 200)
            moved.assert_called_once_with((520, 420))
            handlers[0](self.mac_event(2, 910, 690))
            moved.assert_called_with((730, 230))
            a.set_dragging(False, 910, 690)
            self.assertEqual(a._placement.dragged.call_args.args[2], (910, 690))
            # Started only after the release: straight to where it was let go.
            a._placement.dragged.reset_mock()
            moved.reset_mock()
            a._window.native.frame.return_value = types.SimpleNamespace(
                origin=types.SimpleNamespace(x=730, y=900 - 230 - 56), size=types.SimpleNamespace(width=260, height=56))
            handlers[0](self.mac_event(1, 910, 690))
            handlers[0](self.mac_event(6, 400, 800))
            handlers[0](self.mac_event(2, 300, 870))
            a.set_dragging(True, 910, 690)
            moved.assert_called_once_with((120, 490))
            a.set_dragging(False, 300, 870)
            self.assertEqual(a._placement.dragged.call_args.args[2], (300, 870))

    def test_a_new_press_ends_a_mac_drag_the_page_has_not_ended(self):
        handlers = []
        appkit = self.mac_appkit(handlers)
        with self.mac_window(appkit) as a:
            moved = a._window.native.setFrameTopLeftPoint_
            handlers[0](self.mac_event(1, 500, 200))
            a.set_dragging(True, 500, 200)
            handlers[0](self.mac_event(6, 600, 300))
            handlers[0](self.mac_event(1, 640, 330, window=9))  # a dialog's press: not the capsule's
            handlers[0](self.mac_event(6, 620, 310))
            moved.assert_called_with((440, 610))
            handlers[0](self.mac_event(1, 700, 400))
            handlers[0](self.mac_event(6, 800, 500))
            self.assertEqual(moved.call_count, 2)
            a.set_dragging(False)
            self.assertEqual(a._placement.dragged.call_args.args[2], (620, 310))
            # That press was never started by the page; one start per press.
            self.assertEqual(a._mac_drag.start()[:2], (700, 400))
            self.assertIsNone(a._mac_drag.start())

    def test_mac_drag_follows_the_page_when_the_monitor_cannot_be_added(self):
        appkit = self.mac_appkit([])
        appkit.NSEvent.addLocalMonitorForEventsMatchingMask_handler_.side_effect = RuntimeError("no monitor")
        with self.mac_window(appkit) as a, \
                patch.object(capsule, '_window_geometry', return_value=(330, 170, 350, 219)), \
                patch.object(capsule, '_mac_pointer', side_effect=[(500, 200), (510, 190), (560, 180)]), \
                patch.object(capsule, '_mac_button_held', side_effect=[True, False]):
            a.set_dragging(True, 500, 200)
            a.move_drag(510, 190)
            a.set_dragging(False, 560, 180)
        a._window.native.setFrameTopLeftPoint_.assert_called_once_with((340, 740))
        self.assertEqual(a._placement.dragged.call_args.args[2], (510, 190))

    def test_a_listed_paper_opens_its_doi_page_and_nothing_else(self):
        a = api()
        with patch("webbrowser.open", return_value=True) as browse:
            self.assertEqual(a.open_article("10.1364/ol.621126"), "已在浏览器打开这篇文章")
            browse.assert_called_once_with("https://doi.org/10.1364/ol.621126")
            browse.reset_mock()
            self.assertEqual(a.open_article("10.1016/s0140-6736(75)92262-x"), "已在浏览器打开这篇文章")
            browse.assert_called_once_with("https://doi.org/10.1016/s0140-6736(75)92262-x")
            browse.reset_mock()
            for bad in ("", "javascript:alert(1)", "https://evil.example/10.1/x", "10.1/x y", None):
                self.assertEqual(a.open_article(bad), "打开失败：不是有效的 DOI")
            browse.assert_not_called()
        summary = pv.summary_view({"failures": [
            {"cls": "no_access", "reason": "学校没有订阅", "title": "A", "journal": "J", "doi": "10.1000/a"},
            {"cls": "no_access", "reason": "学校没有订阅", "title": "B", "journal": "J", "doi": "not a doi"}]})
        self.assertEqual([p["doi"] for p in summary["groups"][0]["papers"]], ["10.1000/a", ""])

    def test_windows_release_keeps_the_window_where_it_was_let_go(self):
        a = api()
        a._window = MagicMock()
        with patch.object(capsule.sys, 'platform', 'win32'), \
                patch.object(capsule, '_window_scale', return_value=1.25), \
                patch.object(capsule, '_window_geometry', return_value=(400, 300, 260, 56)), \
                patch.object(capsule, '_windows_pointer', side_effect=[(1000, 500), (1050, 480), (1200, 420)]), \
                patch.object(capsule, '_windows_button_held', side_effect=[True, False]), \
                patch.object(capsule, '_set_window_frame'):
            a.set_dragging(True, 800, 400)
            a.move_drag(840, 384)
            a.set_dragging(False, 960, 336)
        a._window.move.assert_called_once_with(440, 284)
        self.assertEqual(a._placement.dragged.call_args.args[2], (1050 / 1.25, 480 / 1.25))

    def test_windows_drop_uses_physical_pointer_after_a_dpi_change(self):
        with TemporaryDirectory() as directory:
            placement = capsule.Placement(Path(directory) / "capsule.json", "top")
            a = api(placement=placement)
            a._window = MagicMock()
            screens = [ScreenArea('main', capsule.Rect(0, 0, 1280, 720), capsule.Rect(0, 0, 1280, 690)),
                       ScreenArea('left', capsule.Rect(-1280, 0, 1280, 720), capsule.Rect(-1280, 0, 1280, 690))]
            scale = 1.25
            def move(x, y):
                nonlocal scale
                self.assertEqual((x, y), (-14, 288))
                scale = 1.5
            a._window.move.side_effect = move
            with patch.object(capsule.sys, 'platform', 'win32'), \
                    patch.object(capsule, '_window_scale', side_effect=lambda window: scale), \
                    patch.object(capsule, '_windows_pointer', side_effect=[(1100, 400), (-8, 400)]), \
                    patch.object(capsule, '_windows_button_held', return_value=True), \
                    patch.object(capsule, '_screen_areas', return_value=screens), \
                    patch.object(capsule, '_window_geometry', side_effect=[(872, 288, 260, 56), (-200, 240, 260, 56)]), \
                    patch.object(capsule, '_set_window_frame') as frame:
                a.set_dragging(True, 800, 200)
                a.set_dragging(False, 9000, -4000)  # WebView coordinates were rebased
                frame.assert_called_once_with(a._window, capsule.Rect(-260, 240, 260, 56))
            self.assertEqual(placement.screen.name, 'left')

    def test_atomic_animation_ignores_stale_frames_and_returns_home(self):
        with TemporaryDirectory() as directory, self.generic_window():
            placement = capsule.Placement(Path(directory) / 'capsule.json', 'top')
            a = api(placement=placement)
            a._window = MagicMock(x=10, y=30, width=260, height=56)
            def apply(window, frame):
                window.x, window.y, window.width, window.height = frame.x, frame.y, frame.width, frame.height
            with patch.object(capsule, '_set_window_frame', side_effect=apply) as native:
                plan = a.begin_layout(True, 350, 320, 1)
                self.assertEqual((plan['vertical'], plan['horizontal']), ('down', 'right'))
                a.resize(350, 320, 0.5, 1)
                self.assertEqual(native.call_args.args[1], capsule.Rect(10, 30, 305, 188))
                a.resize(350, 320, 1, 1)
                a.finish_layout(1)
                a.begin_layout(True, 350, 550, 2)  # settings keeps the same home/direction
                a.resize(350, 550, 1, 2)
                a.finish_layout(2)
                a.begin_layout(False, 260, 56, 3)
                a.resize(350, 550, 1, 2)  # stale page animation
                a.finish_layout(2)
                a.resize(260, 56, 1, 3)
                a.finish_layout(3)
                self.assertEqual(native.call_args.args[1], capsule.Rect(10, 30, 260, 56))
                self.assertFalse(placement.expanded)
                self.assertEqual(json.loads(placement.path.read_text())['x'], 10)



class IntegrationTests(unittest.TestCase):
    def test_checked_supplements_keep_their_explanation_in_the_completed_card(self):
        state = running(status="done", content="supplements", part="supplements",
                        stage="supplements_checked", phase="已检查，页面未列出补充材料")
        self.assertEqual(pv.view(state, NOW)["completion_detail"], state["phase"])
        self.assertEqual(pv.view(running(), NOW)["completion_detail"], "")

    def test_old_window_cannot_remove_another_windows_lock(self):
        with TemporaryDirectory() as directory:
            lock = Path(directory) / "bar.pid"
            with patch.object(pv, "_lock_path", return_value=lock):
                lock.write_text(str(os.getpid() + 1))
                pv.release_window_lock()
                self.assertTrue(lock.exists())
                lock.write_text(str(os.getpid()))
                pv.release_window_lock()
                self.assertFalse(lock.exists())

    def test_windows_rounding_preserves_a_64_bit_window_handle(self):
        import ctypes
        from ctypes import wintypes
        window = MagicMock()
        window.native.Handle.ToInt64.return_value = 0x100000001
        dll = MagicMock()
        with patch.object(ctypes, "WinDLL", return_value=dll, create=True):
            native_window._round_windows_corners(window)
        window.native.Handle.ToInt32.assert_not_called()
        self.assertEqual(dll.DwmSetWindowAttribute.call_args.args[0], 0x100000001)
        self.assertEqual(dll.DwmSetWindowAttribute.argtypes[0], wintypes.HWND)


class PlacementTests(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.path = Path(tmp.name) / "capsule.json"
        self.screens = [ScreenArea("main", capsule.Rect(0, 0, 1440, 900), capsule.Rect(0, 24, 1440, 830))]

    def test_default_corners_and_work_area(self):
        self.assertEqual(capsule.Placement(self.path, "top").start(self.screens, (260, 56)), (1160, 44))
        self.assertEqual(capsule.Placement(self.path, "bottom").start(self.screens, (260, 56)), (1160, 788))
        self.screens[0] = ScreenArea('main', capsule.Rect(0, 0, 1440, 900), capsule.Rect(0, 70, 1440, 710))
        self.assertEqual(capsule.Placement(self.path, "top").start(self.screens, (260, 56))[1], 70)
        self.assertEqual(capsule.Placement(self.path, "bottom").start(self.screens, (260, 56))[1], 724)

    def test_card_opens_down_and_away_from_the_nearer_side_and_collapses_home(self):
        # The work area ends at 854, so a 300 px card fits below a pill at
        # y <= 554; sideways it opens away from the half the pill is in.
        for x, y, direction in [(0, 24, ('down', 'right')), (1180, 24, ('down', 'left')),
                                (0, 798, ('up', 'right')), (1180, 798, ('up', 'left')),
                                (590, 24, ('down', 'left')), (589, 24, ('down', 'right')),
                                (590, 798, ('up', 'left')),
                                (0, 411, ('down', 'right')), (1180, 411, ('down', 'left')),
                                (1180, 554, ('down', 'left')), (1180, 555, ('up', 'left')),
                                (200, 300, ('down', 'right')), (900, 300, ('down', 'left'))]:
            with self.subTest(x=x, y=y):
                p = capsule.Placement(self.path, 'top')
                home = capsule.Rect(x, y, 260, 56)
                p.begin(True, home, self.screens)
                card = p.target(350, 300, True)
                self.assertEqual(p.direction, direction)
                self.assertEqual(card.y if direction[0] == 'down' else card.bottom, home.y if direction[0] == 'down' else home.bottom)
                self.assertEqual(card.right if direction[1] == 'left' else card.x, home.right if direction[1] == 'left' else home.x)
                p.finish(True, card)
                p.begin(True, card, self.screens)
                settings = p.target(350, 600, True)
                self.assertEqual(p.direction, direction)
                self.assertGreaterEqual(settings.x, 0)
                self.assertGreaterEqual(settings.y, 24)
                self.assertLessEqual(settings.right, 1440)
                self.assertLessEqual(settings.bottom, 854)
                p.begin(False, settings, self.screens)
                self.assertEqual(p.target(260, 56, False), home)
                p.finish(False, home)
                self.assertFalse(p.expanded)

    def test_clamping_does_not_overwrite_home_or_drift_after_repeated_expansions(self):
        p = capsule.Placement(self.path, 'top')
        home = capsule.Rect(600, 440, 260, 56)
        for _ in range(4):
            p.begin(True, home, self.screens)
            large = p.target(1000, 800, True)
            self.assertEqual(large.y, 24)
            p.finish(True, large)
            p.begin(False, large, self.screens)
            self.assertEqual(p.target(260, 56, False), home)
            p.finish(False, home)
        self.assertEqual(capsule.Placement(self.path, 'top').start(self.screens, (260, 56)), (600, 440))

    def test_oversized_page_is_limited_to_work_area(self):
        p = capsule.Placement(self.path, 'top')
        p.begin(True, capsule.Rect(100, 50, 260, 56), self.screens)
        self.assertEqual(p.target(2000, 1500, True), self.screens[0].work)

    def test_legacy_top_and_bottom_positions_migrate_on_next_save(self):
        for corner, edge in [('top', 200), ('bottom', 256)]:
            self.path.write_text(json.dumps({'corner': corner, 'right': 560, 'edge': edge}))
            p = capsule.Placement(self.path, 'top')
            self.assertEqual(p.start(self.screens, (260, 56)), (300, 200))
            p.save()
            self.assertEqual(json.loads(self.path.read_text())['version'], 2)

    def test_invalid_or_disconnected_saved_position_uses_default(self):
        for data in [{'corner':'top','right':-9000,'edge':100}, {'version':2,'x':'bad'},
                     {'corner':'top','right':float('nan'),'edge':100}, [], {'version':2,'x':0,'y':0,'width':0,'height':56}]:
            self.path.write_text(json.dumps(data))
            self.assertEqual(capsule.Placement(self.path, 'top').start(self.screens, (260, 56)), (1160, 44))

    def test_negative_secondary_monitor_survives_restart_and_work_area_changes(self):
        extra = ScreenArea('secondary', capsule.Rect(-1600, -200, 1600, 1000), capsule.Rect(-1600, -176, 1600, 920))
        screens = self.screens + [extra]
        p = capsule.Placement(self.path, 'top')
        p.begin(False, capsule.Rect(-1200, -100, 260, 56), screens)
        p.finish(False, p.home)
        restored = capsule.Placement(self.path, 'top')
        self.assertEqual(restored.start(screens, (260, 56)), (-1200, -100))
        self.assertEqual(restored.screen.name, 'secondary')
        self.assertEqual(capsule.Placement(self.path, 'top').start(self.screens, (260, 56)), (1160, 44))

    def test_drag_reanchors_an_open_card_at_the_new_edge(self):
        p = capsule.Placement(self.path, 'top')
        p.begin(True, capsule.Rect(1180, 798, 260, 56), self.screens)
        for after, expected, home in [
                (capsule.Rect(0,24,350,300), ('down','right'), capsule.Rect(0,24,260,56)),
                (capsule.Rect(1090,554,350,300), ('up','left'), capsule.Rect(1180,798,260,56))]:
            p.dragged(after,self.screens)
            self.assertEqual(p.direction,expected)
            self.assertEqual(p.home,home)
            self.assertEqual(p.target(350,300,True),after)
            p.begin(True,after,self.screens)
            self.assertEqual(p.direction,expected)  # settings updates do not flip it
            self.assertEqual(p.target(260,56,False),home)

    def test_expanded_drag_to_above_left_monitor_uses_its_work_area(self):
        p = capsule.Placement(self.path,'top')
        p.begin(True,capsule.Rect(1180,798,260,56),self.screens)
        secondary=ScreenArea('other',capsule.Rect(-1600,-1000,1600,1000),
                                     capsule.Rect(-1600,-976,1600,920))
        screens=self.screens+[secondary]
        after=capsule.Rect(-1600,-976,350,300)
        p.dragged(after,screens)
        self.assertEqual(p.screen.name,'other')
        self.assertEqual(p.direction,('down','right'))
        self.assertEqual(p.target(350,300,True),after)
        p.begin(False,after,screens)
        self.assertEqual(p.target(260,56,False),capsule.Rect(-1600,-976,260,56))
        restored=capsule.Placement(self.path,'top')
        self.assertEqual(restored.start(screens,(260,56)),(-1600,-976))

    def test_near_all_four_edges_snaps_only_the_relevant_axis(self):
        for x, y, sx, sy in [(9, 300, 0, 300), (1080, 300, 1090, 300),
                             (400, 34, 400, 24), (400, 543, 400, 554),
                             (400, 300, 400, 300)]:
            with self.subTest(x=x, y=y):
                p = capsule.Placement(self.path, 'top')
                p.begin(True, capsule.Rect(600, 440, 260, 56), self.screens)
                card = p.dragged(capsule.Rect(x, y, 350, 300), self.screens)
                self.assertEqual(card, capsule.Rect(sx, sy, 350, 300))
                self.assertEqual(p.target(350, 300, True), card)

    def test_display_seam_uses_the_display_holding_most_of_the_card(self):
        screens = self.screens + [ScreenArea(
            'left', capsule.Rect(-1200, 0, 1200, 900), capsule.Rect(-1200, 24, 1200, 830))]
        p = capsule.Placement(self.path, 'top')
        p.begin(True, capsule.Rect(600, 440, 260, 56), screens)
        # The pointer has crossed the seam, but the card has not.
        card = p.dragged(capsule.Rect(-14, 300, 350, 300), screens, (-4, 315))
        self.assertEqual(p.screen.name, 'main')
        self.assertEqual(card, capsule.Rect(0, 300, 350, 300))
        card = p.dragged(capsule.Rect(-300, 300, 350, 300), screens, (-250, 315))
        self.assertEqual(p.screen.name, 'left')
        self.assertEqual(card, capsule.Rect(-350, 300, 350, 300))
        self.assertEqual(p.target(470, 500, True).right, 0)
        self.assertEqual(p.target(190, 48, False).right, 0)

    def test_pill_released_at_the_top_of_a_display_under_another_docks_to_its_top(self):
        # A MacBook with a wider display above it; the menu bar is 38 px.
        screens = [ScreenArea('1', capsule.Rect(0, 0, 1512, 982), capsule.Rect(0, 38, 1512, 944)),
                   ScreenArea('2', capsule.Rect(0, -1080, 1920, 1080), capsule.Rect(0, -1080, 1920, 1080))]
        for pill_y, pointer_y in [(-20, -5), (-20, 20), (10, 30)]:
            with self.subTest(pill_y=pill_y, pointer_y=pointer_y):
                p = capsule.Placement(self.path, 'top')
                p.begin(False, capsule.Rect(1300, 400, 124, 59), screens)
                p.dragged(capsule.Rect(1300, pill_y, 124, 59), screens, (1360, pointer_y))
                self.assertEqual((p.screen.name, p.edges, p.home.y), ('1', (0, -1), 38))
                p.finish(False, p.home)
                p.begin(True, p.home, screens)
                self.assertEqual(p.target(350, 300, True), capsule.Rect(1074, 38, 350, 300))
        p = capsule.Placement(self.path, 'top')
        p.begin(False, capsule.Rect(1300, 400, 124, 59), screens)
        p.dragged(capsule.Rect(1300, -45, 124, 59), screens, (1360, -30))
        self.assertEqual((p.screen.name, p.edges, p.home.y), ('2', (0, 1), -59))

    def test_pill_keeps_the_side_nearest_the_screen_edge_when_its_width_changes(self):
        for x, fixed in [(1100, 'right'), (200, 'x')]:
            with self.subTest(x=x):
                p = capsule.Placement(self.path, 'top')
                home = capsule.Rect(x, 300, 180, 56)
                p.begin(True, home, self.screens)
                card = p.target(350, 300, True)
                self.assertEqual(getattr(card, fixed), getattr(home, fixed))
                p.begin(False, card, self.screens)
                pill = p.target(124, 56, False)
                self.assertEqual(getattr(pill, fixed), getattr(home, fixed))
                self.assertEqual(pill.y, home.y)
                p.finish(False, pill)
                p.begin(False, pill, self.screens)
                wider = p.target(260, 56, False)
                self.assertEqual(getattr(wider, fixed), getattr(home, fixed))

    def test_expanded_card_can_drop_at_every_height_along_either_side(self):
        work = self.screens[0].work
        for edge, x in [(-1, 0), (1, 1090)]:
            for grab_x in (x + (10 if edge == -1 else 340), x + 175):
                for y in (*range(52, 826, 11), 826):
                    with self.subTest(edge=edge, x=grab_x, y=y):
                        p = capsule.Placement(self.path, 'top')
                        p.begin(True, capsule.Rect(600, 440, 260, 56), self.screens)
                        card = p.dragged(capsule.Rect(x, y - 18, 350, 300), self.screens, (grab_x, y))
                        self.assertEqual(p.edges, (edge, 0))
                        self.assertEqual(p.target(350, 300, True), card)
                        p.begin(False, card, self.screens)
                        pill = p.target(260, 56, False)
                        # The top corner, unless there is no room to open down from the
                        # bottom one (card bottom past 854 - 300 + 56).
                        if card.bottom > 610:
                            self.assertEqual(pill.bottom, card.bottom)
                        else:
                            self.assertEqual(pill.y, card.y)
                        self.assertEqual(pill.x, work.x if edge == -1 else work.right - 260)
                        p.finish(False, pill)
                        p.begin(True, pill, self.screens)
                        self.assertEqual(p.target(350, 300, True), card)  # opens back where it was dropped
                        p.finish(False, p.target(260, 56, False))
                        self.assertEqual(p.home, pill)

    def test_expanded_card_snaps_only_the_edge_indicated_by_release(self):
        p = capsule.Placement(self.path, 'top')
        p.begin(True, capsule.Rect(600, 440, 260, 56), self.screens)
        # The tall card extends off the bottom, but the release is along
        # the left edge, not in the corner.
        card = p.dragged(capsule.Rect(8, 690, 350, 300), self.screens, (120, 715))
        self.assertEqual(card, capsule.Rect(0, 554, 350, 300))
        self.assertEqual(p.edges, (-1, 0))
        # As low as it goes: the pill stays at the card's bottom.
        self.assertEqual(p.target(260, 56, False), capsule.Rect(0, 798, 260, 56))

    def test_card_dropped_low_collapses_into_its_bottom_corner(self):
        """The user's recording (2026-11-10): an open card let go a little above the
        bottom edge, not docked there, collapsed up to its top corner."""
        for card_y, pill_y in [(520, 764), (440, 684), (311, 555), (310, 310), (100, 100)]:
            with self.subTest(card_y=card_y):
                p = capsule.Placement(self.path, 'top')
                p.begin(True, capsule.Rect(600, 440, 260, 56), self.screens)
                card = p.dragged(capsule.Rect(300, card_y, 350, 300), self.screens, (475, card_y + 20))
                self.assertEqual((card, p.edges), (capsule.Rect(300, card_y, 350, 300), (0, 0)))
                self.assertEqual(p.target(350, 300, True), card)  # still open: no move
                p.begin(False, card, self.screens)
                pill = p.target(260, 56, False)
                self.assertEqual(pill, capsule.Rect(300, pill_y, 260, 56))
                p.finish(False, pill)
                p.begin(True, pill, self.screens)
                self.assertEqual(p.target(350, 300, True), card)

    def test_card_dropped_on_the_top_edge_collapses_into_its_outer_corner(self):
        # Grabbed in the middle of its header, not at a corner.
        for x, pill_x in [(300, 300), (900, 990)]:
            with self.subTest(x=x):
                p = capsule.Placement(self.path, 'top')
                p.begin(True, capsule.Rect(600, 440, 260, 56), self.screens)
                card = p.dragged(capsule.Rect(x, 30, 350, 300), self.screens, (x + 175, 45))
                self.assertEqual(card, capsule.Rect(x, 24, 350, 300))
                p.begin(False, card, self.screens)
                pill = p.target(260, 56, False)
                self.assertEqual(pill, capsule.Rect(pill_x, 24, 260, 56))
                p.finish(False, pill)
                p.begin(True, pill, self.screens)
                self.assertEqual(p.target(350, 300, True), card)

    def test_right_and_bottom_stay_attached_when_the_pill_changes_size_or_restarts(self):
        p = capsule.Placement(self.path, 'bottom')
        p.begin(True, capsule.Rect(600, 440, 260, 56), self.screens)
        p.dragged(capsule.Rect(1081, 546, 350, 300), self.screens)
        pill = p.target(200, 48, False)
        self.assertEqual(pill, capsule.Rect(1240, 806, 200, 48))
        p.finish(False, pill)
        smaller = [ScreenArea('main', capsule.Rect(0, 0, 1280, 800),
                                     capsule.Rect(0, 30, 1280, 714))]
        restored = capsule.Placement(self.path, 'bottom')
        self.assertEqual(restored.start(smaller, (260, 56)), (1080, 696))
        self.assertEqual(restored.target(360, 200, True), capsule.Rect(920, 544, 360, 200))

    def test_saved_measured_pill_size_and_windows_dpi_survive_restart(self):
        p = capsule.Placement(self.path, 'bottom')
        p.scale = 1.25
        home = capsule.Rect(900, 700, 200, 40)
        p.begin(False, home, self.screens)
        p.finish(False, home)
        same = capsule.Placement(self.path, 'bottom')
        self.assertEqual(same.start(self.screens, (260,56), 1.25), (900,700))
        self.assertEqual(same.home, home)
        changed = capsule.Placement(self.path, 'bottom')
        changed.start(self.screens, (260,56), 1.5)
        self.assertEqual(changed.home.x, 750)
        self.assertEqual(changed.home.width, 200)
        same.rescale(1.5)
        self.assertEqual(same.home.x, 750)
        self.assertEqual(same.home.height, 40)

    def test_interrupted_collapse_keeps_original_corner_until_it_finishes(self):
        p = capsule.Placement(self.path, 'top')
        home = capsule.Rect(0, 24, 260, 56)
        p.begin(True, home, self.screens)
        card = p.target(350,500,True)
        p.begin(False,card,self.screens)
        partial = capsule.Rect(0,24,300,250)
        p.begin(True,partial,self.screens)
        self.assertEqual(p.home,home)
        self.assertEqual(p.direction,('down','right'))
        self.assertEqual(p.target(260,56,False),home)



class _Now:
    """threading.Thread stand-in that runs its target at once."""

    def __init__(self, target, args=(), daemon=None):
        self.target, self.args = target, args

    def start(self):
        self.target(*self.args)


class NotifierTests(unittest.TestCase):
    def test_windows_notification_failure_is_logged_without_native_error_output(self):
        from paper_search_school.settings import user_settings
        failure = capsule.subprocess.CalledProcessError(1, 'powershell', stderr='private native output')
        with patch.object(user_settings, 'notify_enabled', return_value=True), \
                patch.object(capsule.sys, 'platform', 'win32'), \
                patch.object(capsule, 'os', types.SimpleNamespace(name='nt', environ={})), \
                patch.object(capsule.subprocess, 'run', side_effect=failure) as run, \
                self.assertLogs(capsule.__name__, level='WARNING') as logs:
            capsule.notify('PaperSearch', '需要处理', {})
        self.assertTrue(run.call_args.kwargs['check'])
        self.assertIn('CalledProcessError', logs.output[0])
        self.assertNotIn('private native output', logs.output[0])

    def observe(self, notifier, prompts, enabled=True):
        from paper_search_school.settings import user_settings

        state = running(attention={k: {"message": m, "since": s} for k, (m, s) in prompts.items()})
        with patch.object(capsule.threading, "Thread", _Now), \
             patch.object(user_settings, "notify_enabled", return_value=enabled):
            notifier.observe(state)

    def test_once_per_prompt(self):
        sent = []
        n = capsule.Notifier(send=lambda title, body, state: sent.append(body))
        self.observe(n, {"a": ("请在浏览器里登录学校", "t1")})
        self.observe(n, {"a": ("请在浏览器里登录学校", "t1")})
        self.observe(n, {"a": ("请在浏览器窗口完成安全验证", "t2")})
        self.assertEqual(sent, ["请在浏览器里登录学校", "请在浏览器窗口完成安全验证"])

    def test_switched_off(self):
        sent = []
        n = capsule.Notifier(send=lambda title, body, state: sent.append(body))
        self.observe(n, {"a": ("请在浏览器里登录学校", "t1")}, enabled=False)
        self.assertEqual(sent, [])

    def test_enable_during_an_existing_prompt_sends_once_and_keeps_the_amber_reminder(self):
        sent = []
        n = capsule.Notifier(send=lambda title, body, state: sent.append(body))
        prompts = {"a": ("请在浏览器里登录学校", "t1")}
        self.observe(n, prompts, enabled=False)
        self.observe(n, prompts, enabled=True)
        self.observe(n, prompts, enabled=True)
        self.assertEqual(sent, ["请在浏览器里登录学校"])
        self.observe(n, prompts, enabled=False)
        state = running(attention={'a':{'message':prompts['a'][0],'since':'t1'}})
        self.assertEqual(pv.view(state, NOW)['tone'], 'warn')
        self.assertEqual(sent, ["请在浏览器里登录学校"])

    def test_new_run_is_not_deduplicated_against_an_old_prompt(self):
        from paper_search_school.settings import user_settings

        sent = []
        notifier = capsule.Notifier(send=lambda title, body, state: sent.append(state['run_id']))
        state = running(attention={'a': {'message': '请登录学校', 'since': 'same-second'}})
        with patch.object(capsule.threading, 'Thread', _Now), \
                patch.object(user_settings, 'notify_enabled', return_value=True), \
                patch('paper_search_school.ui.progress_macos.clear_notifications') as clear:
            notifier.observe(state)
            notifier.observe({**state, 'run_id': 'r2'})
        self.assertEqual(sent, ['r1', 'r2'])
        if sys.platform == 'darwin':
            clear.assert_called_once()


class WindowsGeometryTests(unittest.TestCase):
    def test_work_areas_include_negative_monitors_and_scale_like_the_window(self):
        import ctypes

        user = MagicMock()
        user.MonitorFromWindow.return_value = 2
        def info(handle, pointer):
            value = pointer._obj
            value.szDevice = 'main' if handle == 1 else 'secondary'
            value.rcMonitor = (0, 0, 1920, 1080) if handle == 1 else (-1920, -300, 0, 780)
            value.rcWork = (0, 0, 1920, 1040) if handle == 1 else (-1920, -260, 0, 780)
            value.dwFlags = int(handle == 1)
            return True
        user.GetMonitorInfoW.side_effect = info
        user.EnumDisplayMonitors.side_effect = lambda dc, rect, callback, data: (
            callback(1, None, None, 0) and callback(2, None, None, 0))
        for scale in (1.25, 1.5):
            with self.subTest(scale=scale), patch.object(capsule.sys, 'platform', 'win32'), \
                    patch.object(ctypes, 'windll', types.SimpleNamespace(user32=user), create=True), \
                    patch.object(ctypes, 'WINFUNCTYPE', ctypes.CFUNCTYPE, create=True):
                window = MagicMock()
                window.native._scale = scale
                window.native.Handle.ToInt64.return_value = 0x100000001
                areas = native_window._windows_screen_areas(window)
                self.assertEqual(areas[0].name, 'secondary')
                self.assertEqual(areas[0].work, capsule.Rect(-1920/scale, -260/scale, 1920/scale, 1040/scale))
                self.assertEqual(areas[1].work.height, 1040/scale)
                user.MonitorFromWindow.assert_called_with(0x100000001, 2)

    def test_animation_and_drag_keep_dpi_and_anchor_without_activating_the_window(self):
        import ctypes
        from webview.window import FixPoint

        class Event(list):
            def __iadd__(self, callback):
                self.append(callback)
                return self

            def __isub__(self, callback):
                self.remove(callback)
                return self

        user = MagicMock()
        user.GetWindowLongPtrW.return_value = 0x0008
        before = Event()
        native = MagicMock(_scale=1.25, Width=325, Height=70,
                           Location=types.SimpleNamespace(X=500, Y=200))
        native.Handle.ToInt64.return_value = 100
        native.Activated = Event()
        native.Shown = Event([native.on_shown])
        window = types.SimpleNamespace(native=native, events=types.SimpleNamespace(before_show=before, shown=MagicMock()))
        with patch.object(capsule.sys, 'platform', 'win32'), \
                patch.object(native_window, 'os', types.SimpleNamespace(name='nt')), \
                patch.object(ctypes, 'windll', types.SimpleNamespace(user32=user), create=True):
            native_window._prepare_nonactivating_start(window)
            before[0]()
        native.resize(200, 40, FixPoint.EAST | FixPoint.SOUTH)
        user.SetWindowPos.assert_called_with(100, None, 575, 220, 250, 50, 0x0054)
        native.move(120, 80)
        user.SetWindowPos.assert_called_with(100, None, 150, 100, 0, 0, 0x0055)
        for scale in (1.25, 1.5):
            native._scale = scale
            window._capsule_set_frame(capsule.Rect(-400, 24, 350, 300))
            user.SetWindowPos.assert_called_with(100, None, round(-400*scale), round(24*scale),
                                                round(350*scale), round(300*scale), 0x0014)
        user.SetForegroundWindow.assert_not_called()
        native.Shown[0]()
        user.SetForegroundWindow.assert_not_called()
        self.assertEqual(native.Activated, [])
        window._capsule_activate_on_input()
        user.SetWindowLongPtrW.assert_called_with(100, -20, 0x0008)
        user.SetForegroundWindow.assert_called_once_with(100)
        window._capsule_activate_on_input()
        user.SetForegroundWindow.assert_called_once_with(100)


class MacGeometryTests(unittest.TestCase):
    def test_visible_frame_converts_cocoa_coordinates_using_primary_screen_top(self):
        def frame(x, y, w, h):
            return types.SimpleNamespace(origin=types.SimpleNamespace(x=x, y=y),
                                         size=types.SimpleNamespace(width=w, height=h))
        main = MagicMock()
        main.frame.return_value = frame(0, 0, 1440, 900)
        main.visibleFrame.return_value = frame(0, 50, 1440, 826)
        main.deviceDescription.return_value = {'NSScreenNumber': 1}
        extra = MagicMock()
        extra.frame.return_value = frame(-1600, 100, 1600, 1000)
        extra.visibleFrame.return_value = frame(-1600, 100, 1600, 976)
        extra.deviceDescription.return_value = {'NSScreenNumber': 2}
        appkit = MagicMock()
        appkit.NSScreen.screens.return_value = [main, extra]
        appkit.NSMakeRect.side_effect = lambda *args: args
        with patch.object(capsule.sys, 'platform', 'darwin'), patch.dict(sys.modules, {'AppKit': appkit}), \
                patch.object(native_window, '_cocoa_call', side_effect=lambda action: action()):
            areas = native_window._screen_areas(MagicMock())
            self.assertEqual(areas[0].work, capsule.Rect(0, 24, 1440, 826))
            self.assertEqual(areas[1].work, capsule.Rect(-1600, -176, 1600, 976))
            window = MagicMock()
            native_window._set_window_frame(window, capsule.Rect(-1200, -100, 350, 500))
            window.native.setFrame_display_.assert_called_once_with((-1200, 500, 350, 500), True)
            window.native.makeKeyAndOrderFront_.assert_not_called()

    def test_a_window_not_yet_on_a_screen_reads_its_moves_against_the_primary_screen(self):
        """pywebview read a moved window's screen, found none for one remembered on a
        second display, and the capsule never opened (2026-11-07)."""
        def frame(x, y, w, h):
            return types.SimpleNamespace(origin=types.SimpleNamespace(x=x, y=y),
                                         size=types.SimpleNamespace(width=w, height=h))
        primary, upper = MagicMock(), MagicMock()
        primary.frame.return_value = frame(0, 0, 1512, 982)
        upper.frame.return_value = frame(0, 982, 1920, 1080)
        appkit = MagicMock()
        appkit.NSScreen.screens.return_value = [primary, upper]
        ns_window = MagicMock()
        ns_window.frame.return_value = frame(1620, 1977, 278, 60)
        ns_window.screen.return_value = None
        with patch.dict(sys.modules, {'AppKit': appkit}):
            self.assertEqual(native_window._moved_origin(ns_window), (1620, 982 - 60 - 1977))
            ns_window.screen.return_value = upper
            self.assertEqual(native_window._moved_origin(ns_window), (1620, 1080 - 60 - 1977))


class StartTests(unittest.TestCase):
    def setUp(self):
        screens = patch.object(capsule, '_screen_areas', return_value=[ScreenArea(
            'main', capsule.Rect(0, 0, 1440, 900), capsule.Rect(0, 24, 1440, 830))])
        screens.start()
        self.addCleanup(screens.stop)
        scale = patch.object(capsule, "_window_scale", return_value=1.0)
        scale.start()
        self.addCleanup(scale.stop)
        quiet_start = patch.object(capsule, "_prepare_nonactivating_start")
        quiet_start.start()
        self.addCleanup(quiet_start.stop)
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        # main() holds the window's claim for the rest of the process: let it go before the folder.
        self.addCleanup(pv.release_window_claim)
        env = patch.dict(os.environ, {"SCHOOL_DATA_DIR": tmp.name})
        env.start()
        self.addCleanup(env.stop)
        # Lifecycle unit tests must not register a real app or touch macOS settings.
        for name in ('install_notification_handler', 'close'):
            native_notifications = patch('paper_search_school.ui.progress_macos.' + name)
            native_notifications.start()
            self.addCleanup(native_notifications.stop)

    def test_without_pywebview_there_is_no_window_and_it_says_why(self):
        # The capsule is the only progress window (the classic one was removed, 2026-11-10).
        with patch.dict(sys.modules, {"webview": None}), self.assertRaises(SystemExit) as ended:
            capsule.main()
        self.assertIn("pywebview", str(ended.exception.code))

    @staticmethod
    def fake_webview(**start):
        return types.SimpleNamespace(screens=[types.SimpleNamespace(width=1440, height=900)],
                                     create_window=MagicMock(return_value=MagicMock()), start=MagicMock(**start))

    def test_a_closed_window_ends_the_process_without_waiting_for_page_calls(self):
        fake = self.fake_webview()
        with patch.dict(sys.modules, {"webview": fake}), \
             patch.object(pv, "dark_mode", return_value=False), \
             patch.object(pv, "release_window_lock") as release, \
             patch.object(capsule.os, "_exit") as leave:
            capsule.main()
        release.assert_called()
        leave.assert_called_once_with(0)
        self.assertEqual(fake.start.call_args.kwargs["icon"], str(capsule.ICON) if sys.platform == "darwin" else None)
        self.assertTrue(callable(fake.start.call_args.kwargs["func"]))
        self.assertTrue(capsule.ICON.is_file())

    def test_windows_does_not_pass_a_png_to_the_winforms_ico_loader(self):
        fake = self.fake_webview()
        with patch.dict(sys.modules, {"webview": fake}), patch.object(capsule.sys, "platform", "win32"), \
             patch.object(capsule.os, "_exit"), patch.object(pv, "dark_mode", return_value=False):
            capsule.main()
        self.assertIsNone(fake.start.call_args.kwargs["icon"])

    def test_without_a_usable_web_engine_the_error_ends_it_and_frees_the_lock(self):
        for platform in ("win32", "darwin"):
            with self.subTest(platform=platform):
                fake = self.fake_webview(side_effect=RuntimeError("no WebView2"))
                with patch.dict(sys.modules, {"webview": fake}), patch.object(capsule.sys, "platform", platform), \
                     patch.object(pv, "dark_mode", return_value=False), \
                     patch.object(pv, "release_window_lock") as release, \
                     self.assertRaisesRegex(RuntimeError, "no WebView2"):
                    capsule.main()
                release.assert_called()
                kwargs = fake.create_window.call_args.kwargs
                self.assertTrue(kwargs["frameless"] and kwargs["on_top"])
                self.assertIn("pywebviewready", kwargs["html"])

    def test_on_macos_the_capsule_places_its_window_not_pywebview(self):
        """pywebview's x/y count from the screen with the active window, and its first
        move failed for a place on a second display (2026-11-07): the capsule sets
        its remembered place itself on the first show."""
        fake = self.fake_webview()
        with patch.dict(sys.modules, {"webview": fake}), patch.object(capsule.sys, "platform", "darwin"), \
             patch.object(capsule.os, "_exit"), patch.object(pv, "dark_mode", return_value=False):
            capsule.main()
        kwargs = fake.create_window.call_args.kwargs
        self.assertEqual((kwargs["x"], kwargs["y"]), (None, None))
        home = fake.create_window.return_value._capsule_home
        self.assertIsInstance(home, capsule.Rect)
        self.assertLessEqual(home.x + home.width, 1440)  # the default corner of the only screen

    def test_the_page_loads_nothing_from_the_network(self):
        page = capsule.PAGE.read_text(encoding="utf-8")
        self.assertNotRegex(page, r"(src|href)=[\"']?https?://")
        self.assertNotIn("@import", page)


if __name__ == "__main__":
    unittest.main()
