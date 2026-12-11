import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "@jest/globals";
import { downloadBatch } from "../../src/capabilities/download/batch/batch.js";
import type { DownloadTier, DownloadTierResult } from "../../src/capabilities/download/content/pdf/DownloadTier.js";
import type { SchoolBackend, SchoolDownloadRequest, SchoolParallel } from "../../src/infrastructure/school/types.js";

/**
 * 并行下载 (user, 2026-11-29): a batch's browser lane downloads several papers at once, each in a window of its own,
 * by windowPlan.ts's rules. Made-up publishers by DOI prefix: 10.1001 is A, 10.1002 B …; the backend's table joins
 * 10.1099 to A. Each school visit takes a few milliseconds of real time; the hourly wait runs on a clock of its own.
 */

const root = mkdtempSync(join(tmpdir(), "batch-parallel-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const OK: DownloadTierResult = { status: "ok", verified: true, path: "/nonexistent/main.pdf", message: "ok" };
const PREFIX: Record<string, string> = { A: "10.1001", B: "10.1002", C: "10.1003", D: "10.1004", E: "10.1005" };
const publisherOf = (doi: string) => ({ "10.1001": "A", "10.1099": "A", "10.1002": "B", "10.1003": "C", "10.1004": "D",
  "10.1005": "E" } as Record<string, string>)[doi.split("/")[0]] ?? "?";
const doi = (publisher: string, n: number) => `${PREFIX[publisher]}/${publisher.toLowerCase()}${n}`;
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

interface Visit {
  doi: string;
  publisher: string;
  window?: number;
  parallel?: boolean;
  /** The school it went with (the batch's end: the next school). */
  school?: string;
  start: number;
  end?: number;
}

interface Plan {
  /** Papers in order. */
  papers: string[];
  setting: { publishers: number; perPublisher: number };
  /** Found by open access: no school visit. */
  open?: Set<string>;
  /** How long each school visit takes (ms), by DOI; 15 by default. */
  takes?: Record<string, number>;
  /** Visits answered rate_limited (each once), with the seconds to wait. */
  limited?: Record<string, number>;
  /** The open-access lane's time for each paper (ms), so that papers come in one after another. */
  openTakes?: number;
  /** A visit that stops the batch (the user pressed 终止). */
  stops?: string;
  /** The backend has no process to say the setting from until the batch's first download starts one. */
  knownAfterFirst?: boolean;
  /** Without access with the default school, saved with the next one (the batch's end). */
  noAccess?: Set<string>;
}

const NEXT_SCHOOL = { name: "乙大学", entityId: "https://idp.b.example/idp" };

async function run(plan: Plan) {
  const visits: Visit[] = [];
  const closed: number[] = [];
  const pauses: number[] = [];
  const lines: string[] = [];
  const clock = { now: 1_000_000 };
  let active = 0;
  let mostAtOnce = 0;
  const limitedOnce = new Set<string>();
  const parallel: SchoolParallel = { ...plan.setting, prefixes: { "10.1001": "A", "10.1099": "A" } };
  const backend: SchoolBackend = {
    probe: async () => ({ state: "available", code: "ready", message: "", missing: [] }),
    downloadLegalDoi: async (request: SchoolDownloadRequest) => {
      const visit: Visit = { doi: request.identifier, publisher: publisherOf(request.identifier), window: request.window,
        parallel: request.parallel, ...(request.school ? { school: request.school } : {}), start: Date.now() };
      visits.push(visit);
      active += 1;
      mostAtOnce = Math.max(mostAtOnce, active);
      try {
        await sleep(plan.takes?.[request.identifier] ?? 15);
      } finally {
        active -= 1;
        visit.end = Date.now();
      }
      return { kind: "attempt_error", identifier: request.identifier, code: "unused", message: "" };
    },
    reportBatchProgress: async () => true,
    parallelSetting: async () => (plan.knownAfterFirst && !visits.length ? undefined : parallel),
    closeWindow: async (window: number) => {
      closed.push(window);
      return true;
    },
    ...(plan.noAccess ? { schoolSwitch: async () => ({ schools: [{ name: "甲大学", entityId: "https://idp.a.example/idp" }, NEXT_SCHOOL],
      group: false, retry: false }) } : {}),
  };
  const tiers = (laneBackend?: SchoolBackend): DownloadTier[] => [
    {
      id: "oa",
      stage: "unpaywall",
      run: async (context) => {
        if (plan.openTakes) await sleep(plan.openTakes);
        return plan.open?.has(context.doi!) ? OK : { status: "skipped", message: "no oa" };
      },
    },
    {
      id: "entitled_access",
      stage: "entitled_access",
      run: async (context) => {
        const paper = context.doi!;
        if (plan.limited?.[paper] && !limitedOnce.has(paper)) {
          limitedOnce.add(paper);
          return { status: "error", code: "rate_limited", retryAfterSec: plan.limited[paper], hourlyPublisher: publisherOf(paper),
            message: "hourly limit" };
        }
        await laneBackend!.downloadLegalDoi({ identifier: paper, outputDir: root, ...(context.batch ? { batch: context.batch } : {}),
          ...(context.school ? { school: context.school } : {}) });
        if (plan.stops === paper) return { status: "error", code: "batch_stopped", message: "stopped" };
        if (plan.noAccess?.has(paper) && !context.school) return { status: "error", code: "entitlement_missing", message: "no access" };
        return OK;
      },
    },
  ];
  const result = await downloadBatch(
    {} as never,
    { items: plan.papers.map((paper) => ({ doi: paper })), savePath: root },
    backend,
    (line) => lines.push(line),
    tiers,
    async (ms) => {
      pauses.push(ms);
      clock.now += ms;
      await sleep(1);
    },
    async () => true,
    () => clock.now,
  );
  /** The most visits at once, and of one publisher, and of different publishers, over the batch. */
  const at = (time: number) => visits.filter((v) => v.start <= time && (v.end ?? Infinity) > time);
  const moments = visits.map((v) => v.start);
  const mostOf = (publisher: string) => Math.max(0, ...moments.map((time) => at(time).filter((v) => v.publisher === publisher).length));
  const mostPublishers = Math.max(0, ...moments.map((time) => new Set(at(time).map((v) => v.publisher)).size));
  return { result, visits, closed, pauses, lines, mostAtOnce, mostOf, mostPublishers, at };
}

const papers = (publisher: string, count: number) => Array.from({ length: count }, (_, i) => doi(publisher, i + 1));

describe("a batch's papers at once (并行下载)", () => {
  it("fewer publishers than set: as many windows as publishers × 同一出版社, no more", async () => {
    const { result, visits, mostAtOnce, mostOf, mostPublishers } = await run({
      papers: [...papers("A", 4), ...papers("B", 4)], setting: { publishers: 3, perPublisher: 1 } });
    expect(result.succeeded).toBe(8);
    expect(mostAtOnce).toBe(2);
    expect(mostPublishers).toBe(2);
    expect(mostOf("A")).toBe(1);
    expect(mostOf("B")).toBe(1);
    // Each visit in a window, never two at once in one; the first window is 0.
    expect(new Set(visits.map((v) => v.window))).toEqual(new Set([0, 1]));
    for (const visit of visits) {
      expect(visits.filter((other) => other !== visit && other.window === visit.window
        && other.start < visit.end! && other.end! > visit.start)).toEqual([]);
    }
  });

  it("as many publishers as set, and more: 不同出版社 of them at once", async () => {
    const equal = await run({ papers: [...papers("A", 3), ...papers("B", 3)], setting: { publishers: 2, perPublisher: 1 } });
    expect(equal.result.succeeded).toBe(6);
    expect(equal.mostAtOnce).toBe(2);
    const more = await run({ papers: ["A", "B", "C", "D", "E"].flatMap((p) => papers(p, 2)), setting: { publishers: 2, perPublisher: 1 } });
    expect(more.result.succeeded).toBe(10);
    expect(more.mostAtOnce).toBe(2);
    expect(more.mostPublishers).toBe(2);
    for (const publisher of ["A", "B", "C", "D", "E"]) expect(more.mostOf(publisher)).toBe(1);
  });

  it("同一出版社 above 1, uneven counts: that many of one publisher at once; a publisher done, its windows close", async () => {
    const { result, mostAtOnce, mostOf, closed, visits } = await run({
      papers: [...papers("A", 8), ...papers("B", 1)], setting: { publishers: 2, perPublisher: 2 },
      takes: { [doi("B", 1)]: 5 } });
    expect(result.succeeded).toBe(9);
    expect(mostOf("A")).toBe(2);
    expect(mostAtOnce).toBeLessThanOrEqual(3);  // B has but one paper
    // Once B is done only A's two windows are needed: a third one that was open closes.
    if (new Set(visits.map((v) => v.window)).size > 2) expect(closed.length).toBeGreaterThan(0);
    expect(closed).not.toContain(0);
  });

  it("one publisher's prefixes are one publisher (the backend's table)", async () => {
    const { result, mostOf } = await run({ papers: ["10.1001/a1", "10.1099/a2", "10.1001/a3", "10.1099/a4"],
      setting: { publishers: 2, perPublisher: 1 } });
    expect(result.succeeded).toBe(4);
    expect(mostOf("A")).toBe(1);
  });

  it("a publisher at its hourly limit: its window takes another publisher, and the batch waits only when it alone is left", async () => {
    const { result, visits, pauses, lines } = await run({
      papers: [...papers("A", 3), ...papers("B", 3), ...papers("C", 3)], setting: { publishers: 2, perPublisher: 1 },
      limited: { [doi("A", 2)]: 120 } });
    expect(result.succeeded).toBe(9);
    // A's second paper was put back, not waited for: B's and C's papers all went before A's last two.
    const order = visits.map((v) => v.doi);
    const firstAgain = order.indexOf(doi("A", 2));
    for (const paper of [...papers("B", 3), ...papers("C", 3)]) expect(order.indexOf(paper)).toBeLessThan(firstAgain);
    // Then A alone was left and the batch waited for its hour (120 s) on its own clock, once.
    expect(pauses.reduce((sum, ms) => sum + ms, 0)).toBeGreaterThanOrEqual(120_000);
    expect(lines.some((line) => line.includes("前改下其他出版社"))).toBe(true);
    expect(lines.some((line) => line.includes("只剩 A 的篇目"))).toBe(true);
  });

  it("papers coming in from the open-access lane one after another join at any time", async () => {
    const { result, mostAtOnce, mostOf, visits } = await run({
      papers: [doi("A", 1), doi("B", 1), doi("A", 2), doi("C", 1), doi("B", 2), doi("C", 2)],
      setting: { publishers: 3, perPublisher: 1 }, openTakes: 6, takes: Object.fromEntries(
        [doi("A", 1), doi("B", 1), doi("A", 2), doi("C", 1), doi("B", 2), doi("C", 2)].map((paper) => [paper, 30])) });
    expect(result.succeeded).toBe(6);
    expect(mostAtOnce).toBeGreaterThan(1);
    expect(mostAtOnce).toBeLessThanOrEqual(3);
    for (const publisher of ["A", "B", "C"]) expect(mostOf(publisher)).toBe(1);
    expect(visits.length).toBe(6);
  });

  it("a window waiting for the user (a verification): the other windows go on with the other publishers", async () => {
    const { result, visits } = await run({
      papers: [...papers("A", 2), ...papers("B", 4)], setting: { publishers: 2, perPublisher: 1 },
      takes: { [doi("A", 1)]: 250 } });
    expect(result.succeeded).toBe(6);
    const slow = visits.find((v) => v.doi === doi("A", 1))!;
    // B's four papers went one after another in the other window while A's first waited.
    for (const paper of papers("B", 4)) expect(visits.find((v) => v.doi === paper)!.end!).toBeLessThanOrEqual(slow.end!);
    expect(visits.find((v) => v.doi === doi("A", 2))!.start).toBeGreaterThanOrEqual(slow.end!);
  });

  it("open-access papers need no window; 1 and 1 is one after another, no window named", async () => {
    const some = await run({ papers: [...papers("A", 3), ...papers("B", 3)], setting: { publishers: 2, perPublisher: 1 },
      open: new Set([doi("A", 1), doi("B", 2)]) });
    expect(some.result.succeeded).toBe(6);
    expect(some.visits.map((v) => v.doi).sort()).toEqual([doi("A", 2), doi("A", 3), doi("B", 1), doi("B", 3)].sort());
    const serial = await run({ papers: [...papers("A", 2), ...papers("B", 2)], setting: { publishers: 1, perPublisher: 1 } });
    expect(serial.result.succeeded).toBe(4);
    expect(serial.mostAtOnce).toBe(1);
    expect(serial.visits.every((v) => v.window === undefined)).toBe(true);
  });

  it("the setting not known before the batch's backend runs: the first paper in window 0, the others as soon as it can say", async () => {
    // User's Mac, 2026-11-29 ("为什么只有一篇在开始呢？"): the others waited for the first to end, 1 min 45 s on a sign-in.
    const { result, visits, mostAtOnce } = await run({ papers: [...papers("A", 3), ...papers("B", 3)],
      setting: { publishers: 2, perPublisher: 1 }, knownAfterFirst: true, takes: { [doi("A", 1)]: 300 } });
    expect(result.succeeded).toBe(6);
    // The first: window 0, not said to run at once (the backend decides by its own settings).
    expect([visits[0].window, visits[0].parallel]).toEqual([0, undefined]);
    // The others begin while it goes on: B's in window 1 (its publisher A has its one window: 同一出版社 1).
    const during = visits.slice(1).filter((v) => v.start < visits[0].end!);
    expect(during.length).toBeGreaterThan(0);
    expect(during.every((v) => v.publisher === "B" && v.window === 1 && v.parallel === true)).toBe(true);
    expect(visits.slice(1).every((v) => v.parallel === true && v.window !== undefined)).toBe(true);
    expect(mostAtOnce).toBe(2);
  });

  it("the batch's end in its windows too: the papers without access go to the next school by the same rules", async () => {
    // User's Mac, 2026-11-29: "重试的内容不会继续并行吗？" (five papers went to the next school one after another).
    const all = [...papers("A", 3), ...papers("B", 3)];
    const { result, visits, at } = await run({ papers: all, setting: { publishers: 2, perPublisher: 2 }, noAccess: new Set(all) });
    expect(result.succeeded).toBe(6);
    const again = visits.filter((v) => v.school === NEXT_SCHOOL.entityId);
    expect(again).toHaveLength(6);
    expect(again.every((v) => v.parallel === true && v.window !== undefined)).toBe(true);
    // Going to another school starts the browser again: its first paper alone in window 0 (user's Mac, 2026-11-29:
    // the paper beginning beside it lost its browser), then the others at once.
    expect(again[0].window).toBe(0);
    expect(again.slice(1).every((v) => v.start >= again[0].end!)).toBe(true);
    expect(Math.max(...again.map((v) => at(v.start).filter((w) => w.school).length))).toBe(4);
  });

  it("the same DOI listed twice: never in two windows at once, the second once the first is done (Windows, 2026-12-07)", async () => {
    // 10.38007/ijetc.2021.020202 listed twice began in two windows at once; the backend refused the second (in_progress)
    // and it failed in 0.3 s as 原因不明. Five such pairs in 270 papers.
    const twice = doi("A", 1);
    const apart = (visits: Visit[]) => visits.every((visit) => visits.every((other) => other === visit
      || other.end! <= visit.start || visit.end! <= other.start));
    const lane = await run({ papers: [twice, twice, doi("A", 2), doi("B", 1), twice],
      setting: { publishers: 2, perPublisher: 2 }, takes: { [twice]: 40 } });
    expect(lane.result.succeeded).toBe(5);
    const same = lane.visits.filter((v) => v.doi === twice);
    expect(same).toHaveLength(3);
    expect(apart(same)).toBe(true);
    // Its publisher's other window took A's next paper meanwhile.
    expect(lane.visits.find((v) => v.doi === doi("A", 2))!.start).toBeLessThan(same[0].end!);
    // The batch's end in its windows too: the three go to the next school one after another.
    const end = await run({ papers: [twice, twice, twice, doi("B", 1)], setting: { publishers: 2, perPublisher: 2 },
      noAccess: new Set([twice]), takes: { [twice]: 40 } });
    expect(end.result.succeeded).toBe(4);
    const again = end.visits.filter((v) => v.doi === twice && v.school === NEXT_SCHOOL.entityId);
    expect(again).toHaveLength(3);
    expect(apart(again)).toBe(true);
    expect(apart(end.visits.filter((v) => v.doi === twice && !v.school))).toBe(true);
  });

  it("stopped in the window: the windows downloading end, the papers no window took are not downloaded", async () => {
    const { result, visits } = await run({ papers: [...papers("A", 4), ...papers("B", 4)], setting: { publishers: 2, perPublisher: 1 },
      stops: doi("A", 2) });
    expect(result.stopped).toBe(true);
    expect(visits.length).toBeLessThan(8);
    const notReached = result.items.filter((item) => item.attempts.some((a) => a.code === "batch_stopped"));
    expect(notReached.length).toBeGreaterThan(0);
    expect(result.items).toHaveLength(8);
  });
});
