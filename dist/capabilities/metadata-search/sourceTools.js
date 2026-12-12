/** The tools of each search source by name (search_arxiv …), and those the registry lists as generic (search_dblp …). */
import { getGenericPlatformToolDescriptors } from '../../registry/platformMetadata.js';
/** The date window every search tool takes, as listed (schemas.ts `DATE_WINDOW`): search_papers and each source's own. */
export const DATE_WINDOW_PROPERTIES = {
    from: {
        type: 'string',
        description: 'First day of a date window, YYYY-MM-DD (CLI --from). Only papers first published (published_date: online or in print, whichever was earlier) on or after it are kept; papers without a date are left out. For "the last N days or weeks".'
    },
    to: { type: 'string', description: 'Last day of the date window, YYYY-MM-DD (CLI --to); either end may be given alone.' }
};
export const SOURCE_TOOLS = {
    search_arxiv: {
        name: 'search_arxiv',
        description: 'Search academic papers specifically from arXiv preprint server',
        inputSchema: {
            type: 'object',
            properties: {
                query: { type: 'string', description: 'Search query string' },
                maxResults: {
                    type: 'number',
                    minimum: 1,
                    maximum: 50,
                    description: 'Maximum number of results to return'
                },
                category: { type: 'string', description: 'arXiv category filter (e.g., cs.AI, physics.gen-ph)' },
                author: { type: 'string', description: 'Author name filter' },
                year: { type: 'string', description: 'Year filter (e.g., "2023", "2020-2023")' },
                sortBy: {
                    type: 'string',
                    enum: ['relevance', 'date', 'citations'],
                    description: 'Sort results by field'
                },
                sortOrder: {
                    type: 'string',
                    enum: ['asc', 'desc'],
                    description: 'Sort order: ascending or descending'
                },
                ...DATE_WINDOW_PROPERTIES
            },
            required: ['query']
        }
    },
    search_webofscience: {
        name: 'search_webofscience',
        description: 'Search academic papers from Web of Science database',
        inputSchema: {
            type: 'object',
            properties: {
                query: { type: 'string', description: 'Search query string' },
                maxResults: {
                    type: 'number',
                    minimum: 1,
                    maximum: 50,
                    description: 'Maximum number of results to return'
                },
                year: { type: 'string', description: 'Publication year filter (e.g., "2023", "2020-2023")' },
                author: { type: 'string', description: 'Author name filter' },
                journal: { type: 'string', description: 'Journal name filter' },
                sortBy: {
                    type: 'string',
                    enum: ['relevance', 'date', 'citations', 'title', 'author', 'journal'],
                    description: 'Sort results by field'
                },
                sortOrder: {
                    type: 'string',
                    enum: ['asc', 'desc'],
                    description: 'Sort order: ascending or descending'
                },
                ...DATE_WINDOW_PROPERTIES
            },
            required: ['query']
        }
    },
    search_pubmed: {
        name: 'search_pubmed',
        description: 'Search biomedical literature from PubMed/MEDLINE database using NCBI E-utilities API',
        inputSchema: {
            type: 'object',
            properties: {
                query: { type: 'string', description: 'Search query string' },
                maxResults: {
                    type: 'number',
                    minimum: 1,
                    maximum: 100,
                    description: 'Maximum number of results to return'
                },
                year: { type: 'string', description: 'Publication year filter (e.g., "2023", "2020-2023")' },
                author: { type: 'string', description: 'Author name filter' },
                journal: { type: 'string', description: 'Journal name filter' },
                publicationType: {
                    type: 'array',
                    items: { type: 'string' },
                    description: 'Publication type filter (e.g., ["Journal Article", "Review"])'
                },
                sortBy: {
                    type: 'string',
                    enum: ['relevance', 'date'],
                    description: 'Sort results by relevance or date'
                },
                ...DATE_WINDOW_PROPERTIES
            },
            required: ['query']
        }
    },
    search_biorxiv: {
        name: 'search_biorxiv',
        description: 'Search bioRxiv preprint server for biology papers',
        inputSchema: {
            type: 'object',
            properties: {
                query: { type: 'string', description: 'Search query string' },
                maxResults: {
                    type: 'number',
                    minimum: 1,
                    maximum: 100,
                    description: 'Maximum number of results to return'
                },
                days: {
                    type: 'number',
                    description: 'Number of days to search back (default: 30)'
                },
                category: { type: 'string', description: 'Category filter (e.g., neuroscience, genomics)' },
                ...DATE_WINDOW_PROPERTIES
            },
            required: ['query']
        }
    },
    search_medrxiv: {
        name: 'search_medrxiv',
        description: 'Search medRxiv preprint server for medical papers',
        inputSchema: {
            type: 'object',
            properties: {
                query: { type: 'string', description: 'Search query string' },
                maxResults: {
                    type: 'number',
                    minimum: 1,
                    maximum: 100,
                    description: 'Maximum number of results to return'
                },
                days: {
                    type: 'number',
                    description: 'Number of days to search back (default: 30)'
                },
                category: { type: 'string', description: 'Category filter (e.g., infectious_diseases, epidemiology)' },
                ...DATE_WINDOW_PROPERTIES
            },
            required: ['query']
        }
    },
    search_semantic_scholar: {
        name: 'search_semantic_scholar',
        description: 'Search Semantic Scholar for academic papers with citation data',
        inputSchema: {
            type: 'object',
            properties: {
                query: { type: 'string', description: 'Search query string' },
                maxResults: {
                    type: 'number',
                    minimum: 1,
                    maximum: 100,
                    description: 'Maximum number of results to return'
                },
                year: { type: 'string', description: 'Year filter (e.g., "2023", "2020-2023")' },
                fieldsOfStudy: {
                    type: 'array',
                    items: { type: 'string' },
                    description: 'Fields of study filter (e.g., ["Computer Science", "Biology"])'
                },
                ...DATE_WINDOW_PROPERTIES
            },
            required: ['query']
        }
    },
    search_iacr: {
        name: 'search_iacr',
        description: 'Search IACR ePrint Archive for cryptography papers',
        inputSchema: {
            type: 'object',
            properties: {
                query: { type: 'string', description: 'Search query string' },
                maxResults: {
                    type: 'number',
                    minimum: 1,
                    maximum: 50,
                    description: 'Maximum number of results to return'
                },
                fetchDetails: {
                    type: 'boolean',
                    description: 'Fetch detailed information for each paper (slower)'
                },
                ...DATE_WINDOW_PROPERTIES
            },
            required: ['query']
        }
    },
    search_google_scholar: {
        name: 'search_google_scholar',
        description: 'Search Google Scholar for academic papers using best-effort HTML parsing. Scholar may require low request rates or an authorized proxy.',
        inputSchema: {
            type: 'object',
            properties: {
                query: { type: 'string', description: 'Search query string' },
                maxResults: {
                    type: 'number',
                    minimum: 1,
                    maximum: 20,
                    description: 'Maximum number of results to return'
                },
                yearLow: {
                    type: 'number',
                    description: 'Earliest publication year'
                },
                yearHigh: {
                    type: 'number',
                    description: 'Latest publication year'
                },
                author: {
                    type: 'string',
                    description: 'Author name filter'
                },
                ...DATE_WINDOW_PROPERTIES
            },
            required: ['query']
        }
    },
    search_scihub: {
        name: 'search_scihub',
        description: 'Search and download papers from Sci-Hub using DOI or paper URL. Automatically detects and uses the fastest available mirror.',
        inputSchema: {
            type: 'object',
            properties: {
                doiOrUrl: {
                    type: 'string',
                    description: 'DOI (e.g., "10.1038/nature12373") or full paper URL'
                },
                downloadPdf: {
                    type: 'boolean',
                    description: 'Whether to download the PDF file',
                    default: false
                },
                savePath: {
                    type: 'string',
                    description: 'Directory to save the PDF file (if downloadPdf is true)'
                }
            },
            required: ['doiOrUrl']
        }
    },
    check_scihub_mirrors: {
        name: 'check_scihub_mirrors',
        description: 'Check the health status of all Sci-Hub mirror sites',
        inputSchema: {
            type: 'object',
            properties: {
                forceCheck: {
                    type: 'boolean',
                    description: 'Force a fresh health check even if recent data exists',
                    default: false
                }
            }
        }
    },
    get_platform_status: {
        name: 'get_platform_status',
        description: 'Check the status and capabilities of available academic platforms',
        inputSchema: {
            type: 'object',
            properties: {
                validate: {
                    type: 'boolean',
                    description: 'Whether to validate configured API keys by making a real request (may trigger rate limits). Default: false.'
                }
            }
        }
    },
    search_sciencedirect: {
        name: 'search_sciencedirect',
        description: 'Search academic papers from Elsevier ScienceDirect database (requires API key)',
        inputSchema: {
            type: 'object',
            properties: {
                query: { type: 'string', description: 'Search query string' },
                maxResults: {
                    type: 'number',
                    minimum: 1,
                    maximum: 100,
                    description: 'Maximum number of results to return'
                },
                year: { type: 'string', description: 'Year filter (e.g., "2023", "2020-2023")' },
                author: { type: 'string', description: 'Author name filter' },
                journal: { type: 'string', description: 'Journal name filter' },
                openAccess: {
                    type: 'boolean',
                    description: 'Filter for open access articles only'
                },
                ...DATE_WINDOW_PROPERTIES
            },
            required: ['query']
        }
    },
    search_springer: {
        name: 'search_springer',
        description: 'Search academic papers from Springer Nature database. Uses Metadata API by default (all content) or OpenAccess API when openAccess=true (full text available). Same API key works for both.',
        inputSchema: {
            type: 'object',
            properties: {
                query: { type: 'string', description: 'Search query string' },
                maxResults: {
                    type: 'number',
                    minimum: 1,
                    maximum: 100,
                    description: 'Maximum number of results to return'
                },
                year: { type: 'string', description: 'Year filter (e.g., "2023", "2020-2023")' },
                author: { type: 'string', description: 'Author name filter' },
                journal: { type: 'string', description: 'Journal name filter' },
                subject: { type: 'string', description: 'Subject area filter' },
                openAccess: {
                    type: 'boolean',
                    description: 'Search only open access content'
                },
                type: {
                    type: 'string',
                    enum: ['Journal', 'Book', 'Chapter'],
                    description: 'Publication type filter'
                },
                ...DATE_WINDOW_PROPERTIES
            },
            required: ['query']
        }
    },
    search_scopus: {
        name: 'search_scopus',
        description: 'Search the Scopus abstract and citation database (requires Elsevier API key)',
        inputSchema: {
            type: 'object',
            properties: {
                query: { type: 'string', description: 'Search query string' },
                maxResults: {
                    type: 'number',
                    minimum: 1,
                    maximum: 25,
                    description: 'Maximum number of results (max 25 per request)'
                },
                year: { type: 'string', description: 'Year filter (e.g., "2023", "2020-2023")' },
                author: { type: 'string', description: 'Author name filter' },
                journal: { type: 'string', description: 'Journal name filter' },
                affiliation: { type: 'string', description: 'Institution/affiliation filter' },
                subject: { type: 'string', description: 'Subject area filter' },
                openAccess: {
                    type: 'boolean',
                    description: 'Filter for open access articles only'
                },
                documentType: {
                    type: 'string',
                    enum: ['ar', 'cp', 're', 'bk', 'ch'],
                    description: 'Document type: ar=article, cp=conference paper, re=review, bk=book, ch=chapter'
                },
                ...DATE_WINDOW_PROPERTIES
            },
            required: ['query']
        }
    },
    search_crossref: {
        name: 'search_crossref',
        description: 'Search academic papers from Crossref database. Free API with extensive scholarly metadata coverage across publishers.',
        inputSchema: {
            type: 'object',
            properties: {
                query: { type: 'string', description: 'Search query string' },
                maxResults: {
                    type: 'number',
                    minimum: 1,
                    maximum: 100,
                    description: 'Maximum number of results to return'
                },
                year: { type: 'string', description: 'Year filter (e.g., "2023", "2020-2023")' },
                author: { type: 'string', description: 'Author name filter' },
                sortBy: {
                    type: 'string',
                    enum: ['relevance', 'date', 'citations'],
                    description: 'Sort results by relevance, date, or citations'
                },
                sortOrder: {
                    type: 'string',
                    enum: ['asc', 'desc'],
                    description: 'Sort order: ascending or descending'
                },
                journal: { type: 'string', description: 'Journal name or abbreviation; with no search words, lists its papers' },
                ...DATE_WINDOW_PROPERTIES
            },
            required: ['query']
        }
    },
    search_openalex: {
        name: 'search_openalex',
        description: 'Search OpenAlex, a broad free metadata source with citation counts and open-access location metadata',
        inputSchema: {
            type: 'object',
            properties: {
                query: { type: 'string', description: 'Search query string' },
                maxResults: { type: 'number', minimum: 1, maximum: 100, description: 'Maximum number of results to return' },
                year: { type: 'string', description: 'Single publication year filter, e.g. "2024"' },
                author: { type: 'string', description: 'Author name; with no search words, lists their papers' },
                journal: { type: 'string', description: 'Journal name or abbreviation; with no search words, lists its papers' },
                ...DATE_WINDOW_PROPERTIES
            },
            required: ['query']
        }
    },
    search_unpaywall: {
        name: 'search_unpaywall',
        description: 'Resolve open-access metadata and PDF URL candidates for a DOI using Unpaywall',
        inputSchema: {
            type: 'object',
            properties: {
                query: { type: 'string', description: 'DOI string or text containing a DOI' },
                maxResults: { type: 'number', minimum: 1, maximum: 1, description: 'Unpaywall returns at most one result' },
                ...DATE_WINDOW_PROPERTIES
            },
            required: ['query']
        }
    },
    search_pmc: {
        name: 'search_pmc',
        description: 'Search PubMed Central open-access full-text records',
        inputSchema: {
            type: 'object',
            properties: {
                query: { type: 'string', description: 'Search query string' },
                maxResults: { type: 'number', minimum: 1, maximum: 100, description: 'Maximum number of results to return' },
                year: { type: 'string', description: 'Publication year filter' },
                author: { type: 'string', description: 'Author name; with no search words, lists their papers' },
                journal: { type: 'string', description: 'Journal name or abbreviation; with no search words, lists its papers' },
                ...DATE_WINDOW_PROPERTIES
            },
            required: ['query']
        }
    },
    search_europepmc: {
        name: 'search_europepmc',
        description: 'Search Europe PMC biomedical metadata and open full-text links',
        inputSchema: {
            type: 'object',
            properties: {
                query: { type: 'string', description: 'Search query string' },
                maxResults: { type: 'number', minimum: 1, maximum: 100, description: 'Maximum number of results to return' },
                year: { type: 'string', description: 'Publication year filter' },
                author: { type: 'string', description: 'Author name; with no search words, lists their papers' },
                journal: { type: 'string', description: 'Journal name or abbreviation; with no search words, lists its papers' },
                ...DATE_WINDOW_PROPERTIES
            },
            required: ['query']
        }
    },
    search_core: {
        name: 'search_core',
        description: 'Search CORE open-access repository metadata and PDF candidates',
        inputSchema: {
            type: 'object',
            properties: {
                query: { type: 'string', description: 'Search query string' },
                maxResults: {
                    type: 'number',
                    minimum: 1,
                    maximum: 500,
                    description: 'Maximum number of results to return. Default cap is 100; set CORE_MAX_RESULTS_CAP up to 500 to raise it.'
                },
                year: { type: 'string', description: 'Publication year filter' },
                ...DATE_WINDOW_PROPERTIES
            },
            required: ['query']
        }
    },
    search_openaire: {
        name: 'search_openaire',
        description: 'Search OpenAIRE as an open-access repository discovery source',
        inputSchema: {
            type: 'object',
            properties: {
                query: { type: 'string', description: 'Search query string' },
                maxResults: { type: 'number', minimum: 1, maximum: 100, description: 'Maximum number of results to return' },
                year: { type: 'string', description: 'Publication year filter' },
                ...DATE_WINDOW_PROPERTIES
            },
            required: ['query']
        }
    },
};
const GENERIC_SEARCH_PROPERTIES = {
    query: { type: 'string', description: 'Search query string' },
    maxResults: {
        type: 'number',
        minimum: 1,
        maximum: 100,
        description: 'Maximum number of results to return'
    },
    year: { type: 'string', description: 'Year filter (e.g., "2023", "2020-2023")' },
    author: { type: 'string', description: 'Author name filter' },
    journal: { type: 'string', description: 'Journal or publication name filter' },
    venue: { type: 'string', description: 'Venue filter for platforms that expose venue metadata' },
    articleTitle: { type: 'string', description: 'Article title filter for IEEE Xplore' },
    startRecord: { type: 'number', minimum: 1, description: 'Start record for APIs that support offset pagination' },
    sortBy: {
        type: 'string',
        enum: ['relevance', 'date', 'citations'],
        description: 'Sort results by relevance, date, or citations'
    },
    sortOrder: {
        type: 'string',
        enum: ['asc', 'desc'],
        description: 'Sort order: ascending or descending'
    },
    ...DATE_WINDOW_PROPERTIES
};
export function createRegistrySearchTools() {
    const tools = getGenericPlatformToolDescriptors()
        .map(platform => ({
        name: platform.toolName,
        description: platform.description || `Search academic papers from ${platform.displayName}`,
        inputSchema: {
            type: 'object',
            properties: GENERIC_SEARCH_PROPERTIES,
            required: ['query']
        }
    }));
    tools.push({
        name: 'search_springerlink',
        description: 'Search SpringerLink through the existing Springer Nature API adapter. Requires SPRINGER_API_KEY.',
        inputSchema: {
            type: 'object',
            properties: GENERIC_SEARCH_PROPERTIES,
            required: ['query']
        }
    });
    return tools;
}
//# sourceMappingURL=sourceTools.js.map