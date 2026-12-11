"""The page in the tab (plan §5.4, layer 1): reading it, acting on it, and telling what kind of page it is. Built on
the article (layer 0); it never waits and never asks the user.

On the downloader it is ``d.webpage``: ``page`` is the browser's page object everywhere in the engine. Its parts:
``controls`` (controls.py), reading the page's text and title, clicking, cookie banners and advertisement overlays;
``kinds`` (kinds.py), what kind of page it is (verification or block page, where a login stands); ``access``
(access.py), what the page says about access to the article, and its snapshots and diagnostic files;
``pdf_viewer`` (pdf_viewer.py), reading a PDF from the browser's own PDF viewer."""

from __future__ import annotations

from typing import Any, Callable

from .controls import PageControls
from .access import PageAccess
from .kinds import PageKinds
from .pdf_viewer import PdfViewer


class WebPage:
    """The page in the tab: ``controls``, reading it plainly and acting on it; ``kinds``, what kind of page it is;
    ``access``, what it says about access to the article; ``pdf_viewer``, a PDF shown in the browser's viewer."""

    def __init__(self, article: Any, browser: Callable[[], dict] | None = None) -> None:
        self.controls = PageControls(article)
        self.kinds = PageKinds(article, self)
        self.access = PageAccess(article, self, browser)
        self.pdf_viewer = PdfViewer(article, self)
