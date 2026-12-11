import { parseToolArgs } from "./schemas.js";
import { GENERIC_SEARCH } from "../capabilities/metadata-search/tools.js";
import { getGenericSearchToolPlatform } from "../registry/platformMetadata.js";
import { TOOL_DEFINITIONS } from "./tools.js";
export const TOOL_HANDLER_NAMES = [...TOOL_DEFINITIONS.keys()].sort();
export async function handleToolCall(toolNameRaw, rawArgs, searchers, dependencies = {}) {
    const toolName = toolNameRaw;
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
//# sourceMappingURL=handleToolCall.js.map