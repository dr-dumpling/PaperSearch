import axios, { AxiosInstance } from 'axios';
import { Paper, PaperFactory } from '../models/Paper.js';
import { PaperSource, SearchOptions, DownloadOptions, PlatformCapabilities, withSearchInfo } from './PaperSource.js';
import { ErrorHandler } from '../infrastructure/http/ErrorHandler.js';
import { TIMEOUTS, USER_AGENT } from '../config/constants.js';
import { downloadPdfFromUrl, safeFilename } from '../infrastructure/pdf/PdfDownload.js';
import { PDFExtractor } from '../infrastructure/pdf/PDFExtractor.js';

interface EuropePmcUrl {
  documentStyle?: string;
  url?: string;
}

interface EuropePmcItem {
  id?: string;
  source?: string;
  title?: string;
  abstractText?: string;
  doi?: string;
  doiId?: string;
  pubYear?: string;
  /** A preprint's posting day; a paper's earliest online or print date (`2025-05-19`). */
  firstPublicationDate?: string;
  journalInfo?: { printPublicationDate?: string; journal?: { title?: string } };
  authorList?: { author?: Array<{ fullName?: string }> | string[] };
  fullTextUrlList?: { fullTextUrl?: EuropePmcUrl[] | EuropePmcUrl };
  journalTitle?: string;
  journalISSN?: string;
  keywordList?: { keyword?: string[] | string };
  isOpenAccess?: string;
  openAccessLicence?: string;
  citedByCount?: number;
  pmid?: string;
  pmcid?: string;
}

export class EuropePMCSearcher extends PaperSource {
  private readonly client: AxiosInstance;

  constructor() {
    super('europepmc', 'https://www.ebi.ac.uk/europepmc/webservices/rest');
    this.client = axios.create({
      baseURL: this.baseUrl,
      timeout: TIMEOUTS.DEFAULT,
      headers: {
        Accept: 'application/json',
        'User-Agent': USER_AGENT
      }
    });
  }

  getCapabilities(): PlatformCapabilities {
    return {
      search: true,
      download: true,
      fullText: true,
      citations: true,
      requiresApiKey: false,
      supportedOptions: ['maxResults', 'year', 'author', 'sortBy']
    };
  }

  /** `clauses`: the caller's own, joined with AND (bioRxiv: `SRC:PPR`, `PUBLISHER:"bioRxiv"`). */
  async search(query: string, options: SearchOptions = {}, clauses: string[] = []): Promise<Paper[]> {
    try {
      // Europe PMC has no year or author parameter: they go into the query itself.
      const limits = [...clauses, EuropePMCSearcher.yearClause(options.year), EuropePMCSearcher.authorClause(options.author)].filter(Boolean);
      const words = options.sortBy === 'date' || options.sortBy === 'citations' ? EuropePMCSearcher.inTitleAbstract(query) : query;
      const params = {
        query: limits.length ? `(${words}) AND ${limits.join(' AND ')}` : words,
        pageSize: Math.min(options.maxResults || 10, 100),
        format: 'json',
        resultType: 'core',
        // Its own relevance (which puts recent papers first) unless the newest or the most cited are asked for.
        ...(options.sortBy === 'date' ? { sort: 'P_PDATE_D desc' } : {}),
        ...(options.sortBy === 'citations' ? { sort: 'CITED desc' } : {})
      };
      // Europe PMC's search is slow at times (tens of seconds) and answers 503 now and then;
      // a 5xx or a timeout is tried again three times, a few seconds apart, before the search
      // counts as failed (2026-12-07: 503s came in runs; two quick retries were not enough).
      const response = await ErrorHandler.retryWithBackoff(
        () => this.client.get('/search', { params }),
        { maxRetries: 3, initialDelayMs: 2000, context: 'Europe PMC search' }
      );

      const results = response.data?.resultList?.result || [];
      const hits = Number(response.data?.hitCount);
      const papers = results.map((item: EuropePmcItem) => this.parseItem(item)).filter(Boolean) as Paper[];
      return withSearchInfo(papers, Number.isFinite(hits) ? { hits } : {});
    } catch (error) {
      this.handleHttpError(error, 'search');
    }
  }

