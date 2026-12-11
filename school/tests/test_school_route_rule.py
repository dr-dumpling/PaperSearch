"""A school login only through a school route (user, 2026-11-18).

An MDPI page whose full text was not seen went on to MDPI's own account login
(auth.mdpi.com: e-mail, password, ORCID) and waited for the user. Now: a page with no
way to any school's login, or the publisher's own account sign-in, ends the login at
once (``no_institution_entry``) and the same site's later papers in the batch do not
look again; an article open to all whose page shows no full text starts no school
login. A page with an institution entry logs in as before. Mocked pages; the two page
scripts themselves on synthetic pages in a local Chrome (opt-in)."""
import os
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import MagicMock, Mock, patch

from paper_search_school.engine.login import publishers_without_route as login_routes
from paper_search_school.ui import progress_reporter
from paper_search_school.diagnostics.download_diagnostics import serialize_download_result
from paper_search_school.engine import access_rules, bridge
from paper_search_school.engine.login import login_steps as batch_login, login_flow
from paper_search_school.engine.batch import DownloadResult, PaperRecord, PublisherBatchDownloader
from paper_search_school.engine.login.login_steps import GENERIC_ENTRY_MISSING, NO_INSTITUTION_ENTRY
from paper_search_school.publishers.model import PublisherProfile
from paper_search_school.publishers.site import site_profile
from tests.support.components import item_download, set_settings
from tests.thread_clock import SleepOnThisThread, this_thread_only
from paper_search_school.engine.webpage.kinds import PageKinds
from paper_search_school.engine.login.entry_finder import EntryFinder
from paper_search_school.engine.login.endings import LoginEndings
import time

DOI = "10.9999/oa.2026.101"
LATER = "10.9999/oa.2026.102"
ARTICLE = "https://www.openjournals.example/2026/1/101"
ACCOUNT = "https://auth.openjournals.example/login?return=%2F2026%2F1%2F101"
HOST = "www.openjournals.example"
PROFILE = PublisherProfile(name="Open Fixture Press", article_url_template="https://doi.org/{doi}",
                           pdf_url_templates=(), success_url_markers=("openjournals.example/",), auth_url_markers=(),
                           auth_title_markers=(), sso_text_markers=(),
                           base_domains=("www.openjournals.example", "openjournals.example"))
CONFIG = {"publisher_institution_federation": "carsi", "school_name": "红木兰大学",
          "school_name_en": "Hong Mu-lan University", "idp_entity_id": "https://idp.example.edu.cn/idp/shibboleth"}
NONE_SHOWN = {"signs": [], "password": False, "credential": False, "social": False, "ready": True}
PERSONAL = {**NONE_SHOWN, "password": True, "credential": True, "social": True}
ENTRY = {**NONE_SHOWN, "signs": ['control "Institutional login" -> https://www.openjournals.example/action/ssostart']}
CONTROLS = ['"Sign In / Sign Up" -> /user/login']
CC = "meta dc.rights: https://creativecommons.org/licenses/by/4.0/"


def fake_page(url=ARTICLE, route=NONE_SHOWN, opens=None, boxes=0):
    """A page answering the route script with ``route`` (a dict, or a function giving one),
    the open-access script with ``opens``, its sign-in controls with ``CONTROLS``."""
    page = MagicMock()
    page.url = url
    page.frames = []
    page.is_closed.return_value = False
    page.locator.return_value.count.return_value = boxes
    page.locator.return_value.first.is_visible.return_value = False

    def evaluate(script, *args):
        if script == PageKinds._SCHOOL_ROUTE_JS:
            return route() if callable(route) else route
        if script == access_rules.OPEN_SIGNS_JS:
            return opens
        if script == LoginEndings._SIGN_IN_CONTROLS_JS:
            return list(CONTROLS)
        return None

    page.evaluate.side_effect = evaluate
    del page.new_page  # a page, not a context
    return page


class Isolated(unittest.TestCase):
    """Each test with a data folder of its own (the batch's memory is a file there)."""

    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        env = patch.dict(os.environ, {"SCHOOL_DATA_DIR": folder.name})
        env.start()
        self.addCleanup(env.stop)
        self.batch_id = "batch-1"
        current = patch.object(progress_reporter, "batch_id", side_effect=lambda: self.batch_id)
        current.start()
        self.addCleanup(current.stop)

    def downloader(self):
        d = PublisherBatchDownloader(CONFIG, profile=PROFILE, institution_query="红木兰大学", login_timeout_sec=300)
        d.login.entry_finder.click_openathens_entry = Mock(return_value=False)
        d.login.choose_school.select_institution = Mock(return_value=False)
        d.webpage.access.institution_pdf_entitlement_missing = Mock(return_value=False)
        d.webpage.kinds.challenge_shell = Mock(return_value=False)
        d.webpage.controls.dismiss_cookie_banners = Mock(return_value=False)
        d.webpage.access.institution_session = Mock(return_value=None)
        d.webpage.access.snapshot = Mock()
        d.login.entry_finder.click_sso_entry = Mock(return_value=False)
        d.webpage.kinds.article_gone_text = Mock(return_value="")  # their pages are articles (no text of theirs is read)
        return d

    def login(self, d, page, doi=DOI, *, retry=False, wait=False):
        """``Login.complete_login_from_current_page``; ``wait``: the school's wait may begin (it
        ends at once), else beginning it fails the test."""
        result = DownloadResult(doi=doi, status="failed", article_url="https://doi.org/" + doi)
        if retry:
            result._pdf_retry_login = True
        d.article.paper.item_result = result
        d.waits.deadlines.school_login_deadline = Mock(return_value=0) if wait else Mock(side_effect=AssertionError("the wait began"))
        with patch.object(time, "sleep", new=SleepOnThisThread()):
            signed_in = d.login.complete_login_from_current_page(page, result)
        return signed_in, result


