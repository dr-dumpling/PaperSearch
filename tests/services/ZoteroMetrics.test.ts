import { afterEach, beforeEach, describe, expect, it } from "@jest/globals";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { JournalMetricsRow } from "../../src/capabilities/journal-metrics/types.js";
import { ZoteroClient } from "../../src/capabilities/zotero/ZoteroClient.js";
import { zoteroState, zoteroStateText } from "../../src/capabilities/zotero/app.js";
import { editZotero } from "../../src/capabilities/zotero/edit.js";
import { applyMetrics, impactText, lookMetrics, metricPatch, metricSettings, zoneText, type MetricSettings, type MetricSources, type ZoneTable } from "../../src/capabilities/zotero/metrics.js";
import { chineseCoreText, ownZone, TABLE_WORDS, zoneWords, type ChineseTable } from "../../src/capabilities/zotero/zoneWords.js";
import { WINDOW_LANGUAGES, type WindowLanguage } from "../../src/infrastructure/school/index.js";
import { zoteroProfileRoot } from "../../src/capabilities/zotero/zoteroLanguage.js";
import { saveToZotero } from "../../src/capabilities/zotero/save.js";
import { startFakeZotero, type FakeZotero } from "../helpers/fakeZotero.js";

const ORIGINAL_ENV = { ...process.env };
let zotero: FakeZotero;
let client: ZoteroClient;

/** The usual places (where the Zotero One plugin puts them), and the zone of 中科院's upgraded table. */
const SETTINGS: MetricSettings = { on: true, zone: "cas_upgraded", fields: { impact: "libraryCatalog", zone: "callNumber", citations: "archiveLocation" },
  language: "zh" };

/** EasyScholar as it answered for these journals on 2026-12-01; unknown ones not found, "Broken" an error. */
const ROWS: Record<string, JournalMetricsRow["core"]> = {
  "genome biology": { impact_factor: "9.2", jcr_quartile: "Q1", cas_upgraded: "生物学1区", cas_base: "生物1区", xr: "生物学1区" },
  "plos computational biology": { impact_factor: "3.6", jcr_quartile: "Q1", cas_upgraded: "生物学2区", cas_base: "生物2区", xr: "生物学2区", ccf: "B" },
  "physical therapy": { impact_factor: "3.3", jcr_quartile: "Q1", cas_upgraded: "医学3区", cas_base: "医学3区", xr: "医学2区" },
  // Chinese journals as EasyScholar answered for them on 2026-12-06: their core lists, no impact factor or zone.
  "中药新药与临床药理": { pku: "1", cscd: "核心库", china_st_core: "中国科技核心期刊" },
  "心理学报": { pku: "1", cssci: "CSSCI", cscd: "核心库", china_st_core: "中国科技核心期刊" },
  "中国医药": { china_st_core: "中国科技核心期刊" },
};
const asked: string[][] = [];
const SOURCES: MetricSources = {
  journals: async (names) => {
    asked.push(names);
    return names.map((journal) => (journal === "Broken" ? { journal, status: "error", source: "easyScholar", core: {} }
      : ROWS[journal.toLowerCase()] ? { journal, status: "found", source: "easyScholar", core: ROWS[journal.toLowerCase()] }
        : { journal, status: "not_found", source: "easyScholar", core: {} }));
  },
  citations: async (doi) => ({ "10.1186/s13059-014-0550-8": 95616, "10.1371/journal.pcbi.1005510": 394 } as Record<string, number>)[doi],
};

const article = (title: string, journal: string, doi: string, extra: Record<string, string> = {}) =>
  zotero.addItem({ itemType: "journalArticle", title, publicationTitle: journal, DOI: doi, ...extra });

/** Zotero's profile, in a home of the test's own: the language the user picked in Zotero's settings. */
const zoteroSpeaks = (locale: string) => {
  const root = zoteroProfileRoot();
  mkdirSync(join(root, "Profiles", "test.default"), { recursive: true });
  writeFileSync(join(root, "profiles.ini"), "[General]\nStartWithLastProfile=1\n\n[Profile0]\nName=default\nIsRelative=1\nPath=Profiles/test.default\nDefault=1\n");
  writeFileSync(join(root, "Profiles", "test.default", "prefs.js"), `user_pref("intl.locale.requested", "${locale}");\n`);
};

