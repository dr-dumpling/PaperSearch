"""A standalone character challenge: capture only the code, fill one field.

Geometry and form structure, not publisher domains, identify the code. Visible
password/email fields and article metadata exclude login/article pages. No
hidden fields, cookies, DOM text answers or full-page images leave the browser.
Without Pro the 0.8.0 displayed-image, single-reading behavior is preserved; a
reading the field would not take (its digits-only or length attributes) is read
once more with those limits, as Pro's reader does. Pro can provide its own reader
through the optional versioned interface.

An answer the site refuses (an error status or its words where the article or a
new code should be: Oxford Academic's 401, Windows 2026-12-11) is no pass: the
code page is opened again for a new code, three answers in all.
"""
from __future__ import annotations

import re
import time
from typing import Any
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit

from ...driver import Error
from ..detection import has_challenge_text, looks_like_challenge
from ..services import solver
from .. import pro
from ..continuation import Expired
from ..local import submission

_FIND = r'''() => {
 const shown = el => el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';
 const text = (document.body?.innerText || '').trim();
 if (text.length > 2500 || document.querySelector('meta[name="citation_doi"]') ||
     [...document.querySelectorAll('input[type=password],input[type=email]')].some(shown)) return null;
 if (!/captcha|not a robot|letters.{0,20}numbers|验证码/i.test(document.title+' '+text)) return null;
 const fields = [...document.querySelectorAll('input[type=text],input:not([type])')].filter(el=>shown(el)&&!el.disabled);
 if(fields.length!==1) return null;
 const field=fields[0], f=field.getBoundingClientRect();
 const pictures=[...document.querySelectorAll('img,canvas,.puzzle,[class*=captcha-image],[id*=captchaImage]')]
  .filter(shown).map(el=>({el,r:el.getBoundingClientRect()}))
  .filter(({r})=>r.width>=25 && r.width<=600 && r.height>=15 && r.height<=200 &&
      r.bottom<=f.top+5 && f.top-r.bottom<=160 && r.left<f.right && r.right>f.left)
  .sort((a,b)=>(f.top-a.r.bottom)-(f.top-b.r.bottom));
 if(!pictures.length || (pictures.length>1 && Math.abs(pictures[0].r.bottom-pictures[1].r.bottom)<5))return null;
 const picture=pictures[0].el;
 let scope=field.form;
 if(!scope){
   scope=field.parentElement;
   while(scope && !scope.contains(picture))scope=scope.parentElement;
   if(!scope || scope===document.body || scope===document.documentElement)return null;
 }
 const candidates = (''' + submission.CANDIDATES + r''');
 let submits = candidates(field.form, scope);
 if(!field.form){
   // The box in no form, its control in a form of its own in the same container (Oxford Academic's crawlprevention
   // page, 2026-12-10: the box beside form#captchaForm, which holds only its button and hidden fields): each such
   // form's submit controls count with those in no form; a form whose one shown control is a button, that button.
   for(const form of scope.querySelectorAll('form')){
     const own = candidates(form, scope);
     const shownControls = [...form.querySelectorAll('button,input:not([type=hidden]),select,textarea,[role=button]')].filter(shown);
     const lone = shownControls.length===1 && shownControls[0].matches('button:not([type=reset]),input[type=submit],input[type=button],input[type=image],[role=button]')
       && !/^\s*(?:refresh|reload|reset|cancel|back|刷新|换一张|換一張|重置|取消|返回)\s*$/i.test(shownControls[0].innerText || shownControls[0].value || '');
     submits = submits.concat(own.length ? own : lone ? shownControls : []);
   }
 }
 // Disabled controls still count: filling the answer may enable them. Click waits
 // for actionability; multiple possible submits never become a guessed action.
 if(submits.length!==1)return null;
 const selector=el=>el.id ? '#'+CSS.escape(el.id) : (()=>{
   const parts=[];while(el && el!==document.documentElement){
    const tag=el.tagName.toLowerCase();const siblings=[...el.parentElement.children].filter(e=>e.tagName===el.tagName);
    parts.unshift(tag+':nth-of-type('+(siblings.indexOf(el)+1)+')');el=el.parentElement;
   }return 'html > '+parts.join(' > ');
 })();
 return {picture:selector(picture),field:selector(field),submit:selector(submits[0])};
}'''


