import { type PaperToSave } from "./save.js";
import { type EditOptions } from "./edit.js";
import type { CnkiRecord } from "../../infrastructure/school/index.js";
export declare function handleZoteroItems(args: {
    collection?: string;
    subcollections?: boolean;
    query?: string;
    fulltext?: boolean;
    tag?: string;
    dois?: string[];
    pmids?: string[];
    missingPdf?: boolean;
    trash?: boolean;
    savedSearch?: string;
    collections?: boolean;
    limit?: number;
}): Promise<{
    isError?: boolean | undefined;
    content: {
        type: "text";
        text: string;
    }[];
}>;
export declare function handleZoteroItem(args: {
    item: string;
    fulltext?: boolean;
    maxChars?: number;
}): Promise<{
    isError?: boolean | undefined;
    content: {
        type: "text";
        text: string;
    }[];
}>;
export declare function handleZoteroDuplicates(args: {
    collection?: string;
}): Promise<{
    isError?: boolean | undefined;
    content: {
        type: "text";
        text: string;
    }[];
}>;
export declare function handleZoteroExport(args: {
    items?: string[];
    collection?: string;
    format: string;
    style?: string;
    output?: string;
}): Promise<{
    isError?: boolean | undefined;
    content: {
        type: "text";
        text: string;
    }[];
}>;
export declare function handleZoteroSave(args: {
    folder?: string;
    dois?: string[];
    pmids?: string[];
    papers?: Array<Omit<PaperToSave, "supplements" | "record"> & {
        supplements?: Array<string | {
            file: string;
            label?: string;
        }>;
        cnki?: CnkiRecord & {
            published?: string;
        };
    }>;
    collection?: string;
    tags?: string[];
    supplements?: boolean;
    existingPdf?: "skip" | "add";
    metrics?: boolean;
    dryRun?: boolean;
}): Promise<{
    isError?: boolean | undefined;
    content: {
        type: "text";
        text: string;
    }[];
}>;
export declare function handleZoteroEdit(args: EditOptions): Promise<{
    isError?: boolean | undefined;
    content: {
        type: "text";
        text: string;
    }[];
}>;
//# sourceMappingURL=handler.d.ts.map