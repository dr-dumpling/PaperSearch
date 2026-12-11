"""Pages that look like a verification and are none, ruled out before a wait on one (record 640; the Windows runs of
12-07 to 12-10, the user 2026-12-10): a site's limit on requests and Cloudflare's error box are blocks, Cloudflare's
page for a failing server is the site's error, a check passed whose site is slow is waited on. None goes to the user.
The pages themselves, anonymised, are in fixtures/verification (README there)."""
import os
import time
import unittest
from pathlib import Path
from unittest.mock import Mock

from paper_search_school.engine.batch import DownloadResult, PublisherBatchDownloader
from paper_search_school.engine.batch_common import PublisherAccessBlocked, PublisherServerError

PAGES = Path(__file__).parent / "fixtures" / "verification"

RATE_LIMITED = ("We have received a high number of requests from this session. To keep the service fast and reliable for "
                "everyone, this page will reload automatically in 30 seconds. Need help? Copy details for support")
BOX = ("Help There was a problem providing the content you requested Please contact our support team for more information "
       "and provide the details below. CPE00002 ::CLOUDFLARE_ERROR_1000S_BOX:: About ScienceDirect Remote access")
CLOUDFLARE_504 = ("Gateway time-out Error code 504 Visit cloudflare.com for more information. You Browser Working San Jose "
                  "Cloudflare Working fn.bmj.com Host Error What happened? The web server reported a gateway time-out error. "
                  "What can I do? Please try again in a few minutes. Cloudflare Ray ID Your IP Click to reveal "
                  "Performance & security by Cloudflare")
CHECKING = ("karger.com Performing security verification This website uses a security service to protect against malicious "
            "bots. This page is displayed while the website verifies you are not a bot. Performance and Security by Cloudflare")
PASSED = CHECKING.replace("not a bot.", "not a bot. Verification successful. Waiting for karger.com to respond")


def page_kinds(title: str, text: str, status: int = 0):
    d = PublisherBatchDownloader({})
    d.webpage.controls.title = Mock(return_value=title)
    d.webpage.controls.body_text = Mock(side_effect=lambda page, limit=2_000: text[:limit])
    page = Mock(url="https://journal.example/doi/10.1000/x", frames=[])
    page.evaluate.return_value = {"status": status, "title": title}
    return d.webpage.kinds, page


class TheirWords(unittest.TestCase):
    def test_a_limit_on_requests_and_cloudflares_error_box_are_blocks(self):
        for title, text in (("Attention Required | Cloudflare", RATE_LIMITED), ("ScienceDirect", BOX)):
            with self.subTest(title=title):
                kinds, page = page_kinds(title, text)
                self.assertTrue(kinds.publisher_access_blocked(page))
                self.assertFalse(kinds.is_challenge_page(page))
                with self.assertRaises(PublisherAccessBlocked):
                    kinds.raise_on_not_a_verification(page)

    def test_cloudflares_page_for_a_failing_server_is_the_sites_error(self):
        self.assertGreater(len(CLOUDFLARE_504), 300)  # longer than a front proxy's bare page
        kinds, page = page_kinds("bmj.com | 504: Gateway time-out", CLOUDFLARE_504)
        self.assertTrue(kinds.gateway_error_text(page))
        self.assertFalse(kinds.is_challenge_page(page))
        with self.assertRaises(PublisherServerError):
            kinds.raise_on_not_a_verification(page)

    def test_a_verification_served_with_a_5xx_status_stays_one(self):
        # The status alone does not make a verification the site's error, only the page's own words do.
        kinds, page = page_kinds("Human Verification", "Please confirm you are a human", status=503)
        self.assertTrue(kinds.is_challenge_page(page))
        kinds.raise_on_not_a_verification(page)

    def test_a_check_passed_whose_site_is_slow(self):
        kinds, page = page_kinds("Just a moment...", PASSED)
        self.assertTrue(kinds.verification_passed(page))
        kinds.raise_on_not_a_verification(page)  # waited on
        with self.assertRaises(PublisherServerError):
            kinds.raise_on_not_a_verification(page, site_slow=True)  # at the wait's end
        kinds, page = page_kinds("Just a moment...", CHECKING)
        self.assertFalse(kinds.verification_passed(page))
        kinds.raise_on_not_a_verification(page, site_slow=True)

    def test_an_article_is_none_of_these(self):
        kinds, page = page_kinds("A study of rate limits", "We received many requests from clinics. " * 20)
        self.assertFalse(kinds.publisher_access_blocked(page))
        self.assertFalse(kinds.server_error_words(page))
        self.assertFalse(kinds.verification_passed(page))


