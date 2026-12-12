import type { Searchers } from '../../registry/searchers.js';
import { TIMEOUTS } from '../../config/constants.js';
import { Paper, PaperFactory } from '../../models/Paper.js';
import { PaperSource, SearchOptions, dateWindowText, dayRange, inDateWindow, orderPool, searchInfoOf, withSearchInfo } from '../../platforms/PaperSource.js';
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

/**
 * The options a source is searched with: under a date window, a source that cannot search by day but takes years is
 * searched in the window's years (with `--year`, the years both cover), so its papers in the window are not crowded
 * out by others (2026-12-12: ERIC and EconBiz kept none of their top papers by relevance). The days are checked on
 * what it gives (`inDateWindow`), and its line says it searched by year (`window_by`).
 */
export function windowSearchOptions(source: string, options: SearchOptions): SearchOptions {
  if (!options.dateFrom && !options.dateTo) return options;
  const meta = getPlatformMetadata(source);
  if (!meta || meta.dateWindow || !meta.supportedOptions.includes('year')) return options;
  const days = dayRange(options);
  const from = days.from?.slice(0, 4);
  const to = days.to?.slice(0, 4);
  return { ...options, year: from && from === to ? from : `${from ?? '1000'}-${to ?? ''}` };
}

/**
 * A source's list with a paper it listed twice, or in several versions, shown once (EconBiz and CORE list some works
 * twice): how many were merged goes with the list (`merged`), so the line's numbers agree with the papers (2026-12-12:
 * "Found 7 papers. EconBiz: … took the top 8").
 */
export function mergeOwnRecords(papers: Paper[]): Paper[] {
  const once = dedupePapers(papers);
  if (once.length === papers.length) return papers;
  const info = searchInfoOf(papers) || {};
  return withSearchInfo(once, { ...info, merged: (info.merged || 0) + papers.length - once.length });
}

/**
 * How many papers a source gives when none were asked for: 10 for a search with words, 100 for a listing (a journal's
 * or an author's papers with no words, user 2026-12-12: the default 10 took 10 of a journal's 16 in a month).
 */
export function defaultMaxResults(query: string, maxResults?: number): number {
  return maxResults ?? (query.trim() ? 10 : 100);
}

/**
 * Why a source is not searched: a search with no words that it cannot run on the journal or the author alone
 * (`withoutWords`), said in its line instead of sending it a search it would answer with anything (2026-12-12).
 */
