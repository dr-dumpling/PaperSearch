import axios from 'axios';
import { normalizeArxivId } from '../arxiv.js';
import * as fs from 'fs';
import * as path from 'path';
import { Readable } from 'stream';
import { TIMEOUTS, USER_AGENT } from '../../config/constants.js';
import { withHost } from '../http/hostGate.js';
import { currentStageSignal } from '../http/stageSignal.js';
const MIN_PDF_SIZE_BYTES = 10_000;
const PDF_TAIL_BYTES = 2_048;
export class PdfNotReturnedError extends Error {
    kind;
    constructor(kind, message) {
        super(message);
        this.kind = kind;
        this.name = "PdfNotReturnedError";
    }
}
/** The request for the PDF failed: the server's HTTP status when it answered (a 5xx; a 4xx is read as a page). */
export class PdfRequestError extends Error {
    status;
    constructor(message, status) {
        super(message);
        this.status = status;
        this.name = "PdfRequestError";
    }
}
/** What answered instead of a PDF, by its content type and first bytes: "a web page", "a Word document"… */
function notPdfAnswer(contentType, snippet) {
    const type = contentType.split(';')[0].trim();
    if (type.includes('html') || /^</.test(snippet))
        return { kind: 'web_page', what: 'a web page' };
    if (/msword|wordprocessingml/.test(type))
        return { kind: 'other_file', what: 'a Word document' };
    if (/xml/.test(type))
        return { kind: 'other_file', what: 'an XML document' };
    return { kind: 'other_file', what: type.startsWith('text/') ? 'a text file' : 'a file that is not a PDF' };
}
/** Words of a bot check's page (its first few kilobytes), not of an ordinary page. */
const VERIFICATION_MARKERS = /cf-chl|challenge-platform|just a moment|verify you are human|are you a robot|captcha|proof-of-work|preparing to download|AwsWafIntegration|_Incapsula_|checking your browser|cf-turnstile/i;
export function isVerificationPage(snippet, headers = {}) {
    return Boolean(headers["cf-mitigated"]) || VERIFICATION_MARKERS.test(snippet);
}
export function safeFilename(value, fallback = 'paper') {
    const safe = value.replace(/[^a-zA-Z0-9._-]+/g, '_').replace(/^[_\-.]+|[_\-.]+$/g, '');
    return (safe || fallback).slice(0, 120);
}
export function isPdfBuffer(buffer, contentType = '') {
    return contentType.toLowerCase().includes('pdf') || buffer.subarray(0, 4).toString() === '%PDF';
}
/**
 * Validate a completed PDF using the same strong boundary applied to delegated
 * downloads: plausible size, an exact `%PDF-` header, and a trailing `%%EOF`
 * marker. This validates bytes on disk rather than trusting a URL or response
 * content type.
 */
