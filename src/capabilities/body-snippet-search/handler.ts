import type { Searchers } from '../../registry/searchers.js';
import { searchBodySnippets, searchSnippets, SNIPPET_SOURCE_NAMES, type SnippetSearchOutcome } from './service.js';
import type { SemanticSnippetSearchArgs, SnippetProvider, SnippetSearchArgs } from './types.js';

function jsonTextResponse(text: string) {
  return {
    content: [
      {
        type: 'text' as const,
        text
      }
    ]
  };
}

export async function handleSemanticSnippets(args: SemanticSnippetSearchArgs, searchers: Searchers) {
  const results = await searchBodySnippets(searchers, args);
  const bodyCount = results.filter(result => result.snippet.snippetKind === 'body').length;
  const lookupFailed = results.filter(result => result.paper.metadataStatus === 'lookup_failed').length;
  const note = lookupFailed
    ? ` DOI, year and journal could not be looked up for ${lookupFailed}; check them before citing.`
    : '';

  return jsonTextResponse(
    `Found ${results.length} Semantic Scholar snippet(s), including ${bodyCount} body snippet(s).${note}\n\n${JSON.stringify(
      results,
      null,
      2
    )}`
  );
}

const SOURCE_SCOPE: Record<SnippetProvider, string> = {
  sciverse: 'full texts, every field',
  semantic: 'open-access papers, every field'
};

/** Brackets in a text line would be taken for the start of the JSON that follows (the CLI's `data`). */
function messageLine(text: string): string {
  return text.replace(/[[{]/g, '(').replace(/[\]}]/g, ')');
}

/** The first line: how many snippets from how many sources, and where the per-source lines are. */
export function snippetHeadline(outcome: SnippetSearchOutcome): string {
  const failed = outcome.failures.length;
  return `Found ${outcome.results.length} snippet(s) from ${outcome.counts.length} source(s)`
    + (failed ? `; ${failed} could not be searched` : '')
    + '. Report it by `summary`, line by line.';
}

/** One line per source: how many it gave, or why it gave none; then what to check before citing. */
export function snippetSummary(outcome: SnippetSearchOutcome): string {
  const lines: string[] = [];
  for (const { provider, count } of outcome.counts) {
    lines.push(`${SNIPPET_SOURCE_NAMES[provider]} (${SOURCE_SCOPE[provider]}): ${count}`);
  }
  for (const { provider, reason } of outcome.failures) {
    lines.push(`${SNIPPET_SOURCE_NAMES[provider]}: not searched: ${reason}`);
  }
  const lookupFailed = outcome.results.filter(result => result.paper.metadataStatus === 'lookup_failed').length;
  if (lookupFailed) lines.push(`DOI, year and journal could not be looked up for ${lookupFailed}; check them before citing.`);
  return lines.join('\n');
}

export async function handleSnippets(args: SnippetSearchArgs, searchers: Searchers) {
  const outcome = await searchSnippets(searchers, args);
  const summary = snippetSummary(outcome);
  const data = {
    summary,
    sources: [
      ...outcome.counts.map(({ provider, count }) => ({ source: provider, count })),
      ...outcome.failures.map(({ provider, reason }) => ({ source: provider, error: reason }))
    ],
    results: outcome.results
  };
  return jsonTextResponse(`${snippetHeadline(outcome)}\n${messageLine(summary)}\n\n${JSON.stringify(data, null, 2)}`);
}