/** The backend's settings, where the windows' language is saved: in a folder of the test's own. */
const backendConfig = () => join(process.env.XDG_DATA_HOME!, "paper-search-cli", "school", "config.json");
const saveLanguage = (text: string) => {
  mkdirSync(join(process.env.XDG_DATA_HOME!, "paper-search-cli", "school"), { recursive: true });
  writeFileSync(backendConfig(), text);
};

beforeEach(async () => {
  process.env.PAPER_SEARCH_CONFIG_FILE = join(mkdtempSync(join(tmpdir(), "zotero-metrics-")), "config.json");
  process.env.XDG_DATA_HOME = mkdtempSync(join(tmpdir(), "zotero-metrics-data-"));
  process.env.HOME = mkdtempSync(join(tmpdir(), "zotero-metrics-home-"));
  process.env.APPDATA = join(process.env.HOME, "AppData", "Roaming");
  zoteroSpeaks("zh-CN");
  for (const key of Object.keys(process.env)) if (key.startsWith("PAPER_SEARCH_ZOTERO_") && key !== "PAPER_SEARCH_ZOTERO_URL" && key !== "PAPER_SEARCH_ZOTERO_EXECUTABLE") delete process.env[key];
  delete process.env.EASYSCHOLAR_KEY;
  asked.length = 0;
  zotero = await startFakeZotero();
  client = new ZoteroClient({ url: zotero.url });
});
afterEach(async () => {
  await zotero.close();
  process.env = { ...ORIGINAL_ENV };
});

