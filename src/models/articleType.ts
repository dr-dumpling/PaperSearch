/**
 * One kind of paper for each record (`article_type`), from the types its source gave (`publication_types`), for every
 * search source, in this one place: the searchers hand on their source's own values untouched. A journal listed by
 * PubMed for a week was 42 news items, 6 errata, a review and 31 papers, with nothing in the results to tell them apart
 * (Nature, 2026-12-12); the user then chose which kinds a journal's download keeps by default (references/cli-contract.md).
 * The same kinds name a publisher's page found to have no PDF (`pageKind`: "网站没有 PDF（新闻）").
 */
export type ArticleType =
  | 'research' | 'case_report' | 'review' | 'guideline' | 'letter' | 'editorial' | 'news' | 'correction' | 'retracted'
  | 'other' | 'unknown';

export const ARTICLE_TYPES = ['research', 'case_report', 'review', 'guideline', 'letter', 'editorial', 'news', 'correction',
  'retracted', 'other', 'unknown'] as const satisfies readonly ArticleType[];

/**
 * The kind a record's types make; `approximate`: only a rough one (OpenAlex's "article", a database's "Journal Articles",
 * which are also its news and its commentary); `preprint`: a preprint server's paper or a working paper (`other`).
 */
export interface ArticleKind {
  type: ArticleType;
  approximate?: boolean;
  preprint?: boolean;
}

type Kind = Exclude<ArticleType, 'unknown'>;
/** A source's names of its types (lower-cased) and the kind each is; `~` after the kind: only roughly that kind. */
type Table = Record<string, `${Kind}` | `${Kind}~`>;

/** PubMed's and Europe PMC's publication types, PMC's article types, Semantic Scholar's (the coordinator's list, 2026-12-12). */
const MEDICAL: Table = {
  'journal article': 'research', 'randomized controlled trial': 'research', 'clinical trial': 'research',
  'clinical trial, phase i': 'research', 'clinical trial, phase ii': 'research', 'clinical trial, phase iii': 'research',
  'clinical trial, phase iv': 'research', 'controlled clinical trial': 'research', 'pragmatic clinical trial': 'research',
  'adaptive clinical trial': 'research', 'equivalence trial': 'research', 'observational study': 'research',
  'comparative study': 'research', 'multicenter study': 'research', 'validation study': 'research',
  'evaluation study': 'research', 'twin study': 'research', 'clinical study': 'research', 'human challenge trial': 'research',
  'human challenge trials': 'research', 'clinical trial protocol': 'research', 'corrected and republished article': 'research',
  'randomized controlled trial, veterinary': 'research', 'clinical trial, veterinary': 'research',
  'observational study, veterinary': 'research', 'research-article': 'research', 'brief-report': 'research',
  'rapid-communication': 'research', journalarticle: 'research~', clinicaltrial: 'research', study: 'research',
  'case reports': 'case_report', 'case-report': 'case_report', casereport: 'case_report',
  review: 'review', 'systematic review': 'review', 'meta-analysis': 'review', 'network meta-analysis': 'review',
  'scoping review': 'review', 'evidence synthesis': 'review', 'review-article': 'review', 'systematic-review': 'review',
  metaanalysis: 'review',
  guideline: 'guideline', 'practice guideline': 'guideline', 'consensus statement': 'guideline',
  'consensus development conference': 'guideline', 'consensus development conference, nih': 'guideline',
  letter: 'letter', reply: 'letter', lettersandcomments: 'letter',
  editorial: 'editorial', comment: 'editorial', 'introductory journal article': 'editorial', 'book review': 'editorial',
  essay: 'editorial', 'article-commentary': 'editorial', 'book-review': 'editorial', introduction: 'editorial',
  'product-review': 'editorial', discussion: 'editorial',
  news: 'news', 'newspaper article': 'news', interview: 'news', biography: 'news', autobiography: 'news', portrait: 'news',
  'personal narrative': 'news', 'video-audio media': 'news', webcast: 'news', 'patient education handout': 'news',
  lecture: 'news', address: 'news', eulogy: 'news', 'historical article': 'news', obituary: 'news', announcement: 'news',
  oration: 'news', calendar: 'news',
  'published erratum': 'correction', 'retraction notice': 'correction', 'retraction of publication': 'correction',
  'expression of concern': 'correction', correction: 'correction', retraction: 'correction',
  'expression-of-concern': 'correction', addendum: 'correction',
  'retracted publication': 'retracted',
  'meeting abstract': 'other', congress: 'other', dataset: 'other', preprint: 'other', 'technical report': 'other',
  'clinical conference': 'other', bibliography: 'other', 'legal case': 'other', legislation: 'other', dictionary: 'other',
  directory: 'other', festschrift: 'other', 'classical article': 'other', 'meeting-report': 'other', abstract: 'other',
  // Semantic Scholar's Conference: a conference paper (as Crossref's proceedings-article).
  dissertation: 'other', conference: 'research~', book: 'other', booksection: 'other',
};

