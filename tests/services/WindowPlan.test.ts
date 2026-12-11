import { describe, expect, it } from "@jest/globals";
import { isParallel, parallelSetting, publisherKey, WindowPlan, type ParallelSetting } from "../../src/capabilities/download/batch/windowPlan.js";

/**
 * 并行下载's rules (user, 2026-11-29), with made-up publishers: a paper is "A3", publisher A, its third. A simulated
 * batch takes papers as the windows are set free, one step of time each paper unless said otherwise.
 */

const keyOf = (paper: string) => paper.replace(/\d+$/, "");
const papers = (publisher: string, count: number, from = 1) =>
  Array.from({ length: count }, (_, i) => `${publisher}${from + i}`);

interface Step {
  /** The windows downloading after the step's takes, each its paper. */
  running: string[];
}

/**
 * Runs ``plan`` to the end: at each step every free window takes what it may, then every paper running ends (or the one
 * ``slow`` names goes on for its count of steps). ``arrive``: papers handed over before step n. Returns each step's papers.
 */
function simulate(plan: WindowPlan<string>, options: { arrive?: Record<number, string[]>; slow?: Record<string, number>;
  limitAt?: Record<number, [string, number]>; clock?: { now: number } } = {}): Step[] {
  const steps: Step[] = [];
  const running = new Map<string, number>();  // paper → steps left
  for (let step = 0; step < 200; step += 1) {
    for (const paper of options.arrive?.[step] ?? []) plan.add(paper);
    const limit = options.limitAt?.[step];
    if (limit) plan.limit(limit[0], limit[1]);
    for (let taken = plan.take(running.size); taken; taken = plan.take(running.size)) {
      running.set(taken.item, options.slow?.[taken.item] ?? 1);
    }
    expect(running.size).toBeLessThanOrEqual(plan.target());
    steps.push({ running: [...running.keys()] });
    if (!running.size && plan.empty && !Object.keys(options.arrive ?? {}).some((at) => Number(at) > step)) break;
    for (const [paper, left] of [...running]) {
      if (left > 1) running.set(paper, left - 1);
      else {
        running.delete(paper);
        plan.done(keyOf(paper));
      }
    }
    if (options.clock) options.clock.now += 1;
  }
  return steps;
}

const plan = (setting: ParallelSetting, now = () => 0) => new WindowPlan<string>(setting, keyOf, now);

describe("the settings' numbers", () => {
  it("1 and 1 are serial; whole numbers of at least 1, no upper bound", () => {
    expect(isParallel({ publishers: 1, perPublisher: 1 })).toBe(false);
    expect(isParallel({ publishers: 2, perPublisher: 1 })).toBe(true);
    expect(isParallel({ publishers: 1, perPublisher: 2 })).toBe(true);
    expect(parallelSetting({ publishers: 40, per_publisher: 7 })).toEqual({ publishers: 40, perPublisher: 7 });
    expect(parallelSetting({ publishers: 0, perPublisher: -2 })).toEqual({ publishers: 1, perPublisher: 1 });
    expect(parallelSetting({ publishers: 2.5, perPublisher: "3" })).toEqual({ publishers: 1, perPublisher: 1 });
    expect(parallelSetting(undefined)).toEqual({ publishers: 1, perPublisher: 1 });
  });

  it("one publisher by its DOI prefix, those of one publisher joined by the backend's table", () => {
    const table = { "10.1007": "Springer Nature", "10.1038": "Springer Nature", "10.1016": "Elsevier" };
    expect(publisherKey("10.1007/s00125-024-1", table)).toBe("Springer Nature");
    expect(publisherKey("10.1038/s41586-024-1", table)).toBe(publisherKey("10.1007/x", table));
    expect(publisherKey("10.1016/j.metabol.2024.1", table)).toBe("Elsevier");
    expect(publisherKey("10.9999/abc", table)).toBe("10.9999");
    expect(publisherKey("10.1016/J.X", {})).toBe("10.1016");
    expect(publisherKey("not a doi", table)).toBe("");
  });
});