  /** `2020` → `PUB_YEAR:2020`; `2018-2022` → `PUB_YEAR:[2018 TO 2022]`; `2018-` → from 2018 on. */
  static yearClause(year?: string): string | undefined {
    const match = (year || '').trim().match(/^(\d{4})(?:\s*-\s*(\d{4})?)?$/);
    if (!match) return undefined;
    if (!(year || '').includes('-')) return `PUB_YEAR:${match[1]}`;
    return `PUB_YEAR:[${match[1]} TO ${match[2] || '3000'}]`;
  }

  /**
   * The newest or the most cited are matched in the title or abstract, as PubMed's are: ordered by
   * date or citations over every field, which takes in the full text, "sarcopenia resistance
   * training" listed heart disease statistics and pneumonia among 17,089 matches; in the title or
   * abstract, 998, on the topic (2026-12-08). A query with its own fields, operators, quotes or
   * brackets is left as it is.
   */
  static inTitleAbstract(query: string): string {
    const text = query.trim();
    if (!text || /\b(AND|OR|NOT)\b|["()[\]]|\b[A-Z_]{2,}:/.test(text)) return text;
    return `TITLE_ABS:(${text})`;
  }

  /**
   * `Hunter` → `AUTH:"Hunter"`. A surname, "Hunter DJ" or "David J Hunter" all match; "Hunter, David"
   * matched nothing (2026-12-08), so a name written surname first with a comma is turned round.
   */
  static authorClause(author?: string): string | undefined {
    const name = (author || '').replace(/["()]/g, ' ').trim();
    if (!name) return undefined;
    const [surname, given] = name.split(/\s*,\s*/, 2);
    return `AUTH:"${(given ? `${given} ${surname}` : name).replace(/\s+/g, ' ')}"`;
  }

  async downloadPdf(paperId: string, options: DownloadOptions = {}): Promise<string> {
    const details = await this.getDetails(paperId);
    const pdfUrls = details ? this.findPdfUrls(details) : [];
    if (pdfUrls.length === 0) {
      throw new Error(`Europe PMC paper ${paperId} does not expose an accessible PDF URL`);
    }

    const errors: string[] = [];
    for (const pdfUrl of pdfUrls) {
      try {
        return await downloadPdfFromUrl(pdfUrl, options.savePath || './downloads', `europepmc_${safeFilename(paperId)}`);
      } catch (error: any) {
        errors.push(`${pdfUrl}: ${error?.message || String(error)}`);
      }
    }

    throw new Error(`Europe PMC paper ${paperId} PDF candidates failed. ${errors.join(' | ')}`);
  }

  async readPaper(paperId: string, options: DownloadOptions = {}): Promise<string> {
    const pdfPath = await this.downloadPdf(paperId, options);
    const result = await new PDFExtractor().extractFromFile(pdfPath);
    return result.text || `PDF downloaded to ${pdfPath}, but no text could be extracted.`;
  }

  private parseItem(item: EuropePmcItem): Paper | null {
    if (!item.id || !item.title) return null;

    const paperId = this.normalizeId(item);
    const doi = item.doi || item.doiId || '';
    const pdfUrl = this.findPdfUrl(item);
    const landingUrl = this.findLandingUrl(item, paperId, doi);
    const keywords = item.keywordList?.keyword;

    return PaperFactory.create({
      paperId,
      title: this.cleanText(item.title),
      authors: this.parseAuthors(item),
      abstract: item.abstractText || '',
      doi,
      publishedDate: this.parsePublicationDate(item),
      pdfUrl,
      url: landingUrl,
      source: 'europepmc',
      // The core results name the journal in `journalInfo` only; `journalTitle` is the lite results'
      // field, and read alone it left every journal empty (until 2026-12-08).
      journal: item.journalInfo?.journal?.title || item.journalTitle || '',
      keywords: Array.isArray(keywords) ? keywords : keywords ? [keywords] : [],
      citationCount: Number(item.citedByCount || 0),
      year: item.pubYear ? Number(item.pubYear) || undefined : undefined,
      extra: {
        issn: item.journalISSN || '',
        isOpenAccess: item.isOpenAccess === 'Y',
        openAccessLicence: item.openAccessLicence || '',
        pmid: item.pmid || '',
        pmcid: item.pmcid || ''
      }
    });
  }

  private async getDetails(paperId: string): Promise<EuropePmcItem | null> {
    const query = paperId.startsWith('PMID:')
      ? `ext_id:${paperId.replace('PMID:', '')} src:med`
      : paperId.startsWith('PMC')
        ? paperId
        : paperId.startsWith('10.')
          ? `doi:${paperId}`
          : `ext_id:${paperId}`;

    const response = await this.client.get('/search', {
      params: { query, format: 'json', resultType: 'core', pageSize: 1 }
    });
    return response.data?.resultList?.result?.[0] || null;
  }

  private normalizeId(item: EuropePmcItem): string {
    if (item.source === 'MED') return `PMID:${item.id}`;
    if (item.source === 'PMC') return item.id?.startsWith('PMC') ? item.id : `PMC${item.id}`;
    return item.id || item.doi || '';
  }

  private parseAuthors(item: EuropePmcItem): string[] {
    const authors = item.authorList?.author || [];
    if (!Array.isArray(authors)) return [];
    return authors
      .map(author => (typeof author === 'string' ? author : author.fullName || ''))
      .filter(Boolean);
  }

  /**
   * When it first came out: a preprint's posting day, a paper's earliest online or print date. The
   * core results have no month or day besides these, and every paper (and every bioRxiv and medRxiv
   * preprint, searched through here) showed as the 1st of January of its year (until 2026-12-08).
   */
  private parsePublicationDate(item: EuropePmcItem): Date | null {
    return this.parseDate(item.firstPublicationDate || item.journalInfo?.printPublicationDate || '')
      ?? (item.pubYear ? this.parseDate(item.pubYear) : null);
  }

  private findPdfUrl(item: EuropePmcItem): string {
    return this.findPdfUrls(item)[0] || '';
  }

  private findPdfUrls(item: EuropePmcItem): string[] {
    const urls = item.fullTextUrlList?.fullTextUrl;
    const list = Array.isArray(urls) ? urls : urls ? [urls] : [];
    const pdfs = list.filter(entry => String(entry.documentStyle || '').toLowerCase() === 'pdf' && entry.url);
    const direct = pdfs
      .map(entry => entry.url || '')
      .filter(url => url && !this.isEuropePmcRenderUrl(url) && !url.startsWith('ftp://'));
    const render = pdfs
      .map(entry => entry.url || '')
      .filter(url => this.isEuropePmcRenderUrl(url));
    const pmcid = item.pmcid || (item.source === 'PMC' ? item.id : '');
    const ncbiRender = pmcid
      ? [`https://www.ncbi.nlm.nih.gov/pmc/articles/${pmcid.startsWith('PMC') ? pmcid : `PMC${pmcid}`}/pdf/`]
      : [];
    return [...direct, ...render, ...ncbiRender].filter((url, index, urls) => url && urls.indexOf(url) === index);
  }

  private isEuropePmcRenderUrl(url: string): boolean {
    return /europepmc\.org\/articles\/[^?]+\?pdf=render/i.test(url);
  }

  private findLandingUrl(item: EuropePmcItem, paperId: string, doi: string): string {
    const urls = item.fullTextUrlList?.fullTextUrl;
    const list = Array.isArray(urls) ? urls : urls ? [urls] : [];
    const html = list.find(entry => entry.documentStyle === 'html' && entry.url)?.url || '';
    if (html) return html;
    if (doi) return `https://doi.org/${doi}`;
    if (paperId.startsWith('PMID:')) return `https://pubmed.ncbi.nlm.nih.gov/${paperId.replace('PMID:', '')}/`;
    if (paperId.startsWith('PMC')) return `https://www.ncbi.nlm.nih.gov/pmc/articles/${paperId}/`;
    return '';
  }
}
