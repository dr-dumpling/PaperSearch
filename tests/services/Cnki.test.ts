import { describe, expect, it } from "@jest/globals";
import { cnkiSearchOutcome, cnkiToolOutcome, isCnkiId } from "../../src/infrastructure/school/cnki.js";
import { createSchoolDownloadArguments, selectSchoolBatchSupport } from "../../src/infrastructure/school/SchoolReadiness.js";
import type { SchoolBackend, SchoolDownloadRequest } from "../../src/infrastructure/school/types.js";
import { createEntitledAccessTier } from "../../src/capabilities/download/content/pdf/school.js";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { DownloadTierContext } from "../../src/capabilities/download/content/pdf/DownloadTier.js";
import { DownloadCnkiSchema, SearchCnkiSchema } from "../../src/capabilities/cnki/schemas.js";
import { handleSearchCnki } from "../../src/capabilities/cnki/handler.js";
import { cnkiCited, cnkiItemData, kindLabel, namingOf, readCnkiRecords, writeCnkiRecords } from "../../src/capabilities/cnki/records.js";
import { classifyFailureCode } from "../../src/infrastructure/runlog/failureClass.js";
import { blockedBySite, schoolShortReason } from "../../src/infrastructure/school/SchoolAttempt.js";

/** CNKI (中国知网) through the desktop extension's backend (infrastructure/school/cnki.ts, 2026-12-06). */
const ID = "cnki:Pe2nFq1PBOM11SpCErZ-LwM1UHjV0uMR_icN4IXwgic5GVUwpRTwGN-Nl8iafvJyZq3L8pUaCKS0eVdY57IACInDa1x0Roidi_RcpyaNH-4!";

function backend(requests: SchoolDownloadRequest[], extra: Partial<SchoolBackend> = {}): SchoolBackend {
  return {
    probe: async () => ({ state: "available", code: "ready", message: "", missing: [] }),
    downloadLegalDoi: async (request) => {
      requests.push(request);
      return { kind: "attempt_error", identifier: request.identifier, code: "fixture", message: "" };
    },
    ...extra,
  };
}

function context(paperId: string, doi?: string): DownloadTierContext {
  return { searchers: {} as DownloadTierContext["searchers"], source: "cnki", paperId, ...(doi ? { doi } : {}), title: "一种检索测试",
    savePath: "/tmp/cnki-test", useEntitledAccess: true, useSciHub: false };
}

