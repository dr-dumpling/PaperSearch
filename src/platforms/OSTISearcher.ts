/**
 * OSTI.gov: the US Department of Energy's records (energy, engineering, physical sciences; journal
 * articles and technical reports, 5.18 million). Public JSON API, no key: https://www.osti.gov/api/v1/docs
 * Every word must match; the total is the `X-Total-Count` header.
 */

import { Paper, PaperFactory } from '../models/Paper.js';
import { SearchOptions, dayRange, hasAuthor, withSearchInfo } from './PaperSource.js';
import { MetadataOnlySource } from './MetadataOnlySource.js';

interface OstiLink {
  rel?: string;
  href?: string;
}

interface OstiRecord {
  osti_id?: string | number;
  title?: string;
  authors?: string[];
  description?: string;
  doi?: string;
  publication_date?: string;
  journal_name?: string;
  journal_volume?: string;
  journal_issue?: string;
  product_type?: string;
  report_number?: string;
  publisher?: string;
  subjects?: string[];
  links?: OstiLink[];
}

export class OSTISearcher extends MetadataOnlySource {
  protected readonly options: (keyof SearchOptions)[] = ['maxResults', 'year', 'author'];

  constructor() {
    super('osti', 'https://www.osti.gov/api/v1');
  }

  async search(query: string, options: SearchOptions = {}): Promise<Paper[]> {
    try {
      const maxResults = Math.min(options.maxResults || 10, 100);
      const params: Record<string, unknown> = { q: query, rows: maxResults, page: 1 };
      // The years and a date window, as one range of days (dayRange): OSTI takes days, written MM/DD/YYYY.
      const days = dayRange(options);
      const us = (day: string) => `${day.slice(5, 7)}/${day.slice(8, 10)}/${day.slice(0, 4)}`;
      if (days.from) params.publication_date_start = us(days.from);
      if (days.to) params.publication_date_end = us(days.to);
      if (options.author) params.author = options.author;

      const { data, headers } = await this.getJson<OstiRecord[]>('/records', params, 'OSTI search');
      const papers = (Array.isArray(data) ? data : [])
        .map(record => this.parseRecord(record))
        .filter((paper): paper is Paper => Boolean(paper))
        .filter(paper => hasAuthor(paper.authors, options.author));
      const hits = Number(headers['x-total-count']);
      return withSearchInfo(papers, Number.isFinite(hits) ? { hits } : {});
    } catch (error) {
      this.handleHttpError(error, 'search');
    }
  }

  private parseRecord(record: OstiRecord): Paper | null {
    const id = String(record.osti_id ?? '').trim();
    const title = this.cleanText(record.title || '');
    if (!id || !title) return null;
    const publishedDate = record.publication_date ? this.parseDate(record.publication_date) : null;
    const links = record.links || [];
    const landing = links.find(link => link.rel === 'citation')?.href || `https://www.osti.gov/biblio/${id}`;
    const fulltext = links.find(link => link.rel === 'fulltext')?.href || '';
    return PaperFactory.create({
      paperId: id,
      title,
      authors: (record.authors || []).map(name => MetadataOnlySource.personName(name)).filter(Boolean),
      abstract: this.cleanText(record.description || ''),
      doi: (record.doi || '').trim(),
      publishedDate,
      // OSTI's full-text link is a landing page for most records, not a PDF.
      pdfUrl: '',
      url: landing,
      source: 'osti',
      journal: record.journal_name || undefined,
      volume: record.journal_volume || undefined,
      issue: record.journal_issue || undefined,
      year: publishedDate ? publishedDate.getUTCFullYear() : undefined,
      keywords: record.subjects || [],
      publicationTypes: record.product_type ? [record.product_type] : [],
      extra: {
        productType: record.product_type || '',
        reportNumber: record.report_number || '',
        publisher: record.publisher || '',
        fullTextPage: fulltext
      }
    });
  }
}
