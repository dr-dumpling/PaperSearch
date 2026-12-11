export declare const GET_PAPER_CITATIONS_TOOL: {
    name: string;
    description: string;
    inputSchema: {
        type: string;
        properties: {
            paperId: {
                type: string;
                description: string;
            };
            doi: {
                type: string;
                description: string;
            };
            arxivId: {
                type: string;
                description: string;
            };
        };
    };
};
export declare const GET_PAPER_REFERENCES_TOOL: {
    name: string;
    description: string;
    inputSchema: {
        type: string;
        properties: {
            paperId: {
                type: string;
                description: string;
            };
            doi: {
                type: string;
                description: string;
            };
            arxivId: {
                type: string;
                description: string;
            };
        };
    };
};
export declare const CITATION_EXPANSION_TOOLS: {
    name: string;
    description: string;
    inputSchema: {
        type: string;
        properties: {
            paperId: {
                type: string;
                description: string;
            };
            doi: {
                type: string;
                description: string;
            };
            arxivId: {
                type: string;
                description: string;
            };
        };
    };
}[];
/** The citation tools, each with its arguments and handler (core/tools.ts collects them). */
export declare const CITATION_EXPANSION_TOOL_DEFINITIONS: {
    get_paper_citations: {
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
                    doi: {
                        type: string;
                        description: string;
                    };
                    arxivId: {
                        type: string;
                        description: string;
                    };
                };
            };
        };
        schema: import("zod").ZodEffects<import("zod").ZodObject<{
            paperId: import("zod").ZodOptional<import("zod").ZodString>;
            doi: import("zod").ZodOptional<import("zod").ZodString>;
            arxivId: import("zod").ZodOptional<import("zod").ZodString>;
        }, "strip", import("zod").ZodTypeAny, {
            doi?: string | undefined;
            paperId?: string | undefined;
            arxivId?: string | undefined;
        }, {
            doi?: string | undefined;
            paperId?: string | undefined;
            arxivId?: string | undefined;
        }>, {
            doi?: string | undefined;
            paperId?: string | undefined;
            arxivId?: string | undefined;
        }, {
            doi?: string | undefined;
            paperId?: string | undefined;
            arxivId?: string | undefined;
        }>;
        handle: (args: any) => Promise<{
            content: {
                type: "text";
                text: string;
            }[];
        }>;
    };
    get_paper_references: {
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
                    doi: {
                        type: string;
                        description: string;
                    };
                    arxivId: {
                        type: string;
                        description: string;
                    };
                };
            };
        };
        schema: import("zod").ZodEffects<import("zod").ZodObject<{
            paperId: import("zod").ZodOptional<import("zod").ZodString>;
            doi: import("zod").ZodOptional<import("zod").ZodString>;
            arxivId: import("zod").ZodOptional<import("zod").ZodString>;
        }, "strip", import("zod").ZodTypeAny, {
            doi?: string | undefined;
            paperId?: string | undefined;
            arxivId?: string | undefined;
        }, {
            doi?: string | undefined;
            paperId?: string | undefined;
            arxivId?: string | undefined;
        }>, {
            doi?: string | undefined;
            paperId?: string | undefined;
            arxivId?: string | undefined;
        }, {
            doi?: string | undefined;
            paperId?: string | undefined;
            arxivId?: string | undefined;
        }>;
        handle: (args: any) => Promise<{
            content: {
                type: "text";
                text: string;
            }[];
        }>;
    };
};
//# sourceMappingURL=tools.d.ts.map