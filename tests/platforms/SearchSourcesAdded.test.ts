import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { searchInfoOf } from '../../src/platforms/PaperSource.js';
import { MetadataOnlySource } from '../../src/platforms/MetadataOnlySource.js';
import { OSTISearcher } from '../../src/platforms/OSTISearcher.js';
import { EconBizSearcher } from '../../src/platforms/EconBizSearcher.js';
import { ERICSearcher } from '../../src/platforms/ERICSearcher.js';
import { DOAJSearcher } from '../../src/platforms/DOAJSearcher.js';
import { HALSearcher } from '../../src/platforms/HALSearcher.js';
import { OSFPreprintsSearcher } from '../../src/platforms/OSFPreprintsSearcher.js';
import { CrossrefSearcher } from '../../src/platforms/CrossrefSearcher.js';
import { CROSSREF_ROUTES, CrossrefPrefixSearcher } from '../../src/platforms/CrossrefPrefixSearcher.js';
import { ACMSearcher } from '../../src/platforms/ACMSearcher.js';
import { OpenAlexSearcher, openAlexAllowanceSpent } from '../../src/platforms/OpenAlexSearcher.js';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { releaseSlot, takeSlot } from '../../src/platforms/crossrefShared.js';

/** The keyword sources added on 2026-12-07 for engineering, economics, education, the humanities and social science. */
describe('sources added for the subjects PaperSearch did not cover', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  const answer = (data: unknown, headers: Record<string, string> = {}) =>
    jest.fn(async (..._args: any[]) => ({ status: 200, data, headers }));

  it('joins plain words by AND for a source that would match any one, and leaves a written query alone', () => {
    expect(MetadataOnlySource.allWords('flipped classroom')).toBe('flipped AND classroom');
    expect(MetadataOnlySource.allWords('"flipped classroom"')).toBe('"flipped classroom"');
    expect(MetadataOnlySource.allWords('flipped OR inverted')).toBe('flipped OR inverted');
    expect(MetadataOnlySource.allWords('title:flipped classroom')).toBe('title:flipped classroom');
    expect(MetadataOnlySource.allWords('COVID-19: outcomes')).toBe('COVID-19 AND outcomes');
  });

  it('OSTI: years and author as its parameters, the total from X-Total-Count, names without affiliations', async () => {
    const searcher = new OSTISearcher();
    const get = answer([{
      osti_id: '3943097', title: 'Vent gas in thermal runaway', authors: ['Qatramez, Ala E. [Univ. of Memphis]'],
      doi: '10.1016/j.ijheatmasstransfer.2026.129463', publication_date: '2026-12-15T00:00:00Z', journal_name: 'Int J Heat Mass Transfer',
      product_type: 'Journal Article', links: [{ rel: 'citation', href: 'https://www.osti.gov/biblio/3943097' }]
    }], { 'x-total-count': '2241' });
    (searcher as any).client = { get };

    const papers = await searcher.search('lithium battery thermal runaway', { year: '2018-2019', author: 'Qatramez', maxResults: 5 });

    expect((get.mock.calls[0][1] as any).params).toMatchObject({
      q: 'lithium battery thermal runaway', rows: 5, publication_date_start: '01/01/2018', publication_date_end: '12/31/2019', author: 'Qatramez'
    });
    expect(papers[0]).toMatchObject({ source: 'osti', authors: ['Qatramez, Ala E.'], year: 2026, url: 'https://www.osti.gov/biblio/3943097' });
    expect(searchInfoOf(papers)).toEqual({ hits: 2241 });
  });

  it('EconBiz: years and a person inside the query; DOI from its links', async () => {
    const searcher = new EconBizSearcher();
    const get = answer({ hits: { total: 35, hits: [{
      id: '10016063897', title: 'Firm connection and equity return predictability', person: ['Wu, Mian', 'Huang, Wenli'], date: ['2026'],
      identifier_url: ['https://doi.org/10.1016/j.bar.2024.101436'], isPartOf: ['The British accounting review ; 58.2026, 2, 1-30']
    }] } });
    (searcher as any).client = { get };

    const papers = await searcher.search('stock return predictability', { year: '2024-', author: 'Huang' });

    const q = (get.mock.calls[0][1] as any).params.q;
    expect(q).toBe(`(stock return predictability) date:[2024 TO ${new Date().getFullYear()}] person:"Huang"`);
    expect(papers[0]).toMatchObject({ doi: '10.1016/j.bar.2024.101436', journal: 'The British accounting review', year: 2026 });
    expect(searchInfoOf(papers)).toEqual({ hits: 35 });
  });

  it('ERIC: all words, a year range in its syntax, the record page and a report PDF', async () => {
    const searcher = new ERICSearcher();
    const get = answer({ response: { numFound: 371, docs: [
      { id: 'ED123456', title: 'A flipped classroom report', author: ['Doe, Jane'], publicationdateyear: 2019, e_fulltextauth: 1 }
    ] } });
    (searcher as any).client = { get };

    const papers = await searcher.search('flipped classroom', { year: '2018-2019' });

    expect((get.mock.calls[0][1] as any).params.search).toBe('(flipped AND classroom) AND publicationdateyear:[2018 TO 2019]');
    expect(papers[0]).toMatchObject({ url: 'https://eric.ed.gov/?id=ED123456', pdfUrl: 'https://files.eric.ed.gov/fulltext/ED123456.pdf', year: 2019 });
    expect(searchInfoOf(papers)).toEqual({ hits: 371 });
  });

  it('DOAJ: the query in the path with the year as a field', async () => {
    const searcher = new DOAJSearcher();
    const get = answer({ total: 72, results: [{ id: 'abc', bibjson: {
      title: 'Fire suppression of lithium batteries', year: '2023', month: '08', author: [{ name: 'Qiqi Yang' }],
      identifier: [{ type: 'doi', id: '10.3390/batteries12080305' }], journal: { title: 'Batteries' },
      link: [{ type: 'fulltext', url: 'https://www.mdpi.com/x', content_type: 'text/html' }]
    } }] });
    (searcher as any).client = { get };

    const papers = await searcher.search('lithium battery', { year: '2023' });

    expect(get.mock.calls[0][0]).toBe(`/search/articles/${encodeURIComponent('(lithium battery) AND bibjson.year:2023')}`);
    expect(papers[0]).toMatchObject({ doi: '10.3390/batteries12080305', journal: 'Batteries', url: 'https://doaj.org/article/abc', pdfUrl: '' });
    expect(searchInfoOf(papers)).toEqual({ hits: 72 });
  });

  it('HAL: all words, the filters as one fq (an array would go as fq[])', async () => {
    const searcher = new HALSearcher();
    const get = answer({ response: { numFound: 10, docs: [{
      halId_s: 'hal-01863187', title_s: ['Thermal runaway of aged batteries'], authFullName_s: ['Guy Marlair'],
      producedDate_s: '2018-07-01', producedDateY_i: 2018, doiId_s: '10.1016/j.jpowsour.2018.07.094', uri_s: 'https://hal.science/hal-01863187'
    }] } });
    (searcher as any).client = { get };

    const papers = await searcher.search('thermal runaway', { year: '2018-2020', author: 'Marlair' });

    expect((get.mock.calls[0][1] as any).params).toMatchObject({
      q: 'thermal runaway', 'q.op': 'AND', fq: 'producedDateY_i:[2018 TO 2020] AND authFullName_t:"Marlair"'
    });
    expect(papers[0]).toMatchObject({ paperId: 'hal-01863187', source: 'hal', year: 2018 });
    expect(searchInfoOf(papers)).toEqual({ hits: 10 });
  });

  it('OSF Preprints: one server is a publisher filter, years a list; the preprint DOI kept', async () => {
    const searcher = new OSFPreprintsSearcher('lawarxiv');
    const get = answer({ meta: { total: 8 }, data: [{
      '@id': 'https://osf.io/abcd1', title: [{ '@value': 'The Right to Explanation, Explained' }],
      identifier: [{ '@value': 'https://doi.org/10.31228/osf.io/abcd1' }, { '@value': 'https://osf.io/abcd1' }],
      dateCreated: [{ '@value': '2018-06-19' }], creator: [{ name: [{ '@value': 'Jane Doe' }] }],
      publisher: [{ name: [{ '@value': 'LawArXiv' }] }]
    }] });
    (searcher as any).client = { get };

    const papers = await searcher.search('data protection GDPR', { year: '2017-2019' });

    expect((get.mock.calls[0][1] as any).params).toMatchObject({
      cardSearchText: 'data protection GDPR',
      'cardSearchFilter[resourceType]': 'Preprint',
      'cardSearchFilter[publisher]': 'https://osf.io/preprints/lawarxiv',
      'cardSearchFilter[dateCreated]': '2017,2018,2019'
    });
    expect(papers[0]).toMatchObject({ source: 'lawarxiv', doi: '10.31228/osf.io/abcd1', journal: 'LawArXiv', year: 2018 });
    expect(searchInfoOf(papers)).toEqual({ hits: 8 });
  });

  it('a publisher route is a Crossref search with its DOI prefix, relabelled; ACM reads an open range of years', async () => {
    const crossref = new CrossrefSearcher();
    const get = jest.fn(async (..._args: any[]) => ({ status: 200, data: { message: { items: [{
      DOI: '10.2139/ssrn.4501234', title: ['Machine learning and return predictability'], author: [{ given: 'A', family: 'B' }],
      type: 'posted-content', published: { 'date-parts': [[2023, 6, 1]] }
    }] } } }));
    (crossref as any).client = { get };

    const ssrn = new CrossrefPrefixSearcher('ssrn', CROSSREF_ROUTES.ssrn, crossref);
    const papers = await ssrn.search('return predictability', { maxResults: 5 });
    expect((get.mock.calls[0][1] as any).params.filter).toMatch(/^prefix:10\.2139,type:journal-article,/);
    expect(papers[0]).toMatchObject({ source: 'ssrn', paperId: '10.2139/ssrn.4501234',
      url: 'https://papers.ssrn.com/sol3/papers.cfm?abstract_id=4501234' });

    await new ACMSearcher(crossref).search('graph neural network', { year: '2018-', maxResults: 5 });
    expect((get.mock.calls[1][1] as any).params.filter).toMatch(/^prefix:10\.1145,from-pub-date:2018,type:journal-article,/);

    // The newest first: nothing dated later than today (Crossref has records dated 2117, and issues still
    // to come), chosen from its top papers by relevance (tests/platforms/SearchReleaseTest092.test.ts).
    await crossref.search('graph neural network', { sortBy: 'date', maxResults: 5 });
    expect((get.mock.calls[2][1] as any).params).toMatchObject({ sort: 'relevance', query: 'graph neural network' });
    expect((get.mock.calls[2][1] as any).params.filter).toMatch(new RegExp(`^until-pub-date:${new Date().toISOString().slice(0, 10)},type:`));
  });

  it('Crossref: peer reviews, figure DOIs and grants are not listed as papers', async () => {
    const crossref = new CrossrefSearcher();
    const record = (doi: string, type: string) => ({ DOI: doi, title: [`Title ${doi}`], type, published: { 'date-parts': [[2024]] } });
    const get = jest.fn(async (..._args: any[]) => ({ status: 200, data: { message: { items: [
      record('10.1/review', 'peer-review'), record('10.1/paper', 'journal-article'), record('10.1/fig', 'component'),
      record('10.1/grant', 'grant'), record('10.1/pre', 'posted-content')
    ] } } }));
    (crossref as any).client = { get };

    const papers = await crossref.search('social media depression', { maxResults: 5 });

    expect(papers.map(paper => paper.doi)).toEqual(['10.1/paper', '10.1/pre']);
    // Asked of Crossref by type now (SearchReleaseTest092.test.ts): no extra rows; the few that still come back are left out here.
    expect((get.mock.calls[0][1] as any).params.rows).toBe(5);
  });

  it('Crossref: three places on this computer, shared by every PaperSearch; one left by an ended process is taken back', () => {
    const dir = mkdtempSync(join(tmpdir(), 'crossref-slots-'));
    try {
      const held = [takeSlot(dir, 3), takeSlot(dir, 3), takeSlot(dir, 3)];
      expect(held.every(Boolean)).toBe(true);
      expect(takeSlot(dir, 3)).toBeNull();
      releaseSlot(held[1]);
      expect(takeSlot(dir, 3)).toBe(held[1]);
      // A process that has ended (no such pid) left its place behind.
      writeFileSync(held[0] as string, `999999999 ${Date.now()}`);
      expect(takeSlot(dir, 3)).toBe(held[0]);
      // One held too long is taken back too.
      writeFileSync(held[2] as string, `${process.pid} ${Date.now() - 10 * 60_000}`);
      expect(takeSlot(dir, 3)).toBe(held[2]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('the newest first, where the source can list them so (checked on each API, 2026-12-07)', async () => {
    const empty = { response: { numFound: 0, docs: [] }, total: 0, results: [], hits: { total: 0, hits: [] }, meta: { total: 0 }, data: [] };
    const sent: Record<string, any> = {};
    for (const [name, searcher] of [['hal', new HALSearcher()], ['econbiz', new EconBizSearcher()], ['osf', new OSFPreprintsSearcher('osf')], ['doaj', new DOAJSearcher()]] as const) {
      const get = answer(empty);
      (searcher as any).client = { get };
      await searcher.search('climate change', { maxResults: 5, sortBy: 'date' });
      sent[name] = (get.mock.calls[0][1] as any).params;
    }
    expect(sent.hal.sort).toBe('producedDate_tdate desc');
    expect(sent.econbiz.sort).toBe('date desc');
    expect(sent.osf.sort).toBe('-dateCreated');
    expect(sent.doaj.sort).toBe('index.date:desc');

    // ERIC and OSTI are not asked: neither takes another order.
    for (const searcher of [new ERICSearcher(), new OSTISearcher()]) {
      const get = answer(empty);
      (searcher as any).client = { get };
      await searcher.search('climate change', { maxResults: 5, sortBy: 'date' });
      expect((get.mock.calls[0][1] as any).params.sort).toBeUndefined();
    }
  });

  it('OpenAlex: the newest or the most cited match the title and abstract, with the years in the same filter', async () => {
    const searcher = new OpenAlexSearcher();
    const get = jest.fn(async (..._args: any[]) => ({ data: { meta: { count: 3637 }, results: [] } }));
    (searcher as any).client = { get };

    await searcher.search('stock return predictability', { sortBy: 'citations', year: '2000-2010' });
    await searcher.search('stock return predictability', {});

    expect((get.mock.calls[0][1] as any).params).toMatchObject({
      sort: 'cited_by_count:desc',
      filter: 'title_and_abstract.search:stock return predictability,from_publication_date:2000-01-01,to_publication_date:2010-12-31'
    });
    expect((get.mock.calls[0][1] as any).params.search).toBeUndefined();
    expect((get.mock.calls[1][1] as any).params).toMatchObject({ search: 'stock return predictability' });
  });

  it('OpenAlex: a refusal with nothing left of the day is said as the day\'s allowance, not a bare rate limit', () => {
    const spent = openAlexAllowanceSpent({ response: { status: 429, headers: { 'x-ratelimit-remaining-usd': '0' } } });
    expect(spent).toMatch(/free allowance is used up/);
    expect(openAlexAllowanceSpent({ response: { status: 429, headers: { 'x-ratelimit-remaining-usd': '0.05' } } })).toBeUndefined();
    expect(openAlexAllowanceSpent({ response: { status: 503, headers: {} } })).toBeUndefined();
  });
});
