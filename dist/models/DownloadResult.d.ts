/** A download's result as every layer reads it: its stages, supplementary files and Markdown. */
/** One supplementary file of an article, as collected by the entitled-access backend. */
export interface SupplementFile {
    /** The link's description on the article page. */
    label: string;
    status: "saved" | "failed" | "skipped";
    /** Saved file, inside the item's save directory. */
    file?: string;
    size?: number;
    /** Code for a failed or skipped file (http_404, html_page, too_large, ...). */
    reason?: string;
}
/** One finished funnel stage, for the local run ledger; never part of tool output. */
export interface DownloadStageRecord {
    stage: string;
    status: "ok" | "error" | "skipped";
    message: string;
    code?: string;
    path?: string;
    /** ISO time the stage started. */
    startedAt: string;
    durationMs: number;
    /** Backend details: driver, publisher, state, record/diagnostic files, identity verdict. */
    trace?: Record<string, unknown>;
    /** The Markdown's stage: what a registered site's saved page may lack (the batch's index says it). */
    possiblyMissing?: {
        figures?: number;
        references?: number;
        text?: number;
        tables?: boolean;
    };
    /** The Markdown's stage: the figures it was saved without, marked in article.md (the batch's index says them). */
    missingFigures?: string[];
    /** The Markdown's stage, a table missing: how the backend got the page's tables ready (CapturedFulltextPage.prepared). */
    tablesPrepared?: string;
    /** The Markdown's stage: a registered site's page converted by other rules than its listed ones. */
    rulesFallback?: {
        host: string;
        listed: string;
        listedResult: string;
        used: string;
        matchedBy: string;
        basis?: string;
        report?: string;
    };
}
/** The Markdown of a download: its full-text package (content markdown, or --markdown). */
export interface FulltextSummary {
    /**
     * ok: saved (missingFigures: without some figures, marked in it); incomplete: a full text
     * missing figures or a table, not kept (code figures_missing, tables_missing);
     * abstract_only / unavailable: no full text found; error: it failed.
     */
    status: "ok" | "incomplete" | "abstract_only" | "unavailable" | "error";
    source?: string;
    /** article.md */
    file?: string;
    /** The original full text it was made from (source/article.xml or .html). */
    original?: string;
    /** source/fulltext.json: the source, the DOI check, each figure's status. */
    manifest?: string;
    figures?: {
        saved: number;
        total: number;
    };
    code?: string;
    message: string;
    /** What the conversion missed or the source said (formula_missing, author_manuscript…). */
    warnings?: string[];
    /**
     * From a site not yet supported (no rules written and checked for it): its host, the rules
     * tried, what they lacked, and the saved page and check results kept for a report.
     */
    unverified?: {
        host: string;
        template?: string;
        shortfall?: {
            figures?: number;
            references?: number;
            text?: number;
            tables?: boolean;
        };
        report?: string;
        skipped?: boolean;
        matchedBy?: "publisher" | "platform" | "other";
        basis?: string;
    };
    /**
     * Saved from a registered site's page whose checks against the page found something short
     * (user, 2026-11-17): the Markdown is kept, this says what it may lack.
     */
    possiblyMissing?: {
        figures?: number;
        references?: number;
        text?: number;
        tables?: boolean;
    };
    /**
     * Saved without these figures (their labels), which did not download: each is marked at its
     * place in article.md; a batch tries them once more at its end (user, 2026-11-23).
     */
    missingFigures?: string[];
    /** A table missing (code tables_missing): how the backend got the page's tables ready (CapturedFulltextPage.prepared). */
    tablesPrepared?: string;
    /**
     * A registered site's page its listed rules did not convert (abstract only, figures or tables
     * left out), converted completely by other rules (user, 2026-11-18): which, and why.
     */
    rulesFallback?: {
        host: string;
        listed: string;
        listedResult: string;
        used: string;
        matchedBy: string;
        basis?: string;
        report?: string;
    };
}
/**
 * The article's full-text page the browser saved while on it (--fulltext): the page's
 * HTML and the figure images it fetched in the same session. Only the full-text step
 * reads it, and removes it from the result.
 */
export interface CapturedFulltextPage {
    file: string;
    /** The page's address. */
    url: string;
    images: {
        url: string;
        file: string;
    }[];
    /** The images of formulas given only as images, saved after the figures (2026-11-30). */
    formulaImages?: {
        url: string;
        file: string;
    }[];
    /**
     * How the backend got the page's tables ready, when the site loads them apart (BMJ's adapter): "<got>/<total> tables",
     * then "; " and each missing one, its page id or "a table", and why ("0/2 tables; T1 http 429, T2 http 429").
     */
    prepared?: string;
}
export interface DownloadWithFallbackResult {
    /** Present when all earlier routes failed and an arXiv preprint was saved. */
    version?: "preprint";
    arxivId?: string;
    publishedDoi?: string;
    status: "ok" | "error";
    /** The paper's title and journal as looked up for naming its folder, when known. */
    title?: string;
    journal?: string;
    path?: string;
    /** Present only when the saved full text is not a PDF (e.g. Springer TDM JATS XML). */
    format?: "jats-xml";
    /**
     * Retained file requiring review, in the run's diagnostics. ``saved``: a PDF its first page did not confirm, no
     * confirmed one found, saved all the same as ``path`` (PDF 待核对, the user 2026-12-11); else never a successful
     * download path.
     */
    review?: {
        path: string;
        reason: string;
        saved?: true;
    };
    /** Directory of the local run ledger for this call. */
    runLog?: string;
    /** Supplementary files, when content is "supplements" or "both". */
    supplements?: SupplementFile[];
    /** The Markdown (full-text package), when asked for. */
    markdown?: FulltextSummary;
    /** For the full-text step only (see CapturedFulltextPage). */
    fulltextPage?: CapturedFulltextPage;
    /** For the full-text step only: the visit that took the PDF read the article page and saw no full text. */
    fulltextNotShown?: boolean;
    attempts: Array<{
        stage: string;
        status: "ok" | "error" | "skipped";
        message: string;
        code?: string;
        /** rate_limited: seconds until this item can be tried again. */
        retryAfterSec?: number;
        /** rate_limited: whose hourly limit it is, as the school backend counts it. */
        hourlyPublisher?: string;
        /** entitled_access: the saved school it was got through, when not the default one (没权限时换下一所学校). */
        school?: string;
        /** entitled_access: no access with any of this many saved schools (没权限时换下一所学校). */
        schools?: number;
        /** entitled_access: the kind of verification that stopped it (a key of CHALLENGE_TYPE_LABELS), for the lists' words. */
        challengeType?: string;
        /** entitled_access, pdf_not_offered: the article page's own types (trace.pageKind), for "网站没有 PDF（新闻）". */
        pageKind?: string;
        /** entitled_access, pdf_transfer_timeout: the PDF's size in whole MB (trace.pdfSizeMb). */
        pdfSizeMb?: number;
        /**
         * entitled_access: the earlier schools' 没权限, kept as the paper's conclusion after a later school's visit that
         * settled nothing of access (its message says how that visit ended; otherSchools.ts's ``accessStillMissing``).
         */
        kept?: boolean;
    }>;
}
//# sourceMappingURL=DownloadResult.d.ts.map