import type { Searchers } from '../../registry/searchers.js';
import { TIMEOUTS } from '../../config/constants.js';
import { Paper, PaperFactory } from '../../models/Paper.js';
import { PaperSource, SearchOptions, searchInfoOf } from '../../platforms/PaperSource.js';
import { withTimeout } from '../../infrastructure/security/SecurityUtils.js';
import {
  getAliasMap,
  getDefaultAllSources,
  getNoKeySources,
  getPlatformMetadata,
  getSourceBundle,
  NO_KEY_SOURCE_ALIASES,
  resolvePlatformId
} from '../../registry/platformMetadata.js';
import type { MultiSourceSearchResult, SourceSearchDetail } from './types.js';

export type { MultiSourceSearchResult, SourceSearchDetail } from './types.js';

const ALIASES: Record<string, string> = getAliasMap();
const NO_KEY_ALIASES = new Set<string>(NO_KEY_SOURCE_ALIASES);

/**
 * Which sources a search goes to: `search`, and `notConfigured`, those that need a key nobody has set
 * (not asked, reported "no API key set"). `all`, `no-key` and the subject groups (`engineering`, ...)
 * expand to their sources; a source named by itself is always tried when it needs only an optional key.
 */
export interface SourceSelection {
  search: string[];
  notConfigured: string[];
}

export function selectSources(
  sources: string | undefined,
  searchers: Searchers,
  env: NodeJS.ProcessEnv = process.env
): SourceSelection {
  const { ordered, named } = expandSources(sources, searchers);
  const selection: SourceSelection = { search: [], notConfigured: [] };
  for (const source of ordered) {
    (missingKey(source, named.has(source), env) ? selection.notConfigured : selection.search).push(source);
  }
  return selection;
}

/** Every source a search names, in order, whether or not its key is set. */
export function parseSourceList(sources: string | undefined, searchers: Searchers): string[] {
  return expandSources(sources, searchers).ordered;
}

function expandSources(sources: string | undefined, searchers: Searchers): { ordered: string[]; named: Set<string> } {
  const requested = !sources || sources.trim() === '' ? 'crossref' : sources.trim();
  const named = new Set<string>();
  const expanded: string[] = [];
  for (const token of requested.split(',').map(item => item.trim().toLowerCase()).filter(Boolean)) {
    const group = token === 'all'
      ? getDefaultAllSources()
      : NO_KEY_ALIASES.has(token) ? getNoKeySources() : getSourceBundle(token);
    if (group) {
      expanded.push(...group);
      continue;
    }
    const source = ALIASES[token] || resolvePlatformId(token);
    named.add(source);
    expanded.push(source);
  }
  return { ordered: expanded.filter((item, index) => expanded.indexOf(item) === index && item in searchers), named };
}

function keySet(groups: string[][] | undefined, env: NodeJS.ProcessEnv): boolean {
  return (groups || []).every(group => group.some(key => !!env[key]?.trim()));
}

/** The source needs a key that is not set: one it cannot search without, or (in a group) one it is refused without. */
function missingKey(source: string, named: boolean, env: NodeJS.ProcessEnv): boolean {
  const meta = getPlatformMetadata(source);
  if (!meta) return false;
  if (meta.configKeys?.length && !keySet(meta.configKeys, env)) return true;
  if (meta.worksOnlyWithKey && !named) {
    return !(meta.optionalConfigKeys || []).some(group => group.some(key => !!env[key]?.trim()));
  }
  return false;
}

