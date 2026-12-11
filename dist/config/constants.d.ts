/**
 * Application constants and configuration
 * Centralized configuration for timeouts, limits, and other settings
 */
/**
 * API Timeout Configuration (in milliseconds)
 */
export declare const TIMEOUTS: {
    /** Default timeout for API requests */
    readonly DEFAULT: 30000;
    /** Extended timeout for slow APIs */
    readonly EXTENDED: 60000;
    /** Short timeout for health checks */
    readonly HEALTH_CHECK: 10000;
    /** Timeout for PDF downloads */
    readonly DOWNLOAD: 120000;
    /** Timeout for batch operations */
    readonly BATCH: 90000;
    /** Per-source timeout for fan-out operations */
    readonly SOURCE_TASK: 15000;
    /** Timeout buffer for withTimeout wrapper */
    readonly BUFFER: 5000;
    /**
     * Wall-clock cap for one non-entitled download stage. Library socket
     * timeouts only fire on idle sockets; a trickling or proxied response can
     * otherwise hold a whole download for many minutes.
     */
    readonly FALLBACK_STAGE: 180000;
    /** Wall-clock cap for one repository search (one source, one query) */
    readonly REPOSITORY_SEARCH: 10000;
};
/**
 * API Endpoints
 */
export declare const API_ENDPOINTS: {
    readonly CROSSREF: "https://api.crossref.org/works";
    readonly OPENCITATIONS: "https://opencitations.net/index/coci/api/v1";
    readonly WOS_STARTER: "https://api.clarivate.com/apis/wos-starter";
    readonly SPRINGER_META: "https://api.springernature.com/meta/v2";
    readonly SPRINGER_OA: "https://api.springernature.com/openaccess";
    readonly ELSEVIER: "https://api.elsevier.com";
    readonly SEMANTIC_SCHOLAR: "https://api.semanticscholar.org/graph/v1";
    readonly PUBMED: "https://eutils.ncbi.nlm.nih.gov/entrez/eutils";
    readonly BIORXIV: "https://api.biorxiv.org";
    readonly MEDRXIV: "https://api.medrxiv.org";
    readonly DBLP: "https://dblp.org/search/publ/api";
    readonly IEEE_XPLORE: "https://ieeexploreapi.ieee.org/api/v1/search/articles";
    readonly OPENREVIEW: "https://api.openreview.net";
};
/**
 * Default User Agent
 */
export declare const USER_AGENT = "PaperSearch/0.4 (Academic Research Tool)";
/**
 * Default mailto for Crossref polite pool
 */
export declare const DEFAULT_MAILTO: string;
//# sourceMappingURL=constants.d.ts.map