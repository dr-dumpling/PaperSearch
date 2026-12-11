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


#: Fields that must agree, by the field a problem is said under: the reminder of a page that stands still comes before
#: the page's wait ends, else the wait ends first and the reminder never shows (deadlines.unknown_page_asked; 2026-12-10).
CONFLICTING = {"stalled": ("stalled", "page")}


def conflicts(values: dict[str, int | None]) -> dict[str, str]:
    """Problems between the fields (values by field name), by the field each is said under."""
    stalled, page = values.get("stalled"), values.get("page")
    if isinstance(stalled, int) and isinstance(page, int) and stalled >= page:
        return {"stalled": f"需小于其他页面最多等的 {page} 秒"}
    return {}


def save(values: dict[str, int]) -> None:
    """Save values by field name, each checked again first and all checked together (config.update_settings); all of
    them, or none."""
    texts = {}
    for field in FIELDS:
        if field.name not in values:
            continue
        value, problem = check(field, str(values[field.name]))
        if problem:
            raise ValueError(f"{field.key}: {problem}")
        texts[field.key] = str(value)
    _config.update_settings(texts)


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
    """The windows' language, one of i18n.LANGUAGES (user, 2026-12-09): the one the user picked (the settings window's
    menu, ``config set progress_language``); none picked, the system's display language, English when the windows do
    not speak it (system_language.py). Only a pick saves one, so until then they follow the system."""
    from ..ui import i18n
    from . import system_language

    saved = _config.load_config().get(LANGUAGE_KEY)
    return saved if saved in i18n.LANGUAGES else system_language.system_language()


def set_language(lang: str) -> None:
    """Save the user's pick: from then on the windows speak it, whatever the system's language."""
    from ..ui import i18n

    if lang not in i18n.LANGUAGES:
        raise ValueError(f"not one of the windows' languages: {lang!r}")
    _config.update_config(LANGUAGE_KEY, lang)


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
