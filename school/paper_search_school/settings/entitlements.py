"""Remembered entitlement decisions: which journals/publishers to skip or fetch.

The user marks the current paper in the progress window: "this journal has
access", "no access to this journal" or "no access to this publisher". The
decision is stored in ``<data dir>/entitlements.json`` and applies to every
later download with the same school: a journal or publisher marked as having no
access is skipped before any browser opens; an explicit "has access" overrides a
publisher-level skip for that journal.

A mark is the school's it was made with, by its entityID (2026-12-10: a mark made
with one school skipped the papers of another once that one was the default):
each is kept under ``<mark> @ <entityID>``, and a download sees only its own
school's (``for_download``). Marks from before were the default school's: they
are moved to it the first time they are read with one set.

Journals are identified by ISSN (from Crossref, cached in
``<data dir>/journal_cache.json``); the journal title is the fallback key.
"""
from __future__ import annotations

import html
import json
import os
import re
import tempfile
import threading
import time
from datetime import datetime
from pathlib import Path
from typing import Any

from ..utils.log import get_logger
from .data_home import default_data_dir

log = get_logger()

class UserMarkedNoEntitlement(Exception):
    """The user pressed "no access" for this paper's journal or publisher."""


class UserSkippedArticle(UserMarkedNoEntitlement):
    """The user pressed "skip this paper": it ends, nothing is remembered."""


class UserStoppedBatch(UserMarkedNoEntitlement):
    """The user pressed "stop the task": this paper ends and the batch stops."""


# Not an entitlement decision: nothing is recorded, the batch ends.
STOP_BATCH = "stop_batch"
SHOW_BROWSER = "show_browser"
# The user is back: a publisher the batch held goes on (``resume_path``).
RESUME_HELD = "resume_held"


SKIP = "skip"
ALLOW = "allow"
_ACTIONS = {
    "skip_item": ("item", SKIP),
    "allow_journal": ("journal", ALLOW),
    "skip_journal": ("journal", SKIP),
    "skip_publisher": ("publisher", SKIP),
}


def _data_dir() -> Path:
    return default_data_dir()


def entitlements_path() -> Path:
    return _data_dir() / "entitlements.json"


def control_path() -> Path:
    return _data_dir() / "progress" / "control.json"


def _read_json(path: Path) -> dict[str, Any]:
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else {}
    except Exception:
        return {}


