import axios from "axios";
import { existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, jest } from "@jest/globals";
import { Gate } from "../../src/infrastructure/http/hostGate.js";
import { runWithStageSignal } from "../../src/infrastructure/http/stageSignal.js";
import { downloadPdfFromUrl } from "../../src/infrastructure/pdf/PdfDownload.js";
import { downloadWithFallback } from "../../src/capabilities/download/content/pdf/OpenAccessFallbackService.js";
import { createRepositoryTier } from "../../src/capabilities/download/content/pdf/open/tiers/repositories.js";
import type { DownloadTier } from "../../src/capabilities/download/content/pdf/DownloadTier.js";

const never = () => new Promise<never>(() => undefined);

describe("download stage deadlines", () => {
  it("skips a stage that never answers and continues the funnel", async () => {
    const tiers: DownloadTier[] = [
      { id: "repositories", stage: "repositories", run: never },
      { id: "unpaywall", stage: "unpaywall", run: async () => ({ status: "ok", verified: true, path: "/tmp/x.pdf", message: "ok" }) },
    ];
    const result = await downloadWithFallback(
      {} as never,
      { source: "crossref", paperId: "10.1000/x", doi: "10.1000/x" },
      tiers,
      { stageTimeoutMs: 50 },
    );
    expect(result.status).toBe("ok");
    expect(result.attempts[0]).toEqual(
      expect.objectContaining({ stage: "repositories", status: "error", code: "stage_timeout" }),
    );
  });

  it("never applies the stage deadline to entitled access", async () => {
    const tiers: DownloadTier[] = [
      {
        id: "entitled_access",
        stage: "entitled_access",
        run: () => new Promise((resolve) => setTimeout(() => resolve({ status: "ok", verified: true, path: "/tmp/e.pdf", message: "ok" }), 120)),
      },
    ];
    const result = await downloadWithFallback(
      {} as never,
      { source: "crossref", paperId: "10.1000/x", doi: "10.1000/x" },
      tiers,
      { stageTimeoutMs: 20 },
    );
    expect(result.status).toBe("ok");
  });

  it("gives up on a hanging PubMed Central lookup within the request deadline", async () => {
    const get = jest.spyOn(globalThis, "fetch").mockImplementation(() => never());
    const started = Date.now();
    const result = await createRepositoryTier(30).run({
      searchers: {} as never,
      source: "crossref",
      paperId: "10.1000/x",
      doi: "10.1000/x",
      savePath: "/tmp",
      useEntitledAccess: false,
      useSciHub: false,
    });
    expect(result.status).toBe("error");
    expect(result.message).toContain("timed out");
    expect(Date.now() - started).toBeLessThan(2_000);
    get.mockRestore();
  });

  // Backlog 27 (public PR #12): a stage past its deadline was no longer awaited but went on in the background.
  describe("a stage past its deadline is cancelled", () => {
    /** A server that starts a PDF and then stops sending; resolves `closed` when the client hangs up. */
    async function stallingPdfServer(): Promise<{ server: Server; url: string; closed: Promise<void> }> {
      let hungUp!: () => void;
      const closed = new Promise<void>((resolve) => (hungUp = resolve));
      const server = createServer((request, response) => {
        response.writeHead(200, { "content-type": "application/pdf", "content-length": "200000" });
        response.write(Buffer.concat([Buffer.from("%PDF-1.7\n"), Buffer.alloc(20_000, 0x20)]));
        request.socket.on("close", () => hungUp());
      });
      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
      return { server, url: `http://127.0.0.1:${(server.address() as { port: number }).port}/paper.pdf`, closed };
    }

    it("stops the PDF download and leaves no file behind", async () => {
      const { server, url, closed } = await stallingPdfServer();
      const dir = mkdtempSync(join(tmpdir(), "paper-search-stage-"));
      let target = "";
      try {
        const tiers: DownloadTier[] = [{
          id: "unpaywall", stage: "unpaywall",
          run: async (context) => {
            target = context.savePath;
            return { status: "ok", path: await downloadPdfFromUrl(url, context.savePath, "stalled"), message: "ok" };
          },
        }];
        const result = await downloadWithFallback({} as never, { source: "crossref", paperId: "10.1000/x", doi: "10.1000/x", savePath: dir }, tiers, { stageTimeoutMs: 300 });
        expect(result.attempts[0]).toEqual(expect.objectContaining({ stage: "unpaywall", code: "stage_timeout" }));
        await closed; // the connection is closed, not left running
        await new Promise((resolve) => setTimeout(resolve, 50));
        expect(existsSync(join(target, "stalled.pdf"))).toBe(false);
        expect(readdirSync(dir, { recursive: true }).filter((name) => String(name).endsWith(".pdf"))).toEqual([]);
      } finally {
        server.closeAllConnections();
        server.close();
        rmSync(dir, { recursive: true, force: true });
      }
    });

    it("cancels requests started inside the stage", async () => {
      const { server, url } = await stallingPdfServer();
      try {
        const controller = new AbortController();
        const request = runWithStageSignal(controller.signal, () => axios.get(url, { responseType: "arraybuffer" }));
        setTimeout(() => controller.abort(), 100);
        await expect(request).rejects.toThrow(/cancel|abort/i);
      } finally {
        server.closeAllConnections();
        server.close();
      }
    });

    it("lets a cancelled download leave its site's queue without upsetting the count", async () => {
      const gate = new Gate(1);
      let release!: () => void;
      const first = gate.run(() => new Promise<string>((resolve) => (release = () => resolve("first"))));
      const controller = new AbortController();
      const waiting = gate.run(async () => "never", controller.signal);
      const third = gate.run(async () => "third");
      controller.abort();
      await expect(waiting).rejects.toThrow(/Cancelled/);
      release();
      await expect(first).resolves.toBe("first");
      await expect(third).resolves.toBe("third");
      await expect(gate.run(async () => "after")).resolves.toBe("after");
    });
  });
});
