# How PaperSearch works

For anyone who wants to know how PaperSearch runs, why its results can be trusted, or how to help improve it. Installing and using it is in the [README](../README.en.md); what comes next is in the [roadmap](./ROADMAP.md).

## Design principles

1. **Open sources first**: one download command tries the open-access routes first and uses the school's subscription only when they give nothing. School subscription downloads come with the desktop extension, which you can install and remove on its own; everything else works without it.
2. **Every file is checked**: each PDF's first pages are checked for the paper's DOI and title. A file that does not match is not counted as a success and is kept aside for you to review. "The browser showed a PDF" does not mean the paper was obtained.
3. **Your school account stays in your own browser**: you type your school username and password in the download browser; PaperSearch neither reads nor stores them. API keys are kept in a configuration file only you can read, and are masked in output and logs.
4. **Every run can be traced**: which routes each paper tried, what each gave and why it failed are written to the run records on your computer; `paper-search failures` sums them up by reason.
5. **For AI and for people**: every command prints one JSON result and writes progress to stderr, so scripts and AI tools read it reliably; the bundled Skill teaches AI tools how to call it.

## Two programs

```text
You / your AI tool (Claude Code, Codex, DeepSeek …)
   │  reads the bundled Skill, calls the paper-search command
   ▼
paper-search (TypeScript, npm package papersearch)
   search, citations, journal metrics, full-text snippets, Zotero, download orchestration,
   PDF checks, run records, installation and diagnostics
   │  for school subscriptions, started as a child process (MCP over standard input/output)
   ▼
paper-search-school, the desktop extension (Python, optional, code in school/, installed with paper-search school install)
   download browser, school sign-in through the school's academic identity federation or OpenAthens,
   publisher site rules, PDFs and supplementary files, progress window and settings window
```

The two talk only through a fixed tool interface. Changes on the school side never affect search or open-access downloads; if the interface stops matching, `paper-search doctor` says so.

## What it does

| Capability | Entry points | Notes |
|---|---|---|
| Search and verification | `paper-search search`, `run search_*`, `run get_paper_by_doi` | 20+ sources searched at once; one failing source does not stop the rest; results deduplicated by DOI, title and authors. DOIs are checked with Crossref first and other sources only when Crossref has no record, up to 100 per call |
| Citations | `run get_paper_citations`, `run get_paper_references` | Citing papers from OpenAlex, else Semantic Scholar; references from the list the publisher registered with Crossref, original numbering kept and gaps marked, else OpenAlex or Semantic Scholar |
| Journal metrics | `paper-search journal-metrics` | Impact factor, JCR quartile, CAS zones and more, through EasyScholar |
| Full-text snippets | `run search_semantic_snippets` | Searches Semantic Scholar's open-access full-text index for methods wording and parameters |
| Download | `paper-search download`, `run download_with_fallback`, `run download_batch` | Described below |
| Zotero | `paper-search zotero`, `run zotero_*` | Reads and writes the Zotero on your computer; described below |
| CNKI (中国知网) | `paper-search cnki search`, `paper-search cnki download`, `run search_cnki`, `run download_cnki` | Chinese literature, used when CNKI or Chinese literature is asked for; runs in the desktop extension's download browser on CNKI's mainland site; described below |

Management commands: `setup`, `settings`, `config`, `status`, `doctor`, `diagnostics`, `skills`, `school`, `update`, `uninstall`, `failures`, `smoke`, `tools`. They install, configure, update, remove and diagnose; they take no part in the literature tasks themselves. The bundled Skill records the PaperSearch version it belongs to, so an older program never overwrites a newer Skill already installed.

## How one download goes

```text
paper-search download <DOI>
  │
  ├─ 1 The source's own PDF       open PDFs the search source itself provides
  ├─ 2 PDF address in metadata
  ├─ 3 PubMed Central             the PMC full text found by DOI through official channels, then Europe PMC
  ├─ 4 Unpaywall                  every open-access location, published versions before manuscripts
  ├─ 5 Publisher APIs             with your own Elsevier / Springer keys
  ├─ 6 Sci-Hub                    on by default, can be turned off per request;
  │                               skipped for papers first published after 2021 (it added none since)
  ├─ 7 School subscription        only with the desktop extension installed: starts paper-search-school
  │     ├─ picks the publisher's rules from the site the DOI actually leads to; sites without
  │     │  rules of their own use the general rules
  │     ├─ download browser opens the article → the publisher's institutional sign-in →
  │     │  your school's federation and your school chosen for you; you sign in on the school's page
  │     ├─ Cloudflare / Turnstile checks and verification checkboxes are clicked; picture puzzles
  │     │  are solved with a YesCaptcha key if you set one, otherwise handed to you
  │     ├─ the PDF, and when asked the article's supplementary files (only this article's)
  │     └─ result and reason for any failure sent back
  └─ 8 arXiv preprint             only when no published version was found, and marked as a preprint
  │
  Each file is checked for DOI and title as it arrives: a match is saved and ends the search;
  a mismatch is kept for review and the next route is tried
  │
  ▼
One JSON result on stdout: success or not, where the files are, every route's attempt
```