class NoSchoolRouteTests(Isolated):
    def test_a_page_with_only_a_personal_sign_in_ends_at_once_and_says_why(self):
        d = self.downloader()
        signed_in, result = self.login(d, fake_page())
        self.assertFalse(signed_in)
        self.assertEqual(result.reason, NO_INSTITUTION_ENTRY)
        d.login.entry_finder.click_sso_entry.assert_called_once()  # the entry lookup ran once, nothing is hunted for again
        states = [e["state"] for e in result.events]
        self.assertNotIn("login_state", states)  # no wait for the user
        said = next(e["detail"] for e in result.events if e["state"] == NO_INSTITUTION_ENTRY)
        self.assertIn(ARTICLE, said)
        self.assertIn("access through your institution", said)  # what was looked for
        self.assertIn('"Sign In / Sign Up" -> /user/login',
                      next(e["detail"] for e in result.events if e["state"] == "login_entry_controls"))
        self.assertEqual(d.webpage.access.snapshot.call_args.args[2], "no school login entry")
        # Kept for the batch.
        self.assertIn("no_institution_entry_remembered", states)
        self.assertEqual(login_routes.no_entry_since(HOST, "batch-1"), {"doi": DOI, "reason": NO_INSTITUTION_ENTRY})

    def test_a_publisher_with_rules_of_its_own_missing_its_entry_on_its_site_is_not_adapted_yet(self):
        # Audit of the Windows runs 12-07–12-11: a publisher with an adapter of its own whose entry the rules missed
        # ended as 网站不提供学校登录 (no_institution_entry), its site kept for the batch, its later papers not tried.
        from paper_search_school.adapters import base as adapter_base

        class OwnRules(adapter_base.PublisherAdapter):
            publisher = PROFILE.name.lower()

        with patch.dict(adapter_base._REGISTRY, {PROFILE.name.lower(): [OwnRules]}):
            d = self.downloader()
            signed_in, result = self.login(d, fake_page())
            self.assertIsInstance(d.login.endings.adapter, OwnRules)
            # A site its rules do not name (its DOI opened elsewhere): the site's, as before.
            elsewhere = fake_page("https://www.digest.example/ja-jp/digest/v22/n12/article")
            other = self.downloader()
            other.article.paper.item_result = DownloadResult(doi=LATER, status="failed")
            other.article.places.note_article_host(elsewhere)
            _, off_site = self.login(other, elsewhere, LATER)
        self.assertFalse(signed_in)
        self.assertEqual(result.reason, "publisher_institution_entry_missing")
        self.assertIn(ARTICLE, next(e["detail"] for e in result.events if e["state"] == "login_entry_missing"))
        self.assertNotIn(NO_INSTITUTION_ENTRY, [e["state"] for e in result.events])
        self.assertNotIn("no_institution_entry_remembered", [e["state"] for e in result.events])
        self.assertEqual(login_routes.no_entry_since(HOST, "batch-1"), {})
        self.assertEqual(d.webpage.access.snapshot.call_args.args[2], "login entry missing")
        self.assertEqual(off_site.reason, NO_INSTITUTION_ENTRY)

    def test_a_personal_sign_in_on_the_site_the_doi_opened_ends_at_once(self):
        # Nature Digest in Springer Nature's list (Windows, 2026-11-24): its DOI opens a site no profile names, whose
        # subscribers' sign-in (e-mail, password) was taken for the school's login page and held the publisher.
        digest = "https://www.digest.example/ja-jp/digest/v22/n12/article"
        d = self.downloader()
        page = fake_page(digest, {**NONE_SHOWN, "password": True, "credential": True}, boxes=1)
        d.article.paper.item_result = DownloadResult(doi=DOI, status="failed", article_url="https://doi.org/" + DOI)
        self.assertEqual(d.webpage.kinds.login_wait_page(page), "school_login")  # not yet known as the article's site
        d.article.places.note_article_host(page)
        self.assertEqual(d.webpage.kinds.login_wait_page(page), "publisher")
        signed_in, result = self.login(d, page)
        self.assertFalse(signed_in)
        self.assertEqual(result.reason, NO_INSTITUTION_ENTRY)
        self.assertNotIn("login_state", [e["state"] for e in result.events])  # no wait for the user

    def test_a_failed_pdfs_login_on_a_site_outside_the_rules_says_the_sites_reason(self):
        # Scientific American in Springer Nature's list (Windows, 2026-11-24): the PDF looked for on nature.com by the
        # publisher's rules (404), then no school login on scientificamerican.com: the site's reason, not 没取到 PDF.
        site = "https://www.magazine.example/article/a-poem"
        first = self.downloader()
        first.article.paper.item_result = DownloadResult(doi=DOI, status="failed", article_url="https://doi.org/" + DOI)
        first.article.places.note_article_host(fake_page(site))
        self.login(first, fake_page(site, NONE_SHOWN))
        d = self.downloader()
        d.article.paper.item_result = DownloadResult(doi=LATER, status="failed", article_url="https://doi.org/" + LATER)
        d.article.places.note_article_host(fake_page(site))
        signed_in, result = self.login(d, fake_page(site, NONE_SHOWN), LATER, retry=True)
        self.assertFalse(signed_in)
        self.assertEqual(result.reason, NO_INSTITUTION_ENTRY)

    def test_the_first_failed_pdfs_login_on_a_site_outside_the_rules_says_the_sites_reason_too(self):
        # springermedizin.de in Springer Nature's list (Windows, 2026-11-24): the batch's first paper of the site ended
        # as 原因不明 · 没取到 PDF (the PDF looked for on link.springer.com, 404), the next as 网站不提供学校登录.
        site = "https://www.newsportal.example/a-report/51541736"
        d = self.downloader()
        d.article.paper.item_result = DownloadResult(doi=DOI, status="failed", article_url="https://doi.org/" + DOI)
        d.article.places.note_article_host(fake_page(site))
        signed_in, result = self.login(d, fake_page(site, NONE_SHOWN), retry=True)
        self.assertFalse(signed_in)
        self.assertEqual(result.reason, NO_INSTITUTION_ENTRY)
        self.assertEqual(login_routes.no_entry_since("www.newsportal.example", "batch-1"),
                         {"doi": DOI, "reason": NO_INSTITUTION_ENTRY})
        # On the publisher's own site the PDF's reason stays (its rules may be at fault); so too with a route shown.
        for url, route in ((ARTICLE, NONE_SHOWN), (site, ENTRY)):
            with self.subTest(url=url):
                self.batch_id = "batch-" + url[-3:]
                d = self.downloader()
                d.article.paper.item_result = DownloadResult(doi=LATER, status="failed", article_url="https://doi.org/" + LATER)
                d.article.places.note_article_host(fake_page(url))
                signed_in, result = self.login(d, fake_page(url, route), LATER, retry=True)
                self.assertEqual(result.reason, "")

    def test_the_articles_own_page_with_no_entry_to_open_ends_the_login_before_the_page_wait(self):
        # Nature Cities on nature.com (Windows 2026-11-24): no entry the rules knew, a minute on the article, then
        # 原因不明 · 没进入学校登录页. Now ENTRY_LOOK_SEC of it ends the login, its entry looked for on every pass.
        d = self.downloader()
        result = DownloadResult(doi=DOI, status="failed", article_url="https://doi.org/" + DOI)
        d.article.paper.item_result = result
        self.assertLess(d.login.endings.ENTRY_LOOK_SEC, d.waits.deadlines.page_wait_sec)
        self.assertTrue(d.login.endings.article_without_entry(fake_page(route=ENTRY), result, 0))
        self.assertFalse(d.login.endings.article_without_entry(fake_page(route=ENTRY, boxes=1), result, 0))  # a school search box
        self.assertFalse(d.login.endings.article_without_entry(fake_page("https://www.elsewhere.example/x", ENTRY), result, 0))
        result.events.append({"state": "login_page_opened", "detail": "https://login.example/x"})
        self.assertFalse(d.login.endings.article_without_entry(fake_page(route=ENTRY), result, 0))  # a login page was opened
        result.events[:] = [{"state": "institution_selected", "detail": "红木兰大学"}]
        self.assertFalse(d.login.endings.article_without_entry(fake_page(route=ENTRY), result, 0))  # the school was chosen
        result.events.clear()
        d.login.endings.end_without_entry(fake_page(route=ENTRY), result)
        self.assertEqual(result.reason, "publisher_institution_entry_missing")
        self.assertIn("login_entry_missing", [e["state"] for e in result.events])

    def test_the_article_site_is_never_the_schools_side_or_where_the_login_went(self):
        d = self.downloader()
        d.article.paper.item_result = DownloadResult(doi=DOI, status="failed", article_url="https://doi.org/" + DOI)
        d.article.places.note_article_host(fake_page("https://idp.example.edu.cn/idp/profile/SAML2/Redirect/SSO"))
        self.assertEqual(d.article.paper.article_host, "")
        d.article.paper.route.away = True  # the login went on from the publisher: where it is now is not the article's site
        d.article.places.note_article_host(fake_page("https://login.school-system.example/cas/login"))
        self.assertEqual(d.article.paper.article_host, "")
        d.article.paper.route.away = False
        d.article.places.note_article_host(fake_page("https://www.digest.example/ja-jp/digest/1"))
        self.assertEqual(d.article.paper.article_host, "www.digest.example")

    def test_the_same_sites_later_paper_in_the_batch_does_not_look_again(self):
        self.login(self.downloader(), fake_page())
        d = self.downloader()
        signed_in, result = self.login(d, fake_page(ARTICLE.replace("101", "102")), LATER)
        self.assertFalse(signed_in)
        self.assertEqual(result.reason, NO_INSTITUTION_ENTRY)
        d.login.entry_finder.click_sso_entry.assert_not_called()
        self.assertIn(DOI, next(e["detail"] for e in result.events if e["state"] == NO_INSTITUTION_ENTRY))
        # The login after a failed PDF ends there too, its PDF's reason kept (as the first paper's).
        d = self.downloader()
        signed_in, result = self.login(d, fake_page(), LATER, retry=True)
        self.assertFalse(signed_in)
        self.assertEqual(result.reason, "")
        d.login.entry_finder.click_sso_entry.assert_not_called()
        # Another batch looks again.
        self.batch_id = "batch-2"
        d = self.downloader()
        self.login(d, fake_page(), LATER)
        d.login.entry_finder.click_sso_entry.assert_called_once()

    def test_a_later_page_of_the_site_that_shows_an_entry_logs_in_as_before(self):
        self.login(self.downloader(), fake_page())
        d = self.downloader()
        _, result = self.login(d, fake_page(route=ENTRY), LATER, wait=True)
        d.login.entry_finder.click_sso_entry.assert_called_once()
        d.waits.deadlines.school_login_deadline.assert_called_once()
        self.assertNotEqual(result.reason, NO_INSTITUTION_ENTRY)

    def test_a_download_on_its_own_is_not_remembered(self):
        self.batch_id = ""
        _, result = self.login(self.downloader(), fake_page())
        self.assertEqual(result.reason, NO_INSTITUTION_ENTRY)
        self.assertNotIn("no_institution_entry_remembered", [e["state"] for e in result.events])

    def test_a_page_with_an_institution_entry_still_goes_on_to_the_login(self):
        late = iter([NONE_SHOWN, ENTRY])  # drawn a moment later by the page's script
        for route in (ENTRY, None, lambda: next(late, ENTRY)):
            with self.subTest(route=route):
                d = self.downloader()
                _, result = self.login(d, fake_page(route=route), wait=True)
                d.waits.deadlines.school_login_deadline.assert_called_once()  # the school's wait began
                self.assertNotIn(NO_INSTITUTION_ENTRY, [e["state"] for e in result.events])
                self.assertEqual(login_routes.no_entry_since(HOST, "batch-1"), {})

    def test_not_judged_where_the_flow_has_its_own_ending_or_a_route(self):
        cases = {
            "the institution's session shows": lambda d, r: setattr(d.webpage.access, "institution_session", Mock(return_value="ours")),
            "an adapter's login page was opened": lambda d, r: setattr(d.login.entry_finder, "click_sso_entry", Mock(
                side_effect=lambda page, result: d.article.events.event(result, "login_page_opened", "https://login.example/x") or False)),
            "the school is not in the publisher's list": lambda d, r: setattr(d.login.choose_school, "select_institution", Mock(
                side_effect=lambda page, result: setattr(result, "_institution_not_listed", True))),
            "someone is typing": lambda d, r: setattr(d.webpage.controls, "has_visible_editable_input", Mock(return_value=True)),
        }
        for name, arrange in cases.items():
            with self.subTest(name):
                d = self.downloader()
                arrange(d, None)
                _, result = self.login(d, fake_page(), wait=True)
                self.assertNotIn(NO_INSTITUTION_ENTRY, [e["state"] for e in result.events])
        # A login or chooser page is the school's way already.
        d = self.downloader()
        _, result = self.login(d, fake_page("https://www.openjournals.example/action/ssostart?redirectUri=x"), wait=True)
        self.assertNotIn(NO_INSTITUTION_ENTRY, [e["state"] for e in result.events])
        # A document still loading may yet draw its entry: the wait goes on as before.
        _, result = self.login(self.downloader(), fake_page(route={**NONE_SHOWN, "ready": False}), wait=True)
        self.assertNotIn(NO_INSTITUTION_ENTRY, [e["state"] for e in result.events])

    def test_a_site_without_rules_ends_its_later_papers_as_its_first(self):
        """jle.com (Windows 2026-11-23): two papers, each PDF 403 "Accès refusé", only the
        site's own "Se connecter" on the page. The first ended as no entry found by the shared
        rules; the second, the site remembered, as pdf_not_captured (tried again at the end)."""
        first, later = "10.1684/ndt.2025.154", "10.1684/ndt.2025.156"
        page_of = "https://www.jle.com/fr/revues/ndt/doc/{}/jle_article.dhtml".format
        profile = site_profile(first, page_of("fuite-de-chyle_79250"))
        self.assertTrue(profile.generic)

        def downloader():
            d = self.downloader()
            set_settings(d, profile=profile)
            return d

        d = downloader()
        _, result = self.login(d, fake_page(page_of("fuite-de-chyle_79250")), first, retry=True)
        self.assertEqual(result.reason, GENERIC_ENTRY_MISSING)
        self.assertEqual(login_routes.no_entry_since("www.jle.com", "batch-1"),
                         {"doi": first, "reason": GENERIC_ENTRY_MISSING})
        d = downloader()
        _, result = self.login(d, fake_page(page_of("quoi-de-neuf-en-dialyse-en-2025_79557")), later, retry=True)
        self.assertEqual(result.reason, GENERIC_ENTRY_MISSING)
        d.login.entry_finder.click_sso_entry.assert_not_called()
        self.assertIn(first, next(e["detail"] for e in result.events if e["state"] == NO_INSTITUTION_ENTRY))

    def test_the_login_after_a_failed_pdf_keeps_its_own_ending(self):
        d = self.downloader()
        _, result = self.login(d, fake_page(), retry=True)
        states = [e["state"] for e in result.events]
        self.assertIn("login_entry_missing", states)
        self.assertNotIn(NO_INSTITUTION_ENTRY, states)
        self.assertEqual(login_routes.no_entry_since(HOST, "batch-1"), {})


