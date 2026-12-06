"""CNKI's search pages as PaperSearch reads them: addresses, selectors, the scripts run in the page, and
the parsing of what they return. Checked 2026-12-06 on kns.cnki.net (network in China); the selectors follow
cookjohn/cnki-skills (MIT, checked 2026-03). When CNKI changes its pages, this file is what changes.

- The site follows the network's exit, not the browser's language: www.cnki.net sends a network it takes
  for one abroad (a proxy's global mode) to its overseas site oversea.cnki.net (``site_of``), which
  PaperSearch does not use.
- Search from the home page's own flow: a search page opened by its address without it is sent to the
  "安全验证" page, and so is an article's address that did not come from a search a moment before (a
  ``v=`` link hours old, the old ``detail.aspx?filename=`` address: 2026-12-06).
- The search page has a field list and its own box.
- A result row's check box holds the article's export id (``input.cbItem``): the same for an article
  from every machine, so it names the article (``cnki:<export id>``). The export API gives a page's
  records from those ids, one request each.
"""
from __future__ import annotations

import re
from typing import Any
from urllib.parse import urlparse

HOME = "https://www.cnki.net/"
SEARCH_PAGE = "https://kns.cnki.net/kns8s/defaultresult/index"
SEARCH_INPUT = "input.search-input"
SEARCH_BUTTON = "input.search-btn"
UNIPLATFORM = "NZKPT"
RESULT_ROWS = ".result-table-list tbody tr"
#: The results' tabs by kind of literature (``ul.doctype-menus``, each with its count), by the kind PaperSearch takes:
#: 学术期刊, 学位论文 (博士 and 硕士), 会议, 报纸 (2026-12-06).
KINDS = {"journal": "JOURNAL", "thesis": "DISSERTATION", "conference": "CONFERENCE", "newspaper": "NEWSPAPER"}
KIND_TAB = 'ul.doctype-menus > li > a[name="classify"][resource="{resource}"]'
TOTAL = ".pagerTitleCell"
#: The search page's fields (``.sort-list li[data-val]``), by the code PaperSearch takes.
FIELDS = {"SU": "主题", "TKA": "篇关摘", "KY": "关键词", "TI": "篇名", "FT": "全文", "AU": "作者",
          "AF": "作者单位", "AB": "摘要", "LY": "文献来源", "DOI": "DOI"}
#: 专业检索 (2026-12-06, Mac): its page, its expression box and button, its 出版年度 boxes (from, to). Its results page is
#: the ordinary one: the same rows, tabs and pages.
EXPERT_PAGE = "https://kns.cnki.net/kns8s/AdvSearch?type=expert"
EXPERT_INPUT = "textarea.majorSearch"
EXPERT_BUTTON = "input.btn-search"
DATE_BOXES = ("#datebox0", "#datebox1")
DATE_SET_JS = r"""([selector, value]) => {
  const box = document.querySelector(selector);
  if (!box) return false;
  box.value = value;
  box.dispatchEvent(new Event('input', {bubbles: true}));
  box.dispatchEvent(new Event('change', {bubbles: true}));
  return true;
}"""
#: The thesis tab's own tabs by degree (博士, 硕士), in its drop-down.
DEGREES = {"doctoral": "RMJLXHZ3", "master": "JQIRZIYA"}
DEGREE_TAB = 'ul.doctype-menus a[classid="{classid}"]'
#: An expression's fields: the search page's, and those only an expression has.
EXPERT_FIELDS = {**FIELDS, "FU": "基金", "RP": "通讯作者", "FI": "第一作者"}
OPERATORS = ("AND", "OR", "NOT")
MAX_CONDITIONS = 10
MAX_VALUES = 10


def expert_expression(conditions: Any) -> str:
    """CNKI's expert expression for ``conditions``: each {"field", "values", "op"}, a field (EXPERT_FIELDS) and its values,
    any one of which matches (OR), joined to the conditions before it by its op: AND (default), OR or NOT, in order
    (brackets where the op changes: CNKI's three are of one rank). The first one's op is not used, and it cannot be NOT.
    ValueError on what it cannot take."""
    if not isinstance(conditions, (list, tuple)) or not conditions:
        raise ValueError("no condition")
    if len(conditions) > MAX_CONDITIONS:
        raise ValueError(f"at most {MAX_CONDITIONS} conditions")
    expression, last = "", ""
    for number, condition in enumerate(conditions, 1):
        if not isinstance(condition, dict):
            raise ValueError(f"condition {number}: {{field, values, op}}")
        field = str(condition.get("field") or "").strip().upper()
        if field not in EXPERT_FIELDS:
            raise ValueError(f"condition {number}: field {field or '(none)'} is not one of {', '.join(EXPERT_FIELDS)}")
        given = condition.get("values")
        given = [given] if isinstance(given, str) else list(given or ())
        # A quote would end the value: CNKI's expressions quote with ' alone.
        values = [v for v in (" ".join(str(x).replace("'", " ").split())[:100] for x in given) if v]
        if not values:
            raise ValueError(f"condition {number}: {field} has no value")
        if len(values) > MAX_VALUES:
            raise ValueError(f"condition {number}: at most {MAX_VALUES} values")
        op = str(condition.get("op") or "AND").strip().upper()
        if op not in OPERATORS:
            raise ValueError(f"condition {number}: op {op} is not AND, OR or NOT")
        term = " OR ".join(f"{field}='{value}'" for value in values)
        term = f"({term})" if len(values) > 1 else term
        if not expression:
            if op == "NOT" and number == 1 and condition.get("op"):
                raise ValueError("the first condition cannot be NOT: nothing to leave it out of")
            expression = term
            continue
        if last and op != last:
            expression = f"({expression})"
        expression, last = f"{expression} {op} {term}", op
    return expression

