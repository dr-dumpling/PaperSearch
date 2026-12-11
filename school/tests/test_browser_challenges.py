"""Verification evidence stays independent of browser drivers and task state."""
from types import SimpleNamespace
from unittest.mock import Mock

import pytest

from paper_search_school.browser import watchdog
from paper_search_school.browser.challenge import detection as challenges
from paper_search_school.browser.challenge.local import interaction
from paper_search_school.engine.batch import PublisherBatchDownloader


@pytest.mark.parametrize("url,title,expected", [
    ("https://journal.example/article", " Just a moment... ", True),
    ("https://journal.example/article", "请稍候……", True),
    ("https://journal.example/article?__CF_CHL_TK=x", "", True),
    ("https://journal.example/cdn-cgi/challenge-platform/x", "", True),
    ("https://journal.example/article", "Attention Required! | Cloudflare", False),
    ("https://journal.example/article", "Open Access Article", False),
])
def test_lightweight_interstitial_evidence(url, title, expected):
    assert challenges.looks_like_challenge(url, title) is expected


@pytest.mark.parametrize("title,text,expected", [
    ("Validate User", "Please help us confirm that you are not a robot", True),
    ("", "VERIFY YOU ARE HUMAN", True),
    ("", "Checking your browser", True),
    ("", "Verifying your request", True),
    ("", "Automated-traffic protection needs a quick check", True),
    ("Cloudflare", "Security verification", True),
    ("Cloudflare", "Ray ID: example", True),
    ("Cloudflare", "安全验证", True),
    ("Human Verification", "Let's confirm you are human. Complete the security check before continuing. "
     "This step verifies that you are not a bot", True),
    ("Human Verification", "Complete the security\ncheck before continuing. You are not a bot", True),
    ("Human Verification", "A study of automated verification", False),
    ("Human Verification", "", True),
    ("Human Verification", "begin", True),
    ("Human Verification", "begin English", True),
    ("Article", "begin", False),
    ("Article", "Complete the security check before continuing. You are not a bot", False),
    ("Article", "Powered by Cloudflare", False),
    ("Article", "Access through your institution", False),
    ("Article", "Free Access", False),
    ("请稍候", "Cloudflare 安全验证", True),
    ("Article", "本文讨论网页安全验证的设计", False),
    ("", "", False),
])
def test_text_evidence_does_not_conflate_access_and_verification(title, text, expected):
    assert challenges.has_challenge_text(title, text) is expected


def test_crawl_prevention_checks_the_path_not_a_link_in_the_query():
    assert challenges.is_challenge_path("https://journal.example/crawlprevention/governor?content=x")
    assert not challenges.is_challenge_path("https://journal.example/article?ref=/crawlprevention/governor")


@pytest.mark.parametrize("path,expected", [
    ("/captcha", True),
    ("/captcha/", True),
    ("/captcha/(S(fixture))/", True),
    ("/CAPTCHA/index", True),
    ("/articles/captcha/recognition", False),
    ("/captcha-recognition", False),
    ("/article?return=/captcha/", False),
])
def test_captcha_routes_do_not_match_articles_or_query_links(path, expected):
    assert challenges.is_challenge_path("https://journal.example" + path) is expected


def downloader(title="Article", body=""):
    d = PublisherBatchDownloader({})
    d.webpage.controls.title = Mock(return_value=title)
    d.webpage.controls.body_text = Mock(return_value=body)
    d.webpage.kinds.publisher_access_blocked = Mock(return_value=False)
    return d


def test_interstitial_never_reads_body_or_publisher_block_dom():
    d = downloader(title="Just a moment...")
    assert d.webpage.kinds.is_challenge_page(SimpleNamespace(url="https://journal.example/article"))
    d.webpage.controls.title.assert_called_once()
    d.webpage.controls.body_text.assert_not_called()
    d.webpage.kinds.publisher_access_blocked.assert_not_called()


def test_explicit_block_precedes_broader_verification_markers():
    d = downloader(title="Attention Required! | Cloudflare", body="Verify you are human")
    d.webpage.kinds.publisher_access_blocked.return_value = True
    assert not d.webpage.kinds.is_challenge_page(SimpleNamespace(url="https://journal.example/crawlprevention/governor"))
    d.webpage.controls.body_text.assert_not_called()


def test_explicit_block_precedes_a_captcha_route():
    d = downloader(title="Captcha", body="IP address blocked")
    d.webpage.kinds.publisher_access_blocked.return_value = True
    assert not d.webpage.kinds.is_challenge_page(SimpleNamespace(url="https://journal.example/captcha/"))
    d.webpage.controls.body_text.assert_not_called()


def test_crawl_prevention_needs_no_additional_body_read_after_block_check():
    d = downloader()
    assert d.webpage.kinds.is_challenge_page(SimpleNamespace(url="https://journal.example/crawlprevention/governor"))
    d.webpage.kinds.publisher_access_blocked.assert_called_once()
    d.webpage.controls.body_text.assert_not_called()


@pytest.mark.parametrize("reader", ["title", "body_text"])
def test_browser_timeouts_propagate_instead_of_becoming_no_challenge(reader):
    d = downloader()
    getattr(d.webpage.controls, reader).side_effect = watchdog.BrowserUnresponsive("stalled browser")
    with pytest.raises(watchdog.BrowserUnresponsive):
        d.webpage.kinds.is_challenge_page(SimpleNamespace(url="https://journal.example/article"))


def _kind_page(aws_script):
    """A page with no provider frame; ``evaluate`` sees only what its script asked."""
    return SimpleNamespace(
        url="https://journals.ametsoc.org/doi/10.1175/fixture",
        title=lambda: "Significant Increase in Summer Vegetation Growth",
        frames=[],
        evaluate=lambda script, *args: bool(aws_script) and "awswaf" in str(script))


def test_cloudflare_shell_kind_does_not_read_the_widget_page(monkeypatch):
    page = _kind_page(False)
    page.title = lambda: "Just a moment..."
    widget = Mock()
    monkeypatch.setattr(interaction, "verification_widget", widget)
    assert interaction.challenge_kind(page) == "cloudflare"
    widget.assert_not_called()


@pytest.mark.parametrize("aws_script,expected", [(True, "awswaf"), (False, "other")])
def test_aws_waf_is_recognised_by_the_script_it_leaves_on_the_page(aws_script, expected):
    """Its button is on the outer page, so no provider frame ever shows it."""
    assert interaction.challenge_kind(_kind_page(aws_script)) == expected
