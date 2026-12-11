# Search sources

Which sources `paper-search search` asks, what each holds, which papers it takes, and the keys some of them need. How to report a search: "Metadata search" in `capability-routing.md`.

## Subject groups

Name the user's subject as a group: `--sources <group>`. A group searches its sources at once and merges duplicates. A member that needs a key nobody has set is not searched and is not mentioned in the report.

| Subject of the question | `--sources` (aliases) | Searches |
|---|---|---|
| Biomedicine, clinical medicine, pharmacy, public health, biology | `medicine` (`bio`, `life`, `health`) | PubMed, Europe PMC (with preprints: medRxiv, bioRxiv, Research Square), PubMed Central, OpenAlex, Crossref |
| Computer science, AI | `cs` (`ai`) | OpenAlex, arXiv, OpenReview, ACM, Crossref, Semantic Scholar (key) |
| Engineering | `engineering` (`eng`) | OpenAlex, Crossref, OSTI, arXiv, engrXiv, TechRxiv, DOAJ, IEEE Xplore (key) |
| Physics | `physics` | arXiv, OpenAlex, Crossref, OSTI |
| Mathematics | `math` | arXiv, OpenAlex, Crossref |
| Chemistry, materials | `chemistry` (`chem`, `materials`) | OpenAlex, Crossref, ChemRxiv, OSTI, DOAJ |
| Economics, finance, business, management | `economics` (`econ`, `finance`, `business`, `management`) | EconBiz, SSRN, NBER, OpenAlex, arXiv, Crossref |
| Social sciences, psychology, law, politics | `social` (`psychology`, `law`, `sociology`, `politics`) | OpenAlex, Crossref, OSF preprints, SSRN, DOAJ |
| Education | `education` (`edu`) | ERIC, EdArXiv, OpenAlex, Crossref, DOAJ |
| Humanities: history, philosophy, arts, literature | `humanities` (`history`, `philosophy`, `arts`, `literature`) | OpenAlex, Crossref, HAL, DOAJ, CORE |
| Several subjects, or unclear | `general` | Crossref, OpenAlex, CORE, OpenAIRE, DOAJ, Semantic Scholar (key) |

When the question touches two subjects, name both groups. Social media and adolescent depression is psychology and medicine: `--sources medicine,social`. Battery-fire regulation is engineering and social science: `--sources engineering,social`. Stock prediction with machine learning stays in `economics` (its sources hold the computing side too). A group can be combined with sources: `--sources economics,core`.

By default search only the question's group(s). When the user asks for a thorough search (查全, a systematic review, "don't miss any"), also add `general`: `--sources medicine,general`. For a medical topic where the user wants preprints, also add `biorxiv,medrxiv`: `--sources medicine,biorxiv,medrxiv`.

Other groupings: `--sources no-key` (Crossref, PubMed, Europe PMC, arXiv, OpenReview); `--sources all`, only when recall matters more than precision (it leaves out Google Scholar, DBLP and USENIX, which answer with bot check pages, the publisher routes, which `crossref` already covers, and Sci-Hub and Unpaywall, which look up a DOI only).

## Which papers a source takes

Each source gives up to N (`--max-results`, 10 unless asked; at most 100 per source) in one of these orders:

- by relevance, unless the user asks otherwise;
- the newest first, with `--sort-by date`, only when the user asks for the latest papers;
- the most cited first, with `--sort-by citations`, only when the user asks for the most cited.

A source that cannot take the order asked for keeps its own, and its line in `summary` says which it took. Do not present such a list as the newest or the most cited. For the newest and the most cited, OpenAlex, PubMed, PubMed Central and Europe PMC (with bioRxiv and medRxiv) match the title and abstract; Crossref (and the sources searched through it) takes its top papers by relevance and orders those, and its line says how many (`took the newest 10 of its top 40 by relevance`). Those lists stay on the topic.

A source that could not apply a limit given (`--author`, `--journal`, `--year`, ...) says so at the end of its line (`journal limit not applied`): do not present its papers as limited by it. A line ending `only 3 of the first 150 records it listed are by the author asked for` gave fewer than asked; a larger `--max-results` looks further.

## Every source

"Total": whether the source says how many records match (`hits`), which the report gives. Crossref and the sources searched through it rank by relevance in a way that any one word can match, so their totals are not given.

