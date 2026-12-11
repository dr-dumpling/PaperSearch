/**
 * A journal's impact factor and zone, and the paper's citations, written into the paper's Zotero item (user,
 * 2026-12-01). Off unless the user turns it on (the settings window's Zotero page). Each goes into the field the user
 * picks, by default 文库编目, 索书号 and 档案编号 (where the Zotero One plugin puts them). A field holds one value, for
 * Zotero to sort on and a column to show as it is (user, 2026-12-09; Zotero One's words, "9.2 (Q1)", "2 (CCF B)",
 * "95616 citation(s)", are given up): the impact factor's number, "9.2"; the zone, which says its table: "Q1",
 * "中科院 1区", in Zotero's language (zoteroLanguage.ts, zoneWords.ts); the citations' number, "95616". A line of
 * Extra has its label before it ("Impact factor: 9.2"). Saving fills empty fields only; the metrics action of zotero_edit writes
 * them anew, which is how items written in the old words get the new ones. The impact factor and zone come from
 * EasyScholar (its key needed: without it they are not written at all), the citations from Crossref (the same
 * numbers as Zotero One's, 2026-12-01).
 *
 * Not known is empty (user, 2026-12-09; "0" before): a journal EasyScholar does not know, an impact factor it does
 * not give, a table with no zone for the journal. Saving writes nothing for it; the metrics action clears what this
 * file wrote for it before (a "0", the zone of another table or language), not what the user typed. A lookup that
 * failed changes nothing at all.
 *
 * A journal named in Chinese (CNKI's) takes the Chinese core lists it is in in the zone's field ("北大核心；CSCD；科技核心",
 * in the same place as a journal's zone: no setting of its own); a CNKI article's citations are CNKI's count (user,
 * 2026-12-06).
 */
import axios from "axios";
import { API_ENDPOINTS, DEFAULT_MAILTO, USER_AGENT } from "../../config/constants.js";
import { getConfigValue, type ConfigKey } from "../../config/ConfigService.js";
import type { WindowLanguage } from "../../infrastructure/school/index.js";
import { extractZone, queryJournalMetrics, type JournalMetricsRow } from "../journal-metrics/index.js";
import { chineseCoreText, listed, ownZone, zoneWords } from "./zoneWords.js";
import { zoteroLanguage } from "./zoteroLanguage.js";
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
  /** The zone's words' language: Zotero's (zoteroLanguage.ts). */
  language: WindowLanguage;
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
  return { on: getConfigValue("PAPER_SEARCH_ZOTERO_METRICS") === "true", zone: isZone(zone) ? zone : "jcr", zoneSet: isZone(zone), fields,
    language: zoteroLanguage() };
}

/** What each is called on its line of Extra (the field of other things, a line each). */
const ZONE_LABELS: Readonly<Record<ZoneTable, string>> = { jcr: "JCR quartile", cas_upgraded: "CAS zone", cas_base: "CAS zone (basic)", xr: "XR zone" };
/** The line of Extra a Chinese journal's core lists take in the zone's place. */
const CHINESE_CORE_LABEL = "Chinese core";
const extraLabel = (name: MetricName, zone: ZoneTable, chineseCore = false): string => (name === "impact" ? "Impact factor"
  : name === "citations" ? "Citations" : chineseCore ? CHINESE_CORE_LABEL : ZONE_LABELS[zone]);
const METRIC_LINE = new RegExp(`^(Impact factor|Citations|${CHINESE_CORE_LABEL}|${Object.values(ZONE_LABELS).map((label) => label.replace(/[()]/g, "\\$&")).join("|")}):`, "i");

/**
 * Each value found, "" for one looked up and not known, none for one not looked up or whose lookup failed.
 * ``chineseCore``: the zone's value is a Chinese journal's core lists (its line of Extra is named so).
 */
export interface MetricValues { impact?: string; zone?: string; citations?: string; chineseCore?: boolean }

/** A journal named in Chinese: CNKI's, judged by its name's Han characters. */
const CHINESE_NAME = /\p{Script=Han}/u;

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

/** "9.2", the number alone (its quartile is the zone's); "" with none. */
export function impactText(core: JournalMetricsRow["core"]): string {
  return listed(core.impact_factor);
}

/**
 * "Q1" of JCR in every language; of a Chinese table its zone in the language's words, with a CCF rank after it for a
 * journal CCF ranks too: "中科院 1区", "中科院基础版 2区（CCF B）", "Xinrui Zone 1" (zoneWords); "" when the
 * table has no zone for it, CCF rank or not.
 */
