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
import { WINDOW_LANGUAGES, type WindowLanguage } from "../../infrastructure/school/index.js";
import type { JournalMetricsRow } from "../journal-metrics/index.js";

export type ChineseTable = "cas_upgraded" | "cas_base" | "xr";
const CHINESE_TABLES: readonly ChineseTable[] = ["cas_upgraded", "cas_base", "xr"];

export const TABLE_WORDS: Readonly<Record<WindowLanguage, Readonly<Record<ChineseTable, string>>>> = {
  zh: { cas_upgraded: "中科院", cas_base: "中科院基础版", xr: "新锐" },
  "zh-Hant": { cas_upgraded: "中科院", cas_base: "中科院基礎版", xr: "新銳" },
  en: { cas_upgraded: "CAS", cas_base: "CAS Basic", xr: "Xinrui" },
  ja: { cas_upgraded: "中国科学院", cas_base: "中国科学院基礎版", xr: "新鋭" },
  ko: { cas_upgraded: "CAS", cas_base: "CAS 기초판", xr: "신예" },
  fr: { cas_upgraded: "CAS", cas_base: "CAS base", xr: "Xinrui" },
};

/** Zone ``n`` after the table's word; Korean says it as the window says 分区 (분위). */
const ZONE: Readonly<Record<WindowLanguage, (word: string, n: string) => string>> = {
  zh: (word, n) => `${word} ${n}区`,
  "zh-Hant": (word, n) => `${word} ${n}區`,
  en: (word, n) => `${word} Zone ${n}`,
  ja: (word, n) => `${word} ${n}区`,
  ko: (word, n) => `${word} ${n}분위`,
  fr: (word, n) => `${word} zone ${n}`,
};
const ccfWords = (rank: string, language: WindowLanguage): string =>
  (language === "zh" || language === "zh-Hant" ? `（CCF ${rank}）` : ` (CCF ${rank})`);

/** "中科院 1区", "CAS Zone 1", "新锐 2区（CCF B）", "Xinrui Zone 2 (CCF B)": zone ``n`` of a Chinese table, a CCF rank after it. */
export function zoneWords(table: ChineseTable, n: string, ccf: string, language: WindowLanguage): string {
  return ZONE[language](TABLE_WORDS[language][table], n) + (ccf ? ccfWords(ccf, language) : "");
}

/** EasyScholar's "0" is no listing. */
export const listed = (value: unknown): string => { const text = String(value ?? "").trim(); return text === "0" ? "" : text; };

/** The core lists' names in Traditional Chinese (the zh-Hant table's characters; a test keeps them so). */
const CORE_HANT: Readonly<Record<string, string>> = { "CSSCI（扩展版）": "CSSCI（擴展版）", "CSCD（扩展库）": "CSCD（擴展庫）" };
const CORE_NAMES = ["北大核心", "CSSCI", "CSSCI（扩展版）", "CSCD", "CSCD（扩展库）", "科技核心"];
const LIST_MARK: Readonly<Record<WindowLanguage, string>> = { zh: "；", "zh-Hant": "；", ja: "、", en: ", ", ko: ", ", fr: ", " };

/** The Chinese core lists EasyScholar names a journal in, in their usual order: "北大核心；CSSCI；CSCD；科技核心"; "" for none. */
export function chineseCoreText(core: JournalMetricsRow["core"], language: WindowLanguage): string {
  const cssci = listed(core.cssci), cscd = listed(core.cscd);
  return [
    listed(core.pku) ? "北大核心" : "",
    cssci ? (/扩展/.test(cssci) ? "CSSCI（扩展版）" : "CSSCI") : "",
    cscd ? (/扩展/.test(cscd) ? "CSCD（扩展库）" : "CSCD") : "",
    listed(core.china_st_core) ? "科技核心" : "",
  ].filter(Boolean).map((name) => (language === "zh-Hant" ? CORE_HANT[name] ?? name : name)).join(LIST_MARK[language]);
}

const escape = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** Every shape of zone this file writes, in every language (Chinese's since 2026-12-09), with a CCF rank or not; and
 * those before 0.9.2: "1", "2 (CCF B)". */
const OWN_ZONE = new RegExp(`^(?:Q[1-4]|[1-4](?: \\(CCF [A-Z]\\))?|${WINDOW_LANGUAGES.flatMap((language) => CHINESE_TABLES.map((table) =>
  `${escape(ZONE[language](TABLE_WORDS[language][table], "\u0000")).replace("\u0000", "[1-4]")}`
  + `(?:${escape(ccfWords("\u0000", language)).replace("\u0000", "[A-Z]")})?`)).join("|")})$`);
const OWN_CORE = new Set([...CORE_NAMES, ...Object.values(CORE_HANT)]);

/**
 * A zone's field as this file writes it, in any language: a zone of any table, or a Chinese journal's core lists.
 * Such a value is cleared when the journal is looked up anew and has none (a value the user typed is left).
 */
export function ownZone(text: string): boolean {
  return OWN_ZONE.test(text) || (text !== "" && text.split(/；|、|, /).every((name) => OWN_CORE.has(name)));
}
