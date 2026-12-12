import { SEARCH_PLATFORM_VALUES } from '../../registry/platformMetadata.js';
import { handleGenericSearch, handleGetPaperByDoi, handleSearchPapers } from './handler.js';
import { GetPaperByDoiSchema, SearchPapersSchema } from './schemas.js';
import { CheckSciHubMirrorsSchema, GenericPlatformSearchSchema, GetPlatformStatusSchema, SearchArxivSchema, SearchBioRxivSchema, SearchCoreSchema, SearchCrossrefSchema, SearchGoogleScholarSchema, SearchIACRSchema, SearchMedRxivSchema, SearchOpenAlexSchema, SearchPMCStyleSchema, SearchOpenAIRESchema, SearchPubMedSchema, SearchSciHubSchema, SearchScienceDirectSchema, SearchScopusSchema, SearchSemanticScholarSchema, SearchSpringerSchema, SearchUnpaywallSchema, SearchWebOfScienceSchema } from './sourceSchemas.js';
import { SOURCE_HANDLERS } from './sourceHandlers.js';
import { DATE_WINDOW_PROPERTIES, SOURCE_TOOLS, createRegistrySearchTools } from './sourceTools.js';
export const SEARCH_PAPERS_TOOL = {
    name: 'search_papers',
    description: 'Search academic papers from multiple sources including Web of Science, etc.',
    inputSchema: {
        type: 'object',
        properties: {
            query: { type: 'string', description: 'Search words; "" (or none) with author or journal lists their papers (then maxResults defaults to 100)' },
            platform: {
                type: 'string',
                enum: [...SEARCH_PLATFORM_VALUES, 'all'],
                description: 'Platform to search (default: crossref). Use --sources for comma-separated multi-source search.'
            },
            sources: {
                type: 'string',
                description: 'Comma-separated source list for multi-source search. A subject searches its sources: general, medicine, cs, engineering, physics, math, chemistry, economics, social, education, humanities. Also all (the broad registered set) and no-key (aliases: free, no_key: Crossref, PubMed, Europe PMC, arXiv, OpenReview). Sources without their key are listed in not_configured; failed ones in failed_sources/errors; summary reports each, one line per source. Example: engineering or crossref,openalex,pubmed'
            },
            maxResults: {
                type: 'number',
                minimum: 1,
                maximum: 100,
                description: 'Maximum number of results to return'
            },
            year: { type: 'string', description: 'Year filter (e.g., "2023", "2020-2023", "2020-")' },
            ...DATE_WINDOW_PROPERTIES,
            author: { type: 'string', description: 'Author name filter' },
            journal: { type: 'string', description: 'Journal name filter' },
            category: { type: 'string', description: 'Category filter (e.g., a bioRxiv subject such as neuroscience)' },
            days: {
                type: 'number',
                description: 'Number of days to search back (bioRxiv/medRxiv only)'
            },
            fetchDetails: {
                type: 'boolean',
                description: 'Fetch detailed information (IACR only)'
            },
            fieldsOfStudy: {
                type: 'array',
                items: { type: 'string' },
                description: 'Fields of study filter (Semantic Scholar only)'
            },
            sortBy: {
                type: 'string',
                enum: ['relevance', 'date', 'citations'],
                description: 'Sort results by relevance, date, or citations'
            },
            sortOrder: {
                type: 'string',
                enum: ['asc', 'desc'],
                description: 'Sort order: ascending or descending'
            }
        },
        required: ['query']
    }
};
export const GET_PAPER_BY_DOI_TOOL = {
    name: 'get_paper_by_doi',
    description: 'Look up papers by DOI to check they exist and read their metadata. One DOI (doi) or up to 100 in one call (dois). The result lists every paper in data.papers, the DOIs not found in data.not_found and those no source could answer for in data.lookup_failed.',
    inputSchema: {
        type: 'object',
        properties: {
            doi: {
                type: 'string',
                description: 'One DOI (Digital Object Identifier)'
            },
            dois: {
                type: 'array',
                items: { type: 'string' },
                maxItems: 100,
                description: 'Several DOIs, looked up in one call (also a single string with commas, semicolons or spaces between them)'
            },
            platform: {
                type: 'string',
                enum: ['auto', 'crossref', 'openalex', 'pubmed', 'pmc', 'europepmc', 'unpaywall', 'core', 'webofscience', 'all'],
                description: 'auto (default): Crossref first, the other sources only for a DOI Crossref does not know; all: every source, each record kept; or one source'
            }
        },
        required: []
    }
};
export const METADATA_SEARCH_TOOLS = [SEARCH_PAPERS_TOOL, GET_PAPER_BY_DOI_TOOL];
/** The metadata-search tools, each with its arguments and handler (core/tools.ts collects them). */
export const METADATA_SEARCH_TOOL_DEFINITIONS = {
    search_papers: { tool: SEARCH_PAPERS_TOOL, schema: SearchPapersSchema, handle: async (args, searchers) => handleSearchPapers(args, searchers) },
    get_paper_by_doi: { tool: GET_PAPER_BY_DOI_TOOL, schema: GetPaperByDoiSchema, handle: async (args, searchers) => handleGetPaperByDoi(args, searchers) },
    search_arxiv: { tool: SOURCE_TOOLS.search_arxiv, schema: SearchArxivSchema, handle: SOURCE_HANDLERS.search_arxiv },
    search_webofscience: { tool: SOURCE_TOOLS.search_webofscience, schema: SearchWebOfScienceSchema, handle: SOURCE_HANDLERS.search_webofscience },
    search_pubmed: { tool: SOURCE_TOOLS.search_pubmed, schema: SearchPubMedSchema, handle: SOURCE_HANDLERS.search_pubmed },
    search_biorxiv: { tool: SOURCE_TOOLS.search_biorxiv, schema: SearchBioRxivSchema, handle: SOURCE_HANDLERS.search_biorxiv },
    search_medrxiv: { tool: SOURCE_TOOLS.search_medrxiv, schema: SearchMedRxivSchema, handle: SOURCE_HANDLERS.search_medrxiv },
    search_semantic_scholar: { tool: SOURCE_TOOLS.search_semantic_scholar, schema: SearchSemanticScholarSchema, handle: SOURCE_HANDLERS.search_semantic_scholar },
    search_iacr: { tool: SOURCE_TOOLS.search_iacr, schema: SearchIACRSchema, handle: SOURCE_HANDLERS.search_iacr },
    search_google_scholar: { tool: SOURCE_TOOLS.search_google_scholar, schema: SearchGoogleScholarSchema, handle: SOURCE_HANDLERS.search_google_scholar },
    search_scihub: { tool: SOURCE_TOOLS.search_scihub, schema: SearchSciHubSchema, handle: SOURCE_HANDLERS.search_scihub },
    check_scihub_mirrors: { tool: SOURCE_TOOLS.check_scihub_mirrors, schema: CheckSciHubMirrorsSchema, handle: SOURCE_HANDLERS.check_scihub_mirrors },
    get_platform_status: { tool: SOURCE_TOOLS.get_platform_status, schema: GetPlatformStatusSchema, argsOptional: true, handle: SOURCE_HANDLERS.get_platform_status },
    search_sciencedirect: { tool: SOURCE_TOOLS.search_sciencedirect, schema: SearchScienceDirectSchema, handle: SOURCE_HANDLERS.search_sciencedirect },
    search_springer: { tool: SOURCE_TOOLS.search_springer, schema: SearchSpringerSchema, handle: SOURCE_HANDLERS.search_springer },
    search_scopus: { tool: SOURCE_TOOLS.search_scopus, schema: SearchScopusSchema, handle: SOURCE_HANDLERS.search_scopus },
    search_crossref: { tool: SOURCE_TOOLS.search_crossref, schema: SearchCrossrefSchema, handle: SOURCE_HANDLERS.search_crossref },
    search_openalex: { tool: SOURCE_TOOLS.search_openalex, schema: SearchOpenAlexSchema, handle: SOURCE_HANDLERS.search_openalex },
    search_unpaywall: { tool: SOURCE_TOOLS.search_unpaywall, schema: SearchUnpaywallSchema, handle: SOURCE_HANDLERS.search_unpaywall },
    search_pmc: { tool: SOURCE_TOOLS.search_pmc, schema: SearchPMCStyleSchema, handle: SOURCE_HANDLERS.search_pmc },
    search_europepmc: { tool: SOURCE_TOOLS.search_europepmc, schema: SearchPMCStyleSchema, handle: SOURCE_HANDLERS.search_europepmc },
    search_core: { tool: SOURCE_TOOLS.search_core, schema: SearchCoreSchema, handle: SOURCE_HANDLERS.search_core },
    search_openaire: { tool: SOURCE_TOOLS.search_openaire, schema: SearchOpenAIRESchema, handle: SOURCE_HANDLERS.search_openaire },
};
/** The generic search tools (search_dblp …, the registry's generic platforms and their aliases): one schema and handler, by platform. */
export const GENERIC_SEARCH_TOOLS = createRegistrySearchTools();
export const GENERIC_SEARCH = { schema: GenericPlatformSearchSchema, handle: handleGenericSearch };
//# sourceMappingURL=tools.js.map