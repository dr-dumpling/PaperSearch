"""Where the article is and who the school is (``d.article.places``): the school's entityID, names and hosts, the
login's route through the publisher, federation and school hosts, and which site the tab is on.

Part of the article (plan §5.4, the bottom layer): it reads the settings and the paper, writes the paper's route and
the two things the run learns about the school (``login_hosts_reached``, its entityID), and records events. Until step
7 the downloader chooses the adapter; Places asks for it (``adapter``)."""

from __future__ import annotations

import hashlib
import re
import unicodedata
from typing import Any, Callable
from urllib.parse import parse_qs, unquote, urlparse

from ... import federations
from ...schools import lookup as schools
from .. import access_rules
from ..batch_common import DownloadResult, logger


def _school_auth_patterns(config: dict[str, Any]) -> tuple[str, ...]:
    """The configured school's login hosts, for telling its login pages apart
    (``schools.login_hosts``: its entityID's host and those its federation lists);
    empty without one. The package names no school itself."""
    return schools.login_hosts(config)


def _latin_letters(name: str) -> bool:
    """Written in Latin letters (accents allowed): no Chinese, Japanese, Cyrillic…"""
    return any(ch.isalpha() for ch in name) and all(
        not ch.isalpha() or unicodedata.name(ch, "").startswith("LATIN") for ch in name)


