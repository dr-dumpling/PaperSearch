"""The school's sign-in filled in for the user, a PaperSearch Pro feature.

This is the public side: where the account is kept, which pages may be given it, the note of
each fill, and the loading of Pro's part, which finds the form, fills it, submits it and says how that
went. Without Pro, or for a school Pro has not tested, nothing is filled and the user signs in
as before.

The account is kept in the backend's config file (user, 2026-11-19), under ``school_logins``
by the school's entityID; ``config show`` masks it and reports leave it out (report_sanitizer).
Nothing here writes the account into an event, a log or a diagnostic file.
"""
from __future__ import annotations

import importlib.util
import json
import logging
import os
import sys
import time
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Callable
from urllib.parse import urlparse

from ..settings.edition import pro_features

log = logging.getLogger(__name__)

#: Pro's part, written by PaperSearch once Pro's access check has passed (pro.ts): the package's
#: ``school_login/__init__.py`` (its schools in ``schools/<federation>/``), or a single file.
MODULE_ENV = "PAPER_SEARCH_PRO_SCHOOL_LOGIN"
#: Maintainers testing a school Pro lists as still being tested ("trial").
TRIAL_ENV = "PAPER_SEARCH_SCHOOL_LOGIN_TRIAL"
#: Maintainers surveying schools' sign-in pages without their accounts: "1", what Pro finds there and
#: whether the sign-in control takes a click (a trial click), nothing filled in or sent; "press", a
#: made-up account typed in and the control pressed for real, once, and what the school answered.
SURVEY_ENV = "PAPER_SEARCH_SCHOOL_LOGIN_SURVEY"
#: The interface between this file and Pro's part.
API = 1
CONFIG_KEY = "school_logins"
#: Each sign-in filled in is noted (note_fill), never refused for how many there were (user, 2026-12-10, the cap of 6 a
#: school and hour gone): one fill a paper and a school's clear "wrong password" turning it off keep the account from
#: being locked. The note keeps a school's fills of the last HOUR, KEPT at most: what a school's test reads (school_test).
HOUR = 3600
KEPT = 50

_loaded: tuple[str, Any] | None = None


def module() -> Any | None:
    """Pro's part, or None: no Pro, its access not given, or another interface."""
    global _loaded
    path = os.environ.get(MODULE_ENV, "").strip()
    if not path or not pro_features() or not Path(path).is_file():
        return None
    if _loaded is not None and _loaded[0] == path:
        return _loaded[1]
    name = "papersearch_pro_school_login"
    package = [str(Path(path).parent)] if Path(path).name == "__init__.py" else None
    try:
        spec = importlib.util.spec_from_file_location(name, path, submodule_search_locations=package)
        if spec is None or spec.loader is None:
            return None
        loaded = importlib.util.module_from_spec(spec)
        sys.modules[name] = loaded  # its own modules import it by name
        spec.loader.exec_module(loaded)
    except Exception as exc:  # Pro's part does not load: no filling in, the downloads go on
        sys.modules.pop(name, None)
        log.warning("PaperSearch Pro's school sign-in did not load: %s: %s", type(exc).__name__, exc)
        return None
    if getattr(loaded, "API", None) != API:
        log.warning("PaperSearch Pro's school sign-in has interface %s, this backend %s; update Pro",
                    getattr(loaded, "API", None), API)
        return None
    _loaded = (path, loaded)
    return loaded


def school_status(entity_id: str, pro: Any | None = None) -> str:
    """``verified`` (signed in for real), ``surveyed`` (its form filled in and pressed, the school's
    "wrong password" read: user, 2026-11-19, enough), ``trial`` (being tested), ``check`` (its sign-in
    asks the user for a check: never filled in), or "" (not tested)."""
    pro = pro if pro is not None else module()
    if pro is None or not entity_id:
        return ""
    try:
        status = str(pro.school_status(entity_id) or "")
    except Exception:
        return ""
    return status if status in {"verified", "surveyed", "trial", "check"} else ""


# What the settings page reads of each school: the area (a US state, a UK nation) and kind (university, research
# institute, hospital) split the big countries (Pro 0.3.1; an older Pro has neither, "" there).
#: key: its entityID (添加学校 adds a school found in this list by it; "" from an older Pro).
SCHOOL_FIELDS = ("key", "name", "name_en", "country", "province", "area", "kind", "status", "entry", "app")


