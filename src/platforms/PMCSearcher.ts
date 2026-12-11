import axios, { AxiosInstance } from 'axios';
import { Paper, PaperFactory } from '../models/Paper.js';
import { PaperSource, SearchOptions, DownloadOptions, PlatformCapabilities, withSearchInfo, yearRange, inTitleAbstract } from './PaperSource.js';
import { ncbiKeylessPace } from './ncbiShared.js';
import { ErrorHandler } from '../infrastructure/http/ErrorHandler.js';
import { TIMEOUTS, USER_AGENT } from '../config/constants.js';
import { downloadPdfFromUrl, safeFilename } from '../infrastructure/pdf/PdfDownload.js';
import { downloadPmcPdf } from './pmcCloud.js';
import { PDFExtractor } from '../infrastructure/pdf/PDFExtractor.js';

interface PmcSummary {
  uid?: string;
  title?: string;
  fulljournalname?: string;
  source?: string;
  pubdate?: string;
  authors?: Array<{ name?: string }>;
  articleids?: Array<{ idtype?: string; value?: string }>;
}

export class PMCSearcher extends PaperSource {
  private readonly client: AxiosInstance;
  private readonly tool = process.env.NCBI_TOOL || 'papersearch';
  private readonly email = process.env.NCBI_EMAIL || process.env.CROSSREF_MAILTO || 'papersearch@example.com';