class GenericPersonalSignInTests(Isolated):
    """mathnet.ru (Sbornik: Mathematics, Windows 2026-11-25): a site without rules of its own whose article
    page signs in only to its own accounts ("Personal entry: Login, Password"), no institution entry; it
    ended as 暂未适配 (generic_institution_entry_missing), now 网站不提供学校登录."""

    def login_on_site(self, route, boxes, batch_id, *, retry=False):
        self.batch_id = batch_id  # each case its own batch: the batch remembers the site's ending
        d = self.downloader()
        set_settings(d, profile=site_profile(DOI, ARTICLE))
        self.assertTrue(d.article.settings.profile.generic)
        return self.login(d, fake_page(ARTICLE, route, boxes=boxes), retry=retry)

    def test_only_the_sites_own_account_sign_in_is_no_school_login(self):
        signed_in, result = self.login_on_site(PERSONAL, 1, "batch-1")
        self.assertFalse(signed_in)
        self.assertEqual(result.reason, NO_INSTITUTION_ENTRY)
        self.assertIn("the publisher's own account sign-in",
                      next(e["detail"] for e in result.events if e["state"] == NO_INSTITUTION_ENTRY))
        self.assertEqual(login_routes.no_entry_since(HOST, "batch-1"), {"doi": DOI, "reason": NO_INSTITUTION_ENTRY})

    def test_no_password_field_or_a_failed_pdf_keeps_not_adapted_yet(self):
        # A page showing a school route is not ended here at all (LoginEndings.may_offer_entry: the wait goes on).
        cases = {"no password field": (NONE_SHOWN, 0, False),
                 "the login after a failed PDF": (PERSONAL, 1, True)}
        for n, (case, (route, boxes, retry)) in enumerate(cases.items(), 2):
            with self.subTest(case):
                _, result = self.login_on_site(route, boxes, f"batch-{n}", retry=retry)
                self.assertEqual(result.reason, GENERIC_ENTRY_MISSING)
                self.assertNotIn(NO_INSTITUTION_ENTRY, [e["state"] for e in result.events])


class PersonalSignInTests(Isolated):
    def test_the_publishers_own_account_sign_in_is_not_the_schools(self):
        d = self.downloader()
        result = DownloadResult(doi=DOI, status="failed")
        d.article.paper.item_result = result
        page = fake_page(ACCOUNT, PERSONAL, boxes=1)
        self.assertIn("the publisher's own account sign-in", d.webpage.kinds.personal_sign_in_only(page, result))
        self.assertFalse(d.webpage.kinds.is_human_login_page(page))  # never waited on as the school's login
        # On a sign-in address an e-mail field or ORCID alone is one too; an article page needs a password.
        self.assertTrue(d.webpage.kinds.personal_sign_in_only(fake_page(ACCOUNT, {**NONE_SHOWN, "social": True}), result))
        self.assertFalse(d.webpage.kinds.personal_sign_in_only(fake_page(ARTICLE, {**NONE_SHOWN, "credential": True}), result))
        # With a school entry beside it, after the school was chosen, while typing, or off the site: not.
        self.assertFalse(d.webpage.kinds.personal_sign_in_only(fake_page(ACCOUNT, {**PERSONAL, "signs": ENTRY["signs"]}, boxes=1),
                                                               result))
        self.assertFalse(d.webpage.kinds.personal_sign_in_only(fake_page("https://idp.example.edu.cn/idp/login", PERSONAL, boxes=1),
                                                               result))
        d.webpage.controls.has_visible_editable_input = Mock(return_value=True)
        self.assertFalse(d.webpage.kinds.personal_sign_in_only(page, result))
        d.webpage.controls.has_visible_editable_input = Mock(return_value=False)
        result.events.append({"state": "institution_selected", "detail": "Hong Mu-lan University"})
        self.assertFalse(d.webpage.kinds.personal_sign_in_only(page, result))

    def test_the_wait_ends_there_once_it_has_stood_for_its_time(self):
        clock = [1000.0]
        fake_time, fake_sleep = this_thread_only(lambda: clock[0], lambda s: clock.__setitem__(0, clock[0] + s))
        d = self.downloader()
        for name in ("return_from_login_site", "accept_publisher_terms"):
            setattr(d.login, name, Mock(return_value=False))
        d.login.school_sign_in.accept_idp_confirmation = Mock(return_value=False)
        for name in ("follow_federated_login_option", "open_adapter_login_page"):
            setattr(d.login.entry_finder, name, Mock(return_value=False))
        d.login.choose_school.check_federation_school_links = Mock(return_value=False)
        d.login.school_search.click_optional_continue = Mock(return_value=False)
        d.waits.navigation.return_to_record_article_if_needed = Mock(return_value=False)
        for name in ("article_access_available", "has_publisher_institution_session"):
            setattr(d.webpage.access, name, Mock(return_value=False))
        d.webpage.kinds.is_challenge_page = Mock(return_value=False)
        d.waits.deadlines.page_wait_over = Mock(side_effect=lambda page, since: (False, since))
        d.webpage.controls.title = Mock(return_value="Log in")
        d.login.endings.login_block_reason = Mock(return_value="")
        d.waits.deadlines.stuck_on_school_site = Mock(return_value="")
        d.webpage.kinds.idp_confirmation = Mock(return_value="")
        result = DownloadResult(doi=DOI, status="failed", article_url="https://doi.org/" + DOI)
        d.article.paper.item_result = result
        page = fake_page(ACCOUNT, PERSONAL, boxes=1)
        with patch.object(batch_login.time, "time", fake_time), patch.object(batch_login.time, "sleep", fake_sleep), \
                patch.object(batch_login, "settle"), patch.object(login_flow, "settle"), \
                patch.object(progress_reporter, "set_attention") as attention:
            self.assertFalse(d.login._complete_login_steps(page, result))
        self.assertEqual(result.reason, NO_INSTITUTION_ENTRY)
        self.assertGreaterEqual(clock[0] - 1000.0, d.login.endings.PERSONAL_SIGN_IN_SEC)
        self.assertLess(clock[0] - 1000.0, d.login.endings.PERSONAL_SIGN_IN_SEC + 5)
        attention.assert_not_called()  # the user was never asked to sign in there
        self.assertIn(ACCOUNT, next(e["detail"] for e in result.events if e["state"] == NO_INSTITUTION_ENTRY))
        self.assertEqual(d.webpage.access.snapshot.call_args.args[2], "personal account sign-in only")


