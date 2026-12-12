import axios from 'axios';
import { spawnSync } from 'node:child_process';
import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { PaperFactory } from '../../src/models/Paper.js';
import { calendarDate, orderPool, relevancePool, searchInfoOf, withSearchInfo } from '../../src/platforms/PaperSource.js';
import { OpenAlexSearcher } from '../../src/platforms/OpenAlexSearcher.js';
import { EuropePMCSearcher } from '../../src/platforms/EuropePMCSearcher.js';
import { BioRxivSearcher } from '../../src/platforms/BioRxivSearcher.js';
import { CrossrefSearcher } from '../../src/platforms/CrossrefSearcher.js';
import { DBLPSearcher } from '../../src/platforms/DBLPSearcher.js';
import { PMCSearcher } from '../../src/platforms/PMCSearcher.js';
import { PLATFORM_METADATA } from '../../src/registry/platformMetadata.js';
import { PLATFORM_FACTORIES } from '../../src/registry/platformFactories.js';
import { searchMultipleSources } from '../../src/capabilities/metadata-search/MultiSourceSearchService.js';

/**
 * Search problems found in the 0.9.2 release test (Mac, 2026-12-08): an author limit dropped
 * without a word, dates a day early or on the 1st of January, Crossref giving fewer papers than
 * asked for, and the newest or the most cited drifting off the topic.
 */

const paper = (id: string, extra: Record<string, unknown> = {}) =>
  PaperFactory.create({ paperId: id, title: `paper ${id}`, doi: `10.1000/${id}`, source: 'test', ...extra });

describe('limits: applied where the source takes them, said where it does not', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('OpenAlex sends the author as a filter on the names the papers give', async () => {
    const searcher = new OpenAlexSearcher();
    const get = jest.fn(async (..._args: any[]) => ({ data: { meta: { count: 61 }, results: [] } }));
    (searcher as any).client = { get };

    await searcher.search('knee osteoarthritis', { author: 'Hunter, David', year: '2021', maxResults: 5 });

    // A comma would start another filter: "Hunter, David" is sent as "Hunter David".
    expect((get.mock.calls[0][1] as any).params.filter)
      .toBe('raw_author_name.search:Hunter David,from_publication_date:2021-01-01,to_publication_date:2021-12-31');
    expect(searcher.getCapabilities().supportedOptions).toContain('author');
  });

  it('Europe PMC puts the author in the query; bioRxiv and medRxiv pass it on', async () => {
    expect(EuropePMCSearcher.authorClause('Hunter')).toBe('AUTH:"Hunter"');
    expect(EuropePMCSearcher.authorClause('Hunter, David J')).toBe('AUTH:"David J Hunter"');
    expect(EuropePMCSearcher.authorClause('  ')).toBeUndefined();

    const get = jest.fn(async (..._args: any[]) => ({ data: { hitCount: 33, resultList: { result: [] } } }));
    jest.spyOn(axios, 'create').mockReturnValue({ get } as any);

    await new EuropePMCSearcher().search('knee osteoarthritis', { author: 'Hunter', year: '2021' });
    await new BioRxivSearcher('medrxiv').search('long covid', { author: 'Hunter' });

    expect((get.mock.calls[0][1] as any).params.query).toBe('(knee osteoarthritis) AND FIRST_PDATE:[2021-01-01 TO 2021-12-31] AND AUTH:"Hunter"');
    expect((get.mock.calls[1][1] as any).params.query).toBe('(long covid) AND SRC:PPR AND PUBLISHER:"medRxiv" AND AUTH:"Hunter"');
  });

  it('a source that cannot apply a limit says so on its line, and in its details', async () => {
    // OpenAlex, PubMed Central and Crossref take a journal and an author since 2026-12-12: DOAJ, HAL and Semantic Scholar do not.
    const localSearchers = {
      doaj: { search: async () => withSearchInfo([paper('a')], { hits: 61 }) },
      hal: { search: async () => withSearchInfo([paper('b')], { hits: 42 }) },
      semantic: { search: async () => [paper('c')] }
    } as any;

    const result = await searchMultipleSources(localSearchers, 'q', 'doaj,hal,semantic',
      { maxResults: 1, author: 'Hunter', journal: 'JAMA', year: '2021' }, 1000, {});

    expect(result.summary.split('\n').slice(1, 4)).toEqual([
      'DOAJ: 61 matches; took the top 1 by relevance; journal limit not applied; 60 more match; raise --max-results (up to 100) or narrow --from/--to',
      'HAL: 42 matches; took the top 1 by relevance; journal limit not applied; 41 more match; raise --max-results (up to 100) or narrow --from/--to',
      'Semantic Scholar: took the top 1 by relevance; author and journal limits not applied'
    ]);
    expect(result.source_details.semantic.not_applied).toEqual(['author', 'journal']);
    expect(result.source_details.doaj.not_applied).toEqual(['journal']);
  });

  it('DBLP takes one year, not a range: the range is said not applied', async () => {
    const searcher = new DBLPSearcher();
    const get = jest.fn(async (..._args: any[]) => ({ status: 200, data: { result: { hits: { hit: [] } } } }));
    (searcher as any).client = { get };

    expect(searchInfoOf(await searcher.search('graph neural network', { year: '2018-2022' }))?.notApplied).toEqual(['year']);
    expect(searchInfoOf(await searcher.search('graph neural network', { year: '2020' }))?.notApplied).toBeUndefined();
    expect((get.mock.calls[1][1] as any).params.q).toBe('graph neural network 2020');
  });

  it('bioRxiv\'s recent postings take no years and no author, and say so', async () => {
    jest.spyOn(axios, 'get').mockImplementation(async () => ({ status: 200, statusText: 'OK', data: {
      messages: [{ status: 'ok', count: 1, total: '1' }],
      collection: [{ doi: '10.1101/2026.12.01.1', title: 'A posting', authors: 'Doe, J.', author_corresponding: '', author_corresponding_institution: '',
        date: '2026-12-01', version: '1', type: 'new', license: 'cc_by', category: 'genomics', jatsxml: '', abstract: 'x', server: 'biorxiv' }]
    } }) as any);

    const papers = await new BioRxivSearcher('biorxiv').search('', { days: 7, year: '2020', author: 'Hunter' });

    expect(searchInfoOf(papers)?.notApplied).toEqual(['year', 'author']);
    expect(papers[0].publishedDate?.toISOString()).toBe('2026-12-01T00:00:00.000Z');
  });

  it('the registry says what each searcher applies (the report reads the registry)', () => {
    const limits = ['author', 'journal', 'year', 'category', 'days', 'fieldsOfStudy'];
    for (const platform of PLATFORM_METADATA) {
      const factory = PLATFORM_FACTORIES[platform.id];
      if (!factory) continue;
      const searcher = factory({ env: {}, instances: {} });
      const own = searcher.getCapabilities().supportedOptions.filter(option => limits.includes(option)).sort();
      expect([platform.id, platform.supportedOptions.filter(option => limits.includes(option)).sort()]).toEqual([platform.id, own]);
    }
  });
});

