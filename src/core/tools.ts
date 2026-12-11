/** The tools the command line offers, in the order it lists them: each capability declares its own (its tools.ts). */
import { proFeatures } from '../config/edition.js';
import type { CliTool, ToolDefinition } from '../registry/tools.js';
import { BODY_SNIPPET_SEARCH_TOOL_DEFINITIONS as snippets } from '../capabilities/body-snippet-search/tools.js';
import { CITATION_EXPANSION_TOOL_DEFINITIONS as citations } from '../capabilities/citation-expansion/tools.js';
import { CNKI_TOOL_DEFINITIONS as cnki } from '../capabilities/cnki/tools.js';
import { DOWNLOAD_TOOL_DEFINITIONS as download, downloadTools } from '../capabilities/download/tools.js';
import { JOURNAL_METRICS_TOOL_DEFINITIONS as journals } from '../capabilities/journal-metrics/tools.js';
import { GENERIC_SEARCH_TOOLS, METADATA_SEARCH_TOOL_DEFINITIONS as search } from '../capabilities/metadata-search/tools.js';
import { ZOTERO_TOOL_DEFINITIONS as zotero } from '../capabilities/zotero/tools.js';

/** The tools listed before the generic search tools (search_dblp …), in their order. */
const LISTED_BEFORE_GENERIC: ToolDefinition[] = [
  search.search_papers,
  search.search_arxiv,
  search.search_webofscience,
  search.search_pubmed,
  search.search_biorxiv,
  search.search_medrxiv,
  search.search_semantic_scholar,
  snippets.search_semantic_snippets,
  snippets.search_snippets,
  citations.get_paper_citations,
  citations.get_paper_references,
  search.search_iacr,
  download.download_paper,
  search.search_google_scholar,
  search.get_paper_by_doi,
  search.search_scihub,
  search.check_scihub_mirrors,
  search.get_platform_status,
  journals.query_journal_metrics,
  search.search_sciencedirect,
  search.search_springer,
  search.search_scopus,
  search.search_crossref,
  search.search_openalex,
  search.search_unpaywall,
  search.search_pmc,
  search.search_europepmc,
  search.search_core,
  search.search_openaire,
  download.download_with_fallback,
  download.download_batch,
];

/** The tools listed after the generic search tools. */
const LISTED_AFTER_GENERIC: ToolDefinition[] = [
  zotero.zotero_items,
  zotero.zotero_item,
  zotero.zotero_duplicates,
  zotero.zotero_export,
  zotero.zotero_save,
  zotero.zotero_edit,
  cnki.search_cnki,
  cnki.download_cnki,
];

/** Each tool with its own arguments and handler, by name; the generic search tools go by their platform (GENERIC_SEARCH). */
export const TOOL_DEFINITIONS: ReadonlyMap<string, ToolDefinition> = new Map(
  [...LISTED_BEFORE_GENERIC, ...LISTED_AFTER_GENERIC].map((definition) => [definition.tool.name, definition]),
);

const ALL_TOOLS: CliTool[] = [
  ...LISTED_BEFORE_GENERIC.map((definition) => definition.tool),
  ...GENERIC_SEARCH_TOOLS,
  ...LISTED_AFTER_GENERIC.map((definition) => definition.tool),
];

/** The tools as this edition offers them: without PaperSearch Pro's features (config/edition.ts), no Markdown. */
export function toolList(pro: boolean = proFeatures()): CliTool[] {
  const download = new Map<string, CliTool>(downloadTools(pro).map((tool) => [tool.name, tool]));
  return ALL_TOOLS.map((tool) => download.get(tool.name) ?? tool);
}
