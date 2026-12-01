import { execFile } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "@jest/globals";
import { startFakeZotero, type FakeZotero } from "../helpers/fakeZotero.js";

// The fake Zotero lives in this process: the command runs beside it, not in its place (no spawnSync).
describe("paper-search zotero", () => {
  let dir: string;
  let zotero: FakeZotero | undefined;
  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "paper-search-zotero-")); });
  afterEach(async () => { await zotero?.close(); zotero = undefined; });

  const run = (args: string[], url: string): Promise<{ code: number; stdout: string; stderr: string }> =>
    new Promise((resolve) => {
      const env: NodeJS.ProcessEnv = { ...process.env, PAPER_SEARCH_CONFIG_DIR: dir, PAPER_SEARCH_ZOTERO_URL: url,
        // No Zotero is ever started from a test.
        PAPER_SEARCH_ZOTERO_EXECUTABLE: join(dir, "no-such-zotero") };
      delete env.ZOTERO_LOCAL_KEY;
      execFile(process.execPath, ["--import", "tsx", "src/cli.ts", "zotero", ...args], { cwd: process.cwd(), env, encoding: "utf8", timeout: 60_000 },
        (error, stdout, stderr) => resolve({ code: error ? Number((error as { code?: number }).code ?? 1) : 0, stdout, stderr }));
    });

  it("says the state, asks for the key, and says it again", async () => {
    zotero = await startFakeZotero({ version: "10.0.8" });
    zotero.addItem({ itemType: "journalArticle", title: "One" });
    const before = await run([], zotero.url);
    expect(before.code).toBe(0);
    expect(JSON.parse(before.stdout)).toMatchObject({ ok: true, running: true, version: "10.0.8", read: true, write: "none", supplements: true, library: { items: 1 } });

    const allowed = await run(["allow"], zotero.url);
    expect(JSON.parse(allowed.stdout)).toMatchObject({ ok: true, write: "allowed" });
    expect(zotero.prompts).toBe(1);
    // The key is in the config file, and in no output.
    const key = JSON.parse(readFileSync(join(dir, "config.json"), "utf8")).ZOTERO_LOCAL_KEY as string;
    expect(key).toMatch(/^[0-9a-f]{32}$/);
    expect(`${allowed.stdout}${allowed.stderr}`).not.toContain(key);

    const text = await run(["--format", "text"], zotero.url);
    expect(text.stdout.trim()).toBe("Zotero 10.0.8 正在运行\n读取：可以\n写入：可以（已授权）\n我的文库：1 条，0 个分类");
    expect(zotero.prompts).toBe(1);
  }, 120_000);

  it("says what to do when writing is denied, and when Zotero is not there", async () => {
    zotero = await startFakeZotero({ answer: "deny" });
    const denied = await run(["allow"], zotero.url);
    expect(denied.code).toBe(1);
    expect(JSON.parse(denied.stdout)).toMatchObject({ ok: false, code: "zotero_write_denied" });
    expect(JSON.parse(denied.stdout).next).toContain("始终允许");

    const url = zotero.url;
    await zotero.close();
    zotero = undefined;
    const closed = await run([], url);
    expect(closed.code).toBe(0);
    expect(JSON.parse(closed.stdout)).toMatchObject({ ok: true, running: false, code: "zotero_not_running" });
    const notOpened = await run(["open"], url);
    expect(notOpened.code).toBe(1);
    expect(JSON.parse(notOpened.stdout)).toMatchObject({ ok: false, code: "zotero_not_running" });
  }, 120_000);
});
