import axios from 'axios';
import { setTimeout as pause } from 'node:timers/promises';
import { TIMEOUTS, USER_AGENT } from '../../../../../../config/constants.js';
import { normalizeArxivId } from '../../../../../../infrastructure/arxiv.js';
import { currentStageSignal } from '../../../../../../infrastructure/http/stageSignal.js';
import { downloadPdfFromUrl, PdfNotReturnedError, PdfRequestError, safeFilename } from '../../../../../../infrastructure/pdf/PdfDownload.js';
import { readLandingPage } from '../landingPage.js';
import { browserFallsBack, oaHostPolicy, openCopyFailureCode } from '../oaHosts.js';
const DOI_API = 'https://doi.org';
const CANDIDATE_TIMEOUT_MS = 30_000;
const MAX_PDF_URLS = 2;
/** Zenodo's API took 4–8 s from Europe and over 10 s from Asia (2026-12-07). */
const ZENODO_TIMEOUT_MS = 30_000;
const DATACITE_API = 'https://api.datacite.org/dois';
/**
 * How long a repository that answered 5xx is given before its one more try. ETH's Research Collection
 * answered "500 Service Unavailable … capacity problems. Please try again later" to its record page and to
 * its file link, a few requests in ten, whatever the headers (2026-12-09).
 */
const BUSY_RETRY_MS = 5_000;
/** DataCite's API answers in well under a second; the name is not worth holding a saved PDF up for long. */
const NAMING_TIMEOUT_MS = 8_000;
/**
 * Where the DOI itself leads, after the indexes (Unpaywall) had nothing.
 *
 * doi.org says which agency registered the DOI and the address it points to,
 * without visiting that address. A DOI that points straight at a PDF is
 * downloaded, whoever registered it. A DOI registered elsewhere than Crossref
 * (DataCite, JaLC, mEDRA …) is mostly a repository's record (Zenodo, DSpace,
 * institutional repositories), which Unpaywall does not index: its landing page
 * is read once and the PDF it declares (citation_pdf_url) is downloaded. A
 * Crossref DOI leads to the publisher's article page, which is left to the
 * later stages (publisher API, the browser).
 */