describe("a journal's metrics, one value a field", () => {
  it("says the impact factor's number alone, and the zone with its table's name", () => {
    const plos = ROWS["plos computational biology"], pt = ROWS["physical therapy"];
    expect(impactText(ROWS["genome biology"])).toBe("9.2");
    expect(impactText({ impact_factor: " 4.1 ", ssci_quartile: "q2" })).toBe("4.1");
    expect(impactText({ cas_upgraded: "医学3区" })).toBe("");  // known, with no impact factor (Journal of ISAKOS)
    expect(impactText({ impact_factor: "0" })).toBe("");
    // Each table: JCR's quartile (a social-science journal's SSCI one), 中科院's upgraded and basic tables, 新锐.
    expect(zoneText(pt, "jcr", "zh")).toBe("Q1");
    expect(zoneText({ impact_factor: "4.1", ssci_quartile: "q2" }, "jcr", "zh")).toBe("Q2");
    expect(zoneText(pt, "cas_upgraded", "zh")).toBe("中科院 3区");
    expect(zoneText(pt, "cas_base", "zh")).toBe("中科院基础版 3区");
    expect(zoneText(pt, "xr", "zh")).toBe("新锐 2区");
    // A journal CCF ranks too: its rank after a Chinese table's zone; JCR's quartile alone.
    expect(zoneText(plos, "cas_upgraded", "zh")).toBe("中科院 2区（CCF B）");
    expect(zoneText(plos, "cas_base", "zh")).toBe("中科院基础版 2区（CCF B）");
    expect(zoneText(plos, "xr", "zh")).toBe("新锐 2区（CCF B）");
    expect(zoneText(plos, "jcr", "zh")).toBe("Q1");
    // No zone in the table chosen: not known, CCF rank or not.
    expect(zoneText({ cas_upgraded: "医学3区" }, "xr", "zh")).toBe("");
    expect(zoneText({ ccf: "B" }, "cas_upgraded", "zh")).toBe("");
    expect(zoneText({}, "jcr", "zh")).toBe("");
  });

  it("fills empty fields only, or writes over them; on lines of Extra by their name, the same value after it", () => {
    const values = { impact: "9.2", zone: "中科院 1区", citations: "95616" };
    expect(metricPatch({ libraryCatalog: "PubMed", callNumber: "", archiveLocation: "  " }, values, SETTINGS, false))
      .toEqual({ callNumber: "中科院 1区", archiveLocation: "95616" });
    expect(metricPatch({ libraryCatalog: "PubMed", callNumber: "中科院 1区" }, values, SETTINGS, true)).toEqual({ libraryCatalog: "9.2", archiveLocation: "95616" });
    expect(metricPatch({}, {}, SETTINGS, true)).toEqual({});
    // Written in Zotero One's words before 2026-12-09: a save leaves them, the metrics action writes the new ones.
    const old = { libraryCatalog: "9.2 (Q1)", callNumber: "1", archiveLocation: "95616 citation(s)" };
    expect(metricPatch(old, values, SETTINGS, false)).toEqual({});
    expect(metricPatch(old, values, SETTINGS, true)).toEqual({ libraryCatalog: "9.2", callNumber: "中科院 1区", archiveLocation: "95616" });
    const intoExtra: MetricSettings = { ...SETTINGS, zone: "jcr", fields: { impact: "extra", zone: "extra", citations: "rights" } };
    expect(metricPatch({ extra: "PMID: 1\nImpact factor: 8.0" }, { ...values, zone: "Q1" }, intoExtra, false))
      .toEqual({ extra: "PMID: 1\nImpact factor: 8.0\nJCR quartile: Q1", rights: "95616" });
    expect(metricPatch({ extra: "PMID: 1\nImpact factor: 8.0 (Q1)" }, { impact: "9.2" }, intoExtra, true)).toEqual({ extra: "PMID: 1\nImpact factor: 9.2" });
    // Each table's line: its label, then the zone as a field of its own has it.
    const lines = (zone: ZoneTable, value: string) => metricPatch({}, { impact: "9.2", zone: value, citations: "95616" },
      { ...SETTINGS, zone, fields: { impact: "extra", zone: "extra", citations: "extra" } }, false).extra;
    expect(lines("cas_upgraded", "中科院 1区")).toBe("Impact factor: 9.2\nCAS zone: 中科院 1区\nCitations: 95616");
    expect(lines("cas_base", "中科院基础版 1区")).toBe("Impact factor: 9.2\nCAS zone (basic): 中科院基础版 1区\nCitations: 95616");
    expect(lines("xr", "新锐 2区（CCF B）")).toBe("Impact factor: 9.2\nXR zone: 新锐 2区（CCF B）\nCitations: 95616");
  });

  it("looks each journal up once: one EasyScholar does not know not known, one it failed on not looked up", async () => {
    const genome = article("DESeq2", "Genome Biology", "10.1186/s13059-014-0550-8");
    const twin = article("Another", "Genome Biology", "10.1000/x");
    const unknown = article("Odd", "Journal of Nowhere", "10.1000/y");
    const broken = article("Broken", "Broken", "10.1000/z");
    const book = zotero.addItem({ itemType: "book", title: "A book" });
    const items = await Promise.all([genome, twin, unknown, broken, book].map((key) => client.readJson<{ key: string; version: number; data: Record<string, unknown> }>(`/items/${key}`)));
    const values = await lookMetrics(items as never, SETTINGS, SOURCES);
    expect(asked).toEqual([["Genome Biology", "Journal of Nowhere", "Broken"]]);
    expect(values.get(genome)).toEqual({ impact: "9.2", zone: "中科院 1区", citations: "95616" });
    expect(values.get(twin)).toEqual({ impact: "9.2", zone: "中科院 1区" });
    expect(values.get(unknown)).toEqual({ impact: "", zone: "" });
    expect(values.get(broken)).toEqual({});
    expect(values.has(book)).toBe(false);
    // No EasyScholar key: the citations only; a journal not looked up is not "not known".
    const keyless = await lookMetrics(items as never, SETTINGS, { ...SOURCES, journals: async () => undefined });
    expect(keyless.get(genome)).toEqual({ citations: "95616" });
    expect(keyless.get(unknown)).toEqual({});
  });

  it("writes a Chinese journal's core lists in the zone's place", async () => {
    expect(chineseCoreText(ROWS["心理学报"], "zh")).toBe("北大核心；CSSCI；CSCD；科技核心");
    expect(chineseCoreText({ pku: "1", cscd: "扩展库", cssci: "CSSCI扩展版" }, "zh")).toBe("北大核心；CSSCI（扩展版）；CSCD（扩展库）");
    expect(chineseCoreText({ impact_factor: "3.1" }, "zh")).toBe("");
    const tcm = article("独活寄生汤", "中药新药与临床药理", "10.19378/x");
    const general = article("温补法", "中国医药", "");
    const none = article("线粒体", "甘肃科技", "");
    const items = await Promise.all([tcm, general, none].map((key) => client.readJson<{ key: string; version: number; data: Record<string, unknown> }>(`/items/${key}`)));
    // A CNKI article's citations as CNKI counted them: no Crossref asked for it.
    const values = await lookMetrics(items as never, SETTINGS, SOURCES, new Map([[tcm, 3], [general, 0]]));
    expect(values.get(tcm)).toEqual({ impact: "", zone: "北大核心；CSCD；科技核心", chineseCore: true, citations: "3" });
    expect(values.get(general)).toEqual({ impact: "", zone: "科技核心", chineseCore: true, citations: "0" });
    // Known to no list: not known, as an English journal EasyScholar does not know.
    expect(values.get(none)).toEqual({ impact: "", zone: "" });
    expect(metricPatch({}, values.get(none)!, SETTINGS, false)).toEqual({});
    expect(metricPatch({}, values.get(tcm)!, SETTINGS, false)).toEqual({ callNumber: "北大核心；CSCD；科技核心", archiveLocation: "3" });
    const intoExtra: MetricSettings = { ...SETTINGS, fields: { impact: "libraryCatalog", zone: "extra", citations: "archiveLocation" } };
    expect(metricPatch({}, values.get(tcm)!, intoExtra, false).extra).toBe("Chinese core: 北大核心；CSCD；科技核心");
  });

  it("never puts Crossref's count over a CNKI article's: 更新指标 has no CNKI count to give, so it leaves it", async () => {
    const fromCnki = article("独活寄生汤", "中药新药与临床药理", "10.19378/a", { url: "https://link.cnki.net/doi/10.19378/a" });
    const byDoi = article("另一篇", "中药新药与临床药理", "10.19378/b", { url: "https://doi.org/10.19378/b" });
    const items = await Promise.all([fromCnki, byDoi].map((key) => client.readJson<{ key: string; version: number; data: Record<string, unknown> }>(`/items/${key}`)));
    const crossref: string[] = [];
    const values = await lookMetrics(items as never, SETTINGS, { ...SOURCES, citations: async (doi) => { crossref.push(doi); return 7; } });
    expect(crossref).toEqual(["10.19378/b"]);
    expect(values.get(fromCnki)).toEqual({ impact: "", zone: "北大核心；CSCD；科技核心", chineseCore: true });
    expect(values.get(byDoi)).toEqual({ impact: "", zone: "北大核心；CSCD；科技核心", chineseCore: true, citations: "7" });
    // Saved from a CNKI search, its count is CNKI's.
    expect((await lookMetrics(items as never, SETTINGS, SOURCES, new Map([[fromCnki, 4]]))).get(fromCnki)?.citations).toBe("4");
  });

  it("takes the user's choice from the config, the usual fields when two share one", () => {
    expect(metricSettings()).toEqual({ on: false, zone: "jcr", zoneSet: false, fields: { impact: "libraryCatalog", zone: "callNumber", citations: "archiveLocation" }, language: "zh" });
    process.env.PAPER_SEARCH_ZOTERO_METRICS = "true";
    process.env.PAPER_SEARCH_ZOTERO_ZONE = "xr";
    process.env.PAPER_SEARCH_ZOTERO_IMPACT_FIELD = "extra";
    process.env.PAPER_SEARCH_ZOTERO_CITATIONS_FIELD = "extra";
    expect(metricSettings()).toMatchObject({ on: true, zone: "xr", zoneSet: true, fields: { impact: "extra", zone: "callNumber", citations: "extra" } });
    process.env.PAPER_SEARCH_ZOTERO_IMPACT_FIELD = "callNumber";
    expect(metricSettings().fields).toEqual({ impact: "libraryCatalog", zone: "callNumber", citations: "archiveLocation" });
    process.env.PAPER_SEARCH_ZOTERO_ZONE = "nonsense";
    expect(metricSettings()).toMatchObject({ zone: "jcr", zoneSet: false });
  });

  it("is in Zotero's state: the switch, the zone only when chosen, the fields, and whether EasyScholar can be asked", async () => {
    process.env.PAPER_SEARCH_ZOTERO_URL = zotero.url;
    expect((await zoteroState()).metrics).toEqual({ on: false, fields: { impact: "libraryCatalog", zone: "callNumber", citations: "archiveLocation" } });
    process.env.PAPER_SEARCH_ZOTERO_METRICS = "true";
    process.env.PAPER_SEARCH_ZOTERO_ZONE = "cas_upgraded";
    const state = await zoteroState();
    expect(state).toMatchObject({ easyscholar: false, metrics: { on: true, zone: "cas_upgraded" } });
    expect(zoteroStateText(state)).toContain("影响因子、中文核心和被引次数：开（影响因子写到文库编目；中科院升级版和中文核心写到索书号；被引次数写到档案编号；没填 EasyScholar key，只写被引次数）");
    process.env.EASYSCHOLAR_KEY = "test-key";
    expect((await zoteroState()).easyscholar).toBe(true);
  });
});

