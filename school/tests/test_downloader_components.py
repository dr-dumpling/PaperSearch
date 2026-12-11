"""The downloader's components (plan §5.4): where the moved methods are, and what adapters get."""

from __future__ import annotations

import ast
import dataclasses
from pathlib import Path
from unittest.mock import Mock, patch

import pytest

import paper_search_school
from paper_search_school.adapters.base import adapter_for
from paper_search_school.browser import backend
from paper_search_school.engine.article import Capture, Paper, Route
from paper_search_school.engine.batch import DownloadResult
from paper_search_school.publishers.profiles import ELSEVIER_PROFILE
from paper_search_school.ui import progress_reporter
from tests.support.components import make_downloader, set_settings
from paper_search_school.engine.webpage.kinds import PageKinds


def test_the_downloader_holds_its_components_and_this_runs_state_and_nothing_else():
    """Plan §5.4.6: the downloader's ``__slots__``. A stand-in set on it, for a method that is a component's now or for
    one of its own, fails at once instead of replacing nothing the program calls; ``stand_in_methods`` puts one of
    its own on one downloader."""
    from paper_search_school.cnki import CnkiDownloader
    from tests.support.components import stand_in_methods

    for d in (make_downloader(), CnkiDownloader({})):
        assert not hasattr(d, "__dict__")
        for name in ("_event", "_capture_pdf", "config", "_ensure_login"):
            with pytest.raises(AttributeError):
                setattr(d, name, Mock())
        stand_in_methods(d, _ensure_login=Mock(return_value=True))
        assert d._ensure_login(None, None) is True and isinstance(d, type(make_downloader()))
    other = make_downloader()
    assert not isinstance(other._ensure_login, Mock)  # the stand-in is that downloader's alone


def test_a_replaced_part_is_the_one_adapters_use():
    events = Mock()
    d = make_downloader(events=events)
    result = DownloadResult(doi="10.1000/x", status="failed")
    adapter_for(d.adapter_context).ctx.article.events.event(result, "adapter_event")
    events.event.assert_called_once_with(result, "adapter_event")


def test_events_keep_nothing_themselves():
    d = make_downloader()
    result = DownloadResult(doi="10.1000/x", status="failed")
    d.article.events.event(result, "article_open")
    d.article.events.phase(result, "open")
    d.article.events.close_phase(result)
    d.article.events.note_wait(result, "verification", 0, "passed")
    assert vars(d.article.events) == {}
    assert [item["state"] for item in result.events] == ["article_open", "wait"]


def test_an_adapter_gets_the_downloaders_settings_article_and_webpage_and_nothing_else_of_it():
    d = make_downloader()
    assert d.adapter.ctx is d.adapter_context  # given when the adapter is built
    for ctx in (d.adapter_context, adapter_for(d.adapter_context).ctx):
        assert ctx.settings is d.article.settings and ctx.article is d.article and ctx.webpage is d.webpage
        assert set(vars(ctx)) == {"article", "webpage"}
    set_settings(d, institution_query="Changed University")
    assert d.adapter.ctx.settings.institution_query == "Changed University"  # the article's settings, read when used


#: The engine's components by layer (plan §5.4.1), each by its module or package under engine/; the downloader's own
#: three parts (the composer, ItemDownload, BrowserSession) are one, on top; bridge, which builds the downloader,
#: above it. Any other module of engine/ is a shared one (batch_common, router, access_rules ...).
ENGINE_LAYERS = {"article": 0, "webpage": 1, "waits": 2, "pdf_fetcher": 2, "fulltext_reader": 2, "login": 3,
                 "capture": 3, "supplements": 3, "batch": 4, "article_download": 4, "browser_session": 4, "bridge": 5}
DOWNLOADER_PARTS = {"batch", "article_download", "browser_session"}