/** Crossref's types (and Unpaywall's genre, which are Crossref's): journal-article is a paper, a news item or an editorial alike. */
const CROSSREF: Table = {
  'proceedings-article': 'research~', 'posted-content': 'other', dataset: 'other', 'peer-review': 'other', component: 'other',
  report: 'other', 'report-series': 'other', 'report-component': 'other', standard: 'other', book: 'other',
  'book-chapter': 'other', 'book-part': 'other', 'book-section': 'other', 'book-series': 'other', 'book-set': 'other',
  'book-track': 'other', monograph: 'other', 'edited-book': 'other', 'reference-book': 'other', 'reference-entry': 'other',
  dissertation: 'other', grant: 'other', 'journal-issue': 'other', 'journal-volume': 'other', proceedings: 'other',
  'proceedings-series': 'other', database: 'other', other: 'other',
};

const DBLP: Table = {
  'journal articles': 'research~', 'conference and workshop papers': 'research~', 'informal and other publications': 'other',
  'informal publications': 'other', 'books and theses': 'other', 'parts in books or collections': 'other', editorship: 'other',
  'reference works': 'other', 'data and artifacts': 'other',
};

/** Each source's own names (those not listed are no kind at all); a source without a table is read as PubMed's. */
const TABLES: Record<string, Table> = {
  openalex: { article: 'research~', 'conference-paper': 'research~', review: 'review', letter: 'letter', editorial: 'editorial', erratum: 'correction',
    retraction: 'correction', preprint: 'other', paratext: 'other', 'book-chapter': 'other', book: 'other', dataset: 'other',
    dissertation: 'other', report: 'other', standard: 'other', 'peer-review': 'other', other: 'other',
    'supplementary-materials': 'other', libguides: 'other', grant: 'other', 'reference-entry': 'other' },
  crossref: CROSSREF, acm: CROSSREF, unpaywall: CROSSREF,
  // Scopus's subtypeDescription.
  scopus: { article: 'research', review: 'review', letter: 'letter', editorial: 'editorial', note: 'editorial',
    'short survey': 'review', erratum: 'correction', retracted: 'retracted', 'conference paper': 'research~',
    'conference review': 'other', book: 'other', 'book chapter': 'other', 'data paper': 'other', 'abstract report': 'other',
    report: 'other', 'business article': 'news', 'press release': 'news' },
  // Web of Science's document types (from its API documentation; no key to try it with).
  webofscience: { article: 'research', review: 'review', 'editorial material': 'editorial', letter: 'letter',
    correction: 'correction', 'correction, addition': 'correction', 'news item': 'news', 'meeting abstract': 'other',
    'proceedings paper': 'research~', 'book review': 'editorial', 'retracted publication': 'retracted', retraction: 'correction',
    'expression of concern': 'correction', 'biographical-item': 'news', 'item about an individual': 'news', 'data paper': 'other',
    'book chapter': 'other', book: 'other', reprint: 'research~', discussion: 'editorial', note: 'editorial',
    'software review': 'editorial', 'database review': 'editorial' },
  // HAL's docType_s.
  hal: { art: 'research~', comm: 'other', poster: 'other', these: 'other', hdr: 'other', mem: 'other', memlic: 'other',
    etabthese: 'other', couv: 'other', ouv: 'other', issue: 'other', proceedings: 'other', undefined: 'other', 'report*': 'other',
    other: 'other', blog: 'news', lecture: 'news', video: 'news', son: 'news', img: 'other', map: 'other', notice: 'other',
    trad: 'other', creport: 'editorial', note: 'editorial', synthese: 'other', software: 'other', patent: 'other',
    presconf: 'other', repact: 'other' },
  // ERIC's publication types ("Guides - …" and the like by their start).
  eric: { 'reports - research': 'research', 'journal articles': 'research~', 'reports - evaluative': 'research~',
    'information analyses': 'review', 'opinion papers': 'editorial', 'book/product reviews': 'editorial',
    'reports - descriptive': 'other', 'reports - general': 'other', 'speeches/meeting papers': 'other', 'tests/questionnaires': 'other',
    'numerical/quantitative data': 'other', 'eric publications': 'other', 'eric digests in full text': 'other', books: 'other',
    'legal/legislative/regulatory materials': 'other', 'historical materials': 'other', 'non-print media': 'other',
    translations: 'other', 'machine-readable data files': 'other', 'dissertations/theses*': 'other', 'guides*': 'other',
    'reference materials*': 'other', 'collected works*': 'other' },
  dblp: DBLP, usenix: DBLP,
  // OSTI.gov's product_type ("Conference" holds papers, slides and abstracts alike).
  osti: { 'journal article': 'research~', conference: 'other', 'technical report': 'other', 'program document': 'other',
    patent: 'other', dataset: 'other', software: 'other', book: 'other', 'thesis/dissertation': 'other', multimedia: 'other',
    miscellaneous: 'other', 'accomplishment report': 'other' },
  // EconBiz's type and its genres, German and English.
  econbiz: { article: 'research~', 'article in journal': 'research~', 'aufsatz in zeitschrift': 'research~',
    'conference paper': 'research~', book: 'other', 'working paper': 'other', arbeitspapier: 'other', 'graue literatur': 'other',
    'non-commercial literature': 'other', 'research report': 'other', 'book section': 'other', 'aufsatz im buch': 'other',
    hochschulschrift: 'other', thesis: 'other', rezension: 'editorial', 'book review': 'editorial' },
  // OpenAIRE's instance types ("Conference object" holds papers, posters and abstracts alike).
  openaire: { article: 'research~', review: 'review', letter: 'letter', editorial: 'editorial', 'conference object': 'other',
    preprint: 'other', 'doctoral thesis': 'other', 'master thesis': 'other', 'bachelor thesis': 'other', book: 'other',
    'part of book or chapter of book': 'other', report: 'other', research: 'other', 'project deliverable': 'other',
    'other literature type': 'other', 'data paper': 'other', 'software paper': 'other', patent: 'other', annotation: 'other',
    'external research report': 'other', 'internal report': 'other', 'contribution for newspaper or weekly magazine': 'news',
    lecture: 'news' },
  // IEEE Xplore's content_type (from its API documentation; no key to try it with).
  ieee: { journals: 'research~', conferences: 'research~', 'early access articles': 'research~', magazines: 'other',
    books: 'other', standards: 'other', courses: 'other' },
  // Springer Nature's genre and contentType (from its API documentation; no key to try it with).
  springer: { originalpaper: 'research', 'original paper': 'research', briefcommunication: 'research',
    shortcommunication: 'research', review: 'review', reviewpaper: 'review', 'review paper': 'review', reviewarticle: 'review',
    casereport: 'case_report', 'case report': 'case_report', letter: 'letter', lettertotheeditor: 'letter',
    editorial: 'editorial', editorialnotes: 'editorial', comment: 'editorial', commentary: 'editorial', bookreview: 'editorial',
    news: 'news', newsandviews: 'news', erratum: 'correction', correction: 'correction', retraction: 'correction',
    addendum: 'correction', conferencepaper: 'research~', chapter: 'other', book: 'other', protocol: 'other' },
  // CORE's documentType (its own classifier's).
  core: { 'research article': 'research~', 'journal article': 'research~', 'conference paper': 'research~', thesis: 'other',
    report: 'other', book: 'other', other: 'other', presentation: 'other', slides: 'other' },
};