def school_list(pro: Any | None = None) -> list[dict[str, Any]]:
    """The schools Pro knows, each with its name, English name, country, province (a mainland school's), area,
    kind, status and names in other languages, for the settings page; [] from an older Pro (one without a field: ""
    there, {} for the names)."""
    pro = pro if pro is not None else module()
    try:
        listed = pro.school_list() if pro is not None and hasattr(pro, "school_list") else []
        return [{**{key: str(school.get(key) or "") for key in SCHOOL_FIELDS}, "names": _names(school.get("names"))}
                for school in listed if isinstance(school, dict) and school.get("name")]
    except Exception:
        return []


def _names(raw: Any) -> dict[str, str]:
    """A school's names in other languages ({language code: name}), each text; {} from an older Pro."""
    if not isinstance(raw, dict):
        return {}
    return {str(lang): str(name) for lang, name in raw.items() if isinstance(lang, str) and isinstance(name, str) and name}


def school_counts(pro: Any | None = None) -> dict[str, int]:
    """How many schools Pro fills in for everyone and how many ask for a check; {} from an older Pro."""
    pro = pro if pro is not None else module()
    try:
        counts = pro.school_counts() if pro is not None and hasattr(pro, "school_counts") else {}
        return {key: int(counts.get(key) or 0) for key in ("filled", "check")} if isinstance(counts, dict) else {}
    except Exception:
        return {}


def entry_for(entity_id: str, pro: Any | None = None) -> dict:
    """Optional Pro metadata; older Pro versions retain the existing filling policy."""
    pro = pro if pro is not None else module()
    hook = getattr(pro, "school_entry", None)
    value = hook(entity_id) if callable(hook) else None
    return value if isinstance(value, dict) and value.get("entry") in {"qr_only", "sms_only", "check_first"} else {}


def entry_notice(entry: dict) -> str:
    if entry.get("entry") == "sms_only":
        return "学校登录页只能用短信验证码登录，请在浏览器窗口完成。"
    if entry.get("sms_alternative"):
        return "学校登录页需要扫码或短信验证，请在浏览器窗口完成。"
    app = str(entry.get("app") or "学校的 App")
    if app not in {"微信", "企业微信", "钉钉"}:
        app = "学校的 App"
    return f"学校登录页只能用{app}扫码登录，没有账号密码可填，请在浏览器窗口扫码。"


def fills_for(entity_id: str, pro: Any | None = None) -> bool:
    """Whether Pro fills this school's sign-in in: every school once Pro is there, tested or not (user, 2026-11-28:
    a school our tests could not pass may well work from the user's own network; what keeps it from being filled in
    is found on its page and told, not decided in advance by the lists, which now only say whether it was tested)."""
    return pro is not None and bool(str(entity_id or "").strip())


# -- the account ------------------------------------------------------------------------------

def _logins(config: dict[str, Any]) -> dict[str, Any]:
    value = config.get(CONFIG_KEY)
    return value if isinstance(value, dict) else {}


def saved(config: dict[str, Any], entity_id: str) -> dict[str, Any] | None:
    """The school's saved account ({username, password, enabled, off}), or None."""
    entry = _logins(config).get(entity_id) if entity_id else None
    if not isinstance(entry, dict) or not entry.get("username") or not entry.get("password"):
        return None
    return entry


def masked(username: str) -> str:
    """The account as shown once saved: its first and last characters."""
    name = str(username or "")
    return name if len(name) <= 2 else name[0] + "*" * min(6, len(name) - 2) + name[-1]


def save(entity_id: str, username: str, password: str, *, enabled: bool | None = True) -> None:
    """Keep the school's account (``enabled``: whether Pro fills it in). None, the settings window's 保存: as its switch
    stands, on for an account not saved before and for one the school refused (更新密码后保存); one the user switched off
    stays off (wintest48: switched off, then saved, it was on again, every 保存 sending it on)."""
    from ..settings import config as cfg

    if not entity_id:
        raise ValueError("还没有设置学校")
    current = cfg.load_config()
    entry = _logins(current).get(entity_id) if isinstance(_logins(current).get(entity_id), dict) else {}
    # A field left empty keeps what was saved: the switch, or one of the two changed.
    username = str(username or "").strip() or str(entry.get("username") or "")
    password = str(password or "") or str(entry.get("password") or "")
    if not username:
        raise ValueError("请填写账号")
    if not password:
        raise ValueError("请填写密码")
    if enabled is None:
        enabled = not (entry.get("username") and entry.get("password")) or bool(entry.get("enabled")) or entry.get("off") == "rejected"
    logins = dict(_logins(current))
    logins[entity_id] = {"username": username, "password": password, "enabled": bool(enabled), "off": "",
                         "saved": time.strftime("%Y-%m-%d %H:%M"),
                         # The way chosen on its sign-in chooser stays while the school does (set_way).
                         **({"way": str(entry["way"])} if entry.get("way") else {})}
    current[CONFIG_KEY] = logins
    cfg.save_config(current)


