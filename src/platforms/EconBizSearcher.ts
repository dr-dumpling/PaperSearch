/**
 * EconBiz (ZBW, German National Library of Economics): economics and business, with working papers;
 * 10.5 million records. Public JSON API, no key, no quota at present; not to be used to copy the
 * index at large: https://api.econbiz.de/doc. Every word must match; years and a person go into the query.
 */

import { Paper, PaperFactory } from '../models/Paper.js';
import { SearchOptions, hasAuthor, withSearchInfo } from './PaperSource.js';
import { MetadataOnlySource } from './MetadataOnlySource.js';

interface EconBizHit {
  id?: string;
  title?: string;
  person?: string[];
  creator?: string[];
  contributor?: string[];
  date?: string[];
  identifier_url?: string[];
  isPartOf?: string[];
  subject?: string[];
  type?: string;
  type_genre?: string[];
  abstract?: string | string[];
}

export class EconBizSearcher extends MetadataOnlySource {
  protected readonly options: (keyof SearchOptions)[] = ['maxResults', 'year', 'author', 'sortBy'];

  constructor() {
    super('econbiz', 'https://api.econbiz.de/v1');
  }

  async search(query: string, options: SearchOptions = {}): Promise<Paper[]> {
    try {
      const parts = [`(${query})`];
      const years = MetadataOnlySource.years(options.year);
      if (years) parts.push(`date:[${years[0]} TO ${years[1]}]`);
      if (options.author) parts.push(`person:"${options.author.replace(/"/g, '')}"`);
      const params = { q: parts.join(' '), size: Math.min(options.maxResults || 10, 100), ...(options.sortBy === 'date' ? { sort: 'date desc' } : {}) };

      const { data } = await this.getJson<any>('/search', params, 'EconBiz search');
      const hits = Number(data?.hits?.total);
      const papers = ((data?.hits?.hits || []) as EconBizHit[])
        .map(hit => this.parseHit(hit))
        .filter((paper): paper is Paper => Boolean(paper))
        .filter(paper => hasAuthor(paper.authors, options.author));
      return withSearchInfo(papers, Number.isFinite(hits) ? { hits } : {});
    } catch (error) {
      this.handleHttpError(error, 'search');
    }
  }

  private parseHit(hit: EconBizHit): Paper | null {
    const id = (hit.id || '').trim();
    const title = this.cleanText(hit.title || '');
    if (!id || !title) return null;
    const urls = hit.identifier_url || [];
    const doi = urls.map(url => url.match(/doi\.org\/(10\.[^\s?#]+)/i)?.[1]).find(Boolean) || '';
    const pdfUrl = urls.find(url => /\.pdf($|[?#])/i.test(url) && !/sciencedirect\.com/i.test(url)) || '';
    const year = Number((hit.date || [])[0]?.match(/\d{4}/)?.[0]);
    const authors = hit.person || [...(hit.creator || []), ...(hit.contributor || [])];
    const abstract = Array.isArray(hit.abstract) ? hit.abstract.join(' ') : hit.abstract || '';
    return PaperFactory.create({
      paperId: id,
      title,
      authors: authors.map(name => MetadataOnlySource.personName(name)).filter(Boolean),
      abstract: this.cleanText(abstract),
      doi,
      publishedDate: MetadataOnlySource.date(year),
      pdfUrl,
      url: `https://www.econbiz.de/Record/${encodeURIComponent(id)}`,
      source: 'econbiz',
      // "The British accounting review ; 58.2026, 2, 1-30": the journal or series is before the semicolon.
      journal: (hit.isPartOf || [])[0]?.split(';')[0].trim() || undefined,
      year: Number.isFinite(year) ? year : undefined,
      keywords: (hit.subject || []).slice(0, 12),
      publicationTypes: [hit.type || '', ...(hit.type_genre || [])],
      extra: { type: hit.type || '', genre: (hit.type_genre || []).join(' / '), links: urls }
    });
  }
}
