"""After the school's login the IdP may leave the browser on the school's own site
(a school's portal after CAS, 2026-11-02): such a page,
unchanged for a while, ends the item as idp_no_return_to_publisher. Mocked pages."""
import unittest
from types import SimpleNamespace
from unittest.mock import MagicMock, Mock, patch

from paper_search_school.engine import access_rules, bridge
from paper_search_school.engine.waits import verification as batch_waits
from paper_search_school.engine.article import events as article_events
from paper_search_school.engine.waits import deadlines as wait_deadlines, user_requests as waits_user_requests
from paper_search_school.engine.login import endings as login_endings, login_steps as batch_login, login_flow
from paper_search_school.engine.login import school_sign_in as login_school_sign_in
from paper_search_school.engine.batch import DownloadResult, PublisherBatchDownloader
from paper_search_school.publishers.model import PublisherProfile
import time

DOI = "10.1061/jsendh.steng-16404"
ARTICLE = "https://ascelibrary.org/doi/10.1061/JSENDH.STENG-16404"
CHOOSER = "https://ascelibrary.org/action/ssostart?redirectUri=%2Fdoi%2F10.1061%2FJSENDH.STENG-16404"
IDP = "https://idp.example.edu.cn/idp/profile/SAML2/Redirect/SSO?execution=e1s1"
CAS = "https://uis.example.edu.cn/login?service=https%3A%2F%2Fidp.example.edu.cn%2Fidp"
PORTAL = "https://uis.example.edu.cn/login/home.do"
CONFIG = {"publisher_institution_federation": "carsi", "idp_entity_id": "https://idp.example.edu.cn/idp/shibboleth"}
PROFILE = PublisherProfile(name="Fixture Press", article_url_template="https://ascelibrary.org/doi/{doi}",
                           pdf_url_templates=(), success_url_markers=("ascelibrary.org/doi/",), auth_url_markers=(),
                           auth_title_markers=(), sso_text_markers=(), base_domains=("ascelibrary.org",))
PORTAL_PAGE = {"ready": True, "login": False, "handover": False}


class RegistrableDomainTests(unittest.TestCase):
    def test_a_school_s_domain_keeps_its_registry_suffix(self):
        for host, domain in (("idp.example.edu.cn", "example.edu.cn"), ("uis.example.edu.cn", "example.edu.cn"),
                             ("login.example.ac.uk", "example.ac.uk"), ("idp.example.org", "example.org"),
                             ("example.edu", "example.edu")):
            self.assertEqual(access_rules.registrable_domain(host), domain, host)


class SchoolSiteTests(unittest.TestCase):
    def setUp(self):
        self.d = PublisherBatchDownloader(CONFIG, profile=PROFILE, institution_query="Example University")
        self.result = DownloadResult(doi=DOI, status="failed", article_url=ARTICLE)
        self.result._visited_idp = True
        self.page = Mock(url=PORTAL)
        self.state = dict(PORTAL_PAGE)
        self.page.evaluate.side_effect = lambda script, *args: self.state if script == self.d.waits.deadlines._SCHOOL_PAGE_STATE_JS else ""

    def check(self, at):
        with patch.object(time, "time", return_value=at), \
             patch("paper_search_school.engine.login.login_steps.time.time", return_value=at):
            return self.d.waits.deadlines.stuck_on_school_site(self.page, self.result)

    def test_the_school_s_portal_unchanged_for_its_time_ends_the_login(self):
        self.assertEqual(self.check(100.0), "")
        self.assertEqual(self.check(105.0), "")
        self.assertEqual(self.check(112.0), PORTAL)

    def test_its_login_form_and_a_saml_hand_over_keep_the_wait(self):
        for state in ({**PORTAL_PAGE, "login": True}, {**PORTAL_PAGE, "handover": True}, {**PORTAL_PAGE, "ready": False}):
            with self.subTest(state=state):
                self.state = state
                self.assertEqual(self.check(100.0), "")
                self.assertEqual(self.check(200.0), "")

    def test_only_after_the_login_started_and_only_on_the_school_s_site(self):
        self.result._visited_idp = False
        self.check(100.0)
        self.assertEqual(self.check(200.0), "")  # no IdP, no login form seen yet
        self.state = {**PORTAL_PAGE, "login": True}
        self.check(201.0)  # the school's login form: the login has started
        self.state = dict(PORTAL_PAGE)
        self.check(202.0)
        self.assertEqual(self.check(215.0), PORTAL)
        for url in (ARTICLE, "https://www.other-school.edu.cn/home"):
            with self.subTest(url=url):
                self.page.url = url
                self.check(300.0)
                self.assertEqual(self.check(400.0), "")


    def test_the_page_the_school_sign_in_left_to_the_user_is_their_step_never_a_stop(self):
        # Windows 2026-12-10 (a test school's slider): the 12 s counted from the school's login page included Pro's own
        # sign-in, and the second it said needs_user the login ended as idp_no_return_to_publisher (学校登录系统出错).
        self.page.url = CAS
        self.assertEqual(self.check(100.0), "")
        self.result._handed_to_user = CAS
        self.assertEqual(self.check(200.0), "")
        self.assertEqual(self.check(400.0), "")
        # A page the program does not read as a login form (the slider over it): the user's step all the same.
        self.d.webpage.kinds.is_human_login_page = Mock(return_value=False)
        self.d.article.paper.item_result = DownloadResult(doi=DOI, status="failed", article_url=ARTICLE)
        self.assertFalse(self.d.webpage.kinds.users_login_step(self.page))
        self.d.article.paper.item_result = self.result
        self.assertTrue(self.d.webpage.kinds.users_login_step(self.page))
        # Once the user has signed in, the school's portal the IdP left the browser on still ends the login.
        self.page.url = PORTAL
        self.assertFalse(self.d.webpage.kinds.users_login_step(self.page))
        self.assertEqual(self.check(500.0), "")
        self.assertEqual(self.check(512.0), PORTAL)


