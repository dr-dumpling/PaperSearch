"""Annual Reviews: journals on annualreviews.org.

Outside CARSI its institution login is on its own pages: ``/session/ext/shib``
(Shibboleth) and ``/session/ext/athens`` ("Option 2: Sign-in with OpenAthens").
The OpenAthens page is taken: from the Shibboleth page its address is opened
with the configured school as the search (``openathens_entry``), and there the
school is typed into the organisation search and chosen
(``fill_institution_search``). Moved from the engine (review 2026-11-02); the
steps are as before, and a browser error on them is recorded instead of passed
over in silence.
"""
from __future__ import annotations

import json
import re
from typing import Any
from urllib.parse import parse_qs, urlencode, urlparse

from ...engine.batch_common import _is_browser_error, open_page, pump_until
from ...engine.fulltext_page import MATHJAX_SOURCES_JS
from ..base import PublisherAdapter, SupplementLink, register

_SUPPLEMENT_ROWS_JS = """() => [...document.querySelectorAll('a[href]')].map(a => ({
    href: a.href, label: (a.textContent || '').replace(/\\s+/g, ' ').trim().slice(0, 240)
}))"""


def supplement_links_from_rows(rows: list[dict], doi: str) -> list[SupplementLink]:
    """Annual Reviews' current delivery links bind the file via itemId."""
    links: list[SupplementLink] = []
    seen: set[str] = set()
    for row in rows:
        target = urlparse(str(row.get("href") or ""))
        ids = parse_qs(target.query).get("itemId", [])
        if (target.scheme != "https" or target.netloc not in {"www.annualreviews.org", "annualreviews.org"}
                or not target.path.startswith("/deliver/fulltext/") or len(ids) != 1
                or not re.fullmatch(r"/content/suppdata/" + re.escape(doi) + r"/\d+", ids[0], re.I)):
            continue
        if ids[0].lower() not in seen:
            seen.add(ids[0].lower())
            links.append(SupplementLink(target._replace(fragment="").geturl(), str(row.get("label") or "")))
    return links

_OPENATHENS_BOX = ("xpath=(//*[contains(normalize-space(.), 'Option 2: Sign-in with OpenAthens')]"
                   "/following::input[contains(@placeholder, 'organization')])[1]")
# The page's own controls, by their words: the school's result, "Go To Sign-in",
# else the organisation search and "Find Your Organization".
_OPENATHENS_STEP_JS = """
                (query) => {
                  const needle = (query || '').toLowerCase();
                  if (!needle) return null;
                  const visible = (el) => {
                    const rect = el.getBoundingClientRect();
                    const style = window.getComputedStyle(el);
                    return rect.width > 0 && rect.height > 0 && style.visibility !== 'hidden' && style.display !== 'none';
                  };
                  const textOf = (el) => [
                    el.innerText || '',
                    el.textContent || '',
                    el.value || '',
                    el.getAttribute('aria-label') || '',
                    el.getAttribute('title') || ''
                  ].join(' ').trim();
                  const controls = [...document.querySelectorAll('a,button,input[type="button"],input[type="submit"]')].filter(visible);
                  const goButtons = controls.filter((el) => textOf(el).toLowerCase().includes('go to sign-in'));
                  const resultEls = [...document.querySelectorAll('a,button,li,div,span,option')]
                    .filter(visible)
                    .filter((el) => textOf(el).toLowerCase().includes(needle));
                  if (resultEls.length) {
                    resultEls[resultEls.length - 1].click();
                    if (goButtons.length) {
                      goButtons[goButtons.length - 1].click();
                      return {action: 'openathens_go', result: textOf(resultEls[resultEls.length - 1]).slice(0, 160)};
                    }
                    return {action: 'openathens_result', result: textOf(resultEls[resultEls.length - 1]).slice(0, 160)};
                  }
                  const inputs = [...document.querySelectorAll('input')]
                    .filter(visible)
                    .filter((el) => {
                      const haystack = [el.placeholder || '', el.name || '', el.id || '', el.getAttribute('aria-label') || ''].join(' ').toLowerCase();
                      return haystack.includes('organization') || haystack.includes('institution');
                    });
                  if (inputs.length) {
                    const input = inputs[inputs.length - 1];
                    input.focus();
                    input.value = query;
                    input.dispatchEvent(new Event('input', {bubbles: true}));
                    input.dispatchEvent(new Event('change', {bubbles: true}));
                    const findButtons = controls.filter((el) => textOf(el).toLowerCase().includes('find your organization'));
                    if (findButtons.length) {
                      findButtons[findButtons.length - 1].click();
                    }
                    return {action: 'openathens_search', query};
                  }
                  if (goButtons.length) {
                    goButtons[goButtons.length - 1].click();
                    return {action: 'openathens_go'};
                  }
                  return null;
                }
                """


def _error(exc: Exception) -> str:
    return f"{type(exc).__name__}: {str(exc).splitlines()[0][:160] if str(exc) else ''}"


