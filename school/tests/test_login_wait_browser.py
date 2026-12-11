"""Trusted interaction detection on local login documents; no system input."""
import os

import pytest

from paper_search_school.engine.waits.login_deadline import LoginWait
from paper_search_school.engine.batch import PublisherBatchDownloader
from paper_search_school.publishers.profiles import get_publisher_profile
from tests.support.components import set_settings


pytestmark = pytest.mark.skipif(os.environ.get("SCHOOL_LOCAL_BROWSER_TEST") != "1",
                                reason="local Chrome fixture opt-in")
FORM = ('<form onsubmit="event.preventDefault()"><label>Fixture account<input name="account"></label>'
        '<button>Sign in</button></form>')


@pytest.mark.parametrize('site,url', [
    ('lww', 'https://login.wolterskluwer.com/login'),
    ('elsevier', 'https://www.sciencedirect.com/user/login'),
    ('elsevier', 'https://accounts.fixture.test/login'),
])
def test_publisher_password_with_institution_route_is_not_a_school_login(site, url):
    from patchright.sync_api import sync_playwright
    with sync_playwright() as driver:
        browser = driver.chromium.launch(channel='chrome', headless=True)
        context = browser.new_context(service_workers='block')
        page = context.new_page()
        page.route('**/*', lambda route: route.fulfill(content_type='text/html', body=(
            '<title>Publisher account</title><input type="password">'
            '<a id="athensLoginUrl" href="/institution">OpenAthens | Institutional</a>')))
        try:
            page.goto(url)
            d = PublisherBatchDownloader({'publisher_institution_federation': 'carsi'},
                                         profile=get_publisher_profile(site))
            set_settings(d, institution_query='Fixture University')
            assert not d.webpage.kinds._school_password_box(page, page.url)
            assert not d.webpage.kinds.users_login_step(page)
            assert d.webpage.kinds.login_wait_page(page) != 'school_login'
            # A credential page on the school's IdP still requests the user,
            # even if it offers the same alternative institution link.
            page.goto('https://idp.fixture.edu/login')
            assert d.webpage.kinds._school_password_box(page, page.url)
            assert d.webpage.kinds.users_login_step(page)
            # An unknown external credential form without an institutional
            # route is left to the user; this change cannot click through it.
            page.goto('https://school-account.fixture.test/login')
            page.locator('a').evaluate('el => el.remove()')
            assert d.webpage.kinds.users_login_step(page)
            # Typing in a publisher account form is explicit user involvement.
            page.goto(url)
            page.locator('input').fill('local fixture only')
            assert d.webpage.kinds.users_login_step(page)
            # With no institution option, the publisher's own account form is its
            # personal sign-in, not the school's step (2026-11-18): the login ends
            # there (LoginEndings.ended_on_personal_sign_in). Elsewhere it is left to the user.
            page.goto(url)
            page.locator('a').evaluate('el => el.remove()')
            assert d.webpage.kinds.users_login_step(page) is (not d.article.places.on_publisher_host(url))
        finally:
            context.close()
            browser.close()


def test_a_cross_site_frame_that_never_answers_does_not_hold_the_wait():
    """A frame on another site busy for good (an Atypon site's chooser, its teaser frame, Windows 0.9.2-wintest35): the
    wait reads the other frames within LoginWait.FRAME_READ_SEC and counts the user's input there."""
    import time

    from patchright.sync_api import sync_playwright
    from paper_search_school.browser import watchdog

    watchdog.install()
    clock = [1000.0]

    def serve(route):
        if "teaser" in route.request.url:
            route.fulfill(content_type="text/html", body="<p>Teaser</p><script>setTimeout(() => { for (;;) {} }, 100)</script>")
        else:
            route.fulfill(content_type="text/html", body=FORM + '<iframe src="https://teaser.other-site.test/teaser.html"></iframe>')

    with sync_playwright() as driver:
        browser = driver.chromium.launch(channel="chrome", headless=True, args=[
            "--disable-background-networking", "--no-proxy-server", "--host-resolver-rules=MAP * ~NOTFOUND"])
        context = browser.new_context(service_workers="block")
        context.route("**/*", serve)
        page = context.new_page()
        try:
            page.goto("https://login.fixture.test/main")
            page.wait_for_timeout(500)  # the teaser's script is looping
            assert len(page.frames) == 2
            started = time.monotonic()
            wait = LoginWait(1180, lambda: clock[0])
            wait.observe(page, True)
            page.get_by_label("Fixture account").fill("user fixture")
            clock[0] += 10
            wait.observe(page, True)
            assert wait.paused
            assert time.monotonic() - started < LoginWait.FRAME_READ_SEC + 10  # the silent frame was asked once
            wait.close()
        finally:
            context.close()
            browser.close()