/** Preprint servers and working-paper series: their papers are preprints whatever else they say. */
const PREPRINT_SOURCES = new Set(['arxiv', 'biorxiv', 'medrxiv', 'osf', 'socarxiv', 'psyarxiv', 'edarxiv', 'lawarxiv', 'ssrn',
  'nber', 'engrxiv', 'techrxiv', 'chemrxiv', 'preprintsorg', 'researchsquare', 'iacr']);

/** Names that mark a preprint or a working paper among a source's `other`. */
const PREPRINT_NAMES = new Set(['preprint', 'posted-content', 'undefined', 'informal and other publications', 'informal publications',
  'working paper', 'arbeitspapier']);

/**
 * Which kind wins when a record has several: retracted, an erratum or a retraction notice, news, an editorial or comment
 * (a comment that is also a letter is a letter: a reply to another paper), a letter, a guideline, a review, a case report,
 * another kind, then research. Names a table does not list (funding notes, "English Abstract") are no kind at all.
 */
const ORDER: Kind[] = ['retracted', 'correction', 'news', 'editorial', 'letter', 'guideline', 'review', 'case_report', 'other', 'research'];

function lookup(table: Table, name: string): Table[string] | undefined {
  if (Object.hasOwn(table, name)) return table[name];
  const prefix = Object.keys(table).find((key) => key.endsWith('*') && name.startsWith(key.slice(0, -1)));
  return prefix ? table[prefix] : undefined;
}

