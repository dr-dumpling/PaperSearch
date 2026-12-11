import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "@jest/globals";
import { downloadBatch } from "../../src/capabilities/download/batch/batch.js";
import type { DownloadBatchMode } from "../../src/capabilities/download/batch/batchTypes.js";
import type { DownloadTier } from "../../src/capabilities/download/content/pdf/DownloadTier.js";
import { useMarkdownPro } from "../../src/capabilities/download/content/markdown/pro.js";
import type { DownloadContent } from "../../src/capabilities/download/types.js";
import type { SchoolBackend, SchoolBatchUpdate, SchoolDownloadRequest } from "../../src/infrastructure/school/types.js";
import { fakeMarkdownPro } from "../helpers/fakeMarkdownPro.js";

// PaperSearch Pro's features on, whatever the edition (src/config/edition.ts).
process.env.PAPER_SEARCH_PRO_FEATURES = "1";

/**
 * 没权限时换下一所学校 for what a saved paper still lacks (user, 2026-11-29): its PDF from open access (Sci-Hub, for five
 * SAGE papers), its Markdown's page or its supplementary files refused for the default school (出版社没开通本校). The
 * batch's end asks the other saved schools for those alone, one school at a time; the PDF is not downloaded again.
 */
const A = { name: "甲大学", entityId: "https://idp.a.example/idp" };
const B = { name: "乙大学", entityId: "https://idp.b.example/idp" };
const C = { name: "丙大学", entityId: "https://idp.c.example/idp" };

/** Who can read each paper's page (its Markdown, its files), by school ("default": 甲). */
const PAGES: Record<string, Record<string, string>> = {
  "10.1000/m": { default: "institution_federation_unavailable", [B.entityId]: "entitlement_missing", [C.entityId]: "ok" },
  "10.1000/n": { default: "ok" },
  "10.1000/q": { default: "institution_federation_unavailable", [B.entityId]: "entitlement_missing", [C.entityId]: "entitlement_missing" },
};

let data: string;
beforeAll(() => {
  // A Markdown saved is counted in PaperSearch's data (stats.ts): a folder of the tests' own.
  data = mkdtempSync(join(tmpdir(), "batch-parts-data-"));
  process.env.XDG_DATA_HOME = data;
});
afterAll(() => {
  delete process.env.XDG_DATA_HOME;
  rmSync(data, { recursive: true, force: true });
});
afterEach(() => useMarkdownPro(undefined));

async function run(mode: DownloadBatchMode, content: DownloadContent = "main", schools = [A, B, C], dois = Object.keys(PAGES)) {
  const visits: string[] = [];
  const opened: string[] = [];
  const updates: SchoolBatchUpdate[] = [];
  const lines: string[] = [];
  const root = mkdtempSync(join(tmpdir(), "batch-parts-"));
  const nameOf = (entityId?: string) => schools.find((school) => school.entityId === entityId)?.name ?? "默认";
  // Pro converts a page it is given; PubMed Central has none of them.
  const fromPage = async (dir: string) => {
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "article.md"), "# Article\n");
    return { status: "ok" as const, source: "publisher_page" as const, markdown: join(dir, "article.md"), message: "Saved from the page." };
  };
  useMarkdownPro(fakeMarkdownPro({
    fetchFulltext: async (request) => request.page ? fromPage(request.dir)
      : { status: "unavailable", source: "pmc", code: "no_open_fulltext", message: "PubMed Central has no full text of it." },
    fulltextFromPage: async (_page, _doi, request) => fromPage(request.dir),
  }));
  const backend: SchoolBackend = {
    probe: async () => ({ state: "available", code: "ready", message: "", missing: [] }),
    // The page's visit (the Markdown) and the files' visit: what the school can read.
    downloadLegalDoi: async (request: SchoolDownloadRequest) => {
      const what = request.supplements === "only" ? "files" : "page";
      visits.push(`${what} ${request.identifier}@${nameOf(request.school)}`);
      const answer = PAGES[request.identifier]?.[request.school ?? "default"] ?? "entitlement_missing";
      if (answer !== "ok") return { kind: "attempt_error", identifier: request.identifier, code: answer, message: answer };
      const pageDir = mkdtempSync(join(root, "page-"));
      const page = { url: `https://journals.example/doi/${request.identifier}`, file: join(pageDir, "page.html"), images: [] };
      writeFileSync(page.file, "<html></html>");
      if (what === "page") return { kind: "attempt_error", identifier: request.identifier, code: "fulltext_page_only", message: "", fulltextPage: page };
      const file = join(request.outputDir, "S1.docx");
      mkdirSync(request.outputDir, { recursive: true });
      writeFileSync(file, "s1");
      return { kind: "attempt_error", identifier: request.identifier, code: "supplements_only", message: "",
        supplements: [{ label: "S1", status: "saved", file }], ...(request.fulltext ? { fulltextPage: page } : {}) };
    },
    reportBatchProgress: async (update) => { updates.push(update); return true; },
    schoolSwitch: async () => ({ schools, group: false, retry: false }),
  };
  // Every PDF from open access (Sci-Hub, the papers of 2026-11-29); the school's stage never reached.
  const tiers = (): DownloadTier[] => [
    { id: "oa", stage: "unpaywall", run: async (context) => {
      opened.push(context.doi!);
      const path = join(root, `${context.doi!.slice(8)}.pdf`);
      writeFileSync(path, "%PDF-1.4\n");
      return { status: "ok", verified: true, path, message: "ok" };
    } },
    { id: "entitled_access", stage: "entitled_access", run: async () => { throw new Error("the PDFs are all open"); } },
  ];
  const result = await downloadBatch({} as never, {
    mode, content, fulltext: true, items: dois.map((doi) => ({ doi })), savePath: root,
  }, backend, (line) => lines.push(line), tiers);
  rmSync(root, { recursive: true, force: true });
  return { result, visits, opened, updates, lines };
}

