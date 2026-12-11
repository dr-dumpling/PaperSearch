"""Replay standalone image-code forms on unrelated hosts, without paid requests."""
import os
import time
from unittest.mock import Mock

import pytest
from paper_search_school.browser.challenge.handlers import text_captcha as image_code
from paper_search_school.browser.driver import main_world
from paper_search_school.browser.challenge import continuation
from paper_search_school.browser.challenge import pro
from paper_search_school.browser.challenge.services import solver

pytestmark = pytest.mark.skipif(os.environ.get('SCHOOL_LOCAL_BROWSER_TEST')!='1', reason='local Chrome opt-in')
CONFIG={'captcha_service':'yescaptcha','captcha_key':'fixture'}


@pytest.fixture(autouse=True)
def public_only(monkeypatch):
    monkeypatch.setattr(pro, 'verification', lambda: None)


@pytest.fixture(scope='module')
def browser():
    from patchright.sync_api import sync_playwright
    with sync_playwright() as p:
        browser=p.chromium.launch(channel='chrome',headless=True,args=['--disable-background-networking','--no-proxy-server'])
        yield browser
        browser.close()


@pytest.fixture
def page(browser):
    context=browser.new_context(device_scale_factor=2)
    yield context.new_page()
    context.close()


def form(picture):
    return '''<title>Captcha</title><p>Enter the letters and numbers below</p>
    <form>'''+picture+'''<br><input type=text id=answer><button type=submit>Continue</button></form>
    <script>document.querySelector('form').onsubmit=e=>{e.preventDefault();
    if(document.querySelector('input').value==='aB52'){
      document.title='Article';document.body.innerHTML='<article>Full text</article>';
    }}</script>'''


@pytest.mark.parametrize('picture',[
    '<span class=puzzle style="font-size:48px">encoded text</span>',
    '<canvas width=100 height=40></canvas>',
    '<img style="width:100px;height:40px" src="data:image/svg+xml,%3Csvg xmlns=\'http://www.w3.org/2000/svg\' width=\'100\' height=\'40\'/%3E">',
])
def test_character_answer_is_filled_into_its_form_and_submitted(page,monkeypatch,picture):
    page.set_content(form(picture))
    ask=Mock(return_value='aB52');monkeypatch.setattr(solver,'solve_image',ask)
    assert image_code.find(page)
    assert continuation.resume(page,CONFIG,kind='image_code',limits=continuation.Limits(time.monotonic()+10,solver.Budget(3)),observation=Mock())
    assert page.title()=='Article'
    assert ask.call_args.args[0].startswith(b'\x89PNG')
    ask.assert_called_once()


@pytest.mark.parametrize('answer', ['7*7=', ' 1234 ', '=0357', 'x' * 65])
def test_public_reader_keeps_080_text_rules(page, monkeypatch, answer):
    import struct
    page.set_content(form('<canvas width=100 height=30></canvas>'))
    ask = Mock(return_value=answer)
    monkeypatch.setattr(solver, 'solve_image', ask)
    assert not continuation.resume(page, CONFIG, kind='image_code',
        limits=continuation.Limits(time.monotonic()+10, solver.Budget(3)), observation=Mock())
    ask.assert_called_once()
    assert struct.unpack('>II', ask.call_args.args[0][16:24]) == (100, 30)
    assert page.locator('#answer').input_value() == ''


def test_pro_reader_exception_uses_public_reader(page, monkeypatch):
    from types import SimpleNamespace
    extension = SimpleNamespace(HANDLERS={}, read_code=Mock(side_effect=RuntimeError('private-payload')))
    monkeypatch.setattr(pro, 'verification', lambda: extension)
    page.set_content(form('<canvas width=100 height=30></canvas>'))
    ask = Mock(return_value='aB52')
    monkeypatch.setattr(solver, 'solve_image', ask)
    assert continuation.resume(page, CONFIG, kind='image_code',
        limits=continuation.Limits(time.monotonic()+10, solver.Budget(3)), observation=Mock())
    assert page.title() == 'Article'
    ask.assert_called_once()


@pytest.mark.parametrize('extra',[
    '<input type=password>', '<input type=email>', '<input type=text>',
    '<meta name=citation_doi content="10.1000/example">',
])
def test_login_and_ambiguous_forms_are_not_sent_to_a_service(page,extra):
    page.set_content(form('<canvas width=100 height=40></canvas>')+extra)
    assert image_code.find(page) is None


