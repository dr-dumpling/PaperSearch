"""Optica's article pages as a browser shows them: whether this reader gets the full text, and
the supplementary material the page lists. The pages (fixtures/publishers/optica) are real ones,
trimmed, the school's name replaced: three read on Windows on 2026-11-26 (after a school login, or
open) and one before any login (2026-11-18)."""
import os
import time
import unittest
from pathlib import Path
from unittest.mock import Mock

from paper_search_school.adapters.optica import OpticaAdapter

FIXTURES = Path(__file__).parent / "fixtures" / "publishers" / "optica"
# name: (file, DOI, the address the page was read at)
PAGES = {
    "supplement": ("supplement-after-login.html", "10.1364/ol.580608",
                   "https://opg.optica.org/ol/fulltext.cfm?uri=ol-50-24-7620"),
    "visualization": ("visualization-open.html", "10.1364/boe.577321",
                      "https://opg.optica.org/boe/fulltext.cfm?uri=boe-16-12-4979"),
    "none": ("none-after-login.html", "10.1364/jocn.571757",
             "https://opg.optica.org/jocn/fulltext.cfm?uri=jocn-18-1-A19"),
    "closed": ("not-accessible.html", "10.1364/ao.610325",
               "https://opg.optica.org/ao/abstract.cfm?uri=ao-65-28-9917"),
}


def adapter() -> OpticaAdapter:
    return OpticaAdapter.__new__(OpticaAdapter)


class OpticaListingTests(unittest.TestCase):
    """What the page script reports, read by the adapter (the script itself: the browser tests)."""

    def listed(self, listing, doi="10.1364/ol.580608"):
        return adapter().listed_supplement_links(Mock(evaluate=Mock(return_value=listing)), doi)

    def test_a_full_page_listing_none_says_so_and_one_listing_some_leaves_them_to_figshare(self):
        full = {"doi": "10.1364/OL.580608", "full": True}
        self.assertEqual(self.listed({**full, "rows": []}), [])
        self.assertIsNone(self.listed({**full, "rows": ["Supplement 1"]}))

    def test_the_abstract_alone_or_another_articles_page_cannot_say(self):
        self.assertIsNone(self.listed({"doi": "10.1364/OL.580608", "full": False, "rows": []}))
        self.assertIsNone(self.listed({"doi": "10.1364/OL.580609", "full": True, "rows": []}))
        self.assertIsNone(self.listed({"doi": "", "full": True, "rows": []}))
        self.assertIsNone(self.listed(None))


READER = "https://opg.optica.org/oe/viewmedia.cfm?uri=oe-33-23-48403&html=true"
VERIFICATION = "https://opg.optica.org/captcha/(S(fixture))/?guid=FB177032&uri=oe-33-23-48403"
THROTTLED = ("Optica Publishing Group Optics Express This IP address is subject to a downloading timeout "
             "based on heavy usage. Please try again in a few minutes.")


class ReaderPage:
    """The reader a DOI opens, moving on by script after ``moves_after`` waits (never: None)."""

    def __init__(self, moves_after=None, to=VERIFICATION):
        self.url, self.moves_after, self.to, self.waits = READER, moves_after, to, 0

    def wait_for_timeout(self, ms):
        self.waits += 1
        if self.moves_after is not None and self.waits >= self.moves_after:
            self.url = self.to


class OpticaReaderTests(unittest.TestCase):
    """Optics Express, Windows 2026-11-26: the access check ended on the reader before it moved
    to Optica's text verification; the verification was left alone, the page read waited 23 s on
    it and the PDF step ran out of time."""

    def downloader(self, text=""):
        from paper_search_school.engine.batch import PublisherBatchDownloader
        from paper_search_school.publishers.profiles import get_publisher_profile

        d = PublisherBatchDownloader({}, profile=get_publisher_profile("optica"))
        d.webpage.controls.title = Mock(return_value="")
        d.webpage.controls.body_text = Mock(return_value=text)
        return d

    def test_the_reader_is_a_page_that_moves_on(self):
        for url, expected in ((READER, True), (READER.replace("&html=true", "&seq=0"), False),
                              ("https://opg.optica.org/oe/fulltext.cfm?uri=oe-33-23-48403", False),
                              (VERIFICATION, False), (READER.replace("opg.optica.org", "opg.optica.org.example"), False),
                              (READER.replace("https:", "http:"), False)):
            with self.subTest(url=url):
                self.assertIs(adapter().is_redirect_page(url), expected)

    def test_the_access_check_waits_until_the_reader_has_moved(self):
        from paper_search_school.engine.batch_common import DownloadResult

        for to in (VERIFICATION, "https://opg.optica.org/oe/fulltext.cfm?uri=oe-33-23-48403"):
            with self.subTest(to=to):
                d, page = self.downloader("Please wait"), ReaderPage(moves_after=4, to=to)
                result = DownloadResult(doi="10.1364/oe.573227", status="failed")
                d.waits.navigation.wait_past_redirect_page(page, result)
                self.assertEqual(page.url, to)
                self.assertIn("redirect_page_passed", [e["state"] for e in result.events])

    def test_a_throttled_reader_is_not_waited_on(self):
        # Optica shows its throttle at the reader's own address: the access check reads it as a
        # block (record 252), with no 20 s spent waiting for the page to move first.
        from paper_search_school.engine.batch_common import DownloadResult

        d, page = self.downloader(THROTTLED), ReaderPage()
        started = time.monotonic()
        d.waits.navigation.wait_past_redirect_page(page, DownloadResult(doi="10.1364/oe.580484", status="failed"))
        self.assertLess(time.monotonic() - started, 2.5)  # its words looked at after a second, not 20 s
        self.assertEqual(page.url, READER)
        d.webpage.controls.body_text.assert_called()