/** The winning kind of the names found in `table`, and whether it was only roughly that kind. */
function winner(found: Array<Table[string]>): { kind: Kind; rough: boolean } | undefined {
  const kinds = new Set(found.map(each => each.replace('~', '') as Kind));
  if (kinds.has('letter')) kinds.delete('editorial');
  const kind = ORDER.find(each => kinds.has(each));
  return kind ? { kind, rough: !found.includes(kind) } : undefined;
}

/** CNKI's 文献类型 (its `database`): 报纸 news, 学位论文 and 会议 apart (other), 期刊 unknown. */
function cnkiKind(names: string[]): ArticleKind {
  const text = names.join(' ');
  if (text.includes('报纸')) return { type: 'news' };
  if (/博士|硕士|学位|会议|年鉴|图书|成果|专利|标准/.test(text)) return { type: 'other' };
  return { type: 'unknown' };
}

/**
 * The kind `types` make, as `source` names them: each source's own table (`TABLES`), else PubMed's and Europe PMC's
 * (`MEDICAL`). A preprint server's paper is `other` (`preprint`). Unknown when the source gives no type, or none that
 * tells (Crossref's journal-article, CNKI's 期刊, PubMed Central, DOAJ, ScienceDirect, Google Scholar).
 */
export function articleKind(types: readonly string[] | undefined, source: string): ArticleKind {
  const names = (types || []).map(type => String(type || '').trim().toLowerCase()).filter(Boolean);
  if (PREPRINT_SOURCES.has(source)) return { type: 'other', preprint: true };
  if (source === 'cnki') return cnkiKind(names);
  const won = winner(names.map(name => lookup(TABLES[source] ?? MEDICAL, name)).filter((kind): kind is Table[string] => !!kind));
  if (!won) return { type: 'unknown' };
  const preprint = won.kind === 'other' && names.some(name => PREPRINT_NAMES.has(name));
  return { type: won.kind, ...(won.rough ? { approximate: true } : {}), ...(preprint ? { preprint: true } : {}) };
}