class OpenAccessTests(Isolated):
    def test_the_pages_own_licence_metadata_takes_it_as_open(self):
        d = self.downloader()
        for decision, opens, taken in ((("unknown", "", ""), CC, True), (("in", "reader", "full-text sections"), CC, True),
                                       (("unknown", "", ""), None, False), (("unknown", "", ""), "a mock's string", False)):
            with self.subTest(decision=decision, opens=opens):
                result = DownloadResult(doi=DOI, status="failed")
                d.article.paper.item_result = result
                d.webpage.access.access_decision = Mock(return_value=decision)
                self.assertTrue(d.webpage.access.pdf_first_unless_signed_out(fake_page(opens=opens), result))
                self.assertEqual(bool(getattr(result, "_taken_as_open", "")), taken)
                self.assertEqual(getattr(result, "_pdf_first", False), not taken)  # no school login after its PDF
                self.assertEqual("open_access_signal" in [e["state"] for e in result.events], taken)
        # The institution's session, or a page that says the reader is signed out: not asked.
        for decision in (("in", "session", "session line: Hong Mu-lan University"), ("out", "closed", "Buy article")):
            page = fake_page(opens=CC)
            d.webpage.access.access_decision = Mock(return_value=decision)
            d.webpage.access.pdf_first_unless_signed_out(page, DownloadResult(doi=DOI, status="failed"))
            self.assertNotIn(access_rules.OPEN_SIGNS_JS, [call.args[0] for call in page.evaluate.call_args_list])

    def test_an_open_article_whose_page_shows_no_full_text_starts_no_school_login(self):
        d = PublisherBatchDownloader({"fulltext": True, "login_only": True, **CONFIG}, profile=PROFILE)
        d.article.places.school_login_done = Mock(return_value=False)
        d.login.complete_login_from_current_page = Mock(return_value=False)
        d.fulltext_reader.remember_fulltext_page = Mock()
        d.webpage.access.access_decision = Mock(return_value=("unknown", "", ""))
        page = fake_page(opens=CC)

        def read(why):
            result = DownloadResult(doi=DOI, status="started")
            d.article.paper.item_result = result
            d.webpage.access.pdf_first_unless_signed_out(page, result)  # the access check before the page is read
            result.events.append({"state": "fulltext_page_not_saved", "detail": why})
            item_download(d)._fulltext_after_login_only(page, DOI, result)
            return result

        result = read("fulltext_not_shown: www.openjournals.example main=120")
        d.login.complete_login_from_current_page.assert_not_called()
        self.assertIn("open_access_no_login", [e["state"] for e in result.events])
        # Reported as a page without its full text (the caller's page_no_fulltext).
        self.assertEqual(bridge._page_not_saved(result), "fulltext_not_shown")
        # A paywall on the page contradicts the licence (PNAS 2026-11-17): the school's login, once.
        read("fulltext_denied: GET ACCESS")
        d.login.complete_login_from_current_page.assert_called_once()
        # Not taken as open: as before, the login comes first.
        d.login.complete_login_from_current_page.reset_mock()
        page = fake_page(opens=None)
        read("fulltext_not_shown: www.openjournals.example main=120")
        d.login.complete_login_from_current_page.assert_called_once()

    def test_only_the_scripts_own_answers_are_evidence(self):
        self.assertEqual(access_rules.open_access_evidence(CC), "open licence: " + CC)
        for found in ("", None, {}, "licensed", "yes"):
            self.assertEqual(access_rules.open_access_evidence(found), "")


class ReportedTests(Isolated):
    def test_kept_for_the_batch_and_by_site(self):
        self.assertTrue(login_routes.remember_no_entry(HOST, "b1", DOI, NO_INSTITUTION_ENTRY, now=1000))
        self.assertEqual(login_routes.no_entry_since(HOST.upper(), "b1", now=1060)["doi"], DOI)
        self.assertEqual(login_routes.no_entry_since(HOST, "b2", now=1060), {})
        self.assertEqual(login_routes.no_entry_since("www.other.example", "b1", now=1060), {})
        self.assertEqual(login_routes.no_entry_since(HOST, "b1", now=1000 + login_routes.NO_ENTRY_KEEP_SEC + 1), {})
        self.assertFalse(login_routes.remember_no_entry(HOST, "", DOI, NO_INSTITUTION_ENTRY))
        # The other ledger is untouched.
        self.assertEqual(login_routes.missing_since("Open Fixture Press", login_routes.school_key(CONFIG)), "")

    def test_reported_as_its_own_code(self):
        result = DownloadResult(doi=DOI, status="failed", state=NO_INSTITUTION_ENTRY, reason=NO_INSTITUTION_ENTRY)
        self.assertEqual(bridge._failure_reason_code(result), NO_INSTITUTION_ENTRY)
        self.assertEqual(bridge._FAILURE_KINDS[NO_INSTITUTION_ENTRY][0], NO_INSTITUTION_ENTRY)
        packet = serialize_download_result(result)
        self.assertEqual((packet["state"], packet["reason"]), (NO_INSTITUTION_ENTRY, NO_INSTITUTION_ENTRY))
        downloader = MagicMock()
        downloader.fetch_one.return_value = SimpleNamespace(ok=False, pdf_path=None, state=NO_INSTITUTION_ENTRY,
                                                            reason=NO_INSTITUTION_ENTRY)
        with tempfile.TemporaryDirectory() as temp, \
                patch("paper_search_school.browser.backend.is_available", return_value=True), \
                patch("paper_search_school.engine.batch.PublisherBatchDownloader", return_value=downloader):
            failure = bridge._try_browser_batch_download(DOI, Path(temp) / "out.pdf", {}, PROFILE)
        self.assertEqual((failure["error_type"], failure["artifacts"]["state"]), (NO_INSTITUTION_ENTRY, NO_INSTITUTION_ENTRY))

    def test_a_failed_pdf_whose_login_found_only_a_personal_sign_in_says_so(self):
        d = self.downloader()
        d.webpage.access.write_diagnostic = Mock()
        d.login.hold_after_login = Mock()
        d.login.hold_after_run = Mock()
        d.webpage.controls.title = Mock(return_value="Article")
        d.webpage.access.access_decision = Mock(return_value=("unknown", "", ""))
        d.pdf_step.capture_pdf = Mock(return_value=(None, "", None))
        d.waits.navigation.reopen_article_page = Mock()
        d.login.endings.login_block_reason = Mock(return_value="")
        d.waits.verification.wait_for_challenge = Mock(return_value=True)
        d.webpage.kinds.is_challenge_page = Mock(return_value=False)
        d.webpage.access.looks_logged_out = Mock(return_value=False)

        def personal(page, result):
            result.reason = NO_INSTITUTION_ENTRY
            return False

        d.login.complete_login_from_current_page = Mock(side_effect=personal)
        page = fake_page()
        page.locator.return_value.inner_text.return_value = ""
        with tempfile.TemporaryDirectory() as directory, patch.object(time, "sleep", new=SleepOnThisThread()), \
                patch("paper_search_school.engine.login.login_steps.open_page"), \
                patch("paper_search_school.engine.login.login_flow.open_page"):
            result = d.fetch_one(page, PaperRecord(doi=DOI), Path(directory))
        self.assertEqual((result.reason, result.state), (NO_INSTITUTION_ENTRY, NO_INSTITUTION_ENTRY))