export function zoneText(core: JournalMetricsRow["core"], table: ZoneTable, language: WindowLanguage): string {
  if (table === "jcr") return quartileOf(core);
  const zone = extractZone(table === "cas_upgraded" ? core.cas_upgraded : table === "cas_base" ? core.cas_base : core.xr);
  return zone ? zoneWords(table, zone, String(core.ccf ?? "").trim(), language) : "";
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
 * What each journal article would get: the values found, "" for those not known (a lookup that failed gives nothing).
 * ``citedBy``: citations known already, by item key (a CNKI article's, from its search record): no Crossref for those.
 */
export async function lookMetrics(items: ZoteroObject[], settings: MetricSettings, sources: MetricSources = {},
  citedBy: ReadonlyMap<string, number> = new Map()): Promise<Map<string, MetricValues>> {
  const articles = items.filter((item) => item.data.itemType === "journalArticle");
  const names = [...new Set(articles.map(journalOf).filter(Boolean))];
  const rows = names.length ? await (sources.journals ?? easyScholar)(names) : [];
  const byName = new Map((rows ?? []).map((row) => [row.journal.trim().toLowerCase(), row]));
  const cited = sources.citations ?? crossrefCitations;
  const { language } = settings;
  const values = new Map<string, MetricValues>();
  // A few DOIs at once: Crossref answers each in about half a second.
  let next = 0;
  const worker = async () => {
    while (next < articles.length) {
      const item = articles[next++];
      const value: MetricValues = {};
      const row = rows ? byName.get(journalOf(item).toLowerCase()) : undefined;
      if (row && row.status !== "error") {
        // Not known to EasyScholar: neither is known. A Chinese journal's core lists take the zone's place.
        const found: JournalMetricsRow["core"] = row.status === "found" ? row.core : {};
        const core = CHINESE_NAME.test(journalOf(item)) ? chineseCoreText(found, language) : "";
        value.impact = impactText(found);
        if (core) Object.assign(value, { zone: core, chineseCore: true });
        else value.zone = zoneText(found, settings.zone, language);
      }
      const doi = doiOf(item.data);
      const known = citedBy.get(item.key);
      if (known !== undefined) value.citations = String(known);
      // An article from CNKI (its link on cnki.net) keeps CNKI's count: Crossref's is another source's, and "更新指标"
      // has no CNKI count to give (2026-12-06).
      else if (doi && !fromCnki(item.data)) {
        try {
          const count = await cited(doi);
          if (count !== undefined) value.citations = String(count);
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

/**
 * What this file wrote for a value now not known, cleared when writing anew: "0" (not known, before 2026-12-09) and,
 * of the zone, a zone or core lists in any language (ownZone). Citations are always a count: their "0" is one.
 */
const stale = (name: MetricName, text: string): boolean => name !== "citations" && (text === "0" || (name === "zone" && ownZone(text)));
const labelled = (line: string, label: string): boolean => line.toLowerCase().startsWith(`${label.toLowerCase()}:`);

/**
 * The fields to write: into empty ones only, or over what is there (overwrite); a line of Extra by its label. A value
 * not known ("") is written nowhere; overwriting, it clears what this file wrote for it before (stale) and leaves the
 * rest, its line of Extra taken out the same way.
 */
export function metricPatch(data: Record<string, unknown>, values: MetricValues, settings: MetricSettings, overwrite: boolean): Record<string, string> {
  const patch: Record<string, string> = {};
  const before = String(data.extra ?? "");
  let lines = before ? before.split("\n") : [];
  for (const name of METRICS) {
    const value = values[name];
    if (value === undefined || (!value && !overwrite)) continue;
    const field = settings.fields[name];
    if (field === "extra") {
      if (!value) {
        // Its line under the table's label, or a Chinese journal's core lists under theirs.
        const labels = name === "zone" ? [extraLabel(name, settings.zone), CHINESE_CORE_LABEL] : [extraLabel(name, settings.zone)];
        lines = lines.filter((each) => !labels.some((label) => labelled(each, label) && stale(name, each.slice(label.length + 1).trim())));
        continue;
      }
      const label = extraLabel(name, settings.zone, values.chineseCore), line = `${label}: ${value}`;
      const at = lines.findIndex((each) => labelled(each, label));
      if (at < 0) lines.push(line);
      else if (overwrite) lines[at] = line;
      continue;
    }
    const now = String(data[field] ?? "").trim();
    if (!value) {
      if (stale(name, now)) patch[field] = "";
      continue;
    }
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

/**
 * "文库编目: 9.2；索书号: 中科院 1区" for what the user is told, in Chinese as the command line's other words for the user
 * (the values as written); of Extra, its lines of these; a field cleared, 清空.
 */
export const metricWords = (fields: Record<string, string>): string =>
  Object.entries(fields).map(([field, value]) => {
    const said = field === "extra" ? value.split("\n").filter((line) => METRIC_LINE.test(line)).join(" / ") : value;
    return `${FIELD_NAMES[field as MetricField] ?? field}: ${said || "清空"}`;
  }).join("；");
