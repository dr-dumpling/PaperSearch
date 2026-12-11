"""The public verification boundary must work without the private package."""
from types import SimpleNamespace
from unittest.mock import Mock
import time

import pytest

from paper_search_school.schools import school_login
from paper_search_school.browser.challenge import pro, continuation
from paper_search_school.browser.challenge.services import solver


@pytest.mark.parametrize('module', [None, SimpleNamespace(),
    SimpleNamespace(verification_api=SimpleNamespace(API=99, read_code=Mock(), HANDLERS={}))])
def test_missing_or_incompatible_pro_is_unavailable(monkeypatch, module):
    monkeypatch.setattr(school_login, 'module', lambda: module)
    assert pro.verification() is None


def test_valid_version_uses_the_loaded_private_package(monkeypatch):
    extension = SimpleNamespace(API=1, read_code=Mock(), HANDLERS={})
    monkeypatch.setattr(school_login, 'module', lambda: SimpleNamespace(verification_api=extension))
    assert pro.verification() is extension


def test_failed_loading_does_not_leak_error_details(monkeypatch, caplog):
    def broken():
        raise RuntimeError('private-error-payload')
    monkeypatch.setattr(school_login, 'module', broken)
    assert pro.verification() is None
    assert 'RuntimeError' in caplog.text
    assert 'private-error-payload' not in caplog.text


@pytest.mark.parametrize('fails', [False, True, 'invalid'])
def test_override_or_fallback_uses_same_limits(monkeypatch, fails):
    from paper_search_school.browser.challenge.handlers import aws_waf
    handler = Mock(side_effect=RuntimeError('private-payload')) if fails else Mock(return_value=True)
    if fails == 'invalid':
        handler = Mock(return_value='not-a-boolean')
    monkeypatch.setattr(pro, 'verification', lambda: SimpleNamespace(HANDLERS={'awswaf': handler}))
    fallback = Mock(return_value=True)
    monkeypatch.setattr(aws_waf, 'solve', fallback)
    limits = continuation.Limits(time.monotonic() + 30, solver.Budget(2))
    assert continuation.resume(Mock(), {'captcha_service': 'yescaptcha', 'captcha_key': 'fixture'},
                               kind='awswaf', limits=limits, observation=Mock())
    assert handler.call_args.kwargs['limits'] is limits
    assert fallback.call_count == int(bool(fails))


def test_override_cannot_swallow_cancellation(monkeypatch):
    class Cancelled(Exception):
        pass
    checkpoint = Mock(side_effect=[None, Cancelled()])
    handler = Mock(side_effect=RuntimeError())
    monkeypatch.setattr(pro, 'verification', lambda: SimpleNamespace(HANDLERS={'awswaf': handler}))
    with pytest.raises(Cancelled):
        continuation.resume(Mock(), {'captcha_service': 'yescaptcha', 'captcha_key': 'fixture'},
                            kind='awswaf', limits=continuation.Limits(time.monotonic()+30, solver.Budget(2), checkpoint),
                            observation=Mock())
