# PaperSearch guide

Installation, API keys and the institutional download are set up as the [README](../README.en.md) describes. These commands also run directly in a terminal or a script; output is JSON by default.

## Command examples

```bash
# Search papers (a set of sources that needs no keys)
paper-search search "machine learning clinical prediction" --sources no-key --max-results 5 --pretty

# One source, for example PubMed
paper-search search "SGLT2 inhibitor heart failure" --platform pubmed --max-results 10 --pretty

# Verify a DOI
paper-search run get_paper_by_doi --arg doi="10.1038/nature12373" --pretty

# Citing papers; for references use get_paper_references
paper-search run get_paper_citations --arg doi="10.1038/nature12373" --pretty

# Journal impact factors and quartiles (EasyScholar key)
paper-search journal-metrics "Nature" "BMJ" --pretty

# Find Methods wording in body text (needs a Sciverse or Semantic Scholar key; Sciverse recommended)
paper-search run search_snippets --arg query="propensity score matching" --arg limit=3 --pretty

# Download one paper
paper-search download "<DOI>" --platform crossref

# Download PDFs and supplementary files in a batch (content: pdf, supplements or both; without it, PDFs only)
paper-search run download_batch --json-args '{"items":[{"doi":"<DOI-1>"},{"doi":"<DOI-2>"}],"content":"pdf,supplements"}'

# Papers not downloaded, and why
paper-search failures --format text

# Zotero: can it be read and written now (open starts Zotero when it is not running)
paper-search zotero --format text
paper-search zotero open

# Items without a PDF in a Zotero collection, with their DOIs
paper-search run zotero_items --json-args '{"collection":"SGLT2 heart failure","missingPdf":true}'

# Save a download folder to Zotero: dryRun only lists what would be done; without it, it is written
paper-search run zotero_save --json-args '{"folder":"<download folder>","collection":"SGLT2 heart failure","dryRun":true}'
```

## How it works

```text
A literature request
│
├─ Find papers, verify DOI/PMID → paper-search search (Crossref, PubMed, OpenAlex, ...)
│    └─ Entries confirmed, full text needed → go to "Download" below
├─ Citing papers, references → paper-search run get_paper_citations / get_paper_references
├─ Impact factor, quartiles → paper-search journal-metrics (EasyScholar key)
├─ Methods wording, parameters → paper-search run search_snippets (a Sciverse or Semantic Scholar key)
├─ Save to Zotero, find items without a PDF → paper-search zotero / run zotero_* (the Zotero on your computer)
│
└─ Download main text, supplementary files → paper-search download / run download_with_fallback / run download_batch
     One download command, tried in order:
     ├─ ① Open downloading (built in): the source's own download, PMC, Unpaywall, the DOI's record page, publisher APIs
     ├─ ② Sci-Hub fallback (on by default, can be turned off; only for papers published in 2021 or earlier)
     ├─ ③ Institutional download (desktop extension): a browser signs in to your school through its academic identity federation or OpenAthens and takes the PDF and supplementary files from the publisher's site
     ├─ ④ arXiv preprint: only when no published version was found, and labelled as a preprint
     ├─ Every file is checked against the DOI and title on its first page; once one passes it is saved and the rest are not tried
     └─ Nothing found → paper-search failures says why
```

### Two ways to download

|  | Open downloading (default) | Institutional download (desktop extension) |
|---|---|---|
| Available | As soon as PaperSearch is installed | After `paper-search school install` |
| Gets | Open-access main text | Main text your school subscribes to; supplementary files from the publishers with rules for them |
| How | Direct downloads, usually seconds, no login: the source's own download, PDF links in the metadata, PubMed Central, Unpaywall, the record page the DOI leads to (repositories such as Zenodo and university repositories), publisher APIs (your own Elsevier/Springer keys); last, the Sci-Hub fallback, on by default, for papers published in 2021 or earlier | Chrome signs in to your school through its academic identity federation or OpenAthens and takes the PDF from the publisher's site |
| What you do | Nothing | Sign in to your school in the browser; verification is handled automatically, with a prompt when manual action is needed |

Both use the same download command: open downloading first, and when it finds nothing, the institutional download if the desktop extension is installed.