@pytest.mark.parametrize("target", ["main", "iframe", "popup"])
def test_trusted_login_input_pauses_but_script_updates_and_focus_do_not(target):
    from patchright.sync_api import sync_playwright

    clock = [1000.0]
    with sync_playwright() as driver:
        browser = driver.chromium.launch(channel="chrome", headless=True, args=[
            "--disable-background-networking", "--no-proxy-server", "--host-resolver-rules=MAP * ~NOTFOUND"])
        context = browser.new_context(service_workers="block")
        context.route("**/*", lambda route: route.fulfill(content_type="text/html", body=FORM))
        page = context.new_page()
        try:
            page.goto("https://login.fixture.test/main")
            if target == "iframe":
                page.set_content('<iframe src="https://frame.fixture.test/login"></iframe>')
                frame = page.frame(url="https://frame.fixture.test/login")
                if frame is None:
                    page.wait_for_event("framenavigated")
                    frame = page.frame(url="https://frame.fixture.test/login")
            elif target == "popup":
                with page.expect_popup() as opened:
                    page.evaluate("window.open('https://login.fixture.test/popup')")
                page = opened.value
                page.wait_for_load_state()
                frame = page.main_frame
            else:
                frame = page.main_frame
            wait = LoginWait(1180, lambda: clock[0])
            wait.observe(page, True)
            field = frame.get_by_label("Fixture account")
            field.focus()
            field.evaluate("el => {el.value='script fixture';el.dispatchEvent(new InputEvent('input',{bubbles:true}));}")
            field.evaluate("""el => {
                el.dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'insertText'}));
                el.dispatchEvent(new KeyboardEvent('keydown',{bubbles:true,code:'ArrowRight'}));
                el.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,pointerType:'mouse'}));
                el.dispatchEvent(new Event('change',{bubbles:true}));
            }""")
            field.evaluate("el => el.form.requestSubmit()")
            wait.observe(page, True)
            assert not wait.paused
            clock[0] += 10
            field.fill("user fixture")  # trusted events in this test page only
            wait.observe(page, True)
            assert wait.paused
            clock[0] += 400
            assert wait.deadline - clock[0] == 170
            page.goto("https://login.fixture.test/second-factor")
            wait.observe(page, True)
            assert wait.paused  # another authentication step keeps takeover
            wait.observe(page, False)
            assert not wait.paused
            assert page.evaluate("!window[Symbol.for('paper-search:login-activity')]")
            wait.close()
            for action in ("click", "keyboard"):
                wait = LoginWait(clock[0] + 180, lambda: clock[0])
                wait.observe(page, True)
                field = page.get_by_label("Fixture account")
                if action == "click":
                    field.click()
                else:
                    field.press("ArrowRight")
                wait.observe(page, True)
                assert wait.paused, action
                wait.close()
        finally:
            context.close()
            browser.close()


def test_idp_redirect_and_unknown_relay_are_not_human_steps_but_real_controls_are():
    from patchright.sync_api import sync_playwright
    with sync_playwright() as driver:
        browser = driver.chromium.launch(channel='chrome', headless=True)
        context = browser.new_context(service_workers='block')
        page = context.new_page()
        page.route('**/*', lambda route: route.fulfill(content_type='text/html', body='<title>Authentication redirect</title><form><input type="hidden" name="SAMLResponse"></form>'))
        d = PublisherBatchDownloader({'publisher_institution_federation': 'carsi'},
                                     profile=get_publisher_profile('elsevier'), institution_query='Fixture University')
        try:
            for url in ('https://idp.fixture.edu/idp/profile/SAML2/POST/SSO', 'https://relay.fixture.test/sso'):
                page.goto(url)
                assert not d.webpage.kinds.users_login_step(page)
                assert not d.webpage.kinds.is_human_login_page(page)
            page.goto('https://idp.fixture.edu/login')
            for markup in ('<input type="password">', '<input autocomplete="one-time-code">',
                           '<input name="username">', '<canvas id="qrcode" width="100" height="100"></canvas>',
                           '<input name="_shib_idp_consentOptions" type="radio"><button>Accept</button>'):
                page.locator('body').evaluate('(el,html)=>el.innerHTML=html', markup)
                assert d.webpage.kinds.users_login_step(page), markup
                assert d.webpage.kinds.is_human_login_page(page), markup
            page.locator('body').evaluate('el=>el.innerHTML="Returning to the publisher"')
            assert not d.webpage.kinds.users_login_step(page)
        finally:
            context.close()
            browser.close()