describe('dates: the day the source gives, in every time zone', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('reads the ways sources write a date as that day at midnight UTC', () => {
    const day = (text: string) => calendarDate(text)?.toISOString();
    expect(day('2021-11-23')).toBe('2021-11-23T00:00:00.000Z');
    expect(day('2021-11')).toBe('2021-11-01T00:00:00.000Z');
    expect(day('2021')).toBe('2021-01-01T00:00:00.000Z');
    expect(day('2021/11/23')).toBe('2021-11-23T00:00:00.000Z');
    expect(day('2021 Nov 23')).toBe('2021-11-23T00:00:00.000Z');
    expect(day('2027 Jan')).toBe('2027-01-01T00:00:00.000Z');
    expect(day('2021 Nov-Dec')).toBe('2021-11-01T00:00:00.000Z');
    expect(day('2019-06-01T00:00:00')).toBe('2019-06-01T00:00:00.000Z');
    expect(day('2023-01-01T05:30:00Z')).toBe('2023-01-01T05:30:00.000Z');
    expect(calendarDate('')).toBeNull();
    expect(calendarDate('not a date')).toBeNull();
    expect(calendarDate('2021-13-01')).toBeNull();
  });

  it('PubMed and PubMed Central: the same day east and west of Greenwich (34812863 showed 2021-11-22 at UTC+8)', () => {
    const script = `
      const { PubMedSearcher } = await import('./src/platforms/PubMedSearcher.ts');
      const { PMCSearcher } = await import('./src/platforms/PMCSearcher.ts');
      const pubmed = new PubMedSearcher();
      const record = (pmid, date) => '<PubmedArticle><MedlineCitation><PMID>' + pmid + '</PMID><Article><Journal><Title>JAMA</Title>'
        + '<JournalIssue><PubDate>' + date + '</PubDate></JournalIssue></Journal><ArticleTitle>T</ArticleTitle></Article></MedlineCitation></PubmedArticle>';
      const xml = '<?xml version="1.0" ?><PubmedArticleSet>' + record('34812863', '<Year>2021</Year><Month>Nov</Month><Day>23</Day>')
        + record('2', '<Year>2023</Year><Month>Jan</Month>') + '</PubmedArticleSet>';
      const parsed = await pubmed.parseXmlResponse(xml);
      const papers = pubmed.parsePubMedArticles(parsed.PubmedArticleSet.PubmedArticle);
      const pmc = new PMCSearcher();
      console.log(JSON.stringify([...papers.map(p => [p.publishedDate.toISOString().slice(0, 10), p.year]),
        [pmc.parseDate('2027 Jan').toISOString().slice(0, 10)], [pmc.parseDate('2021 Nov 23').toISOString().slice(0, 10)]]));
    `;
    // CI=true (the publish workflow's) turns on logDebug's stderr lines; the check here is for anything else there.
    for (const zone of ['Asia/Shanghai', 'America/Los_Angeles']) {
      const run = spawnSync(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', script],
        { cwd: process.cwd(), encoding: 'utf8', env: { ...process.env, TZ: zone, CI: '' }, timeout: 60000 });
      expect([zone, run.stderr]).toEqual([zone, '']);
      expect([zone, JSON.parse(run.stdout.trim())]).toEqual([zone, [['2021-11-23', 2021], ['2023-01-01', 2023], ['2027-01-01'], ['2021-11-23']]]);
    }
  });

  it('Europe PMC, bioRxiv and medRxiv: the day it came out, not the 1st of January of its year', async () => {
    const get = jest.fn(async (..._args: any[]) => ({ data: { hitCount: 2, resultList: { result: [
      { id: 'PPR1023352', source: 'PPR', title: 'BEstimate', doi: '10.1101/2025.05.19.654892', pubYear: '2025', firstPublicationDate: '2025-05-19' },
      { id: '34812863', source: 'MED', title: 'RESTORE', pubYear: '2021', journalInfo: { printPublicationDate: '2021-11-01' } }
    ] } } }));
    jest.spyOn(axios, 'create').mockReturnValue({ get } as any);

    const preprints = await new BioRxivSearcher('biorxiv').search('CRISPR base editing', { maxResults: 5 });
    const papers = await new EuropePMCSearcher().search('platelet-rich plasma', { maxResults: 5 });

    expect(preprints[0].publishedDate?.toISOString()).toBe('2025-05-19T00:00:00.000Z');
    expect(papers.map(item => item.publishedDate?.toISOString().slice(0, 10))).toEqual(['2025-05-19', '2021-11-01']);
    expect(papers[1].year).toBe(2021);
  });
});

