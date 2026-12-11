"""Known reCAPTCHA/hCaptcha grid controls, with provider-specific image contracts.

Unknown geometry, drag/audio questions and changing images are never guessed.
The enclosing verification wait alone decides whether the publisher passed.
"""
from __future__ import annotations

import base64
import struct
import time
from typing import Any
from urllib.parse import urlsplit

from ...driver import Error
from ..local import prompt
from ..services import solver

# Official ReCaptchaV2Classification question IDs. Only exact visible labels;
# unknown languages/categories stay manual instead of being mistranslated.
_QUESTIONS = {
    "taxis": "/m/0pg52", "bus": "/m/01bjv", "buses": "/m/01bjv",
    "motorcycles": "/m/04_sv", "tractors": "/m/013xlm", "chimneys": "/m/01jk_4",
    "crosswalks": "/m/014xcs", "traffic lights": "/m/015qff", "bicycles": "/m/0199g",
    "parking meters": "/m/015qbp", "cars": "/m/0k4j", "bridges": "/m/015kr",
    "boats": "/m/019jd", "palm trees": "/m/0cdl1", "mountains or hills": "/m/09d_r",
    "fire hydrant": "/m/01pns0", "fire hydrants": "/m/01pns0", "stairs": "/m/01lynh",
}
_SELECTORS = {
    "recaptcha": (".rc-imageselect-desc-wrapper", ".rc-imageselect-tile", "#recaptcha-verify-button"),
    "hcaptcha": (".prompt-text", ".task-image", ".button-submit"),
}
_SIGNATURE = """els => els.map(el => [...el.querySelectorAll('img, .image')].map(im =>
    [im.currentSrc || im.getAttribute('src'), getComputedStyle(im).backgroundImage]))"""
# The picture reCAPTCHA cut into the grid's tiles, as it loaded it: its payload image (300 x 300 for 3 x 3, 450 x 450
# for 4 x 4), which ReCaptchaV2Classification takes. A screenshot of the grid has the size the page draws it (about
# 384 CSS pixels in reCAPTCHA's own frame), never the service's: Emerald's grid was never sent (Windows, 2026-12-08).
# Read from the frame's own image (same origin, so the canvas may read it), else fetched again from its address, and
# drawn at the size the service takes, as YesCaptcha's own guide does (it scales the picture to 300 or 450).
_RECAPTCHA_PICTURE = """async ({count, size}) => {
    const tiles = [...document.querySelectorAll('.rc-imageselect-tile')];
    const pictures = tiles.map(tile => tile.querySelector('img'));
    if (!tiles.length || pictures.some(im => !im)) return {reason: 'a tile without a picture'};
    const wanted = count === 9 ? 'rc-image-tile-33' : 'rc-image-tile-44';
    const sources = pictures.map(im => im.currentSrc || im.src);
    if (pictures.some(im => !im.classList.contains(wanted)) || new Set(sources).size !== 1)
        return {reason: 'tiles replaced one by one'};
    const picture = pictures[0];
    if (!picture.complete || !picture.naturalWidth) return {reason: 'picture not loaded'};
    const draw = source => {
        const canvas = document.createElement('canvas');
        canvas.width = size; canvas.height = size;
        canvas.getContext('2d').drawImage(source, 0, 0, size, size);
        return canvas.toDataURL('image/png').split(',')[1];
    };
    try {
        return {data: draw(picture), width: picture.naturalWidth, height: picture.naturalHeight};
    } catch (error) {
        try {
            const bitmap = await createImageBitmap(await (await fetch(sources[0], {credentials: 'include'})).blob());
            return {data: draw(bitmap), width: bitmap.width, height: bitmap.height};
        } catch (again) {
            return {reason: 'picture not readable'};
        }
    }
}"""


def _frame(page: Any, kind: str) -> Any:
    frames = getattr(page, "frames", ())
    for frame in frames if isinstance(frames, (tuple, list)) else ():
        p = urlsplit(str(frame.url or ""))
        host = p.hostname or ""
        matches = (kind == "recaptcha" and host in {"www.google.com", "google.com", "www.recaptcha.net", "recaptcha.net"}
                   and p.path in {"/recaptcha/api2/bframe", "/recaptcha/enterprise/bframe"}) or (
                       kind == "hcaptcha" and (host == "hcaptcha.com" or host.endswith(".hcaptcha.com"))
                       and p.path.startswith("/captcha/"))
        if matches and frame.frame_element().is_visible():
            if frame.locator(_SELECTORS[kind][1]).count():
                return frame
    return None


def has_grid(page: Any) -> bool:
    """Stop checkbox waiting as soon as a supported provider shows a picture grid."""
    try:
        return any(_frame(page, kind) is not None for kind in _SELECTORS)
    except Error:
        return False


