import type { CliTool } from '../../registry/tools.js';
/** The date window every search tool takes, as listed (schemas.ts `DATE_WINDOW`): search_papers and each source's own. */
export declare const DATE_WINDOW_PROPERTIES: {
    from: {
        type: string;
        description: string;
    };
    to: {
        type: string;
        description: string;
    };
};
export declare const SOURCE_TOOLS: {
    search_arxiv: {
        name: string;
        description: string;
        inputSchema: {
            type: string;
            properties: {
                from: {
                    type: string;
                    description: string;
                };
                to: {
                    type: string;
                    description: string;
                };
                query: {
                    type: string;
                    description: string;
                };
                maxResults: {
                    type: string;
                    minimum: number;
                    maximum: number;
                    description: string;
                };
                category: {
                    type: string;
                    description: string;
                };
                author: {
                    type: string;
                    description: string;
                };
                year: {
                    type: string;
                    description: string;
                };
                sortBy: {
                    type: string;
                    enum: string[];
                    description: string;
                };
                sortOrder: {
                    type: string;
                    enum: string[];
                    description: string;
                };
            };
            required: string[];
        };
    };
    search_webofscience: {
        name: string;
        description: string;
        inputSchema: {
            type: string;
            properties: {
                from: {
                    type: string;
                    description: string;
                };
                to: {
                    type: string;
                    description: string;
                };
                query: {
                    type: string;
                    description: string;
                };
                maxResults: {
                    type: string;
                    minimum: number;
                    maximum: number;
                    description: string;
                };
                year: {
                    type: string;
                    description: string;
                };
                author: {
                    type: string;
                    description: string;
                };
                journal: {
                    type: string;
                    description: string;
                };
                sortBy: {
                    type: string;
                    enum: string[];
                    description: string;
                };
                sortOrder: {
                    type: string;
                    enum: string[];
                    description: string;
                };
            };
            required: string[];
        };
    };
    search_pubmed: {
        name: string;
        description: string;
        inputSchema: {
            type: string;
            properties: {
                from: {
                    type: string;
                    description: string;
                };
                to: {
                    type: string;
                    description: string;
                };
                query: {
                    type: string;
                    description: string;
                };
                maxResults: {
                    type: string;
                    minimum: number;
                    maximum: number;
                    description: string;
                };
                year: {
                    type: string;
                    description: string;
                };
                author: {
                    type: string;
                    description: string;
                };
                journal: {
                    type: string;
                    description: string;
                };
                publicationType: {
                    type: string;
                    items: {
                        type: string;
                    };
                    description: string;
                };
                sortBy: {
                    type: string;
                    enum: string[];
                    description: string;
                };
            };
            required: string[];
        };
    };
    search_biorxiv: {
        name: string;
        description: string;
        inputSchema: {
            type: string;
            properties: {
                from: {
                    type: string;
                    description: string;
                };
                to: {
                    type: string;
                    description: string;
                };
                query: {
                    type: string;
                    description: string;
                };
                maxResults: {
                    type: string;
                    minimum: number;
                    maximum: number;
                    description: string;
                };
                days: {
                    type: string;
                    description: string;
                };
                category: {
                    type: string;
                    description: string;
                };
            };
            required: string[];
        };
    };
    search_medrxiv: {
        name: string;
        description: string;
        inputSchema: {
            type: string;
            properties: {
                from: {
                    type: string;
                    description: string;
                };
                to: {
                    type: string;
                    description: string;
                };
                query: {
                    type: string;
                    description: string;
                };
                maxResults: {
                    type: string;
                    minimum: number;
                    maximum: number;
                    description: string;
                };
                days: {
                    type: string;
                    description: string;
                };
                category: {
                    type: string;
                    description: string;
                };
            };
            required: string[];
        };
    };
    search_semantic_scholar: {
        name: string;
        description: string;
        inputSchema: {
            type: string;
            properties: {
                from: {
                    type: string;
                    description: string;
                };
                to: {
                    type: string;
                    description: string;
                };
                query: {
                    type: string;
                    description: string;
                };
                maxResults: {
                    type: string;
                    minimum: number;
                    maximum: number;
                    description: string;
                };
                year: {
                    type: string;
                    description: string;
                };
                fieldsOfStudy: {
                    type: string;
                    items: {
                        type: string;
                    };
                    description: string;
                };
            };
            required: string[];
        };
    };
    search_iacr: {
        name: string;
        description: string;
        inputSchema: {
            type: string;
            properties: {
                from: {
                    type: string;
                    description: string;
                };
                to: {
                    type: string;
                    description: string;
                };
                query: {
                    type: string;
                    description: string;
                };
                maxResults: {
                    type: string;
                    minimum: number;
                    maximum: number;
                    description: string;
                };
                fetchDetails: {
                    type: string;
                    description: string;
                };
            };
            required: string[];
        };
    };
    search_google_scholar: {
        name: string;
        description: string;
        inputSchema: {
            type: string;
            properties: {
                from: {
                    type: string;
                    description: string;
                };
                to: {
                    type: string;
                    description: string;
                };
                query: {
                    type: string;
                    description: string;
                };
                maxResults: {
                    type: string;
                    minimum: number;
                    maximum: number;
                    description: string;
                };
                yearLow: {
                    type: string;
                    description: string;
                };
                yearHigh: {
                    type: string;
                    description: string;
                };
                author: {
                    type: string;
                    description: string;
                };
            };
            required: string[];
        };
    };
    search_scihub: {
        name: string;
        description: string;
        inputSchema: {
            type: string;
            properties: {
                doiOrUrl: {
                    type: string;
                    description: string;
                };
                downloadPdf: {
                    type: string;
                    description: string;
                    default: boolean;
                };
                savePath: {
                    type: string;
                    description: string;
                };
            };
            required: string[];
        };
    };
    check_scihub_mirrors: {
        name: string;
        description: string;
        inputSchema: {
            type: string;
            properties: {
                forceCheck: {
                    type: string;
                    description: string;
                    default: boolean;
                };
            };
        };
    };
    get_platform_status: {
        name: string;
        description: string;
        inputSchema: {
            type: string;
            properties: {
                validate: {
                    type: string;
                    description: string;
                };
            };
        };
    };
    search_sciencedirect: {
        name: string;
        description: string;
        inputSchema: {
            type: string;
            properties: {
                from: {
                    type: string;
                    description: string;
                };
                to: {
                    type: string;
                    description: string;
                };
                query: {
                    type: string;
                    description: string;
                };
                maxResults: {
                    type: string;
                    minimum: number;
                    maximum: number;
                    description: string;
                };
                year: {
                    type: string;
                    description: string;
                };
                author: {
                    type: string;
                    description: string;
                };
                journal: {
                    type: string;
                    description: string;
                };
                openAccess: {
                    type: string;
                    description: string;
                };
            };
            required: string[];
        };
    };
    search_springer: {
        name: string;
        description: string;
        inputSchema: {
            type: string;
            properties: {
                from: {
                    type: string;
                    description: string;
                };
                to: {
                    type: string;
                    description: string;
                };
                query: {
                    type: string;
                    description: string;
                };
                maxResults: {
                    type: string;
                    minimum: number;
                    maximum: number;
                    description: string;
                };
                year: {
                    type: string;
                    description: string;
                };
                author: {
                    type: string;
                    description: string;
                };
                journal: {
                    type: string;
                    description: string;
                };
                subject: {
                    type: string;
                    description: string;
                };
                openAccess: {
                    type: string;
                    description: string;
                };
                type: {
                    type: string;
                    enum: string[];
                    description: string;
                };
            };
            required: string[];
        };
    };
    search_scopus: {
        name: string;
        description: string;
        inputSchema: {
            type: string;
            properties: {
                from: {
                    type: string;
                    description: string;
                };
                to: {
                    type: string;
                    description: string;
                };
                query: {
                    type: string;
                    description: string;
                };
                maxResults: {
                    type: string;
                    minimum: number;
                    maximum: number;
                    description: string;
                };
                year: {
                    type: string;
                    description: string;
                };
                author: {
                    type: string;
                    description: string;
                };
                journal: {
                    type: string;
                    description: string;
                };
                affiliation: {
                    type: string;
                    description: string;
                };
                subject: {
                    type: string;
                    description: string;
                };
                openAccess: {
                    type: string;
                    description: string;
                };
                documentType: {
                    type: string;
                    enum: string[];
                    description: string;
                };
            };
            required: string[];
        };
    };
    search_crossref: {
        name: string;
        description: string;
        inputSchema: {
            type: string;
            properties: {
                from: {
                    type: string;
                    description: string;
                };
                to: {
                    type: string;
                    description: string;
                };
                query: {
                    type: string;
                    description: string;
                };
                maxResults: {
                    type: string;
                    minimum: number;
                    maximum: number;
                    description: string;
                };
                year: {
                    type: string;
                    description: string;
                };
                author: {
                    type: string;
                    description: string;
                };
                sortBy: {
                    type: string;
                    enum: string[];
                    description: string;
                };
                sortOrder: {
                    type: string;
                    enum: string[];
                    description: string;
                };
                journal: {
                    type: string;
                    description: string;
                };
            };
            required: string[];
        };
    };
    search_openalex: {
        name: string;
        description: string;
        inputSchema: {
            type: string;
            properties: {
                from: {
                    type: string;
                    description: string;
                };
                to: {
                    type: string;
                    description: string;
                };
                query: {
                    type: string;
                    description: string;
                };
                maxResults: {
                    type: string;
                    minimum: number;
                    maximum: number;
                    description: string;
                };
                year: {
                    type: string;
                    description: string;
                };
                author: {
                    type: string;
                    description: string;
                };
                journal: {
                    type: string;
                    description: string;
                };
            };
            required: string[];
        };
    };
    search_unpaywall: {
        name: string;
        description: string;
        inputSchema: {
            type: string;
            properties: {
                from: {
                    type: string;
                    description: string;
                };
                to: {
                    type: string;
                    description: string;
                };
                query: {
                    type: string;
                    description: string;
                };
                maxResults: {
                    type: string;
                    minimum: number;
                    maximum: number;
                    description: string;
                };
            };
            required: string[];
        };
    };
    search_pmc: {
        name: string;
        description: string;
        inputSchema: {
            type: string;
            properties: {
                from: {
                    type: string;
                    description: string;
                };
                to: {
                    type: string;
                    description: string;
                };
                query: {
                    type: string;
                    description: string;
                };
                maxResults: {
                    type: string;
                    minimum: number;
                    maximum: number;
                    description: string;
                };
                year: {
                    type: string;
                    description: string;
                };
                author: {
                    type: string;
                    description: string;
                };
                journal: {
                    type: string;
                    description: string;
                };
            };
            required: string[];
        };
    };
    search_europepmc: {
        name: string;
        description: string;
        inputSchema: {
            type: string;
            properties: {
                from: {
                    type: string;
                    description: string;
                };
                to: {
                    type: string;
                    description: string;
                };
                query: {
                    type: string;
                    description: string;
                };
                maxResults: {
                    type: string;
                    minimum: number;
                    maximum: number;
                    description: string;
                };
                year: {
                    type: string;
                    description: string;
                };
                author: {
                    type: string;
                    description: string;
                };
                journal: {
                    type: string;
                    description: string;
                };
            };
            required: string[];
        };
    };
    search_core: {
        name: string;
        description: string;
        inputSchema: {
            type: string;
            properties: {
                from: {
                    type: string;
                    description: string;
                };
                to: {
                    type: string;
                    description: string;
                };
                query: {
                    type: string;
                    description: string;
                };
                maxResults: {
                    type: string;
                    minimum: number;
                    maximum: number;
                    description: string;
                };
                year: {
                    type: string;
                    description: string;
                };
            };
            required: string[];
        };
    };
    search_openaire: {
        name: string;
        description: string;
        inputSchema: {
            type: string;
            properties: {
                from: {
                    type: string;
                    description: string;
                };
                to: {
                    type: string;
                    description: string;
                };
                query: {
                    type: string;
                    description: string;
                };
                maxResults: {
                    type: string;
                    minimum: number;
                    maximum: number;
                    description: string;
                };
                year: {
                    type: string;
                    description: string;
                };
            };
            required: string[];
        };
    };
};
export declare function createRegistrySearchTools(): CliTool[];
//# sourceMappingURL=sourceTools.d.ts.map