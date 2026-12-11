"""What the progress capsule (``progress_capsule``) shows, worked out from the progress file.

The texts, the steps, the needs-you prompts, when a finished window closes,
the window lock and the OS appearance. No GUI imports, so tests cover every
state without opening a window.
"""

from __future__ import annotations

import os
import re
import sys
import time
from datetime import datetime
from typing import Any

# The kinds of a paper the download fetches, as the window names them, in this order and
# joined by "、" (user, 2026-11-15: "PDF", not "正文"; "补充材料", not "附录").
CONTENT_LABELS = {"main": "PDF", "markdown": "Markdown", "supplements": "补充材料"}
PARTS = ("main", "supplements", "markdown")
_CONTENT_KINDS = {"main": ("main",), "supplements": ("supplements",), "both": ("main", "supplements"),
                  "markdown": ("markdown",)}


def content_label(content: str, markdown: bool = False) -> str:
    """"PDF、Markdown、补充材料": the kinds a download fetches (``content`` and the Markdown)."""
    kinds = set(_CONTENT_KINDS.get(content, ("main",))) | ({"markdown"} if markdown else set())
    return "、".join(label for kind, label in CONTENT_LABELS.items() if kind in kinds)
# The step of the article's visit, as the status line says it ("PDF · 正在下载").
STAGE_TEXT = {
    "starting": "准备中", "opening_article": "正在打开文章", "checking_access": "正在检查访问权限",
    "waiting_login": "等待机构登录", "waiting_verification": "等待人机验证", "fetching_pdf": "正在下载",
    "pdf_captured": "已读到，正在核对", "saved_pending_verification": "已保存",
    "access_ready": "已确认访问，未取 PDF",
    "route_failed": "这条路没走通，正在换路",
    "supplements_checked": "补充材料检查完成",
}
# The capsule's five steps of one paper, and where each stage sits on them.
STEPS = ("打开文章", "权限", "取 PDF", "核对", "补充材料")
# A visit for the Markdown alone: the same first two steps, then the page's read (2026-11-16).
MARKDOWN_STEPS = ("打开文章", "权限", "读全文网页")
STAGE_STEP = {
    "starting": (0, "准备中"), "opening_article": (0, "打开文章"),
    "checking_access": (1, "检查权限"), "waiting_login": (1, "等待登录"),
    "waiting_verification": (1, "等待验证"), "route_failed": (1, "换一条路"),
    "fetching_pdf": (2, "取 PDF"), "pdf_captured": (3, "核对 PDF"), "saved_pending_verification": (3, "已保存"),
}
# The answer a button gets in the window, before the download confirms it.
ACTION_FEEDBACK = {
    "show_browser": "正在切到下载浏览器",
    "resume_held": "已收到：这一篇下完后接着下暂停的篇目",
    "stop_batch": "已终止任务：这一篇结束，剩下的不再下载",
    "skip_item": "已跳过本篇，进入下一篇",
}

TERMINAL_STATUSES = frozenset({"done", "failed", "cancelled", "interrupted"})
# The finished card lists failures by reason, not by paper, so it keeps the
# same height for 20 or 500 papers: at most this many reason rows (the rest
# under "其他原因"), each opened to its papers on a click; the papers of a few
# failures are shown at once.
MAX_REASON_ROWS = 5
OPEN_FAILURES_UP_TO = 3
MAX_LISTED_PAPERS = 200
CLASS_ORDER = ("no_access", "user_side", "external", "unsupported", "unexplained")
DEFAULT_LINGER_SECONDS = 8.0
NOTICE_SECONDS = 10.0  # how long the download's answer to a click stays on screen
SWITCH_SECONDS = 5.0  # how long the card names the school the papers without access go on with


class AutoClose:
    """Decide when an auto-spawned window should close after its task ends.

    A task that saved everything closes ``linger`` seconds after it ends. One
    with failures, or stopped or interrupted, stays until the user closes it
    or a new task starts, so the result is still there when they come back; so
    does one with PDFs to check or supplementary files missing (user, 2026-12-11).
    While the pointer is on the window it stays, and the linger starts again
    once it leaves. A new task in the meantime (different run) keeps the window
    open. Windows the user opened by hand (``paper-search-school progress``)
    never close.
    """

    def __init__(self, *, enabled: bool, linger: float) -> None:
        self.enabled = enabled
        self.linger = max(0.0, linger)
        self._run: object = None
        self._since: float | None = None

    @classmethod
    def from_env(cls) -> "AutoClose":
        enabled = os.environ.get("SCHOOL_PROGRESS_BAR_CHILD") == "1"
        try:
            linger = float(os.environ.get("SCHOOL_PROGRESS_BAR_LINGER", DEFAULT_LINGER_SECONDS))
        except ValueError:
            linger = DEFAULT_LINGER_SECONDS
        return cls(enabled=enabled, linger=linger)

    def should_close(self, state: dict[str, Any] | None, now: float, *, hovering: bool = False) -> bool:
        if not self.enabled:
            return False
        if not state or state.get("status") not in TERMINAL_STATUSES:
            # running (or nothing to show yet): keep the window
            self._run, self._since = None, None
            return False
        if state.get("status") != "done" or _count(state.get("failed")) > 0:
            return False  # failures, a stop or an interruption: the user closes it
        results = state.get("results") if isinstance(state.get("results"), dict) else {}
        if results.get("pdf_reviews") or results.get("supplement_failures"):
            return False  # saved, some to look over: as failures, the user closes it
        run = state.get("run_id") or state.get("started_at")
        if run != self._run or self._since is None or hovering:
            self._run, self._since = run, now
        return not hovering and now - self._since >= self.linger