# A tile's own picture, drawn at ``size`` (100: the 1x1 picture reCAPTCHA puts in a tile after a click, which
# ReCaptchaV2Classification answers with hasObject).
_RECAPTCHA_TILE = """async ({index, size}) => {
    const tile = document.querySelectorAll('.rc-imageselect-tile')[index];
    const picture = tile && tile.querySelector('img');
    if (!picture) return {reason: 'a tile without a picture'};
    if (!picture.complete || !picture.naturalWidth) return {reason: 'picture not loaded'};
    const draw = source => {
        const canvas = document.createElement('canvas');
        canvas.width = size; canvas.height = size;
        canvas.getContext('2d').drawImage(source, 0, 0, size, size);
        return canvas.toDataURL('image/png').split(',')[1];
    };
    try {
        return {data: draw(picture)};
    } catch (error) {
        try {
            const bitmap = await createImageBitmap(await (await fetch(picture.currentSrc || picture.src,
                                                                      {credentials: 'include'})).blob());
            return {data: draw(bitmap)};
        } catch (again) {
            return {reason: 'picture not readable'};
        }
    }
}"""
_TILES_LOADED = """() => [...document.querySelectorAll('.rc-imageselect-tile img')].every(im => im.complete && im.naturalWidth)"""
# New tiles a grid may put in after clicks ("Click verify once there are none left"): how many may be sent per grid
# (each 2 points; three of them count as one request of the run's budget, a grid's 6 points), and how long a clicked
# tile may take to be replaced (reCAPTCHA fades new pictures in slowly when it doubts the visitor).
SINGLE_TILE_LIMIT = 12
REPLACE_WAIT_SEC = 10.0


def _snapshot(frame: Any, kind: str, limits: Any) -> tuple[dict | None, str]:
    """(the grid to send, "") or (None, why it is not sent)."""
    question_sel, cell_sel, _ = _SELECTORS[kind]
    cells = frame.locator(cell_sel)
    count = cells.count()
    if count not in ((9, 16) if kind == "recaptcha" else (9,)):
        return None, f"{count} tiles"
    limits.remaining()
    question = frame.locator(question_sel).inner_text(timeout=limits.call_ms()).strip()
    instruction = question
    signature = cells.evaluate_all(_SIGNATURE)
    anchors = []
    if kind == "recaptcha":
        label = frame.locator(question_sel + " strong").inner_text(timeout=limits.call_ms()).strip().lower()
        question = _QUESTIONS.get(label, "")
        if not question:
            return None, f"question not supported: {label[:40]!r}"
        expected = 300 if count == 9 else 450
        got = frame.evaluate(_RECAPTCHA_PICTURE, {"count": count, "size": expected})
        if not isinstance(got, dict) or not got.get("data"):
            return None, str((got or {}).get("reason") if isinstance(got, dict) else "") or "picture not readable"
        images = [base64.b64decode(str(got["data"]))]
        if images[0][:8] != b'\x89PNG\r\n\x1a\n' or struct.unpack('>II', images[0][16:24]) != (expected, expected):
            return None, f"picture {got.get('width')}x{got.get('height')} not drawn at {expected}x{expected}"
    else:
        if not question or question.lower().startswith(('drag', 'please drag')):
            return None, "drag question" if question else "no question"
        images = []
        for i in range(count):
            images.append(cells.nth(i).locator('.image').screenshot(
                scale="css", timeout=limits.call_ms()))
        # Examples can be an image or a background on the example container
        # itself. Select visible picture surfaces above the tiles, outside them;
        # selectors for one particular prompt wrapper miss other hCaptcha builds.
        for anchor in frame.locator('img, canvas, .image, [style*="background-image"]').all():
            if anchor.evaluate('''el => {
                if(el.closest('.task-image') || !el.getClientRects().length) return false;
                const r=el.getBoundingClientRect(), first=document.querySelector('.task-image');
                if(!first || r.bottom>first.getBoundingClientRect().top+2 ||
                   r.width<30 || r.height<30 || r.width>300 || r.height>300) return false;
                return /^(IMG|CANVAS)$/.test(el.tagName) || getComputedStyle(el).backgroundImage!=='none';
            }''', timeout=limits.call_ms()):
                anchors.append(anchor.screenshot(scale="css", timeout=limits.call_ms()))
    if signature != cells.evaluate_all(_SIGNATURE):
        return None, "images changed while read"
    return dict(question=question, signature=signature, images=images, anchors=anchors, count=count,
                instruction=instruction), ""


def _settled(frame: Any, cells: Any, seen: list, clicked: set, wait: float, limits: Any) -> list:
    """The tiles' pictures once the clicked tiles have new ones loaded and nothing moved for half a second, or after
    ``wait`` seconds (a grid whose clicked tiles stay, selected, never changes)."""
    until = time.monotonic() + wait
    last = None
    while True:
        limits.remaining()
        now = cells.evaluate_all(_SIGNATURE)
        replaced = all(now[i] != seen[i] for i in clicked)
        if replaced and now == last and frame.evaluate(_TILES_LOADED):
            return now
        if time.monotonic() >= until:
            return now
        last = now if replaced else None
        limits.sleep(0.5)


