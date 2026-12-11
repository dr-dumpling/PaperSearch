import axios, { AxiosInstance } from 'axios';
import { Paper, PaperFactory } from '../models/Paper.js';
import { PaperSource, SearchOptions, DownloadOptions, PlatformCapabilities, withSearchInfo, yearRange, fourDigits } from './PaperSource.js';
import { TIMEOUTS, USER_AGENT } from '../config/constants.js';

interface OpenAlexWork {
  id?: string;
  title?: string;
  display_name?: string;
  doi?: string;
  publication_date?: string;
  cited_by_count?: number;
  abstract_inverted_index?: Record<string, number[]>;
  authorships?: Array<{ author?: { display_name?: string } }>;
  concepts?: Array<{ display_name?: string }>;
  primary_location?: {
    landing_page_url?: string;
    pdf_url?: string;
  };
  open_access?: {
    is_oa?: boolean;
    oa_url?: string;
    oa_status?: string;
  };
}

/** OPENALEX_API_KEY, optional: a larger daily allowance. */
const openAlexAuth = (): Record<string, string> => (process.env.OPENALEX_API_KEY ? { api_key: process.env.OPENALEX_API_KEY } : {});

/**
 * OpenAlex refuses (429) once the day's allowance is spent: without a key 0.1 USD a day at 0.001 a
 * search, about 100 searches; a free key gives ten times that (its `x-ratelimit-*` headers and
 * docs.openalex.org, Authentication, 2026-12-07). Said in words, not as a bare rate limit.
 */
export function openAlexAllowanceSpent(error: any): string | undefined {
  const response = error?.response;
  if (response?.status !== 429) return undefined;
  const headers = response.headers || {};
  const left = Number(headers['x-ratelimit-remaining-usd'] ?? headers['x-ratelimit-remaining']);
  if (!Number.isFinite(left) || left > 0) return undefined;
  return process.env.OPENALEX_API_KEY
    ? "openalex: today's allowance of the API key is used up; it starts again at midnight UTC"
    : "openalex: today's free allowance is used up (about 100 searches a day without a key; a free OPENALEX_API_KEY gives ten times as many); it starts again at midnight UTC";
}

export class OpenAlexSearcher extends PaperSource {
  private readonly client: AxiosInstance;

  constructor() {
    super('openalex', 'https://api.openalex.org/works');
    this.client = axios.create({
      baseURL: this.baseUrl,
      timeout: TIMEOUTS.DEFAULT,
      headers: {
        Accept: 'application/json',
        'User-Agent': `${USER_AGENT} (mailto:${process.env.CROSSREF_MAILTO || 'papersearch@example.com'})`
      }
    });
  }

  getCapabilities(): PlatformCapabilities {
    return {
      search: true,
      download: false,
      fullText: false,
      citations: true,
      requiresApiKey: false,
      supportedOptions: ['maxResults', 'year', 'author', 'sortBy']
    };
  }

