import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "@jest/globals";
import { createOutputLayout } from "../../src/capabilities/download/outputLayout.js";
import { downloadSupplementsOnly } from "../../src/capabilities/download/content/supplements/fetch.js";
import { fulltextAlone, markdownBeside } from "../../src/capabilities/download/content/markdown/step.js";
import { useMarkdownPro } from "../../src/capabilities/download/content/markdown/pro.js";
import { FULLTEXT_FOLDER } from "../../src/capabilities/download/content/markdown/types.js";
import type { SchoolBackend, SchoolDownloadRequest } from "../../src/infrastructure/school/types.js";
import { fakeMarkdownPro } from "../helpers/fakeMarkdownPro.js";

// PaperSearch Pro's features on, whatever the edition (src/config/edition.ts).
process.env.PAPER_SEARCH_PRO_FEATURES = "1";

/**
 * The files or the Markdown saved for a paper whose PDF an earlier download left in the download folder: they go into a
 * folder of the PDF's own name, and the PDF moves in beside them, not renamed; a PDF in a folder already stays.
 */
let data: string;
const roots: string[] = [];
beforeAll(() => {
  // A Markdown saved is counted in PaperSearch's data (stats.ts): a folder of the tests' own.
  data = mkdtempSync(join(tmpdir(), "beside-pdf-data-"));
  process.env.XDG_DATA_HOME = data;
});
afterAll(() => {
  delete process.env.XDG_DATA_HOME;
  for (const dir of [data, ...roots]) rmSync(dir, { recursive: true, force: true });
});
afterEach(() => useMarkdownPro(undefined));

const root = () => {
  const dir = mkdtempSync(join(tmpdir(), "beside-pdf-"));
  roots.push(dir);
  return dir;
};
const put = (path: string, content: string) => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
  return path;
};
/** Pro saving each paper's package where it is asked to. */
const savingPro = () => useMarkdownPro(fakeMarkdownPro({ fetchFulltext: async (request) => ({ status: "ok", source: "pmc",
  markdown: put(join(request.dir, "article.md"), "# Article\n"), message: "Saved." }) }));
/** The files' visit: one file saved, or none. */
const filesBackend = (saved: boolean) => ({ downloadLegalDoi: async (request: SchoolDownloadRequest) => ({ kind: "attempt_error",
  identifier: request.identifier, code: "supplements_only", message: "", supplements: saved
    ? [{ status: "saved", label: "S1", file: put(join(request.outputDir, "supplements", "S1.docx"), "s") }]
    : [{ status: "failed", label: "S1", reason: "http_404" }] }) }) as unknown as SchoolBackend;

describe("a paper's folder beside a PDF saved before", () => {
  it("is named after the PDF, not the date looked up now, for its files and its Markdown (OAC 接着下, Windows 2026-12-10)", async () => {
    // 10.1016/j.joca.2025.10.005: an earlier run saved "Osteoarthritis Cartilage_2025-10_Effectiveness of exercise therapy
    // in.pdf" in the batch's folder; 接着下 put its files and Markdown in "…_2026-05_…", the month Crossref gives now, and
    // moved the PDF in there.
    const doi = "10.1016/j.joca.2025.10.005";
    const now = { journal: "Osteoarthritis and Cartilage", journalAbbreviation: "Osteoarthritis Cartilage", issued: "2026-05", year: 2026,
      title: "Effectiveness of exercise therapy in knee osteoarthritis" };
    const searchers = { crossref: { getPaperByDoi: async () => now } } as never;
    const stem = "Osteoarthritis Cartilage_2025-10_Effectiveness of exercise therapy in";
    savingPro();

    // Its files saved: the PDF and they in the folder of its name, the Markdown with them.
    const dir = root();
    expect(createOutputLayout(dir, doi, now).name).not.toBe(stem);
    const pdf = put(join(dir, `${stem}.pdf`), "PDF");
    const request = { source: "crossref", paperId: doi, doi, savePath: dir, content: "supplements" as const, fulltext: true };
    const files = await downloadSupplementsOnly(request, filesBackend(true), searchers, pdf);
    expect(files.path).toBe(join(dir, stem, `${stem}.pdf`));
    expect(files.supplements?.map((file) => file.file)).toEqual([join(dir, stem, "supplements", "S1.docx")]);
    const both = await markdownBeside(files, pdf, request, searchers, undefined);
    expect(both.markdown?.file).toBe(join(dir, stem, FULLTEXT_FOLDER, "article.md"));
    expect(readdirSync(dir)).toEqual([stem]);
    expect(readFileSync(join(dir, stem, `${stem}.pdf`), "utf8")).toBe("PDF");

    // Its files not saved, its Markdown saved: the same folder, the PDF moved in.
    const other = root();
    const flat = put(join(other, `${stem}.pdf`), "PDF");
    const none = await downloadSupplementsOnly({ ...request, savePath: other }, filesBackend(false), searchers, flat);
    expect(none.path).toBeUndefined();
    const markdown = await markdownBeside(none, flat, { ...request, savePath: other }, searchers, undefined);
    expect(markdown.markdown?.file).toBe(join(other, stem, FULLTEXT_FOLDER, "article.md"));
    expect(markdown.path).toBe(join(other, stem, `${stem}.pdf`));
    expect(readdirSync(other)).toEqual([stem]);
  });

  it("moves a PDF found by its name in beside the Markdown saved for it alone, and leaves one in its folder (user, 2026-12-10)", async () => {
    // Only the Markdown saved, its files failed or not asked for: the Markdown went into a new folder of the PDF's name
    // while the PDF stayed outside it.
    const doi = "10.1093/bjs/znag121";
    const paper = { journal: "British Journal of Surgery", journalAbbreviation: "Br J Surg", issued: "2026-10", year: 2026,
      title: "Combined versus staged resection of synchronous rectal cancer and liver metastases" };
    const searchers = { crossref: { getPaperByDoi: async () => paper } } as never;
    savingPro();
    const dir = root();
    const name = createOutputLayout(dir, doi, paper).name;
    const flat = put(join(dir, `${name}.pdf`), "PDF");
    const request = { source: "crossref", paperId: doi, doi, savePath: dir, content: "markdown" as const, fulltext: true };
    const alone = await fulltextAlone({ status: "error", attempts: [] }, request, searchers, undefined);
    expect(alone.markdown?.file).toBe(join(dir, name, FULLTEXT_FOLDER, "article.md"));
    expect(existsSync(flat)).toBe(false);
    expect(alone.path).toBe(join(dir, name, `${name}.pdf`));
    expect(readFileSync(alone.path!, "utf8")).toBe("PDF");
    expect(readdirSync(dir)).toEqual([name]);
    // In its folder now: it stays, and the result names no main text this download did not move.
    const again = await fulltextAlone({ status: "error", attempts: [] }, request, searchers, undefined);
    expect(again.markdown?.file).toBe(join(dir, name, FULLTEXT_FOLDER, "article.md"));
    expect(again.path).toBeUndefined();
    expect(readdirSync(join(dir, name)).sort()).toEqual([`${name}.pdf`, FULLTEXT_FOLDER].sort());
  });
});
