"""The paper being downloaded now (``d.article.paper``): what it is, how far it got, and two parts that live shorter
than the paper.

A paper starts only in ``Article.start_paper`` (``ItemDownload.begin``, a CNKI search's ``_start``), which builds
a fresh ``Paper`` and with it a fresh ``Capture`` and ``Route``. Inside the paper:

- ``Capture``: one run of the PDF step (``PdfStep.capture_pdf``, up to three a paper). ``Paper.begin_capture`` replaces it at
  the run's start, ``Paper.end_capture`` clears its fallback PDF at the run's end. The PDF probe of a login wait
  (``_probe_pdf``) works on a copy of its own (``begin_probe``) and gives the run's back (``end_probe``).
- ``Route``: the login's way through the publisher, federation and school hosts while ``fetch_one`` runs
  (``Places.follow_login_route``). ``Route.stop`` at its end forgets the school's side of it; the rest stays for the
  paper's supplementary files."""

from __future__ import annotations

from dataclasses import dataclass, field, replace
from typing import Any


@dataclass
class Capture:
    """One run of the PDF step: the DOI and title a PDF must name, the PDF kept in case nothing better arrives, and
    the identity verdict on the last PDF read (each PDF attempt starts without one)."""

    doi: str = ""
    expected_title: str = ""
    fallback_pdf: tuple[bytes, str] | None = None
    last_identity: dict[str, Any] | None = None


@dataclass
class Route:
    """The hosts the paper's login went through (``Places.follow_login_route``, ``_note_route_hop``)."""

    publisher_hosts: set[str] = field(default_factory=set)
    hosts: set[str] = field(default_factory=set)
    away: bool = False
    reached_school: bool = False
    last_host: str = ""
    # The school's side: its identity provider's hosts; the shared login services (Microsoft, Google, Okta) the
    # school's own login server sent the paper to, its login page there too (school_login.note_shared_login; user,
    # 2026-11-28), for the rest of this paper; a navigation there that the network ended, while fetch_one runs only
    # (``stop``).
    school_side_hosts: set[str] = field(default_factory=set)
    shared_from_school: set[str] = field(default_factory=set)
    school_unreachable: str = ""

    def stop(self) -> None:
        """fetch_one has ended: a navigation to the school's side that the network ended no longer counts (the next
        steps' network errors are their own). The school's hosts stay this paper's: its attachment step that lands
        on the school's login is told so ("login_required"; with them cleared it counted "no files", 2026-12-10).
        Another paper, or another school's try at this one, starts with a route of its own (Article.start_paper)."""
        self.school_unreachable = ""


@dataclass
class Paper:
    """The paper being downloaded now."""

    item_result: Any = None  # its DownloadResult
    item_started: float = 0.0
    record_title: str = ""  # the caller's title (bridge's PaperRecord)
    run_dir: Any = None  # its diagnostics folder
    manual_school: bool = False  # the user chose the school in the browser (progress window)
    article_host: str = ""  # the site the article opens on (Places.note_article_host)
    # What the adapter is chosen by (``_track_article_for_adapter``).
    adapter_doi: str = ""
    adapter_issns: tuple[str, ...] = ()
    adapter_page: Any = None
    shown_title: str = ""  # the title the progress window shows
    citation_pages: tuple[str, set[str]] | None = None  # (DOI, pages whose citation metadata named it)
    capture: Capture = field(default_factory=Capture)
    route: Route = field(default_factory=Route)

    def begin_capture(self, doi: str, expected_title: str) -> None:
        """A run of the PDF step starts: its own DOI and title, no fallback PDF yet."""
        self.capture = Capture(doi=doi, expected_title=expected_title)

    def end_capture(self) -> None:
        """The run has ended: its fallback PDF is not kept."""
        self.capture.fallback_pdf = None

    def begin_probe(self, doi: str, expected_title: str) -> Capture:
        """A login wait's PDF probe: a copy of the current capture with the probe's DOI and title (its fallback PDF
        stays in view); the current one, for ``end_probe``."""
        saved = self.capture
        self.capture = replace(saved, doi=doi, expected_title=expected_title)
        return saved

    def end_probe(self, saved: Capture) -> None:
        """The capture from before the probe back, with the probe's last identity verdict (the run's PDF attempt
        record reads it)."""
        saved.last_identity = self.capture.last_identity
        self.capture = saved
