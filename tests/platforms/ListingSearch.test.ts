import axios from 'axios';
import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { PaperFactory } from '../../src/models/Paper.js';
import { calendarDate, searchInfoOf, withSearchInfo } from '../../src/platforms/PaperSource.js';
import { PubMedSearcher } from '../../src/platforms/PubMedSearcher.js';
import { PMCSearcher } from '../../src/platforms/PMCSearcher.js';
import { EuropePMCSearcher } from '../../src/platforms/EuropePMCSearcher.js';
import { CrossrefSearcher } from '../../src/platforms/CrossrefSearcher.js';
import { OpenAlexSearcher } from '../../src/platforms/OpenAlexSearcher.js';
import { parseToolArgs } from '../../src/core/schemas.js';
import { handleSearchPapers } from '../../src/capabilities/metadata-search/handler.js';
import { describeSourceSearch, searchMultipleSources, summarizeSourceSearch } from '../../src/capabilities/metadata-search/MultiSourceSearchService.js';

// A journal's last 30 days (2026-12-12, Arthritis & Rheumatology): the newest by when they first came out, a journal's
// papers without made-up words, and how many there are beyond those taken.
const esearch = (ids: string[], count = ids.length) => '<?xml version="1.0" ?><eSearchResult><Count>' + count + '</Count><RetMax>'
  + ids.length + '</RetMax><RetStart>0</RetStart><IdList>' + ids.map(id => `<Id>${id}</Id>`).join('') + '</IdList></eSearchResult>';
const summary = (uid: string, epubdate: string, pubdate: string) => ({ uid, title: `Paper ${uid}`, epubdate, pubdate, articleids: [] });

describe('the newest by when they first came out', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('PubMed reads the dates of up to 1,000 matches and takes the newest, not the first N it added', async () => {
    // PubMed's own order (when it added them) has 1 first; 2 and 3 came out online later.
    const dates: Record<string, any> = {
      1: summary('1', '2026 Jan 2', '2026 Mar'), 2: summary('2', '2026 Dec 7', '2027 Jan'), 3: summary('3', '2026 Nov 30', '2027 Jan')
    };
    const get = jest.spyOn(axios, 'get').mockImplementation(async (url: string, config?: any) => {
      if (url.includes('esearch')) return { status: 200, data: esearch(['1', '2', '3']) } as any;
      if (url.includes('esummary')) return { status: 200, data: { result: Object.fromEntries(String(config.params.id).split(',').map(id => [id, dates[id]])) } } as any;
      return { status: 200, data: '<?xml version="1.0"?><PubmedArticleSet></PubmedArticleSet>' } as any;
    });
    const searcher = new PubMedSearcher();
    (searcher as any).rateLimiter = { waitForPermission: async () => undefined };
    const papers = await searcher.search('', { journal: 'Arthritis Rheumatol', sortBy: 'date', maxResults: 2 });
    const asked = get.mock.calls.find(call => String(call[0]).includes('esearch'))![1] as any;
    expect(asked.params.retmax).toBe('1000');
    expect(asked.params.term).toBe('"Arthritis Rheumatol"[Journal]');
    expect(papers.map(paper => paper.paperId)).toEqual(['2', '3']);
    expect(summarizeSourceSearch('pubmed', describeSourceSearch('pubmed', papers, { sortBy: 'date', maxResults: 2 })))
      .toBe('PubMed: 3 matches; took the newest 2; 1 more match; raise --max-results (up to 100) or narrow --from/--to');
  });

  it('past 1,000 matches the line says which ones the newest were chosen from', () => {
    const papers = withSearchInfo([PaperFactory.create({ paperId: '1', title: 'A paper', source: 'pubmed', publishedDate: calendarDate('2026-12-01') })],
      { hits: 5000, pool: 1000, poolBy: 'added to it most recently' });
    expect(summarizeSourceSearch('pubmed', describeSourceSearch('pubmed', papers, { sortBy: 'date', maxResults: 1 })))
      .toContain('PubMed: 5000 matches; took the newest 1 of the 1000 added to it most recently');
  });

  it('PubMed Central takes the newest of its matches by first appearance too', async () => {
    const searcher = new PMCSearcher();
    const get = jest.fn(async (path: string, config?: any) => path.includes('esearch')
      ? { data: { esearchresult: { idlist: ['1', '2'], count: '2' } } }
      : { data: { result: { 1: { uid: '1', title: 'Old', pubdate: '2026 Dec', epubdate: '2026 Jan 2', articleids: [] },
        2: { uid: '2', title: 'New', pubdate: '2026 Dec', epubdate: '2026 Nov 30', articleids: [] } } } });
    (searcher as any).client = { get };
    const papers = await searcher.search('', { journal: 'Arthritis Rheumatol', sortBy: 'date', maxResults: 1 });
    expect((get.mock.calls[0][1] as any).params).toMatchObject({ retmax: 1000, term: '"Arthritis Rheumatol"[journal]' });
    expect(papers.map(paper => paper.title)).toEqual(['New']);
  });

  it('a journal or an author keeps the words as written for the newest: in the title or abstract they left out its papers', () => {
    const pubmed = new PubMedSearcher() as any;
    expect(pubmed.buildSearchQuery('Arthritis', { sortBy: 'date', journal: 'Arthritis Rheumatol' })).toBe('Arthritis AND "Arthritis Rheumatol"[Journal]');
    expect(pubmed.buildSearchQuery('Arthritis', { sortBy: 'date' })).toBe('Arthritis[tiab]');
  });
});