def _engine_part(dotted: str) -> str | None:
    """The part of engine/ a dotted module path is in (``article`` for paper_search_school.engine.article.paper),
    the downloader's three as one; None outside engine/."""
    parts = dotted.split(".")
    if parts[:2] != ["paper_search_school", "engine"] or len(parts) < 3:
        return None
    return "downloader" if parts[2] in DOWNLOADER_PARTS else parts[2]


def test_the_engines_components_import_only_those_below_them():
    """Plan §5.4.1: a component imports only components of lower layers (its own modules aside) and the engine's
    shared modules; a shared module imports no component. Anywhere in a file, inside functions too."""
    root = Path(paper_search_school.__file__).parent
    layers = {("downloader" if part in DOWNLOADER_PARTS else part): layer for part, layer in ENGINE_LAYERS.items()}
    found = []
    for path in sorted((root / "engine").rglob("*.py")):
        rel = path.relative_to(root / "engine")
        part = _engine_part("paper_search_school.engine." + ".".join([*rel.parts[:-1], rel.stem]))
        if rel.parts == ("__init__.py",):
            continue
        layer = layers.get(part, -1)  # a shared module: below every component
        package = ["paper_search_school", "engine", *rel.parts[:-1]]
        for node in ast.walk(ast.parse(path.read_text(encoding="utf-8"))):
            if isinstance(node, ast.ImportFrom):
                base = (package[: len(package) - (node.level - 1)] + (node.module.split(".") if node.module else [])
                        if node.level else (node.module or "").split("."))
                targets = [".".join([*base, alias.name]) for alias in node.names]
            elif isinstance(node, ast.Import):
                targets = [alias.name for alias in node.names]
            else:
                continue
            for target in targets:
                other = _engine_part(target)
                if other in layers and other != part and layers[other] >= layer:
                    found.append(f"{rel.as_posix()}:{node.lineno} imports {target}")
    assert found == []


def test_each_built_component_holds_only_those_below_it():
    """Plan §5.4.5: built bottom up, each component (and each part of one) holds only components of lower layers;
    what the composer hands down as a function (the login's probe_pdf, a context's proxy) is no component."""
    d = make_downloader()
    components = {"article": ("article", 0), "webpage": ("webpage", 1), "waits": ("waits", 2),
                  "pdf_fetcher": ("pdf_fetcher", 2), "fulltext_reader": ("fulltext_reader", 2), "login": ("login", 3),
                  "pdf_step": ("capture", 3), "supplements": ("supplements", 3)}
    owner = {id(getattr(d, name)): (name, layer) for name, (_, layer) in components.items()}
    todo = [(getattr(d, name), name, layer, package) for name, (package, layer) in components.items()]
    while todo:  # a component's parts: the objects it holds of its own package's classes
        obj, name, layer, package = todo.pop()
        for value in getattr(obj, "__dict__", {}).values():
            if id(value) not in owner and _engine_part(type(value).__module__) == package:
                owner[id(value)] = (name, layer)
                todo.append((value, name, layer, package))
    found, seen = [], set()
    stack = [getattr(d, name) for name in components]
    while stack:
        obj = stack.pop()
        if id(obj) in seen or id(obj) not in owner:
            continue
        seen.add(id(obj))
        name, layer = owner[id(obj)]
        for attribute, value in getattr(obj, "__dict__", {}).items():
            if id(value) in owner:
                other, other_layer = owner[id(value)]
                if other != name and other_layer >= layer:
                    found.append(f"{name}: {type(obj).__name__}.{attribute} is {other}'s {type(value).__name__}")
                stack.append(value)
    assert len(seen) > len(components) and found == []


# The engine's components an adapter never imports: it gets what it may use from its context and its hooks' login.
COMPONENT_MODULES = ("engine.article", "engine.webpage", "engine.waits", "engine.pdf_fetcher", "engine.fulltext_reader",
                     "engine.login", "engine.capture", "engine.supplements", "engine.batch", "engine.article_download",
                     "engine.browser_session")


