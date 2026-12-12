/** How long a search of several sources waits for Crossref and the sources searched through it. */
const CROSSREF_WAIT_MS = 45000;
export const PLATFORM_METADATA = [
    {
        id: 'crossref',
        dateWindow: 'days',
        displayName: 'Crossref',
        sorts: ['date', 'citations'],
        listOrder: 'relevance',
        sourceKind: 'official-api',
        defaultInAll: true,
        noKeyDefault: true,
        hitCount: 'ranked',
        // Crossref took 5 to 15 seconds a search on 2026-12-07; the default 15 s wait lost it in most groups.
        searchTimeoutMs: CROSSREF_WAIT_MS,
        supportedOptions: ['maxResults', 'year', 'author', 'journal', 'sortBy', 'sortOrder'],
        withoutWords: ['journal', 'author'],
        schemaKind: 'crossref',
        supportsDoiLookup: true,
        doiLookupOrder: 10,
        capabilityProfileSources: [{ group: 'metadata_free', order: 10 }],
        capabilityGroups: ['metadata_search']
    },
    {
        id: 'openalex',
        dateWindow: 'days',
        displayName: 'OpenAlex',
        sorts: ['date', 'citations'],
        listOrder: 'relevance',
        sourceKind: 'official-api',
        defaultInAll: true,
        hitCount: 'exact',
        supportedOptions: ['maxResults', 'year', 'author', 'journal', 'sortBy'],
        withoutWords: ['journal', 'author'],
        schemaKind: 'openalex',
        optionalConfigKeys: [['OPENALEX_API_KEY']],
        supportsDoiLookup: true,
        doiLookupOrder: 20,
        capabilityProfileSources: [{ group: 'metadata_free', order: 20 }],
        capabilityGroups: ['metadata_search', 'pdf_discovery']
    },
    {
        id: 'pubmed',
        dateWindow: 'days',
        displayName: 'PubMed',
        sorts: ['date'],
        listOrder: 'relevance',
        sourceKind: 'official-api',
        defaultInAll: true,
        noKeyDefault: true,
        hitCount: 'exact',
        optionalConfigKeys: [['PUBMED_API_KEY'], ['NCBI_EMAIL'], ['NCBI_TOOL']],
        supportedOptions: ['maxResults', 'year', 'author', 'journal', 'sortBy'],
        withoutWords: ['journal', 'author'],
        schemaKind: 'pubmed',
        supportsDoiLookup: true,
        doiLookupOrder: 40,
        capabilityProfileSources: [{ group: 'metadata_free', order: 30 }],
        capabilityGroups: ['metadata_search']
    },
    {
        id: 'pmc',
        dateWindow: 'days',
        aliases: ['pubmed_central'],
        displayName: 'PubMed Central',
        sorts: ['date'],
        listOrder: 'relevance',
        sourceKind: 'official-api',
        defaultInAll: true,
        hitCount: 'exact',
        supportedOptions: ['maxResults', 'year', 'author', 'journal', 'sortBy'],
        withoutWords: ['journal', 'author'],
        schemaKind: 'pmc-style',
        supportsDoiLookup: true,
        isRepository: true,
        repositoryFallbackOrder: 10,
        doiLookupOrder: 50,
        capabilityProfileSources: [
            { group: 'metadata_free', order: 40 },
            { group: 'pdf_open_access', order: 40 }
        ],
        capabilityGroups: ['metadata_search', 'pdf_discovery']
    },
    {
        id: 'europepmc',
        dateWindow: 'days',
        aliases: ['europe_pmc'],
        displayName: 'Europe PMC',
        sorts: ['date', 'citations'],
        listOrder: 'relevance-recent',
        sourceKind: 'official-api',
        defaultInAll: true,
        noKeyDefault: true,
        hitCount: 'exact',
        // Europe PMC takes up to half a minute to answer at times (2026-12-07: 4 to 33 s, and 503s).
        searchTimeoutMs: 75000,
        supportedOptions: ['maxResults', 'year', 'author', 'journal', 'sortBy'],
        withoutWords: ['journal', 'author'],
        schemaKind: 'pmc-style',
        supportsDoiLookup: true,
        isRepository: true,
        repositoryFallbackOrder: 20,
        doiLookupOrder: 60,
        capabilityProfileSources: [
            { group: 'metadata_free', order: 50 },
            { group: 'pdf_open_access', order: 50 }
        ],
        capabilityGroups: ['metadata_search', 'pdf_discovery']
    },
    {
        id: 'arxiv',
        dateWindow: 'days',
        displayName: 'arXiv',
        sorts: ['date'],
        listOrder: 'relevance',
        sourceKind: 'official-api',
        defaultInAll: true,
        noKeyDefault: true,
        supportedOptions: ['maxResults', 'year', 'author', 'category', 'sortBy', 'sortOrder'],
        withoutWords: ['author'],
        schemaKind: 'arxiv',
        supportsDoiLookup: true,
        doiLookupOrder: 90,
        capabilityProfileSources: [
            { group: 'metadata_free', order: 60 },
            { group: 'pdf_open_access', order: 10 }
        ],
        capabilityGroups: ['metadata_search', 'pdf_discovery']
    },
    {
        id: 'biorxiv',
        dateWindow: 'days',
        displayName: 'bioRxiv',
        sorts: ['date', 'citations'],
        listOrder: 'relevance-recent',
        sourceKind: 'official-api',
        defaultInAll: true,
        supportedOptions: ['maxResults', 'year', 'author', 'days', 'category', 'sortBy'],
        // Words are searched through Europe PMC (its preprints), with its hit count and its wait.
        hitCount: 'exact',
        searchTimeoutMs: 75000,
        schemaKind: 'biorxiv',
        capabilityProfileSources: [
            { group: 'metadata_free', order: 70 },
            { group: 'pdf_open_access', order: 20 }
        ],
        capabilityGroups: ['metadata_search', 'pdf_discovery']
    },
    {
        id: 'medrxiv',
        dateWindow: 'days',
        displayName: 'medRxiv',
        sorts: ['date', 'citations'],
        listOrder: 'relevance-recent',
        sourceKind: 'official-api',
        defaultInAll: true,
        supportedOptions: ['maxResults', 'year', 'author', 'days', 'category', 'sortBy'],
        // Words are searched through Europe PMC (its preprints), with its hit count and its wait.
        hitCount: 'exact',
        searchTimeoutMs: 75000,
        schemaKind: 'medrxiv',
        capabilityProfileSources: [
            { group: 'metadata_free', order: 80 },
            { group: 'pdf_open_access', order: 30 }
        ],
        capabilityGroups: ['metadata_search', 'pdf_discovery']
    },
    {
        id: 'semantic',
        dateWindow: 'days',
        displayName: 'Semantic Scholar',
        listOrder: 'relevance',
        sorts: ['date', 'citations'],
        sourceKind: 'official-api',
        defaultInAll: true,
        hitCount: 'ranked',
        worksOnlyWithKey: true,
        optionalConfigKeys: [['SEMANTIC_SCHOLAR_API_KEY']],
        supportedOptions: ['maxResults', 'year', 'fieldsOfStudy', 'sortBy', 'sortOrder'],
        schemaKind: 'semantic-scholar',
        supportsDoiLookup: true,
        capabilityProfileSources: [{ group: 'metadata_free', order: 90 }],
        capabilityGroups: ['metadata_search', 'citation_expansion', 'body_snippet_search', 'pdf_discovery']
    },
    {
        id: 'iacr',
        displayName: 'IACR ePrint',
        sourceKind: 'html',
        defaultInAll: true,
        supportedOptions: ['maxResults', 'fetchDetails'],
        schemaKind: 'iacr',
        capabilityProfileSources: [
            { group: 'metadata_free', order: 100 },
            { group: 'pdf_open_access', order: 140 }
        ],
        capabilityGroups: ['metadata_search', 'pdf_discovery']
    },
    {
        id: 'core',
        displayName: 'CORE',
        listOrder: 'relevance',
        sourceKind: 'official-api',
        defaultInAll: true,
        // Any one word matches (2026-12-07): its total is not the number of relevant works.
        hitCount: 'ranked',
        optionalConfigKeys: [['CORE_API_KEY']],
        supportedOptions: ['maxResults', 'year'],
        schemaKind: 'core',
        isRepository: true,
        repositoryFallbackOrder: 30,
        doiLookupOrder: 70,
        capabilityProfileSources: [
            { group: 'metadata_free', order: 110 },
            { group: 'pdf_open_access', order: 60 }
        ],
        capabilityGroups: ['metadata_search', 'pdf_discovery']
    },
    {
        id: 'openaire',
        // Its years are checked on the records it lists: its search answers 500 to a date parameter (2026-12-12).
        dateWindow: 'none',
        displayName: 'OpenAIRE',
        sourceKind: 'official-api',
        defaultInAll: true,
        supportedOptions: ['maxResults', 'year'],
        schemaKind: 'pmc-style',
        isRepository: true,
        repositoryFallbackOrder: 40,
        capabilityProfileSources: [
            { group: 'metadata_free', order: 120 },
            { group: 'pdf_open_access', order: 70 }
        ],
        capabilityGroups: ['metadata_search', 'pdf_discovery']
    },
    {
        id: 'googlescholar',
        aliases: ['scholar', 'google_scholar'],
        displayName: 'Google Scholar',
        sourceKind: 'html',
        defaultInAll: false,
        optionalConfigKeys: [
            ['GOOGLE_SCHOLAR_PROXY_URL'],
            ['SCHOLAR_RATE_LIMIT_RPS'],
            ['SCHOLAR_MAX_RETRIES'],
            ['SCHOLAR_TIMEOUT_MS']
        ],
        supportedOptions: ['maxResults', 'year', 'author'],
        schemaKind: 'google-scholar',
        capabilityProfileSources: [{ group: 'metadata_free', order: 130 }],
        capabilityGroups: ['metadata_search'],
        description: 'Best-effort HTML discovery; use explicitly because Scholar may return anti-bot challenges.'
    },
    {
        id: 'webofscience',
        aliases: ['wos'],
        displayName: 'Web of Science',
        sorts: ['date', 'citations'],
        sourceKind: 'official-api',
        defaultInAll: true,
        configKeys: [['WOS_API_KEY']],
        optionalConfigKeys: [['WOS_API_VERSION']],
        supportedOptions: ['maxResults', 'year', 'author', 'journal', 'sortBy', 'sortOrder'],
        schemaKind: 'webofscience',
        doiLookupOrder: 80,
        capabilityProfileSources: [{ group: 'metadata_entitled', order: 10 }],
        capabilityGroups: ['metadata_search']
    },
    {
        id: 'sciencedirect',
        displayName: 'ScienceDirect',
        sourceKind: 'official-api',
        defaultInAll: true,
        configKeys: [['ELSEVIER_API_KEY']],
        supportedOptions: ['maxResults', 'year', 'author', 'openAccess'],
        schemaKind: 'sciencedirect',
        capabilityProfileSources: [{ group: 'metadata_entitled', order: 20 }],
        capabilityGroups: ['metadata_search', 'pdf_discovery']
    },
    {
        id: 'springer',
        aliases: ['springerlink'],
        displayName: 'Springer Nature',
        sourceKind: 'official-api',
        defaultInAll: true,
        configKeys: [['SPRINGER_API_KEY']],
        optionalConfigKeys: [['SPRINGER_OPENACCESS_API_KEY']],
        supportedOptions: ['maxResults', 'year', 'author', 'journal', 'openAccess', 'subject', 'type'],
        schemaKind: 'springer',
        capabilityProfileSources: [{ group: 'metadata_entitled', order: 30 }],
        capabilityGroups: ['metadata_search', 'pdf_discovery']
    },
    {
        id: 'scopus',
        displayName: 'Scopus',
        sourceKind: 'official-api',
        defaultInAll: true,
        configKeys: [['ELSEVIER_API_KEY']],
        optionalConfigKeys: [['SCOPUS_SEARCH_API_KEY']],
        supportedOptions: ['maxResults', 'year', 'author', 'journal', 'affiliation', 'subject', 'openAccess', 'documentType'],
        schemaKind: 'scopus',
        capabilityProfileSources: [{ group: 'metadata_entitled', order: 40 }],
        capabilityGroups: ['metadata_search', 'pdf_discovery']
    },
    {
        id: 'scihub',
        displayName: 'Sci-Hub',
        sourceKind: 'html',
        // Looks up a DOI or URL only, and is not a search source (Skill): never part of `all`.
        defaultInAll: false,
        supportedOptions: ['maxResults'],
        schemaKind: 'scihub',
        capabilityProfileSources: [{ group: 'pdf_scihub', order: 10 }],
        capabilityGroups: ['pdf_discovery']
    },
    {
        id: 'unpaywall',
        displayName: 'Unpaywall',
        sourceKind: 'official-api',
        // Looks up a DOI only: a search of `all` gave it nothing to do (2026-12-07).
        defaultInAll: false,
        configKeys: [['PAPER_SEARCH_UNPAYWALL_EMAIL', 'UNPAYWALL_EMAIL']],
        supportedOptions: ['maxResults'],
        schemaKind: 'unpaywall',
        isRepository: true,
        doiLookupOrder: 30,
        capabilityProfileSources: [{ group: 'pdf_open_access', order: 80 }],
        capabilityGroups: ['metadata_search', 'pdf_discovery']
    },
    {
        id: 'dblp',
        displayName: 'DBLP',
        listOrder: 'relevance',
        sourceKind: 'official-api',
        // Out of `all` while DBLP answers with a bot check page (2026-12-07, on every network tried);
        // named on its own it is still searched and says so when it fails.
        defaultInAll: false,
        directTool: true,
        toolName: 'search_dblp',
        supportedOptions: ['maxResults', 'year', 'author', 'journal', 'sortBy', 'sortOrder'],
        schemaKind: 'generic',
        capabilityProfileSources: [{ group: 'metadata_free', order: 140 }],
        capabilityGroups: ['metadata_search'],
        description: 'Search DBLP computer-science bibliography using the official public search API'
    },
    {
        id: 'ieee',
        displayName: 'IEEE Xplore',
        sorts: ['date', 'citations'],
        listOrder: 'relevance',
        sourceKind: 'official-api',
        defaultInAll: true,
        directTool: true,
        toolName: 'search_ieee',
        configKeys: [['IEEE_API_KEY']],
        supportedOptions: ['maxResults', 'year', 'author', 'journal', 'sortBy', 'sortOrder', 'articleTitle', 'startRecord'],
        schemaKind: 'generic',
        capabilityProfileSources: [{ group: 'metadata_entitled', order: 50 }],
        capabilityGroups: ['metadata_search'],
        description: 'Search IEEE Xplore metadata using the official API. Requires IEEE_API_KEY.'
    },
    {
        id: 'acm',
        dateWindow: 'days',
        displayName: 'ACM Digital Library',
        sorts: ['date', 'citations'],
        listOrder: 'relevance',
        sourceKind: 'metadata-proxy',
        defaultInAll: true,
        searchTimeoutMs: CROSSREF_WAIT_MS,
        directTool: true,
        toolName: 'search_acm',
        supportedOptions: ['maxResults', 'year', 'author', 'journal', 'sortBy', 'sortOrder'],
        withoutWords: ['journal', 'author'],
        schemaKind: 'generic',
        capabilityProfileSources: [{ group: 'metadata_free', order: 150 }],
        capabilityGroups: ['metadata_search'],
        description: 'Search ACM metadata through Crossref/OpenAlex-style metadata, constrained to ACM DOI records'
    },
    {
        id: 'usenix',
        displayName: 'USENIX',
        sourceKind: 'metadata-proxy',
        // Searched through DBLP: out of `all` with it.
        defaultInAll: false,
        directTool: true,
        toolName: 'search_usenix',
        supportedOptions: ['maxResults', 'year', 'author', 'journal', 'sortBy', 'sortOrder'],
        schemaKind: 'generic',
        capabilityProfileSources: [{ group: 'metadata_free', order: 160 }],
        capabilityGroups: ['metadata_search'],
        description: 'Search USENIX-related paper metadata through DBLP-backed discovery'
    },
    {
        id: 'openreview',
        dateWindow: 'none',
        displayName: 'OpenReview',
        sourceKind: 'official-api',
        defaultInAll: true,
        noKeyDefault: true,
        directTool: true,
        toolName: 'search_openreview',
        supportedOptions: ['maxResults', 'year', 'author', 'journal', 'venue'],
        schemaKind: 'generic',
        capabilityProfileSources: [{ group: 'metadata_free', order: 170 }],
        capabilityGroups: ['metadata_search'],
        description: 'Search public OpenReview notes using OpenReview APIs'
    },
    // The publisher routes through Crossref (CrossrefPrefixSearcher): not in `all`, which has Crossref
    // itself; in the subject groups and when named. Crossref ranks by relevance: no total is reported.
    ...[
        ['ssrn', 'SSRN', 'SSRN working papers (economics, law, management) through Crossref, DOI prefix 10.2139', 180],
        ['nber', 'NBER', 'NBER working papers (economics) through Crossref, DOI prefix 10.3386', 190],
        ['engrxiv', 'engrXiv', 'engrXiv engineering preprints through Crossref, DOI prefix 10.31224', 200],
        ['techrxiv', 'TechRxiv', 'TechRxiv (IEEE) preprints through Crossref, DOI prefix 10.36227', 210],
        ['chemrxiv', 'ChemRxiv', 'ChemRxiv chemistry preprints through Crossref, DOI prefix 10.26434', 220],
        ['preprintsorg', 'Preprints.org', 'Preprints.org (MDPI) preprints through Crossref, DOI prefix 10.20944', 230],
        ['researchsquare', 'Research Square', 'Research Square preprints through Crossref, DOI prefix 10.21203', 240]
    ].map(([id, displayName, description, order]) => ({
        id,
        displayName,
        sourceKind: 'metadata-proxy',
        defaultInAll: false,
        hitCount: 'ranked',
        dateWindow: 'days',
        listOrder: 'relevance',
        sorts: ['date', 'citations'],
        searchTimeoutMs: CROSSREF_WAIT_MS,
        supportedOptions: ['maxResults', 'year', 'author', 'journal', 'sortBy', 'sortOrder'],
        withoutWords: ['journal', 'author'],
        schemaKind: 'generic',
        capabilityProfileSources: [{ group: 'metadata_free', order }],
        capabilityGroups: ['metadata_search'],
        description
    })),
    // Keyword sources added 2026-12-07 for engineering, economics, education, open-access journals,
    // the humanities and social-science preprints: public JSON, no key, a total for every search.
    ...[
        ['osti', 'OSTI.gov', 'US Department of Energy records: energy, engineering, physical sciences, with technical reports', 250, true],
        ['econbiz', 'EconBiz', 'Economics and business, with working papers (ZBW)', 260, true],
        ['eric', 'ERIC', 'Education research (US Institute of Education Sciences)', 270, true],
        ['doaj', 'DOAJ', 'Articles of open-access journals in every field', 280, true],
        ['hal', 'HAL', 'France\'s open archive, every field, strong in the humanities and social sciences', 290, true],
        ['osf', 'OSF Preprints', 'Preprints on OSF: SocArXiv, PsyArXiv, EdArXiv, LawArXiv and others', 300, true],
        ['socarxiv', 'SocArXiv', 'Social-science preprints (OSF)', 310, false],
        ['psyarxiv', 'PsyArXiv', 'Psychology preprints (OSF)', 320, false],
        ['edarxiv', 'EdArXiv', 'Education preprints (OSF)', 330, false],
        ['lawarxiv', 'LawArXiv', 'Law preprints (OSF)', 340, false]
    ].map(([id, displayName, description, order, inAll]) => ({
        id,
        displayName,
        sourceKind: 'official-api',
        defaultInAll: inAll,
        hitCount: 'exact',
        // OSTI lists the newest first whatever is asked, ERIC by relevance whatever is asked; the others
        // rank by relevance and can list the newest first.
        // EconBiz and ERIC search by year only; the others by day (OSF and its servers by month).
        ...(id === 'econbiz' || id === 'eric' ? {} : { dateWindow: 'days' }),
        listOrder: id === 'osti' ? 'newest' : 'relevance',
        sorts: id === 'osti' || id === 'eric' ? [] : ['date'],
        supportedOptions: id === 'osti' || id === 'eric' ? ['maxResults', 'year', 'author'] : ['maxResults', 'year', 'author', 'sortBy'],
        schemaKind: 'generic',
        capabilityProfileSources: [{ group: 'metadata_free', order }],
        capabilityGroups: ['metadata_search'],
        description
    }))
];
export const SEARCH_PLATFORM_VALUES = PLATFORM_METADATA.flatMap(platform => [
    platform.id,
    ...(platform.aliases || [])
]);
export const DEFAULT_ALL_SOURCES = PLATFORM_METADATA
    .filter(platform => platform.defaultInAll)
    .map(platform => platform.id);