| Source (`--sources` name) | Holds | Key | Total | Default order | Newest | Most cited |
|---|---|---|---|---|---|---|
| Crossref (`crossref`) | Every field: the records publishers register with DOIs | none | no | relevance | yes | yes |
| OpenAlex (`openalex`) | Every field | none; about 100 searches a day without `OPENALEX_API_KEY` | yes | relevance | yes | yes |
| PubMed (`pubmed`) | Biomedicine | none (`PUBMED_API_KEY` raises the limits) | yes | relevance | yes | no |
| PubMed Central (`pmc`) | Biomedical papers with full text | none | yes | relevance | yes | no |
| Europe PMC (`europepmc`) | Biomedicine, with preprints | none | yes | relevance, recent papers first | yes | yes |
| bioRxiv, medRxiv (`biorxiv`, `medrxiv`) | Biology and medicine preprints (searched through Europe PMC; with `--days` or `--category`, the server's own list of recent postings) | none | yes | as Europe PMC; with `--days` or `--category`, the first posted in that period | yes, not with `--days` or `--category` | yes, not with `--days` or `--category` |
| arXiv (`arxiv`) | Physics, mathematics, computing, quantitative finance and economics, electrical engineering | none | no | relevance | yes | no |
| OSTI.gov (`osti`) | Energy, engineering, physical sciences, with technical reports | none | yes | the newest only | — | no |
| EconBiz (`econbiz`) | Economics and business, with working papers | none | yes | relevance | yes | no |
| ERIC (`eric`) | Education | none | yes | relevance only | no | no |
| DOAJ (`doaj`) | Open-access journals in every field | none | yes | relevance | yes | no |
| HAL (`hal`) | France's open archive; strong in the humanities, social sciences and engineering | none | yes | relevance | yes | no |
| OSF preprints (`osf`; one server: `socarxiv`, `psyarxiv`, `edarxiv`, `lawarxiv`) | Social science, psychology, education and law preprints | none | yes | relevance | yes | no |
| SSRN, NBER, engrXiv, TechRxiv, ChemRxiv, Preprints.org, Research Square, ACM (`ssrn`, `nber`, `engrxiv`, `techrxiv`, `chemrxiv`, `preprintsorg`, `researchsquare`, `acm`) | One publisher's records, searched through Crossref by its DOI prefix: titles, authors, abstracts | none | no | relevance | yes | yes |
| CORE (`core`) | Open-access repositories | none (`CORE_API_KEY` optional) | no | relevance | — | — |
| OpenAIRE (`openaire`) | European open-access repositories | none | no | its own | no | no |
| OpenReview (`openreview`) | Machine-learning conference papers | none | no | its own | no | no |
| IACR ePrint (`iacr`) | Cryptography | none | no | its own | no | no |
| Semantic Scholar (`semantic`) | Every field | `SEMANTIC_SCHOLAR_API_KEY` (without it nearly every search is refused) | no | relevance | no | no |
| IEEE Xplore (`ieee`) | Engineering, computing | `IEEE_API_KEY` | no | relevance | yes | yes |
| Web of Science (`webofscience`) | Every field | `WOS_API_KEY` | no | relevance | yes | yes |
| Scopus, ScienceDirect (`scopus`, `sciencedirect`) | Every field; Elsevier's journals | `ELSEVIER_API_KEY` | no | its own | — | — |
| Springer Nature (`springer`) | Springer Nature's journals and books | `SPRINGER_API_KEY` | no | its own | — | — |
| DBLP, USENIX (`dblp`, `usenix`) | Computer-science bibliography | none | no | relevance | no | no |
| Google Scholar (`googlescholar`) | Every field (web pages) | none | no | its own | no | no |

"—": not checked. DBLP (and USENIX, searched through it) and Google Scholar often answer with a bot check page; they are searched only when named, and a bot check is reported as a failure, never worked around. Unpaywall and Sci-Hub look up a DOI and are not search sources.

## Keys

Do not bring up API keys in a search report. Only when the user asks which keys would add sources for their subject, name the sources of that subject's group that need one (`not_configured_keys` in the last search, or the table above) with their keys and what each would add. Then:

- run `paper-search settings <KEY>`: with the desktop extension installed, it opens the settings window (the capsule's settings) at that key, and the user fills it in there;
- when it answers that the extension is not installed or there is no graphical interface, tell the user to run `paper-search setup <KEY>` in their own terminal.

Give the sign-up address only when the user asks for it, and never ask the user to hand you a key.