describe("not known is empty", () => {
  const unknown = { impact: "", zone: "" };
  const intoExtra: MetricSettings = { ...SETTINGS, fields: { impact: "extra", zone: "extra", citations: "extra" } };

  it("is written nowhere by a save, whatever is there", () => {
    expect(metricPatch({}, unknown, SETTINGS, false)).toEqual({});
    expect(metricPatch({ libraryCatalog: "0", callNumber: "0" }, unknown, SETTINGS, false)).toEqual({});
    expect(metricPatch({ extra: "Impact factor: 0" }, unknown, intoExtra, false)).toEqual({});
  });

  it("clears, writing anew, the 0 of before and a zone of its own in any language; leaves what the user typed", () => {
    expect(metricPatch({ libraryCatalog: "0", callNumber: "0", archiveLocation: "0" }, { ...unknown, citations: "0" }, SETTINGS, true))
      .toEqual({ libraryCatalog: "", callNumber: "" });  // no citations is a count: 0 stays
    for (const own of ["Q2", "中科院 1区", "中科院基础版 2区（CCF B）", "新銳 2區", "CAS Zone 2", "CAS Basic Zone 1 (CCF A)", "中国科学院 3区",
      "中国科学院基礎版 1区", "신예 2분위 (CCF B)", "CAS 기초판 4분위", "Xinrui zone 4", "CAS base zone 1", "1", "2 (CCF B)",
      "北大核心；CSCD；科技核心", "北大核心, CSSCI（擴展版）"]) {
      expect(metricPatch({ callNumber: own }, unknown, SETTINGS, true)).toEqual({ callNumber: "" });
    }
    // Typed by the user: left, as is a number in the impact factor's field (only its 0 is this file's).
    expect(metricPatch({ libraryCatalog: "9.2", callNumber: "see the notes" }, unknown, SETTINGS, true)).toEqual({});
    expect(metricPatch({ callNumber: "Q5" }, unknown, SETTINGS, true)).toEqual({});
    // Lines of Extra: its own ones taken out, the user's kept.
    expect(metricPatch({ extra: "PMID: 1\nImpact factor: 0\nCAS zone: 0\nCitations: 3" }, unknown, intoExtra, true))
      .toEqual({ extra: "PMID: 1\nCitations: 3" });
    expect(metricPatch({ extra: "Impact factor: see JCR\nChinese core: 北大核心；CSCD" }, unknown, intoExtra, true))
      .toEqual({ extra: "Impact factor: see JCR" });
    // A lookup that failed: nothing touched.
    expect(metricPatch({ libraryCatalog: "0", callNumber: "0", extra: "Impact factor: 0" }, {}, { ...SETTINGS }, true)).toEqual({});
  });

  it("by the metrics action: an unknown journal's old 0s cleared and said so; then nothing found", async () => {
    const odd = article("Odd", "Journal of Nowhere", "10.1000/y", { libraryCatalog: "0", callNumber: "0", extra: "PMID: 7" });
    const listed = await editZotero(client, { action: "metrics", items: [odd], dryRun: true, metricSettings: SETTINGS, metricSources: SOURCES });
    expect(listed.changes[0].change).toBe("文库编目: 清空；索书号: 清空");
    await editZotero(client, { action: "metrics", items: [odd], metricSettings: SETTINGS, metricSources: SOURCES });
    expect(zotero.items.get(odd)!.data).toMatchObject({ libraryCatalog: "", callNumber: "", extra: "PMID: 7" });
    expect((await editZotero(client, { action: "metrics", items: [odd], metricSettings: SETTINGS, metricSources: SOURCES })).changes[0].change).toBe("nothing found");
  });
});