/**
 * Explicit low-friction metadata bundle. These sources do not require a
 * user-provided API key for their normal metadata search paths. They still
 * have provider-specific rate limits and should not be treated as unlimited.
 */
const NO_KEY_SOURCE_IDS = PLATFORM_METADATA
    .filter(platform => platform.noKeyDefault)
    .map(platform => platform.id);
export const NO_KEY_SOURCE_ALIASES = ['no-key', 'no_key', 'free'];
export const SOURCE_BUNDLES = [
    { id: 'general', aliases: ['multidisciplinary'], sources: ['crossref', 'openalex', 'core', 'openaire', 'doaj', 'semantic'] },
    { id: 'medicine', aliases: ['med', 'bio', 'biology', 'life', 'health', 'biomedicine'], sources: ['pubmed', 'europepmc', 'pmc', 'openalex', 'crossref'] },
    { id: 'cs', aliases: ['ai', 'computing', 'computer-science'], sources: ['openalex', 'arxiv', 'openreview', 'acm', 'crossref', 'semantic'] },
    { id: 'engineering', aliases: ['eng'], sources: ['openalex', 'crossref', 'osti', 'arxiv', 'engrxiv', 'techrxiv', 'doaj', 'ieee'] },
    { id: 'physics', aliases: [], sources: ['arxiv', 'openalex', 'crossref', 'osti'] },
    { id: 'math', aliases: ['mathematics'], sources: ['arxiv', 'openalex', 'crossref'] },
    { id: 'chemistry', aliases: ['chem', 'materials'], sources: ['openalex', 'crossref', 'chemrxiv', 'osti', 'doaj'] },
    { id: 'economics', aliases: ['econ', 'finance', 'business', 'management'], sources: ['econbiz', 'ssrn', 'nber', 'openalex', 'arxiv', 'crossref'] },
    { id: 'social', aliases: ['social-science', 'psychology', 'law', 'sociology', 'politics'], sources: ['openalex', 'crossref', 'osf', 'ssrn', 'doaj'] },
    { id: 'education', aliases: ['edu'], sources: ['eric', 'edarxiv', 'openalex', 'crossref', 'doaj'] },
    { id: 'humanities', aliases: ['history', 'philosophy', 'arts', 'literature'], sources: ['openalex', 'crossref', 'hal', 'doaj', 'core'] }
];
const BUNDLE_BY_NAME = new Map();
for (const bundle of SOURCE_BUNDLES) {
    for (const name of [bundle.id, ...bundle.aliases])
        BUNDLE_BY_NAME.set(name, bundle);
}
/** The sources of a subject group by its name or an alias; undefined for any other word. */
export function getSourceBundle(name) {
    const bundle = BUNDLE_BY_NAME.get(name.trim().toLowerCase());
    return bundle ? [...bundle.sources] : undefined;
}
const VIRTUAL_CAPABILITY_PROFILE_SOURCES = [
    { group: 'pdf_open_access', source: 'openalex_oa_metadata', order: 90 },
    { group: 'pdf_open_access', source: 'semantic_open_access_pdf', order: 100 },
    { group: 'pdf_open_access', source: 'springer_open_access', order: 110 },
    { group: 'pdf_open_access', source: 'sciencedirect_open_access', order: 120 },
    { group: 'pdf_open_access', source: 'scopus_open_access_metadata', order: 130 }
];
const ALIAS_TO_CANONICAL = new Map();
const METADATA_BY_ID = new Map();
const GENERIC_TOOL_ALIASES = new Map([
    ['search_springerlink', 'springerlink']
]);
for (const platform of PLATFORM_METADATA) {
    METADATA_BY_ID.set(platform.id, platform);
    for (const alias of platform.aliases || []) {
        ALIAS_TO_CANONICAL.set(alias, platform.id);
    }
}
export function resolvePlatformId(platform) {
    const normalized = platform.trim().toLowerCase();
    return ALIAS_TO_CANONICAL.get(normalized) || normalized;
}
export function isPlatformAlias(platform) {
    return ALIAS_TO_CANONICAL.has(platform.trim().toLowerCase());
}
export function isKnownSearchPlatform(platform) {
    const canonical = resolvePlatformId(platform);
    return METADATA_BY_ID.has(canonical);
}
export function getPlatformMetadata(platform) {
    return METADATA_BY_ID.get(resolvePlatformId(platform));
}
export function getDefaultAllSources() {
    return [...DEFAULT_ALL_SOURCES];
}
export function getNoKeySources() {
    return [...NO_KEY_SOURCE_IDS];
}
export function getRepositoryFallbackSources() {
    return PLATFORM_METADATA
        .filter(platform => typeof platform.repositoryFallbackOrder === 'number')
        .sort((a, b) => a.repositoryFallbackOrder - b.repositoryFallbackOrder)
        .map(platform => platform.id);
}
export function getDoiLookupSources() {
    return PLATFORM_METADATA
        .filter(platform => typeof platform.doiLookupOrder === 'number')
        .sort((a, b) => a.doiLookupOrder - b.doiLookupOrder)
        .map(platform => platform.id);
}
export function getCapabilityProfileSources(group) {
    return [
        ...PLATFORM_METADATA.flatMap(platform => (platform.capabilityProfileSources || []).map(source => ({
            group: source.group,
            source: source.source || platform.id,
            order: source.order
        }))),
        ...VIRTUAL_CAPABILITY_PROFILE_SOURCES
    ]
        .filter(source => source.group === group)
        .sort((a, b) => a.order - b.order)
        .map(source => source.source);
}
export function getCapabilityProfileConfigKeysBySource(groups) {
    const keysBySource = new Map();
    for (const platform of PLATFORM_METADATA) {
        for (const source of platform.capabilityProfileSources || []) {
            const keys = (platform.configKeys || []).flat();
            if (keys.length > 0) {
                keysBySource.set(source.source || platform.id, keys);
            }
        }
    }
    const orderedSources = groups.flatMap(group => getCapabilityProfileSources(group));
    return Object.fromEntries([...new Set(orderedSources)]
        .filter(source => keysBySource.has(source))
        .map(source => [source, keysBySource.get(source)]));
}
export function getAliasMap() {
    return Object.fromEntries(ALIAS_TO_CANONICAL.entries());
}
export function getGenericSearchToolPlatform(toolName) {
    const aliasPlatform = GENERIC_TOOL_ALIASES.get(toolName);
    if (aliasPlatform)
        return aliasPlatform;
    const platform = getGenericPlatformToolDescriptors().find(item => item.toolName === toolName);
    return platform?.id;
}
export function getGenericSearchToolNames() {
    return [
        ...getGenericPlatformToolDescriptors().map(item => item.toolName),
        ...GENERIC_TOOL_ALIASES.keys()
    ];
}
export function getPlatformToolDescriptors() {
    return PLATFORM_METADATA.filter(platform => platform.directTool && platform.toolName);
}
export function getGenericPlatformToolDescriptors() {
    return getPlatformToolDescriptors().filter(platform => platform.schemaKind === 'generic');
}
//# sourceMappingURL=platformMetadata.js.map