export function createDoiLandingTier(options = {}) {
    return {
        id: 'doi_landing',
        stage: 'doi_landing',
        run: (context) => tryDoiLanding(context, options.busyRetryMs ?? BUSY_RETRY_MS),
    };
}
async function tryDoiLanding(context, busyRetryMs) {
    if (!context.doi)
        return { status: 'skipped', message: 'DOI not provided.' };
    const doi = context.doi;
    try {
        const [agency, target] = await Promise.all([registrationAgency(doi), doiTarget(doi)]);
        if (!target)
            return { status: 'skipped', message: 'doi.org gives no address for this DOI.' };
        const trace = { agency: agency || 'unknown', target };
        const filename = `doi_${safeFilename(doi)}`;
        const busy = (url, fetch) => onceMoreWhenBusy(url, trace, busyRetryMs, fetch);
        let naming;
        const saved = async (path, pdfUrl) => {
            const named = await naming;
            return { status: 'ok', path, message: path, trace: { ...trace, pdfUrl }, ...(named ? { naming: named } : {}) };
        };
        const policy = deferOrPolicy(context, target);
        if (policy === 'preprint') {
            return { status: 'skipped', message: 'The DOI leads to arXiv; deferred to the final preprint stage.', trace };
        }
        if (policy === 'excluded')
            return { status: 'skipped', message: 'The DOI leads to an unusable address.', trace };
        if (looksLikePdf(target)) {
            if (policy === 'browser')
                return browserOnly(target, trace);
            return saved(await busy(target, () => downloadPdfFromUrl(target, context.savePath, filename, { timeoutMs: CANDIDATE_TIMEOUT_MS })), target);
        }
        if (!agency || agency === 'Crossref') {
            return {
                status: 'skipped',
                message: agency
                    ? 'Registered with Crossref: the DOI leads to the publisher\'s article page, left to the later stages.'
                    : 'The DOI\'s registration agency could not be looked up.',
                trace,
            };
        }
        if (policy === 'browser')
            return browserOnly(target, trace);
        // Asked beside the record: the indexes the paper was named by before the download knew nothing of it.
        if (agency === 'DataCite' && !context.outputMetadata?.journal)
            naming = dataciteNaming(doi);
        const zenodo = await zenodoRecord(target);
        let pdfUrls;
        if (zenodo) {
            trace.via = 'zenodo_api';
            useRecordTitle(context, zenodo.title);
            if (zenodo.pdfUrls.length === 0)
                return { status: 'skipped', message: 'The Zenodo record has no PDF file.', trace };
            pdfUrls = zenodo.pdfUrls;
        }
        else {
            let landing;
            try {
                landing = await busy(target, () => readLandingPage(target));
            }
            catch (error) {
                return { status: 'error', message: `${new URL(target).hostname}: the record's page could not be read (${errorText(error)})`, trace };
            }
            trace.landing = landing.url;
            useRecordTitle(context, landing.title);
            if (landing.isPdf) {
                return saved(await busy(landing.url, () => downloadPdfFromUrl(landing.url, context.savePath, filename, { timeoutMs: CANDIDATE_TIMEOUT_MS })), landing.url);
            }
            if (landing.pdfUrls.length === 0) {
                return { status: 'skipped', message: 'The DOI\'s landing page declares no PDF.', trace };
            }
            pdfUrls = landing.pdfUrls;
        }
        const browserHosts = new Set();
        const failures = [];
        let tried = 0;
        for (const pdfUrl of pdfUrls) {
            const pdfPolicy = deferOrPolicy(context, pdfUrl);
            if (pdfPolicy === 'preprint' || pdfPolicy === 'excluded')
                continue;
            if (pdfPolicy === 'browser') {
                browserHosts.add(new URL(pdfUrl).hostname);
                continue;
            }
            if (tried >= MAX_PDF_URLS)
                break;
            tried += 1;
            try {
                return saved(await busy(pdfUrl, () => downloadPdfFromUrl(pdfUrl, context.savePath, filename, { timeoutMs: CANDIDATE_TIMEOUT_MS })), pdfUrl);
            }
            catch (error) {
                const kind = error instanceof PdfNotReturnedError ? error.kind : undefined;
                if (kind && browserFallsBack(pdfUrl))
                    browserHosts.add(new URL(pdfUrl).hostname);
                else
                    failures.push({ host: new URL(pdfUrl).hostname, message: errorText(error), kind });
            }
        }
        if (browserHosts.size > 0 && failures.length === 0)
            return browserOnly([...browserHosts].join(', '), trace);
        if (failures.length > 0) {
            const code = openCopyFailureCode(failures);
            return { status: 'error', ...(code ? { code } : {}), message: failures.map((f) => `${f.host}: ${f.message}`).join('; '), trace };
        }
        return { status: 'skipped', message: 'The landing page\'s PDF is a preprint or unusable.', trace };
    }
    catch (error) {
        const code = error instanceof PdfNotReturnedError ? openCopyFailureCode([{ host: '', message: '', kind: error.kind }]) : undefined;
        return { status: 'error', ...(code ? { code } : {}), message: errorText(error) };
    }
}
function errorText(error) {
    return error instanceof Error ? error.message : String(error);
}
/** The HTTP status a failed request was answered with (axios's, or the PDF download's); undefined when none. */
function httpStatus(error) {
    const status = error instanceof PdfRequestError ? error.status : error?.response?.status;
    return typeof status === 'number' ? status : undefined;
}
/**
 * ``fetch`` of ``url``, once more after ``waitMs`` when its server answered 5xx: busy for a moment, not refusing
 * (BUSY_RETRY_MS). The retry is noted in ``trace.retried`` for the run's record, and in the error when it failed again.
 * 4xx, timeouts and pages that are not a PDF are not tried again.
 */
async function onceMoreWhenBusy(url, trace, waitMs, fetch) {
    try {
        return await fetch();
    }
    catch (error) {
        const status = httpStatus(error);
        if (status === undefined || status < 500)
            throw error;
        const retried = Array.isArray(trace.retried) ? trace.retried : [];
        trace.retried = [...retried, `${new URL(url).hostname} HTTP ${status}, tried again after ${waitMs / 1000} s`];
        const signal = currentStageSignal();
        await pause(waitMs, undefined, signal ? { signal } : {});
        try {
            return await fetch();
        }
        catch (again) {
            if (again instanceof Error) {
                const first = errorText(error).replace(/([^.])$/, '$1.');
                again.message = errorText(again) === errorText(error)
                    ? `${first} The same again after ${waitMs / 1000} s.`
                    : `${first} After ${waitMs / 1000} s: ${errorText(again)}`;
            }
            throw again;
        }
    }
}
/** The host policy of ``url``; an arXiv address is noted for the final preprint stage. */
function deferOrPolicy(context, url) {
    const policy = oaHostPolicy(url);
    if (policy === 'preprint') {
        const id = normalizeArxivId(url);
        if (id)
            (context.preprintIds ||= []).push(id);
    }
    return policy;
}
function browserOnly(where, trace) {
    let host = where;
    try {
        host = new URL(where).hostname;
    }
    catch {
        // Already host names.
    }
    return {
        status: 'skipped',
        code: 'browser_only',
        message: `The DOI's copy on ${host} needs a browser; left to entitled access.`,
        trace,
    };
}
/**
 * The identity check (OpenAccessFallbackService) needs the paper's title when its PDF does not print
 * the DOI, as repository copies seldom do, and Crossref, which the funnel asks for a missing title,
 * does not know DOIs registered elsewhere: the title of the record the DOI itself leads to.
 */
