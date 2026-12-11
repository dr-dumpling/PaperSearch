"""Adapter interface and registry (publisher level, optionally journal level)."""
from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Any, Callable, Iterable

_REGISTRY: dict[str, list[type["PublisherAdapter"]]] = {}


@dataclass(frozen=True)
class SupplementLink:
    """One supplementary file offered on the article page."""

    url: str
    label: str = ""
    # Discovery failures are recorded alongside downloaded files.
    error: str = ""
    # Found on the page but not shown to be this article's (a dataset the page
    # only names): recorded with this reason, neither fetched nor counted.
    set_aside: str = ""


@dataclass(frozen=True)
class AdapterContext:
    """What an adapter may use of the download (plan §5.4.4), given when it is built: ``article``, the article being
    downloaded; ``webpage``, reading the page and acting on it; ``settings``, the run's settings (read only, the
    article's). The five hooks that do a step of the institution login are also given ``login``, the few operations
    of the login each may use (engine/login/login_for_adapters.py)."""

    article: Any
    webpage: Any

    @property
    def settings(self) -> Any:
        """The run's settings (read only): the article's, read when used."""
        return self.article.settings


class AdapterBase:
    """An adapter, or a site an adapter hands its work to (Elsevier's ScienceDirect and journal sites,
    LWW's journals.lww.com and Ovid), built with its context ``ctx``."""

    ctx: AdapterContext