- For dozens to hundreds of papers, use one `download_batch`: each paper tries the open channels first, and one they miss goes straight on to the institutional download while the open channels go on with the rest; the school login comes within seconds. Afterwards `paper-search failures` sorts the papers not downloaded into five classes: no access (with the evidence, such as the page's own words), needs you (login, verification, waiting), external (the site's, the school's or the network's problem), unsupported (rules PaperSearch has yet to add, with where the screenshots are) and unclear.
- The institutional download takes one paper at a time by default. Set "Download mode" to "Parallel" on the Downloads page of the settings window, with the number of publishers in "Different publishers" and of papers in "Same publisher", and each paper gets its own window in the same download browser, with a single school sign-in.
- When a batch was stopped or interrupted, tell your AI to continue the download: going by the last batch's run records, only the missing main texts and supplementary files are fetched, into the same batch folder.
- For arXiv papers the published version is tried first; the preprint is downloaded only when none was found. The result says `version: "preprint"` and, when known, gives the published DOI.
- To leave out Sci-Hub, set `"useSciHub": false` in `download_with_fallback` / `download_batch`. Papers published in 2022 or later are never looked up there (Sci-Hub has added no papers since).
- Every PDF is checked against the DOI and title on its first page; a file that does not match is not counted as a success and is kept aside for review.

### Download results

Each download gets its own `<YYYYMMDD-HHmmss>_PaperSearchDownload` folder inside the download folder, holding that download's papers: PDFs lie directly in it; a paper whose supplementary files were saved gets a folder of its own, its main text and `supplements/` (original names kept) in it, while the others stay plain PDFs. The main text is named journal abbreviation_year-month_title (the month the paper first came out); PDFs that come out with the same name get a short code added, so none is overwritten; when two papers have the same name, the second one's folder gets `_2` added. The diagnostic records and screenshots of a paper that ran into a problem, or needs checking, are kept out of the download folder, in PaperSearch's own run records (`~/.local/share/paper-search-cli/runs/`, removed after 30 days), for tracking down the problem; they may contain login details, so do not pass them on. A missing journal or year is written as unknown. The JSON a single download returns gives each file's actual location.

A batch can be named with `folderName`: its folder takes that name, with no time added. A batch folder also holds `_run/`: what the batch was asked for (`batch-args.json`), its progress log (`batch.log`), the records of every run (continued downloads included) and `article_index.csv`, one row per paper (PDF, source, supplementary files, failure reason, folder; updated every 25 papers while downloading, and opens in Excel).

## Search sources

When searching by subject (`--sources <subject>`; an AI tool picks it from your question), each subject searches these sources:

| Subject | `--sources` | Searches |
|---|---|---|
| Medicine, life sciences | `medicine` | PubMed, Europe PMC, PubMed Central, OpenAlex, Crossref |
| Computer science, AI | `cs` | OpenAlex, arXiv, OpenReview, ACM, Crossref, Semantic Scholar* |
| Engineering | `engineering` | OpenAlex, Crossref, OSTI, arXiv, engrXiv, TechRxiv, DOAJ, IEEE Xplore* |
| Physics | `physics` | arXiv, OpenAlex, Crossref, OSTI |
| Mathematics | `math` | arXiv, OpenAlex, Crossref |
| Chemistry, materials | `chemistry` | OpenAlex, Crossref, ChemRxiv, OSTI, DOAJ |
| Economics, finance, business | `economics` | EconBiz, SSRN, NBER, OpenAlex, arXiv, Crossref |
| Social sciences, psychology, law | `social` | OpenAlex, Crossref, OSF Preprints, SSRN, DOAJ |
| Education | `education` | ERIC, EdArXiv, OpenAlex, Crossref, DOAJ |
| Humanities (history, philosophy, arts, literature) | `humanities` | OpenAlex, Crossref, HAL, DOAJ, CORE |
| Several subjects or unsure | `general` | Crossref, OpenAlex, CORE, OpenAIRE, DOAJ, Semantic Scholar* |

* needs its key; without it the source is not searched.

