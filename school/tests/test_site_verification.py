"""One window at a time passes a site's verification (browser/site_verification.py; 并行下载, 2026-12-05: two PNAS
papers at once, in Chrome and in Edge, one window went on at the other's article after both passed Cloudflare)."""
import threading
from types import SimpleNamespace
from unittest.mock import Mock

import pytest

from paper_search_school.browser import site_verification, user_turn
from paper_search_school.browser.challenge.local import interaction
from paper_search_school.engine.waits import navigation as batch_access
from paper_search_school.engine.waits import verification as batch_waits
from paper_search_school.engine.batch import DownloadResult, PublisherBatchDownloader
from test_challenge_interaction import wait_case  # noqa: F401  (fixture)


@pytest.fixture
def windows():
    user_turn.start(True)
    yield
    site_verification._passing.clear()
    user_turn.start(False)


def in_window(number, call):
    token = user_turn.bind(number)
    try:
        return call()
    finally:
        user_turn.unbind(token)


def test_a_sites_verification_is_one_windows_at_a_time(windows):
    assert in_window(1, lambda: site_verification.begin("www.pnas.org"))
    assert not in_window(1, lambda: site_verification.busy("pnas.org"))  # its own
    assert in_window(2, lambda: site_verification.busy("pnas.org"))
    assert not in_window(2, lambda: site_verification.begin("pnas.org"))
    assert in_window(2, lambda: site_verification.begin("journal.example"))  # another site goes on
    in_window(1, lambda: site_verification.end("pnas.org"))
    assert not in_window(2, lambda: site_verification.busy("pnas.org"))
    in_window(2, site_verification.end_all)
    assert site_verification._passing == {}


def test_a_window_waits_for_the_other_its_page_answering(windows):
    in_window(1, lambda: site_verification.begin("pnas.org"))
    pumps = []

    def pump():
        pumps.append(1)
        if len(pumps) == 3:
            ender = threading.Thread(target=in_window, args=(1, lambda: site_verification.end("pnas.org")))
            ender.start()
            ender.join()

    in_window(2, lambda: site_verification.wait("pnas.org", pump, until=float("inf")))
    assert len(pumps) == 3


def test_one_paper_at_a_time_never_waits():
    user_turn.start(False)
    assert site_verification.begin("pnas.org") and not site_verification.busy("pnas.org")
    assert site_verification.wait("pnas.org", Mock(side_effect=AssertionError), until=float("inf")) < 1
    assert site_verification._passing == {}


def test_the_pages_own_address_under_its_verification():
    assert (site_verification.own_address("https://www.pnas.org/doi/10.1073/x?__cf_chl_rt_tk=abc&b=1")
            == "https://www.pnas.org/doi/10.1073/x?b=1")
    assert site_verification.own_address("https://a.example/p") == "https://a.example/p"


def test_a_window_leaves_a_site_another_window_is_verifying_then_opens_its_own_page(wait_case, windows, monkeypatch):
    c = wait_case
    c.page.url = "https://www.journal.example/article?__cf_chl_rt_tk=1"
    monkeypatch.setattr(site_verification, "time", SimpleNamespace(time=lambda: c.clock[0], monotonic=lambda: c.clock[0]))
    in_window(2, lambda: site_verification.begin("journal.example"))

    def pump(ms):
        c.clock[0] += ms / 1000
        if c.clock[0] > 1005:  # the other window passed it
            in_window(2, lambda: site_verification.end("journal.example"))

    c.page.wait_for_timeout.side_effect = pump
    opened = []

    def reopen(page, url, **kwargs):
        opened.append(url)
        c.d.webpage.kinds.challenge_shell.return_value = c.d.webpage.kinds.is_challenge_page.return_value = False  # let through now

    monkeypatch.setattr(batch_waits, "open_page", reopen)
    monkeypatch.setattr(batch_waits, "settle", lambda page, ms: None)
    monkeypatch.setattr(interaction, "click_checkbox", Mock(side_effect=AssertionError("not passed here")))
    assert in_window(1, lambda: c.d.waits.verification.wait_for_challenge(c.page, c.result))
    c.page.goto.assert_called_once_with("about:blank")
    assert opened == ["https://www.journal.example/article"]
    assert [e["state"] for e in c.result.events if e["state"].startswith("challenge_shared")] == [
        "challenge_shared", "challenge_shared_reopen"]
    assert site_verification._passing == {}


