"""The PDF step's verification: not passed by the program's own steps, it ends without the wait on the user, once an
article and not for a widget only a person can do (2026-12-06).

ba77bb4e (the user, 2026-11-25): the PDF step goes to the school login without the manual wait. The parameter went
with Bright Data in ead266c9 while the PDF step kept passing it, and every verification there ended as an unexpected
error (TypeError), found by the release candidate's browser tests."""
import time
from unittest.mock import Mock

from paper_search_school.engine.batch import DownloadResult, PublisherBatchDownloader


def downloader(monkeypatch, clock):
    monkeypatch.setattr(time, "time", lambda: clock[0])
    d = PublisherBatchDownloader({})
    d.waits.user_requests.check_user_decision = Mock(return_value=False)
    d.waits.verification._automatic_challenge_step = Mock(return_value=False)
    d.webpage.access.snapshot = Mock()
    d.waits.user_requests.verification_attention = Mock()
    d.webpage.kinds.raise_on_publisher_access_blocked = Mock()
    d.webpage.kinds.raise_on_not_a_verification = Mock()
    d.webpage.kinds.verification_passed = Mock(return_value=False)
    d.webpage.kinds.challenge_shell = lambda _: True
    d.webpage.kinds.is_challenge_page = lambda _: True
    d.webpage.kinds.challenge_continues = lambda _: True
    return d


def page(clock):
    p = Mock(url="https://journal.example/doi/pdf/10.1000/test?__cf_chl_tk=1", frames=[])
    p.title.return_value = "Just a moment..."
    p.wait_for_timeout.side_effect = lambda ms: clock.__setitem__(0, clock[0] + ms / 1000)
    return p


def test_the_pdf_steps_verification_ends_where_the_wait_on_the_user_would_begin(monkeypatch):
    clock = [1000.0]
    d = downloader(monkeypatch, clock)
    p = page(clock)
    result = DownloadResult(doi="10.1000/test", status="failed")
    assert d.waits.verification.wait_for_challenge(p, result, deadline=1060, hand_over_only=True) is False
    states = [e["state"] for e in result.events]
    assert "challenge_manual_wait" not in states
    assert clock[0] < 1002  # no minute on the user
    assert result.challenge_type == "cloudflare"


def test_elsewhere_the_wait_on_the_user_begins_as_before(monkeypatch):
    clock = [1000.0]
    d = downloader(monkeypatch, clock)
    result = DownloadResult(doi="10.1000/test", status="failed")
    assert d.waits.verification.wait_for_challenge(page(clock), result, deadline=1005) is False
    assert "challenge_manual_wait" in [e["state"] for e in result.events]


def test_the_verification_again_after_the_login_is_the_users(monkeypatch):
    """Once an article: CNKI's click-word came back after the school's login and the article ended with no one asked
    (user, 2026-12-06)."""
    clock = [1000.0]
    d = downloader(monkeypatch, clock)
    p = page(clock)
    result = DownloadResult(doi="10.1000/test", status="failed")
    assert d.waits.verification.wait_for_challenge(p, result, deadline=1060, hand_over_only=True) is False
    assert "challenge_manual_wait" not in [e["state"] for e in result.events]
    # The school's login done, the PDF step meets the verification again: the user's.
    assert d.waits.verification.wait_for_challenge(p, result, deadline=clock[0] + 5, hand_over_only=True) is False
    assert "challenge_manual_wait" in [e["state"] for e in result.events]
    # Another article hands over first again.
    other = DownloadResult(doi="10.1000/other", status="failed")
    assert d.waits.verification.wait_for_challenge(p, other, deadline=clock[0] + 60, hand_over_only=True) is False
    assert "challenge_manual_wait" not in [e["state"] for e in other.events]


def test_a_widget_only_a_person_can_do_is_the_users_at_once(monkeypatch):
    """No school's login solves a puzzle: a widget the program cannot operate is asked of the user in the PDF step too."""
    clock = [1000.0]
    d = downloader(monkeypatch, clock)
    d.waits.verification._automatic_challenge_step = lambda page, result, attempt, deadline: attempt.update(widget="Tencent") and False
    result = DownloadResult(doi="10.1000/test", status="failed")
    assert d.waits.verification.wait_for_challenge(page(clock), result, deadline=1005, hand_over_only=True) is False
    assert "challenge_manual_wait" in [e["state"] for e in result.events]