def _adapter_files() -> list[tuple[Path, str]]:
    """The adapters' files: the package's, and Pro's code that builds on them where Pro is there (pro/school, not
    in the public repository): a file there, tests left out, that imports the adapters."""
    root = Path(paper_search_school.__file__).parent
    files = [(path, path.relative_to(root).as_posix()) for path in sorted((root / "adapters").rglob("*.py"))]
    repo = root.parents[1]
    pro = repo / "pro" / "school"
    for path in sorted(pro.rglob("*.py")) if pro.is_dir() else ():
        if "tests" in path.relative_to(pro).parts:
            continue
        imported = [n.module or "" for n in ast.walk(ast.parse(path.read_text(encoding="utf-8")))
                    if isinstance(n, ast.ImportFrom)]
        imported += [a.name for n in ast.walk(ast.parse(path.read_text(encoding="utf-8")))
                     if isinstance(n, ast.Import) for a in n.names]
        if any(name == "paper_search_school.adapters" or name.startswith("paper_search_school.adapters.")
               for name in imported):
            files.append((path, path.relative_to(repo).as_posix()))
    return files


def test_adapters_use_their_context_and_their_hooks_login_operations_only():
    """Plan §5.4.4: in adapters/ (and Pro's code that builds on them), ``self.ctx`` only for its settings, article
    and webpage; a ``login`` argument only in the five login hooks, each using only its own operations
    (``HOOK_OPERATIONS``, or handing ``login`` on to a hook that may use no more); no downloader and no component
    anywhere."""
    from paper_search_school.engine.login.login_for_adapters import HOOK_OPERATIONS

    found = []
    for path, where in _adapter_files():
        tree = ast.parse(path.read_text(encoding="utf-8"))
        parents = {child: parent for parent in ast.walk(tree) for child in ast.iter_child_nodes(parent)}
        for node in ast.walk(tree):
            if isinstance(node, ast.Attribute) and node.attr == "d" and ast.unparse(node.value) == "self":
                found.append(f"{where}:{node.lineno} self.d")
            elif isinstance(node, ast.Name) and node.id == "downloader":
                found.append(f"{where}:{node.lineno} downloader")
            elif (isinstance(node, ast.Attribute) and node.attr == "ctx" and ast.unparse(node.value) == "self"
                  and not isinstance(node.ctx, ast.Store)):  # given when built: ``self.ctx = ctx``
                use = parents.get(node)
                if not (isinstance(use, ast.Attribute) and use.attr in {"settings", "article", "webpage"}):
                    found.append(f"{where}:{node.lineno} {ast.unparse(use)[:60]}")
            elif isinstance(node, ast.ImportFrom) and node.module:
                module = node.module.lstrip(".")
                if any(module == c or module.startswith(c + ".") for c in COMPONENT_MODULES):
                    found.append(f"{where}:{node.lineno} imports {module}")
            elif isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)) and "login" in [a.arg for a in node.args.args]:
                allowed = HOOK_OPERATIONS.get(node.name)
                if allowed is None:
                    found.append(f"{where}:{node.lineno} {node.name} takes login")
                    continue
                for inner in ast.walk(node):
                    if not (isinstance(inner, ast.Name) and inner.id == "login"):
                        continue
                    use = parents.get(inner)
                    if isinstance(use, ast.Attribute):
                        if use.attr not in allowed:
                            found.append(f"{where}:{inner.lineno} {node.name} uses login.{use.attr}")
                    elif not (isinstance(use, ast.Call) and isinstance(use.func, ast.Attribute)
                              and HOOK_OPERATIONS.get(use.func.attr, {None}) <= allowed):
                        found.append(f"{where}:{inner.lineno} {node.name} hands login to {ast.unparse(use)[:60]}")
    assert found == []


