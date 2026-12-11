"""A publisher's first article in a batch of windows at once is opened by one window (browser/site_entry.py; 并行下载,
wintest46 2026-12-11: three windows opened one publisher's articles through their DOIs within 3 s; one reached its
article, one the site's "Cookies required for authentication weren't found" (ATN-20), one the site's home page)."""
import threading
from contextlib import contextmanager
from unittest.mock import Mock, patch

import pytest

from paper_search_school.browser import site_entry, user_turn
from paper_search_school.engine.batch import DownloadResult, PublisherBatchDownloader
from paper_search_school.publishers.profiles import get_publisher_profile


@pytest.fixture
def windows():
    user_turn.start(True)
    site_entry.reset()
    yield
    site_entry.reset()
    user_turn.start(False)


def in_window(number, call):
    token = user_turn.bind(number)
    try:
        return call()
    finally:
        user_turn.unbind(token)


def test_the_first_entry_is_one_windows_and_then_nobody_waits(windows):
    assert in_window(1, lambda: site_entry.begin("elsevier")) == "first"
    assert in_window(1, lambda: site_entry.begin("elsevier")) == "first"  # its own
    assert in_window(2, lambda: site_entry.begin("elsevier")) == "wait"
    assert in_window(2, lambda: site_entry.begin("wiley")) == "first"  # another publisher goes on
    in_window(1, lambda: site_entry.end("elsevier"))
    assert in_window(2, lambda: site_entry.begin("elsevier")) == ""
    assert in_window(3, lambda: site_entry.begin("elsevier")) == ""


def test_a_window_waits_for_the_first_entry_its_page_answering_at_most_its_time(windows):
    in_window(1, lambda: site_entry.begin("elsevier"))
    pumps = []

    def pump():
        pumps.append(1)
        if len(pumps) == 3:
            ender = threading.Thread(target=in_window, args=(1, lambda: site_entry.end("elsevier")))
            ender.start()
            ender.join()

    in_window(2, lambda: site_entry.wait("elsevier", pump, until=float("inf")))
    assert len(pumps) == 3
    # A first entry that does not end: the wait ends at its time.
    in_window(1, lambda: site_entry.begin("wiley"))
    assert in_window(2, lambda: site_entry.wait("wiley", Mock(), until=0)) < 1


def test_a_paper_that_ends_while_entering_leaves_the_first_entry_to_the_next_window(windows):
    in_window(1, lambda: site_entry.begin("elsevier"))
    in_window(1, site_entry.end_all)
    assert in_window(2, lambda: site_entry.begin("elsevier")) == "first"


def test_one_paper_at_a_time_never_waits():
    user_turn.start(False)
    site_entry.reset()
    assert site_entry.begin("elsevier") == ""
    assert site_entry._entering == {}


def test_the_article_is_opened_after_another_windows_first_entry(windows):
    d = PublisherBatchDownloader({}, profile=get_publisher_profile("elsevier"))
    in_window(1, lambda: site_entry.begin("elsevier"))
    page, pumps = Mock(), []

    def pump(ms):
        pumps.append(ms)
        if len(pumps) == 2:
            ender = threading.Thread(target=in_window, args=(1, lambda: site_entry.end("elsevier")))
            ender.start()
            ender.join()

    page.wait_for_timeout.side_effect = pump
    result = DownloadResult(doi="10.1016/j.x.2025.100059", status="failed", article_url="https://doi.org/10.1016/j.x.2025.100059")

    def open_inside():
        with d.waits.navigation.first_entry(page, result):
            assert "elsevier" in site_entry._entered  # the other window's entry ended first

    in_window(2, open_inside)
    assert len(pumps) == 2
    assert [e["state"] for e in result.events] == ["site_first_entry_wait"]
    assert result.events[0]["detail"].startswith("elsevier: opened after another window's first entry")
    # The window making the first entry ends it when its way to the article ends, also by an error.
    in_window(3, lambda: site_entry.begin("wiley"))
    d = PublisherBatchDownloader({}, profile=get_publisher_profile("wiley"))
    site_entry._entering.clear()

    def fails_inside():
        with d.waits.navigation.first_entry(Mock(), result):
            assert site_entry._entering == {"wiley": 3}
            raise RuntimeError("the page did not open")

    with pytest.raises(RuntimeError):
        in_window(3, fails_inside)
    assert "wiley" in site_entry._entered and site_entry._entering == {}


def test_the_generic_login_opens_the_article_inside_the_first_entry(windows):
    d = PublisherBatchDownloader({}, profile=get_publisher_profile("elsevier"))
    d.adapter.ensure_login = Mock(return_value=None)
    seen = []

    @contextmanager
    def first_entry(page, result):
        seen.append("in")
        try:
            yield
        finally:
            seen.append("out")

    result = DownloadResult(doi="10.1016/j.x.2025.100059", status="failed", article_url="https://doi.org/10.1016/j.x.2025.100059")
    with patch.object(d.waits.navigation, "first_entry", first_entry), \
            patch("paper_search_school.engine.login.login_steps.open_page",
                  side_effect=lambda *a, **k: seen.append("open") or (_ for _ in ()).throw(RuntimeError("stop here"))):
        with pytest.raises(RuntimeError):
            d.login.ensure_login(Mock(), result)
    assert seen == ["in", "open", "out"]