describe("how many windows", () => {
  it("serial: one paper after another, in the order they came", () => {
    const serial = plan({ publishers: 1, perPublisher: 1 });
    for (const paper of ["A1", "B1", "A2", "C1"]) serial.add(paper);
    // The most waiting first: A's two before B and C, then the first come.
    expect(simulate(serial).map((step) => step.running)).toEqual([["A1"], ["A2"], ["B1"], ["C1"], []]);
  });

  it("fewer publishers than set: no more windows than publishers × 同一出版社", () => {
    const fewer = plan({ publishers: 3, perPublisher: 1 });
    for (const paper of [...papers("A", 3), ...papers("B", 3)]) fewer.add(paper);
    expect(fewer.target()).toBe(2);
    const steps = simulate(fewer);
    expect(Math.max(...steps.map((step) => step.running.length))).toBe(2);
    expect(steps[0].running.sort()).toEqual(["A1", "B1"]);
  });

  it("as many publishers as set: each one window", () => {
    const equal = plan({ publishers: 2, perPublisher: 1 });
    for (const paper of [...papers("A", 2), ...papers("B", 2)]) equal.add(paper);
    expect(simulate(equal).map((step) => step.running.sort())).toEqual([["A1", "B1"], ["A2", "B2"], []]);
  });

  it("more publishers than set: 不同出版社 of them at once, the others after", () => {
    const more = plan({ publishers: 2, perPublisher: 1 });
    for (const paper of [...papers("A", 1), ...papers("B", 1), ...papers("C", 1), ...papers("D", 1)]) more.add(paper);
    expect(more.target()).toBe(2);
    const steps = simulate(more);
    expect(steps.map((step) => step.running.length)).toEqual([2, 2, 0]);
    expect(steps.flatMap((step) => step.running).sort()).toEqual(["A1", "B1", "C1", "D1"]);
  });

  it("同一出版社 above 1: that many of one publisher at once, and windows = publishers × it", () => {
    const each = plan({ publishers: 2, perPublisher: 2 });
    for (const paper of [...papers("A", 4), ...papers("B", 4), ...papers("C", 4)]) each.add(paper);
    expect(each.target()).toBe(4);
    const first = simulate(each)[0].running;
    expect(first).toHaveLength(4);
    const byPublisher = first.reduce<Record<string, number>>((count, paper) => ({ ...count, [keyOf(paper)]: (count[keyOf(paper)] ?? 0) + 1 }), {});
    expect(Object.values(byPublisher).every((count) => count <= 2)).toBe(true);
  });

  it("同一出版社 above 1 with 不同出版社 1: one publisher at a time, its papers in that many windows", () => {
    const one = plan({ publishers: 1, perPublisher: 2 });
    for (const paper of [...papers("A", 3), ...papers("B", 6)]) one.add(paper);
    const steps = simulate(one, { slow: { A1: 3 } });
    // B has more waiting, so it goes first: two of B at once; never A and B together.
    expect(steps[0].running.sort()).toEqual(["B1", "B2"]);
    for (const step of steps) expect(new Set(step.running.map(keyOf)).size).toBeLessThanOrEqual(1);
  });

  it("a publisher done, its window closes: the windows follow the publishers left", () => {
    const uneven = plan({ publishers: 3, perPublisher: 1 });
    for (const paper of [...papers("A", 5), ...papers("B", 2), ...papers("C", 1)]) uneven.add(paper);
    const steps = simulate(uneven);
    // 3 windows while three publishers have papers, then 2, then A alone.
    expect(steps.map((step) => step.running.length)).toEqual([3, 2, 1, 1, 1, 0]);
    expect(steps.map((step) => step.running.filter((paper) => keyOf(paper) === "A").length)).toEqual([1, 1, 1, 1, 1, 0]);
  });

  it("uneven counts: a window set free takes the publisher with the most papers waiting", () => {
    const uneven = plan({ publishers: 2, perPublisher: 1 });
    for (const paper of [...papers("A", 1), ...papers("B", 6), ...papers("C", 3)]) uneven.add(paper);
    // B (6) and C (3) first, A's one when B and C have no more waiting than it.
    expect(simulate(uneven)[0].running.sort()).toEqual(["B1", "C1"]);
    const target = plan({ publishers: 1, perPublisher: 3 });
    for (const paper of [...papers("A", 2), ...papers("B", 1)]) target.add(paper);
    // One publisher at once, three of its papers: A has but two, so two windows; B after.
    expect(simulate(target).map((step) => step.running.sort())).toEqual([["A1", "A2"], ["B1"], []]);
  });

  it("a window downloading long (waiting for the user's verification): the others go on with the other publishers", () => {
    const waiting = plan({ publishers: 2, perPublisher: 1 });
    for (const paper of [...papers("A", 3), ...papers("B", 3)]) waiting.add(paper);
    const steps = simulate(waiting, { slow: { A1: 4 } });
    // A1 holds its window four steps; B's papers go on in the other one meanwhile, not two of A's at once.
    expect(steps.slice(0, 4).map((step) => step.running.sort())).toEqual([["A1", "B1"], ["A1", "B2"], ["A1", "B3"], ["A1"]]);
    expect(steps.every((step) => step.running.filter((paper) => keyOf(paper) === "A").length <= 1)).toBe(true);
  });
});

describe("papers coming in", () => {
  it("the open-access lane's papers join at any time: more windows open as more publishers come", () => {
    const coming = plan({ publishers: 3, perPublisher: 1 });
    coming.add("A1");
    coming.add("A2");
    const steps = simulate(coming, { arrive: { 1: ["B1", "B2"], 2: ["C1"] } });
    expect(steps.map((step) => step.running.sort())).toEqual([["A1"], ["A2", "B1"], ["B2", "C1"], []]);
  });

  it("a paper going on after a pause comes first among its publisher's", () => {
    const again = plan({ publishers: 1, perPublisher: 1 });
    for (const paper of papers("A", 3)) again.add(paper);
    again.add("A0", true);
    expect(again.take()?.item).toBe("A0");
  });

  it("papers taken out while their publisher waits (held), the others stay", () => {
    const held = plan({ publishers: 2, perPublisher: 1 });
    for (const paper of [...papers("A", 2), ...papers("B", 2)]) held.add(paper);
    expect(held.takeOut((paper) => keyOf(paper) !== "A")).toEqual(["A1", "A2"]);
    expect(held.waitingItems()).toEqual(["B1", "B2"]);
    expect(held.target()).toBe(1);
  });
});