def test_settings_are_fixed_once_built():
    d = make_downloader(profile=ELSEVIER_PROFILE)
    with pytest.raises(dataclasses.FrozenInstanceError):
        d.article.settings.profile = None
    assert d.article.settings.profile is ELSEVIER_PROFILE


def test_the_three_additions_go_into_the_callers_own_configuration():
    config = {}  # the dict orchestrator builds and bridge hands in, read by both afterwards
    settings = make_downloader(config).article.settings
    assert settings.config is config
    settings.remember_user_wait("short")
    settings.add_school_details({"idp_domains": ["school.example"]})
    settings.use_shared_downloads("/tmp/downloads")
    assert config == {"user_wait": "short", "idp_domains": ["school.example"],
                      backend.PARALLEL_DOWNLOADS_KEY: "/tmp/downloads"}


WRITES = {"update", "setdefault", "pop", "popitem", "clear", "__setitem__", "__delitem__"}


def test_nothing_but_settings_writes_into_the_run_configuration():
    """The run's configuration (``settings.config``) is the caller's dict: only Settings' three methods add to it.
    Writes into it, and names bound to it (a write through one would not show), anywhere else in the package."""
    package = Path(paper_search_school.__file__).parent
    found = []
    for path in sorted(package.rglob("*.py")):
        if path == package / "engine" / "article" / "settings.py":
            continue
        for node in ast.walk(ast.parse(path.read_text(encoding="utf-8"))):
            if isinstance(node, ast.Subscript) and isinstance(node.ctx, (ast.Store, ast.Del)):
                target = node.value
            elif isinstance(node, ast.Call) and isinstance(node.func, ast.Attribute) and node.func.attr in WRITES:
                target = node.func.value
            elif isinstance(node, (ast.Assign, ast.AnnAssign, ast.NamedExpr)) and node.value is not None:
                target = node.value
            else:
                continue
            if ast.unparse(target).endswith("settings.config"):
                found.append(f"{path.relative_to(package)}:{node.lineno} {ast.unparse(node)[:100]}")
    assert found == []


def test_a_paper_starts_with_nothing_of_the_previous_one():
    """Two papers in a row on one downloader: the second has none of the first's state; the settings, and what the run
    learned about the school, stay."""
    d = make_downloader()
    first = d.article.start_paper(DownloadResult(doi="10.1000/a", status="failed"), started=1.0, record_title="A",
                                  run_dir="/runs/a")
    first.manual_school, first.article_host, first.shown_title = True, "a.example", "Title A"
    first.adapter_doi, first.adapter_issns, first.adapter_page = "10.1000/a", ("1234-5678",), object()
    first.citation_pages = ("10.1000/a", {"https://a.example/a"})
    first.begin_capture("10.1000/a", "Title A")
    first.capture.fallback_pdf, first.capture.last_identity = (b"%PDF", "https://a.example/a.pdf"), {"verdict": "this"}
    first.route.publisher_hosts.add("a.example")
    first.route.hosts.add("idp.school.example")
    first.route.away = first.route.reached_school = True
    first.route.last_host = "idp.school.example"
    first.route.school_side_hosts.add("idp.school.example")
    first.route.shared_from_school.add("login.microsoftonline.com")
    first.route.school_unreachable = "idp.school.example: net::ERR_TIMED_OUT"
    d.article.places.login_hosts_reached, d.article.places._resolved_entity_id = {"idp.school.example"}, "https://idp.school.example/idp"
    settings = d.article.settings

    second_result = DownloadResult(doi="10.1000/b", status="failed")
    second = d.article.start_paper(second_result, started=2.0, record_title="B", run_dir="/runs/b")
    assert second is d.article.paper and second is not first
    assert second == Paper(item_result=second_result, item_started=2.0, record_title="B", run_dir="/runs/b")
    assert second.capture == Capture() and second.route == Route()
    assert d.article.settings is settings
    assert (d.article.places.login_hosts_reached, d.article.places._resolved_entity_id) == ({"idp.school.example"}, "https://idp.school.example/idp")


