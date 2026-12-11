import { normalizeArxivId } from '../../../../../../infrastructure/arxiv.js';
import { downloadPdfFromUrl, PdfNotReturnedError, safeFilename } from '../../../../../../infrastructure/pdf/PdfDownload.js';
import { readLandingPage } from '../landingPage.js';
import { browserFallsBack, oaHostPolicy, openCopyFailureCode } from '../oaHosts.js';
const CANDIDATE_TIMEOUT_MS = 30_000;
const MAX_HTTP_CANDIDATES = 4;
/** Pages read for the PDF they declare, a paper: locations given as pages, and locations that answered with one. */
const MAX_PAGES = 2;
export function createUnpaywallTier() {
    return {
        id: 'unpaywall',
        stage: 'unpaywall',
        run: tryUnpaywall
    };
}
/**
 * Tries Unpaywall's OA locations in order. Copies on hosts that refuse plain
 * HTTP are not attempted here: they are reported as browser_only and left to
 * the browser stage. arXiv copies are deferred to the final preprint stage.
 */
async function tryUnpaywall(context) {
    if (!context.doi) {
        return { status: 'skipped', message: 'DOI not provided.' };
    }
    const unpaywall = context.searchers.unpaywall;
    if (!unpaywall?.resolvePdfCandidates) {
        return { status: 'skipped', message: 'Unpaywall searcher unavailable.' };
    }
    try {
        const candidates = await unpaywall.resolvePdfCandidates(context.doi);
        if (candidates.length === 0) {
            return { status: 'skipped', message: 'No OA PDF URL found or email not configured.' };
        }
        const browserHosts = new Set();
        const failures = [];
        let tried = 0;
        let pagesRead = 0;
        // A published copy, even one only a browser can fetch, beats an accepted or
        // submitted manuscript: earlier versions are used only when none exists.
        const usable = candidates.filter((candidate) => {
            const policy = oaHostPolicy(candidate.url);
            if (policy === 'preprint') {
                const id = normalizeArxivId(candidate.url);
                if (id)
                    (context.preprintIds ||= []).push(id);
            }
            return policy !== 'excluded' && policy !== 'preprint';
        });
        const publishedOnly = usable.some((candidate) => candidate.version === 'publishedVersion');
        const filename = `unpaywall_${safeFilename(context.doi)}`;
        for (const candidate of usable) {
            const policy = oaHostPolicy(candidate.url);
            if (publishedOnly && candidate.version !== 'publishedVersion')
                continue;
            const host = new URL(candidate.url).hostname;
            if (policy === 'browser') {
                browserHosts.add(host);
                continue;
            }
            if (tried >= MAX_HTTP_CANDIDATES)
                break;
            // A location given only as its page: the PDF that page declares (at most MAX_PAGES pages a paper).
            let pdfUrl = candidate.url;
            let page;
            if (candidate.page) {
                if (pagesRead >= MAX_PAGES)
                    continue;
                pagesRead += 1;
                page = candidate.url;
                pdfUrl = await declaredPdf(candidate.url);
                if (!pdfUrl) {
                    failures.push({ host, message: 'its page declares no PDF', kind: 'web_page' });
                    continue;
                }
            }
            tried += 1;
            try {
                const path = await downloadPdfFromUrl(pdfUrl, context.savePath, filename, { timeoutMs: CANDIDATE_TIMEOUT_MS });
                return { status: 'ok', path, message: path, trace: { ...candidate, ...(page ? { page, pdfUrl } : {}) } };
            }
            catch (error) {
                const kind = error instanceof PdfNotReturnedError ? error.kind : undefined;
                const message = error instanceof Error ? error.message : String(error);
                if (kind && browserFallsBack(pdfUrl)) {
                    browserHosts.add(new URL(pdfUrl).hostname);
                    continue;
                }
                // A location that answered with its record's page, not its PDF (HAL, DSpace): the PDF it declares.
                const declared = !page && kind === 'web_page' && pagesRead < MAX_PAGES ? (pagesRead += 1, await declaredPdf(pdfUrl)) : '';
                if (declared) {
                    try {
                        const path = await downloadPdfFromUrl(declared, context.savePath, filename, { timeoutMs: CANDIDATE_TIMEOUT_MS });
                        return { status: 'ok', path, message: path, trace: { ...candidate, page: pdfUrl, pdfUrl: declared } };
                    }
                    catch (retry) {
                        const retryKind = retry instanceof PdfNotReturnedError ? retry.kind : undefined;
                        if (retryKind && browserFallsBack(declared))
                            browserHosts.add(new URL(declared).hostname);
                        else
                            failures.push({ host: new URL(declared).hostname, message: retry instanceof Error ? retry.message : String(retry), kind: retryKind });
                        continue;
                    }
                }
                failures.push({ host: new URL(pdfUrl).hostname, message, kind });
            }
        }
        if (browserHosts.size > 0) {
            return {
                status: 'skipped',
                code: 'browser_only',
                message: `Open-access copy on ${[...browserHosts].join(', ')} needs a browser; left to entitled access.`,
                ...(failures.length ? { trace: { errors: failures.map(describe) } } : {})
            };
        }
        if (failures.length > 0) {
            const code = openCopyFailureCode(failures);
            return { status: 'error', ...(code ? { code } : {}), message: failures.map(describe).join('; ') };
        }
        return { status: 'skipped', message: 'No usable published OA PDF location; arXiv is deferred to the final preprint stage.' };
    }
    catch (error) {
        return { status: 'error', message: error?.message || String(error) };
    }
}
/** The PDF a location's page declares (citation_pdf_url) on a host plain requests may fetch; "" when none. */
async function declaredPdf(pageUrl) {
    try {
        const landing = await readLandingPage(pageUrl);
        return landing.pdfUrls.find((url) => url !== pageUrl && oaHostPolicy(url) === 'http') || '';
    }
    catch {
        return '';
    }
}
function describe(failure) {
    return `${failure.host}: ${failure.message}`;
}
//# sourceMappingURL=unpaywall.js.map