class PublisherAdapter(AdapterBase):
    """Publisher-specific answers for the shared engine; ``None`` = no opinion.

    A journal with its own quirks subclasses its publisher's adapter, sets one
    or more of ``issns`` / ``hosts`` / ``doi_pattern`` and overrides only the
    hooks that differ; everything else is inherited.
    """

    #: Profile name in lower case; the registry key.
    publisher = ""
    #: Journal-level selection: print/electronic ISSNs (upper case, with hyphen).
    issns: frozenset[str] = frozenset()
    #: Journal-level selection: hosts the journal is served from (or their parent domain).
    hosts: tuple[str, ...] = ()
    #: Journal-level selection: regular expression on the lower-case DOI.
    doi_pattern: str = ""
    #: Captured PDFs must come from this article's own PDF endpoint.
    validates_article_pdf = False
    #: Event name used when a captured PDF is not accepted.
    pdf_rejected_event = "publisher_pdf_rejected"
    #: URL patterns whose PDF responses are captured natively by the browser.
    native_pdf_patterns: tuple[str, ...] = ()
    #: The site's own PDF addresses: once the page's citation PDF is one of them
    #: (batch_pdf_urls ``ArticlePdf.metadata_pdf_urls``), it comes first, is captured
    #: natively, and every other PDF response is refused.
    metadata_pdf_patterns: tuple[str, ...] = ()
    #: The site's PDF paths name no article: the article page's own citation PDF
    #: (``citation_doi`` this DOI) is the only candidate and the only PDF accepted.
    binds_pdf_to_citation = False
    #: PDF responses are read later (signed CDN URLs answer only once).
    defers_pdf_response_body = False
    #: Open PDF candidates by script navigation in the article tab.
    async_pdf_navigation = False
    # Only a complete PDF counts (%%EOF at the end, pages, not repaired): a viewer's
    # first range can start with %PDF yet hold no usable pages (Taylor & Francis).
    requires_complete_pdf = False
    # The main PDF anchor is marked as a download: keep it out of the browser's
    # download manager (Chromium writes a UUID file even when CDP took the body).
    keeps_pdf_out_of_downloads = False
    # The article's PDF endpoint redirects to a CDN copy (``is_pdf_cdn_url``); the
    # redirect is remembered as its provenance (Oxford Academic -> Silverchair).
    pdf_cdn_redirects = False
    # Without access the PDF address answers with the article's own page at that address, not a redirect to it
    # (Atypon's /doi/pdf/<DOI>: Taylor & Francis, NEJM): after the school's login, or with its session shown, it counts
    # as sent back to the article (``PdfFetcher.pdf_sent_to_article_after_login``), whose denial or offer still has to show.
    pdf_address_shows_article_page = False
    # Only the article's own PDF URLs are tried as candidates.
    article_pdf_candidates_only = False
    # Failures keep a full-page screenshot in the diagnostic packet.
    diagnostic_screenshots = True
    # A finished login that lands on the publisher's home page goes back to the
    # article once (Oxford Academic).
    returns_from_home_page = False
    # A login that ends on any other page of the publisher goes back to this
    # record's article (APS).
    returns_to_record_article = False
    # A captured response's own URL must be this article's PDF endpoint, not
    # only a hop of its redirect chain.
    binds_response_url = False
    # A CARSI login that opened no institution entry (and reached no login
    # page) ends as ``publisher_institution_entry_missing``.
    requires_institution_entry = False
    # Every PDF response that is not this article's bound PDF
    # (``binds_pdf_to_citation``) is refused and kept from the browser.
    discards_unbound_pdfs = False
    # Redirect responses are passed over while capturing: the final response
    # keeps the chain and decides whether it is the article's PDF.
    passes_over_redirects = False
    #: A script that is true while the site's own verification box shows over the page, one the engine's recogniser
    #: does not know (CNKI's Tencent box, preloaded hidden); "" for none (``PageKinds.is_challenge_page``).
    own_verification_shown_js = ""
    # Words (lower case) of the site's own IP-block page, besides the shared
    # "IP address ... blocked" rule (ACS's contact mailbox).
    block_page_markers: tuple[str, ...] = ()
    #: Articles an hour at most whatever the user's setting (rate_limit.limit_for); None = the setting alone.
    hourly_limit_cap: int | None = None
    #: Failure states of this publisher's own downloader (``downloader_class``) reported by their own names:
    #: state -> (error_type, action), beside engine/bridge.py's _FAILURE_KINDS. Unknown states are download_failed.
    failure_kinds: dict[str, tuple[str, str]] = {}
    #: Seconds from one article's end to the next one's start on this publisher's site, drawn within (low, high)
    #: (rate_limit.gap_wait); None = none. For articles it names its own way (``names_identifier``).
    article_gap_sec: tuple[float, float] | None = None

    def __init__(self, ctx: AdapterContext):
        self.ctx = ctx

    # --- Profile-level rules, asked by the PDF router (engine/router.py),
    # which works on a profile: no downloader, page or journal is known there.

    #: Supplementary-file URLs are matched after percent-decoding.
    unquotes_supplement_urls = False

    @classmethod
    def profile_pdf_candidates(cls, doi: str, source_url: str) -> list[str]:
        """PDF URLs derived from the DOI and the source page, tried before the profile's templates."""
        return []

    @classmethod
    def profile_pdf_candidate_url(cls, url: str) -> bool | None:
        """Whether ``url`` may be a PDF candidate (None = the profile's PDF URL markers decide)."""
        return None

    @classmethod
    def keeps_pdf_candidate(cls, profile: Any, url: str, doi: str) -> bool:
        """Whether the finished candidate list keeps ``url``."""
        return True

    @classmethod
    def names_supplement(cls, url: str) -> bool:
        """A supplementary file by the publisher's own file naming (``url`` lower
        case, decoded when ``unquotes_supplement_urls``); the profile's markers follow."""
        return False

    @classmethod
    def covers_site(cls, url: str) -> bool | None:
        """Whether these rules are for the site ``url`` is on, the address the DOI resolves to,
        when no profile names that site. False: another site under the publisher's DOI prefix
        that they were not written for, which takes the shared rules of a site without a profile
        (publishers/site.py). None = no opinion (the publisher's rules)."""
        return None

    @classmethod
    def names_identifier(cls, identifier: str) -> bool:
        """Whether ``identifier`` names an article the way this publisher does, with no DOI (CNKI's
        ``cnki:<export id>``): it is downloaded with this publisher's profile, without doi.org."""
        return False

    @classmethod
    def downloader_class(cls) -> type | None:
        """The publisher driver's class for this publisher, one with steps of its own (CNKI's search and
        home page: cnki.py); None = the shared ``PublisherBatchDownloader``."""
        return None

    @classmethod
    def belongs_to_article(cls, url: str, doi: str, source_url: str) -> bool | None:
        """Whether a PDF URL found on the page is this article's (None = it is)."""
        return None

    @classmethod
    def is_journal_level(cls) -> bool:
        return bool(cls.issns or cls.hosts or cls.doi_pattern)

    @classmethod
    def matches_journal(cls, *, doi: str = "", host: str = "", issns: Iterable[str] = ()) -> bool:
        if not cls.is_journal_level():
            return False
        host = (host or "").lower()
        if cls.issns and cls.issns & {str(i).upper() for i in issns}:
            return True
        if host and any(host == h or host.endswith("." + h) for h in cls.hosts):
            return True
        return bool(cls.doi_pattern and doi and re.fullmatch(cls.doi_pattern, doi.lower()))

    def login_url(self) -> str | None:
        """Start page for a stand-alone institution login."""
        return None

    def article_url(self, doi: str) -> str | None:
        """This article's page when the profile's template cannot give it (APS's
        journal codes); None: the profile's ``article_url``."""
        return None

    def login_page_url(self, page: Any) -> str | None:
        """A page to start the institution login from instead of the current one
        (e.g. the publisher's main platform for a journal's own site)."""
        return None

    def ensure_login(self, page: Any, result: Any, login: Any) -> bool | None:
        """Open the article and sign in with the publisher's own flow; True when
        the article is accessible. None = the engine's flow. ``login``: the login's
        operations this hook may use (engine/login/login_for_adapters.py), as for
        the other four hooks of a step of the login."""
        return None

    def complete_login(self, page: Any, result: Any, login: Any) -> bool | None:
        """Finish the sign-in from the current page with the publisher's own flow.
        None = the engine's flow."""
        return None

    def login_page_urls(self, page: Any) -> list[str]:
        """Pages to start the institution login from, in order; each is opened at
        most once per article. Default: ``login_page_url``."""
        url = self.login_page_url(page)
        return [url] if url else []

    def own_institution_entry(self, page: Any, result: Any) -> bool | None:
        """Open the institution login with the publisher's own flow, asked before
        the engine's whole entry lookup (the adapter's login pages included);
        True when the chooser is reached. None = the engine's lookup."""
        return None

    def open_institution_entry(self, page: Any, result: Any, login: Any) -> bool | None:
        """Open the publisher's own institution login; True when navigated."""
        return None

    def openathens_entry(self, page: Any, result: Any) -> bool | None:
        """Outside CARSI, asked before the generic OpenAthens control: the
        publisher's own way to its OpenAthens sign-in from this page. True when
        navigated, False = none here (no generic control either), None = no opinion."""
        return None

    def click_institution_control(self, page: Any, result: Any) -> bool:
        """Outside CARSI, once no generic institution control matched: click the
        publisher's own; True when clicked."""
        return False

    def fill_institution_search(self, page: Any, result: Any, login: Any) -> bool:
        """Outside CARSI: type the configured school into the publisher's own
        institution search and choose its entry; True when chosen."""
        return False

    def looks_logged_out(self, page: Any, url: str, text: str) -> bool | None:
        """A page type of this site that the shared access rule
        (engine/access_rules.py) cannot judge: True = shown without
        access, False = readable, None = the shared rule decides. Asked after the
        institution session and the reader's access, before offers and denials."""
        return None

    # Controls that open the institution login, tried before the generic ones.
    sso_selectors: tuple[str, ...] = ()

    def login_block_reason(self, page: Any, text: str) -> str | None:
        """A publisher-specific verdict on whether the login cannot proceed ("" = not blocked)."""
        return None

    def chooser_block_reason(self, page: Any, url: str, text: str) -> str | None:
        """On the publisher's own institution chooser, asked right after the
        verification checks and before every other block rule: "" = the chooser
        can be used, a reason = the login cannot proceed (None = no opinion)."""
        return None

    def content_error(self, page: Any) -> bool:
        """The publisher's own content-service error page (not a login or entitlement issue)."""
        return False

    def server_error_page(self, page: Any) -> str:
        """The site's own page for a fault on its side, shown in place of the article: its title,
        "" for any other page. The article is opened once more; the same page again is the
        publisher's error (``publisher_content_error``)."""
        return ""

    def is_redirect_page(self, url: str) -> bool:
        """A page that moves on to the article by script (wait for it to leave)."""
        return False

    def is_login_landing(self, url: str) -> bool:
        """A page of the publisher's own where its login can end once the school is
        chosen, without going on to the article: the engine opens the article."""
        return False

    def is_institution_chooser(self, url: str) -> bool:
        """A page of the publisher's own sign-in service, on another host of its
        own, where the user's organisation is searched; the configured school is
        chosen there as on a federation's chooser."""
        return False

    def institution_chooser_open(self, page: Any) -> bool:
        """The publisher's own federation/school chooser is on screen: there the
        school is chosen (``choose_institution``) and nothing else is clicked."""
        return False

    def institution_entry_signs_in(self, data: str) -> bool | None:
        """Whether an entry of the publisher's own institution search (its link,
        data attributes and hidden fields, ``data``) signs the school in through
        its identity provider: False = the publisher marks it as another route
        (IP, VPN, a work email), None = no opinion."""
        return None

    def leave_email_step(self, page: Any, result: Any) -> bool:
        """The publisher's sign-in asks for the user's work email, not the school, or
        offers only another school chosen before in this browser: go back to its
        school search before anything is typed; True when clicked."""
        return False

    def prepare_institution_choice(self, page: Any, result: Any) -> bool | None:
        """In the school choice, after the federation form and the school
        assistance, before the SeamlessAccess and publisher choosers: the
        publisher's own step on this page. False ends this pass (None = go on)."""
        return None

    def choose_institution(self, page: Any, result: Any, login: Any) -> bool | None:
        """Choose the federation and school on the publisher's own chooser; True
        when something was chosen. None = the engine's generic school assistance."""
        return None

    def follow_federated_login(self, page: Any, result: Any) -> bool:
        """On the publisher's own login page, follow its institutional (federated)
        option instead of the personal form; True when navigated."""
        return False

    def is_other_article(self, page: Any, doi: str) -> bool:
        """The page is another article's page (a login returned to a stale target)."""
        return False

    def unsupported_platform(self, page: Any) -> str | None:
        """Name of the platform the article page landed on when the engine cannot
        sign in or capture a PDF there; None = supported."""
        return None

    def page_offers_no_pdf(self, page: Any) -> bool:
        """This publisher's page type with no PDF for anyone (no control names one): once the PDF was tried first,
        the article ends as ``pdf_not_offered`` ("网站没有 PDF") instead of trying the school's login."""
        return False

    def open_pdf_entry(self, page: Any, result: Any) -> bool | None:
        """Click the article's own PDF control; True when clicked."""
        return None

    def is_article_pdf_url(self, url: str, doi: str = "") -> bool | None:
        """Whether ``url`` is this publisher's article PDF endpoint (for ``doi``)."""
        return None

    def is_pdf_cdn_url(self, url: str, doi: str) -> bool:
        """A CDN copy of this article's PDF, reached by redirect from its endpoint."""
        return False

    def is_article_page_url(self, url: str) -> bool | None:
        """Whether ``url`` is an article page of this publisher on a host outside the profile's domains."""
        return None

    def is_success_article_url(self, url: str) -> bool | None:
        """Whether ``url`` is an article page, for the access checks only (None =
        the profile's success markers decide). Unlike ``is_article_page_url`` it
        neither makes the host the publisher's nor the page a supplements page."""
        return None

    def supplements_page_url(self, doi: str) -> str | None:
        """The article page listing supplementary files (None = the profile's article URL)."""
        return None

    def supplements_page_urls(self, doi: str) -> list[str]:
        """Pages to look for supplements on, in order; the first that lists any is used."""
        url = self.supplements_page_url(doi)
        return [url] if url else []

    def supplement_links(self, page: Any, doi: str) -> list[SupplementLink] | None:
        """Supplementary files listed on the article page."""
        return None

    #: --fulltext (engine/fulltext_page.py), for a publisher whose page PaperSearch turns
    #: into Markdown: JavaScript run on the article page saying whether it shows the
    #: full text, and listing the figures' image addresses, the largest of each.
    fulltext_shown_js: str | None = None
    fulltext_images_js: str | None = None
    #: Run in the page's own world before its HTML is read (ScienceDirect keeps each formula's MathML).
    fulltext_prepare_js: str | None = None
    #: What the page says when it shows this reader the abstract alone (Optica's "Not Accessible"
    #: box), "" otherwise: the read ends at once instead of waiting for a body that is not coming.
    fulltext_withheld_js: str | None = None

    def fulltext_prepare_source(self, doi: str, page_url: str) -> str:
        """The address of a document ``fulltext_prepare_js`` needs and the page cannot fetch
        itself (PLOS's article XML is on another host without CORS): fetched in the browser
        session and given to the script as its argument. "" when the script needs none."""
        return ""

    def fulltext_page_url(self, doi: str, page_url: str) -> str:
        """The address of the article's full-text page when the download's article page is
        another one (Thieme opens /abstract/, its full text is /html/): read in a tab of its
        own on the same visit. "" when the article page is the full-text page."""
        return ""


