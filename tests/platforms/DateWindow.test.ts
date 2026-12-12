import axios from 'axios';
import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { PaperFactory } from '../../src/models/Paper.js';
import { inDateWindow, searchInfoOf, withSearchInfo } from '../../src/platforms/PaperSource.js';
import { PubMedSearcher, pubmedDates } from '../../src/platforms/PubMedSearcher.js';
import { CrossrefSearcher } from '../../src/platforms/CrossrefSearcher.js';
import { OpenAlexSearcher } from '../../src/platforms/OpenAlexSearcher.js';
import { EuropePMCSearcher } from '../../src/platforms/EuropePMCSearcher.js';
import { handleSearchPapers } from '../../src/capabilities/metadata-search/handler.js';
import { parseToolArgs, ToolArgumentError } from '../../src/core/schemas.js';
import { handleToolCall } from '../../src/core/handleToolCall.js';
import { toolList } from '../../src/core/tools.js';

// --from/--to (user, 2026-12-12): only papers first published (published_date) in the window, for every source.
const paper = (id: string, date: string | null, source = 'pubmed') => PaperFactory.create({
  paperId: id, title: `Paper ${id}`, doi: `10.1000/${id}`, source,
  publishedDate: date ? new Date(`${date}T00:00:00Z`) : null
});

