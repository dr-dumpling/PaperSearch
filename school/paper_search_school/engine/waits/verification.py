"""Waiting out a human verification (``d.waits.verification``): the shared wait on a verification page, its
automatic steps (a checkbox, a confirm control, a stuck widget, a check another window or the site itself finishes)
and when it goes to the user; a 403 or 429 on the PDF step waited on before it is called a block; whether the PDF
step needs the login.

Part of the waits (plan §5.4, layer 2): it reads the page through ``webpage``, records in the article, takes its
time from ``deadlines`` and asks the user through ``user_requests``; the run's captcha budget comes from the
downloader."""

from __future__ import annotations

import inspect
import time
from collections.abc import Callable
from contextlib import ExitStack
from typing import Any
from urllib.parse import urlparse

from ...settings.entitlements import UserMarkedNoEntitlement
from ...browser import site_verification, watchdog
from ...browser.challenge.local import interaction as challenge_interaction
from ..batch_common import DownloadResult, _observe_preview, open_page, settle




class VerificationWaits:
    """Waiting out a human verification (see the module)."""

    def __init__(self, article: Any, webpage: Any, user_requests: Any, deadlines: Any, captcha_budget: Any) -> None:
        self.article = article
        self.webpage = webpage
        self.user_requests = user_requests
        self.deadlines = deadlines
        self.captcha_budget = captcha_budget

    def wait_for_challenge_with_deadline(
        self,
        page: Any,
        result: DownloadResult,
        deadline: float,
        until: Callable[[], bool] | None = None,
    ) -> bool:
        """``until``: what the wait is for has arrived behind the verification page
        (``VerificationWaits.wait_for_challenge``)."""
        try:
            signature = inspect.signature(self.wait_for_challenge)
        except (TypeError, ValueError):
            return self.wait_for_challenge(page, result)
        any_keyword = any(param.kind == inspect.Parameter.VAR_KEYWORD for param in signature.parameters.values())
        options: dict[str, Any] = {}
        if "deadline" in signature.parameters or any_keyword:
            options["deadline"] = deadline
        if until is not None and ("until" in signature.parameters or any_keyword):
            options["until"] = until
        return self.wait_for_challenge(page, result, **options)

    def resolve_suspect_block(self, page: Any, result: DownloadResult, captured: dict[str, Any]) -> bool:
        """After a 403/429 on the PDF step, wait for the user before calling it a block.

        Only for an interactive (visible) browser, which the institutional
        bridge always requests; otherwise the old one-shot check applies.

        Publishers (ScienceDirect, Cloudflare-fronted hosts) answer the PDF
        request with a human-verification page. Every open tab is checked; the
        verification tab is brought to the front, the user is asked to
        complete it, and the loop waits until the PDF is captured (success),
        no verification/suspect page is left (the capture loop continues), a
        PDF naming neither DOI nor title came through (saved unconfirmed), or
        the bounded wait ends (only then ``ip_blocked``). Returns False when
        the route must stop.
        """
        suspect = captured.get("suspect_block")
        if not suspect or captured.get("block_reason") or captured.get("bytes"):
            return True
        if not self.article.settings.require_interactive_browser:
            # Nobody can act in a non-interactive (headless/batch) browser:
            # one look at the tabs, wait only for a recognisable challenge.
            try:
                tabs = [p for p in list(page.context.pages) if not p.is_closed()]
            except Exception:
                tabs = [page]
            for candidate in tabs:
                try:
                    if self.webpage.kinds.is_challenge_page(candidate):
                        captured["suspect_block"] = None
                        return self.wait_for_challenge(candidate, result)
                except Exception:
                    continue
            captured["block_reason"] = "ip_blocked"
            self.article.events.event(result, "ip_blocked_response", suspect)
            return False
        suspect_host = (urlparse(suspect.split(" ", 1)[-1]).hostname or "").lower()
        started = time.time()
        try:
            return self._wait_out_suspect_block(page, result, captured, suspect, suspect_host, started)
        finally:
            self.article.events.note_wait(result, f"the PDF step's {suspect[:120]}", started,
                                          "pdf" if captured.get("bytes") or captured.get("unconfirmed_pdf")
                                          else captured.get("block_reason") or "page changed")

    def _wait_out_suspect_block(self, page: Any, result: DownloadResult, captured: dict[str, Any], suspect: str,
                                suspect_host: str, started: float) -> bool:
        deadline = started + self.deadlines.page_wait_sec
        activity, activity_owned = self.user_requests.observe_page_activity(page, result)
        automatic: dict[str, Any] = {}
        interaction = ExitStack()
        manual = False
        turn = False  # this window's turn to ask for the user (并行下载), once its wait needs the user
        state = ""
        reporter = None
        attention_key = f"pdf-step:{id(self)}:{result.doi}"
        try:
            from ...ui import progress_reporter as reporter
        except Exception:
            reporter = None
        shown = ""  # "verification" | "login" | "unknown"
        verification_tab = None
        fallback = self.article.paper.capture.fallback_pdf
        try:
            while time.time() < (deadline := max(deadline, automatic.get("user_until", 0.0))):
                self.user_requests.check_user_decision(result, page)
                if captured.get("bytes"):
                    self.article.events.event(result, "challenge_resolved", "pdf captured while waiting")
                    captured["suspect_block"] = None
                    return True
                if self.article.paper.capture.fallback_pdf is not fallback:
                    # The verification let the PDF through as a download, and the tab
                    # stays on "Verification successful. Waiting for ..." (Science, a
                    # fresh profile, 2026-11-09). It names neither DOI nor title on its
                    # first pages: the capture ends here and saves it unconfirmed.
                    self.article.events.event(result, "challenge_resolved", "pdf arrived while waiting, unconfirmed")
                    captured["suspect_block"] = None
                    captured["unconfirmed_pdf"] = True
                    return False
                try:
                    pages = [p for p in list(page.context.pages) if not p.is_closed()]
                except Exception:
                    pages = [page]
                if not self.webpage.pdf_viewer.is_chromium(page):
                    # Firefox: the 403 was an earlier answer and PDF.js now shows
                    # the article (JAD on ScienceDirect); read it there. A PDF bound
                    # to the citation is known by the capture's own address (Karger's
                    # waited 30 s on an "unknown" page instead, 2026-11-02).
                    for candidate in pages:
                        body = self.webpage.pdf_viewer.viewer_pdf_for_record(candidate, result.doi,
                                                                             article_pdf_urls=captured.get("article_pdf_urls"))
                        if body:
                            captured["bytes"], captured["url"] = body, str(candidate.url)
                            self.article.events.event(result, "challenge_resolved", "pdf shown in the viewer")
                            captured["suspect_block"] = None
                            return True
                state, tab = "", None
                for candidate in pages:
                    if (urlparse(str(candidate.url or "")).hostname or "").lower() == suspect_host:
                        self.webpage.kinds.raise_on_publisher_access_blocked(candidate)
                    try:
                        if (self.webpage.kinds.is_challenge_page(candidate)
                                or (candidate is verification_tab and self.webpage.kinds.challenge_continues(candidate))):
                            state, tab = "verification", candidate
                            break
                        if self._pdf_step_needs_login(candidate):
                            state = "login" if candidate == page or self.webpage.kinds.users_login_step(candidate) else "unknown"
                            tab = candidate
                            break
                    except (watchdog.BrowserUnresponsive, UserMarkedNoEntitlement):
                        raise
                    except Exception:
                        continue
                if not state and not automatic and shown not in {"verification", "login"}:
                    for candidate in pages:
                        try:
                            if suspect_host and (urlparse(str(candidate.url or "")).hostname or "").lower() == suspect_host:
                                state, tab = "unknown", candidate
                                break
                        except Exception:
                            continue
                if state == "unknown" and time.time() - started >= self.SUSPECT_UNKNOWN_GRACE_SEC:
                    captured["block_reason"] = "ip_blocked"
                    self.article.events.event(result, "ip_blocked_response", "PDF response remained blocked; no verification transition")
                    return False
                if not state:
                    if shown or automatic:
                        self.article.events.event(result, "challenge_resolved", f"{shown or 'verification'} page gone")
                    captured["suspect_block"] = None
                    return True  # the capture loop retries the PDF now
                if state == "login" and tab == page:
                    # The PDF request landed on the publisher's login/access
                    # wall in the working tab. Waiting would leave the user to
                    # do it by hand; stop this capture so fetch_one runs the
                    # automated institution login and then retries the PDF.
                    self.article.events.event(result, "pdf_step_login_required", str(getattr(page, "url", "") or ""))
                    captured["suspect_block"] = None
                    return False
                if state == "verification":
                    verification_tab = tab
                    self.webpage.kinds.raise_on_publisher_access_blocked(tab)
                    result._attention_page = tab
                    activity.observe(tab)
                    if not automatic:
                        deadline = min(deadline, self.deadlines.wait_deadline(result))
                    if not manual and self._automatic_challenge_step(tab, result, automatic, deadline):
                        page.wait_for_timeout(min(1000, max(0, (deadline - time.time()) * 1000)))
                        continue
                activity.automatic_for(0)
                if state in ("verification", "login") and not turn:
                    # Another window asking for the user first: this one waits for its turn, its time after it.
                    with watchdog.pause_operation():
                        waited = self.user_requests.take_user_turn(tab, result)
                    if waited is not None:
                        turn = True
                        deadline += waited
                if state == "verification":
                    self.user_requests.verification_attention(result, deadline)
                result._attention_page = tab
                if state != shown:
                    if state != "verification" and shown == "verification":
                        self.user_requests.verification_attention(result, None)
                    if state in ("verification", "login"):
                        deadline = min(deadline, self.deadlines.wait_deadline(result))
                    self.article.events.event(result, {"verification": "challenge_manual_wait", "login": "pdf_step_login_wait",
                                                       "unknown": "pdf_step_unknown_wait"}[state], f"{state}: {suspect}")
                    # The capsule requests attention; leave desktop focus with
                    # the user until they choose to open the browser themselves.
                    if reporter is not None:
                        try:
                            if shown:
                                reporter.clear_attention(attention_key)
                            if state == "login":
                                reporter.set_attention(attention_key, "请在浏览器窗口完成机构登录",
                                                       current=result.doi, phase="机构登录", deadline=deadline)
                                reporter.report_stage("waiting_login", current=result.doi)
                        except Exception:
                            pass
                    shown = state
                activity.observe(tab)
                activity.check()
                if not manual:
                    interaction.enter_context(watchdog.pause_operation())
                    manual = True
                try:
                    _observe_preview(page)  # what the user is asked to act on
                    page.wait_for_timeout(min(1000, max(0, (deadline - time.time()) * 1000)))
                except (watchdog.BrowserUnresponsive, UserMarkedNoEntitlement):
                    raise
                except Exception:
                    time.sleep(min(1, max(0, deadline - time.time())))
            if state in ("verification", "login"):
                self.deadlines.wait_ran_out(result)
            if state == "verification":
                # The verification page stayed up: nobody completed it. That
                # is a timeout, not evidence that the publisher blocked us.
                captured["block_reason"] = "challenge_or_viewer_timeout"
                self.article.events.event(result, "challenge_unresolved", f"{suspect} | verification not completed")
                return False
            captured["block_reason"] = "ip_blocked"
            self.article.events.event(result, "ip_blocked_response", f"{suspect} | no PDF after waiting ({shown or 'nothing shown'})")
            return False
        finally:
            if automatic.get("service_cleanup") is not None:
                automatic["service_cleanup"].close()
            self.user_requests.verification_attention(result, None)
            activity.automatic_for(0)
            result._attention_page = None
            if activity_owned:
                activity.close()
            interaction.close()
            if turn:
                self.user_requests.give_user_turn()
            if shown and reporter is not None:
                try:
                    reporter.clear_attention(attention_key)
                except Exception:
                    pass

    @staticmethod
    def pdf_step_login_required(result: DownloadResult) -> bool:
        return any(event.get("state") == "pdf_step_login_required" for event in result.events)

    SUSPECT_UNKNOWN_GRACE_SEC = 30

    def _pdf_step_needs_login(self, page: Any) -> bool:
        """The PDF tab shows a login page or an access wall (an offer, a gate, a
        denial) instead of the PDF: the shared access rule's ``out``."""
        return self.webpage.access.looks_logged_out(page)

    def _automatic_challenge_step(self, page: Any, result: DownloadResult,
                                  attempt: dict[str, Any], deadline: float) -> bool:
        """Count dispatched clicks only; reserve time for an observed user step.

        An absent/loading widget stays automatic, including late arrivals, until
        the hand-off time. A page not cleared by itself by then goes to the user
        like a visible widget we cannot operate, within the existing budget; one
        still loading or changing then, at the latest halfway to the end.
        """
        host = (urlparse(str(getattr(page, "url", "") or "")).hostname or "").lower()
        if self.article.places.is_idp_host(host):
            return False
        now = time.time()
        if not attempt:
            attempt.update(started=now, attempts=0, retry_at=now + 2)
            self.article.events.event(result, "challenge_wait", "automatic verification check")
        remaining = watchdog.operation_remaining()
        if "handoff_at" not in attempt:
            # Default 60 s wait: look automatically for 30 s and leave 30 s for
            # the user. Short waits retain half; the original deadline is fixed.
            after = float(self.article.settings.config.get("browser_stall_notify_after", 30))
            budget = max(0, deadline - now)
            if remaining is not None:
                budget = min(budget, max(0, remaining))
            attempt["handoff_at"] = now + min(after, budget / 2)
        result._verification_notify_at = attempt["handoff_at"]
        automatic_end = min(deadline, now + remaining) if remaining is not None else deadline
        activity = getattr(result, "_page_activity", None)
        if activity is not None:
            activity.automatic_for(automatic_end - now)
        if self._forward_checked_challenge(page, result, attempt, automatic_end):
            return True
        if now >= attempt["handoff_at"] and self.webpage.kinds.verification_passed(page):
            # Cloudflare's check passed, the site slow to answer (2026-12-10): no verification for the user; waited on to
            # the end, then the site's fault (wait_for_challenge).
            if not attempt.get("site_slow"):
                attempt["site_slow"] = True
                self.article.events.event(result, "challenge_observation", "verification passed: waiting for the site to respond")
            return True
        from ...browser.challenge.handlers import text_captcha
        if text_captcha.find(page):
            return self._continue_challenge(page, result, attempt, automatic_end, "image_code")
        if challenge_interaction.needs_manual_verification(page):
            widget = challenge_interaction.verification_widget(page, manual_only=True)
            if widget and not attempt.get("widget"):
                attempt["widget"] = widget  # whose widget the user is asked to complete
                self.article.events.event(result, "challenge_observation", f"manual widget: {widget}")
            kind = challenge_interaction.challenge_kind(page)
            if kind != "awswaf" and self._press_confirm_control(page, result, attempt, deadline):
                return True
            return self._continue_challenge(page, result, attempt, automatic_end, kind)
        if now >= attempt["handoff_at"] and challenge_interaction.challenge_kind(page) == "turnstile":
            return self._continue_challenge(page, result, attempt, automatic_end, "turnstile")
        if ((attempt["attempts"] >= 2 and now >= attempt["retry_at"])
                or (attempt.get("unavailable") and now >= attempt["handoff_at"])):
            kind = challenge_interaction.challenge_kind(page)
            if kind == "other" and self._page_on_its_way(page, result, attempt, now, automatic_end):
                return True
            return self._continue_challenge(page, result, attempt, automatic_end, kind)
        if attempt.get("managed") and now >= attempt["handoff_at"]:
            # Not cleared by itself by the hand-off time, no widget the program knows on it. Still loading
            # or changing, it is given until halfway to the end of the automatic time; still, unread, or
            # past that, it is the user's: the service continuation once, then the user is asked as for a
            # widget the program cannot operate. What the program cannot do is the user's (user, 2026-12-06:
            # waited on silently to the end, CNKI's Tencent click-word stood its whole wait, no reminder).
            working_until = attempt.setdefault("working_until", now + max(0.0, automatic_end - now) / 2)
            if now < working_until and challenge_interaction.still_working(page):
                if not attempt.get("working_noted"):
                    attempt["working_noted"] = True
                    self.article.events.event(result, "challenge_observation", "still loading or changing: left to finish for now")
            else:
                if self._continue_challenge(page, result, attempt, automatic_end,
                                            challenge_interaction.challenge_kind(page)):
                    return True
                if not attempt.get("asked"):
                    attempt["asked"] = True
                    self.article.events.event(result, "challenge_observation", "not cleared by itself: the user is asked")
                return False
        if now >= automatic_end:
            # No observed user action: the caller ends at its original bound.
            return True
        if self._recover_stuck_widget(page, result, attempt):
            return True
        if now >= attempt["retry_at"] and attempt["attempts"] < 2:
            if attempt.get("managed"):
                if challenge_interaction.verification_widget(page):
                    # The widget appeared after all (a frame that drew late):
                    # back to pressing it, with the budget that is left.
                    attempt["managed"] = False
                else:
                    attempt["retry_at"] = now + 3
                    return True
            reasons = []
            outcome = challenge_interaction.click_checkbox(
                page, timeout_ms=min(2500, max(1, int((automatic_end - now) * 1000))),
                checkpoint=lambda: self.user_requests.check_user_decision(result, page),
                observation=reasons.append,
                attempt=attempt["attempts"],
            )
            reason = ", ".join(dict.fromkeys(reasons)) or outcome
            if outcome == "absent" and not challenge_interaction.verification_widget(page):
                # Nothing was pressed and the page holds no widget: Cloudflare's
                # managed challenge (or an iframe still loading). A managed one
                # clears on its own; waiting is the only move, and the wait must
                # not be spent on presses that cannot happen.
                attempt["managed"] = True
                challenge_interaction.page_still_for(page)  # its changes counted from now (still_working)
                self.article.events.event(result, "challenge_managed",
                                          "no widget on the page: waiting for the challenge to clear")
                return True
            if reason != attempt.get("last_observation"):
                self.article.events.event(result, "challenge_observation", reason)
                attempt["last_observation"] = reason
            attempt["unavailable"] = outcome == "unavailable" and (not reasons or any(
                value.startswith(("actionability_timeout", "unsupported_geometry_or_title", "multiple_controls"))
                for value in reasons))
            attempt["retry_at"] = time.time() + (3 if outcome != "absent" else 1)
            if outcome == "clicked":
                attempt["attempts"] += 1
                attempt["clicked_at"] = time.time()
                if activity is not None:
                    activity.progress(page)
                self.article.events.event(result, "challenge_interaction",
                                          f"checkbox clicked; attempt {attempt['attempts']}/2; awaiting verification")
                names = [str(item.get("event"))
                         for item in challenge_interaction.interaction_events(page)]
                if names:
                    # What the widget actually reported: without it, a press that
                    # led nowhere cannot be told from one that was ignored.
                    self.article.events.event(result, "challenge_observation",
                                              "widget events: " + " -> ".join(names[-6:]))
        return True

    #: How long after the program's own click a page that names no kind is read again, not handed to the user.
    SETTLE_AFTER_CLICK_SEC = 5.0

    def _page_on_its_way(self, page: Any, result: DownloadResult, attempt: dict, now: float, automatic_end: float) -> bool:
        """Just after the program's click, or while the page still loads or changes, a page of no kind told is one on
        its way (Cloudflare's box clicked a second time, the article coming: jmdjournal and ard, Windows 2026-12-11,
        handed to the user for 1 to 3 s): read again, ``SETTLE_AFTER_CLICK_SEC`` at most from the first such read, and
        only with as long again left for the user after it (a short wait goes to the user as before)."""
        until = attempt.setdefault("settle_until", now + self.SETTLE_AFTER_CLICK_SEC)
        clicked = now - attempt.get("clicked_at", float("-inf")) < self.SETTLE_AFTER_CLICK_SEC
        if (now >= until or until > automatic_end - self.SETTLE_AFTER_CLICK_SEC
                or not (clicked or challenge_interaction.still_working(page))):
            return False
        if not attempt.get("settle_noted"):
            attempt["settle_noted"] = True
            self.article.events.event(result, "challenge_observation", "page on its way after a click: read again before asking")
        return True

    def _continue_challenge(self, page: Any, result: DownloadResult, attempt: dict,
                            deadline: float, kind: str) -> bool:
        """One bounded service continuation per verification wait and provider. Its time is the program's: the page's
        budget stands still while it runs, and what it ran past the hand-off time is the user's again after it
        (``user_until``, read where the wait turns to the user). JAMA's reCAPTCHA (Windows, 2026-12-10): two rounds from
        11 s to 54 s of a 60 s wait, on the page's budget too; the user was asked with 6 s left, then the budget ran out."""
        from ...browser.challenge.continuation import Limits, resume

        tried = attempt.setdefault("service_tried", set())
        if kind in tried:
            return False
        tried.add(kind)
        def checkpoint() -> None:
            self.user_requests.check_user_decision(result, page)
            host = (urlparse(str(getattr(page, "url", "") or "")).hostname or "").lower()
            if self.article.places.is_idp_host(host):
                from ...browser.challenge.continuation import Expired
                raise Expired
        limits = Limits(time.monotonic() + max(0, deadline - time.time()),
                        self.captcha_budget, checkpoint,
                        attempt.setdefault("service_cleanup", ExitStack()))
        started = time.time()
        try:
            with watchdog.pause_operation():
                return resume(page, self.article.settings.config, kind=kind, limits=limits,
                              observation=lambda note: self.article.events.event(result, "challenge_observation", note))
        finally:
            given = max(0.0, time.time() - max(started, attempt.get("handoff_at", started)))
            attempt["user_until"] = max(attempt.get("user_until", 0.0), deadline + given)

    def _recover_stuck_widget(self, page: Any, result: DownloadResult, attempt: dict[str, Any]) -> bool:
        """A widget that reported failure or expired gets one fresh page.

        Pressing a dead widget cannot work: the challenge has to be issued
        again. One reload per verification page, and only when the widget said
        so — a page that reported nothing is left to the existing presses.
        ``True`` says the wait continues on the reloaded page.
        """
        from ...browser import watchdog as browser_watchdog

        if attempt.get("recovered") or not attempt.get("attempts"):
            return False
        names = [str(item.get("event")) for item in challenge_interaction.interaction_events(page)]
        if not names:
            return False
        stuck = "fail" in names or "tokenExpired" in names
        if not stuck:
            return False
        attempt["recovered"] = True
        self.article.events.event(result, "challenge_observation", "widget stuck: " + " -> ".join(names[-6:]))
        try:
            page.reload(wait_until="domcontentloaded", timeout=15_000)
        except (browser_watchdog.BrowserUnresponsive, browser_watchdog.CallAbandoned):
            raise
        except Exception as exc:  # noqa: BLE001 - a reload that fails leaves the wait as it was
            self.article.events.event(result, "challenge_observation", f"reload failed: {type(exc).__name__}")
            return False
        attempt["attempts"] = 0
        attempt["retry_at"] = time.time() + 1
        return True

    def _press_confirm_control(self, page: Any, result: DownloadResult, attempt: dict[str, Any],
                               deadline: float) -> bool:
        """One press on another provider's own control, once per verification page.

        Only with ``PAPER_SEARCH_AUTO_CONFIRM=1``: it starts the provider's check
        and answers no puzzle, and a puzzle that follows is still the user's.
        ``True`` keeps the automatic wait going; the page's own change still
        decides whether verification ended.
        """
        from ...browser.challenge.local import prompt as prompt_control

        if not prompt_control.enabled() or attempt.get("confirmed"):
            return False
        attempt["confirmed"] = True
        remaining = watchdog.operation_remaining()
        budget = max(0.0, deadline - time.time())
        if remaining is not None:
            budget = min(budget, max(0.0, remaining))
        if budget <= 0.5:
            return False
        reasons: list[str] = []
        # A provider's widget is on the page but its control is not rendered yet:
        # keep looking for a little while before handing the page out. Not past the
        # time the user is to be asked (``handoff_at``, browser_stall_notify_after),
        # and not once the page has moved on: looking up to 15 s regardless kept a
        # page that let the reader through in 0.2 s on screen as a verification and
        # asked the user to complete it, and every reminder came late (Windows, real
        # Chrome, 2026-11-25; since fdebe5b5).
        widget = self.webpage.kinds.verification_widget_page(page)
        try_until = min(deadline, time.time() + prompt_control.PRESS_LIMIT_SEC
                        + (prompt_control.AWAIT_LIMIT_SEC if widget else 0.0))
        if remaining is not None:
            try_until = min(try_until, time.time() + max(0.0, remaining))
        # The first look as before; looking again only until the user is to be asked.
        look_again_until = try_until
        if widget and attempt.get("handoff_at"):
            look_again_until = min(try_until, float(attempt["handoff_at"]))
        outcome = "absent"
        first = True
        while True:
            if not first and not (self.webpage.kinds.challenge_shell(page) or self.webpage.kinds.is_challenge_page(page)):
                # Let through meanwhile: the wait sees the page and ends without asking anyone.
                self.article.events.event(result, "challenge_observation", "confirmation control: page moved on")
                return True
            room = try_until - time.time()
            if room <= 0.5:
                break
            outcome = prompt_control.click_confirm_control(
                page, timeout_ms=int(min(prompt_control.PRESS_LIMIT_SEC, room) * 1000),
                checkpoint=lambda: self.user_requests.check_user_decision(result, page),
                observation=reasons.append)
            first = False
            if (outcome == "clicked" or not widget
                    or time.time() + prompt_control.AWAIT_STEP_SEC >= look_again_until):
                break
            page.wait_for_timeout(int(prompt_control.AWAIT_STEP_SEC * 1000))
        detail = f"confirmation control: {outcome}"
        if reasons:
            detail += f" ({', '.join(dict.fromkeys(reasons))})"
        self.article.events.event(result, "challenge_observation", detail)
        if outcome == "clicked":
            self._await_check_then_forward(page, result, attempt, deadline, prompt_control)
        return outcome == "clicked"

    def _await_check_then_forward(self, page: Any, result: DownloadResult, attempt: dict[str, Any],
                                  deadline: float, prompt_control: Any) -> None:
        """After the box is pressed: wait for it to read checked, then press the page's own
        forward button once (JAMA's "Take me to my Content", which must be pressed within a
        minute of checking or the token expires while the wait goes on)."""
        reasons: list[str] = []
        checked = prompt_control.confirm_checked(page)
        refresh_left = prompt_control.REFRESH_LIMIT
        rounds = prompt_control.REFRESH_LIMIT + 1
        for round_index in range(rounds):
            if checked or self.user_requests.check_user_decision(result, page):
                break
            if prompt_control.expired(page) and refresh_left > 0:
                refresh_left -= 1
                if prompt_control.press_refresh(page, timeout_ms=2500, observation=reasons.append):
                    self.article.events.event(result, "challenge_observation",
                                              f"interstitial expired: refreshed ({refresh_left} left)")
                    page.wait_for_timeout(1500)
                    continue
            if round_index and not attempt.get("repressed"):
                attempt["repressed"] = True
                prompt_control.click_confirm_control(
                    page, timeout_ms=2000,
                    checkpoint=lambda: self.user_requests.check_user_decision(result, page),
                    observation=reasons.append)
            budget_end = min(deadline, time.time() + prompt_control.CHECKED_LIMIT_SEC)
            while time.time() < budget_end:
                if self.user_requests.check_user_decision(result, page):
                    break
                if prompt_control.confirm_checked(page):
                    checked = True
                    break
                from ...browser.challenge.handlers.recaptcha_hcaptcha import has_grid
                if has_grid(page):
                    self.article.events.event(result, "challenge_observation", "picture grid appeared; continue with service")
                    return
                page.wait_for_timeout(400)
            if checked:
                break
        detail = f"confirmation checked: {checked}"
        if reasons:
            detail += f" ({', '.join(dict.fromkeys(reasons))})"
        self.article.events.event(result, "challenge_observation", detail)
        if not checked:
            return
        self._forward_checked_challenge(page, result, attempt, deadline)

    def _forward_checked_challenge(self, page: Any, result: DownloadResult,
                                   attempt: dict[str, Any], deadline: float) -> bool:
        """Observe delayed acknowledgements even after image solving handed back.

        This is also called in manual wait: a user-completed widget gets the same
        outer submission. A successful press is remembered only for this wait.
        """
        from ...browser.challenge.local import prompt as prompt_control
        host = (urlparse(str(getattr(page, "url", "") or "")).hostname or "").lower()
        if self.article.places.is_idp_host(host) or not prompt_control.confirm_checked(page):
            return False
        if attempt.get("forwarded"):
            return True
        if time.time() >= deadline or self.user_requests.check_user_decision(result, page):
            return False
        remaining = watchdog.operation_remaining()
        room = deadline - time.time()
        if remaining is not None:
            room = min(room, remaining)
        if room <= 0:
            return False
        reasons: list[str] = []
        outcome = prompt_control.press_forward(
            page, timeout_ms=max(1, int(min(prompt_control.FORWARD_LIMIT_SEC, room) * 1000)),
            observation=reasons.append)
        if outcome == "pressed":
            attempt["forwarded"] = True
        if outcome != attempt.get("forward_outcome"):
            self.article.events.event(result, "challenge_observation",
                                      f"forward control: {outcome} ({'; '.join(reasons)})")
            attempt["forward_outcome"] = outcome
        return True  # checked is acknowledgement; the enclosing wait checks access

    def wait_for_challenge(self, page: Any, result: DownloadResult, *, deadline: float | None = None,
                            until: Callable[[], bool] | None = None, hand_over_only: bool = False) -> bool:
        """Wait while a verification page is up, until ``WaitDeadlines.wait_deadline``. ``until``: the
        wait ends, as passed, once it says what it waits for has arrived though the page
        is still up (the PDF's answer, captured while ScienceDirect's tab stayed on "Just
        a moment...": two articles failed with the PDF in hand, 2026-11-21).
        ``hand_over_only``: the PDF step's verification ends, not passed, where the wait on
        the user would begin; its caller signs in at the article and asks for the PDF again.
        Once an article, and not for a widget only a person can do: that one, and the
        verification again after the login, wait on the user as anywhere else."""
        interaction = ExitStack()
        activity, activity_owned = self.user_requests.observe_page_activity(page, result)
        automatic: dict[str, Any] = {}
        manual = False
        wait_interval_sec = 1  # a cleared verification goes on within a second
        started, phase_before = time.time(), ""
        verification_wait = None
        verification_deadline = None
        turn = False  # this window's turn to ask for the user (并行下载)
        claim: dict[str, Any] = {"site": "", "left": set()}  # this window's site to verify, and those it left (_hold_site)
        try:
            waited = False
            state_before = result.state
            checks = 0
            while True:
                self.user_requests.check_user_decision(result, page)
                if until is not None and until():
                    if waited:
                        result.state = state_before
                        self.article.events.event(result, "challenge_wait_ended", "what it waited for arrived")
                    return True
                # While the interstitial is up, look only at title and URL.
                shell = self.webpage.kinds.challenge_shell(page)
                if not shell:
                    self.webpage.kinds.raise_on_not_a_verification(page)
                if shell or self.webpage.kinds.is_challenge_page(page) or (waited and self.webpage.kinds.challenge_continues(page)):
                    if not waited or not manual:  # 并行下载: one window at a time, where the verification is now
                        held = self._hold_site(page, result, claim, self.deadlines.wait_deadline(result, deadline))
                        if held is not None:
                            if deadline is not None:
                                deadline += held
                            continue
                    if not waited:
                        deadline = self.deadlines.wait_deadline(result, deadline)
                        started, phase_before = time.time(), self.article.events.phase(result, "verification")
                        self.article.events.note_challenge_type(page, result, title_and_url_only=bool(shell))
                    waited = True
                    result.state = "challenge_or_viewer_timeout"
                    if verification_wait is not None:
                        verification_wait.observe(page, True)
                        deadline = verification_wait.deadline
                        self.user_requests.verification_attention(result, deadline)
                        from ...ui import progress_reporter
                        progress_reporter.update_attention_deadline(
                            f"verification:{id(self)}:{result.doi}", None if verification_wait.paused else deadline)
                    if time.time() >= deadline:
                        break
                    result._attention_page = page
                    auto_pending = (self._forward_checked_challenge(page, result, automatic, deadline)
                                    if manual else self._automatic_challenge_step(page, result, automatic, deadline))
                    if not auto_pending:
                        activity.automatic_for(0)
                    activity.check()
                    if not auto_pending and not manual and not automatic.get("school_reloaded") and self.article.places.is_idp_host(
                            (urlparse(str(getattr(page, "url", "") or "")).hostname or "").lower()):
                        # The school's own page, its check (Cloudflare's) not passed by the program's steps: loaded
                        # once more and its steps tried again before the user is asked (user, 2026-11-28).
                        if automatic.get("service_cleanup") is not None:
                            automatic["service_cleanup"].close()
                        automatic.clear()
                        automatic["school_reloaded"] = True
                        self.article.events.event(result, "challenge_observation", "school page reloaded once for its check")
                        try:
                            page.reload(wait_until="domcontentloaded", timeout=15_000)
                        except (watchdog.BrowserUnresponsive, watchdog.CallAbandoned):
                            raise
                        except Exception as exc:  # noqa: BLE001 - a reload that fails leaves the wait as it was
                            self.article.events.event(result, "challenge_observation", f"reload failed: {type(exc).__name__}")
                        continue
                    if (not auto_pending and not manual and hand_over_only and not automatic.get("widget")
                            and not getattr(result, "_pdf_verification_handed_over", False)):
                        # Not passed by the program's own steps (the captcha service's
                        # included): no wait on the user in the PDF step (ba77bb4e; the
                        # parameter went with Bright Data in ead266c9, its callers kept it),
                        # the school's login being what the PDF may want. Once an article:
                        # CNKI's click-word came back after the login and the article ended
                        # with no one asked (user, 2026-12-06).
                        result._pdf_verification_handed_over = True
                        self._note_where_it_ended(page, result)
                        return False
                    if not auto_pending and not manual:
                        result._attention_page = page
                        interaction.enter_context(watchdog.pause_operation())
                        manual = True
                        # Another window asking for the user first: this one waits for its turn, its time after it.
                        turn_waited = self.user_requests.take_user_turn(page, result)
                        if turn_waited is not None:
                            turn = True
                            deadline += turn_waited
                        from .login_deadline import LoginWait
                        verification_deadline = deadline = max(deadline, automatic.get("user_until", 0.0))
                        verification_wait = result._verification_wait = LoginWait(
                            deadline, time.time, idle_limit=self.article.settings.login_timeout_sec)
                        verification_wait.observe(page, True)
                        self.user_requests.verification_attention(result, deadline)
                        self.article.events.event(result, "challenge_manual_wait", "complete verification in visible browser")
                        if not any(s["why"] == "waiting for the user: verification" for s in result.snapshots):
                            self.webpage.access.snapshot(page, result, "waiting for the user: verification")
                    checks += 1
                    self.article.events.event(result, "challenge_wait", f"{'manual' if manual else 'automatic'} {checks}")
                    # Pump browser events while the user completes verification.
                    # Plain sleep can leave sync-API navigation state stale.
                    wait_ms = min(wait_interval_sec * 1000, max(0, (deadline - time.time()) * 1000))
                    if wait_ms <= 0:
                        break
                    _observe_preview(page)  # the verification page, for anyone checking in
                    remaining = watchdog.operation_remaining()
                    if remaining is not None and wait_ms >= remaining * 1000:
                        # No room for another polling interval. A scheduled
                        # delay running into the deadline is not a driver hang.
                        raise watchdog.BrowserBudgetExhausted(
                            "article page budget exhausted before next verification poll")
                    page.wait_for_timeout(wait_ms)
                    continue
                return self._resolved(page, result, state_before) if waited else True
            self.webpage.kinds.raise_on_not_a_verification(page, site_slow=bool(automatic.get("site_slow")))
            passed = not (self.webpage.kinds.is_challenge_page(page) or (waited and self.webpage.kinds.challenge_continues(page)))
            if passed:
                result.state = state_before
            else:
                self._note_where_it_ended(page, result)
                self.deadlines.wait_ran_out(result)
            return passed
        finally:
            if claim["site"]:
                site_verification.end(claim["site"])
            if automatic.get("service_cleanup") is not None:
                automatic["service_cleanup"].close()
            self.user_requests.verification_attention(result, None)
            activity.automatic_for(0)
            if verification_wait is not None:
                excluded = max(0, verification_wait.close() - verification_deadline)
                outer_wait = getattr(result, "_login_wait", None)
                if outer_wait is not None:
                    if not outer_wait.paused:
                        outer_wait.exclude_elapsed(excluded)
                elif isinstance(getattr(result, "_user_wait_deadline", None), (float, int)):
                    result._user_wait_deadline += excluded
                result._verification_wait = None
            interaction.close()
            if turn:
                self.user_requests.give_user_turn()
            if waited:
                self.article.events.phase(result, phase_before or "open")
                self.article.events.note_wait(result, "verification", started, "passed" if result.state != "challenge_or_viewer_timeout"
                                              else "not completed")
            if activity_owned:
                activity.close()
            if getattr(result, "_attention_page", None) is page:
                result._attention_page = None

    #: A verification the program does not know, or knows and cannot do: why, by the kind the record keeps.
    UNRECOGNISED = {"other": "not recognised", "image_code": "a picture code its handler does not find",
                    "cloudflare": "a Cloudflare page that may be a block"}

    def _note_where_it_ended(self, page: Any, result: DownloadResult) -> None:
        """The kind of verification a wait not passed ended on, in the record (``Events.note_challenge_type``). One the
        program does not know (other), a picture code its handler's ``find`` does not take (Oxford Academic, 2026-12-10)
        or Cloudflare's "Attention Required" (a block more often than a check) is also said once a paper, why, the
        site and the title (``challenge_unrecognised``), with the page's snapshot in its diagnostics, for the
        maintainers to add (user, 2026-12-10; ``school/tools/verification_review.py`` lists them; nothing is sent)."""
        seen = self.article.events.note_challenge_type(page, result)
        kind, title = result.challenge_type, " ".join(str(seen.get("title") or "").split())
        odd = (kind == "other" or (kind == "image_code" and not seen.get("image_code_form"))
               or (kind == "cloudflare" and title.lower().startswith("attention required")))
        if not odd or getattr(result, "_unrecognised_noted", False):
            return
        result._unrecognised_noted = True
        host = (urlparse(str(getattr(page, "url", "") or "")).hostname or "").lower()
        self.article.events.event(result, "challenge_unrecognised", f"{kind}: {self.UNRECOGNISED[kind]}: {host} | {title[:80]}")
        url = str(getattr(page, "url", "") or "")[:500]
        if not any(entry.get("url") == url for entry in result.snapshots):
            self.webpage.access.snapshot(page, result, "unrecognised verification")

    def _resolved(self, page: Any, result: DownloadResult, state_before: str) -> bool:
        """The verification page gone: passed, but for the browser's own error page in its place, which is no pass (the
        site closed the connection under its check: Karger, wt30, said challenge_resolved: chrome-error://, passed; what
        ended it is network_check's to say). The state as before the wait either way: a completed verification is not a
        timeout (a later step, e.g. supplements, would skip the article page)."""
        result.state = state_before
        if str(getattr(page, "url", "") or "").startswith("chrome-error://"):
            self.article.events.event(result, "challenge_wait_ended", "the page went to the browser's error page: not passed")
            return False
        self.article.events.event(result, "challenge_resolved", getattr(page, "url", ""))
        return True

    def _hold_site(self, page: Any, result: DownloadResult, claim: dict[str, Any], until: float) -> float | None:
        """并行下载: the site of the verification on ``page``, one window's at a time (browser/site_verification.py).
        Claimed when first seen, and again where the verification goes on at another host, the one before let go:
        Elsevier Health's journals send each to secure.jbs.elsevierhealth.com, the one host of them all, for its shared
        session (wintest47: two windows stood on its verification and clicked its box 2 s apart, neither left it for
        the other, neither passed; the host each had claimed is not in the record). Another window passing it there:
        this window leaves, waits for it and opens its own page again (``_let_other_window_verify``), once a site, and
        the seconds waited are returned; None otherwise."""
        host = (urlparse(str(getattr(page, "url", "") or "")).hostname or "").lower()
        site = site_verification.site(host)
        if site == site_verification.site(claim["site"]) or site in claim["left"]:
            return None
        if site_verification.begin(host):
            if claim["site"]:
                site_verification.end(claim["site"])
            claim["site"] = host
            return None
        claim["left"].add(site)
        return self._let_other_window_verify(page, result, host, until)

    def _let_other_window_verify(self, page: Any, result: DownloadResult, host: str, until: float) -> float:
        """并行下载: another window is passing ``host``'s verification (browser/site_verification.py). This window
        leaves the site, its own verification page not passed alongside, waits for the other to end, its page
        answering meanwhile, then opens its own page again, which the verification passed lets through. Returns the
        seconds waited."""
        own = site_verification.own_address(str(getattr(page, "url", "") or ""))
        self.article.events.event(result, "challenge_shared", f"{host}: another window is passing its verification")
        page.goto("about:blank")
        with watchdog.pause_operation():
            held = site_verification.wait(
                host, lambda: page.wait_for_timeout(int(site_verification.POLL_SEC * 1000)), until)
        self.article.events.event(result, "challenge_shared_reopen", f"after {held:.0f} s: {own[:160]}")
        open_page(page, own)
        settle(page, 2_000)
        return held

    def wait_while_site_verifies(self, page: Any, result: DownloadResult, url: str) -> None:
        """并行下载: another window is passing the site's verification; this window opens the site after it."""
        host = (urlparse(url or "").hostname or "").lower()
        if not site_verification.busy(host):
            return
        with watchdog.pause_operation():
            held = site_verification.wait(
                host, lambda: page.wait_for_timeout(int(site_verification.POLL_SEC * 1000)),
                time.time() + self.deadlines.page_wait_sec)
        self.article.events.event(result, "challenge_shared", f"{host}: opened after another window's verification ({held:.0f} s)")