A batch (`download_batch`) runs two lanes at once. The open-access lane checks three papers at a time and hands each paper without a PDF straight to the school lane. The school lane downloads one paper at a time by default; with "Download mode" set to "Parallel" on the Downloads page of the settings window, it opens one window per paper in the same download browser, as many publishers and papers per publisher as set there, and the school is signed in to only once. Papers whose PDF came from open access but whose supplementary files are wanted go to the article pages at the end. In the progress window you can skip a paper or stop the batch; files already saved stay. A stopped or interrupted batch can be resumed: ask your AI to "continue the download", and only the missing PDFs and supplementary files are fetched, into the same batch folder.

## The school subscription side

- **Publisher rules in four layers, from general to specific**; a new difference goes into the most general layer that covers it:
  1. The general flow (`engine/`): steps nearly every publisher follows, naming no publisher, platform or school;
  2. Site platforms (`adapters/platforms/`): rules shared by sites built on one system (Atypon, Silverchair and others), inherited by the publishers that use it;
  3. Publishers (`adapters/<publisher>/`, and the settings in `publishers/builtin/`: domains, DOI prefixes, article and PDF address templates, how the sign-in entry is recognized);
  4. Single journals: written only when one journal alone differs.
- **Federations** (`federations/`) sit beside the publisher layers: one data file per academic identity federation (how publishers' federation pages name it, the federation's own school chooser, its member list). Publisher rules never name a federation; they only ask whether an option belongs to it. Finding, saving and switching schools are in `schools/`. More than 70 federations on every continent are covered, plus schools that sign in only through OpenAthens (see the [federation support table](../skills/paper-search/references/federation-support.md)). At setup you only give your school's name; PaperSearch finds the school and its federation in the member lists, and asks you once when the match is not certain.
- **Browser**: Google Chrome on your computer by default (Microsoft Edge when there is no Chrome), with a separate profile for downloads (your everyday Chrome is untouched); ego lite can be chosen on macOS. Sign-ins are kept on your computer and reused next time.
- **Verification pages**: Cloudflare / Turnstile checks on article pages and while fetching PDFs are found and clicked, and the download continues once the site lets it through; up to 2 tries per wait, about 3 seconds apart, then you are asked to take over within the usual time limit. The checkboxes of reCAPTCHA v2 and hCaptcha and AWS WAF's "Verify you are human" button are clicked once as well. With a YesCaptcha key, picture puzzles (reCAPTCHA and hCaptcha images, AWS WAF grids), character codes and embedded Turnstile are solved too; slider, audio and other puzzles are handed to you. A page PaperSearch cannot place, which stays still with something to click on it, also gets you a reminder to take a look.
- **Waits and limits**: up to 3 minutes on the school sign-in page, paused while you type or click there and ended once that time passes after your last action; 1 minute on other pages by default; a browser step that hangs is broken off. You can set how many papers per hour each publisher may be asked for, counted from the first paper opened at that publisher; when the limit is reached the progress window says which publisher it waits for and when it resumes, and the last article page is reopened every 10 minutes so the publisher's sign-in does not expire. A switch beside the limit applies a raised limit within 10 seconds. All of this is set from the gear in the progress window. When a publisher's institution list does not include your school, the paper ends at once; later papers of that publisher in the batch still open, and PDFs available without sign-in are still taken.
- **A school sign-in lost mid-batch**: when earlier papers of a publisher came through the school sign-in and a later one stops on the school's own sign-in page, that publisher's remaining papers pause while other publishers carry on. The progress window shows "N paused", with "Sign in and continue" at any time; once everything else is done, the batch waits for "Sign in and continue" or "Stop".
- **Institution search**: when a publisher finds nothing under one school name, the school's other names are tried; "your school is not in the list" is reported only when the results are stable and it is certainly absent. When a publisher lists only named campuses of your school, you choose.
- **Failure classes**: no access, needs you, external, not yet supported, unexplained, each reason with one fixed wording; "no access" comes with its evidence (such as the page's own words), and "not signed in" is never reported as "no access". At the end of a batch, papers with no access can be tried again with your next school, and unexplained failures are tried once more.
- **CNKI**: one more publisher in these layers (`adapters/cnki/`, `publishers/builtin/cnki.json`), with its own search and article ids (`cnki:<id>`) on top: an article without a DOI is found again by its title in a fresh search; articles go one after another, at most 50 an hour and 10 to 20 seconds apart, PDF only. CNKI's PDFs are kept without the text check, whose Chinese cannot be read reliably. The README carries a CNKI use statement.

Each publisher's support is in the [publisher support table](../skills/paper-search/references/publisher-support.md).

## Zotero

PaperSearch talks to the Zotero desktop app on your computer through Zotero's own local interface (port 23119); no zotero.org account, Zotero API key or plugin is involved, and nothing leaves your computer. It needs Zotero 10 or later, with "Allow other applications on this computer to communicate with Zotero" ticked in Zotero's settings and "Always Allow" chosen in Zotero's authorization dialog at the first write.

- **Saving** (`zotero_save`): the papers of a download, with their PDFs and, if you choose, their supplementary files, go into the collection you name. The library is searched first: an item already there only gets the PDF it lacks, and no duplicate is made. Optionally the journal's impact factor, quartile and citation count are written into fields of your choice (by default where the Zotero One plugin puts them), filling only empty fields.
- **Other tools**: list a collection's items without a PDF to download them, view, search and export the library, find duplicates, edit tags, notes and collections.
- **Settings**: the Zotero page of the settings window shows whether Zotero is running and whether the library can be read and written, opens Zotero, asks for write permission, and holds the supplementary files and metrics switches.

## Installation and updates

When you ask your AI to start setup, it asks once whether to install: on a computer with a graphical desktop, the command-line program and the desktop extension are installed with one command, the settings window opens and your school is asked for; without a desktop, only the command-line program is installed and API keys are entered with `paper-search setup`. Installs and updates use the official npm and PyPI sources or the mirrors in mainland China, whichever a short speed test finds faster for your computer; a mirror that fails gives way to the next and finally to the official source, and sources you set for npm, uv or pip are used as they are. `PAPER_SEARCH_MIRROR` sets this: `auto` (default), `official` or `china`.

## Where data lives

| What | Where |
|---|---|
| Downloaded papers | A new folder in your download folder for each download, `<date-time>_PaperSearchDownload`, or the name given to a batch. PDFs lie directly in it; a paper with supplementary files has a folder of its own holding its PDF and `supplements/`. A batch folder also has `_run/`: what was asked, the progress log, every run's records and `article_index.csv`, one row per paper |
| Configuration and API keys | `~/.config/paper-search-cli/config.json` (mode `0600`) |
| Run records | `~/.local/share/paper-search-cli/runs/`: one folder per run, with diagnostics and screenshots of papers that had problems; kept 30 days |
| School settings and sign-ins | `~/.local/share/paper-search-cli/school/` |

All of it stays on your computer.

## Code map

```text
src/
├── cli.ts              command entry: parses arguments, dispatches, prints JSON
├── core/               tool list, parameter checks, tool routing
├── capabilities/       search, citations, journal metrics, snippets, Zotero (zotero/), and
│                       download (download/: PDF, supplementary files, batches)
├── platforms/          one Searcher per search source
├── registry/           the search sources' register and how each is created
├── services/           search across sources, citations, journal metrics
├── infrastructure/     HTTP, cache, rate limits, PDF download and checks, run records,
│                       the client of the desktop extension (school/)
├── management/         setup, doctor, skills, school install, mirrors, updates, uninstall, failures
└── config/, models/    configuration and the shared paper model
school/paper_search_school/
├── server.py           the tool interface offered to paper-search
├── engine/             one paper's whole download, waits, supplementary files
├── browser/            browser start, saved sign-ins, verification detection and handling, hang protection
├── publishers/         publisher settings (builtin/*.json) and general site rules
├── adapters/           publisher adapters
├── federations/        academic identity federations: data by continent (data/<continent>/*.json)
├── schools/            schools: lookup by name, saving to the settings, several schools and switching
├── progress_capsule.py progress capsule (page in assets/capsule.html)
└── capsule_window.py   the capsule's window on macOS and Windows: position, screens, dragging
skills/paper-search/    the bundled Skill and its reference files
tests/, school/tests/   automated tests of both sides
```

## Extending it

- **A search source**: add a Searcher in `src/platforms/` (extending `PaperSource`), register its name, aliases, required settings and capabilities in `src/registry/`, and add tests.
- **A publisher**: follow [school/CONTRIBUTING.md](../school/CONTRIBUTING.md) to add its settings, and an adapter when needed; verification handling reuses the general browser modules, and the school comes from the settings.
- **A download route**: implement a download tier (`DownloadTier`) and insert it at the right place in the order; its files go through the same identity check.

## Stable interfaces

Scripts and other tools can rely on these; changes are announced in the release notes:

- the tool names and parameters listed by `paper-search tools --pretty`;
- the JSON structure of command output, including every route's attempt in download results;
- stdout carries only one final JSON; progress goes to stderr only.