export function isValidPdfFile(filePath, minBytes = MIN_PDF_SIZE_BYTES) {
    let descriptor;
    try {
        const stat = fs.statSync(filePath);
        if (!stat.isFile() || stat.size < minBytes)
            return false;
        descriptor = fs.openSync(filePath, 'r');
        const head = Buffer.alloc(5);
        if (fs.readSync(descriptor, head, 0, head.length, 0) !== head.length)
            return false;
        if (head.toString('latin1') !== '%PDF-')
            return false;
        const tailLength = Math.min(PDF_TAIL_BYTES, stat.size);
        const tail = Buffer.alloc(tailLength);
        fs.readSync(descriptor, tail, 0, tailLength, stat.size - tailLength);
        return tail.includes(Buffer.from('%%EOF', 'latin1'));
    }
    catch {
        return false;
    }
    finally {
        if (descriptor !== undefined) {
            try {
                fs.closeSync(descriptor);
            }
            catch {
                // Validation is best-effort; a close failure does not make bad bytes valid.
            }
        }
    }
}
async function getStreamSnippet(stream, maxBytes = 240) {
    return new Promise((resolve) => {
        let buffer = Buffer.alloc(0);
        const onData = (chunk) => {
            buffer = Buffer.concat([buffer, chunk]);
            if (buffer.length >= maxBytes) {
                cleanup();
                stream.destroy?.();
            }
        };
        const cleanup = () => {
            if (typeof stream.off === 'function') {
                stream.off('data', onData);
            }
        };
        stream.on('data', onData);
        stream.on('end', () => {
            cleanup();
            resolve(buffer.subarray(0, maxBytes).toString('utf8').replace(/\s+/g, ' ').trim());
        });
        stream.on('close', () => {
            cleanup();
            resolve(buffer.subarray(0, maxBytes).toString('utf8').replace(/\s+/g, ' ').trim());
        });
        stream.on('error', () => {
            cleanup();
            resolve(buffer.subarray(0, maxBytes).toString('utf8').replace(/\s+/g, ' ').trim());
        });
    });
}
function removePartialDownload(filePath) {
    try {
        fs.rmSync(filePath, { force: true });
    }
    catch {
        // Best-effort cleanup only; preserve the original download error.
    }
}
/** A PDF from ``pdfUrl`` into ``savePath``, within its site's limit of requests at once (hostGate.ts). */
export function downloadPdfFromUrl(pdfUrl, savePath, filenameHint, options = {}) {
    const signal = options.signal ?? currentStageSignal();
    return withHost(pdfUrl || "", () => downloadPdfNow(pdfUrl, savePath, filenameHint, { ...options, ...(signal ? { signal } : {}) }), signal);
}
async function downloadPdfNow(pdfUrl, savePath, filenameHint, options) {
    if (!pdfUrl) {
        throw new Error('Missing PDF URL');
    }
    if (pdfUrl.startsWith('ftp://')) {
        throw new Error('FTP PDF links are not supported by the Node downloader.');
    }
    if (!options.allowPreprint && normalizeArxivId(pdfUrl)) {
        throw new Error('arXiv PDF deferred until published-version routes finish');
    }
    fs.mkdirSync(savePath, { recursive: true });
    const outputPath = path.join(savePath, `${safeFilename(filenameHint)}.pdf`);
    let response;
    try {
        response = await axios.get(pdfUrl, {
            responseType: 'stream',
            ...(options.signal ? { signal: options.signal } : {}),
            timeout: options.timeoutMs ?? TIMEOUTS.DOWNLOAD,
            maxRedirects: 5,
            beforeRedirect: (redirect) => {
                if (!options.allowPreprint && normalizeArxivId(`${redirect.protocol}//${redirect.hostname}${redirect.path}`)) {
                    throw new Error('arXiv PDF deferred until published-version routes finish');
                }
            },
            headers: {
                'User-Agent': USER_AGENT,
                Accept: 'application/pdf,*/*',
                ...(options.headers || {})
            },
            validateStatus: status => status < 500
        });
    }
    catch (error) {
        const status = Number(error?.response?.status) || undefined;
        const code = typeof error?.code === 'string' && /^[A-Z0-9_]+$/.test(error.code)
            ? error.code
            : undefined;
        const detail = status ? ` with HTTP ${status}` : code ? ` (${code})` : '';
        throw new PdfRequestError(`PDF download request failed${detail}.`, status);
    }
    const finalUrl = response.request?.res?.responseUrl;
    if (!options.allowPreprint && finalUrl && normalizeArxivId(finalUrl)) {
        response.data?.destroy?.();
        throw new Error('arXiv PDF deferred until published-version routes finish');
    }
    if (response.status >= 400) {
        let errStream = response.data;
        if (!(errStream instanceof Readable) && !(errStream && typeof errStream.on === 'function')) {
            errStream = Readable.from(Buffer.isBuffer(errStream) ? errStream : Buffer.from(errStream || ''));
        }
        const errorSnippet = await getStreamSnippet(errStream, 4_096);
        if (isVerificationPage(errorSnippet, response.headers) || /cloudflare/i.test(errorSnippet)) {
            throw new PdfNotReturnedError('verification', `PDF download failed with HTTP ${response.status}: the site answered with a verification page instead of a PDF.`);
        }
        throw new Error(`PDF download failed with HTTP ${response.status}: provider refused the request`);
    }
    return new Promise((resolve, reject) => {
        let reader = response.data;
        if (!(reader instanceof Readable) && !(reader && typeof reader.on === 'function')) {
            reader = Readable.from(Buffer.isBuffer(reader) ? reader : Buffer.from(reader || ''));
        }
        let writer;
        let checked = false;
        let settled = false;
        let readerEnded = false;
        let totalBytes = 0;
        const contentLengthHeader = response.headers['content-length'];
        const expectedLength = contentLengthHeader ? parseInt(String(contentLengthHeader), 10) : 0;
        const fail = (err) => {
            if (settled)
                return;
            settled = true;
            if (typeof reader.destroy === 'function')
                reader.destroy();
            if (writer) {
                writer.once('close', () => {
                    removePartialDownload(outputPath);
                    reject(err);
                });
                writer.destroy();
                return;
            }
            removePartialDownload(outputPath);
            reject(err);
        };
        const ensureWriter = () => {
            if (writer)
                return writer;
            writer = fs.createWriteStream(outputPath);
            writer.on('error', fail);
            writer.on('drain', () => {
                if (typeof reader.resume === 'function')
                    reader.resume();
            });
            writer.on('finish', () => {
                if (settled)
                    return;
                if (expectedLength && totalBytes !== expectedLength) {
                    settled = true;
                    writer?.once('close', () => {
                        removePartialDownload(outputPath);
                        reject(new Error(`PDF download incomplete: received ${totalBytes} bytes, expected ${expectedLength} bytes`));
                    });
                    return;
                }
                if (!isValidPdfFile(outputPath)) {
                    settled = true;
                    writer?.once('close', () => {
                        removePartialDownload(outputPath);
                        reject(new Error('Downloaded file failed strict PDF validation (%PDF- header, %%EOF trailer, or minimum size).'));
                    });
                    return;
                }
                settled = true;
                resolve(outputPath);
            });
            return writer;
        };
        reader.on('data', (chunk) => {
            totalBytes += chunk.length;
            if (!checked) {
                checked = true;
                const contentType = String(response.headers['content-type'] || '').toLowerCase();
                const isPdf = contentType.includes('pdf') || chunk.subarray(0, 4).toString() === '%PDF';
                if (!isPdf) {
                    const snippet = chunk.subarray(0, 4_096).toString('utf8').replace(/\s+/g, ' ').trim();
                    if (isVerificationPage(snippet, response.headers)) {
                        fail(new PdfNotReturnedError('verification', 'Resolved URL returned a verification page instead of a PDF.'));
                        return;
                    }
                    const { kind, what } = notPdfAnswer(contentType, snippet);
                    fail(new PdfNotReturnedError(kind, `Resolved URL returned ${what} instead of a PDF (content-type was ${contentType || 'unknown'}).`));
                    return;
                }
            }
            if (!ensureWriter().write(chunk)) {
                if (typeof reader.pause === 'function')
                    reader.pause();
            }
        });
        reader.on('end', () => {
            readerEnded = true;
            if (settled)
                return;
            if (!checked) {
                fail(new PdfNotReturnedError('empty', 'Resolved URL returned nothing instead of a PDF (empty response).'));
                return;
            }
            writer?.end();
        });
        reader.on('aborted', () => {
            fail(new Error('PDF download stream was aborted before completion.'));
        });
        // The stage ran out of time: stop here and leave no partial file (stageSignal.ts).
        const cancelled = () => fail(new Error('PDF download cancelled: its stage ran out of time.'));
        if (options.signal?.aborted)
            cancelled();
        else
            options.signal?.addEventListener('abort', cancelled, { once: true });
        reader.on('close', () => {
            if (!readerEnded && !settled) {
                fail(new Error('PDF download stream closed before completion.'));
            }
        });
        reader.on('error', (err) => {
            const code = typeof err?.code === 'string' && /^[A-Z0-9_]+$/.test(err.code)
                ? ` (${err.code})`
                : '';
            fail(new Error(`PDF download stream failed${code}.`));
        });
    });
}
//# sourceMappingURL=PdfDownload.js.map