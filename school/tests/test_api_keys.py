"""API keys entered in the progress window's settings: saved in PaperSearch's CLI
config like `paper-search setup` does, and never shown back in full."""
import argparse
import io
import json
import os
import stat
import sys
import unittest
from contextlib import redirect_stdout
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import MagicMock, patch

import requests

from paper_search_school.settings import api_keys, config as school_config
from paper_search_school.entrypoints import cli
from paper_search_school.ui.progress_capsule import Api

SECRET = "sk-" + "0123456789abcdef9f3c"  # a made-up key, joined at run time so secret scanners do not flag it


class ApiKeyTests(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory(); self.addCleanup(tmp.cleanup)
        self.config = Path(tmp.name) / "config.json"
        self.config.write_text(json.dumps({"DEFAULT_DOWNLOAD_PATH": "/papers", "PUBMED_API_KEY": "abcd1234efgh"}))
        env = patch.dict(os.environ, {"PAPER_SEARCH_CONFIG_FILE": str(self.config)}); env.start(); self.addCleanup(env.stop)
        self.school_dir = Path(tmp.name) / "school"
        self.school_file = self.school_dir / "config.json"
        self.enterContext(patch.object(school_config, "DATA_DIR", self.school_dir))
        self.enterContext(patch.object(school_config, "CONFIG_FILE", self.school_file))

    def saved(self):
        return json.loads(self.config.read_text())

    def service(self, listing, service_id):
        return next(s for g in listing["groups"] for s in g["services"] if s["id"] == service_id)

    def test_yescaptcha_saves_the_key_and_fixes_its_address(self):
        school_config.update_config("output_dir", "/existing")
        api = Api(MagicMock(), MagicMock(), MagicMock())
        values = api.api_key_values("yescaptcha")["values"]
        self.assertEqual(values, {api_keys.YESCAPTCHA_KEY: ""})
        self.assertFalse(self.service(api.api_keys(), "yescaptcha")["set"])
        saved = api.save_api_key("yescaptcha", {api_keys.YESCAPTCHA_KEY: " key-fixture "})
        self.assertTrue(saved["ok"])
        self.assertTrue(self.service(saved, "yescaptcha")["set"])
        self.assertNotIn("key-fixture", json.dumps(saved))
        self.assertEqual(api.api_key_values("yescaptcha")["values"], {api_keys.YESCAPTCHA_KEY: "key-fixture"})
        config = school_config.load_config()
        self.assertEqual((config["captcha_service"], config["captcha_key"], config["captcha_service_url"]),
                         ("yescaptcha", "key-fixture", "https://cn.yescaptcha.com"))
        self.assertEqual(config["output_dir"], "/existing")
        if sys.platform != "win32":  # Windows has no such file modes (as test_saving_trims_the_key... below)
            self.assertEqual(stat.S_IMODE(self.school_file.stat().st_mode), 0o600)

        self.assertTrue(api.clear_api_key("yescaptcha")["ok"])
        self.assertEqual(api.api_key_values("yescaptcha")["values"], {api_keys.YESCAPTCHA_KEY: ""})
        self.assertEqual(school_config.load_config()["captcha_key"], "")

    def test_a_save_failure_keeps_the_original_config(self):
        values = {api_keys.YESCAPTCHA_KEY: "key-fixture"}
        api_keys.save("yescaptcha", values)
        original = self.school_file.read_bytes()
        api = Api(MagicMock(), MagicMock(), MagicMock())
        with patch.object(Path, "replace", side_effect=OSError):
            result = api.save_api_key("yescaptcha", {**values, api_keys.YESCAPTCHA_KEY: "replacement"})
        self.assertFalse(result["ok"])
        self.assertEqual(self.school_file.read_bytes(), original)
        # No temporary file left behind (the writers' lock file stays, config.writing).
        self.assertEqual([p for p in self.school_dir.iterdir() if p.name != ".config.json.lock"], [self.school_file])

    def test_the_list_shows_whether_each_key_is_set_and_only_its_last_four_characters(self):
        listing = api_keys.listing()
        # 13 since OpenAIRE's key went (2026-12-11).
        self.assertEqual((listing["filled"], listing["total"]), (1, 13))
        # What to fill first in one group at the top, the rest by what they are for (user, 2026-11-11); YesCaptcha first
        # of them, or some sites stop at their verification (user, 2026-12-01).
        # 2026-12-08: OpenAlex recommended (free key, ten times the daily budget); Semantic Scholar its own group (its
        # key is reviewed); the keys that are hard to get (Web of Science, IEEE) last. 2026-12-08: snippets from Sciverse
        # first (more accurate in a blind test, every field, its token easy to get), Semantic Scholar after it.
        self.assertEqual([g["title"] for g in listing["groups"]], ["推荐配置", "搜正文片段（推荐配置）", "检索更快、更稳定（非必须）",
                                                                 "下载订阅全文（非必须）", "增加检索来源（非必须）"])
        self.assertEqual([s["id"] for s in listing["groups"][0]["services"]],
                         ["yescaptcha", "easyscholar", "openalex", "unpaywall", "crossref"])
        self.assertEqual([s["id"] for s in listing["groups"][1]["services"]], ["sciverse", "semantic_scholar"])
        self.assertEqual(self.service(listing, "sciverse")["url"], "https://sciverse.space/tokens")
        self.assertEqual([s["id"] for s in listing["groups"][-1]["services"]], ["wos", "ieee"])
        pubmed = self.service(listing, "pubmed")
        self.assertEqual((pubmed["set"], pubmed["masked"]), (True, "••••efgh"))
        self.assertNotIn("abcd1234efgh", json.dumps(listing, ensure_ascii=False))
        # Elsevier's institution token only reaches institutions: the window asks for the API key alone.
        self.assertEqual([k["key"] for k in self.service(listing, "elsevier")["keys"]], ["ELSEVIER_API_KEY"])
        for service in ("easyscholar", "openalex", "sciverse", "semantic_scholar"):  # keys to apply for come with a tutorial
            self.assertEqual(self.service(listing, service)["guide_label"], "申请教程")
        self.assertEqual(self.service(listing, "easyscholar")["guide"], "https://docs.qq.com/aio/DTUxwZ3hUckVtZVJN")
        self.assertEqual(self.service(listing, "sciverse")["guide"], "https://docs.qq.com/aio/DTVZXbkFKbmVIR0JS")
        every = [s for g in listing["groups"] for s in g["services"]]
        self.assertEqual([s["id"] for s in every if not s["use"]], [])  # each says what it is for

    def test_a_contact_email_is_entered_like_a_key_and_checked_as_an_email(self):
        # Unpaywall is skipped without one; Crossref's makes its searches steadier (user, 2026-11-11).
        listing = api_keys.listing()
        for service, key in (("unpaywall", "PAPER_SEARCH_UNPAYWALL_EMAIL"), ("crossref", "CROSSREF_MAILTO")):
            found = self.service(listing, service)
            self.assertEqual(([k["key"] for k in found["keys"]], found["keys"][0]["kind"], found["signup_label"]),
                             ([key], "email", "说明"))
        self.assertEqual(self.service(listing, "easyscholar")["keys"][0]["kind"], "key")
        self.assertEqual(self.service(listing, "easyscholar")["signup_label"], "")
        for service in ("unpaywall", "crossref"):  # says what the email is for, and that no sign-up is needed
            self.assertIn("不用注册", self.service(listing, service)["note"])
        self.assertEqual(self.service(listing, "easyscholar")["note"], "")
        api_keys.save("unpaywall", {"PAPER_SEARCH_UNPAYWALL_EMAIL": " me@lab.example.org "})
        self.assertEqual(self.saved()["PAPER_SEARCH_UNPAYWALL_EMAIL"], "me@lab.example.org")
        for value, problem in (("not-an-email", "邮箱格式不对"), ("me @lab.org", "邮箱格式不对"), ("", "请先填写邮箱")):
            with self.subTest(value=value), self.assertRaisesRegex(ValueError, problem):
                api_keys.save("crossref", {"CROSSREF_MAILTO": value})
        self.assertNotIn("CROSSREF_MAILTO", self.saved())
        self.assertEqual(api_keys.find("PAPER_SEARCH_UNPAYWALL_EMAIL")["id"], "unpaywall")

    def test_saving_trims_the_key_and_keeps_every_other_setting(self):
        api_keys.save("elsevier", {"ELSEVIER_API_KEY": f"  {SECRET}\n"})
        saved = self.saved()
        self.assertEqual(api_keys.saved("elsevier"), {"ELSEVIER_API_KEY": SECRET})
        self.assertEqual((saved["DEFAULT_DOWNLOAD_PATH"], saved["PUBMED_API_KEY"]), ("/papers", "abcd1234efgh"))
        if sys.platform != "win32":
            self.assertEqual(stat.S_IMODE(self.config.stat().st_mode), 0o600)

    def test_what_cannot_be_saved(self):
        for service, values, problem in (
            ("easyscholar", {"EASYSCHOLAR_KEY": "  "}, "请先粘贴 key"),
            ("easyscholar", {"EASYSCHOLAR_KEY": "abc def"}, "key 里不能有空格、换行或中文字符"),
            ("easyscholar", {"EASYSCHOLAR_KEY": "密钥1234"}, "key 里不能有空格、换行或中文字符"),
            ("easyscholar", {"EASYSCHOLAR_KEY": "x" * 4097}, "太长了，请确认粘贴的是 key"),
            ("elsevier", {"ELSEVIER_API_KEY": ""}, "请先粘贴 key"),
            ("EASYSCHOLAR_KEY", {"EASYSCHOLAR_KEY": SECRET}, "没有这一项"),
            ("nope", {}, "没有这一项"),
        ):
            with self.subTest(service=service, values=values):
                with self.assertRaisesRegex(ValueError, problem):
                    api_keys.save(service, values)
        self.assertEqual(self.saved(), {"DEFAULT_DOWNLOAD_PATH": "/papers", "PUBMED_API_KEY": "abcd1234efgh"})

    def test_no_openaire_key(self):
        # OpenAIRE is searched without a key (the user, 2026-12-11: "key 去掉就行，不然太麻烦").
        keys = [key["key"] for group in api_keys.groups() for service in group["services"] for key in service["keys"]]
        self.assertNotIn("OPENAIRE_API_KEY", keys)
        self.assertIsNone(api_keys.find("openaire"))

    def test_a_long_token_saves(self):
        # A JWT longer than 512 characters (OpenAIRE's token, 2026-12-11: "太长了，请确认粘贴的是 key"); 4096 the most.
        jwt = "eyJhbGciOiJSUzI1NiJ9." + "a" * 1500 + "." + "b" * 342
        api_keys.save("core", {"CORE_API_KEY": jwt})
        self.assertEqual(self.saved()["CORE_API_KEY"], jwt)
        api_keys.save("core", {"CORE_API_KEY": "x" * 4096})
        self.assertEqual(len(self.saved()["CORE_API_KEY"]), 4096)

    def test_the_sciverse_token_saves_and_shows_only_its_end(self):
        a = Api(MagicMock(), MagicMock(), MagicMock())
        reply = a.save_api_key("sciverse", {"SCIVERSE_API_TOKEN": f" {SECRET} "})
        self.assertTrue(reply["ok"])
        self.assertEqual((self.service(reply, "sciverse")["set"], self.service(reply, "sciverse")["masked"]), (True, "••••9f3c"))
        self.assertNotIn(SECRET, json.dumps(reply, ensure_ascii=False))
        self.assertEqual(self.saved()["SCIVERSE_API_TOKEN"], SECRET)
        self.assertEqual(api_keys.find("SCIVERSE_API_TOKEN")["id"], "sciverse")

    def test_clearing_removes_every_key_of_the_service_only(self):
        self.config.write_text(json.dumps({"ELSEVIER_API_KEY": SECRET, "PUBMED_API_KEY": "p"}))
        api_keys.clear("elsevier")
        self.assertEqual(self.saved(), {"PUBMED_API_KEY": "p"})

    def test_a_service_is_found_by_its_id_or_by_any_of_its_keys(self):
        self.assertEqual(api_keys.find("ELSEVIER_API_KEY")["id"], "elsevier")
        self.assertIsNone(api_keys.find("ELSEVIER_INSTTOKEN"))
        self.assertEqual(api_keys.find("openalex_api_key")["id"], "openalex")
        self.assertEqual(api_keys.find("springer")["id"], "springer")
        self.assertIsNone(api_keys.find("NCBI_EMAIL"))

    def test_the_list_shows_only_the_end_of_a_key_and_an_opened_row_gets_its_values(self):
        a = Api(MagicMock(), MagicMock(), MagicMock())
        reply = a.save_api_key("easyscholar", {"EASYSCHOLAR_KEY": SECRET})
        self.assertTrue(reply["ok"])
        self.assertEqual(self.service(reply, "easyscholar")["masked"], "••••9f3c")
        self.assertNotIn(SECRET, json.dumps(reply, ensure_ascii=False))
        self.assertEqual(a.api_key_values("easyscholar"), {"ok": True, "values": {"EASYSCHOLAR_KEY": SECRET}})
        self.assertFalse(a.api_key_values("EASYSCHOLAR")["ok"])
        self.assertEqual(a.save_api_key("easyscholar", {"EASYSCHOLAR_KEY": "a b"}),
                         {"ok": False, "error": "key 里不能有空格、换行或中文字符"})
        self.assertFalse(self.service(a.clear_api_key("easyscholar"), "easyscholar")["set"])
        self.config.write_text("{broken")
        self.assertFalse(a.api_keys()["ok"])

    def test_only_a_listed_sign_up_page_opens(self):
        a = Api(MagicMock(), MagicMock(), MagicMock())
        with patch("webbrowser.open", return_value=True) as opened:
            self.assertEqual(a.open_signup("openalex"), {"ok": True})
            self.assertEqual(a.open_signup("https://example.com")["ok"], False)
            self.assertEqual(a.open_signup("semantic_scholar", True), {"ok": True})
            self.assertEqual(a.open_signup("yescaptcha", True), {"ok": True})
            self.assertEqual(a.open_signup("pubmed", True)["ok"], False)  # no guide listed
        self.assertEqual([c.args[0] for c in opened.call_args_list],
                         ["https://openalex.org/settings/api-key", api_keys.find("semantic_scholar")["guide"],
                          "https://docs.qq.com/aio/DTUhYbkVjektKeHdV"])


class YesCaptchaTestButtonTests(unittest.TestCase):
    """The settings page's test asks for the balance: no task, no point (user, 2026-11-25)."""

    def test_yescaptcha_asks_for_the_balance_without_creating_a_task(self):
        from paper_search_school.browser.challenge.services import solver

        asked = []
        with patch.object(solver, "get_balance", lambda config, **kwargs: asked.append(config) or 1500.0):
            reply = api_keys.test("yescaptcha", {api_keys.YESCAPTCHA_KEY: "key-fixture"})
        self.assertEqual(reply["status"], "valid")
        self.assertEqual(reply["message"], "ClientKey 有效，余额 1,500 点")
        self.assertEqual(asked, [{"captcha_service": "yescaptcha",
                                  "captcha_service_url": "https://cn.yescaptcha.com", "captcha_key": "key-fixture"}])

    def test_the_balance_reads_as_a_number_of_points_in_every_language(self):
        """User, 2026-11-25: "ClientKey is valid; 1110" was not understood; 1.23457e+06 was not translated at all."""
        from paper_search_school.ui import i18n
        from paper_search_school.browser.challenge.services import solver

        said = {}
        for balance, shown in ((1110.0, "1,110"), (1234567.0, "1,234,567"), (12.5, "12.5"), (0.0, "0")):
            with patch.object(solver, "get_balance", lambda config, **kwargs: balance):
                message = api_keys.test("yescaptcha", {api_keys.YESCAPTCHA_KEY: "key-fixture"})["message"]
            self.assertEqual(message, f"ClientKey 有效，余额 {shown} 点")
            said = {lang: i18n.translate(message, lang) for lang in ("en", "fr", "ja", "ko", "zh-Hant")}
            for lang, text in said.items():
                self.assertIn(shown, text, lang)
                self.assertNotIn("余额", text, lang)
        self.assertEqual(said["en"], "ClientKey is valid; balance: 0 points")

    def test_yescaptcha_rejects_a_missing_key_without_requesting_anything(self):
        from paper_search_school.browser.challenge.services import solver

        asked = []
        with patch.object(solver, "get_balance", lambda *args, **kwargs: asked.append(1)):
            reply = api_keys.test("yescaptcha", {api_keys.YESCAPTCHA_KEY: ""})
        self.assertEqual(reply["status"], "missing")
        self.assertEqual(asked, [])

    def test_yescaptcha_reports_a_refused_key(self):
        from paper_search_school.browser.challenge.services import solver

        with patch.object(solver, "get_balance", lambda *args, **kwargs: None):
            reply = api_keys.test("yescaptcha", {api_keys.YESCAPTCHA_KEY: "bad-fixture"})
        self.assertEqual(reply["status"], "invalid")
        self.assertNotIn("bad-fixture", reply["message"])


class ApiKeyTestButtonTests(unittest.TestCase):
    def test_a_key_is_tested_by_paper_search_with_the_values_on_stdin(self):
        done = MagicMock(stdout='{"ok": true, "key": "ELSEVIER_API_KEY", "status": "valid", "message": "可以用"}\n')
        with patch.dict(os.environ, {"PAPER_SEARCH_CLI": json.dumps(["/usr/bin/node", "/pkg/dist/cli.js"])}), \
             patch("subprocess.run", return_value=done) as run:
            result = Api(MagicMock(), MagicMock(), MagicMock()).test_api_key("elsevier", {"ELSEVIER_API_KEY": f" {SECRET} "})
        self.assertEqual(result, {"status": "valid", "message": "可以用"})
        args, kwargs = run.call_args
        self.assertEqual(args[0], ["/usr/bin/node", "/pkg/dist/cli.js", "config", "test", "ELSEVIER_API_KEY", "--stdin"])
        self.assertEqual(json.loads(kwargs["input"]), {"ELSEVIER_API_KEY": SECRET})
        self.assertEqual(kwargs["env"]["PAPER_SEARCH_SKILL_AUTO_UPDATE"], "false")

    def test_a_chinese_reply_reads_right_where_the_system_encoding_is_not_utf8(self):
        # Chinese Windows reads a child's output as GBK unless told the encoding; PaperSearch answers in UTF-8.
        reply = '{"ok": true, "key": "EASYSCHOLAR_KEY", "status": "invalid", "message": "被拒绝：key 不对，或已失效（Key错误）"}\n'

        def run_like_chinese_windows(command, **kwargs):
            try:
                out = reply.encode("utf-8").decode(kwargs.get("encoding") or "gbk", kwargs.get("errors") or "strict")
            except UnicodeDecodeError:
                out = None  # what subprocess leaves when its reader thread fails
            return MagicMock(stdout=out)

        with patch.dict(os.environ, {"PAPER_SEARCH_CLI": json.dumps(["/usr/bin/node", "/pkg/dist/cli.js"])}), \
             patch("subprocess.run", side_effect=run_like_chinese_windows):
            result = api_keys.test("easyscholar", {"EASYSCHOLAR_KEY": SECRET})
        self.assertEqual(result, {"status": "invalid", "message": "被拒绝：key 不对，或已失效（Key错误）"})

    def test_a_test_that_fails_unexpectedly_still_answers_the_window(self):
        with patch.object(api_keys, "test", side_effect=AttributeError("stdout")):
            result = Api(MagicMock(), MagicMock(), MagicMock()).test_api_key("easyscholar", {"EASYSCHOLAR_KEY": SECRET})
        self.assertEqual(result, {"status": "error", "message": "测试没有完成：AttributeError"})

    def test_without_paper_search_the_test_names_the_terminal_command(self):
        with patch.dict(os.environ, {"PAPER_SEARCH_CLI": ""}), patch("shutil.which", return_value=None):
            result = api_keys.test("easyscholar", {"EASYSCHOLAR_KEY": SECRET})
        self.assertEqual(result["status"], "error")
        self.assertIn("paper-search config test EASYSCHOLAR_KEY", result["message"])


class SettingsCommandTests(unittest.TestCase):
    def run_cli(self, *argv, env=None):
        screen = {"DISPLAY": ":0", "SSH_CONNECTION": ""}
        with patch("paper_search_school.ui.progress_reporter.open_settings", return_value="opened") as open_settings, \
             patch.dict(os.environ, {**screen, **(env or {})}), patch("builtins.print") as printed:
            code = cli.main(["settings", *argv])
        return code, json.loads(printed.call_args[0][0]), open_settings

    def test_a_key_name_opens_its_service_and_a_page_name_its_page(self):
        code, reply, open_settings = self.run_cli("ELSEVIER_API_KEY")
        self.assertEqual((code, reply), (0, {"ok": True, "window": "opened", "page": "keys", "service": "elsevier"}))
        open_settings.assert_called_once_with("keys", "elsevier")
        code, reply, open_settings = self.run_cli("wait")
        open_settings.assert_called_once_with("wait", "")
        code, reply, open_settings = self.run_cli()
        open_settings.assert_called_once_with("home", "")

    def test_without_a_screen_the_terminal_is_named_instead(self):
        with patch.object(cli.sys, "platform", "linux"):
            code, reply, open_settings = self.run_cli("EASYSCHOLAR_KEY", env={"DISPLAY": "", "WAYLAND_DISPLAY": ""})
        self.assertEqual(code, 1)
        self.assertIn("paper-search setup EASYSCHOLAR_KEY", reply["error"])
        open_settings.assert_not_called()

    def test_over_ssh_the_reply_says_where_the_window_is(self):
        code, reply, _ = self.run_cli("wait", env={"SSH_CONNECTION": "10.0.0.2 50000 10.0.0.1 22"})
        self.assertEqual(code, 0)
        self.assertIn("paper-search setup <KEY>", reply["note"])

    def test_an_unknown_target_opens_nothing(self):
        code, reply, open_settings = self.run_cli("NCBI_EMAIL")
        self.assertEqual(code, 2)
        self.assertFalse(reply["ok"])
        open_settings.assert_not_called()


if __name__ == "__main__":
    unittest.main()