describe("CNKI", () => {
  it("knows CNKI's own article ids", () => {
    expect(isCnkiId(ID)).toBe(true);
    for (const other of ["10.19378/j.issn.1003-9783.2026.11.017", "cnki:", "cnki:short", `${ID} x`, ID.replace("cnki:", "CNKI:"), 42]) {
      expect(isCnkiId(other)).toBe(false);
    }
  });

  it("keeps only well-formed results of a search, their page text bounded", () => {
    const outcome = cnkiSearchOutcome({
      success: true, site: "cn", query: "骨关节炎", field: "SU", total: 387,
      results: [
        { id: ID, title: "一种检索测试", authors: ["王某", "", 3], doi: "10.19378/x", journal: "某某杂志", abstract: "摘".repeat(9_000),
          link: "https://kns.cnki.net/kcms2/article/abstract?v=x" },
        { id: "not-cnki", title: "丢掉" },
        { id: ID.replace("!", "?"), title: "也丢掉" },
      ],
    });
    expect(outcome.kind).toBe("results");
    if (outcome.kind !== "results") return;
    expect(outcome.total).toBe(387);
    expect(outcome.results).toHaveLength(1);
    expect(outcome.results[0]).toMatchObject({ id: ID, title: "一种检索测试", authors: ["王某"], doi: "10.19378/x", journal: "某某杂志" });
    expect(outcome.results[0].abstract).toHaveLength(6_000);
    expect(outcome.results[0]).not.toHaveProperty("link");
    expect(cnkiSearchOutcome({ success: false, reason: "cnki_verification_repeated" })).toEqual(
      { kind: "failed", reason: "cnki_verification_repeated" });
    expect(cnkiSearchOutcome({ success: false, reason: "<script>" })).toEqual({ kind: "failed", reason: "cnki_search_failed" });
  });

  it("brings the backend tool's own words back when it raised, not a bare code (2026-12-07)", () => {
    const said = "Error executing tool school_cnki_search: no browser backend available";
    expect(cnkiToolOutcome({ isError: true, content: [{ type: "text", text: said }] }))
      .toEqual({ kind: "failed", reason: "cnki_search_failed", events: [said] });
    expect(cnkiToolOutcome({ isError: true, content: [] })).toEqual({ kind: "failed", reason: "cnki_search_failed" });
    expect(cnkiToolOutcome({ content: [{ type: "image" }] })).toEqual({ kind: "failed", reason: "invalid_search_result" });
    expect(cnkiToolOutcome({ content: [{ type: "text", text: JSON.stringify({ success: false, reason: "browser_missing" }) }] }))
      .toEqual({ kind: "failed", reason: "browser_missing" });
  });

  it("sends a CNKI article to the school download by its id, its DOI beside it", async () => {
    const requests: SchoolDownloadRequest[] = [];
    const tier = createEntitledAccessTier(backend(requests));
    await tier.run(context(ID, "10.19378/j.issn.1003-9783.2026.11.017"));
    await tier.run(context(ID));
    await tier.run({ ...context("10.1016/j.joca.2024.01.001", "10.1016/j.joca.2024.01.001"), source: "crossref" });
    expect(requests.map((request) => [request.identifier, request.doi])).toEqual([
      [ID, "10.19378/j.issn.1003-9783.2026.11.017"],
      [ID, undefined],
      ["10.1016/j.joca.2024.01.001", undefined],
    ]);
    expect(requests[0].title).toBe("一种检索测试");
  });

  it("asks the backend for doi only when it declares it, and finds its CNKI search", () => {
    expect(createSchoolDownloadArguments(ID, "/tmp/out")).not.toHaveProperty("doi");
    expect(createSchoolDownloadArguments(ID, "/tmp/out", "institutional_only", undefined, undefined, undefined, undefined,
      undefined, undefined, undefined, "10.19378/x")).toMatchObject({ identifier: ID, doi: "10.19378/x" });
    const declared = (names: string[]) => ({ type: "object", properties: Object.fromEntries(names.map((name) => [name,
      name === "strategy" ? { type: "string", enum: ["legal_only", "institutional_only"] }
        : ["scihub_enabled", "use_tor", "bibtex"].includes(name) ? { type: "boolean" } : { type: "string" }])) });
    const base = ["identifier", "output_dir", "scihub_enabled", "use_tor", "bibtex", "strategy"];
    const tools = (extra: string[], search: boolean | "kind") => [
      { name: "school_download", inputSchema: declared([...base, ...extra]) },
      { name: "school_cache_clear", inputSchema: declared(["identifier"]) },
      ...(search ? [{ name: "school_cnki_search", inputSchema: declared(["query", "field", "pages", ...(search === "kind" ? ["kind"] : [])]) }] : []),
    ];
    expect(selectSchoolBatchSupport(tools(["doi"], true), "institutional_only")).toMatchObject({ doiField: true, cnkiSearchTool: true });
    // One kind of literature (学术期刊, 学位论文…) only from a backend that declares it.
    expect(selectSchoolBatchSupport(tools(["doi"], true), "institutional_only").cnkiKindField).toBeUndefined();
    expect(selectSchoolBatchSupport(tools(["doi"], "kind"), "institutional_only")).toMatchObject({ cnkiSearchTool: true, cnkiKindField: true });
    const older = selectSchoolBatchSupport(tools([], false), "institutional_only");
    expect(older.doiField).toBeUndefined();
    expect(older.cnkiSearchTool).toBeUndefined();
  });

  it("checks the tools' arguments", () => {
    expect(SearchCnkiSchema.parse({ query: " 骨关节炎 " })).toEqual({ query: "骨关节炎", field: "SU", type: "all", pages: 1 });
    expect(SearchCnkiSchema.parse({ query: "x", type: "thesis" }).type).toBe("thesis");
    expect(() => SearchCnkiSchema.parse({ query: "x", type: "book" })).toThrow();
    expect(() => SearchCnkiSchema.parse({ query: "x", field: "XX" })).toThrow();
    expect(() => SearchCnkiSchema.parse({ query: "x", pages: 6 })).toThrow();
    expect(DownloadCnkiSchema.parse({ items: [{ id: ID, title: "一种检索测试", doi: "10.19378/x", extra: 1 }] }).items)
      .toEqual([{ id: ID, title: "一种检索测试", doi: "10.19378/x" }]);
    expect(() => DownloadCnkiSchema.parse({ items: [{ id: "10.19378/x", title: "一种检索测试" }] })).toThrow();
    expect(() => DownloadCnkiSchema.parse({ items: [{ id: ID }] })).toThrow();
  });

  it("says what the search found, and what to do when it could not search", async () => {
    const text = (response: { content: Array<{ text: string }> }) => response.content[0].text;
    const asked: Array<string | undefined> = [];
    const found = await handleSearchCnki({ query: "骨关节炎", type: "journal" }, backend([], {
      cnkiSearch: async (request) => {
        asked.push(request.type);
        return { kind: "results", site: "cn", query: request.query ?? "", field: "SU", type: request.type ?? "all", total: 2,
          results: [{ id: ID, title: "一种检索测试" }] };
      },
    }));
    expect(asked).toEqual(["journal"]);
    expect(text(found)).toContain("Found 1 of 2 CNKI papers (field SU, journal only)");
    expect(text(found)).toContain(ID);
    expect(text(await handleSearchCnki({ query: "x" }, backend([], { cnkiSearch: async () => ({ kind: "update_needed" }) }))))
      .toContain("needs updating");
    expect(text(await handleSearchCnki({ query: "x", type: "thesis" }, backend([], { cnkiSearch: async () => ({ kind: "update_needed" }) }))))
      .toContain("does not keep to one kind of literature yet");
    expect(text(await handleSearchCnki({ query: "x" }, undefined))).toContain("desktop extension");
    expect(text(await handleSearchCnki({ query: "x" }, backend([], {
      cnkiSearch: async () => ({ kind: "failed", reason: "cnki_verification_repeated" }) })))).toContain("ten minutes");
    expect(text(await handleSearchCnki({ query: "x" }, backend([], {
      cnkiSearch: async () => ({ kind: "failed", reason: "cnki_overseas_site" }) })))).toContain("换成中国大陆网络再试");
    expect(text(await handleSearchCnki({ query: "x" }, backend([], {
      cnkiSearch: async () => ({ kind: "failed", reason: "browser_missing" }) })))).toContain("请先安装 Chrome");
  });

  it("reports a search that did not run or did not finish as a failed call, results as a good one (2026-12-09: it was ok:true)", async () => {
    const results = await handleSearchCnki({ query: "x" }, backend([], {
      cnkiSearch: async () => ({ kind: "results", site: "cn", query: "x", field: "SU", type: "all", results: [] }) }));
    expect(results).not.toHaveProperty("isError");
    const failed = await handleSearchCnki({ query: "x" }, backend([], {
      cnkiSearch: async () => ({ kind: "failed", reason: "challenge_or_viewer_timeout", events: ["user_wait_expired: "] }) }));
    expect(failed).toMatchObject({ isError: true });
    expect(failed.content[0].text).toContain("CNKI search did not finish: challenge_or_viewer_timeout.");
    for (const outcome of [{ kind: "update_needed" as const },
      { kind: "backend_unavailable" as const, readiness: { state: "unavailable", code: "not_installed", message: "Not installed", missing: [] } as never }]) {
      expect(await handleSearchCnki({ query: "x" }, backend([], { cnkiSearch: async () => outcome }))).toMatchObject({ isError: true });
    }
    expect(await handleSearchCnki({ query: "x" }, undefined)).toMatchObject({ isError: true });
  });

  it("takes a combined search: conditions joined by AND, OR and NOT, years, a degree (2026-12-06)", async () => {
    const parsed = SearchCnkiSchema.parse({
      conditions: [{ field: "su", values: "膝骨关节炎" }, { field: "LY", values: ["红木兰大学", "青木兰大学"] },
        { field: "TI", values: ["综述"], op: "not" }],
      yearFrom: "2022", yearTo: 2024, degree: "doctoral",
    });
    expect(parsed.conditions).toEqual([{ field: "SU", values: ["膝骨关节炎"] },
      { field: "LY", values: ["红木兰大学", "青木兰大学"] }, { field: "TI", values: ["综述"], op: "NOT" }]);
    expect(parsed).toMatchObject({ yearFrom: 2022, yearTo: 2024, degree: "doctoral", type: "all" });
    expect(() => SearchCnkiSchema.parse({})).toThrow();  // words or conditions
    expect(() => SearchCnkiSchema.parse({ conditions: [{ field: "TI", values: ["综述"], op: "NOT" }] })).toThrow();
    expect(SearchCnkiSchema.parse({ query: "x", conditions: [{ field: "TI", values: ["综述"], op: "NOT" }] }).conditions)
      .toHaveLength(1);  // the words are the first condition
    expect(() => SearchCnkiSchema.parse({ query: "x", yearFrom: 2024, yearTo: 2020 })).toThrow();
    expect(() => SearchCnkiSchema.parse({ query: "x", degree: "master", type: "journal" })).toThrow();
    expect(() => SearchCnkiSchema.parse({ conditions: [{ field: "XX", values: ["a"] }] })).toThrow();
    expect(() => SearchCnkiSchema.parse({ conditions: [{ field: "SU", values: [] }] })).toThrow();

    const text = (response: { content: Array<{ text: string }> }) => response.content[0].text;
    let asked: unknown;
    const found = await handleSearchCnki({ conditions: parsed.conditions, yearFrom: 2022, degree: "doctoral" }, backend([], {
      cnkiSearch: async (request) => {
        asked = request;
        return { kind: "results", site: "cn", query: "", field: "SU", type: "thesis", expression: "SU='膝骨关节炎'",
          years: [2022, 0], degree: "doctoral", total: 3, results: [] };
      },
    }));
    expect(asked).toMatchObject({ conditions: parsed.conditions, yearFrom: 2022, degree: "doctoral" });
    expect(asked).not.toHaveProperty("query");
    expect(text(found)).toContain("(expression SU='膝骨关节炎', 2022–…, doctoral theses only)");
    expect(text(await handleSearchCnki({ conditions: parsed.conditions }, backend([], {
      cnkiSearch: async () => ({ kind: "update_needed" }) })))).toContain("no combined search");
    expect(text(await handleSearchCnki({ conditions: parsed.conditions }, backend([], {
      cnkiSearch: async () => ({ kind: "failed", reason: "cnki_bad_conditions" }) })))).toContain("could not be used");
    // The backend's answer: its expression, years and degree kept.
    const outcome = cnkiSearchOutcome({ success: true, query: "", field: "SU", kind: "thesis", expression: "SU='膝骨关节炎'",
      years: [2022, 2024], degree: "doctoral", results: [] });
    expect(outcome).toMatchObject({ kind: "results", type: "thesis", expression: "SU='膝骨关节炎'", years: [2022, 2024], degree: "doctoral" });
    expect(cnkiSearchOutcome({ success: true, years: ["x", 1], degree: "phd", results: [] })).not.toHaveProperty("degree");
  });

  it("asks for a combined search only a backend that declares it", () => {
    const declared = (names: string[]) => ({ type: "object", properties: Object.fromEntries(names.map((name) => [name,
      name === "strategy" ? { type: "string", enum: ["legal_only", "institutional_only"] }
        : ["scihub_enabled", "use_tor", "bibtex"].includes(name) ? { type: "boolean" } : { type: "string" }])) });
    const tools = (search: string[]) => [
      { name: "school_download", inputSchema: declared(["identifier", "output_dir", "scihub_enabled", "use_tor", "bibtex", "strategy"]) },
      { name: "school_cache_clear", inputSchema: declared(["identifier"]) },
      { name: "school_cnki_search", inputSchema: declared(search) },
    ];
    expect(selectSchoolBatchSupport(tools(["query", "field", "pages", "kind"]), "institutional_only").cnkiConditionsField)
      .toBeUndefined();
    expect(selectSchoolBatchSupport(tools(["query", "field", "pages", "kind", "conditions", "year_from", "year_to", "degree"]),
      "institutional_only")).toMatchObject({ cnkiKindField: true, cnkiConditionsField: true });
  });

  it("keeps a CNKI article's PDF without checking it here", async () => {
    const dir = mkdtempSync(join(tmpdir(), "cnki-pdf-"));
    // A PDF whose text names no title: kept for a CNKI article, refused for an article by DOI.
    const pdf = join(dir, "paper.pdf");
    writeFileSync(pdf, `%PDF-1.4\n${"0".repeat(20_000)}\n%%EOF\n`);
    const saved: SchoolBackend = {
      probe: async () => ({ state: "available", code: "ready", message: "", missing: [] }),
      downloadLegalDoi: async (request) => ({ kind: "success", identifier: request.identifier, path: pdf }),
    };
    const tier = createEntitledAccessTier(saved);
    const cnki = await tier.run(context(ID));
    expect(cnki).toMatchObject({ status: "ok", path: pdf, verified: true });
    expect(cnki.trace?.identity).toBe("not_checked");
    const byDoi = await tier.run({ ...context("10.1016/j.joca.2024.01.001", "10.1016/j.joca.2024.01.001"), source: "crossref" });
    expect(byDoi.status).toBe("error");
  });

  it("keeps a batch's search records in its folder, for its names and its Zotero items", () => {
    const folder = mkdtempSync(join(tmpdir(), "cnki-batch-"));
    expect(readCnkiRecords(folder).size).toBe(0);
    const record = { id: ID, title: "一种检索测试", authors: ["王某", "李某"], journal: "某某杂志", issn: "1003-9783", year: "2026",
      volume: "37", issue: "11", pages: "2223-2233", published: "2026-11-20", doi: "10.19378/x", abstract: "目的 测试。",
      keywords: ["甲", "乙"], database: "期刊" };
    writeCnkiRecords(folder, [record, { id: "not-cnki", title: "丢掉" }]);
    writeCnkiRecords(folder, [{ ...record, title: "一种检索测试（改）" }]);
    const read = readCnkiRecords(folder);
    expect([...read.keys()]).toEqual([ID]);
    expect(read.get(ID)?.title).toBe("一种检索测试（改）");
    expect(namingOf(read.get(ID))).toEqual({ journal: "某某杂志", published: "2026-11-20", kind: "期刊" });
    expect(["期刊", "博士", "硕士", "国际会议", "报纸", ""].map((database) => kindLabel({ id: ID, title: "x", database })))
      .toEqual(["期刊", "博士论文", "硕士论文", "会议论文", "报纸", ""]);
    expect(namingOf({ id: ID, title: "x", source: "某大学", year: "2025" })).toEqual({ journal: "某大学", published: "2025" });
    expect(cnkiItemData(record)).toEqual({
      itemType: "journalArticle", title: "一种检索测试", creators: [{ creatorType: "author", name: "王某" }, { creatorType: "author", name: "李某" }],
      publicationTitle: "某某杂志", ISSN: "1003-9783", volume: "37", issue: "11", pages: "2223-2233", DOI: "10.19378/x",
      date: "2026-11-20", abstractNote: "目的 测试。", language: "zh-CN", url: "https://link.cnki.net/doi/10.19378/x",
      tags: [{ tag: "甲", type: 1 }, { tag: "乙", type: 1 }],
    });
    expect([cnkiCited({ id: ID, title: "x", cited: "12" }), cnkiCited({ id: ID, title: "x" }), cnkiCited({ id: ID, title: "x", cited: "1,203" }),
      cnkiCited({ id: ID, title: "x", cited: "多" })]).toEqual([12, 0, 1203, undefined]);
    expect(cnkiItemData({ id: ID, title: "某病的研究", authors: ["王某"], source: "某某大学", database: "博士", year: "2024" }))
      .toMatchObject({ itemType: "thesis", university: "某某大学", thesisType: "博士学位论文", date: "2024" });
  });

  it("files CNKI's own failures with the site's", () => {
    expect(classifyFailureCode("cnki_verification_repeated")).toBe("external");
    expect(classifyFailureCode("cnki_article_not_found")).toBe("external");
    // A second verification pauses CNKI as a site's block does (batch.ts).
    expect(blockedBySite("cnki_verification_repeated")).toBe(true);
    expect(schoolShortReason("cnki_article_not_found")).toBe("查不到这篇");
    expect(classifyFailureCode("cnki_caj_only")).toBe("external");
    expect(schoolShortReason("cnki_caj_only")).toBe("网站没有 PDF");
    // CNKI's overseas site (a proxy's global mode): the user's to turn off, not the site's block.
    expect(classifyFailureCode("cnki_overseas_site")).toBe("user_side");
    expect(blockedBySite("cnki_overseas_site")).toBe(false);
    expect(schoolShortReason("cnki_overseas_site")).toBe("换成中国大陆网络再试");
    // Neither Chrome nor Edge (2026-12-07): the user installs Chrome, not a school login missing.
    expect(classifyFailureCode("browser_missing")).toBe("user_side");
    expect(blockedBySite("browser_missing")).toBe(false);
    expect(schoolShortReason("browser_missing")).toBe("安装 Chrome");
  });
});
