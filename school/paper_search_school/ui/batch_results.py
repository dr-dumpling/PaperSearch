"""The end-of-batch summary PaperSearch sends the progress window, checked and bounded (``_batch_results``), and the
failure classes and reasons as the window says them now, older ones mapped (moved out of progress_reporter.py, which is
on the must-split list, 2026-12-11)."""

from __future__ import annotations

import html
import os
import re
import time
from datetime import datetime
from typing import Any


# The five failure classes (PaperSearch's failureClass.ts; docs/contracts/failure-reasons.zh.md), and the eight before
# 2026-11-22 as they map to them (a PaperSearch older than this backend may still send those).
FAILURE_CLASSES = ("no_access", "user_side", "external", "unsupported", "unexplained")
_OLD_CLASSES = {"school_side": "external", "publisher_or_network": "external", "article_or_site": "external",
                "adaptation": "unsupported"}


def _failure_class(value: Any) -> str:
    value = _OLD_CLASSES.get(value, value) if isinstance(value, str) else value
    return value if value in FAILURE_CLASSES else "unexplained"


# The reasons' wordings merged on 2026-12-11 (docs/contracts/failure-reasons.zh.md), the old ones as they map to them (a
# PaperSearch older than this backend may still send those).
_OLD_REASONS = {
    "学校没有订阅": "学校没有权限", "出版社没开通本校": "学校没有权限",
    "浏览器被关闭": "浏览器被关或占用", "浏览器被占用": "浏览器被关或占用",
    "密码被学校拒绝": "学校账号有问题", "账号被锁或密码过期": "学校账号有问题",
    "附录仓储拒绝访问": "被网站拦截", "出版社网站出错": "网站出错", "学校登录系统出错": "网站出错",
    "学校登录中途失效": "学校登录已过期", "DOI 查不到": "查不到这篇", "知网里没检索到": "查不到这篇",
    "网站给的不是 PDF": "网站没有 PDF", "只有 CAJ 格式": "网站没有 PDF",
    "只在其他平台提供": "网站暂未适配", "附录暂未适配": "网站暂未适配", "网站暂不支持转换": "网站暂未适配",
    "没取到 PDF": "没拿到 PDF", "拿错 PDF": "没拿到 PDF", "没法确认 PDF": "PDF 待核对",
    "页面或浏览器卡住": "中途卡住", "没进入学校登录页": "中途卡住", "文章页没存下来": "中途卡住",
    "网页只有摘要": "网页没有全文", "文章页没有正文": "网页没有全文", "没有可转换的全文": "网页没有全文",
    "图片没下载成功": "图或表没取到", "表格没取到": "图或表没取到", "内容不完整": "图或表没取到",
}


def _reason(value: Any) -> str:
    """A failure's reason for the window, an old wording as it is said now."""
    text = _display_text(value)
    return _OLD_REASONS.get(text, text)

_RESULT_CONTENTS = ("main", "supplements", "both", "markdown")
# A bound against malformed input only: a batch has no limit since 7a38a068 (user, 2026-11-17). Left at its old 1000,
# a batch's papers after the 1000th were left out of the lists (user, 2026-11-21: 失败 1 on the card, the list empty,
# the failed paper the 1211th of 1551; 成功 and 剩余 stopped at 1000 too).
_MAX_BATCH_PAPERS = 100_000
_MAX_RESULT_TEXT = 300


def _display_text(value: Any) -> str:
    """A caller's text for the window: plain, one line, bounded.

    Crossref's titles and journals can keep HTML entities ("Arthritis &amp; Rheumatology")
    and markup ("<i>Glossostemon bruguieri</i>"); the card shows plain text."""
    if not isinstance(value, str):
        return ""
    return " ".join(re.sub(r"<[^<>]{1,40}>", "", html.unescape(value)).split())[:_MAX_RESULT_TEXT]