def fmt_clock(seconds: float) -> str:
    """The capsule's times: 3:12, 2:41, 1:02:03."""
    seconds = max(0, int(seconds))
    h, rem = divmod(seconds, 3600)
    m, s = divmod(rem, 60)
    return f"{h}:{m:02d}:{s:02d}" if h else f"{m}:{s:02d}"


def status_text(state: dict[str, Any], running: bool) -> str:
    """The status line: which part of the paper is being fetched and how far,
    "PDF · 正在下载", "Markdown · 正在读取全文网页" or "补充材料 · 已保存 2/5"; between
    papers, the phase."""
    phase = str(state.get("phase") or ("处理中" if running else ""))
    part = str(state.get("part") or "")
    if not running or state.get("awaiting_next") or part not in PARTS:
        return phase
    if part == "markdown" and state.get("page_reading"):
        return "Markdown · 正在读取全文网页"
    if part == "markdown" and state.get("stage") == "access_ready":
        return "Markdown · 全文网页已读取"
    if part == "supplements":
        total = state.get("supplements_total")
        if not isinstance(total, int):
            return "补充材料 · 正在查找文件"
        return f"补充材料 · 已保存 {int(state.get('supplements_saved') or 0)}/{total}"
    return f"{CONTENT_LABELS[part]} · " + STAGE_TEXT.get(str(state.get("stage") or ""), phase)


def attention_items(state: dict[str, Any]) -> list[dict[str, Any]]:
    attention = state.get("attention")
    if isinstance(attention, dict):
        if "message" in attention:
            return [attention]
        return [v for v in attention.values() if isinstance(v, dict)]
    if isinstance(attention, list):
        return [v for v in attention if isinstance(v, dict)]
    return []


def _count(value: Any) -> int:
    try:
        return max(0, int(value or 0))
    except (TypeError, ValueError):
        return 0


def _time(value: Any) -> float | None:
    try:
        return datetime.fromisoformat(str(value)).timestamp()
    except (TypeError, ValueError):
        return None


# A DOI the article's page can be opened from (doi.org), nothing else.
DOI = re.compile(r"10\.\d{4,9}/\S{1,280}")

def _journals(failures: list[dict[str, Any]]) -> str:
    """The journals of a reason row, most papers first: "Spine 8 · JBJS 4 等"."""
    counts: dict[str, int] = {}
    for item in failures:
        if item.get("journal"):
            counts[item["journal"]] = counts.get(item["journal"], 0) + 1
    ranked = sorted(counts.items(), key=lambda kv: -kv[1])
    return " · ".join(f"{name} {n}" for name, n in ranked[:2]) + (" 等" if len(ranked) > 2 else "")


def _reason_groups(failures: list[dict[str, Any]], open_up_to: int) -> list[dict[str, Any]]:
    """One row per failure reason, most papers first, each with its papers and
    whether it starts open (all of them while there are ``open_up_to`` or fewer)."""
    by_reason: dict[tuple[str, str], list[dict[str, Any]]] = {}
    for item in failures:
        by_reason.setdefault((str(item.get("cls")), str(item.get("reason"))), []).append(item)
    rows = sorted(by_reason.items(), key=lambda kv: (
        -len(kv[1]), CLASS_ORDER.index(kv[0][0]) if kv[0][0] in CLASS_ORDER else len(CLASS_ORDER)))
    if len(rows) > MAX_REASON_ROWS:
        rest = [item for _, items in rows[MAX_REASON_ROWS - 1:] for item in items]
        rows = rows[:MAX_REASON_ROWS - 1] + [(("other", "其他原因"), rest)]
    groups = []
    for (cls, reason), items in rows:
        papers = [{"title": str(item.get("title") or item.get("doi") or "未知论文"),
                   "where": " · ".join(str(v) for v in (
                       item.get("journal"), item.get("reason") if cls == "other" else "", item.get("note")) if v),
                   # The page opens in the user's browser from the list (user, 2026-11-08).
                   "doi": str(item.get("doi") or "").strip() if DOI.fullmatch(str(item.get("doi") or "").strip()) else ""}
                  for item in items[:MAX_LISTED_PAPERS]]
        groups.append({"cls": cls, "reason": reason, "count": len(items), "where": _journals(items),
                       "papers": papers, "more": len(items) - len(papers),
                       "open": len(failures) <= open_up_to})
    return groups


def failed_title(content: Any) -> str:
    """What a batch's failed papers did not get, as their section and list say it: the PDF,
    else (a batch of the Markdown or the files alone) those. "未完成" beside "Markdown 未生成"
    did not say it was the PDF (user, 2026-11-17)."""
    return {"markdown": "Markdown 未生成", "supplements": "补充材料未下到"}.get(str(content or ""), "PDF 未下到")


