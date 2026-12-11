"""What an article's record says (2026-11-02): the rule and words behind each
access decision, waits over 10 s with how they ended, silence before a step,
the time per phase. Mocked pages."""
import itertools
import time
import unittest
from unittest.mock import MagicMock, Mock, patch

from paper_search_school.browser import watchdog
from paper_search_school.diagnostics.download_diagnostics import serialize_download_result
from paper_search_school.engine import access_rules
from paper_search_school.engine.article import Events, events
from paper_search_school.engine.batch import DownloadResult, PublisherBatchDownloader
from paper_search_school.publishers.model import PublisherProfile

DOI = "10.1136/bmj-2026-101299"
ARTICLE = "https://www.fixture-press.example/content/395/bmj-2026-101299"
PROFILE = PublisherProfile(name="Fixture Press", article_url_template="https://doi.org/{doi}", pdf_url_templates=(),
                           success_url_markers=("fixture-press.example/content/",), auth_url_markers=("/login",),
                           auth_title_markers=(), sso_text_markers=(), base_domains=("fixture-press.example",))


def result():
    return DownloadResult(doi=DOI, status="failed", article_url=ARTICLE)


def page(body="", url=ARTICLE, **probe):
    page = MagicMock()
    page.url = url
    page.title.return_value = "Article"
    page.is_closed.return_value = False
    page.locator.return_value.inner_text.return_value = body
    page.evaluate.return_value = probe
    return page


class EventTimingTests(unittest.TestCase):
    def test_silence_over_ten_seconds_before_a_step_is_recorded(self):
        r = result()
        clock = iter([100.0, 103.0, 140.0])
        with patch.object(events.time, "monotonic", lambda: next(clock)):
            for state in ("article_access_ready", "pdf_capture_started", "pdf_candidate"):
                Events.event(r, state)
        self.assertEqual([e.get("gap") for e in r.events], [None, None, 37])
        packet = serialize_download_result(r, diagnostic=True)
        self.assertEqual(packet["events"][2]["gap"], 37)

    def test_phases_add_up_and_reach_the_record(self):
        d, r = PublisherBatchDownloader({}), result()
        clock = iter([0.0, 5.0, 25.0, 31.0, 33.0])
        with patch.object(events.time, "monotonic", lambda: next(clock)):
            d.article.events.phase(r, "open")
            d.article.events.phase(r, "login")
            previous = d.article.events.phase(r, "verification")
            d.article.events.phase(r, previous)
            d.article.events.close_phase(r)
        self.assertEqual(r.phases, {"open": 5.0, "login": 22.0, "verification": 6.0})
        self.assertEqual(serialize_download_result(r, diagnostic=True)["phases"], r.phases)

    def test_only_a_wait_over_ten_seconds_is_recorded_with_how_it_ended(self):
        d, r = PublisherBatchDownloader({}), result()
        d.article.events.note_wait(r, "verification", time.time() - 3, "passed")
        self.assertEqual(r.events, [])
        d.article.events.note_wait(r, "verification", time.time() - 22, "passed")
        self.assertEqual(r.events[-1]["state"], "wait")
        self.assertEqual(r.events[-1]["detail"], "verification: 22 s, ended: passed")


class SilenceTests(unittest.TestCase):
    def test_a_silence_says_how_much_of_it_the_browser_took(self):
        r = result()
        clock = iter([100.0, 160.0])
        with patch.object(events.time, "monotonic", lambda: next(clock)), \
                patch.object(watchdog, "_period", {"calls": 0, "seconds": 0.0, "slowest": "", "slowest_sec": 0.0}):
            Events.event(r, "challenge_resolved")
            watchdog._period.update(calls=14, seconds=57.6, slowest="Page.title", slowest_sec=12.4)
            Events.event(r, "article_access_ready")
        self.assertEqual(r.events[1]["gap"], 60)
        self.assertEqual(r.events[1]["browser_time"], "14 browser calls, 58 s; slowest Page.title 12 s")
        self.assertEqual(serialize_download_result(r, diagnostic=True)["events"][1]["browser_time"],
                         r.events[1]["browser_time"])


class SlowBrowserCallTests(unittest.TestCase):
    def test_a_long_browser_call_is_reported_with_the_line_that_made_it(self):
        from patchright._impl import _sync_base
        reports = []

        class Fake:
            def _sync(self, coro):
                coro.close()
                raise TimeoutError("Locator.click: Timeout 10000ms exceeded.")

        async def click():
            return None

        ticks = itertools.count()
        with patch.object(_sync_base, "SyncBase", Fake), patch.object(watchdog, "_installed", False), \
                patch.object(watchdog.threading, "Thread"), \
                patch.object(watchdog.time, "monotonic", lambda: next(ticks) * 11.0), \
                patch.object(watchdog, "on_slow_call", lambda *args: reports.append(args)):
            watchdog.install()
            with self.assertRaises(TimeoutError):
                Fake()._sync(click())
        self.assertEqual(len(reports), 1)
        name, seconds, ended, where = reports[0]
        self.assertTrue(name.endswith("click"))
        self.assertGreater(seconds, 10)
        self.assertEqual(ended, "TimeoutError")


