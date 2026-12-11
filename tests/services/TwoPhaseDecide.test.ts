import { describe, expect, it } from "@jest/globals";
import {
  BLOCKED_IN_ROW, SCHOOL_SIGN_IN_PAGE, afterBrowserPart, afterFilesRefused, afterOpenCheck, afterSchoolVisit, blockedTooOften, dispatch, firstFreeWindow, holdsPublisher,
  pausesOver, schoolVisitHolds, whenBlocked, windowsToClose, type Ask, type Decision, type SchoolVisitFacts,
} from "../../src/capabilities/download/batch/twoPhase/decide.js";

/** Answers as given (otherSchools: that many schools), each ask recorded in order. */
function asks(answers: { canHold?: boolean; heldBefore?: boolean; retry?: boolean; otherSchools?: number } = {}) {
  const made: string[] = [];
  const reply = (ask: Ask): unknown => {
    made.push(ask);
    if (ask === "otherSchools") return Array.from({ length: answers.otherSchools ?? 0 }, (_, n) => ({ entityId: `s${n}` }));
    return ask === "canHold" ? answers.canHold ?? true : ask === "heldBefore" ? answers.heldBefore ?? false : answers.retry ?? false;
  };
  /** A decision run to its outcome. */
  const decide = <T>(decision: Decision<T>): T => {
    for (let step = decision.next(); ; step = decision.next(reply(step.value as Ask))) if (step.done) return step.value;
  };
  return { decide, made };
}

const lapse = { lapsed: true, cameThroughBefore: true, waitEndedOn: SCHOOL_SIGN_IN_PAGE, stoppedByUser: false };
const visit = (facts: Partial<SchoolVisitFacts> = {}): SchoolVisitFacts => ({
  lapsed: false, cameThroughBefore: false, waitEndedOn: undefined, stoppedByUser: false,
  saved: false, siteBlocked: false, triedAgain: () => false, withoutAccess: false, onceMore: false, ...facts,
});

