/**
 * What the keyword sources added on 2026-12-07 (OSTI, EconBiz, ERIC, DOAJ, HAL, OSF) have in common:
 * a public JSON search without a key, metadata only (a PDF found among the links is handed on as
 * `pdfUrl`; the download funnel fetches it), and a total for every search.
 */

import axios, { AxiosInstance } from 'axios';
import { partialDate, type Paper } from '../models/Paper.js';
import { DownloadOptions, PaperSource, PlatformCapabilities, SearchOptions, yearRange } from './PaperSource.js';
import { ErrorHandler } from '../infrastructure/http/ErrorHandler.js';
import { TIMEOUTS, USER_AGENT } from '../config/constants.js';

export abstract class MetadataOnlySource extends PaperSource {
  protected readonly client: AxiosInstance;

  constructor(platformName: string, baseUrl: string, timeoutMs: number = TIMEOUTS.DEFAULT) {
    super(platformName, baseUrl);
    this.client = axios.create({
      baseURL: baseUrl,
      timeout: timeoutMs,
      headers: { Accept: 'application/json', 'User-Agent': USER_AGENT }
    });
  }

  protected abstract readonly options: (keyof SearchOptions)[];

  getCapabilities(): PlatformCapabilities {
    return {
      search: true,
      download: false,
      fullText: false,
      citations: false,
      requiresApiKey: false,
      supportedOptions: this.options
    };
  }

  abstract search(query: string, options?: SearchOptions): Promise<Paper[]>;

  async downloadPdf(_paperId: string, _options: DownloadOptions = {}): Promise<string> {
    throw new Error(`${this.platformName} lists papers only; download a paper by its DOI or PDF link.`);
  }

  async readPaper(_paperId: string, _options: DownloadOptions = {}): Promise<string> {
    throw new Error(`${this.platformName} lists papers only and has no full text.`);
  }

  /** One GET, tried again on a timeout or a 5xx. */
  protected async getJson<T = any>(path: string, params: Record<string, unknown>, context: string): Promise<{ data: T; headers: Record<string, any> }> {
    const response = await ErrorHandler.retryWithBackoff(
      () => this.client.get<T>(path, { params }),
      { maxRetries: 2, initialDelayMs: 1500, context }
    );
    return { data: response.data, headers: response.headers as Record<string, any> };
  }

  /** The years asked for, an open end filled with this year: `2018-` → [2018, 2026]. */
  protected static years(year?: string): [number, number] | undefined {
    const range = yearRange(year);
    if (!range) return undefined;
    return [range[0], range[1] ?? new Date().getFullYear()];
  }

  /**
   * Words joined by AND for a search engine that would match any one of them (ERIC): left as
   * they are when the query already says how to combine them (AND, OR, NOT, quotes, brackets, a field).
   */
  static allWords(query: string): string {
    // A colon that ends a word is punctuation (`COVID-19: outcomes`), not a field.
    const text = query.trim().replace(/:(?=\s|$)/g, '');
    if (/\b(AND|OR|NOT)\b|["()[\]]|\b[a-z_]+:\S/.test(text)) return text;
    return text.split(/\s+/).filter(Boolean).join(' AND ');
  }

  /** "Wu, Mian [Univ. of Memphis]" and "Xiao, Jie (ORCID:0000000255205439)" → "Wu, Mian", "Xiao, Jie". */
  protected static personName(name: unknown): string {
    return String(name ?? '').replace(/\s*\[[^\]]*\]\s*/g, ' ').replace(/\s*\(ORCID:[^)]*\)\s*/gi, ' ').replace(/\s+/g, ' ').trim();
  }

  /** A month written as a number or a name ("3", "03", "March"); undefined for none. */
  protected static monthOf(value: unknown): number | undefined {
    const text = String(value ?? '').trim().toLowerCase();
    const number = Number(text);
    if (text && Number.isInteger(number)) return number >= 1 && number <= 12 ? number : undefined;
    const index = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'].indexOf(text.slice(0, 3));
    return index >= 0 ? index + 1 : undefined;
  }

  /** A year, a month or a day, as precise as the record gives it (partialDate: a year is not its 1st of January). */
  protected static date(year?: number, month?: number, day?: number): Date | null {
    if (!year || !Number.isFinite(year)) return null;
    return partialDate(year, month, day);
  }
}
