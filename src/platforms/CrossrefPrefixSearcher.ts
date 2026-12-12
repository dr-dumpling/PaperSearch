/**
 * One publisher's records through Crossref: its DOI prefix as a filter on a Crossref search
 * (ACM `10.1145`, SSRN `10.2139`, NBER `10.3386`, ...). The papers are Crossref's (title, authors,
 * abstract when the publisher deposits one, dates), relabelled with the route and a link to the
 * publisher's own page. The queue and the years are Crossref's (CrossrefSearcher, crossrefShared.ts).
 * Prefixes checked against Crossref's /prefixes on 2026-12-07.
 */

import { Paper, PaperFactory } from '../models/Paper.js';
import { DownloadOptions, PaperSource, PlatformCapabilities, SearchOptions, orderPool, searchInfoOf, withSearchInfo } from './PaperSource.js';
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

/** A preprint's version at the end of its DOI: TechRxiv and Preprints.org `.v1`, ChemRxiv `-v2`, Research Square `/v1`. */
const VERSION = /([./-])v(\d+)$/i;

/**
 * One paper for the versions of a preprint, in the place the first one listed had (2026-12-12: TechRxiv, ChemRxiv,
 * Preprints.org and Research Square listed v1 and v2 as two papers): the latest version's record, first published
 * when its first version was posted, with every version's DOI in `extra.versions`. `merged`: the records merged in.
 */
export function mergeVersions(papers: Paper[]): { papers: Paper[]; merged: number } {
  const doiOf = (paper: Paper) => (paper.doi || paper.paperId).toLowerCase();
  const number = (paper: Paper) => Number(doiOf(paper).match(VERSION)?.[2] || 0);
  const works = new Map<string, Paper[]>();
  for (const paper of papers) {
    const key = doiOf(paper).replace(VERSION, '');
    works.set(key, [...(works.get(key) || []), paper]);
  }
  const out = [...works.values()].map(versions => {
    if (versions.length === 1) return versions[0];
    const latest = versions.reduce((a, b) => (number(b) > number(a) ? b : a));
    const first = versions.map(version => version.publishedDate).filter((date): date is Date => Boolean(date))
      .sort((a, b) => a.getTime() - b.getTime())[0] ?? null;
    const dois = [...versions].sort((a, b) => number(a) - number(b)).map(version => version.doi || version.paperId);
    return { ...latest, publishedDate: first, year: first?.getUTCFullYear() ?? latest.year, extra: { ...latest.extra, versions: dois } };
  });
  return { papers: out, merged: papers.length - out.length };
}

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
      supportedOptions: ['maxResults', 'year', 'author', 'journal', 'sortBy', 'sortOrder']
    };
  }

  async search(query: string, options: SearchOptions = {}): Promise<Paper[]> {
    let papers: Paper[];
    try {
      papers = await this.crossref.searchFiltered(query, options, this.route.prefixes.map(prefix => `prefix:${prefix}`));
    } catch (error) {
      // Said as this source's (through crossref), not Crossref's own failure.
      this.handleHttpError(error, 'search');
    }
    const { papers: works, merged } = mergeVersions(papers.map(paper => this.relabel(paper)));
    const info = searchInfoOf(papers) || {};
    // A merged paper is dated by its first version: in the order asked for again (the newest list was out of order).
    const ordered = merged && (options.sortBy === 'date' || options.sortBy === 'citations')
      ? orderPool(works, options.sortBy, options.sortOrder === 'asc') : works;
    return withSearchInfo(ordered, { ...info, ...(merged ? { merged: (info.merged || 0) + merged } : {}) });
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
    const { articleTypeApproximate: _rough, preprint: _preprint, ...rest } = paper;
    return {
      ...rest,
      ...PaperFactory.kindOf(paper.publicationTypes, this.platformName),
      paperId: doi,
      source: this.platformName,
      url: landing && !/=$|\/$/.test(landing) ? landing : paper.url || `https://doi.org/${doi}`,
      extra: { ...paper.extra, accessMode: 'crossref-doi-prefix', crossrefPrefix: this.route.prefixes.join(',') }
    };
  }
}
