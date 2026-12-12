import axios from 'axios';
import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { hasAuthor, inTitleAbstract, searchInfoOf, yearRange } from '../../src/platforms/PaperSource.js';
import { CrossrefSearcher } from '../../src/platforms/CrossrefSearcher.js';
import { PMCSearcher } from '../../src/platforms/PMCSearcher.js';
import { coreYears } from '../../src/platforms/CORESearcher.js';
import { OpenAIRESearcher } from '../../src/platforms/OpenAIRESearcher.js';
import { DBLPSearcher } from '../../src/platforms/DBLPSearcher.js';
import { PubMedSearcher } from '../../src/platforms/PubMedSearcher.js';
import { BioRxivSearcher } from '../../src/platforms/BioRxivSearcher.js';
import { ApiError, ErrorHandler, maskTokens } from '../../src/infrastructure/http/ErrorHandler.js';

/** Search audit of 2026-12-07: filters that were ignored, records dropped, failures shown as none found. */
describe('search filters and results that used to go wrong without a word', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('reads a year, a range and an open range; matches an author by surname or full name', () => {
    expect(yearRange('2020')).toEqual([2020, 2020]);
    expect(yearRange('2018-2022')).toEqual([2018, 2022]);
    expect(yearRange('2018-')).toEqual([2018, undefined]);
    expect(yearRange('recent')).toBeUndefined();
    expect(hasAuthor(['Hunter, David J', 'Eyles, J'], 'Hunter')).toBe(true);
    expect(hasAuthor(['David J. Hunter'], 'Hunter DJ')).toBe(false);
    expect(hasAuthor(['David J. Hunter'], 'David Hunter')).toBe(true);
    expect(hasAuthor(['Someone Else'], 'Hunter')).toBe(false);
    expect(hasAuthor(['Anyone'], undefined)).toBe(true);
  });

  it('Crossref: one year is that year only; the author is sent and checked', async () => {
    const searcher = new CrossrefSearcher();
    const item = (doi: string, family: string) => ({
      DOI: doi, title: [`Paper ${doi}`], author: [{ given: 'A', family }], type: 'journal-article',
      published: { 'date-parts': [[2020, 5, 1]] }, 'published-print': { 'date-parts': [[2026, 1, 1]] }
    });
    const get = jest.fn(async (..._args: any[]) => ({ status: 200, data: { message: { items: [item('10.1/a', 'Hunter'), item('10.1/b', 'Other')] } } }));
    (searcher as any).client = { get };

    const papers = await searcher.search('osteoarthritis', { year: '2020', author: 'Hunter', maxResults: 5 });

    const params = (get.mock.calls[0][1] as any).params;
    expect(params.filter.split(',').slice(0, 2)).toEqual(['from-pub-date:2020', 'until-pub-date:2020']);
    expect(params['query.author']).toBe('Hunter');
    expect(papers.map(paper => paper.doi)).toEqual(['10.1/a']);
    // The earliest publication date, not the print date years later.
    expect(papers[0].year).toBe(2020);
  });

  it('PubMed Central: a range of years in its own syntax, by relevance', async () => {
    const searcher = new PMCSearcher();
    const get = jest.fn(async (..._args: any[]) => ({ data: { esearchresult: { count: '0', idlist: [] } } }));
    (searcher as any).client = { get };

    await searcher.search('knee osteoarthritis', { year: '2018-2019' });

    expect((get.mock.calls[0][1] as any).params).toMatchObject({ term: '(knee osteoarthritis) AND 2018:2019[pdat]', sort: 'relevance' });
  });

  it('PubMed Central: the newest first are matched in the title or abstract, not the full text', async () => {
    const searcher = new PMCSearcher();
    const get = jest.fn(async (..._args: any[]) => ({ data: { esearchresult: { count: '0', idlist: [] } } }));
    (searcher as any).client = { get };

    await searcher.search('large language model', { sortBy: 'date' });
    await searcher.search('large language model', {});

    expect((get.mock.calls[0][1] as any).params).toMatchObject({ term: 'large[tiab] AND language[tiab] AND model[tiab]', sort: 'pub_date' });
    expect((get.mock.calls[1][1] as any).params.term).toBe('large language model');
    expect(inTitleAbstract('"large language model"[tiab] AND diagnosis')).toBe('"large language model"[tiab] AND diagnosis');
  });

  it('CORE: the years go into the query as a required clause', () => {
    expect(coreYears('knee pain', '2020')).toBe('knee pain +yearPublished:2020');
    expect(coreYears('knee pain', '2018-2019')).toBe('knee pain +yearPublished>=2018 +yearPublished<=2019');
    expect(coreYears('knee pain', '2018-')).toBe('knee pain +yearPublished>=2018');
    expect(coreYears('knee pain', undefined)).toBe('knee pain');
  });

  // Its publications search answers 500 to any date parameter (2026-12-12, after /search/researchProducts was
  // retired): the years are checked on more of its list, and the line says how many it listed.
  it('OpenAIRE: the years are checked on more of its list, no date parameter sent', async () => {
    const searcher = new OpenAIRESearcher();
    const get = jest.fn(async (..._args: any[]) => ({ status: 200, data: '<response><results></results></response>' }));
    (searcher as any).client = { get };

    await searcher.search('knee osteoarthritis', { year: '2018-2019', maxResults: 5 });

    expect((get.mock.calls[0][1] as any).params).toEqual({ keywords: 'knee osteoarthritis', page: 1, size: 40 });
  });

  it('OpenAIRE: searched without a key, whatever the environment holds (the user, 2026-12-11)', async () => {
    const before = process.env.OPENAIRE_API_KEY;
    process.env.OPENAIRE_API_KEY = 'eyJ.left.in.the.shell';
    try {
      const searcher = new OpenAIRESearcher();
      expect((searcher as any).client.defaults.headers.Authorization).toBeUndefined();
      const get = jest.fn(async (..._args: any[]) => ({ status: 200, data: '<response><results></results></response>' }));
      (searcher as any).client = { get };
      await searcher.search('knee osteoarthritis', { maxResults: 5 });
      expect((get.mock.calls[0][1] as any).headers).not.toHaveProperty('Authorization');
    } finally {
      if (before === undefined) delete process.env.OPENAIRE_API_KEY;
      else process.env.OPENAIRE_API_KEY = before;
    }
  });

  it('DBLP: a bot check page is a failure, not "nothing found"', async () => {
    const searcher = new DBLPSearcher();
    (searcher as any).client = {
      get: jest.fn(async () => ({ status: 202, data: "<!doctype html><title>Making sure you're not a bot!</title>" }))
    };

    await expect(searcher.search('graph neural network', { maxResults: 3 })).rejects.toThrow(/bot check/);
  });

  it('PubMed: a record with one identifier, one author and a labelled abstract, and a book, all come back', async () => {
    const article = `<PubmedArticle><MedlineCitation><PMID Version="1">9263158</PMID><Article>
      <Journal><Title>Occup Environ Med</Title><JournalIssue><PubDate><Year>1997</Year></PubDate></JournalIssue></Journal>
      <ArticleTitle>Osteoarthritis of the hip and knee and mechanical occupational exposure</ArticleTitle>
      <Abstract><AbstractText Label="OBJECTIVES">To review.</AbstractText><AbstractText Label="RESULTS">Some risk.</AbstractText></Abstract>
      <AuthorList><Author><LastName>Vingård</LastName><ForeName>E</ForeName></Author></AuthorList>
      </Article></MedlineCitation><PubmedData><ArticleIdList><ArticleId IdType="pubmed">9263158</ArticleId></ArticleIdList></PubmedData></PubmedArticle>`;
    const book = `<PubmedBookArticle><BookDocument><PMID Version="1">28876741</PMID></BookDocument></PubmedBookArticle>`;
    jest.spyOn(axios, 'get').mockImplementation(async (url: any) => {
      const target = String(url);
      if (target.includes('esearch')) {
        return { status: 200, statusText: 'OK', data: '<eSearchResult><Count>2</Count><IdList><Id>28876741</Id><Id>9263158</Id></IdList></eSearchResult>' } as any;
      }
      if (target.includes('efetch')) {
        return { status: 200, statusText: 'OK', data: `<?xml version="1.0" ?><PubmedArticleSet>${book}${article}</PubmedArticleSet>` } as any;
      }
      return { status: 200, data: { result: { uids: ['28876741'], 28876741: {
        uid: '28876741', title: '', booktitle: 'Occupational Exposures and Osteoarthritis', pubdate: '2016 Sep',
        publishername: 'Swedish Council on Health Technology Assessment (SBU)',
        authors: [{ name: 'Swedish Council on Health Technology Assessment', authtype: 'CollectiveName' }],
        articleids: [{ idtype: 'pubmed', value: '28876741' }]
      } } } } as any;
    });

    const papers = await new PubMedSearcher().search('osteoarthritis occupational exposure', { maxResults: 2 });

    expect(papers.map(paper => paper.paperId)).toEqual(['28876741', '9263158']);
    // A whole report: its name as the title, its publisher as the source.
    expect(papers[0]).toMatchObject({ title: 'Occupational Exposures and Osteoarthritis', journal: 'Swedish Council on Health Technology Assessment (SBU)', year: 2016 });
    expect(papers[1].authors).toEqual(['Vingård, E']);
    expect(papers[1].abstract).toBe('OBJECTIVES: To review. RESULTS: Some risk.');
    expect(searchInfoOf(papers)?.hits).toBe(2);
  });

  it('bioRxiv and medRxiv: words are searched through Europe PMC, all years', async () => {
    const get = jest.fn(async (..._args: any[]) => ({ data: { hitCount: 531, resultList: { result: [
      { id: 'PPR1', source: 'PPR', title: 'Exercise and gait in knee osteoarthritis', doi: '10.1101/2026.11.08.1', pubYear: '2026' }
    ] } } }));
    // The Europe PMC searcher made inside answers from this `get`.
    jest.spyOn(axios, 'create').mockReturnValue({ get } as any);

    const papers = await new BioRxivSearcher('medrxiv').search('knee osteoarthritis', { maxResults: 5 });

    expect((get.mock.calls[0][1] as any).params.query).toBe('(knee osteoarthritis) AND SRC:PPR AND PUBLISHER:"medRxiv"');
    expect(papers[0]).toMatchObject({ source: 'medrxiv', paperId: '10.1101/2026.11.08.1', pdfUrl: 'https://www.medrxiv.org/content/10.1101/2026.11.08.1.full.pdf' });
    expect(searchInfoOf(papers)).toEqual({ hits: 531 });
  });

  it('an error keeps its words and masks only what looks like a key', () => {
    expect(maskTokens('Too Many Requests. Please wait and try again.')).toBe('Too Many Requests. Please wait and try again.');
    expect(maskTokens('bad request ?api_key=abc123SECRET&q=x')).toBe('bad request ?api_key=***&q=x');
    expect(maskTokens('token a1b2c3d4e5f6g7h8i9j0k1l2m3 refused')).not.toContain('a1b2c3d4e5f6g7h8i9j0k1l2m3');

    const handler = new ErrorHandler('semantic');
    let first: any;
    try { handler.handleHttpError({ response: { status: 429, data: { message: 'Too Many Requests.' } } }, 'search'); } catch (error) { first = error; }
    expect(first).toBeInstanceOf(ApiError);
    let second: any;
    try { handler.handleHttpError(first, 'search'); } catch (error) { second = error; }
    expect(second).toBe(first);
    expect(second.message).toBe('semantic: Rate limit exceeded. Please wait before making more requests.');
  });
});