@register
class AnnualReviewsAdapter(PublisherAdapter):
    publisher = "annual reviews"

    # --fulltext (engine/fulltext_page.py; PaperSearch's sites/templates/annualreviews.ts):
    # the full text is the "Full-Text" tab's #html-body; its paragraphs outside the title,
    # the abstract, the tables and the literature cited are the body. A figure's full-size
    # image is its .image a.media-link (the image shown is a thumbnail); a table given only
    # as an image is an <img> in its .table-container. Formula GIFs are not fetched
    # (PaperSearch writes a placeholder). The page loads MathJax 4, which keeps no MathML
    # in a formula it typesets: its source is written onto the formula first (2026-11-14).
    fulltext_shown_js = """() => [...document.querySelectorAll('#html-body p')]
      .filter((p) => !p.closest('.article-abstract, .article-title-and-authors, .references, .table-container, .figure, .modal'))
      .reduce((sum, p) => sum + p.textContent.trim().length, 0) > 500"""
    fulltext_images_js = """() => [
      ...[...document.querySelectorAll('#html-body .figure')].map((figure) => {
        const link = figure.querySelector('.image a.media-link[href]');
        const img = [...figure.querySelectorAll('img')].find((node) => !node.closest('.caption') && !node.classList.contains('inline-formula'));
        return link ? link.href : img ? img.src : '';
      }),
      ...[...document.querySelectorAll('#html-body .table-container table img')]
        .filter((img) => !img.classList.contains('inline-formula') && !img.closest('table').textContent.trim())
        .map((img) => img.src),
    ].filter((url) => /^https?:/.test(url))"""
    fulltext_prepare_js = MATHJAX_SOURCES_JS

    def supplement_links(self, page: Any, doi: str) -> list[SupplementLink]:
        return supplement_links_from_rows(page.evaluate(_SUPPLEMENT_ROWS_JS), doi)

    def openathens_entry(self, page: Any, result: Any) -> bool | None:
        """From the Shibboleth page, its OpenAthens page with the school as the
        search; on the OpenAthens page nothing more (the school is chosen there)."""
        parsed = urlparse(str(getattr(page, "url", "") or ""))
        if not parsed.netloc.endswith("annualreviews.org"):
            return None
        path = parsed.path.lower()
        if path.startswith("/session/ext/athens"):
            return False
        if not path.startswith("/session/ext/shib"):
            return None
        target_url = parse_qs(parsed.query).get("url", ["/"])[0] or "/"
        openathens_url = (f"{parsed.scheme or 'https'}://{parsed.netloc}/session/ext/athens?"
                          f"{urlencode({'url': target_url, 'athensWayfSearch': self.ctx.settings.institution_query})}")
        try:
            open_page(page, openathens_url, timeout_ms=30_000)
        except Exception as exc:
            if not _is_browser_error(exc):
                raise
            self.ctx.article.events.event(result, "openathens_entry_error", _error(exc))
            return False
        self.ctx.article.events.event(result, "openathens_entry", openathens_url)
        return True

    def fill_institution_search(self, page: Any, result: Any, login: Any) -> bool:
        """On the OpenAthens page: the school in "Option 2"'s organisation search,
        its result, then "Go To Sign-in"; else the page's own controls by their words."""
        if "annualreviews.org/session/ext/athens" not in str(getattr(page, "url", "") or "").lower():
            return False
        try:
            input_box = page.locator(_OPENATHENS_BOX).first
            if input_box.is_visible(timeout=1_500):
                login.clear_before_typing(page, result)
                input_box.fill(self.ctx.article.places.typed_school_name())
                page.locator("text=Find Your Organization").last.click(timeout=5_000, no_wait_after=True)
                self.ctx.article.events.event(result, "institution_search", f"OpenAthens: {self.ctx.settings.institution_query}")
                pump_until(page, lambda: self.ctx.webpage.controls.any_visible(page, login.institution_result_selectors()), 2_000)
                for selector in login.institution_result_selectors():
                    try:
                        option = page.locator(selector).last
                        if option.is_visible(timeout=1_500):
                            option.click(timeout=5_000, no_wait_after=True)
                            page.locator("text=Go To Sign-in").last.click(timeout=5_000, no_wait_after=True)
                            self.ctx.article.events.event(result, "institution_selected", selector)
                            break
                    except Exception as exc:
                        if not _is_browser_error(exc):
                            raise
                        continue  # the next result selector
                return True
        except Exception as exc:
            if not _is_browser_error(exc):
                raise
            self.ctx.article.events.event(result, "institution_search_error", f"OpenAthens organisation search: {_error(exc)}")
        try:
            action = page.evaluate(_OPENATHENS_STEP_JS, self.ctx.settings.institution_query)
        except Exception as exc:
            if not _is_browser_error(exc):
                raise
            self.ctx.article.events.event(result, "institution_select_error", _error(exc))
            return False
        if action:
            self.ctx.article.events.event(result, "institution_selected", json.dumps(action, ensure_ascii=False))
            return True
        return False
