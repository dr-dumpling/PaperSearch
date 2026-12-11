import axios from 'axios';
import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { searchInfoOf } from '../../src/platforms/PaperSource.js';
import { PubMedSearcher } from '../../src/platforms/PubMedSearcher.js';
import { PMCSearcher } from '../../src/platforms/PMCSearcher.js';
import { EuropePMCSearcher } from '../../src/platforms/EuropePMCSearcher.js';
import { OpenAlexSearcher } from '../../src/platforms/OpenAlexSearcher.js';
import { withSearchInfo } from '../../src/platforms/PaperSource.js';
import { PaperFactory } from '../../src/models/Paper.js';
import { handleSearchPapers } from '../../src/capabilities/metadata-search/handler.js';

const TRANSLATION = '("osteoarthritis"[MeSH Terms] OR "osteoarthritis"[All Fields]) AND "occupational exposure"[MeSH Terms]';

describe('what each source says about a search besides its papers', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('PubMed: how many it matched in all, and the query as it ran it', async () => {
    jest.spyOn(axios, 'get').mockImplementation(async () => ({
      status: 200,
      statusText: 'OK',
      data: `<?xml version="1.0" encoding="UTF-8" ?><eSearchResult><Count>215</Count><RetMax>0</RetMax>`
        + `<RetStart>0</RetStart><IdList></IdList><QueryTranslation>${TRANSLATION.replace(/"/g, '&quot;')}</QueryTranslation></eSearchResult>`
    }) as any);

    const papers = await new PubMedSearcher().search('osteoarthritis occupational exposure', { maxResults: 10 });

    expect(papers).toEqual([]);
    expect(searchInfoOf(papers)).toEqual({ hits: 215, queryRun: TRANSLATION });
  });

  it('PubMed Central: the same from its JSON answer', async () => {
    const searcher = new PMCSearcher();
    (searcher as any).client = {
      get: jest.fn(async () => ({ data: { esearchresult: { count: '42', idlist: [], querytranslation: 'knee[All Fields]' } } }))
    };

    const papers = await searcher.search('knee', { maxResults: 5 });

    expect(searchInfoOf(papers)).toEqual({ hits: 42, queryRun: 'knee[All Fields]' });
  });

  it('Europe PMC: its hit count; a 503 is tried again', async () => {
    const searcher = new EuropePMCSearcher();
    const get = jest.fn<(...args: any[]) => Promise<any>>()
      .mockRejectedValueOnce(Object.assign(new Error('Service Unavailable'), { response: { status: 503 } }))
      .mockResolvedValueOnce({ data: { hitCount: 5900, resultList: { result: [] } } });
    (searcher as any).client = { get };

    const papers = await searcher.search('osteoarthritis occupational exposure', { maxResults: 10 });

    expect(get).toHaveBeenCalledTimes(2);
    expect(searchInfoOf(papers)).toEqual({ hits: 5900 });
  });

  it('Europe PMC: the years go into the query, which has no year parameter', async () => {
    const searcher = new EuropePMCSearcher();
    const get = jest.fn(async (..._args: any[]) => ({ data: { hitCount: 3, resultList: { result: [] } } }));
    (searcher as any).client = { get };

    await searcher.search('knee osteoarthritis', { year: '2018-2022' });

    expect(get.mock.calls[0][1]).toEqual({ params: expect.objectContaining({
      query: '(knee osteoarthritis) AND PUB_YEAR:[2018 TO 2022]'
    }) });
    expect((get.mock.calls[0][1] as any).params.year).toBeUndefined();
    expect(EuropePMCSearcher.yearClause('2020')).toBe('PUB_YEAR:2020');
    expect(EuropePMCSearcher.yearClause('2018-')).toBe('PUB_YEAR:[2018 TO 3000]');
    expect(EuropePMCSearcher.yearClause('recent')).toBeUndefined();
  });

  it('OpenAlex: its count, and a range of years as a range', async () => {
    const searcher = new OpenAlexSearcher();
    const get = jest.fn(async (..._args: any[]) => ({ data: { meta: { count: 16802 }, results: [] } }));
    (searcher as any).client = { get };

    const papers = await searcher.search('osteoarthritis occupational exposure', { year: '2018-2022' });

    expect(searchInfoOf(papers)).toEqual({ hits: 16802 });
    expect((get.mock.calls[0][1] as any).params.filter).toBe('from_publication_date:2018-01-01,to_publication_date:2022-12-31');
  });

  it('the lines before the data have no bracket, so the data after them is still read', async () => {
    const paper = PaperFactory.create({ paperId: '1', title: 'Knee', doi: '10.1000/k', source: 'pubmed' });
    const searchers = {
      pubmed: { search: async () => withSearchInfo([paper], { hits: 215, queryRun: TRANSLATION }) },
      crossref: { search: async () => { throw new Error('bad filter [from-pub-date] {x}'); } }
    } as any;
    for (const args of [{ query: 'knee', platform: 'pubmed', maxResults: 1 }, { query: 'knee', sources: 'pubmed,crossref', maxResults: 1 }]) {
      const text = (await handleSearchPapers(args, searchers)).content[0].text;
      // The command line takes the first bracket as the start of the data (cli.ts, extractFirstJsonValue).
      const [head, ...rest] = text.split('\n\n');
      expect(head).toMatch(/PubMed: 215 matches; took the top 1 by relevance/);
      expect(head).not.toMatch(/[[\]{}]/);
      expect(() => JSON.parse(rest.join('\n\n'))).not.toThrow();
    }
  });
});
