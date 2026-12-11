/**
 * A journal's zone and Chinese core lists as written into a Zotero field, in Zotero's own language (zoteroLanguage.ts;
 * user, 2026-12-09: new features work in every interface language, and what goes into Zotero reads like the rest of
 * it). JCR's quartile is "Q1" in all of them.
 *
 * A Chinese table goes by a short word, then the zone: Chinese's short style (the user's example 中科院 1区,
 * 2026-12-09) in every language: the upgraded table by the academy's word alone, the basic one says so, 新锐分区 is
 * 新锐. Shorter than the settings window's names of the tables (capsule_<language>.json) on purpose: they are for a
 * Zotero column. Traditional Chinese turns the Chinese one's characters by the zh-Hant table, as the window does;
 * Japanese has no character only Simplified Chinese uses, Korean and French no Han character (the window's rules). A
 * CCF rank follows the zone in brackets, full-width only in Chinese.
 *
 * The core lists' names are proper names, in no table: kept in every language, their characters turned in
 * Traditional Chinese, with each language's mark between them (the window's: "、" in Japanese, ", " in English, Korean
 * and French; "；" in Chinese, 2026-12-06).
 */
import { type WindowLanguage } from "../../infrastructure/school/index.js";
import type { JournalMetricsRow } from "../journal-metrics/index.js";
export type ChineseTable = "cas_upgraded" | "cas_base" | "xr";
export declare const TABLE_WORDS: Readonly<Record<WindowLanguage, Readonly<Record<ChineseTable, string>>>>;
/** "中科院 1区", "CAS Zone 1", "新锐 2区（CCF B）", "Xinrui Zone 2 (CCF B)": zone ``n`` of a Chinese table, a CCF rank after it. */
export declare function zoneWords(table: ChineseTable, n: string, ccf: string, language: WindowLanguage): string;
/** EasyScholar's "0" is no listing. */
export declare const listed: (value: unknown) => string;
/** The Chinese core lists EasyScholar names a journal in, in their usual order: "北大核心；CSSCI；CSCD；科技核心"; "" for none. */
export declare function chineseCoreText(core: JournalMetricsRow["core"], language: WindowLanguage): string;
/**
 * A zone's field as this file writes it, in any language: a zone of any table, or a Chinese journal's core lists.
 * Such a value is cleared when the journal is looked up anew and has none (a value the user typed is left).
 */
export declare function ownZone(text: string): boolean;
//# sourceMappingURL=zoneWords.d.ts.map