describe("a saved paper's Markdown without access", () => {
  for (const mode of ["two_phase", "per_item"] as const) {
    it(`goes to the other schools at the end, for the Markdown alone (${mode})`, async () => {
      const { result, visits, opened, updates, lines } = await run(mode);
      // Each page with the default school; m and q with 乙 at the end; then with 丙.
      expect(visits).toEqual([
        "page 10.1000/m@默认", "page 10.1000/n@默认", "page 10.1000/q@默认",
        "page 10.1000/m@乙大学", "page 10.1000/q@乙大学",
        "page 10.1000/m@丙大学", "page 10.1000/q@丙大学",
      ]);
      // Their PDFs once: not downloaded again.
      expect(opened).toEqual(["10.1000/m", "10.1000/n", "10.1000/q"]);
      expect(lines).toContain("[批量] 没权限的 2 篇换乙大学再试");
      expect(lines).toContain("[批量] 换乙大学补Markdown：10.1000/m");
      expect(lines).toContain("[批量] 没权限的 2 篇换丙大学再试");
      const byDoi = Object.fromEntries(result.items.map((item) => [item.doi, item]));
      expect(byDoi["10.1000/m"]).toMatchObject({ status: "ok", markdown: { status: "ok", source: "publisher_page" } });
      expect(byDoi["10.1000/n"]).toMatchObject({ status: "ok", markdown: { status: "ok" } });
      // None of the three schools: its PDF stands, its Markdown says the last school's reason.
      expect(byDoi["10.1000/q"]).toMatchObject({ status: "ok", markdown: { code: "entitlement_missing" } });
      expect(result).toMatchObject({ succeeded: 3, failed: 0 });
      // The window's ring holds them under 没权限 while they wait, and names each school a moment.
      expect(updates.filter((update) => update.switchTo).map((update) => [update.switchTo, update.later?.noAccess]))
        .toEqual([["乙大学", 2], ["丙大学", 2]]);
      const held = (update: SchoolBatchUpdate) => update.later
        ? update.later.noAccess + update.later.unexplained + update.later.blocked + update.later.login : 0;
      expect(updates.filter((update) => update.done + held(update) > update.total)).toEqual([]);
      // The window's end not before the other schools were tried.
      const end = updates.findIndex((update) => update.finished);
      expect(end).toBeGreaterThan(updates.map((update) => !!update.switchTo).lastIndexOf(true));
    });
  }

  it("stays as it was with one school", async () => {
    const { result, visits } = await run("two_phase", "main", [A]);
    expect(visits).toEqual(["page 10.1000/m@默认", "page 10.1000/n@默认", "page 10.1000/q@默认"]);
    expect(result.items.find((item) => item.doi === "10.1000/m")).toMatchObject({ status: "ok",
      markdown: { code: "institution_federation_unavailable" } });
  });

  // A batch of the Markdown alone, as 接着下 runs one for a batch's papers whose PDF it saved (resume.ts).
  it("goes to the other schools in a batch of the Markdown alone", async () => {
    const { result, visits, opened, lines } = await run("two_phase", "markdown");
    expect(opened).toEqual([]);
    expect(visits).toEqual([
      "page 10.1000/m@默认", "page 10.1000/n@默认", "page 10.1000/q@默认",
      "page 10.1000/m@乙大学", "page 10.1000/q@乙大学",
      "page 10.1000/m@丙大学", "page 10.1000/q@丙大学",
    ]);
    expect(lines).toContain("[批量] 换丙大学补Markdown：10.1000/m");
    expect(result.items.map((item) => [item.doi, item.status])).toEqual([["10.1000/m", "ok"], ["10.1000/n", "ok"], ["10.1000/q", "error"]]);
    expect(result).toMatchObject({ succeeded: 2, failed: 1 });
  });
});

describe("a saved paper's supplementary files without access", () => {
  it("go to the other schools at the end, read with its page for the Markdown (two_phase, content both)", async () => {
    const { result, visits, opened } = await run("two_phase", "both", [A, B, C], ["10.1000/m"]);
    // The files' visit reads the page too: one visit a school, its PDF once.
    expect(visits).toEqual(["files 10.1000/m@默认", "page 10.1000/m@默认", "files 10.1000/m@乙大学", "page 10.1000/m@乙大学",
      "files 10.1000/m@丙大学"]);
    expect(opened).toEqual(["10.1000/m"]);
    expect(result.items[0]).toMatchObject({ status: "ok", supplements: [{ label: "S1", status: "saved" }],
      markdown: { status: "ok" } });
  });

  it("go to the other schools in a batch of the files alone", async () => {
    const { result, visits } = await run("two_phase", "supplements", [A, B, C], ["10.1000/m"]);
    expect(visits.filter((visit) => visit.startsWith("files"))).toEqual(
      ["files 10.1000/m@默认", "files 10.1000/m@乙大学", "files 10.1000/m@丙大学"]);
    expect(result.items[0]).toMatchObject({ status: "ok", supplements: [{ label: "S1", status: "saved" }] });
  });
});
