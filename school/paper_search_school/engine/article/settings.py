"""What the run was asked to do: its configuration and the options the downloader was built with
(``d.article.settings``).

Fixed once built. The configuration dict is the caller's own: orchestrator builds it for each paper and
bridge hands it in, and both keep reading it. Four steps add to it during the run, each through a method
here, on that same dict:

- ``remember_user_wait``: the user seems away, so the later waits are the short ones; or back (a press in the progress
  window), the usual ones again (waits/user_requests.py);
- ``add_school_details``: the school's login hosts and pages from its federation's list (login/login_steps.py);
- ``use_shared_downloads``: the parallel windows' downloads folder, read when Chrome starts (browser/batch_session.py);
- ``access_only``: meanwhile the download's steps end at the article's access, a visit for the files alone signing in
  first (supplements.py).

Nothing else writes into it (``test_downloader_components.py`` checks)."""

from __future__ import annotations

from contextlib import contextmanager
from dataclasses import dataclass
from typing import Any, Iterator

from ...publishers.model import PublisherProfile


@dataclass(frozen=True)
class Settings:
    """The run's settings (see the module for the four additions to ``config``)."""

    config: dict[str, Any]
    profile: PublisherProfile
    institution_query: str = ""
    login_timeout_sec: int = 180
    pdf_timeout_ms: int = 60_000
    post_login_hold_sec: int = 0
    post_run_hold_sec: int = 0
    # The institutional downloader this implementation replaced always
    # launched a *visible* browser, because its login flow is a manual
    # SSO/2FA round trip. Callers that come from that path set this flag
    # so that ``browser_headless`` in the config cannot turn the login
    # into one a headless browser cannot complete.
    require_interactive_browser: bool = False

    def remember_user_wait(self, wait: str | None) -> None:
        """The later waits of this paper and the caller's next steps are ``wait`` ("short"); None, the usual ones."""
        if wait is None:
            self.config.pop("user_wait", None)
        else:
            self.config["user_wait"] = wait

    def add_school_details(self, added: dict[str, Any]) -> None:
        """The school's login hosts and pages its federation's list gave (``_fill_school_places``)."""
        self.config.update(added)

    def use_shared_downloads(self, folder: str) -> None:
        """The parallel windows' Chrome saves its downloads into ``folder``."""
        from ...browser import backend

        self.config[backend.PARALLEL_DOWNLOADS_KEY] = folder

    @contextmanager
    def access_only(self) -> Iterator[None]:
        """Meanwhile the download's own steps end at the article's access (``login_only``: the school's login, no PDF),
        as ``paper-search school login`` does; as it was after."""
        had = "login_only" in self.config
        self.config["login_only"] = True
        try:
            yield
        finally:
            if not had:
                self.config.pop("login_only", None)