def test_a_verification_that_goes_on_at_a_host_another_window_is_verifying_is_left_to_it(wait_case, windows, monkeypatch):
    # wintest47: two journals of one publisher sent their verification on to one shared host (its shared session);
    # two windows clicked that host's box 2 s apart, neither left it for the other, neither passed.
    c = wait_case
    c.page.url = "https://www.journal.example/retrieve/pii/S1?__cf_chl_rt_tk=1"
    shared = "https://secure.health.example/action/getSharedSiteSession?redirect=https%3A%2F%2Fjournal.example%2Fretrieve&rc=0"
    monkeypatch.setattr(site_verification, "time", SimpleNamespace(time=lambda: c.clock[0], monotonic=lambda: c.clock[0]))
    in_window(2, lambda: site_verification.begin("secure.health.example"))
    held = []

    def pump(ms):
        c.clock[0] += ms / 1000
        if c.clock[0] > 1002 and "journal.example/retrieve/pii" in c.page.url:
            c.page.url = shared + "&__cf_chl_tk=2"  # its verification goes on at the shared host
            held.append(dict(site_verification._passing))
        if c.clock[0] > 1008:  # the other window passed the shared host's
            in_window(2, lambda: site_verification.end("secure.health.example"))

    c.page.wait_for_timeout.side_effect = pump
    opened = []

    def reopen(page, url, **kwargs):
        opened.append(url)
        c.d.webpage.kinds.challenge_shell.return_value = c.d.webpage.kinds.is_challenge_page.return_value = False

    monkeypatch.setattr(batch_waits, "open_page", reopen)
    monkeypatch.setattr(batch_waits, "settle", lambda page, ms: None)
    monkeypatch.setattr(interaction, "click_checkbox", Mock(return_value="absent"))
    assert in_window(1, lambda: c.d.waits.verification.wait_for_challenge(c.page, c.result))
    assert held == [{"secure.health.example": 2, "journal.example": 1}]  # its own journal's, the shared host the other's
    c.page.goto.assert_called_once_with("about:blank")
    assert opened == [shared]
    assert [e["detail"].split(":")[0] for e in c.result.events if e["state"] == "challenge_shared"] == ["secure.health.example"]
    assert site_verification._passing == {}


def test_the_window_passing_a_verification_holds_its_site_until_it_ends(wait_case, windows, monkeypatch):
    c = wait_case
    c.d.webpage.kinds.challenge_shell = lambda page: c.clock[0] < 1001
    c.d.webpage.kinds.is_challenge_page = c.d.webpage.kinds.challenge_shell
    monkeypatch.setattr(interaction, "click_checkbox", Mock(return_value="absent"))
    held = []
    c.page.wait_for_timeout.side_effect = lambda ms: (held.append(dict(site_verification._passing)),
                                                      c.clock.__setitem__(0, c.clock[0] + ms / 1000))
    assert in_window(1, lambda: c.d.waits.verification.wait_for_challenge(c.page, c.result))
    assert held and all(h == {"journal.example": 1} for h in held)
    assert site_verification._passing == {}


def test_a_page_naming_another_articles_doi_is_left_for_this_one(windows, monkeypatch):
    d = PublisherBatchDownloader({})
    page = Mock(url="https://www.pnas.org/doi/10.1073/pnas.2425689122")
    result = DownloadResult(doi="10.1073/pnas.2427311122", status="failed", state="article_loaded")
    result.article_url = "https://www.pnas.org/doi/10.1073/pnas.2427311122"
    d.waits.verification.wait_for_challenge = Mock(return_value=True)
    d.webpage.controls.dismiss_cookie_banners = Mock()
    opened = []
    monkeypatch.setattr(batch_access, "open_page", lambda page, url, **kwargs: opened.append(url))
    monkeypatch.setattr(batch_access, "settle", lambda page, ms: None)
    for dois, again in (({"10.1073/pnas.2425689122"}, True), ({"10.1073/pnas.2427311122"}, False),
                        ({"10.1073/pnas.2427311122.v2"}, False), (set(), False)):
        opened.clear()
        result.events = []
        d.article.identity.citation_dois = Mock(return_value=dois)
        in_window(1, lambda: d.waits.navigation.return_from_other_article(page, result))
        assert opened == ([result.article_url] if again else []), dois
    # One window at a time: no other window can send it on, so it does not look.
    user_turn.start(False)
    result.events = []
    d.article.identity.citation_dois = Mock(return_value={"10.1073/pnas.2425689122"})
    d.waits.navigation.return_from_other_article(page, result)
    assert opened == [] and not d.article.identity.citation_dois.called