def summary_view(results: Any) -> dict[str, Any] | None:
    """The finished card's lists, from the caller's end-of-batch summary.

    ``groups``: the papers without their main text, by reason (supplements-only
    batches: without their files); ``supplement_groups``: papers whose main text
    was saved but not every supplementary file (content "both"), by reason, all
    closed to keep the card short (user, 2026-11-08); ``markdown_groups``: papers
    saved without the Markdown asked for, the same way (a group of pages from sites not yet
    supported is marked ``unverified``); ``doubt_groups``, ``review_groups``: saved, to look
    over (a Markdown its checks found short; a PDF its first page did not confirm); ``saved``: up to two short
    lines on what was saved and where it came from (no line wraps in the narrow card)."""
    if not isinstance(results, dict):
        return None
    failures = [f for f in results.get("failures") or [] if isinstance(f, dict)]
    shortfalls = [f for f in results.get("supplement_failures") or [] if isinstance(f, dict)]
    no_markdown = [f for f in results.get("markdown_failures") or [] if isinstance(f, dict)]
    # Saved with a Markdown its checks found short: to look over, not failed (user, 2026-11-17).
    doubts = [{**f, "cls": "doubt"} for f in results.get("markdown_doubts") or [] if isinstance(f, dict)]
    # Saved with a PDF its first page did not confirm (PDF 待核对): to look over, not failed (user, 2026-12-11).
    reviews = [{**f, "cls": "doubt"} for f in results.get("pdf_reviews") or [] if isinstance(f, dict)]
    groups = _reason_groups(failures, OPEN_FAILURES_UP_TO)
    supplement_groups = _reason_groups(shortfalls, 0)
    # Saved without their Markdown, by reason, closed as the files' rows (2026-11-15).
    markdown_groups = _reason_groups(no_markdown, 0)
    # Pages from sites not yet supported: their group carries the note and the report
    # buttons (user, 2026-11-16).
    for listed, grouped in ((failures, groups), (no_markdown, markdown_groups)):
        flagged = {(str(f.get("cls")), str(f.get("reason"))) for f in listed if f.get("unverified")}
        for item in grouped:
            if (item["cls"], item["reason"]) in flagged:
                item["unverified"] = True

    content = results.get("content")
    main, files = _count(results.get("main")), _count(results.get("supplements"))
    if content == "supplements":
        first = ([f"Markdown {_count(results.get('markdown'))} 篇"] if "markdown" in results else []) + [f"补充材料 {files} 个"]
        none_listed = _count(results.get("no_supplements"))
        if none_listed:
            first.append(f"{none_listed} 篇没有补充材料")
    else:
        # A batch of the Markdown alone counts its packages.
        first = [f"{'Markdown' if content == 'markdown' else 'PDF'} {main} 篇"] + (
            [f"Markdown {_count(results.get('markdown'))} 篇"] if "markdown" in results and content != "markdown" else []) + (
            [f"补充材料 {files} 个"] if content == "both" else [])
    details = results.get("source_details") if isinstance(results.get("source_details"), dict) else {}
    sources = [f"{s[0]} {_count(s[1])}" + (f"（{details[s[0]]}）" if details.get(s[0]) else "")
               for s in results.get("sources") or [] if isinstance(s, list) and len(s) == 2 and _count(s[1])]
    saved = [" · ".join(first)] + ([" · ".join(sources)] if sources and content != "supplements" else [])
    return {"groups": groups, "supplement_groups": supplement_groups, "supplement_missing": len(shortfalls),
            "markdown_groups": markdown_groups, "markdown_missing": len(no_markdown),
            "doubt_groups": _reason_groups(doubts, 0), "markdown_doubtful": len(doubts),
            "review_groups": _reason_groups(reviews, 0), "pdf_to_review": len(reviews),
            "failed_title": failed_title(content), "saved": saved}


OPEN_DOWNLOAD = "开放下载"
# Behind 重试 (user, 2026-11-24): the papers held for a later try, by why, as the card says them.
RETRY_GROUPS = (("no_access", "换学校再试 · 没权限"), ("unexplained", "最后再试一次 · 原因不明"), ("blocked", "被网站拦截"),
                ("login", "登录后继续 · 学校登录已过期"))
# Behind 剩余: the paper being downloaded, then the waiting ones by lane.
LEFT_GROUPS = (("now", "正在下载"), ("school", "排队等机构下载"), ("open", "开放下载还没查"))


