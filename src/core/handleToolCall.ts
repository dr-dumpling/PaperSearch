/** A tool's call: its arguments read (schemas.ts), then the handler its capability declares (tools.ts). */
import type { Searchers } from "../registry/searchers.js";
import type { ToolCallDependencies } from "../registry/tools.js";
import type { ToolName } from "./schemas.js";
import { parseToolArgs } from "./schemas.js";
import { GENERIC_SEARCH } from "../capabilities/metadata-search/tools.js";
import { getGenericSearchToolPlatform } from "../registry/platformMetadata.js";
import { TOOL_DEFINITIONS } from "./tools.js";

export type { ToolCallDependencies };

export const TOOL_HANDLER_NAMES = [...TOOL_DEFINITIONS.keys()].sort();

export async function handleToolCall(
  toolNameRaw: string,
  rawArgs: unknown,
  searchers: Searchers,
  dependencies: ToolCallDependencies = {},
) {
  const toolName = toolNameRaw as ToolName;
  const args = parseToolArgs(toolName, rawArgs);
  const genericSearchPlatform = getGenericSearchToolPlatform(toolNameRaw);

  if (genericSearchPlatform) {
    return GENERIC_SEARCH.handle(genericSearchPlatform, args, searchers);
  }

  const definition = TOOL_DEFINITIONS.get(toolNameRaw);
  if (!definition) {
    throw new Error(`Unknown tool: ${toolNameRaw}`);
  }

  return definition.handle(args, searchers, dependencies);
}
