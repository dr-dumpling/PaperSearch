"""Supplementary files are read from a page once its HTML has arrived: a page shows its first text while the rest is
still coming, an article's appendix (its file links) at the end (Elsevier's journal site after a redirect, Windows
2026-12-08: none read 1 s after the text, the saved page listing one)."""
import os
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from types import SimpleNamespace

import pytest

from paper_search_school.engine.supplements import wait_page_parsed
from paper_search_school.engine.batch_common import wait_until_parsed

LINK = "a[href*='mmc1.docx']"


class _Page:
    """A page whose HTML is still arriving: parsed after ``delay`` seconds, or never (``timeout``); its parser at a
    script that has not loaded from the start (``at_script``) or after its first wait (``script_after_wait``)."""

    def __init__(self, state="loading", delay=0.0, timeout=False, at_script=False, script_after_wait=False):
        self.state, self.delay, self.timeout = state, delay, timeout
        self.at_script, self.script_after_wait = at_script, script_after_wait
        self.waits = []

    def evaluate(self, script):
        return self.state if "readyState" in script else (["/ad.js", 120] if self.at_script else None)

    def wait_for_load_state(self, state, timeout):
        self.waits.append((state, timeout))
        if self.script_after_wait:
            self.at_script = True
        if self.timeout:
            time.sleep(0.05)
            raise type("TimeoutError", (Exception,), {})(f"Timeout {timeout}ms exceeded.")
        time.sleep(self.delay)
        self.state = "interactive"


def test_the_wait_is_in_the_run_log_how_long_or_that_it_ran_out(monkeypatch):
    monkeypatch.setattr("paper_search_school.engine.batch_common.is_driver_error", lambda exc, name="": (
        not name or type(exc).__name__ == name))
    monkeypatch.setattr("paper_search_school.engine.batch_common.PAGE_PARSED_WAIT_MS", 300)
    monkeypatch.setattr("paper_search_school.engine.batch_common.PARSER_STALLED_SEC", 0.1)
    result = SimpleNamespace(events=[])
    wait_page_parsed(_Page(delay=0.2), result)
    assert [e["state"] for e in result.events] == ["supplements_page_parsed"]
    assert result.events[0]["detail"].startswith("waited 0.")
    wait_page_parsed(_Page(timeout=True), result)
    assert result.events[-1]["state"] == "supplements_page_parse_timeout"
    # The HTML came on until the parser stood at a script that did not load: waited on that long, no longer.
    for page in (_Page(timeout=True, script_after_wait=True), _Page(timeout=True, at_script=True)):
        wait_page_parsed(page, result)
        assert result.events[-1]["state"] == "supplements_page_parse_script"
    assert len(result.events) == 4
    # Already parsed: nothing waited, nothing said.
    page = _Page(state="complete")
    wait_page_parsed(page, result)
    assert page.waits == [] and len(result.events) == 4


class _ScriptPage:
    """The parser at a script of the page's own from the start, the script loading after ``loads_after`` seconds
    (never: None) and the rest of the page parsed 0.2 s after it."""

    def __init__(self, loads_after):
        self.started, self.loads_after = time.monotonic(), loads_after

    def _since_loaded(self):
        return -1.0 if self.loads_after is None else time.monotonic() - self.started - self.loads_after

    def evaluate(self, script):
        if "readyState" in script:
            return "interactive" if self._since_loaded() >= 0.2 else "loading"
        return None if self._since_loaded() >= 0 else ["/vendor.js", 120]

    def wait_for_load_state(self, state, timeout):
        time.sleep(0.1)
        raise type("TimeoutError", (Exception,), {})(f"Timeout {timeout}ms exceeded.")


def test_a_script_that_loads_in_time_lets_the_wait_go_on(monkeypatch):
    """A page stops its parser at each script in its body until it loads: one that loads after 1 s is not a stalled
    one, and what comes after it is read; one that never loads ends the wait after PARSER_STALLED_SEC, not 15 s."""
    monkeypatch.setattr("paper_search_school.engine.batch_common.is_driver_error", lambda exc, name="": (
        not name or type(exc).__name__ == name))
    outcome, seconds = wait_until_parsed(_ScriptPage(loads_after=1.0))
    assert outcome == "waited" and 1.0 <= seconds < 2.5
    outcome, seconds = wait_until_parsed(_ScriptPage(loads_after=None))
    assert outcome == "script" and 3.0 <= seconds < 4.0