| Kind | Sources | API key |
|---|---|---|
| General academic metadata | Crossref, OpenAlex, CORE, OpenAIRE, DOAJ, Semantic Scholar, Google Scholar | None (OpenAlex allows about 100 searches a day without a key, ten times that with a free key; Semantic Scholar refuses most searches without a key, and its body snippets need one) |
| Biomedicine | PubMed, PubMed Central, Europe PMC | None (a PubMed key raises the limits) |
| Engineering, physics, chemistry | OSTI, arXiv, engrXiv, TechRxiv, ChemRxiv; IEEE Xplore | None; IEEE needs its key |
| Computer science | arXiv, OpenReview, ACM, DBLP, USENIX, IACR ePrint | None |
| Economics, finance, business | EconBiz, SSRN, NBER | None |
| Social sciences, psychology, law, education | ERIC, OSF Preprints (SocArXiv, PsyArXiv, EdArXiv, LawArXiv) | None |
| Humanities and open archives | HAL, DOAJ, CORE | None |
| Other preprints | bioRxiv, medRxiv, Preprints.org, Research Square | None |
| Publishers and citation databases | ScienceDirect, Scopus, Springer Nature, IEEE Xplore, Web of Science | Each needs its key (ScienceDirect and Scopus share the Elsevier key) |
| DOI lookup only | Unpaywall | An email |
| Journal metrics | EasyScholar | Needed |

- By subject: `--sources engineering` searches the engineering sources; the other subjects are `general`, `medicine`, `cs`, `physics`, `math`, `chemistry`, `economics`, `social`, `education`, `humanities`. When an AI tool searches for you, it picks the subject from your question.
- SSRN, NBER, engrXiv, TechRxiv, ChemRxiv, Preprints.org, Research Square and ACM are searched through Crossref by publisher: titles, authors and abstracts, ranked by relevance.
- The sources that need no key already cover the major publishers' papers; a key adds the publisher's own search.
- One source with `--platform`, several with `--sources a,b,c`; `--sources no-key` needs no keys at all (Crossref, PubMed, Europe PMC, arXiv, OpenReview).
- Every search first gives the total after merging duplicates, then says for each source how many papers matched and which it took (the most relevant by default; OSTI can only give the newest); sources it could not search are listed with the reason (rate limited, timed out, ...); when there are more results, it says how many each source gave first. Sources without their key are not mentioned.
- For the newest or the most cited, add `--sort-by date` or `--sort-by citations` (with an AI tool, just ask for the latest papers); a source that cannot sort that way takes the most relevant as usual, and the report says so.
- Google Scholar and DBLP often answer with human checks (USENIX is searched through DBLP), so they are not in `--sources all`; use `--platform googlescholar` or `--platform dblp` when you need them.
- The same paper from several sources is merged by DOI; when an arXiv preprint is explicitly linked to its published DOI, the published record is kept.
- Sci-Hub is not a search source; it only serves as a DOI fallback when downloading.

## Agent Skill

The Skill ships in the npm package (`skills/paper-search/`). It is written in English, opens with the same overall diagram, and points the AI to focused references as needed: routing and the open download channels, the command contract, the search sources and subject groups, setup ("start setup"), the management commands, installing and using the institutional download, the [publisher support table](../skills/paper-search/references/publisher-support.md), the [federation support table](../skills/paper-search/references/federation-support.md), Zotero, and troubleshooting. It only tells the AI how to call `paper-search`; it keeps no keys, cookies or accounts.

To install the Skill on its own (Node.js 22 or later), run this and pick the AI tools you use:

```bash
npx skills add dr-dumpling/PaperSearch -g
```

The first time you use it, your AI finds that the `paper-search` command is not installed yet, asks you, and installs it once you agree.

To install the command and the Skill together from your own terminal, without your AI, one line does it (Claude Code as the example):

```bash
npm install -g papersearch && paper-search skills update --targets claude
```

```bash
paper-search skills status --pretty
paper-search skills update
```

Without `--targets`, these check and update only the places where the Skill is already installed, never adding a copy elsewhere. `--targets` takes `codex`, `claude`, `cursor`, `gemini`, `antigravity` or `agents` (the shared `~/.agents/skills/` directory). For other AI tools that read Skill folders, copy the bundled Skill into their Skill directory: run `npm root -g` to locate the global npm directory; the bundled Skill is under `papersearch/skills/paper-search/` there. Copy the entire folder, including `references/`, and copy it again after an update. Start a new AI session after installation.