def paper_lists(listed: Any, state: dict[str, Any] | None, holds: bool = True) -> dict[str, Any]:
    """The lists behind the card's 成功, 失败, 重试 and 剩余, from the batch's papers (``sync_papers``).

    ``ok``: by the way each came (开放下载, its sources in brackets; 机构下载), a paper
    opening its PDF by ``index``; ``failed``: by reason as on the finished card, a paper
    opening its article page, then the saved papers missing supplementary files, by reason
    (``supplement`` groups; ``count`` the failed papers only, ``supplement_count`` these); ``left``: the paper being downloaded, those waiting for the
    institutional download and those open access has not checked yet. Each list has its
    ``count`` and groups, the first one open. Empty for another batch's papers. ``holds`` false (neither
    失败后自动重试 nor 没权限时换下一所学校 on, the card without 重试): no 重试 list, each paper where its state puts it."""
    if not isinstance(listed, dict) or not state or listed.get("batch_id") != state.get("batch_id"):
        return {}
    papers = sorted((p for p in (listed.get("papers") or {}).values() if isinstance(p, dict)),
                    key=lambda p: _count(p.get("index")))
    current = str(state.get("current") or "").lower() if state.get("status") == "running" else ""
    # The papers the caller holds for a later try, by DOI (its ``later``): behind 重试, not 失败 nor 剩余 (user, 2026-11-24).
    later = (state.get("later") if holds and state.get("status") == "running" and isinstance(state.get("later"), dict)
             else {})
    held = {doi.lower(): kind for kind, dois in (later.get("papers") or {}).items() for doi in dois}
    held_paper = lambda paper: str(paper.get("doi") or "").lower() in held  # noqa: E731

    def row(paper: dict[str, Any], *where: Any) -> dict[str, Any]:
        doi = str(paper.get("doi") or "").strip()
        return {"index": _count(paper.get("index")), "where": " · ".join(str(w) for w in where if w),
                "title": str(paper.get("title") or doi or f"第 {_count(paper.get('index'))} 篇"),
                "doi": doi if DOI.fullmatch(doi) else ""}

    def group(label: str, rows: list[dict[str, Any]]) -> dict[str, Any]:
        return {"label": label, "count": len(rows), "papers": rows[:MAX_LISTED_PAPERS],
                "more": max(0, len(rows) - MAX_LISTED_PAPERS), "open": False}

    def first_open(groups: list[dict[str, Any]]) -> dict[str, Any]:
        for at, item in enumerate(groups):
            item["open"] = at == 0
        return {"count": sum(item["count"] for item in groups), "groups": groups}

    # A batch of the supplementary files alone: by what each got, not by the way its PDF came (they showed as 开放下载 ·
    # 开放获取, 2026-11-16); a 接着下's other batches' papers by the way they came beside them (Windows, 2026-12-10: the
    # PDF its first batch saved was left out of 成功).
    files_alone = [p for p in papers if p.get("state") == "ok" and "supplements_saved" in p]
    by_way: dict[str, list[dict[str, Any]]] = {}
    for paper in papers:
        if paper.get("state") == "ok" and "supplements_saved" not in paper:
            by_way.setdefault(str(paper.get("via") or OPEN_DOWNLOAD), []).append(paper)
    got = [row(p, p.get("journal")) for p in files_alone if _count(p.get("supplements_saved"))]
    none = [row(p, p.get("journal"), "没有补充材料") for p in files_alone if not _count(p.get("supplements_saved"))]
    saved = [group(label, rows) for label, rows in (("补上补充材料", got), ("没有补充材料（已核对）", none)) if rows]
    for way, items in sorted(by_way.items(), key=lambda kv: -len(kv[1])):
        details: dict[str, int] = {}
        for paper in items:
            if paper.get("detail"):
                details[paper["detail"]] = details.get(paper["detail"], 0) + 1
        label = way + ("（" + "、".join(f"{name} {n}" for name, n in details.items()) + "）" if details else "")
        # 机构下载's detail: the saved school it went through, when not the default one (没权限时换下一所学校).
        saved.append(group(label, [row(p, p.get("journal"), (p.get("detail") or "开放获取") if way == OPEN_DOWNLOAD
                                       else str(p.get("detail") or "")) for p in items]))

    # A batch of the Markdown alone fails a paper for its Markdown: a site not yet supported's
    # note stands in for the journal, as on the finished card (user, 2026-11-16).
    asked = state.get("batch_content") or state.get("content")  # the batch's, not the running article's
    markdown_alone = asked == "markdown"

    def site_note(paper: dict[str, Any]) -> dict[str, Any]:
        note = str(paper.get("markdown_note") or "")
        return {"note": note, "journal": "" if note else paper.get("journal")}

    failed_papers = [p for p in papers if p.get("state") == "failed" and not held_paper(p)]
    failed = _reason_groups([{**p, **(site_note(p) if markdown_alone else {"note": ""})} for p in failed_papers], 0)
    for item in failed:
        item.update(label=item["reason"])
    # As on the finished card, while the batch runs too (user, 2026-11-11).
    short = _reason_groups([{**p, "cls": p["supplement_cls"], "reason": p["supplement_reason"], "note": ""}
                            for p in papers if p.get("state") == "ok" and p.get("supplement_reason")], 0)
    for item in short:
        item.update(label=item["reason"], supplement=True)
    # Saved without the Markdown asked for, after the supplementary files (user, 2026-11-16).
    no_markdown = [p for p in papers if p.get("state") == "ok" and p.get("markdown_reason")]
    markdown = _reason_groups([{**p, "cls": p.get("markdown_cls"), "reason": p["markdown_reason"], **site_note(p)}
                               for p in no_markdown], 0)
    for item in markdown:
        item.update(label=item["reason"], markdown=True)
    # Saved with a Markdown its checks found short, last: to look over (user, 2026-11-17).
    doubt = _reason_groups([{**p, "cls": "doubt", "reason": p["markdown_doubt_reason"], "note": p.get("markdown_doubt_note") or ""}
                            for p in papers if p.get("state") == "ok" and p.get("markdown_doubt_reason")], 0)
    for item in doubt:
        item.update(label=item["reason"], doubt=True)
    # The groups of pages from sites not yet supported: the window's note and report buttons.
    unverified = {(str(p.get("markdown_cls") if p.get("state") == "ok" else p.get("cls")),
                   str(p.get("markdown_reason") if p.get("state") == "ok" else p.get("reason")))
                  for p in (no_markdown + (failed_papers if markdown_alone else []))
                  if p.get("markdown_host") and not p.get("markdown_saved")}
    for item in (failed if markdown_alone else []) + markdown:
        if (item["cls"], item["reason"]) in unverified:
            item["unverified"] = True

    waiting: dict[str, list[dict[str, Any]]] = {key: [] for key, _ in LEFT_GROUPS}
    for paper in papers:
        if paper.get("state") not in ("open", "school") or held_paper(paper):
            continue
        now = bool(current) and str(paper.get("doi") or "").lower() == current
        way = "机构下载" if paper["state"] == "school" else OPEN_DOWNLOAD
        waiting["now" if now else paper["state"]].append(row(paper, paper.get("journal"), way if now else ""))
    left = [group(label, waiting[key]) for key, label in LEFT_GROUPS if waiting[key]]
    # Left undone by the stop: on their own, and once the batch is over with whatever still
    # waited (user, 2026-11-16).
    stopped = [row(p, p.get("journal")) for p in papers if p.get("state") == "stopped"]
    if state.get("status") != "running":
        undone = [p for item in left for p in item["papers"]]
        left = []
        if stopped or state.get("status") == "cancelled":
            stopped = undone + stopped
        elif undone:
            left = [group("未处理", undone)]
    if stopped:
        left.append(group("已终止，未处理", stopped))
    missing = first_open(failed + short + markdown + doubt)
    missing.update(count=sum(item["count"] for item in failed), supplement_count=sum(item["count"] for item in short),
                   markdown_count=sum(item["count"] for item in markdown), doubt_count=sum(item["count"] for item in doubt),
                   failed_title=failed_title(asked))
    retry = []
    for kind, label in RETRY_GROUPS:
        rows = [row(p, p.get("journal")) for p in papers if held.get(str(p.get("doi") or "").lower()) == kind]
        at = later.get("blocked_at")
        timed = kind == "blocked" and isinstance(at, (int, float)) and not isinstance(at, bool) and at > 0
        if rows:
            retry.append(group(f"{time.strftime('%H:%M', time.localtime(at))} 再试 · {label}" if timed else label, rows))
    return {"ok": first_open(saved), "failed": missing, "left": first_open(left), "retry": first_open(retry)}