describe('a date window for search', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('keeps the papers first published in it, both days included, and counts those left out', () => {
    const papers = withSearchInfo([
      paper('a', '2026-11-12'), paper('b', '2026-12-12'), paper('c', '2026-11-11'), paper('d', '2026-12-13'), paper('e', null)
    ], { hits: 31 });
    const kept = inDateWindow(papers, { dateFrom: '2026-11-12', dateTo: '2026-12-12' });
    expect(kept.map(p => p.paperId)).toEqual(['a', 'b']);
    expect(searchInfoOf(kept)).toEqual({ hits: 31, outsideWindow: 2, undated: 1 });
    expect(inDateWindow(papers, { dateFrom: '2026-12-01' }).map(p => p.paperId)).toEqual(['b', 'd']);
    expect(inDateWindow(papers, {})).toBe(papers);
  });

  it('says the window and what was left out, one source or several', async () => {
    const searchers = {
      pubmed: { search: async () => withSearchInfo([paper('a', '2026-11-20'), paper('c', '2026-04-02'), paper('e', null)], { hits: 3 }) },
      crossref: { search: async () => [paper('b', '2026-12-01', 'crossref'), paper('f', '2025-01-01', 'crossref')] }
    } as any;
    const one = await handleSearchPapers({ query: 'knee', platform: 'pubmed', maxResults: 10, from: '2026-11-12', to: '2026-12-12' }, searchers);
    expect(one.content[0].text.split('\n')[0]).toBe('Found 1 papers. PubMed: 3 matches; took all 3; kept 1 first published '
      + '2026-11-12 to 2026-12-12, left out 1 outside it and 1 without a date.');

    const many = await handleSearchPapers({ query: 'knee', sources: 'pubmed,crossref', maxResults: 10, from: '2026-11-12', to: '2026-12-12' }, searchers);
    const [head, ...rest] = many.content[0].text.split('\n\n');
    expect(head).toContain('Found 2 papers across 2 source(s), first published 2026-11-12 to 2026-12-12.');
    expect(head).toContain('Only papers first published 2026-11-12 to 2026-12-12 (online or in print, whichever was earlier): '
      + 'left out 2 outside it and 1 without a date.');
    const data = JSON.parse(rest.join('\n\n'));
    expect(data.date_window).toEqual({ from: '2026-11-12', to: '2026-12-12', outside: 2, undated: 1 });
    expect(data.papers.map((p: any) => p.paper_id)).toEqual(['a', 'b']);
    expect(data.source_details.crossref).toEqual(expect.objectContaining({ returned: 1, outside_window: 1, undated: 0 }));
  });

  it('PubMed narrows its query by entry or online date, not the publication date', async () => {
    expect(pubmedDates({ dateFrom: '2026-11-12', dateTo: '2026-12-12' }))
      .toBe(' AND (2026/11/12:2026/12/12[edat] OR 2026/11/12:2026/12/12[epdat])');
    expect(pubmedDates({ dateFrom: '2026-11-12' })).toBe(' AND (2026/11/12:3000/12/31[edat] OR 2026/11/12:3000/12/31[epdat])');
    const get = jest.spyOn(axios, 'get').mockImplementation(async () => ({
      status: 200, statusText: 'OK',
      data: '<?xml version="1.0" ?><eSearchResult><Count>0</Count><RetMax>0</RetMax><RetStart>0</RetStart><IdList></IdList></eSearchResult>'
    }) as any);
    await new PubMedSearcher().search('Arthritis Rheumatol[ta]', { dateFrom: '2026-11-12', dateTo: '2026-12-12', sortBy: 'date' });
    const term = String((get.mock.calls[0][1] as any).params.term);
    expect(term).toContain('[edat]');
    expect(term).not.toContain('[dp]');
    expect(term).not.toContain('[Publication Date]');
  });

  it('Crossref, OpenAlex and Europe PMC narrow by their own first-publication date filters', async () => {
    const crossref = new CrossrefSearcher();
    const crossrefGet = jest.fn(async (..._args: any[]) => ({ status: 200, data: { status: 'ok', message: { items: [], 'total-results': 0 } } }));
    (crossref as any).client = { get: crossrefGet };
    await crossref.search('knee', { dateFrom: '2026-11-12', dateTo: '2026-12-12', year: '2026' });
    const filters = String((crossrefGet.mock.calls[0][1] as any).params.filter).split(',');
    // With the years, one range: Crossref reads a filter given twice as "either".
    expect(filters.filter(f => f.includes('pub-date'))).toEqual(['from-pub-date:2026-11-12', 'until-pub-date:2026-12-12']);

    const openalex = new OpenAlexSearcher();
    const openalexGet = jest.fn(async (..._args: any[]) => ({ data: { meta: { count: 0 }, results: [] } }));
    (openalex as any).client = { get: openalexGet };
    await openalex.search('knee', { dateFrom: '2026-11-12', year: '2020-' });
    expect((openalexGet.mock.calls[0][1] as any).params.filter).toBe('from_publication_date:2026-11-12');

    const europepmc = new EuropePMCSearcher();
    const europeGet = jest.fn(async (..._args: any[]) => ({ data: { hitCount: 0, resultList: { result: [] } } }));
    (europepmc as any).client = { get: europeGet };
    await europepmc.search('knee', { dateTo: '2026-12-12' });
    expect((europeGet.mock.calls[0][1] as any).params.query).toBe('(knee) AND FIRST_PDATE:[1000-01-01 TO 2026-12-12]');
  });

  it('takes days written YYYY-MM-DD, a window that does not end before it starts', () => {
    expect(parseToolArgs('search_papers', { query: 'knee', from: '2026-11-12', to: '2026-12-12' }))
      .toEqual(expect.objectContaining({ from: '2026-11-12', to: '2026-12-12' }));
    expect(() => parseToolArgs('search_papers', { query: 'knee', from: '2026-02-30' }))
      .toThrow('from: must be a day written YYYY-MM-DD, such as 2026-11-12');
    expect(() => parseToolArgs('search_papers', { query: 'knee', from: '2026-12-12', to: '2026-11-12' }))
      .toThrow('the date window starts (2026-12-12) after it ends (2026-11-12)');
  });
});

// Caps (user, 2026-12-12): `--max-results 150` printed zod's list of issues; every tool now says it in words.
describe('arguments over a cap', () => {
  it('says each source returns at most 100 per search, for every search tool', () => {
    for (const [tool, args] of [
      ['search_papers', { query: 'knee', maxResults: 150 }],
      ['search_papers', { query: 'knee', sources: 'pubmed,crossref', maxResults: 150 }],
      ['search_pubmed', { query: 'knee', maxResults: 150 }],
      ['search_dblp', { query: 'knee', maxResults: 150 }],
    ] as [string, Record<string, unknown>][]) {
      let error: unknown;
      try { parseToolArgs(tool, args); } catch (caught) { error = caught; }
      expect(error).toBeInstanceOf(ToolArgumentError);
      expect((error as ToolArgumentError).code).toBe('INVALID_ARGUMENTS');
      expect((error as Error).message).toMatch(new RegExp(`^Invalid arguments for ${tool}: maxResults 150 is over the limit: `
        + 'each source returns at most \\d+ papers per search\\. Narrow the search: a shorter date window \\(--from/--to\\) or a more specific query\\.'));
    }
    expect(() => parseToolArgs('get_paper_by_doi', { dois: Array.from({ length: 101 }, (_, i) => `10.1000/${i}`) }))
      .toThrow('Invalid arguments for get_paper_by_doi: dois has 101 items; at most 100 in one call, so give them in batches.');
  });
});