class LoginLoopTests(unittest.TestCase):
    def test_the_login_wait_ends_on_the_portal_with_its_reason(self):
        d = PublisherBatchDownloader(CONFIG, profile=PROFILE, login_timeout_sec=300)
        result = DownloadResult(doi=DOI, status="failed", article_url=ARTICLE)
        d.article.paper.item_result = result
        d.login.return_from_login_site = Mock(return_value=False)
        for name in ("click_openathens_entry", "follow_federated_login_option"):
            setattr(d.login.entry_finder, name, Mock(return_value=False))
        d.login.choose_school.select_institution = Mock(return_value=False)
        d.login.school_search.click_optional_continue = Mock(return_value=False)
        d.waits.navigation.return_to_record_article_if_needed = Mock(return_value=False)
        d.waits.user_requests.check_user_decision = Mock(return_value=False)
        for name in ("institution_pdf_entitlement_missing", "article_access_available",
                     "has_publisher_institution_session"):
            setattr(d.webpage.access, name, Mock(return_value=False))
        for name in ("challenge_shell", "is_challenge_page"):
            setattr(d.webpage.kinds, name, Mock(return_value=False))
        d.webpage.controls.dismiss_cookie_banners = Mock(return_value=False)
        d.login.entry_finder.click_sso_entry = Mock(return_value=True)
        d.login.endings.login_block_reason = Mock(return_value="")
        d.webpage.controls.title = Mock(return_value="个人桌面")
        d.webpage.access.looks_logged_out = Mock(return_value=True)
        page = MagicMock()
        page.url = CHOOSER
        page.locator.return_value.inner_text.return_value = ""
        page.locator.return_value.count.return_value = 0
        page.evaluate.side_effect = lambda script, *args: PORTAL_PAGE if script == d.waits.deadlines._SCHOOL_PAGE_STATE_JS else ""
        clock = [1000.0]
        steps = iter([IDP, CAS, PORTAL])

        def sleep(seconds):
            clock[0] += seconds
            page.url = next(steps, page.url)
        # The browser watchdog also sleeps on the standard time module. Keep
        # this simulated login clock local so its thread cannot advance the
        # user's navigation or consume the wait budget.
        login_clock = SimpleNamespace(time=lambda: clock[0], monotonic=lambda: clock[0], sleep=sleep)
        with patch.object(batch_login, "time", login_clock), patch.object(login_flow, "time", login_clock), \
             patch.object(login_endings, "time", login_clock), patch.object(login_school_sign_in, "time", login_clock), \
             patch.object(batch_waits, "time", login_clock), \
             patch.object(waits_user_requests, "time", login_clock), patch.object(wait_deadlines, "time", login_clock), \
             patch.object(article_events, "time", login_clock):
            self.assertFalse(d.login.complete_login_from_current_page(page, result))
        self.assertEqual(result.reason, "idp_no_return_to_publisher")
        self.assertLess(clock[0] - 1000, 30)
        event = next(e for e in result.events if e["state"] == "idp_no_return_to_publisher")
        self.assertTrue(event["detail"].startswith(PORTAL))
        self.assertEqual(result.events[-1]["state"], "wait")  # the login waited >10 s: how it ended
        self.assertIn("ended: idp_no_return_to_publisher", result.events[-1]["detail"])
        self.assertEqual(result._stopped_host, "uis.example.edu.cn")