describe("the hourly limit", () => {
  it("a publisher at its limit: its window takes another publisher, no window waits", () => {
    const clock = { now: 0 };
    const limited = plan({ publishers: 2, perPublisher: 1 }, () => clock.now);
    for (const paper of [...papers("A", 4), ...papers("B", 4), ...papers("C", 2)]) limited.add(paper);
    // After the first step A reaches its limit until step 6.
    const steps = simulate(limited, { limitAt: { 1: ["A", 6] }, clock });
    expect(steps[0].running.sort()).toEqual(["A1", "B1"]);
    // Steps 1 and 2: B and C in both windows, A's window taken by C; step 3 B's last; none of A until its hour.
    expect(steps.slice(1, 3).map((step) => step.running.sort())).toEqual([["B2", "C1"], ["B3", "C2"]]);
    expect(steps[3].running).toEqual(["B4"]);
    // Then A alone is left: the batch waits for its hour (steps 4, 5) and goes on at step 6.
    expect(steps.slice(4, 6).map((step) => step.running)).toEqual([[], []]);
    expect(steps.slice(6).map((step) => step.running)).toEqual([["A2"], ["A3"], ["A4"], []]);
  });


  it("only that publisher left: the batch waits for its hour, and only then", () => {
    const clock = { now: 0 };
    const alone = plan({ publishers: 2, perPublisher: 1 }, () => clock.now);
    for (const paper of [...papers("A", 2), ...papers("B", 1)]) alone.add(paper);
    alone.limit("A", 10);
    // B can still go: no wait.
    expect(alone.hourlyWait()).toBeUndefined();
    const taken = alone.take();
    expect(taken?.item).toBe("B1");
    // B running: still no wait (a window is downloading).
    expect(alone.hourlyWait()).toBeUndefined();
    alone.done("B");
    expect(alone.take()).toBeUndefined();
    expect(alone.hourlyWait()).toEqual({ key: "A", until: 10 });
    clock.now = 10;
    expect(alone.hourlyWait()).toBeUndefined();
    expect(alone.take()?.item).toBe("A1");
  });

  it("several held: the one whose hour ends first", () => {
    const clock = { now: 0 };
    const both = plan({ publishers: 2, perPublisher: 1 }, () => clock.now);
    for (const paper of [...papers("A", 1), ...papers("B", 1)]) both.add(paper);
    both.limit("A", 30);
    both.limit("B", 20);
    expect(both.hourlyWait()).toEqual({ key: "B", until: 20 });
    both.lift("A");
    expect(both.hourlyWait()).toBeUndefined();
    expect(both.take()?.item).toBe("A1");
  });
});

describe("a paper that may not start now (its DOI downloading in another window)", () => {
  // Windows, 2026-12-07: a DOI listed twice in a batch began in two windows at once; the backend refused the second
  // (in_progress) and it failed in 0.3 s. "A1a" and "A1b" are the same paper A1, listed twice.
  const paperOf = (item: string) => item.replace(/[ab]$/, "");
  const twice = (setting: ParallelSetting, downloading: Set<string>) =>
    new WindowPlan<string>(setting, (item) => item.replace(/\d+[ab]?$/, ""), () => 0, () => 0,
      (item) => !downloading.has(paperOf(item)));

  it("waits, its place kept: the publisher's window takes its next paper, and the paper goes once the first is done", () => {
    const downloading = new Set<string>();
    const lane = twice({ publishers: 1, perPublisher: 2 }, downloading);
    for (const item of ["A1a", "A1b", "A2"]) lane.add(item);
    const take = () => {
      const taken = lane.take(downloading.size);
      if (taken) downloading.add(paperOf(taken.item));
      return taken?.item;
    };
    expect(take()).toBe("A1a");
    expect(take()).toBe("A2");
    expect(lane.waitingItems()).toEqual(["A1b"]);
    downloading.delete("A2");
    lane.done("A");
    expect(take()).toBeUndefined();  // A1 still downloading in the other window
    downloading.delete("A1");
    lane.done("A");
    expect(take()).toBe("A1b");
  });

  it("a publisher whose waiting papers none may start is passed over for another", () => {
    const downloading = new Set<string>(["A1"]);
    const lane = twice({ publishers: 2, perPublisher: 2 }, downloading);
    lane.begin("A");
    for (const item of ["A1b", "B1"]) lane.add(item);
    expect(lane.take(1)?.item).toBe("B1");
    expect(lane.take(2)).toBeUndefined();
    expect(lane.hourlyWait()).toBeUndefined();  // no wait for an hour: a window is downloading
  });
});
