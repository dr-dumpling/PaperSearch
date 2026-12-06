/**
 * A journal's impact factor and zone, and the paper's citations, written into the paper's Zotero item (user,
 * 2026-12-01). Off unless the user turns it on (the settings window's Zotero page). Each goes into the field the user
 * picks, Zotero One's places by default (文库编目, 索书号, 档案编号) and in its words: "9.2 (Q1)", "1" or "2 (CCF B)",
 * "95616 citation(s)"; "0" when EasyScholar does not know the journal. Saving fills empty fields only; the metrics
 * action of zotero_edit writes them anew. The impact factor and zone come from EasyScholar (its key needed: without
 * it they are not written at all), the citations from Crossref, as Zotero One's do (the same numbers, 2026-12-01).
 *
 * A journal named in Chinese (CNKI's) has no SCI impact factor and no JCR or 中科院 zone: neither is written, not even
 * "0", and the zone's field takes the Chinese core lists it is in instead ("北大核心；CSCD；科技核心", in the same place
 * as a journal's zone: no setting of its own); a CNKI article's citations are CNKI's count (user, 2026-12-06).
 * Journals named in other scripts are written as before.
 */
import axios from "axios";
import { API_ENDPOINTS, DEFAULT_MAILTO, USER_AGENT } from "../../config/constants.js";
import { getConfigValue, type ConfigKey } from "../../config/ConfigService.js";
import { extractZone, queryJournalMetrics } from "../journal-metrics/JournalMetricsService.js";
import type { JournalMetricsRow } from "../journal-metrics/types.js";
import { ZoteroError, type ZoteroClient } from "./ZoteroClient.js";
import { doiOf } from "./library.js";
import type { ZoteroObject } from "./types.js";

export const METRICS = ["impact", "zone", "citations"] as const;
export type MetricName = (typeof METRICS)[number];
/** The zone of which table: JCR's quartiles first (what users abroad know), then 中科院's two and 新锐分区 (Zotero One's). */
export const ZONE_TABLES = ["jcr", "cas_upgraded", "cas_base", "xr"] as const;
export type ZoneTable = (typeof ZONE_TABLES)[number];
/** The fields a journal article has and seldom uses: where the user may put them. */
export const METRIC_FIELDS = ["libraryCatalog", "callNumber", "archive", "archiveLocation", "rights", "extra"] as const;
export type MetricField = (typeof METRIC_FIELDS)[number];

export interface MetricSettings {
  on: boolean;
  zone: ZoneTable;
  fields: Record<MetricName, MetricField>;
}

/** Zotero's own names of the fields (its Chinese interface), and of the tables, for what the user is told. */
export const FIELD_NAMES: Readonly<Record<MetricField, string>> = {
  libraryCatalog: "文库编目", callNumber: "索书号", archive: "档案", archiveLocation: "档案编号", rights: "版权", extra: "其他",
};
export const ZONE_NAMES: Readonly<Record<ZoneTable, string>> = { jcr: "JCR 分区", cas_upgraded: "中科院升级版", cas_base: "中科院基础版", xr: "新锐分区" };

const FIELD_KEYS: Readonly<Record<MetricName, ConfigKey>> = {
  impact: "PAPER_SEARCH_ZOTERO_IMPACT_FIELD", zone: "PAPER_SEARCH_ZOTERO_ZONE_FIELD", citations: "PAPER_SEARCH_ZOTERO_CITATIONS_FIELD",
};
export const DEFAULT_METRIC_FIELDS: Readonly<Record<MetricName, MetricField>> = { impact: "libraryCatalog", zone: "callNumber", citations: "archiveLocation" };

const isField = (value: string): value is MetricField => (METRIC_FIELDS as readonly string[]).includes(value);
const isZone = (value: string): value is ZoneTable => (ZONE_TABLES as readonly string[]).includes(value);

/**
 * The user's choice. The zone not set: JCR's quartiles (the settings window saves a zone of its own as the switch is
 * turned on). Two of them in one field other than Extra (a config edited by hand): the usual fields for all three.
 */
export function metricSettings(): MetricSettings & { zoneSet: boolean } {
  const zone = getConfigValue("PAPER_SEARCH_ZOTERO_ZONE");
  let fields = Object.fromEntries(METRICS.map((name) => {
    const value = getConfigValue(FIELD_KEYS[name]);
    return [name, isField(value) ? value : DEFAULT_METRIC_FIELDS[name]];
  })) as Record<MetricName, MetricField>;
  const shared = Object.values(fields).filter((field) => field !== "extra");
  if (new Set(shared).size !== shared.length) fields = { ...DEFAULT_METRIC_FIELDS };
  return { on: getConfigValue("PAPER_SEARCH_ZOTERO_METRICS") === "true", zone: isZone(zone) ? zone : "jcr", zoneSet: isZone(zone), fields };
}

