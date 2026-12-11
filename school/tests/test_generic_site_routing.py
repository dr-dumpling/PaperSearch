"""Routing in the bridge for a DOI whose site has no publisher profile: the
profile built for the site the DOI resolves to goes to the publisher driver,
and the hourly limit, the progress window and remembered "no access"
decisions go by that site. No network, no browser."""
from contextlib import ExitStack
from pathlib import Path
from types import SimpleNamespace
import tempfile
import unittest
from unittest.mock import MagicMock, patch

from paper_search_school.engine import bridge

DOI = "10.9999/generic-fixture.2026"
LANDING = "https://journals.fixture.example/blood/article/148/16/2029/569436/TRANSFORM-1-phase-3-study"
CONFIG = {"publisher_institution_federation": "carsi", "school_name": "Example University"}


class GenericSiteRoutingTests(unittest.TestCase):
    def run_bridge(self, doi=DOI, landing=LANDING, remembered=None, wait=0, pubmed=None, days=0, unknown=False,
                   offline=False, ended=None):
        with tempfile.TemporaryDirectory() as temp, ExitStack() as stack:
            config = {**CONFIG, "cache_dir": temp}
            stack.enter_context(patch("requests.sessions.Session.request", side_effect=AssertionError("Network forbidden")))
            stack.enter_context(patch("socket.create_connection", side_effect=AssertionError("Network forbidden")))
            stack.enter_context(patch.object(bridge, "_try_external_instsci", return_value=None))
            resolve = stack.enter_context(patch.object(bridge, "_resolve_doi", return_value=landing))
            self.pubmed = stack.enter_context(patch.object(bridge, "_pubmed_article", return_value=pubmed))
            stack.enter_context(patch.object(bridge, "_published_days_ago", return_value=days))
            self.unknown = stack.enter_context(patch.object(bridge, "_doi_unknown_to_doi_org", return_value=unknown))
            self.offline = stack.enter_context(patch.object(bridge, "_offline", return_value=offline))
            stack.enter_context(patch("paper_search_school.browser.backend.is_available", return_value=True))
            self.decision = stack.enter_context(patch("paper_search_school.settings.entitlements.decision_for",
                                                      return_value=remembered))
            stack.enter_context(patch("paper_search_school.settings.entitlements.journal_identity",
                                      return_value={"issn": [], "journal": "Fixture Journal", "publisher": ""}))
            self.progress = stack.enter_context(patch("paper_search_school.ui.progress_reporter.update"))
            self.wait = stack.enter_context(patch("paper_search_school.engine.rate_limit.wait_seconds", return_value=wait))
            self.record = stack.enter_context(patch("paper_search_school.engine.rate_limit.record"))
            self.downloader = MagicMock()
            self.downloader.fetch_one.return_value = ended or SimpleNamespace(
                ok=False, pdf_path=None, state="pdf_not_captured", reason="pdf_not_captured")
            self.factory = stack.enter_context(patch("paper_search_school.engine.batch.PublisherBatchDownloader",
                                                     return_value=self.downloader))
            result = bridge.try_institutional(doi, Path(temp) / "out.pdf", config)
            self.resolve = resolve
        return result

    def test_no_profile_goes_to_the_publisher_driver_with_the_site_profile(self):
        result = self.run_bridge()
        self.resolve.assert_called_once_with(DOI)
        profile = self.factory.call_args.kwargs["profile"]
        self.assertEqual(profile.name, "site:fixture.example")
        self.assertTrue(profile.generic)
        self.assertEqual(profile.article_url(DOI), "https://doi.org/" + DOI)
        self.assertEqual(self.downloader.fetch_one.call_args.args[1].doi, DOI)
        self.assertEqual(result["artifacts"]["publisher"], "site:fixture.example")
        self.assertEqual(result["error_type"], "download_failed")

    def test_the_hourly_limit_the_progress_window_and_remembered_decisions_name_the_site(self):
        self.run_bridge()
        self.wait.assert_called_once_with("site:fixture.example", 100)
        self.record.assert_called_once_with("site:fixture.example")
        self.assertEqual(self.progress.call_args.kwargs["publisher"], "site:fixture.example")
        self.assertEqual(self.decision.call_args.args[1], "site:fixture.example")
        result = self.run_bridge(wait=120)
        self.factory.assert_not_called()
        self.assertEqual((result["error_type"], result["publisher"], result["retry_after_sec"]),
                         ("rate_limited", "site:fixture.example", 120))
        result = self.run_bridge(remembered={"decision": "skip", "key": "publisher:site:fixture.example"})
        self.factory.assert_not_called()
        self.assertEqual(result["reason"], "user_marked_no_entitlement")

    def test_another_site_under_a_publishers_prefix_its_rules_do_not_cover_takes_the_site_rules(self):
        # The AMA Journal of Ethics shares JAMA's 10.1001 on a site of its own: JAMA Network's rules
        # took its page for no article page and tried no PDF (2026-11-23).
        self.run_bridge(doi="10.1001/amajethics.2025.821",
                        landing="https://journalofethics.ama-assn.org/article/comic-rbcs-and-other-ehr-tmi/2025-11")
        profile = self.factory.call_args.kwargs["profile"]
        self.assertEqual(profile.name, "site:ama-assn.org")
        self.assertTrue(profile.generic)
        self.run_bridge(doi="10.1001/jamanetworkopen.2025.34985",
                        landing="https://jamanetwork.com/journals/jamanetworkopen/fullarticle/2839739")
        self.assertEqual(self.factory.call_args.kwargs["profile"].name, "JAMA")
        # A publisher whose rules say nothing of other sites keeps them there (Frontiers Partnerships).
        self.run_bridge(doi="10.3389/jaws.2025.15230",
                        landing="https://www.frontierspartnerships.org/articles/10.3389/jaws.2025.15230/full")
        self.assertEqual(self.factory.call_args.kwargs["profile"].name, "Frontiers")

    def test_a_doi_resolving_to_no_site_ends_as_unsupported_publisher(self):
        for landing in (None, "https://journals.fixture.example/blood/article-pdf/148/16/2029/x/main.pdf",
                        "https://www.clinicalkey.com/#!/content/journal/1-s2.0-S0"):
            with self.subTest(landing=landing):
                result = self.run_bridge(landing=landing)
                self.factory.assert_not_called()
                self.assertEqual((result["error_type"], result["action"]),
                                 ("unsupported_publisher", "review_publisher_profiles"))

    def test_a_doi_not_at_doi_org_yet_opens_the_publishers_own_article_page(self):
        # Science, 2026-11-15: online days before doi.org knew its DOI; the profile's own
        # article address opens it, the driver going on as for any other paper.
        result = self.run_bridge(doi="10.1126/scitranslmed.aea3879", landing=None)
        self.factory.assert_called_once()
        self.assertEqual(self.factory.call_args.kwargs["profile"].name, "Science")
        self.assertEqual(self.downloader.fetch_one.call_args.args[1].doi, "10.1126/scitranslmed.aea3879")
        self.assertEqual(result["error_type"], "download_failed")

    def test_a_doi_not_at_doi_org_where_only_doi_org_leads_to_the_article_says_so(self):
        # A profile reaching its articles through doi.org (Elsevier): no browser, and not a login matter.
        result = self.run_bridge(doi="10.1016/j.example.2026.1", landing=None)
        self.factory.assert_not_called()
        self.assertEqual((result["error_type"], result["reason"], result["action"]),
                         ("doi_not_resolved", "doi_not_resolved", "retry_later"))
        # A profile by the landing's host is used, not the site profile.
        self.run_bridge(doi="10.1164/rccm.201908-1590ST", landing="https://academic.oup.com/ajrccm/article/200/8/e70/8497012")
        self.assertFalse(self.factory.call_args.kwargs["profile"].generic)
        self.assertEqual(self.factory.call_args.kwargs["profile"].base_domains, ("academic.oup.com",))


    def test_no_network_is_said_so_not_a_doi_doi_org_does_not_know(self):
        # The Mac's Wi-Fi gone for 100 s (2026-11-17): neither doi.org nor PubMed answered, and
        # 40 papers ended as "DOI 暂时查不到". No browser, no PubMed lookup; a batch waits for the network.
        for doi in ("10.1016/j.joca.2025.12.013", "10.1126/scitranslmed.aea3879", DOI):
            with self.subTest(doi=doi):
                result = self.run_bridge(doi=doi, landing=None, offline=True)
                self.factory.assert_not_called()
                self.pubmed.assert_not_called()
                self.assertEqual((result["error_type"], result["reason"], result["action"]),
                                 ("network_unavailable", "network_unavailable", "retry_later"))
        # doi.org answering the DOI does not look at the network.
        self.run_bridge(doi="10.1016/j.joca.2025.12.013", landing="https://www.sciencedirect.com/science/article/pii/S0")
        self.offline.assert_not_called()

    def test_a_doi_doi_org_never_knew_opens_the_publishers_link_pubmed_lists(self):
        # Annals of the Rheumatic Diseases, 2026-11-16: BMJ DOIs of 2024-25 never registered,
        # PubMed listing Elsevier's link; the browser opens it, the driver going on as for any paper.
        link = "https://linkinghub.elsevier.com/retrieve/pii/S0003-4967(25)00001-9"
        result = self.run_bridge(doi="10.1136/ard-2024-225982", landing=None,
                                 pubmed={"pmid": "39739385", "url": link})
        self.pubmed.assert_called_once_with("10.1136/ard-2024-225982")
        self.factory.assert_called_once()
        self.assertEqual(self.factory.call_args.kwargs["profile"].name, "Elsevier")
        self.downloader.use_article_url.assert_called_once_with("10.1136/ard-2024-225982", link)
        self.assertEqual(self.downloader.fetch_one.call_args.args[1].doi, "10.1136/ard-2024-225982")
        self.assertEqual(result["error_type"], "download_failed")
        # Without a profile for the DOI, the link's site names one.
        self.run_bridge(landing=None, pubmed={"pmid": "1", "url": link})
        self.assertEqual(self.factory.call_args.kwargs["profile"].name, "Elsevier")

    def test_a_doi_never_registered_for_a_paper_published_long_ago_is_said_so(self):
        # PubMed has the paper a month and more, with no link but doi.org's, and doi.org says it has no such DOI.
        result = self.run_bridge(doi="10.1016/j.example.2026.1", landing=None, pubmed={"pmid": "1", "url": ""},
                                 days=330, unknown=True)
        self.factory.assert_not_called()
        self.assertEqual((result["error_type"], result["action"]), ("doi_not_registered", "review_publisher_error"))
        # A paper of the last days, or doi.org not answering: not yet registered, try again later.
        for days, unknown in ((3, True), (330, False)):
            with self.subTest(days=days, unknown=unknown):
                result = self.run_bridge(doi="10.1016/j.example.2026.1", landing=None,
                                         pubmed={"pmid": "1", "url": ""}, days=days, unknown=unknown)
                self.assertEqual(result["error_type"], "doi_not_resolved")
        # doi.org knowing the DOI asks PubMed nothing.
        self.run_bridge(doi="10.1016/j.example.2026.1", landing="https://www.sciencedirect.com/science/article/pii/S0")
        self.pubmed.assert_not_called()


    def test_a_paper_in_the_browser_when_the_network_went_is_the_networks(self):
        # wintest48, the user cutting the network: the paper in the browser ended on Chrome's error page, its PDF step
        # out of time (browser_operation_timeout), said 原因不明 · 中途卡住 and not done again once the network was back.
        def ended(state, url="chrome-error://chromewebdata/"):
            return SimpleNamespace(ok=False, pdf_path=None, state=state, reason=state, final_url=url)

        result = self.run_bridge(offline=True, ended=ended("browser_operation_timeout"))
        self.offline.assert_called_once_with()
        self.assertEqual((result["error_type"], result["artifacts"]["state"]), ("network_unavailable",) * 2)
        self.assertTrue(result["artifacts"]["chrome_error_page"])
        # Its page on Chrome's error page, whatever ended it; and the site not reached, wherever the page was.
        for state, url in (("pdf_not_captured", "chrome-error://chromewebdata/"), ("publisher_unreachable", LANDING)):
            with self.subTest(state=state):
                self.assertEqual(self.run_bridge(offline=True, ended=ended(state, url))["error_type"], "network_unavailable")
        # The network there: a page stuck on the site's own pages is still what it was (中途卡住).
        result = self.run_bridge(offline=False, ended=ended("browser_operation_timeout", LANDING))
        self.offline.assert_called_once_with()
        self.assertEqual((result["error_type"], result["artifacts"]["state"]), ("browser_operation_timeout",) * 2)
        # The network there and the page on Chrome's error page: the site closed the connection, 网站出错 (wt30: IEEE's
        # getPDF.jsp out of time, Karger's PDF not had, both net::ERR_CONNECTION_CLOSED, said 中途卡住 and 原因不明).
        for state in ("browser_operation_timeout", "pdf_not_captured"):
            with self.subTest(state=state):
                result = self.run_bridge(offline=False, ended=ended(state))
                self.assertEqual((result["error_type"], result["artifacts"]["state"]), ("publisher_unreachable",) * 2)
        # An end of its own on that page stays its own (a school's login server not answering).
        self.assertEqual(self.run_bridge(offline=False, ended=ended("idp_login_error"))["artifacts"]["state"], "idp_login_error")
        # An end the network does not give, on a page of the site's: the network is not asked.
        result = self.run_bridge(offline=True, ended=ended("pdf_not_captured", LANDING))
        self.offline.assert_not_called()
        self.assertEqual(result["error_type"], "download_failed")