describe('Crossref: as many papers as asked for, and the newest or most cited on the topic', () => {
  const record = (doi: string, extra: Record<string, unknown> = {}) => ({
    DOI: doi, title: [`Title ${doi}`], type: 'journal-article', author: [{ given: 'A', family: 'Other' }],
    published: { 'date-parts': [[2020, 1, 1]] }, ...extra
  });
  const page = (items: unknown[], total = 5000) => ({ status: 200, data: { message: { 'total-results': total, items } } });

  it('asks Crossref for papers only, so figures and peer reviews no longer take the places', async () => {
    const searcher = new CrossrefSearcher();
    const get = jest.fn(async (..._args: any[]) => page([1, 2, 3, 4, 5].map(n => record(`10.1/${n}`))));
    (searcher as any).client = { get };

    const papers = await searcher.search('perovskite solar cell stability', { maxResults: 5 });

    const params = (get.mock.calls[0][1] as any).params;
    const types = params.filter.split(',').filter((filter: string) => filter.startsWith('type:'));
    expect(types).toContain('type:journal-article');
    expect(types).toContain('type:posted-content');
    expect(types).not.toEqual(expect.arrayContaining(['type:peer-review']));
    expect(types).not.toEqual(expect.arrayContaining(['type:component']));
    expect(types).toHaveLength(27);
    expect(params.rows).toBe(5);
    expect(papers).toHaveLength(5);
    expect(searchInfoOf(papers)).toEqual({ hits: 5000 });
  });

  it('with an author, fetches further pages until it has enough, at most three, and says what it kept', async () => {
    const searcher = new CrossrefSearcher();
    const hunter = { author: [{ given: 'David', family: 'Hunter' }] };
    const pageOf = (offset: number, byHunter: number) => Array.from({ length: 50 }, (_, n) =>
      record(`10.1/${offset + n}`, n < byHunter ? hunter : {}));
    const get = jest.fn<(...args: any[]) => Promise<any>>()
      .mockResolvedValueOnce(page(pageOf(0, 2)))
      .mockResolvedValueOnce(page(pageOf(50, 1)))
      .mockResolvedValueOnce(page(pageOf(100, 1)));
    (searcher as any).client = { get };

    const papers = await searcher.search('knee osteoarthritis', { author: 'Hunter', maxResults: 5 });

    expect(get).toHaveBeenCalledTimes(3);
    expect(get.mock.calls.map(call => (call[1] as any).params.offset)).toEqual([undefined, 50, 100]);
    expect(papers.map(item => item.doi)).toEqual(['10.1/0', '10.1/1', '10.1/50', '10.1/100']);
    expect(searchInfoOf(papers)).toEqual({ hits: 5000, listed: 150 });

    const result = await searchMultipleSources({ crossref: searcher } as any, 'knee osteoarthritis', 'crossref',
      { author: 'Hunter', maxResults: 5 }, 1000, {});
    expect(result.summary.split('\n').slice(1)).toEqual([
      'Crossref: took the top 4 by relevance; only 4 of the first 150 records it listed are by the author asked for',
      'Each source gave up to 5; more can be fetched on request, up to 100 per source.'
    ]);
  });

  it('stops when Crossref has no more', async () => {
    const searcher = new CrossrefSearcher();
    const get = jest.fn(async (..._args: any[]) => page([record('10.1/a')], 1));
    (searcher as any).client = { get };

    const papers = await searcher.search('a rare phrase', { maxResults: 5 });

    expect(get).toHaveBeenCalledTimes(1);
    expect(searchInfoOf(papers)).toEqual({ hits: 1 });
  });

  it('the newest: its top papers by relevance, ordered by date here', async () => {
    const searcher = new CrossrefSearcher();
    const pool = Array.from({ length: 40 }, (_, n) => record(`10.1/${n}`, {
      published: { 'date-parts': [[2000 + (n % 27), 1 + (n % 12), 1]] }, 'is-referenced-by-count': n * 7 % 50
    }));
    const get = jest.fn(async (..._args: any[]) => page(pool));
    (searcher as any).client = { get };

    const newest = await searcher.search('sarcopenia resistance training', { sortBy: 'date', maxResults: 5 });
    const cited = await searcher.search('sarcopenia resistance training', { sortBy: 'citations', maxResults: 5 });

    const params = (get.mock.calls[0][1] as any).params;
    expect(params).toMatchObject({ query: 'sarcopenia resistance training', sort: 'relevance', order: 'desc', rows: 40 });
    expect(params['query.bibliographic']).toBeUndefined();
    expect(params.filter).toContain(`until-pub-date:${new Date().toISOString().slice(0, 10)}`);
    expect(newest.map(item => item.year)).toEqual([2026, 2025, 2024, 2023, 2022]);
    expect(searchInfoOf(newest)).toEqual({ hits: 5000, pool: 40 });
    expect(cited.map(item => item.citationCount)).toEqual([49, 48, 47, 46, 45]);

    const result = await searchMultipleSources({ crossref: searcher } as any, 'sarcopenia resistance training', 'crossref',
      { sortBy: 'date', maxResults: 5 }, 1000, {});
    expect(result.summary.split('\n')[1]).toBe('Crossref: took the newest 5 of its top 40 by relevance');
  });

  it('a pool is four times the papers asked for, at least 40, at most 100; equals keep their relevance order', () => {
    expect([relevancePool(5), relevancePool(10), relevancePool(20), relevancePool(100)]).toEqual([40, 40, 80, 100]);
    const dated = (id: string, date?: string) => paper(id, { publishedDate: date ? new Date(date) : null });
    expect(orderPool([dated('a', '2020-01-01'), dated('b'), dated('c', '2024-01-01'), dated('d', '2020-01-01')], 'date')
      .map(item => item.paperId)).toEqual(['c', 'a', 'd', 'b']);
  });
});