describe("the two-phase batch's decisions", () => {
  it("sends an open-access paper on by what the check found", () => {
    expect(afterOpenCheck(false, false)).toBe("to_school");
    expect(afterOpenCheck(true, true)).toBe("finish_in_browser");
    expect(afterOpenCheck(true, false)).toBe("settled");
  });

  it("holds a publisher only for a login lapsed on the school's sign-in page after it came through, asking last", () => {
    let { decide, made } = asks();
    expect(decide(holdsPublisher(lapse))).toBe(true);
    expect(made).toEqual(["canHold", "heldBefore"]);
    for (const facts of [{ lapsed: false }, { cameThroughBefore: false }, { waitEndedOn: "publisher" }, { stoppedByUser: true }]) {
      ({ decide, made } = asks());
      expect(decide(holdsPublisher({ ...lapse, ...facts }))).toBe(false);
      expect(made).toEqual([]);
    }
    ({ decide, made } = asks({ canHold: false }));
    expect(decide(holdsPublisher(lapse))).toBe(false);
    expect(made).toEqual(["canHold"]);
    ({ decide, made } = asks({ heldBefore: true }));
    expect(decide(holdsPublisher(lapse))).toBe(false);
    expect(made).toEqual(["canHold", "heldBefore"]);
  });

  it("finishes an open-access paper's browser part: held, waiting for the other schools, or settled", () => {
    let { decide, made } = asks();
    expect(decide(afterBrowserPart({ ...lapse, batchStopped: () => false, partsWithoutAccess: true }))).toBe("hold");
    expect(made).toEqual(["canHold", "heldBefore"]);
    ({ decide, made } = asks({ otherSchools: 2 }));
    expect(decide(afterBrowserPart({ ...lapse, lapsed: false, batchStopped: () => false, partsWithoutAccess: true }))).toBe("parts_later");
    expect(made).toEqual(["otherSchools"]);
    ({ decide, made } = asks({ otherSchools: 0 }));
    expect(decide(afterBrowserPart({ ...lapse, lapsed: false, batchStopped: () => false, partsWithoutAccess: true }))).toBe("settled");
    ({ decide, made } = asks({ otherSchools: 2 }));
    expect(decide(afterBrowserPart({ ...lapse, lapsed: false, batchStopped: () => true, partsWithoutAccess: true }))).toBe("settled");
    expect(made).toEqual([]);
  });

  it("decides a school visit in stages, asking each setting only on the branch that needs it", () => {
    const run = (facts: SchoolVisitFacts, answers: Parameters<typeof asks>[0] = {}) => {
      const { decide, made } = asks(answers);
      const holds = decide(schoolVisitHolds(facts));
      made.push("|");  // the paper's Markdown comes between the two stages
      return { outcome: decide(afterSchoolVisit(facts, holds)), made };
    };
    expect(run(visit({ saved: true }))).toEqual({ outcome: "saved", made: ["|"] });
    expect(run(visit(lapse))).toEqual({ outcome: "hold", made: ["canHold", "heldBefore", "|"] });
    expect(run(visit({ siteBlocked: true }), { retry: true })).toEqual({ outcome: "pause", made: ["retry", "|"] });
    expect(run(visit({ siteBlocked: true }), { retry: false })).toEqual({ outcome: "blocked", made: ["retry", "|"] });
    expect(run(visit({ siteBlocked: true, triedAgain: () => true }), { retry: true })).toEqual({ outcome: "blocked", made: ["|"] });
    expect(run(visit({ withoutAccess: true }), { otherSchools: 1 })).toEqual({ outcome: "no_access_later", made: ["|", "otherSchools"] });
    expect(run(visit({ withoutAccess: true, stoppedByUser: true }), { otherSchools: 1 })).toEqual({ outcome: "failed", made: ["|"] });
    expect(run(visit({ withoutAccess: true, onceMore: true }), { otherSchools: 0, retry: true }))
      .toEqual({ outcome: "once_more_later", made: ["|", "otherSchools", "retry"] });
    expect(run(visit({ onceMore: true }), { retry: false })).toEqual({ outcome: "failed", made: ["|", "retry"] });
    expect(run(visit())).toEqual({ outcome: "failed", made: ["|"] });
    // A lapsed login the window cannot hold: blocked and the rest are read as for any other paper.
    expect(run(visit({ ...lapse, withoutAccess: true }), { canHold: false, otherSchools: 1 }))
      .toEqual({ outcome: "no_access_later", made: ["canHold", "|", "otherSchools"] });
  });

  it("pauses or counts a publisher whose site blocks, and gives it up when it is blocked too often", () => {
    expect(whenBlocked(true)).toBe("give_up");
    expect(whenBlocked(false)).toBe("count_in_row");
    expect(blockedTooOften(BLOCKED_IN_ROW - 1)).toBe(false);
    expect(blockedTooOften(BLOCKED_IN_ROW)).toBe(true);
    let { decide, made } = asks({ retry: true });
    expect(decide(afterFilesRefused({ refused: true, paused: false, triedAgain: false }))).toBe("pause");
    expect(made).toEqual(["retry"]);
    ({ decide, made } = asks({ retry: false }));
    // Without it the saved paper is no paper blocked: nothing counted (Windows, 2026-12-11).
    expect(decide(afterFilesRefused({ refused: true, paused: false, triedAgain: false }))).toBeUndefined();
    for (const facts of [{ refused: false, paused: false, triedAgain: false }, { refused: true, paused: true, triedAgain: false },
      { refused: true, paused: false, triedAgain: true }]) {
      ({ decide, made } = asks({ retry: true }));
      expect(decide(afterFilesRefused(facts))).toBeUndefined();
      expect(made).toEqual([]);
    }
  });

  it("sends a paper to the lane, its held publisher, or untried", () => {
    const held = new Map([["Science", [1]]]);
    const givenUp = new Set(["JAMA"]);
    expect(dispatch("Science", held, givenUp)).toBe("join_held");
    expect(dispatch("JAMA", held, givenUp)).toBe("given_up");
    expect(dispatch("Wiley", held, givenUp)).toBe("run");
  });

  it("releases the pauses that are over, in the order they paused", () => {
    const blockedUntil = new Map([["JAMA", 100], ["BMJ", 300], ["Wiley", 200]]);
    expect(pausesOver(blockedUntil, 99)).toEqual([]);
    expect(pausesOver(blockedUntil, 200)).toEqual(["JAMA", "Wiley"]);
    expect(pausesOver(blockedUntil, 300)).toEqual(["JAMA", "BMJ", "Wiley"]);
  });

  it("starts a paper in the lowest free window and closes the windows no longer needed, never the first or a busy one", () => {
    expect(firstFreeWindow(new Map())).toBe(0);
    expect(firstFreeWindow(new Map([[0, 1], [1, 1], [3, 1]]))).toBe(2);
    const opened = new Set([0, 1, 2, 3]);
    expect(windowsToClose(opened, new Map([[2, 1]]), 2)).toEqual([3, 1]);
    expect(windowsToClose(opened, new Map([[2, 1]]), 4)).toEqual([]);
    expect(windowsToClose(opened, new Map([[1, 1], [2, 1], [3, 1]]), 1)).toEqual([]);
    expect(windowsToClose(new Set([0]), new Map(), 1)).toEqual([]);
  });
});
