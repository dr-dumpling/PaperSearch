"""The article being downloaded (plan §5.4, the bottom layer): the run's settings (settings.py), the paper being
downloaded now (paper.py), where it is and who the school is (places.py), what it is (identity.py), where its PDF
may be and whether an answer is it (pdf.py; whether a PDF's first pages are this article's main text,
pdf_identity_check.py), and what happened to it (events.py)."""

from __future__ import annotations

from typing import Any, Callable

from .events import Events
from .identity import ArticleIdentity
from .pdf import ArticlePdf
from .paper import Capture, Paper, Route
from .places import Places
from .settings import Settings


class Article:
    """The article being downloaded: ``settings``, what the run was asked to do; ``paper``, the paper being downloaded
    now; ``places``, where it is and who the school is; ``identity``, what it is; ``pdf``, where its PDF may be and
    whether an answer is it; ``events``, what happened to it.
    ``adapter``: the current article's adapter, as the downloader chooses it (until step 7)."""

    def __init__(self, settings: Settings, adapter: Callable[[], Any] | None = None) -> None:
        self.settings = settings
        self.paper = Paper()  # none started yet
        self.places = Places(self, adapter)
        self.identity = ArticleIdentity(self)
        self.pdf = ArticlePdf(self)
        self.events = Events()

    def start_paper(self, result: Any, *, started: float, record_title: str = "", run_dir: Any = None) -> Paper:
        """A paper starts: nothing of the previous one is left (the settings, and what the run learned about the
        school, stay). The only place a paper starts."""
        self.paper = Paper(item_result=result, item_started=started, record_title=record_title, run_dir=run_dir)
        return self.paper