# The longest publisher name the hourly-limit notice keeps on one line, in zh and en,
# with a limit of 1000 and 23:59 (measured in the capsule: "Copernicus", 2026-11-12).
HOLD_NAME_MAX = 10


def _hourly_hold(state: dict[str, Any], now: float) -> tuple[str, int | None, str] | None:
    """The hourly limit the user set per publisher holding the school's downloads:
    (publisher, limit, "HH:MM" it goes on), until that time (2026-11-12)."""
    raw = state.get("hourly_wait")
    if not isinstance(raw, dict):
        return None
    until, limit = raw.get("until"), raw.get("limit")
    if not isinstance(until, (int, float)) or isinstance(until, bool) or until <= now:
        return None
    limit = limit if isinstance(limit, int) and not isinstance(limit, bool) and limit > 0 else None
    return str(raw.get("publisher") or ""), limit, time.strftime("%H:%M", time.localtime(until))


def _lane_hold(state: dict[str, Any], now: float) -> list[tuple[str, str]] | None:
    """The batch's lane held by the hourly limit, no paper waiting in place (并行下载: the publishers' papers put back,
    nothing downloading): each other publisher held and the "HH:MM" it goes on, after the one ``_hourly_hold`` names;
    None for a paper's own hold (one after another)."""
    raw = state.get("hourly_wait")
    if not isinstance(raw, dict) or raw.get("lane") is not True:
        return None
    others = []
    for entry in raw.get("others") or []:
        until = entry.get("until") if isinstance(entry, dict) else None
        if str(entry.get("publisher") or "") and isinstance(until, (int, float)) and not isinstance(until, bool) and until > now:
            others.append((str(entry["publisher"]), time.strftime("%H:%M", time.localtime(until))))
    return others


def _later(state: dict[str, Any], left: int) -> dict[str, Any] | None:
    """The papers the caller holds for a later try (user, 2026-11-23): 重试 on the running card, its list by why; at most
    those not done (a paper just counted may still be said held). None when none (an older PaperSearch's state)."""
    raw = state.get("later")
    if not isinstance(raw, dict):
        return None
    counts = {kind: _count(raw.get(kind)) for kind in ("no_access", "unexplained", "blocked", "login")}
    held = min(sum(counts.values()), left)
    if not held:
        return None
    at = raw.get("blocked_at")
    timed = counts["blocked"] and isinstance(at, (int, float)) and not isinstance(at, bool) and at > 0
    # When the paused publisher's papers are tried again ("16:58 再试"), the earliest of several.
    return {"total": held, **counts, "blocked_at": time.strftime("%H:%M", time.localtime(at)) if timed else ""}


def _seconds(value: Any) -> int:
    return value if isinstance(value, int) and not isinstance(value, bool) and 0 < value < 3600 else 0


def _code(value: Any) -> str:
    return value if isinstance(value, str) and re.fullmatch(r"[a-z][a-z0-9_]{0,63}", value) else ""


def _switch_note(state: dict[str, Any], now: float) -> str:
    """"换红木兰大学再试" for a few seconds once the batch tries its papers without access with another saved school
    (user, 2026-11-23: on the card's line under its title, in place of the counts and the time)."""
    raw = state.get("switch_note")
    if not isinstance(raw, dict) or not str(raw.get("school") or ""):
        return ""
    at = raw.get("at")
    if not isinstance(at, (int, float)) or isinstance(at, bool) or not 0 <= now - at < SWITCH_SECONDS:
        return ""
    return f"换{raw['school']}再试"


#: A file arriving is shown once it has taken this long (a small one comes and goes unshown), and said to have
#: stopped once no byte has come for this long (user, 2026-11-26).
TRANSFER_SHOWN_SEC = 3
TRANSFER_STALLED_SEC = 20


def _megabytes(count: float) -> str:
    value = count / (1024 * 1024)
    return f"{value:.0f}" if value >= 100 else f"{value:.1f}"


def transfer_view(raw: Any, now: float) -> dict[str, Any] | None:
    """The card's row for a file arriving (progress_reporter.Transfer), or None while there is none or it is
    new: what it is (PDF, or which supplementary file of how many), its share of its size (None when the site
    gave none), what has come in MB, and whether it has stopped (nothing for TRANSFER_STALLED_SEC; ``said``
    says so on hover). Numbers only on the card, the same in every language (user, 2026-11-26)."""
    if not isinstance(raw, dict):
        return None
    try:
        started, at = float(raw["started"]), float(raw["at"])
        done, size = max(0, int(raw.get("done") or 0)), max(0, int(raw.get("size") or 0))
    except (KeyError, TypeError, ValueError):
        return None
    if now - started < TRANSFER_SHOWN_SEC:
        return None
    known = 0 < size and done <= size  # a compressed answer may bring more than its stated size
    quiet = max(0.0, now - at)
    kind = "supplement" if raw.get("kind") == "supplement" else "pdf"
    index, count = _count(raw.get("index")), _count(raw.get("count"))
    stalled = quiet >= TRANSFER_STALLED_SEC
    return {"kind": kind, "label": "PDF" if kind == "pdf" else (f"{index}/{count}" if index and count else ""),
            "share": round(100 * done / size, 1) if known else None,
            "amount": f"{_megabytes(done)} / {_megabytes(size)} MB" if known else f"{_megabytes(done)} MB",
            "stalled": stalled, "said": f"{int(quiet)} 秒没有新数据" if stalled else "",
            "name": str(raw.get("name") or "")[:120]}