def set_way(entity_id: str, way: str) -> None:
    """The way the user chose on the school's sign-in chooser (OpenAthens's "Choose how to sign in", in the progress
    window; user 2026-11-29), pressed again from then on: kept with its account until the school is cleared."""
    from ..settings import config as cfg

    current = cfg.load_config()
    logins = dict(_logins(current))
    entry = logins.get(entity_id)
    if isinstance(entry, dict) and str(way or "").strip():
        logins[entity_id] = {**entry, "way": str(way).strip()}
        current[CONFIG_KEY] = logins
        cfg.save_config(current)


def clear(entity_id: str) -> None:
    from ..settings import config as cfg

    current = cfg.load_config()
    logins = dict(_logins(current))
    if logins.pop(entity_id, None) is not None:
        current[CONFIG_KEY] = logins
        cfg.save_config(current)


def turn_off(entity_id: str, why: str) -> None:
    """Stop filling this school's sign-in in until the user saves the account again."""
    from ..settings import config as cfg

    current = cfg.load_config()
    logins = dict(_logins(current))
    entry = logins.get(entity_id)
    if isinstance(entry, dict):
        logins[entity_id] = {**entry, "enabled": False, "off": why}
        current[CONFIG_KEY] = logins
        cfg.save_config(current)


# -- where and how often ----------------------------------------------------------------------

def may_fill(url: str, config: dict[str, Any], also: tuple[str, ...] = (), plain: tuple[str, ...] = ()) -> bool:
    """An https page of the school's own: one of its login hosts as its federation lists them,
    or under its own domains. Hosts merely passed through in a batch never count. ``also``: the
    hosts Pro has for this school's login page on another domain of its own (Pro's ``login_hosts``,
    found by its survey: a login system that sends to a login page on a second domain of the school's).
    ``plain``: the hosts Pro has for a login page the school serves on plain http only (Pro's
    ``plain_hosts``: its survey filled it in there; user, 2026-11-28): on http, those exact hosts only."""
    from . import lookup

    parsed = urlparse(str(url or ""))
    host = (parsed.hostname or "").lower()
    if parsed.scheme == "http" and host and host in {str(h).strip().lower() for h in plain}:
        return True
    if parsed.scheme != "https" or not host:
        return False
    if host in set(lookup.login_hosts(config)) or host in {str(h).lower() for h in also}:
        return True
    return any(host == domain or host.endswith("." + domain) for domain in lookup.domains(config))


#: Login services many schools sign in at (user, 2026-11-28): a school's page when, in this sign-in, the hop just before
#: it was the school's own login server, or a shared service this sign-in already counts as the school's (user,
#: 2026-11-30: Microsoft's page sending the account on to the school's Okta); never when reached from anywhere else.
SHARED_LOGIN_HOSTS = ("login.microsoftonline.com", "login.microsoft.com", "accounts.google.com")
SHARED_LOGIN_SUFFIXES = (".okta.com", ".okta-emea.com")


def shared_login_host(url: str) -> str:
    """The host of ``url`` when it is one of the shared login services on https, else ""."""
    parsed = urlparse(str(url or ""))
    host = (parsed.hostname or "").lower()
    if parsed.scheme == "https" and (host in SHARED_LOGIN_HOSTS or host.endswith(SHARED_LOGIN_SUFFIXES)):
        return host
    return ""


def note_shared_login(previous_host: str, url: str, config: dict[str, Any], also: tuple[str, ...], seen: set) -> None:
    """A main-frame hop to a shared login service (``url``) straight from the school's own login server
    (``previous_host``: one of its registered hosts or domains, ``may_fill``'s), or from a shared service already in
    ``seen``: that service's host added to ``seen``, the hosts this sign-in may fill in on too (two schools,
    2026-11-28: their Shibboleth sends to Microsoft's login page; a school, 2026-11-30:
    Microsoft's page sends the account on to the school's Okta)."""
    shared = shared_login_host(url)
    previous = str(previous_host or "").lower()
    if not shared or not previous:
        return
    if previous in seen or (not shared_login_host(f"https://{previous}/") and may_fill(f"https://{previous}/", config, also)):
        seen.add(shared)


