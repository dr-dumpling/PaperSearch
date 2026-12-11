import { describe, it, expect } from '@jest/globals';
import { searchSciverse, type SciverseDeps } from '../../src/capabilities/body-snippet-search/sciverse.js';
import { planSnippetSources, searchSnippets } from '../../src/capabilities/body-snippet-search/service.js';
import { snippetHeadline, snippetSummary } from '../../src/capabilities/body-snippet-search/handler.js';

const HITS = [
  {
    chunk_id: 'c1',
    chunk: 'The mesh was refined until the peak stress changed by less than 2%.',
    doc_id: 'd1',
    title: 'mesh convergence in knee models',
    score: 0.91,
    source_type: 'pdf',
    offset: 18432,
    page_no: 4,
    author: ['doe, jane', 'smith, john', 'jane doe'],
    publication_venue_name_unified: 'pubmed  |  journal of biomechanics',
    publication_published_year: 2021
  },
  {
    chunk_id: 'c2',
    chunk: '  ',
    doc_id: 'd2',
    title: 'Empty chunk',
    publication_published_year: 2021
  },
  {
    chunk_id: 'c3',
    chunk: 'Element size was halved in three steps.',
    doc_id: 'd3',
    title: 'A finite element study',
    score: 0.8,
    source_type: 'web',
    author: [{ name: 'Ann Lee' }],
    publication_published_year: 2016
  },
  {
    chunk_id: 'c4',
    chunk: 'Convergence was checked on a coarser mesh first.',
    doc_id: 'd4',
    title: 'No year given',
    score: 0.7
  }
];

/** The records meta-search keeps: d1 with its DOI and its title, authors and venue as written; d3 without a DOI. */
const RECORDS = [
  { doc_id: 'd1', doi: '10.1016/j.jbiomech.2021.1', title: 'Mesh Convergence in Knee Models', author: [{ name: 'Jane Doe', orcid: '' }, { name: 'John Smith' }], publication_venue_name_unified: 'Journal of Biomechanics' },
  { doc_id: 'd3', doi: '' }
];

/** A Sciverse whose calls are recorded: the search answers `search`, the record lookup `lookup` (one answer, or one per call). */
function sciverse(search: { status: number; data: any } = { status: 200, data: { hits: HITS } },
  lookup: { status: number; data: any } | Error | Array<{ status: number; data: any }> = { status: 200, data: { results: RECORDS } }) {
  const lookups = Array.isArray(lookup) ? [...lookup] : undefined;
  const calls: Array<{ path: string; body: any; token: string }> = [];
  const deps: SciverseDeps = {
    token: 'tok',
    post: async (path, body, token) => {
      calls.push({ path, body, token });
      if (path === '/agentic-search') return search;
      if (lookup instanceof Error) throw lookup;
      return lookups ? lookups.shift()! : (lookup as { status: number; data: any });
    }
  };
  return { deps, calls };
}

