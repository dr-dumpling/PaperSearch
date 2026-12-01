import { afterEach, describe, expect, it } from "@jest/globals";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ZoteroClient, ZoteroError } from "../../src/capabilities/zotero/ZoteroClient.js";
import { startFakeZotero, type FakeZotero } from "../helpers/fakeZotero.js";

let zotero: FakeZotero | undefined;
afterEach(async () => {
  await zotero?.close();
  zotero = undefined;
});

const failing = async (attempt: Promise<unknown>): Promise<ZoteroError> => {
  try {
    await attempt;
  } catch (error) {
    if (error instanceof ZoteroError) return error;
    throw error;
  }
  throw new Error("expected a ZoteroError");
};

describe("ZoteroClient", () => {
  it("says a Zotero that is not running is not running", async () => {
    zotero = await startFakeZotero();
    const url = zotero.url;
    await zotero.close();
    zotero = undefined;
    const client = new ZoteroClient({ url });
    expect(await client.probe()).toEqual({ running: false, version: "", readable: false, writes: false });
    expect((await failing(client.readJson("/items/top"))).code).toBe("zotero_not_running");
  });

  it("tells the option that is not ticked from a Zotero that reads", async () => {
    zotero = await startFakeZotero({ localApi: false, version: "10.0.8" });
    const client = new ZoteroClient({ url: zotero.url });
    expect(await client.probe()).toEqual({ running: true, version: "10.0.8", readable: false, writes: true });
    expect((await failing(client.readJson("/collections"))).code).toBe("zotero_read_off");
    zotero.options.localApi = true;
    expect(await client.probe()).toEqual({ running: true, version: "10.0.8", readable: true, writes: true });
    expect(await client.readJson("/collections")).toEqual([]);
  });

  it("reads without a key and never asks for one", async () => {
    zotero = await startFakeZotero();
    const key = zotero.addItem({ itemType: "journalArticle", title: "Cartilage loading", DOI: "10.1000/a" });
    const client = new ZoteroClient({ url: zotero.url });
    const found = await client.readJson<Array<{ key: string }>>("/items/top", { q: "10.1000/a", qmode: "everything" });
    expect(found.map((item) => item.key)).toEqual([key]);
    expect(zotero.prompts).toBe(0);
  });

  it("writes with the key Always Allow gives, and keeps it", async () => {
    zotero = await startFakeZotero({ answer: "always" });
    const saved: string[] = [];
    const client = new ZoteroClient({ url: zotero.url, onKey: (key) => saved.push(key) });
    const made = await client.writeJson<{ success: Record<string, string> }>("POST", "/items", [{ itemType: "journalArticle", title: "One" }]);
    await client.writeJson("POST", "/items", [{ itemType: "journalArticle", title: "Two" }]);
    expect(zotero.items.get(made.success["0"])?.data.title).toBe("One");
    expect(zotero.prompts).toBe(1);
    expect(saved).toHaveLength(1);
    // The saved key in a later run: no dialog.
    const later = new ZoteroClient({ url: zotero.url, key: saved[0] });
    await later.writeJson("POST", "/items", [{ itemType: "journalArticle", title: "Three" }]);
    expect(zotero.prompts).toBe(1);
  });

  it("asks once more when Zotero no longer takes the saved key", async () => {
    zotero = await startFakeZotero({ answer: "always" });
    const saved: string[] = [];
    const client = new ZoteroClient({ url: zotero.url, key: "a-key-cleared-in-zotero", onKey: (key) => saved.push(key) });
    await client.writeJson("POST", "/items", [{ itemType: "journalArticle", title: "One" }]);
    expect(zotero.prompts).toBe(1);
    expect(saved[0]).toBe("");
    expect(zotero.keys.has(saved[1])).toBe(true);
  });

  it("does not write when the user denies, nor to a Zotero before 10", async () => {
    zotero = await startFakeZotero({ answer: "deny" });
    expect((await failing(new ZoteroClient({ url: zotero.url }).write("POST", "/items", [{ itemType: "note" }]))).code).toBe("zotero_write_denied");
    expect(zotero.items.size).toBe(0);
    zotero.options.answer = "busy";
    expect((await failing(new ZoteroClient({ url: zotero.url }).allow())).code).toBe("zotero_write_busy");
    zotero.options.version = "9.0.5";
    expect((await failing(new ZoteroClient({ url: zotero.url }).write("POST", "/items", [{ itemType: "note" }]))).code).toBe("zotero_write_needs_10");
    expect(await new ZoteroClient({ url: zotero.url }).probe()).toEqual({ running: true, version: "9.0.5", readable: true, writes: false });
  });

  it("writes one thing with a key allowed once, then says Always Allow is needed", async () => {
    zotero = await startFakeZotero({ answer: "once" });
    const saved: string[] = [];
    const client = new ZoteroClient({ url: zotero.url, onKey: (key) => saved.push(key) });
    await client.writeJson("POST", "/items", [{ itemType: "journalArticle", title: "One" }]);
    expect((await failing(client.write("POST", "/items", [{ itemType: "journalArticle", title: "Two" }]))).code).toBe("zotero_write_once");
    expect(zotero.prompts).toBe(1);
    expect(saved).toEqual([]);
    expect([...zotero.items.values()].map((item) => item.data.title)).toEqual(["One"]);
  });

  it("begins work of many writes only with a key that lasts", async () => {
    zotero = await startFakeZotero({ answer: "once" });
    const client = new ZoteroClient({ url: zotero.url });
    expect((await failing(client.allowLasting())).code).toBe("zotero_write_once");
    // The key for one write is spent: none is left behind in Zotero.
    expect(zotero.keys.size).toBe(0);
    expect(zotero.items.size).toBe(0);
    zotero.options.answer = "always";
    const lasting = new ZoteroClient({ url: zotero.url });
    await lasting.allowLasting();
    await lasting.allowLasting();
    expect(zotero.prompts).toBe(2);
    expect(await lasting.keyTaken()).toBe(true);
  });

  it("puts a file into an attachment in Zotero's three steps, its name kept", async () => {
    zotero = await startFakeZotero();
    const parent = zotero.addItem({ itemType: "journalArticle", title: "One" });
    const client = new ZoteroClient({ url: zotero.url });
    const made = await client.writeJson<{ success: Record<string, string> }>("POST", "/items", [{
      itemType: "attachment", parentItem: parent, linkMode: "imported_file", title: "PDF", contentType: "application/pdf", filename: "Lin 2025 - Cartilage + loading.pdf",
    }]);
    const folder = mkdtempSync(join(tmpdir(), "zotero-client-"));
    const file = join(folder, "paper.pdf");
    writeFileSync(file, Buffer.from("%PDF-1.4 the paper\n"));
    expect(await client.upload(made.success["0"], file, "Lin 2025 - Cartilage + loading.pdf", "application/pdf")).toBe("uploaded");
    const stored = zotero.files.get(made.success["0"])!;
    expect(stored.name).toBe("Lin 2025 - Cartilage + loading.pdf");
    expect(readFileSync(stored.path, "utf8")).toBe("%PDF-1.4 the paper\n");
    // The same file again: Zotero already has it.
    expect(await client.upload(made.success["0"], file, "Lin 2025 - Cartilage + loading.pdf")).toBe("exists");
    expect(zotero.prompts).toBe(1);
  });

  it("goes to this computer's Zotero whatever the proxy settings say", async () => {
    zotero = await startFakeZotero();
    const before = { http: process.env.HTTP_PROXY, https: process.env.HTTPS_PROXY };
    process.env.HTTP_PROXY = "http://127.0.0.1:9";
    process.env.HTTPS_PROXY = "http://127.0.0.1:9";
    try {
      expect((await new ZoteroClient({ url: zotero.url }).probe()).readable).toBe(true);
    } finally {
      if (before.http === undefined) delete process.env.HTTP_PROXY; else process.env.HTTP_PROXY = before.http;
      if (before.https === undefined) delete process.env.HTTPS_PROXY; else process.env.HTTPS_PROXY = before.https;
    }
  });
});
