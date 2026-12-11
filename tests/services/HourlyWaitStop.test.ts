import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { afterAll, describe, expect, it } from "@jest/globals";
import { downloadBatch } from "../../src/capabilities/download/batch/batch.js";
import { INDEX_FILE } from "../../src/capabilities/download/batch/batchFolder.js";
import { HOURLY_RECHECK_EVERY_MS, waitOutHour } from "../../src/capabilities/download/batch/hourlyWait.js";
import type { DownloadTier, DownloadTierResult } from "../../src/capabilities/download/content/pdf/DownloadTier.js";
import { RUN_FOLDER } from "../../src/infrastructure/runlog/runFolder.js";
import { renderFailuresText, selectFailures, summarizeFailures } from "../../src/management/failures/index.js";
import { schoolAttemptDetails } from "../../src/infrastructure/school/index.js";
import type { SchoolBackend, SchoolBatchUpdate } from "../../src/infrastructure/school/types.js";

/**
 * A batch waiting for its publishers' hourly limits (the user's setting). Windows, 2026-12-10 (0.9.2-wintest43): three
 * papers, the limit 1 per publisher, papers at once; Wiley's second and IEEE's paper put back by their hours. The window
 * said only "已完成 1/3 篇，等待下一篇", showed no 终止, and a stop asked for at 15:30 was still unread at 15:36. The batch
 * now tells the window each second which publishers hold it and until when, and a stop pressed there ends it within 2 s
 * (release test 0.9.2 §3.2). Each test runs on a clock of its own: the batch's pauses move it.
 */

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const OK: DownloadTierResult = { status: "ok", verified: true, path: "/nonexistent/main.pdf", message: "ok" };
const WILEY_1 = "10.1111/ele.70227";
const WILEY_2 = "10.1111/jocn.70122";
const IEEE = "10.1109/lpt.2021.3136900";

interface Run {
  /** Visits answered rate_limited, once each: the seconds to wait and whose hour it is. */
  limited: Record<string, [number, string]>;
  /** 同时下载 as the backend says it; none: one after another. */
  parallel?: { publishers: number; perPublisher: number };
  /** The user presses 终止 this long after the batch first says it waits (ms); never when not given. */
  stopAfter?: number;
  /** Each school visit's real time (ms), by DOI. */
  takes?: Record<string, number>;
  /** The batch's folder (its _run/article_index.csv); the default download folder when not given. */
  savePath?: string;
}

async function run(papers: string[], plan: Run) {
  const clock = { now: 1_800_000_000_000 };
  /** Each report to the window, when on the batch's clock and how many visits had been made by then. */
  const updates: Array<SchoolBatchUpdate & { at: number; seen: number }> = [];
  const visits: string[] = [];
  const lines: string[] = [];
  const pauses: number[] = [];
  const limitedOnce = new Set<string>();
  let pressedAt: number | undefined;
  let heard = false;
  const backend: SchoolBackend = {
    probe: async () => ({ state: "available", code: "ready", message: "", missing: [] }),
    downloadLegalDoi: async () => {
      throw new Error("tiers are faked");
    },
    // The window: its answer to a report brings a stop pressed before it (school_batch_progress's "stop"). The user
    // presses it just after a report, so the next one brings it.
    reportBatchProgress: async (update) => {
      updates.push({ ...update, at: clock.now, seen: visits.length });
      if (update.hourly && pressedAt === undefined && plan.stopAfter !== undefined) {
        const first = updates.find((said) => said.hourly)!.at;
        if (clock.now - first >= plan.stopAfter) pressedAt = clock.now + 1;
      }
      if (pressedAt !== undefined && clock.now >= pressedAt) heard = true;
      return true;
    },
    takeBatchRequests: () => {
      const stop = heard;
      heard = false;
      return { resume: [], stop };
    },
    ...(plan.parallel ? { parallelSetting: async () => ({ ...plan.parallel!, prefixes: {} }) } : {}),
  };
  const tiers = (): DownloadTier[] => [{
    id: "entitled_access",
    stage: "entitled_access",
    run: async (context) => {
      const paper = context.doi!;
      visits.push(paper);
      const limited = plan.limited[paper];
      if (limited && !limitedOnce.has(paper)) {
        limitedOnce.add(paper);
        // Its note as the school stage gives it (school.ts).
        return { status: "error", ...schoolAttemptDetails("rate_limited"), retryAfterSec: limited[0], hourlyPublisher: limited[1] };
      }
      await sleep(plan.takes?.[paper] ?? 5);
      return OK;
    },
  }];
  const result = await downloadBatch({} as never, { items: papers.map((doi) => ({ doi })), mode: "entitled_only",
    ...(plan.savePath ? { savePath: plan.savePath } : {}) }, backend,
    (line) => lines.push(line), tiers, async (ms) => {
      pauses.push(ms);
      clock.now += ms;
      await sleep(0);
    }, async () => true, () => clock.now);
  const hourly = updates.filter((update) => update.hourly?.length);
  return { result, updates, hourly, visits, lines, pauses, clock, pressedAt };
}