def test_failed_answer_stops_at_the_shared_budget(page,monkeypatch):
    page.set_content(form('<canvas width=100 height=40></canvas>'))
    ask=Mock(return_value='wrong');monkeypatch.setattr(solver,'solve_image',ask)
    notes=[]
    assert not continuation.resume(page,CONFIG,kind='image_code',limits=continuation.Limits(time.monotonic()+10,solver.Budget(1)),observation=notes.append)
    assert page.title()=='Captcha'
    assert 'service budget exhausted' in notes
    assert ask.call_count==1


def submission_page(control, *, wrapper='form', extra=''):
    return '''<title>Captcha</title><p>Enter the letters and numbers below</p>
    <'''+wrapper+''' id=challenge><canvas width=100 height=40></canvas><br>
    <input type=text id=answer>'''+control+'</'+wrapper+'>'+extra+'''
    <script>
    window.clicked=[];
    document.addEventListener('submit',e=>e.preventDefault());
    document.addEventListener('click',e=>{
      const button=e.target.closest('#send, #other');
      if(!button)return;
      window.clicked.push(button.id);
      if(button.id==='send' && document.querySelector('#answer').value==='aB52'){
        document.title='Article';document.body.innerHTML='<article>Full text</article>';
      }
    });
    </script>'''


@pytest.mark.parametrize('control',[
    '<button id=send>Confirm</button>',
    '<button id=send type=button>Verify</button>',
    '<input id=send type=button value="Validate code">',
    '<div id=send role=button tabindex=0>Continue</div>',
    '<a id=send href="#" onclick="return false">Submit</a>',
    '<a id=send href="#">Verify</a>',
    '<span id=send tabindex=0>Confirm</span>',
    '<input id=send type=image alt="送信" width=40 height=20>',
    '<button id=send type=button aria-label="确认">✓</button>',
    '<span id=caption>Vérifier</span><button id=send type=button aria-labelledby=caption>✓</button>',
    '<button id=send type=button><span>Verify CAPTCHA →</span></button>',
])
def test_native_and_named_controls_really_submit_the_answer(page,monkeypatch,control):
    page.set_content(submission_page(control))
    ask=Mock(return_value='aB52');monkeypatch.setattr(solver,'solve_image',ask)
    assert continuation.resume(page,CONFIG,kind='image_code',
                               limits=continuation.Limits(time.monotonic()+10,solver.Budget(1)),
                               observation=Mock())
    assert page.title()=='Article'
    assert page.evaluate('window.clicked', **main_world(page))==['send']
    ask.assert_called_once()


@pytest.mark.parametrize('name',[
    'submit','VERIFY','Check answer','Confirm the code','Proceed','Next',
    '提交','验证','驗證','確認','继续','繼續','下一步','送信','検証','認証','続行',
    '확인','제출','계속','Valider','Continuer','Envoyer',
])
def test_common_labels_select_the_control(page,name):
    page.set_content(submission_page(f'<button id=send type=button>{name}</button>'))
    assert image_code.find(page)['submit']=='#send'


def test_only_controls_associated_with_the_answer_form_are_candidates(page):
    page.set_content(submission_page('<button id=send>Verify</button>',
                                    extra='<form id=unrelated><button id=other>Verify</button></form>'))
    assert image_code.find(page)['submit']=='#send'
    page.locator('#send').evaluate('el=>el.setAttribute("form","unrelated")')
    assert image_code.find(page) is None


def test_external_native_submit_uses_its_form_attribute(page):
    page.set_content(submission_page('',extra='<button id=send form=challenge>继续</button>'))
    assert image_code.find(page)['submit']=='#send'


def test_formless_widget_uses_its_shared_container(page,monkeypatch):
    page.set_content(submission_page('<div id=send role=button>Verify</div>',wrapper='section',
                                    extra='<button id=other type=button>Verify</button>'))
    monkeypatch.setattr(solver,'solve_image',Mock(return_value='aB52'))
    assert continuation.resume(page,CONFIG,kind='image_code',
                               limits=continuation.Limits(time.monotonic()+10,solver.Budget(1)),
                               observation=Mock())
    assert page.evaluate('window.clicked', **main_world(page))==['send']