_ZERO_WIDTH = re.compile("[­᠎​-‏‪-‮⁠-⁯﻿]")
_EXPORT_ID = re.compile(r"[A-Za-z0-9_\-!]{16,400}")
# Markup the export's fields keep (an abstract's "g·L<sup>-1</sup>"): its words stay, the tags go.
_INLINE_TAGS = re.compile(r"</?(?:sup|sub|i|b|em|strong|span|font)(?:\s[^>]*)?>", re.I)
CNKI_ID = re.compile(r"cnki:([A-Za-z0-9_\-!]{16,400})")


def site_of(url: str) -> str:
    """``cn``, ``oversea`` (CNKI's overseas site) or "" for a page address."""
    host = (urlparse(str(url or "")).hostname or "").lower()
    if host == "oversea.cnki.net" or host.endswith(".oversea.cnki.net"):
        return "oversea"
    if host == "cnki.net" or host.endswith(".cnki.net"):
        return "cn"
    return ""


def clean(text: Any) -> str:
    """Page text without invisible characters (some titles carry them)."""
    return " ".join(_ZERO_WIDTH.sub("", str(text or "")).split())


def cnki_id(export_id: str) -> str:
    return f"cnki:{export_id}" if _EXPORT_ID.fullmatch(str(export_id or "")) else ""


def export_id_of(identifier: str) -> str:
    match = CNKI_ID.fullmatch(str(identifier or "").strip())
    return match.group(1) if match else ""


def title_key(title: str) -> str:
    """A title compared without spaces, punctuation and case (a search row against the record)."""
    return re.sub(r"[\W_]+", "", clean(title)).lower()


# The rows of the current results page and the totals. Authors: the cell's text, split at semicolons. The source is
# the journal's cell (td.source), or the university's in the thesis tab's table (td.unit, 学位授予单位; 2026-12-06).
ROWS_JS = r"""() => {
  const text = el => (el ? el.innerText || el.textContent || '' : '').replace(/\s+/g, ' ').trim();
  const rows = [...document.querySelectorAll('.result-table-list tbody tr')];
  return {
    total: text(document.querySelector('.pagerTitleCell')),
    page: text(document.querySelector('.countPageMark')),
    rows: rows.map(row => {
      const link = row.querySelector('td.name a.fz14');
      return {
        title: text(link), href: link ? link.href : '',
        exportId: (row.querySelector('input.cbItem') || {}).value || '',
        authors: text(row.querySelector('td.author')), source: text(row.querySelector('td.source, td.unit, td.hy-name')),
        date: text(row.querySelector('td.date')), cited: text(row.querySelector('td.quote')),
        downloads: text(row.querySelector('td.download')), free: !!row.querySelector('.freeIdent:not(.is-hide)')};
    })};
}"""

# The search page's field, as its list's item would set it: the search reads the hidden #selectfield (its value,
# korder and data-opt, the item's match kind), the box shows the item's name. A script's click on the item changed
# nothing, and in a download the list did not open on hover (2026-12-06). The name shown, or "" without the list.
FIELD_SET_JS = r"""(code) => {
  const item = document.querySelector(`.sort-list li[data-val="${code}"]`);
  const field = document.querySelector('#selectfield');
  const shown = document.querySelector('.sort-default span');
  if (!item || !field) return '';
  const a = item.querySelector('a') || item;
  const name = (a.getAttribute('title') || a.textContent || '').trim();
  field.value = code;
  field.setAttribute('value', code);
  field.setAttribute('korder', code);
  field.setAttribute('data-opt', a.getAttribute('value') || 'DEFAULT');
  field.setAttribute('title', name);
  if (shown) { shown.textContent = name; shown.setAttribute('title', name); }
  document.querySelectorAll('.sort-list li').forEach(li => {
    li.classList.toggle('cur', li === item);
    li.setAttribute('name', li === item ? 'true' : 'false');
  });
  return shown ? shown.textContent.trim() : name;
}"""

# The export API for the given ids, one request after another, in the page (its cookies and origin). Its
# formats must be these three: without EndNote it answers "暂无数据" (2026-12-06).
EXPORT_JS = r"""async ({ids, plat, gap}) => {
  const out = [];
  for (const id of ids) {
    try {
      const r = await fetch(location.origin + '/dm8/API/GetExport', {method: 'POST', credentials: 'include',
        headers: {'Content-Type': 'application/x-www-form-urlencoded'},
        body: new URLSearchParams({filename: id, displaymode: 'GBTREFER,elearning,EndNote', uniplatform: plat})});
      out.push({id, status: r.status, body: (await r.text()).slice(0, 20000)});
    } catch (e) {
      out.push({id, status: 0, body: String(e).slice(0, 200)});
    }
    await new Promise(done => setTimeout(done, gap));
  }
  return out;
}"""

