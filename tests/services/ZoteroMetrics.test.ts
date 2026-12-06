import { afterEach, beforeEach, describe, expect, it } from "@jest/globals";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { JournalMetricsRow } from "../../src/capabilities/journal-metrics/types.js";
import { ZoteroClient } from "../../src/capabilities/zotero/ZoteroClient.js";
import { zoteroState, zoteroStateText } from "../../src/capabilities/zotero/app.js";
import { editZotero } from "../../src/capabilities/zotero/edit.js";
import { applyMetrics, chineseCoreText, impactText, lookMetrics, metricPatch, metricSettings, zoneText, type MetricSettings, type MetricSources } from "../../src/capabilities/zotero/metrics.js";
import { saveToZotero } from "../../src/capabilities/zotero/save.js";
import { startFakeZotero, type FakeZotero } from "../helpers/fakeZotero.js";

const ORIGINAL_ENV = { ...process.env };
let zotero: FakeZotero;
let client: ZoteroClient;

/** Zotero One's places, and the zone of 中科院's upgraded table. */
const SETTINGS: MetricSettings = { on: true, zone: "cas_upgraded", fields: { impact: "libraryCatalog", zone: "callNumber", citations: "archiveLocation" } };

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

beforeEach(async () => {
  process.env.PAPER_SEARCH_CONFIG_FILE = join(mkdtempSync(join(tmpdir(), "zotero-metrics-")), "config.json");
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

describe("a journal's metrics in Zotero One's words", () => {
  it("says the impact factor with its JCR quartile, and the zone of the table chosen", () => {
    const plos = ROWS["plos computational biology"];
    expect(impactText(ROWS["genome biology"])).toBe("9.2 (Q1)");
    expect(impactText({ impact_factor: "4.1", ssci_quartile: "q2" })).toBe("4.1 (Q2)");  // a social-science journal: its SSCI quartile
    expect(impactText({ impact_factor: "4.1" })).toBe("4.1");
    expect(impactText({ cas_upgraded: "医学3区" })).toBe("0");  // known, with no impact factor (Journal of ISAKOS)
    expect(zoneText(plos, "jcr")).toBe("Q1");
    expect(zoneText(plos, "cas_upgraded")).toBe("2 (CCF B)");
    expect(zoneText(ROWS["physical therapy"], "cas_base")).toBe("3");
    expect(zoneText(ROWS["physical therapy"], "xr")).toBe("2");
    expect(zoneText({ cas_upgraded: "医学3区" }, "xr")).toBe("0");
    expect(zoneText({}, "jcr")).toBe("0");
  });

  it("fills empty fields only, or writes over them; on lines of Extra by their name", () => {
    const values = { impact: "9.2 (Q1)", zone: "1", citations: "95616 citation(s)" };
    expect(metricPatch({ libraryCatalog: "PubMed", callNumber: "", archiveLocation: "  " }, values, SETTINGS, false))
      .toEqual({ callNumber: "1", archiveLocation: "95616 citation(s)" });
    expect(metricPatch({ libraryCatalog: "PubMed", callNumber: "1" }, values, SETTINGS, true)).toEqual({ libraryCatalog: "9.2 (Q1)", archiveLocation: "95616 citation(s)" });
    expect(metricPatch({}, {}, SETTINGS, true)).toEqual({});
    const intoExtra: MetricSettings = { ...SETTINGS, zone: "jcr", fields: { impact: "extra", zone: "extra", citations: "rights" } };
    expect(metricPatch({ extra: "PMID: 1\nImpact factor: 8.0 (Q1)" }, { ...values, zone: "Q1" }, intoExtra, false))
      .toEqual({ extra: "PMID: 1\nImpact factor: 8.0 (Q1)\nJCR quartile: Q1", rights: "95616 citation(s)" });
    expect(metricPatch({ extra: "PMID: 1\nImpact factor: 8.0 (Q1)" }, { impact: "9.2 (Q1)" }, intoExtra, true)).toEqual({ extra: "PMID: 1\nImpact factor: 9.2 (Q1)" });
  });

  it("looks each journal up once, says 0 for one EasyScholar does not know and nothing for one it failed on", async () => {
    const genome = article("DESeq2", "Genome Biology", "10.1186/s13059-014-0550-8");
    const twin = article("Another", "Genome Biology", "10.1000/x");
    const unknown = article("Odd", "Journal of Nowhere", "10.1000/y");
    const broken = article("Broken", "Broken", "10.1000/z");
    const book = zotero.addItem({ itemType: "book", title: "A book" });
    const items = await Promise.all([genome, twin, unknown, broken, book].map((key) => client.readJson<{ key: string; version: number; data: Record<string, unknown> }>(`/items/${key}`)));
    const values = await lookMetrics(items as never, SETTINGS, SOURCES);
    expect(asked).toEqual([["Genome Biology", "Journal of Nowhere", "Broken"]]);
    expect(values.get(genome)).toEqual({ impact: "9.2 (Q1)", zone: "1", citations: "95616 citation(s)" });
    expect(values.get(twin)).toEqual({ impact: "9.2 (Q1)", zone: "1" });
    expect(values.get(unknown)).toEqual({ impact: "0", zone: "0" });
    expect(values.get(broken)).toEqual({});
    expect(values.has(book)).toBe(false);
    // No EasyScholar key: the citations only, never a "0" for a journal not looked up.
    const keyless = await lookMetrics(items as never, SETTINGS, { ...SOURCES, journals: async () => undefined });
    expect(keyless.get(genome)).toEqual({ citations: "95616 citation(s)" });
    expect(keyless.get(unknown)).toEqual({});
  });

  it("writes a Chinese journal's core lists in the zone's place, and never a 0 for it", async () => {
    expect(chineseCoreText(ROWS["心理学报"])).toBe("北大核心；CSSCI；CSCD；科技核心");
    expect(chineseCoreText({ pku: "1", cscd: "扩展库", cssci: "CSSCI扩展版" })).toBe("北大核心；CSSCI（扩展版）；CSCD（扩展库）");
    expect(chineseCoreText({ impact_factor: "3.1" })).toBe("");
    const tcm = article("独活寄生汤", "中药新药与临床药理", "10.19378/x");
    const general = article("温补法", "中国医药", "");
    const none = article("线粒体", "甘肃科技", "");
    const items = await Promise.all([tcm, general, none].map((key) => client.readJson<{ key: string; version: number; data: Record<string, unknown> }>(`/items/${key}`)));
    // A CNKI article's citations as CNKI counted them: no Crossref asked for it.
    const values = await lookMetrics(items as never, SETTINGS, SOURCES, new Map([[tcm, 3], [general, 0]]));
    expect(values.get(tcm)).toEqual({ zone: "北大核心；CSCD；科技核心", chineseCore: true, citations: "3 citation(s)" });
    expect(values.get(general)).toEqual({ zone: "科技核心", chineseCore: true, citations: "0 citation(s)" });
    // Known to no list: nothing at all, not the 0 an English journal EasyScholar does not know gets.
    expect(values.get(none)).toEqual({});
    expect(metricPatch({}, values.get(tcm)!, SETTINGS, false)).toEqual({ callNumber: "北大核心；CSCD；科技核心", archiveLocation: "3 citation(s)" });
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
    expect(values.get(fromCnki)).toEqual({ zone: "北大核心；CSCD；科技核心", chineseCore: true });
    expect(values.get(byDoi)).toEqual({ zone: "北大核心；CSCD；科技核心", chineseCore: true, citations: "7 citation(s)" });
    // Saved from a CNKI search, its count is CNKI's.
    expect((await lookMetrics(items as never, SETTINGS, SOURCES, new Map([[fromCnki, 4]]))).get(fromCnki)?.citations).toBe("4 citation(s)");
  });

  it("takes the user's choice from the config, the usual fields when two share one", () => {
    expect(metricSettings()).toEqual({ on: false, zone: "jcr", zoneSet: false, fields: { impact: "libraryCatalog", zone: "callNumber", citations: "archiveLocation" } });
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
    expect(zotero.items.get(made)!.data).toMatchObject({ libraryCatalog: "9.2 (Q1)", callNumber: "1", archiveLocation: "95616 citation(s)" });
    expect(zotero.items.get(there)!.data).toMatchObject({ libraryCatalog: "DOI.org (Crossref)", callNumber: "2 (CCF B)", archiveLocation: "394 citation(s)" });
    expect(saved.written).toMatchObject({ created: 1, metrics: 2 });
    expect(saved.summary).toContain("  写入影响因子、分区和被引次数 2 篇");
    expect(saved.rows.find((row) => row.item === there)!.notes).toContain("写入 索书号: 2 (CCF B)；档案编号: 394 citation(s)");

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
    const written = await applyMetrics(client, key, { impact: "9.2 (Q1)", zone: "1" }, SETTINGS, false);
    expect(reads).toBe(2);
    expect(written).toEqual({ callNumber: "1" });
    expect(zotero.items.get(key)!.data).toMatchObject({ libraryCatalog: "9.3 (Q1)", callNumber: "1" });
  });

  it("not at all with the switch off", async () => {
    const metadata = async () => ({ itemType: "journalArticle", title: "DESeq2", publicationTitle: "Genome Biology", DOI: "10.1186/s13059-014-0550-8" });
    const saved = await saveToZotero(client, { dois: ["10.1186/s13059-014-0550-8"], metadata, metricSettings: SETTINGS, metricSources: SOURCES });
    expect(zotero.items.get(saved.rows[0].item!)!.data.libraryCatalog).toBeUndefined();
    expect(saved.written).not.toHaveProperty("metrics");
    expect(asked).toEqual([]);
  });

  it("anew by the metrics action: over what is there, for the items given or a collection's, listed first", async () => {
    const reviews = zotero.addCollection("Reviews");
    const one = article("DESeq2", "Genome Biology", "10.1186/s13059-014-0550-8", { libraryCatalog: "8.0 (Q1)", callNumber: "1", collections: [reviews] } as never);
    const two = article("PT", "Physical Therapy", "10.1093/ptj/pzae007", { collections: [reviews] } as never);
    zotero.addItem({ itemType: "note", parentItem: one, note: "<p>a note</p>" });
    const xr: MetricSettings = { ...SETTINGS, zone: "xr" };
    const listed = await editZotero(client, { action: "metrics", collection: "Reviews", dryRun: true, metricSettings: xr, metricSources: SOURCES });
    expect(listed.changes.map((change) => [change.key, change.change, change.done])).toEqual([
      [one, "文库编目: 9.2 (Q1)；档案编号: 95616 citation(s)", undefined],
      [two, "文库编目: 3.3 (Q1)；索书号: 2", undefined],
    ]);
    expect(zotero.items.get(one)!.data.libraryCatalog).toBe("8.0 (Q1)");
    const done = await editZotero(client, { action: "metrics", items: [one], metricSettings: xr, metricSources: SOURCES });
    expect(done).toMatchObject({ changed: 1, failed: 0 });
    expect(zotero.items.get(one)!.data).toMatchObject({ libraryCatalog: "9.2 (Q1)", callNumber: "1", archiveLocation: "95616 citation(s)" });
    expect((await editZotero(client, { action: "metrics", items: [one], metricSettings: xr, metricSources: SOURCES })).changes[0].change).toBe("already so");
  });
});