def test_the_next_paper_shows_its_title_even_when_the_previous_one_had_the_same():
    d = make_downloader()
    shown = []
    with patch.object(progress_reporter, "update", side_effect=lambda **fields: shown.append(fields.get("title"))):
        for doi in ("10.1000/a", "10.1000/b"):
            d.article.start_paper(DownloadResult(doi=doi, status="failed"), started=0.0, record_title="Same Title")
            d.article.paper.begin_capture(doi, "Same Title")
            d.article.identity.show_title()
    assert shown == ["Same Title", "Same Title"]


def test_the_routes_stop_forgets_only_a_school_it_could_not_reach():
    route = Route(publisher_hosts={"a.example"}, hosts={"idp.school.example"}, away=True, reached_school=True,
                  last_host="idp.school.example", school_side_hosts={"idp.school.example"},
                  shared_from_school={"login.microsoftonline.com"}, school_unreachable="idp.school.example: net::ERR")
    route.stop()
    assert route == Route(publisher_hosts={"a.example"}, hosts={"idp.school.example"}, away=True, reached_school=True,
                          last_host="idp.school.example", school_side_hosts={"idp.school.example"},
                          shared_from_school={"login.microsoftonline.com"})


def test_the_attachment_step_knows_the_papers_school_login_and_the_next_paper_does_not():
    """The school's login on a host its route alone showed to be the school's: after fetch_one (Route.stop) the
    attachment step landing there was told no files, not that it needs the login (2026-12-10)."""
    d = make_downloader()
    d.article.start_paper(DownloadResult(doi="10.1000/a", status="failed"), started=0.0)
    school = "https://portal.hongmulan-system.example/start"
    assert not d.article.places.is_auth_page(school)  # nothing but the route says it is the school's
    d.article.paper.route.school_side_hosts.add("portal.hongmulan-system.example")
    d.article.paper.route.stop()
    assert d.article.places.is_auth_page(school)
    d.article.start_paper(DownloadResult(doi="10.1000/b", status="failed"), started=1.0)
    assert not d.article.places.is_auth_page(school)


def test_a_capture_run_and_a_probe_inside_it():
    paper = Paper()
    paper.begin_capture("10.1000/a", "Title A")
    run = paper.capture
    run.fallback_pdf, run.last_identity = (b"%PDF", "https://a.example/a.pdf"), {"verdict": "unknown"}
    # A login wait's probe: its own DOI and title, the run's fallback PDF in view.
    saved = paper.begin_probe("10.1000/a", "Citation Title")
    assert saved is run and paper.capture is not run
    assert paper.capture == Capture("10.1000/a", "Citation Title", run.fallback_pdf, {"verdict": "unknown"})
    paper.capture.fallback_pdf, paper.capture.last_identity = (b"%PDF", "https://b.example/b.pdf"), {"verdict": "other"}
    paper.end_probe(saved)
    # The run's capture back; the probe's identity verdict stays, as the attempt record reads it.
    assert paper.capture is run
    assert run == Capture("10.1000/a", "Title A", (b"%PDF", "https://a.example/a.pdf"), {"verdict": "other"})
    paper.end_capture()
    assert run == Capture("10.1000/a", "Title A", None, {"verdict": "other"})
    paper.begin_capture("10.1000/a", "Title A")
    assert paper.capture == Capture("10.1000/a", "Title A") and paper.capture is not run


def test_the_articles_identity_never_reaches_its_pdf_part():
    """The PDF part (article/pdf.py) asks the identity part, never the other way round."""
    tree = ast.parse((Path(paper_search_school.__file__).parent / "engine" / "article" / "identity.py").read_text(encoding="utf-8"))
    imports = [ast.unparse(n) for n in ast.walk(tree) if isinstance(n, (ast.Import, ast.ImportFrom))
               and any(part == "pdf" for part in ((n.module or "") if isinstance(n, ast.ImportFrom) else "").split("."))]
    uses = [ast.unparse(n) for n in ast.walk(tree) if isinstance(n, ast.Attribute) and n.attr == "pdf"]
    assert imports == [] and uses == []