def pro_login_hosts(pro: Any, entity_id: str) -> tuple[str, ...]:
    """Pro's hosts for this school's login page on another domain of its own (``may_fill``'s ``also``);
    none from a Pro without them."""
    hosts = getattr(pro, "login_hosts", None)
    try:
        return tuple(str(h).strip().lower() for h in (hosts(entity_id) if callable(hosts) else ()) if str(h).strip())
    except Exception:
        return ()


def pro_plain_hosts(pro: Any, entity_id: str) -> tuple[str, ...]:
    """Pro's hosts for this school's login page on plain http (``may_fill``'s ``plain``); none from a
    Pro without them."""
    hosts = getattr(pro, "plain_hosts", None)
    try:
        return tuple(str(h).strip().lower() for h in (hosts(entity_id) if callable(hosts) else ()) if str(h).strip())
    except Exception:
        return ()


# -- a login page whose certificate has expired or is not trusted ---------------------------------
# Some schools' login pages serve a certificate Chrome will not take (one ran out in 2022;
# others are issued by an authority Chrome does not trust): Chrome stops at its warning. For those
# Pro's survey has recorded the certificate the page serves; the warning is passed, and the account
# typed in, only when the page then has that very certificate (user, 2026-11-20: fill those in too).
# Its key never leaves the school, so another server cannot show it: the account goes to the school.

def pro_certificates(pro: Any, entity_id: str) -> dict[str, str]:
    """Pro's certificates for this school's login pages that Chrome will not take: host -> the
    SHA-256 of the certificate (hex) its survey saw there; none from a Pro without them."""
    found = getattr(pro, "certificates", None)
    try:
        pins = found(entity_id) if callable(found) else {}
        return {str(h).strip().lower(): str(d).strip().lower() for h, d in dict(pins or {}).items() if str(h).strip() and str(d).strip()}
    except Exception:
        return {}


def page_certificate(page: Any, wait: float = 2.0) -> tuple[str, str]:
    """(the certificate error the page was let through with, "" for a certificate Chrome takes; the SHA-256
    of the page's own certificate), as Chrome shows them for the page (DevTools' Security domain).
    ("?", "") when they could not be read: a browser that is not Chromium, a page gone."""
    import base64
    import hashlib

    from ..browser import watchdog
    watchdog.install()

    try:
        session = page.context.new_cdp_session(page)
    except Exception:
        return "?", ""
    seen: list[dict] = []
    try:
        session.on("Security.visibleSecurityStateChanged", lambda e: seen.append(dict(e.get("visibleSecurityState") or {})))
        session.send("Security.enable")  # the page's state comes at once
        deadline = time.time() + wait
        while not seen and time.time() < deadline:
            page.wait_for_timeout(100)
    except Exception:
        return "?", ""
    finally:
        try:
            # 2026-11-27: CDP detach after a certificate warning can never reply.
            # The certificate was already read; only abandon the optional cleanup.
            with watchdog.call_limit(1.0):
                session.detach()
        except watchdog.CallAbandoned:
            log.warning("Certificate session cleanup timed out; browser context will release it")
        except Exception:
            pass
    if not seen:
        return "?", ""
    state = seen[-1].get("certificateSecurityState") or {}
    chain = state.get("certificate") or []
    try:
        digest = hashlib.sha256(base64.b64decode(chain[0])).hexdigest() if chain else ""
    except ValueError:
        digest = ""
    return str(state.get("certificateNetworkError") or ""), digest


def certificate_allows(host: str, error: str, digest: str, pins: dict[str, str]) -> bool:
    """Whether a page of ``host`` may get the account, by its certificate (``page_certificate``): one
    Chrome takes, or the very one Pro has for that host. A host Pro has one for, whose certificate
    could not be read, gets nothing; any other such page is as before (a browser without DevTools)."""
    host = (host or "").lower()
    if error == "?":
        return host not in pins
    return not error or bool(digest) and pins.get(host) == digest


#: Where Chrome's warning shows: its own error page, or about:blank for a page opened straight on the address.
WARNING_PAGES = ("chrome-error://", "about:blank")
#: Chrome's warning before a page whose certificate it will not take (its own error page).
_WARNING_JS = """(hosts) => {
  const advanced = document.getElementById('details-button'), go = document.getElementById('proceed-link');
  if (!advanced || !go) return '';
  const text = (document.body && document.body.innerText || '').toLowerCase();
  return hosts.find(h => text.includes(h)) || '';
}"""