class Places:
    """Where the article is and who the school is (see the module)."""

    def __init__(self, article: Any, adapter: Callable[[], Any] | None = None) -> None:
        self.article = article
        self._current_adapter = adapter
        #: Hosts the school's login went through, the whole run: a publisher's SAML POST carries their cookies too
        #: (``_note_login_host``, browser/profiles.py).
        self.login_hosts_reached: set[str] = set()
        #: The school's entityID, looked up once a run (``entity_id``).
        self._resolved_entity_id: str | None = None

    @property
    def adapter(self) -> Any:
        """The current article's adapter, as the downloader chose it."""
        return self._current_adapter()

    @property
    def federation(self) -> "federations.Federation | None":
        """The federation of the user's school (the federation layer); None: no
        school is configured and the user chooses the institution."""
        return federations.configured(self.article.settings.config)

    @staticmethod
    def canonical_school_name(text: str) -> str:
        """A school's name for comparing list labels: case, punctuation,
        parentheticals, a trailing address, "Univ"/"University" and a trailing
        "Library" do not count
        ("EXAMPLE (CITY) UNIV | https://idp.example.edu.cn/idp/shibboleth" = "Example
        University", as ACS labels them, 2026-11-02); Chinese names are kept."""
        text = re.split(r"\s+\|\s+|https?://", str(text or ""), maxsplit=1)[0]
        text = re.sub(r"\([^)]*\)|（[^）]*）", " ", text.lower()).replace("&", " and ")
        words = re.sub(r"[^a-z0-9一-鿿]+", " ", text).split()
        words = ["university" if word == "univ" else word for word in words]
        if words and words[-1] in ("library", "libraries"):
            words = words[:-1]
        if words and words[-1] == "university":
            words = words[:-1]
        return " ".join(words)

    # CARSI writes some English names with a curly apostrophe ("Xi’an"), publisher lists a straight one.
    QUOTES = str.maketrans({"\u2019": "'", "\u2018": "'"})

    _FULL_WIDTH_BRACKETS = str.maketrans({"\uff08": "(", "\uff09": ")"})

    @classmethod
    def _comparable(cls, text: str) -> str:
        """A name as entries and the school's names are compared: lower case, with
        no accent (Latin, Greek) or punctuation, brackets kept (they hold a school's
        other names). Publishers write names their own way: "Kita University St
        Hanako" for a school listed as 'Kita University "St. Hanako"' (2026-11-13)."""
        text = str(text or "").translate(cls._FULL_WIDTH_BRACKETS).replace("&", " and ")
        text = re.sub(r"[\u0300-\u036f]", "", unicodedata.normalize("NFD", text))
        text = re.sub(r"[^\w\s()]+|_", " ", unicodedata.normalize("NFC", text))
        return " ".join(text.split()).lower()

    # A login server's words after the school's name ("<entry> Single Sign-On Service",
    # a national entry on Springer Nature's list, 2026-11-14), or its route ("<school>
    # (<other name>) - OpenAthens", PNAS's only entry of a school, 2026-11-17), as
    # ``_comparable`` writes them.
    _LOGIN_SERVER_WORDS = r"(?: (?:idp|sso|identity provider|single sign on(?: service)?|login service|openathens))?"

    def institution_match_score(self, text: str) -> int:
        """3 = exactly the configured school, 2 = "<school> University" or "<school>,
        Library" (optionally a parenthetical; LibLynx names schools "<school>, Library",
        2026-11-02), 1 = merely contains it. Only 2+ is ever clicked.

        Parentheses that only repeat the school's other names keep the score of
        the name before them: Elsevier lists a school as "<Chinese name>(<English
        name>) (<English name>)", next to other schools whose names contain its own."""
        text = self._comparable(text)
        # Long English names fit: "红木兰大学(Hong Mu-lan University of Science and Technology) (...)".
        aliased = re.fullmatch(r"([^()]+?)((?:\s*\([^()]{1,120}\))+)", text)
        if aliased:
            head = self.institution_match_score(aliased.group(1))
            notes = re.findall(r"\(([^()]{1,120})\)", aliased.group(2))
            if head >= 2 and all(self.institution_match_score(note) >= 2 for note in notes):
                return head
        best = 0
        text = re.sub(r"^the ", "", text)  # "University of Kita" is "The University of Kita"
        if self.name_residue(text) == "":
            return 3  # only the school's own names ("<Chinese name> <English name>")
        for name in self.institution_names():
            name = re.sub(r"^the ", "", self._comparable(name))
            if not name:
                continue
            if text == name:
                best = max(best, 3)
            elif re.fullmatch(re.escape(name) + r"(?: university)?(?:,? (?:the )?librar(?:y|ies))?(?: \([^)]{1,40}\))?"
                              + self._LOGIN_SERVER_WORDS, text):
                best = max(best, 2)
            elif name in text:
                best = max(best, 1)
        return best

    def institution_entry_score(self, entry: dict, entity_id: str) -> int:
        ids = str(entry.get("ids") or "")
        if self.carries_entity_id(ids, entity_id):
            return 4
        score = self.institution_match_score(entry.get("t", ""))
        if score >= 2 and self.names_another_sign_in(ids, entity_id):
            return 1  # the school's name, another sign-in than the saved one: not clicked
        return score

    # The sign-in an entry names: Atypon's /action/ssostart?idp=<entityID>, SeamlessAccess's
    # saveInstitution(this, '<entityID>') in its onclick (JAMA's search, 2026-11-17).
    _ENTRY_IDP = re.compile(r"[?&]idp=([^&#\s\"']+)|saveInstitution\(\s*[^,()]*,\s*['\"]([^'\"]+)['\"]", re.I)

    def names_another_sign_in(self, text: str, entity_id: str) -> bool:
        """An entry's link names an identity provider, and not the school's saved one (Sage listed a test school with
        idp=<its library's OpenAthens entityID>, which sent the login straight back to the article, while its saved
        Shibboleth entityID signs in elsewhere; Windows 2026-11-22)."""
        if not entity_id or not text:
            return False
        named = {unquote(unquote(link or saved)).strip().lower() for link, saved in self._ENTRY_IDP.findall(text)}
        named = {value for value in named if value.startswith(("https://", "http://", "urn:"))}
        return bool(named) and entity_id.strip().lower() not in named

    def name_residue(self, text: str) -> str | None:
        """What is left of ``text`` (lower case) once the school's names are taken
        out, as words; None when it holds none of them."""
        names = sorted({re.sub(r"^the ", "", self._comparable(n)) for n in self.institution_names()} - {""},
                       key=len, reverse=True)
        rest, found = f" {self._comparable(text)} ", False
        for name in names:
            if name in rest:
                rest, found = rest.replace(name, " "), True
        return " ".join(re.sub(r"[\W_]+", " ", rest).split()) if found else None

    def search_queries(self, names: list[str]) -> list[str]:
        """The school's names to search by (straight apostrophes): its English name
        first, then the others in Latin letters, its shared login entry's own name
        last. A school's own language may be written in Latin letters with no accent
        ("Kitan yliopisto", 2026-11-13), and publishers list schools in English more
        often. Names in other scripts (Chinese, Japanese…) only for a school with none
        in Latin letters (user, 2026-11-19: only the English name typed)."""
        typed = [n.translate(self.QUOTES) for n in names]
        english, entry = (str(self.article.settings.config.get(key) or "").strip().translate(self.QUOTES)
                          for key in ("school_name_en", "school_entry_name"))
        schools_own = [q for q in typed if q != entry]
        ordered = ([q for q in schools_own if q == english] + [q for q in schools_own if q.isascii()]
                   + [q for q in schools_own if not q.isascii()] + [q for q in typed if q == entry])
        latin = [q for q in ordered if _latin_letters(q)]
        ordered = latin or ordered
        # A name with a leading "The", next also without it: a search matching the
        # words as typed finds "University of <town>" by it alone (JAMA's list, 2026-11-17).
        return list(dict.fromkeys(variant for q in ordered
                                  for variant in (q, re.sub(r"^the\s+", "", q, flags=re.I)) if variant))

    def typed_school_name(self) -> str:
        """The name typed into an institution search: the first of ``Places.search_queries``,
        the English one for a school that has it."""
        queries = self.search_queries(list(self.institution_names()))
        return queries[0] if queries else self.article.settings.institution_query

    # Campus identity-provider hostnames (idp.example.edu.cn, ids.lzu.edu.cn, sso.x.edu ...).
    IDP_HOST_RE = re.compile(r"^(?:idp?|ids|sso|cas|login|passport|auth(?:server)?|shibboleth|webauth)\.[^/]+\.edu(?:\.cn)?$")

    # Identity services schools sign in with behind their identity provider (the
    # school's own tenant there): Microsoft Entra, Okta, OneLogin, Auth0, Ping,
    # SeciossLink (2026-11-11: four schools' logins went on to these).
    _IDENTITY_SERVICE_HOSTS = ("login.microsoftonline.com", "okta.com", "oktapreview.com", "onelogin.com",
                               "auth0.com", "pingone.com", "b2clogin.com", "secioss.com")

    def institution_names(self) -> tuple[str, ...]:
        """The school being chosen, plus its English name when it is the one saved by setup.

        Setup saves both names from the federation's list; the package names no school itself.
        """
        query = (self.article.settings.institution_query or "").strip()
        names = [query] if query else []
        if query and query == schools.name(self.article.settings.config):
            names.extend(n for n in schools.names(self.article.settings.config) if n not in names)
        return tuple(names)

    def entity_id(self) -> str:
        """The configured school's SAML entityID (``schools.entity_id``), resolved once."""
        configured = str(self.article.settings.config.get("idp_entity_id") or "").strip()
        if configured:
            return configured
        resolved = self._resolved_entity_id
        if resolved is None:
            try:
                from ...settings.config import DATA_DIR

                resolved = schools.entity_id(self.article.settings.config, DATA_DIR)
            except Exception as exc:  # an unreadable copy: the names decide
                logger.info("institution: member list unreadable (%s)", type(exc).__name__)
                resolved = ""
            self._resolved_entity_id = resolved
        return resolved

    @staticmethod
    def carries_entity_id(text: str, entity_id: str) -> bool:
        """True when ``text`` (an entry's link, data attributes and hidden fields) names
        exactly ``entity_id``, plain, URL-encoded once or twice, or JSON-escaped, or by
        its SHA-1 as discovery services write it ("{sha1}<hex>": a chooser listing a
        school's federation entry and its OpenAthens one under one name, 2026-11-14)."""
        if not entity_id or not text:
            return False
        decoded = [text]
        for _ in range(2):
            decoded.append(unquote(decoded[-1]))
        pattern = re.compile(r"(?<![\w.:/-])" + re.escape(entity_id) + r"(?![\w.:/-])")
        hashed = re.compile(r"\{sha1\}" + hashlib.sha1(entity_id.encode()).hexdigest() + r"(?![0-9a-f])", re.I)
        return any(pattern.search(t.replace("\\/", "/")) or hashed.search(t) for t in decoded)

    def on_school_login_page(self, url: str) -> bool:
        """The configured school's own login page on a service shared by many
        schools (``schools.login_pages``: its OpenAthens sign-in page)."""
        return schools.on_login_page(self.article.settings.config, url)

    def is_idp_host(self, host: str) -> bool:
        """True for the configured school's identity provider or any generic campus IdP
        hostname, and for a host this item's login reached on the school's side
        (``Places.follow_login_route``)."""
        host = (host or "").lower().split(":")[0]
        if not host:
            return False
        return host in self.article.paper.route.school_side_hosts or self._known_school_host(host)

    def _known_school_host(self, host: str) -> bool:
        """The school's side by the host alone: its login hosts and domains, the
        identity services schools sign in with, a generic campus IdP hostname."""
        if any(token in host for token in _school_auth_patterns(self.article.settings.config)):
            return True
        if any(host == d or host.endswith("." + d) for d in (*schools.domains(self.article.settings.config), *self._IDENTITY_SERVICE_HOSTS)):
            return True
        return bool(self.IDP_HOST_RE.match(host))

    def follow_login_route(self, page: Any, result: DownloadResult):
        """Watch this item's main-frame navigations, every redirect hop included, by
        their addresses only (never form data); returns the function that stops.

        A login that went from the publisher through a federation, a login service
        or an address asking for an identity provider (``_route_hop``) and reached a
        host that is none of these, before it came back to the publisher, is on the
        school's side: its identity provider on a host of another domain, and what
        that signs in with. The host counts as the school's for the rest of the item
        (``Places.is_idp_host``), so nothing is chosen or typed there (2026-11-12: a
        school's OpenAthens sign-in went on to its university system's login host,
        where the school's name was typed into a field)."""
        # The paper's route (``Paper.route``) started empty with the paper (``Article.start_paper``).
        def requested(request: Any) -> None:
            if request.is_navigation_request() and request.frame == page.main_frame:
                self._note_route_hop(str(request.url or ""), result)

        def failed(request: Any) -> None:
            # A navigation to the school's side that the network ended (its login
            # server did not answer): the browser shows its own error page next.
            if request.is_navigation_request() and request.frame == page.main_frame:
                failure = str(request.failure or "")
                host = (urlparse(str(request.url or "")).hostname or "").lower()
                if "net::ERR_" in failure and "ERR_ABORTED" not in failure and self.is_idp_host(host):
                    self.article.paper.route.school_unreachable = f"{host}: {failure}"

        page.on("request", requested)
        page.on("requestfailed", failed)

        def stop() -> None:
            page.remove_listener("request", requested)
            page.remove_listener("requestfailed", failed)
            self.article.paper.route.stop()

        return stop

    def _note_route_hop(self, url: str, result: DownloadResult) -> None:
        from ...schools import school_login

        if school_login.shared_login_host(url) and self.article.paper.route.last_host:
            pro = school_login.module()
            entity = str(self.article.settings.config.get("idp_entity_id") or "").strip()
            also = school_login.pro_login_hosts(pro, entity) if pro is not None else ()
            before = set(self.article.paper.route.shared_from_school)
            school_login.note_shared_login(self.article.paper.route.last_host, url, self.article.settings.config, also, self.article.paper.route.shared_from_school)
            for host in self.article.paper.route.shared_from_school - before:
                self.article.events.event(result, "school_shared_login", f"{host} after {self.article.paper.route.last_host}")
        kind = self._route_hop(url)
        if not kind:
            return
        host = (urlparse(url).hostname or "").lower()
        if kind == "school":
            self._note_login_host(host)
            self.article.paper.route.reached_school = True
        if kind in ("school", "route"):
            self.article.paper.route.away = True
            if kind == "route" and self._names_identity_provider(url) and not self._login_service_host(host):
                # A publisher's or its platform's sign-in hub: its later pages are not the school's.
                self.article.paper.route.hosts.add(host)
        elif kind == "publisher":
            if self.article.paper.route.away and self.article.paper.route.reached_school:
                # The login went to the school's side and came back to the publisher before the wait could see it:
                # it went round, as one the wait saw (_login_round_trip). Springer (Windows, 2026-11-24): the chosen
                # school, its federated sign-on, straight back to the article, still a preview; the wait ran out on
                # the article, 原因不明 · 没进入学校登录页 (login_not_reached), for 8 papers of journals not subscribed.
                result._login_round_trip = result._route_round_trip = True
                self.article.events.event(result, "login_round_trip_returned", f"{host} (by its route)")
            self.article.paper.route.away = self.article.paper.route.reached_school = False
            # Its other pages too (a journal site's sign-in step after its article).
            self.article.paper.route.publisher_hosts.add(host)
        elif self.article.paper.route.away and host not in self.article.paper.route.hosts and host not in self.article.paper.route.school_side_hosts:
            self.article.paper.route.school_side_hosts.add(host)
            self.article.paper.route.reached_school = True
            self._note_login_host(host)
            self.article.events.event(result, "school_side_host", f"{host} after {self.article.paper.route.last_host}")
        self.article.paper.route.last_host = host

    def _note_login_host(self, host: str) -> None:
        """A host the school's sign-in went through, for the rest of the batch: its cookies go
        with a publisher's SAML POST too (``login_hosts_reached``, browser/profiles.py)."""
        if host:
            self.login_hosts_reached = self.login_hosts_reached | {host}

    def _route_hop(self, url: str) -> str:
        """What one navigation hop is to the login: ``school`` (the school's side by
        its host or its login page on a shared service), ``route`` (a federation's
        or login service's page, or an address asking for an identity provider),
        ``publisher`` (its pages, its own chooser, a host this item saw as its own),
        ``other``; "" for no web address. The publisher's own chooser is no route:
        a page the browser passed on its way back to the journal site was taken for
        the school's (2026-11-12)."""
        parsed = urlparse(url)
        host = (parsed.hostname or "").lower()
        if parsed.scheme not in ("http", "https") or not host:
            return ""
        if self._known_school_host(host) or self.on_school_login_page(url):
            return "school"
        if self._names_identity_provider(url) or self._login_service_host(host) or federations.on_discovery_page(url):
            return "route"
        if (host in self.article.paper.route.publisher_hosts or self.on_publisher_host(url)
                or self.adapter.is_institution_chooser(url)):
            return "publisher"
        return "other"

    # Query parameters by which a service provider or discovery service asks for
    # an identity provider (SAML discovery's ``entityID``, sign-in hubs' ``idp``).
    _IDP_PARAMS = frozenset({"entityid", "idp"})

    def _names_identity_provider(self, url: str) -> bool:
        """An address asking for an identity provider: it names the school's
        entityID, or an identity provider in ``_IDP_PARAMS``. An identity
        provider's own pages name none."""
        if self.carries_entity_id(url, self.entity_id()):
            return True
        return any(key.lower() in self._IDP_PARAMS and value.startswith(("http", "urn:"))
                   for key, values in parse_qs(urlparse(url).query).items() for value in values)

    @staticmethod
    def _login_service_host(host: str) -> bool:
        """A federation's own services or a login service shared by schools: never
        the school's side by its host."""
        return any(host == d or host.endswith("." + d)
                   for d in (*federations.service_domains(), *access_rules.AUTH_HOSTS))

    def school_domain(self, result: DownloadResult | None) -> str:
        """The school's own registrable domain: its entityID's, else the IdP's this item visited."""
        host = urlparse(self.entity_id()).hostname or getattr(result, "_idp_host", "")
        return access_rules.registrable_domain(host) if host else ""

    def school_or_federation_page(self, url: str, result: DownloadResult | None = None, *,
                                   include_publisher_chooser: bool = True) -> bool:
        """The school's IdP or another page of its own site (its registrable domain),
        or a federation's school chooser. Publisher-owned choosers are included
        by default; their cookie prompts can be answered separately. The school's
        own pages remain protected even if an adapter calls one a chooser."""
        host = (urlparse(url).hostname or "").lower()
        if not host:
            return False
        if self.is_idp_host(host):
            return True
        school = self.school_domain(result)
        if school and access_rules.registrable_domain(host) == school:
            return True
        if not include_publisher_chooser and self.adapter.is_institution_chooser(url):
            return False
        return self.is_federation_chooser(url)

    @staticmethod
    def on_login_site(page: Any, result: DownloadResult | None) -> bool:
        """The page is on the site the adapter sent this item's login to
        (``EntryFinder.open_adapter_login_page``: ScienceDirect's same article for an Elsevier
        journal's own site), not on the site the login came from."""
        source = str(getattr(result, "_login_site_from", "") or "") if result is not None else ""
        host = (urlparse(str(getattr(page, "url", "") or "")).hostname or "").lower()
        return bool(source and host and host != (urlparse(source).hostname or "").lower())

    # Institution choosers on another host. The school choice there is
    # automated like on the publisher's own pages; a password field on them
    # still means the page belongs to the user. A publisher's own chooser on
    # another host of its own is its adapter's ``is_institution_chooser``.
    _FEDERATION_CHOOSERS = (
        ("wayfinder.openathens.net", "/"),
        # "Find your institution" (Sage's OpenAthens route, 2026-11-01); the
        # OpenAthens account form there has a password field and stays the user's.
        ("login.openathens.net", "/auth"),
        # The federations' own discovery pages (CARSI's) come from the federation layer.
        # SeamlessAccess's discovery page behind its button (AIP, 2026-11-03): it was
        # taken for the user's own login and the school was typed by hand.
        ("service.seamlessaccess.org", "/ds"),
    )

    def is_federation_chooser(self, url: str) -> bool:
        if self.on_school_login_page(url):
            return False  # the school's own sign-in page on a shared service is the user's
        if self.adapter.is_institution_chooser(url):
            return True
        parsed = urlparse(url)
        return parsed.scheme == "https" and (federations.on_discovery_page(url) or any(
            parsed.hostname == host and parsed.path.startswith(path) for host, path in self._FEDERATION_CHOOSERS))

    def on_publisher_host(self, url: str) -> bool:
        """The publisher's own site: a profile domain, or an article page its
        adapter recognises on another host (Elsevier journals' own sites)."""
        host = (urlparse(url).hostname or "").lower()
        if any(host == domain or host.endswith("." + domain) for domain in self.article.settings.profile.base_domains):
            return True
        return self.adapter.is_article_page_url(url) is True

    def on_landing_site(self, url: str) -> bool:
        """The publisher's own site (``Places.on_publisher_host``), or the site this paper's article opened on
        past its DOI's redirects (``Places.note_article_host``), which no profile may name: Nature Digest's
        natureasia.com in Springer Nature's list, whose personal subscribers' sign-in was taken for the
        school's login page and held the publisher's 73 other papers, again after each 登录并继续
        (Windows, 2026-11-24)."""
        host = (urlparse(url).hostname or "").lower()
        return self.on_publisher_host(url) or bool(host) and host == self.article.paper.article_host

    def note_article_host(self, page: Any) -> None:
        """The site the article opened on (``Places.on_landing_site``): not one on the school's side, a
        login, chooser or federation page, nor one this paper's login has gone on to."""
        url = str(getattr(page, "url", "") or "")
        parsed = urlparse(url)
        host = (parsed.hostname or "").lower()
        if (parsed.scheme not in ("http", "https") or not host or self.article.paper.route.away
                or self.is_idp_host(host) or self.on_school_login_page(url) or self.is_auth_page(url)
                or self.is_federation_chooser(url) or self.school_login_done()):
            return
        self.article.paper.article_host = host

    def is_auth_page(self, url: str) -> bool:
        """A login, identity-provider or school-chooser page (access_rules.is_auth_url)."""
        return (access_rules.is_auth_url(url, self.article.settings.profile.auth_url_markers)
                or self.is_idp_host(urlparse(url).netloc) or self.is_federation_chooser(url))

    def school_login_done(self) -> bool:
        """This item reached its IdP; selecting a school is only an attempt."""
        result = self.article.paper.item_result
        return result is not None and (getattr(result, "_visited_idp", False) or getattr(result, "_login_round_trip", False))

    # Words that do not tell schools apart.
    _INSTITUTION_FILLER = frozenset({"university", "univ", "college", "school", "institute", "institution",
                                     "library", "libraries", "hospital", "the", "and", "for"})

    def school_names(self) -> list[str]:
        from ...schools import lookup as schools

        return [n for n in [*schools.names(self.article.settings.config), str(self.article.settings.institution_query or "").strip()] if n]

    def names_configured_school(self, label: str) -> bool:
        """The label contains the configured school's Chinese name or every
        distinctive word of its English name: "<School> University Library" is the
        school, "<Other word> Medical University" is not "<Word> Medical University"."""
        label = " ".join(str(label or "").translate(self.QUOTES).split()).lower().strip(" .,:;")
        words_in_label = set(re.findall(r"[a-z0-9]+", label))
        for name in self.school_names():
            name = " ".join(name.translate(self.QUOTES).split()).lower()
            words = {w for w in re.findall(r"[a-z0-9]+", name) if len(w) > 2 and w not in self._INSTITUTION_FILLER}
            if name in label or (words and words <= words_in_label):
                return True
        return False
