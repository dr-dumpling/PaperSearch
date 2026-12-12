import axios from 'axios';
import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { PaperFactory, dateText, partialDate, type Paper } from '../../src/models/Paper.js';
import { calendarDate, inDateWindow, searchInfoOf, withSearchInfo } from '../../src/platforms/PaperSource.js';
import { CrossrefSearcher } from '../../src/platforms/CrossrefSearcher.js';
import { mergeVersions } from '../../src/platforms/CrossrefPrefixSearcher.js';
import { ScopusSearcher, scopusCoverDate } from '../../src/platforms/ScopusSearcher.js';
import { EuropePMCSearcher } from '../../src/platforms/EuropePMCSearcher.js';
import { ArxivSearcher } from '../../src/platforms/ArxivSearcher.js';
import { PMCSearcher } from '../../src/platforms/PMCSearcher.js';
import { SemanticScholarSearcher } from '../../src/platforms/SemanticScholarSearcher.js';
import { OSTISearcher } from '../../src/platforms/OSTISearcher.js';
import { HALSearcher } from '../../src/platforms/HALSearcher.js';
import { DOAJSearcher } from '../../src/platforms/DOAJSearcher.js';
import { OSFPreprintsSearcher } from '../../src/platforms/OSFPreprintsSearcher.js';
import { OpenAlexSearcher } from '../../src/platforms/OpenAlexSearcher.js';
import { OpenReviewSearcher } from '../../src/platforms/OpenReviewSearcher.js';
import { OpenAIRESearcher } from '../../src/platforms/OpenAIRESearcher.js';
import { UnpaywallSearcher } from '../../src/platforms/UnpaywallSearcher.js';
import { SciHubSearcher } from '../../src/platforms/SciHubSearcher.js';
import { ErrorHandler, ApiError } from '../../src/infrastructure/http/ErrorHandler.js';
import {
  dedupePapers, describeSourceSearch, mergeOwnRecords, searchMultipleSources, summarizeSourceSearch, windowSearchOptions
} from '../../src/capabilities/metadata-search/MultiSourceSearchService.js';

// The search audit of 2026-12-12 (all 41 sources, 0.9.4-mac54): each finding, fixed where the data comes from.
const paper = (id: string, date: Date | null, extra: Partial<Paper> = {}) => PaperFactory.create({
  paperId: id, title: `A paper about knee osteoarthritis number ${id}`, source: 'crossref', doi: `10.1000/${id}`, publishedDate: date, ...extra
});
const day = (text: string) => new Date(`${text}T00:00:00Z`);
const client = (data: unknown, headers: Record<string, string> = {}) => jest.fn(async (..._args: any[]) => ({ status: 200, data, headers }));