function useRecordTitle(context, title) {
    if (!context.title?.trim() && title?.trim())
        context.title = title.trim();
}
/**
 * Zenodo's record pages take 15–30 s to render (2026-12-07) while its records API answers in a few:
 * the PDF files and title of the record a zenodo.org address names, through the API. ``null`` for another host.
 */
async function zenodoRecord(target) {
    let url;
    try {
        url = new URL(target);
    }
    catch {
        return null;
    }
    if (url.hostname !== 'zenodo.org' && url.hostname !== 'www.zenodo.org')
        return null;
    const record = /\/records?\/(\d+)/.exec(url.pathname)?.[1] ?? /\/doi\/10\.5281\/zenodo\.(\d+)/i.exec(url.pathname)?.[1];
    if (!record)
        return null;
    const response = await lookup(`https://zenodo.org/api/records/${record}`, ZENODO_TIMEOUT_MS);
    if (response.status !== 200)
        return { pdfUrls: [] };
    const files = Array.isArray(response.data?.files) ? response.data.files : [];
    const title = response.data?.metadata?.title;
    return {
        pdfUrls: files
            .filter((file) => /\.pdf$/i.test(String(file?.key || '')) && typeof file?.links?.self === 'string')
            .map((file) => String(file.links.self)),
        ...(typeof title === 'string' && title.trim() ? { title } : {}),
    };
}
/**
 * What DataCite says of a record the indexes did not know (Crossref, OpenAlex and PubMed name the paper first),
 * for its file's name: the journal it was published in when the record says so, else the repository that keeps
 * it (Zenodo, a university's), the date it was issued, its title. A Zenodo record was named 未知期刊_未知年份
 * (2026-12-09). Undefined when DataCite does not answer in time.
 */
export async function dataciteNaming(doi) {
    try {
        const response = await lookup(`${DATACITE_API}/${doiPath(doi)}?include=client`, NAMING_TIMEOUT_MS);
        const record = response.status === 200 ? response.data?.data?.attributes : undefined;
        if (!record)
            return undefined;
        const text = (value) => (typeof value === 'string' ? value.trim() : '');
        const publishedIn = (Array.isArray(record.relatedItems) ? record.relatedItems : [])
            .find((item) => item?.relationType === 'IsPublishedIn' && text(item?.titles?.[0]?.title));
        const journal = text(record.container?.title) || text(publishedIn?.titles?.[0]?.title);
        const client = (Array.isArray(response.data?.included) ? response.data.included : [])
            .find((item) => item?.type === 'clients' && text(item?.attributes?.name));
        const repository = text(client?.attributes?.name);
        const issued = (Array.isArray(record.dates) ? record.dates : [])
            .map((date) => (date?.dateType === 'Issued' ? /^(\d{4})-(\d{2})/.exec(text(date.date)) : null))
            .find(Boolean);
        const year = Number(issued?.[1] ?? record.publicationYear);
        const title = text(record.titles?.[0]?.title);
        const named = {
            ...(journal ? { journal } : repository ? { repository } : {}),
            ...(Number.isInteger(year) && year > 0 ? { year } : {}),
            ...(issued ? { issued: `${issued[1]}-${issued[2]}` } : {}),
            ...(title ? { title } : {}),
        };
        return Object.keys(named).length ? named : undefined;
    }
    catch {
        // The name then is what the indexes gave; the download itself is not held up.
        return undefined;
    }
}
function looksLikePdf(url) {
    try {
        return /\.pdf$/i.test(new URL(url).pathname);
    }
    catch {
        return false;
    }
}
function doiPath(doi) {
    return doi.split('/').map(encodeURIComponent).join('/');
}
function lookup(url, timeoutMs = TIMEOUTS.REPOSITORY_SEARCH) {
    const signal = currentStageSignal();
    return axios.get(url, {
        timeout: timeoutMs,
        ...(signal ? { signal } : {}),
        headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
        validateStatus: (status) => status < 500,
    });
}
/** "Crossref", "DataCite", "JaLC", "mEDRA" …; "" when doi.org does not say. */
export async function registrationAgency(doi) {
    try {
        const response = await lookup(`${DOI_API}/ra/${doiPath(doi)}`);
        const entry = Array.isArray(response.data) ? response.data[0] : undefined;
        return typeof entry?.RA === 'string' ? entry.RA : '';
    }
    catch {
        return '';
    }
}
/** The address the DOI points to, read from its handle record (the address itself is not visited). */
export async function doiTarget(doi) {
    const response = await lookup(`${DOI_API}/api/handles/${doiPath(doi)}?type=URL`);
    if (response.status !== 200 || response.data?.responseCode !== 1)
        return '';
    const values = Array.isArray(response.data.values) ? response.data.values : [];
    const value = values.find((item) => item?.type === 'URL')?.data?.value;
    return typeof value === 'string' && /^https?:\/\//i.test(value) ? value : '';
}
//# sourceMappingURL=doiLanding.js.map