def warning_for(page: Any, hosts: tuple[str, ...], tries: int = 3) -> str:
    """The host, of ``hosts``, Chrome's certificate warning on this page is for; "" when it is not
    such a warning (or one Chrome lets no one past: a host that insists on https, HSTS)."""
    for _ in range(max(1, tries)):
        # Chrome's own error page; a page opened straight on such an address still says about:blank.
        if not hosts or not str(getattr(page, "url", "") or "").startswith(WARNING_PAGES):
            return ""
        try:
            return str(page.evaluate(_WARNING_JS, [h.lower() for h in hosts]) or "")
        except Exception:  # the warning still being put up
            try:
                page.wait_for_timeout(500)
            except Exception:
                return ""
    return ""


def warning_certificate(host: str, error: str, digest: str, pins: dict[str, str]) -> bool:
    """Whether Chrome's warning for ``host`` is for the very certificate Pro has (``page_certificate`` read on
    the warning: the certificate offered, with Chrome's error); never past one whose certificate went unread."""
    return bool(error) and error != "?" and bool(digest) and pins.get((host or "").lower()) == digest


def pass_warning(page: Any, host: str, wait: float = 20.0) -> bool:
    """Chrome's warning passed as a person would (Advanced, then Proceed): True once the page of
    ``host`` has loaded in its place."""
    try:
        page.evaluate("() => { document.getElementById('details-button').click(); document.getElementById('proceed-link').click(); }")
    except Exception:
        pass  # the click goes on to the page at once, which may end the call: the page loading says whether it went
    deadline = time.time() + wait
    while time.time() < deadline:
        if (urlparse(str(getattr(page, "url", "") or "")).hostname or "").lower() == host.lower():
            try:
                page.wait_for_load_state("domcontentloaded", timeout=max(1000, int((deadline - time.time()) * 1000)))
            except Exception:
                pass
            return True
        try:
            page.wait_for_timeout(200)
        except Exception:
            return False
    return False


def _turns_file() -> Path:
    from ..settings.entitlements import _data_dir

    return _data_dir() / "school_sign_in.json"


def note_fill(entity_id: str, now: float | None = None) -> None:
    """Note one sign-in filled in for this school; every school's fills older than HOUR dropped, KEPT a school at most."""
    now = time.time() if now is None else now
    path = _turns_file()
    try:
        data = json.loads(path.read_text(encoding="utf-8")) if path.exists() else {}
    except (OSError, ValueError):
        data = {}
    if not isinstance(data, dict):
        data = {}
    recent = {school: [t for t in times if isinstance(t, (int, float)) and t > now - HOUR]
              for school, times in data.items() if isinstance(times, list)}
    data = {school: times for school, times in recent.items() if times}
    data[entity_id] = [*data.get(entity_id, []), now][-KEPT:]
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data), encoding="utf-8")


# -- one sign-in --------------------------------------------------------------------------------

@dataclass
class Attempt:
    """What Pro's ``sign_in`` gets: the account, where it may be typed, and where to say what it did.

    ``event`` takes a state and a detail; it hides the account wherever a detail would carry it.
    """

    username: str
    password: str
    allowed: Callable[[str], bool]
    event: Callable[[str, str], None]
    hidden: tuple[str, ...] = field(default=(), repr=False)
    #: The school's entityID: its own rule, when Pro has one (schools/<federation>/<school>.py).
    school: str = ""
    #: Set by Pro on ``needs_user``: the kind of check the school's page asks the user for (image_code,
    #: slider, click_select, sms_code, qr_scan, site_check, second_factor), for the note the user reads.
    asks: str = ""
    strict_reply: bool = False
    blocked_entry: dict = field(default_factory=dict)
    #: Transport only: image bytes and task options; Pro owns reading and retry rules.
    ask_code: Callable[..., str] | None = field(default=None, repr=False)
    #: A reCAPTCHA, hCaptcha or Turnstile box on the school's page passed by the publishers' handlers (check_passer);
    #: Pro calls it with the page, True when the box holds its token. None without a verification service.
    pass_check: Callable[[Any], bool] | None = field(default=None, repr=False)
    #: A sign-in chooser on the way (OpenAthens's "Choose how to sign in"; user, 2026-11-29): the way chosen for this
    #: school before (pressed again), the user asked in the progress window (the ways' names and whether the chooser
    #: is still up -> the way's index, -1 once pressed in the browser itself, None when not chosen), the choice kept.
    way: str = ""
    choose_way: Callable[[list[str], Callable[[], bool]], int | None] | None = field(default=None, repr=False)
    remember_way: Callable[[str], None] | None = field(default=None, repr=False)
    #: Raises what ends the paper (the user's 终止 or 跳过 in the progress window), nothing while it goes on: Pro looks
    #: before each step and in its pauses and polls, and raises it rather than going on (0.9.2 release test, wintest45
    #: N6: a stop during the school's auto-fill took 5 s, Pro's pauses sleeping on). A Pro without it never looks.
    checkpoint: Callable[[], None] | None = field(default=None, repr=False)

    def __repr__(self) -> str:  # never the account, not even in a traceback's locals
        return "Attempt(<hidden>)"