describe("the zone in Zotero's language", () => {
  const capsule = (language: string) => JSON.parse(readFileSync(`school/paper_search_school/assets/capsule_${language}.json`, "utf8")) as
    { exact: Record<string, string>; chars?: Record<string, string> };
  const hant = capsule("zh-Hant");
  const toHant = (text: string) => hant.exact[text] ?? [...text].map((c) => hant.chars?.[c] ?? c).join("");
  // Characters only Simplified Chinese writes (school/tests/test_i18n.py's SIMPLIFIED_ONLY, and the tables' own).
  const SIMPLIFIED_ONLY = new Set("设载这们么个从为间开关页门题无还让该应网击查找进务错误说请轻见单时长发变选认样储读删钮译显图码复择优试权锐础级");
  const TABLES: ChineseTable[] = ["cas_upgraded", "cas_base", "xr"];
  const pt = ROWS["physical therapy"], plos = ROWS["plos computational biology"];

  it("names a Chinese table by Chinese's short word in every language, by the window's rules for its characters", () => {
    expect(TABLE_WORDS.zh).toEqual({ cas_upgraded: "中科院", cas_base: "中科院基础版", xr: "新锐" });
    for (const table of TABLES) {
      expect(TABLE_WORDS["zh-Hant"][table]).toBe(toHant(TABLE_WORDS.zh[table]));
      expect([...TABLE_WORDS.ja[table]].filter((c) => SIMPLIFIED_ONLY.has(c))).toEqual([]);
      for (const language of ["en", "ko", "fr"] as const) expect(TABLE_WORDS[language][table]).not.toMatch(/\p{Script=Han}/u);
    }
  });

  it("writes each table's zone, with a CCF rank in the language's brackets; JCR's Q1 in all", () => {
    const expected: Record<WindowLanguage, [string, string, string, string]> = {
      zh: ["中科院 3区", "中科院基础版 3区", "新锐 2区", "中科院 2区（CCF B）"],
      "zh-Hant": ["中科院 3區", "中科院基礎版 3區", "新銳 2區", "中科院 2區（CCF B）"],
      en: ["CAS Zone 3", "CAS Basic Zone 3", "Xinrui Zone 2", "CAS Zone 2 (CCF B)"],
      ja: ["中国科学院 3区", "中国科学院基礎版 3区", "新鋭 2区", "中国科学院 2区 (CCF B)"],
      ko: ["CAS 3분위", "CAS 기초판 3분위", "신예 2분위", "CAS 2분위 (CCF B)"],
      fr: ["CAS zone 3", "CAS base zone 3", "Xinrui zone 2", "CAS zone 2 (CCF B)"],
    };
    expect(Object.keys(expected)).toEqual([...WINDOW_LANGUAGES]);
    for (const language of WINDOW_LANGUAGES) {
      expect([zoneText(pt, "cas_upgraded", language), zoneText(pt, "cas_base", language), zoneText(pt, "xr", language),
        zoneText(plos, "cas_upgraded", language)]).toEqual(expected[language]);
      expect(zoneText(pt, "jcr", language)).toBe("Q1");
      // Traditional Chinese turns the Chinese one's characters, as the window does.
      if (language === "zh-Hant") for (const table of TABLES) expect(zoneWords(table, "1", "", language)).toBe(toHant(zoneWords(table, "1", "", "zh")));
      // Japanese has no character only Simplified Chinese uses; Korean and French no Han character (the window's rule).
      if (language === "ja") for (const text of expected[language]) expect([...text].filter((c) => SIMPLIFIED_ONLY.has(c))).toEqual([]);
      if (language === "ko" || language === "fr") for (const text of expected[language]) expect(text).not.toMatch(/\p{Script=Han}/u);
      for (const text of expected[language]) expect(ownZone(text)).toBe(true);
    }
  });

  it("keeps the core lists' names, turned in Traditional Chinese, with each language's mark between them", () => {
    const listedIn = (language: WindowLanguage) => chineseCoreText({ pku: "1", cssci: "CSSCI扩展版", cscd: "扩展库", china_st_core: "1" }, language);
    expect(listedIn("zh")).toBe("北大核心；CSSCI（扩展版）；CSCD（扩展库）；科技核心");
    expect(listedIn("zh-Hant")).toBe(toHant("北大核心；CSSCI（扩展版）；CSCD（扩展库）；科技核心"));
    expect(listedIn("zh-Hant")).toBe("北大核心；CSSCI（擴展版）；CSCD（擴展庫）；科技核心");
    expect(listedIn("ja")).toBe("北大核心、CSSCI（扩展版）、CSCD（扩展库）、科技核心");
    for (const language of ["en", "ko", "fr"] as const) expect(listedIn(language)).toBe("北大核心, CSSCI（扩展版）, CSCD（扩展库）, 科技核心");
    for (const language of WINDOW_LANGUAGES) expect(ownZone(listedIn(language))).toBe(true);
  });

  it("is the language Zotero shows; the windows' when Zotero speaks another (zoteroLanguage.ts, ZoteroLanguage.test.ts)", () => {
    saveLanguage(JSON.stringify({ progress_language: "ko", school_name: "红木兰大学" }));
    expect(metricSettings().language).toBe("zh");  // beforeEach: Zotero in Simplified Chinese
    const zotero: [string, WindowLanguage][] = [["zh-TW", "zh-Hant"], ["en-US", "en"], ["ja", "ja"], ["ko-KR", "ko"], ["fr-FR", "fr"], ["zh-CN", "zh"]];
    expect(zotero.map(([, language]) => language).sort()).toEqual([...WINDOW_LANGUAGES].sort());
    for (const [locale, language] of zotero) {
      zoteroSpeaks(locale);
      expect(metricSettings().language).toBe(language);
    }
    zoteroSpeaks("de-DE");
    expect(metricSettings().language).toBe("ko");
  });

  it("is looked up in it, and a rewrite puts it over a zone written in another language", async () => {
    const pt2 = article("PT", "Physical Therapy", "10.1093/ptj/pzae007", { callNumber: "中国科学院 3区" });
    const korean: MetricSettings = { ...SETTINGS, language: "ko" };
    const items = [await client.readJson<{ key: string; version: number; data: Record<string, unknown> }>(`/items/${pt2}`)];
    expect((await lookMetrics(items as never, korean, SOURCES)).get(pt2)).toEqual({ impact: "3.3", zone: "CAS 3분위" });
    const english: MetricSettings = { ...SETTINGS, language: "en" };
    await editZotero(client, { action: "metrics", items: [pt2], metricSettings: english, metricSources: SOURCES });
    expect(zotero.items.get(pt2)!.data.callNumber).toBe("CAS Zone 3");
    // The table changed to one without the journal: the zone of its own, in English now, cleared.
    const noZone: MetricSources = { ...SOURCES, journals: async (names) => names.map((journal) => ({ journal, status: "found", source: "easyScholar", core: { impact_factor: "3.3" } })) };
    await editZotero(client, { action: "metrics", items: [pt2], metricSettings: { ...english, zone: "xr" }, metricSources: noZone });
    expect(zotero.items.get(pt2)!.data).toMatchObject({ libraryCatalog: "3.3", callNumber: "" });
  });
});