@unittest.skipUnless(os.environ.get("SCHOOL_LOCAL_BROWSER_TEST") == "1", "local browser fixture opt-in")
class OpticaPageBrowserTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        from patchright.sync_api import sync_playwright

        cls.driver = sync_playwright().start()
        cls.addClassCleanup(cls.driver.stop)
        own = os.environ.get("SCHOOL_TEST_BROWSER")
        cls.browser = cls.driver.chromium.launch(**({"executable_path": own} if own else {"channel": "chrome"}),
                                                 headless=True)
        cls.addClassCleanup(cls.browser.close)
        cls.page = cls.browser.new_page()  # one tab, each page in turn

    def open(self, name):
        file, doi, url = PAGES[name]
        page = self.page
        page.unroute_all()
        html = (FIXTURES / file).read_text(encoding="utf-8")
        page.route("**/*", lambda route: route.fulfill(content_type="text/html; charset=utf-8", body=html)
                   if route.request.url == url else route.abort())
        page.goto(url)
        return page, doi

    def test_the_page_says_whether_it_lists_supplementary_material(self):
        # Before: no rule of its own (None everywhere), so every article's attachment step loaded
        # its page again and ended as "not supported" (8 to 27 s, Windows 2026-11-26).
        for name, expected in (("none", []), ("supplement", None), ("visualization", None), ("closed", None)):
            with self.subTest(page=name):
                page, doi = self.open(name)
                self.assertEqual(adapter().listed_supplement_links(page, doi), expected)
                self.assertEqual(adapter().supplement_links(page, doi), expected)

    def test_figshare_takes_the_names_the_page_lists_as_this_articles(self):
        # Optica's Figshare deposits name no article (2026-11-26): "Supplement 1" was taken by its
        # name, "Visualization 1" (a video) set aside as another article's.
        from paper_search_school.adapters.platforms import figshare

        for name, resource in (("supplement", "https://doi.org/10.6084/m9.figshare.30752684"),
                               ("visualization", "https://doi.org/10.6084/m9.figshare.29988139")):
            with self.subTest(page=name):
                page, _ = self.open(name)
                self.assertIn(resource, page.evaluate(figshare._PAGE_LINKS)["labelled"])
                self.assertTrue(figshare.resources_linked(page))
        for name in ("none", "closed"):
            with self.subTest(page=name):
                page, _ = self.open(name)
                # The menu's link to Optica's preprints on Figshare is no resource of the article.
                self.assertTrue(page.evaluate("() => !!document.querySelector('a[href*=\"figshare.com\"]')"))
                self.assertEqual(page.evaluate(figshare._PAGE_LINKS)["labelled"], [])
                self.assertFalse(figshare.resources_linked(page))

    def test_the_abstract_alone_is_said_at_once_and_a_full_page_is_read(self):
        # Before: 15 s waiting for a body, then "fulltext_not_shown: opg.optica.org #body=- ...".
        from paper_search_school.engine.fulltext_page import read_page

        page, doi = self.open("closed")
        started = time.monotonic()
        read, why = read_page(page, doi, adapter())
        self.assertIsNone(read)
        self.assertEqual(why, "fulltext_not_shown: Not Accessible Your library or personal account may give you access")
        self.assertLess(time.monotonic() - started, 10)
        for name in ("supplement", "visualization", "none"):
            with self.subTest(page=name):
                page, doi = self.open(name)
                read, why = read_page(page, doi, adapter())
                self.assertIsNotNone(read, why)


if __name__ == "__main__":
    unittest.main()
