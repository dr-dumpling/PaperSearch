"""A real login wait drives the capsule's needs-you state and clears it on exit."""
from unittest.mock import Mock

import pytest

from paper_search_school.ui import progress_reporter, progress_view
from paper_search_school.engine.login import login_steps as batch_login, school_sign_in as login_school_sign_in
from paper_search_school.engine.batch import DownloadResult, PublisherBatchDownloader
from paper_search_school.publishers.profiles import ELSEVIER_PROFILE
from tests.thread_clock import this_thread_only


@pytest.mark.parametrize("user_step", ["school_login", "school_choice", "automatic"])
@pytest.mark.parametrize("ending", ["success", "timeout", "exception"])
def test_login_loop_attention_lifecycle(tmp_path, monkeypatch, user_step, ending):
    monkeypatch.setenv("SCHOOL_DATA_DIR", str(tmp_path))
    progress_reporter.start_task("论文下载", total=1)
    clock = [1000.0]
    fake_time, fake_sleep = this_thread_only(lambda: clock[0], lambda seconds: clock.__setitem__(0, clock[0] + seconds))
    monkeypatch.setattr(batch_login.time, "time", fake_time)
    monkeypatch.setattr(batch_login.time, "sleep", fake_sleep)
    monkeypatch.setattr(batch_login, "settle", lambda *a: None)
    monkeypatch.setattr(login_school_sign_in, "settle", lambda *a: None)
    d = PublisherBatchDownloader({}, profile=ELSEVIER_PROFILE, login_timeout_sec=5)
    # The reminder at once: its life is tested here, its grace in test_school_route_rule.py.
    d.login.LOGIN_PROMPT_GRACE_SEC = 0
    result = DownloadResult(doi="10.1016/fixture", status="failed")
    page = Mock(url="https://cas.school.example/login")
    page.frames = []
    d.login.return_from_login_site = Mock(return_value=False)
    for name in ("click_sso_entry", "click_openathens_entry", "follow_federated_login_option"):
        setattr(d.login.entry_finder, name, Mock(return_value=False))
    d.login.choose_school.select_institution = Mock(return_value=False)
    d.login.school_search.click_optional_continue = Mock(return_value=False)
    d.waits.navigation.return_to_record_article_if_needed = Mock(return_value=False)
    for name in ("institution_pdf_entitlement_missing", "has_publisher_institution_session", "looks_logged_out"):
        setattr(d.webpage.access, name, Mock(return_value=False))
    for name in ("challenge_shell", "is_challenge_page", "is_human_login_page"):
        setattr(d.webpage.kinds, name, Mock(return_value=False))
    d.webpage.controls.dismiss_cookie_banners = Mock(return_value=False)
    for name in ("on_publisher_host", "is_idp_host", "is_auth_page"):
        setattr(d.article.places, name, Mock(return_value=False))
    d.article.identity.is_success_article_url = Mock(return_value=False)
    d.webpage.controls.title = Mock(return_value="School login")
    d.waits.deadlines.page_wait_over = Mock(side_effect=lambda page, since: (False, since))
    d.login.endings.login_block_reason = Mock(return_value="")
    d.waits.deadlines.stuck_on_school_site = Mock(return_value="")
    d.webpage.kinds.idp_confirmation = Mock(return_value="")
    d.waits.navigation.return_to_article_after_login = Mock()
    d.webpage.kinds.users_login_step = Mock(return_value=user_step != "automatic")
    d.webpage.kinds.login_wait_page = Mock(return_value=user_step)
    d.webpage.access.article_access_available = Mock(side_effect=lambda page: ending == "success" and clock[0] >= 1003)
    seen = []

    def observe(*args):
        if clock[0] >= 1002:
            seen.append(progress_reporter.read_state())
        if ending == "exception" and clock[0] >= 1003:
            raise RuntimeError("fixture cancelled the login")

    d.waits.user_requests.check_user_decision = observe
    if ending == "exception":
        with pytest.raises(RuntimeError, match="fixture cancelled"):
            d.login.complete_login_from_current_page(page, result)
    else:
        assert d.login.complete_login_from_current_page(page, result) is (ending == "success")
    assert seen
    for state in seen:
        view = progress_view.view(state, clock[0])
        if user_step == "automatic":
            assert state["attention"] == {}
        else:
            assert (view["mode"], view["tone"]) == ("attention", "warn")
            assert view["attention"]["remaining"]
    if user_step != "automatic":
        # Polling the same wait keeps its identity, so Notifier sends once.
        prompts = [next(iter(s["attention"].values())) for s in seen]
        assert len({p["since"] for p in prompts}) == 1
        assert all(p["deadline"] == 1005 for p in prompts)
    assert progress_reporter.read_state()["attention"] == {}
