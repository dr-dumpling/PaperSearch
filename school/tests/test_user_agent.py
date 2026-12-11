"""The backend's requests say they come from PaperSearch, not from another project (record 575): one User-Agent,
network.USER_AGENT, for its own requests."""
import re
from pathlib import Path
from unittest.mock import Mock, patch

import requests

from paper_search_school.utils import identifiers, network
from paper_search_school.engine import bridge
from paper_search_school.engine.batch import PublisherBatchDownloader
from paper_search_school.publishers.profiles import ELSEVIER_PROFILE

PACKAGE = Path(network.__file__).resolve().parent


def test_it_is_a_browsers_ending_in_papersearchs_name():
    assert network.USER_AGENT.startswith("Mozilla/5.0 (")
    assert network.USER_AGENT.endswith(" PaperSearch/0.4")


def test_no_request_names_another_project():
    named = sorted(str(path.relative_to(PACKAGE)) for path in PACKAGE.rglob("*.py")
                   if re.search(r"scansci[- ]pdf/\d", path.read_text(encoding="utf-8"), re.IGNORECASE))
    assert named == []


def test_the_doi_check_and_the_doi_lookup_send_it():
    session = Mock()
    session.head.return_value = Mock(status_code=200, url="https://publisher.example/article")
    with patch.object(network, "thread_session", return_value=session):
        assert identifiers.validate_doi("10.1000/x") == (True, "https://publisher.example/article")
    assert session.head.call_args.kwargs["headers"] == {"User-Agent": network.USER_AGENT}
    answer = Mock(headers={"Location": "https://publisher.example/article"})
    with patch.object(requests, "head", return_value=answer) as head:
        assert bridge._resolve_doi("10.1000/x") == "https://publisher.example/article"
    assert head.call_args.kwargs["headers"] == {"User-Agent": network.USER_AGENT}


def test_a_pdf_fetched_without_a_page_sends_it():
    downloader = PublisherBatchDownloader(config={}, profile=ELSEVIER_PROFILE)
    assert downloader.pdf_fetcher._pdf_request_headers("https://publisher.example/article.pdf") == {"User-Agent": network.USER_AGENT}
