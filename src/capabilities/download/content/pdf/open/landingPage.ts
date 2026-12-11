import axios from 'axios';
import { USER_AGENT } from '../../../../../config/constants.js';
import { withHost } from '../../../../../infrastructure/http/hostGate.js';
import { currentStageSignal } from '../../../../../infrastructure/http/stageSignal.js';

/**
 * An article's landing page and the PDF it declares (``citation_pdf_url``, the
 * Google Scholar tag that repositories and most journal platforms print:
 * Zenodo, DSpace, EPrints, HAL, OJS, J-STAGE). Read with one plain request;
 * hosts that refuse plain requests are filtered out by the callers (oaHosts.ts).
 */
export interface LandingPage {
  /** Where the request ended after redirects. */
  url: string;
  /** The page itself was a PDF: download ``url``. */
  isPdf: boolean;
  /** The PDF addresses the page declares, absolute, in page order. */
  pdfUrls: string[];
  /** The record's title as the page declares it (citation_title). */
  title?: string;
}

const LANDING_TIMEOUT_MS = 30_000;
const MAX_PAGE_BYTES = 2_000_000;

export async function readLandingPage(pageUrl: string, timeoutMs = LANDING_TIMEOUT_MS): Promise<LandingPage> {
  const signal = currentStageSignal();
  return withHost(pageUrl, async () => {
    const response = await axios.get(pageUrl, {
      responseType: 'stream',
      timeout: timeoutMs,
      maxRedirects: 5,
      ...(signal ? { signal } : {}),
      headers: { 'User-Agent': USER_AGENT, Accept: 'text/html,application/xhtml+xml,*/*;q=0.8' },
      validateStatus: (status) => status < 400,
    });
    const url = String(response.request?.res?.responseUrl || pageUrl);
    const contentType = String(response.headers['content-type'] || '').toLowerCase();
    if (contentType.includes('pdf')) {
      response.data?.destroy?.();
      return { url, isPdf: true, pdfUrls: [] };
    }
    const html = await readText(response.data, MAX_PAGE_BYTES);
    if (html.startsWith('%PDF')) return { url, isPdf: true, pdfUrls: [] };
    const title = metaContents(html, 'citation_title')[0];
    return { url, isPdf: false, pdfUrls: citationPdfUrls(html, url), ...(title ? { title } : {}) };
  }, signal);
}

/** The ``citation_pdf_url`` meta tags of ``html``, resolved against ``baseUrl``. */
export function citationPdfUrls(html: string, baseUrl: string): string[] {
  const found: string[] = [];
  for (const content of metaContents(html, 'citation_pdf_url')) {
    try {
      const absolute = new URL(content, baseUrl).toString();
      if (/^https?:/i.test(absolute) && !found.includes(absolute)) found.push(absolute);
    } catch {
      // A malformed address is not a PDF to try.
    }
  }
  return found;
}

/** The decoded, non-empty contents of the ``name`` meta tags of ``html``, in page order. */
function metaContents(html: string, name: string): string[] {
  const found: string[] = [];
  for (const [tag] of html.matchAll(/<meta\b[^>]*>/gi)) {
    if (attribute(tag, 'name')?.toLowerCase() !== name) continue;
    const content = decodeEntities(attribute(tag, 'content')?.trim() || '');
    if (content) found.push(content);
  }
  return found;
}

function attribute(tag: string, name: string): string | undefined {
  const match = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i').exec(tag);
  return match ? match[1] ?? match[2] ?? match[3] : undefined;
}

function decodeEntities(value: string): string {
  return value
    .replace(/&amp;/gi, '&')
    .replace(/&#0*38;/g, '&')
    .replace(/&#x0*26;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#0*39;/g, "'");
}

async function readText(stream: any, maxBytes: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    const done = () => resolve(Buffer.concat(chunks).toString('utf8'));
    stream.on('data', (chunk: Buffer) => {
      chunks.push(chunk);
      size += chunk.length;
      if (size >= maxBytes) {
        stream.destroy?.();
        done();
      }
    });
    stream.on('end', done);
    stream.on('close', done);
    stream.on('error', (error: Error) => (chunks.length ? done() : reject(error)));
  });
}
