"""The settings window's Zotero page: what PaperSearch's own command says.

The page shows the state `paper-search zotero` reports (is Zotero open, can its library be
read, may PaperSearch write to it) and offers the two things the user may want done: Zotero
opened, and writing allowed (Zotero's own dialog, where the user chooses "Always Allow").
Both are asked of that command, as the API keys' test is (api_keys.paper_search_command), so
the window and the command line tell one state and there is one piece of code that talks to
Zotero. The switch for supplementary files, and the one for the journal's metrics with its
choices (src/capabilities/zotero/metrics.ts), are values of PaperSearch's config file: read and
written here directly, so the page shows them whether or not Zotero or the command answers.
"""
from __future__ import annotations

import json
import os
import subprocess
import threading
from typing import Any

from ..settings import cli_config
from ..settings.api_keys import paper_search_command

#: Supplementary files are saved into Zotero unless this is "false" (src/capabilities/zotero/app.ts).
SUPPLEMENTS_KEY = "PAPER_SEARCH_ZOTERO_SUPPLEMENTS"
#: The journal's impact factor and zone and the citations written into the items (metrics.ts):
#: on only when "true"; the zone's table; the field each goes into (Zotero One's places by default).
METRICS_KEY = "PAPER_SEARCH_ZOTERO_METRICS"
ZONE_KEY = "PAPER_SEARCH_ZOTERO_ZONE"
FIELD_KEYS = {"impact": "PAPER_SEARCH_ZOTERO_IMPACT_FIELD", "zone": "PAPER_SEARCH_ZOTERO_ZONE_FIELD",
              "citations": "PAPER_SEARCH_ZOTERO_CITATIONS_FIELD"}
ZONES = ("jcr", "cas_upgraded", "cas_base", "xr")
FIELDS = ("libraryCatalog", "callNumber", "archive", "archiveLocation", "rights", "extra")
DEFAULT_FIELDS = {"impact": "libraryCatalog", "zone": "callNumber", "citations": "archiveLocation"}
#: Zotero's dialog waits for the user; the command gives up after five minutes.
ALLOW_TIMEOUT = 330

_lock = threading.Lock()
#: Whether the dialog is being waited for, and what the last asking came to when it was not allowed.
_asking = {"now": False, "problem": ""}


def _run(*args: str, timeout: float = 30) -> dict[str, Any]:
    """`paper-search zotero …`, its JSON answer; ``problem`` says why there is none."""
    command = paper_search_command()
    if command is None:
        return {"problem": "command_missing"}
    # Asking about Zotero must not also update the Skill or check for a new version.
    env = {**os.environ, "PAPER_SEARCH_SKILL_AUTO_UPDATE": "false", "PAPER_SEARCH_UPDATE_NOTIFY": "false"}
    try:
        # PaperSearch answers in UTF-8, whatever the system's encoding is.
        done = subprocess.run([*command, "zotero", *args], capture_output=True, encoding="utf-8", errors="replace",
                              timeout=timeout, env=env, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        reply = json.loads((done.stdout or "").strip().splitlines()[-1])
    except subprocess.TimeoutExpired:
        return {"problem": "timeout"}
    except (OSError, ValueError, IndexError):
        return {"problem": "failed"}
    return reply if isinstance(reply, dict) else {"problem": "failed"}


def _shown(reply: dict[str, Any]) -> dict[str, Any]:
    """The command's answer as the page takes it: the state's fields, and whether the dialog is open."""
    with _lock:
        if reply.get("write") == "allowed":
            _asking["problem"] = ""
        asking = dict(_asking)
    return {
        "running": bool(reply.get("running")), "version": str(reply.get("version") or ""),
        "read": bool(reply.get("read")), "write": str(reply.get("write") or "unknown"),
        "supplements": supplements(), "metrics": metrics(), "easyscholar": easyscholar(), "asking": asking["now"],
        # Why nothing can be shown (the command is not there, did not answer), or what the last asking came to.
        "problem": str(reply.get("problem") or asking["problem"] or ""),
    }


def supplements() -> bool:
    try:
        return str(cli_config.read().get(SUPPLEMENTS_KEY, "")).strip().lower() != "false"
    except (OSError, ValueError):
        return True


def _config() -> dict:
    try:
        return cli_config.read()
    except (OSError, ValueError):
        return {}


def metrics() -> dict[str, Any]:
    """The switch, the zone's table only when one was chosen (the page then starts on its language's),
    and each one's field; two in one field other than Extra: the usual fields, as the command reads them."""
    config = _config()
    zone = str(config.get(ZONE_KEY, "")).strip()
    fields = {name: str(config.get(key, "")).strip() for name, key in FIELD_KEYS.items()}
    fields = {name: value if value in FIELDS else DEFAULT_FIELDS[name] for name, value in fields.items()}
    shared = [value for value in fields.values() if value != "extra"]
    if len(set(shared)) != len(shared):
        fields = dict(DEFAULT_FIELDS)
    return {"on": str(config.get(METRICS_KEY, "")).strip().lower() == "true", **({"zone": zone} if zone in ZONES else {}), "fields": fields}


def easyscholar() -> bool:
    """EasyScholar's key is there: the impact factor and the zone can be looked up."""
    return bool(str(_config().get("EASYSCHOLAR_KEY", "") or os.environ.get("EASYSCHOLAR_KEY", "")).strip())


def set_metrics(wanted: dict[str, Any]) -> dict[str, Any]:
    """The switch and its choices, saved at once; what is the default is not written."""
    on, zone, fields = wanted.get("on"), wanted.get("zone"), wanted.get("fields") or {}
    if not isinstance(on, bool):
        raise ValueError("开关必须为开启或关闭")
    if zone is not None and zone not in ZONES:
        raise ValueError("没有这个分区")
    fields = {name: fields.get(name, DEFAULT_FIELDS[name]) for name in DEFAULT_FIELDS}
    if any(value not in FIELDS for value in fields.values()):
        raise ValueError("没有这个字段")
    shared = [value for value in fields.values() if value != "extra"]
    if len(set(shared)) != len(shared):
        raise ValueError("两项不能写到同一个字段")
    cli_config.update({METRICS_KEY: "true" if on else None, **({ZONE_KEY: zone} if zone else {}),
                       **{FIELD_KEYS[name]: None if value == DEFAULT_FIELDS[name] else value for name, value in fields.items()}})
    return metrics()


def state() -> dict[str, Any]:
    return _shown(_run())


def open_app() -> dict[str, Any]:
    """Zotero started when it is not running; the state after."""
    reply = _run("open", timeout=90)
    return _shown(reply if "running" in reply else {**reply, "problem": reply.get("code") or reply.get("problem") or "failed"})


def allow() -> dict[str, Any]:
    """Asks Zotero to let PaperSearch write. Zotero's dialog waits for the user, so the asking
    runs beside the window: the page sees ``asking`` until it is answered, then the new state."""
    with _lock:
        if _asking["now"]:
            return {"asking": True}
        _asking.update(now=True, problem="")

    def ask() -> None:
        reply = _run("allow", timeout=ALLOW_TIMEOUT)
        with _lock:
            _asking["now"] = False
            # Denied, allowed only once, not answered: the page says which.
            _asking["problem"] = "" if reply.get("write") == "allowed" else str(reply.get("code") or reply.get("problem") or "failed")

    threading.Thread(target=ask, name="zotero-allow", daemon=True).start()
    return {"asking": True}


def set_supplements(enabled: bool) -> bool:
    """The switch saves at once: on is the default, so only off is written."""
    cli_config.update({SUPPLEMENTS_KEY: None if enabled else "false"})
    return enabled
