import { describe, expect, it } from '@jest/globals';
import { PaperFactory } from '../../src/models/Paper.js';
import { withSearchInfo } from '../../src/platforms/PaperSource.js';
import {
  dedupePapers,
  failureReason,
  parseSourceList,
  searchMultipleSources,
  selectSources
} from '../../src/capabilities/metadata-search/MultiSourceSearchService.js';

const searchers = {
  crossref: {},
  openalex: {},
  pubmed: {},
  pmc: {},
  europepmc: {},
  biorxiv: {},
  medrxiv: {},
  semantic: {},
  iacr: {},
  core: {},
  openaire: {},
  googlescholar: {},
  scholar: {},
  scihub: {},
  sciencedirect: {},
  webofscience: {},
  wos: {},
  springer: {},
  springerlink: {},
  scopus: {},
  unpaywall: {},
  dblp: {},
  ieee: {},
  acm: {},
  usenix: {},
  openreview: {}
} as any;

describe('MultiSourceSearchService', () => {
  describe('parseSourceList', () => {
    it('defaults to crossref for empty source lists', () => {
      expect(parseSourceList(undefined, searchers)).toEqual(['crossref']);
    });

    it('uses all registered search sources for all', () => {
      const sources = parseSourceList('all', searchers);

      expect(sources).toEqual([
        'crossref',
        'openalex',
        'pubmed',
        'pmc',
        'europepmc',
        'biorxiv',
        'medrxiv',
        'semantic',
        'iacr',
        'core',
        'openaire',
        'webofscience',
        'sciencedirect',
        'springer',
        'scopus',
        'ieee',
        'acm',
        'openreview'
      ]);
      // DOI look-ups only (Sci-Hub, Unpaywall) and DBLP behind its bot check (with USENIX) are not in `all`.
      expect(sources).not.toEqual(expect.arrayContaining(['scihub']));
      expect(sources).not.toContain('unpaywall');
      expect(sources).not.toContain('dblp');
      expect(sources).not.toContain('usenix');
      expect(sources).not.toContain('wos');
      expect(sources).not.toContain('scholar');
      expect(sources).not.toContain('googlescholar');
      expect(sources).not.toContain('springerlink');
      expect(sources).not.toContain('wiley');
    });

    it('normalizes aliases, removes duplicates, and drops unknown sources', () => {
      expect(parseSourceList('crossref,europe_pmc,pubmed_central,crossref,unknown', searchers)).toEqual([
        'crossref',
        'europepmc',
        'pmc'
      ]);
    });

    it('normalizes new registry aliases', () => {
      expect(parseSourceList('springerlink,google_scholar', searchers)).toEqual([
        'springer',
        'googlescholar'
      ]);
    });

    it('expands the no-key bundle while preserving real source identities', () => {
      expect(parseSourceList('no-key', searchers)).toEqual([
        'crossref',
        'pubmed',
        'europepmc',
        'openreview'
      ]);
      expect(parseSourceList('free,crossref', searchers)).toEqual([
        'crossref',
        'pubmed',
        'europepmc',
        'openreview'
      ]);
    });
  });

  describe('subject groups and keys not set', () => {
    const everyone = new Proxy({}, { has: () => true }) as any;

    it('expands a subject group, by its name or an alias, to its sources', () => {
      expect(parseSourceList('economics', everyone)).toEqual(['econbiz', 'ssrn', 'nber', 'openalex', 'arxiv', 'crossref']);
      expect(parseSourceList('finance', everyone)).toEqual(parseSourceList('economics', everyone));
      expect(parseSourceList('education,eric', everyone)).toEqual(['eric', 'edarxiv', 'openalex', 'crossref', 'doaj']);
    });

    it('leaves out a member whose key is not set and says so; a source named alone that only needs an optional key is still tried', () => {
      expect(selectSources('engineering', everyone, {})).toEqual({
        search: ['openalex', 'crossref', 'osti', 'arxiv', 'engrxiv', 'techrxiv', 'doaj'],
        notConfigured: ['ieee']
      });
      expect(selectSources('engineering', everyone, { IEEE_API_KEY: 'k' }).notConfigured).toEqual([]);
      expect(selectSources('cs', everyone, {}).notConfigured).toEqual(['semantic']);
      expect(selectSources('semantic,scopus', everyone, {})).toEqual({ search: ['semantic'], notConfigured: ['scopus'] });
    });

    it('reports the total first, then each source and which papers it took; a source without its key is left out', async () => {
      const paper = (source: string) => PaperFactory.create({ paperId: source, title: `${source} paper`, doi: `10.1000/${source}`, source });
      const localSearchers = {
        osti: { search: async () => withSearchInfo([paper('osti')], { hits: 2241 }) },
        openalex: { search: async () => withSearchInfo([paper('openalex')], { hits: 24214 }) },
        crossref: { search: async () => [paper('crossref')] },
        doaj: { search: async () => { throw new Error('doaj: Rate limit exceeded. Please wait before making more requests.'); } },
        ieee: {}
      } as any;

      const result = await searchMultipleSources(localSearchers, 'q', 'osti,openalex,crossref,doaj,ieee', { maxResults: 1 }, 1000, {});

      expect(result.not_configured).toEqual(['ieee']);
      expect(result.not_configured_keys).toEqual({ ieee: ['IEEE_API_KEY'] });
      expect(result.sources_used).toEqual(['osti', 'openalex', 'crossref', 'doaj']);
      expect(result.source_details.ieee).toEqual({ returned: 0, hits: null, hits_kind: 'unknown', more: false, not_configured: true });
      expect(result.summary.split('\n')).toEqual([
        '3 papers after merging duplicates, from 3 source(s).',
        'OSTI.gov: 2241 matches; took the newest 1; 2240 more match; raise --max-results (up to 100) or narrow --from/--to',
        'OpenAlex: 24214 matches; took the top 1 by relevance; 24213 more match; raise --max-results (up to 100) or narrow --from/--to',
        'Crossref: took the top 1 by relevance',
        'Could not search: DOAJ (rate limited); it can be searched again on its own later.',
        'Each source gave up to 1; more can be fetched on request, up to 100 per source.'
      ]);
      expect(result.summary).not.toMatch(/IEEE|key/i);
    });

    it('says which papers a source took: the order asked for where the source takes it, its own order elsewhere', async () => {
      const paper = (n: number) => PaperFactory.create({ paperId: `p${n}`, title: `paper ${n}`, doi: `10.1000/p${n}`, source: 'pubmed' });
      const localSearchers = {
        pubmed: { search: async () => withSearchInfo([paper(1), paper(2)], { hits: 2 }) },
        crossref: { search: async () => [paper(3)] },
        openalex: { search: async () => withSearchInfo([paper(4)], { hits: 50 }) },
        eric: { search: async () => withSearchInfo([paper(5)], { hits: 40 }) },
        osti: { search: async () => withSearchInfo([paper(6)], { hits: 30 }) }
      } as any;

      const byDate = await searchMultipleSources(localSearchers, 'q', 'pubmed,crossref,openalex,eric,osti', { maxResults: 5, sortBy: 'date' }, 1000, {});
      expect(byDate.summary.split('\n').slice(1, 6)).toEqual([
        'PubMed: 2 matches; took all 2',
        'Crossref: took the newest 1',
        'OpenAlex: 50 matches; took the newest 1; 49 more match; raise --max-results (up to 100) or narrow --from/--to',
        // ERIC cannot list the newest first: it says what it did.
        // ERIC cannot list the newest first: said (2026-12-12); OSTI lists them so whatever is asked.
        'ERIC: 40 matches; took the top 1 by relevance; sorting by date not applied; 39 more match; raise --max-results (up to 100) or narrow --from/--to',
        'OSTI.gov: 30 matches; took the newest 1; 29 more match; raise --max-results (up to 100) or narrow --from/--to'
      ]);

      const cited = await searchMultipleSources(localSearchers, 'q', 'crossref,openalex,osti', { maxResults: 5, sortBy: 'citations' }, 1000, {});
      expect(cited.summary.split('\n').slice(1, 4)).toEqual([
        'Crossref: took the 1 most cited',
        'OpenAlex: 50 matches; took the 1 most cited; 49 more match; raise --max-results (up to 100) or narrow --from/--to',
        // OSTI takes no other order than the newest, and says so (2026-12-12).
        'OSTI.gov: 30 matches; took the newest 1; sorting by citations not applied; 29 more match; raise --max-results (up to 100) or narrow --from/--to'
      ]);
    });

    it('says why a source failed in a few words', () => {
      expect(failureReason('semantic', 'semantic: Rate limit exceeded. Please wait before making more requests.')).toBe('rate limited');
      expect(failureReason('europepmc', 'europepmc search timed out after 75000ms')).toBe('timed out');
      expect(failureReason('dblp', 'dblp search failed: DBLP answered with a bot check page instead of results; it cannot be searched from here now')).toBe('bot check page');
      expect(failureReason('openalex', "openalex: today's free allowance is used up (about 100 searches a day without a key)"))
        .toBe("today's free allowance is used up (about 100 searches a day without a key)");
    });
  });

  describe('dedupePapers', () => {
    it('takes a record without a DOI for the same work when title, year and an author agree (OpenAIRE lists one work by DOI, PMID and PMCID)', () => {
      const title = 'Environmental health impacts of microplastics exposure on structural organization';
      const papers = [
        PaperFactory.create({ paperId: '35202683', title, authors: ['Richard Bernhart, Owen', 'Yu Bon, Man'], year: 2022, source: 'openaire' }),
        PaperFactory.create({ paperId: 'S00489', title, authors: ['Xi, Yang', 'Yu Bon, Man'], doi: '10.1016/j.scitotenv.2022.154025', year: 2022, source: 'openaire' }),
        PaperFactory.create({ paperId: '10.1016/x', title: title.toUpperCase() + '.', authors: ['Xi Yang'], doi: '10.1016/j.scitotenv.2022.154025', year: 2022, source: 'openaire' }),
        // Same title, but another DOI, another year, or no author in common: other works.
        PaperFactory.create({ paperId: 'b', title, authors: ['Yu Bon, Man'], doi: '10.1000/other', year: 2022, source: 'crossref' }),
        PaperFactory.create({ paperId: 'c', title, authors: ['Yu Bon, Man'], year: 2019, source: 'core' }),
        PaperFactory.create({ paperId: 'd', title, authors: ['Someone Else'], year: 2022, source: 'core' })
      ];

      const deduped = dedupePapers(papers);

      expect(deduped.map(paper => paper.paperId)).toEqual(['S00489', 'b', 'c', 'd']);
    });

    it('deduplicates by DOI before falling back to title and authors', () => {
      const papers = [
        PaperFactory.create({
          paperId: 'crossref-1',
          title: 'Shared DOI',
          authors: ['A Author'],
          doi: '10.1000/example',
          source: 'crossref'
        }),
        PaperFactory.create({
          paperId: 'openalex-1',
          title: 'Shared DOI from OpenAlex',
          authors: ['Other Author'],
          doi: '10.1000/EXAMPLE',
          source: 'openalex'
        }),
        PaperFactory.create({
          paperId: 'pmc-1',
          title: 'Same Title',
          authors: ['B Author'],
          source: 'pmc'
        }),
        PaperFactory.create({
          paperId: 'europepmc-1',
          title: 'Same Title',
          authors: ['B Author'],
          source: 'europepmc'
        })
      ];

      const deduped = dedupePapers(papers);

      expect(deduped).toHaveLength(2);
      expect(deduped.map(paper => paper.paperId)).toEqual(['crossref-1', 'pmc-1']);
    });
  });

  describe('searchMultipleSources', () => {
    it('skips failed and timed-out sources while returning successful results', async () => {
      const successfulPaper = PaperFactory.create({
        paperId: 'crossref-1',
        title: 'Working Source',
        doi: '10.1000/working',
        source: 'crossref'
      });
      const localSearchers = {
        crossref: {
          search: async () => [successfulPaper]
        },
        openalex: {
          search: async () => {
            throw new Error('OpenAlex temporary failure');
          }
        },
        pubmed: {
          search: () => new Promise(() => undefined)
        }
      } as any;

      const result = await searchMultipleSources(
        localSearchers,
        'test query',
        'crossref,openalex,pubmed',
        { maxResults: 1 },
        5
      );

      expect(result.total).toBe(1);
      expect(result.papers[0].title).toBe('Working Source');
      expect(result.source_results.crossref).toBe(1);
      expect(result.source_results.openalex).toBe(0);
      expect(result.source_results.pubmed).toBe(0);
      expect(result.failed_sources).toEqual(['openalex', 'pubmed']);
      expect(result.errors.openalex).toContain('temporary failure');
      expect(result.errors.pubmed).toContain('timed out');
      expect(result.warnings).toHaveLength(2);
    });

    it('says per source what it returned against what it matched, or why it failed', async () => {
      const paper = (source: string, n: number) => PaperFactory.create({
        paperId: `${source}-${n}`, title: `${source} paper ${n}`, doi: `10.1000/${source}.${n}`, source
      });
      const localSearchers = {
        pubmed: { search: async () => withSearchInfo([paper('pubmed', 1), paper('pubmed', 2)], { hits: 215, queryRun: 'q[MeSH Terms]', unread: 1 }) },
        crossref: { search: async () => withSearchInfo([paper('crossref', 1), paper('crossref', 2)], { hits: 753832 }) },
        openreview: { search: async () => [paper('openreview', 1)] },
        europepmc: { search: async () => { throw new Error('Europe PMC answered 503'); } }
      } as any;

      const result = await searchMultipleSources(localSearchers, 'q', 'pubmed,crossref,openreview,europepmc', { maxResults: 2 });

      expect(result.source_details.pubmed).toEqual({ returned: 2, hits: 215, hits_kind: 'exact', order: 'relevance', more: true, query_run: 'q[MeSH Terms]', unread: 1,
        more_available: 212 });
      // A relevance list's own total says nothing about how many papers are relevant.
      expect(result.source_details.crossref).toEqual({ returned: 2, hits: null, hits_kind: 'ranked', order: 'relevance', more: true });
      expect(result.source_details.openreview).toEqual({ returned: 1, hits: null, hits_kind: 'unknown', order: 'unknown', more: false });
      expect(result.source_details.europepmc).toMatchObject({ returned: 0, hits: null, more: false, error: 'Europe PMC answered 503' });
      expect(result.truncated).toBe(true);
      expect(result.summary).toBe([
        '5 papers after merging duplicates, from 3 source(s).',
        'PubMed: 215 matches; took the top 2 by relevance, 1 could not be read; 212 more match; raise --max-results (up to 100) or narrow --from/--to',
        'Crossref: took the top 2 by relevance',
        'OpenReview: took the first 1 it lists',
        'Could not search: Europe PMC (Europe PMC answered 503); it can be searched again on its own later.',
        'Each source gave up to 2; more can be fetched on request, up to 100 per source.'
      ].join('\n'));
    });

    it('waits longer for Europe PMC, which is slow at times', async () => {
      const slow = PaperFactory.create({ paperId: 'PMID:1', title: 'Slow but there', doi: '10.1000/slow', source: 'europepmc' });
      const localSearchers = {
        europepmc: { search: () => new Promise(resolve => setTimeout(() => resolve([slow]), 40)) },
        pubmed: { search: () => new Promise(() => undefined) }
      } as any;

      const result = await searchMultipleSources(localSearchers, 'q', 'europepmc,pubmed', { maxResults: 5 }, 5);

      expect(result.source_results.europepmc).toBe(1);
      expect(result.errors.pubmed).toContain('timed out after 5ms');
    });
  });
});
