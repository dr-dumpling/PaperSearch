/**
 * DOAJ (Directory of Open Access Journals): articles of open-access journals in every field, 14 million.
 * Public JSON API, no key, 2 requests a second with bursts of 5; article metadata is CC0:
 * https://doaj.org/api/docs. The query is Elasticsearch query syntax in the path; years and an author
 * go into it as fields.
 */

import { Paper, PaperFactory } from '../models/Paper.js';
import { SearchOptions, dayRange, hasAuthor, withSearchInfo } from './PaperSource.js';
import { MetadataOnlySource } from './MetadataOnlySource.js';
import { RateLimiter } from '../infrastructure/rate-limit/RateLimiter.js';

interface DoajBibjson {
  title?: string;
  abstract?: string;
  author?: Array<{ name?: string }>;
  identifier?: Array<{ type?: string; id?: string }>;
  journal?: { title?: string; volume?: string; number?: string; publisher?: string };
  year?: string;
  month?: string;
  start_page?: string;
  end_page?: string;
  keywords?: string[];
  link?: Array<{ type?: string; url?: string; content_type?: string }>;
}

const doajPace = new RateLimiter({ requestsPerSecond: 2, burstCapacity: 2 });

export class DOAJSearcher extends MetadataOnlySource {
  protected readonly options: (keyof SearchOptions)[] = ['maxResults', 'year', 'author', 'sortBy'];

  constructor() {
    super('doaj', 'https://doaj.org/api');
  }

  async search(query: string, options: SearchOptions = {}): Promise<Paper[]> {
    try {
      const parts = [`(${query})`];
      const years = MetadataOnlySource.years(options.year);
      // A date window (with the years, one range of days) by its publication date (`index.date`), else the years.
      const days = options.dateFrom || options.dateTo ? dayRange(options) : undefined;
      if (days) parts.push(`index.date:[${days.from ?? '*'} TO ${days.to ?? '*'}]`);
      else if (years) parts.push(years[0] === years[1] ? `bibjson.year:${years[0]}` : `bibjson.year:[${years[0]} TO ${years[1]}]`);
      if (options.author) parts.push(`bibjson.author.name:"${options.author.replace(/"/g, '')}"`);
      await doajPace.waitForPermission();
      const { data } = await this.getJson<any>(
        `/search/articles/${encodeURIComponent(parts.join(' AND '))}`,
        // `index.date` is the publication date (`bibjson.year` cannot be sorted on, 2026-12-07).
        { pageSize: Math.min(options.maxResults || 10, 100), page: 1, ...(options.sortBy === 'date' ? { sort: 'index.date:desc' } : {}) },
        'DOAJ search'
      );
      const hits = Number(data?.total);
      const papers = ((data?.results || []) as Array<{ id?: string; bibjson?: DoajBibjson }>)
        .map(item => this.parseArticle(item.id, item.bibjson))
        .filter((paper): paper is Paper => Boolean(paper))
        .filter(paper => hasAuthor(paper.authors, options.author));
      return withSearchInfo(papers, Number.isFinite(hits) ? { hits } : {});
    } catch (error) {
      this.handleHttpError(error, 'search');
    }
  }

  private parseArticle(id: string | undefined, bib: DoajBibjson | undefined): Paper | null {
    const title = this.cleanText(bib?.title || '');
    if (!id || !bib || !title) return null;
    const year = Number(bib.year);
    // "03", "4" or "March": the name was read as no month, and the paper dated by its year alone.
    const month = MetadataOnlySource.monthOf(bib.month);
    const doi = (bib.identifier || []).find(item => (item.type || '').toLowerCase() === 'doi')?.id || '';
    const pdf = (bib.link || []).find(link => /pdf/i.test(link.content_type || '') || /\.pdf($|[?#])/i.test(link.url || ''));
    const pages = bib.start_page ? (bib.end_page ? `${bib.start_page}-${bib.end_page}` : bib.start_page) : undefined;
    return PaperFactory.create({
      paperId: id,
      title,
      authors: (bib.author || []).map(author => this.cleanText(author.name || '')).filter(Boolean),
      abstract: this.cleanText(bib.abstract || ''),
      doi: doi.replace(/^https?:\/\/(dx\.)?doi\.org\//i, ''),
      publishedDate: MetadataOnlySource.date(year, month),
      pdfUrl: pdf?.url || '',
      url: `https://doaj.org/article/${id}`,
      source: 'doaj',
      journal: bib.journal?.title || undefined,
      volume: bib.journal?.volume || undefined,
      issue: bib.journal?.number || undefined,
      pages,
      year: Number.isFinite(year) && year > 0 ? year : undefined,
      keywords: bib.keywords || [],
      extra: {
        publisher: bib.journal?.publisher || '',
        fullTextPage: (bib.link || []).find(link => link.type === 'fulltext')?.url || ''
      }
    });
  }
}
