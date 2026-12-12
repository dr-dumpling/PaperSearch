/**
 * ERIC (US Institute of Education Sciences): education, journal articles and reports; 2.15 million.
 * Public JSON API, no key: https://eric.ed.gov/?api. ERIC matches any one word by itself, so plain
 * words are joined by AND (a query that says how to combine them is left alone).
 */

import { Paper, PaperFactory } from '../models/Paper.js';
import { SearchOptions, hasAuthor, withSearchInfo } from './PaperSource.js';
import { MetadataOnlySource } from './MetadataOnlySource.js';

interface EricDoc {
  id?: string;
  title?: string;
  author?: string[];
  description?: string;
  source?: string;
  publicationdateyear?: number | string;
  publicationtype?: string[];
  subject?: string[];
  url?: string;
  e_fulltextauth?: number | string;
  peerreviewed?: string;
}

export class ERICSearcher extends MetadataOnlySource {
  protected readonly options: (keyof SearchOptions)[] = ['maxResults', 'year', 'author'];

  constructor() {
    super('eric', 'https://api.ies.ed.gov/eric');
  }

  async search(query: string, options: SearchOptions = {}): Promise<Paper[]> {
    try {
      const parts = [`(${MetadataOnlySource.allWords(query)})`];
      const years = MetadataOnlySource.years(options.year);
      if (years) parts.push(years[0] === years[1] ? `publicationdateyear:${years[0]}` : `publicationdateyear:[${years[0]} TO ${years[1]}]`);
      if (options.author) parts.push(`author:"${options.author.replace(/"/g, '')}"`);
      const params = {
        search: parts.join(' AND '),
        rows: Math.min(options.maxResults || 10, 100),
        format: 'json',
        fields: 'id,title,author,description,source,publicationdateyear,publicationtype,subject,url,e_fulltextauth,peerreviewed'
      };

      const { data } = await this.getJson<any>('/', params, 'ERIC search');
      const hits = Number(data?.response?.numFound);
      const papers = ((data?.response?.docs || []) as EricDoc[])
        .map(doc => this.parseDoc(doc))
        .filter((paper): paper is Paper => Boolean(paper))
        .filter(paper => hasAuthor(paper.authors, options.author));
      return withSearchInfo(papers, Number.isFinite(hits) ? { hits } : {});
    } catch (error) {
      this.handleHttpError(error, 'search');
    }
  }

  private parseDoc(doc: EricDoc): Paper | null {
    const id = (doc.id || '').trim();
    const title = this.cleanText(doc.title || '');
    if (!id || !title) return null;
    const year = Number(doc.publicationdateyear);
    // ED records (reports) whose full text ERIC holds have a PDF at a fixed address.
    const pdfUrl = String(doc.e_fulltextauth) === '1' && /^ED/i.test(id) ? `https://files.eric.ed.gov/fulltext/${id}.pdf` : '';
    return PaperFactory.create({
      paperId: id,
      title,
      authors: (doc.author || []).map(name => MetadataOnlySource.personName(name)).filter(Boolean),
      abstract: this.cleanText(doc.description || ''),
      doi: (doc.url || '').match(/doi\.org\/(10\.[^\s?#]+)/i)?.[1] || '',
      publishedDate: MetadataOnlySource.date(year),
      pdfUrl,
      url: `https://eric.ed.gov/?id=${encodeURIComponent(id)}`,
      source: 'eric',
      journal: doc.source || undefined,
      year: Number.isFinite(year) && year > 0 ? year : undefined,
      keywords: (doc.subject || []).slice(0, 12),
      publicationTypes: doc.publicationtype || [],
      extra: {
        publicationType: (doc.publicationtype || []).join(' / '),
        peerReviewed: doc.peerreviewed === 'T',
        link: doc.url || ''
      }
    });
  }
}
