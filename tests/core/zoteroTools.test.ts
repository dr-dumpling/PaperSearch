import { afterEach, beforeEach, describe, expect, it } from "@jest/globals";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { handleToolCall } from "../../src/core/handleToolCall.js";
import { startFakeZotero, type FakeZotero } from "../helpers/fakeZotero.js";
import { ZOTERO_NEXT_EN } from "../../src/capabilities/zotero/app.js";

const ORIGINAL_ENV = { ...process.env };
let zotero: FakeZotero | undefined;

const call = async (tool: string, args: Record<string, unknown> = {}) => {
  const response = (await handleToolCall(tool, args, {} as never)) as { content: Array<{ text: string }>; isError?: boolean };
  const text = response.content[0].text;
  return { message: text.split("\n")[0], data: JSON.parse(text.slice(text.indexOf("\n\n") + 2)), isError: response.isError === true };
};

beforeEach(() => {
  process.env.PAPER_SEARCH_CONFIG_FILE = join(mkdtempSync(join(tmpdir(), "zotero-tools-")), "config.json");
});
afterEach(async () => {
  await zotero?.close();
  zotero = undefined;
  process.env = { ...ORIGINAL_ENV };
});

describe("the Zotero tools", () => {
  it("say what is in the way and what to do, as a tool's answer", async () => {
    // Not running, and not to be started (tests/setup.ts).
    const closed = await call("zotero_items");
    expect(closed.isError).toBe(true);
    expect(closed.data).toMatchObject({ ok: false, code: "zotero_not_running" });
    expect(closed.data.next).toContain("请先打开 Zotero");

    zotero = await startFakeZotero({ localApi: false });
    process.env.PAPER_SEARCH_ZOTERO_URL = zotero.url;
    const off = await call("zotero_items", { collection: "骨关节炎" });
    expect(off.data).toMatchObject({ ok: false, code: "zotero_read_off" });
    expect(off.data.next).toContain("允许此计算机上的其他应用程序与 Zotero 通讯");
  });

  it("say a collection that is not there in one language each: the line in English, next in the user's (2026-12-09)", async () => {
    zotero = await startFakeZotero();
    process.env.PAPER_SEARCH_ZOTERO_URL = zotero.url;
    const unknown = await call("zotero_items", { collection: "没有的分类" });
    expect(unknown.isError).toBe(true);
    expect(unknown.message).toBe("No collection \"没有的分类\" in Zotero. zotero_items without arguments lists every collection's name.");
    expect(unknown.data).toMatchObject({ code: "zotero_collection_unknown", next: "Zotero 里没有这个分类。用 zotero_items 不带参数可以看到全部分类的名称。" });
    expect(Object.values(ZOTERO_NEXT_EN).filter((text) => /[\u3000-\u9fff]/.test(text))).toEqual([]);
  });

  it("read the library: collections and tags, items, one item, duplicates, an export", async () => {
    zotero = await startFakeZotero();
    process.env.PAPER_SEARCH_ZOTERO_URL = zotero.url;
    const oa = zotero.addCollection("骨关节炎");
    const lin = zotero.addItem({ itemType: "journalArticle", title: "Cartilage loading", date: "2025", DOI: "10.1000/lin", collections: [oa], tags: [{ tag: "待读" }] });
    zotero.addItem({ itemType: "journalArticle", title: "Cartilage loading", date: "2025", DOI: "10.1000/lin" });

    const overview = await call("zotero_items");
    expect(overview.isError).toBe(false);
    expect(overview.data.collections).toEqual([{ key: oa, name: "骨关节炎", path: "骨关节炎", items: 1 }]);
    expect(overview.data.tags).toEqual([{ tag: "待读", items: 1 }]);

    const missing = await call("zotero_items", { collection: "骨关节炎", missingPdf: true });
    expect(missing.message).toBe('1 item(s) without a PDF in "骨关节炎".');
    expect(missing.data.dois).toEqual(["10.1000/lin"]);

    // DOIs as one string, as a command line gives them.
    const looked = await call("zotero_items", { dois: "10.1000/lin, 10.1000/none" });
    expect(looked.data.missing).toEqual(["10.1000/none"]);
    expect(looked.data.found[0].items).toHaveLength(2);

    expect((await call("zotero_item", { item: lin })).data).toMatchObject({ key: lin, doi: "10.1000/lin", attachments: [], notes: [] });
    expect((await call("zotero_duplicates")).data.groups).toHaveLength(1);
    expect((await call("zotero_export", { items: [lin] })).data).toMatchObject({ format: "bibtex", count: 1 });
    expect(zotero.prompts).toBe(0);
    expect(zotero.requests.every((line) => line.startsWith("GET "))).toBe(true);
  });

  it("save papers: first what would be done, with the user's switch for supplementary files", async () => {
    zotero = await startFakeZotero();
    process.env.PAPER_SEARCH_ZOTERO_URL = zotero.url;
    const folder = mkdtempSync(join(tmpdir(), "zotero-tools-files-"));
    const pdf = join(folder, "paper.pdf"), table = join(folder, "table.csv");
    writeFileSync(pdf, "%PDF one");
    writeFileSync(table, "a,b");
    const papers = [{ doi: "10.1000/one", title: "One", pdf, supplements: [table] }];

    const before = await call("zotero_save", { papers, collection: "新分类", dryRun: true });
    expect(before.isError).toBe(false);
    // One language each (2026-12-09): the line in English, the user's lines in data.summary.
    expect(before.message).toBe('Would save 1 paper(s) into the collection "新分类" (to be made): new 1, supplementary file(s) 1. Nothing was written (dryRun).');
    expect(before.data.summary).toEqual(["将存进分类“新分类”（新建），共 1 篇：", "  新建 1 篇", "  补充材料 1 个文件"]);
    expect(before.data).toMatchObject({ dryRun: true, counts: { new: 1, supplementFiles: 1 } });
    expect(zotero.items.size).toBe(0);

    // The switch off (the settings window's): the paper without its supplementary files, unless this call says otherwise.
    process.env.PAPER_SEARCH_ZOTERO_SUPPLEMENTS = "false";
    expect((await call("zotero_save", { papers, dryRun: true })).data.counts.supplementFiles).toBe(0);
    expect((await call("zotero_save", { papers, supplements: true, dryRun: true })).data.counts.supplementFiles).toBe(1);
    expect(zotero.prompts).toBe(0);
  });
});