class TheWaitOnACheckPassed(unittest.TestCase):
    def test_not_handed_to_the_user(self):
        d = PublisherBatchDownloader({})
        d.webpage.kinds.verification_passed = Mock(return_value=True)
        d.waits.verification._forward_checked_challenge = Mock(return_value=False)
        d.waits.verification._continue_challenge = Mock(return_value=False)
        events = []
        d.article.events.event = lambda result, state, detail="": events.append((state, detail))
        page = Mock(url="https://journal.example/doi/10.1000/x", frames=[])
        result = DownloadResult(doi="10.1000/x", status="failed")
        attempt = {"started": time.time() - 40, "attempts": 0, "retry_at": time.time() + 3, "handoff_at": time.time() - 1,
                   "managed": True}
        for _ in range(2):
            self.assertTrue(d.waits.verification._automatic_challenge_step(page, result, attempt, time.time() + 20))
        self.assertEqual(events, [("challenge_observation", "verification passed: waiting for the site to respond")])
        self.assertTrue(attempt["site_slow"])
        d.waits.verification._continue_challenge.assert_not_called()


@unittest.skipUnless(os.environ.get("SCHOOL_LOCAL_BROWSER_TEST") == "1", "local Chrome fixture opt-in")
class ThePagesThemselves(unittest.TestCase):
    """The anonymised pages, each what it is (fixtures/verification/README.md)."""

    ADDRESS = "https://journal.example/doi/10.1000/x"

    def setUp(self):
        from patchright.sync_api import sync_playwright
        from fixture_network import network_is_the_fixture

        network_is_the_fixture(self)
        driver = sync_playwright().start()
        self.addCleanup(driver.stop)
        browser = driver.chromium.launch(channel="chrome", headless=True)
        self.addCleanup(browser.close)
        self.context = browser.new_context()
        self.context.route("**/*", lambda route: route.fulfill(status=200, content_type="text/html",
                                                              body=self.bodies.get(route.request.url.split("#")[0],
                                                                                   "<html><body></body></html>")))
        self.bodies: dict[str, str] = {}
        self.page = self.context.new_page()
        self.d = PublisherBatchDownloader({})

    def open(self, name: str, address: str = ADDRESS):
        self.bodies[address] = (PAGES / name).read_text(encoding="utf-8")
        self.page.goto(address)
        return self.d.webpage.kinds

    def test_blocks_and_the_sites_error(self):
        for name in ("cloudflare-rate-limited.html", "sciencedirect-cloudflare-block.html"):
            with self.subTest(name=name):
                kinds = self.open(name)
                self.assertTrue(kinds.publisher_access_blocked(self.page))
                self.assertFalse(kinds.is_challenge_page(self.page))
        kinds = self.open("cloudflare-504.html")
        self.assertTrue(kinds.server_error_words(self.page))
        self.assertFalse(kinds.is_challenge_page(self.page))

    def test_cloudflares_check_and_its_passing(self):
        from paper_search_school.browser.challenge import kinds as challenge_kinds

        for name, passed in (("cloudflare-waiting.html", False), ("cloudflare-passed-waiting.html", True)):
            with self.subTest(name=name):
                kinds = self.open(name)
                self.assertTrue(kinds.is_challenge_page(self.page))
                self.assertIs(kinds.verification_passed(self.page), passed)  # the words shown once it has passed
                self.assertEqual(challenge_kinds.identify(self.page), "cloudflare")
                kinds.raise_on_not_a_verification(self.page)

    def test_silverchairs_validate_user_in_its_two_forms(self):
        from paper_search_school.browser.challenge import kinds as challenge_kinds

        governor = "https://journal.example/crawlprevention/governor?content=%2fx"
        for name, kind in (("silverchair-validate-user-recaptcha.html", "recaptcha_v2"),
                           ("silverchair-validate-user-digits.html", "image_code")):
            with self.subTest(name=name):
                kinds = self.open(name, governor)
                self.assertTrue(kinds.is_challenge_page(self.page))
                kinds.raise_on_not_a_verification(self.page)
                self.assertEqual(challenge_kinds.identify(self.page), kind)


if __name__ == "__main__":
    unittest.main()
