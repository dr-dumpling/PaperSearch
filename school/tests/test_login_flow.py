"""The institution login as its own object (engine/login/login_flow.py): what it is given, what it reads of the Login
each time, and how a pass's steps hand on (the login's behaviour itself is tested through the downloader, as before:
test_school_route_rule.py, test_page_wait_and_stop.py, test_idp_return_article.py and others)."""
from contextlib import contextmanager
from types import SimpleNamespace
from unittest.mock import Mock

from paper_search_school.engine.login import login_flow
from paper_search_school.engine.batch import DownloadResult, PublisherBatchDownloader
from paper_search_school.engine.login.login_flow import NEXT, STOP, LoginFlow, LoginTiming
from paper_search_school.publishers.profiles import get_publisher_profile


def flow(steps=None, **kwargs):
    steps = steps or SimpleNamespace()
    timing = LoginTiming(20, 5, 15, 12, ("terms-of-use",))
    return LoginFlow(steps, Mock(url="https://publisher.example/article"), DownloadResult(doi="10.1/x", status="failed"),
                     profile=SimpleNamespace(name="fixture", no_school_login="", generic=False), config={},
                     institution_query="", event=Mock(), timing=timing, **kwargs)


def test_a_pass_runs_its_steps_in_order_until_one_answers():
    f = flow()
    ran = []

    def step(name, answer=None):
        return lambda: ran.append(name) or answer

    f._pass_page, f._pass_users_step, f._pass_where = step("page"), step("users_step"), step("where", NEXT)
    f._pass_page_state, f._pass_choose = step("page_state"), step("choose")
    assert f._one_pass() is NEXT
    assert ran == ["page", "users_step", "where"]
    # A pass every step goes on through is done: the next one.
    ran.clear()
    f._pass_where = step("where")
    assert f._one_pass() is NEXT
    assert ran == ["page", "users_step", "where", "page_state", "choose"]
    # The login's own result ends it as it is.
    f._pass_choose = step("choose", True)
    assert f._one_pass() is True


def test_the_wait_ends_at_its_deadline_on_the_page_it_left():
    budget = SimpleNamespace(deadline=0.0, paused=False)

    @contextmanager
    def login_wait_budget(result, attribute, deadline, clock):
        yield budget

    steps = SimpleNamespace(waits=SimpleNamespace(user_requests=SimpleNamespace(login_wait_budget=login_wait_budget),
                                                  deadlines=SimpleNamespace(school_login_deadline=Mock(return_value=0.0),
                                                                            wait_ran_out=Mock())),
                            webpage=SimpleNamespace(access=SimpleNamespace(has_publisher_institution_session=Mock(return_value=False))))
    f = flow(steps)
    f.manual_selection = False
    f._one_pass = Mock(side_effect=[NEXT, NEXT, STOP])
    assert f._wait() is False
    assert f._one_pass.call_count == 3
    steps.waits.deadlines.wait_ran_out.assert_called_once_with(f.result)


def test_the_adapter_is_read_where_the_page_is():
    """The downloader picks its adapter again by the host the page is on: the flow reads it there each time."""
    first, second = Mock(), Mock()
    first.complete_login.return_value = None
    second.complete_login.return_value = True
    adapters = iter([first, second])
    steps = type("Steps", (), {"adapter": property(lambda self: next(adapters)), "for_adapters": None})()
    f = flow(steps)
    f._find_way_in = Mock(return_value=False)
    assert f.run() is False  # the first adapter had no login of its own
    assert f.run() is True   # the second one did
    f._find_way_in.assert_called_once()


def test_its_times_are_the_downloaders_as_set_on_it():
    d = PublisherBatchDownloader({}, profile=get_publisher_profile("elsevier"))
    d.login.LOGIN_PROMPT_GRACE_SEC = 0
    timing = LoginTiming.of(d.login)
    assert timing.prompt_grace_sec == 0
    assert (timing.entry_look_sec, timing.probe_every_sec, timing.school_site_stay_sec) == (
        d.login.endings.ENTRY_LOOK_SEC, d.login.WAIT_PROBE_EVERY_SEC, d.waits.deadlines.SCHOOL_SITE_STAY_SEC)
    assert timing.idp_accepted_confirmations == tuple(d.login.school_sign_in.IDP_ACCEPTED_CONFIRMATIONS)