describe('dates as precise as the source gives them', () => {
  it('a year or a month alone stays one: written so, and never kept or left out by a window as its first day', () => {
    expect(dateText(partialDate(2025))).toBe('2025');
    expect(dateText(partialDate(2025, 3))).toBe('2025-03');
    expect(dateText(partialDate(2025, 3, 14))).toBe('2025-03-14T00:00:00.000Z');
    expect(dateText(calendarDate('2021'))).toBe('2021');
    expect(dateText(calendarDate('2021 Nov'))).toBe('2021-11');
    expect(PaperFactory.toDict(paper('y', partialDate(2024))).published_date).toBe('2024');

    const papers = [paper('year', partialDate(2025)), paper('march', partialDate(2025, 3)), paper('day', day('2025-04-02')),
      paper('old', partialDate(2024)), paper('none', null)];
    const kept = inDateWindow(papers, { dateFrom: '2025-03-01', dateTo: '2025-04-30' });
    expect(kept.map(p => p.paperId)).toEqual(['march', 'day']);
    expect(searchInfoOf(kept)).toEqual({ outsideWindow: 1, undated: 1, imprecise: 1 });
    expect(inDateWindow([paper('year', partialDate(2025))], { dateFrom: '2025-01-01', dateTo: '2025-12-31' })).toHaveLength(1);
  });

  it('Crossref date-parts with a year alone are that year (SSRN), not its 1st of January', () => {
    const parsed = (new CrossrefSearcher() as any).parsePaper({ DOI: '10.2139/ssrn.1', title: ['T'], issued: { 'date-parts': [[2007]] } });
    expect(dateText(parsed.publishedDate)).toBe('2007');
  });

  it('a first-publication date still to come is no date; titles are plain text for every source', () => {
    const later = PaperFactory.create({ paperId: 'x', title: '&quot;Knee&quot; <i>osteoarthritis</i> in [<sup>18</sup>F]NaF&#160;PET', source: 'europepmc',
      publishedDate: day('2099-01-01'), year: 2099 });
    expect(later.publishedDate).toBeNull();
    expect(later.year).toBe(2099);
    expect(later.title).toBe('"Knee" osteoarthritis in [18F]NaF PET');
  });

  it('arXiv and OpenReview give the day, not its time', async () => {
    const parsed = (new ArxivSearcher() as any).parseArxivEntry({ id: ['http://arxiv.org/abs/2409.16788v1'], title: ['T'], summary: ['S'],
      author: [{ name: ['A B'] }], published: ['2024-09-25T17:59:59Z'], updated: ['2024-09-26T08:00:00Z'], link: [], category: [] });
    expect(PaperFactory.toDict(parsed).published_date).toBe('2024-09-25T00:00:00.000Z');
    const note = (new OpenReviewSearcher() as any).parseNote({ id: 'n', content: { title: { value: 'T' } }, pdate: Date.UTC(2025, 2, 14, 17, 30) });
    expect(PaperFactory.toDict(note).published_date).toBe('2025-03-14T00:00:00.000Z');
  });
});

describe('Scopus', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('searches an author by AUTH, a window by its years, and dates by the cover at its precision', async () => {
    const searcher = new ScopusSearcher('key');
    const get = client({ 'search-results': { entry: [
      { eid: 'e1', 'dc:title': 'T1', 'prism:coverDate': '2027-12-01', 'prism:coverDisplayDate': 'December 2027' },
      { eid: 'e2', 'dc:title': 'T2', 'prism:coverDate': '2025-03-01', 'prism:coverDisplayDate': 'March 2025' }
    ] } });
    (searcher as any).client = { get };
    (searcher as any).rateLimiter = { waitForPermission: async () => undefined };
    const papers = await searcher.search('knee', { author: 'Hunter', dateFrom: '2025-03-01', dateTo: '2025-04-30' });
    const query = (get.mock.calls[0][1] as any).params.query;
    expect(query).toContain('AUTH(Hunter)');
    expect(query).not.toContain('AUTHOR(');
    expect(query).toContain('PUBYEAR = 2025');
    expect(papers[0].publishedDate).toBeNull();
    expect(papers[0].year).toBe(2027);
    expect(dateText(papers[1].publishedDate)).toBe('2025-03');
    expect(dateText(scopusCoverDate('2025-03-14', '14 March 2025'))).toBe('2025-03-14T00:00:00.000Z');
    expect(dateText(scopusCoverDate('2025-01-01', '2025'))).toBe('2025');
  });
});