describe("the metrics written", () => {
  it("into the empty fields of the items a save makes or finds, when the switch is on", async () => {
    // Already there, its 文库编目 used by Zotero's connector: that one stays.
    const there = article("Good enough practices", "PLOS Computational Biology", "10.1371/journal.pcbi.1005510", { libraryCatalog: "DOI.org (Crossref)" });
    const metadata = async () => ({ itemType: "journalArticle", title: "DESeq2", publicationTitle: "Genome Biology", DOI: "10.1186/s13059-014-0550-8" });
    const options = { dois: ["10.1186/s13059-014-0550-8", "10.1371/journal.pcbi.1005510"], metadata, metrics: true, metricSettings: SETTINGS, metricSources: SOURCES };
    const listed = await saveToZotero(client, { ...options, dryRun: true });
    expect(listed.summary).toContain("  写入影响因子、分区和被引次数（只填空着的字段）");
    expect(asked).toEqual([]);  // listing looks nothing up

    const saved = await saveToZotero(client, options);
    const made = saved.rows.find((row) => row.kind === "new")!.item!;
    expect(zotero.items.get(made)!.data).toMatchObject({ libraryCatalog: "9.2", callNumber: "中科院 1区", archiveLocation: "95616" });
    expect(zotero.items.get(there)!.data).toMatchObject({ libraryCatalog: "DOI.org (Crossref)", callNumber: "中科院 2区（CCF B）", archiveLocation: "394" });
    expect(saved.written).toMatchObject({ created: 1, metrics: 2 });
    expect(saved.summary).toContain("  写入影响因子、分区和被引次数 2 篇");
    expect(saved.rows.find((row) => row.item === there)!.notes).toContain("写入 索书号: 中科院 2区（CCF B）；档案编号: 394");

    // Saved again: everything filled already, nothing written.
    const again = await saveToZotero(client, options);
    expect(again.written).toMatchObject({ created: 0, metrics: 0 });
  });

  it("into the item as it is now: one a plugin changed a moment ago is read again, and what it filled is kept", async () => {
    const key = article("DESeq2", "Genome Biology", "10.1186/s13059-014-0550-8");
    // Zotero One fills 文库编目 between PaperSearch's read and its write: Zotero answers 412, the item is read again.
    const read = client.readJson.bind(client);
    let reads = 0;
    client.readJson = (async (path: string, query?: Record<string, string>) => {
      const answer = await read(path, query);
      if (path === `/items/${key}` && ++reads === 1) {
        const stored = zotero.items.get(key)!;
        stored.data.libraryCatalog = "9.3 (Q1)";
        stored.version += 100;
      }
      return answer;
    }) as typeof client.readJson;
    const written = await applyMetrics(client, key, { impact: "9.2", zone: "中科院 1区" }, SETTINGS, false);
    expect(reads).toBe(2);
    expect(written).toEqual({ callNumber: "中科院 1区" });
    expect(zotero.items.get(key)!.data).toMatchObject({ libraryCatalog: "9.3 (Q1)", callNumber: "中科院 1区" });
  });

  it("not at all with the switch off", async () => {
    const metadata = async () => ({ itemType: "journalArticle", title: "DESeq2", publicationTitle: "Genome Biology", DOI: "10.1186/s13059-014-0550-8" });
    const saved = await saveToZotero(client, { dois: ["10.1186/s13059-014-0550-8"], metadata, metricSettings: SETTINGS, metricSources: SOURCES });
    expect(zotero.items.get(saved.rows[0].item!)!.data.libraryCatalog).toBeUndefined();
    expect(saved.written).not.toHaveProperty("metrics");
    expect(asked).toEqual([]);
  });

  it("anew by the metrics action: over what is there (Zotero One's old words too), for the items given or a collection's, listed first", async () => {
    const reviews = zotero.addCollection("Reviews");
    const one = article("DESeq2", "Genome Biology", "10.1186/s13059-014-0550-8", { libraryCatalog: "8.0 (Q1)", callNumber: "1", collections: [reviews] } as never);
    const two = article("PT", "Physical Therapy", "10.1093/ptj/pzae007", { collections: [reviews] } as never);
    zotero.addItem({ itemType: "note", parentItem: one, note: "<p>a note</p>" });
    const xr: MetricSettings = { ...SETTINGS, zone: "xr" };
    const listed = await editZotero(client, { action: "metrics", collection: "Reviews", dryRun: true, metricSettings: xr, metricSources: SOURCES });
    expect(listed.changes.map((change) => [change.key, change.change, change.done])).toEqual([
      [one, "文库编目: 9.2；索书号: 新锐 1区；档案编号: 95616", undefined],
      [two, "文库编目: 3.3；索书号: 新锐 2区", undefined],
    ]);
    expect(zotero.items.get(one)!.data.libraryCatalog).toBe("8.0 (Q1)");
    const done = await editZotero(client, { action: "metrics", items: [one], metricSettings: xr, metricSources: SOURCES });
    expect(done).toMatchObject({ changed: 1, failed: 0 });
    expect(zotero.items.get(one)!.data).toMatchObject({ libraryCatalog: "9.2", callNumber: "新锐 1区", archiveLocation: "95616" });
    expect((await editZotero(client, { action: "metrics", items: [one], metricSettings: xr, metricSources: SOURCES })).changes[0].change).toBe("already so");
  });
});