// Each source's own tool (user, 2026-12-12: `run search_pubmed --json-args '{"query":"x","from":"2026-11-12"}'` dropped
// `from` and gave papers from the 1970s): the window as search_papers has it.
describe("a date window for each source's own search tool", () => {
  const NOT_BY_DATE = ['search_papers', 'search_scihub', 'search_snippets', 'search_semantic_snippets', 'search_cnki'];
  const searchTools = toolList(true).filter(tool => tool.name.startsWith('search_') && !NOT_BY_DATE.includes(tool.name));

  it('every search tool takes from and to, and lists them', () => {
    expect(searchTools.length).toBeGreaterThan(20);
    for (const tool of searchTools) {
      expect(parseToolArgs(tool.name, { query: 'knee', from: '2026-11-12', to: '2026-12-12' }))
        .toEqual(expect.objectContaining({ from: '2026-11-12', to: '2026-12-12' }));
      expect(() => parseToolArgs(tool.name, { query: 'knee', from: '2026-12-12', to: '2026-11-12' }))
        .toThrow('the date window starts (2026-12-12) after it ends (2026-11-12)');
      expect(Object.keys((tool.inputSchema as any).properties)).toEqual(expect.arrayContaining(['from', 'to']));
    }
  });

  it('hands the window to the source and keeps the papers first published in it, as search_papers does', async () => {
    const asked: Record<string, any> = {};
    const source = (name: string) => ({
      search: async (_query: string, options: any) => {
        asked[name] = options;
        return withSearchInfo([paper('a', '2026-11-20', name), paper('c', '1975-04-02', name), paper('e', null, name)], { hits: 3 });
      },
      getRateLimiterStatus: () => ({ availableTokens: 3, maxTokens: 3 }),
      hasApiKey: () => false
    });
    const names = ['pubmed', 'crossref', 'openalex', 'europepmc', 'dblp', 'biorxiv'];
    const searchers = Object.fromEntries(names.map(name => [name, source(name)])) as any;
    for (const name of names) {
      const response: any = await handleToolCall(`search_${name}`, { query: 'knee', from: '2026-11-12', to: '2026-12-12' }, searchers);
      const text: string = response.content[0].text;
      expect(asked[name]).toEqual(expect.objectContaining({ dateFrom: '2026-11-12', dateTo: '2026-12-12' }));
      // dblp searches by year only, and says so after the counts (2026-12-12).
      expect(text.split('\n')[0]).toMatch(/^Found 1 .*papers\. .*kept 1 first published 2026-11-12 to 2026-12-12, left out 1 outside it and 1 without a date(; it searches by year, not by day, so the days were checked on these only)?\.$/);
      expect(JSON.parse(text.slice(text.indexOf('\n['))).map((p: any) => p.paper_id)).toEqual(['a']);
    }
  });
});

// Arguments a tool does not take (user, 2026-12-12): refused by name, never dropped without a word.
describe('arguments a tool does not take', () => {
  it('every tool refuses them, naming them and the arguments it takes', () => {
    for (const tool of toolList(true)) {
      let error: unknown;
      try { parseToolArgs(tool.name, { notAnArgument: 1 }); } catch (caught) { error = caught; }
      expect(error).toBeInstanceOf(ToolArgumentError);
      expect((error as Error).message).toMatch(new RegExp(`^Invalid arguments for ${tool.name}: notAnArgument is not an argument of ${tool.name}; it takes \\w`));
    }
    expect(() => parseToolArgs('search_pubmed', { query: 'x', form: '2026-11-12', limit: 5 }))
      .toThrow('Invalid arguments for search_pubmed: form, limit are not arguments of search_pubmed; it takes query, maxResults, year, '
        + 'author, journal, publicationType, sortBy, from, to.');
  });
});