def test_a_username_first_page_is_the_schools_login_and_a_portal_search_box_is_not():
    # The school's site stays the user's while it asks for a username before any
    # password (a school's Okta page was ended as a portal, 2026-11-12).
    from patchright.sync_api import sync_playwright
    with sync_playwright() as driver:
        browser = driver.chromium.launch(channel="chrome", headless=True)
        context = browser.new_context(service_workers="block")
        page = context.new_page()
        try:
            d = PublisherBatchDownloader({"publisher_institution_federation": "carsi"})
            state = lambda: page.evaluate(d.waits.deadlines._SCHOOL_PAGE_STATE_JS)
            page.set_content('<form><label>Username<input type="text" name="identifier"></label>'
                             '<input type="submit" value="Next"></form>')
            assert state()["login"] is True
            page.set_content('<form><input type="email" name="loginfmt"></form>')
            assert state()["login"] is True
            page.set_content('<h1>Fixture University portal</h1><form><input type="text" name="q" placeholder="Search">'
                             '</form><a href="/logout">Log out</a>')
            assert state()["login"] is False
            page.set_content('<input type="text" name="username" style="display:none"><p>Welcome back</p>')
            assert state()["login"] is False
            # Choosing how to sign in (SimpleSAMLphp): one box per way, its button hidden.
            page.set_content('<form><div class="auth-box"><h2>Fixture account</h2>'
                             '<input type="submit" name="sourceChoice[fixture]" style="display:none"></div>'
                             '<div class="auth-box"><h2>National ID</h2>'
                             '<input type="submit" name="sourceChoice[national]" style="display:none"></div></form>')
            assert state()["login"] is True
            assert d.webpage.kinds._idp_controls(page) is True
        finally:
            context.close()
            browser.close()


def test_a_portal_that_only_mentions_scanning_or_a_code_is_no_login_page():
    # A school's portal home after its login, whose notice spoke of signing in by scanning
    # a code or with a code, was waited on as its login page for the whole login time
    # (2026-11-18). A QR login shows its code, a code login the box for it.
    from patchright.sync_api import sync_playwright
    with sync_playwright() as driver:
        browser = driver.chromium.launch(channel="chrome", headless=True)
        context = browser.new_context(service_workers="block")
        page = context.new_page()
        try:
            d = PublisherBatchDownloader({"publisher_institution_federation": "carsi"})
            state = lambda: page.evaluate(d.waits.deadlines._SCHOOL_PAGE_STATE_JS)
            page.set_content('<h1>Fixture University self-service</h1>'
                             '<p>Notice: accounts can now sign in by 扫码 in the campus app, or with a 验证码 sent by text.</p>'
                             '<img alt="logo" style="width:40px;height:40px"><input type="text" placeholder="Search">')
            assert state()["login"] is False
            page.set_content('<p>微信扫码登录</p><canvas width="180" height="180"></canvas>')
            assert state()["login"] is True
            page.set_content('<p>Scan the QR code to sign in</p><iframe style="width:300px;height:400px"></iframe>')
            assert state()["login"] is True
            page.set_content('<p>请输入短信验证码</p><input type="text" name="smsCode">')
            assert state()["login"] is True
            page.set_content('<p>Enter the verification code</p><input type="text" placeholder="Search">')
            assert state()["login"] is False
        finally:
            context.close()
            browser.close()


def test_the_schools_login_form_in_a_frame_of_its_page_is_the_users_step():
    # The page's own form hidden, the one shown in a frame of the school's host (2026-11-13).
    from patchright.sync_api import sync_playwright
    page_html = ('<title>Fixture Passport</title><form style="display:none"><input type="password" name="p"></form>'
                 '<iframe src="https://idp.fixture.edu/oauth2/authorize" style="width:600px;height:300px"></iframe>')
    frame_html = '<form><input type="text" name="u"><input type="password" name="p"><button>Sign in</button></form>'
    with sync_playwright() as driver:
        browser = driver.chromium.launch(channel="chrome", headless=True)
        context = browser.new_context(service_workers="block")
        context.route("**/*", lambda route: route.fulfill(content_type="text/html", body=(
            frame_html if "oauth2" in route.request.url else page_html)))
        page = context.new_page()
        try:
            page.goto("https://idp.fixture.edu/idp/profile/SAML2/Redirect/SSO?execution=e1s1")
            page.frame(url="https://idp.fixture.edu/oauth2/authorize").wait_for_load_state()
            d = PublisherBatchDownloader({"publisher_institution_federation": "carsi",
                                          "idp_entity_id": "https://idp.fixture.edu/idp/shibboleth"},
                                         profile=get_publisher_profile("elsevier"))
            assert d.webpage.kinds._school_password_box(page, page.url)
            assert d.webpage.kinds.login_wait_page(page) == "school_login"
            # A publisher's page with such a frame stays as it was: only the school's side looks inside.
            page.goto("https://www.sciencedirect.com/science/article/pii/S0000")
            page.frame(url="https://idp.fixture.edu/oauth2/authorize").wait_for_load_state()
            assert not d.webpage.kinds._school_password_box(page, page.url)
        finally:
            context.close()
            browser.close()