export async function searchMultipleSources(
  searchers: Searchers,
  query: string,
  sources: string,
  options: SearchOptions,
  sourceTimeoutMs: number = TIMEOUTS.SOURCE_TASK,
  env: NodeJS.ProcessEnv = process.env
): Promise<MultiSourceSearchResult> {
  const { search: selected, notConfigured } = selectSources(sources, searchers, env);
  const settled = await Promise.allSettled(
    selected.map(async source => {
      const searcher = (searchers as any)[source] as PaperSource;
      // A source that is slow at times gets its own, longer wait (never a shorter one).
      const timeoutMs = Math.max(sourceTimeoutMs, getPlatformMetadata(source)?.searchTimeoutMs ?? 0);
      const results = await withTimeout(
        searcher.search(query, options),
        timeoutMs,
        `${source} search timed out after ${timeoutMs}ms`
      );
      return { source, results };
    })
  );

  const sourceResults: Record<string, number> = {};
  const sourceDetails: Record<string, SourceSearchDetail> = {};
  const errors: Record<string, string> = {};
  const failedSources: string[] = [];
  const merged: Paper[] = [];

  for (let i = 0; i < settled.length; i += 1) {
    const source = selected[i];
    const result = settled[i];
    if (result.status === 'rejected') {
      sourceResults[source] = 0;
      errors[source] = result.reason?.message || String(result.reason);
      failedSources.push(source);
      sourceDetails[source] = { ...describeSourceSearch(source, [], options), more: false, error: errors[source] };
      continue;
    }

    sourceResults[source] = result.value.results.length;
    sourceDetails[source] = describeSourceSearch(source, result.value.results, options);
    merged.push(...result.value.results);
  }

  for (const source of notConfigured) {
    sourceDetails[source] = { returned: 0, hits: null, hits_kind: 'unknown', more: false, not_configured: true };
  }

  const deduped = dedupePapers(merged);
  const summary = summarizeSearch(selected, sourceDetails, deduped.length, options.maxResults || 10, options.author);
  return {
    query,
    sources_requested: sources,
    sources_used: selected,
    not_configured: notConfigured,
    not_configured_keys: Object.fromEntries(notConfigured.map(source => [source, keysOf(source)])),
    source_results: sourceResults,
    source_details: sourceDetails,
    truncated: Object.values(sourceDetails).some(detail => detail.more),
    summary,
    errors,
    failed_sources: failedSources,
    warnings: failedSources.map(source => `${source}: ${errors[source]}`),
    total: deduped.length,
    raw_total: merged.length,
    papers: deduped.map(paper => PaperFactory.toDict(paper))
  };
}

/** The limits a search can set besides its words, in the order the report names them. */
const LIMITS: (keyof SearchOptions)[] = ['author', 'journal', 'year', 'category', 'days', 'fieldsOfStudy'];

/**
 * The limits given that a source did not apply: those it does not take (the registry's
 * `supportedOptions`), and those it says it could not apply this time (`notApplied`: DBLP and a
 * range of years). They were dropped without a word before 2026-12-08 (OpenAlex and Europe PMC
 * took no author, and their papers were anyone's).
 */
export function limitsNotApplied(source: string, options: SearchOptions, notApplied: (keyof SearchOptions)[] = []): string[] {
  const meta = getPlatformMetadata(source);
  if (!meta) return [];
  const given = (value: unknown) => Array.isArray(value) ? value.length > 0 : value !== undefined && value !== null && String(value).trim() !== '';
  return LIMITS.filter(limit => given(options[limit]) && (!meta.supportedOptions.includes(limit) || notApplied.includes(limit)));
}

/**
 * One source's part in a search. Its total is reported only when the registry says the
 * source counts every match (`hitCount: 'exact'`) and the source gave one; a relevance list
 * (`ranked`) or a source without a total says only whether it came back full.
 */
export function describeSourceSearch(
  source: string,
  papers: Paper[],
  options: SearchOptions = {}
): SourceSearchDetail {
  const { maxResults, sortBy } = options;
  const info = searchInfoOf(papers);
  const notApplied = limitsNotApplied(source, options, info?.notApplied);
  const meta = getPlatformMetadata(source);
  const listed = meta?.hitCount;
  const hits = listed === 'exact' && typeof info?.hits === 'number' ? info.hits : null;
  const kind: SourceSearchDetail['hits_kind'] = hits !== null ? 'exact' : listed === 'ranked' ? 'ranked' : 'unknown';
  // Which papers it took: the order the source says this search's papers are in, else the order
  // asked for when the source takes it, else its own.
  const sorts = meta?.sorts || [];
  const order: SourceSearchDetail['order'] = info?.order ? info.order
    : sortBy === 'date' && sorts.includes('date') ? 'newest'
    : sortBy === 'citations' && sorts.includes('citations') ? 'most-cited'
    : meta?.listOrder ?? 'unknown';
  return {
    returned: papers.length,
    hits,
    hits_kind: kind,
    order,
    ...(info?.order === 'oldest' && info.since ? { since: info.since } : {}),
    // A relevance list's own total is not reported, but it still says whether there is more.
    more: hits !== null ? hits > papers.length
      : typeof info?.hits === 'number' ? info.hits > papers.length
      : papers.length > 0 && papers.length >= (maxResults || 10),
    ...(info?.queryRun ? { query_run: info.queryRun } : {}),
    ...(info?.unread ? { unread: info.unread } : {}),
    ...(info?.listed ? { listed: info.listed } : {}),
    ...(info?.pool && (order === 'newest' || order === 'most-cited') ? { pool: info.pool } : {}),
    ...(notApplied.length ? { not_applied: notApplied } : {})
  };
}

