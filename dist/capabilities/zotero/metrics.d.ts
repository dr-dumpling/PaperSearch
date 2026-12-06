import type { JournalMetricsRow } from "../journal-metrics/types.js";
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
/** ``chineseCore``: the zone's value is a Chinese journal's core lists (its line of Extra is named so). */
export interface MetricValues {
    impact?: string;
    zone?: string;
    citations?: string;
    chineseCore?: boolean;
}
/** The Chinese core lists EasyScholar names a journal in, in their usual order: "北大核心；CSSCI；CSCD；科技核心"; "" for none. */
export declare function chineseCoreText(core: JournalMetricsRow["core"]): string;
export interface MetricSources {
    /** EasyScholar's rows for these journals; undefined when it cannot be asked (no key). */
    journals?: (names: string[]) => Promise<JournalMetricsRow[] | undefined>;
    /** How many works cite this DOI; undefined when it cannot be told. */
    citations?: (doi: string) => Promise<number | undefined>;
}
/** "9.2 (Q1)"; "9.2" with no quartile; "0" with no impact factor. */
export declare function impactText(core: JournalMetricsRow["core"]): string;
/** "Q1" of JCR; "1" of a Chinese table, "2 (CCF B)" for a journal CCF ranks too; "0" when the table has no zone for it. */
export declare function zoneText(core: JournalMetricsRow["core"], table: ZoneTable): string;
/**
 * What each journal article would get: the values that could be found (a lookup that failed gives nothing, not "0").
 * ``citedBy``: citations known already, by item key (a CNKI article's, from its search record): no Crossref for those.
 */
export declare function lookMetrics(items: ZoteroObject[], settings: MetricSettings, sources?: MetricSources, citedBy?: ReadonlyMap<string, number>): Promise<Map<string, MetricValues>>;
/** The fields to write: into empty ones only, or over what is there (overwrite); a line of Extra by its label. */
export declare function metricPatch(data: Record<string, unknown>, values: MetricValues, settings: MetricSettings, overwrite: boolean): Record<string, string>;
/**
 * Writes them into one item as it is now (read again: a plugin such as Zotero One may have filled the fields a moment
 * ago), and once more if Zotero says the item changed meanwhile. Gives the fields written; none when nothing was to.
 */
export declare function applyMetrics(client: ZoteroClient, key: string, values: MetricValues, settings: MetricSettings, overwrite: boolean): Promise<Record<string, string>>;
/** "文库编目: 9.2 (Q1)；索书号: 1" for what the user is told; of Extra, its lines of these. */
export declare const metricWords: (fields: Record<string, string>) => string;
//# sourceMappingURL=metrics.d.ts.map