describe('searchSciverse', () => {
  it('maps passages to results with their paper, its record looked up by doc_id in one call, and a line to cite', async () => {
    const { deps, calls } = sciverse();
    const results = await searchSciverse({ query: 'mesh convergence', limit: 5 }, deps);
    expect(calls.map(call => call.path)).toEqual(['/agentic-search', '/meta-search']);
    expect(calls[0]).toEqual({ path: '/agentic-search', body: { query: 'mesh convergence', top_k: 5, filters: {} }, token: 'tok' });
    expect(calls[1].body).toEqual({
      filters: [{ field: 'doc_id', operator: 'FILTER_OP_IN', value: ['d1', 'd3', 'd4'] }],
      fields: ['doc_id', 'doi', 'title', 'author', 'publication_venue_name_unified'],
      page_size: 6
    });
    expect(results.map(result => [result.paper.doi, result.paper.metadataStatus])).toEqual([
      ['10.1016/j.jbiomech.2021.1', 'found'],
      [null, 'not_found'],
      [null, 'not_found']
    ]);
    expect(results[0]).toMatchObject({
      provider: 'sciverse',
      score: 0.91,
      text: 'The mesh was refined until the peak stress changed by less than 2%.',
      paper: {
        title: 'Mesh Convergence in Knee Models',
        authors: ['Jane Doe', 'John Smith'],
        url: 'https://doi.org/10.1016/j.jbiomech.2021.1',
        year: 2021,
        journal: 'Journal of Biomechanics',
        docId: 'd1'
      },
      snippet: { snippetKind: 'body', section: 'p. 5', snippetOffset: { start: 18432, sourceType: 'pdf' } },
      source: 'Jane Doe et al., 2021, Journal of Biomechanics · p. 5 · DOI 10.1016/j.jbiomech.2021.1'
    });
    expect(results[1].source).toBe('Ann Lee, 2016');
    expect(results[2].source).toBe('No year given');
  });

  it('sends the years as a filter and leaves out a passage whose year falls outside', async () => {
    const { deps, calls } = sciverse();
    const results = await searchSciverse({ query: 'q', limit: 5, year: '2018-' }, deps);
    expect(calls[0].body.filters).toEqual({ publication_published_year: { gte: 2018 } });
    expect(results.map(result => result.paper.title)).toEqual(['Mesh Convergence in Knee Models', 'No year given']);
    const ranged = sciverse();
    await searchSciverse({ query: 'q', year: '2019-2021' }, ranged.deps);
    expect(ranged.calls[0].body.filters).toEqual({ publication_published_year: { gte: 2019, lte: 2021 } });
  });

  it('keeps the passages when the record lookup fails or is refused, each marked as not looked up', async () => {
    for (const lookup of [new Error('socket hang up'), { status: 403, data: { code: 'PERMISSION_DENIED' } }]) {
      const results = await searchSciverse({ query: 'q' }, sciverse(undefined, lookup).deps);
      expect(results.map(result => result.paper.metadataStatus)).toEqual(['lookup_failed', 'lookup_failed', 'lookup_failed']);
      expect(results[0].paper).toMatchObject({ doi: null, title: 'mesh convergence in knee models', authors: ['doe, jane', 'smith, john', 'jane doe'] });
    }
  });

  it('asks for the DOI and title alone when the token may not read the authors or venue', async () => {
    const { deps, calls } = sciverse(undefined, [
      { status: 403, data: { code: 'PERMISSION_DENIED' } },
      { status: 200, data: { results: [{ doc_id: 'd1', doi: '10.1/x', title: 'Mesh Convergence in Knee Models' }] } }
    ]);
    const results = await searchSciverse({ query: 'q' }, deps);
    expect(calls.slice(1).map(call => call.body.fields)).toEqual([
      ['doc_id', 'doi', 'title', 'author', 'publication_venue_name_unified'],
      ['doc_id', 'doi', 'title']
    ]);
    expect(results[0].paper).toMatchObject({ doi: '10.1/x', metadataStatus: 'found', title: 'Mesh Convergence in Knee Models', journal: 'pubmed  |  journal of biomechanics' });
  });

  it('says what a refused token and a used-up quota mean, and finds nothing on EMPTY_RESULT', async () => {
    await expect(searchSciverse({ query: 'q' }, sciverse({ status: 401, data: { code: 'UNAUTHORIZED' } }).deps)).rejects.toThrow(
      /did not accept the token \(HTTP 401\): check SCIVERSE_API_TOKEN\. Get one at https:\/\/sciverse\.space\/tokens/
    );
    await expect(searchSciverse({ query: 'q' }, sciverse({ status: 429, data: {} }).deps)).rejects.toThrow(
      "Sciverse: this token reached its per-minute limit or its day's quota (HTTP 429); try again in a minute, or tomorrow if the day's quota is used up."
    );
    await expect(searchSciverse({ query: 'q' }, sciverse({ status: 400, data: { code: 'INVALID_REQUEST', message: 'bad top_k' } }).deps))
      .rejects.toThrow('Sciverse answered HTTP 400 (bad top_k)');
    const empty = sciverse({ status: 400, data: { code: 'EMPTY_RESULT' } });
    expect(await searchSciverse({ query: 'q' }, empty.deps)).toEqual([]);
    expect(empty.calls).toHaveLength(1);
  });
});

describe('planSnippetSources', () => {
  it('asks every source whose key is set, Sciverse first', () => {
    expect(planSnippetSources({}, { sciverse: true, semantic: true })).toEqual({ use: ['sciverse', 'semantic'], unkeyed: [] });
    expect(planSnippetSources({}, { sciverse: true, semantic: false })).toEqual({ use: ['sciverse'], unkeyed: [] });
    expect(planSnippetSources({}, { sciverse: false, semantic: true })).toEqual({ use: ['semantic'], unkeyed: [] });
  });

  it('fails without either key, recommending Sciverse', () => {
    expect(() => planSnippetSources({}, { sciverse: false, semantic: false })).toThrow(
      /needs an API key: Sciverse \(SCIVERSE_API_TOKEN\) or Semantic Scholar \(SEMANTIC_SCHOLAR_API_KEY\)\. Sciverse is recommended.*https:\/\/sciverse\.space\/tokens/
    );
  });

  it('takes the sources named, and names one asked for without its key', () => {
    expect(planSnippetSources({ sources: 'semantic' }, { sciverse: true, semantic: true })).toEqual({ use: ['semantic'], unkeyed: [] });
    expect(planSnippetSources({ sources: 'all' }, { sciverse: true, semantic: false })).toEqual({ use: ['sciverse'], unkeyed: ['semantic'] });
    expect(() => planSnippetSources({ sources: 'semantic' }, { sciverse: true, semantic: false })).toThrow(
      /needs an API key: Semantic Scholar \(SEMANTIC_SCHOLAR_API_KEY\)\. Get one at https:\/\/www\.semanticscholar\.org/
    );
    expect(() => planSnippetSources({ sources: 'litsense' }, { sciverse: true, semantic: true })).toThrow(
      'Unknown snippet source "litsense"; use sciverse, semantic or all.'
    );
  });
});