def _batch_results(raw: Any) -> dict[str, Any] | None:
    """The caller's end-of-batch summary, checked and bounded for the window.

    Wire shape (PaperSearch writes it, the window only lays it out):
    ``content``; ``folder`` (the batch's download folder, absolute);
    ``started`` (epoch seconds the batch began); ``stopped``; ``stopped_count`` (papers the stop left undone, not failed);
    ``main`` (main texts saved), ``supplements`` (attachment files saved),
    ``no_supplements`` (pages that listed none); ``markdown`` (papers whose Markdown was
    saved, when the batch asked for it beside the PDF or the files); ``sources`` ([label, count]);
    ``source_details`` ([label, text]: a label's sources, shown in brackets after its count);
    ``failures`` ([{cls, reason, title, journal, doi, note}]) with ``cls`` one
    of FAILURE_CLASSES and a short ``reason`` text; ``supplement_failures``, the
    same for papers whose main text was saved but not every supplementary file
    (content "both"); ``markdown_failures``, the same for papers saved without the
    Markdown the batch asked for. A failure from a site not yet supported adds
    ``unverified`` (true), its ``note`` saying where it fell short. A reason in a wording
    merged since (``_OLD_REASONS``) is said as now. ``markdown_doubts`` ([{reason, note, title,
    journal, doi}]): saved with a Markdown its checks found short; ``pdf_reviews`` (the same):
    saved with a PDF its first page did not confirm (PDF 待核对). Anything else is dropped.
    """
    if not isinstance(raw, dict):
        return None

    def count(value: Any) -> int:
        return value if isinstance(value, int) and not isinstance(value, bool) and 0 <= value <= 1_000_000 else 0

    text = _display_text
    summary: dict[str, Any] = {
        "content": raw.get("content") if raw.get("content") in _RESULT_CONTENTS else "main",
        "main": count(raw.get("main")),
        "supplements": count(raw.get("supplements")),
        "no_supplements": count(raw.get("no_supplements")),
        **({key: count(raw.get(key)) for key in ("markdown", "stopped_count") if key in raw}),
        "sources": [[text(s[0]), count(s[1])] for s in (raw.get("sources") or [])[:8]
                    if isinstance(s, list) and len(s) == 2 and text(s[0]) and count(s[1])]
        if isinstance(raw.get("sources"), list) else [],
        "source_details": {text(s[0]): text(s[1]) for s in (raw.get("source_details") or [])[:8]
                           if isinstance(s, list) and len(s) == 2 and text(s[0]) and text(s[1])}
        if isinstance(raw.get("source_details"), list) else {},
        "failures": [],
        "supplement_failures": [],
        "markdown_failures": [],
        "stopped": raw.get("stopped") is True,
    }
    for key in ("failures", "supplement_failures", "markdown_failures"):
        listed = raw.get(key)
        for item in (listed if isinstance(listed, list) else [])[:_MAX_BATCH_PAPERS]:
            if not isinstance(item, dict) or not text(item.get("reason")):
                continue
            summary[key].append({
                "cls": _failure_class(item.get("cls")),
                "reason": _reason(item.get("reason")),
                **{field: text(item.get(field)) for field in ("title", "journal", "doi", "note")},
                # A site not yet supported (its note says where it fell short).
                **({"unverified": True} if item.get("unverified") is True else {}),
            })
    if not summary["markdown_failures"]:
        del summary["markdown_failures"]  # only a batch with papers saved without their Markdown has it
    # Saved, to be looked over: a Markdown its checks found short (``markdown_doubts``: reason, note), a PDF its first page
    # did not confirm (``pdf_reviews``: PDF 待核对, the user 2026-12-11). The doubts were dropped here, their section never
    # shown on the card.
    for key in ("markdown_doubts", "pdf_reviews"):
        listed = raw.get(key)
        kept = [{field: text(item.get(field)) for field in ("reason", "note", "title", "journal", "doi")}
                for item in (listed if isinstance(listed, list) else [])[:_MAX_BATCH_PAPERS]
                if isinstance(item, dict) and text(item.get("reason"))]
        if kept:
            summary[key] = kept
    folder = raw.get("folder")
    if isinstance(folder, str) and 0 < len(folder) <= 4096 and os.path.isabs(folder):
        summary["folder"] = folder
    started = raw.get("started")
    if isinstance(started, (int, float)) and not isinstance(started, bool) and 0 < time.time() - started < 31 * 86400:
        summary["started"] = datetime.fromtimestamp(started).isoformat(timespec="seconds")
    return summary
