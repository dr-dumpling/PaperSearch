/** CNKI (中国知网): its search and its articles' download, both in the desktop extension's download browser. */
export declare const SEARCH_CNKI_TOOL: {
    name: string;
    description: string;
    inputSchema: {
        type: string;
        properties: {
            query: {
                type: string;
                description: string;
            };
            field: {
                type: string;
                enum: ("SU" | "TKA" | "KY" | "TI" | "FT" | "AU" | "AF" | "AB" | "LY" | "DOI")[];
                default: string;
                description: string;
            };
            type: {
                type: string;
                enum: ("conference" | "thesis" | "all" | "journal" | "newspaper")[];
                default: string;
                description: string;
            };
            pages: {
                type: string;
                minimum: number;
                maximum: number;
                default: number;
                description: string;
            };
            conditions: {
                type: string;
                maxItems: number;
                description: string;
                items: {
                    type: string;
                    properties: {
                        field: {
                            type: string;
                            enum: ("SU" | "TKA" | "KY" | "TI" | "FT" | "AU" | "AF" | "AB" | "LY" | "DOI" | "FU" | "RP" | "FI")[];
                            description: string;
                        };
                        values: {
                            type: string;
                            items: {
                                type: string;
                            };
                            maxItems: number;
                            description: string;
                        };
                        op: {
                            type: string;
                            enum: ("AND" | "OR" | "NOT")[];
                            default: string;
                            description: string;
                        };
                    };
                    required: string[];
                };
            };
            yearFrom: {
                type: string;
                description: string;
            };
            yearTo: {
                type: string;
                description: string;
            };
            degree: {
                type: string;
                enum: ("doctoral" | "master")[];
                description: string;
            };
        };
    };
};
export declare const DOWNLOAD_CNKI_TOOL: {
    name: string;
    description: string;
    inputSchema: {
        type: string;
        properties: {
            items: {
                type: string;
                description: string;
                items: {
                    type: string;
                    properties: {
                        id: {
                            type: string;
                            description: string;
                        };
                        title: {
                            type: string;
                            description: string;
                        };
                        doi: {
                            type: string;
                            description: string;
                        };
                        journal: {
                            type: string;
                            description: string;
                        };
                        published: {
                            type: string;
                            description: string;
                        };
                    };
                    required: string[];
                };
            };
            savePath: {
                type: string;
                description: string;
            };
            folderName: {
                type: string;
                description: string;
            };
            school: {
                type: string;
                description: string;
            };
        };
        required: string[];
    };
};
/** The CNKI tools, each with its arguments and handler (core/tools.ts collects them). */
export declare const CNKI_TOOL_DEFINITIONS: {
    search_cnki: {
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
                    field: {
                        type: string;
                        enum: ("SU" | "TKA" | "KY" | "TI" | "FT" | "AU" | "AF" | "AB" | "LY" | "DOI")[];
                        default: string;
                        description: string;
                    };
                    type: {
                        type: string;
                        enum: ("conference" | "thesis" | "all" | "journal" | "newspaper")[];
                        default: string;
                        description: string;
                    };
                    pages: {
                        type: string;
                        minimum: number;
                        maximum: number;
                        default: number;
                        description: string;
                    };
                    conditions: {
                        type: string;
                        maxItems: number;
                        description: string;
                        items: {
                            type: string;
                            properties: {
                                field: {
                                    type: string;
                                    enum: ("SU" | "TKA" | "KY" | "TI" | "FT" | "AU" | "AF" | "AB" | "LY" | "DOI" | "FU" | "RP" | "FI")[];
                                    description: string;
                                };
                                values: {
                                    type: string;
                                    items: {
                                        type: string;
                                    };
                                    maxItems: number;
                                    description: string;
                                };
                                op: {
                                    type: string;
                                    enum: ("AND" | "OR" | "NOT")[];
                                    default: string;
                                    description: string;
                                };
                            };
                            required: string[];
                        };
                    };
                    yearFrom: {
                        type: string;
                        description: string;
                    };
                    yearTo: {
                        type: string;
                        description: string;
                    };
                    degree: {
                        type: string;
                        enum: ("doctoral" | "master")[];
                        description: string;
                    };
                };
            };
        };
        schema: import("zod").ZodEffects<import("zod").ZodEffects<import("zod").ZodEffects<import("zod").ZodEffects<import("zod").ZodObject<{
            query: import("zod").ZodOptional<import("zod").ZodString>;
            field: import("zod").ZodDefault<import("zod").ZodOptional<import("zod").ZodEnum<["SU", "TKA", "KY", "TI", "FT", "AU", "AF", "AB", "LY", "DOI"]>>>;
            type: import("zod").ZodDefault<import("zod").ZodOptional<import("zod").ZodEnum<["all", "journal", "thesis", "conference", "newspaper"]>>>;
            pages: import("zod").ZodDefault<import("zod").ZodOptional<import("zod").ZodNumber>>;
            conditions: import("zod").ZodOptional<import("zod").ZodArray<import("zod").ZodObject<{
                field: import("zod").ZodEffects<import("zod").ZodEnum<["SU", "TKA", "KY", "TI", "FT", "AU", "AF", "AB", "LY", "DOI", "FU", "RP", "FI"]>, "SU" | "TKA" | "KY" | "TI" | "FT" | "AU" | "AF" | "AB" | "LY" | "DOI" | "FU" | "RP" | "FI", unknown>;
                values: import("zod").ZodEffects<import("zod").ZodArray<import("zod").ZodString, "many">, string[], unknown>;
                op: import("zod").ZodOptional<import("zod").ZodEffects<import("zod").ZodEnum<["AND", "OR", "NOT"]>, "AND" | "OR" | "NOT", unknown>>;
            }, "strip", import("zod").ZodTypeAny, {
                values: string[];
                field: "SU" | "TKA" | "KY" | "TI" | "FT" | "AU" | "AF" | "AB" | "LY" | "DOI" | "FU" | "RP" | "FI";
                op?: "AND" | "OR" | "NOT" | undefined;
            }, {
                values?: unknown;
                field?: unknown;
                op?: unknown;
            }>, "many">>;
            yearFrom: import("zod").ZodOptional<import("zod").ZodNumber>;
            yearTo: import("zod").ZodOptional<import("zod").ZodNumber>;
            degree: import("zod").ZodOptional<import("zod").ZodEnum<["doctoral", "master"]>>;
        }, "strip", import("zod").ZodTypeAny, {
            type: "conference" | "thesis" | "all" | "journal" | "newspaper";
            pages: number;
            field: "SU" | "TKA" | "KY" | "TI" | "FT" | "AU" | "AF" | "AB" | "LY" | "DOI";
            query?: string | undefined;
            degree?: "doctoral" | "master" | undefined;
            conditions?: {
                values: string[];
                field: "SU" | "TKA" | "KY" | "TI" | "FT" | "AU" | "AF" | "AB" | "LY" | "DOI" | "FU" | "RP" | "FI";
                op?: "AND" | "OR" | "NOT" | undefined;
            }[] | undefined;
            yearFrom?: number | undefined;
            yearTo?: number | undefined;
        }, {
            type?: "conference" | "thesis" | "all" | "journal" | "newspaper" | undefined;
            pages?: number | undefined;
            query?: string | undefined;
            field?: "SU" | "TKA" | "KY" | "TI" | "FT" | "AU" | "AF" | "AB" | "LY" | "DOI" | undefined;
            degree?: "doctoral" | "master" | undefined;
            conditions?: {
                values?: unknown;
                field?: unknown;
                op?: unknown;
            }[] | undefined;
            yearFrom?: number | undefined;
            yearTo?: number | undefined;
        }>, {
            type: "conference" | "thesis" | "all" | "journal" | "newspaper";
            pages: number;
            field: "SU" | "TKA" | "KY" | "TI" | "FT" | "AU" | "AF" | "AB" | "LY" | "DOI";
            query?: string | undefined;
            degree?: "doctoral" | "master" | undefined;
            conditions?: {
                values: string[];
                field: "SU" | "TKA" | "KY" | "TI" | "FT" | "AU" | "AF" | "AB" | "LY" | "DOI" | "FU" | "RP" | "FI";
                op?: "AND" | "OR" | "NOT" | undefined;
            }[] | undefined;
            yearFrom?: number | undefined;
            yearTo?: number | undefined;
        }, {
            type?: "conference" | "thesis" | "all" | "journal" | "newspaper" | undefined;
            pages?: number | undefined;
            query?: string | undefined;
            field?: "SU" | "TKA" | "KY" | "TI" | "FT" | "AU" | "AF" | "AB" | "LY" | "DOI" | undefined;
            degree?: "doctoral" | "master" | undefined;
            conditions?: {
                values?: unknown;
                field?: unknown;
                op?: unknown;
            }[] | undefined;
            yearFrom?: number | undefined;
            yearTo?: number | undefined;
        }>, {
            type: "conference" | "thesis" | "all" | "journal" | "newspaper";
            pages: number;
            field: "SU" | "TKA" | "KY" | "TI" | "FT" | "AU" | "AF" | "AB" | "LY" | "DOI";
            query?: string | undefined;
            degree?: "doctoral" | "master" | undefined;
            conditions?: {
                values: string[];
                field: "SU" | "TKA" | "KY" | "TI" | "FT" | "AU" | "AF" | "AB" | "LY" | "DOI" | "FU" | "RP" | "FI";
                op?: "AND" | "OR" | "NOT" | undefined;
            }[] | undefined;
            yearFrom?: number | undefined;
            yearTo?: number | undefined;
        }, {
            type?: "conference" | "thesis" | "all" | "journal" | "newspaper" | undefined;
            pages?: number | undefined;
            query?: string | undefined;
            field?: "SU" | "TKA" | "KY" | "TI" | "FT" | "AU" | "AF" | "AB" | "LY" | "DOI" | undefined;
            degree?: "doctoral" | "master" | undefined;
            conditions?: {
                values?: unknown;
                field?: unknown;
                op?: unknown;
            }[] | undefined;
            yearFrom?: number | undefined;
            yearTo?: number | undefined;
        }>, {
            type: "conference" | "thesis" | "all" | "journal" | "newspaper";
            pages: number;
            field: "SU" | "TKA" | "KY" | "TI" | "FT" | "AU" | "AF" | "AB" | "LY" | "DOI";
            query?: string | undefined;
            degree?: "doctoral" | "master" | undefined;
            conditions?: {
                values: string[];
                field: "SU" | "TKA" | "KY" | "TI" | "FT" | "AU" | "AF" | "AB" | "LY" | "DOI" | "FU" | "RP" | "FI";
                op?: "AND" | "OR" | "NOT" | undefined;
            }[] | undefined;
            yearFrom?: number | undefined;
            yearTo?: number | undefined;
        }, {
            type?: "conference" | "thesis" | "all" | "journal" | "newspaper" | undefined;
            pages?: number | undefined;
            query?: string | undefined;
            field?: "SU" | "TKA" | "KY" | "TI" | "FT" | "AU" | "AF" | "AB" | "LY" | "DOI" | undefined;
            degree?: "doctoral" | "master" | undefined;
            conditions?: {
                values?: unknown;
                field?: unknown;
                op?: unknown;
            }[] | undefined;
            yearFrom?: number | undefined;
            yearTo?: number | undefined;
        }>, {
            type: "conference" | "thesis" | "all" | "journal" | "newspaper";
            pages: number;
            field: "SU" | "TKA" | "KY" | "TI" | "FT" | "AU" | "AF" | "AB" | "LY" | "DOI";
            query?: string | undefined;
            degree?: "doctoral" | "master" | undefined;
            conditions?: {
                values: string[];
                field: "SU" | "TKA" | "KY" | "TI" | "FT" | "AU" | "AF" | "AB" | "LY" | "DOI" | "FU" | "RP" | "FI";
                op?: "AND" | "OR" | "NOT" | undefined;
            }[] | undefined;
            yearFrom?: number | undefined;
            yearTo?: number | undefined;
        }, {
            type?: "conference" | "thesis" | "all" | "journal" | "newspaper" | undefined;
            pages?: number | undefined;
            query?: string | undefined;
            field?: "SU" | "TKA" | "KY" | "TI" | "FT" | "AU" | "AF" | "AB" | "LY" | "DOI" | undefined;
            degree?: "doctoral" | "master" | undefined;
            conditions?: {
                values?: unknown;
                field?: unknown;
                op?: unknown;
            }[] | undefined;
            yearFrom?: number | undefined;
            yearTo?: number | undefined;
        }>;
        handle: (args: any, _searchers: import("../../registry/searchers.js").Searchers, dependencies: import("../../registry/tools.js").ToolCallDependencies) => Promise<{
            content: {
                type: "text";
                text: string;
            }[];
        }>;
    };
    download_cnki: {
        tool: {
            name: string;
            description: string;
            inputSchema: {
                type: string;
                properties: {
                    items: {
                        type: string;
                        description: string;
                        items: {
                            type: string;
                            properties: {
                                id: {
                                    type: string;
                                    description: string;
                                };
                                title: {
                                    type: string;
                                    description: string;
                                };
                                doi: {
                                    type: string;
                                    description: string;
                                };
                                journal: {
                                    type: string;
                                    description: string;
                                };
                                published: {
                                    type: string;
                                    description: string;
                                };
                            };
                            required: string[];
                        };
                    };
                    savePath: {
                        type: string;
                        description: string;
                    };
                    folderName: {
                        type: string;
                        description: string;
                    };
                    school: {
                        type: string;
                        description: string;
                    };
                };
                required: string[];
            };
        };
        schema: import("zod").ZodObject<{
            items: import("zod").ZodArray<import("zod").ZodObject<{
                id: import("zod").ZodEffects<import("zod").ZodString, string, string>;
                title: import("zod").ZodString;
                doi: import("zod").ZodOptional<import("zod").ZodString>;
                journal: import("zod").ZodOptional<import("zod").ZodString>;
                published: import("zod").ZodOptional<import("zod").ZodString>;
                date: import("zod").ZodOptional<import("zod").ZodString>;
                source: import("zod").ZodOptional<import("zod").ZodString>;
                authors: import("zod").ZodOptional<import("zod").ZodArray<import("zod").ZodString, "many">>;
                keywords: import("zod").ZodOptional<import("zod").ZodArray<import("zod").ZodString, "many">>;
                issn: import("zod").ZodOptional<import("zod").ZodString>;
                year: import("zod").ZodOptional<import("zod").ZodString>;
                volume: import("zod").ZodOptional<import("zod").ZodString>;
                issue: import("zod").ZodOptional<import("zod").ZodString>;
                pages: import("zod").ZodOptional<import("zod").ZodString>;
                abstract: import("zod").ZodOptional<import("zod").ZodString>;
                affiliations: import("zod").ZodOptional<import("zod").ZodString>;
                reference: import("zod").ZodOptional<import("zod").ZodString>;
                database: import("zod").ZodOptional<import("zod").ZodString>;
                cited: import("zod").ZodOptional<import("zod").ZodString>;
                downloads: import("zod").ZodOptional<import("zod").ZodString>;
            }, "strip", import("zod").ZodTypeAny, {
                id: string;
                title: string;
                source?: string | undefined;
                abstract?: string | undefined;
                database?: string | undefined;
                issue?: string | undefined;
                journal?: string | undefined;
                date?: string | undefined;
                cited?: string | undefined;
                downloads?: string | undefined;
                doi?: string | undefined;
                issn?: string | undefined;
                year?: string | undefined;
                volume?: string | undefined;
                pages?: string | undefined;
                published?: string | undefined;
                affiliations?: string | undefined;
                reference?: string | undefined;
                authors?: string[] | undefined;
                keywords?: string[] | undefined;
            }, {
                id: string;
                title: string;
                source?: string | undefined;
                abstract?: string | undefined;
                database?: string | undefined;
                issue?: string | undefined;
                journal?: string | undefined;
                date?: string | undefined;
                cited?: string | undefined;
                downloads?: string | undefined;
                doi?: string | undefined;
                issn?: string | undefined;
                year?: string | undefined;
                volume?: string | undefined;
                pages?: string | undefined;
                published?: string | undefined;
                affiliations?: string | undefined;
                reference?: string | undefined;
                authors?: string[] | undefined;
                keywords?: string[] | undefined;
            }>, "many">;
            savePath: import("zod").ZodOptional<import("zod").ZodString>;
            folderName: import("zod").ZodOptional<import("zod").ZodString>;
            school: import("zod").ZodOptional<import("zod").ZodString>;
            content: import("zod").ZodOptional<import("zod").ZodUnion<[import("zod").ZodString, import("zod").ZodArray<import("zod").ZodString, "many">]>>;
        }, "strip", import("zod").ZodTypeAny, {
            items: {
                id: string;
                title: string;
                source?: string | undefined;
                abstract?: string | undefined;
                database?: string | undefined;
                issue?: string | undefined;
                journal?: string | undefined;
                date?: string | undefined;
                cited?: string | undefined;
                downloads?: string | undefined;
                doi?: string | undefined;
                issn?: string | undefined;
                year?: string | undefined;
                volume?: string | undefined;
                pages?: string | undefined;
                published?: string | undefined;
                affiliations?: string | undefined;
                reference?: string | undefined;
                authors?: string[] | undefined;
                keywords?: string[] | undefined;
            }[];
            school?: string | undefined;
            content?: string | string[] | undefined;
            savePath?: string | undefined;
            folderName?: string | undefined;
        }, {
            items: {
                id: string;
                title: string;
                source?: string | undefined;
                abstract?: string | undefined;
                database?: string | undefined;
                issue?: string | undefined;
                journal?: string | undefined;
                date?: string | undefined;
                cited?: string | undefined;
                downloads?: string | undefined;
                doi?: string | undefined;
                issn?: string | undefined;
                year?: string | undefined;
                volume?: string | undefined;
                pages?: string | undefined;
                published?: string | undefined;
                affiliations?: string | undefined;
                reference?: string | undefined;
                authors?: string[] | undefined;
                keywords?: string[] | undefined;
            }[];
            school?: string | undefined;
            content?: string | string[] | undefined;
            savePath?: string | undefined;
            folderName?: string | undefined;
        }>;
        handle: (args: any, searchers: import("../../registry/searchers.js").Searchers, dependencies: import("../../registry/tools.js").ToolCallDependencies) => Promise<{
            content: {
                type: "text";
                text: string;
            }[];
        }>;
    };
};
//# sourceMappingURL=tools.d.ts.map