describe('Europe PMC: the newest or most cited matched in the title or abstract', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('orders by date or citations what has the words in the title or abstract, not anywhere in the full text', async () => {
    const get = jest.fn(async (..._args: any[]) => ({ data: { hitCount: 998, resultList: { result: [] } } }));
    jest.spyOn(axios, 'create').mockReturnValue({ get } as any);
    const searcher = new EuropePMCSearcher();

    await searcher.search('sarcopenia resistance training', { sortBy: 'citations', maxResults: 5 });
    await searcher.search('sarcopenia resistance training', { sortBy: 'date', year: '2024', maxResults: 5 });
    await searcher.search('sarcopenia resistance training', { maxResults: 5 });
    await searcher.search('"resistance training" AND sarcopenia', { sortBy: 'date', maxResults: 5 });
    await new BioRxivSearcher('biorxiv').search('base editing', { sortBy: 'date', maxResults: 5 });

    const sent = get.mock.calls.map(call => [(call[1] as any).params.query, (call[1] as any).params.sort]);
    // The newest by their first publication (the date shown), up to today (2026-12-12).
    const upToToday = `FIRST_PDATE:[1000-01-01 TO ${new Date().toISOString().slice(0, 10)}]`;
    expect(sent).toEqual([
      ['TITLE_ABS:(sarcopenia resistance training)', 'CITED desc'],
      ['(TITLE_ABS:(sarcopenia resistance training)) AND FIRST_PDATE:[2024-01-01 TO 2024-12-31]', 'FIRST_PDATE_D desc'],
      ['sarcopenia resistance training', undefined],
      // A query with its own operators or quotes is left as it is.
      [`("resistance training" AND sarcopenia) AND ${upToToday}`, 'FIRST_PDATE_D desc'],
      [`(TITLE_ABS:(base editing)) AND SRC:PPR AND PUBLISHER:"bioRxiv" AND ${upToToday}`, 'FIRST_PDATE_D desc']
    ]);
  });
});

