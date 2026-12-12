import { handleGenericSearch } from './handler.js';
export declare const SEARCH_PAPERS_TOOL: {
    name: string;
    description: string;
    inputSchema: {
        type: string;
        properties: {
            author: {
                type: string;
                description: string;
            };
            journal: {
                type: string;
                description: string;
            };
            category: {
                type: string;
                description: string;
            };
            days: {
                type: string;
                description: string;
            };
            fetchDetails: {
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
            platform: {
                type: string;
                enum: string[];
                description: string;
            };
            sources: {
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
export declare const GET_PAPER_BY_DOI_TOOL: {
    name: string;
    description: string;
    inputSchema: {
        type: string;
        properties: {
            doi: {
                type: string;
                description: string;
            };
            dois: {
                type: string;
                items: {
                    type: string;
                };
                maxItems: number;
                description: string;
            };
            platform: {
                type: string;
                enum: string[];
                description: string;
            };
        };
        required: never[];
    };
};
export declare const METADATA_SEARCH_TOOLS: ({
    name: string;
    description: string;
    inputSchema: {
        type: string;
        properties: {
            author: {
                type: string;
                description: string;
            };
            journal: {
                type: string;
                description: string;
            };
            category: {
                type: string;
                description: string;
            };
            days: {
                type: string;
                description: string;
            };
            fetchDetails: {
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
            platform: {
                type: string;
                enum: string[];
                description: string;
            };
            sources: {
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
} | {
    name: string;
    description: string;
    inputSchema: {
        type: string;
        properties: {
            doi: {
                type: string;
                description: string;
            };
            dois: {
                type: string;
                items: {
                    type: string;
                };
                maxItems: number;
                description: string;
            };
            platform: {
                type: string;
                enum: string[];
                description: string;
            };
        };
        required: never[];
    };
})[];
/** The metadata-search tools, each with its arguments and handler (core/tools.ts collects them). */
export declare const METADATA_SEARCH_TOOL_DEFINITIONS: {
    search_papers: {
        tool: {
            name: string;
            description: string;
            inputSchema: {
                type: string;
                properties: {
                    author: {
                        type: string;
                        description: string;
                    };
                    journal: {
                        type: string;
                        description: string;
                    };
                    category: {
                        type: string;
                        description: string;
                    };
                    days: {
                        type: string;
                        description: string;
                    };
                    fetchDetails: {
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
                    platform: {
                        type: string;
                        enum: string[];
                        description: string;
                    };
                    sources: {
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
        schema: import("zod").ZodEffects<import("zod").ZodObject<{
            author: import("zod").ZodOptional<import("zod").ZodString>;
            journal: import("zod").ZodOptional<import("zod").ZodString>;
            category: import("zod").ZodOptional<import("zod").ZodString>;
            days: import("zod").ZodOptional<import("zod").ZodNumber>;
            fetchDetails: import("zod").ZodOptional<import("zod").ZodBoolean>;
            fieldsOfStudy: import("zod").ZodOptional<import("zod").ZodArray<import("zod").ZodString, "many">>;
            sortBy: import("zod").ZodDefault<import("zod").ZodOptional<import("zod").ZodEnum<["relevance", "date", "citations"]>>>;
            sortOrder: import("zod").ZodDefault<import("zod").ZodOptional<import("zod").ZodEnum<["asc", "desc"]>>>;
            from: import("zod").ZodOptional<import("zod").ZodEffects<import("zod").ZodString, string, string>>;
            to: import("zod").ZodOptional<import("zod").ZodEffects<import("zod").ZodString, string, string>>;
            query: import("zod").ZodDefault<import("zod").ZodOptional<import("zod").ZodString>>;
            platform: import("zod").ZodDefault<import("zod").ZodOptional<import("zod").ZodUnion<[import("zod").ZodEffects<import("zod").ZodString, string, string>, import("zod").ZodLiteral<"all">]>>>;
            sources: import("zod").ZodOptional<import("zod").ZodString>;
            maxResults: import("zod").ZodOptional<import("zod").ZodNumber>;
            year: import("zod").ZodOptional<import("zod").ZodString>;
        }, "strip", import("zod").ZodTypeAny, {
            platform: string;
            query: string;
            sortBy: "date" | "relevance" | "citations";
            sortOrder: "asc" | "desc";
            journal?: string | undefined;
            year?: string | undefined;
            maxResults?: number | undefined;
            author?: string | undefined;
            category?: string | undefined;
            days?: number | undefined;
            fetchDetails?: boolean | undefined;
            fieldsOfStudy?: string[] | undefined;
            from?: string | undefined;
            to?: string | undefined;
            sources?: string | undefined;
        }, {
            platform?: string | undefined;
            journal?: string | undefined;
            year?: string | undefined;
            query?: string | undefined;
            maxResults?: number | undefined;
            author?: string | undefined;
            category?: string | undefined;
            sortBy?: "date" | "relevance" | "citations" | undefined;
            sortOrder?: "asc" | "desc" | undefined;
            days?: number | undefined;
            fetchDetails?: boolean | undefined;
            fieldsOfStudy?: string[] | undefined;
            from?: string | undefined;
            to?: string | undefined;
            sources?: string | undefined;
        }>, {
            platform: string;
            query: string;
            sortBy: "date" | "relevance" | "citations";
            sortOrder: "asc" | "desc";
            journal?: string | undefined;
            year?: string | undefined;
            maxResults?: number | undefined;
            author?: string | undefined;
            category?: string | undefined;
            days?: number | undefined;
            fetchDetails?: boolean | undefined;
            fieldsOfStudy?: string[] | undefined;
            from?: string | undefined;
            to?: string | undefined;
            sources?: string | undefined;
        }, {
            platform?: string | undefined;
            journal?: string | undefined;
            year?: string | undefined;
            query?: string | undefined;
            maxResults?: number | undefined;
            author?: string | undefined;
            category?: string | undefined;
            sortBy?: "date" | "relevance" | "citations" | undefined;
            sortOrder?: "asc" | "desc" | undefined;
            days?: number | undefined;
            fetchDetails?: boolean | undefined;
            fieldsOfStudy?: string[] | undefined;
            from?: string | undefined;
            to?: string | undefined;
            sources?: string | undefined;
        }>;
        handle: (args: any, searchers: import("../../registry/searchers.js").Searchers) => Promise<{
            content: {
                type: "text";
                text: string;
            }[];
        }>;
    };
    get_paper_by_doi: {
        tool: {
            name: string;
            description: string;
            inputSchema: {
                type: string;
                properties: {
                    doi: {
                        type: string;
                        description: string;
                    };
                    dois: {
                        type: string;
                        items: {
                            type: string;
                        };
                        maxItems: number;
                        description: string;
                    };
                    platform: {
                        type: string;
                        enum: string[];
                        description: string;
                    };
                };
                required: never[];
            };
        };
        schema: import("zod").ZodEffects<import("zod").ZodObject<{
            doi: import("zod").ZodOptional<import("zod").ZodString>;
            dois: import("zod").ZodOptional<import("zod").ZodEffects<import("zod").ZodArray<import("zod").ZodString, "many">, string[], unknown>>;
            platform: import("zod").ZodDefault<import("zod").ZodOptional<import("zod").ZodEnum<["arxiv", "webofscience", "pubmed", "crossref", "openalex", "unpaywall", "pmc", "europepmc", "core", "all", "auto"]>>>;
        }, "strip", import("zod").ZodTypeAny, {
            platform: "openalex" | "crossref" | "unpaywall" | "webofscience" | "core" | "arxiv" | "all" | "europepmc" | "pmc" | "pubmed" | "auto";
            doi?: string | undefined;
            dois?: string[] | undefined;
        }, {
            platform?: "openalex" | "crossref" | "unpaywall" | "webofscience" | "core" | "arxiv" | "all" | "europepmc" | "pmc" | "pubmed" | "auto" | undefined;
            doi?: string | undefined;
            dois?: unknown;
        }>, {
            platform: "openalex" | "crossref" | "unpaywall" | "webofscience" | "core" | "arxiv" | "all" | "europepmc" | "pmc" | "pubmed" | "auto";
            doi?: string | undefined;
            dois?: string[] | undefined;
        }, {
            platform?: "openalex" | "crossref" | "unpaywall" | "webofscience" | "core" | "arxiv" | "all" | "europepmc" | "pmc" | "pubmed" | "auto" | undefined;
            doi?: string | undefined;
            dois?: unknown;
        }>;
        handle: (args: any, searchers: import("../../registry/searchers.js").Searchers) => Promise<{
            content: {
                type: "text";
                text: string;
            }[];
        }>;
    };
    search_arxiv: {
        tool: {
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
        schema: import("zod").ZodEffects<import("zod").ZodObject<{
            from: import("zod").ZodOptional<import("zod").ZodEffects<import("zod").ZodString, string, string>>;
            to: import("zod").ZodOptional<import("zod").ZodEffects<import("zod").ZodString, string, string>>;
            query: import("zod").ZodDefault<import("zod").ZodOptional<import("zod").ZodString>>;
            maxResults: import("zod").ZodOptional<import("zod").ZodNumber>;
            category: import("zod").ZodOptional<import("zod").ZodString>;
            author: import("zod").ZodOptional<import("zod").ZodString>;
            year: import("zod").ZodOptional<import("zod").ZodString>;
            sortBy: import("zod").ZodOptional<import("zod").ZodEnum<["relevance", "date", "citations"]>>;
            sortOrder: import("zod").ZodOptional<import("zod").ZodEnum<["asc", "desc"]>>;
        }, "strip", import("zod").ZodTypeAny, {
            query: string;
            year?: string | undefined;
            maxResults?: number | undefined;
            author?: string | undefined;
            category?: string | undefined;
            sortBy?: "date" | "relevance" | "citations" | undefined;
            sortOrder?: "asc" | "desc" | undefined;
            from?: string | undefined;
            to?: string | undefined;
        }, {
            year?: string | undefined;
            query?: string | undefined;
            maxResults?: number | undefined;
            author?: string | undefined;
            category?: string | undefined;
            sortBy?: "date" | "relevance" | "citations" | undefined;
            sortOrder?: "asc" | "desc" | undefined;
            from?: string | undefined;
            to?: string | undefined;
        }>, {
            query: string;
            year?: string | undefined;
            maxResults?: number | undefined;
            author?: string | undefined;
            category?: string | undefined;
            sortBy?: "date" | "relevance" | "citations" | undefined;
            sortOrder?: "asc" | "desc" | undefined;
            from?: string | undefined;
            to?: string | undefined;
        }, {
            year?: string | undefined;
            query?: string | undefined;
            maxResults?: number | undefined;
            author?: string | undefined;
            category?: string | undefined;
            sortBy?: "date" | "relevance" | "citations" | undefined;
            sortOrder?: "asc" | "desc" | undefined;
            from?: string | undefined;
            to?: string | undefined;
        }>;
        handle: (args: any, searchers: import("../../registry/searchers.js").Searchers) => Promise<{
            content: {
                type: "text";
                text: string;
            }[];
        }>;
    };
    search_webofscience: {
        tool: {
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
        schema: import("zod").ZodEffects<import("zod").ZodObject<{
            from: import("zod").ZodOptional<import("zod").ZodEffects<import("zod").ZodString, string, string>>;
            to: import("zod").ZodOptional<import("zod").ZodEffects<import("zod").ZodString, string, string>>;
            query: import("zod").ZodDefault<import("zod").ZodOptional<import("zod").ZodString>>;
            maxResults: import("zod").ZodOptional<import("zod").ZodNumber>;
            year: import("zod").ZodOptional<import("zod").ZodString>;
            author: import("zod").ZodOptional<import("zod").ZodString>;
            journal: import("zod").ZodOptional<import("zod").ZodString>;
            sortBy: import("zod").ZodOptional<import("zod").ZodEnum<["relevance", "date", "citations", "title", "author", "journal"]>>;
            sortOrder: import("zod").ZodOptional<import("zod").ZodEnum<["asc", "desc"]>>;
        }, "strip", import("zod").ZodTypeAny, {
            query: string;
            journal?: string | undefined;
            year?: string | undefined;
            maxResults?: number | undefined;
            author?: string | undefined;
            sortBy?: "journal" | "date" | "title" | "relevance" | "citations" | "author" | undefined;
            sortOrder?: "asc" | "desc" | undefined;
            from?: string | undefined;
            to?: string | undefined;
        }, {
            journal?: string | undefined;
            year?: string | undefined;
            query?: string | undefined;
            maxResults?: number | undefined;
            author?: string | undefined;
            sortBy?: "journal" | "date" | "title" | "relevance" | "citations" | "author" | undefined;
            sortOrder?: "asc" | "desc" | undefined;
            from?: string | undefined;
            to?: string | undefined;
        }>, {
            query: string;
            journal?: string | undefined;
            year?: string | undefined;
            maxResults?: number | undefined;
            author?: string | undefined;
            sortBy?: "journal" | "date" | "title" | "relevance" | "citations" | "author" | undefined;
            sortOrder?: "asc" | "desc" | undefined;
            from?: string | undefined;
            to?: string | undefined;
        }, {
            journal?: string | undefined;
            year?: string | undefined;
            query?: string | undefined;
            maxResults?: number | undefined;
            author?: string | undefined;
            sortBy?: "journal" | "date" | "title" | "relevance" | "citations" | "author" | undefined;
            sortOrder?: "asc" | "desc" | undefined;
            from?: string | undefined;
            to?: string | undefined;
        }>;
        handle: (args: any, searchers: import("../../registry/searchers.js").Searchers) => Promise<{
            content: {
                type: "text";
                text: string;
            }[];
        }>;
    };
    search_pubmed: {
        tool: {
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
        schema: import("zod").ZodEffects<import("zod").ZodObject<{
            from: import("zod").ZodOptional<import("zod").ZodEffects<import("zod").ZodString, string, string>>;
            to: import("zod").ZodOptional<import("zod").ZodEffects<import("zod").ZodString, string, string>>;
            query: import("zod").ZodDefault<import("zod").ZodOptional<import("zod").ZodString>>;
            maxResults: import("zod").ZodOptional<import("zod").ZodNumber>;
            year: import("zod").ZodOptional<import("zod").ZodString>;
            author: import("zod").ZodOptional<import("zod").ZodString>;
            journal: import("zod").ZodOptional<import("zod").ZodString>;
            publicationType: import("zod").ZodOptional<import("zod").ZodArray<import("zod").ZodString, "many">>;
            sortBy: import("zod").ZodOptional<import("zod").ZodEnum<["relevance", "date"]>>;
        }, "strip", import("zod").ZodTypeAny, {
            query: string;
            journal?: string | undefined;
            year?: string | undefined;
            maxResults?: number | undefined;
            author?: string | undefined;
            sortBy?: "date" | "relevance" | undefined;
            publicationType?: string[] | undefined;
            from?: string | undefined;
            to?: string | undefined;
        }, {
            journal?: string | undefined;
            year?: string | undefined;
            query?: string | undefined;
            maxResults?: number | undefined;
            author?: string | undefined;
            sortBy?: "date" | "relevance" | undefined;
            publicationType?: string[] | undefined;
            from?: string | undefined;
            to?: string | undefined;
        }>, {
            query: string;
            journal?: string | undefined;
            year?: string | undefined;
            maxResults?: number | undefined;
            author?: string | undefined;
            sortBy?: "date" | "relevance" | undefined;
            publicationType?: string[] | undefined;
            from?: string | undefined;
            to?: string | undefined;
        }, {
            journal?: string | undefined;
            year?: string | undefined;
            query?: string | undefined;
            maxResults?: number | undefined;
            author?: string | undefined;
            sortBy?: "date" | "relevance" | undefined;
            publicationType?: string[] | undefined;
            from?: string | undefined;
            to?: string | undefined;
        }>;
        handle: (args: any, searchers: import("../../registry/searchers.js").Searchers) => Promise<{
            content: {
                type: "text";
                text: string;
            }[];
        }>;
    };
    search_biorxiv: {
        tool: {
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
        schema: import("zod").ZodEffects<import("zod").ZodObject<{
            from: import("zod").ZodOptional<import("zod").ZodEffects<import("zod").ZodString, string, string>>;
            to: import("zod").ZodOptional<import("zod").ZodEffects<import("zod").ZodString, string, string>>;
            query: import("zod").ZodString;
            maxResults: import("zod").ZodOptional<import("zod").ZodNumber>;
            days: import("zod").ZodOptional<import("zod").ZodNumber>;
            category: import("zod").ZodOptional<import("zod").ZodString>;
        }, "strip", import("zod").ZodTypeAny, {
            query: string;
            maxResults?: number | undefined;
            category?: string | undefined;
            days?: number | undefined;
            from?: string | undefined;
            to?: string | undefined;
        }, {
            query: string;
            maxResults?: number | undefined;
            category?: string | undefined;
            days?: number | undefined;
            from?: string | undefined;
            to?: string | undefined;
        }>, {
            query: string;
            maxResults?: number | undefined;
            category?: string | undefined;
            days?: number | undefined;
            from?: string | undefined;
            to?: string | undefined;
        }, {
            query: string;
            maxResults?: number | undefined;
            category?: string | undefined;
            days?: number | undefined;
            from?: string | undefined;
            to?: string | undefined;
        }>;
        handle: (args: any, searchers: import("../../registry/searchers.js").Searchers) => Promise<{
            content: {
                type: "text";
                text: string;
            }[];
        }>;
    };
    search_medrxiv: {
        tool: {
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
        schema: import("zod").ZodEffects<import("zod").ZodObject<{
            from: import("zod").ZodOptional<import("zod").ZodEffects<import("zod").ZodString, string, string>>;
            to: import("zod").ZodOptional<import("zod").ZodEffects<import("zod").ZodString, string, string>>;
            query: import("zod").ZodString;
            maxResults: import("zod").ZodOptional<import("zod").ZodNumber>;
            days: import("zod").ZodOptional<import("zod").ZodNumber>;
            category: import("zod").ZodOptional<import("zod").ZodString>;
        }, "strip", import("zod").ZodTypeAny, {
            query: string;
            maxResults?: number | undefined;
            category?: string | undefined;
            days?: number | undefined;
            from?: string | undefined;
            to?: string | undefined;
        }, {
            query: string;
            maxResults?: number | undefined;
            category?: string | undefined;
            days?: number | undefined;
            from?: string | undefined;
            to?: string | undefined;
        }>, {
            query: string;
            maxResults?: number | undefined;
            category?: string | undefined;
            days?: number | undefined;
            from?: string | undefined;
            to?: string | undefined;
        }, {
            query: string;
            maxResults?: number | undefined;
            category?: string | undefined;
            days?: number | undefined;
            from?: string | undefined;
            to?: string | undefined;
        }>;
        handle: (args: any, searchers: import("../../registry/searchers.js").Searchers) => Promise<{
            content: {
                type: "text";
                text: string;
            }[];
        }>;
    };
    search_semantic_scholar: {
        tool: {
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
        schema: import("zod").ZodEffects<import("zod").ZodObject<{
            from: import("zod").ZodOptional<import("zod").ZodEffects<import("zod").ZodString, string, string>>;
            to: import("zod").ZodOptional<import("zod").ZodEffects<import("zod").ZodString, string, string>>;
            query: import("zod").ZodString;
            maxResults: import("zod").ZodOptional<import("zod").ZodNumber>;
            year: import("zod").ZodOptional<import("zod").ZodString>;
            fieldsOfStudy: import("zod").ZodOptional<import("zod").ZodArray<import("zod").ZodString, "many">>;
        }, "strip", import("zod").ZodTypeAny, {
            query: string;
            year?: string | undefined;
            maxResults?: number | undefined;
            fieldsOfStudy?: string[] | undefined;
            from?: string | undefined;
            to?: string | undefined;
        }, {
            query: string;
            year?: string | undefined;
            maxResults?: number | undefined;
            fieldsOfStudy?: string[] | undefined;
            from?: string | undefined;
            to?: string | undefined;
        }>, {
            query: string;
            year?: string | undefined;
            maxResults?: number | undefined;
            fieldsOfStudy?: string[] | undefined;
            from?: string | undefined;
            to?: string | undefined;
        }, {
            query: string;
            year?: string | undefined;
            maxResults?: number | undefined;
            fieldsOfStudy?: string[] | undefined;
            from?: string | undefined;
            to?: string | undefined;
        }>;
        handle: (args: any, searchers: import("../../registry/searchers.js").Searchers) => Promise<{
            content: {
                type: "text";
                text: string;
            }[];
        }>;
    };
    search_iacr: {
        tool: {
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
        schema: import("zod").ZodEffects<import("zod").ZodObject<{
            from: import("zod").ZodOptional<import("zod").ZodEffects<import("zod").ZodString, string, string>>;
            to: import("zod").ZodOptional<import("zod").ZodEffects<import("zod").ZodString, string, string>>;
            query: import("zod").ZodString;
            maxResults: import("zod").ZodOptional<import("zod").ZodNumber>;
            fetchDetails: import("zod").ZodOptional<import("zod").ZodBoolean>;
        }, "strip", import("zod").ZodTypeAny, {
            query: string;
            maxResults?: number | undefined;
            fetchDetails?: boolean | undefined;
            from?: string | undefined;
            to?: string | undefined;
        }, {
            query: string;
            maxResults?: number | undefined;
            fetchDetails?: boolean | undefined;
            from?: string | undefined;
            to?: string | undefined;
        }>, {
            query: string;
            maxResults?: number | undefined;
            fetchDetails?: boolean | undefined;
            from?: string | undefined;
            to?: string | undefined;
        }, {
            query: string;
            maxResults?: number | undefined;
            fetchDetails?: boolean | undefined;
            from?: string | undefined;
            to?: string | undefined;
        }>;
        handle: (args: any, searchers: import("../../registry/searchers.js").Searchers) => Promise<{
            content: {
                type: "text";
                text: string;
            }[];
        }>;
    };
    search_google_scholar: {
        tool: {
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
        schema: import("zod").ZodEffects<import("zod").ZodObject<{
            from: import("zod").ZodOptional<import("zod").ZodEffects<import("zod").ZodString, string, string>>;
            to: import("zod").ZodOptional<import("zod").ZodEffects<import("zod").ZodString, string, string>>;
            query: import("zod").ZodDefault<import("zod").ZodOptional<import("zod").ZodString>>;
            maxResults: import("zod").ZodOptional<import("zod").ZodNumber>;
            yearLow: import("zod").ZodOptional<import("zod").ZodNumber>;
            yearHigh: import("zod").ZodOptional<import("zod").ZodNumber>;
            author: import("zod").ZodOptional<import("zod").ZodString>;
        }, "strip", import("zod").ZodTypeAny, {
            query: string;
            maxResults?: number | undefined;
            author?: string | undefined;
            from?: string | undefined;
            to?: string | undefined;
            yearLow?: number | undefined;
            yearHigh?: number | undefined;
        }, {
            query?: string | undefined;
            maxResults?: number | undefined;
            author?: string | undefined;
            from?: string | undefined;
            to?: string | undefined;
            yearLow?: number | undefined;
            yearHigh?: number | undefined;
        }>, {
            query: string;
            maxResults?: number | undefined;
            author?: string | undefined;
            from?: string | undefined;
            to?: string | undefined;
            yearLow?: number | undefined;
            yearHigh?: number | undefined;
        }, {
            query?: string | undefined;
            maxResults?: number | undefined;
            author?: string | undefined;
            from?: string | undefined;
            to?: string | undefined;
            yearLow?: number | undefined;
            yearHigh?: number | undefined;
        }>;
        handle: (args: any, searchers: import("../../registry/searchers.js").Searchers) => Promise<{
            content: {
                type: "text";
                text: string;
            }[];
        }>;
    };
    search_scihub: {
        tool: {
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
        schema: import("zod").ZodObject<{
            doiOrUrl: import("zod").ZodString;
            downloadPdf: import("zod").ZodDefault<import("zod").ZodOptional<import("zod").ZodBoolean>>;
            savePath: import("zod").ZodOptional<import("zod").ZodString>;
        }, "strip", import("zod").ZodTypeAny, {
            doiOrUrl: string;
            downloadPdf: boolean;
            savePath?: string | undefined;
        }, {
            doiOrUrl: string;
            savePath?: string | undefined;
            downloadPdf?: boolean | undefined;
        }>;
        handle: (args: any, searchers: import("../../registry/searchers.js").Searchers) => Promise<{
            content: {
                type: "text";
                text: string;
            }[];
        }>;
    };
    check_scihub_mirrors: {
        tool: {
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
        schema: import("zod").ZodObject<{
            forceCheck: import("zod").ZodDefault<import("zod").ZodOptional<import("zod").ZodBoolean>>;
        }, "strip", import("zod").ZodTypeAny, {
            forceCheck: boolean;
        }, {
            forceCheck?: boolean | undefined;
        }>;
        handle: (args: any, searchers: import("../../registry/searchers.js").Searchers) => Promise<{
            content: {
                type: "text";
                text: string;
            }[];
        }>;
    };
    get_platform_status: {
        tool: {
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
        schema: import("zod").ZodObject<{
            validate: import("zod").ZodDefault<import("zod").ZodOptional<import("zod").ZodBoolean>>;
        }, "strip", import("zod").ZodTypeAny, {
            validate: boolean;
        }, {
            validate?: boolean | undefined;
        }>;
        argsOptional: true;
        handle: (args: any, searchers: import("../../registry/searchers.js").Searchers) => Promise<{
            content: {
                type: "text";
                text: string;
            }[];
        }>;
    };
    search_sciencedirect: {
        tool: {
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
        schema: import("zod").ZodEffects<import("zod").ZodObject<{
            from: import("zod").ZodOptional<import("zod").ZodEffects<import("zod").ZodString, string, string>>;
            to: import("zod").ZodOptional<import("zod").ZodEffects<import("zod").ZodString, string, string>>;
            query: import("zod").ZodDefault<import("zod").ZodOptional<import("zod").ZodString>>;
            maxResults: import("zod").ZodOptional<import("zod").ZodNumber>;
            year: import("zod").ZodOptional<import("zod").ZodString>;
            author: import("zod").ZodOptional<import("zod").ZodString>;
            journal: import("zod").ZodOptional<import("zod").ZodString>;
            openAccess: import("zod").ZodOptional<import("zod").ZodBoolean>;
        }, "strip", import("zod").ZodTypeAny, {
            query: string;
            journal?: string | undefined;
            year?: string | undefined;
            maxResults?: number | undefined;
            author?: string | undefined;
            openAccess?: boolean | undefined;
            from?: string | undefined;
            to?: string | undefined;
        }, {
            journal?: string | undefined;
            year?: string | undefined;
            query?: string | undefined;
            maxResults?: number | undefined;
            author?: string | undefined;
            openAccess?: boolean | undefined;
            from?: string | undefined;
            to?: string | undefined;
        }>, {
            query: string;
            journal?: string | undefined;
            year?: string | undefined;
            maxResults?: number | undefined;
            author?: string | undefined;
            openAccess?: boolean | undefined;
            from?: string | undefined;
            to?: string | undefined;
        }, {
            journal?: string | undefined;
            year?: string | undefined;
            query?: string | undefined;
            maxResults?: number | undefined;
            author?: string | undefined;
            openAccess?: boolean | undefined;
            from?: string | undefined;
            to?: string | undefined;
        }>;
        handle: (args: any, searchers: import("../../registry/searchers.js").Searchers) => Promise<{
            content: {
                type: "text";
                text: string;
            }[];
        }>;
    };
    search_springer: {
        tool: {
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
        schema: import("zod").ZodEffects<import("zod").ZodObject<{
            from: import("zod").ZodOptional<import("zod").ZodEffects<import("zod").ZodString, string, string>>;
            to: import("zod").ZodOptional<import("zod").ZodEffects<import("zod").ZodString, string, string>>;
            query: import("zod").ZodDefault<import("zod").ZodOptional<import("zod").ZodString>>;
            maxResults: import("zod").ZodOptional<import("zod").ZodNumber>;
            year: import("zod").ZodOptional<import("zod").ZodString>;
            author: import("zod").ZodOptional<import("zod").ZodString>;
            journal: import("zod").ZodOptional<import("zod").ZodString>;
            subject: import("zod").ZodOptional<import("zod").ZodString>;
            openAccess: import("zod").ZodOptional<import("zod").ZodBoolean>;
            type: import("zod").ZodOptional<import("zod").ZodEnum<["Journal", "Book", "Chapter"]>>;
        }, "strip", import("zod").ZodTypeAny, {
            query: string;
            type?: "Journal" | "Book" | "Chapter" | undefined;
            journal?: string | undefined;
            year?: string | undefined;
            maxResults?: number | undefined;
            author?: string | undefined;
            openAccess?: boolean | undefined;
            subject?: string | undefined;
            from?: string | undefined;
            to?: string | undefined;
        }, {
            type?: "Journal" | "Book" | "Chapter" | undefined;
            journal?: string | undefined;
            year?: string | undefined;
            query?: string | undefined;
            maxResults?: number | undefined;
            author?: string | undefined;
            openAccess?: boolean | undefined;
            subject?: string | undefined;
            from?: string | undefined;
            to?: string | undefined;
        }>, {
            query: string;
            type?: "Journal" | "Book" | "Chapter" | undefined;
            journal?: string | undefined;
            year?: string | undefined;
            maxResults?: number | undefined;
            author?: string | undefined;
            openAccess?: boolean | undefined;
            subject?: string | undefined;
            from?: string | undefined;
            to?: string | undefined;
        }, {
            type?: "Journal" | "Book" | "Chapter" | undefined;
            journal?: string | undefined;
            year?: string | undefined;
            query?: string | undefined;
            maxResults?: number | undefined;
            author?: string | undefined;
            openAccess?: boolean | undefined;
            subject?: string | undefined;
            from?: string | undefined;
            to?: string | undefined;
        }>;
        handle: (args: any, searchers: import("../../registry/searchers.js").Searchers) => Promise<{
            content: {
                type: "text";
                text: string;
            }[];
        }>;
    };
    search_scopus: {
        tool: {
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
        schema: import("zod").ZodEffects<import("zod").ZodObject<{
            from: import("zod").ZodOptional<import("zod").ZodEffects<import("zod").ZodString, string, string>>;
            to: import("zod").ZodOptional<import("zod").ZodEffects<import("zod").ZodString, string, string>>;
            query: import("zod").ZodDefault<import("zod").ZodOptional<import("zod").ZodString>>;
            maxResults: import("zod").ZodOptional<import("zod").ZodNumber>;
            year: import("zod").ZodOptional<import("zod").ZodString>;
            author: import("zod").ZodOptional<import("zod").ZodString>;
            journal: import("zod").ZodOptional<import("zod").ZodString>;
            affiliation: import("zod").ZodOptional<import("zod").ZodString>;
            subject: import("zod").ZodOptional<import("zod").ZodString>;
            openAccess: import("zod").ZodOptional<import("zod").ZodBoolean>;
            documentType: import("zod").ZodOptional<import("zod").ZodEnum<["ar", "cp", "re", "bk", "ch"]>>;
        }, "strip", import("zod").ZodTypeAny, {
            query: string;
            journal?: string | undefined;
            year?: string | undefined;
            maxResults?: number | undefined;
            author?: string | undefined;
            openAccess?: boolean | undefined;
            subject?: string | undefined;
            affiliation?: string | undefined;
            documentType?: "ar" | "cp" | "re" | "bk" | "ch" | undefined;
            from?: string | undefined;
            to?: string | undefined;
        }, {
            journal?: string | undefined;
            year?: string | undefined;
            query?: string | undefined;
            maxResults?: number | undefined;
            author?: string | undefined;
            openAccess?: boolean | undefined;
            subject?: string | undefined;
            affiliation?: string | undefined;
            documentType?: "ar" | "cp" | "re" | "bk" | "ch" | undefined;
            from?: string | undefined;
            to?: string | undefined;
        }>, {
            query: string;
            journal?: string | undefined;
            year?: string | undefined;
            maxResults?: number | undefined;
            author?: string | undefined;
            openAccess?: boolean | undefined;
            subject?: string | undefined;
            affiliation?: string | undefined;
            documentType?: "ar" | "cp" | "re" | "bk" | "ch" | undefined;
            from?: string | undefined;
            to?: string | undefined;
        }, {
            journal?: string | undefined;
            year?: string | undefined;
            query?: string | undefined;
            maxResults?: number | undefined;
            author?: string | undefined;
            openAccess?: boolean | undefined;
            subject?: string | undefined;
            affiliation?: string | undefined;
            documentType?: "ar" | "cp" | "re" | "bk" | "ch" | undefined;
            from?: string | undefined;
            to?: string | undefined;
        }>;
        handle: (args: any, searchers: import("../../registry/searchers.js").Searchers) => Promise<{
            content: {
                type: "text";
                text: string;
            }[];
        }>;
    };
    search_crossref: {
        tool: {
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
        schema: import("zod").ZodEffects<import("zod").ZodObject<{
            from: import("zod").ZodOptional<import("zod").ZodEffects<import("zod").ZodString, string, string>>;
            to: import("zod").ZodOptional<import("zod").ZodEffects<import("zod").ZodString, string, string>>;
            query: import("zod").ZodDefault<import("zod").ZodOptional<import("zod").ZodString>>;
            maxResults: import("zod").ZodOptional<import("zod").ZodNumber>;
            year: import("zod").ZodOptional<import("zod").ZodString>;
            author: import("zod").ZodOptional<import("zod").ZodString>;
            sortBy: import("zod").ZodDefault<import("zod").ZodOptional<import("zod").ZodEnum<["relevance", "date", "citations"]>>>;
            sortOrder: import("zod").ZodDefault<import("zod").ZodOptional<import("zod").ZodEnum<["asc", "desc"]>>>;
            journal: import("zod").ZodOptional<import("zod").ZodString>;
        }, "strip", import("zod").ZodTypeAny, {
            query: string;
            sortBy: "date" | "relevance" | "citations";
            sortOrder: "asc" | "desc";
            journal?: string | undefined;
            year?: string | undefined;
            maxResults?: number | undefined;
            author?: string | undefined;
            from?: string | undefined;
            to?: string | undefined;
        }, {
            journal?: string | undefined;
            year?: string | undefined;
            query?: string | undefined;
            maxResults?: number | undefined;
            author?: string | undefined;
            sortBy?: "date" | "relevance" | "citations" | undefined;
            sortOrder?: "asc" | "desc" | undefined;
            from?: string | undefined;
            to?: string | undefined;
        }>, {
            query: string;
            sortBy: "date" | "relevance" | "citations";
            sortOrder: "asc" | "desc";
            journal?: string | undefined;
            year?: string | undefined;
            maxResults?: number | undefined;
            author?: string | undefined;
            from?: string | undefined;
            to?: string | undefined;
        }, {
            journal?: string | undefined;
            year?: string | undefined;
            query?: string | undefined;
            maxResults?: number | undefined;
            author?: string | undefined;
            sortBy?: "date" | "relevance" | "citations" | undefined;
            sortOrder?: "asc" | "desc" | undefined;
            from?: string | undefined;
            to?: string | undefined;
        }>;
        handle: (args: any, searchers: import("../../registry/searchers.js").Searchers) => Promise<{
            content: {
                type: "text";
                text: string;
            }[];
        }>;
    };
    search_openalex: {
        tool: {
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
        schema: import("zod").ZodEffects<import("zod").ZodObject<{
            from: import("zod").ZodOptional<import("zod").ZodEffects<import("zod").ZodString, string, string>>;
            to: import("zod").ZodOptional<import("zod").ZodEffects<import("zod").ZodString, string, string>>;
            query: import("zod").ZodDefault<import("zod").ZodOptional<import("zod").ZodString>>;
            maxResults: import("zod").ZodOptional<import("zod").ZodNumber>;
            year: import("zod").ZodOptional<import("zod").ZodString>;
            author: import("zod").ZodOptional<import("zod").ZodString>;
            journal: import("zod").ZodOptional<import("zod").ZodString>;
        }, "strip", import("zod").ZodTypeAny, {
            query: string;
            journal?: string | undefined;
            year?: string | undefined;
            maxResults?: number | undefined;
            author?: string | undefined;
            from?: string | undefined;
            to?: string | undefined;
        }, {
            journal?: string | undefined;
            year?: string | undefined;
            query?: string | undefined;
            maxResults?: number | undefined;
            author?: string | undefined;
            from?: string | undefined;
            to?: string | undefined;
        }>, {
            query: string;
            journal?: string | undefined;
            year?: string | undefined;
            maxResults?: number | undefined;
            author?: string | undefined;
            from?: string | undefined;
            to?: string | undefined;
        }, {
            journal?: string | undefined;
            year?: string | undefined;
            query?: string | undefined;
            maxResults?: number | undefined;
            author?: string | undefined;
            from?: string | undefined;
            to?: string | undefined;
        }>;
        handle: (args: any, searchers: import("../../registry/searchers.js").Searchers) => Promise<{
            content: {
                type: "text";
                text: string;
            }[];
        }>;
    };
    search_unpaywall: {
        tool: {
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
        schema: import("zod").ZodEffects<import("zod").ZodObject<{
            from: import("zod").ZodOptional<import("zod").ZodEffects<import("zod").ZodString, string, string>>;
            to: import("zod").ZodOptional<import("zod").ZodEffects<import("zod").ZodString, string, string>>;
            query: import("zod").ZodString;
            maxResults: import("zod").ZodDefault<import("zod").ZodOptional<import("zod").ZodNumber>>;
        }, "strip", import("zod").ZodTypeAny, {
            query: string;
            maxResults: number;
            from?: string | undefined;
            to?: string | undefined;
        }, {
            query: string;
            maxResults?: number | undefined;
            from?: string | undefined;
            to?: string | undefined;
        }>, {
            query: string;
            maxResults: number;
            from?: string | undefined;
            to?: string | undefined;
        }, {
            query: string;
            maxResults?: number | undefined;
            from?: string | undefined;
            to?: string | undefined;
        }>;
        handle: (args: any, searchers: import("../../registry/searchers.js").Searchers) => Promise<{
            content: {
                type: "text";
                text: string;
            }[];
        }>;
    };
    search_pmc: {
        tool: {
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
        schema: import("zod").ZodEffects<import("zod").ZodObject<{
            from: import("zod").ZodOptional<import("zod").ZodEffects<import("zod").ZodString, string, string>>;
            to: import("zod").ZodOptional<import("zod").ZodEffects<import("zod").ZodString, string, string>>;
            query: import("zod").ZodDefault<import("zod").ZodOptional<import("zod").ZodString>>;
            maxResults: import("zod").ZodOptional<import("zod").ZodNumber>;
            year: import("zod").ZodOptional<import("zod").ZodString>;
            author: import("zod").ZodOptional<import("zod").ZodString>;
            journal: import("zod").ZodOptional<import("zod").ZodString>;
        }, "strip", import("zod").ZodTypeAny, {
            query: string;
            journal?: string | undefined;
            year?: string | undefined;
            maxResults?: number | undefined;
            author?: string | undefined;
            from?: string | undefined;
            to?: string | undefined;
        }, {
            journal?: string | undefined;
            year?: string | undefined;
            query?: string | undefined;
            maxResults?: number | undefined;
            author?: string | undefined;
            from?: string | undefined;
            to?: string | undefined;
        }>, {
            query: string;
            journal?: string | undefined;
            year?: string | undefined;
            maxResults?: number | undefined;
            author?: string | undefined;
            from?: string | undefined;
            to?: string | undefined;
        }, {
            journal?: string | undefined;
            year?: string | undefined;
            query?: string | undefined;
            maxResults?: number | undefined;
            author?: string | undefined;
            from?: string | undefined;
            to?: string | undefined;
        }>;
        handle: (args: any, searchers: import("../../registry/searchers.js").Searchers) => Promise<{
            content: {
                type: "text";
                text: string;
            }[];
        }>;
    };
    search_europepmc: {
        tool: {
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
        schema: import("zod").ZodEffects<import("zod").ZodObject<{
            from: import("zod").ZodOptional<import("zod").ZodEffects<import("zod").ZodString, string, string>>;
            to: import("zod").ZodOptional<import("zod").ZodEffects<import("zod").ZodString, string, string>>;
            query: import("zod").ZodDefault<import("zod").ZodOptional<import("zod").ZodString>>;
            maxResults: import("zod").ZodOptional<import("zod").ZodNumber>;
            year: import("zod").ZodOptional<import("zod").ZodString>;
            author: import("zod").ZodOptional<import("zod").ZodString>;
            journal: import("zod").ZodOptional<import("zod").ZodString>;
        }, "strip", import("zod").ZodTypeAny, {
            query: string;
            journal?: string | undefined;
            year?: string | undefined;
            maxResults?: number | undefined;
            author?: string | undefined;
            from?: string | undefined;
            to?: string | undefined;
        }, {
            journal?: string | undefined;
            year?: string | undefined;
            query?: string | undefined;
            maxResults?: number | undefined;
            author?: string | undefined;
            from?: string | undefined;
            to?: string | undefined;
        }>, {
            query: string;
            journal?: string | undefined;
            year?: string | undefined;
            maxResults?: number | undefined;
            author?: string | undefined;
            from?: string | undefined;
            to?: string | undefined;
        }, {
            journal?: string | undefined;
            year?: string | undefined;
            query?: string | undefined;
            maxResults?: number | undefined;
            author?: string | undefined;
            from?: string | undefined;
            to?: string | undefined;
        }>;
        handle: (args: any, searchers: import("../../registry/searchers.js").Searchers) => Promise<{
            content: {
                type: "text";
                text: string;
            }[];
        }>;
    };
    search_core: {
        tool: {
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
        schema: import("zod").ZodEffects<import("zod").ZodObject<{
            from: import("zod").ZodOptional<import("zod").ZodEffects<import("zod").ZodString, string, string>>;
            to: import("zod").ZodOptional<import("zod").ZodEffects<import("zod").ZodString, string, string>>;
            query: import("zod").ZodString;
            maxResults: import("zod").ZodOptional<import("zod").ZodNumber>;
            year: import("zod").ZodOptional<import("zod").ZodString>;
        }, "strip", import("zod").ZodTypeAny, {
            query: string;
            year?: string | undefined;
            maxResults?: number | undefined;
            from?: string | undefined;
            to?: string | undefined;
        }, {
            query: string;
            year?: string | undefined;
            maxResults?: number | undefined;
            from?: string | undefined;
            to?: string | undefined;
        }>, {
            query: string;
            year?: string | undefined;
            maxResults?: number | undefined;
            from?: string | undefined;
            to?: string | undefined;
        }, {
            query: string;
            year?: string | undefined;
            maxResults?: number | undefined;
            from?: string | undefined;
            to?: string | undefined;
        }>;
        handle: (args: any, searchers: import("../../registry/searchers.js").Searchers) => Promise<{
            content: {
                type: "text";
                text: string;
            }[];
        }>;
    };
    search_openaire: {
        tool: {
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
        schema: import("zod").ZodEffects<import("zod").ZodObject<{
            from: import("zod").ZodOptional<import("zod").ZodEffects<import("zod").ZodString, string, string>>;
            to: import("zod").ZodOptional<import("zod").ZodEffects<import("zod").ZodString, string, string>>;
            query: import("zod").ZodString;
            maxResults: import("zod").ZodOptional<import("zod").ZodNumber>;
            year: import("zod").ZodOptional<import("zod").ZodString>;
        }, "strip", import("zod").ZodTypeAny, {
            query: string;
            year?: string | undefined;
            maxResults?: number | undefined;
            from?: string | undefined;
            to?: string | undefined;
        }, {
            query: string;
            year?: string | undefined;
            maxResults?: number | undefined;
            from?: string | undefined;
            to?: string | undefined;
        }>, {
            query: string;
            year?: string | undefined;
            maxResults?: number | undefined;
            from?: string | undefined;
            to?: string | undefined;
        }, {
            query: string;
            year?: string | undefined;
            maxResults?: number | undefined;
            from?: string | undefined;
            to?: string | undefined;
        }>;
        handle: (args: any, searchers: import("../../registry/searchers.js").Searchers) => Promise<{
            content: {
                type: "text";
                text: string;
            }[];
        }>;
    };
};
/** The generic search tools (search_dblp …, the registry's generic platforms and their aliases): one schema and handler, by platform. */
export declare const GENERIC_SEARCH_TOOLS: import("../../registry/tools.js").CliTool[];
export declare const GENERIC_SEARCH: {
    schema: import("zod").ZodEffects<import("zod").ZodObject<{
        from: import("zod").ZodOptional<import("zod").ZodEffects<import("zod").ZodString, string, string>>;
        to: import("zod").ZodOptional<import("zod").ZodEffects<import("zod").ZodString, string, string>>;
        query: import("zod").ZodDefault<import("zod").ZodOptional<import("zod").ZodString>>;
        maxResults: import("zod").ZodOptional<import("zod").ZodNumber>;
        year: import("zod").ZodOptional<import("zod").ZodString>;
        author: import("zod").ZodOptional<import("zod").ZodString>;
        journal: import("zod").ZodOptional<import("zod").ZodString>;
        venue: import("zod").ZodOptional<import("zod").ZodString>;
        articleTitle: import("zod").ZodOptional<import("zod").ZodString>;
        startRecord: import("zod").ZodOptional<import("zod").ZodNumber>;
        sortBy: import("zod").ZodDefault<import("zod").ZodOptional<import("zod").ZodEnum<["relevance", "date", "citations"]>>>;
        sortOrder: import("zod").ZodDefault<import("zod").ZodOptional<import("zod").ZodEnum<["asc", "desc"]>>>;
    }, "strip", import("zod").ZodTypeAny, {
        query: string;
        sortBy: "date" | "relevance" | "citations";
        sortOrder: "asc" | "desc";
        journal?: string | undefined;
        year?: string | undefined;
        maxResults?: number | undefined;
        author?: string | undefined;
        venue?: string | undefined;
        articleTitle?: string | undefined;
        startRecord?: number | undefined;
        from?: string | undefined;
        to?: string | undefined;
    }, {
        journal?: string | undefined;
        year?: string | undefined;
        query?: string | undefined;
        maxResults?: number | undefined;
        author?: string | undefined;
        venue?: string | undefined;
        sortBy?: "date" | "relevance" | "citations" | undefined;
        sortOrder?: "asc" | "desc" | undefined;
        articleTitle?: string | undefined;
        startRecord?: number | undefined;
        from?: string | undefined;
        to?: string | undefined;
    }>, {
        query: string;
        sortBy: "date" | "relevance" | "citations";
        sortOrder: "asc" | "desc";
        journal?: string | undefined;
        year?: string | undefined;
        maxResults?: number | undefined;
        author?: string | undefined;
        venue?: string | undefined;
        articleTitle?: string | undefined;
        startRecord?: number | undefined;
        from?: string | undefined;
        to?: string | undefined;
    }, {
        journal?: string | undefined;
        year?: string | undefined;
        query?: string | undefined;
        maxResults?: number | undefined;
        author?: string | undefined;
        venue?: string | undefined;
        sortBy?: "date" | "relevance" | "citations" | undefined;
        sortOrder?: "asc" | "desc" | undefined;
        articleTitle?: string | undefined;
        startRecord?: number | undefined;
        from?: string | undefined;
        to?: string | undefined;
    }>;
    handle: typeof handleGenericSearch;
};
//# sourceMappingURL=tools.d.ts.map