describe('a journal or an author without search words', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('every search tool takes no words with a journal or an author; with neither, words are needed', () => {
    expect(parseToolArgs('search_papers', { query: '', journal: 'Arthritis Rheumatol' })).toMatchObject({ query: '', journal: 'Arthritis Rheumatol' });
    expect(parseToolArgs('search_pubmed', { author: 'Hunter DJ' })).toMatchObject({ query: '', author: 'Hunter DJ' });
    expect(parseToolArgs('search_europepmc', { journal: 'Arthritis Rheumatol' })).toMatchObject({ query: '' });
    expect(() => parseToolArgs('search_papers', { query: '' })).toThrow('give search words, or a journal or an author to list the papers of');
    expect(() => parseToolArgs('search_semantic_scholar', { query: '' })).toThrow();
  });

  it('PubMed, Europe PMC, Crossref and OpenAlex search the journal alone', async () => {
    expect((new PubMedSearcher() as any).buildSearchQuery('', { journal: 'Arthritis Rheumatol', dateFrom: '2026-11-12' }))
      .toBe('"Arthritis Rheumatol"[Journal] AND (2026/11/12:3000/12/31[edat] OR 2026/11/12:3000/12/31[epdat])');

    const europe = new EuropePMCSearcher();
    const europeGet = jest.fn(async (..._args: any[]) => ({ data: { hitCount: 0, resultList: { result: [] } } }));
    (europe as any).client = { get: europeGet };
    await europe.search('', { journal: 'Arthritis Rheumatol', dateFrom: '2026-11-12', dateTo: '2026-12-12' });
    expect((europeGet.mock.calls[0][1] as any).params.query).toBe('FIRST_PDATE:[2026-11-12 TO 2026-12-12] AND JOURNAL:"Arthritis Rheumatol"');

    const crossref = new CrossrefSearcher();
    const item = (doi: string, journal: string) => ({ DOI: doi, title: [`Paper ${doi}`], 'container-title': [journal], type: 'journal-article',
      published: { 'date-parts': [[2026, 11, 20]] } });
    const crossrefGet = jest.fn(async (..._args: any[]) => ({ status: 200, data: { status: 'ok', message: { 'total-results': 2,
      items: [item('10.1002/art.1', 'Arthritis &amp; Rheumatology'), item('10.1/x', 'Arthritis und Rheuma')] } } }));
    (crossref as any).client = { get: crossrefGet };
    const found = await crossref.search('', { journal: 'Arthritis Rheumatol', maxResults: 5, forceRefresh: true } as any);
    const params = (crossrefGet.mock.calls[0][1] as any).params;
    expect(params.query).toBeUndefined();
    expect(params['query.container-title']).toBe('Arthritis Rheumatol');
    expect(found.map(paper => paper.doi)).toEqual(['10.1002/art.1']);

    const openalex = new OpenAlexSearcher();
    jest.spyOn(axios, 'get').mockResolvedValue({ data: { results: [{ id: 'https://openalex.org/S4210186158', display_name: 'Arthritis & Rheumatology' }] } } as any);
    const openalexGet = jest.fn(async (..._args: any[]) => ({ data: { meta: { count: 0 }, results: [] } }));
    (openalex as any).client = { get: openalexGet };
    await openalex.search('', { journal: 'Arthritis Rheumatol', dateFrom: '2026-11-12' });
    const openalexParams = (openalexGet.mock.calls[0][1] as any).params;
    expect(openalexParams.search).toBeUndefined();
    expect(openalexParams.filter).toBe('primary_location.source.id:S4210186158,from_publication_date:2026-11-12');
  });

  it('a source that needs words is not asked, and its line says so; a listing takes 100 unless told', async () => {
    const asked: Record<string, any> = {};
    const searchers = {
      pubmed: { search: async (_query: string, options: any) => { asked.pubmed = options; return withSearchInfo([], { hits: 0 }); } },
      semantic: { search: async () => { throw new Error('should not be asked'); } }
    } as any;
    const result = await handleSearchPapers({ query: '', journal: 'Arthritis Rheumatol', sources: 'pubmed,semantic' }, searchers);
    expect(asked.pubmed.maxResults).toBe(100);
    expect(result.content[0].text).toContain('Semantic Scholar: not searched (it needs search words)');

    const one = await handleSearchPapers({ query: '', journal: 'Arthritis Rheumatol', platform: 'semantic' }, searchers);
    expect(one.content[0].text.split('\n')[0]).toBe('Found 0 papers. Semantic Scholar: not searched (it needs search words).');
    await handleSearchPapers({ query: '', journal: 'Arthritis Rheumatol', platform: 'pubmed', maxResults: 7 }, searchers);
    expect(asked.pubmed.maxResults).toBe(7);
    await handleSearchPapers({ query: 'knee', platform: 'pubmed' }, searchers);
    expect(asked.pubmed.maxResults).toBe(10);
  });

  it('several sources with no words: each line says what was done', async () => {
    const searchers = { crossref: { search: async () => [] }, doaj: { search: async () => { throw new Error('not asked'); } } } as any;
    const result = await searchMultipleSources(searchers, '', 'crossref,doaj', { journal: 'Arthritis Rheumatol', maxResults: 100 }, 1000, {});
    expect(result.source_details.doaj).toMatchObject({ not_searched: 'it needs search words', returned: 0 });
    expect(searchInfoOf([])).toBeUndefined();
  });
});
