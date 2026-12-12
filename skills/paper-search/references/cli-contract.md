# Command contract

This file records the stable commands this Skill can rely on. Do not write commands, parameters or defaults that are neither here nor in the current command.

## Entry points

- `paper-search` is the main command.
- `paper-search --version`, `paper-search -v`, `paper-search version` show the installed version.
- `paper-search --help`, `paper-search help` show usage. `paper-search <command> --help` (or `paper-search help <command>`) shows only that command: its forms, examples and every parameter of the tool it calls; `paper-search run <tool> --help` shows that tool's parameters.
- `paper-search tools --pretty` lists the tool names and parameter schemas that `run` can call directly.
- Private API keys, emails and tokens are configured through `paper-search setup`, `paper-search config`, `.env` or shell environment variables, never written into Skill files.

## Top-level commands

- `paper-search search <query> [--platform NAME] [--sources CSV] [--max-results N] [--year YEAR] [--from YYYY-MM-DD] [--to YYYY-MM-DD] [--sort-by date|citations] [--pretty]`
  `--year` takes one year (`2020`), a range (`2018-2022`) or a year on (`2020-`: "since 2020").
  `--from`/`--to` (either alone; tool arguments `from`, `to`, which every search tool takes: `search_papers` and each source's own, such as `run search_pubmed --json-args '{"query":"…","from":"2026-11-12"}'`) keep only papers whose `published_date` falls in that window, both days included, in every source; papers without a date are left out. For "the last N days or weeks", give `--from` (and `--to`, today); do not write PubMed date syntax (`[dp]`, `[edat]`) into the query or filter the results yourself. The message line and `summary` give the window and how many were left out as outside it or undated (`kept 14 first published 2026-11-12 to 2026-12-12, left out 2 outside it and 0 without a date`); a search of several sources also has `date_window` (`from`, `to`, `outside`, `undated`), and each source's `source_details` entry `date_window`, `outside_window`, `undated`.
- `paper-search run <tool-name> --arg key=value --json-args '{"key":"value"}' [--pretty]`
  - A tool refuses an argument it does not take with `INVALID_ARGUMENTS`, naming it and the arguments the tool takes (`paper-search tools` lists each tool's); correct the name and run it again.
  - Windows PowerShell strips the double quotes from arguments passed to programs, so JSON written directly reports `is not valid JSON`: write the JSON to a UTF-8 file and pass `--json-args '@<file path>'` (quote it, since it starts with `@`). Do not write another script to work around it.
- `paper-search download <paper-id> --platform NAME [--save-path PATH] [--pretty]`
- `paper-search journal-metrics <journal...> [--file PATH] [--include-raw] [--pretty]`
- `paper-search metrics ...` is an alias of `journal-metrics`.
- `paper-search status [--validate] [--pretty]`
- `paper-search doctor [--validate] [--format text] [--pretty]`
- `paper-search runs [--limit N] [--format text]`: the recent download runs, newest first; a run still going says how many papers are done.
- `paper-search runs show <run ID|latest> [--format text]`: one run paper by paper, each step's result and time, and the slowest step; for a run still going, also its latest steps.
- `paper-search failures [--run ID|--since YYYY-MM-DD|--runs N] [--doi DOI] [--export file.zip] [--all] [--format text] [--pretty]`
- `paper-search update check [--format text] [--pretty]` (checks only, does not install)
- `paper-search update install [--pretty]`: updates the copy in use to the latest version (npm's registry or npmmirror, whichever is faster); only after the user agrees
- `paper-search update notes [<version> [--full]] [--since <version>] [--lang zh|zh-Hant|en] [--format text] [--pretty]`: what each version changed, one sentence each (`changes`: `version`, `zh`, `zh-Hant`, `en`): the versions after the installed one up to the newest, or the installed one's when it is the newest; `--since`, those after a version; a version, its own; with `--full`, its whole release notes (`zh`, `en`) from its GitHub Release. The sentences come with npm's answer (npmmirror's too), so they need no GitHub; without an answer, the installed version's own (`checked: false`). A version it has no sentence for (only the last ten are kept): `ok: false`, `release_summary_missing`, with the Release link
- `paper-search zotero [open|allow] [--format text]`: whether the Zotero on this computer is open and can be read and written; `open` opens Zotero, `allow` asks Zotero for write permission (its own dialog); see `zotero.md`
- `paper-search school install [--browser chrome|ego] [--yes] [--force] [--skip-school] [--format text]`
- `paper-search school status [--format text] [--pretty]`
- `paper-search school update [--force] [--format text] [--pretty]`
- `paper-search school login --doi <DOI> [--max-wait <seconds>] [--pretty]`
- `paper-search school uninstall [--yes] [--remove-data] [--format text] [--pretty]`
- `paper-search uninstall [--dry-run] [--yes] [--format text]`: uninstalls PaperSearch's data, configuration and the Skill in each tool; usage in "Uninstall" in `management-layer.md`
- `paper-search smoke --mock [--pretty]`
- `paper-search smoke --live [--pretty]`
- `paper-search skills status [--targets CSV] [--pretty]`
- `paper-search skills diff [--targets CSV] [--format text] [--pretty]`
- `paper-search skills update [--targets CSV] [--pretty]`
- `paper-search setup [--all] [--keys CSV] [--install-skills CSV] [--skip-skills] [--skip-school|--install-school]`
- `paper-search config test [KEY] [--stdin] [--format text]`: tests with one small request whether a key works (valid, rejected, rate-limited, unreachable); without KEY, tests all keys entered.
- `paper-search settings [about|download|wait|keys|zotero|<KEY>] [--format text]`: with the desktop extension installed, opens the settings window (download folder, waits and alerts, API keys, Zotero; about is the version and updates); when it is not installed or there is no graphical interface, returns an error with the terminal command.
- `paper-search tools [--pretty]`
- `paper-search diagnostics [--pretty]`
- `paper-search requirements [--pretty]` is an alias of `diagnostics`.
- `paper-search config init [--pretty]`
- `paper-search config path [--pretty]`
- `paper-search config keys [--pretty]`
- `paper-search config list [--all] [--pretty]`
- `paper-search config doctor [--pretty]` is a configuration summary kept for compatibility; for the full health report use the top-level `doctor`.
- `paper-search config get KEY [--raw] [--pretty]`
- `paper-search config set KEY VALUE [--pretty]`
- `paper-search config unset KEY [--pretty]`
- `paper-search config delete KEY [--pretty]` and `paper-search config remove KEY [--pretty]` are aliases of `unset`.
- `paper-search config import-env [file] [--pretty]`

The school download backend's own command `paper-search-school` (`issues`, `progress`, `preview`, `entitlements`, `setup`, `config`, `schools`, `use`, `forget`, `login`): see `browser-download.md` and `school-setup.md`; it is usually not on PATH; call it by the full backend path that `paper-search school status --format text` shows.

## Tools for direct calls

The names below can be used with `paper-search run <tool-name>`:

- `search_papers`
- `search_arxiv`
- `search_webofscience`
- `search_pubmed`
- `search_biorxiv`
- `search_medrxiv`
- `search_semantic_scholar`
- `search_semantic_snippets`
- `search_snippets`
- `get_paper_citations`
- `get_paper_references`
- `search_iacr`
- `download_paper`
- `search_google_scholar`
- `get_paper_by_doi`
- `search_scihub`
- `check_scihub_mirrors`
- `get_platform_status`
- `query_journal_metrics`
- `search_sciencedirect`
- `search_springer`
- `search_scopus`
- `search_crossref`
- `search_openalex`
- `search_unpaywall`
- `search_pmc`
- `search_europepmc`
- `search_core`
- `search_openaire`
- `download_with_fallback`
- `download_batch`
- `search_dblp`
- `search_ieee`
- `search_acm`
- `search_usenix`
- `search_openreview`
- `search_springerlink`
- `zotero_items`
- `zotero_item`
- `zotero_duplicates`
- `zotero_export`
- `zotero_save`
- `zotero_edit`
- `search_cnki`
- `download_cnki`

## Output formats

- JSON by default, for agents and scripts.
- `--pretty` prints the JSON formatted.
- `--format text` is for the top-level `doctor`, `runs`, `failures`, `school`, `zotero`, `update check`, `update notes`, `config test`, `uninstall`, `settings` and `skills diff`, used when the user clearly needs a readable report.
- `--include-text` keeps the tool's raw text in the JSON, in the commands that support it.
- Parse the JSON for decisions; use the text format only when the user needs a readable report.

## CNKI commands

- `paper-search cnki search <words> [--field SU|TKA|KY|TI|FT|AU|AF|AB|LY|DOI] [--type journal|thesis|conference|newspaper] [--pages 1-5]` runs `search_cnki`: CNKI's search in the desktop extension's download browser. `--field` is CNKI's search field (主题 by default; 篇名 `TI`, 关键词 `KY`, 作者 `AU`, DOI). `--type` keeps to one kind of literature: `journal` 学术期刊, `thesis` 学位论文, `conference` 会议, `newspaper` 报纸 (all kinds by default); each result's `database` says its kind. A combined search (CNKI's 专业检索) takes `--where "[AND|OR|NOT ]FIELD=value[|value…]"`, repeated, in order (a condition's values: any one matches; besides the fields above `FU` 基金, `RP` 通讯作者, `FI` 第一作者), `--from YEAR` / `--to YEAR`, and `--degree doctoral|master` (theses of one degree; 博士, 硕士). Build it from what the user asked; a university or a journal is `LY`. For example:
  - a university's doctoral theses on a topic: `--where "SU=膝骨关节炎" --where "LY=红木兰大学" --degree doctoral`;
  - a journal's articles of some years: `--where "SU=骨质疏松" --where "LY=中华骨科杂志" --from 2022 --to 2024 --type journal`;
  - an author at an institution, reviews left out: `--where "AU=张三" --where "AF=蓝杉大学" --where "NOT TI=综述"`.
  The tool takes the same as `conditions` (`[{field, values, op}]`), `yearFrom`, `yearTo` and `degree`; the answer's `expression` is what CNKI searched. CNKI's mainland site only: when CNKI sends the browser to its overseas site (`cnki_overseas_site`, usually a proxy in global mode), tell the user to retry on a mainland China network (with a proxy, its global mode off). With neither Google Chrome nor Microsoft Edge on the computer (`browser_missing`), tell the user to install Chrome first.
- `cnki search` and `cnki download` refuse a flag they do not take, naming it; `paper-search cnki search --help` lists the flags. A search that did not run or did not finish (a verification not passed, the desktop extension missing) is a failed call (`ok:false`) with its reason.
- `paper-search cnki download <cnki:id> --title <title> [--doi <DOI>] [--journal <name>] [--published <date>] [--folder-name <name>]` downloads one article; `--items <file>` takes a file with `search_cnki`'s results instead. Both run `download_cnki`, which takes `content` as `download_batch` does: CNKI gives the PDF; supplementary files asked for are said not to be there, and the PDF is downloaded.
- A CNKI article is named `cnki:<id>` by the search; give its title with it, as the article is found on CNKI by its title.

## Search commands

- `paper-search search` is the integrated metadata search entry.
- `--platform NAME` queries one source; `--sources a,b,c` names several sources.
- `--sources no-key` (aliases `free`, `no_key`) expands to Crossref, PubMed, Europe PMC, arXiv and OpenReview; it does not call Google Scholar, and plain metadata search needs no API key from the user.
- `--sources <subject>` expands to the sources that cover a subject (`general`, `medicine`, `cs`, `engineering`, `physics`, `math`, `chemistry`, `economics`, `social`, `education`, `humanities`, each with aliases), and can be combined with named sources: `--sources economics,core`. The groups, every source, its key and the orders it takes: `references/search-sources.md`.
- `--sort-by date` lists the newest first, `--sort-by citations` the most cited first, in the sources that take that order; the others keep their own and say so in `summary`.
- `published_date` is when a paper first came out, online or in print, whichever was earlier; `--from`/`--to` filter by it. It is as precise as the source gives it (`2024`, `2024-03`, or a day); `year` is the citation year (the issue's), which can be later.
- Each paper has `article_type`, one kind of paper, and `publication_types`, the types its source gave as it named them (`; ` between them). The kinds: `research` (a research paper: PubMed's "Journal Article" alone, trials, observational, comparative, multicenter and validation studies, a trial protocol, a corrected and republished article), `case_report`, `review` (reviews, systematic reviews, meta-analyses, scoping reviews), `guideline` (guidelines, consensus statements), `letter` (letters, replies to another paper included), `editorial` (editorials, comments, book reviews, essays), `news` (news, interviews, biographies, obituaries, historical articles, video), `correction` (errata, retraction notices, expressions of concern), `retracted` (the paper itself was retracted), `other` (meeting abstracts, datasets, preprints, reports), and `unknown`: the source gives no type, or one that does not tell (Crossref's "journal-article" is a paper, a news item or an editorial alike; PubMed Central's records have no type). With several types the first of these wins: retracted, correction, news, editorial (a comment that is also a letter is a letter), letter, guideline, review, case report, other, research. Every source's own types are read in one place (`src/models/articleType.ts`); how far each source tells the kinds: `references/search-sources.md`, "Kinds of paper". A kind only roughly known (OpenAlex's "article", a database's "Journal Articles", conference papers) has `article_type_approximate: true`; a preprint server's paper or a working paper is `other` with `preprint: true`. When several sources list one paper, the kind a source names precisely is kept.
- `download_batch` items may carry `article_type`, as the search results gave it. A paper with no PDF on the publisher's site (`pdf_not_offered`) is said with its kind in the lists, `paper-search failures` and the batch folder's `article_index.csv`: `网站没有 PDF（新闻）`, `（视频）`, `（勘误）`… The kind comes from the article page's own types (JSON-LD `@type`, `dc.type`, `citation_article_type`, `prism.section`, `og:type`: Nature's "Nature Video", "Research Highlight", "Career Q&A"), else from the item's `article_type`; neither telling, `网站没有 PDF` alone. The batch's last line counts them together.
- Search words may be left out (`search ""`, `"query": ""`) when `--journal` or `--author` is given: the search lists that journal's or author's papers, 100 per source unless `--max-results` says otherwise. PubMed, PubMed Central, Europe PMC, Crossref (and the sources searched through it), OpenAlex and (by author) arXiv search that way; any other source's line says `not searched (it needs search words)`. With neither words nor a journal or an author, the command fails with `MISSING_QUERY` (a tool, with `INVALID_ARGUMENTS`). The newest first (`--sort-by date`) with a journal or an author matches the words as written; without them, in the title or abstract.
- How many to take: a topic, a few key papers or "has anyone done X", the default (10 per source); checking one paper (a title or a DOI), 3–5; a number the user names, that number, and over 100 the date range split (`--from/--to`, month by month), each part run and the lists merged; everything in a closed set (a journal over a period, an author in a year, a journal's year, "all/所有/全部/列全"), `--max-results 100` with the source named (`--platform`, not a discipline group, since the number is per source), then the line's "N matches" compared with what was taken, and the dates split when N is over 100: a cut list is never reported as complete; a topic within a period (a window and words), the default first, then the user told the total ("N matches") and asked before all are taken; "how many are there", the line's "N matches", without fetching them.
- A source with more matches than it gave ends its line `6 more match; raise --max-results (up to 100) or narrow --from/--to` (at 100, only the narrowing), and its `source_details` entry has `more_available`, where the source counts every match. The newest first (`--sort-by date`) on PubMed and PubMed Central are the newest by `published_date` among up to 1,000 of their matches; past that the line says which (`took the newest 100 of the 1000 added to it most recently`).
- `--max-results` is at most 100 per source (a source's own tool may allow fewer). Over it, the command fails with `INVALID_ARGUMENTS` and says so: narrow the search with a shorter date window (`--from`/`--to`) or a more specific query. Any argument over a tool's limit fails the same way, naming the argument and the limit.
- A source that needs a key nobody has set is not searched and is not mentioned in `summary`; it is listed in `not_configured`, with its key in `not_configured_keys`.
- `search_google_scholar` is still a best-effort web source that must be named explicitly: a single low-frequency client (default `SCHOLAR_RATE_LIMIT_RPS=0.5`), a limited number of transient retries, an in-process cache for one hour, and it recognizes verification pages; on a CAPTCHA or `/sorry` page it reports, and never retries blindly.
- `--platform all` or `--sources all` only when recall matters more than precision; what it leaves out: `references/search-sources.md`.
- `search_papers` is the tool behind the integrated `search` command.
- The count parameter of `search_semantic_snippets` is `limit`, not `maxResults`; it searches body, title and abstract snippets, not complete full texts.
- `search_snippets` takes `query`, `sources` (`sciverse`, `semantic` or `all`; by default those whose key is set), `limit` (per source) and `year`, and returns `{summary, sources, results}`; it asks Sciverse with `SCIVERSE_API_TOKEN` and Semantic Scholar with `SEMANTIC_SCHOLAR_API_KEY`, and with neither key it fails, saying a key is needed.
- `search_unpaywall` looks up open-access metadata by DOI and returns at most one record.
- `search_scihub` looks up by DOI or URL; it is not a metadata search source.
- `CORE_MAX_RESULTS_CAP` sets CORE's result cap, default `100`, maximum `500`; other sources keep their own caps.
- A search of several sources answers with `source_details`, one entry per source: `returned`; `hits`, every record the source matched, given only where the source counts every match (PubMed, PubMed Central, Europe PMC and bioRxiv, medRxiv through it, OpenAlex, OSTI, EconBiz, ERIC, DOAJ, HAL, OSF); `hits_kind`: `exact`, `ranked` (a relevance list in which any one word may match, such as Crossref, Semantic Scholar and CORE: its own total says nothing about how many papers are relevant and is not given) or `unknown`; `more` when the source has more than it returned; `query_run`, the query as PubMed or PubMed Central ran it (their own term mapping, MeSH included); `unread`, records the source listed that could not be read; `order`, which papers it took (`relevance`, `relevance-recent`, `newest`, `most-cited`, `oldest-first`, `least-cited`, or `unknown`, the source's own order); `sort_not_applied`, the order asked for that it could not give; `merged`, records it listed that were another record or version of a paper it gave; with a date window, `date_window`, `outside_window`, `undated`, `imprecise` (dated only by a year or month running past the window) and `window_by` (`years` or `none` when it could not search the window's days); `error` when it failed; `not_configured` when it was not searched for want of a key. `truncated` is true when any source has more. `summary` is the report: the total after merging duplicates first; one line per source that answered (`EconBiz: 213 matches; took the top 10 by relevance`); `Could not search: …` with each reason (rate limited, timed out, bot check page, or the source's own message); and, when some source has more, that each gave its first N and more can be fetched. The message line says how many papers, sources and failures there were.
- Crossref's peer-review reports ("Review for …"), figure and table DOIs and grants are not papers and are left out of its results, and those of the sources searched through it. A one-source search (`--platform NAME`, `search_<source>`) puts its source's line in its message.
- OpenAlex without a key allows about 100 searches a day; when they are used up it says so ("today's free allowance is used up"), and a free `OPENALEX_API_KEY` gives ten times as many.
- Europe PMC is slow at times: a search of several sources waits up to 75 seconds for it, and a 503 or a timeout is tried again three times, a few seconds apart. It also holds preprints (medRxiv, bioRxiv, Research Square and others). The `medrxiv` and `biorxiv` sources search words through Europe PMC, all years; with `days` or `category` they list the server's recent postings instead.
- A source that answers with something other than results (DBLP's bot check page, for one) is a failed source with that reason, never "0 found"; so is a filter a source refuses (Springer without premium access).

## Citation expansion

`get_paper_citations` finds the papers citing the target paper; `get_paper_references` finds the target paper's references. Both return all results and have no `limit`; each result comes from one source only, named in `provider`.

- Citations: all of OpenAlex's citing papers, newest first, with `citedByCount` (the citation count OpenAlex records). Without `OPENALEX_API_KEY`, at most the newest 10,000 are listed; with it, all. Only when OpenAlex lacks this paper is Semantic Scholar used (at most 1,000), and `notes` says so.
- References: when the publisher registered each reference's title or citation in Crossref (such as Elsevier, Springer Nature, Frontiers, Wolters Kluwer), this list is used, in the original order; when the original numbering can be seen, each item has `number`, and the result has `numberedTo` and `missing` (numbers the publisher left out). When the publisher registered only DOIs or nothing (such as Wiley, NEJM), OpenAlex's list is used, newest first. When neither has them, Semantic Scholar is used. `notes` explains why the source changed.

- Give at least one of `paperId`, `doi`, `arxivId`.
- Priority: `paperId`, then `doi`, then `arxivId`.
- `doi` becomes `DOI:<doi>`, `arxivId` becomes `ARXIV:<id>`.

```bash
paper-search run get_paper_citations --arg doi="10.1038/nature12373" --pretty
paper-search run get_paper_references --arg doi="10.1038/nature12373" --pretty
```

## Download commands

`download_paper` and `download_with_fallback` use the same download funnel; the source's own download belongs to the `primary` layer and is tried at most once.

The fixed order is `primary -> direct_pdf_url -> repositories -> unpaywall -> doi_landing -> publisher_api -> scihub -> entitled_access -> preprint`. When Sci-Hub succeeds, the school download backend is not called; when Sci-Hub fails or is skipped (papers first published in 2022 or later skip it (Sci-Hub has added none since)), it goes on to the optional school download. `publisher_api` comes before Sci-Hub and uses the user's own `ELSEVIER_API_KEY` / `SPRINGER_API_KEY`; Springer's result is JATS XML, and then the top-level result has `format: "jats-xml"`.

The school download backend (school subscription downloads) is the only optional authorized download backend; it is off by default, enabled only when `PAPER_SEARCH_SCHOOL_ENABLED` is exactly `true`. The three download tools (`download_paper`, `download_with_fallback`, `download_batch`) have `useEntitledAccess`, default `true`; `false` turns off this layer; `true` cannot bypass the global switch.

```json
{ "useEntitledAccess": false }
```

The Sci-Hub fallback is on by default (papers first published in 2022 or later skip it (Sci-Hub has added none since)). With `download_with_fallback` or `download_batch`, to skip this layer and go on to the optional school download:

```json
{ "useSciHub": false }
```

Common usage:

```bash
# Install the desktop extension and enable school subscription downloads (asks before installing):
paper-search school install
# Or point at a backend installed elsewhere:
paper-search config set PAPER_SEARCH_SCHOOL_EXECUTABLE /absolute/path/to/paper-search-school
paper-search config set PAPER_SEARCH_SCHOOL_ENABLED true
paper-search doctor --pretty
paper-search download "<DOI>" --platform crossref
paper-search run download_with_fallback --json-args '{"source":"crossref","paperId":"<DOI>","doi":"<DOI>","title":"<paper title>","useSciHub":false,"useEntitledAccess":true}'
```

For a set of papers (dozens or more, no upper limit), use one `download_batch`; do not loop over single downloads:

- `"mode"`: default `"two_phase"`: each paper tries the open channels first, and those not found go straight on to the school download (one at a time by default; several at once when the user set "并行" (Parallel) in the settings, see `browser-download.md`); the two run side by side, and the browser and school login appear within seconds of the start; the progress window counts the whole batch (k / N), and with school subscription downloads installed, batches of 5 or more papers show it from the start; `"per_item"` takes each paper through the whole funnel; `"entitled_only"` is school only: it skips the open channels and each paper goes straight to the school download; use it when the user wants only the school download, or to test the school route. `resume` ("go on", 接着下) without `mode` keeps the batch's original mode.
- Without `savePath`, files go to `DEFAULT_DOWNLOAD_PATH`; the whole batch or each paper can have its own `savePath`; pass it only when the user names another folder.
- `"folderName"`: this batch's own folder name, named for its contents (a journal's papers: the same journal abbreviation that begins each paper's folder, plus years, such as `"Osteoarthritis Cartilage_2024-2026"`), created in the download folder (or `savePath`); each paper's folder goes straight into it, beside `_run/` (the download arguments, the progress log, each run's details, and the list of every paper's result, `article_index.csv`). "go on" (接着下) fills in the same folder. Without it, a new `<YYYYMMDD-HHmmss>_PaperSearchDownload` is created, with the same layout.
- `"content"`: the two contents are each fetched on their own, and both can be wanted, joined with commas: `"pdf"` (the full-text PDF, default), `"supplements"` (this article's supplementary files; alone, it skips the full-text layers), such as `"pdf,supplements"`. The batch result's `content` echoes it in the same form. Supplementary files are saved in `<savePath>/<journal abbreviation_year-month_title>/supplements/` (another paper with the same name in the same download gets `_2`) (when only the full text was downloaded, it goes straight into `<savePath>`); the list and browser diagnostics are in `diagnostics/` of the run-log directory that the result's `runLog` points to (`records/` when everything was downloaded), and the result's `supplements` gives each file's status; they are fetched only through the school download backend; which publishers have rules: see `publisher-support.md`.
- Each download writes a local run log; the result's `runLog` is its directory (`run.json`; `items.jsonl`, with each layer's timing and code, and the backend's page events and screenshots; `timeline.log`). Read it when investigating failures; do not guess.
- The batch result gives only a summary, not each paper: `status`, `total`, `succeeded`, `failed`, `stoppedItems` (papers the user's stop left undone, when the user pressed "终止" (Stop) in the progress window), `stopped` (default and `entitled_only` modes: `true` when the batch was stopped so), `pdfToReview` (of `succeeded`, papers saved with a PDF to check: its first page did not show the paper; tell the user to open it, see "PDF 待核对" in `browser-download.md`), `failureClasses` (failures per class), `supplementsMissing` (papers with the PDF but with incomplete supplementary files), `folder` (the batch folder) and `index` (the list of each paper's result, `_run/article_index.csv`). For each paper's PDF, supplementary files and failure reason, see `index`; to explain failures by class, use `paper-search failures --format text`; each attempt is in `runLog`.
- `failed` includes `stoppedItems`. When telling the user, give the failures as `failed` − `stoppedItems` and the stopped papers apart as "已终止" (Stopped), as the progress window and the command's last line ("成功 n，失败 n，已终止 n") do: they are not failures, and saying "go on" (接着下) downloads them again. With stopped papers, the reply's first line counts them apart too (`1/3 succeeded, 0 failed, 2 stopped`); with PDFs to check, it says so after the succeeded (`3/3 succeeded (1 PDF to check: …)`).

```bash
paper-search run download_batch --json-args '{"items":[{"doi":"<DOI-1>","title":"<title 1>"},{"doi":"<DOI-2>"}],"folderName":"<batch folder name>","useSciHub":false}'
```

When an outside loop must call `download_with_fallback` paper by paper, pass `"batch":{"id":"<the same id>","index":k,"total":N,"done":…,"succeeded":…,"failed":…}` to get the same progress window.

Command-line arguments use kebab-case; JSON arguments use the camelCase of the tool definitions. `--platform` / `source` choose the paper's metadata source, not the backend. `useSciHub`, `doi` and `title` exist on `download_with_fallback` and `download_batch` (in `items[]`), not on `download_paper` and its short form `download`. The backend path is optional configuration; it neither enables the school download backend nor changes its configuration; PaperSearch starts the configured backend (`PAPER_SEARCH_SCHOOL_EXECUTABLE`) with `run`; the user does not need to start a service before each download.

Supported progress notices are bound to the current request and written to stderr as fixed text; by default stdout has only the final JSON, not a line-by-line progress stream. Old backends that send no notices give no guessed stages. A saved PDF still needs its identity checked; an error with `review.path` is not a successful download, and `status: ok` with `review.saved` is a PDF to check, saved at `path` ("PDF 待核对" in `browser-download.md`). Manual sign-in, screenshot previews bound to the request, and the boundaries for supplementary files are in `browser-download.md`.

The school download backend is installed, checked, updated and uninstalled only with `paper-search school install` / `status` / `update` / `uninstall`; do not make up other install commands, account sign-in flows or ways of choosing the backend. The backend has its own MCP stdio service; PaperSearch needs no separate MCP, global MCP configuration, resident process or port.

Publisher and database keys used elsewhere in the command cannot serve as a local authorized PDF backend: `ELSEVIER_API_KEY` and `SPRINGER_API_KEY` are also used for the `publisher_api` layer (calling full-text APIs directly over HTTPS, with access following the user's network or key); browser-based institutional access is handled only by the optional school download backend. The school download adapter fixes `strategy=legal_only` (`institutional_only` when the backend declares support for it), `scihub_enabled=false` and `use_tor=false`, but `legal_only` cannot prove that the result came from school authorization. Apart from the school download backend, there is no browser, WebVPN or EZProxy fallback.

## Configuration and key boundaries

Configuration sources, by priority:

1. Shell environment variables
2. `.env` in the current directory
3. The user configuration file `~/.config/paper-search-cli/config.json`
4. Built-in defaults for free sources

So a value set in the shell wins over the one saved in the settings window or with `config set`: `doctor`, `config get` and `settings` then say "The shell environment sets KEY, over the value saved …" (`savedButOverridden`). Tell the user the window's change does not take effect until that variable is removed from their shell profile.

Common configuration commands:

```bash
paper-search setup
paper-search config set DEFAULT_DOWNLOAD_PATH "~/Documents/Papers"
paper-search config set PAPER_SEARCH_SCHOOL_ENABLED true
paper-search config set SEMANTIC_SCHOLAR_API_KEY your_key
paper-search setup EASYSCHOLAR_KEY
paper-search settings EASYSCHOLAR_KEY
paper-search config list --pretty
paper-search doctor --pretty
```

The output of `doctor` and `config` masks configured keys.

`PAPER_SEARCH_SCHOOL_ENABLED` is a strict switch and not a secret: only the string `true` enables it; `TRUE`, `1`, `yes` or values with surrounding spaces all count as off.

The user's school is configured with `paper-search-school setup --institution "<school>"`, with the same data directory as the downloads; see `school-setup.md`. Write only the school the user told you; `doctor=available` cannot be presented as proof that the school session is valid or that there is access to any paper.

### arXiv

`search_arxiv`: `query` is required; `maxResults`, `category`, `author`, `year`, `sortBy`, `sortOrder` are optional. For example: `paper-search run search_arxiv --arg query="transformer" --arg maxResults=3 --pretty`.

`paper-search download 1706.03762 --platform arxiv` also follows the published-version-first policy; when it returns `version: "preprint"`, you must say clearly that a preprint was obtained. `publishedDoi` is a metadata link and does not mean the published version was downloaded. The `entitled_only` batch mode does not try preprints.
