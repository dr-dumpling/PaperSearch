/** A tool's arguments read by the schema its capability declares (core/tools.ts collects them). */
import type { z } from 'zod';
import { getGenericSearchToolPlatform } from '../registry/platformMetadata.js';
import { GENERIC_SEARCH } from '../capabilities/metadata-search/tools.js';
import { TOOL_DEFINITIONS } from './tools.js';

export type ToolName =
  | string
  | 'search_papers'
  | 'search_arxiv'
  | 'search_webofscience'
  | 'search_pubmed'
  | 'search_biorxiv'
  | 'search_medrxiv'
  | 'search_semantic_scholar'
  | 'search_semantic_snippets'
  | 'search_snippets'
  | 'get_paper_citations'
  | 'get_paper_references'
  | 'search_iacr'
  | 'download_paper'
  | 'search_google_scholar'
  | 'get_paper_by_doi'
  | 'search_scihub'
  | 'check_scihub_mirrors'
  | 'get_platform_status'
  | 'search_sciencedirect'
  | 'search_springer'
  | 'search_scopus'
  | 'search_crossref'
  | 'search_openalex'
  | 'search_unpaywall'
  | 'search_pmc'
  | 'search_europepmc'
  | 'search_core'
  | 'search_openaire'
  | 'download_with_fallback'
  | 'download_batch'
  | 'query_journal_metrics'
  | 'zotero_items'
  | 'zotero_item'
  | 'zotero_duplicates'
  | 'zotero_export'
  | 'zotero_save'
  | 'zotero_edit'
  | 'search_cnki'
  | 'download_cnki';

/** The schema itself under optional, nullable, default and transform wrappers. */
function innerType(type: z.ZodTypeAny): z.ZodTypeAny {
  let current: any = type;
  for (let depth = 0; depth < 10 && current?._def; depth += 1) {
    const def = current._def;
    if (def.typeName === "ZodOptional" || def.typeName === "ZodNullable" || def.typeName === "ZodDefault") current = def.innerType;
    else if (def.typeName === "ZodEffects") current = def.schema;
    else break;
  }
  return current;
}

/**
 * A number given for a field the tool takes as text becomes that text: the command line reads "2024" and
 * "33782057" as numbers (`--year 2024`, `--arg query=33782057`), and the tool refused them (2026-12-08; since May).
 */
export function numbersAsText(schema: z.ZodTypeAny, args: unknown): unknown {
  if (!args || typeof args !== "object" || Array.isArray(args)) return args;
  const object: any = innerType(schema);
  if (object?._def?.typeName !== "ZodObject") return args;
  const shape = object.shape as Record<string, z.ZodTypeAny>;
  const out: Record<string, unknown> = { ...(args as Record<string, unknown>) };
  for (const [key, value] of Object.entries(out)) {
    const field = shape[key];
    if (typeof value === "number" && field && (innerType(field) as any)._def?.typeName === "ZodString") out[key] = String(value);
  }
  return out;
}

function parseWith(schema: z.ZodTypeAny, args: unknown): any {
  return schema.parse(numbersAsText(schema, args));
}

export function parseToolArgs(toolName: ToolName, args: unknown): any {
  if (getGenericSearchToolPlatform(String(toolName))) {
    return parseWith(GENERIC_SEARCH.schema, args);
  }

  const definition = TOOL_DEFINITIONS.get(String(toolName));
  // A tool no capability declares is not run: its arguments were passed on unread before 0.9.2.
  if (!definition) throw new Error(`Unknown tool: ${toolName}`);
  return parseWith(definition.schema, definition.argsOptional ? args ?? {} : args);
}