/** What each is called on its line of Extra (the field of other things, a line each). */
const ZONE_LABELS: Readonly<Record<ZoneTable, string>> = { jcr: "JCR quartile", cas_upgraded: "CAS zone", cas_base: "CAS zone (basic)", xr: "XR zone" };
/** The line of Extra a Chinese journal's core lists take in the zone's place. */
const CHINESE_CORE_LABEL = "Chinese core";
const extraLabel = (name: MetricName, zone: ZoneTable, chineseCore = false): string => (name === "impact" ? "Impact factor"
  : name === "citations" ? "Citations" : chineseCore ? CHINESE_CORE_LABEL : ZONE_LABELS[zone]);
const METRIC_LINE = new RegExp(`^(Impact factor|Citations|${CHINESE_CORE_LABEL}|${Object.values(ZONE_LABELS).map((label) => label.replace(/[()]/g, "\\$&")).join("|")}):`, "i");

/** ``chineseCore``: the zone's value is a Chinese journal's core lists (its line of Extra is named so). */
export interface MetricValues { impact?: string; zone?: string; citations?: string; chineseCore?: boolean }

/** A journal named in Chinese: CNKI's, judged by its name's Han characters. */
const CHINESE_NAME = /\p{Script=Han}/u;
const listed = (value: unknown): string => { const text = String(value ?? "").trim(); return text === "0" ? "" : text; };

/** The Chinese core lists EasyScholar names a journal in, in their usual order: "北大核心；CSSCI；CSCD；科技核心"; "" for none. */
export function chineseCoreText(core: JournalMetricsRow["core"]): string {
  const cssci = listed(core.cssci), cscd = listed(core.cscd);
  return [
    listed(core.pku) ? "北大核心" : "",
    cssci ? (/扩展/.test(cssci) ? "CSSCI（扩展版）" : "CSSCI") : "",
    cscd ? (/扩展/.test(cscd) ? "CSCD（扩展库）" : "CSCD") : "",
    listed(core.china_st_core) ? "科技核心" : "",
  ].filter(Boolean).join("；");
}

export interface MetricSources {
  /** EasyScholar's rows for these journals; undefined when it cannot be asked (no key). */
  journals?: (names: string[]) => Promise<JournalMetricsRow[] | undefined>;
  /** How many works cite this DOI; undefined when it cannot be told. */
  citations?: (doi: string) => Promise<number | undefined>;
}

const easyScholar = async (names: string[]): Promise<JournalMetricsRow[] | undefined> =>
  (getConfigValue("EASYSCHOLAR_KEY").trim() ? queryJournalMetrics({ journals: names }) : undefined);

const crossrefCitations = async (doi: string): Promise<number | undefined> => {
  const answer = await axios.get<{ message?: Record<string, unknown> }>(`${API_ENDPOINTS.CROSSREF}/${encodeURIComponent(doi)}`, {
    params: { mailto: DEFAULT_MAILTO }, timeout: 20_000, validateStatus: () => true,
    headers: { "User-Agent": `${USER_AGENT} (mailto:${DEFAULT_MAILTO})`, Accept: "application/json" },
  });
  const count = answer.status === 200 ? answer.data?.message?.["is-referenced-by-count"] : undefined;
  return typeof count === "number" ? count : undefined;
};

const quartileOf = (core: JournalMetricsRow["core"]): string =>
  [core.jcr_quartile, core.ssci_quartile].map((value) => String(value ?? "").trim().toUpperCase()).find((value) => /^Q[1-4]$/.test(value)) ?? "";

/** "9.2 (Q1)"; "9.2" with no quartile; "0" with no impact factor. */
export function impactText(core: JournalMetricsRow["core"]): string {
  const factor = String(core.impact_factor ?? "").trim(), quartile = quartileOf(core);
  return factor ? (quartile ? `${factor} (${quartile})` : factor) : "0";
}

/** "Q1" of JCR; "1" of a Chinese table, "2 (CCF B)" for a journal CCF ranks too; "0" when the table has no zone for it. */
export function zoneText(core: JournalMetricsRow["core"], table: ZoneTable): string {
  if (table === "jcr") return quartileOf(core) || "0";
  const zone = extractZone(table === "cas_upgraded" ? core.cas_upgraded : table === "cas_base" ? core.cas_base : core.xr) ?? "0";
  return core.ccf ? `${zone} (CCF ${String(core.ccf).trim()})` : zone;
}

const journalOf = (item: ZoteroObject): string => String(item.data.publicationTitle || item.data.journalAbbreviation || "").trim();

/** An item whose link is CNKI's (zotero_save gives a CNKI article its link.cnki.net/doi address). */
function fromCnki(data: Record<string, unknown>): boolean {
  try {
    const host = new URL(String(data.url ?? "")).hostname.toLowerCase();
    return host === "cnki.net" || host.endsWith(".cnki.net");
  } catch {
    return false;
  }
}

/**
 * What each journal article would get: the values that could be found (a lookup that failed gives nothing, not "0").
 * ``citedBy``: citations known already, by item key (a CNKI article's, from its search record): no Crossref for those.
 */
