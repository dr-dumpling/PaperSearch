"""Windows 0.4.8 report: evidence-based prompts and actual click accounting."""
from types import SimpleNamespace
from unittest.mock import Mock, patch

import pytest

from paper_search_school.ui import progress_reporter
from paper_search_school.browser.challenge.local import interaction
from paper_search_school.engine.login import login_steps as batch_login, school_sign_in as login_school_sign_in
from paper_search_school.engine.batch import DownloadResult, PublisherBatchDownloader
from test_challenge_interaction import widget, wait_case
from tests.thread_clock import this_thread_only


def test_inactive_first_widget_does_not_hide_an_actionable_second_widget():
    page, first, _, control = widget()
    control.is_checked.return_value = True
    _, second, _, second_control = widget()
    page.frames.append(second)
    reasons = []
    assert interaction.click_checkbox(page, timeout_ms=750, checkpoint=lambda: None,
                                      observation=reasons.append) == 'clicked'
    control.click.assert_not_called()
    second_control.click.assert_called_once()
    assert reasons == ['disabled_or_checked', 'click_dispatched']


def test_closed_widget_uses_one_actionability_check_and_retains_readiness_on_timeout():
    from patchright.sync_api import TimeoutError
    page, _, element, _ = widget(count=0)
    element.click.side_effect = [TimeoutError('covered by a temporary overlay'), None]
    reasons = []
    assert interaction.click_checkbox(page, timeout_ms=750, checkpoint=lambda: None,
                                      observation=reasons.append) == 'unavailable'
    assert reasons == ['actionability_timeout']
    assert not any('delete' in call.args[0] for call in element.evaluate.call_args_list)
    assert interaction.click_checkbox(page, timeout_ms=750, checkpoint=lambda: None) == 'clicked'
    element.hover.assert_not_called()
    assert any('delete' in call.args[0] for call in element.evaluate.call_args_list)


@pytest.mark.parametrize('entry', ['article', 'pdf'])
def test_unavailable_does_not_spend_three_clicks_and_can_recover(wait_case, monkeypatch, entry):
    c = wait_case
    tries = []
    def click(*args, **kwargs):
        tries.append(c.clock[0])
        if len(tries) <= 4:
            if kwargs.get('observation'):
                kwargs['observation']('actionability_timeout')
            return 'unavailable'
        c.d.webpage.kinds.challenge_shell.return_value = c.d.webpage.kinds.is_challenge_page.return_value = False
        return 'clicked'
    monkeypatch.setattr(interaction, 'click_checkbox', click)
    if entry == 'article':
        assert c.d.waits.verification.wait_for_challenge(c.page, c.result)
    else:
        assert c.d.waits.verification.resolve_suspect_block(c.page, c.result, {
            'suspect_block': '403 https://journal.example/pdf', 'bytes': None, 'block_reason': None})
    assert len(tries) == 5
    inputs = [e for e in c.result.events if e['state'] == 'challenge_interaction']
    assert len(inputs) == 1 and 'attempt 1/2' in inputs[0]['detail']
    c.attention.assert_not_called()


@pytest.mark.parametrize('entry', ['article', 'pdf'])
def test_visible_unavailable_widget_gets_half_the_budget_for_handoff(wait_case, monkeypatch, entry):
    c = wait_case
    monkeypatch.setattr(interaction, 'click_checkbox', Mock(return_value='unavailable'))
    notices = []
    c.attention.side_effect = lambda *args, **kwargs: notices.append((c.clock[0], kwargs['deadline']))
    if entry == 'article':
        assert not c.d.waits.verification.wait_for_challenge(c.page, c.result)
    else:
        assert not c.d.waits.verification.resolve_suspect_block(c.page, c.result, {
            'suspect_block': '403 https://journal.example/pdf', 'bytes': None, 'block_reason': None})
    assert notices == [(1030, 1060)]
    assert c.clock[0] == 1060
    assert not any(e['state'] == 'challenge_interaction' for e in c.result.events)