def pro_watching(pro: Any, checkpoint: Callable[[], None]) -> Any:
    """Around the backend's calls into Pro other than ``sign_in`` (its look at the school's way in): Pro's pauses and
    polls end with the paper too (``Attempt.checkpoint``); nothing from a Pro without it."""
    from contextlib import nullcontext

    watching = getattr(pro, "watching", None)
    return watching(checkpoint) if callable(watching) else nullcontext()


#: How long the verification service may take over one box on a school's sign-in page.
SCHOOL_CHECK_SEC = 90.0
#: A passed box's token, in the page's form (reCAPTCHA, hCaptcha, Turnstile).
_CHECK_TOKEN_JS = """() => [...document.querySelectorAll('[name="g-recaptcha-response"], [name="h-captcha-response"], '
  + '[name="cf-turnstile-response"]')].some(el => (el.value || '').length > 20)"""


def check_passer(config: dict[str, Any], budget: Any, note: Callable[[str], None],
                 checkpoint: Callable[[], None] | None = None) -> Callable[[Any], bool] | None:
    """The publishers' verification handlers for a reCAPTCHA, hCaptcha or Turnstile box on the school's own sign-in
    page (user, 2026-11-28: a school's page passed as a publisher's is): its checkbox pressed, a picture grid read by
    the user's verification service, until the box holds its token or SCHOOL_CHECK_SEC. Pro's sign-in calls it before
    filling in or once pressed. None when the user has no verification service: the box is the user's, told so."""
    from ..browser.challenge.continuation import Expired, Limits, resume
    from ..browser.challenge.local import interaction
    from ..browser.challenge.services import solver

    if not solver.configured(config):
        return None

    def holds_token(page: Any) -> bool:
        for frame in list(getattr(page, "frames", []) or []):
            try:
                if frame.evaluate(_CHECK_TOKEN_JS):
                    return True
            except Exception:
                continue
        return False

    def pass_check(page: Any) -> bool:
        from contextlib import ExitStack

        kind = interaction.challenge_kind(page)
        if kind not in ("recaptcha", "hcaptcha", "turnstile"):
            note(f"{kind or 'unknown'}: not a box the service passes")
            return False
        deadline = time.monotonic() + SCHOOL_CHECK_SEC
        stop = checkpoint or (lambda: None)
        with ExitStack() as cleanup:
            limits = Limits(deadline, budget if budget is not None else solver.Budget(config=config), stop, cleanup)
            try:
                outcome = interaction.click_checkbox(page, timeout_ms=8_000, checkpoint=stop, observation=note)
                note(f"{kind}: box {outcome}")
                for _ in range(6):
                    if holds_token(page):
                        return True
                    page.wait_for_timeout(500)
                resume(page, config, kind=kind, limits=limits, observation=note)
                while time.monotonic() < deadline:
                    if holds_token(page):
                        return True
                    page.wait_for_timeout(500)
            except Expired:
                pass
        passed = holds_token(page)
        note(f"{kind}: {'passed' if passed else 'not passed'}")
        return passed

    return pass_check


def hide(text: str, secrets: tuple[str, ...]) -> str:
    """``text`` with every secret replaced (an event's detail, defence in depth)."""
    for secret in secrets:
        if secret and len(secret) >= 3:
            text = text.replace(secret, "***")
    return text


#: How a sign-in went (Pro's ``sign_in``):
#: ``submitted`` the form was sent and the page moved on; ``rejected`` the school's page came back
#: asking again (a wrong password); ``needs_user`` a code, a captcha or a second factor;
#: ``no_form`` none found; ``unsafe_form`` more than one password field (changing a password);
#: ``not_allowed`` the form sits in a frame of another site; ``failed`` the page broke off.
OUTCOMES = ("submitted", "rejected", "needs_user", "no_form", "unsafe_form", "not_allowed", "failed")
