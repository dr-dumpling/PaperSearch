export declare const ZOTERO_ITEMS_TOOL: {
    name: string;
    description: string;
    inputSchema: {
        type: string;
        properties: {
            collection: {
                type: string;
                description: string;
            };
            subcollections: {
                type: string;
                description: string;
            };
            query: {
                type: string;
                description: string;
            };
            fulltext: {
                type: string;
                description: string;
            };
            tag: {
                type: string;
                description: string;
            };
            dois: {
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
            pmids: {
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
            missingPdf: {
                type: string;
                description: string;
            };
            trash: {
                type: string;
                description: string;
            };
            savedSearch: {
                type: string;
                description: string;
            };
            collections: {
                type: string;
                description: string;
            };
            limit: {
                type: string;
                minimum: number;
                maximum: number;
                description: string;
            };
        };
    };
};
export declare const ZOTERO_ITEM_TOOL: {
    name: string;
    description: string;
    inputSchema: {
        type: string;
        properties: {
            item: {
                type: string;
                description: string;
            };
            fulltext: {
                type: string;
                description: string;
            };
            maxChars: {
                type: string;
                description: string;
            };
        };
        required: string[];
    };
};
export declare const ZOTERO_DUPLICATES_TOOL: {
    name: string;
    description: string;
    inputSchema: {
        type: string;
        properties: {
            collection: {
                type: string;
                description: string;
            };
        };
    };
};
export declare const ZOTERO_EXPORT_TOOL: {
    name: string;
    description: string;
    inputSchema: {
        type: string;
        properties: {
            items: {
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
            collection: {
                type: string;
                description: string;
            };
            format: {
                type: string;
                description: string;
            };
            style: {
                type: string;
                description: string;
            };
            output: {
                type: string;
                description: string;
            };
        };
    };
};
export declare const ZOTERO_SAVE_TOOL: {
    name: string;
    description: string;
    inputSchema: {
        type: string;
        properties: {
            folder: {
                type: string;
                description: string;
            };
            dois: {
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
            pmids: {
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
            papers: {
                type: string;
                description: string;
                items: {
                    type: string;
                    properties: {
                        doi: {
                            type: string;
                        };
                        pmid: {
                            type: string;
                        };
                        title: {
                            type: string;
                        };
                        year: {
                            type: string;
                        };
                        pdf: {
                            type: string;
                        };
                        supplements: {
                            type: string;
                            items: {
                                type: string;
                            };
                        };
                        cnki: {
                            type: string;
                            description: string;
                        };
                    };
                };
            };
            collection: {
                type: string;
                description: string;
            };
            tags: {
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
            supplements: {
                type: string;
                description: string;
            };
            existingPdf: {
                type: string;
                enum: string[];
                description: string;
            };
            metrics: {
                type: string;
                description: string;
            };
            dryRun: {
                type: string;
                description: string;
            };
        };
    };
};
export declare const ZOTERO_EDIT_TOOL: {
    name: string;
    description: string;
    inputSchema: {
        type: string;
        properties: {
            action: {
                type: string;
                enum: string[];
            };
            items: {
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
            item: {
                type: string;
                description: string;
            };
            fields: {
                type: string;
                description: string;
            };
            add: {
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
            remove: {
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
            text: {
                type: string;
                description: string;
            };
            collection: {
                type: string;
                description: string;
            };
            name: {
                type: string;
                description: string;
            };
            parent: {
                type: string;
                description: string;
            };
            dryRun: {
                type: string;
                description: string;
            };
        };
        required: string[];
    };
};
export declare const ZOTERO_TOOLS: ({
    name: string;
    description: string;
    inputSchema: {
        type: string;
        properties: {
            item: {
                type: string;
                description: string;
            };
            fulltext: {
                type: string;
                description: string;
            };
            maxChars: {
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
            collection: {
                type: string;
                description: string;
            };
        };
    };
})[];
/** The Zotero tools, each with its arguments (none given: {}, where all are optional) and handler (core/tools.ts collects them). */
export declare const ZOTERO_TOOL_DEFINITIONS: {
    zotero_items: {
        tool: {
            name: string;
            description: string;
            inputSchema: {
                type: string;
                properties: {
                    collection: {
                        type: string;
                        description: string;
                    };
                    subcollections: {
                        type: string;
                        description: string;
                    };
                    query: {
                        type: string;
                        description: string;
                    };
                    fulltext: {
                        type: string;
                        description: string;
                    };
                    tag: {
                        type: string;
                        description: string;
                    };
                    dois: {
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
                    pmids: {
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
                    missingPdf: {
                        type: string;
                        description: string;
                    };
                    trash: {
                        type: string;
                        description: string;
                    };
                    savedSearch: {
                        type: string;
                        description: string;
                    };
                    collections: {
                        type: string;
                        description: string;
                    };
                    limit: {
                        type: string;
                        minimum: number;
                        maximum: number;
                        description: string;
                    };
                };
            };
        };
        schema: import("zod").ZodObject<{
            collection: import("zod").ZodOptional<import("zod").ZodString>;
            subcollections: import("zod").ZodOptional<import("zod").ZodBoolean>;
            query: import("zod").ZodOptional<import("zod").ZodString>;
            fulltext: import("zod").ZodOptional<import("zod").ZodBoolean>;
            tag: import("zod").ZodOptional<import("zod").ZodString>;
            dois: import("zod").ZodOptional<import("zod").ZodEffects<import("zod").ZodArray<import("zod").ZodString, "many">, string[], unknown>>;
            pmids: import("zod").ZodOptional<import("zod").ZodEffects<import("zod").ZodArray<import("zod").ZodString, "many">, string[], unknown>>;
            missingPdf: import("zod").ZodOptional<import("zod").ZodBoolean>;
            trash: import("zod").ZodOptional<import("zod").ZodBoolean>;
            savedSearch: import("zod").ZodOptional<import("zod").ZodString>;
            collections: import("zod").ZodOptional<import("zod").ZodBoolean>;
            limit: import("zod").ZodOptional<import("zod").ZodNumber>;
        }, "strip", import("zod").ZodTypeAny, {
            query?: string | undefined;
            fulltext?: boolean | undefined;
            limit?: number | undefined;
            pmids?: string[] | undefined;
            tag?: string | undefined;
            dois?: string[] | undefined;
            collections?: boolean | undefined;
            collection?: string | undefined;
            trash?: boolean | undefined;
            subcollections?: boolean | undefined;
            missingPdf?: boolean | undefined;
            savedSearch?: string | undefined;
        }, {
            query?: string | undefined;
            fulltext?: boolean | undefined;
            limit?: number | undefined;
            pmids?: unknown;
            tag?: string | undefined;
            dois?: unknown;
            collections?: boolean | undefined;
            collection?: string | undefined;
            trash?: boolean | undefined;
            subcollections?: boolean | undefined;
            missingPdf?: boolean | undefined;
            savedSearch?: string | undefined;
        }>;
        argsOptional: true;
        handle: (args: any) => Promise<{
            isError?: boolean | undefined;
            content: {
                type: "text";
                text: string;
            }[];
        }>;
    };
    zotero_item: {
        tool: {
            name: string;
            description: string;
            inputSchema: {
                type: string;
                properties: {
                    item: {
                        type: string;
                        description: string;
                    };
                    fulltext: {
                        type: string;
                        description: string;
                    };
                    maxChars: {
                        type: string;
                        description: string;
                    };
                };
                required: string[];
            };
        };
        schema: import("zod").ZodObject<{
            item: import("zod").ZodString;
            fulltext: import("zod").ZodOptional<import("zod").ZodBoolean>;
            maxChars: import("zod").ZodOptional<import("zod").ZodNumber>;
        }, "strip", import("zod").ZodTypeAny, {
            item: string;
            fulltext?: boolean | undefined;
            maxChars?: number | undefined;
        }, {
            item: string;
            fulltext?: boolean | undefined;
            maxChars?: number | undefined;
        }>;
        handle: (args: any) => Promise<{
            isError?: boolean | undefined;
            content: {
                type: "text";
                text: string;
            }[];
        }>;
    };
    zotero_duplicates: {
        tool: {
            name: string;
            description: string;
            inputSchema: {
                type: string;
                properties: {
                    collection: {
                        type: string;
                        description: string;
                    };
                };
            };
        };
        schema: import("zod").ZodObject<{
            collection: import("zod").ZodOptional<import("zod").ZodString>;
        }, "strip", import("zod").ZodTypeAny, {
            collection?: string | undefined;
        }, {
            collection?: string | undefined;
        }>;
        argsOptional: true;
        handle: (args: any) => Promise<{
            isError?: boolean | undefined;
            content: {
                type: "text";
                text: string;
            }[];
        }>;
    };
    zotero_export: {
        tool: {
            name: string;
            description: string;
            inputSchema: {
                type: string;
                properties: {
                    items: {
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
                    collection: {
                        type: string;
                        description: string;
                    };
                    format: {
                        type: string;
                        description: string;
                    };
                    style: {
                        type: string;
                        description: string;
                    };
                    output: {
                        type: string;
                        description: string;
                    };
                };
            };
        };
        schema: import("zod").ZodObject<{
            items: import("zod").ZodOptional<import("zod").ZodEffects<import("zod").ZodArray<import("zod").ZodString, "many">, string[], unknown>>;
            collection: import("zod").ZodOptional<import("zod").ZodString>;
            format: import("zod").ZodDefault<import("zod").ZodString>;
            style: import("zod").ZodOptional<import("zod").ZodString>;
            output: import("zod").ZodOptional<import("zod").ZodString>;
        }, "strip", import("zod").ZodTypeAny, {
            format: string;
            output?: string | undefined;
            items?: string[] | undefined;
            collection?: string | undefined;
            style?: string | undefined;
        }, {
            output?: string | undefined;
            format?: string | undefined;
            items?: unknown;
            collection?: string | undefined;
            style?: string | undefined;
        }>;
        argsOptional: true;
        handle: (args: any) => Promise<{
            isError?: boolean | undefined;
            content: {
                type: "text";
                text: string;
            }[];
        }>;
    };
    zotero_save: {
        tool: {
            name: string;
            description: string;
            inputSchema: {
                type: string;
                properties: {
                    folder: {
                        type: string;
                        description: string;
                    };
                    dois: {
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
                    pmids: {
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
                    papers: {
                        type: string;
                        description: string;
                        items: {
                            type: string;
                            properties: {
                                doi: {
                                    type: string;
                                };
                                pmid: {
                                    type: string;
                                };
                                title: {
                                    type: string;
                                };
                                year: {
                                    type: string;
                                };
                                pdf: {
                                    type: string;
                                };
                                supplements: {
                                    type: string;
                                    items: {
                                        type: string;
                                    };
                                };
                                cnki: {
                                    type: string;
                                    description: string;
                                };
                            };
                        };
                    };
                    collection: {
                        type: string;
                        description: string;
                    };
                    tags: {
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
                    supplements: {
                        type: string;
                        description: string;
                    };
                    existingPdf: {
                        type: string;
                        enum: string[];
                        description: string;
                    };
                    metrics: {
                        type: string;
                        description: string;
                    };
                    dryRun: {
                        type: string;
                        description: string;
                    };
                };
            };
        };
        schema: import("zod").ZodObject<{
            folder: import("zod").ZodOptional<import("zod").ZodString>;
            dois: import("zod").ZodOptional<import("zod").ZodEffects<import("zod").ZodArray<import("zod").ZodString, "many">, string[], unknown>>;
            pmids: import("zod").ZodOptional<import("zod").ZodEffects<import("zod").ZodArray<import("zod").ZodString, "many">, string[], unknown>>;
            papers: import("zod").ZodOptional<import("zod").ZodArray<import("zod").ZodObject<{
                doi: import("zod").ZodOptional<import("zod").ZodString>;
                pmid: import("zod").ZodOptional<import("zod").ZodString>;
                title: import("zod").ZodOptional<import("zod").ZodString>;
                year: import("zod").ZodOptional<import("zod").ZodString>;
                pdf: import("zod").ZodOptional<import("zod").ZodString>;
                supplements: import("zod").ZodOptional<import("zod").ZodArray<import("zod").ZodUnion<[import("zod").ZodString, import("zod").ZodObject<{
                    file: import("zod").ZodString;
                    label: import("zod").ZodOptional<import("zod").ZodString>;
                }, "strip", import("zod").ZodTypeAny, {
                    file: string;
                    label?: string | undefined;
                }, {
                    file: string;
                    label?: string | undefined;
                }>]>, "many">>;
                cnki: import("zod").ZodOptional<import("zod").ZodObject<{
                    id: import("zod").ZodString;
                    title: import("zod").ZodString;
                }, "passthrough", import("zod").ZodTypeAny, import("zod").objectOutputType<{
                    id: import("zod").ZodString;
                    title: import("zod").ZodString;
                }, import("zod").ZodTypeAny, "passthrough">, import("zod").objectInputType<{
                    id: import("zod").ZodString;
                    title: import("zod").ZodString;
                }, import("zod").ZodTypeAny, "passthrough">>>;
            }, "strip", import("zod").ZodTypeAny, {
                doi?: string | undefined;
                year?: string | undefined;
                title?: string | undefined;
                supplements?: (string | {
                    file: string;
                    label?: string | undefined;
                })[] | undefined;
                pdf?: string | undefined;
                pmid?: string | undefined;
                cnki?: import("zod").objectOutputType<{
                    id: import("zod").ZodString;
                    title: import("zod").ZodString;
                }, import("zod").ZodTypeAny, "passthrough"> | undefined;
            }, {
                doi?: string | undefined;
                year?: string | undefined;
                title?: string | undefined;
                supplements?: (string | {
                    file: string;
                    label?: string | undefined;
                })[] | undefined;
                pdf?: string | undefined;
                pmid?: string | undefined;
                cnki?: import("zod").objectInputType<{
                    id: import("zod").ZodString;
                    title: import("zod").ZodString;
                }, import("zod").ZodTypeAny, "passthrough"> | undefined;
            }>, "many">>;
            collection: import("zod").ZodOptional<import("zod").ZodString>;
            tags: import("zod").ZodOptional<import("zod").ZodEffects<import("zod").ZodArray<import("zod").ZodString, "many">, string[], unknown>>;
            supplements: import("zod").ZodOptional<import("zod").ZodBoolean>;
            existingPdf: import("zod").ZodOptional<import("zod").ZodEnum<["skip", "add"]>>;
            metrics: import("zod").ZodOptional<import("zod").ZodBoolean>;
            dryRun: import("zod").ZodOptional<import("zod").ZodBoolean>;
        }, "strip", import("zod").ZodTypeAny, {
            supplements?: boolean | undefined;
            folder?: string | undefined;
            papers?: {
                doi?: string | undefined;
                year?: string | undefined;
                title?: string | undefined;
                supplements?: (string | {
                    file: string;
                    label?: string | undefined;
                })[] | undefined;
                pdf?: string | undefined;
                pmid?: string | undefined;
                cnki?: import("zod").objectOutputType<{
                    id: import("zod").ZodString;
                    title: import("zod").ZodString;
                }, import("zod").ZodTypeAny, "passthrough"> | undefined;
            }[] | undefined;
            pmids?: string[] | undefined;
            tags?: string[] | undefined;
            dois?: string[] | undefined;
            collection?: string | undefined;
            metrics?: boolean | undefined;
            dryRun?: boolean | undefined;
            existingPdf?: "skip" | "add" | undefined;
        }, {
            supplements?: boolean | undefined;
            folder?: string | undefined;
            papers?: {
                doi?: string | undefined;
                year?: string | undefined;
                title?: string | undefined;
                supplements?: (string | {
                    file: string;
                    label?: string | undefined;
                })[] | undefined;
                pdf?: string | undefined;
                pmid?: string | undefined;
                cnki?: import("zod").objectInputType<{
                    id: import("zod").ZodString;
                    title: import("zod").ZodString;
                }, import("zod").ZodTypeAny, "passthrough"> | undefined;
            }[] | undefined;
            pmids?: unknown;
            tags?: unknown;
            dois?: unknown;
            collection?: string | undefined;
            metrics?: boolean | undefined;
            dryRun?: boolean | undefined;
            existingPdf?: "skip" | "add" | undefined;
        }>;
        argsOptional: true;
        handle: (args: any) => Promise<{
            isError?: boolean | undefined;
            content: {
                type: "text";
                text: string;
            }[];
        }>;
    };
    zotero_edit: {
        tool: {
            name: string;
            description: string;
            inputSchema: {
                type: string;
                properties: {
                    action: {
                        type: string;
                        enum: string[];
                    };
                    items: {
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
                    item: {
                        type: string;
                        description: string;
                    };
                    fields: {
                        type: string;
                        description: string;
                    };
                    add: {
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
                    remove: {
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
                    text: {
                        type: string;
                        description: string;
                    };
                    collection: {
                        type: string;
                        description: string;
                    };
                    name: {
                        type: string;
                        description: string;
                    };
                    parent: {
                        type: string;
                        description: string;
                    };
                    dryRun: {
                        type: string;
                        description: string;
                    };
                };
                required: string[];
            };
        };
        schema: import("zod").ZodObject<{
            action: import("zod").ZodEnum<["update", "tag", "note", "collect", "uncollect", "trash", "restore", "metrics", "create_collection", "rename_collection", "move_collection"]>;
            items: import("zod").ZodOptional<import("zod").ZodEffects<import("zod").ZodArray<import("zod").ZodString, "many">, string[], unknown>>;
            item: import("zod").ZodOptional<import("zod").ZodString>;
            fields: import("zod").ZodOptional<import("zod").ZodRecord<import("zod").ZodString, import("zod").ZodEffects<import("zod").ZodUnion<[import("zod").ZodString, import("zod").ZodNumber]>, string, string | number>>>;
            add: import("zod").ZodOptional<import("zod").ZodEffects<import("zod").ZodArray<import("zod").ZodString, "many">, string[], unknown>>;
            remove: import("zod").ZodOptional<import("zod").ZodEffects<import("zod").ZodArray<import("zod").ZodString, "many">, string[], unknown>>;
            text: import("zod").ZodOptional<import("zod").ZodString>;
            collection: import("zod").ZodOptional<import("zod").ZodString>;
            name: import("zod").ZodOptional<import("zod").ZodString>;
            parent: import("zod").ZodOptional<import("zod").ZodString>;
            dryRun: import("zod").ZodOptional<import("zod").ZodBoolean>;
        }, "strip", import("zod").ZodTypeAny, {
            action: "tag" | "note" | "metrics" | "update" | "collect" | "uncollect" | "trash" | "restore" | "create_collection" | "rename_collection" | "move_collection";
            name?: string | undefined;
            text?: string | undefined;
            fields?: Record<string, string> | undefined;
            items?: string[] | undefined;
            item?: string | undefined;
            parent?: string | undefined;
            collection?: string | undefined;
            add?: string[] | undefined;
            dryRun?: boolean | undefined;
            remove?: string[] | undefined;
        }, {
            action: "tag" | "note" | "metrics" | "update" | "collect" | "uncollect" | "trash" | "restore" | "create_collection" | "rename_collection" | "move_collection";
            name?: string | undefined;
            text?: string | undefined;
            fields?: Record<string, string | number> | undefined;
            items?: unknown;
            item?: string | undefined;
            parent?: string | undefined;
            collection?: string | undefined;
            add?: unknown;
            dryRun?: boolean | undefined;
            remove?: unknown;
        }>;
        handle: (args: any) => Promise<{
            isError?: boolean | undefined;
            content: {
                type: "text";
                text: string;
            }[];
        }>;
    };
};
//# sourceMappingURL=tools.d.ts.map