describe('a date window searched at the source', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });
  const window = { dateFrom: '2025-03-01', dateTo: '2025-04-30' };

  it('arXiv by submission days (its API and its site); PMC by publication or online date', async () => {
    expect((new ArxivSearcher() as any).buildSearchQuery('knee', window)).toContain('submittedDate:[202503010000 TO 202504302359]');
    const site = new ArxivSearcher();
    const web = jest.spyOn(axios, 'get').mockResolvedValue({ status: 200, data: '<html></html>' } as any);
    await (site as any).searchViaWebFallback('llm', { ...window, author: 'Bengio' }, 8);
    expect(web.mock.calls[0][0]).toBe('https://arxiv.org/search/advanced');
    expect((web.mock.calls[0][1] as any).params).toEqual(expect.objectContaining({ 'terms-1-term': 'Bengio', 'terms-1-field': 'author',
      'date-from_date': '2025-03-01', 'date-to_date': '2025-04-30', 'date-date_type': 'submitted_date_first' }));
    web.mockRestore();

    const pmc = new PMCSearcher();
    const get = jest.fn(async (path: string, _config?: unknown) => path.includes('esearch')
      ? { data: { esearchresult: { idlist: ['1', '2'], count: '2' } } }
      : { data: { result: {
        1: { uid: '1', title: 'Older', pubdate: '2025 Apr', epubdate: '2025 Mar 2', articleids: [] },
        2: { uid: '2', title: 'Newer', pubdate: '2025 Apr 20', articleids: [] } } } });
    (pmc as any).client = { get };
    const papers = await pmc.search('knee', { ...window, sortBy: 'date' });
    expect((get.mock.calls[0][1] as any).params.term).toBe('(knee[tiab]) AND (2025/03/01:2025/04/30[pdat] OR 2025/03/01:2025/04/30[epdat])');
    // Newest first by the date shown (first online), not PMC's issue order.
    expect(papers.map(p => p.title)).toEqual(['Newer', 'Older']);
  });

  it('Semantic Scholar by publicationDateOrYear, and the newest or most cited of its top papers by relevance', async () => {
    const get = jest.spyOn(axios, 'get').mockResolvedValue({ status: 200, data: { data: [
      { paperId: 'a', title: 'A', citationCount: 3, publicationDate: '2025-03-02' },
      { paperId: 'b', title: 'B', citationCount: 40, publicationDate: '2025-04-02' }
    ] } } as any);
    const searcher = new SemanticScholarSearcher();
    (searcher as any).rateLimiter = { waitForPermission: async () => undefined };
    const papers = await searcher.search('llm', { ...window, sortBy: 'citations', maxResults: 1, forceRefresh: true } as any);
    const params = (get.mock.calls[0][1] as any).params;
    expect(params.publicationDateOrYear).toBe('2025-03-01:2025-04-30');
    expect(params.limit).toBe(40);
    expect(papers.map(p => p.paperId)).toEqual(['b']);
    expect(searchInfoOf(papers)).toEqual({ pool: 2 });
  });

  it('OSTI, HAL, DOAJ and OSF by their own date filters', async () => {
    const osti = new OSTISearcher();
    const ostiGet = client([]);
    (osti as any).client = { get: ostiGet };
    await osti.search('battery', window);
    expect((ostiGet.mock.calls[0][1] as any).params).toEqual(expect.objectContaining({
      publication_date_start: '03/01/2025', publication_date_end: '04/30/2025' }));

    const hal = new HALSearcher();
    const halGet = client({ response: { numFound: 0, docs: [] } });
    (hal as any).client = { get: halGet };
    await hal.search('climate', window);
    expect((halGet.mock.calls[0][1] as any).params.fq).toBe('producedDate_tdate:[2025-03-01T00:00:00Z TO 2025-04-30T23:59:59Z]');

    const doaj = new DOAJSearcher();
    const doajGet = client({ total: 0, results: [] });
    (doaj as any).client = { get: doajGet };
    await doaj.search('microplastics', window);
    expect(decodeURIComponent(String(doajGet.mock.calls[0][0]))).toContain('index.date:[2025-03-01 TO 2025-04-30]');
    // A month's name is that month, not "no month".
    const named = (doaj as any).parseArticle('id', { title: 'T', year: '2025', month: 'March' });
    expect(dateText(named.publishedDate)).toBe('2025-03');

    expect(OSFPreprintsSearcher.createdIn(window, '2026-12-12')).toEqual(['2025-03', '2025-04']);
  });

  it('a source that searches by year only is searched in the window\'s years, and each line says how the window was applied', () => {
    expect(windowSearchOptions('eric', window)).toEqual({ ...window, year: '2025' });
    // CORE cannot search by its publication date (Azure answers 400 to every form of it): by year.
    expect(windowSearchOptions('core', window)).toEqual({ ...window, year: '2025' });
    expect(windowSearchOptions('pubmed', window)).toEqual(window);
    const papers = withSearchInfo([], { outsideWindow: 2, undated: 0 });
    expect(summarizeSourceSearch('eric', describeSourceSearch('eric', papers, window)))
      .toBe('ERIC: took the top 2 by relevance; kept 0 first published 2025-03-01 to 2025-04-30, left out 2 outside it and 0 without a date; '
        + 'it searches by year, not by day, so the days were checked on these only');
    expect(summarizeSourceSearch('openreview', describeSourceSearch('openreview', papers, window)))
      .toContain('; it cannot search by date, so the window was checked on these only');
    expect(summarizeSourceSearch('pubmed', describeSourceSearch('pubmed', papers, window))).not.toContain('search by');
  });
});

