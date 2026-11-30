"""The progress window's wait limits, page inactivity reminder delay, publisher
hourly limit and parallel downloads. Saved values apply to subsequent papers."""

from __future__ import annotations

from dataclasses import dataclass

from . import config as _config


@dataclass(frozen=True)
class Field:
    name: str
    label: str
    key: str  # the backend's config key
    default: int
    low: int
    high: int | None  # None: no upper bound
    unit: str
    page: str  # the settings page it is on: "download" or "wait"; "parallel" for 同时下载's two numbers (download page)


FIELDS = (
    Field("login", "学校登录页最多等", "browser_login_timeout", 180, 30, 1800, "秒", "wait"),
    Field("page", "其他页面最多等", "browser_page_wait_timeout", 60, 10, 600, "秒", "wait"),
    Field("stalled", "提醒你操作前最多等", "browser_stall_notify_after", 30, 1, 600, "秒", "wait"),
    Field("hourly", "每家出版社每小时最多", "publisher_hourly_limit", 100, 0, 1000, "篇", "download"),
    # 同时下载 when parallel (user, 2026-11-29): publishers at once and papers of one publisher at once; at least 1, no
    # upper bound (the user: none set), 1 by default. Shown on the 下载 page under 同时下载, not as rows of their own.
    Field("pubs", "不同出版社", "batch_parallel_publishers", 1, 1, None, "家", "parallel"),
    Field("each", "同一出版社", "batch_parallel_per_publisher", 1, 1, None, "篇", "parallel"),
)


def current() -> dict[str, int]:
    """The values now set, by field name."""
    config = _config.load_config()
    return {field.name: int(config.get(field.key, field.default)) for field in FIELDS}


def check(field: Field, text: str) -> tuple[int | None, str]:
    """A typed value, or why it cannot be saved."""
    try:
        value = int(str(text).strip())
    except ValueError:
        value = None
    if field.high is None:
        if value is None or value < field.low:
            return None, f"请输入不小于 {field.low} 的整数"
        return value, ""
    if value is None or not field.low <= value <= field.high:
        return None, f"请输入 {field.low} 到 {field.high} 之间的整数"
    return value, ""


def save(values: dict[str, int]) -> None:
    """Save values by field name; each is checked again first."""
    for field in FIELDS:
        if field.name not in values:
            continue
        value, problem = check(field, str(values[field.name]))
        if problem:
            raise ValueError(f"{field.key}: {problem}")
        _config.update_config(field.key, str(value))


NOTIFY_KEY = "progress_notify"


def notify_enabled() -> bool:
    """Whether a step that needs the user also raises a system notification."""
    return bool(_config.load_config().get(NOTIFY_KEY, False))


def set_notify(on: bool) -> None:
    _config.update_config(NOTIFY_KEY, "true" if on else "false")


HOURLY_NOW_KEY = "publisher_hourly_limit_now"


def hourly_now() -> bool:
    """Whether a changed hourly limit applies at once to an article waiting for it (the small
    switch beside the limit, 2026-11-19); off, the wait goes on until its hour is over."""
    return _config.load_config().get(HOURLY_NOW_KEY) is True


def set_hourly_now(on: bool) -> None:
    _config.update_config(HOURLY_NOW_KEY, "true" if on else "false")


RETRY_KEY = "batch_retry_failed"


def retry_enabled() -> bool:
    """失败后自动重试 (the 等待和提醒 page; user, 2026-11-24: off by default): a batch tries its 原因不明 papers once more at
    its end, and a publisher whose site blocked it once more after a pause (download/batch/batch.ts)."""
    return _config.load_config().get(RETRY_KEY) is True


def set_retry(on: bool) -> None:
    _config.update_config(RETRY_KEY, "true" if on else "false")


LANGUAGE_KEY = "progress_language"


def language() -> str:
    """The progress window's language: "zh" (simplified Chinese, the default) or another of i18n.LANGUAGES."""
    from . import i18n

    saved = _config.load_config().get(LANGUAGE_KEY)
    return saved if saved in i18n.LANGUAGES else "zh"


def set_language(lang: str) -> None:
    from . import i18n

    _config.update_config(LANGUAGE_KEY, lang if lang in i18n.LANGUAGES else "zh")



PARALLEL_KEY = "batch_parallel"


def parallel_enabled() -> bool:
    """同时下载 (the 下载 page; user, 2026-11-29: serial by default): a batch's browser lane downloads several papers at
    once, each in a window of its own (download/batch/windowPlan.ts), up to the two numbers ``parallel``."""
    return _config.load_config().get(PARALLEL_KEY) is True


def set_parallel(on: bool) -> None:
    _config.update_config(PARALLEL_KEY, "true" if on else "false")


def parallel() -> dict[str, int]:
    """What a batch runs at once: ``publishers`` (不同出版社) × ``per_publisher`` (同一出版社); 1 and 1 when serial."""
    if not parallel_enabled():
        return {"publishers": 1, "per_publisher": 1}
    values = current()
    return {"publishers": max(1, values["pubs"]), "per_publisher": max(1, values["each"])}
