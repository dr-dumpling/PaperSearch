import { describe, expect, it } from "@jest/globals";
import {
  doneCount, nextPosition, savedCount, schoolStep, schoolVisitPosition, type BatchCounts,
} from "../../src/capabilities/download/batch/twoPhase/numbering.js";

const counts = (given: Partial<BatchCounts> = {}): BatchCounts => ({
  openSettled: 0, succeeded: 0, failed: 0, stoppedPapers: 0, withoutAccessYet: 0, partsYet: 0, unexplainedYet: 0, inFlight: 0, ...given,
});

describe("the two-phase batch's numbers", () => {
  it("counts the papers saved and done, open access and through the school", () => {
    const c = counts({ openSettled: 3, succeeded: 2, failed: 1 });
    expect(savedCount(c)).toBe(5);
    expect(doneCount(c)).toBe(6);
  });

  it("gives the school lane's step with the waiting papers and those downloading beside it, not the open-access ones", () => {
    expect(schoolStep(counts({ openSettled: 9, succeeded: 2, failed: 1, withoutAccessYet: 1, unexplainedYet: 1, inFlight: 1 }))).toBe(6);
    // Papers lacking only their Markdown or files are open-access ones: not in the school lane's step.
    expect(schoolStep(counts({ partsYet: 4, inFlight: 1 }))).toBe(1);
  });

  it("counts the papers a stop left undone as done, not as failed (Windows, 2026-12-10)", () => {
    const c = counts({ openSettled: 1, succeeded: 2, failed: 1, stoppedPapers: 2 });
    expect(doneCount(c)).toBe(6);
    expect(nextPosition("b", 10, c)).toEqual({ id: "b", index: 7, total: 10, done: 6, succeeded: 3, failed: 1 });
    expect(schoolStep(c)).toBe(5);
  });

  it("places the next paper finished one after those done", () => {
    expect(nextPosition("b", 10, counts({ openSettled: 3, succeeded: 2, failed: 1, withoutAccessYet: 2 })))
      .toEqual({ id: "b", index: 7, total: 10, done: 6, succeeded: 5, failed: 1 });
  });

  it("places a school visit after the papers waiting for the end too", () => {
    expect(schoolVisitPosition("b", 10, counts({ openSettled: 3, succeeded: 2, failed: 1, withoutAccessYet: 1, partsYet: 1, unexplainedYet: 1, inFlight: 2 })))
      .toEqual({ id: "b", index: 10, total: 10, done: 6, succeeded: 5, failed: 1 });
  });
});