  constructor() {
    super('pmc', 'https://eutils.ncbi.nlm.nih.gov/entrez/eutils');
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
      citations: false,
      requiresApiKey: false,
      supportedOptions: ['maxResults', 'year']
    };
  }

  async search(query: string, options: SearchOptions = {}): Promise<Paper[]> {
    try {
      // `2018-2022` was sent as `2018-2022[pdat]`, which matches nothing; PMC wants `2018:2022[pdat]`.
      const years = yearRange(options.year);
      // The newest first are matched in the title or abstract, not the full text (inTitleAbstract).
      const words = options.sortBy === 'date' ? inTitleAbstract(query) : query;
      const term = years ? `(${words}) AND ${years[0]}:${years[1] ?? 3000}[pdat]` : words;
      // NCBI refuses (429) when PubMed and PubMed Central together go over its pace: tried again, as PubMed does.
      const searchResponse = await PMCSearcher.ncbi(() => this.client.get('/esearch.fcgi', {
        params: {
          db: 'pmc',
          term,
          retmax: options.maxResults || 10,
          retmode: 'json',
          // Without it PMC lists the newest matches of its full texts first, mostly unrelated papers.
          sort: options.sortBy === 'date' ? 'pub_date' : 'relevance',
          tool: this.tool,
          email: this.email
        }
      }));
      const found = searchResponse.data?.esearchresult || {};
      const ids: string[] = found.idlist || [];
      // How many PMC matched in all, and the query as PMC ran it.
      const count = Number.parseInt(String(found.count ?? ''), 10);
      const translation = typeof found.querytranslation === 'string' ? found.querytranslation.trim() : '';
      const info = { ...(Number.isFinite(count) ? { hits: count } : {}), ...(translation ? { queryRun: translation } : {}) };
      if (ids.length === 0) return withSearchInfo([], info);

      const summaryResponse = await PMCSearcher.ncbi(() => this.client.get('/esummary.fcgi', {
        params: {
          db: 'pmc',
          id: ids.join(','),
          retmode: 'json',
          tool: this.tool,
          email: this.email
        }
      }));

      const result = summaryResponse.data?.result || {};
      return withSearchInfo(ids.map(id => this.parseSummary(result[id])).filter(Boolean) as Paper[], info);
    } catch (error) {
      this.handleHttpError(error, 'search');
    }
  }

  /** One E-utilities request at NCBI's keyless pace, tried again on a 429, a 5xx or a timeout. */
  private static ncbi<T>(request: () => Promise<T>): Promise<T> {
    return ErrorHandler.retryWithBackoff(async () => {
      await ncbiKeylessPace.waitForPermission();
      return request();
    }, { maxRetries: 2, initialDelayMs: 1000, context: 'PubMed Central search' });
  }

  async downloadPdf(paperId: string, options: DownloadOptions = {}): Promise<string> {
    const pmcid = this.normalizePmcId(paperId);
    const savePath = options.savePath || './downloads';
    const errors: string[] = [];
    // NCBI's own channels first (pmcCloud.ts): the PMC Article Datasets bucket, checked by its MD5, then Europe
    // PMC's PDF service. The OA Web Service this asked before (oa.fcgi) was retired in August 2026 (NLM Technical
    // Bulletin, 2026-02-17) and answered 404 for every article; the PMC site's own /pdf/ link needs a browser.
    try {
      const found = await downloadPmcPdf(pmcid, savePath, TIMEOUTS.DEFAULT);
      if (found) return found.path;
      errors.push('no PDF in the PMC Article Datasets or from Europe PMC');
    } catch (error: any) {
      errors.push(error?.message || String(error));
    }

    // Then the full-text links Europe PMC lists, often the publisher's own PDF.
    for (const pdfUrl of await this.resolveViaEuropePmc(pmcid)) {
      try {
        return await downloadPdfFromUrl(pdfUrl, savePath, `pmc_${safeFilename(pmcid)}`);
      } catch (error: any) {
        errors.push(`${pdfUrl}: ${error?.message || String(error)}`);
      }
    }

    throw new Error(`PMC paper ${pmcid}: no PDF could be downloaded. ${errors.join(' | ')}`);
  }

  async readPaper(paperId: string, options: DownloadOptions = {}): Promise<string> {
    const pdfPath = await this.downloadPdf(paperId, options);
    const result = await new PDFExtractor().extractFromFile(pdfPath);
    return result.text || `PDF downloaded to ${pdfPath}, but no text could be extracted.`;
  }

  private parseSummary(item?: PmcSummary): Paper | null {
    if (!item?.uid || !item.title) return null;

    const pmcid = this.findArticleId(item, 'pmc') || this.findArticleId(item, 'pmcid') || `PMC${item.uid}`;
    const normalizedPmcid = this.normalizePmcId(pmcid);
    const doi = this.findArticleId(item, 'doi');
    const journal = item.fulljournalname || item.source || '';
    const publishedDate = item.pubdate ? this.parseDate(item.pubdate) : null;
    // The year, as the other sources give it: of the date, or the year written in it ("Winter 2021").
    const year = publishedDate?.getUTCFullYear() ?? (Number(item.pubdate?.match(/\b(?:1[5-9]|20)\d{2}\b/)?.[0]) || undefined);

    return PaperFactory.create({
      paperId: normalizedPmcid,
      title: this.cleanText(item.title),
      authors: (item.authors || []).map(author => author.name || '').filter(Boolean),
      abstract: '',
      doi,
      publishedDate,
      year,
      pdfUrl: `https://www.ncbi.nlm.nih.gov/pmc/articles/${normalizedPmcid}/pdf/`,
      url: `https://www.ncbi.nlm.nih.gov/pmc/articles/${normalizedPmcid}/`,
      source: 'pmc',
      journal,
      categories: journal ? [journal] : []
    });
  }

  private findArticleId(item: PmcSummary, idType: string): string {
    const article = (item.articleids || []).find(id => id.idtype?.toLowerCase() === idType.toLowerCase());
    return article?.value || '';
  }

  private async resolveViaEuropePmc(pmcid: string): Promise<string[]> {
    try {
      const response = await axios.get('https://www.ebi.ac.uk/europepmc/webservices/rest/search', {
        params: {
          query: pmcid,
          format: 'json',
          resultType: 'core',
          pageSize: 1
        },
        timeout: TIMEOUTS.DEFAULT,
        headers: {
          Accept: 'application/json',
          'User-Agent': USER_AGENT
        }
      });

      const item = response.data?.resultList?.result?.[0];
      const urls = item?.fullTextUrlList?.fullTextUrl;
      const list = Array.isArray(urls) ? urls : urls ? [urls] : [];
      const direct = list.filter((entry: any) => (
        String(entry?.documentStyle || '').toLowerCase() === 'pdf' &&
        entry?.url &&
        !this.isEuropePmcRenderUrl(entry.url) &&
        !String(entry.url).startsWith('ftp://')
      )).map((entry: any) => entry.url);
      const render = list.filter((entry: any) => (
        String(entry?.documentStyle || '').toLowerCase() === 'pdf' &&
        entry?.url &&
        this.isEuropePmcRenderUrl(entry.url)
      )).map((entry: any) => entry.url);

      return [...new Set([...direct, ...render])];
    } catch {
      return [];
    }
  }

  private isEuropePmcRenderUrl(url: string): boolean {
    return /europepmc\.org\/articles\/[^?]+\?pdf=render/i.test(url);
  }

  private normalizePmcId(value: string): string {
    const cleaned = value.replace(/^PMCID:/i, '').trim();
    return cleaned.toUpperCase().startsWith('PMC') ? cleaned : `PMC${cleaned}`;
  }
}
