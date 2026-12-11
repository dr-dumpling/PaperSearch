"""Downloaders for tests, built from their real components (plan §5.4.6)."""

from __future__ import annotations

from dataclasses import is_dataclass, replace
from types import SimpleNamespace
from typing import Any, Callable

from paper_search_school.engine.article import ArticleIdentity, ArticlePdf, Paper, Places, Settings

# A part a test can replace, by its name: (the component that holds it, its attribute there).
PARTS = {"events": ("article", "events")}


def make_downloader(config: dict | None = None, *, profile: Any = None, **fakes: Any) -> Any:
    """A downloader built as the program builds it (``config`` {} unless given), with the parts named
    in ``fakes`` replaced, for one ``events=Mock()``."""
    from paper_search_school.engine.batch import PublisherBatchDownloader

    d = PublisherBatchDownloader({} if config is None else config, **({} if profile is None else {"profile": profile}))
    for name, fake in fakes.items():
        component, part = PARTS[name]
        setattr(getattr(d, component), part, fake)
    return d


def item_download(d: Any, page: Any = None, record: Any = None, run_dir: Any = None) -> Any:
    """One article's steps (``ItemDownload``) on the downloader ``d``, for calling one step with its own arguments:
    ``item_download(d)._login_failed(page, result, run_dir)``."""
    from paper_search_school.engine.article_download import ItemDownload

    return ItemDownload(d, page, record, run_dir)


def stand_in_methods(d: Any, **methods: Any) -> None:
    """Stand-ins for the downloader's own methods on ``d`` alone (its ``__slots__`` take no attribute): ``d`` becomes
    an instance of a subclass of its class that has them. A Mock is used as it is; a function is called without the
    downloader (``stand_in_methods(d, _ensure_login=lambda page, result: True)``)."""
    from unittest.mock import NonCallableMock

    cls = type(d)
    members = {name: method if isinstance(method, NonCallableMock) else staticmethod(method)
               for name, method in methods.items()}
    d.__class__ = type(f"{cls.__name__}WithStandIns", (cls,), {"__slots__": (), **members})


def set_settings(d: Any, **changes: Any) -> None:
    """Change a built downloader's settings as if it had been built with them (``Settings`` is frozen, so they are
    replaced by a changed copy); a Mock's settings take the values as they are. (Some tests import the package anew,
    so the check is for a dataclass, not for this module's ``Settings``.)"""
    settings = d.article.settings
    if is_dataclass(settings):
        d.article.settings = replace(settings, **changes)
    else:
        for name, value in changes.items():
            setattr(settings, name, value)


def stand_in_article(*, event: Callable[..., None] | None = None, adapter: Any = None, **settings: Any) -> SimpleNamespace:
    """A stand-in for a downloader's ``article``: its events go to ``event(result, state, detail)``; its settings are
    real ``Settings`` with the values given (``config`` {} and ``profile`` None unless given); no paper started; real
    ``Places`` (``adapter``: what it answers for the current adapter), ``ArticleIdentity`` and ``ArticlePdf``."""
    article = SimpleNamespace(events=SimpleNamespace(event=event), settings=Settings(**{"config": {}, "profile": None, **settings}),
                              paper=Paper())
    article.places = Places(article, lambda: adapter)
    article.identity = ArticleIdentity(article)
    article.pdf = ArticlePdf(article)
    return article