@pytest.mark.parametrize('controls',[
    '<button id=send>Submit</button><button id=other type=button>Verify</button>',
    '<button id=send>Submit</button><button id=other disabled>Verify</button>',
    '<button id=other type=reset>Verify</button>',
    '<button id=other type=button>Refresh</button>',
    '<button id=other type=button>Cancel</button>',
    '<button id=other type=button>Verify account and pay</button>',
    '<a id=other href="/help">Verify</a>',
    '<div id=other>Verify</div>',
    '<input id=other type=checkbox tabindex=0 value=Verify>',
    '<div id=other contenteditable=true tabindex=0>Verify</div>',
])
def test_ambiguous_or_unrelated_controls_never_request_an_answer(page,monkeypatch,controls):
    page.set_content(submission_page(controls))
    ask=Mock();monkeypatch.setattr(solver,'solve_image',ask)
    assert not continuation.resume(page,CONFIG,kind='image_code',
                                   limits=continuation.Limits(time.monotonic()+5,solver.Budget(1)),
                                   observation=Mock())
    ask.assert_not_called()
    assert page.evaluate('window.clicked', **main_world(page))==[]


def test_filling_answer_enables_the_button_before_click(page,monkeypatch):
    page.set_content(submission_page('<button id=send disabled>Verify</button>')+'''
    <script>document.querySelector('#answer').oninput=()=>{
      setTimeout(()=>document.querySelector('#send').disabled=false,150);
    };</script>''')
    monkeypatch.setattr(solver,'solve_image',Mock(return_value='aB52'))
    assert continuation.resume(page,CONFIG,kind='image_code',
                               limits=continuation.Limits(time.monotonic()+10,solver.Budget(1)),
                               observation=Mock())
    assert page.evaluate('window.clicked', **main_world(page))==['send']


def test_new_ambiguity_after_filling_does_not_click(page,monkeypatch):
    page.set_content(submission_page('<button id=send>Submit</button>')+'''
    <script>document.querySelector('#answer').oninput=()=>{
      document.querySelector('#challenge').insertAdjacentHTML('beforeend',
        '<button id=other type=button>Verify</button>');
    };</script>''')
    monkeypatch.setattr(solver,'solve_image',Mock(return_value='aB52'))
    notes=[]
    assert not continuation.resume(page,CONFIG,kind='image_code',
                                   limits=continuation.Limits(time.monotonic()+10,solver.Budget(1)),
                                   observation=notes.append)
    assert page.evaluate('window.clicked', **main_world(page))==[]
    assert 'image_code: form changed after filling; stop' in notes


def governor(button='<button id=btnSubmit class=button>Take me to my Content</button>', more=''):
    """Oxford Academic's crawlprevention page as Windows saw it (wintest44, 2026-12-10): a 64x25 picture with no
    attributes, the box outside any form, form#captchaForm holding hidden fields and its one button; the page's own
    script copies the answer into the hidden field and sends the form."""
    picture = ('<img style="width:64px;height:25px" src="data:image/svg+xml,%3Csvg xmlns=\'http://www.w3.org/2000/svg\' '
               'width=\'64\' height=\'25\'/%3E">')
    return f'''<title>Validate User</title><div class=container><div>
    <div class=explanation-message>We are sorry, but we are experiencing unusual traffic at this time. Please help us
    confirm that you are not a robot and we will take you to your content.</div>
    {picture}<div class=register-captcha-input><input type=text id=txtCaptchaInputId class=txtCaptchaInput></div>
    <form method=post id=captchaForm><input type=hidden name=content value=/x>
      <input type=hidden name=userCaptchaResponse id=userCaptchaResponse><input type=hidden name=useSimpleCaptcha value=False>
      <div class=btn-wrap>{button}</div></form>{more}</div></div>
    <script>
    const sent = document.getElementById('captchaForm');
    sent.submit = () => {{
      const answer = document.getElementById('userCaptchaResponse');
      if (answer && answer.value === 'aB52') {{ document.title = 'Article'; document.body.innerHTML = '<article>Full text</article>'; }}
    }};
    sent.onsubmit = event => {{ event.preventDefault(); }};
    document.getElementById('btnSubmit').onclick = () => {{
      const box = document.getElementById('txtCaptchaInputId');
      if (box && box.value) {{ document.getElementById('userCaptchaResponse').value = box.value; sent.submit(); }}
    }};
    </script>'''