def _write_json(path: Path, data: dict[str, Any]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(dir=str(path.parent), prefix=f".{path.name}.")
    with os.fdopen(fd, "w", encoding="utf-8") as fh:
        json.dump(data, fh, ensure_ascii=False, indent=2)
    os.replace(tmp, path)


# --- journal identity ---------------------------------------------------------

def journal_identity(doi: str, *, lookup: bool = True) -> dict[str, Any]:
    """{"issn": [...], "journal": str, "publisher": str} for a DOI (cached)."""
    doi = (doi or "").strip().lower()
    cache_file = _data_dir() / "journal_cache.json"
    cache = _read_json(cache_file)
    if doi in cache:
        return cache[doi]
    identity: dict[str, Any] = {"issn": [], "journal": "", "publisher": ""}
    if lookup and doi:
        try:
            import requests

            response = requests.get(f"https://api.crossref.org/works/{doi}", timeout=10,
                                    headers={"User-Agent": "paper-search-school (entitlement memory)"})
            if response.status_code == 200:
                message = response.json().get("message", {})
                identity = {
                    "issn": sorted({str(i).upper() for i in message.get("ISSN", []) if i}),
                    # Crossref titles can carry HTML entities ("Arthritis &amp; Rheumatology").
                    "journal": html.unescape((message.get("container-title") or [""])[0]),
                    "publisher": message.get("publisher", ""),
                }
                cache[doi] = identity
                try:
                    _write_json(cache_file, cache)
                except Exception:
                    pass
        except Exception as exc:
            log.info("   [Entitlement] journal lookup failed: %s", type(exc).__name__)
    return identity


def _journal_keys(identity: dict[str, Any]) -> list[str]:
    keys = [f"issn:{issn}" for issn in identity.get("issn") or []]
    title = re.sub(r"\s+", " ", str(identity.get("journal") or "")).strip().lower()
    if title:
        keys.append(f"journal:{title}")
    return keys


def _publisher_key(publisher: str) -> str:
    return f"publisher:{(publisher or '').strip().lower()}"


# --- decisions -----------------------------------------------------------------

#: Between a mark's own key and its school's entityID in the file.
SCHOOL_SEP = " @ "
#: The school each download in this process goes with, by its DOI (orchestrator: the default school, another saved one
#: named for it, or the next one 没权限时换下一所学校 tries), for the marks it makes and reads.
_DOWNLOADING: dict[str, str] = {}
_DOWNLOADING_LOCK = threading.Lock()
_DOWNLOADING_KEPT = 200


def for_download(doi: str, school: str) -> None:
    """The school (its entityID, "" for none) this DOI's download goes with from now."""
    with _DOWNLOADING_LOCK:
        _DOWNLOADING.pop((doi or "").strip().lower(), None)
        _DOWNLOADING[(doi or "").strip().lower()] = str(school or "").strip()
        while len(_DOWNLOADING) > _DOWNLOADING_KEPT:
            _DOWNLOADING.pop(next(iter(_DOWNLOADING)))


def _default_school() -> str:
    from .config import load_config

    return str(load_config().get("idp_entity_id") or "").strip()


def school_for(doi: str, school: str | None = None) -> str:
    """The school a mark of this DOI is made with and read for: ``school`` when given, else its download's, else
    the default school's (``entitlements set`` on the command line)."""
    if school is not None:
        return str(school).strip()
    with _DOWNLOADING_LOCK:
        found = _DOWNLOADING.get((doi or "").strip().lower())
    return found if found is not None else _default_school()


def _stored(key: str, school: str) -> str:
    return f"{key}{SCHOOL_SEP}{school}" if school else key


def _school_name(school: str) -> str:
    from .config import load_config

    config = load_config()
    if not school:
        return ""
    if str(config.get("idp_entity_id") or "").strip() == school:
        return str(config.get("school_name") or "")
    listed = config.get("saved_schools") if isinstance(config.get("saved_schools"), list) else []
    return next((str(entry.get("school_name") or "") for entry in listed
                 if isinstance(entry, dict) and str(entry.get("idp_entity_id") or "").strip() == school), "")


def load() -> dict[str, Any]:
    """The marks, each under ``<mark> @ <entityID>``. Marks from before they were kept by school are the default
    school's: moved to it once, the first time they are read with a default school set."""
    entries = _read_json(entitlements_path())
    old = [key for key, entry in entries.items()
           if SCHOOL_SEP not in key and isinstance(entry, dict) and "school" not in entry]
    if not old:
        return entries
    school = _default_school()
    if not school:
        return entries
    for key in old:
        entries[_stored(key, school)] = {**entries.pop(key), "school": school}
    try:
        _write_json(entitlements_path(), entries)
    except OSError as exc:
        log.info("   [Entitlement] could not move older marks to the default school: %s", type(exc).__name__)
    return entries


def decision_for(doi: str, publisher: str, *, identity: dict[str, Any] | None = None,
                 school: str | None = None) -> dict[str, Any] | None:
    """The remembered decision for this paper with its school (``school_for``), or None. Journal beats publisher;
    another school's marks do not apply."""
    entries = load()
    if not entries:
        return None
    school = school_for(doi, school)
    identity = identity if identity is not None else journal_identity(doi)
    for key in _journal_keys(identity):
        if _stored(key, school) in entries:
            return {**entries[_stored(key, school)], "key": _stored(key, school)}
    key = _stored(_publisher_key(publisher), school)
    if publisher and key in entries:
        return {**entries[key], "key": key}
    return None


def record(doi: str, publisher: str, action: str, *, identity: dict[str, Any] | None = None,
           school: str | None = None) -> dict[str, Any] | None:
    """Store the user's decision for this paper's journal or publisher, with the school it was made with."""
    if action not in _ACTIONS:
        return None
    scope, decision = _ACTIONS[action]
    identity = identity if identity is not None else journal_identity(doi)
    if scope == "journal":
        keys = _journal_keys(identity)
        if not keys:
            return None
        key = keys[0]
    else:
        if not publisher:
            return None
        key = _publisher_key(publisher)
    school = school_for(doi, school)
    entry = {
        "decision": decision,
        "scope": scope,
        "journal": identity.get("journal", ""),
        "issn": identity.get("issn", []),
        "publisher": publisher,
        "school": school,
        "school_name": _school_name(school),
        "example_doi": doi,
        "decided_at": datetime.now().isoformat(timespec="seconds"),
    }
    entries = load()
    key = _stored(key, school)
    entries[key] = entry
    _write_json(entitlements_path(), entries)
    log.info("   [Entitlement] %s -> %s (%s)", key, decision, doi)
    return {**entry, "key": key}


def clear(key: str) -> bool:
    """A mark by its key as ``entitlements list`` shows it; a mark's own key (``issn:…``, an older listing's) clears it
    for every school."""
    entries = load()
    if key in entries:
        del entries[key]
    else:
        same = [stored for stored in entries if stored.split(SCHOOL_SEP, 1)[0] == key]
        if not same:
            return False
        for stored in same:
            del entries[stored]
    _write_json(entitlements_path(), entries)
    return True


# --- progress-window control channel ---------------------------------------------

def request_action(current: str, action: str, run_id: str = "") -> None:
    """Written by the progress window when the user presses a button."""
    if action not in _ACTIONS and action not in (STOP_BATCH, SHOW_BROWSER):
        raise ValueError("unknown action")
    data = {"current": current, "action": action, "run_id": run_id, "at": time.time()}
    if action == STOP_BATCH and run_id:
        # A batch stop survives both item handoff and later focus requests.
        # A new run has a new identity, so an old stop cannot cancel it.
        _write_json(control_path().with_name("stop.json"), data)
    else:
        _write_json(control_path(), data)


def way_path() -> Path:
    return control_path().with_name("way.json")


def request_way(current: str, index: int, run_id: str = "") -> None:
    """Written by the progress window when the user picks one of the ways a sign-in chooser offers (OpenAthens's
    "Choose how to sign in", user 2026-11-29): its index, for the paper it was asked for."""
    _write_json(way_path(), {"current": current, "index": int(index), "run_id": run_id, "at": time.time()})


def take_way(doi: str, since: float) -> int | None:
    """The way the user picked for this paper (asked for after ``since``), consumed once; None when none yet."""
    data = _read_json(way_path())
    if not data or str(data.get("current", "")).lower() != (doi or "").lower():
        return None
    try:
        at, index = float(data.get("at", 0)), int(data.get("index"))
    except (TypeError, ValueError):
        return None
    if at < since:
        return None
    try:
        way_path().unlink()
    except OSError:
        pass
    return index


def resume_path() -> Path:
    return control_path().with_name("resume.json")


def request_resume(key: str, batch_id: str) -> None:
    """The user asked the batch to go on with a publisher it holds (its key: its name, else its DOI prefix)."""
    data = _read_json(resume_path())
    keys = list(data.get("keys") or []) if data.get("batch_id") == batch_id else []
    if key not in keys:
        keys.append(key)
    _write_json(resume_path(), {"batch_id": batch_id, "keys": keys, "at": time.time()})


def take_resumes(batch_id: str) -> list[str]:
    """The publishers the user asked this batch to go on with, once (the caller's next report)."""
    data = _read_json(resume_path())
    if not batch_id or data.get("batch_id") != batch_id:
        return []
    try:
        resume_path().unlink()
    except OSError:
        pass
    return [str(key) for key in data.get("keys") or [] if isinstance(key, str)]


def back_path() -> Path:
    return control_path().with_name("back.json")


def note_back(batch_id: str) -> None:
    """The user acted in the progress window while the batch waited only a short while on them (they seemed away, a
    paper's wait on them having run out): its later papers wait on them as usual again (server.school_download)."""
    if batch_id:
        _write_json(back_path(), {"batch_id": batch_id, "at": time.time()})


def came_back(batch_id: str) -> bool:
    """Whether the user said so in the window during this batch, since its last wait on them ran out."""
    return bool(batch_id) and _read_json(back_path()).get("batch_id") == batch_id


def away_again() -> None:
    """A paper waited on the user in vain again: the batch's later waits are short again."""
    try:
        back_path().unlink()
    except OSError:
        pass


def batch_stop_requested() -> bool:
    """A durable stop for the current run, including the gap between papers."""
    stop = _read_json(control_path().with_name("stop.json"))
    if stop.get("action") != STOP_BATCH or not stop.get("run_id"):
        return False
    state = _read_json(control_path().with_name("current.json"))
    return state.get("status") == "running" and stop["run_id"] == state.get("run_id")


def take_action(doi: str, since: float) -> str | None:
    """The user's pending action for this paper (requested after ``since``), consumed once."""
    if batch_stop_requested():
        return STOP_BATCH
    path = control_path()
    data = _read_json(path)
    if not data or str(data.get("current", "")).lower() != (doi or "").lower():
        return None
    try:
        if float(data.get("at", 0)) < since:
            return None
    except (TypeError, ValueError):
        return None
    try:
        path.unlink()
    except OSError:
        pass
    action = data.get("action")
    return action if action in _ACTIONS or action in (STOP_BATCH, SHOW_BROWSER) else None


def apply_user_decision(doi: str, publisher: str, since: float) -> str | None:
    """Apply a progress-window button for this paper: record it, and raise on skip."""
    action = take_action(doi, since)
    if not action:
        return None
    if action == SHOW_BROWSER:
        return action  # an explicit focus request, never an entitlement decision
    if action == STOP_BATCH:
        raise UserStoppedBatch(action)
    if action == "skip_item":
        raise UserSkippedArticle(action)
    try:
        record(doi, publisher, action)
    except Exception as exc:
        log.info("   [Entitlement] could not record decision: %s", type(exc).__name__)
    if action.startswith("skip"):
        raise UserMarkedNoEntitlement(action)
    return action