class RefusedPasswordTests(unittest.TestCase):
    def test_a_wait_after_a_refused_password_that_ends_without_a_sign_in_says_the_account(self):
        # wintest48: the saved password refused, the user signed in no other way: 要你处理 · 学校账号有问题, not a
        # wait run out (and not 网站出错).
        from pathlib import Path
        from tests.support.components import item_download
        d = PublisherBatchDownloader(CONFIG, profile=PROFILE)
        d.login.endings.login_block_reason = Mock(return_value="")
        d.webpage.access.write_diagnostic = Mock()
        d.webpage.kinds.login_wait_page = Mock(return_value="school_login")
        page = Mock(url=CAS)
        for refused, reason, said in ((True, "login_timeout", "login_credentials_rejected"),
                                      (True, "sso_required", "login_credentials_rejected"),
                                      (True, "institution_not_registered", "institution_not_registered"),
                                      (False, "login_timeout", "login_timeout")):
            with self.subTest(refused=refused, reason=reason):
                result = DownloadResult(doi=DOI, status="failed", article_url=ARTICLE)
                result.reason = reason
                if refused:
                    result._sign_in_rejected = True
                ended = item_download(d, page)._login_failed(page, result, Path("."))
                self.assertEqual((ended.reason, ended.state), (said, said))


    def test_the_login_after_a_pdf_that_asked_for_it_says_the_account_too(self):
        # wintest49: Wiley's PDF asked for a login, the saved password was refused, nobody signed in: 等你登录超时
        # (the login after the PDF does not go through _login_failed).
        from pathlib import Path
        from tests.support.components import item_download
        for refused, said in ((True, "login_credentials_rejected"),):
            with self.subTest(refused=refused):
                d = PublisherBatchDownloader(CONFIG, profile=PROFILE)
                d.webpage.access.write_diagnostic = Mock()
                d.webpage.access.decision_text = Mock(return_value="out (closed): denial panel")
                d.webpage.access.article_access_available = Mock(return_value=False)
                d.webpage.kinds.login_wait_page = Mock(return_value="school_login")
                result = DownloadResult(doi=DOI, status="failed", article_url=ARTICLE)

                def login(page, result, refused=refused):
                    result._sign_in_rejected = refused
                    d.waits.deadlines.wait_ran_out(result)
                    return False

                d.login.complete_login_from_current_page = Mock(side_effect=login)
                page = Mock(url=CAS)
                item = item_download(d, page, SimpleNamespace(doi=DOI), Path("."))
                item.result = result
                ended = item.login_then_pdf(None, True, False, [])
                self.assertEqual((ended.reason, ended.state), (said, said))


class BridgeTests(unittest.TestCase):
    def test_the_code_is_a_login_failure_with_the_school_s_host(self):
        result = DownloadResult(doi=DOI, status="failed", state="idp_no_return_to_publisher",
                                reason="idp_no_return_to_publisher")
        result._stopped_host = "uis.example.edu.cn"
        self.assertEqual(bridge._failure_reason_code(result), "idp_no_return_to_publisher")
        self.assertEqual(bridge._FAILURE_KINDS["idp_no_return_to_publisher"][0], "idp_no_return_to_publisher")
        artifacts = bridge._browser_artifacts(result, SimpleNamespace(name="Fixture Press"))
        self.assertEqual(artifacts["stopped_host"], "uis.example.edu.cn")
        result._stopped_host = "uis.example.edu.cn/?token=x"
        self.assertNotIn("stopped_host", bridge._browser_artifacts(result, SimpleNamespace(name="x")))
        # Where a wait on a school login ended goes to the caller as one fixed word (2026-11-15).
        result.login_wait_page = "school_login"
        self.assertEqual(bridge._browser_artifacts(result, SimpleNamespace(name="x"))["login_wait_page"], "school_login")
        result.login_wait_page = "school_login?token=x"
        self.assertNotIn("login_wait_page", bridge._browser_artifacts(result, SimpleNamespace(name="x")))
