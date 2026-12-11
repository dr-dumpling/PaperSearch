import { getGenericSearchToolPlatform } from '../registry/platformMetadata.js';
import { GENERIC_SEARCH } from '../capabilities/metadata-search/tools.js';
import { TOOL_DEFINITIONS } from './tools.js';
/** The schema itself under optional, nullable, default and transform wrappers. */
function innerType(type) {
    let current = type;
    for (let depth = 0; depth < 10 && current?._def; depth += 1) {
        const def = current._def;
        if (def.typeName === "ZodOptional" || def.typeName === "ZodNullable" || def.typeName === "ZodDefault")
            current = def.innerType;
        else if (def.typeName === "ZodEffects")
            current = def.schema;
        else
            break;
    }
    return current;
}
/**
 * A number given for a field the tool takes as text becomes that text: the command line reads "2024" and
 * "33782057" as numbers (`--year 2024`, `--arg query=33782057`), and the tool refused them (2026-12-08; since May).
 */
export function numbersAsText(schema, args) {
    if (!args || typeof args !== "object" || Array.isArray(args))
        return args;
    const object = innerType(schema);
    if (object?._def?.typeName !== "ZodObject")
        return args;
    const shape = object.shape;
    const out = { ...args };
    for (const [key, value] of Object.entries(out)) {
        const field = shape[key];
        if (typeof value === "number" && field && innerType(field)._def?.typeName === "ZodString")
            out[key] = String(value);
    }
    return out;
}
function parseWith(schema, args) {
    return schema.parse(numbersAsText(schema, args));
}
export function parseToolArgs(toolName, args) {
    if (getGenericSearchToolPlatform(String(toolName))) {
        return parseWith(GENERIC_SEARCH.schema, args);
    }
    const definition = TOOL_DEFINITIONS.get(String(toolName));
    // A tool no capability declares is not run: its arguments were passed on unread before 0.9.2.
    if (!definition)
        throw new Error(`Unknown tool: ${toolName}`);
    return parseWith(definition.schema, definition.argsOptional ? args ?? {} : args);
}
//# sourceMappingURL=schemas.js.map