class DecisionEvidenceTests(unittest.TestCase):
    def test_a_closed_page_records_its_rule_and_words(self):
        d, r = PublisherBatchDownloader({}, profile=PROFILE), result()
        self.assertFalse(d.webpage.access.pdf_first_unless_signed_out(page("Abstract\nBuy this article ($64)"), r))
        self.assertEqual(r.events[-1]["state"], "access_decision")
        self.assertEqual(r.events[-1]["detail"], "out (closed): Buy this article ($64)")
        d.webpage.access.pdf_first_unless_signed_out(page("Abstract\nBuy this article ($64)"), r)
        self.assertEqual(len(r.events), 1)  # the same decision again adds nothing

    def test_unknown_access_lists_the_checks_that_found_nothing(self):
        d, r = PublisherBatchDownloader({}, profile=PROFILE), result()
        self.assertTrue(d.webpage.access.pdf_first_unless_signed_out(page("Abstract\nMethods"), r))
        detail = r.events[-1]["detail"]
        self.assertEqual(r.events[-1]["state"], "access_unknown_pdf_first")
        for check in ("login page no", "institution session no", "abstract-only view no", "reader access no",
                      "page rule none", "password field, denial line, offer or gate none"):
            self.assertIn(check, detail)

    def test_the_institution_s_session_names_who_gives_it(self):
        d, r = PublisherBatchDownloader({}, profile=PROFILE), result()
        d.webpage.access.pdf_first_unless_signed_out(page("Brought to you by:\nExample University\nAbstract"), r)
        self.assertEqual(r.events[-1]["detail"], "in (session): session line: Example University")

    def test_denials_carry_their_rule_and_the_page_s_words(self):
        line = "Example University does not subscribe to this content."
        self.assertEqual(access_rules.denial_evidence(ARTICLE, [line], {}),
                         ('denial line: "Example University does not subscribe to this content."', "Example University"))
        panel = "Example University does not provide access to this content."  # Wiley's panel
        self.assertEqual(access_rules.denial_evidence(ARTICLE, [], {"denial_panel": panel})[0], f'denial panel: "{panel}"')
        self.assertEqual(access_rules.denial_evidence(ARTICLE + "#no-access-message", [], {})[0],
                         "denial address: #no-access-message")

    def test_a_login_block_keeps_the_words_that_decided(self):
        d = PublisherBatchDownloader({"publisher_institution_federation": "carsi",
                                      "idp_entity_id": "https://idp.example.edu.cn/idp/shibboleth"}, profile=PROFILE)
        idp = page("Login\nYour account is locked. Contact the help desk.", url="https://idp.example.edu.cn/idp/profile/SAML2")
        self.assertEqual(d.login.endings.login_block_reason(idp), "idp_account_locked")
        self.assertTrue(d.login.endings.block_evidence.startswith('idp.example.edu.cn: "'))
        self.assertIn("Your account is locked. Contact the help desk.", d.login.endings.block_evidence)
        self.assertEqual(d.login.endings.login_block_reason(page("Abstract")), "")
        self.assertEqual(d.login.endings.block_evidence, "")

    def test_a_sites_limit_in_place_of_its_chooser_is_a_block(self):
        # wintest46: a bare "429 Too Many Requests" at the publisher's Shibboleth start was taken for its institution
        # chooser, a page wait and the user's wait, 95 s.
        d = PublisherBatchDownloader({"publisher_institution_federation": "carsi",
                                      "idp_entity_id": "https://idp.example.edu.cn/idp/shibboleth"}, profile=PROFILE)
        said = "429 Too Many Requests\nYou have sent too many requests in a given amount of time."
        start = page(said, url="https://www.fixture-press.example/signinshibboleth?returnUrl=x")
        self.assertEqual(d.login.endings.login_block_reason(start), "publisher_access_blocked")
        self.assertIn("https://www.fixture-press.example/signinshibboleth?returnUrl=x", d.login.endings.block_evidence)
        self.assertIn("429 Too Many Requests", d.login.endings.block_evidence)
        self.assertEqual(d.login.endings.login_block_reason(page("Sign in", url="https://www.fixture-press.example/signinshibboleth",
                                                                 status=429)), "publisher_access_blocked")
        # The site's own error page in place of its chooser: the site's fault for now (audit 12-07–12-11).
        error = page("We are sorry, an error has occurred.", url="https://www.fixture-press.example/Error?500", title="Error")
        error.evaluate.return_value = {"status": 200, "title": "Error"}
        self.assertEqual(d.login.endings.login_block_reason(error), "publisher_temporarily_unavailable")
        self.assertIn("https://www.fixture-press.example/Error?500", d.login.endings.block_evidence)
        # The school's own site limiting its sign-ins is the school's, not the publisher's block.
        self.assertNotEqual(d.login.endings.login_block_reason(page(said, url="https://idp.example.edu.cn/idp/profile/SAML2")),
                            "publisher_access_blocked")

    def test_a_page_saying_the_article_is_not_there(self):
        # Audit 12-07–12-11: two journals' "404 Not Found", Zenodo's "Tombstone", a site taken down.
        d = PublisherBatchDownloader({}, profile=PROFILE)
        for body, probe in (("404 Not Found", {"status": 404, "title": ""}),
                            ("dashboard Log in Sign up Gone The record you are trying to access was removed from Zenodo.",
                             {"status": 410, "title": "Tombstone | Zenodo | Zenodo"}),
                            ("Gone The record you are trying to access was removed from the repository.", {"status": 200, "title": "Tombstone"}),
                            ("This application is temporarily unavailable. This application has been taken down as a precaution.",
                             {"status": 200, "title": ""})):
            with self.subTest(body=body[:30]):
                said = d.webpage.kinds.article_gone_text(page(body, url="https://journal.example/article/view/1820", **probe))
                self.assertIn("https://journal.example/article/view/1820", said)
        # An article, short or long, and a long page with the words: none.
        for body, probe in (("Abstract. The tumour has been removed in all patients.", {"status": 200, "title": "A study"}),
                            ("404 Not Found " + "The article's own text. " * 120, {"status": 200, "title": "A study"})):
            with self.subTest(body=body[:30]):
                self.assertEqual(d.webpage.kinds.article_gone_text(page(body, **probe)), "")

    def test_the_schools_identity_provider_answering_with_an_error_ends_the_login(self):
        # 2026-11-12: one school's IdP could not trust the publisher's request; another
        # sent an error back that the publisher's Shibboleth shows.
        d = PublisherBatchDownloader({"publisher_institution_federation": "carsi",
                                      "idp_entity_id": "https://idp.example.edu.cn/idp/shibboleth"}, profile=PROFILE)
        idp = page("Web Login Service - Message Security Error", url="https://idp.example.edu.cn/idp/profile/SAML2/Redirect/SSO")
        self.assertEqual(d.login.endings.login_block_reason(idp), "idp_login_error")
        back = page("opensaml::FatalProfileException\nSAML response reported an IdP error. Error from identity provider: "
                    "Status: urn:oasis:names:tc:SAML:2.0:status:Requester", url="https://auth.fixture-press.example/SAML2/POST")
        self.assertEqual(d.login.endings.login_block_reason(back), "idp_login_error")
        self.assertIn("reported an IdP error", d.login.endings.block_evidence)
        adfs = page("Error\nAn error occurred\nAn error occurred. Contact your administrator for more information.\n"
                    "Activity ID: 00000000-0000-0000-0000-000000000000", url="https://idp.example.edu.cn/adfs/ls/?SAMLRequest=x")
        self.assertEqual(d.login.endings.login_block_reason(adfs), "idp_login_error")
        self.assertIn("Contact your administrator", d.login.endings.block_evidence)
        cas = page("CAS Central Authentication Service\nApplication Not Authorized to Use CAS",
                   url="https://idp.example.edu.cn/cas/idp/profile/SAML2/Redirect/SSO?SAMLRequest=x")
        self.assertEqual(d.login.endings.login_block_reason(cas), "institution_not_registered")
        for text in ("Metadata not found\nUnable to locate metadata for 'https://sp.fixture-press.example/'",
                     "没有找到元信息\n无法为https://sp.fixture-press.example/定位元信息\n"
                     "SimpleSAML\\Error\\MetadataNotFound: METADATANOTFOUND"):
            sso = page(text, url="https://idp.example.edu.cn/simplesaml/saml2/idp/SSOService.php?SAMLRequest=x")
            self.assertEqual(d.login.endings.login_block_reason(sso), "institution_not_registered", text)
        # The same words on the publisher's own pages decide nothing.
        self.assertEqual(d.login.endings.login_block_reason(page("Metadata not found", url="https://www.fixture-press.example/a")), "")