SYNTHETIC = "<base href='https://www.openjournals.example/'>"


# A publisher's own school list drawn with react-select (2026-12-08), synthetic: the language bar's "Continue in English";
# the site's own search (aria-label "Search", described as "Search or ask a question"); the school list's box (#provider,
# aria-label "Search", described by its drawn placeholder "Search for Institution Name"), its options shown as one types
# and gone once one is chosen, its count said in a live region ("0 results available for search term …"); "Go to Login",
# a button of no form, which reads the choice.
SCHOOL_LIST = """
            <div>本网站提供中文版 <button onclick="document.body.dataset.language = 'en'">Continue in English</button></div>
            <header><input aria-label="Search" aria-describedby="site-hint"><span id="site-hint">Search or ask a question</span></header>
            <h1>Sign in by selecting your registered institution below</h1>
            <label for="provider">Search*</label>
            <div><div id="react-select-3-placeholder">Search for Institution Name</div>
              <input id="provider" role="combobox" aria-label="Search" aria-describedby="react-select-3-placeholder"></div>
            <input name="provider" type="hidden"><div id="menu"></div><span id="live"></span>
            <button type="button" onclick="document.body.dataset.hit = document.querySelector('input[name=provider]').value || 'none'">Go to Login</button>
            <script>
              const all = ['Hong Mu-lan University (China)', 'Hong Mu-lan University of Science and Technology', 'Example University'];
              const box = document.querySelector('#provider'), menu = document.querySelector('#menu');
              box.addEventListener('input', () => {
                const typed = box.value.toLowerCase(), found = all.filter((name) => typed && name.toLowerCase().includes(typed));
                menu.innerHTML = found.map((name, i) => `<div role="option" id="react-select-3-option-${i}">${name}</div>`).join('')
                  || (typed ? '<div>No options</div>' : '');
                document.querySelector('#live').textContent = typed ? `${found.length} results available for search term ${box.value}.` : '';
              });
              menu.addEventListener('click', (event) => {
                const option = event.target.closest('[role=option]');
                if (!option) return;
                document.querySelector('input[name=provider]').value = option.textContent;
                document.querySelector('#react-select-3-placeholder').textContent = option.textContent;
                box.value = ''; menu.innerHTML = ''; document.querySelector('#live').textContent = '';
              });
            </script>"""
SCHOOL_LIST_PAGE = f"https://{HOST}/discovery"