  async search(query: string, options: SearchOptions = {}): Promise<Paper[]> {
    try {
      // Relevance over the full record unless the newest or the most cited are asked for. Those lists
      // match the title and abstract only: over the full text, the most cited for "stock return
      // predictability" were mutual funds, policy uncertainty and political science (2026-12-07).
      const ordered = options.sortBy === 'date' || options.sortBy === 'citations';
      const params: Record<string, unknown> = {
        ...openAlexAuth(),
        ...(ordered ? {} : { search: query }),
        per_page: Math.min(options.maxResults || 10, 200),
        ...(options.sortBy === 'date' ? { sort: 'publication_date:desc' } : {}),
        ...(options.sortBy === 'citations' ? { sort: 'cited_by_count:desc' } : {})
      };
      // A comma separates filters and `|` means "or" in a filter's value.
      const filterText = (text: string) => text.replace(/[,|]/g, ' ').replace(/\s+/g, ' ').trim();
      const filters: string[] = ordered ? [`title_and_abstract.search:${filterText(query)}`] : [];
      // The author as the paper names them ("David J. Hunter", "D.J. Hunter"): a surname or a full
      // name. It was not sent before 2026-12-08, and the papers were anyone's.
      if (options.author && filterText(options.author)) filters.push(`raw_author_name.search:${filterText(options.author)}`);

      // `2020`, `2018-2022`, or `2018-` (from 2018 on).
      const years = yearRange(options.year);
      if (years) {
        const [from, to] = years;
        filters.push(`from_publication_date:${fourDigits(from)}-01-01`, ...(to === undefined ? [] : [`to_publication_date:${fourDigits(to)}-12-31`]));
      }
      if (filters.length) params.filter = filters.join(',');

      const response = await this.client.get('', { params });
      const results = Array.isArray(response.data?.results) ? response.data.results : [];
      const hits = Number(response.data?.meta?.count);
      const papers = results.map((item: OpenAlexWork) => this.parseWork(item)).filter(Boolean) as Paper[];
      return withSearchInfo(papers, Number.isFinite(hits) ? { hits } : {});
    } catch (error) {
      const spent = openAlexAllowanceSpent(error);
      if (spent) throw new Error(spent);
      this.handleHttpError(error, 'search');
    }
  }

  async downloadPdf(_paperId: string, _options: DownloadOptions = {}): Promise<string> {
    throw new Error('OpenAlex does not host PDFs directly. Use pdf_url or download_with_fallback.');
  }

  async readPaper(_paperId: string, _options: DownloadOptions = {}): Promise<string> {
    throw new Error('OpenAlex provides metadata and OA links only; it does not provide direct full text.');
  }

  async getPaperByDoi(doi: string): Promise<Paper | null> {
    const cleanDoi = doi.trim().replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, '');
    if (!cleanDoi) return null;

    try {
      const workId = encodeURIComponent(`https://doi.org/${cleanDoi}`);
      const response = await this.client.get(`/${workId}`, { params: openAlexAuth() });
      return this.parseWork(response.data as OpenAlexWork);
    } catch (error: any) {
      if (error?.response?.status === 404) {
        return null;
      }
      this.handleHttpError(error, 'getPaperByDoi');
    }
  }

  private parseWork(item: OpenAlexWork): Paper | null {
    const title = item.title || item.display_name || '';
    if (!title) return null;

    const doi = item.doi?.replace(/^https:\/\/doi\.org\//i, '') || '';
    const primaryLocation = item.primary_location || {};
    const openAccess = item.open_access || {};
    const url = primaryLocation.landing_page_url || item.id || (doi ? `https://doi.org/${doi}` : '');
    const pdfUrl = primaryLocation.pdf_url || openAccess.oa_url || '';
    const concepts = (item.concepts || []).map(concept => concept.display_name || '').filter(Boolean);

    return PaperFactory.create({
      paperId: (item.id || '').replace('https://openalex.org/', '') || doi || title,
      title,
      authors: (item.authorships || [])
        .map(authorship => authorship.author?.display_name || '')
        .filter(Boolean),
      abstract: this.reconstructAbstract(item.abstract_inverted_index),
      doi,
      publishedDate: item.publication_date ? this.parseDate(item.publication_date) : null,
      pdfUrl,
      url,
      source: 'openalex',
      categories: concepts.slice(0, 5),
      citationCount: item.cited_by_count || 0,
      year: item.publication_date ? Number(item.publication_date.slice(0, 4)) || undefined : undefined,
      extra: {
        openAccess: Boolean(openAccess.is_oa),
        oaStatus: openAccess.oa_status || '',
        openAlexId: item.id || ''
      }
    });
  }

  private reconstructAbstract(index?: Record<string, number[]>): string {
    if (!index) return '';
    const words: Array<[number, string]> = [];
    for (const [word, positions] of Object.entries(index)) {
      for (const position of positions || []) {
        words.push([position, word]);
      }
    }
    return words.sort((a, b) => a[0] - b[0]).map(([, word]) => word).join(' ');
  }
}
