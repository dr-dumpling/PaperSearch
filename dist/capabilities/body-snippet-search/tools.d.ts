export declare const SEARCH_SEMANTIC_SNIPPETS_TOOL: {
    name: string;
    description: string;
    inputSchema: {
        type: string;
        properties: {
            query: {
                type: string;
                description: string;
            };
            limit: {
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
                anyOf: ({
                    type: string;
                    items?: undefined;
                } | {
                    type: string;
                    items: {
                        type: string;
                    };
                })[];
                description: string;
            };
            paperIds: {
                anyOf: ({
                    type: string;
                    items?: undefined;
                } | {
                    type: string;
                    items: {
                        type: string;
                    };
                })[];
                description: string;
            };
            authors: {
                anyOf: ({
                    type: string;
                    items?: undefined;
                } | {
                    type: string;
                    items: {
                        type: string;
                    };
                })[];
                description: string;
            };
            venue: {
                anyOf: ({
                    type: string;
                    items?: undefined;
                } | {
                    type: string;
                    items: {
                        type: string;
                    };
                })[];
                description: string;
            };
            minCitationCount: {
                type: string;
                minimum: number;
                description: string;
            };
            publicationDateOrYear: {
                type: string;
                description: string;
            };
            fields: {
                anyOf: ({
                    type: string;
                    items?: undefined;
                } | {
                    type: string;
                    items: {
                        type: string;
                    };
                })[];
                description: string;
            };
        };
        required: string[];
    };
};
export declare const SEARCH_SNIPPETS_TOOL: {
    name: string;
    description: string;
    inputSchema: {
        type: string;
        properties: {
            query: {
                type: string;
                description: string;
            };
            sources: {
                anyOf: ({
                    type: string;
                    items?: undefined;
                } | {
                    type: string;
                    items: {
                        type: string;
                    };
                })[];
                description: string;
            };
            limit: {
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
export declare const BODY_SNIPPET_SEARCH_TOOLS: ({
    name: string;
    description: string;
    inputSchema: {
        type: string;
        properties: {
            query: {
                type: string;
                description: string;
            };
            limit: {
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
                anyOf: ({
                    type: string;
                    items?: undefined;
                } | {
                    type: string;
                    items: {
                        type: string;
                    };
                })[];
                description: string;
            };
            paperIds: {
                anyOf: ({
                    type: string;
                    items?: undefined;
                } | {
                    type: string;
                    items: {
                        type: string;
                    };
                })[];
                description: string;
            };
            authors: {
                anyOf: ({
                    type: string;
                    items?: undefined;
                } | {
                    type: string;
                    items: {
                        type: string;
                    };
                })[];
                description: string;
            };
            venue: {
                anyOf: ({
                    type: string;
                    items?: undefined;
                } | {
                    type: string;
                    items: {
                        type: string;
                    };
                })[];
                description: string;
            };
            minCitationCount: {
                type: string;
                minimum: number;
                description: string;
            };
            publicationDateOrYear: {
                type: string;
                description: string;
            };
            fields: {
                anyOf: ({
                    type: string;
                    items?: undefined;
                } | {
                    type: string;
                    items: {
                        type: string;
                    };
                })[];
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
            query: {
                type: string;
                description: string;
            };
            sources: {
                anyOf: ({
                    type: string;
                    items?: undefined;
                } | {
                    type: string;
                    items: {
                        type: string;
                    };
                })[];
                description: string;
            };
            limit: {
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
})[];
/** The body-snippet tools, each with its arguments and handler (core/tools.ts collects them). */
export declare const BODY_SNIPPET_SEARCH_TOOL_DEFINITIONS: {
    search_semantic_snippets: {
        tool: {
            name: string;
            description: string;
            inputSchema: {
                type: string;
                properties: {
                    query: {
                        type: string;
                        description: string;
                    };
                    limit: {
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
                        anyOf: ({
                            type: string;
                            items?: undefined;
                        } | {
                            type: string;
                            items: {
                                type: string;
                            };
                        })[];
                        description: string;
                    };
                    paperIds: {
                        anyOf: ({
                            type: string;
                            items?: undefined;
                        } | {
                            type: string;
                            items: {
                                type: string;
                            };
                        })[];
                        description: string;
                    };
                    authors: {
                        anyOf: ({
                            type: string;
                            items?: undefined;
                        } | {
                            type: string;
                            items: {
                                type: string;
                            };
                        })[];
                        description: string;
                    };
                    venue: {
                        anyOf: ({
                            type: string;
                            items?: undefined;
                        } | {
                            type: string;
                            items: {
                                type: string;
                            };
                        })[];
                        description: string;
                    };
                    minCitationCount: {
                        type: string;
                        minimum: number;
                        description: string;
                    };
                    publicationDateOrYear: {
                        type: string;
                        description: string;
                    };
                    fields: {
                        anyOf: ({
                            type: string;
                            items?: undefined;
                        } | {
                            type: string;
                            items: {
                                type: string;
                            };
                        })[];
                        description: string;
                    };
                };
                required: string[];
            };
        };
        schema: import("zod").ZodObject<{
            query: import("zod").ZodString;
            limit: import("zod").ZodDefault<import("zod").ZodOptional<import("zod").ZodNumber>>;
            year: import("zod").ZodOptional<import("zod").ZodString>;
            fieldsOfStudy: import("zod").ZodOptional<import("zod").ZodUnion<[import("zod").ZodString, import("zod").ZodArray<import("zod").ZodString, "many">]>>;
            paperIds: import("zod").ZodOptional<import("zod").ZodUnion<[import("zod").ZodString, import("zod").ZodArray<import("zod").ZodString, "many">]>>;
            authors: import("zod").ZodOptional<import("zod").ZodUnion<[import("zod").ZodString, import("zod").ZodArray<import("zod").ZodString, "many">]>>;
            venue: import("zod").ZodOptional<import("zod").ZodUnion<[import("zod").ZodString, import("zod").ZodArray<import("zod").ZodString, "many">]>>;
            minCitationCount: import("zod").ZodOptional<import("zod").ZodNumber>;
            publicationDateOrYear: import("zod").ZodOptional<import("zod").ZodString>;
            fields: import("zod").ZodOptional<import("zod").ZodUnion<[import("zod").ZodString, import("zod").ZodArray<import("zod").ZodString, "many">]>>;
        }, "strip", import("zod").ZodTypeAny, {
            query: string;
            limit: number;
            year?: string | undefined;
            authors?: string | string[] | undefined;
            venue?: string | string[] | undefined;
            fieldsOfStudy?: string | string[] | undefined;
            fields?: string | string[] | undefined;
            paperIds?: string | string[] | undefined;
            minCitationCount?: number | undefined;
            publicationDateOrYear?: string | undefined;
        }, {
            query: string;
            year?: string | undefined;
            authors?: string | string[] | undefined;
            venue?: string | string[] | undefined;
            fieldsOfStudy?: string | string[] | undefined;
            limit?: number | undefined;
            fields?: string | string[] | undefined;
            paperIds?: string | string[] | undefined;
            minCitationCount?: number | undefined;
            publicationDateOrYear?: string | undefined;
        }>;
        handle: (args: any, searchers: import("../../registry/searchers.js").Searchers) => Promise<{
            content: {
                type: "text";
                text: string;
            }[];
        }>;
    };
    search_snippets: {
        tool: {
            name: string;
            description: string;
            inputSchema: {
                type: string;
                properties: {
                    query: {
                        type: string;
                        description: string;
                    };
                    sources: {
                        anyOf: ({
                            type: string;
                            items?: undefined;
                        } | {
                            type: string;
                            items: {
                                type: string;
                            };
                        })[];
                        description: string;
                    };
                    limit: {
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
        schema: import("zod").ZodObject<{
            query: import("zod").ZodString;
            sources: import("zod").ZodOptional<import("zod").ZodUnion<[import("zod").ZodString, import("zod").ZodArray<import("zod").ZodString, "many">]>>;
            limit: import("zod").ZodDefault<import("zod").ZodOptional<import("zod").ZodNumber>>;
            year: import("zod").ZodOptional<import("zod").ZodString>;
        }, "strip", import("zod").ZodTypeAny, {
            query: string;
            limit: number;
            year?: string | undefined;
            sources?: string | string[] | undefined;
        }, {
            query: string;
            year?: string | undefined;
            limit?: number | undefined;
            sources?: string | string[] | undefined;
        }>;
        handle: (args: any, searchers: import("../../registry/searchers.js").Searchers) => Promise<{
            content: {
                type: "text";
                text: string;
            }[];
        }>;
    };
};
//# sourceMappingURL=tools.d.ts.map