@pytest.mark.parametrize('button', [
    '<button id=btnSubmit class=button>Take me to my Content</button>',  # as saved: no type, the form's submit
    '<button id=btnSubmit class=button type=button>Take me to my Content</button>',  # a plain button, its form's only one
])
def test_a_box_outside_the_form_that_holds_its_one_button(page, monkeypatch, button):
    # Record 643: find wanted the control among those in no form, the box being in none; the one button was in
    # form#captchaForm, and Oxford's digits never reached the service.
    page.set_content(governor(button))
    controls = image_code.find(page)
    assert controls and controls['submit'] == '#btnSubmit' and controls['field'] == '#txtCaptchaInputId'
    ask = Mock(return_value='aB52'); monkeypatch.setattr(solver, 'solve_image', ask)
    assert continuation.resume(page, CONFIG, kind='image_code',
                               limits=continuation.Limits(time.monotonic()+10, solver.Budget(1)), observation=Mock())
    assert page.title() == 'Article'
    ask.assert_called_once()


@pytest.mark.parametrize('more', [
    '<form id=other><button id=again>Take me to my Content</button></form>',  # two forms, a button each
    '<button id=again type=button>Continue</button>',  # a forward control in no form beside the form's
    '<input type=password>',  # an account's sign-in: never the service's
])
def test_a_box_outside_the_forms_with_more_than_one_way_on_is_none(page, monkeypatch, more):
    page.set_content(governor(more=more))
    assert image_code.find(page) is None


def test_a_form_of_its_own_with_a_refresh_or_two_buttons_is_no_submit(page):
    page.set_content(governor('<button id=btnSubmit type=button>Refresh</button>'))
    assert image_code.find(page) is None
    page.set_content(governor('<button id=btnSubmit type=button>Take me to my Content</button><button type=button>Help</button>'))
    assert image_code.find(page) is None


CODE_PAGE = 'https://journal.test/crawlprevention/governor?content=%2fx%2farticle%2f9001858'
REFUSED = ('<title>401 - Unauthorized: Access is denied due to invalid credentials.</title><h1>Server Error</h1>'
           '<h2>401 - Unauthorized: Access is denied due to invalid credentials.</h2>'
           '<h3>You do not have permission to view this directory or page using the credentials that you supplied.</h3>')


def posting_governor(number):
    """The crawlprevention page as it sends the answer (wintest44's page): the page's script copies the box into the
    hidden field and posts the form to the page's own address; a picture of its own each time it is opened."""
    picture = ("<img style=\"width:64px;height:25px\" src=\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' "
               f"width='64' height='25'%3E%3Ctext x='4' y='20'%3E{number}%3C/text%3E%3C/svg%3E\">")
    return f'''<title>Validate User</title><div class=container><div>
    <div class=explanation-message>We are sorry, but we are experiencing unusual traffic at this time. Please help us
    confirm that you are not a robot and we will take you to your content.</div>
    {picture}<div class=register-captcha-input><input type=text id=txtCaptchaInputId class=txtCaptchaInput></div>
    <form method=post id=captchaForm><input type=hidden name=content value=/x/article/9001858>
      <input type=hidden name=userCaptchaResponse id=userCaptchaResponse>
      <div class=btn-wrap><button id=btnSubmit class=button type=button>Take me to my Content</button></div></form></div></div>
    <script>
    document.getElementById('btnSubmit').onclick = () => {{
      const box = document.getElementById('txtCaptchaInputId');
      if (box.value) {{ document.getElementById('userCaptchaResponse').value = box.value; document.getElementById('captchaForm').submit(); }}
    }};
    </script>'''


def governor_site(page):
    """Oxford Academic as Windows saw it (wintest45, 2026-12-11): a wrong code answered "401 - Unauthorized: Access is
    denied due to invalid credentials." at the code page's own address, no new code; the right one, the article."""
    opened = []

    def respond(route):
        request = route.request
        if request.method == 'POST':
            right = 'userCaptchaResponse=aB52' in (request.post_data or '')
            route.fulfill(status=200 if right else 401, content_type='text/html',
                          body='<title>Article</title><meta name=citation_doi content="10.1000/x"><article>Full text</article>'
                          if right else REFUSED)
            return
        opened.append(request.url)
        route.fulfill(status=200, content_type='text/html', body=posting_governor(len(opened)))
    page.context.route('https://journal.test/**', respond)
    page.goto(CODE_PAGE)
    return opened


