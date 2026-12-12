/** A tool's arguments read by the schema its capability declares (core/tools.ts collects them). */
import type { z } from 'zod';
export type ToolName = string | 'search_papers' | 'search_arxiv' | 'search_webofscience' | 'search_pubmed' | 'search_biorxiv' | 'search_medrxiv' | 'search_semantic_scholar' | 'search_semantic_snippets' | 'search_snippets' | 'get_paper_citations' | 'get_paper_references' | 'search_iacr' | 'download_paper' | 'search_google_scholar' | 'get_paper_by_doi' | 'search_scihub' | 'check_scihub_mirrors' | 'get_platform_status' | 'search_sciencedirect' | 'search_springer' | 'search_scopus' | 'search_crossref' | 'search_openalex' | 'search_unpaywall' | 'search_pmc' | 'search_europepmc' | 'search_core' | 'search_openaire' | 'download_with_fallback' | 'download_batch' | 'query_journal_metrics' | 'zotero_items' | 'zotero_item' | 'zotero_duplicates' | 'zotero_export' | 'zotero_save' | 'zotero_edit' | 'search_cnki' | 'download_cnki';
/**
 * A number given for a field the tool takes as text becomes that text: the command line reads "2024" and
 * "33782057" as numbers (`--year 2024`, `--arg query=33782057`), and the tool refused them (2026-12-08; since May).
 */
export declare function numbersAsText(schema: z.ZodTypeAny, args: unknown): unknown;
/**
 * Arguments a tool refused, said in words: which argument, what it was and what it takes. Zod's own error is a JSON
 * list of issues (`too_big`), which the command line printed as it was (2026-12-12: `--max-results 150`).
 */
export declare class ToolArgumentError extends Error {
    readonly code = "INVALID_ARGUMENTS";
    constructor(message: string);
}
export declare function parseToolArgs(toolName: ToolName, args: unknown): any;
//# sourceMappingURL=schemas.d.ts.map