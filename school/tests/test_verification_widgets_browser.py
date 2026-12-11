"""Verification widgets on local pages in Chrome: which pages count as verification."""
import os
import time
from unittest.mock import Mock

import pytest

from paper_search_school.ui import progress_reporter
from paper_search_school.browser.challenge.local import interaction as challenge_interaction
from paper_search_school.engine.batch import DownloadResult, PublisherBatchDownloader

pytestmark = pytest.mark.skipif(os.environ.get("SCHOOL_LOCAL_BROWSER_TEST") != "1",
                                reason="local Chrome fixture opt-in")

RECAPTCHA = "https://www.google.com/recaptcha/api2/anchor?k=fixture"
BADGE = "https://www.google.com/recaptcha/api2/anchor?k=fixture&size=invisible"
HCAPTCHA = "https://newassets.hcaptcha.com/captcha/v1/fixture/static/hcaptcha.html#frame=checkbox"
DATADOME = "https://geo.captcha-delivery.com/captcha/?initialCid=fixture"
SHORT = "<title>Security check</title><p>One moment, please.</p>"
MUSE_VERIFY = "https://muse.example/verify?url=%2Farticle%2Ffixture"
FRIENDLY_WIDGET = '<div class="frc-captcha"><label><input type="checkbox">I am human</label></div>'
PAGES = {
    "https://journal.example/recaptcha": SHORT + f'<iframe src="{RECAPTCHA}" style="width:304px;height:78px"></iframe>',
    "https://journal.example/hcaptcha": SHORT + f'<iframe src="{HCAPTCHA}" style="width:303px;height:78px"></iframe>',
    "https://journal.example/datadome": SHORT + f'<iframe src="{DATADOME}" style="width:400px;height:500px"></iframe>',
    "https://journal.example/geetest": SHORT + '<div class="geetest_box" style="width:300px;height:200px">slide</div>',
    "https://journal.example/aliyun": SHORT + '<div id="aliyunCaptcha-window-popup" style="width:300px;height:200px">slide</div>',
    "https://journal.example/px": SHORT + '<div id="px-captcha" style="width:300px;height:100px">Press &amp; Hold</div>',
    "https://journal.example/awswaf": SHORT + '<script src="https://fixture.us-east-1.captcha.awswaf.com/fixture/jsapi.js"></script>'
                                     '<div id="captcha-container" style="width:300px;height:200px"></div>',
    "https://journal.example/friendly": SHORT + FRIENDLY_WIDGET,
    MUSE_VERIFY: '<title>Project MUSE -- Verification required</title><h1>Verification required!</h1>'
                 '<p>Please complete this challenge.</p><label><input type="checkbox">I am human</label>'
                 '<p>Friendly Captcha</p>',
    "https://journal.example/verify": '<h1>Verification required!</h1><p>Confirm your email address.</p>',
    "https://journal.example/friendly-article": '<meta name="citation_title" content="A study">' + FRIENDLY_WIDGET,
    "https://journal.example/article": '<title>A study</title><meta name="citation_doi" content="10.1/x">'
                                      f'<p>Abstract</p><iframe src="{RECAPTCHA}" style="width:304px;height:78px"></iframe>',
    "https://journal.example/long": '<title>Sign in</title>' + '<p>' + 'Institutional access options. ' * 120 + '</p>'
                                   f'<iframe src="{RECAPTCHA}" style="width:304px;height:78px"></iframe>',
    "https://journal.example/tencent-dy": "<title>拼图校验-中国知网</title>"
                                          '<div id="tCaptchaDyMainWrap" style="width:340px;height:330px">请依次点击</div>',
    "https://journal.example/aj": "<title>安全验证</title>"
                                  '<div class="verifybox"><div class="verify-img-panel" style="width:310px;height:155px">'
                                  '</div><div class="verify-bar-area" style="height:40px">向右滑动完成验证</div></div>',
    "https://journal.example/parked": SHORT + '<div id="tcaptcha_transform_dy" '
                                              'style="position:absolute;top:-1000000px;width:340px;height:330px"></div>',
    "https://journal.example/still": SHORT + "<button>Continue</button>",
    "https://journal.example/blank": SHORT,
    "https://journal.example/busy": SHORT + '<button>Continue</button><p id="t">0</p>'
                                     "<script>setInterval(() => t.textContent = Date.now(), 200)</script>",
    "https://journal.example/hidden": SHORT + '<div class="geetest_box" style="display:none;width:300px;height:200px"></div>',
    "https://journal.example/badge": SHORT + f'<iframe src="{BADGE}" style="width:256px;height:60px"></iframe>',
    "https://idp.example.edu.cn/idp/login": '<title>统一身份认证</title><input name="user"><input type="password">'
                                           '<div class="geetest_box" style="width:300px;height:200px">slide</div>',
}