def _step(state: dict[str, Any]) -> tuple[dict[str, Any] | None, tuple[str, ...]]:
    """A running paper's step on the card (None: none to show) and the steps it is among, from its part and stage."""
    part_key = str(state.get("part") or "")
    stage = str(state.get("stage") or "")
    if part_key == "markdown":
        # Its steps as a PDF's are shown, up to the page's read (it had none, 2026-11-16).
        if state.get("page_reading"):
            return {"index": 2, "label": "读全文网页"}, MARKDOWN_STEPS
        if stage == "access_ready":
            return {"index": 2, "label": "全文网页已读取"}, MARKDOWN_STEPS
        if stage in STAGE_STEP and STAGE_STEP[stage][0] <= 1:
            index, label = STAGE_STEP[stage]
            return {"index": index, "label": label}, MARKDOWN_STEPS
        return None, MARKDOWN_STEPS
    if part_key == "supplements":
        found = state.get("supplements_total")
        label = (f"补充材料 {_count(state.get('supplements_saved'))}/{found}"
                 if isinstance(found, int) else "查找补充材料")
        return {"index": 4, "label": label}, STEPS
    if part_key == "main" and stage in STAGE_STEP:
        index, label = STAGE_STEP[stage]
        return {"index": index, "label": label}, STEPS
    return None, STEPS


def _prompt(item: dict[str, Any], now: float, more: int) -> dict[str, Any]:
    """What a reminder asks of the user, short (the capsule's words), with its countdown; ``more``: the others."""
    message = str(item.get("message") or "请查看浏览器，可能需要手动操作")
    # The surrounding SSO/verification stage is not evidence of the action
    # being requested. In particular, an idle page is not a school login.
    short = ("页面暂时无进展" if "无进展" in message or "没有进展" in message else
             "请选择学校" if "选择学校" in message else
             "请登录学校" if "登录" in message else
             "请完成验证" if "验证" in message else "需要你处理")
    if message.startswith("学校登录页只能用") and "扫码登录" in message:
        app = message.split("只能用", 1)[1].split("扫码登录", 1)[0]
        short = {"微信": "请用微信扫码", "企业微信": "请用企业微信扫码", "钉钉": "请用钉钉扫码"}.get(app, "请在浏览器扫码登录")
    elif message == "学校登录页只能用短信验证码登录，请在浏览器窗口完成。":
        short = "请用短信验证码登录"
    elif message == "学校登录页需要扫码或短信验证，请在浏览器窗口完成。":
        short = "请完成扫码或短信验证"
    deadline = item.get("deadline")
    remaining = (max(0, int(deadline - now))
                 if isinstance(deadline, (int, float)) and not isinstance(deadline, bool) else None)
    ways = [str(way) for way in item.get("ways") or [] if str(way)]
    if ways:
        short = "选择登录方式"  # picked in the window itself (user, 2026-11-29)
    prompt = {"message": message, "short": short, "more": more,
              "remaining": fmt_clock(remaining) if remaining is not None else "",
              "login": short in ("请登录学校", "选择登录方式") or message.startswith("学校登录页")}
    if ways:
        prompt.update(ways=ways, school=str(item.get("school") or ""))
    return prompt


def _notice(state: dict[str, Any], now: float) -> str:
    """The download's answer to a click on this paper, for NOTICE_SECONDS."""
    raw = state.get("notice")
    if isinstance(raw, dict) and str(raw.get("current") or "") == str(state.get("current") or ""):
        try:
            if now - float(raw.get("at") or 0) < NOTICE_SECONDS:
                return str(raw.get("text") or "")
        except (TypeError, ValueError):
            pass
    return ""


def _papers(state: dict[str, Any], attention: list[dict[str, Any]], now: float) -> list[dict[str, Any]]:
    """并行下载 (user, 2026-11-29): the papers downloading at once, a row each on the card from two on (one alone is
    the card's own paper): its journal and title, its step, the file arriving or its line, the download's answer to a
    click, and what it asks of the user (``ask``). The one asking first, the others in their windows' order, so that a
    row stays where it is while its paper runs."""
    raw = state.get("papers")
    if not isinstance(raw, dict) or len(raw) < 2:
        return []
    rows = []
    for window, paper in sorted(raw.items(), key=lambda item: int(item[0]) if str(item[0]).isdigit() else 0):
        if not isinstance(paper, dict):
            continue
        current = str(paper.get("current") or "")
        asking = [item for item in attention if current and str(item.get("current") or "").lower() == current.lower()]
        step, steps = (None, STEPS) if asking else _step(paper)
        journal, publisher = str(paper.get("journal") or ""), str(paper.get("publisher") or "")
        transfer = None if asking else transfer_view(paper.get("transfer"), now)
        rows.append({
            "window": str(window), "current": current, "title": str(paper.get("title") or ""),
            "journal": journal or publisher.removeprefix("site:") or current,
            "step": step, "steps": list(steps), "transfer": transfer,
            # Neither a step nor a file: what it is doing ("没权限，换××"), without the part the card's line names.
            "line": "" if asking or step or transfer else str(paper.get("phase") or "")
                    or STAGE_TEXT.get(str(paper.get("stage") or ""), ""),
            "notice": _notice(paper, now),
            "ask": _prompt(asking[-1], now, len(asking) - 1) if asking else None,
        })
    return sorted(rows, key=lambda row: row["ask"] is None)