def _new_tiles(frame: Any, cells: Any, grid: dict, clicked: set, config: dict, limits: Any, note: Any) -> bool:
    """reCAPTCHA puts a new picture in each tile clicked in some 3 x 3 grids ("Click verify once there are none
    left"): each is asked about on its own (1x1, ``solver.solve_single``) and clicked when it shows the object, until
    no new picture comes. True: the grid may be verified. A grid whose tiles stay changes nothing here."""
    seen, dynamic, singles = list(grid['signature']), "none left" in grid['instruction'].lower(), 0
    pending = set(clicked)
    while True:
        now = _settled(frame, cells, seen, pending, REPLACE_WAIT_SEC if dynamic else 2.0, limits)
        fresh = [i for i in range(grid['count']) if now[i] != seen[i]]
        if not fresh:
            return True
        dynamic, pending = True, set()
        for index in fresh:
            if singles >= SINGLE_TILE_LIMIT:
                note(f"recaptcha: more than {SINGLE_TILE_LIMIT} new tiles; left to the user")
                return False
            if singles % 3 == 0 and not limits.budget.take():
                note("service budget exhausted")
                return False
            singles += 1
            got = frame.evaluate(_RECAPTCHA_TILE, {"index": index, "size": 100})
            if not isinstance(got, dict) or not got.get("data"):
                reason = got.get("reason") if isinstance(got, dict) else ""
                note(f"recaptcha: new tile {index} not read ({reason or 'picture not readable'})")
                return False
            note(f"recaptcha: service request new tile {index}")
            has = solver.solve_single(base64.b64decode(str(got["data"])), grid['question'], config,
                                      timeout=min(limits.remaining(), float(config.get('captcha_timeout', 90))),
                                      checkpoint=limits.remaining)
            limits.remaining()
            if has is None:
                note("recaptcha: service failed or invalid answer on a new tile")
                return False
            seen[index] = now[index]
            if has:
                cells.nth(index).click(timeout=limits.call_ms(), no_wait_after=True)
                pending.add(index)


def solve(page: Any, config: dict, *, kind: str, limits: Any, observation: Any) -> bool:
    note = observation
    try:
        for round_number in range(1, 4):
            limits.remaining()
            if prompt.confirm_checked(page):
                return True  # engine owns the common outer-form submission
            frame = _frame(page, kind)
            if frame is None:
                note(f"{kind}: no visible grid")
                return False
            grid, why = _snapshot(frame, kind, limits)
            if grid is None:
                note(f"{kind}: unsupported or unstable grid/question ({why})")
                return False
            if not limits.budget.take():
                note("service budget exhausted")
                return False
            note(f"{kind}: service request images={len(grid['images'])} examples={len(grid['anchors'])}")
            answer = solver.solve_tiles(grid['images'], grid['question'], config, kind=kind,
                                        count=grid['count'], anchors=grid['anchors'],
                                        timeout=min(limits.remaining(), float(config.get('captcha_timeout', 90))),
                                        checkpoint=limits.remaining)
            limits.remaining()
            if answer is None:
                note(f"{kind}: service failed or invalid answer")
                return False
            cells = frame.locator(_SELECTORS[kind][1])
            # Do not apply an answer to images replaced while the service worked.
            if cells.evaluate_all(_SIGNATURE) != grid['signature']:
                note(f"{kind}: images changed; discard answer")
                continue
            changed, clicked = False, set()
            for index in range(grid['count']):
                limits.remaining()
                now = cells.evaluate_all(_SIGNATURE)
                if kind == "recaptcha":
                    # A tile clicked a moment ago may already show a new picture (a grid whose clicked tiles are
                    # replaced): only a tile whose own picture changed loses its part of the answer.
                    if now[index] != grid['signature'][index]:
                        continue
                elif now != grid['signature']:
                    changed = True
                    break
                cell = cells.nth(index)
                selected = (cell.get_attribute('aria-pressed', timeout=limits.call_ms()) == 'true'
                            or cell.get_attribute('aria-checked', timeout=limits.call_ms()) == 'true')
                selected = selected or 'rc-imageselect-tileselected' in (cell.get_attribute('class', timeout=limits.call_ms()) or '')
                if selected != (index in answer):
                    cell.click(timeout=limits.call_ms(), no_wait_after=True)
                    clicked.add(index)
            if kind == "recaptcha":
                if not _new_tiles(frame, cells, grid, clicked, config, limits, note):
                    return False
            else:
                limits.sleep(1)
                if changed or cells.evaluate_all(_SIGNATURE) != grid['signature']:
                    note(f"{kind}: replacement images; read next round")
                    continue
            frame.locator(_SELECTORS[kind][2]).click(
                timeout=limits.call_ms(), no_wait_after=True)
            note(f"{kind}: answer submitted; round {round_number}/3")
            # The provider may acknowledge asynchronously after hiding the grid.
            # Observe before taking another snapshot or paying for another answer.
            for _ in range(10):
                limits.sleep(0.5)
                if prompt.confirm_checked(page) or _frame(page, kind) is None:
                    return True  # outer loop owns form submission and access checks
        note(f"{kind}: three image rounds exhausted")
        return False
    except Error as exc:
        if any(marker in str(exc).lower() for marker in (
                "frame was detached", "frame has been detached", "execution context was destroyed")):
            note(f"{kind}: document changed; outer verification must recheck")
            return True
        note(f"{kind}: browser interaction failed ({type(exc).__name__})")
        return False
