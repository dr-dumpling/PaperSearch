"""Bounded, inert page specimens shared by download diagnostics and issues."""
from __future__ import annotations

import weakref
from pathlib import Path
from typing import Any

from .report_sanitizer import MAX_HTML_BYTES, Redactor, sanitize_html

# Walk live DOM without copying a script, a form value or an entire article.
# The RPC is bounded in time, number of nodes, depth, text and returned size.
_STRUCTURE = r"""(root, limit) => {
  let size = 0, nodes = 0, textLeft = 6000, truncated = false;
  const out = [], drop = new Set(['SCRIPT','STYLE','NOSCRIPT','IFRAME','OBJECT','EMBED','SVG','MATH','TEMPLATE','CANVAS']);
  const attrs = new Set(['id','class','role','name','type','title','alt','aria-label','aria-labelledby','aria-describedby','aria-expanded','aria-controls','data-testid','data-test','href','action','disabled']);
  const esc = s => s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
  const push = s => { if (size + s.length <= limit) { out.push(s); size += s.length; } else truncated = true; };
  const walk = (node, depth) => {
    if (++nodes > 6000 || depth > 60 || size >= limit - 1024) { truncated = true; return; }
    if (node.nodeType === 3) {
      const s = node.textContent.trim().slice(0, Math.min(160, textLeft));
      textLeft -= s.length; if (s) push(esc(s)); return;
    }
    if (node.nodeType !== 1 || drop.has(node.tagName) || (node.tagName === 'INPUT' && node.type === 'hidden')) return;
    const tag = node.tagName.toLowerCase();
    push('<' + tag + Array.from(node.attributes).filter(a => attrs.has(a.name)).map(a => ' ' + a.name + '="' + esc(a.value.slice(0,500)) + '"').join('') + '>');
    if (['textarea','select'].includes(tag)) { push('</' + tag + '>'); return; }
    for (const child of node.childNodes) { if (nodes >= 6000 || size >= limit - 1024) { truncated = true; break; } walk(child, depth + 1); }
    if (!['input','img','br','hr','meta','link'].includes(tag)) push('</' + tag + '>');
  };
  walk(root, 0); return {html: out.join(''), truncated: truncated || textLeft <= 0,
    private: !!root.querySelector('input[type=password],input[autocomplete=username],input[autocomplete=current-password]')};
}"""


def capture_structure(page: Any, path: Path, config: dict | None = None) -> dict:
    """Optional evidence failure is recorded, never changes the download result."""
    try:
        from ..browser import watchdog
        if watchdog.fired:
            return {'html_omitted': 'browser_stopped'}
        raw = page.locator('html').evaluate(_STRUCTURE, MAX_HTML_BYTES // 2, timeout=3000)
        if not isinstance(raw, dict) or not isinstance(raw.get('html'), str):
            return {'html_omitted': 'capture_unavailable'}
        content, truncated = sanitize_html(raw['html'], Redactor(config))
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(content, encoding='utf-8')
        return {'html': str(path), 'html_truncated': bool(truncated or raw.get('truncated')),
                'screenshot_private': bool(raw.get('private'))}
    except Exception as exc:
        return {'html_omitted': type(exc).__name__}


# A diagnostic's screenshot is given this long, Playwright's own timeout (3 s) within it; past it the screenshot is
# dropped, not waited for. Playwright's screenshot waits for every frame's utility world with neither its timeout nor
# an abort: one that never came held a PDF attempt's record on Page.screenshot until the page's budget ran out, its
# cancel was never answered, and the backend exited with three other windows' papers (Windows, 2026-12-07).
SCREENSHOT_LIMIT_SEC = 5
# Pages whose screenshot was dropped: the driver takes a page's screenshots one after another, so the next one would
# wait behind it. None is asked of them again.
_STUCK_PAGES: "weakref.WeakSet[Any]" = weakref.WeakSet()


def masked_screenshot(page: Any, path: Path) -> dict:
    """The page's screenshot with its form fields masked, for a diagnostic or a report. Best effort, never the
    paper's end: outside the page's budget (``watchdog.pause_operation``) and dropped after ``SCREENSHOT_LIMIT_SEC``
    (``watchdog.call_limit``), so a screenshot that does not come cannot end the paper or the backend."""
    from ..browser import watchdog
    try:
        if watchdog.fired:
            return {'screenshot_omitted': 'browser_stopped'}
        if page in _STUCK_PAGES:
            return {'screenshot_omitted': 'screenshot_stuck'}
        path.parent.mkdir(parents=True, exist_ok=True)
        encoding = {"type": "jpeg", "quality": 50} if path.suffix.lower() in {".jpg", ".jpeg"} else {"type": "png"}
        with watchdog.pause_operation(), watchdog.call_limit(SCREENSHOT_LIMIT_SEC):
            page.screenshot(path=str(path), **encoding, full_page=False, timeout=3000,
                            mask=[page.locator('input, textarea, select, [contenteditable]')])
        return {'screenshot': str(path), 'screenshot_masked': True}
    except watchdog.CallAbandoned:
        try:
            _STUCK_PAGES.add(page)
        except TypeError:
            pass  # a page that cannot be remembered is asked again
        return {'screenshot_omitted': 'screenshot_timeout'}
    except Exception as exc:
        return {'screenshot_omitted': type(exc).__name__}