def test_an_answer_the_site_refuses_gets_a_new_code_from_the_code_page(page, monkeypatch):
    # wintest45: 7103 read as 71103; the 401 page has no code form, so the answer was taken as sent on.
    opened = governor_site(page)
    ask = Mock(side_effect=['71103', 'aB52']); monkeypatch.setattr(solver, 'solve_image', ask)
    notes = []
    assert continuation.resume(page, CONFIG, kind='image_code',
                               limits=continuation.Limits(time.monotonic()+40, solver.Budget(3)), observation=notes.append)
    assert page.title() == 'Article' and ask.call_count == 2
    assert len(opened) == 2 and opened[0] == opened[1]
    assert ('image_code: answer refused by the site (HTTP 401 | 401 - Unauthorized: Access is denied due to invalid '
            'credentials.); opening the code page again') in notes
    assert notes.count('image_code: submitted; attempt 1/3') == 1 and 'image_code: submitted; attempt 2/3' in notes


def test_three_refused_answers_leave_a_new_code_for_the_user(page, monkeypatch):
    opened = governor_site(page)
    ask = Mock(return_value='0000'); monkeypatch.setattr(solver, 'solve_image', ask)
    notes = []
    assert not continuation.resume(page, CONFIG, kind='image_code',
                                   limits=continuation.Limits(time.monotonic()+60, solver.Budget(5)), observation=notes.append)
    assert ask.call_count == 3 and len(opened) == 4
    assert page.title() == 'Validate User' and page.locator('#txtCaptchaInputId').input_value() == ''
    assert notes[-1] == 'image_code: three attempts exhausted'


def digits_form(attributes):
    return f'''<title>Captcha</title><p>Enter the numbers below</p>
    <form><canvas width=100 height=30></canvas><br><input type=text id=answer {attributes}><button type=submit>Continue</button></form>
    <script>document.querySelector('form').onsubmit=e=>{{e.preventDefault();
    if(document.querySelector('input').value==='7103'){{document.title='Article';document.body.innerHTML='<article>Full text</article>';}}}}</script>'''


def options(ask):
    return [{k: v for k, v in call.kwargs.items() if k not in ('timeout', 'checkpoint')} for call in ask.call_args_list]


@pytest.mark.parametrize('attributes, first, again', [
    ('maxlength=4 inputmode=numeric', '71103', {'numeric': 1, 'max_length': 4}),
    (r'pattern="\d{4}"', '710', {'numeric': 1, 'max_length': 4}),
    ('pattern="[0-9]{4,6}"', '710', {'numeric': 1, 'max_length': 6}),
    ('inputmode=numeric', '7l03', {'numeric': 1}),
    ('minlength=4 maxlength=4', '710', {'max_length': 4}),
])
def test_a_reading_the_field_would_not_take_is_read_again_with_its_limits(page, monkeypatch, attributes, first, again):
    page.set_content(digits_form(attributes))
    ask = Mock(side_effect=[first, '7103']); monkeypatch.setattr(solver, 'solve_image', ask)
    assert continuation.resume(page, CONFIG, kind='image_code',
                               limits=continuation.Limits(time.monotonic()+10, solver.Budget(3)), observation=Mock())
    assert page.title() == 'Article'
    assert options(ask) == [{}, again]


def test_a_reading_that_still_does_not_fit_is_not_typed(page, monkeypatch):
    page.set_content(digits_form('maxlength=4 inputmode=numeric'))
    ask = Mock(return_value='71103'); monkeypatch.setattr(solver, 'solve_image', ask)
    notes = []
    assert not continuation.resume(page, CONFIG, kind='image_code',
                                   limits=continuation.Limits(time.monotonic()+10, solver.Budget(3)), observation=notes.append)
    assert options(ask) == [{}, {'numeric': 1, 'max_length': 4}] and page.locator('#answer').input_value() == ''
    assert 'image_code: service failed or invalid text' in notes


def test_a_field_that_says_nothing_is_read_once_as_before(page, monkeypatch):
    page.set_content(digits_form(''))
    ask = Mock(return_value='7103'); monkeypatch.setattr(solver, 'solve_image', ask)
    assert continuation.resume(page, CONFIG, kind='image_code',
                               limits=continuation.Limits(time.monotonic()+10, solver.Budget(3)), observation=Mock())
    assert page.title() == 'Article' and options(ask) == [{}]