#: What the field says of its code: digits only (its type, input mode or pattern), at most and at least so many
#: characters (maxlength, minlength, a pattern's count: ``\d{4}`` four exactly).
_FIELD = r'''(selector) => {
 const field = document.querySelector(selector);
 if (!field) return null;
 const pattern = field.getAttribute('pattern') || '';
 const count = /^\^?(?:\\d|\[0-9\]|\\w|\[[^\]]*\]|\.)\{(\d{1,2})(,(\d{1,2})?)?\}\$?$/.exec(pattern);
 const own = n => n > 0 && n < 40 ? n : 0;
 return {digits: ['number', 'tel'].includes((field.getAttribute('type') || '').toLowerCase())
           || /numeric/i.test(field.getAttribute('inputmode') || '') || /^\^?(\\d|\[0-9\])/.test(pattern),
         longest: own(field.maxLength) || (count ? own(+(count[3] || (count[2] ? 0 : count[1]))) : 0),
         shortest: own(field.minLength) || (count ? own(+count[1]) : 0)};
}'''

#: The page after an answer: the document's own status (Navigation Timing), title, the start of its text, whether it
#: still loads, an article's metadata.
_AFTER = r'''() => {
 const entry = performance.getEntriesByType('navigation')[0];
 const text = (document.body?.innerText || '').trim();
 return {status: (entry && entry.responseStatus) || 0, title: document.title || '', text: text.slice(0, 600),
         length: text.length, ready: document.readyState,
         article: !!document.querySelector('meta[name="citation_doi"],meta[name="citation_title"],meta[name="dc.identifier"]')};
}'''

#: A site's no in words, on a short page that is no article and no other check (Oxford Academic, Windows 2026-12-11:
#: "401 - Unauthorized: Access is denied due to invalid credentials." at the code page's own address, no new code).
_NO = re.compile(r"\b40[013]\b|unauthori[sz]ed|access (?:is )?denied|forbidden|invalid (?:credentials|code|captcha|answer|input)"
                 r"|incorrect|wrong (?:code|answer|captcha)|验证码(?:错误|不正确|有误)|驗證碼(?:錯誤|不正確)", re.I)
#: How long the page after an answer is read while it still loads or still holds the answer; how long the code page
#: opened again may take to put up its code (a check of the site's own may come first: Oxford Academic's Cloudflare,
#: 4 to 15 s on Windows).
AFTER_ANSWER_SEC = 10.0
STILL_SENDING_SEC = 3.0
NEW_CODE_SEC = 15.0


def find(page: Any) -> dict | None:
    try:
        value = page.evaluate(_FIND)
        if isinstance(value, dict) and all(isinstance(value.get(k), str) for k in ('picture', 'field', 'submit')):
            return value
    except Error:
        pass  # the outer verification loop rechecks navigation
    return None


def field_limits(page: Any, field: str) -> dict:
    """``_FIELD`` for the field (no limits when it cannot be read)."""
    try:
        found = page.evaluate(_FIELD, field)
    except Error:
        found = None
    found = found if isinstance(found, dict) else {}
    return {'digits': bool(found.get('digits')), 'longest': int(found.get('longest') or 0),
            'shortest': int(found.get('shortest') or 0)}


def fits(text: str, field: dict) -> bool:
    """Whether the field takes it (``field_limits``): digits only where it says so, as long as it allows."""
    return (bool(text) and (not field['digits'] or text.isdigit())
            and (not field['longest'] or len(text) <= field['longest']) and len(text) >= field['shortest'])


def public_reading(image: bytes, ask: Any, field: dict) -> str | None:
    """The 0.8.0 reading (one plain request; letters and digits, 64 at most); one the field would not take read once
    more with its limits (``numeric``, ``max_length``: the service's dearer task, only then), and typed only if it fits."""
    def plain(text: Any) -> str | None:
        return text if isinstance(text, str) and text and len(text) <= 64 and text.isalnum() else None

    answer = plain(ask(image))
    if answer and not fits(answer, field) and (field['digits'] or field['longest']):
        options = {'numeric': 1} if field['digits'] else {}
        if field['longest']:
            options['max_length'] = field['longest']
        answer = plain(ask(image, **options))
    return answer if answer and fits(answer, field) else None


def refusal(state: Any, url: str) -> str:
    """The site's no to the answer just sent (``_AFTER``): an error status (400, 401, 403) or its words on a short page,
    neither an article nor another check; what it showed ("HTTP 401 | title"), or "" for anything else."""
    if not isinstance(state, dict) or state.get('article'):
        return ''
    title = ' '.join(str(state.get('title') or '').split())
    text = ' '.join(str(state.get('text') or '').split())
    if looks_like_challenge(url, title) or has_challenge_text(title, text):
        return ''
    status = state.get('status') if isinstance(state.get('status'), int) else 0
    length = state.get('length') if isinstance(state.get('length'), int) else len(text)
    if status in (400, 401, 403) or (length <= 600 and _NO.search(f'{title} {text}')):
        return ' | '.join(part for part in (f'HTTP {status}' if status else '', title[:80]) if part) or text[:80]
    return ''