describe('orders and limits said as applied or not', () => {
  it('a sort a source cannot give is said, and the oldest first is called so', () => {
    const papers = withSearchInfo([paper('a', day('2025-01-01'))], { pool: 40 });
    expect(summarizeSourceSearch('pubmed', describeSourceSearch('pubmed', papers, { sortBy: 'citations', maxResults: 1 })))
      .toBe('PubMed: took the top 1 by relevance; sorting by citations not applied');
    expect(summarizeSourceSearch('crossref', describeSourceSearch('crossref', papers, { sortBy: 'date', sortOrder: 'asc', maxResults: 1 })))
      .toBe('Crossref: took the oldest 1 of its top 40 by relevance');
    expect(summarizeSourceSearch('openalex', describeSourceSearch('openalex', papers, { sortBy: 'date', sortOrder: 'asc', maxResults: 1 })))
      .toContain('; oldest first not applied');
  });

  it('OpenReview says how many it listed when the author was not among them', async () => {
    const searcher = new OpenReviewSearcher();
    (searcher as any).client = { get: client({ notes: [{ id: 'n', content: { title: { value: 'T' }, authors: { value: ['Ada Lovelace'] } } }] }) };
    const papers = await searcher.search('llm', { author: 'Bengio' });
    expect(summarizeSourceSearch('openreview', describeSourceSearch('openreview', papers, { author: 'Bengio' }), 'Bengio'))
      .toBe('OpenReview: only 0 of the first 1 records it listed are by the author asked for');
  });
});

describe('one paper for its records and versions', () => {
  it('a preprint\'s versions are one paper: the latest, first published when the first was posted', () => {
    const v1 = paper('v1', day('2024-01-05'), { doi: '10.36227/techrxiv.123.v1' });
    const v2 = paper('v2', day('2024-03-01'), { doi: '10.36227/techrxiv.123.v2' });
    const other = paper('o', day('2024-02-01'), { doi: '10.21203/rs.3.rs-99/v1' });
    const { papers, merged } = mergeVersions([v1, other, v2]);
    expect(merged).toBe(1);
    expect(papers.map(p => p.doi)).toEqual(['10.36227/techrxiv.123.v2', '10.21203/rs.3.rs-99/v1']);
    expect(papers[0].publishedDate?.toISOString().slice(0, 10)).toBe('2024-01-05');
    expect(papers[0].extra?.versions).toEqual(['10.36227/techrxiv.123.v1', '10.36227/techrxiv.123.v2']);
  });

  it('a source listing a paper twice gives it once and says so; a preprint and its published version are one', () => {
    const twice = withSearchInfo([paper('a', null), paper('a', null), paper('b', null)], { hits: 3 });
    const once = mergeOwnRecords(twice);
    expect(once).toHaveLength(2);
    expect(summarizeSourceSearch('econbiz', describeSourceSearch('econbiz', once, { maxResults: 3 })))
      .toBe('EconBiz: 3 matches; took all 3; merged 1 more record of the same paper');
    const chapter = paper('c', day('2025-01-01'), { doi: '10.1007/978-981-97-8367-0_27', authors: ['Wei Zhang'], title: 'Evaluating large language models on reasoning' });
    const arxiv = paper('x', day('2024-09-25'), { doi: '10.48550/arXiv.2409.16788', authors: ['W. Zhang'], title: 'Evaluating Large Language Models on Reasoning' });
    const merged = dedupePapers([arxiv, chapter]);
    expect(merged).toHaveLength(1);
    expect(merged[0].doi).toBe('10.1007/978-981-97-8367-0_27');
  });

  it('several sources sorted by date are one list, the newest first', async () => {
    const searchers = {
      pubmed: { search: async () => [paper('old', day('2024-01-01'))] },
      crossref: { search: async () => [paper('new', day('2025-06-01'))] }
    } as any;
    const result = await searchMultipleSources(searchers, 'knee', 'pubmed,crossref', { sortBy: 'date', maxResults: 1 });
    expect(result.papers.map((p: any) => p.paper_id)).toEqual(['new', 'old']);
  });
});