export async function lookMetrics(items: ZoteroObject[], settings: MetricSettings, sources: MetricSources = {},
  citedBy: ReadonlyMap<string, number> = new Map()): Promise<Map<string, MetricValues>> {
  const articles = items.filter((item) => item.data.itemType === "journalArticle");
  const names = [...new Set(articles.map(journalOf).filter(Boolean))];
  const rows = names.length ? await (sources.journals ?? easyScholar)(names) : [];
  const byName = new Map((rows ?? []).map((row) => [row.journal.trim().toLowerCase(), row]));
  const cited = sources.citations ?? crossrefCitations;
  const values = new Map<string, MetricValues>();
  // A few DOIs at once: Crossref answers each in about half a second.
  let next = 0;
  const worker = async () => {
    while (next < articles.length) {
      const item = articles[next++];
      const value: MetricValues = {};
      const row = rows ? byName.get(journalOf(item).toLowerCase()) : undefined;
      if (row && row.status !== "error" && CHINESE_NAME.test(journalOf(item))) {
        // A Chinese journal: its impact factor and zone only when it has them, else nothing; its core lists in the zone's place.
        const found: JournalMetricsRow["core"] = row.status === "found" ? row.core : {};
        if (listed(found.impact_factor)) value.impact = impactText(found);
        const core = chineseCoreText(found);
        const zone = row.status === "found" ? zoneText(found, settings.zone) : "0";
        if (core) Object.assign(value, { zone: core, chineseCore: true });
        else if (zone !== "0") value.zone = zone;
      } else if (row && row.status !== "error") {
        value.impact = row.status === "found" ? impactText(row.core) : "0";
        value.zone = row.status === "found" ? zoneText(row.core, settings.zone) : "0";
      }
      const doi = doiOf(item.data);
      const known = citedBy.get(item.key);
      if (known !== undefined) value.citations = `${known} citation(s)`;
      // An article from CNKI (its link on cnki.net) keeps CNKI's count: Crossref's is another source's, and "更新指标"
      // has no CNKI count to give (2026-12-06).
      else if (doi && !fromCnki(item.data)) {
        try {
          const count = await cited(doi);
          if (count !== undefined) value.citations = `${count} citation(s)`;
        } catch {
          // Not told this time: the field stays as it is.
        }
      }
      values.set(item.key, value);
    }
  };
  await Promise.all(Array.from({ length: Math.min(4, articles.length) }, worker));
  return values;
}

/** The fields to write: into empty ones only, or over what is there (overwrite); a line of Extra by its label. */
export function metricPatch(data: Record<string, unknown>, values: MetricValues, settings: MetricSettings, overwrite: boolean): Record<string, string> {
  const patch: Record<string, string> = {};
  const before = String(data.extra ?? "");
  const lines = before ? before.split("\n") : [];
  for (const name of METRICS) {
    const value = values[name];
    if (value === undefined) continue;
    const field = settings.fields[name];
    if (field === "extra") {
      const label = extraLabel(name, settings.zone, values.chineseCore), line = `${label}: ${value}`;
      const at = lines.findIndex((each) => each.toLowerCase().startsWith(`${label.toLowerCase()}:`));
      if (at < 0) lines.push(line);
      else if (overwrite) lines[at] = line;
      continue;
    }
    const now = String(data[field] ?? "").trim();
    if (now === value || (now && !overwrite)) continue;
    patch[field] = value;
  }
  if (lines.join("\n") !== before) patch.extra = lines.join("\n");
  return patch;
}

/**
 * Writes them into one item as it is now (read again: a plugin such as Zotero One may have filled the fields a moment
 * ago), and once more if Zotero says the item changed meanwhile. Gives the fields written; none when nothing was to.
 */
export async function applyMetrics(client: ZoteroClient, key: string, values: MetricValues, settings: MetricSettings, overwrite: boolean): Promise<Record<string, string>> {
  for (let attempt = 0; ; attempt += 1) {
    const now = await client.readJson<ZoteroObject>(`/items/${key}`);
    const fields = metricPatch(now.data, values, settings, overwrite);
    if (!Object.keys(fields).length) return {};
    try {
      await client.writeJson("PATCH", `/items/${key}`, fields, { headers: { "If-Unmodified-Since-Version": String(now.version) } });
      return fields;
    } catch (error) {
      if (attempt > 0 || !(error instanceof ZoteroError) || error.status !== 412) throw error;
    }
  }
}

/** "文库编目: 9.2 (Q1)；索书号: 1" for what the user is told; of Extra, its lines of these. */
export const metricWords = (fields: Record<string, string>): string =>
  Object.entries(fields).map(([field, value]) => `${FIELD_NAMES[field as MetricField] ?? field}: ${field === "extra"
    ? value.split("\n").filter((line) => METRIC_LINE.test(line)).join(" / ") : value}`).join("；");
