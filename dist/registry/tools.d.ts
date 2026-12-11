/** A tool as its capability declares it and core/ collects it: what it offers, the arguments it takes, what runs it. */
import type { ZodTypeAny } from "zod";
import type { SchoolBackend } from "../infrastructure/school/index.js";
import type { Searchers } from "./searchers.js";
/** A tool as the command line lists it: its name, description and JSON schema. */
export interface CliTool {
    name: string;
    description: string;
    inputSchema: Record<string, unknown>;
}
/** What a tool's handler gets besides its arguments and the searchers. */
export interface ToolCallDependencies {
    schoolBackend?: SchoolBackend;
}
export declare function jsonTextResponse(text: string): {
    content: {
        type: "text";
        text: string;
    }[];
};
export type ToolHandler = (args: any, searchers: Searchers, dependencies: ToolCallDependencies) => Promise<ReturnType<typeof jsonTextResponse>>;
/**
 * One tool: ``tool`` as listed, ``schema`` the arguments it takes (``argsOptional``: none given are read as {}), and
 * ``handle``, given the arguments ``schema`` returned.
 */
export interface ToolDefinition {
    tool: CliTool;
    schema: ZodTypeAny;
    argsOptional?: boolean;
    handle: ToolHandler;
}
//# sourceMappingURL=tools.d.ts.map