describe('searchSnippets', () => {
  const semanticResult = {
    score: 1,
    paper: { corpusId: '9', title: 'S2 paper', authors: [], openAccessInfo: {}, url: '', doi: '10.1/s2', pmid: null, year: 2020, journal: 'J', metadataStatus: 'found' as const },
    snippet: { text: 'The mesh was refined until the peak stress changed by less than 2%.', snippetKind: 'body', section: 'Methods', snippetOffset: {}, annotations: {} },
    text: 'The mesh was refined until the peak stress changed by less than 2%.',
    source: 'S2 paper'
  };
  const otherSemantic = { ...semanticResult, text: 'A second S2 passage.', snippet: { ...semanticResult.snippet, text: 'A second S2 passage.' } };

  function searchers(hasKey: boolean, semantic: () => Promise<any[]>) {
    return { semantic: { hasApiKey: () => hasKey, searchSnippets: semantic } } as any;
  }

  it('asks both at once, Sciverse first, a passage both found listed once', async () => {
    const outcome = await searchSnippets(searchers(true, async () => [semanticResult, otherSemantic]), { query: 'q', limit: 2 }, sciverse().deps);
    // Semantic Scholar's first passage is Sciverse's first too: listed once, under Sciverse.
    expect(outcome.results.map(r => [r.provider, r.text])).toEqual([
      ['sciverse', 'The mesh was refined until the peak stress changed by less than 2%.'],
      ['sciverse', 'Element size was halved in three steps.'],
      ['semantic', 'A second S2 passage.']
    ]);
    expect(outcome.counts).toEqual([
      { provider: 'sciverse', count: 2 },
      { provider: 'semantic', count: 1 }
    ]);
    expect(snippetHeadline(outcome)).toBe('Found 3 snippet(s) from 2 source(s). Report it by `summary`, line by line.');
    expect(snippetSummary(outcome)).toBe(
      'Sciverse (full texts, every field): 2\n' + 'Semantic Scholar (open-access papers, every field): 1'
    );
  });

  it('asks Sciverse alone with its token only, Semantic Scholar alone with its key only', async () => {
    const onlySciverse = await searchSnippets(searchers(false, async () => [semanticResult]), { query: 'q', limit: 1 }, sciverse().deps);
    expect(onlySciverse.counts).toEqual([{ provider: 'sciverse', count: 1 }]);
    const noToken = { ...sciverse().deps, token: '' };
    const onlySemantic = await searchSnippets(searchers(true, async () => [semanticResult]), { query: 'q' }, noToken);
    expect(onlySemantic.counts).toEqual([{ provider: 'semantic', count: 1 }]);
    await expect(searchSnippets(searchers(false, async () => []), { query: 'q' }, noToken)).rejects.toThrow(/needs an API key/);
  });

  it('reports a source that failed and keeps the other', async () => {
    const outcome = await searchSnippets(
      searchers(true, async () => [otherSemantic]),
      { query: 'q', limit: 1 },
      sciverse({ status: 429, data: {} }).deps
    );
    expect(outcome.results.map(r => r.provider)).toEqual(['semantic']);
    expect(snippetHeadline(outcome)).toBe(
      'Found 1 snippet(s) from 1 source(s); 1 could not be searched. Report it by `summary`, line by line.'
    );
    expect(snippetSummary(outcome)).toContain("Sciverse: not searched: Sciverse: this token reached its per-minute limit or its day's quota");
  });

  it('names a source asked for whose key is not set beside the other', async () => {
    const outcome = await searchSnippets(searchers(false, async () => []), { query: 'q', sources: 'all', limit: 1 }, sciverse().deps);
    expect(outcome.counts).toEqual([{ provider: 'sciverse', count: 1 }]);
    expect(snippetSummary(outcome)).toContain('Semantic Scholar: not searched: needs SEMANTIC_SCHOLAR_API_KEY.');
  });

  it('fails with every reason when no source answered', async () => {
    await expect(
      searchSnippets(searchers(true, async () => { throw new Error('HTTP 500'); }), { query: 'q' }, sciverse({ status: 401, data: {} }).deps)
    ).rejects.toThrow(/^Sciverse: Sciverse did not accept the token.*; Semantic Scholar: HTTP 500$/s);
  });
});
