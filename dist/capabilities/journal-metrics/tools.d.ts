export declare const QUERY_JOURNAL_METRICS_TOOL: {
    name: string;
    description: string;
    inputSchema: {
        type: string;
        properties: {
            journal: {
                type: string;
                description: string;
            };
            journals: {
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
            file: {
                type: string;
                description: string;
            };
            includeRaw: {
                type: string;
                description: string;
            };
        };
    };
};
export declare const JOURNAL_METRICS_TOOLS: {
    name: string;
    description: string;
    inputSchema: {
        type: string;
        properties: {
            journal: {
                type: string;
                description: string;
            };
            journals: {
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
            file: {
                type: string;
                description: string;
            };
            includeRaw: {
                type: string;
                description: string;
            };
        };
    };
}[];
/** The journal-metrics tool with its arguments (none given: {}) and handler (core/tools.ts collects it). */
export declare const JOURNAL_METRICS_TOOL_DEFINITIONS: {
    query_journal_metrics: {
        tool: {
            name: string;
            description: string;
            inputSchema: {
                type: string;
                properties: {
                    journal: {
                        type: string;
                        description: string;
                    };
                    journals: {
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
                    file: {
                        type: string;
                        description: string;
                    };
                    includeRaw: {
                        type: string;
                        description: string;
                    };
                };
            };
        };
        schema: import("zod").ZodEffects<import("zod").ZodObject<{
            journal: import("zod").ZodOptional<import("zod").ZodString>;
            journals: import("zod").ZodOptional<import("zod").ZodUnion<[import("zod").ZodString, import("zod").ZodArray<import("zod").ZodString, "many">]>>;
            file: import("zod").ZodOptional<import("zod").ZodString>;
            includeRaw: import("zod").ZodDefault<import("zod").ZodOptional<import("zod").ZodBoolean>>;
        }, "strip", import("zod").ZodTypeAny, {
            includeRaw: boolean;
            journal?: string | undefined;
            file?: string | undefined;
            journals?: string | string[] | undefined;
        }, {
            journal?: string | undefined;
            file?: string | undefined;
            journals?: string | string[] | undefined;
            includeRaw?: boolean | undefined;
        }>, {
            includeRaw: boolean;
            journal?: string | undefined;
            file?: string | undefined;
            journals?: string | string[] | undefined;
        }, {
            journal?: string | undefined;
            file?: string | undefined;
            journals?: string | string[] | undefined;
            includeRaw?: boolean | undefined;
        }>;
        argsOptional: true;
        handle: (args: any) => Promise<{
            content: {
                type: "text";
                text: string;
            }[];
        }>;
    };
};
//# sourceMappingURL=tools.d.ts.map