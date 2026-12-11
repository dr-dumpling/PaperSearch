"""PaperSearch Pro's school sign-in, the public side (school_login.py):
which pages may be given the account, how it is kept, and the login wait's one try a paper.
A made-up school (红木兰大学); Pro's own part is a stand-in here (pro/school/tests has its tests)."""
from __future__ import annotations

import json
import os
import stat
import sys
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock, patch

from paper_search_school.settings import config as config_mod
from paper_search_school.schools import school_login, school_test
from paper_search_school.engine.login import school_sign_in
from paper_search_school.diagnostics.report_sanitizer import Redactor
from tests.support.components import set_settings, stand_in_article
from paper_search_school.engine.login.school_sign_in import SchoolSignIn

ENTITY = "https://idp.hongmulan.example/idp/shibboleth"
SCHOOL = {"school_name": "红木兰大学", "idp_entity_id": ENTITY, "idp_login_hosts": ["sso.hongmulan-shared.example"],
          "idp_domains": ["hongmulan.example"]}
PASSWORD = "Mulan-pw-2026"


class TempConfig(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.dir = Path(folder.name)
        for target, value in ((config_mod, "DATA_DIR"), (config_mod, "CONFIG_FILE")):
            patcher = patch.object(target, value, self.dir if value == "DATA_DIR" else self.dir / "config.json")
            patcher.start()
            self.addCleanup(patcher.stop)
        self.enterContext(patch.dict(os.environ, {"SCHOOL_DATA_DIR": str(self.dir)}))
        config_mod.save_config({**config_mod.load_config(), **SCHOOL})


class WherePagesMayGetTheAccount(unittest.TestCase):
    def test_only_the_schools_own_https_pages(self):
        may = lambda url: school_login.may_fill(url, SCHOOL)  # noqa: E731
        self.assertTrue(may("https://idp.hongmulan.example/idp/profile/SAML2/POST/SSO"))  # its entityID's host
        self.assertTrue(may("https://cas.hongmulan.example/cas/login"))  # under its own domain
        self.assertTrue(may("https://sso.hongmulan-shared.example/login"))  # a login host its federation lists
        self.assertFalse(may("http://cas.hongmulan.example/cas/login"))  # not https
        self.assertFalse(may("https://www.publisher.example/action/ssostart"))
        self.assertFalse(may("https://evilhongmulan.example/login"))
        self.assertFalse(may("https://hongmulan.example.attacker.example/login"))
        self.assertFalse(may(""))

    def test_a_login_page_pro_has_on_another_domain_of_the_schools(self):
        # A school whose login system sends to a login page on a second domain of its own; Pro's survey found it.
        pro = SimpleNamespace(login_hosts=lambda entity: ("login.hongmulan-campus.example",) if entity == ENTITY else ())
        also = school_login.pro_login_hosts(pro, ENTITY)
        self.assertTrue(school_login.may_fill("https://login.hongmulan-campus.example/cas/login", SCHOOL, also))
        self.assertFalse(school_login.may_fill("https://login.hongmulan-campus.example/cas/login", SCHOOL))
        self.assertFalse(school_login.may_fill("http://login.hongmulan-campus.example/cas/login", SCHOOL, also))
        self.assertFalse(school_login.may_fill("https://other.hongmulan-campus.example/login", SCHOOL, also))
        self.assertEqual(school_login.pro_login_hosts(SimpleNamespace(), ENTITY), ())  # an older Pro

    def test_a_login_page_on_plain_http_only_on_the_hosts_pro_has(self):
        # User, 2026-11-28: a school's login page served on http only is filled in, on the hosts its survey filled.
        pro = SimpleNamespace(plain_hosts=lambda entity: ("sso.hongmulan.example",) if entity == ENTITY else ())
        plain = school_login.pro_plain_hosts(pro, ENTITY)
        self.assertTrue(school_login.may_fill("http://sso.hongmulan.example/login", SCHOOL, (), plain))
        self.assertTrue(school_login.may_fill("https://sso.hongmulan.example/login", SCHOOL, (), plain))
        self.assertFalse(school_login.may_fill("http://cas.hongmulan.example/login", SCHOOL, (), plain))  # another host
        self.assertFalse(school_login.may_fill("http://sso.hongmulan.example/login", SCHOOL))
        self.assertFalse(school_login.may_fill("ftp://sso.hongmulan.example/login", SCHOOL, (), plain))
        self.assertEqual(school_login.pro_plain_hosts(SimpleNamespace(), ENTITY), ())  # an older Pro


class KeepingTheAccount(TempConfig):
    def test_saved_masked_kept_from_the_config_listing_and_reports(self):
        school_login.save(ENTITY, "20261234", PASSWORD)
        account = school_login.saved(config_mod.load_config(), ENTITY)
        self.assertEqual((account["username"], account["password"], account["enabled"]), ("20261234", PASSWORD, True))
        self.assertEqual(school_login.masked("20261234"), "2******4")
        self.assertEqual(config_mod.get_config_safe()["school_logins"], "***")
        if os.name != "nt":
            self.assertEqual(stat.S_IMODE(config_mod.CONFIG_FILE.stat().st_mode), 0o600)
        redactor = Redactor(config_mod.load_config())
        cleaned = redactor.text(f"typed {PASSWORD} for 20261234 at the form")
        self.assertNotIn(PASSWORD, cleaned)
        self.assertNotIn("20261234", cleaned)

    def test_a_field_left_empty_keeps_what_was_saved(self):
        school_login.save(ENTITY, "20261234", PASSWORD)
        school_login.save(ENTITY, "", "", enabled=False)
        account = school_login.saved(config_mod.load_config(), ENTITY)
        self.assertEqual((account["username"], account["password"], account["enabled"]), ("20261234", PASSWORD, False))
        with self.assertRaises(ValueError):
            school_login.save(ENTITY + "/other", "", "")

    def test_turned_off_and_cleared(self):
        school_login.save(ENTITY, "20261234", PASSWORD)
        school_login.turn_off(ENTITY, "rejected")
        account = school_login.saved(config_mod.load_config(), ENTITY)
        self.assertEqual((account["enabled"], account["off"]), (False, "rejected"))
        school_login.clear(ENTITY)
        self.assertIsNone(school_login.saved(config_mod.load_config(), ENTITY))

    def test_every_fill_noted_for_a_schools_test(self):
        # No hourly limit (user, 2026-12-10); the note is what a school's test reads, the last hour's kept.
        now = 1_000_000.0
        for i in range(8):
            school_login.note_fill(ENTITY, now + i)
        school_login.note_fill(ENTITY + "/other", now)
        self.assertTrue(school_test._signed_in_since(ENTITY, now + 7))
        self.assertFalse(school_test._signed_in_since(ENTITY, now + 8))
        later = now + school_login.HOUR + 10
        school_login.note_fill(ENTITY, later)
        noted = lambda: json.loads(school_login._turns_file().read_text(encoding="utf-8"))  # noqa: E731
        self.assertEqual(noted(), {ENTITY: [later]})  # every school's fills older than an hour dropped
        for i in range(school_login.KEPT + 5):
            school_login.note_fill(ENTITY, later + 1 + i)
        self.assertEqual(noted()[ENTITY], [later + 1 + i for i in range(5, school_login.KEPT + 5)])


class LoadingProsPart(unittest.TestCase):
    def write(self, folder: Path, api: int) -> Path:
        path = folder / "school_login.py"
        path.write_text(f"API = {api}\nSCHOOLS = {{{ENTITY!r}: 'trial'}}\n"
                        "def school_status(entity_id):\n    return SCHOOLS.get(entity_id, '')\n", encoding="utf-8")
        return path

    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.folder = Path(folder.name)
        school_login._loaded = None
        self.addCleanup(setattr, school_login, "_loaded", None)

    def test_loaded_from_where_papersearch_wrote_it_with_pro_on(self):
        path = self.write(self.folder, school_login.API)
        with patch.dict(os.environ, {school_login.MODULE_ENV: str(path)}), \
             patch.object(school_login, "pro_features", return_value=True):
            pro = school_login.module()
            self.assertEqual(school_login.school_status(ENTITY, pro), "trial")
            # Every school is tried once Pro is there, tested or not (user, 2026-11-28): its status only says which.
            self.assertTrue(school_login.fills_for(ENTITY, pro))
            self.assertFalse(school_login.fills_for(ENTITY, None))
            # Surveyed (its form filled in and pressed, the school's "wrong password" read): for everyone.
            with patch.object(pro, "school_status", return_value="surveyed"):
                self.assertEqual(school_login.school_status(ENTITY, pro), "surveyed")
                self.assertTrue(school_login.fills_for(ENTITY, pro))

    def test_none_without_pro_or_with_another_interface(self):
        path = self.write(self.folder, school_login.API)
        with patch.dict(os.environ, {school_login.MODULE_ENV: str(path)}), \
             patch.object(school_login, "pro_features", return_value=False):
            self.assertIsNone(school_login.module())
        with patch.dict(os.environ, {school_login.MODULE_ENV: ""}):
            self.assertIsNone(school_login.module())
        other = self.write(self.folder, school_login.API + 1)
        with patch.dict(os.environ, {school_login.MODULE_ENV: str(other)}), \
             patch.object(school_login, "pro_features", return_value=True):
            self.assertIsNone(school_login.module())


class TheLoginWaitsTry(TempConfig):
    """``SchoolSignIn.school_sign_in``, with a stand-in for Pro's part."""

    def setUp(self):
        super().setUp()
        school_login.save(ENTITY, "20261234", PASSWORD)
        self.pro = SimpleNamespace(school_status=Mock(return_value="verified"), ready=Mock(return_value=True),
                                   sign_in=Mock(return_value="submitted"))
        self.enterContext(patch.object(school_login, "module", return_value=self.pro))
        self.enterContext(patch.object(school_login, "_turns_file", return_value=self.dir / "turns.json"))
        self.events: list[tuple[str, str]] = []
        self.d = SimpleNamespace(webpage=SimpleNamespace(kinds=SimpleNamespace(login_wait_page=Mock(return_value="school_login"),
                                                                                 idp_confirmation=Mock(return_value=""))),
                                 article=stand_in_article(config=config_mod.load_config(),
                                                          event=lambda result, state, detail="": self.events.append((state, detail))))
        self.d._school_sign_in_survey = lambda page, result: SchoolSignIn._school_sign_in_survey(self.d, page, result)
        self.d._choose_way = lambda page, result, school: SchoolSignIn._choose_way(self.d, page, result, school)
        self.d._fill_school_places = lambda entity_id: SchoolSignIn._fill_school_places(self.d, entity_id)
        self.page = SimpleNamespace(url="https://cas.hongmulan.example/cas/login?service=x")
        self.result = SimpleNamespace(doi="10.1000/x")

    def sign_in(self) -> bool:
        return SchoolSignIn.school_sign_in(self.d, self.page, self.result)

    def test_empty_entry_probe_does_not_prevent_a_later_password_switch(self):
        self.d.article.settings.config.pop('school_logins', None)
        self.pro.inspect_entry = Mock(return_value=None)
        self.assertFalse(self.sign_in())
        self.pro.inspect_entry.return_value = {'entry': 'qr_only', 'app': '企业微信'}
        self.assertFalse(self.sign_in())
        self.assertTrue(self.pro.inspect_entry.call_args.kwargs['switch'])

    def test_actual_entry_switch_is_not_repeated_on_the_same_page(self):
        self.d.article.settings.config.pop('school_logins', None)
        switches = []
        def inspect(page, allowed, **options):
            switches.append(options['switch'])
            if options['switch']:
                options['on_switch']('icon:password-mode')
            return {'entry': 'qr_only', 'app': '企业微信'}
        self.pro.inspect_entry = Mock(side_effect=inspect)
        self.assertFalse(self.sign_in())
        self.assertFalse(self.sign_in())
        self.assertEqual(switches, [True, False])

    def test_manual_entry_is_observed_without_a_saved_account(self):
        self.d.article.settings.config.pop('school_logins', None)
        self.pro.school_status.return_value = 'check'
        self.pro.inspect_entry = Mock(return_value={'entry': 'qr_only', 'app': '企业微信'})
        self.assertFalse(self.sign_in())
        self.pro.sign_in.assert_not_called()
        self.assertIn(('school_page_blocked', 'qr(企业微信)'), self.events)
        self.assertTrue(self.result._school_page_blocked)
        self.assertIn('企业微信', self.result._sign_in_note)

    def test_tagged_entry_resumes_only_with_a_password_form_and_keeps_enabled_on_failed(self):
        self.pro.school_status.return_value = 'check'
        self.pro.school_entry = Mock(return_value={'entry': 'sms_only', 'app': ''})
        self.pro.entry_ready = Mock(return_value=False)
        self.pro.inspect_entry = Mock(return_value=None)
        self.assertFalse(self.sign_in())
        self.pro.sign_in.assert_not_called()
        self.pro.entry_ready.return_value = True
        self.pro.sign_in.return_value = 'failed'
        self.assertFalse(self.sign_in())
        self.assertTrue(self.pro.sign_in.call_args.args[1].strict_reply)
        self.assertTrue(school_login.saved(config_mod.load_config(), ENTITY)['enabled'])

    def test_scan_or_sms_entry_continues_when_user_reaches_password_form(self):
        for entry in ('qr_only', 'sms_only', 'check_first'):
            with self.subTest(entry=entry):
                self.result = SimpleNamespace(doi='10.1000/entry')
                self.pro.sign_in.reset_mock()
                self.pro.school_status.return_value = 'check'
                self.pro.school_entry = Mock(return_value={'entry': entry, 'app': ''})
                self.pro.entry_ready = Mock(return_value=True)
                self.pro.inspect_entry = Mock(return_value={'entry': 'qr_only', 'app': '微信'})
                self.assertFalse(self.sign_in())
                self.pro.sign_in.assert_not_called()
                self.pro.inspect_entry.return_value = None
                self.assertTrue(self.sign_in())
                self.pro.sign_in.assert_called_once()
                self.assertEqual(self.result._school_page_blocked, '')

    def test_filled_once_a_paper_and_never_the_account_in_an_event(self):
        def pro_says(page, attempt):
            attempt.event("school_sign_in_step", f"typed {attempt.password} as {attempt.username}")
            return "submitted"
        self.pro.sign_in.side_effect = pro_says
        self.assertTrue(self.sign_in())
        attempt = self.pro.sign_in.call_args.args[1]
        self.assertEqual((attempt.username, attempt.password), ("20261234", PASSWORD))
        self.assertNotIn(PASSWORD, repr(attempt))
        self.assertTrue(attempt.allowed("https://idp.hongmulan.example/x"))
        self.assertFalse(attempt.allowed("https://www.publisher.example/"))
        self.assertEqual(self.events[-1], ("school_sign_in", "submitted"))
        self.assertFalse(any(PASSWORD in detail or "20261234" in detail for _, detail in self.events))
        self.assertFalse(self.sign_in())  # once a paper
        self.assertEqual(self.pro.sign_in.call_count, 1)

    def test_optional_pro_continuation_keeps_the_enabled_check(self):
        continuation = SimpleNamespace(observe=Mock(return_value=True), consume=Mock())
        self.pro.entry_continuation = Mock(return_value=continuation)
        self.pro.inspect_entry = Mock(return_value=None)
        self.result._sign_in_tried = True
        self.d.article.settings.config['school_logins'][ENTITY]['enabled'] = False
        self.assertFalse(self.sign_in())
        self.pro.sign_in.assert_not_called()
        continuation.consume.assert_not_called()
        self.d.article.settings.config['school_logins'][ENTITY]['enabled'] = True
        self.assertTrue(self.sign_in())
        self.pro.sign_in.assert_called_once()
        continuation.consume.assert_called_once()

    def test_what_the_reminder_says_when_a_step_is_left_to_the_user(self):
        # A second step after the form (a WeChat scan, user 2026-11-19), or a page Pro would not fill.
        self.assertTrue(self.sign_in())
        self.assertEqual(self.result._sign_in_note, school_sign_in.SIGN_IN_SECOND_STEP)
        self.result = SimpleNamespace(doi="10.1000/y")
        self.pro.sign_in.return_value = "needs_user"
        self.assertFalse(self.sign_in())
        self.assertEqual(self.result._sign_in_note, school_sign_in.SIGN_IN_FOR_THE_USER)
        # The check Pro saw named (2026-11-19), in Chinese and in English.
        def a_slider(page, attempt):
            attempt.asks = "slider"
            return "needs_user"
        self.pro.sign_in.side_effect = a_slider
        self.result = SimpleNamespace(doi="10.1000/z")
        self.assertFalse(self.sign_in())
        self.assertEqual(self.result._sign_in_note, "学校登录页要拖动滑块拼图，请在浏览器窗口完成")
        from paper_search_school.ui import i18n
        for note in school_sign_in.SIGN_IN_ASKS.values():
            self.assertNotRegex(i18n.translate(note, "en"), r"[一-鿿]")

    def test_a_page_left_to_the_user_is_kept_and_not_filled_again(self):
        # Windows 2026-12-10: a slider Pro could not pass; the page is the user's step from then on (users_login_step),
        # and the sign-in is not tried again there, however often the wait asks.
        def a_slider(page, attempt):
            attempt.asks = "slider"
            return "needs_user"
        self.pro.sign_in.side_effect = a_slider
        self.result._school_page = (self.page.url, 0.0)  # the stay on the school's page, counted before the sign-in
        self.assertFalse(self.sign_in())
        self.assertEqual(self.result._handed_to_user, self.page.url)
        self.assertIsNone(self.result._school_page)  # the sign-in's own time is no stay there
        for _ in range(3):
            self.assertFalse(self.sign_in())
        self.assertEqual(self.pro.sign_in.call_count, 1)

    def test_a_refused_password_turns_it_off_and_tells_the_user(self):
        self.pro.sign_in.return_value = "rejected"
        self.assertFalse(self.sign_in())
        account = school_login.saved(config_mod.load_config(), ENTITY)
        self.assertEqual((account["enabled"], account["off"]), (False, "rejected"))
        self.assertIn("更新密码", self.result._sign_in_note)
        # wintest48: the page that refused it is the user's from then on (users_login_step), no stay on the school's
        # site; a paper whose wait ends without a sign-in says the account (login_credentials_rejected).
        self.assertEqual(self.result._handed_to_user, self.page.url)
        self.assertTrue(self.result._sign_in_rejected)


    def test_a_refusal_gives_the_user_a_whole_login_wait_and_stays_what_the_window_says(self):
        # wintest49 (a test school, a wrong saved password): refused 33 s into the wait, then the school's page offered its
        # QR code, the window said only 请在浏览器窗口完成机构登录 and the wait counted the sign-in's own time.
        wait = self.result._login_wait = Mock()
        self.pro.sign_in.return_value = "rejected"
        self.assertFalse(self.sign_in())
        wait.hand_to_user.assert_called_once_with(self.d.article.settings.login_timeout_sec)
        from paper_search_school.engine.login.school_sign_in import SIGN_IN_REFUSED
        self.pro.inspect_entry = Mock(return_value={'entry': 'qr_only', 'app': '微信'})
        self.assertFalse(self.sign_in())
        self.assertIn(('school_page_blocked', 'qr(微信)'), self.events)
        self.assertEqual(self.result._sign_in_note, SIGN_IN_REFUSED)
        self.pro.inspect_entry = Mock(return_value=None)  # the QR page gone again
        self.assertFalse(self.sign_in())
        self.assertEqual((self.result._school_page_blocked, self.result._sign_in_note), ("", SIGN_IN_REFUSED))

    def test_why_not_filled_said_once_a_paper(self):
        self.pro.ready.return_value = False
        self.pro.describe = Mock(return_value="cas.hongmulan.example: passwords=1 account=yes send=yes typing=yes code=0 captcha=no")
        self.assertFalse(self.sign_in())
        self.assertFalse(self.sign_in())
        said = [detail for state, detail in self.events if state == "school_sign_in_skipped"]
        self.assertEqual(said, ["no form to fill: cas.hongmulan.example: passwords=1 account=yes send=yes typing=yes code=0 captcha=no"])
        self.page.url = "https://www.publisher.example/login"
        self.sign_in()
        self.assertEqual(self.events[-1], ("school_sign_in_skipped", "not the school's page: https://www.publisher.example"))

    def test_the_schools_domains_found_when_an_older_version_saved_none(self):
        # A school set up with 0.6 (user, 2026-11-20): no domain saved, its CAS login page on another host "not the
        # school's page". Its domains read from its federation's list once, kept for the next batches too.
        from paper_search_school.schools import lookup
        config = config_mod.load_config()
        config["idp_domains"] = []
        config_mod.save_config(config)
        set_settings(self.d, config=config_mod.load_config())
        school = lookup.School(name="红木兰大学", name_en="Hongmulan University", entity_id=ENTITY, federation="carsi",
                               domain="hongmulan.example", scopes=("hongmulan.example",))
        with patch.object(lookup, "find", return_value=lookup.Lookup(school=school)) as finder:
            self.assertTrue(self.sign_in())
            self.result = SimpleNamespace(doi="10.1000/y")
            self.sign_in()
        self.assertEqual(finder.call_count, 1)  # once a batch
        self.assertEqual(config_mod.load_config()["idp_domains"], ["hongmulan.example"])
        # Another school's entry, or a list that does not name it: nothing added, the user signs in as before.
        self.d.article.settings.config["idp_domains"] = []
        self.d._school_places_tried = False
        with patch.object(lookup, "find", return_value=lookup.Lookup()):
            self.result = SimpleNamespace(doi="10.1000/z")
            self.assertFalse(self.sign_in())
        self.assertEqual(self.events[-1], ("school_sign_in_skipped", "not the school's page: https://cas.hongmulan.example"))

    def test_not_filled(self):
        cases = {
            "another site": lambda: setattr(self.page, "url", "https://www.publisher.example/login"),
            "not a sign-in page": lambda: self.d.webpage.kinds.login_wait_page.configure_mock(return_value="institution_chooser"),
            "no form, or someone typing": lambda: self.pro.ready.configure_mock(return_value=False),
            "turned off": lambda: school_login.save(ENTITY, "", "", enabled=False),
        }
        for name, change in cases.items():
            with self.subTest(name):
                self.setUp()
                change()
                set_settings(self.d, config=config_mod.load_config())
                self.assertFalse(self.sign_in())
                self.pro.sign_in.assert_not_called()

    def test_a_shared_login_page_is_the_schools_only_when_its_own_server_sent_there(self):
        # User, 2026-11-28: a school's Shibboleth sending to Microsoft's login page; filled in there, but
        # only when this item's hop just before it was the school's own login server (or, user 2026-11-30, a
        # shared service this sign-in already counts as the school's).
        microsoft = "https://login.microsoftonline.com/tenant/saml2?SAMLRequest=x"
        self.page.url = microsoft
        self.assertFalse(self.sign_in())
        self.pro.sign_in.assert_not_called()
        seen: set = set()
        school_login.note_shared_login("www.publisher.example", microsoft, self.d.article.settings.config, (), seen)
        self.assertEqual(seen, set())  # from a publisher: not the school's
        school_login.note_shared_login("cas.hongmulan.example", "http://login.microsoftonline.com/x", self.d.article.settings.config, (), seen)
        self.assertEqual(seen, set())  # not https
        school_login.note_shared_login("cas.hongmulan.example", microsoft, self.d.article.settings.config, (), seen)
        self.assertEqual(seen, {"login.microsoftonline.com"})
        school_login.note_shared_login("accounts.google.com", "https://other.okta.com/app/x", self.d.article.settings.config, (), seen)
        self.assertEqual(seen, {"login.microsoftonline.com"})  # from a shared service not the school's in this sign-in
        # A school's sign-in (2026-11-30): Microsoft's page, the school's here, sends the account on
        # to the school's Okta.
        school_login.note_shared_login("login.microsoftonline.com", "https://acme.okta.com/app/x", self.d.article.settings.config, (), seen)
        self.assertEqual(seen, {"login.microsoftonline.com", "acme.okta.com"})
        self.d.article.paper.route.shared_from_school = seen
        self.assertTrue(self.sign_in())
        self.pro.sign_in.assert_called_once()

    def test_a_box_on_the_schools_page_is_handed_to_the_service_when_there_is_one(self):
        # User, 2026-11-28: a reCAPTCHA, hCaptcha or Turnstile box on the school's own page passed as a publisher's.
        self.sign_in()
        self.assertIsNone(self.pro.sign_in.call_args.args[1].pass_check)  # no verification service set
        self.setUp()
        with patch("paper_search_school.browser.challenge.services.solver.configured", return_value=True):
            self.sign_in()
        self.assertTrue(callable(self.pro.sign_in.call_args.args[1].pass_check))

    def test_the_users_decision_during_a_boxs_check_is_not_swallowed(self):
        from paper_search_school.settings.entitlements import UserMarkedNoEntitlement
        self.pro.sign_in.configure_mock(side_effect=UserMarkedNoEntitlement("no entitlement"))
        with self.assertRaises(UserMarkedNoEntitlement):
            self.sign_in()

    def test_pros_waits_are_given_the_papers_end(self):
        # 0.9.2 release test, wintest45 N6 (2026-12-11): 终止 during the school's auto-fill took 5 s, Pro's pauses
        # sleeping on. Pro is given a checkpoint raising what the progress window's watch set (watchdog.interrupt),
        # for sign_in and around its look at the way in; what it raises ends the paper, never a sign-in that failed.
        from contextlib import contextmanager

        from paper_search_school.browser import watchdog
        from paper_search_school.settings.entitlements import UserStoppedBatch

        watched = []

        @contextmanager
        def watching(checkpoint):
            watched.append(checkpoint)
            yield

        self.pro.watching = watching
        self.pro.inspect_entry = Mock(return_value=None)
        self.addCleanup(watchdog.clear_interrupt)
        stop = UserStoppedBatch("stop_batch")

        def pro_stops(page, attempt):
            attempt.checkpoint()  # nothing yet: goes on
            watchdog.interrupt(stop)
            attempt.checkpoint()

        self.pro.sign_in.side_effect = pro_stops
        with self.assertRaises(UserStoppedBatch) as raised:
            self.sign_in()
        self.assertIs(raised.exception, stop)
        self.assertEqual(watched, [school_sign_in.paper_checkpoint])
        self.assertIs(self.pro.sign_in.call_args.args[1].checkpoint, school_sign_in.paper_checkpoint)
        self.assertNotIn("school_sign_in", [state for state, _ in self.events])

    def test_another_end_of_the_paper_from_pro_is_not_a_failed_sign_in(self):
        # What else the watch ends a paper with (a problem report pointing at an open PDF) is raised, too.
        from paper_search_school.browser import watchdog
        from paper_search_school.engine.batch_common import UserProvidedPdf

        self.addCleanup(watchdog.clear_interrupt)
        found = UserProvidedPdf(b"%PDF-1.7", "https://www.publisher.example/x.pdf")
        watchdog.interrupt(found)
        self.pro.sign_in.side_effect = found
        with self.assertRaises(UserProvidedPdf):
            self.sign_in()

    def test_a_school_not_tested_is_filled_in_too(self):
        # User, 2026-11-28: a school our tests could not pass may work from the user's own network; tried, and what
        # keeps it from being filled in told on its page, never decided in advance by the lists.
        for status in ("", "trial", "check"):
            with self.subTest(status=status):
                self.setUp()
                self.pro.school_status.configure_mock(return_value=status)
                set_settings(self.d, config=config_mod.load_config())
                self.assertTrue(self.sign_in())
                self.pro.sign_in.assert_called_once()

    def test_what_kept_a_school_from_being_filled_in_is_said(self):
        for outcome, note in (("failed", school_sign_in.SIGN_IN_NO_REPLY), ("no_form", school_sign_in.SIGN_IN_NO_FORM),
                              ("unsafe_form", school_sign_in.SIGN_IN_UNCLEAR)):
            with self.subTest(outcome=outcome):
                self.setUp()
                self.pro.sign_in.configure_mock(return_value=outcome)
                self.assertFalse(self.sign_in())
                self.assertEqual(self.result._sign_in_note, note)
        # Tried again on the next paper: only a wrong password turns it off.
        self.setUp()
        self.pro.sign_in.configure_mock(return_value="failed")
        self.sign_in()
        self.result = SimpleNamespace(doi="10.1000/next")
        self.sign_in()
        self.assertEqual(self.pro.sign_in.call_count, 2)

    def test_a_page_with_no_form_is_said_so_once_it_has_shown_none_for_a_while(self):
        self.pro.ready.configure_mock(return_value=False)
        with patch.object(school_sign_in.time, "time", return_value=1000.0):
            self.assertFalse(self.sign_in())
        self.assertFalse(getattr(self.result, "_sign_in_note", ""))  # a page still being drawn
        with patch.object(school_sign_in.time, "time", return_value=1000.0 + school_sign_in.NO_FORM_NOTE_SEC):
            self.assertFalse(self.sign_in())
        self.assertEqual(self.result._sign_in_note, school_sign_in.SIGN_IN_NO_FORM)
        self.pro.ready.configure_mock(return_value=True)
        self.assertTrue(self.sign_in())
        self.assertNotEqual(getattr(self.result, "_sign_in_note", ""), school_sign_in.SIGN_IN_NO_FORM)

    def test_a_survey_records_what_pro_finds_and_fills_nothing(self):
        self.pro.survey = Mock(return_value="cas.hongmulan.example: passwords=1 account=yes send=yes; send control '登 录' takes a click")
        with patch.dict(os.environ, {school_login.SURVEY_ENV: "press"}):
            self.result = SimpleNamespace(doi="10.1000/pressed")
            self.assertFalse(self.sign_in())
            self.assertTrue(self.pro.survey.call_args.kwargs["press"])
        self.result, self.events = SimpleNamespace(doi="10.1000/x"), []
        self.pro.survey.reset_mock()
        with patch.dict(os.environ, {school_login.SURVEY_ENV: "1"}):
            self.assertFalse(self.sign_in())
            self.assertFalse(self.sign_in())
        self.pro.sign_in.assert_not_called()
        self.assertEqual(self.pro.survey.call_count, 1)
        self.assertIs(self.result._survey_finished, True)  # the login wait ends: on to the next school
        self.assertEqual(self.events, [("school_sign_in_survey", self.pro.survey.return_value)])

    def test_every_paper_fills_however_many_an_hour(self):
        # The cap of 6 a school and hour is gone (user, 2026-12-10): one fill a paper, each noted for a school's test.
        for n in range(10):
            self.result = SimpleNamespace(doi=f"10.1000/{n}")
            self.assertTrue(self.sign_in())
        self.assertEqual(self.pro.sign_in.call_count, 10)
        self.assertEqual([state for state, _ in self.events], ["school_sign_in"] * 10)
        self.assertEqual(len(json.loads((self.dir / "turns.json").read_text(encoding="utf-8"))[ENTITY]), 10)


SURVEYED = "a" * 64  # the certificate Pro's survey saw on the school's page (SHA-256, hex)


class ALoginPageWithACertificateChromeWillNotTake(TempConfig):
    """A school whose login page's certificate has expired or is not trusted (one tested had run out in 2022): Chrome's warning
    passed and the account typed in for the very certificate Pro's survey saw there only (user, 2026-11-20)."""

    def setUp(self):
        super().setUp()
        school_login.save(ENTITY, "20261234", PASSWORD)
        self.pro = SimpleNamespace(school_status=Mock(return_value="verified"), ready=Mock(return_value=True),
                                   sign_in=Mock(return_value="submitted"),
                                   certificates=Mock(return_value={"cas.hongmulan.example": SURVEYED}))
        self.enterContext(patch.object(school_login, "module", return_value=self.pro))
        self.enterContext(patch.object(school_login, "_turns_file", return_value=self.dir / "turns.json"))
        self.events: list[tuple[str, str]] = []
        self.d = SimpleNamespace(webpage=SimpleNamespace(kinds=SimpleNamespace(login_wait_page=Mock(return_value="school_login"),
                                                                                 idp_confirmation=Mock(return_value=""))),
                                 article=stand_in_article(config=config_mod.load_config(),
                                                          event=lambda result, state, detail="": self.events.append((state, detail))))
        self.d._choose_way = lambda page, result, school: SchoolSignIn._choose_way(self.d, page, result, school)
        self.result = SimpleNamespace(doi="10.1000/x")
        self.certificate = self.enterContext(patch.object(school_login, "page_certificate"))
        self.passed = self.enterContext(patch.object(school_login, "pass_warning", return_value=True))
        self.enterContext(patch.object(school_login, "warning_for",
                                       side_effect=lambda page, hosts: "cas.hongmulan.example" if "cas.hongmulan.example" in hosts else ""))

    def past_warning(self, url="chrome-error://chromewebdata/") -> bool:
        self.page = SimpleNamespace(url=url)
        return SchoolSignIn.past_school_certificate_warning(self.d, self.page, self.result)

    def sign_in(self, url="https://cas.hongmulan.example/cas/login") -> bool:
        self.page = SimpleNamespace(url=url)
        return SchoolSignIn.school_sign_in(self.d, self.page, self.result)

    def test_which_certificates_may_get_the_account(self):
        pins = {"cas.hongmulan.example": SURVEYED}
        allows = lambda host, error, digest: school_login.certificate_allows(host, error, digest, pins)  # noqa: E731
        self.assertTrue(allows("cas.hongmulan.example", "", "b" * 64))  # one Chrome takes: as before
        self.assertTrue(allows("cas.hongmulan.example", "net::ERR_CERT_DATE_INVALID", SURVEYED))
        self.assertFalse(allows("cas.hongmulan.example", "net::ERR_CERT_DATE_INVALID", "b" * 64))
        self.assertFalse(allows("cas.hongmulan.example", "net::ERR_CERT_DATE_INVALID", ""))
        self.assertFalse(allows("idp.hongmulan.example", "net::ERR_CERT_AUTHORITY_INVALID", SURVEYED))  # another host
        self.assertFalse(allows("cas.hongmulan.example", "?", ""))  # unread, for a host with one: nothing
        self.assertTrue(allows("idp.hongmulan.example", "?", ""))  # unread elsewhere (no DevTools): as before
        # Past the warning only for the one surveyed, read on the warning itself.
        self.assertTrue(school_login.warning_certificate("CAS.hongmulan.example", "net::ERR_CERT_DATE_INVALID", SURVEYED, pins))
        self.assertFalse(school_login.warning_certificate("cas.hongmulan.example", "", SURVEYED, pins))
        self.assertFalse(school_login.warning_certificate("cas.hongmulan.example", "?", "", pins))
        self.assertEqual(school_login.pro_certificates(SimpleNamespace(), ENTITY), {})  # an older Pro
        self.assertEqual(school_login.pro_certificates(SimpleNamespace(certificates=lambda e: {"CAS.x.example ": "AB"}), ENTITY),
                         {"cas.x.example": "ab"})

    def test_the_warning_passed_for_the_certificate_surveyed(self):
        self.certificate.return_value = ("net::ERR_CERT_DATE_INVALID", SURVEYED)
        self.assertTrue(self.past_warning())
        self.passed.assert_called_once()
        self.assertEqual(self.events[-1], ("school_certificate", "cas.hongmulan.example: net::ERR_CERT_DATE_INVALID taken, the one surveyed"))
        self.assertFalse(self.past_warning())  # once a paper
        # Then filled in on that page, its certificate the one surveyed.
        self.assertTrue(self.sign_in())
        self.pro.sign_in.assert_called_once()

    def test_another_certificate_is_neither_passed_nor_given_the_account(self):
        self.certificate.return_value = ("net::ERR_CERT_AUTHORITY_INVALID", "b" * 64)
        self.assertFalse(self.past_warning())
        self.passed.assert_not_called()
        self.assertEqual(self.result._sign_in_note, school_sign_in.SIGN_IN_CERTIFICATE)
        self.assertFalse(self.sign_in())  # the user went past the warning: still nothing typed
        self.pro.sign_in.assert_not_called()

    def test_a_page_that_changed_its_certificate_once_past_the_warning(self):
        self.certificate.side_effect = [("net::ERR_CERT_DATE_INVALID", SURVEYED), ("net::ERR_CERT_DATE_INVALID", "b" * 64)]
        self.assertFalse(self.past_warning())
        self.assertEqual(self.result._sign_in_note, school_sign_in.SIGN_IN_CERTIFICATE)
        self.assertIn("not the certificate surveyed", self.events[-1][1])

    def test_nothing_done_without_the_account_on_or_a_warning_for_the_schools_page(self):
        self.certificate.return_value = ("net::ERR_CERT_DATE_INVALID", SURVEYED)
        self.assertFalse(self.past_warning("https://www.publisher.example/"))  # not Chrome's warning page
        self.pro.certificates.return_value = {"other.example": SURVEYED}
        self.assertFalse(self.past_warning())  # a warning for a page Pro has no certificate for
        self.pro.certificates.return_value = {"cas.hongmulan.example": SURVEYED}
        school_login.save(ENTITY, "", "", enabled=False)
        set_settings(self.d, config=config_mod.load_config())
        self.assertFalse(self.past_warning())  # the school's sign-in turned off
        self.passed.assert_not_called()

    def test_a_page_past_the_warning_the_user_went_through_gets_nothing(self):
        # A school Pro has no certificate for: its page's certificate Chrome will not take, the user went on.
        self.pro.certificates.return_value = {}
        self.certificate.return_value = ("net::ERR_CERT_COMMON_NAME_INVALID", "b" * 64)
        self.assertFalse(self.sign_in())
        self.pro.sign_in.assert_not_called()
        self.assertEqual(self.events[-1], ("school_sign_in_skipped", "certificate not taken: net::ERR_CERT_COMMON_NAME_INVALID"))


class TheSettingsPage(TempConfig):
    def api(self):
        from paper_search_school.ui.progress_capsule import Api

        return Api.__new__(Api)

    def test_saved_school_rows_carry_the_pro_entry_label(self):
        pro = SimpleNamespace(school_status=lambda entity: 'check', school_counts=lambda: {},
                              school_entry=lambda entity: {'entry': 'qr_only', 'app': '企业微信'})
        with patch('paper_search_school.ui.progress_capsule.pro_features', return_value=True), \
             patch.object(school_login, 'module', return_value=pro):
            state = self.api().school_login_state()
        self.assertTrue(state['ok'])
        self.assertEqual(state['schools'][0]['entry'], 'qr_only')
        self.assertEqual(state['schools'][0]['app'], '企业微信')

    def test_each_school_says_whether_the_next_school_switch_takes_it(self):
        # 2026-12-10: the page numbered every school under 没权限时换下一所学校, a school without an account or with its
        # 自动登录 off among them, which the switch skips (school_switch.schools).
        b, c = "https://idp.baiyang.example/idp", "https://idp.qingsong.example/idp"
        config = config_mod.load_config()
        config["saved_schools"] = [*config.get("saved_schools", []), {"school_name": "白杨大学", "idp_entity_id": b},
                                   {"school_name": "青松大学", "idp_entity_id": c}]
        config_mod.save_config(config)
        school_login.save(b, "u", "p")
        school_login.save(b, "", "", enabled=False)  # 自动登录 off; 青松大学 has no account
        pro = SimpleNamespace(school_status=lambda entity: "surveyed", school_counts=lambda: {})
        with patch("paper_search_school.ui.progress_capsule.pro_features", return_value=True), \
             patch.object(school_login, "module", return_value=pro):
            state = self.api().school_login_state()
            self.assertEqual([(s["name"], s["switching"]) for s in state["schools"]],
                             [("红木兰大学", True), ("白杨大学", False), ("青松大学", False)])
            school_login.save(b, "", "", enabled=True)
            school_login.save(c, "u", "p")
            self.assertEqual([s["switching"] for s in self.api().school_login_state()["schools"]], [True, True, True])

    def test_what_the_page_reads_and_saves(self):
        api = self.api()
        with patch("paper_search_school.ui.progress_capsule.pro_features", return_value=True), \
             patch.object(school_login, "module", return_value=None):
            state = api.school_login_state()
            self.assertEqual((state["ok"], state["saved"], state["school"], state["pro"]), (True, False, "红木兰大学", False))
            self.assertEqual([(s["name"], s["current"]) for s in state["schools"]], [("红木兰大学", True)])
            state = api.save_school_login("20261234", PASSWORD, True)
            self.assertEqual((state["saved"], state["username"], state["enabled"]), (True, "2******4", True))
            self.assertNotIn(PASSWORD, repr(state))
            # The page's fields: the password there, hidden until its eye shows it (user, 2026-11-19).
            self.assertEqual(api.school_login_saved(), {"username": "20261234", "password": PASSWORD})
            self.assertEqual(api.school_login_saved(ENTITY), {"username": "20261234", "password": PASSWORD})
            self.assertFalse(api.save_school_login("", "", True)["ok"] is False)
            self.assertFalse(api.clear_school_login()["saved"])
            self.assertFalse(api.save_school_login("x", "y", True, "https://idp.not-added.example/idp")["ok"])
        with patch("paper_search_school.ui.progress_capsule.pro_features", return_value=False):
            self.assertFalse(api.school_login_state()["ok"])
            self.assertEqual(api.school_login_saved(), {})

    def test_saving_keeps_auto_login_as_the_switch_stands(self):
        # wintest48: 自动登录 switched off and 保存 pressed: it was on again (every save sent it on). The page's 保存 sends
        # None: on for an account saved the first time, and for one the school refused (更新密码后保存); one the user
        # switched off stays off.
        api = self.api()
        with patch("paper_search_school.ui.progress_capsule.pro_features", return_value=True), \
             patch.object(school_login, "module", return_value=None):
            self.assertTrue(api.save_school_login("20261234", PASSWORD, None)["enabled"])
            self.assertFalse(api.save_school_login("", "", False)["enabled"])  # the switch
            self.assertFalse(api.save_school_login("20261234", "new-" + PASSWORD, None)["enabled"])
            school_login.turn_off(ENTITY, "rejected")
            self.assertTrue(api.save_school_login("20261234", "newer-" + PASSWORD, None)["enabled"])
            self.assertTrue(api.save_school_login("", "", True)["enabled"])  # the switch, as before

    def test_several_schools_each_its_account_one_the_default(self):
        # User, 2026-11-20: several schools on the page, found by name in any language in the federations'
        # lists (only a school found there is kept), each with its account; one the default for downloads.
        from paper_search_school.schools import lookup

        other_entity = "https://idp.lanshan.example/idp/shibboleth"
        other = lookup.School(name="蓝杉大学", name_en="Lanshan University", entity_id=other_entity, federation="carsi",
                              domain="lanshan.example")
        statuses = {ENTITY: "surveyed", other_entity: "check"}
        pro = SimpleNamespace(school_status=lambda entity: statuses.get(entity, ""),
                              school_counts=lambda: {"filled": 461, "check": 287},
                              school_list=lambda: [{"key": ENTITY, "name": "红木兰大学", "name_en": "Mulan University", "country": "中国",
                                                    "province": "广东", "status": "surveyed"},
                                                   {"key": "https://idp.westmarsh.example/idp", "name": "Westmarsh University",
                                                    "country": "美国", "area": "马萨诸塞州", "kind": "大学", "status": "surveyed",
                                                    "names": {"zh": "西沼大学", "ja": "", "ko": 3}},
                                                   {"key": "https://idp.hualian.example/idp", "name": "華蓮大學",
                                                    "name_en": "Hualian University", "country": "台湾", "status": "surveyed"},
                                                   {"x": 1}])

        def find(query, config, data_dir, also=()):
            hit = query in ("Lanshan University", "蓝杉大学", other_entity)
            return lookup.Lookup(school=other if hit else None)

        api = self.api()
        with patch("paper_search_school.ui.progress_capsule.pro_features", return_value=True), \
             patch.object(school_login, "module", return_value=pro), patch.object(lookup, "find", side_effect=find) as finder:
            self.assertEqual(api.school_login_state()["counts"], {"filled": 461, "check": 287})
            # 支持哪些学校 (user, 2026-11-20): the schools Pro knows; an entry without a name left out. The area and
            # kind handed on, which split the big countries (2026-11-21: left out, the US was not split by state).
            # Its names in other languages too (Wikidata's, 2026-11-21), only those given as text.
            self.assertEqual(api.school_support_list(), {"ok": True, "schools": [
                {"key": ENTITY, "name": "红木兰大学", "name_en": "Mulan University", "country": "中国", "province": "广东", "area": "",
                 "kind": "", "status": "surveyed", "entry": "", "app": "", "names": {}},
                {"key": "https://idp.westmarsh.example/idp", "name": "Westmarsh University", "name_en": "", "country": "美国",
                 "province": "", "area": "马萨诸塞州", "kind": "大学", "status": "surveyed", "entry": "", "app": "", "names": {"zh": "西沼大学"}},
                {"key": "https://idp.hualian.example/idp", "name": "華蓮大學", "name_en": "Hualian University", "country": "台湾",
                 "province": "", "area": "", "kind": "", "status": "surveyed", "entry": "", "app": "", "names": {}}]})
            # 添加学校 searches 支持哪些学校's way too (user, 2026-11-21: 台湾 found nothing there): by a name Pro has (its
            # Chinese one), a country (in Chinese or English), a state; with its names for the page.
            self.assertEqual([(r["key"], r["federation"]) for r in api.find_school("台湾")["results"]],
                             [("https://idp.hualian.example/idp", "台湾")])
            self.assertEqual([r["key"] for r in api.find_school("taiwan")["results"]], ["https://idp.hualian.example/idp"])
            self.assertEqual([r["names"] for r in api.find_school("西沼")["results"]], [{"zh": "西沼大学"}])
            self.assertEqual(len(api.find_school("马萨诸塞")["results"]), 1)
            self.assertIn("没有找到", api.find_school("Nowhere College")["note"])
            self.assertFalse(api.find_school(" ")["ok"])
            self.assertFalse(api.add_school("https://idp.unknown.example/idp")["ok"])
            found = api.find_school("Lanshan University")
            self.assertEqual([(r["name"], r["status"], r["added"]) for r in found["results"]], [("蓝杉大学", "check", False)])
            # 添加 takes the school found, not looked up again (user, 2026-11-20: the page seemed stuck).
            looked = finder.call_count
            state = api.add_school(other_entity)
            self.assertEqual(finder.call_count, looked)
            self.assertEqual([(s["name"], s["current"], s["status"]) for s in state["schools"]],
                             [("红木兰大学", True, "surveyed"), ("蓝杉大学", False, "check")])
            self.assertTrue(api.find_school("蓝杉大学")["results"][0]["added"])
            # Each school its own account.
            api.save_school_login("20261234", PASSWORD, True)
            api.save_school_login("lanshan-1", "lanshan-pw", True, other_entity)
            self.assertEqual(api.school_login_saved(other_entity), {"username": "lanshan-1", "password": "lanshan-pw"})
            self.assertEqual(api.school_login_saved()["username"], "20261234")
            # The default school switched here: the download's school (the config's own fields) with it.
            state = api.set_default_school(other_entity)
            self.assertEqual([(s["name"], s["current"]) for s in state["schools"]], [("蓝杉大学", True), ("红木兰大学", False)])
            self.assertEqual(config_mod.load_config()["idp_entity_id"], other_entity)
            self.assertEqual(state["username"], school_login.masked("lanshan-1"))
            # The default one stays; another goes, its account with it.
            self.assertFalse(api.forget_school(other_entity)["ok"])
            state = api.forget_school(ENTITY)
            self.assertEqual([s["name"] for s in state["schools"]], ["蓝杉大学"])
            self.assertIsNone(school_login.saved(config_mod.load_config(), ENTITY))


class AnImageCodeReadByTheCaptchaService(unittest.TestCase):
    """The image code on a school's sign-in page, read by the user's YesCaptcha (user, 2026-11-26)."""

    CONFIG = {"captcha_service": "yescaptcha", "captcha_key": "client-key-for-tests", "captcha_timeout": 90}

    def test_without_the_service_the_code_is_the_users(self):
        # A maintainer's configured environment/key file must not change this no-key case.
        with patch("paper_search_school.browser.challenge.services.solver.key", return_value=""):
            self.assertIsNone(school_sign_in._school_code_ask({}, None, Mock()))
            self.assertIsNone(school_sign_in._school_code_ask({"captcha_service": "yescaptcha"}, None, Mock()))

    def test_only_the_picture_goes_to_the_service(self):
        from paper_search_school.browser.challenge.services import solver

        with patch.object(solver, "solve_image", return_value="2585") as solve:
            read = school_sign_in._school_code_ask(self.CONFIG, solver.Budget(limit=5), Mock())
            self.assertEqual(read(b"\x89PNG\r\npicture"), "2585")
        self.assertEqual(solve.call_args.args, (b"\x89PNG\r\npicture", self.CONFIG))
        self.assertLessEqual(solve.call_args.kwargs["timeout"], school_sign_in.SCHOOL_CODE_SEC)

    def test_the_runs_budget_used_up_sends_nothing(self):
        from paper_search_school.browser.challenge.services import solver

        say = Mock()
        with patch.object(solver, "solve_image", return_value="2585") as solve:
            read = school_sign_in._school_code_ask(self.CONFIG, solver.Budget(limit=0), say)
            self.assertEqual(read(b"\x89PNG\r\npicture"), "")
        solve.assert_not_called()
        self.assertIn("budget", say.call_args.args[0])

if __name__ == "__main__":
    unittest.main()
