import { afterEach, beforeEach, describe, expect, it } from "@jest/globals";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openZotero, zoteroClient, zoteroProblem, zoteroReady, zoteroState, zoteroStateText, ZOTERO_OPTION } from "../../src/capabilities/zotero/app.js";
import { ZoteroClient, ZoteroError } from "../../src/capabilities/zotero/ZoteroClient.js";
import { startFakeZotero, type FakeZotero } from "../helpers/fakeZotero.js";

const ORIGINAL_ENV = { ...process.env };
let zotero: FakeZotero | undefined;
let configFile = "";

beforeEach(() => {
  configFile = join(mkdtempSync(join(tmpdir(), "zotero-app-")), "config.json");
  process.env.PAPER_SEARCH_CONFIG_FILE = configFile;
  delete process.env.ZOTERO_LOCAL_KEY;
  delete process.env.PAPER_SEARCH_ZOTERO_SUPPLEMENTS;
});
afterEach(async () => {
  await zotero?.close();
  zotero = undefined;
  process.env = { ...ORIGINAL_ENV };
});

describe("the Zotero app's state", () => {
  it("says what is in the way, one step at a time", async () => {
    zotero = await startFakeZotero({ localApi: false, version: "10.0.8" });
    process.env.PAPER_SEARCH_ZOTERO_URL = zotero.url;
    const off = await zoteroState();
    expect(off).toMatchObject({ running: true, version: "10.0.8", read: false, write: "unknown", code: "zotero_read_off", supplements: true });
    expect(zoteroStateText(off)).toBe(`Zotero 10.0.8 正在运行\n读取：还不行。请在 Zotero 的“设置 → 高级”里勾选“${ZOTERO_OPTION}”。`);

    zotero.options.localApi = true;
    zotero.addCollection("骨关节炎");
    zotero.addItem({ itemType: "journalArticle", title: "One" });
    const read = await zoteroState();
    expect(read).toMatchObject({ running: true, read: true, write: "none", library: { items: 1, collections: 1 } });
    expect(read.code).toBeUndefined();
    expect(zotero.prompts).toBe(0);  // looking at the state asks nothing of the user

    await zoteroClient().allowLasting();
    const ready = await zoteroState();
    expect(ready).toMatchObject({ read: true, write: "allowed" });
    expect(ready.next).toBeUndefined();
    expect(zoteroStateText(ready)).toBe("Zotero 10.0.8 正在运行\n读取：可以\n写入：可以（已授权）\n我的文库：1 条，1 个分类");
    // The key Zotero gave is saved by PaperSearch, in its own config file.
    expect(JSON.parse(readFileSync(configFile, "utf8")).ZOTERO_LOCAL_KEY).toMatch(/^[0-9a-f]{32}$/);
  });

  it("says a Zotero before 10 reads and is to be updated for writing", async () => {
    zotero = await startFakeZotero({ version: "9.0.5" });
    process.env.PAPER_SEARCH_ZOTERO_URL = zotero.url;
    const state = await zoteroState();
    expect(state).toMatchObject({ running: true, version: "9.0.5", read: true, write: "old" });
    expect(state.next).toContain("Zotero 10");
  });

  it("drops a saved key that Zotero no longer takes", async () => {
    zotero = await startFakeZotero();
    process.env.PAPER_SEARCH_ZOTERO_URL = zotero.url;
    await zoteroClient().allowLasting();
    zotero.keys.clear();  // 清除写入授权 in Zotero's settings
    expect((await zoteroState()).write).toBe("none");
    expect(JSON.parse(readFileSync(configFile, "utf8")).ZOTERO_LOCAL_KEY).toBeUndefined();
  });

  it("reads the supplementary files' switch", async () => {
    zotero = await startFakeZotero();
    process.env.PAPER_SEARCH_ZOTERO_URL = zotero.url;
    process.env.PAPER_SEARCH_ZOTERO_SUPPLEMENTS = "false";
    expect((await zoteroState()).supplements).toBe(false);
  });

  it("opens Zotero when it is not running, and waits for it", async () => {
    zotero = await startFakeZotero();
    const url = zotero.url;
    await zotero.close();
    zotero = undefined;
    process.env.PAPER_SEARCH_ZOTERO_URL = url;
    expect(await zoteroState()).toMatchObject({ running: false, write: "unknown", code: "zotero_not_running" });

    // Not to be found: nothing to wait for.
    expect(await openZotero(new ZoteroClient({ url }), { launch: async () => false })).toEqual({ running: false, opened: false });
    const failed = await zoteroReady(new ZoteroClient({ url }), { launch: async () => false }).catch((error) => error);
    expect(failed).toBeInstanceOf(ZoteroError);
    expect(zoteroProblem(failed)).toMatchObject({ ok: false, code: "zotero_not_running" });

    // Started: it answers a moment later.
    let launched = 0;
    const port = Number(new URL(url).port);
    const launch = async () => {
      launched += 1;
      setTimeout(async () => { zotero = await startFakeZoteroOn(port); }, 150);
      return true;
    };
    expect(await openZotero(new ZoteroClient({ url }), { launch, everyMs: 50, waitMs: 5_000 })).toEqual({ running: true, opened: true });
    expect(launched).toBe(1);
    // Already open: left as it is.
    expect(await openZotero(new ZoteroClient({ url }), { launch })).toEqual({ running: true, opened: false });
    expect(launched).toBe(1);
  });
});

/** A fake Zotero on a given port (the one a client was already pointed at). */
async function startFakeZoteroOn(port: number): Promise<FakeZotero> {
  return startFakeZotero({ port });
}
