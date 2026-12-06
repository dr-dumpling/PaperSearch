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
//# sourceMappingURL=tools.d.ts.map