def test_a_site_with_no_school_login_ends_before_anything_is_looked_for():
    f = flow()
    f.profile = SimpleNamespace(name="fixture", no_school_login="its own accounts only", generic=False)
    assert f._find_way_in() is False
    assert (f.result.state, f.result.reason) == ("sso_required", login_flow.NO_INSTITUTION_ENTRY)
    f.event.assert_called_once_with(f.result, login_flow.NO_INSTITUTION_ENTRY, "fixture: its own accounts only")


def test_a_wait_ends_once_another_article_finds_no_route_for_the_school(monkeypatch, tmp_path):
    # 并行下载, Science (§3.7 rerun, Windows 2026-12-10): scitranslmed.adp5088 stood on the institution chooser a whole
    # page wait (60 s) after another window's complete CARSI list had no entry for the school.
    import time

    from paper_search_school.engine.login import publishers_without_route
    monkeypatch.setenv("SCHOOL_DATA_DIR", str(tmp_path))
    monkeypatch.setattr(login_flow, "time", SimpleNamespace(time=time.time, sleep=lambda seconds: None))
    config = {"idp_entity_id": "https://idp.example.edu.cn/idp/shibboleth", "school_name": "红木兰大学"}
    no = Mock(return_value=False)
    steps = SimpleNamespace(
        waits=SimpleNamespace(user_requests=SimpleNamespace(check_user_decision=Mock()),
                              deadlines=SimpleNamespace(unknown_login_page_since=Mock(return_value=0.0),
                                                        page_wait_over=Mock(return_value=(False, 0.0)))),
        endings=SimpleNamespace(ended_on_personal_sign_in=no),
        webpage=SimpleNamespace(kinds=SimpleNamespace(users_login_step=no)),
        choose_school=SimpleNamespace(check_federation_school_links=Mock()))
    f = LoginFlow(steps, Mock(url="https://www.science.org/action/ssostart"),
                  DownloadResult(doi="10.1126/scitranslmed.adp5088", status="failed"),
                  profile=SimpleNamespace(name="Science", no_school_login="", generic=False), config=config,
                  institution_query="红木兰大学", event=Mock(), timing=LoginTiming(20, 5, 15, 12, ()))
    f.manual_selection, f.entry_opened = True, True
    f.wait = SimpleNamespace(observe=Mock(), deadline=time.time() + 60, paused=False)
    f.unknown_since = f.asked_at = f.outside_since = 0.0
    assert f._pass_page() is None  # nothing known yet: the wait goes on
    publishers_without_route.remember("Science", publishers_without_route.school_key(config), "10.1126/science.adt0831")
    assert f._pass_page() is False
    assert f.result.reason == "institution_federation_unavailable"
    f.event.assert_called_with(f.result, "institution_federation_unavailable",
                               "no route for the school at this publisher, found meanwhile (10.1126/science.adt0831)")
    # Another school's record, or none, leaves the wait as it was.
    other = LoginFlow(steps, f.page, DownloadResult(doi="10.1126/x", status="failed"), profile=f.profile,
                      config={"school_name": "Bay University"}, institution_query="Bay University", event=Mock(),
                      timing=f.timing)
    other.manual_selection = True
    assert other._route_missing_meanwhile() == ""


def test_a_page_saying_the_article_is_gone_ends_the_login_as_the_sites_not_as_an_entry_missing():
    # Audit of the Windows runs 12-07–12-11: a journal's "404 Not Found", Zenodo's "Tombstone", a site "taken down"; each
    # looked for a school entry on and said 待适配 · 网站暂未适配, its site remembered as one without an entry.
    gone = Mock(return_value="HTTP 404 | https://journal.example/article/view/1820 | 404 Not Found")
    steps = SimpleNamespace(webpage=SimpleNamespace(kinds=SimpleNamespace(article_gone_text=gone),
                                                    access=SimpleNamespace(snapshot=Mock())))
    f = flow(steps)
    assert f._ended_on_gone_page() is True
    assert f.result.reason == "publisher_temporarily_unavailable"
    f.event.assert_called_once_with(f.result, "article_page_gone", gone.return_value)
    steps.webpage.access.snapshot.assert_called_once_with(f.page, f.result, "article page gone")
    # A page that says nothing of the kind: the shared rules' ending as before.
    gone.return_value = ""
    f = flow(steps)
    assert f._ended_on_gone_page() is False
    assert f.result.reason != "publisher_temporarily_unavailable"