@pytest.mark.skipif(os.environ.get("SCHOOL_LOCAL_BROWSER_TEST") != "1", reason="local browser fixture opt-in")
def test_a_page_whose_appendix_comes_last_is_read_once_it_has_come():
    from paper_search_school.browser.backend import launch

    hold = threading.Event()

    class Handler(BaseHTTPRequestHandler):
        def do_GET(self):
            if self.path == "/never.js":
                hold.wait(30)  # an ad script that does not answer
                return
            if self.path == "/late.js":
                time.sleep(1.0)  # a script of the page's that loads, after a second
                self.send_response(200)
                self.send_header("Content-Type", "application/javascript")
                self.end_headers()
                self.wfile.write(b"window.lateLoaded = true;")
                return
            if self.path == "/script-late":
                body = (b"<html><body><h1>An article</h1><p>" + b"Its text. " * 400 + b"</p><script src='/late.js'>"
                        b"</script><section><a href='/cms/10.1000/x/attachment/a/mmc1.docx'>Document</a></section>"
                        b"</body></html>")
                self.send_response(200)
                self.send_header("Content-Type", "text/html; charset=utf-8")
                self.end_headers()
                self.wfile.write(body)
                return
            if self.path == "/stalled":
                body = (b"<html><body><h1>An article</h1><p>" + b"Its text. " * 400 + b"</p><section><a href="
                        b"'/cms/10.1000/x/attachment/a/mmc1.docx'>Document</a></section><script src='/never.js'></script>"
                        b"<p>After the script.</p></body></html>")
                self.send_response(200)
                self.send_header("Content-Type", "text/html; charset=utf-8")
                self.end_headers()
                self.wfile.write(body)
                return
            delay = {"/split": 1.5, "/slow": 3.0}.get(self.path, 0.0)
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.end_headers()
            self.wfile.write(b"<html><body><h1>An article</h1><p>" + b"Its text. " * 400 + b"</p>")
            self.wfile.flush()
            time.sleep(delay)
            self.wfile.write(b"<section data-type='supplementary-materials'><a href='/cms/10.1000/x/attachment/a/mmc1.docx'>"
                             b"Document</a></section></body></html>")

        def log_message(self, *_args):
            pass

    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    base = f"http://127.0.0.1:{server.server_port}"
    browser = launch(headless=True, humanize=False, config={"browser_backend": "chrome"})
    try:
        page = browser.new_context().new_page()

        def text_shown(path):
            page.goto(base + path, wait_until="commit")
            page.wait_for_function("() => (document.body?.innerText.length || 0) > 100", timeout=10_000)

        # Its text shows, its appendix not yet: read now, no files.
        text_shown("/split")
        assert not page.evaluate(f"() => !!document.querySelector(\"{LINK}\")")
        outcome, seconds = wait_until_parsed(page)
        assert outcome == "waited" and 0.5 < seconds < 5
        assert page.evaluate(f"() => !!document.querySelector(\"{LINK}\")")
        # A page already there: nothing waits.
        page.goto(base + "/done", wait_until="load")
        assert wait_until_parsed(page) == ("", 0.0)
        # One that stays incomplete: read as it is when the wait runs out.
        text_shown("/slow")
        outcome, seconds = wait_until_parsed(page, timeout_ms=500)
        assert outcome == "timed_out" and seconds < 2
        # One whose parser stands at a script that loads after a second, its appendix after the script: read after.
        text_shown("/script-late")
        assert not page.evaluate(f"() => !!document.querySelector(\"{LINK}\")")
        outcome, seconds = wait_until_parsed(page)
        assert outcome == "waited" and 0.5 < seconds < 3
        assert page.evaluate(f"() => !!document.querySelector(\"{LINK}\")")
        # One whose parser stands at a script that does not answer: waited on for PARSER_STALLED_SEC, not 15 s; its
        # links are already there.
        text_shown("/stalled")
        outcome, seconds = wait_until_parsed(page)
        assert outcome == "script" and 3.0 <= seconds < 5
        assert page.evaluate(f"() => !!document.querySelector(\"{LINK}\")")
    finally:
        hold.set()
        browser.close()
        server.shutdown()
        server.server_close()