def test_a_sites_own_component_overrides_only_what_its_base_has():
    """A site's own driver (cnki.py) names its subclass of a component, chosen when the component is built
    (``verification_waits_class``). A method there that its base lacks under the same name is never called by the
    shared code: a rename on the base would leave it behind."""
    from paper_search_school.cnki import CnkiDownloader, CnkiNavigation, CnkiVerificationWaits
    from paper_search_school.engine.batch import PublisherBatchDownloader

    drivers, todo = [], [PublisherBatchDownloader]
    while todo:
        for sub in todo.pop().__subclasses__():
            drivers.append(sub)
            todo.append(sub)
    chosen = {}
    for driver in drivers:
        for name in [n for n in dir(PublisherBatchDownloader) if n.endswith("_class") and not n.startswith("__")]:
            own, shared = getattr(driver, name), getattr(PublisherBatchDownloader, name)
            if own is not shared:
                assert issubclass(own, shared), (driver.__name__, name)
                chosen[own] = shared
    assert CnkiDownloader.verification_waits_class is CnkiVerificationWaits
    assert CnkiDownloader.navigation_class is CnkiNavigation
    assert chosen.get(CnkiVerificationWaits) is PublisherBatchDownloader.verification_waits_class
    assert chosen.get(CnkiNavigation) is PublisherBatchDownloader.navigation_class
    orphaned = [f"{sub.__name__}.{name}" for sub, base in chosen.items() for name, value in vars(sub).items()
                if not name.startswith("__") and (callable(value) or isinstance(value, (staticmethod, classmethod, property)))
                and not hasattr(base, name)]
    assert orphaned == []


def test_a_cnki_run_waits_through_its_own_verification_part_and_another_run_does_not():
    """CNKI's driver builds the waits with its verification part: the shared wait reaches its count (a second
    verification within REPEAT_WINDOW_SEC ends the run). Another publisher's run gets the shared part."""
    import time

    from paper_search_school import cnki
    from paper_search_school.adapters.base import adapter_class_for
    from paper_search_school.engine.batch import PublisherBatchDownloader
    from paper_search_school.engine.waits.verification import VerificationWaits
    from paper_search_school.publishers.profiles import get_publisher_profile

    d = cnki.CnkiDownloader({})
    assert type(d.waits.verification) is cnki.CnkiVerificationWaits
    d.webpage.access.snapshot = lambda *a, **k: None
    page = Mock(url="https://kns.cnki.net/verify/home?captchaType=blockPuzzle")
    first = DownloadResult(doi="cnki:x", status="failed")
    following = DownloadResult(doi="cnki:y", status="failed")
    cnki._verifications.clear()
    try:
        with patch.object(PageKinds, "is_challenge_page", return_value=True), \
                patch.object(VerificationWaits, "wait_for_challenge", return_value=True) as shared:
            assert d.waits.verification.wait_for_challenge_with_deadline(page, first, time.time() + 60) is True
            assert d.waits.verification.wait_for_challenge_with_deadline(page, following, time.time() + 60) is False
    finally:
        cnki._verifications.clear()
    assert shared.call_count == 1 and "deadline" in shared.call_args.kwargs
    assert following.reason == cnki.VERIFICATION_REPEATED
    assert cnki.VERIFICATION_REPEATED in [event["state"] for event in following.events]
    elsevier = get_publisher_profile("elsevier")
    driver = adapter_class_for(elsevier).downloader_class() or PublisherBatchDownloader
    assert type(driver({}, profile=elsevier).waits.verification) is VerificationWaits