_ELEARNING_FIELDS = {
    "Title-题名": "title", "Author-作者": "authors", "Source-刊名": "journal", "Year-年": "year",
    "PubTime-出版时间": "published", "Keyword-关键词": "keywords", "Summary-摘要": "abstract",
    "Period-期": "issue", "Roll-卷": "volume", "Page-页码": "pages", "SrcDatabase-来源库": "database",
    "Organ-机构": "affiliations", "Link-链接": "link", "ISSN-国际标准刊号": "issn", "Fund-基金": "funds",
    # A conference paper's: its proceedings, then its meeting (the one kept), its authors' institutions (2026-12-06).
    "Source-来源": "journal", "Meeting-会议名称": "journal", "Organ-作者机构": "affiliations",
}
_DOI = re.compile(r"\bDOI:\s*(10\.\d{4,9}/[^\s<]+?)\.?(?:<br>|$)", re.I)
_DOI_LINK = re.compile(r"/doi/(10\.\d{4,9}/\S+)$")


def parse_export(body: str) -> dict[str, Any]:
    """One article's record from the export API's answer: its fields from the 知网研学 format, the
    GB/T 7714 reference, and its DOI from either. {} when the answer is no record."""
    import json

    try:
        data = json.loads(body)
    except (TypeError, ValueError):
        return {}
    if not isinstance(data, dict) or data.get("code") != 1:
        return {}
    modes = {str(item.get("mode") or "").upper(): (item.get("value") or [""])[0]
             for item in data.get("data") or () if isinstance(item, dict)}
    record: dict[str, Any] = {}
    for line in str(modes.get("ELEARNING") or "").split("<br>"):
        name, _, value = line.partition(":")
        key = _ELEARNING_FIELDS.get(name.strip())
        value = clean(_INLINE_TAGS.sub("", value))
        if key and value:
            record[key] = value
    if record.get("authors"):
        record["authors"] = [a for a in (clean(x) for x in record["authors"].split(";")) if a]
    if record.get("keywords"):
        record["keywords"] = [k for k in (clean(x) for x in re.split(r"[;；]", record["keywords"])) if k]
    reference = clean(str(modes.get("GBTREFER") or "").replace("<br>", " "))
    if reference:
        record["reference"] = re.sub(r"^\[\d+\]\s*", "", reference)
    issn = re.search(r"%@\s*([0-9X]{4}-[0-9X]{4})", str(modes.get("ENDNOTE") or ""))
    if issn and not record.get("issn"):
        record["issn"] = issn.group(1)
    doi = _DOI.search(str(modes.get("GBTREFER") or ""))
    link_doi = _DOI_LINK.search(str(record.get("link") or ""))
    if doi or link_doi:
        record["doi"] = (doi or link_doi).group(1)
    return record


# CNKI's box reads these as its operators ("-" NOT, "+" OR, "*" AND, brackets): "IL-6通过…" in 篇名 found every
# title with "IL" and without the rest, 69,045 of them (2026-12-06).
_OPERATORS = re.compile(r"[-+*()（）]")
# A title's Chinese runs: what 篇名 matches. Its letters, digits and Greek around them, split at the operators, matched
# nothing: "PARP 1介导…TGF β1/Smad…" found 暂无数据, its Chinese runs the article alone (2026-12-06).
_CHINESE_RUN = re.compile(r"[\u4e00-\u9fff]{2,}")
#: The results page's word for a search that found nothing.
NO_RESULTS = "text=暂无数据"


def title_words(title: str) -> str:
    """A title as the box's words for its own article: its Chinese runs, else (a title in another language) its words
    without the box's operators; 100 characters at most."""
    runs = _CHINESE_RUN.findall(clean(title))
    return (" ".join(runs) if runs else " ".join(_OPERATORS.sub(" ", clean(title)).split()))[:100]


def total_of(text: str) -> int | None:
    """"共找到 387 条结果" / "Total: 319 articles" -> 387 / 319."""
    match = re.search(r"([\d,]+)", str(text or ""))
    return int(match.group(1).replace(",", "")) if match else None


def row_record(row: dict[str, Any]) -> dict[str, Any]:
    """A result row as PaperSearch reports it (``cnki:<export id>`` names it)."""
    authors = [a for a in (clean(x) for x in str(row.get("authors") or "").split(";")) if a]
    out = {"id": cnki_id(str(row.get("exportId") or "")), "title": clean(row.get("title")),
           "authors": authors, "source": clean(row.get("source")), "date": clean(row.get("date")),
           "cited": clean(row.get("cited")), "downloads": clean(row.get("downloads"))}
    return {k: v for k, v in out.items() if v not in ("", [], None)}
