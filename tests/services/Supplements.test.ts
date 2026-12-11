import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "@jest/globals";
import { downloadBatch } from "../../src/capabilities/download/batch/batch.js";
import type { DownloadTier } from "../../src/capabilities/download/content/pdf/DownloadTier.js";
import { normalizeDownloadResult } from "../../src/infrastructure/school/SchoolResultNormalizer.js";
import { selectSchoolBatchSupport } from "../../src/infrastructure/school/SchoolReadiness.js";
import type { SchoolBackend, SchoolBatchUpdate, SchoolDownloadRequest } from "../../src/infrastructure/school/index.js";
import { fetchSupplementsOnly } from "../../src/capabilities/download/content/supplements/fetch.js";
import { decodeSchoolProgress } from "../../src/infrastructure/school/SchoolProgress.js";

const toolResult = (payload: unknown) => ({ content: [{ type: "text", text: JSON.stringify(payload) }] });
const escapeRe = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

describe("supplementary files", () => {
  it.each([
    ["supplements", "two_phase"], ["both", "two_phase"], ["both", "per_item"],
  ] as Array<["supplements" | "both", "two_phase" | "per_item"]>)("%s / %s keeps a serial attachment batch and finishes only after its last visit", async (content, mode) => {
    const root = mkdtempSync(join(tmpdir(), "supplement-progress-"));
    const requests: SchoolDownloadRequest[] = [];
    const updates: SchoolBatchUpdate[] = [];
    const sequence: string[] = [];
    const backend: SchoolBackend = {
      probe: async () => ({ state: "available", code: "ready", message: "", missing: [] }),
      downloadLegalDoi: async (request) => {
        requests.push(request);
        sequence.push(`visit:${request.identifier}`);
        return { kind: "attempt_error", identifier: request.identifier, code: "supplements_only", message: "",
          supplements: request.identifier === "10.1000/b" ? [{ label: "S1", status: "failed", reason: "http_404" }] : [] };
      },
      reportBatchProgress: async (update) => {
        updates.push(update);
        if (update.finished) sequence.push("finished");
        return true;
      },
    };
    const tiers = (): DownloadTier[] => [{ id: "oa", stage: "unpaywall", run: async () => {
      expect(content).toBe("both");
      return { status: "ok", verified: true, path: join(root, "main.pdf"), message: "fixture" };
    }}];
    try {
      const result = await downloadBatch({} as never, {
        content, mode, savePath: root, items: ["a", "b", "c"].map(id => ({ doi: `10.1000/${id}` })),
      }, backend, () => {}, tiers);
      expect(requests.map(r => r.batch)).toEqual([
        { id: result.batchId, index: 1, total: 3, done: 0, succeeded: 0, failed: 0 },
        { id: result.batchId, index: 2, total: 3, done: 1, succeeded: 1, failed: 0 },
        // With its PDF a paper whose file failed counts by the PDF (the file shows in the 失败
        // list); with supplementary files alone, the files are the paper.
        { id: result.batchId, index: 3, total: 3, done: 2,
          succeeded: content === "both" ? 2 : 1, failed: content === "both" ? 0 : 1 },
      ]);
      expect(requests.every(r => r.supplements === "only")).toBe(true);
      // The batch's end, once, after the last visit, with its outcome for the finished window (the last visit's own end
      // showed the finished card twice, Windows 2026-12-10).
      expect(sequence).toEqual(["visit:10.1000/a", "visit:10.1000/b", "visit:10.1000/c", "finished"]);
      expect(updates.at(-1)).toEqual(expect.objectContaining({ total: 3, done: 3, finished: true,
        succeeded: content === "both" ? 3 : 2, failed: content === "both" ? 0 : 1 }));
      // A file its page lists that the site answers 404 for: the site's error (外部原因, 2026-11-23).
      expect(updates.at(-1)?.results).toEqual(content === "supplements"
        ? expect.objectContaining({ content, main: 0, supplements: 0, no_supplements: 2,
            failures: [{ cls: "external", reason: "网站出错", doi: "10.1000/b" }] })
        : expect.objectContaining({ content, main: 3, failures: [] }));
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("reports a completed attachment check without claiming a PDF was saved", () => {
    expect(decodeSchoolProgress({ message: "school.stage:supplements_checked" }, "10.1000/example")).toEqual({
      identifier: "10.1000/example", stage: "supplements_checked",
      message: "补充材料检查已完成，正在整理文件结果。",
    });
  });
  it("keeps a confirmed empty discovery through normalization and the supplements-only flow", async () => {
    const outcome = normalizeDownloadResult(toolResult({
      success: false, error_type: "supplements_only", supplements: [],
    }), "10.3389/fbioe.2022.905869", "/out");
    const backend: SchoolBackend = {
      probe: async () => ({ state: "available", code: "ok", message: "", missing: [] }),
      downloadLegalDoi: async () => outcome,
    };
    expect(await fetchSupplementsOnly(backend, { identifier: "10.3389/fbioe.2022.905869", outputDir: "/out" })).toEqual([]);
    for (const invalid of [undefined, [{ status: "saved", file: "/elsewhere/s.pdf" }], [{ status: "invalid" }]]) {
      const unknown = normalizeDownloadResult(toolResult({
        success: false, error_type: "source_exception", supplements: invalid,
      }), "10.1000/unknown", "/out");
      expect(unknown).not.toHaveProperty("supplements");
      expect(await fetchSupplementsOnly({ ...backend, downloadLegalDoi: async () => unknown },
        { identifier: "10.1000/unknown", outputDir: "/out" })).toEqual([
          { label: "", status: "failed", reason: "source_exception" },
        ]);
    }
  });

  it("does not turn an unrelated backend error or an absent list into a successful empty check", async () => {
    for (const payload of [
      { success: false, error_type: "source_exception", supplements: [] },
      { success: true, file: "/out/main.pdf" },
    ]) {
      const outcome = normalizeDownloadResult(toolResult(payload), "10.1000/unknown", "/out");
      const backend: SchoolBackend = {
        probe: async () => ({ state: "available", code: "ok", message: "", missing: [] }),
        downloadLegalDoi: async () => outcome,
      };
      expect(await fetchSupplementsOnly(backend, { identifier: "10.1000/unknown", outputDir: "/out" }))
        .toEqual([{ label: "", status: "failed", reason: payload.success ? "supplements_not_reported" : "source_exception" }]);
    }
  });

  it("keeps saved files inside the output directory and code-like reasons only", () => {
    const outcome = normalizeDownloadResult(
      toolResult({
        success: true,
        file: "/out/x.pdf",
        supplements: [
          { status: "saved", file: "/out/10.1_x_supplements/S1.pdf", size: 1200.4, label: "Table S1 https://x.example/a\n data" },
          { status: "saved", file: "/elsewhere/S2.pdf", label: "outside" },
          { status: "failed", reason: "http_404", label: "S3" },
          { status: "failed", reason: "TimeoutError: waited 60 s for https://x", label: "S4" },
          { status: "weird", label: "dropped" },
        ],
      }),
      "10.1/x",
      "/out",
    );
    expect(outcome).toEqual(
      expect.objectContaining({
        supplements: [
          { status: "saved", file: resolve("/out/10.1_x_supplements/S1.pdf"), size: 1200, label: "Table S1 data" },
          { status: "failed", reason: "http_404", label: "S3" },
          { status: "failed", reason: "TimeoutError", label: "S4" },
        ],
      }),
    );
  });

  it("sends the supplements field only to a backend that declares it", () => {
    const base = {
      identifier: { type: "string" }, output_dir: { type: "string" }, scihub_enabled: { type: "boolean" },
      use_tor: { type: "boolean" }, use_vpnsci: { type: "boolean" }, bibtex: { type: "boolean" },
      strategy: { type: "string", enum: ["legal_only", "institutional_only"] },
    };
    const tool = (props: Record<string, unknown>) => [{ name: "school_download", inputSchema: { type: "object", properties: props } }];
    expect(selectSchoolBatchSupport(tool({ ...base, supplements: { type: "string", enum: ["with", "only"] } }), "legal_only").supplementsField).toBe(true);
    expect(selectSchoolBatchSupport(tool(base), "legal_only").supplementsField).toBe(false);
  });

  it("two_phase: entitled items ask for supplements, open items get a supplements-only visit", async () => {
    const requests: SchoolDownloadRequest[] = [];
    const backend: SchoolBackend = {
      probe: async () => ({ state: "available", code: "ok", message: "", missing: [] }),
      downloadLegalDoi: async (request) => {
        requests.push(request);
        return {
          kind: "attempt_error", identifier: request.identifier, code: "supplements_only", message: "",
          supplements: [{ status: "saved", file: `${request.outputDir}/s.pdf`, label: "S1" }],
        };
      },
      reportBatchProgress: async () => true,
    };
    const tiers = (): DownloadTier[] => [
      { id: "oa", stage: "unpaywall", run: async (c) => (c.doi === "10.1000/oa" ? { status: "ok", verified: true, path: "/tmp/oa.pdf", message: "ok" } : { status: "skipped", message: "no" }) },
      {
        id: "entitled_access", stage: "entitled_access",
        run: async (c) => {
          expect(c.withSupplements).toBe(true);
          return { status: "ok", verified: true, path: "/tmp/ent.pdf", message: "ok", supplements: [{ status: "saved", file: "/tmp/e/s.pdf", label: "E1" }] };
        },
      },
    ];
    const result = await downloadBatch(
      {} as never,
      { items: [{ doi: "10.1000/oa" }, { doi: "10.1000/closed" }], savePath: "/tmp/out", content: "both" },
      backend, () => {}, tiers,
    );
    expect(result.items.map((i) => i.supplements?.[0]?.label)).toEqual(["S1", "E1"]);
    expect(requests).toEqual([expect.objectContaining({ identifier: "10.1000/oa", supplements: "only", outputDir: expect.stringMatching(new RegExp(`^${escapeRe(resolve("/tmp/out"))}[\\\\/][^\\\\/]+$`)) })]);
    const ledger = readFileSync(join(result.runLog!, "items.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
    expect(ledger.find((i) => i.doi === "10.1000/oa").supplements[0].label).toBe("S1");
    expect(ledger.find((i) => i.doi === "10.1000/oa").stages.map((s: { stage: string }) => s.stage)).toContain("supplements");
  });

  it("a batch of the files alone sends its papers to the window, which opens 成功 and 失败 with them", async () => {
    // Windows, 2026-11-15: such a batch sent no list, and the finished card's counts did not open.
    const listed: Array<{ papers: Array<{ doi: string; state: string; path?: string }> }> = [];
    const backend: SchoolBackend = {
      probe: async () => ({ state: "available", code: "ready", message: "", missing: [] }),
      downloadLegalDoi: async (request) => request.identifier === "10.1000/a"
        ? { kind: "attempt_error", identifier: request.identifier, code: "supplements_only", message: "",
            supplements: [{ status: "saved", file: `${request.outputDir}/s.pdf`, label: "S1" }] }
        : { kind: "attempt_error", identifier: request.identifier, code: "entitlement_missing", message: "" },
      reportBatchPapers: async (update) => { listed.push(structuredClone(update)); return true; },
    };
    await downloadBatch({} as never, { items: [{ doi: "10.1000/a" }, { doi: "10.1000/b" }], savePath: "/tmp/out",
      content: "supplements" }, backend, () => {}, () => []);
    expect(listed[0].papers.map((paper) => paper.state)).toEqual(["open", "open"]);
    const last = new Map(listed.flatMap((update) => update.papers.map((paper) => [paper.doi, paper.state] as const)));
    expect([...last]).toEqual([["10.1000/a", "ok"], ["10.1000/b", "failed"]]);
    // With no PDF, the paper opens at its supplementary file (Windows, 2026-11-16: "没有这篇的 PDF").
    const opensAt = listed.flatMap((update) => update.papers).filter((paper) => paper.doi === "10.1000/a" && paper.path).at(-1)?.path;
    expect(opensAt).toMatch(/[\\/]s\.pdf$/);
  });

  it("stops during supplements without losing saved main texts or visiting later items", async () => {
    for (const mode of ["two_phase", "per_item"] as const) {
      for (const content of ["both", "supplements"] as const) {
        const visited: string[] = [];
        const backend: SchoolBackend = {
          probe: async () => ({ state: "available", code: "ready", message: "", missing: [] }),
          downloadLegalDoi: async (request) => {
            visited.push(request.identifier);
            return { kind: "attempt_error", identifier: request.identifier, code: "batch_stopped", message: "stopped" };
          },
        };
        const tiers = (): DownloadTier[] => [{ id: "oa", stage: "unpaywall",
          run: async (c) => ({ status: "ok", verified: true, path: `/tmp/${c.doi}.pdf`, message: "ok" }) }];
        const result = await downloadBatch({} as never, {
          items: [{ doi: "10.1000/a" }, { doi: "10.1000/b" }], content, mode,
        }, backend, () => {}, tiers);
        expect(visited).toEqual(["10.1000/a"]);
        expect(result.items[0].supplements?.[0]?.reason).toBe("batch_stopped");
        if (content === "both") {
          expect(result.items[0].status).toBe("ok");
          expect(result.items[0].path).toBe("/tmp/10.1000/a.pdf");
          if (mode === "two_phase") {
            expect(result.items[1].status).toBe("ok");
            expect(result.items[1].supplements?.[0]?.reason).toBe("batch_stopped");
          } else expect(result.items[1].status).toBe("error");
        } else expect(result.items.every((item) => item.status === "error")).toBe(true);
      }
    }
  });

  it("says after a stop how many saved papers still lack their files or Markdown, and offers 接着下 for them", async () => {
    // Windows, 2026-12-08: the open sources had saved every PDF, the stop cut 6 papers' files and Markdown short,
    // and the end line said none of it (nor 接着下, had no paper failed).
    const lines: string[] = [];
    const backend: SchoolBackend = {
      probe: async () => ({ state: "available", code: "ready", message: "", missing: [] }),
      downloadLegalDoi: async (request) =>
        ({ kind: "attempt_error", identifier: request.identifier, code: "batch_stopped", message: "stopped" }),
    };
    const tiers = (): DownloadTier[] => [{ id: "oa", stage: "unpaywall",
      run: async (c) => ({ status: "ok", verified: true, path: `/tmp/${c.doi}.pdf`, message: "ok" }) }];
    const result = await downloadBatch({} as never, {
      items: [{ doi: "10.1000/a" }, { doi: "10.1000/b" }, { doi: "10.1000/c" }], savePath: "/tmp/out", content: "both",
    }, backend, (line) => lines.push(line), tiers);
    expect(result.items.map((item) => item.status)).toEqual(["ok", "ok", "ok"]);
    expect(result.failed).toBe(0);
    const end = lines.find((line) => line.startsWith("[批量] 完成"));
    expect(end).toContain("成功 3，失败 0，共 3 篇。终止时还没做完 3 篇（补充材料 3）");
    expect(end).not.toContain("附录未下全");
    expect(lines.some((line) => line.includes("接着下"))).toBe(true);
  });

  it("keeps why a supplements-only visit failed in its record, and does not say 没取到 PDF of a saved paper", async () => {
    // Windows, 2026-12-08: the visit failed in 0.8 s (a backend tool error); the record kept the code alone, and the
    // end line said "附录未下全 1 篇：没取到 PDF 1" of a paper whose PDF was saved.
    const lines: string[] = [];
    const backend: SchoolBackend = {
      probe: async () => ({ state: "available", code: "ready", message: "", missing: [] }),
      downloadLegalDoi: async (request) => ({ kind: "attempt_error", identifier: request.identifier,
        code: "invalid_download_result", message: "School backend returned an unusable download result. "
          + "Error executing tool school_download: [WinError 2] The system cannot find the file specified: …" }),
    };
    const tiers = (): DownloadTier[] => [{ id: "oa", stage: "unpaywall",
      run: async (c) => ({ status: "ok", verified: true, path: `/tmp/${c.doi}.pdf`, message: "ok" }) }];
    const result = await downloadBatch({} as never, { items: [{ doi: "10.1000/a" }], savePath: "/tmp/out", content: "both" },
      backend, (line) => lines.push(line), tiers);
    expect(result.items[0].supplements).toEqual([{ label: "", status: "failed", reason: "invalid_download_result" }]);
    expect(lines.find((line) => line.startsWith("[批量] 完成"))).toContain("附录未下全 1 篇：附录没下载成功 1");
    const ledger = readFileSync(join(result.runLog!, "items.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
    const stage = ledger[0].stages.find((s: { stage: string }) => s.stage === "supplements");
    expect(stage.message).toBe("0/1 supplementary files saved. School backend returned an unusable download result. "
      + "Error executing tool school_download: [WinError 2] The system cannot find the file specified: …");
  });

  it.each(["two_phase", "per_item"] as const)("%s keeps the last saved files when stop arrives during backend cleanup", async (mode) => {
    const visited: string[] = [];
    const tiers = (): DownloadTier[] => [{ id: "entitled_access", stage: "entitled_access",
      run: async (context) => {
        visited.push(context.doi!);
        return { status: "ok", verified: true, path: "/tmp/saved.pdf", message: "saved",
          code: "batch_stopped",
          supplements: [{ status: "saved", label: "S1", file: "/tmp/supplement.txt" }] };
      } }];
    const result = await downloadBatch({} as never, {
      items: [{ doi: "10.1000/a" }, { doi: "10.1000/b" }], content: "both", mode,
    }, undefined, () => {}, tiers);
    expect(visited).toEqual(["10.1000/a"]);
    expect(result.items[0].status).toBe("ok");
    expect(result.items[0].path).toBe("/tmp/saved.pdf");
    expect(result.items[0].supplements?.[0].status).toBe("saved");
    expect(result.items[1].attempts.some(a => a.code === "batch_stopped")).toBe(true);
  });

  it("does nothing extra when supplements are not requested", async () => {
    const backend = { probe: async () => ({ state: "available", code: "", message: "", missing: [] }), downloadLegalDoi: async () => { throw new Error("must not be called"); } } as unknown as SchoolBackend;
    const tiers = (): DownloadTier[] => [{ id: "oa", stage: "unpaywall", run: async () => ({ status: "ok", verified: true, path: "/tmp/oa.pdf", message: "ok" }) }];
    const result = await downloadBatch({} as never, { items: [{ doi: "10.1000/oa" }] }, backend, () => {}, tiers);
    expect(result.items[0].supplements).toBeUndefined();
  });
});

describe("content switch", () => {
  const backendWith = (requests: SchoolDownloadRequest[]): SchoolBackend => ({
    probe: async () => ({ state: "available", code: "ok", message: "", missing: [] }),
    downloadLegalDoi: async (request) => {
      requests.push(request);
      return { kind: "attempt_error", identifier: request.identifier, code: "supplements_only", message: "",
        supplements: request.identifier === "10.1000/none" ? [] : [{ status: "saved", file: `${request.outputDir}/s.pdf`, label: "S1" }] };
    },
    reportBatchProgress: async () => true,
  });

  it("supplements: an empty completed check is not counted as a failure", async () => {
    const requests: SchoolDownloadRequest[] = [];
    const tiers = (): DownloadTier[] => [{ id: "oa", stage: "unpaywall", run: async () => { throw new Error("main text must not be fetched"); } }];
    const result = await downloadBatch(
      {} as never,
      { items: [{ doi: "10.1000/a" }, { doi: "10.1000/none" }], savePath: "/tmp/out", content: "supplements" },
      backendWith(requests), () => {}, tiers,
    );
    expect(result.content).toBe("supplements");
    expect(result.items.map((i) => [i.status, i.attempts.map((a) => a.stage)])).toEqual([["ok", ["supplements"]], ["ok", ["supplements"]]]);
    expect(result.succeeded).toBe(2);
    expect(result.failed).toBe(0);
    expect(result.items[1].attempts[0].status).toBe("skipped");
    expect(result.items[1].attempts[0].code).toBe("no_supplements");
    expect(requests.map((r) => r.supplements)).toEqual(["only", "only"]);
  });

  it("main (default): supplementary files are never requested", async () => {
    const requests: SchoolDownloadRequest[] = [];
    const tiers = (): DownloadTier[] => [
      { id: "oa", stage: "unpaywall", run: async () => ({ status: "skipped", message: "no" }) },
      { id: "entitled_access", stage: "entitled_access", run: async (c) => { expect(c.withSupplements).toBeUndefined(); return { status: "ok", verified: true, path: "/tmp/e.pdf", message: "ok" }; } },
    ];
    const result = await downloadBatch({} as never, { items: [{ doi: "10.1000/a" }] }, backendWith(requests), () => {}, tiers);
    expect(result.content).toBe("main");
    expect(requests).toEqual([]);
  });
});
