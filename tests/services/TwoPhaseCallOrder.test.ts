import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@jest/globals";
import { downloadBatch } from "../../src/capabilities/download/batch/batch.js";
import type { DownloadTier } from "../../src/capabilities/download/content/pdf/DownloadTier.js";
import type { SchoolBackend } from "../../src/infrastructure/school/types.js";
import { EXPECTED_CALLS } from "../fixtures/twoPhaseCallOrder.js";

// The two-phase batch's calls to its backend and its log lines, in order, for a batch that takes most of its paths: open
// access, saved through the school, no access with another school at the end, a site blocking twice (paused, then given
// up), 原因不明 once more. Recorded from the batch before it was split into twoPhase/ (0.9.2): the split keeps them.
const DOIS = ["10.1000/oa.1", "10.2000/s.1", "10.3000/n.1", "10.4000/b.1", "10.1000/oa.2", "10.4000/b.2", "10.5000/u.1"];

function tiers(tried: Map<string, number>): DownloadTier[] {
  return [
    {
      id: "oa",
      stage: "unpaywall",
      run: async (context) => context.doi?.startsWith("10.1000/")
        ? { status: "ok", verified: true, path: "/tmp/oa.pdf", message: "ok" }
        : { status: "skipped", message: "no oa" },
    },
    {
      id: "entitled_access",
      stage: "entitled_access",
      run: async (context) => {
        const doi = context.doi ?? "";
        const n = (tried.get(doi) ?? 0) + 1;
        tried.set(doi, n);
        if (doi.startsWith("10.2000/") || doi.startsWith("10.5000/") && n > 1) return { status: "ok", verified: true, path: "/tmp/s.pdf", message: "ok" };
        if (doi.startsWith("10.3000/")) return { status: "error", message: "no access", code: "entitlement_missing" };
        if (doi.startsWith("10.4000/")) return { status: "error", message: "blocked", code: "access_blocked" };
        return { status: "error", message: "odd", code: "mystery_failure" };
      },
    },
  ];
}

/** A backend whose every call is recorded, the window's reports with what they said. */
function recordingBackend(calls: string[]): SchoolBackend {
  const say = (name: string, detail?: unknown) => calls.push(detail === undefined ? name : `${name} ${JSON.stringify(detail)}`);
  return {
    probe: async () => ({ state: "available", code: "ready", message: "", missing: [] }),
    downloadLegalDoi: async () => { throw new Error("tiers are faked"); },
    schoolSwitch: async () => {
      say("schoolSwitch");
      return { schools: [{ entityId: "a", name: "Alpha" }, { entityId: "b", name: "Beta" }] as never, group: false, retry: true };
    },
    holdSupported: async () => { say("holdSupported"); return true; },
    takeBatchRequests: () => { say("takeBatchRequests"); return { resume: [], stop: false }; },
    reportBatchProgress: async (update) => { say("report", { ...update, id: undefined }); return true; },
  };
}

/**
 * The calls as compared: the batch's folder as <folder>, times of day as HH:MM (the machine's time zone), the start's
 * clock time as 0, a takeBatchRequests after the call before it, runs as "×n".
 */
function collapsed(entries: string[], folder: string): string[] {
  const merged: string[] = [];
  const plain = (e: string) => e.split(folder).join("<folder>").replace(/\b\d{2}:\d{2}\b/g, "HH:MM").replace(/"started":\d+/g, '"started":0');
  for (const entry of entries.map(plain)) {
    if (entry === "takeBatchRequests" && merged.length) merged[merged.length - 1] += " + takeBatchRequests";
    else merged.push(entry);
  }
  const out: Array<{ entry: string; n: number }> = [];
  for (const entry of merged) {
    if (out.length && out[out.length - 1].entry === entry) out[out.length - 1].n += 1;
    else out.push({ entry, n: 1 });
  }
  return out.map(({ entry, n }) => (n > 1 ? `${entry} ×${n}` : entry));
}

describe("a two-phase batch's calls and lines, in order", () => {
  it("are those the batch made before it was split", async () => {
    const calls: string[] = [];
    const folder = mkdtempSync(join(tmpdir(), "two-phase-order-"));
    let clock = 1_000_000;
    const tried = new Map<string, number>();
    const result = await downloadBatch({} as never, { items: DOIS.map((doi) => ({ doi })), savePath: folder },
      recordingBackend(calls), (line) => calls.push(`log ${line.replace(/运行记录：.*/, "运行记录：<dir>")}`),
      () => tiers(tried), async (ms) => { clock += ms; }, async () => true, () => clock);
    const actual = collapsed(calls, folder);
    if (process.env.PRINT_CALL_ORDER) console.log(JSON.stringify(actual, null, 1));
    expect(actual).toEqual(EXPECTED_CALLS);
    expect(result.items.map((item) => item.status)).toEqual(["ok", "ok", "error", "error", "ok", "error", "ok"]);
  });
});
