import type { WindowLanguage } from "../../infrastructure/school/index.js";
import { type JournalMetricsRow } from "../journal-metrics/index.js";
import { type ZoteroClient } from "./ZoteroClient.js";
import type { ZoteroObject } from "./types.js";
export declare const METRICS: readonly ["impact", "zone", "citations"];
export type MetricName = (typeof METRICS)[number];
/** The zone of which table: JCR's quartiles first (what users abroad know), then 中科院's two and 新锐分区 (Zotero One's). */
export declare const ZONE_TABLES: readonly ["jcr", "cas_upgraded", "cas_base", "xr"];
export type ZoneTable = (typeof ZONE_TABLES)[number];
/** The fields a journal article has and seldom uses: where the user may put them. */
export declare const METRIC_FIELDS: readonly ["libraryCatalog", "callNumber", "archive", "archiveLocation", "rights", "extra"];
export type MetricField = (typeof METRIC_FIELDS)[number];
export interface MetricSettings {
    on: boolean;
    zone: ZoneTable;
    fields: Record<MetricName, MetricField>;
    /** The zone's words' language: Zotero's (zoteroLanguage.ts). */
    language: WindowLanguage;
}
/** Zotero's own names of the fields (its Chinese interface), and of the tables, for what the user is told. */
export declare const FIELD_NAMES: Readonly<Record<MetricField, string>>;
export declare const ZONE_NAMES: Readonly<Record<ZoneTable, string>>;
export declare const DEFAULT_METRIC_FIELDS: Readonly<Record<MetricName, MetricField>>;
/**
 * The user's choice. The zone not set: JCR's quartiles (the settings window saves a zone of its own as the switch is
 * turned on). Two of them in one field other than Extra (a config edited by hand): the usual fields for all three.
 */
export declare function metricSettings(): MetricSettings & {
    zoneSet: boolean;
};
/**
 * Each value found, "" for one looked up and not known, none for one not looked up or whose lookup failed.
 * ``chineseCore``: the zone's value is a Chinese journal's core lists (its line of Extra is named so).
 */
export interface MetricValues {
    impact?: string;
    zone?: string;
    citations?: string;
    chineseCore?: boolean;
}
export interface MetricSources {
    /** EasyScholar's rows for these journals; undefined when it cannot be asked (no key). */
    journals?: (names: string[]) => Promise<JournalMetricsRow[] | undefined>;
    /** How many works cite this DOI; undefined when it cannot be told. */
    citations?: (doi: string) => Promise<number | undefined>;
}
/** "9.2", the number alone (its quartile is the zone's); "" with none. */
export declare function impactText(core: JournalMetricsRow["core"]): string;
/**
 * "Q1" of JCR in every language; of a Chinese table its zone in the language's words, with a CCF rank after it for a
 * journal CCF ranks too: "中科院 1区", "中科院基础版 2区（CCF B）", "Xinrui Zone 1" (zoneWords); "" when the
 * table has no zone for it, CCF rank or not.
 */
export declare function zoneText(core: JournalMetricsRow["core"], table: ZoneTable, language: WindowLanguage): string;
/**
 * What each journal article would get: the values found, "" for those not known (a lookup that failed gives nothing).
 * ``citedBy``: citations known already, by item key (a CNKI article's, from its search record): no Crossref for those.
 */
export declare function lookMetrics(items: ZoteroObject[], settings: MetricSettings, sources?: MetricSources, citedBy?: ReadonlyMap<string, number>): Promise<Map<string, MetricValues>>;
/**
 * The fields to write: into empty ones only, or over what is there (overwrite); a line of Extra by its label. A value
 * not known ("") is written nowhere; overwriting, it clears what this file wrote for it before (stale) and leaves the
 * rest, its line of Extra taken out the same way.
 */
export declare function metricPatch(data: Record<string, unknown>, values: MetricValues, settings: MetricSettings, overwrite: boolean): Record<string, string>;
/**
 * Writes them into one item as it is now (read again: a plugin such as Zotero One may have filled the fields a moment
 * ago), and once more if Zotero says the item changed meanwhile. Gives the fields written; none when nothing was to.
 */
export declare function applyMetrics(client: ZoteroClient, key: string, values: MetricValues, settings: MetricSettings, overwrite: boolean): Promise<Record<string, string>>;
/**
 * "文库编目: 9.2；索书号: 中科院 1区" for what the user is told, in Chinese as the command line's other words for the user
 * (the values as written); of Extra, its lines of these; a field cleared, 清空.
 */
export declare const metricWords: (fields: Record<string, string>) => string;
//# sourceMappingURL=metrics.d.ts.map