@unittest.skipUnless(os.environ.get("SCHOOL_LOCAL_BROWSER_TEST") == "1", "local Chrome fixture opt-in")
class PageScriptTests(unittest.TestCase):
    @staticmethod
    def frame_hit(frame, seconds: float = 5.0) -> str:
        """The frame's ``dataset.hit`` once a press has landed there, waiting ``seconds`` at most: the frame's own
        click handler runs a moment after the click returns (the two SeamlessAccess tests read it too early)."""
        from patchright.sync_api import TimeoutError as PlaywrightTimeout

        try:
            frame.wait_for_function("() => (document.body.dataset.hit || '') !== ''", timeout=seconds * 1000)
        except PlaywrightTimeout:
            pass  # never pressed: the caller's assertion says so
        return frame.evaluate("document.body.dataset.hit || ''")

    """The two page scripts on synthetic pages (no publisher's page is copied)."""

    @classmethod
    def setUpClass(cls):
        from patchright.sync_api import sync_playwright
        cls.driver = sync_playwright().start()
        cls.browser = cls.driver.chromium.launch(channel="chrome", headless=True)

    @classmethod
    def tearDownClass(cls):
        cls.browser.close()
        cls.driver.stop()

    def setUp(self):
        self.page = self.browser.new_page()
        self.addCleanup(self.page.close)

    def route(self, html):
        self.page.set_content(SYNTHETIC + html)
        return self.page.evaluate(PageKinds._SCHOOL_ROUTE_JS, [])

    def opens(self, html):
        self.page.set_content(SYNTHETIC + html)
        return access_rules.open_access_evidence(self.page.evaluate(access_rules.OPEN_SIGNS_JS))

    def test_a_personal_account_sign_in_shows_no_school_route(self):
        found = self.route("""<header><a href="/">Home</a> <a href="/ioap">Institutional Open Access Program</a></header>
            <h1>Log in to your account</h1><form><input type="email" name="email"><input type="password" name="password">
            <button type="submit">Log In</button></form><a href="https://orcid.org/oauth/authorize?client_id=x">Log in with ORCID</a>
            <a href="/register">Register</a>""")
        self.assertEqual((found["signs"], found["password"], found["credential"], found["social"]), ([], True, True, True))
        self.assertTrue(self.route("<h1>Sign in</h1><button>Sign in with ORCID</button>")["social"])

    def test_an_open_article_page_shows_no_school_route_and_its_licence(self):
        page = """<header><a href="/user/login">Sign In / Sign Up</a> <a href="/submission?entitytype=2&entityid=626">Submit</a></header>
            <h1>An open article</h1><p>Affiliation: Hong Mu-lan University Hospital, Athens.</p>
            <div id="html-copyright">This article is distributed under the terms of the
            <a href="https://creativecommons.org/licenses/by/4.0/">Creative Commons Attribution (CC BY) license</a>.</div>
            <div class="related-articles"><a href="/a/2">Single Sign-On for IoT: SSO with SAML</a></div>
            <ol class="references"><li><a href="https://www.shibboleth.net/">Shibboleth Consortium</a></li></ol>"""
        self.assertEqual(self.route(page)["signs"], [])
        self.assertEqual(self.opens(page), "open licence: licence block: https://creativecommons.org/licenses/by/4.0/")

    def test_every_kind_of_school_route_is_a_sign(self):
        for html in (
                '<a href="/action/ssostart?redirectUri=%2Fx">Institutional login</a>',
                '<div style="display:none"><a href="/signinshibboleth?returnUrl=%2Fx">Sign In</a></div>',
                '<button type="button">Access through Hong Mu-lan University</button>',
                '<input type="text" placeholder="Search for your institution">',
                '<button class="js-sa-federated-login">Access through your institution</button>',
                '<div style="cursor:pointer">Log in through your library</div>',
                '<form><input type="email" name="email"></form><a href="#org">Sign in via your organization</a>',
                '<a href="/carsi">机构登录</a>',
                '<a href="/login?entityID=https%3A%2F%2Fidp.example.edu.cn%2Fidp%2Fshibboleth">Continue</a>'):
            with self.subTest(html=html):
                self.assertTrue(self.route(f"<h1>Article</h1>{html}")["signs"])

    COMPONENT = """<x-header-link>Log in through your library</x-header-link>
        <script>customElements.define('x-header-link', class extends HTMLElement { constructor() { super();
            this.attachShadow({mode: 'open'}).innerHTML = '<button onclick="document.body.dataset.hit=\\'component\\'"><slot></slot></button>'; } });</script>"""

    def entry(self, html):
        self.page.set_content(SYNTHETIC + html)
        # The page script runs in its own world: the click is told by the page's own element (the DOM is shared).
        return self.page.evaluate(EntryFinder._PAGE_ENTRY_JS, []), self.page.evaluate("document.body.dataset.hit || ''")

    def test_an_entry_drawn_as_a_page_component_is_a_sign(self):
        self.assertTrue(self.route(f"<h1>Article</h1>{self.COMPONENT}")["signs"])

    def test_the_pages_own_entry_comes_before_a_components(self):
        clicked, hit = self.entry(f"""<h1>Article</h1>{self.COMPONENT}
            <button onclick="document.body.dataset.hit='light'">Access through your institution</button>""")
        self.assertEqual((hit, clicked.get("component")), ("light", None))

    def test_an_entry_only_a_component_draws_is_clicked_inside_it(self):
        clicked, hit = self.entry(f"<h1>Article</h1>{self.COMPONENT}")
        self.assertEqual((hit, clicked["component"]), ("component", True))
        self.assertIn("log in through your library", clicked["text"])

    def test_the_entry_words_added_on_2026_12_08(self):
        for words in ("Sign in with your institutional credentials", "Continue with Single Sign-On (SSO)",
                      "Log in through your school or library"):
            with self.subTest(words=words):
                clicked, hit = self.entry(f"<h1>Article</h1><button onclick=\"document.body.dataset.hit='yes'\">{words}</button>")
                self.assertEqual(hit, "yes")

    def test_with_a_school_configured_the_component_entry_is_found_by_its_whole_label(self):
        labels = sorted(EntryFinder._INSTITUTION_ENTRY_LABELS)
        self.page.set_content(SYNTHETIC + f"<h1>Article</h1>{self.COMPONENT}")
        found = self.page.evaluate(EntryFinder._COMPONENT_ENTRY_JS, {"labels": labels, "click": False})
        self.assertEqual((found["label"], self.page.evaluate("document.body.dataset.hit || ''")), ("log in through your library", ""))
        self.page.evaluate(EntryFinder._COMPONENT_ENTRY_JS, {"labels": labels, "click": True})
        self.assertEqual(self.page.evaluate("document.body.dataset.hit || ''"), "component")
        self.page.set_content(SYNTHETIC + "<h1>Article</h1><x-share-button>Share</x-share-button>")
        self.assertIsNone(self.page.evaluate(EntryFinder._COMPONENT_ENTRY_JS, {"labels": labels, "click": True}))

    def test_an_sso_button_beside_a_personal_form_is_an_institution_entry(self):
        # A site's sign-in page: e-mail and password, Google, and "Continue with Single Sign-On (SSO)" to its school list.
        self.page.set_content(SYNTHETIC + """<h1>Sign In</h1><form><input type="email"><input type="password">
            <button type="submit">Sign In</button></form><button>Sign in with Google</button>
            <button>Continue with Single Sign-On (SSO)</button>""")
        self.assertEqual(self.page.evaluate(PageKinds.INSTITUTION_ENTRY_JS)["label"], "Continue with Single Sign-On (SSO)")

    def school_list(self, school_en):
        self.page.route(SCHOOL_LIST_PAGE, lambda route, *_: route.fulfill(content_type="text/html", body=SCHOOL_LIST))
        self.page.goto(SCHOOL_LIST_PAGE)
        d = PublisherBatchDownloader({**CONFIG, "school_name_en": school_en}, profile=PROFILE, institution_query=CONFIG["school_name"])
        d.login.school_search.LIST_SETTLE_SEC = d.login.school_search.SEARCH_SETTLED_SEC = 0
        return d, DownloadResult(doi=DOI, status="failed")

    def test_a_publishers_own_school_list_is_chosen_by_the_shared_rules(self):
        # Review 2026-12-08: a publisher's own chooser went to the shared rules.
        d, result = self.school_list("Hong Mu-lan University")
        # The box named by its description is the school's; the site's search, described otherwise, is not.
        d.login.school_search.institution_search_selectors(self.page)
        self.assertEqual(self.page.evaluate(f"[...document.querySelectorAll('[{d.login.school_search._NAMED_BOX}]')].map((el) => el.id)"), ["provider"])
        for _ in range(6):
            if self.page.evaluate("document.body.dataset.hit || ''"):
                break
            d.login.choose_school.select_institution(self.page, result)
        # Its entry "<English name> (<country>)" chosen, then "Go to Login" by the searched box; not the language bar.
        self.assertEqual(self.page.evaluate("[document.body.dataset.hit || '', document.body.dataset.language || '']"),
                         ["Hong Mu-lan University (China)", ""])
        self.assertEqual(self.page.locator("header input").input_value(), "")
        said = {(e["state"], e.get("detail", "")) for e in result.events}
        self.assertIn(("auto_institution_search", f"Hong Mu-lan University @ {SCHOOL_LIST_PAGE}"), said)
        self.assertIn(("institution_selected", "Hong Mu-lan University (China)"), said)
        self.assertIn(("institution_continue", "the control by the searched box: Go to Login"), said)

    def test_a_school_the_list_does_not_have_is_said_not_listed(self):
        d, result = self.school_list("Lan Ting University")
        for _ in range(6):
            if getattr(result, "_institution_not_listed", False):
                break
            d.login.choose_school.select_institution(self.page, result)
        self.assertTrue(result._institution_not_listed)
        self.assertEqual(self.page.evaluate("document.body.dataset.hit || ''"), "")
        self.assertTrue(any(e["state"] == "auto_institution_not_found" for e in result.events))

    def test_the_search_boxs_state_says_its_value_where_the_keys_go_and_the_options(self):
        # Kept after typing, after a retype and when the list is not ready (Elsevier ID, Windows 2026-12-10: the name's
        # first keys lost, then a hospital named after the school chosen with no click of the program's).
        from paper_search_school.engine.login.choose_school import ChooseSchool
        self.page.set_content(SYNTHETIC + """<input id="box" value="t-sen University"><ul role="listbox">
            <li role="option" tabindex="0">The Fifth Affiliated Hospital of Hong Mu-lan University</li>
            <li role="option" tabindex="0">Hong Mu-lan University</li></ul>""")
        box = self.page.locator("#box")
        box.focus()
        self.assertEqual(box.evaluate(ChooseSchool._SEARCH_STATE_JS), 'box "t-sen University"; focus input#box (the box); 2 options')
        self.page.locator("li").first.focus()
        self.assertEqual(box.evaluate(ChooseSchool._SEARCH_STATE_JS),
                         'box "t-sen University"; focus li#[option] "The Fifth Affiliated Hospital of Hong Mu-lan University"; 2 options; '
                         'highlighted li[option] "The Fifth Affiliated Hospital of Hong Mu-lan University"'.replace("li#[", "li["))

    def test_a_front_servers_error_page_is_known_by_the_documents_status(self):
        # Google's front end before PLOS (Windows, 2026-12-10): status 502, "502 Server Error", none of the known words.
        html = ("<!doctype html><title>502 Server Error</title><h1>Error: Server Error</h1><h2>The server encountered a "
                "temporary error and could not complete your request.<p>Please try again in 30 seconds.</p></h2>")
        self.page.route(ARTICLE, lambda route, *_: route.fulfill(status=502, content_type="text/html", body=html))
        self.page.goto(ARTICLE)
        d = PublisherBatchDownloader(CONFIG, profile=PROFILE)
        self.assertTrue(d.webpage.kinds.gateway_error_text(self.page).startswith("HTTP 502 | 502 Server Error | Error: Server Error"))
        self.page.unroute(ARTICLE)
        self.page.route(ARTICLE, lambda route, *_: route.fulfill(status=200, content_type="text/html",
                                                                 body="<title>An article</title><h1>An article</h1>"))
        self.page.goto(ARTICLE)
        self.assertEqual(d.webpage.kinds.gateway_error_text(self.page), "")

    def test_a_sites_own_error_page_is_known_by_its_title(self):
        # Windows, 2026-12-11: a page titled "Error" at the article's own address, a few lines, status 200, was read for
        # the files and the full text (没有附录, 文章页没有正文).
        d = PublisherBatchDownloader(CONFIG, profile=PROFILE)
        for title, said in (("Error", True), ("Error analysis of a method", False)):
            with self.subTest(title=title):
                html = (f"<!doctype html><title>{title}</title><header>Journals Books Sign in</header><h1>We are sorry</h1>"
                        "<p>An error has occurred. Please try again later or return to the home page.</p>")
                self.page.unroute(ARTICLE)
                self.page.route(ARTICLE, lambda route, *_, body=html: route.fulfill(status=200, content_type="text/html", body=body))
                self.page.goto(ARTICLE)
                found = d.webpage.kinds.gateway_error_text(self.page)
                self.assertEqual(found.startswith(f"{title} | /2026/1/101 | Journals Books Sign in We are sorry"), said, found)
        self.page.unroute(ARTICLE)

    def test_a_plain_continue_after_the_choice_is_still_clicked(self):
        # Review 2026-12-08: only a language bar's "Continue in <language>" is passed over.
        d = PublisherBatchDownloader({**CONFIG, "school_name_en": "Hong Mu-lan University"}, profile=PROFILE,
                                     institution_query=CONFIG["school_name"])
        result = DownloadResult(doi=DOI, status="failed")
        self.page.set_content(SYNTHETIC + """<button onclick="document.body.dataset.language = 'en'">Continue in English</button>
            <ul><li><a href="#" data-paper-search-entry>Hong Mu-lan University</a></li></ul>
            <button onclick="document.body.dataset.hit = 'continue'">Continue</button>""")
        d.login.school_search.click_optional_continue(self.page, result, after_selection=True)
        self.assertEqual(self.page.evaluate("[document.body.dataset.hit || '', document.body.dataset.language || '']"), ["continue", ""])
        self.page.set_content(SYNTHETIC + """<button onclick="document.body.dataset.language = 'en'">Continue in English</button>""")
        d.login.school_search.click_optional_continue(self.page, result, after_selection=True)
        self.assertEqual(self.page.evaluate("document.body.dataset.language || ''"), "")

    def test_a_preview_notice_counts_only_shown_short_and_ending_its_sentence(self):
        # The shared rule (fulltext_page.PREVIEW_NOTICE_JS, review 2026-12-08), on synthetic pages of any site.
        from paper_search_school.engine.fulltext_page import PREVIEW_NOTICE_JS
        cases = {
            "<p>Please <a href='/login'>sign in</a> or subscribe to read the full article.</p>":
                "Please sign in or subscribe to read the full article.",
            "<p style='display:none'>Please log in or start a trial to view this content.</p>": "",
            "<p>Log in to access the content to which you are entitled, or buy this article.</p>": "",
            "<p>" + "Text of the article. " * 20 + "Sign in to read the rest of this article.</p>": "",
            "<nav><a href='/login'>Log in</a></nav><p>Subscribe to our newsletter.</p>": "",
            # Beside the article's body shown at length, a notice is another part's (Science, §3.7 rerun, 2026-12-10:
            # "Log in to view the full text" on seven pages whose badge said Full access); beside an abstract it counts.
            "<section id='bodymatter'>" + "Text of the article. " * 600 + "</section><div id='core-collateral-fulltext-options'>"
            "<p><a href='/action/ssostart'>Log in to view the full text</a></p></div>": "",
            "<section id='bodymatter'><p>An abstract.</p></section><div id='core-collateral-fulltext-options'>"
            "<p><a href='/action/ssostart'>Log in to view the full text</a></p></div>": "Log in to view the full text",
        }
        for html, said in cases.items():
            with self.subTest(html[:40]):
                self.page.set_content(SYNTHETIC + "<h1>An article</h1>" + html)
                self.assertEqual(self.page.evaluate(PREVIEW_NOTICE_JS), said)

    def seamlessaccess_page(self, frame, button_style=""):
        """The article page with the publisher's "Sign In" menu open (synthetic, as Emerald's, Windows 2026-12-08): its
        own account form and, with ``frame``, SeamlessAccess's button in its /cta/ frame."""
        # Drawn as zoid draws it: a frame with no src attribute, sent to the /cta/ address by script (so the page
        # script's look at iframe[src] does not see it).
        box = ("<div class='widget-SeamlessAccess'><div id='seamlessAccessLogin' class='seamless-access-button'>"
               "<div id='zoid-thiss-cta-synthetic'></div></div></div><script>const f = document.createElement('iframe');"
               "f.name = '__zoid__thiss_cta__'; f.style.width = '320px'; f.style.height = '60px';"
               "document.querySelector('#zoid-thiss-cta-synthetic').appendChild(f);"
               "f.contentWindow.location.replace('https://service.seamlessaccess.org/cta/?ctx=synthetic');</script>") if frame else ""
        body = ("<h1>An article</h1><div class='dropdown-panel-signin'><form><input type='email' name='email'>"
                "<input type='password' name='password'><button type='button'>Sign In</button></form>" + box + "</div>")
        serve = lambda html: (lambda route, *_: route.fulfill(content_type="text/html", body=html))
        self.page.route(ARTICLE, serve(body))
        self.page.route("https://service.seamlessaccess.org/cta/**", serve(
            f"<button class='ra21-button' style='{button_style}' onclick=\"document.body.dataset.hit = 'pressed'\">"
            "Access through your institution</button>"))
        self.page.goto(ARTICLE)
        if frame:
            button = self.page.frame_locator("#seamlessAccessLogin iframe").locator("button")
            # The engine puts the pointer on the button in this frame before its press (open_seamlessaccess_chooser):
            # these tests press it through the engine and need no hover of their own.
            button.wait_for(timeout=5_000, state="attached")
        d = PublisherBatchDownloader(CONFIG, profile=PROFILE, institution_query="红木兰大学")
        d.webpage.access.snapshot = Mock()
        return d, DownloadResult(doi=DOI, status="failed")

    def test_a_seamlessaccess_frame_beside_an_account_form_is_a_school_route(self):
        # Emerald (k-07-2023-1244, Windows 2026-12-08): its menu's only way to a school was SeamlessAccess's frame;
        # the page was taken for its account sign-in alone (no_institution_entry, remembered for the batch).
        d, result = self.seamlessaccess_page(frame=True)
        self.assertEqual(self.page.evaluate(PageKinds._SCHOOL_ROUTE_JS, [])["signs"], [])
        self.assertEqual([sign for sign in d.webpage.kinds.route_probe(self.page)["signs"] if sign.startswith("SeamlessAccess")],
                         ["SeamlessAccess button frame https://service.seamlessaccess.org/cta/?ctx=synthetic"])
        self.assertEqual(d.webpage.kinds.personal_sign_in_only(self.page, result), "")
        d.login.endings.PERSONAL_SIGN_IN_SEC = 0
        self.assertFalse(d.login.endings.ended_on_personal_sign_in(self.page, result) or d.login.endings.ended_on_personal_sign_in(self.page, result))
        # Handed to the SeamlessAccess step, which presses the button in the frame.
        d.webpage.controls.left_page = Mock(return_value=False)
        self.assertTrue(d.login.school_search.open_seamlessaccess_chooser(self.page, result))
        cta = next(f for f in self.page.frames if f.url.startswith("https://service.seamlessaccess.org/cta/"))
        self.assertEqual(self.frame_hit(cta), "pressed")

    def test_a_seamlessaccess_frame_is_the_last_entry_and_its_button_is_pressed(self):
        # Emerald (k-07-2023-1244, Windows 2026-12-08, review F17b): no entry of the publisher's own, its menu's
        # SeamlessAccess frame: pressed as the last entry, the login not ended as an entry missing.
        d, result = self.seamlessaccess_page(frame=True)
        d.webpage.controls.left_page = Mock(return_value=False)
        self.assertTrue(d.login.entry_finder.click_sso_entry(self.page, result))
        cta = next(f for f in self.page.frames if f.url.startswith("https://service.seamlessaccess.org/cta/"))
        self.assertEqual(self.frame_hit(cta), "pressed")
        self.assertIn(("sso_entry_clicked", "seamlessaccess"), [(e["state"], e.get("detail")) for e in result.events])
        self.assertIn("seamlessaccess_chooser_opened", [e["state"] for e in result.events])

    def test_a_seamlessaccess_button_not_pressed_is_said(self):
        # Its frame there, its button not shown: no entry opened, and the record says why.
        d, result = self.seamlessaccess_page(frame=True, button_style="display:none")
        self.assertFalse(d.login.entry_finder.click_sso_entry(self.page, result))
        said = [e.get("detail", "") for e in result.events if e["state"] == "seamlessaccess_entry_not_pressed"]
        self.assertEqual(len(said), 1)
        self.assertTrue(said[0].startswith("SeamlessAccess button frame https://service.seamlessaccess.org/cta/"))
        self.assertEqual(self.page.frames[1].evaluate("document.body.dataset.hit || ''"), "")

    def test_an_account_form_without_any_school_route_still_ends_as_no_school_login(self):
        d, result = self.seamlessaccess_page(frame=False)
        self.assertFalse(d.login.entry_finder.click_sso_entry(self.page, result))
        self.assertFalse(any(e["state"].startswith("seamlessaccess") for e in result.events))
        self.assertIn("the publisher's own account sign-in", d.webpage.kinds.personal_sign_in_only(self.page, result))
        d.login.endings.PERSONAL_SIGN_IN_SEC = 0
        self.assertFalse(d.login.endings.ended_on_personal_sign_in(self.page, result))  # first seen
        self.assertTrue(d.login.endings.ended_on_personal_sign_in(self.page, result))
        self.assertEqual(result.reason, NO_INSTITUTION_ENTRY)

    # An article page whose "Sign In" menu holds the institution entry under a layer that takes the pointer (a
    # google-sign-in-overlay over its "Continue with Single Sign-On (SSO)", Windows 2026-12-08).
    MENU_PAGE = """<h1>An article</h1>
        <button aria-haspopup="true" onclick="document.querySelector('#menu').style.display = 'block'; setTimeout(window.change, 1000)">Sign In</button>
        <div id="menu" style="display:none; position:relative">
          <a href="#" id="before" onclick="document.body.dataset.hit = 'before'">Macroeconomics</a>
          <button id="sso" onclick="document.body.dataset.hit = 'sso'">Continue with Single Sign-On (SSO)</button>
          <div style="position:absolute; inset:0; background:transparent; z-index:5"></div>
        </div>"""

    def menu_page(self, change):
        self.page.route(ARTICLE, lambda route, *_: route.fulfill(
            content_type="text/html", body=self.MENU_PAGE + f"<script>window.change = () => {{ {change} }};</script>"))
        self.page.goto(ARTICLE)
        d = PublisherBatchDownloader(CONFIG, profile=PROFILE, institution_query="红木兰大学")
        d.webpage.access.snapshot = Mock()
        return d, DownloadResult(doi=DOI, status="failed")

    def test_the_menus_entry_is_clicked_by_its_mark_not_by_its_index(self):
        # A control drawn before the entry while the click waits on the layer (Google's button frame, 1 s after the
        # menu opened): the entry's index then names that one. The click goes to the entry, never to it.
        d, result = self.menu_page("const b = document.createElement('button'); b.textContent = 'Sign in with Google';"
                                   "b.onclick = () => { document.body.dataset.hit = 'inserted'; };"
                                   "document.querySelector('#sso').before(b);")
        self.assertTrue(d.login.entry_finder._open_entry_from_access_menu(self.page, result))
        self.assertEqual(self.page.evaluate("document.body.dataset.hit || ''"), "sso")
        said = {e["state"]: e.get("detail", "") for e in result.events}
        self.assertIn("click_intercepted", said)
        self.assertEqual(said["script_click"], 'access-menu entry: Continue with Single Sign-On (SSO): clicked "Continue with Single Sign-On (SSO)"')

    def test_a_menu_entry_gone_by_the_click_is_not_clicked_and_is_found_again(self):
        # The entry drawn again (a new element, without the mark) while the click waits: nothing is clicked, the next
        # pass finds it again in the menu, which is not toggled shut.
        d, result = self.menu_page("const old = document.querySelector('#sso'); const b = document.createElement('button');"
                                   "b.id = 'sso'; b.textContent = old.textContent;"
                                   "b.onclick = () => { document.body.dataset.hit = 'sso'; }; old.replaceWith(b);")
        self.assertFalse(d.login.entry_finder._open_entry_from_access_menu(self.page, result))
        self.assertEqual(self.page.evaluate("document.body.dataset.hit || ''"), "")
        self.assertIn("nothing clicked", [e for e in result.events if e["state"] == "click_target_gone"][-1]["detail"])
        self.assertTrue(d.login.entry_finder._open_entry_from_access_menu(self.page, result))
        self.assertEqual(self.page.evaluate("[document.body.dataset.hit || '', document.querySelector('#menu').style.display]"),
                         ["sso", "block"])
        self.assertEqual([e["state"] for e in result.events].count("access_menu_opened"), 1)

    def test_a_page_without_an_entry_clicks_nothing(self):
        self.assertEqual(self.entry("<h1>Article</h1><a href='/login'>Sign in</a><x-share-button>Share</x-share-button>"), (None, ""))

    def test_the_pages_own_metadata_says_open_and_a_sites_or_figures_licence_does_not(self):
        self.assertEqual(self.opens('<meta name="dc.rights" content="https://creativecommons.org/licenses/by/3.0/"><h1>x</h1>'),
                         "open licence: meta dc.rights: https://creativecommons.org/licenses/by/3.0/")
        self.assertEqual(self.opens('<meta name="citation_fulltext_world_readable" content=""><h1>x</h1>'),
                         "open licence: meta citation_fulltext_world_readable")
        self.assertEqual(self.opens('<script type="application/ld+json">{"@graph":[{"isAccessibleForFree":"True"}]}</script>'),
                         "open licence: json-ld isAccessibleForFree")
        self.assertEqual(self.opens("""<meta name="dc.rights" content="© 2026 Some Publisher"><h1>Subscription article</h1>
            <figure><figcaption>Reused under <a href="https://creativecommons.org/licenses/by/4.0/">CC BY</a></figcaption></figure>
            <footer><a rel="license" href="https://creativecommons.org/licenses/by/4.0/">Site text CC BY</a></footer>"""), "")