def view(state: dict[str, Any] | None, now: float) -> dict[str, Any]:
    """Everything the capsule shows for one snapshot of the progress file.

    ``now`` is ``time.time()``. ``mode`` is idle, running, attention (a step
    needs the user) or done; ``tone`` colours the capsule."""
    if not state:
        return {"mode": "idle"}
    status = str(state.get("status") or "")
    running = status == "running"
    total = _count(state.get("total"))
    done = _count(state.get("done"))
    done = min(total, done) if total else done
    ok, bad = _count(state.get("success")), _count(state.get("failed"))
    # Papers the stop left undone: told apart from the failed ones (user, 2026-11-16). They come apart, counted done and
    # not failed (Windows, 2026-12-10: subtracted here from a count that came without them, the card said 3 失败).
    results = state.get("results") if isinstance(state.get("results"), dict) else {}
    stopped = 0 if running else _count(results.get("stopped_count"))
    attention = attention_items(state) if running else []
    awaiting = bool(state.get("awaiting_next"))
    # Publishers whose school login stopped working mid-batch, held by the caller:
    # a line and a button to go on with them once the user is back (2026-11-15).
    held = [{"key": str(entry.get("key")), "name": str(entry.get("name") or entry.get("key")).removeprefix("site:"),
             "count": int(entry.get("count") or 0)}
            for entry in (state.get("held") or []) if running and isinstance(entry, dict) and entry.get("key")]
    # Nothing else left: the batch waits for the user, which the collapsed capsule says
    # too, not the last paper as if it still ran (user, 2026-11-15).
    held_wait = bool(held) and awaiting and not attention and bool(state.get("held_wait"))

    if attention:
        mode, tone, headline = "attention", "warn", "需要你操作"
    elif held_wait:
        mode, tone, headline = "running", "warn", "需要你操作"
    elif running:
        mode, tone, headline = "running", "accent", "下载中"
    elif status == "cancelled":
        mode, tone, headline = "done", "warn", "已终止任务"
    elif status == "interrupted":
        mode, tone, headline = "done", "warn", "下载中断"
    elif ok == 0 and bad > 0:
        mode, tone, headline = "done", "bad", "下载未成功"
    elif bad > 0:
        mode, tone, headline = "done", "warn", "下载结束，部分失败"
    else:
        mode, tone, headline = "done", "ok", "下载完成"

    part_key = str(state.get("part") or "")
    papers = _papers(state, attention, now) if running and not awaiting else []
    # Papers listed: what the batch fetches, not the part one of them is at.
    if running and not awaiting and part_key in PARTS and not papers:
        part = CONTENT_LABELS[part_key]
    else:
        part = content_label(str(state.get("content") or "main"), bool(state.get("markdown")))
    # Before any publisher (the caller's open-access stretch), the channel stands in.
    publisher = str(state.get("publisher") or "") or str(state.get("channel") or "")
    journal = str(state.get("journal") or "")
    # A site without rules of its own runs under "site:<domain>" (publishers/site.py), a name never shown: its journal
    # names it, else its domain (user, 2026-11-24: "site:bristoluniversitypressdigital.com" on the capsule, often).
    if publisher.startswith("site:"):
        publisher = journal or publisher[len("site:"):]
    current = str((attention[-1].get("current") if attention else "") or state.get("current") or "")
    title = str(state.get("title") or "")
    if held_wait:
        publisher = journal = current = title = ""  # the last paper is over

    step, steps = _step(state) if running and not attention and not awaiting else (None, STEPS)

    started = _time(state.get("started_at"))
    ended = now if running else _time(state.get("finished_at"))
    elapsed = fmt_clock(ended - started) if started is not None and ended is not None else ""

    prompt = _prompt(attention[-1], now, len(attention) - 1) if attention else None
    notice = _notice(state, now)
    # Held by the hourly limit the user set: the capsule and the card say so, and that
    # it is the user's setting, not the publisher's (2026-11-12).
    line = status_text(state, running) if running else ""
    hold = _hourly_hold(state, now) if running and not attention else None
    if hold:
        name, limit, resume = hold
        # The phase recorded with the hold says it again below the notice; a line of
        # the other lane (open download) stays (2026-11-13).
        if line == str(state["hourly_wait"].get("phase") or ""):
            line = ""
        part, publisher = "已达每小时上限", f"{resume} 继续"
        # One line on the card in either language: a longer publisher name (or a site's
        # host) is left out; the status line above already says what holds.
        name = name if len(name) <= HOLD_NAME_MAX else ""
        # The hour is over then and the count starts again (2026-11-13).
        notice = (f"{name} 已达设置的每小时 {limit} 篇，{resume} 重新计数" if name and limit
                  else f"已达设置的每小时 {limit} 篇，{resume} 重新计数" if limit
                  else f"已达设置的每小时上限，{resume} 重新计数")
        others = _lane_hold(state, now)
        if others is not None:
            # The lane's papers wait, none in place (并行下载): the publishers held in the paper's place, the others'
            # times on its line; not the last paper downloaded, as if it still ran (Windows, 2026-12-10: "已完成 1/3 篇，
            # 等待下一篇" and nothing else for an hour).
            title = "、".join([hold[0], *(other for other, _ in others)])
            journal = current = ""
            line = " · ".join(f"{other} {at} 继续" for other, at in others)

    return {
        "mode": mode, "tone": tone, "headline": headline,
        # The collapsed capsule of a finished task: "完成 38/40", "已终止 12/40".
        "finished": {"cancelled": "已终止", "interrupted": "已中断"}.get(status, "完成"),
        "done": done, "total": total, "pct": round(100 * done / total) if total else 0,
        "ok": ok, "bad": bad, "left": max(0, total - done) if running and total else None,
        "stopped": stopped,
        "part": part, "publisher": publisher,
        # A journal named as its publisher (Science, JAMA, BMJ, PNAS) once (user, 2026-11-23).
        # A paper named otherwise than by a DOI (CNKI's cnki:<export id>): its kind and journal as the batch's list gave
        # them ("博士论文 · 青木兰大学"), not the site (user, 2026-12-06).
        "where": journal if journal and current and not DOI.fullmatch(current)
                 else " · ".join(v for v in (journal, "" if publisher.casefold() == journal.casefold() else publisher) if v),
        "title": title, "current": current,
        "run_id": str(state.get("run_id") or ""),
        "step": step, "steps": list(steps), "line": line,
        "transfer": transfer_view(state.get("transfer"), now) if running and not attention and not awaiting and not hold else None,
        "papers": papers,
        "elapsed": elapsed, "attention": prompt, "notice": notice, "hold": bool(hold),
        "completion_detail": str(state.get("phase") or "")
            if not running and state.get("stage") == "supplements_checked" else "",
        "summary": summary_view(state.get("results")) if mode == "done" else None,
        "actions": running and bool(current) and not awaiting,
        # This paper has a download browser to show: not in the caller's open-access stretch
        # (its channel), which opens none; between papers too once the window knows the
        # browser's processes, to raise it itself (2026-11-16).
        "browser": running and bool(current) and not state.get("channel")
                   and (not awaiting or bool(state.get("browser_pid") or state.get("browser_pids"))),
        "stop_left": max(0, total - done - 1),
        "held": held, "held_wait": held_wait,
        "later": _later(state, max(0, total - done)) if running else None,
        "switch_note": _switch_note(state, now) if running else "",
        # The batch waits only this long on the user (they seemed away; server.school_download), said on its prompt.
        "away": _seconds(state.get("away")) if running else 0,
        # Why the school's sign-in is not filled in this time (PaperSearch says it; server._login_off), a code.
        "login_off": _code(state.get("login_off")) if running else "",
        "folder": bool(state.get("output_dir")),
    }


