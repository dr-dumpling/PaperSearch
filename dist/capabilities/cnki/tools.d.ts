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
                enum: ("journal" | "all" | "thesis" | "conference" | "newspaper")[];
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
//# sourceMappingURL=tools.d.ts.map