def test_a_cnki_run_warms_up_through_its_own_navigation_part_and_another_run_does_not(monkeypatch, tmp_path):
    """The engine's warm-up before an article (ItemDownload.open_and_capture) reaches CNKI's: its home page, the site
    it leads to kept, the advertisement overlay closed; with the warm-up off and the site known, not again. The
    navigation part waits out verifications with the same verification part the downloader holds. Another
    publisher's run gets the shared part, which opens its article site's root."""
    from paper_search_school import cnki
    from paper_search_school.adapters.base import adapter_class_for
    from paper_search_school.adapters.cnki import pages
    from paper_search_school.browser.challenge import warmup
    from paper_search_school.engine.article_download import ItemDownload
    from paper_search_school.engine.batch import PaperRecord, PublisherBatchDownloader
    from paper_search_school.engine.waits.navigation import Navigation
    from paper_search_school.publishers.profiles import get_publisher_profile

    monkeypatch.setattr(cnki, "_site", "")
    d = cnki.CnkiDownloader({})
    assert type(d.waits.navigation) is cnki.CnkiNavigation
    assert d.waits.navigation.verification is d.waits.verification
    page = Mock(url=pages.HOME)
    item = ItemDownload(d, page, PaperRecord(doi="cnki:x"), tmp_path)
    item.result = DownloadResult(doi="cnki:x", status="failed", article_url="https://kns.cnki.net/kcms2/article/abstract?v=x")
    d.waits.verification.wait_while_site_verifies = Mock()
    # The article step ends there: only the warm-up is wanted.
    monkeypatch.setattr(ItemDownload, "_prepare_article", Mock(return_value=item.result))
    d.webpage.controls.close_advertisement_overlay = Mock()
    with patch.object(warmup, "warm", return_value="opened") as warm:
        assert item.open_and_capture() is item.result
        d.article.settings.config["browser_session_warmup"] = False
        item.open_and_capture()
    assert [call.args[1] for call in warm.call_args_list] == [pages.HOME]
    assert cnki._site == "cn"
    d.webpage.controls.close_advertisement_overlay.assert_called_once_with(page, item.result)
    assert [e["detail"] for e in item.result.events if e["state"] == "session_warmup"] == [f"{pages.HOME}: opened"]
    elsevier = get_publisher_profile("elsevier")
    other = (adapter_class_for(elsevier).downloader_class() or PublisherBatchDownloader)({}, profile=elsevier)
    assert type(other.waits.navigation) is Navigation and other.waits.navigation.verification is other.waits.verification
    article = DownloadResult(doi="10.1016/x", status="failed", article_url="https://www.sciencedirect.com/science/article/pii/X")
    with patch.object(warmup, "warm", return_value="skipped") as warm:
        other.waits.navigation.warm_session(Mock(url="about:blank"), article)
    assert warm.call_args.args[1] == article.article_url


def test_a_cnki_run_sees_tencents_box_through_its_adapter():
    """CNKI's verification box is its adapter's to say; the adapter is CNKI's on every CNKI page, a search page with
    no article tracked included; another publisher's run does not read the box."""
    from paper_search_school.adapters.cnki import CnkiAdapter
    from paper_search_school.cnki import CnkiDownloader
    from paper_search_school.publishers.profiles import get_publisher_profile

    d = CnkiDownloader({})
    shown = Mock(evaluate=Mock(return_value=True), url="https://kns.cnki.net/kns8s/search", frames=[])
    d._track_article_for_adapter(shown, "")  # a search page: no article tracked
    assert type(d.adapter) is CnkiAdapter
    assert d.webpage.kinds.is_challenge_page(shown) is True
    d._track_article_for_adapter(shown, "10.1000/cnki-fixture")
    assert type(d.adapter) is CnkiAdapter and d.webpage.kinds.is_challenge_page(shown) is True
    assert d.adapter.own_verification_shown_js
    other = make_downloader(profile=get_publisher_profile("elsevier"))
    assert other.adapter.own_verification_shown_js == ""  # another publisher's run does not read the box