@pytest.fixture
def browser_page(tmp_path, monkeypatch):
    from patchright.sync_api import sync_playwright

    monkeypatch.setenv("SCHOOL_DATA_DIR", str(tmp_path / "data"))
    monkeypatch.setenv("SCHOOL_PROGRESS_BAR", "0")
    with sync_playwright() as driver:
        browser = driver.chromium.launch(channel="chrome", headless=True, args=[
            "--disable-background-networking", "--no-proxy-server", "--host-resolver-rules=MAP * ~NOTFOUND"])
        context = browser.new_context(service_workers="block")
        context.route("**/*", lambda route: route.fulfill(content_type="text/html", body=PAGES.get(
            route.request.url, '<input type="checkbox" aria-label="widget">'))
            if route.request.resource_type in ("document", "subdocument") else route.abort())
        page = context.new_page()
        try:
            yield page
        finally:
            browser.close()


@pytest.mark.parametrize("path,name", [
    ("recaptcha", "reCAPTCHA"), ("hcaptcha", "hCaptcha"), ("datadome", "DataDome"), ("geetest", "GeeTest"),
    ("aliyun", "Aliyun"), ("px", "PerimeterX"), ("awswaf", "AWS WAF"),
    ("friendly", "Friendly Captcha"), ("tencent-dy", "Tencent"), ("aj", "AJ-Captcha"),
])
def test_a_page_made_of_a_widget_is_a_verification_left_to_the_user(browser_page, path, name):
    page = browser_page
    page.goto(f"https://journal.example/{path}")
    d = PublisherBatchDownloader({"publisher_institution_federation": "carsi"})
    assert challenge_interaction.verification_widget(page) == name
    assert d.webpage.kinds.is_challenge_page(page)
    assert challenge_interaction.needs_manual_verification(page)
    # Handed to the user at once, with the provider named in the record.
    result = DownloadResult(doi="10.1/fixture", status="failed")
    assert d.waits.verification._automatic_challenge_step(page, result, {}, time.time() + 60) is False
    assert f"manual widget: {name}" in [e.get("detail") for e in result.events]


@pytest.mark.parametrize("url", [
    "https://journal.example/article",   # an article whose form carries a widget
    "https://journal.example/long",      # a widget among other forms of a long page
    "https://journal.example/hidden",    # not shown
    "https://journal.example/parked",    # parked off the page (Tencent's box on CNKI's search page)
    "https://journal.example/verify",    # an ordinary confirmation page
    "https://journal.example/friendly-article",  # a widget on an article page
    "https://journal.example/badge",     # reCAPTCHA v3's badge
    "https://idp.example.edu.cn/idp/login",  # the school's sign-in: its captcha is the user's login
])
def test_widgets_that_are_not_a_verification_page(browser_page, url):
    page = browser_page
    page.goto(url)
    d = PublisherBatchDownloader({"publisher_institution_federation": "carsi"})
    assert not d.webpage.kinds.is_challenge_page(page)


def test_how_long_a_page_has_been_still(browser_page):
    """page_still_for: a page standing as it is, and one whose text changes all the time (still_working)."""
    page = browser_page
    seen = {}
    for path in ("still", "blank", "busy"):
        page.goto(f"https://journal.example/{path}")
        challenge_interaction.page_still_for(page)  # its first look starts the counter of changes
        page.wait_for_timeout(1500)
        seen[path] = challenge_interaction.page_still_for(page)
    assert seen["still"] >= 1.2 and seen["blank"] >= 1.2
    assert seen["busy"] < 0.5
    assert challenge_interaction.still_working(page)
