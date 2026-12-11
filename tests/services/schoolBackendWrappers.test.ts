import { describe, expect, it } from "@jest/globals";
import type { SchoolBackend } from "../../src/infrastructure/school/types.js";
import { withAutoUpdate } from "../../src/management/school/autoUpdate.js";
import { withCliSchoolProgress } from "../../src/management/school/cliProgress.js";
import { ResumeWindow } from "../../src/capabilities/download/batch/resumeWindow.js";

/** The backend a batch of 接着下 runs with (resumeWindow.ts), handed to the batch's ``run`` before it awaits anything. */
function resumeView(inner: SchoolBackend): SchoolBackend {
  let view: SchoolBackend | undefined;
  void new ResumeWindow(inner, [{ doi: "10.1000/one" }]).batch(1, async (backend) => {
    view = backend;
    return { status: "ok", mode: "per_item", content: "main", batchId: "b", total: 1, succeeded: 1, failed: 0, items: [] };
  });
  return view!;
}

/**
 * The wrappers around the backend (auto-update, the CLI's progress, a batch of 接着下) name each
 * method they pass on: one left out is silently gone, as the papers' report was
 * until an integration test missed its calls (2026-11-10).
 */
const METHODS = ["probe", "downloadLegalDoi", "withBatchSession", "reportBatchProgress", "reportBatchPapers", "keepSession",
  "hourlyWait", "holdSupported", "takeBatchRequests", "schoolSwitch", "closeWindow", "parallelSetting", "cnkiSearch"] as const;
// Fails to compile when SchoolBackend gains a method this list does not name.
const unlisted: Record<Exclude<keyof SchoolBackend, (typeof METHODS)[number]>, never> = {};

function backend(calls: string[]): SchoolBackend {
  return {
    probe: async () => {
      calls.push("probe");
      return { state: "available", code: "ready", message: "", missing: [] };
    },
    downloadLegalDoi: async (request) => {
      calls.push("downloadLegalDoi");
      return { kind: "attempt_error", identifier: request.identifier, code: "fixture", message: "" };
    },
    withBatchSession: async (run) => {
      calls.push("withBatchSession");
      return run(backend(calls));
    },
    reportBatchProgress: async () => {
      calls.push("reportBatchProgress");
      return true;
    },
    reportBatchPapers: async () => {
      calls.push("reportBatchPapers");
      return true;
    },
    keepSession: async () => {
      calls.push("keepSession");
      return true;
    },
    hourlyWait: async () => {
      calls.push("hourlyWait");
      return { waitSec: 0, limit: 500 };
    },
    holdSupported: async () => {
      calls.push("holdSupported");
      return true;
    },
    takeBatchRequests: () => {
      calls.push("takeBatchRequests");
      return { resume: [], stop: false };
    },
    schoolSwitch: async () => {
      calls.push("schoolSwitch");
      return { schools: [{ name: "甲大学", entityId: "https://idp.a.example/idp" }], group: true };
    },
    closeWindow: async () => {
      calls.push("closeWindow");
      return true;
    },
    parallelSetting: async () => {
      calls.push("parallelSetting");
      return { publishers: 2, perPublisher: 1, prefixes: {} };
    },
    cnkiSearch: async () => {
      calls.push("cnkiSearch");
      return { kind: "results", type: "all", site: "cn", query: "骨关节炎", field: "SU", results: [] };
    },
  };
}

async function callEach(wrapped: SchoolBackend, methods: readonly (typeof METHODS)[number][]): Promise<void> {
  for (const method of methods) {
    expect(typeof wrapped[method]).toBe("function");
    if (method === "probe") await wrapped.probe();
    if (method === "downloadLegalDoi") await wrapped.downloadLegalDoi({ identifier: "10.1000/one", outputDir: "/tmp" });
    if (method === "reportBatchProgress") {
      await wrapped.reportBatchProgress!({ id: "b", total: 1, done: 0, succeeded: 0, failed: 0, finished: false });
    }
    if (method === "reportBatchPapers") await wrapped.reportBatchPapers!({ id: "b", folder: "/tmp", papers: [] });
    if (method === "keepSession") await wrapped.keepSession!();
    if (method === "hourlyWait") await wrapped.hourlyWait!("Elsevier");
    if (method === "holdSupported") await wrapped.holdSupported!();
    if (method === "takeBatchRequests") wrapped.takeBatchRequests!("b");
    if (method === "schoolSwitch") await wrapped.schoolSwitch!();
    if (method === "closeWindow") await wrapped.closeWindow!(1);
    if (method === "parallelSetting") await wrapped.parallelSetting!();
    if (method === "cnkiSearch") await wrapped.cnkiSearch!({ query: "骨关节炎" });
  }
}

describe("backend wrappers", () => {
  it("pass on every method of the backend, also inside a batch's session", async () => {
    expect(unlisted).toEqual({});
    const wrappers: Array<[string, (inner: SchoolBackend) => SchoolBackend]> = [
      ["auto-update", (inner) => withAutoUpdate(inner, async () => undefined)],
      ["CLI progress", withCliSchoolProgress],
      ["both, as the CLI builds them", (inner) => withCliSchoolProgress(withAutoUpdate(inner, async () => undefined))],
      ["接着下's one window", resumeView],
    ];
    for (const [name, wrap] of wrappers) {
      const calls: string[] = [];
      const wrapped = wrap(backend(calls));
      await callEach(wrapped, METHODS.filter((method) => method !== "withBatchSession"));
      await wrapped.withBatchSession!((scoped) => callEach(scoped, METHODS.filter((method) => method !== "withBatchSession")));
      expect([name, calls]).toEqual([name, [...METHODS.filter((method) => method !== "withBatchSession"), "withBatchSession",
        ...METHODS.filter((method) => method !== "withBatchSession")]]);
    }
  });
});