export function wordsNeeded(source: string, query: string, options: SearchOptions): string | undefined {
  if (query.trim()) return undefined;
  const can = getPlatformMetadata(source)?.withoutWords || [];
  const given = (['journal', 'author'] as const).filter(scope => options[scope]?.trim());
  return given.some(scope => can.includes(scope)) ? undefined : 'it needs search words';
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
      const notSearched = wordsNeeded(source, query, options);
      if (notSearched) return { source, results: withSearchInfo([], { notSearched }) };
      // A source that is slow at times gets its own, longer wait (never a shorter one).
      const timeoutMs = Math.max(sourceTimeoutMs, getPlatformMetadata(source)?.searchTimeoutMs ?? 0);
      const results = await withTimeout(
        searcher.search(query, windowSearchOptions(source, options)),
        timeoutMs,
        `${source} search timed out after ${timeoutMs}ms`
      );
      return { source, results: inDateWindow(mergeOwnRecords(results), options) };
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

  // The newest or the most cited first across the sources when asked for, not source by source (2026-12-12).
  const once = dedupePapers(merged);
  const sortBy = options.sortBy === 'date' || options.sortBy === 'citations' ? options.sortBy : undefined;
  const deduped = sortBy ? orderPool(once, sortBy, options.sortOrder === 'asc') : once;
  const window = dateWindowText(options);
  const leftOut = (key: 'outside_window' | 'undated' | 'imprecise') => Object.values(sourceDetails).reduce((sum, detail) => sum + (detail[key] || 0), 0);
  const dateWindow = window
    ? { from: options.dateFrom || null, to: options.dateTo || null, outside: leftOut('outside_window'), undated: leftOut('undated'),
      ...(leftOut('imprecise') ? { imprecise: leftOut('imprecise') } : {}) }
    : undefined;
  const summary = summarizeSearch(selected, sourceDetails, deduped.length, options.maxResults || 10, options.author, dateWindow && window
    ? { text: window, outside: dateWindow.outside, undated: dateWindow.undated, imprecise: dateWindow.imprecise } : undefined);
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
    ...(dateWindow ? { date_window: dateWindow } : {}),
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
  // With a date window, the papers it took are those kept and those left out by the window.
  const fetched = papers.length + (info?.outsideWindow || 0) + (info?.undated || 0) + (info?.imprecise || 0) + (info?.merged || 0);
  const window = dateWindowText(options);
  // The oldest or the least cited first (`--sort-order asc`) where the source takes it; said as not applied where not.
  const ascending = options.sortOrder === 'asc' && !!meta?.supportedOptions.includes('sortOrder');
  const order: SourceSearchDetail['order'] = info?.order ? info.order
    : sortBy === 'date' && sorts.includes('date') ? (ascending ? 'oldest-first' : 'newest')
    : sortBy === 'citations' && sorts.includes('citations') ? (ascending ? 'least-cited' : 'most-cited')
    : meta?.listOrder ?? 'unknown';
  const sortNotApplied = (sortBy === 'date' || sortBy === 'citations') && !info?.order
    // OSTI lists the newest first whatever is asked: the newest asked for are what it gives.
    ? (!sorts.includes(sortBy) && !(sortBy === 'date' && meta?.listOrder === 'newest') ? `sorting by ${sortBy}`
      : options.sortOrder === 'asc' && !ascending ? (sortBy === 'date' ? 'oldest first' : 'least cited first') : undefined)
    : undefined;
  // Its matches past those it took, where it counts every match and nothing was left out after it answered: said with
  // what to do (user 2026-12-12).
  const taken = fetched + (info?.unread || 0);
  const moreAvailable = hits !== null && hits > taken && !info?.listed && !info?.notSearched ? hits - taken : undefined;
  const windowBy: SourceSearchDetail['window_by'] = !window || meta?.dateWindow === 'days' ? undefined
    : meta?.dateWindow !== 'none' && meta?.supportedOptions.includes('year') && !info?.notApplied?.includes('year') ? 'years' : 'none';
  return {
    returned: papers.length,
    hits,
    hits_kind: kind,
    order,
    ...(info?.order === 'oldest' && info.since ? { since: info.since } : {}),
    // A relevance list's own total is not reported, but it still says whether there is more.
    more: hits !== null ? hits > fetched
      : typeof info?.hits === 'number' ? info.hits > fetched
      : fetched > 0 && fetched >= (maxResults || 10),
    ...(info?.queryRun ? { query_run: info.queryRun } : {}),
    ...(info?.unread ? { unread: info.unread } : {}),
    ...(info?.listed ? { listed: info.listed, ...(info.listedMatch ? { listed_match: info.listedMatch } : {}) } : {}),
    ...(info?.pool && (order === 'newest' || order === 'most-cited' || order === 'oldest-first' || order === 'least-cited') ? { pool: info.pool } : {}),
    ...(info?.merged ? { merged: info.merged } : {}),
    ...(info?.pool && info.poolBy ? { pool_by: info.poolBy } : {}),
    ...(info?.notSearched ? { not_searched: info.notSearched } : {}),
    ...(moreAvailable !== undefined && !(window && meta?.dateWindow !== 'days') ? { more_available: moreAvailable } : {}),
    ...(window ? { date_window: window, outside_window: info?.outsideWindow || 0, undated: info?.undated || 0,
      ...(info?.imprecise ? { imprecise: info.imprecise } : {}), ...(windowBy ? { window_by: windowBy } : {}) } : {}),
    ...(sortNotApplied ? { sort_not_applied: sortNotApplied } : {}),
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
  author?: string,
  window?: { text: string; outside: number; undated: number; imprecise?: number }
): string {
  const answered = searched.filter(source => !details[source]?.error);
  const failed = searched.filter(source => details[source]?.error);
  const lines = [`${merged} papers after merging duplicates, from ${answered.length} source(s).`];
  if (window) {
    lines.push(`Only papers first published ${window.text} (online or in print, whichever was earlier): `
      + `${leftOutText(window.outside, window.undated, window.imprecise)}.`);
  }
  lines.push(...answered.map(source => summarizeSourceSearch(source, details[source], author, perSource)));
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
  const n = detail.returned + (detail.outside_window || 0) + (detail.undated || 0) + (detail.imprecise || 0) + (detail.merged || 0);
  if (detail.hits !== null && n >= detail.hits) return `took all ${n}`;
  switch (detail.order) {
    case 'relevance': return `took the top ${n} by relevance`;
    case 'relevance-recent': return `took the top ${n} by its relevance, which puts recent papers first`;
    case 'newest': return detail.pool ? `took the newest ${n} of ${detail.pool_by ? `the ${detail.pool} ${detail.pool_by}` : `its top ${detail.pool} by relevance`}`
      : `took the newest ${n}`;
    case 'most-cited': return detail.pool ? `took the ${n} most cited of its top ${detail.pool} by relevance` : `took the ${n} most cited`;
    case 'oldest-first': return detail.pool ? `took the oldest ${n} of its top ${detail.pool} by relevance` : `took the oldest ${n}`;
    case 'least-cited': return detail.pool ? `took the ${n} least cited of its top ${detail.pool} by relevance` : `took the ${n} least cited`;
    case 'oldest': return detail.since ? `took the first ${n} posted since ${detail.since}` : `took the first ${n} posted`;
    default: return `took the first ${n} it lists`;
  }
}

/**
 * `left out 17 outside it and 0 without a date`; with papers dated only by a year or a month that runs over the
 * window's edge, `left out 17 outside it, 0 without a date and 3 dated only by a year or month that runs past it`.
 */
function leftOutText(outside: number, undated: number, imprecise = 0): string {
  return imprecise
    ? `left out ${outside} outside it, ${undated} without a date and ${imprecise} dated only by a year or month that runs past it`
    : `left out ${outside} outside it and ${undated} without a date`;
}

/** `; kept 14 first published 2026-11-12 to 2026-12-12, left out 17 outside it and 0 without a date`. */
function windowNote(detail: SourceSearchDetail): string {
  if (!detail.date_window) return '';
  const by = detail.window_by === 'years' ? '; it searches by year, not by day, so the days were checked on these only'
    : detail.window_by === 'none' ? '; it cannot search by date, so the window was checked on these only' : '';
  return `; kept ${detail.returned} first published ${detail.date_window}, `
    + leftOutText(detail.outside_window || 0, detail.undated || 0, detail.imprecise) + by;
}

/** `; 6 more match; raise --max-results (up to 100) or narrow --from/--to`: its matches past those it took. */
function moreNote(detail: SourceSearchDetail, perSource?: number): string {
  if (!detail.more_available) return '';
  return `; ${detail.more_available} more match; ${perSource !== undefined && perSource >= 100 ? '' : 'raise --max-results (up to 100) or '}narrow --from/--to`;
}

/** `; merged 1 more record of the same paper`: records it listed that were another record or version of one it gave. */
function mergedNote(detail: SourceSearchDetail): string {
  const merged = detail.merged || 0;
  return merged ? `; merged ${merged} more record${merged > 1 ? 's' : ''} of the same paper${merged > 1 ? 's' : ''}` : '';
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
export function summarizeSourceSearch(source: string, detail: SourceSearchDetail, author?: string, perSource?: number): string {
  const name = nameOf(source);
  if (detail.error) return `${name}: failed (${detail.error})`;
  const unread = detail.unread ? `, ${detail.unread} could not be read` : '';
  const kept = detail.pool ?? detail.returned;
  const left = detail.listed
    ? `; only ${kept} of the first ${detail.listed} records it listed ${detail.listed_match ? `are ${detail.listed_match}`
      : author && !detail.not_applied?.includes('author') ? 'are by the author asked for' : 'are papers'}`
    : '';
  if (detail.not_searched) return `${name}: not searched (${detail.not_searched})`;
  const sortNote = detail.sort_not_applied ? `; ${detail.sort_not_applied} not applied` : '';
  const notes = `${unread}${mergedNote(detail)}${left}${windowNote(detail)}${notAppliedNote(detail.not_applied)}${sortNote}${moreNote(detail, perSource)}`;
  const tookAny = detail.returned || detail.outside_window || detail.undated || detail.imprecise || detail.merged;
  if (detail.hits !== null) {
    return tookAny || detail.unread ? `${name}: ${detail.hits} matches; ${took(detail)}${notes}` : `${name}: ${detail.hits} matches${notes}`;
  }
  // None kept of the records it listed: how many it listed says it (OpenReview, OSF), not "nothing found".
  if (!tookAny) return detail.listed ? `${name}: ${notes.replace(/^; /, '')}` : `${name}: nothing found${notes}`;
  return `${name}: ${took(detail)}${notes}`;
}

/**
 * A preprint's or working paper's DOI: arXiv, SSRN, NBER, bioRxiv and medRxiv (dated DOIs), Research Square,
 * Preprints.org, ChemRxiv, TechRxiv, engrXiv and the OSF servers.
 */
const PREPRINT_DOI = /^10\.(48550\/arxiv\.|2139\/|3386\/|1101\/(19|20)\d{2}\.\d{2}\.\d{2}\.|21203\/|20944\/|26434\/|36227\/|31224\/|31219\/|31234\/|31235\/|35542\/|31228\/)/i;
const isArxiv = (paper: Paper) => paper.source === 'arxiv' || /^10\.48550\/arxiv\./i.test(paper.doi);
const preprint = (paper: Paper) => isArxiv(paper) || PREPRINT_DOI.test(paper.doi || '');

export function dedupePapers(papers: Paper[]): Paper[] {
  const positions = new Map<string, number>();
  const byTitle = new Map<string, number[]>();
  const out: Paper[] = [];
  for (const paper of papers) {
    const key = paperKey(paper);
    const sameKey = positions.get(key) ?? sameWorkWithoutDoi(paper, out, byTitle);
    const otherRecord = sameKey === undefined ? sameWorkOtherRecord(paper, out, byTitle) : undefined;
    const index = sameKey ?? otherRecord;
    if (index === undefined) {
      positions.set(key, out.length);
      const title = titleKey(paper);
      if (title) byTitle.set(title, [...(byTitle.get(title) || []), out.length]);
      out.push(paper);
      continue;
    }
    positions.set(key, index);
    const previous = out[index];
    // The published version stands for a preprint; else the record with the DOI, or (another record of the same
    // paper) the one with more of it.
    const formal = preprint(previous) !== preprint(paper) ? (preprint(previous) ? paper : previous)
      : !previous.doi && paper.doi ? paper
      : otherRecord !== undefined && richness(paper) > richness(previous) ? paper : previous;
    const other = formal === previous ? paper : previous;
    let kept = formal;
    if (preprint(previous) !== preprint(paper)) {
      kept = { ...formal, extra: { ...formal.extra,
        ...(isArxiv(other) ? { arxivId: other.extra?.arxivId || other.paperId } : { preprintDoi: other.doi }), preprintUrl: other.pdfUrl } };
    }
    // Another record (another DOI or id) of the same paper: what the kept one lacks taken from it, and its id listed.
    if (otherRecord !== undefined) kept = filledFrom(kept, other);
    out[index] = withKnownKind(kept, other);
  }
  return out;
}

/**
 * The kind of paper the other record names when the kept one names none, or only a rough one: PubMed's News for a
 * Crossref record (journal-article, unknown), Europe PMC's Review for an OpenAlex "article" (2026-12-12).
 */
function withKnownKind(kept: Paper, other: Paper): Paper {
  const known = (paper: Paper) => !!paper.articleType && paper.articleType !== 'unknown';
  if (!known(other) || (known(kept) && (!kept.articleTypeApproximate || other.articleTypeApproximate))) return kept;
  const { articleTypeApproximate: _rough, preprint: _preprint, ...rest } = kept;
  return { ...rest, articleType: other.articleType, publicationTypes: other.publicationTypes,
    ...(other.articleTypeApproximate ? { articleTypeApproximate: true } : {}), ...(other.preprint ? { preprint: true } : {}) };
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

/**
 * Another record of a paper listed already, under another DOI or id (2026-12-12: an SSRN paper posted twice, an SSRN
 * paper and its OECD report, an arXiv paper and its book chapter were two): the same title, long enough not to be
 * generic (`titleKey`); the same year (both known), or a year apart for a preprint and its published version; the same
 * first author's surname, or no authors on one side. "Knee Osteoarthritis." twice, or one title in two years, stays two.
 */
function sameWorkOtherRecord(paper: Paper, out: Paper[], byTitle: Map<string, number[]>): number | undefined {
  const title = titleKey(paper);
  if (!title) return undefined;
  const year = yearOf(paper);
  const surname = firstSurname(paper.authors);
  return (byTitle.get(title) || []).find(index => {
    const other = out[index];
    const theirs = yearOf(other);
    // Both years known, and a name on at least one side: a title alone does not make one paper.
    if (!year || !theirs || Math.abs(year - theirs) > (preprint(other) !== preprint(paper) ? 1 : 0)) return false;
    const theirSurname = firstSurname(other.authors);
    if (!surname && !theirSurname) return false;
    return !surname || !theirSurname || surname === theirSurname;
  });
}

const yearOf = (paper: Paper): number | undefined => paper.year || paper.publishedDate?.getUTCFullYear() || undefined;

/** The first author's surname, lower case: "Card, David", "David E. Card", "Card DE" (initials after it) → "card". */
function firstSurname(authors: string[] | undefined): string | undefined {
  const name = (authors || []).map(author => author.trim()).find(Boolean);
  if (!name) return undefined;
  const words = (name.includes(',') ? name.split(',')[0] : name).trim().split(/\s+/);
  const last = words[words.length - 1];
  const surname = name.includes(',') ? words.join(' ') : words.length > 1 && /^[A-Z]{1,3}$/.test(last) ? words[0] : last;
  return surname.toLowerCase().replace(/[^\p{L}]+/gu, '') || undefined;
}

/** How much a record holds: authors, abstract, journal, DOI, date, citations, PDF link. */
function richness(paper: Paper): number {
  return (paper.authors?.length ? 2 : 0) + [paper.abstract, paper.journal, paper.doi, paper.publishedDate, paper.citationCount, paper.pdfUrl]
    .filter(Boolean).length;
}

/** `kept` with what it lacks taken from `other`, another record of the same paper, whose DOI or id goes in `extra.merged`. */
function filledFrom(kept: Paper, other: Paper): Paper {
  const id = other.doi || other.paperId;
  return {
    ...kept,
    authors: kept.authors?.length ? kept.authors : other.authors,
    abstract: kept.abstract || other.abstract,
    journal: kept.journal || other.journal,
    volume: kept.volume || other.volume,
    issue: kept.issue || other.issue,
    pages: kept.pages || other.pages,
    pdfUrl: kept.pdfUrl || other.pdfUrl,
    publishedDate: kept.publishedDate ?? other.publishedDate,
    year: kept.year ?? other.year,
    // Each id once: a source's own merge and the merge across sources can meet the same record twice.
    extra: { ...kept.extra, merged: [...new Set([...((kept.extra?.merged as string[] | undefined) || []), id])]
      .filter(each => each && each !== (kept.doi || kept.paperId)) }
  };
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
  // With its year: one short title by the same authors in two years is two papers ("Knee Osteoarthritis.", 2026-12-12).
  if (title) return `title:${title}|authors:${authors}|year:${yearOf(paper) ?? ''}`;

  return `id:${paper.source || 'unknown'}:${paper.paperId || 'unknown'}`;
}
