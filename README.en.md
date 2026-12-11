<p align="center">
  <img src="assets/logo/logo.svg" width="80" alt="PaperSearch logo">
</p>

<h1 align="center">PaperSearch</h1>

<p align="center"><b>A lightweight, fully automated all-in-one literature tool for AI</b><br>
From finding papers and checking journals to downloading full texts and saving them to Zotero: one sentence to your AI, done in the background.</p>

<p align="center"><a href="README.md">简体中文</a> | English | <a href="README.zh-Hant.md">繁體中文</a> | <a href="README.ja.md">日本語</a> | <a href="README.ko.md">한국어</a> | <a href="README.fr.md">Français</a></p>

<p align="center">
  <a href="https://www.npmjs.com/package/papersearch"><img src="https://badgen.net/npm/v/papersearch?style=flat" alt="npm"></a>
  <a href="https://nodejs.org/"><img src="https://badgen.net/npm/node/papersearch?style=flat" alt="Required Node.js version"></a>
  <a href="#1-desktop-extension"><img src="https://img.shields.io/badge/school%20login-eduGAIN%20%2B%20OpenAthens-7284CE?style=flat-square" alt="School subscription downloads: academic identity federations in eduGAIN, and OpenAthens"></a>
  <a href="docs/guide.en.md#agent-skill"><img src="https://img.shields.io/badge/Agent%20Skill-bundled-D97757?style=flat-square" alt="Bundled Agent Skill"></a>
  <a href="#quick-start"><img src="https://img.shields.io/badge/platform-macOS%20%7C%20Windows-555555?style=flat-square" alt="Runs on macOS and Windows"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-AGPL--3.0-2F9E44?style=flat-square" alt="AGPL-3.0 license"></a>
</p>

<p align="center">
  <a href="#demo-video">Demo video</a> · <a href="#quick-start">Quick start</a> · <a href="#1-desktop-extension">Desktop extension</a> · <a href="#2-api-keys">API keys</a> · <a href="#3-zotero">Zotero</a> · <a href="docs/guide.en.md">Guide</a> · <a href="docs/ARCHITECTURE.md">Architecture</a> · <a href="docs/ROADMAP.md">Roadmap</a> · <a href="https://github.com/dr-dumpling/PaperSearch/issues/new/choose">Report an issue</a>
</p>

PaperSearch provides the `paper-search` command and a bundled Skill. Once installed, Claude Code, Codex, DeepSeek, GLM, Kimi Code, Qwen Code, CodeBuddy and other AI tools that can run local commands can do this for you:

- **Search papers**: nearly 30 sources that need no key, including PubMed, OpenAlex, Crossref, arXiv, SSRN and ERIC, chosen by subject (medicine, engineering, economics, social sciences, education, humanities and more; see [which sources each subject searches](docs/guide.en.md#search-sources)); the most relevant, the newest or the most cited; duplicates merged by DOI and DOIs verified. For Chinese-language literature it also searches CNKI (combined conditions, a year range, doctoral or master's theses only).
  <br><img src="assets/images/06-search-flow.en.png" width="800" alt="Searching by subject: your question → the AI picks the subject group → the group's sources are searched at once (every group has OpenAlex and Crossref) → duplicates merged by DOI → the total and each source's hits; for a thorough search, the cross-disciplinary group is added">
  <details><summary>Show the sources of the 11 subject groups</summary><img src="assets/images/06-search-groups.en.png" width="460" alt="The 11 subject groups and their sources: medicine, computer science, engineering, physics, mathematics, chemistry, economics, social sciences, education, humanities and cross-disciplinary; every group has OpenAlex and Crossref, * marks sources that need a key"></details>
- **Search full-text snippets**: find passages in paper bodies that answer your question (methods, parameters, results), with their sources, in every field, from Sciverse or Semantic Scholar: either key is enough (Sciverse recommended).
- **Look up journal IF and quartiles**: through EasyScholar, look up JCR impact factors and JCR quartiles.
- **Look up citations and references**: from one paper, find the studies that cite it and the works it cites.
- **Download full-text PDFs and supplementary files**:
  - Open-access papers: downloaded directly.
  - Subscription papers: through "[school subscription downloads](#1-desktop-extension)" (recommended) or [API keys](#2-api-keys).
  - CNKI literature: PDFs downloaded through your school subscription (needs the [desktop extension](#1-desktop-extension)). Please read the [use statement](#use-statement) before using it.
- **Save to Zotero**: save downloaded papers, with their supplementary files, to the Zotero on your computer, checking the library first so nothing is saved twice; find the items without a PDF and download them, sort tags and collections, export references. No plugin and no account: everything stays on your computer.

<p align="center"><img src="assets/images/01-overview.en.png" width="840" alt="What PaperSearch does: search papers, full-text snippets, journal metrics, citations and references, full texts and supplementary files, saving to Zotero"></p>

## Demo video







https://github.com/user-attachments/assets/57fcb287-843c-4730-b0c4-8091c3bedf7a








## Quick start

### 1. Install

Send your AI tool this sentence (Claude Code, Codex, DeepSeek, GLM, Kimi Code, Qwen Code, CodeBuddy and others all work):

```text
Please install the PaperSearch Skill: npx skills add dr-dumpling/PaperSearch -g -y
If Node.js 22+ (and Git on Windows) is missing, install it first.
Once it is installed, remind me to send "/paper-search Start setup" to set it up.
```

Once it is installed, mention the Skill and send:

```text
/paper-search Start setup
```

Your AI asks once whether to install; once you agree, it installs the command-line program and the desktop extension in one go, the settings window opens, and it asks for your school.

<p align="center"><img src="assets/animations/01-install.en.webp" width="840" alt="Install demo: send your AI one sentence and it installs the Skill; mention the Skill and say Start setup, and your AI asks once; after your yes, one command installs the command-line program and the desktop extension, and the settings window opens"></p>

### 2. Add the desktop extension during setup

That one question includes the [desktop extension](#1-desktop-extension): school subscription downloads (full texts and supplementary files of subscription papers through your school account), the progress capsule and the settings window all come with it; about 100 MB; it needs Chrome or Edge (Chrome is installed too when neither is there). Once you agree, it is installed together with the command-line program, the settings window opens, and your AI asks for your school and sets it. On a computer without a graphical interface (a server, say) the extension is neither installed nor offered.

<p align="center"><img src="assets/animations/02-config.en.webp" width="840" alt="Setup demo: your AI asks for your school and sets it; in the settings window, enter the Crossref contact email, test it and save, then on the Zotero page turn on writing the impact factor and citations, and pick the quartile table and the fields they go into"></p>

### 3. Add API keys when you need them

Once installed, there are two cases:

- **With the desktop extension**: the settings window that opens lists four pages; apart from API key, they work as they are:
  - **API key**: your AI suggests filling in the 6 recommended ones (the 5 under "Recommended" and Sciverse under "Full-text snippets"): YesCaptcha (used for website verification), EasyScholar (impact factors and quartiles), OpenAlex (search, citing papers and references), Sciverse (full-text snippets), the Unpaywall email (free full texts) and the Crossref email (DOI checks). Every key has a Test button.
  - **Downloads**: where the download folder is, parallel or serial downloads.
  - **Waits & alerts**: how long to wait for your school sign-in, system notifications.
  - **Zotero**: to save papers to Zotero, set it up here.

  To change them later, ask your AI to open the settings, or click the gear on the capsule.
- **Without** (a computer with no graphical interface, or you did not want the extension): your AI suggests EasyScholar, Sciverse and the two contact emails (see also [API keys](#2-api-keys)); you enter them by running `paper-search setup` in a terminal, where the input is hidden; your AI then tests each one and asks for the default download folder.

### 4. Start using it

Once set up, mention the PaperSearch Skill and say what you want to search for, for example:

| To do | You can say |
|---|---|
| Search papers | `/paper-search` Find randomized trials of SGLT2 inhibitors in heart failure since 2020, and verify the DOIs |
| Search full-text snippets | `/paper-search` How did these trials define their primary endpoint? Quote a few passages |
| Look up journal IF and quartiles | `/paper-search` Which journals were they published in, and what are their impact factors and quartiles? |
| Look up citations and references | `/paper-search` Which studies have cited the DAPA-HF trial since it was published? |
| Download full texts and supplementary files | `/paper-search` Download the full texts and supplementary files of these papers to the folder you name |
| Save to Zotero | `/paper-search` Save the papers just downloaded, with their supplementary files, to the "SGLT2 heart failure" collection in Zotero |
| Fill in missing PDFs in Zotero | `/paper-search` Download the PDFs missing in the "SGLT2 heart failure" collection in Zotero |

**Results:**

<p align="center"><img src="assets/images/02-chat-results.en.webp" width="840" alt="Results: papers, full-text passages, journal metrics and citations come back in the chat"></p>

<p align="center"><img src="assets/images/03-results.en.webp" width="840" alt="Results: the chat lists the 6 papers saved and how many supplementary files each has; the download folder holds one folder per paper, supplementary files in supplements/"></p>

<p align="center"><img src="assets/images/04-results-zotero.en.webp" width="840" alt="Saved to Zotero: your AI saves 3 papers into the "SGLT2 heart failure" collection; in Zotero each item has its PDF and supplementary files, with the impact factor, quartile and citations in Library Catalog, Call Number and Loc. in Archive"></p>

- Search results, snippets, journal metrics and citations come back in the conversation.
- Each download gets its own `YYYYMMDD-HHmmss_PaperSearchDownload` folder inside your download folder: PDFs lie directly in it; a paper whose supplementary files were saved gets a folder of its own, holding its PDF and its supplementary files (supplements/); a paper's PDF and supplementary files are done together when it is downloaded. You are told why any paper was not obtained.

## Optional setup

Feature comparison:

| | Works once installed | API keys | Desktop extension |
|---|:---:|:---:|:---:|
| **Search** | | | |
| &emsp;Search papers, citations and references | ✅ | — | — |
| &emsp;More search sources and limits | — | ✅ | — |
| **Journals and full text** | | | |
| &emsp;Impact factors and quartiles | — | ✅ | — |
| &emsp;Full-text snippets | — | ✅ | — |
| **Download** | | | |
| &emsp;Open-access papers | ✅ | — | — |
| &emsp;Subscription papers | — | ✅ (Elsevier, Springer) | ✅ (30+ major publishers) |
| &emsp;Supplementary files | — | — | ✅ |
| **Zotero** | | | |
| &emsp;Save to Zotero, read and organize the library | ✅ (Zotero 10 or later) | — | — |

### 1. Desktop extension

The desktop extension gives PaperSearch a browser and windows: school subscription downloads, supplementary files, verification pages passed by themselves, the progress capsule and the settings window all come with it. It needs a graphical interface and Google Chrome (Microsoft Edge when there is no Chrome).

**School subscription downloads**: papers the open channels cannot get can come through your school's subscriptions: the program signs in to the publishers through the academic identity federation your school belongs to, with your school account. At setup you only name your school, and you can then sign in and download non-OA papers.

1. Through the federations interconnected via [eduGAIN](https://edugain.org/), such as CARSI in China, HKAF in Hong Kong and SGAF in Singapore;
2. Schools in no national federation that have [OpenAthens](https://www.openathens.net/) access can sign in through it as well.

**Supported academic identity federations**

<p align="center"><img src="assets/images/05-federation-map.en.png" width="840" alt="Where school subscription downloads work: 76 countries and regions through their national academic identity federation (eduGAIN), across Asia, Europe, the Americas, Oceania and Africa; Taiwan, Thailand, the Philippines and more through OpenAthens"></p>

<details>
<summary>Show the federations by country (by continent and region)</summary>

| Continent | Region | Supported (place: federation) |
|---|---|---|
| Asia | East Asia | Chinese mainland, Macau: CARSI; research institutions in the Chinese mainland: CSTCloud; Hong Kong: HKAF; Japan: GakuNin; South Korea: KAFE; Taiwan: through OpenAthens |
| Asia | Southeast Asia | Singapore: SGAF; Malaysia: SIFULAN; Thailand, the Philippines and others: through OpenAthens |
| Asia | South Asia | India: INFED; Sri Lanka: LIAF; Bangladesh: TIGERfed; Pakistan: PKIFED |
| Asia | West Asia | Turkey: YETKİM; Saudi Arabia: Maeen; Cyprus: CyNet; Israel: IUCC; Iran: IRFED; Azerbaijan: AzScienceNet; Oman: OMREN |
| Europe | Western Europe | United Kingdom: UK federation; Ireland: Edugate; France: RENATER; Netherlands: SURFconext; Belgium: Belnet; Luxembourg: eduID Luxembourg |
| Europe | Northern Europe | Denmark (with Iceland and Greenland): WAYF; Sweden: SWAMID; Finland: Haka; Norway: Feide |
| Europe | Central Europe | Germany: DFN-AAI; Switzerland: Switch edu-ID; Austria: ACOnet; Poland: PIONIER.Id; Czechia: eduID.cz; Slovakia: safeID; Hungary: eduId.hu |
| Europe | Southern Europe | Spain: SIR; Portugal: RCTSaai; Italy: IDEM; Greece: GRNET; Malta: RiċerkaNET; Slovenia: ArnesAAI; Croatia: AAI@EduHr; Serbia: iAMRES; Montenegro: IDeduME; North Macedonia: AAIEduMk; Albania: RASH; Bulgaria: BIF; Romania: RoEduNetID |
| Europe | Eastern Europe | Estonia: TAAT; Latvia: LAIFE; Lithuania: LITNET FEDI; Belarus: FEBAS; Ukraine: PEANO; Moldova: LEAF |
| Americas | North America | United States: InCommon; Canada: CAF |
| Americas | Central America | Mexico: FENIX |
| Americas | South America | Brazil: CAFe; Chile: COFRe; Colombia: COLFIRE; Ecuador: MINGA |
| Oceania | Australia and New Zealand | Australia: AAF; New Zealand: Tuakiri |
| Africa | Eastern Africa | Uganda: RIF; Kenya: RAFIKI; Tanzania: TERNET IF; Malawi: MAREN; Zambia: FIDERN |
| Africa | Western Africa | Nigeria: NgRENID; Ghana: GARNET; Burkina Faso: eduID.bf; Togo: eduID.tg |
| Africa | Northern and Southern Africa | Morocco: eduIDM; South Africa: SAFIRE |

</details>

- Full names, school counts and tested schools of each federation: [federation support table](skills/paper-search/references/federation-support.md).
- If your school cannot sign in, or you would like your school supported, [open an issue](https://github.com/dr-dumpling/PaperSearch/issues/new?template=school-login.yml) with the school sign-in template, giving the school's name and website domain, and the publisher and paper DOI where it failed.

- **Your school account is enough**: no keys to apply for; publisher API keys only cover Elsevier and Springer.
- **Deep publisher adaptation**: the general download flow is deeply optimized, and more than 30 publishers have dedicated rules, one by one: where the institutional login is and how to fetch the PDF and supplementary files follow each publisher as it really is, so downloads are more accurate and fewer papers are missed. The main publishers:
  - General: Elsevier (including Cell and The Lancet), Springer Nature (including Nature and BMC), Wiley, Oxford Academic, Taylor & Francis, Sage, PNAS, Science
  - Medicine: NEJM, JAMA, AHA, ASH, Wolters Kluwer, Karger, Thieme
  - Science and engineering: ACS, IEEE, ACM
  - Full list: [publisher support table](skills/paper-search/references/publisher-support.md)
  - Need another publisher? [Open an issue](https://github.com/dr-dumpling/PaperSearch/issues/new/choose) with the DOI of an article you can access; these rules are maintained and extended over time.
- **Verification boxes clicked for you**: it finds and clicks human-verification boxes and carries on once the site lets it through; you are asked only when it does not pass.
- **Quiet background downloads**: the browser works in the background. The progress capsule in a screen corner shows the progress; it turns amber when you need to sign in or verify, one click switches to the browser, and the download carries on once you are done.

Install:

```bash
paper-search school install                # choose your school during installation
paper-search school status --format text   # check that it is ready
```

**Progress capsule**

<p align="center"><img src="assets/animations/03-school-capsule.en.webp" width="840" alt="Progress capsule: a small capsule shows the progress, hover for each paper, minimized to the Dock it keeps downloading, one click brings it back"></p>

**Verification pages**

<p align="center"><img src="assets/animations/04-school-verify.en.webp" width="840" alt="Verification pages: when a verification page stops the download, it passes on its own, no clicks from you"></p>

**School sign-in**

<p align="center"><img src="assets/animations/05-school-signin.en.webp" width="840" alt="School sign-in: the institution login is clicked and your school filled in, on to your school login page"></p>

**Asks when needed**

<p align="center"><img src="assets/animations/06-school-attention.en.webp" width="840" alt="Asks when needed: the capsule turns amber for the school login; click to switch to the browser, or skip the paper"></p>

**Results**

<p align="center"><img src="assets/animations/07-school-finish.en.webp" width="840" alt="Results: skip a paper; the final card lists what was saved and why the rest wasn't; clicking a title opens it in your own browser"></p>

**Save to Zotero**

<p align="center"><img src="assets/animations/08-zotero.en.webp" width="840" alt="Save to Zotero: the same papers go into a new Zotero collection, Downloaded this week, each with its PDF, and the impact factor, quartile and citations are written into the item's fields"></p>

### 2. API keys

Keys fall into five groups by what they are for. Get the key you need (an email needs no sign-up) and enter it any of the ways in [Quick start step 3](#3-add-api-keys-when-you-need-them).

#### Recommended

| Feature | Key | Where to get it |
|---|---|---|
| Website verification during school subscription downloads | `YESCAPTCHA_KEY` | [YesCaptcha](https://yescaptcha.com/i/E9n1T5/) ([guide](https://docs.qq.com/aio/DTUhYbkVjektKeHdV)) |
| Look up impact factors and quartiles | `EASYSCHOLAR_KEY` | [EasyScholar](https://www.easyscholar.cc/) ([guide](https://docs.qq.com/aio/DTUxwZ3hUckVtZVJN)) |
| Search papers, citing papers and references | `OPENALEX_API_KEY` | [OpenAlex](https://openalex.org/settings/api-key) ([guide](https://docs.qq.com/aio/DTWF3bnV6S1BVSU1m)) |
| Find free full texts when downloading | `PAPER_SEARCH_UNPAYWALL_EMAIL` | No sign-up ([Unpaywall: about](https://unpaywall.org/products/api)) |
| Search papers, check that DOIs are real | `CROSSREF_MAILTO` | No sign-up ([Crossref: about](https://www.crossref.org/documentation/retrieve-metadata/rest-api/tips-for-using-the-crossref-rest-api/)) |


#### Full-text snippets (recommended)

| Feature | Key | Where to get it |
|---|---|---|
| More accurate full-text snippets in every field | `SCIVERSE_API_TOKEN` | [Sciverse](https://sciverse.space/tokens) ([guide](https://docs.qq.com/aio/DTVZXbkFKbmVIR0JS)) |
| More snippets (slow to get, optional) | `SEMANTIC_SCHOLAR_API_KEY` | [Semantic Scholar](https://www.semanticscholar.org/product/api) ([guide](https://docs.qq.com/aio/DTW9RdFVHc2hJUmpx)) |

#### Faster, steadier search (optional)

| Source | Key | Where to get it |
|---|---|---|
| PubMed | `PUBMED_API_KEY` | [NCBI](https://ncbiinsights.ncbi.nlm.nih.gov/2017/11/02/new-api-keys-for-the-e-utilities/) |
| CORE | `CORE_API_KEY` | [CORE](https://core.ac.uk/services/api) |

#### Subscribed full texts (optional)

| Publisher | Key | Where to get it |
|---|---|---|
| Elsevier | `ELSEVIER_API_KEY`; off campus, subscription articles also need `ELSEVIER_INSTTOKEN` | [Elsevier](https://dev.elsevier.com/apikey/manage) |
| Springer | `SPRINGER_API_KEY` | [Springer Nature](https://dev.springernature.com/) |

#### More search sources (optional)

| Source | Key | Where to get it |
|---|---|---|
| Web of Science | `WOS_API_KEY` | [Clarivate](https://developer.clarivate.com/apis) |
| IEEE Xplore | `IEEE_API_KEY` | [IEEE](https://developer.ieee.org/docs/read/Searching_the_IEEE_Xplore_Metadata_API) |
| ScienceDirect, Scopus | `ELSEVIER_API_KEY` (the same key as above) | [Elsevier](https://dev.elsevier.com/apikey/manage) |
| Springer | `SPRINGER_API_KEY` (the same key as above) | [Springer Nature](https://dev.springernature.com/) |

Settings are saved in `~/.config/paper-search-cli/config.json`, readable only by you. The download folder, proxy, automatic updates and other settings are in [Guide · Other settings](docs/guide.en.md#other-settings).

### 3. Zotero

Zotero 10 added a feature that lets other software talk to Zotero and control it, so PaperSearch now uses it to read and write your Zotero library directly.

| To do | You can say |
|---|---|
| Save to Zotero | `/paper-search` Save the papers from this download, with their supplementary files, to the "SGLT2 heart failure" collection in Zotero |
| Check the library before downloading | `/paper-search` Which of these 20 papers are already in Zotero? Download the others |
| Fill in missing PDFs | `/paper-search` Download the PDFs missing in the "SGLT2 heart failure" collection in Zotero |
| Organize | `/paper-search` Tag these papers "to read" and add them to the "Review sources" collection |
| Export | `/paper-search` Export the "SGLT2 heart failure" collection as BibTeX; list these three references in APA style |
| Find duplicates | `/paper-search` Which items are in my Zotero library more than once? |

To see it at work, look at the last demo of the [desktop extension](#1-desktop-extension), "Save to Zotero".

- **Nothing twice**: before saving, each paper is looked up in your library by DOI, PMID and title. An item already there is not created again, only added to the collection you name (one item in several collections, not a copy); an item with its PDF gets no second one, and a missing PDF is added.
- **What goes in**: the item's details (from Crossref or PubMed), the PDF and the supplementary files, whose titles and file names start with "Supplementary". To leave supplementary files out, switch them off on the Zotero page of the settings window.
- **Shown before written**: your AI first lists the items it will create or complete and writes only after you agree; deleting only moves items to Zotero's trash.
- **Duplicates**: only listed; merge them in Zotero.
- **Impact factor and citations (optional)**: turned on in the Zotero page of the settings window, saving also writes the journal's impact factor, its JCR quartile and the citations into the fields you pick, by default where the Zotero One plugin puts them; only empty fields are filled, and your AI updates them when you ask. The impact factor and the quartile need an EasyScholar key.

Two things to do in Zotero, once each:

1. In Zotero's Settings → Advanced, tick "Allow other applications on this computer to communicate with Zotero" (reading the library).
2. The first time something is written, Zotero shows an authorization dialog: choose "Always Allow" (writing to the library).

## More documentation

The [guide](docs/guide.en.md): [command examples](docs/guide.en.md#command-examples), [how it works](docs/guide.en.md#how-it-works), [search sources](docs/guide.en.md#search-sources), [Agent Skill](docs/guide.en.md#agent-skill), [all commands](docs/guide.en.md#all-commands), [troubleshooting](docs/guide.en.md#troubleshooting). `paper-search tools --pretty` lists every tool and its parameters in the terminal, and `paper-search <command> --help` shows one command's forms and parameters.

The [changelog](CHANGELOG.md) (in Chinese) lists every version under the same seven aspects: setup, search and checks, open download, school subscription download, progress window, download results and documentation.

## Roadmap

Next on the list:

1. **A better progress capsule**: better-timed reminders, with no early prompt when the school login page lets you through by itself; less of the browser briefly jumping to the front on Windows when it starts or changes pages; a cleaner look.

The full plan is in the [roadmap](docs/ROADMAP.md); how it works inside is in the [architecture](docs/ARCHITECTURE.md). Feature ideas are welcome as [issues](https://github.com/dr-dumpling/PaperSearch/issues/new/choose) and pull requests; for failed downloads or publisher requests use the matching issue template, and to add publisher rules yourself see [school/CONTRIBUTING.md](school/CONTRIBUTING.md).

## Use statement

PaperSearch only automates the searches and downloads you make on publishers' websites and in databases such as CNKI: it visits these sites in the browser on your own computer, through your own or your institution's lawful subscription. It does not get around paywalls, and it provides no subscription access of any kind.

You sign in to your school with your own account. By default the program limits how many papers it downloads from each publisher per hour (CNKI has stricter limits of its own), and this project does not endorse bulk scraping. Please follow the terms of use of each publisher and database (CNKI included) and the rules of your institution, and use downloaded literature for personal study and research only; users bear the consequences of any use that breaks these rules.

## Acknowledgements

- Thanks to the [LINUX DO community](https://linux.do/): the command-plus-Skill approach and workflow improvements came from discussion and open sharing there.

## License

[AGPL-3.0](LICENSE), with a commercial license available.