const nameOf = (source: string): string => getPlatformMetadata(source)?.displayName || source;

/** The keys a source needs (or, for one refused without its optional key, that key): said only when the user asks. */
function keysOf(source: string): string[] {
  const meta = getPlatformMetadata(source);
  const groups = meta?.configKeys?.length ? meta.configKeys : meta?.worksOnlyWithKey ? meta.optionalConfigKeys || [] : [];
  return groups.map(group => group[0]).filter(Boolean);
}

/**
 * The report of a search of several sources (user, 2026-12-07, twice): the total after merging first;
 * one line per source, how many it matched and which it took; the sources that could not be searched
 * and why; and, when some source has more, that each gave its first N and more can be fetched. No
 * notes that defend the numbers, and no word on sources without their key (said only when asked).
 */
export function summarizeSearch(
  searched: string[],
  details: Record<string, SourceSearchDetail>,
  merged: number,
  perSource: number = 10,
  author?: string
): string {
  const answered = searched.filter(source => !details[source]?.error);
  const failed = searched.filter(source => details[source]?.error);
  const lines = [`${merged} papers after merging duplicates, from ${answered.length} source(s).`];
  lines.push(...answered.map(source => summarizeSourceSearch(source, details[source], author)));
  if (failed.length) {
    const why = failed.map(source => `${nameOf(source)} (${failureReason(source, details[source].error!)})`).join('; ');
    lines.push(`Could not search: ${why}; it can be searched again on its own later.`);
  }
  if (answered.some(source => details[source].more)) {
    // "up to": a source can give fewer, and its line says why (Crossref gave 2 of 5, 2026-12-08).
    lines.push(`Each source gave up to ${perSource}; more can be fetched on request, up to 100 per source.`);
  }
  return lines.join('\n');
}

/** Why a source failed, in a few words: timed out, rate limited, a bot check, or its own message. */
export function failureReason(source: string, error: string): string {
  if (/timed out|timeout/i.test(error)) return 'timed out';
  if (/bot check|anti-bot|captcha|unrecognized HTML page/i.test(error)) return 'bot check page';
  if (/free allowance/i.test(error)) return error.replace(new RegExp(`^${source}:\\s*`, 'i'), '').slice(0, 160);
  if (/rate limit|too many requests|\b429\b/i.test(error)) return 'rate limited';
  return error.replace(new RegExp(`^${source}( search failed)?:\\s*`, 'i'), '').slice(0, 160);
}

/** Which papers a source's list holds: "took the top 10 by relevance", "took the newest 10", ... */
function took(detail: SourceSearchDetail): string {
  const n = detail.returned;
  if (detail.hits !== null && n >= detail.hits) return `took all ${n}`;
  switch (detail.order) {
    case 'relevance': return `took the top ${n} by relevance`;
    case 'relevance-recent': return `took the top ${n} by its relevance, which puts recent papers first`;
    case 'newest': return detail.pool ? `took the newest ${n} of its top ${detail.pool} by relevance` : `took the newest ${n}`;
    case 'most-cited': return detail.pool ? `took the ${n} most cited of its top ${detail.pool} by relevance` : `took the ${n} most cited`;
    case 'oldest': return detail.since ? `took the first ${n} posted since ${detail.since}` : `took the first ${n} posted`;
    default: return `took the first ${n} it lists`;
  }
}

/** `author limit not applied`, `author and journal limits not applied`. */
function notAppliedNote(limits: string[] = []): string {
  if (!limits.length) return '';
  const names = limits.map(limit => (limit === 'fieldsOfStudy' ? 'fields of study' : limit));
  const list = names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
  return `; ${list} limit${names.length > 1 ? 's' : ''} not applied`;
}

/**
 * One source's line: `PubMed: 215 matches; took the top 10 by relevance`, `Crossref: took the top 10
 * by relevance`, `OSTI.gov: 2241 matches; took the newest 10`. Then, when it gave fewer than asked
 * because records were left out, how many it listed (`only 2 of the first 150 records it listed are
 * by the author asked for`), and the limits it did not apply (`author limit not applied`).
 */
