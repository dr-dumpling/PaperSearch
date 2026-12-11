import type { CliTool, ToolDefinition } from '../registry/tools.js';
/** Each tool with its own arguments and handler, by name; the generic search tools go by their platform (GENERIC_SEARCH). */
export declare const TOOL_DEFINITIONS: ReadonlyMap<string, ToolDefinition>;
/** The tools as this edition offers them: without PaperSearch Pro's features (config/edition.ts), no Markdown. */
export declare function toolList(pro?: boolean): CliTool[];
//# sourceMappingURL=tools.d.ts.map