/** What the review of the five found besides them (2026-12-08). */
describe('Europe PMC journals, PubMed Central years, and the order bioRxiv lists recent postings in', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('Europe PMC names the journal from journalInfo, which is where its core results keep it', async () => {
    const get = jest.fn(async (..._args: any[]) => ({ data: { hitCount: 2, resultList: { result: [
      { id: '34812863', source: 'MED', title: 'RESTORE', pubYear: '2021', journalInfo: { journal: { title: 'JAMA' } } },
      // The lite results' field, still read when it is there.
      { id: '1', source: 'MED', title: 'Lite', pubYear: '2021', journalTitle: 'BMJ' }
    ] } } }));
    jest.spyOn(axios, 'create').mockReturnValue({ get } as any);

    const papers = await new EuropePMCSearcher().search('platelet-rich plasma', { maxResults: 5 });

    expect(papers.map(item => item.journal)).toEqual(['JAMA', 'BMJ']);
  });

  it('PubMed Central gives each paper its year, as the other sources do', async () => {
    const searcher = new PMCSearcher();
    const get = jest.fn(async (url: string) => url.includes('esearch')
      ? { data: { esearchresult: { count: '3', idlist: ['1', '2', '3'] } } }
      : { data: { result: {
        1: { uid: '1', title: 'A', pubdate: '2027 Jan', articleids: [] },
        2: { uid: '2', title: 'B', pubdate: '2021 Nov 23', articleids: [] },
        3: { uid: '3', title: 'C', pubdate: 'Winter 2019', articleids: [] }
      } } });
    (searcher as any).client = { get };

    const papers = await searcher.search('knee osteoarthritis', { maxResults: 3 });

    expect(papers.map(item => item.year)).toEqual([2027, 2021, 2019]);
  });

  it('bioRxiv browsing its postings says they are the first posted since the start, not the newest', async () => {
    jest.spyOn(axios, 'get').mockImplementation(async () => ({ status: 200, statusText: 'OK', data: {
      messages: [{ status: 'ok', count: 1, total: '1' }],
      collection: [{ doi: '10.1101/2026.12.01.1', title: 'A genomics posting', authors: 'Doe, J.', author_corresponding: '', author_corresponding_institution: '',
        date: '2026-12-01', version: '1', type: 'new', license: 'cc_by', category: 'genomics', jatsxml: '', abstract: 'x', server: 'biorxiv' }]
    } }) as any);
    const since = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

    const papers = await new BioRxivSearcher('biorxiv').search('genomics', { days: 7, category: 'genomics', sortBy: 'date', maxResults: 3 });
    const result = await searchMultipleSources({ biorxiv: { search: async () => papers } } as any, 'genomics', 'biorxiv',
      { days: 7, category: 'genomics', sortBy: 'date', maxResults: 3 }, 1000, {});

    expect(searchInfoOf(papers)).toMatchObject({ order: 'oldest', since });
    expect(result.source_details.biorxiv).toMatchObject({ order: 'oldest', since });
    expect(result.summary.split('\n')[1]).toBe(`bioRxiv: took the first 1 posted since ${since}`);
  });
});