const stopped = (items: Array<{ attempts: Array<{ code?: string }> }>) =>
  items.filter((item) => item.attempts.some((attempt) => attempt.code === "batch_stopped")).length;

const folders: string[] = [];
afterAll(() => folders.forEach((folder) => rmSync(folder, { recursive: true, force: true })));
const folder = () => {
  folders.push(mkdtempSync(join(tmpdir(), "hourly-stop-")));
  return folders.at(-1)!;
};
const ONE_AFTER_ANOTHER: Run = { limited: { [WILEY_2]: [3600, "Wiley"] }, stopAfter: 5_000 };
const AT_ONCE: Run = { parallel: { publishers: 5, perPublisher: 3 }, takes: { [WILEY_1]: 40 },
  limited: { [WILEY_2]: [3600, "Wiley"], [IEEE]: [672, "IEEE"] }, stopAfter: 5_000 };

describe("a batch waiting for publishers' hourly limits", () => {
  it("tells the window each second and ends the wait at once when stopped (waitOutHour, its own clock)", async () => {
    const said: Array<[string, number]> = [];
    const pauses: number[] = [];
    let stop = false;
    const watch = { say: async (publisher: string, until: number) => {
      said.push([publisher, until]);
      if (said.length === 5) stop = true;
    }, stopped: () => stop };
    const ended = await waitOutHour(3600, () => {}, async (ms) => {
      pauses.push(ms);
    }, undefined, "Wiley", watch);
    expect(ended).toBe(true);
    expect(pauses).toEqual([1000, 1000, 1000, 1000]);
    expect(said.map(([publisher]) => publisher)).toEqual(["Wiley", "Wiley", "Wiley", "Wiley", "Wiley"]);
    // Unstopped, the whole hour, still asking the backend every ten seconds only.
    let asked = 0;
    const backend = { hourlyWait: async () => {
      asked += 1;
      return undefined;
    } } as unknown as SchoolBackend;
    const all: number[] = [];
    expect(await waitOutHour(60, () => {}, async (ms) => {
      all.push(ms);
    }, backend, "Wiley", { say: async () => undefined, stopped: () => false })).toBe(false);
    expect(all.reduce((sum, ms) => sum + ms, 0)).toBe(60_000);
    expect(all.every((ms) => ms <= 1000)).toBe(true);
    expect(asked).toBe(60_000 / HOURLY_RECHECK_EVERY_MS - 1);
  });

  it("one after another: the paper waits in place, the window told so, and 终止 ends the batch within 2 s", async () => {
    const { result, hourly, visits, lines, clock, pressedAt } = await run([WILEY_1, WILEY_2, IEEE], {
      limited: { [WILEY_2]: [3600, "Wiley"] }, stopAfter: 5_000 });
    // The window was told each second while it waited: whose hour, until when, the paper waiting.
    expect(hourly.length).toBeGreaterThanOrEqual(5);
    const first = hourly[0];
    expect(first.current).toBe(WILEY_2);
    expect(first.hourly).toEqual([{ publisher: "Wiley", until: expect.any(Number) }]);
    expect(hourly.slice(1).every((update, i) => update.at - hourly[i].at <= 1000)).toBe(true);
    // Stopped: within 2 s of the press, the paper waiting and the one after it not downloaded.
    expect(pressedAt).toBeDefined();
    expect(clock.now - pressedAt!).toBeLessThanOrEqual(2000);
    expect(result.stopped).toBe(true);
    expect(visits).toEqual([WILEY_1, WILEY_2]);
    expect(result.succeeded).toBe(1);
    expect(stopped(result.items)).toBe(2);
    expect(lines.some((line) => line.includes("已终止 2"))).toBe(true);
  });

  it("papers at once: the window names every publisher held and when, and 终止 ends the batch within 2 s", async () => {
    const { result, hourly, visits, lines, clock, pressedAt } = await run([WILEY_1, WILEY_2, IEEE], {
      parallel: { publishers: 5, perPublisher: 3 }, takes: { [WILEY_1]: 40 },
      limited: { [WILEY_2]: [3600, "Wiley"], [IEEE]: [672, "IEEE"] }, stopAfter: 5_000 });
    // Not the last paper, nor "等待下一篇": both publishers, the first to go on first.
    expect(hourly.length).toBeGreaterThanOrEqual(5);
    const said = hourly.at(-1)!;
    expect(said.current ?? "").toBe("");
    expect(said.hourly!.map((hold) => hold.publisher)).toEqual(["IEEE", "Wiley"]);
    const [ieee, wiley] = said.hourly!;
    expect(wiley.until - ieee.until).toBe((3600 - 672) * 1000);
    // The batch's line names both, each with its time (Windows, 2026-12-10: "只剩 IEEE 的篇目" alone).
    const hhmm = (at: number) => new Date(at).toTimeString().slice(0, 5);
    expect(lines).toContain(`[批量] 只剩 IEEE、Wiley 的篇目，一小时内的下载已到上限，IEEE ${hhmm(ieee.until)} 继续，Wiley ${hhmm(wiley.until)} 继续`);
    expect(hourly.slice(1).every((update, i) => update.at - hourly[i].at <= 1000)).toBe(true);
    expect(pressedAt).toBeDefined();
    expect(clock.now - pressedAt!).toBeLessThanOrEqual(2000);
    expect(result.stopped).toBe(true);
    // Each put back once, never tried again.
    expect(visits.filter((visit) => visit === WILEY_2)).toHaveLength(1);
    expect(visits.filter((visit) => visit === IEEE)).toHaveLength(1);
    expect(result.succeeded).toBe(1);
    expect(stopped(result.items)).toBe(2);
    expect(lines.some((line) => line.includes("已终止 2"))).toBe(true);
  });

  it("lists the papers the stop left undone as 已终止 in the batch's list, with where the stop found each (wintest44, 2026-12-10)", async () => {
    // The paper waiting for its hour was listed 失败 · 达到每小时下载上限, the one not reached 失败 with no reason, where the
    // window's finished card and the batch's last line said 已终止 (record 624).
    const rows = async (plan: Run) => {
      const savePath = folder();
      await run([WILEY_1, WILEY_2, IEEE], { ...plan, savePath });
      return readFileSync(join(savePath, RUN_FOLDER, INDEX_FILE), "utf8").replace(/^\uFEFF/, "").trim().split("\r\n").slice(1)
        .map((row) => row.split(",")).map((cells) => [cells[1], cells[3], cells.at(-2)]);
    };
    expect(await rows(ONE_AFTER_ANOTHER)).toEqual([[WILEY_1, "成功", ""], [WILEY_2, "已终止", "等每小时下载上限时终止"],
      [IEEE, "已终止", "终止时还没轮到"]]);
    // At once, both put back by their hours.
    expect(await rows(AT_ONCE)).toEqual([[WILEY_1, "成功", ""], [WILEY_2, "已终止", "等每小时下载上限时终止"],
      [IEEE, "已终止", "等每小时下载上限时终止"]]);
  });

  it("no longer says the batch downloads later a paper the stop ended while it waited for its hour (wintest44, 2026-12-10)", async () => {
    const promise = "批量下载会等到可以继续时再下这一篇";
    expect(schoolAttemptDetails("rate_limited").message).toContain(promise);
    for (const plan of [ONE_AFTER_ANOTHER, AT_ONCE]) {
      const { result } = await run([WILEY_1, WILEY_2, IEEE], plan);
      const recorded = readFileSync(join(result.runLog!, "items.jsonl"), "utf8").trim().split("\n")
        .map((line) => JSON.parse(line) as { doi: string; stopped?: boolean; stages: Array<{ code?: string; message?: string }> });
      const waited = recorded.find((item) => item.doi === WILEY_2)!;
      expect(waited.stopped).toBe(true);
      const note = waited.stages.find((stage) => stage.code === "rate_limited")!.message!;
      expect(note).not.toContain(promise);
      expect(note).toContain("这一篇在等待时你终止了任务，没有下载");
      expect(recorded.find((item) => item.doi === WILEY_1)!.stopped).toBeUndefined();
      // Nor do the batch's results.
      expect(result.items.flatMap((item) => item.attempts).some((attempt) => attempt.message.includes(promise))).toBe(false);
    }
  });

  it("leaves the papers a stop left undone out of `paper-search failures`, counted apart as stopped (2026-12-10)", async () => {
    // The paper waiting for its hour was listed 外部原因 · 达到每小时下载上限 there, a failure the batch had not counted.
    for (const plan of [ONE_AFTER_ANOTHER, AT_ONCE]) {
      const { result } = await run([WILEY_1, WILEY_2, IEEE], plan);
      expect(result.failureClasses).toBeUndefined();
      const query = { run: basename(result.runLog!) };
      const summary = summarizeFailures(dirname(result.runLog!), query);
      expect(summary).toMatchObject({ failed: 0, notAttempted: 0, stopped: 2, groups: [] });
      expect(renderFailuresText(summary).split("\n")[0]).toMatch(/机构下载失败 0 篇（已终止 2 篇，不算失败，说“接着下”会重下）$/);
      expect(selectFailures(dirname(result.runLog!), query, { forExport: true }).papers).toEqual([]);
    }
  });

  it("papers at once: a publisher held, the others go first; the window hears of the hour only once nothing else is left", async () => {
    const A = (n: number) => `10.1001/a${n}`;
    const B = (n: number) => `10.1002/b${n}`;
    const { result, updates, visits, pauses } = await run([A(1), A(2), A(3), B(1), B(2), B(3)], {
      parallel: { publishers: 2, perPublisher: 1 }, limited: { [A(2)]: [120, "A"] } });
    expect(result.succeeded).toBe(6);
    // A's second paper put back, not waited for: B's papers all went before it came again.
    const again = visits.lastIndexOf(A(2));
    for (const paper of [B(1), B(2), B(3)]) expect(visits.indexOf(paper)).toBeLessThan(again);
    // The window told of A's hour only after B's papers were done, then each second until it was over.
    const holds = updates.filter((update) => update.hourly?.length);
    expect(holds.length).toBeGreaterThanOrEqual(100);
    expect(visits.slice(0, holds[0].seen)).toEqual(expect.arrayContaining([B(1), B(2), B(3)]));
    expect(holds.every((update) => update.hourly!.length === 1 && update.hourly![0].publisher === "A")).toBe(true);
    expect(pauses.reduce((sum, ms) => sum + ms, 0)).toBeGreaterThanOrEqual(100_000);
    expect(pauses.every((ms) => ms <= 1000)).toBe(true);
  });
});