describe('metadata and errors', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('OpenAlex gives the journal, volume, issue and pages', () => {
    const parsed = (new OpenAlexSearcher() as any).parseWork({ id: 'https://openalex.org/W1', title: 'T', publication_date: '2024-12-31',
      primary_location: { source: { display_name: 'Environmental Research' } }, biblio: { volume: '7', issue: '4', first_page: '614', last_page: '625' } });
    expect(parsed).toMatchObject({ journal: 'Environmental Research', volume: '7', issue: '4', pages: '614-625' });
  });

  it('a source searched through another fails under its own name', () => {
    const europepmc = new ApiError({ message: 'europepmc search failed: Service Unavailable', status: 503, platform: 'europepmc', operation: 'search' });
    expect(() => new ErrorHandler('biorxiv').handleHttpError(europepmc, 'search'))
      .toThrow('biorxiv search failed: Service Unavailable (through europepmc)');
  });

  it('Unpaywall says it looks up DOIs only; OpenAIRE asks its publications search; Sci-Hub reads the PDF from its citation tag', async () => {
    await expect(new UnpaywallSearcher('someone@example.org').search('microplastics toxicity')).rejects.toThrow('has no search by words');

    const openaire = new OpenAIRESearcher();
    const get = jest.fn(async (..._args: any[]) => ({ status: 200, data: '<response><results></results></response>' }));
    (openaire as any).client = { get };
    await openaire.search('microplastics', { maxResults: 2 });
    expect(get.mock.calls[0][0]).toBe('/search/publications');
    // Its publications search answers 500 to a date parameter: the years are checked on more of its list.
    await openaire.search('microplastics', { maxResults: 2, year: '2023' });
    expect((get.mock.calls[1][1] as any).params).toEqual({ keywords: 'microplastics', page: 1, size: 40 });

    const scihub = new SciHubSearcher();
    (scihub as any).getCurrentMirror = async () => 'https://sci-hub.example';
    (scihub as any).axiosInstance = { get: async () => ({ status: 200, data: '<html><head><title>Sci-Hub. T / Nature, 2013</title>'
      + '<meta name="citation_title" content="Nanometre-scale thermometry in a living cell">'
      + '<meta name="citation_pdf_url" content="/storage/x/kucsko2013.pdf"></head>'
      + '<body><object type = "application/pdf" data = "/storage/x/kucsko2013.pdf#navpanes=0"></object></body></html>' }) };
    const found = await scihub.search('10.1038/nature12373');
    expect(found[0]).toMatchObject({ title: 'Nanometre-scale thermometry in a living cell', pdfUrl: 'https://sci-hub.example/storage/x/kucsko2013.pdf' });
  });
});

