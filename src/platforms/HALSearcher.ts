/**
 * HAL (France's open archive): every field, strong in the humanities, social sciences and engineering;
 * 4.8 million records, many without a DOI. Public Solr API, no key; metadata is CC0:
 * https://api.archives-ouvertes.fr/docs/search. Every word must match.
 */

import { Paper, PaperFactory } from '../models/Paper.js';
import { SearchOptions, dayRange, hasAuthor, withSearchInfo } from './PaperSource.js';
import { MetadataOnlySource } from './MetadataOnlySource.js';

interface HalDoc {
  docid?: string | number;
  halId_s?: string;
  title_s?: string[];
  authFullName_s?: string[];
  abstract_s?: string[];
  producedDateY_i?: number;
  producedDate_s?: string;
  doiId_s?: string;
  journalTitle_s?: string;
  volume_s?: string;
  issue_s?: string[];
  page_s?: string;
  uri_s?: string;
  fileMain_s?: string;
  docType_s?: string;
  keyword_s?: string[];
  language_s?: string[];
}

const FIELDS = 'docid,halId_s,title_s,authFullName_s,abstract_s,producedDateY_i,producedDate_s,doiId_s,journalTitle_s,volume_s,issue_s,page_s,uri_s,fileMain_s,docType_s,keyword_s,language_s';

export class HALSearcher extends MetadataOnlySource {
  protected readonly options: (keyof SearchOptions)[] = ['maxResults', 'year', 'author', 'sortBy'];

  constructor() {
    super('hal', 'https://api.archives-ouvertes.fr');
  }

  async search(query: string, options: SearchOptions = {}): Promise<Paper[]> {
    try {
      const filters: string[] = [];
      const years = MetadataOnlySource.years(options.year);
      // A date window (with the years, one range of days) by the date it was produced (its published_date), else the years.
      const days = options.dateFrom || options.dateTo ? dayRange(options) : undefined;
      if (days) filters.push(`producedDate_tdate:[${days.from ? `${days.from}T00:00:00Z` : '*'} TO ${days.to ? `${days.to}T23:59:59Z` : '*'}]`);
      else if (years) filters.push(`producedDateY_i:[${years[0]} TO ${years[1]}]`);
      if (options.author) filters.push(`authFullName_t:"${options.author.replace(/"/g, '')}"`);
      const params: Record<string, unknown> = {
        q: query,
        'q.op': 'AND',
        rows: Math.min(options.maxResults || 10, 100),
        wt: 'json',
        fl: FIELDS,
        ...(options.sortBy === 'date' ? { sort: 'producedDate_tdate desc' } : {})
      };
      // One fq: axios would send an array as `fq[]`, which Solr does not read.
      if (filters.length) params.fq = filters.join(' AND ');

      const { data } = await this.getJson<any>('/search/', params, 'HAL search');
      const hits = Number(data?.response?.numFound);
      const papers = ((data?.response?.docs || []) as HalDoc[])
        .map(doc => this.parseDoc(doc))
        .filter((paper): paper is Paper => Boolean(paper))
        .filter(paper => hasAuthor(paper.authors, options.author));
      return withSearchInfo(papers, Number.isFinite(hits) ? { hits } : {});
    } catch (error) {
      this.handleHttpError(error, 'search');
    }
  }

  private parseDoc(doc: HalDoc): Paper | null {
    const id = (doc.halId_s || String(doc.docid ?? '')).trim();
    const title = this.cleanText((doc.title_s || [])[0] || '');
    if (!id || !title) return null;
    const [year, month, day] = (doc.producedDate_s || '').split('-').map(Number);
    return PaperFactory.create({
      paperId: id,
      title,
      authors: doc.authFullName_s || [],
      abstract: this.cleanText((doc.abstract_s || [])[0] || ''),
      doi: (doc.doiId_s || '').trim(),
      publishedDate: MetadataOnlySource.date(year || doc.producedDateY_i, month, day),
      pdfUrl: doc.fileMain_s || '',
      url: doc.uri_s || `https://hal.science/${id}`,
      source: 'hal',
      journal: doc.journalTitle_s || undefined,
      volume: doc.volume_s || undefined,
      issue: (doc.issue_s || [])[0] || undefined,
      pages: doc.page_s || undefined,
      year: doc.producedDateY_i || year || undefined,
      keywords: doc.keyword_s || [],
      publicationTypes: doc.docType_s ? [doc.docType_s] : [],
      extra: { docType: doc.docType_s || '', language: (doc.language_s || []).join(', ') }
    });
  }
}
