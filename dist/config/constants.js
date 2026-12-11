/**
 * Application constants and configuration
 * Centralized configuration for timeouts, limits, and other settings
 */
/**
 * API Timeout Configuration (in milliseconds)
 */
export const TIMEOUTS = {
    /** Default timeout for API requests */
    DEFAULT: 30000,
    /** Extended timeout for slow APIs */
    EXTENDED: 60000,
    /** Short timeout for health checks */
    HEALTH_CHECK: 10000,
    /** Timeout for PDF downloads */
    DOWNLOAD: 120000,
    /** Timeout for batch operations */
    BATCH: 90000,
    /** Per-source timeout for fan-out operations */
    SOURCE_TASK: 15000,
    /** Timeout buffer for withTimeout wrapper */
    BUFFER: 5000,
    /**
     * Wall-clock cap for one non-entitled download stage. Library socket
     * timeouts only fire on idle sockets; a trickling or proxied response can
     * otherwise hold a whole download for many minutes.
     */
    FALLBACK_STAGE: 180000,
    /** Wall-clock cap for one repository search (one source, one query) */
    REPOSITORY_SEARCH: 10000
};
/**
 * API Endpoints
 */
export const API_ENDPOINTS = {
    CROSSREF: 'https://api.crossref.org/works',
    OPENCITATIONS: 'https://opencitations.net/index/coci/api/v1',
    WOS_STARTER: 'https://api.clarivate.com/apis/wos-starter',
    SPRINGER_META: 'https://api.springernature.com/meta/v2',
    SPRINGER_OA: 'https://api.springernature.com/openaccess',
    ELSEVIER: 'https://api.elsevier.com',
    SEMANTIC_SCHOLAR: 'https://api.semanticscholar.org/graph/v1',
    PUBMED: 'https://eutils.ncbi.nlm.nih.gov/entrez/eutils',
    BIORXIV: 'https://api.biorxiv.org',
    MEDRXIV: 'https://api.medrxiv.org',
    DBLP: 'https://dblp.org/search/publ/api',
    IEEE_XPLORE: 'https://ieeexploreapi.ieee.org/api/v1/search/articles',
    OPENREVIEW: 'https://api.openreview.net'
};
/**
 * Default User Agent
 */
export const USER_AGENT = 'PaperSearch/0.4 (Academic Research Tool)';
/**
 * Default mailto for Crossref polite pool
 */
export const DEFAULT_MAILTO = process.env.CROSSREF_MAILTO || 'papersearch@example.com';
//# sourceMappingURL=constants.js.map