// The recheck of mac55 (2026-12-12): four left over.
describe('the recheck of the installed build', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('a title whose tags come escaped (&lt;sub&gt;) is plain text too; a lone "<" stays', () => {
    const parsed = (new EuropePMCSearcher() as any).parseItem({ id: '39740037', source: 'MED',
      title: 'T&lt;sub&gt;2&lt;/sub&gt; Clusters Are More Sensitive Than Mean T&lt;sub&gt;2&lt;/sub&gt; Change' });
    expect(parsed.title).toBe('T2 Clusters Are More Sensitive Than Mean T2 Change');
    expect(PaperFactory.create({ paperId: 'x', title: 'Mortality at p < 0.05 and age > 65', source: 'pubmed' }).title)
      .toBe('Mortality at p < 0.05 and age > 65');
  });

  const ssrn = (doi: string, extra: Partial<Paper> = {}) => PaperFactory.create({ paperId: doi, doi, source: 'ssrn',
    title: 'Wage Flexibility Under Sectoral Bargaining', authors: ['David E. Card', 'Ana Rute Cardoso'], year: 2021,
    publishedDate: partialDate(2021), ...extra });

  it('one paper posted twice under two DOIs is one: the same long title, year and first author', () => {
    const once = mergeOwnRecords([ssrn('10.2139/ssrn.3828330'), ssrn('10.2139/ssrn.3829393')]);
    expect(once).toHaveLength(1);
    expect(once[0].extra?.merged).toEqual(['10.2139/ssrn.3829393']);
    expect(searchInfoOf(once)).toEqual({ merged: 1 });
  });

  it('a working paper and its report are one, the report filled in from the working paper', () => {
    const title = 'Minimum Wages, Minimum Labour Costs and the Tax Treatment of Low-Wage Employment';
    const working = PaperFactory.create({ paperId: '10.2139/ssrn.958721', doi: '10.2139/ssrn.958721', source: 'ssrn', title,
      authors: ['Herwig Immervoll'], year: 2007, publishedDate: partialDate(2007) });
    const report = PaperFactory.create({ paperId: '10.1787/337686556262', doi: '10.1787/337686556262', source: 'crossref', title,
      authors: [], year: 2007, publishedDate: partialDate(2007) });
    // The working paper met twice (from SSRN and from Crossref): listed once.
    const merged = dedupePapers([working, report, { ...working }]);
    expect(merged).toHaveLength(1);
    expect(merged[0]).toMatchObject({ doi: '10.1787/337686556262', authors: ['Herwig Immervoll'] });
    expect(merged[0].extra?.merged).toEqual(['10.2139/ssrn.958721']);
  });

  it('keeps apart a short generic title, other years, and other first authors', () => {
    const pubmed = (id: string, year: number, journal: string) => PaperFactory.create({ paperId: id, source: 'pubmed',
      title: 'Knee Osteoarthritis.', authors: ['Smith J'], year, journal, publishedDate: partialDate(year) });
    expect(dedupePapers([pubmed('39250809', 2024, 'Ann Intern Med'), pubmed('34511383', 2021, 'Lancet')])).toHaveLength(2);
    const openalex = (id: string, year: number, author: string) => PaperFactory.create({ paperId: id, source: 'openalex',
      title: 'Large Language Model Evaluation', authors: [author], year, publishedDate: partialDate(year) });
    expect(dedupePapers([openalex('W7143759745', 2025, 'Joel Corredor Casares'), openalex('W7112464512', 2024, '坂井 優介')])).toHaveLength(2);
    expect(dedupePapers([ssrn('10.2139/ssrn.1'), ssrn('10.2139/ssrn.2', { authors: ['Alan Manning'] })])).toHaveLength(2);
  });

  it('Sci-Hub tries the next mirror past a bot check, and says the mirrors failed rather than "not found"', async () => {
    const page = '<html><head><meta name="citation_title" content="Nanometre-scale thermometry in a living cell">'
      + '<meta name="citation_pdf_url" content="/storage/x/kucsko2013.pdf"></head></html>';
    const robot = '<html><head><title>Sci-Hub: are you are robot?</title></head><body>captcha</body></html>';
    const scihub = (answers: Record<string, { status: number; data: string }>) => {
      const searcher = new SciHubSearcher();
      (searcher as any).lastHealthCheck = new Date();
      (searcher as any).mirrorSites = Object.keys(answers).map(url => ({ url, isWorking: true, failureCount: 0 }));
      (searcher as any).axiosInstance = { get: async (url: string) => answers[Object.keys(answers).find(m => url.startsWith(m))!] };
      return searcher;
    };
    const found = await scihub({ 'https://a.example': { status: 200, data: robot }, 'https://b.example': { status: 403, data: 'Just a moment...' },
      'https://c.example': { status: 200, data: robot }, 'https://d.example': { status: 200, data: page } }).search('10.1038/nature12373');
    expect(found[0]).toMatchObject({ pdfUrl: 'https://d.example/storage/x/kucsko2013.pdf' });
    await expect(scihub({ 'https://a.example': { status: 200, data: robot }, 'https://b.example': { status: 403, data: 'Just a moment...' } })
      .search('10.1038/nature12373')).rejects.toThrow('no Sci-Hub mirror answered (a.example: bot check; b.example: HTTP 403)');
    const missing = '<html><head><title>Sci-Hub: article not found</title></head></html>';
    expect(await scihub({ 'https://a.example': { status: 200, data: robot }, 'https://b.example': { status: 200, data: missing } })
      .search('10.1234/none')).toEqual([]);
  });
});
