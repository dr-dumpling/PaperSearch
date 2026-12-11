/**
 * One publisher's records through Crossref: its DOI prefix as a filter on a Crossref search
 * (ACM `10.1145`, SSRN `10.2139`, NBER `10.3386`, ...). The papers are Crossref's (title, authors,
 * abstract when the publisher deposits one, dates), relabelled with the route and a link to the
 * publisher's own page. The queue and the years are Crossref's (CrossrefSearcher, crossrefShared.ts).
 * Prefixes checked against Crossref's /prefixes on 2026-12-07.
 */

import { Paper } from '../models/Paper.js';
import { DownloadOptions, PaperSource, PlatformCapabilities, SearchOptions, searchInfoOf, withSearchInfo } from './PaperSource.js';
import { CrossrefSearcher } from './CrossrefSearcher.js';

export interface CrossrefRoute {
  /** The DOI prefix(es) that are this publisher's. */
  prefixes: string[];
  /** The publisher's page for a DOI; the DOI link when absent. */
  landing?: (doi: string) => string;
}

/** The publisher routes besides ACM (registry ids). */
export const CROSSREF_ROUTES: Record<string, CrossrefRoute> = {
  ssrn: { prefixes: ['10.2139'], landing: doi => `https://papers.ssrn.com/sol3/papers.cfm?abstract_id=${doi.match(/ssrn\.(\d+)/i)?.[1] || ''}` },
  nber: { prefixes: ['10.3386'], landing: doi => `https://www.nber.org/papers/${doi.split('/').pop() || ''}` },
  engrxiv: { prefixes: ['10.31224'] },
  techrxiv: { prefixes: ['10.36227'] },
  chemrxiv: { prefixes: ['10.26434'] },
  preprintsorg: { prefixes: ['10.20944'] },
  researchsquare: { prefixes: ['10.21203'] }
};

export class CrossrefPrefixSearcher extends PaperSource {
  constructor(
    id: string,
    private readonly route: CrossrefRoute,
    private readonly crossref: CrossrefSearcher = new CrossrefSearcher()
  ) {
    super(id, 'https://api.crossref.org/works');
  }

  getCapabilities(): PlatformCapabilities {
    return {
      search: true,
      download: false,
      fullText: false,
      citations: true,
      requiresApiKey: false,
      supportedOptions: ['maxResults', 'year', 'author', 'sortBy', 'sortOrder']
    };
  }

  async search(query: string, options: SearchOptions = {}): Promise<Paper[]> {
    const papers = await this.crossref.searchFiltered(query, options, this.route.prefixes.map(prefix => `prefix:${prefix}`));
    return withSearchInfo(papers.map(paper => this.relabel(paper)), searchInfoOf(papers) || {});
  }

  async downloadPdf(_paperId: string, _options: DownloadOptions = {}): Promise<string> {
    throw new Error(`${this.platformName} is searched through Crossref; download a paper by its DOI.`);
  }

  async readPaper(_paperId: string, _options: DownloadOptions = {}): Promise<string> {
    throw new Error(`${this.platformName} is searched through Crossref and has no full text here.`);
  }

  private relabel(paper: Paper): Paper {
    const doi = paper.doi || paper.paperId;
    const landing = this.route.landing?.(doi);
    return {
      ...paper,
      paperId: doi,
      source: this.platformName,
      url: landing && !/=$|\/$/.test(landing) ? landing : paper.url || `https://doi.org/${doi}`,
      extra: { ...paper.extra, accessMode: 'crossref-doi-prefix', crossrefPrefix: this.route.prefixes.join(',') }
    };
  }
}