if __name__ == "__main__":
    unittest.main()


class LoginPromptGraceTests(Isolated):
    """The window asks for the school's sign-in only once the page has stood as the user's step
    for LOGIN_PROMPT_GRACE_SEC: a consent page accepted, or a sign-in the school's kept session
    moves past, goes by without a reminder (user, 2026-11-19)."""

    def run_wait(self, user_step):
        clock = [1000.0]
        fake_time, fake_sleep = this_thread_only(lambda: clock[0], lambda s: clock.__setitem__(0, clock[0] + s))
        d = self.downloader()
        for name in ("return_from_login_site", "accept_publisher_terms"):
            setattr(d.login, name, Mock(return_value=False))
        d.login.school_sign_in.accept_idp_confirmation = Mock(return_value=False)
        for name in ("ended_on_personal_sign_in", "no_school_route"):
            setattr(d.login.endings, name, Mock(return_value=False))
        for name in ("follow_federated_login_option", "open_adapter_login_page", "click_openathens_entry"):
            setattr(d.login.entry_finder, name, Mock(return_value=False))
        for name in ("check_federation_school_links", "select_institution"):
            setattr(d.login.choose_school, name, Mock(return_value=False))
        d.login.school_search.click_optional_continue = Mock(return_value=False)
        d.waits.navigation.return_to_record_article_if_needed = Mock(return_value=False)
        for name in ("article_access_available", "has_publisher_institution_session"):
            setattr(d.webpage.access, name, Mock(return_value=False))
        for name in ("is_challenge_page", "is_human_login_page"):
            setattr(d.webpage.kinds, name, Mock(return_value=False))
        d.waits.deadlines.page_wait_over = Mock(side_effect=lambda page, since: (clock[0] - 1000.0 > 60, since))
        d.webpage.kinds.users_login_step = Mock(side_effect=lambda page: user_step(clock[0] - 1000.0))
        # Off the user's step, the publisher's pages (a page the wait does not know is asked of the user).
        d.webpage.kinds.login_wait_page = Mock(side_effect=lambda page: "school_login" if user_step(clock[0] - 1000.0) else "publisher")
        d.webpage.controls.title = Mock(return_value="Sign in")
        d.login.endings.login_block_reason = Mock(return_value="")
        d.waits.deadlines.stuck_on_school_site = Mock(return_value="")
        d.webpage.kinds.idp_confirmation = Mock(return_value="")
        result = DownloadResult(doi=DOI, status="failed", article_url="https://doi.org/" + DOI)
        d.article.paper.item_result = result
        asked = []
        with patch.object(batch_login.time, "time", fake_time), patch.object(batch_login.time, "sleep", fake_sleep), \
                patch.object(batch_login, "settle"), patch.object(login_flow, "settle"), \
                patch.object(progress_reporter, "set_attention", side_effect=lambda *a, **k: asked.append(clock[0] - 1000.0)):
            d.login._complete_login_steps(fake_page("https://idp.example.edu.cn/idp/profile/SAML2/POST/SSO"), result)
        return d, asked

    def test_a_sign_in_page_that_stays_asks_after_the_grace(self):
        d, asked = self.run_wait(lambda elapsed: True)
        self.assertTrue(asked)
        self.assertGreaterEqual(asked[0], d.login.LOGIN_PROMPT_GRACE_SEC)
        self.assertLess(asked[0], d.login.LOGIN_PROMPT_GRACE_SEC + 3)

    def test_a_step_the_page_moves_past_by_itself_asks_nothing(self):
        # The school's consent page, accepted within two seconds; then the publisher's pages.
        _, asked = self.run_wait(lambda elapsed: elapsed < 2)
        self.assertEqual(asked, [])