export function summarizeSourceSearch(source: string, detail: SourceSearchDetail, author?: string): string {
  const name = nameOf(source);
  if (detail.error) return `${name}: failed (${detail.error})`;
  const unread = detail.unread ? `, ${detail.unread} could not be read` : '';
  const kept = detail.pool ?? detail.returned;
  const left = detail.listed
    ? `; only ${kept} of the first ${detail.listed} records it listed ${author && !detail.not_applied?.includes('author') ? 'are by the author asked for' : 'are papers'}`
    : '';
  const notes = `${unread}${left}${notAppliedNote(detail.not_applied)}`;
  if (detail.hits !== null) {
    return detail.returned || detail.unread ? `${name}: ${detail.hits} matches; ${took(detail)}${notes}` : `${name}: ${detail.hits} matches${notes}`;
  }
  if (!detail.returned) return `${name}: nothing found${notes}`;
  return `${name}: ${took(detail)}${notes}`;
}

export function dedupePapers(papers: Paper[]): Paper[] {
  const positions = new Map<string, number>();
  const byTitle = new Map<string, number[]>();
  const out: Paper[] = [];
  const preprint = (paper: Paper) => paper.source === 'arxiv' || /^10\.48550\/arxiv\./i.test(paper.doi);
  for (const paper of papers) {
    const key = paperKey(paper);
    const index = positions.get(key) ?? sameWorkWithoutDoi(paper, out, byTitle);
    if (index === undefined) {
      positions.set(key, out.length);
      const title = titleKey(paper);
      if (title) byTitle.set(title, [...(byTitle.get(title) || []), out.length]);
      out.push(paper);
      continue;
    }
    positions.set(key, index);
    const previous = out[index];
    // A known shared DOI links these versions; title resemblance alone does not.
    if (preprint(previous) !== preprint(paper)) {
      const formal = preprint(previous) ? paper : previous;
      const early = preprint(previous) ? previous : paper;
      out[index] = { ...formal, extra: { ...formal.extra,
        arxivId: early.extra?.arxivId || early.paperId, preprintUrl: early.pdfUrl } };
    } else if (!previous.doi && paper.doi) {
      // The record with the DOI stands for the work, in the place the first one had.
      out[index] = paper;
    }
  }
  return out;
}

/**
 * Another record of a work already listed, when one of the two has no DOI: the same title, the same
 * year (or none), and a name in common among the authors. A repository lists one work several times
 * (OpenAIRE: by its DOI, its PMID and its PMCID, the authors written differently each time,
 * 2026-12-07). Two different DOIs, or a preprint, are never taken for one work this way.
 */
function sameWorkWithoutDoi(paper: Paper, out: Paper[], byTitle: Map<string, number[]>): number | undefined {
  const title = titleKey(paper);
  if (!title || paper.source === 'arxiv') return undefined;
  const names = nameWords(paper.authors);
  return (byTitle.get(title) || []).find(index => {
    const other = out[index];
    if (other.source === 'arxiv' || (paper.doi && other.doi)) return false;
    if (paper.year && other.year && paper.year !== other.year) return false;
    const theirs = nameWords(other.authors);
    return [...names].some(word => theirs.has(word));
  });
}

/** A title without case, punctuation or spacing; short titles ("Editorial") are not used to match. */
function titleKey(paper: Paper): string {
  const key = (paper.title || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
  return key.length >= 20 ? key : '';
}

function nameWords(authors: string[] | undefined): Set<string> {
  return new Set((authors || []).flatMap(name => name.toLowerCase().split(/[^\p{L}]+/u)).filter(word => word.length >= 3));
}

function paperKey(paper: Paper): string {
  const doi = (paper.doi || '').trim().toLowerCase();
  if (doi) return `doi:${doi}`;

  const title = (paper.title || '').trim().toLowerCase();
  const authors = (paper.authors || []).join(';').trim().toLowerCase();
  if (paper.source === 'arxiv') return `arxiv:${paper.paperId.replace(/v\d+$/, '')}`;
  if (title) return `title:${title}|authors:${authors}`;

  return `id:${paper.source || 'unknown'}:${paper.paperId || 'unknown'}`;
}