def after_answer(page: Any, limits: Any, controls: dict, answer: str) -> tuple[str, str]:
    """Where the answer led: ("form", "") a code asked for on the page again, ("no", what it showed) the site refusing
    it (``refusal``), ("on", "") anything else, for the outer check to read. The page is read again while it still
    loads, and while it still holds the answer just sent (``STILL_SENDING_SEC`` more: Oxford Academic's took 2.4 s)."""
    sending_until = None
    for _ in range(int(AFTER_ANSWER_SEC / 0.5)):
        found = find(page)
        if found:
            try:
                sending = found == controls and page.locator(controls['field']).input_value(timeout=limits.call_ms()) == answer
            except Error:
                sending = False
            sending_until = sending_until or time.monotonic() + STILL_SENDING_SEC
            if not sending or time.monotonic() >= sending_until:
                return 'form', ''
        else:
            try:
                state = page.evaluate(_AFTER)
            except Error:
                state = None  # between documents
            if isinstance(state, dict) and state.get('ready') != 'loading':
                shown = refusal(state, str(page.url or ''))
                return ('no', shown) if shown else ('on', '')
        limits.sleep(0.5)
    return 'on', ''


def code_page(url: str) -> str:
    """The code page's address to open again, a check's one-time tokens (``__cf_chl_*``) dropped."""
    parts = urlsplit(url)
    pairs = parse_qsl(parts.query, keep_blank_values=True)
    kept = [(k, v) for k, v in pairs if not k.startswith('__cf_chl')]
    return url if len(kept) == len(pairs) else urlunsplit(parts._replace(query=urlencode(kept)))


def reopen(page: Any, url: str, limits: Any) -> bool:
    """The code page opened again (the code answered is spent); whether a code form is up within ``NEW_CODE_SEC``."""
    page.goto(url, wait_until='domcontentloaded', timeout=int(min(NEW_CODE_SEC, limits.remaining()) * 1000))
    for _ in range(int(NEW_CODE_SEC / 0.5)):
        if find(page):
            return True
        limits.sleep(0.5)
    return False


def solve(page: Any, config: dict, *, limits: Any, observation: Any) -> bool:
    """True: the outer check reads the page the answer led to (never that it passed); False: not answered, or refused
    three times (the code page then open again, a new code for the user)."""
    note = observation
    address = ''
    try:
        for attempt in range(1, 4):
            limits.remaining()
            controls = find(page)
            if not controls:
                note('image_code: no unambiguous standalone code form')
                return False
            address = address or code_page(str(page.url or ''))
            spent = []

            def ask(image, **options):
                # The host owns transport and the shared request budget, not reading rules.
                if not limits.budget.take():
                    spent.append(True)
                    return None
                return solver.solve_image(image, config, timeout=min(limits.remaining(), float(config.get('captcha_timeout', 90))),
                                          checkpoint=limits.remaining, **options)

            extension = pro.verification()
            image = None
            if extension is not None:
                try:
                    answer = extension.read_code(page, controls['picture'], controls['field'], ask)
                    if not isinstance(answer, str):
                        raise TypeError('invalid Pro reader result')
                except Expired:
                    raise
                except Exception as exc:
                    limits.remaining()
                    pro.log.warning('PaperSearch Pro code reader failed (%s); using public reader', type(exc).__name__)
                    extension = None
            if extension is None:
                # Published 0.8.0 behavior, including screenshot scale and strict text acceptance.
                picture = page.locator(controls['picture'])
                image = picture.screenshot(scale='css', timeout=limits.call_ms())
                answer = public_reading(image, ask, field_limits(page, controls['field']))
            limits.remaining()
            if not answer:
                note('service budget exhausted' if spent else 'image_code: service failed or invalid text')
                return False
            if (controls != find(page) or (image is not None and image != picture.screenshot(
                    scale='css', timeout=limits.call_ms()))):
                note('image_code: code changed; discard answer')
                continue
            page.locator(controls['field']).fill(answer, timeout=limits.call_ms())
            limits.remaining()
            if controls != find(page):
                note('image_code: form changed after filling; stop')
                return False
            page.locator(controls['submit']).click(timeout=limits.call_ms(), no_wait_after=True)
            note(f'image_code: submitted; attempt {attempt}/3')
            limits.sleep(2)
            led, shown = after_answer(page, limits, controls, answer)
            if led == 'on':
                return True  # outer loop checks the resulting page, never assume pass here
            if led == 'no':
                note(f'image_code: answer refused by the site ({shown}); opening the code page again')
                if not reopen(page, address, limits):
                    note('image_code: no new code on the code page opened again')
                    return True
        note('image_code: three attempts exhausted')
        return False
    except Error as exc:
        if any(text in str(exc).lower() for text in ('frame was detached','execution context was destroyed')):
            return True
        note(f'image_code: browser interaction failed ({type(exc).__name__})')
        return False