class PubmedLinkTests(unittest.TestCase):
    """PubMed's link to the publisher (LinkOut), read from E-utilities' answers."""

    def answers(self, *bodies):
        responses = [MagicMock(**{"json.return_value": body}) for body in bodies]
        return patch("requests.get", side_effect=responses)

    def test_the_publishers_own_link_not_doi_orgs_nor_pubmed_centrals(self):
        search = {"esearchresult": {"idlist": ["39739385"]}}
        links = {"linksets": [{"idurllist": [{"objurls": [
            {"url": {"value": "https://dx.doi.org/10.1136/ard-2024-225982"}},
            {"url": {"value": "https://pmc.ncbi.nlm.nih.gov/articles/pmid/39739385/"}},
            {"url": {"value": "https://linkinghub.elsevier.com/retrieve/pii/S0003-4967(25)00001-9"}}]}]}]}
        with self.answers(search, links) as get:
            found = bridge._pubmed_article("10.1136/ard-2024-225982")
        self.assertEqual(found, {"pmid": "39739385", "url": "https://linkinghub.elsevier.com/retrieve/pii/S0003-4967(25)00001-9"})
        self.assertEqual(get.call_args_list[0].kwargs["params"]["term"], '"10.1136/ard-2024-225982"[aid]')
        # Only doi.org's link (Springer): the paper, without a link.
        with self.answers(search, {"linksets": [{"idurllist": [{"objurls": [
                {"url": {"value": "https://dx.doi.org/10.1007/x"}}]}]}]}):
            self.assertEqual(bridge._pubmed_article("10.1007/x"), {"pmid": "39739385", "url": ""})

    def test_no_single_record_or_no_answer_is_none(self):
        for ids in ([], ["1", "2"]):
            with self.subTest(ids=ids), self.answers({"esearchresult": {"idlist": ids}}):
                self.assertIsNone(bridge._pubmed_article("10.1/x"))
        import requests
        with patch("requests.get", side_effect=requests.ConnectionError("down")):
            self.assertIsNone(bridge._pubmed_article("10.1/x"))
            self.assertFalse(bridge._doi_unknown_to_doi_org("10.1/x"))
            self.assertEqual(bridge._published_days_ago({"pmid": "1", "url": ""}), 0)

    def test_doi_orgs_own_no_and_the_papers_age(self):
        with self.answers({"responseCode": 100}, {"responseCode": 1}):
            self.assertTrue(bridge._doi_unknown_to_doi_org("10.1136/ard-2024-225982"))
            self.assertFalse(bridge._doi_unknown_to_doi_org("10.1136/ard-2024-225872"))
        with self.answers({"result": {"1": {"sortpubdate": "2024/12/20 00:00"}}}):
            self.assertGreater(bridge._published_days_ago({"pmid": "1", "url": ""}), 300)


class OfflineTests(unittest.TestCase):
    """The network is down only when neither doi.org nor PubMed answers anything."""

    def test_any_answer_of_either_is_the_network_up(self):
        import requests
        down = requests.ConnectionError("Failed to resolve 'doi.org'")
        for answers, offline in (([down, down], True), ([down, MagicMock(status_code=200)], False),
                                 ([MagicMock(status_code=503)], False)):
            with self.subTest(answers=answers):
                with patch("requests.head", side_effect=answers) as head:
                    self.assertIs(bridge._offline(), offline)
                self.assertEqual(head.call_args_list[0].args[0], "https://doi.org/")


if __name__ == "__main__":
    unittest.main()