# --- window plumbing shared by both windows -------------------------------
def _lock_path():
    from .progress_reporter import progress_path

    return progress_path().parent / "bar.pid"


_WINDOW_CLAIM: Any = None


def claim_window() -> bool:
    """Hold the progress window's lock file for this process's life; False when another
    window holds it. Two downloads asking for a window at the same moment each started
    one (``bar.pid`` is written only once a window is up): three windows showed the same
    batch (Windows, 2026-11-16). A window that cannot claim it closes at once."""
    global _WINDOW_CLAIM
    if _WINDOW_CLAIM is not None:
        return True
    try:
        path = _lock_path().with_name("bar.lock")
        path.parent.mkdir(parents=True, exist_ok=True)
        handle = open(path, "a+b")
    except OSError:
        return True  # no lock file to hold: as before, the pid file alone guards
    try:
        if os.name == "nt":
            import msvcrt

            handle.seek(0)
            msvcrt.locking(handle.fileno(), msvcrt.LK_NBLCK, 1)
        else:
            import fcntl

            fcntl.flock(handle.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
    except OSError:
        handle.close()
        return False
    _WINDOW_CLAIM = handle
    return True


def release_window_claim() -> None:
    global _WINDOW_CLAIM
    if _WINDOW_CLAIM is not None:
        try:
            _WINDOW_CLAIM.close()
        except OSError:
            pass
        _WINDOW_CLAIM = None


def write_window_lock() -> None:
    """Mark this process as the open progress window (ensure_progress_bar reads it)."""
    try:
        lock = _lock_path()
        lock.parent.mkdir(parents=True, exist_ok=True)
        lock.write_text(str(os.getpid()), encoding="utf-8")
    except Exception:
        pass


def release_window_lock() -> None:
    try:
        lock = _lock_path()
        if lock.exists() and lock.read_text(encoding="utf-8").strip() == str(os.getpid()):
            lock.unlink()
    except Exception:
        pass


def dark_mode() -> bool:
    """Whether the OS uses a dark appearance (macOS / Windows); light otherwise."""
    import subprocess

    try:
        if sys.platform == "darwin":
            out = subprocess.run(["defaults", "read", "-g", "AppleInterfaceStyle"],
                                 capture_output=True, text=True, timeout=2).stdout
            return out.strip().lower() == "dark"
        if os.name == "nt":
            import winreg

            key = winreg.OpenKey(winreg.HKEY_CURRENT_USER,
                                 r"Software\Microsoft\Windows\CurrentVersion\Themes\Personalize")
            return winreg.QueryValueEx(key, "AppsUseLightTheme")[0] == 0
    except Exception:
        pass
    return False


def batch_folder(listed: Any, state: dict[str, Any] | None) -> str:
    """The folder the window's 文件夹 opens: the running batch's download folder (its
    papers file says it), else the task's folder. Each article's visit records its own
    folder as the task's, and the button opened the last paper's (Windows, 2026-11-16)."""
    state = state or {}
    if (isinstance(listed, dict) and listed.get("batch_id") and listed.get("batch_id") == state.get("batch_id")
            and isinstance(listed.get("folder"), str) and listed["folder"]):
        return listed["folder"]
    return str(state.get("output_dir") or "")


def open_folder(path: str) -> bool:
    """Open a folder in Finder / Explorer; False when it is missing."""
    if not path or not os.path.isdir(path):
        return False
    return _open(path)


def reveal_file(path: str) -> bool:
    """Show a file selected in its folder (Finder / Explorer); False when it is missing."""
    if not path or not os.path.isfile(path):
        return False
    if sys.platform.startswith("linux"):
        return _open(os.path.dirname(path))  # file managers differ in selecting a file
    try:
        import subprocess

        if os.name == "nt":
            # Explorer reads "/select," and the quoted path as one argument.
            subprocess.Popen(f'explorer /select,"{os.path.normpath(path)}"')
        else:
            subprocess.Popen(["open", "-R", path], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        return True
    except Exception:
        return False


def _open(path: str) -> bool:
    try:
        if os.name == "nt":
            os.startfile(path)  # type: ignore[attr-defined]
        else:
            import subprocess

            opener = "open" if sys.platform == "darwin" else "xdg-open"
            subprocess.Popen([opener, path], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        return True
    except Exception:
        return False
