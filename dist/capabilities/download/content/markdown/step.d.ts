import type { Searchers } from "../../../../registry/searchers.js";
import { type NetworkWatch } from "../../batch/networkLoss.js";
import type { CapturedFulltextPage, DownloadWithFallbackOptions, DownloadWithFallbackResult, FulltextSummary } from "../../types.js";
/**
 * A visit for an article's full-text page alone, no PDF (the school backend's
 * ``fulltext: "only"``): its page, if one was saved, and the backend's record.
 */
export type FulltextPageVisit = (doi: string, outputDir: string, diagnosticsDir: string) => Promise<{
    page?: CapturedFulltextPage;
    trace?: Record<string, unknown>;
    code?: string;
    message?: string;
    /** rate_limited: seconds until the publisher's hourly limit lets the page be read. */
    retryAfterSec?: number;
    /** rate_limited: whose hourly limit it is, as the school backend counts it. */
    hourlyPublisher?: string;
} | undefined>;
/**
 * The Markdown asked for without the PDF (content "markdown", or "supplements" with the
 * Markdown): its package, and nothing in its place. No source with the whole full text
 * (one missing figures is not kept) leaves the paper without it, saying why, for 接着下
 * to fetch it again (user, 2026-11-16; until then the PDF stood in). ``result``: what was
 * fetched so far (the supplementary files, or nothing). The result's status: ``partsSaved``.
 */
export declare function fulltextAlone(result: DownloadWithFallbackResult, request: DownloadWithFallbackOptions, searchers: Searchers | undefined, visitPage: FulltextPageVisit | undefined): Promise<DownloadWithFallbackResult>;
/**
 * A paper whose Markdown was asked for without its PDF (alone, or with its files): saved ("ok") when something asked
 * for was saved, its Markdown or a supplementary file, as a PDF saved with its files missing is; else failed, whatever
 * the files' check said (none listed, no rule for the site): nothing asked for came. Windows, 2026-12-10 (wintest44
 * s5a): a paper on a site with no rule for its files, its files without a rule and its Markdown not made, was counted saved; ACS's and Sage's, their
 * Markdown saved and their files failed, counted failed. The contract: the Markdown not got without the PDF fails the
 * paper (json-output-contract.zh.md).
 */
export declare function partsSaved(result: Pick<DownloadWithFallbackResult, "supplements">, markdown: FulltextSummary | undefined): "ok" | "error";
/**
 * 接着下 (resume.ts): the Markdown of a paper whose PDF a batch saved before (``mainPath``),
 * beside it; the PDF is not downloaded again. ok when the Markdown, or a file ``result``
 * went for, was saved (``partsSaved``).
 */
export declare function markdownBeside(result: DownloadWithFallbackResult, mainPath: string, request: DownloadWithFallbackOptions, searchers: Searchers | undefined, visitPage: FulltextPageVisit | undefined): Promise<DownloadWithFallbackResult>;
/**
 * Adds the paper's full-text package to its result, when the request asks for one. When no
 * source has it and the browser did not open the article (its PDF came from an open stage),
 * its page gets a visit alone (user, 2026-11-14): a site with rules, or one not yet supported
 * that the checks try (user, 2026-11-16), unless this batch gave up the site its DOI's prefix
 * leads to.
 * ``visitPage`` "later": a batch's open lane, which has no browser; such a paper is left as
 * it was ("later": nothing recorded) for the browser's lane to call this again with the visit.
 */
export declare function fulltextForItem(result: DownloadWithFallbackResult, request: DownloadWithFallbackOptions, searchers?: Searchers, visitPage?: FulltextPageVisit): Promise<FulltextSummary | undefined>;
export declare function fulltextForItem(result: DownloadWithFallbackResult, request: DownloadWithFallbackOptions, searchers: Searchers | undefined, visitPage: "later"): Promise<FulltextSummary | "later" | undefined>;
/** A Markdown saved without some figures (each marked in it): a batch tries them once more at its end. */
export declare function figuresMissing(result: Pick<DownloadWithFallbackResult, "markdown"> | undefined): boolean;
/**
 * A batch's end (user, 2026-11-23: "批量最后再试一次图片，仍缺的保留 Markdown 并标明缺哪张图"): the
 * figures the paper's saved Markdown lacks, downloaded once more by Pro, each that comes put in
 * its place. The Markdown stays saved either way; its new state is a "markdown" stage of its
 * own (the run's records and the batch's list say what is still missing).
 */
export declare function figuresOnceMore(result: DownloadWithFallbackResult, request: DownloadWithFallbackOptions): Promise<void>;
/**
 * fulltextForItem, asked again after a network loss: the Markdown's attempt the lost network
 * failed is taken back and the Markdown fetched anew once it is back.
 */
export declare function markdownPastNetworkLoss(result: DownloadWithFallbackResult, request: DownloadWithFallbackOptions, searchers: Searchers, visit: FulltextPageVisit | undefined, watch: NetworkWatch): Promise<void>;
//# sourceMappingURL=step.d.ts.map