def register(cls: type[PublisherAdapter]) -> type[PublisherAdapter]:
    _REGISTRY.setdefault(cls.publisher, []).append(cls)
    return cls


def adapter_class(publisher: str, *, doi: str = "", host: str = "",
                  issns: Iterable[str] = ()) -> type[PublisherAdapter]:
    """Most specific adapter: journal, then publisher, then the generic one."""
    classes = _REGISTRY.get((publisher or "").lower(), [])
    issns = tuple(issns)
    for cls in classes:
        if cls.matches_journal(doi=doi, host=host, issns=issns):
            return cls
    for cls in classes:
        if not cls.is_journal_level():
            return cls
    return PublisherAdapter


def publisher_naming(identifier: str) -> str:
    """The publisher (its registry key) whose own way of naming an article ``identifier`` is
    (``names_identifier``), or ""."""
    for name, classes in _REGISTRY.items():
        if any(cls.names_identifier(identifier) for cls in classes):
            return name
    return ""


# Addresses a publisher's own rules recognise whatever publisher a download is for: each adapter module registers its
# rules here (``article_pdf_endpoint``, ``article_keys_in_url``), as it registers its adapter; the engine asks
# ``known_article_pdf_url`` and ``url_article_keys``, naming no publisher.
_ARTICLE_PDF_ENDPOINTS: list[Callable[[str, str], bool]] = []
_ARTICLE_KEY_READERS: list[Callable[[str], list[str]]] = []


