/** A tool's call: its arguments read (schemas.ts), then the handler its capability declares (tools.ts). */
import type { Searchers } from "../registry/searchers.js";
import type { ToolCallDependencies } from "../registry/tools.js";
export type { ToolCallDependencies };
export declare const TOOL_HANDLER_NAMES: string[];
export declare function handleToolCall(toolNameRaw: string, rawArgs: unknown, searchers: Searchers, dependencies?: ToolCallDependencies): Promise<{
    content: {
        type: "text";
        text: string;
    }[];
}>;
//# sourceMappingURL=handleToolCall.d.ts.map