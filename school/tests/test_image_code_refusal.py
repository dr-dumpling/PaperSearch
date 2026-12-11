"""The page after a picture code's answer: the site's no told from its letting the reader on (no browser)."""
import pytest

from paper_search_school.browser.challenge.handlers import text_captcha

CODE = 'https://academic.example/crawlprevention/governor?content=%2fx%2farticle%2f9001858'


def state(status=200, title='', text='', article=False):
    return {'status': status, 'title': title, 'text': text, 'length': len(text), 'ready': 'complete', 'article': article}


def test_oxford_academics_401_is_a_refusal():
    # Windows wintest45, 2026-12-11: the answer 71103 for 7103, at the code page's own address.
    shown = text_captcha.refusal(state(401, '401 - Unauthorized: Access is denied due to invalid credentials.',
                                       'Server Error\n401 - Unauthorized: Access is denied due to invalid credentials.\n'
                                       'You do not have permission to view this directory or page using the credentials '
                                       'that you supplied.'), CODE)
    assert shown == 'HTTP 401 | 401 - Unauthorized: Access is denied due to invalid credentials.'


@pytest.mark.parametrize('page', [
    state(200, 'Error', 'The code you entered is incorrect. Please try again.'),
    state(0, '', '验证码错误，请返回重试'),
    state(403, 'Forbidden', ''),
])
def test_an_error_status_or_its_words_on_a_short_page_are_a_refusal(page):
    assert text_captcha.refusal(page, CODE)


@pytest.mark.parametrize('page', [
    state(200, 'Combined versus staged resection | BJS | Oxford Academic', '', article=True),
    state(403, 'Article title', 'Access denied: buy this article', article=True),  # an article, whatever it says
    state(403, 'Just a moment...', 'Checking your browser'),  # Cloudflare's own check after the answer
    state(403, 'Attention Required! | Cloudflare', 'Sorry, you have been blocked'),
    state(429, 'Too Many Requests', 'Please slow down'),  # a limit, the outer check's
    state(200, 'Search results', 'incorrect ' * 100),  # a long page that only says the word
    state(200, 'Home', 'Welcome'),
])
def test_an_article_another_check_a_limit_or_a_long_page_is_no_refusal(page):
    assert text_captcha.refusal(page, CODE) == ''


def test_the_code_page_opened_again_drops_only_a_checks_one_time_tokens():
    assert text_captcha.code_page(CODE) == CODE
    assert text_captcha.code_page(CODE + '&__cf_chl_tk=abc') == (
        'https://academic.example/crawlprevention/governor?content=%2Fx%2Farticle%2F9001858')


@pytest.mark.parametrize('read, field, fits', [
    ('7103', {'digits': True, 'longest': 4, 'shortest': 0}, True),
    ('71103', {'digits': True, 'longest': 4, 'shortest': 0}, False),
    ('710', {'digits': False, 'longest': 4, 'shortest': 4}, False),
    ('7l03', {'digits': True, 'longest': 0, 'shortest': 0}, False),
    ('aB52', {'digits': False, 'longest': 0, 'shortest': 0}, True),
])
def test_what_the_field_takes(read, field, fits):
    assert text_captcha.fits(read, field) is fits