def article_pdf_endpoint(rule: Callable[[str, str], bool]) -> Callable[[str, str], bool]:
    """Register ``rule(url, doi)``: whether ``url`` is one publisher's article PDF endpoint by its address alone."""
    _ARTICLE_PDF_ENDPOINTS.append(rule)
    return rule


def article_keys_in_url(rule: Callable[[str], list[str]]) -> Callable[[str], list[str]]:
    """Register ``rule(url)``: what names an article in an address of one publisher's (its own identifier)."""
    _ARTICLE_KEY_READERS.append(rule)
    return rule


def known_article_pdf_url(url: str, doi: str = "") -> bool:
    """Whether ``url`` is a publisher's article PDF endpoint (for ``doi``) by its address alone: the engine's answer
    when the download's own adapter has none."""
    return any(rule(url, doi) for rule in _ARTICLE_PDF_ENDPOINTS)


def url_article_keys(url: str) -> list[str]:
    """What names an article in ``url`` by the publishers' own identifiers (Elsevier's PII)."""
    keys: list[str] = []
    for rule in _ARTICLE_KEY_READERS:
        keys += [key for key in rule(url) if key and key not in keys]
    return keys


def adapter_class_for(profile: Any) -> type[PublisherAdapter]:
    """The publisher-level adapter class of a profile (no article, host or journal known)."""
    return adapter_class(str(getattr(profile, "name", "") or ""))


def adapter_for(ctx: AdapterContext, *, doi: str = "", host: str = "",
                issns: Iterable[str] = ()) -> PublisherAdapter:
    """The adapter for the context's profile (and the DOI, host or ISSNs given), built with that context."""
    name = str(getattr(ctx.settings.profile, "name", "") or "")
    return adapter_class(name, doi=doi, host=host, issns=issns)(ctx)
