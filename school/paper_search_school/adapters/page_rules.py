"""Rules for any publisher's article page from the platforms a site may link or run on (adapters/platforms), under
names that say what they answer: the engine asks these, naming no platform or publisher (docs/INTERNALS.zh.md §10).

- ``external_supplement_links``: the supplementary files the page links on a shared repository (Figshare's articles
  and collections, read through its API); None when it links none.
- ``links_external_resources``: whether the page links such a resource at all (its files then come from there).
- ``declares_no_supplements``: whether the page's own content filters say the article has no supplementary material
  (Silverchair's article pages).
"""

from __future__ import annotations

from typing import Any

from .base import SupplementLink
from .platforms import figshare, silverchair


def external_supplement_links(page: Any, doi: str) -> list[SupplementLink] | None:
    return figshare.supplement_links(page, doi)


def links_external_resources(page: Any) -> bool:
    return figshare.resources_linked(page)


def declares_no_supplements(page: Any, doi: str) -> bool:
    return silverchair.declares_no_supplements(page, doi)
