import axios, { AxiosInstance } from 'axios';
import { Paper, PaperFactory } from '../models/Paper.js';
import { PaperSource, SearchOptions, DownloadOptions, PlatformCapabilities, dayRange, newestWords, withSearchInfo } from './PaperSource.js';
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
  /** Its publication types, PubMed's and PMC's ("Journal Article", "research-article"); one is given bare. */
  pubTypeList?: { pubType?: string | string[] };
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
      supportedOptions: ['maxResults', 'year', 'author', 'journal', 'sortBy']
    };
  }

  /** `clauses`: the caller's own, joined with AND (bioRxiv: `SRC:PPR`, `PUBLISHER:"bioRxiv"`). */
  async search(query: string, options: SearchOptions = {}, clauses: string[] = []): Promise<Paper[]> {
    try {
      // Europe PMC has no year or author parameter: they go into the query itself.
      // The years and a date window as one range of first-publication days (dayRange), the date shown as published_date:
      // the years were its citation year (PUB_YEAR), and papers first published the year before came under them. The
      // newest first are up to today: issues still to come (2027) came first (2026-12-12).
      const days = dayRange(options);
      const until = days.to ?? (options.sortBy === 'date' ? new Date().toISOString().slice(0, 10) : undefined);
      const dates = days.from || until ? EuropePMCSearcher.dateClause({ dateFrom: days.from, dateTo: until }) : undefined;
      const limits = [...clauses, dates, EuropePMCSearcher.authorClause(options.author), EuropePMCSearcher.journalClause(options.journal)]
        .filter(Boolean);
      // The newest or the most cited in the title or abstract, unless a journal or an author narrows them (newestWords);
      // without words, the journal or the author alone (2026-12-12).
      const words = (options.sortBy === 'date' || options.sortBy === 'citations'
        ? newestWords(query, options, EuropePMCSearcher.inTitleAbstract) : query).trim();
      const params = {
        query: !words ? limits.join(' AND ') : limits.length ? `(${words}) AND ${limits.join(' AND ')}` : words,
        pageSize: Math.min(options.maxResults || 10, 100),
        format: 'json',
        resultType: 'core',
        // Its own relevance (which puts recent papers first) unless the newest or the most cited are asked for.
        ...(options.sortBy === 'date' ? { sort: 'FIRST_PDATE_D desc' } : {}),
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

  /** The date window as Europe PMC's first publication date: `FIRST_PDATE:[2026-11-12 TO 2026-12-12]`, either end open. */
  static dateClause(options: SearchOptions): string | undefined {
    if (!options.dateFrom && !options.dateTo) return undefined;
    return `FIRST_PDATE:[${options.dateFrom || '1000-01-01'} TO ${options.dateTo || '3000-12-31'}]`;
  }

  /** `Arthritis Rheumatol` → `JOURNAL:"Arthritis Rheumatol"`: the journal's title or its abbreviation. */
  static journalClause(journal?: string): string | undefined {
    const name = (journal || '').replace(/["()]/g, ' ').replace(/\s+/g, ' ').trim();
    return name ? `JOURNAL:"${name}"` : undefined;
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
      publicationTypes: ([] as string[]).concat(item.pubTypeList?.pubType ?? []),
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
