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
/**
 * Arguments a tool refused, said in words: which argument, what it was and what it takes. Zod's own error is a JSON
 * list of issues (`too_big`), which the command line printed as it was (2026-12-12: `--max-results 150`).
 */
export class ToolArgumentError extends Error {
    code = 'INVALID_ARGUMENTS';
    constructor(message) {
        super(message);
        this.name = 'ToolArgumentError';
    }
}
const ZOD_DEFAULT = /^(Number|String|Array) must (contain|be)|^Required$|^Invalid/;
function valueAt(args, path) {
    return path.reduce((value, key) => (value && typeof value === 'object' ? value[key] : undefined), args);
}
/** One refused argument in a sentence; the same for every tool, whatever its caps. */
function issueText(issue, args) {
    const field = issue.path.join('.');
    const given = valueAt(args, issue.path);
    const own = ZOD_DEFAULT.test(issue.message) ? '' : ` ${issue.message}`;
    if (issue.code === 'too_big') {
        const max = Number(issue.maximum);
        if (issue.path[issue.path.length - 1] === 'maxResults') {
            return `maxResults ${given} is over the limit: each source returns at most ${max} papers per search. `
                + `Narrow the search: a shorter date window (--from/--to) or a more specific query.${own}`;
        }
        if (issue.type === 'array')
            return `${field} has ${Array.isArray(given) ? given.length : 'too many'} items; at most ${max} in one call, so give them in batches.${own}`;
        if (issue.type === 'string')
            return `${field} is longer than ${max} characters.${own}`;
        return `${field} ${given} is over the limit of ${max}.${own}`;
    }
    if (issue.code === 'too_small') {
        const min = Number(issue.minimum);
        if (issue.type === 'array')
            return `${field} needs at least ${min} item${min === 1 ? '' : 's'}.${own}`;
        if (issue.type === 'string')
            return `${field} needs at least ${min} character${min === 1 ? '' : 's'}.${own}`;
        return `${field} ${given} is under the minimum of ${min}.${own}`;
    }
    if (issue.code === 'invalid_type') {
        return issue.received === 'undefined' ? `${field || 'arguments'} is required.` : `${field || 'arguments'} must be a ${issue.expected}, not a ${issue.received}.`;
    }
    if (issue.code === 'invalid_enum_value')
        return `${field} must be one of ${issue.options.join(', ')}, not ${String(given)}.`;
    return field ? `${field}: ${issue.message}` : issue.message;
}
/** The arguments a tool takes: its schema's fields, under refinements and transforms; undefined for no object. */
function argumentNames(schema) {
    const object = innerType(schema);
    return object?._def?.typeName === "ZodObject" ? Object.keys(object.shape) : undefined;
}
/**
 * An argument the tool does not take is refused by name, with the ones it takes: zod dropped it without a word
 * (2026-12-12: `from` given to search_pubmed was dropped and the search ran over every year).
 */
function rejectUnknownArguments(schema, args, toolName) {
    const names = argumentNames(schema);
    if (!names || !args || typeof args !== "object" || Array.isArray(args))
        return;
    const unknown = Object.entries(args).filter(([key, value]) => value !== undefined && !names.includes(key)).map(([key]) => key);
    if (!unknown.length)
        return;
    throw new ToolArgumentError(`Invalid arguments for ${toolName}: ${unknown.join(", ")} `
        + `${unknown.length === 1 ? "is not an argument" : "are not arguments"} of ${toolName}; it takes ${names.join(", ")}.`);
}
function parseWith(schema, args, toolName) {
    rejectUnknownArguments(schema, args, toolName);
    const parsed = schema.safeParse(numbersAsText(schema, args));
    if (parsed.success)
        return parsed.data;
    throw new ToolArgumentError(`Invalid arguments for ${toolName}: ${parsed.error.issues.map(issue => issueText(issue, args)).join(' ')}`);
}
export function parseToolArgs(toolName, args) {
    if (getGenericSearchToolPlatform(String(toolName))) {
        return parseWith(GENERIC_SEARCH.schema, args, String(toolName));
    }
    const definition = TOOL_DEFINITIONS.get(String(toolName));
    // A tool no capability declares is not run: its arguments were passed on unread before 0.9.2.
    if (!definition)
        throw new Error(`Unknown tool: ${toolName}`);
    return parseWith(definition.schema, definition.argsOptional ? args ?? {} : args, String(toolName));
}
//# sourceMappingURL=schemas.js.map