def test_clearing_a_login_prompt_restores_the_machine_stage(tmp_path, monkeypatch):
    monkeypatch.setenv('SCHOOL_DATA_DIR', str(tmp_path))
    progress_reporter.start_task('fixture', total=1)
    d = PublisherBatchDownloader({})
    result = DownloadResult(doi='10.1234/fixture', status='failed')
    d.waits.user_requests.set_login_attention(result, 'Please sign in', 1234)
    assert progress_reporter.read_state()['stage'] == 'waiting_login'
    d.waits.user_requests.set_login_attention(result, '')
    assert not progress_reporter.read_state()['attention']
    assert progress_reporter.read_state()['stage'] == 'checking_access'


def test_humanized_motion_is_not_performed_twice_in_one_click_budget(monkeypatch):
    from patchright.sync_api import TimeoutError
    now = [0.0]
    monkeypatch.setattr(interaction, 'time', SimpleNamespace(monotonic=lambda: now[0]))
    page, _, element, _ = widget(count=0)
    def motion(**kwargs):
        if kwargs['timeout'] < 1500:
            now[0] += kwargs['timeout'] / 1000
            raise TimeoutError('native movement exceeded remaining action budget')
        now[0] += 1.5
    element.hover.side_effect = element.click.side_effect = motion
    assert interaction.click_checkbox(page, timeout_ms=2500, checkpoint=lambda: None) == 'clicked'
    assert now[0] == 1.5


def test_login_reminder_rechecks_the_page_after_automatic_redirect(tmp_path, monkeypatch):
    monkeypatch.setenv('SCHOOL_DATA_DIR', str(tmp_path))
    progress_reporter.start_task('fixture', total=1)
    clock = [0.0]
    fake_time, fake_sleep = this_thread_only(lambda: clock[0], lambda seconds: clock.__setitem__(0, clock[0] + seconds))
    monkeypatch.setattr(batch_login.time, 'time', fake_time)
    monkeypatch.setattr(batch_login.time, 'sleep', fake_sleep)
    monkeypatch.setattr(batch_login, 'settle', lambda *args: None)
    monkeypatch.setattr(login_school_sign_in, 'settle', lambda *args: None)
    d = PublisherBatchDownloader({}, login_timeout_sec=5)
    d.webpage.kinds.users_login_step = lambda page: clock[0] < 1  # auto-submit while settling
    page = Mock(url='https://relay.fixture.test/sso', frames=[])
    for name in ('may_offer_entry', 'login_block_reason'):
        setattr(d.login.endings, name, Mock(return_value=False))
    for name in ('click_sso_entry', 'click_openathens_entry', 'follow_federated_login_option'):
        setattr(d.login.entry_finder, name, Mock(return_value=False))
    d.login.choose_school.select_institution = Mock(return_value=False)
    d.login.school_search.click_optional_continue = Mock(return_value=False)
    d.waits.navigation.return_to_record_article_if_needed = Mock(return_value=False)
    d.waits.deadlines.stuck_on_school_site = Mock(return_value=False)
    d.waits.user_requests.check_user_decision = Mock(return_value=False)
    d.webpage.access.institution_pdf_entitlement_missing = Mock(return_value=False)
    for name in ('is_human_login_page', 'is_challenge_page', 'idp_confirmation'):
        setattr(d.webpage.kinds, name, Mock(return_value=False))
    d.webpage.controls.dismiss_cookie_banners = Mock(return_value=False)
    for name in ('is_idp_host', 'is_auth_page', 'on_publisher_host'):
        setattr(d.article.places, name, Mock(return_value=False))
    d.waits.deadlines.page_wait_over = lambda page, since: (False, since)
    d.webpage.access.article_access_available = lambda page: True
    result = DownloadResult(doi='10.1234/fixture', status='failed')
    with patch.object(progress_reporter, 'set_attention') as attention:
        assert d.login._complete_login_steps(page, result)
    attention.assert_not_called()