/** Each kind in a few words, for a paper's reason ("网站没有 PDF（新闻）"); the window's languages have them all. */
export const KIND_LABELS: Readonly<Record<Kind | 'video', string>> = {
  research: '研究论文', case_report: '病例报告', review: '综述', guideline: '指南', letter: '来信', editorial: '社论评论',
  news: '新闻', video: '视频', correction: '勘误', retracted: '已撤稿', other: '其他',
};

/** A publisher page's own types (JSON-LD @type, dc.type, citation_article_type, prism.section, og:type) and their kind. */
const PAGE: Table = {
  newsarticle: 'news', 'news article': 'news', 'research highlight': 'news', 'research highlights': 'news',
  'career q&a': 'news', 'career column': 'news', 'career feature': 'news', 'career news': 'news', 'news feature': 'news',
  'news explainer': 'news', 'news q&a': 'news', 'news round-up': 'news', 'nature briefing': 'news', outlook: 'news',
  podcast: 'news', audioobject: 'news', 'where i work': 'news', 'q&a': 'news', 'research briefing': 'news',
  'research briefings': 'news', 'news and views': 'editorial', 'news & views': 'editorial', 'world view': 'editorial',
  perspective: 'editorial', opinion: 'editorial', 'books & arts': 'editorial', 'books and arts': 'editorial',
  correspondence: 'letter', 'author correction': 'correction', 'publisher correction': 'correction',
  'editorial expression of concern': 'correction', scholarlyarticle: 'research~', 'scholarly article': 'research~',
  originalpaper: 'research', article: 'research~', 'research article': 'research', 'review article': 'review',
  'case report': 'case_report',
};

/** Page types that are a video: said 视频 (a kind of news). */
const VIDEO = /\b(videoobject|video(?:\.\w+)?)\b/;

/**
 * The kind a publisher's page names itself, from its own types ("Nature Video; VideoObject"): `label` its few words,
 * 视频 for a video; undefined when none tells.
 */
export function pageKind(raw: string | undefined): { type: Kind; label: string } | undefined {
  const names = String(raw || '').split(/[;|]/).map(name => name.replace(/\s+/g, ' ').trim().toLowerCase()).filter(Boolean);
  if (!names.length) return undefined;
  if (names.some(name => VIDEO.test(name))) return { type: 'news', label: KIND_LABELS.video };
  const won = winner(names.map(name => lookup(PAGE, name) ?? lookup(MEDICAL, name)).filter((kind): kind is Table[string] => !!kind));
  return won ? { type: won.kind, label: KIND_LABELS[won.kind] } : undefined;
}

/**
 * The kind a paper without a PDF is said with: its page's own types (`pageKind`), else the kind of paper the search
 * results gave it (a batch item's article_type); undefined when neither tells.
 */
export function noPdfKind(pageTypes?: string, given?: string): { label: string } | undefined {
  const page = pageKind(pageTypes);
  if (page) return page;
  return given && given !== 'unknown' && Object.hasOwn(KIND_LABELS, given) ? { label: KIND_LABELS[given as Kind] } : undefined;
}

/** A paper without a PDF, in a few words with its kind when known: "网站没有 PDF（新闻）"; the reason alone otherwise. */
export function withKind(reason: string, kind: { label: string } | undefined): string {
  return kind ? `${reason}（${kind.label}）` : reason;
}

/** The reason without the kind `withKind` put after it, for counting reasons together ("网站没有 PDF 42"). */
export function withoutKind(reason: string): string {
  const found = /^(.*)（([^（）]+)）$/.exec(reason);
  return found && (Object.values(KIND_LABELS) as string[]).includes(found[2]) ? found[1] : reason;
}