- `--targets all` syncs the Skill to all built-in locations. Updating overwrites the files the package manages, moves files an earlier version installed and this one no longer has into the `skill-backups` folder, and keeps files you added to the Skill directory.
- The first run after upgrading PaperSearch updates the Skill you installed; replaced files are backed up under `~/.local/share/paper-search-cli/skill-backups/`. To turn this off: `paper-search config set PAPER_SEARCH_SKILL_AUTO_UPDATE false`. A Skill newer than the command (installed from GitHub first, say) is never put back to an older one; the command says once a day to run `npm install -g papersearch@latest`.
- If you installed the desktop extension, the first download that uses it after an upgrade updates the extension first (one line in the terminal says so) and then goes on. To turn this off: `paper-search config set PAPER_SEARCH_SCHOOL_AUTO_UPDATE false`, then run `paper-search school update` yourself.
- `paper-search doctor` shows Skill locations and version status for the built-in installation targets.

## All commands

| Command | Use |
|---|---|
| `paper-search search` | Search paper metadata |
| `paper-search journal-metrics` | Journal metrics (EasyScholar) |
| `paper-search download` | Download the PDF of a verified paper |
| `paper-search cnki` | Search (`cnki search`) and download (`cnki download`) Chinese literature on CNKI (needs the desktop extension) |
| `paper-search run <tool>` | Call one tool exactly, with `--arg` or `--json-args` |
| `paper-search failures` | Why downloads failed, summarized |
| `paper-search runs` | Recent download runs; `paper-search runs show latest --format text` lists each paper's steps with their results and times, and for a batch still running, how many papers are done |
| `paper-search update check` | Check for a new version |
| `paper-search update install` | Update to the new version (or press "Update to" on the settings window's About page, which updates every part at once) |
| `paper-search update notes` | What each version changed, one sentence each (`--since 0.8.2` for those after a version; `0.8.3 --full` for that version's full notes); the same as "What's new" on the settings window's About page after a check |
| `paper-search school` | Install, check, update or remove the desktop extension (school subscription downloads, supplementary files, the progress capsule and the settings window) |
| `paper-search zotero` | Whether the Zotero on this computer can be read and written; `open` starts Zotero, `allow` asks for permission to write. The library itself is read and written with `paper-search run` and `zotero_items`, `zotero_item`, `zotero_duplicates`, `zotero_export`, `zotero_save`, `zotero_edit` |
| `paper-search setup` / `config` | Configure keys, the Skill and the extension |
| `paper-search settings` | Open the settings window: download folder, waits and reminders, API keys, Zotero (needs the desktop extension) |
| `paper-search uninstall` | Uninstall: lists what goes (the desktop extension and the school login, run records, config and API keys, the Skill in each AI tool), then removes it all once you agree; downloaded papers stay; `--dry-run` only lists |
| `paper-search doctor` | Health check: configuration, available features, Skill and extension status, how it connects (direct or through a proxy) |
| `paper-search status` | Whether each search source works; `--validate` tests the keys you filled in |
| `paper-search diagnostics` | Which keys and settings each feature needs, and which are filled in |
| `paper-search skills` | Skill status, differences and updates |
| `paper-search smoke` | Offline or live self-check |
| `paper-search tools` | All tool names and their arguments |

Commands print JSON by default; `--pretty` formats it and `--format text` prints a report for people. All commands: `paper-search tools --pretty`, or the [command contract](../skills/paper-search/references/cli-contract.md). One command's forms and every parameter: `paper-search <command> --help` (or `paper-search help <command>`).

## Other settings

Change them with `paper-search config set <setting> <value>`, or run `paper-search setup <setting>`.

| Setting | What it does | Default |
|---|---|---|
| `DEFAULT_DOWNLOAD_PATH` | Folder downloaded papers go to | `PaperSearch` in your Downloads folder (`~/Downloads/PaperSearch` on macOS, `C:\Users\<name>\Downloads\PaperSearch` on Windows); also on the Downloads page of the settings window |
| `PAPER_SEARCH_UNPAYWALL_EMAIL`, `CROSSREF_MAILTO` | Contact emails for Unpaywall's open-access PDF lookup by DOI and Crossref's polite pool | Generated by `paper-search setup` when left blank; also in the settings window |
| `HTTP_PROXY`, `HTTPS_PROXY` | Proxy for search and open downloads; sites listed in the `NO_PROXY` environment variable connect directly. The school download browser uses the system proxy | Not set |
| `GOOGLE_SCHOLAR_PROXY_URL` | Egress proxy for Google Scholar, when direct requests keep being challenged; use a proxy you are allowed to use | Not set |
| `PAPER_SEARCH_SKILL_AUTO_UPDATE` | `false` stops upgrades from updating the installed Skill | On |
| `PAPER_SEARCH_SCHOOL_AUTO_UPDATE` | `false` stops upgrades from updating the desktop extension; run `paper-search school update` yourself | On |
| `PAPER_SEARCH_UPDATE_NOTIFY` | `false` stops the new-version notices | On |
| `PAPER_SEARCH_MIRROR` | Where installs and updates download from: `auto` tests the official sources and the mirrors in mainland China and takes the faster; `official` uses only the official sources; `china` puts the mirrors first. Registries and indexes you set for npm, uv or pip are kept | `auto` |
| `PAPER_SEARCH_SCHOOL_DECLINED` | `true` stops your AI from suggesting the desktop extension (it sets this when you say no); ask for it any time | Unset |
| `PAPER_SEARCH_SCHOOL_ENABLED` | Switch for school subscription downloads | Set by `paper-search school install` |
| `PAPER_SEARCH_ZOTERO_SUPPLEMENTS` | Set to `false` to save papers to Zotero without their supplementary files | On; also on the Zotero page of the settings window |
| `PAPER_SEARCH_ZOTERO_METRICS` | Set to `true` to write the journal's impact factor, quartile or zone and the citations into papers saved to Zotero (empty fields only); which ranking: `PAPER_SEARCH_ZOTERO_ZONE` (`jcr`, `cas_upgraded`, `cas_base`, `xr`; default `jcr`); which fields: `PAPER_SEARCH_ZOTERO_IMPACT_FIELD`, `PAPER_SEARCH_ZOTERO_ZONE_FIELD`, `PAPER_SEARCH_ZOTERO_CITATIONS_FIELD` (`libraryCatalog`, `callNumber`, `archive`, `archiveLocation`, `rights`, `extra`; by default `libraryCatalog`, `callNumber` and `archiveLocation`) | Off; also on the Zotero page of the settings window |

## Troubleshooting

| Problem | What to do |
|---|---|
| `paper-search` not found | Reinstall with `npm install -g papersearch` |
| `EEXIST` during installation, or coming from the old package `paper-search-cli` | Run `npm uninstall -g paper-search-cli` first, then install `papersearch`; your configuration, Skill, school login and download records stay |
| A feature does not work | `paper-search doctor --format text` shows what is missing; then `paper-search setup` |
| Zotero cannot be read or saved to | `paper-search zotero --format text` says which step is missing: open Zotero, tick the option in Zotero's Settings → Advanced, update to Zotero 10, or choose "Always Allow" in Zotero's dialog |
| Subscribed articles do not download | `paper-search school status --format text` to check the desktop extension; `paper-search failures --format text` for each paper's reason |
| A source rate-limits | Lower `--max-results`, configure its key, or switch sources |
| Google Scholar shows a human check | Wait and retry, or use `--sources no-key` |
| The AI reads an old Skill | `paper-search skills status --pretty`, then `paper-search skills update`; start a new AI session |
| Sign in to your school first, or check that signing in works | `paper-search school login --doi <DOI of an article your school subscribes to>`: the download browser opens; sign in on your school's page |
| Update or remove the desktop extension | `paper-search school update`; `paper-search school uninstall` |
| Uninstall PaperSearch | `paper-search uninstall`, then `npm uninstall -g papersearch` |
| PowerShell on Windows blocks `npm` | Use `npm.cmd`, or run it in Command Prompt |
| Installing or updating is slow or stuck | Run `paper-search config set PAPER_SEARCH_MIRROR china`, then install again; when your AI installs the command-line program, it compares npm's registry with the npmmirror mirror first and uses the faster |
| Reporting a failed download | Use the download-failure issue template with the version, OS, website and DOI; `paper-search failures --export ./failure-report.zip` exports the failure records — check the `summary.md` and screenshots in it for personal information before attaching it |
| How to upgrade | `npm install -g papersearch@latest`; the first run after an upgrade updates the Skill you installed |
