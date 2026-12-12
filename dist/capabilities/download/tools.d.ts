export declare const DOWNLOAD_PAPER_TOOL: {
    name: string;
    description: string;
    inputSchema: {
        type: string;
        properties: {
            paperId: {
                type: string;
                description: string;
            };
            platform: {
                type: string;
                enum: string[];
                description: string;
            };
            savePath: {
                type: string;
                description: string;
            };
            useEntitledAccess: {
                type: string;
                default: boolean;
                description: string;
            };
            content: {
                type: string;
                enum: string[];
                default: string;
                description: string;
            };
            markdown: {
                type: string;
                default: boolean;
                description: string;
            };
        };
        required: string[];
    };
};
export declare const DOWNLOAD_WITH_FALLBACK_TOOL: {
    name: string;
    description: string;
    inputSchema: {
        type: string;
        properties: {
            source: {
                type: string;
                description: string;
            };
            paperId: {
                type: string;
                description: string;
            };
            doi: {
                type: string;
                description: string;
            };
            title: {
                type: string;
                description: string;
            };
            savePath: {
                type: string;
                description: string;
            };
            useEntitledAccess: {
                type: string;
                default: boolean;
                description: string;
            };
            useSciHub: {
                type: string;
                description: string;
            };
            content: {
                type: string;
                default: string;
                description: string;
            };
            markdown: {
                type: string;
                default: boolean;
                description: string;
            };
            batch: {
                type: string;
                description: string;
                properties: {
                    id: {
                        type: string;
                        description: string;
                    };
                    index: {
                        type: string;
                        minimum: number;
                    };
                    total: {
                        type: string;
                        minimum: number;
                    };
                    done: {
                        type: string;
                        minimum: number;
                    };
                    succeeded: {
                        type: string;
                        minimum: number;
                    };
                    failed: {
                        type: string;
                        minimum: number;
                    };
                };
                required: string[];
            };
        };
        required: string[];
    };
};
export declare const DOWNLOAD_BATCH_TOOL: {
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
                        doi: {
                            type: string;
                        };
                        title: {
                            type: string;
                            description: string;
                        };
                        source: {
                            type: string;
                            description: string;
                        };
                        paperId: {
                            type: string;
                            description: string;
                        };
                        savePath: {
                            type: string;
                            description: string;
                        };
                    };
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
            useEntitledAccess: {
                type: string;
                default: boolean;
                description: string;
            };
            useSciHub: {
                type: string;
                description: string;
            };
            content: {
                type: string;
                default: string;
                description: string;
            };
            markdown: {
                type: string;
                default: boolean;
                description: string;
            };
            mode: {
                type: string;
                enum: string[];
                default: string;
                description: string;
            };
            resume: {
                type: string;
                description: string;
            };
        };
    };
};
export declare const PDF_DISCOVERY_TOOLS: ({
    name: string;
    description: string;
    inputSchema: {
        type: string;
        properties: {
            paperId: {
                type: string;
                description: string;
            };
            platform: {
                type: string;
                enum: string[];
                description: string;
            };
            savePath: {
                type: string;
                description: string;
            };
            useEntitledAccess: {
                type: string;
                default: boolean;
                description: string;
            };
            content: {
                type: string;
                enum: string[];
                default: string;
                description: string;
            };
            markdown: {
                type: string;
                default: boolean;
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
            source: {
                type: string;
                description: string;
            };
            paperId: {
                type: string;
                description: string;
            };
            doi: {
                type: string;
                description: string;
            };
            title: {
                type: string;
                description: string;
            };
            savePath: {
                type: string;
                description: string;
            };
            useEntitledAccess: {
                type: string;
                default: boolean;
                description: string;
            };
            useSciHub: {
                type: string;
                description: string;
            };
            content: {
                type: string;
                default: string;
                description: string;
            };
            markdown: {
                type: string;
                default: boolean;
                description: string;
            };
            batch: {
                type: string;
                description: string;
                properties: {
                    id: {
                        type: string;
                        description: string;
                    };
                    index: {
                        type: string;
                        minimum: number;
                    };
                    total: {
                        type: string;
                        minimum: number;
                    };
                    done: {
                        type: string;
                        minimum: number;
                    };
                    succeeded: {
                        type: string;
                        minimum: number;
                    };
                    failed: {
                        type: string;
                        minimum: number;
                    };
                };
                required: string[];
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
            items: {
                type: string;
                description: string;
                items: {
                    type: string;
                    properties: {
                        doi: {
                            type: string;
                        };
                        title: {
                            type: string;
                            description: string;
                        };
                        source: {
                            type: string;
                            description: string;
                        };
                        paperId: {
                            type: string;
                            description: string;
                        };
                        savePath: {
                            type: string;
                            description: string;
                        };
                    };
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
            useEntitledAccess: {
                type: string;
                default: boolean;
                description: string;
            };
            useSciHub: {
                type: string;
                description: string;
            };
            content: {
                type: string;
                default: string;
                description: string;
            };
            markdown: {
                type: string;
                default: boolean;
                description: string;
            };
            mode: {
                type: string;
                enum: string[];
                default: string;
                description: string;
            };
            resume: {
                type: string;
                description: string;
            };
        };
    };
})[];
type DownloadTool = {
    name: string;
    description: string;
    inputSchema: {
        properties: Record<string, object>;
    };
};
/** The download tools as this edition offers them: with PaperSearch Pro's features, the Markdown too. */
export declare function downloadTools(pro?: boolean): DownloadTool[];
/**
 * The download tools, each with its arguments and handler (core/tools.ts collects them; the edition's own descriptions,
 * downloadTools, replace these in its list).
 */
export declare const DOWNLOAD_TOOL_DEFINITIONS: {
    download_paper: {
        tool: {
            name: string;
            description: string;
            inputSchema: {
                type: string;
                properties: {
                    paperId: {
                        type: string;
                        description: string;
                    };
                    platform: {
                        type: string;
                        enum: string[];
                        description: string;
                    };
                    savePath: {
                        type: string;
                        description: string;
                    };
                    useEntitledAccess: {
                        type: string;
                        default: boolean;
                        description: string;
                    };
                    content: {
                        type: string;
                        enum: string[];
                        default: string;
                        description: string;
                    };
                    markdown: {
                        type: string;
                        default: boolean;
                        description: string;
                    };
                };
                required: string[];
            };
        };
        schema: import("zod").ZodEffects<import("zod").ZodObject<{
            paperId: import("zod").ZodString;
            platform: import("zod").ZodEffects<import("zod").ZodString, string, string>;
            savePath: import("zod").ZodOptional<import("zod").ZodString>;
            useEntitledAccess: import("zod").ZodDefault<import("zod").ZodOptional<import("zod").ZodBoolean>>;
            content: import("zod").ZodOptional<import("zod").ZodUnion<[import("zod").ZodString, import("zod").ZodArray<import("zod").ZodString, "many">]>>;
            markdown: import("zod").ZodDefault<import("zod").ZodOptional<import("zod").ZodBoolean>>;
        }, "strip", import("zod").ZodTypeAny, {
            platform: string;
            markdown: boolean;
            paperId: string;
            useEntitledAccess: boolean;
            content?: string | string[] | undefined;
            savePath?: string | undefined;
        }, {
            platform: string;
            paperId: string;
            markdown?: boolean | undefined;
            content?: string | string[] | undefined;
            savePath?: string | undefined;
            useEntitledAccess?: boolean | undefined;
        }>, Omit<{
            platform: string;
            markdown: boolean;
            paperId: string;
            useEntitledAccess: boolean;
            content?: string | string[] | undefined;
            savePath?: string | undefined;
        }, "markdown" | "content"> & {
            content: import("./types.js").DownloadContent;
            fulltext: boolean;
        }, {
            platform: string;
            paperId: string;
            markdown?: boolean | undefined;
            content?: string | string[] | undefined;
            savePath?: string | undefined;
            useEntitledAccess?: boolean | undefined;
        }>;
        handle: (args: any, searchers: import("../../registry/searchers.js").Searchers, dependencies: import("../../registry/tools.js").ToolCallDependencies) => Promise<{
            content: {
                type: "text";
                text: string;
            }[];
        }>;
    };
    download_with_fallback: {
        tool: {
            name: string;
            description: string;
            inputSchema: {
                type: string;
                properties: {
                    source: {
                        type: string;
                        description: string;
                    };
                    paperId: {
                        type: string;
                        description: string;
                    };
                    doi: {
                        type: string;
                        description: string;
                    };
                    title: {
                        type: string;
                        description: string;
                    };
                    savePath: {
                        type: string;
                        description: string;
                    };
                    useEntitledAccess: {
                        type: string;
                        default: boolean;
                        description: string;
                    };
                    useSciHub: {
                        type: string;
                        description: string;
                    };
                    content: {
                        type: string;
                        default: string;
                        description: string;
                    };
                    markdown: {
                        type: string;
                        default: boolean;
                        description: string;
                    };
                    batch: {
                        type: string;
                        description: string;
                        properties: {
                            id: {
                                type: string;
                                description: string;
                            };
                            index: {
                                type: string;
                                minimum: number;
                            };
                            total: {
                                type: string;
                                minimum: number;
                            };
                            done: {
                                type: string;
                                minimum: number;
                            };
                            succeeded: {
                                type: string;
                                minimum: number;
                            };
                            failed: {
                                type: string;
                                minimum: number;
                            };
                        };
                        required: string[];
                    };
                };
                required: string[];
            };
        };
        schema: import("zod").ZodEffects<import("zod").ZodObject<{
            source: import("zod").ZodString;
            paperId: import("zod").ZodString;
            doi: import("zod").ZodDefault<import("zod").ZodOptional<import("zod").ZodString>>;
            title: import("zod").ZodDefault<import("zod").ZodOptional<import("zod").ZodString>>;
            savePath: import("zod").ZodOptional<import("zod").ZodString>;
            useEntitledAccess: import("zod").ZodDefault<import("zod").ZodOptional<import("zod").ZodBoolean>>;
            useSciHub: import("zod").ZodDefault<import("zod").ZodOptional<import("zod").ZodBoolean>>;
            content: import("zod").ZodOptional<import("zod").ZodUnion<[import("zod").ZodString, import("zod").ZodArray<import("zod").ZodString, "many">]>>;
            markdown: import("zod").ZodDefault<import("zod").ZodOptional<import("zod").ZodBoolean>>;
            batch: import("zod").ZodOptional<import("zod").ZodEffects<import("zod").ZodEffects<import("zod").ZodObject<{
                id: import("zod").ZodString;
                index: import("zod").ZodNumber;
                total: import("zod").ZodNumber;
                done: import("zod").ZodOptional<import("zod").ZodNumber>;
                succeeded: import("zod").ZodOptional<import("zod").ZodNumber>;
                failed: import("zod").ZodOptional<import("zod").ZodNumber>;
            }, "strip", import("zod").ZodTypeAny, {
                id: string;
                total: number;
                index: number;
                failed?: number | undefined;
                done?: number | undefined;
                succeeded?: number | undefined;
            }, {
                id: string;
                total: number;
                index: number;
                failed?: number | undefined;
                done?: number | undefined;
                succeeded?: number | undefined;
            }>, {
                id: string;
                total: number;
                index: number;
                failed?: number | undefined;
                done?: number | undefined;
                succeeded?: number | undefined;
            }, {
                id: string;
                total: number;
                index: number;
                failed?: number | undefined;
                done?: number | undefined;
                succeeded?: number | undefined;
            }>, {
                done: number;
                succeeded: number;
                failed: number;
                id: string;
                total: number;
                index: number;
            }, {
                id: string;
                total: number;
                index: number;
                failed?: number | undefined;
                done?: number | undefined;
                succeeded?: number | undefined;
            }>>;
        }, "strip", import("zod").ZodTypeAny, {
            source: string;
            doi: string;
            title: string;
            markdown: boolean;
            paperId: string;
            useEntitledAccess: boolean;
            useSciHub: boolean;
            content?: string | string[] | undefined;
            savePath?: string | undefined;
            batch?: {
                done: number;
                succeeded: number;
                failed: number;
                id: string;
                total: number;
                index: number;
            } | undefined;
        }, {
            source: string;
            paperId: string;
            doi?: string | undefined;
            title?: string | undefined;
            markdown?: boolean | undefined;
            content?: string | string[] | undefined;
            savePath?: string | undefined;
            batch?: {
                id: string;
                total: number;
                index: number;
                failed?: number | undefined;
                done?: number | undefined;
                succeeded?: number | undefined;
            } | undefined;
            useEntitledAccess?: boolean | undefined;
            useSciHub?: boolean | undefined;
        }>, Omit<{
            source: string;
            doi: string;
            title: string;
            markdown: boolean;
            paperId: string;
            useEntitledAccess: boolean;
            useSciHub: boolean;
            content?: string | string[] | undefined;
            savePath?: string | undefined;
            batch?: {
                done: number;
                succeeded: number;
                failed: number;
                id: string;
                total: number;
                index: number;
            } | undefined;
        }, "markdown" | "content"> & {
            content: import("./types.js").DownloadContent;
            fulltext: boolean;
        }, {
            source: string;
            paperId: string;
            doi?: string | undefined;
            title?: string | undefined;
            markdown?: boolean | undefined;
            content?: string | string[] | undefined;
            savePath?: string | undefined;
            batch?: {
                id: string;
                total: number;
                index: number;
                failed?: number | undefined;
                done?: number | undefined;
                succeeded?: number | undefined;
            } | undefined;
            useEntitledAccess?: boolean | undefined;
            useSciHub?: boolean | undefined;
        }>;
        handle: (args: any, searchers: import("../../registry/searchers.js").Searchers, dependencies: import("../../registry/tools.js").ToolCallDependencies) => Promise<{
            content: {
                type: "text";
                text: string;
            }[];
        }>;
    };
    download_batch: {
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
                                doi: {
                                    type: string;
                                };
                                title: {
                                    type: string;
                                    description: string;
                                };
                                source: {
                                    type: string;
                                    description: string;
                                };
                                paperId: {
                                    type: string;
                                    description: string;
                                };
                                savePath: {
                                    type: string;
                                    description: string;
                                };
                            };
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
                    useEntitledAccess: {
                        type: string;
                        default: boolean;
                        description: string;
                    };
                    useSciHub: {
                        type: string;
                        description: string;
                    };
                    content: {
                        type: string;
                        default: string;
                        description: string;
                    };
                    markdown: {
                        type: string;
                        default: boolean;
                        description: string;
                    };
                    mode: {
                        type: string;
                        enum: string[];
                        default: string;
                        description: string;
                    };
                    resume: {
                        type: string;
                        description: string;
                    };
                };
            };
        };
        schema: import("zod").ZodEffects<import("zod").ZodEffects<import("zod").ZodObject<{
            items: import("zod").ZodDefault<import("zod").ZodOptional<import("zod").ZodArray<import("zod").ZodEffects<import("zod").ZodObject<{
                source: import("zod").ZodOptional<import("zod").ZodString>;
                paperId: import("zod").ZodOptional<import("zod").ZodString>;
                doi: import("zod").ZodOptional<import("zod").ZodString>;
                title: import("zod").ZodOptional<import("zod").ZodString>;
                savePath: import("zod").ZodOptional<import("zod").ZodString>;
                article_type: import("zod").ZodCatch<import("zod").ZodOptional<import("zod").ZodEnum<["research", "case_report", "review", "guideline", "letter", "editorial", "news", "correction", "retracted", "other", "unknown"]>>>;
            }, "strip", import("zod").ZodTypeAny, {
                source?: string | undefined;
                doi?: string | undefined;
                title?: string | undefined;
                paperId?: string | undefined;
                article_type?: "other" | "unknown" | "research" | "case_report" | "review" | "guideline" | "letter" | "editorial" | "news" | "correction" | "retracted" | undefined;
                savePath?: string | undefined;
            }, {
                source?: string | undefined;
                doi?: string | undefined;
                title?: string | undefined;
                paperId?: string | undefined;
                article_type?: unknown;
                savePath?: string | undefined;
            }>, {
                source?: string | undefined;
                doi?: string | undefined;
                title?: string | undefined;
                paperId?: string | undefined;
                article_type?: "other" | "unknown" | "research" | "case_report" | "review" | "guideline" | "letter" | "editorial" | "news" | "correction" | "retracted" | undefined;
                savePath?: string | undefined;
            }, {
                source?: string | undefined;
                doi?: string | undefined;
                title?: string | undefined;
                paperId?: string | undefined;
                article_type?: unknown;
                savePath?: string | undefined;
            }>, "many">>>;
            resume: import("zod").ZodOptional<import("zod").ZodString>;
            markdownAgain: import("zod").ZodOptional<import("zod").ZodEnum<["possibly_short"]>>;
            savePath: import("zod").ZodOptional<import("zod").ZodString>;
            folderName: import("zod").ZodOptional<import("zod").ZodString>;
            school: import("zod").ZodOptional<import("zod").ZodString>;
            useEntitledAccess: import("zod").ZodDefault<import("zod").ZodOptional<import("zod").ZodBoolean>>;
            useSciHub: import("zod").ZodDefault<import("zod").ZodOptional<import("zod").ZodBoolean>>;
            content: import("zod").ZodOptional<import("zod").ZodUnion<[import("zod").ZodString, import("zod").ZodArray<import("zod").ZodString, "many">]>>;
            markdown: import("zod").ZodDefault<import("zod").ZodOptional<import("zod").ZodBoolean>>;
            mode: import("zod").ZodOptional<import("zod").ZodEnum<["two_phase", "per_item", "entitled_only"]>>;
        }, "strip", import("zod").ZodTypeAny, {
            markdown: boolean;
            items: {
                source?: string | undefined;
                doi?: string | undefined;
                title?: string | undefined;
                paperId?: string | undefined;
                article_type?: "other" | "unknown" | "research" | "case_report" | "review" | "guideline" | "letter" | "editorial" | "news" | "correction" | "retracted" | undefined;
                savePath?: string | undefined;
            }[];
            useEntitledAccess: boolean;
            useSciHub: boolean;
            mode?: "two_phase" | "per_item" | "entitled_only" | undefined;
            resume?: string | undefined;
            school?: string | undefined;
            content?: string | string[] | undefined;
            savePath?: string | undefined;
            folderName?: string | undefined;
            markdownAgain?: "possibly_short" | undefined;
        }, {
            mode?: "two_phase" | "per_item" | "entitled_only" | undefined;
            resume?: string | undefined;
            school?: string | undefined;
            markdown?: boolean | undefined;
            content?: string | string[] | undefined;
            items?: {
                source?: string | undefined;
                doi?: string | undefined;
                title?: string | undefined;
                paperId?: string | undefined;
                article_type?: unknown;
                savePath?: string | undefined;
            }[] | undefined;
            savePath?: string | undefined;
            useEntitledAccess?: boolean | undefined;
            useSciHub?: boolean | undefined;
            folderName?: string | undefined;
            markdownAgain?: "possibly_short" | undefined;
        }>, {
            markdown: boolean;
            items: {
                source?: string | undefined;
                doi?: string | undefined;
                title?: string | undefined;
                paperId?: string | undefined;
                article_type?: "other" | "unknown" | "research" | "case_report" | "review" | "guideline" | "letter" | "editorial" | "news" | "correction" | "retracted" | undefined;
                savePath?: string | undefined;
            }[];
            useEntitledAccess: boolean;
            useSciHub: boolean;
            mode?: "two_phase" | "per_item" | "entitled_only" | undefined;
            resume?: string | undefined;
            school?: string | undefined;
            content?: string | string[] | undefined;
            savePath?: string | undefined;
            folderName?: string | undefined;
            markdownAgain?: "possibly_short" | undefined;
        }, {
            mode?: "two_phase" | "per_item" | "entitled_only" | undefined;
            resume?: string | undefined;
            school?: string | undefined;
            markdown?: boolean | undefined;
            content?: string | string[] | undefined;
            items?: {
                source?: string | undefined;
                doi?: string | undefined;
                title?: string | undefined;
                paperId?: string | undefined;
                article_type?: unknown;
                savePath?: string | undefined;
            }[] | undefined;
            savePath?: string | undefined;
            useEntitledAccess?: boolean | undefined;
            useSciHub?: boolean | undefined;
            folderName?: string | undefined;
            markdownAgain?: "possibly_short" | undefined;
        }>, Omit<{
            markdown: boolean;
            items: {
                source?: string | undefined;
                doi?: string | undefined;
                title?: string | undefined;
                paperId?: string | undefined;
                article_type?: "other" | "unknown" | "research" | "case_report" | "review" | "guideline" | "letter" | "editorial" | "news" | "correction" | "retracted" | undefined;
                savePath?: string | undefined;
            }[];
            useEntitledAccess: boolean;
            useSciHub: boolean;
            mode?: "two_phase" | "per_item" | "entitled_only" | undefined;
            resume?: string | undefined;
            school?: string | undefined;
            content?: string | string[] | undefined;
            savePath?: string | undefined;
            folderName?: string | undefined;
            markdownAgain?: "possibly_short" | undefined;
        }, "markdown" | "content"> & {
            content: import("./types.js").DownloadContent;
            fulltext: boolean;
        }, {
            mode?: "two_phase" | "per_item" | "entitled_only" | undefined;
            resume?: string | undefined;
            school?: string | undefined;
            markdown?: boolean | undefined;
            content?: string | string[] | undefined;
            items?: {
                source?: string | undefined;
                doi?: string | undefined;
                title?: string | undefined;
                paperId?: string | undefined;
                article_type?: unknown;
                savePath?: string | undefined;
            }[] | undefined;
            savePath?: string | undefined;
            useEntitledAccess?: boolean | undefined;
            useSciHub?: boolean | undefined;
            folderName?: string | undefined;
            markdownAgain?: "possibly_short" | undefined;
        }>;
        handle: (args: any, searchers: import("../../registry/searchers.js").Searchers, dependencies: import("../../registry/tools.js").ToolCallDependencies) => Promise<{
            content: {
                type: "text";
                text: string;
            }[];
        }>;
    };
};
export {};
//# sourceMappingURL=tools.d.ts.map