/**
 * NCBI's E-utilities allow 3 requests a second from one address without a key, 10 with one, across
 * every database (https://www.ncbi.nlm.nih.gov/books/NBK25497/). PubMed and PubMed Central searched
 * at once went over it and PubMed Central was refused (2026-12-07, the `medicine` group): keyless
 * requests of both now share this pace; PubMed with its key keeps its own 10 a second.
 */

import { partialDate } from '../models/Paper.js';
import { RateLimiter } from '../infrastructure/rate-limit/RateLimiter.js';

export const ncbiKeylessPace = new RateLimiter({ requestsPerSecond: 3, burstCapacity: 3 });

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
/** An element's text, also when it has attributes ({_: text, $: {…}}). */
export const textOf = (value: unknown): string => (typeof value === 'string' ? value : typeof (value as { _?: unknown })?._ === 'string' ? (value as { _: string })._ : '').trim();

/** The time an NCBI date spans: EFetch's {Year, Month, Day} or ESummary's "2026 Dec 11", "2026 Dec", "2026". */
export interface NcbiSpan { start: Date; end: Date; exact: 'day' | 'month' | 'year' }

export function ncbiSpan(value: unknown): NcbiSpan | undefined {
  const [year, month, day] = typeof value === 'string'
    ? value.trim().split(/\s+/)
    : [textOf((value as any)?.Year), textOf((value as any)?.Month), textOf((value as any)?.Day)];
  if (!/^\d{4}$/.test(year || '')) return undefined;
  const y = Number(year);
  const m = /^\d{1,2}$/.test(month || '') ? Number(month) : MONTHS.indexOf((month || '').slice(0, 3).toLowerCase()) + 1;
  // `start` is the date as precise as NCBI gives it (partialDate): a year or a month is not its first day.
  if (!(m >= 1 && m <= 12)) return { start: partialDate(y)!, end: new Date(Date.UTC(y + 1, 0, 1)), exact: 'year' };
  const d = /^\d{1,2}$/.test(day || '') ? Number(day) : 0;
  return d >= 1 && d <= 31
    ? { start: partialDate(y, m, d)!, end: new Date(Date.UTC(y, m - 1, d + 1)), exact: 'day' }
    : { start: partialDate(y, m)!, end: new Date(Date.UTC(y, m, 1)), exact: 'month' };
}

/**
 * When a paper first came out, of its electronic (online) date and its issue's: the one that ends
 * first, so a day inside the issue's month is taken over the month (online 2026-12-05 in the "2026 Dec"
 * issue: the 5th), and online in May before a December issue is May. Crossref (`published`), OpenAlex
 * and Europe PMC (`firstPublicationDate`) give this date too. Before 2026-12-12 PubMed and PubMed
 * Central gave the issue's, and papers online for months counted as new in "the last 30 days".
 */
export function firstOut(dates: unknown[]): NcbiSpan | undefined {
  return dates.map(ncbiSpan).filter((span): span is NcbiSpan => !!span)
    .sort((a, b) => a.end.getTime() - b.end.getTime() || b.start.getTime() - a.start.getTime())[0];
}

/** A span as a paper's file name dates it: "2026-05", or "2026" for a year alone. */
export function spanMonth(span: NcbiSpan | undefined): string | undefined {
  return span && span.start.toISOString().slice(0, span.exact === 'year' ? 4 : 7);
}
