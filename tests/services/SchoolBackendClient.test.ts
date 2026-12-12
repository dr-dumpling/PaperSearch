import { ChildProcess, spawn } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  jest,
} from "@jest/globals";
import {
  StdioRpcClient,
  StdioRpcTransport,
} from "../../src/infrastructure/school/StdioRpcClient.js";
import {
  SCHOOL_DOWNLOAD_TIMEOUT_MS,
  SCHOOL_STARTUP_TIMEOUT_MS,
  SchoolBackendClient,
  endLeftoverBrowser,
  resolveDefaultSchoolProfileDir,
} from "../../src/infrastructure/school/SchoolBackendClient.js";
import {
  createSchoolBackend,
  type SchoolBackend,
  type SchoolProgress,
} from "../../src/infrastructure/school/index.js";
import * as schoolPort from "../../src/infrastructure/school/index.js";
import { setPaperSearchVersion } from "../../src/config/version.js";
import { classifyFailureCode } from "../../src/infrastructure/runlog/failureClass.js";
import { onceMoreAtEnd, onceMoreSaid } from "../../src/capabilities/download/batch/itemOutcome.js";
import { DownloadCnkiSchema } from "../../src/capabilities/cnki/schemas.js";

interface FakeLogEntry {
  event: "start" | "call" | "signal" | "list" | "initialize";
  cursor?: string | null;
  pid?: number;
  dataDir?: string | null;
  parentSecretPresent?: boolean;
  ioEncoding?: string | null;
  /** PAPER_SEARCH_VERSION as the backend was given it. */
  version?: string | null;
  argv?: string[];
  tool?: string;
  arguments?: Record<string, unknown>;
  /** school_hourly_wait: the publisher asked about. */
  publisher?: string;
  signal?: string;
}

const FIXTURE = join(
  process.cwd(),
  "tests/fixtures/school/fake/fake-school-mcp.mjs",
);
const EXIT_IMMEDIATELY_FIXTURE = join(
  process.cwd(),
  "tests/fixtures/school/fake/exit-immediately.mjs",
);
const LIFECYCLE_FIXTURE = join(
  process.cwd(),
  "tests/fixtures/school/fake/lifecycle-child.mjs",
);

// Each test waits for a step the fake backend takes, not for a moment: a loaded machine (a full jest with
// pytest beside it) took seconds to start a fake backend that starts in 0.1 s alone, and tests that gave it
// 500 ms or 2 s failed by turns (backlog 33 ①). The test's own waiting runs on real time, also while a test
// holds the client's clock (holdClientClock), so these are taken before any test can fake them.
const realSetTimeout = globalThis.setTimeout;
const realClearTimeout = globalThis.clearTimeout;
const realNow = performance.now.bind(performance);
/** How long the test waits for one step at most: a limit no machine's pace comes near, under jest's 30 s. */
const STEP_LIMIT_MS = 10_000;

async function waitUntil(
  reached: () => boolean,
  what: string,
  limitMs = STEP_LIMIT_MS,
): Promise<void> {
  const end = realNow() + limitMs;
  while (!reached()) {
    if (realNow() > end) throw new Error(`Waited ${limitMs} ms for ${what}.`);
    await new Promise((resolvePromise) => realSetTimeout(resolvePromise, 20));
  }
}

async function settles<T>(promise: Promise<T>, what: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<never>((_, rejectPromise) => {
    timer = realSetTimeout(
      () => rejectPromise(new Error(`${what} had not settled after ${STEP_LIMIT_MS} ms.`)),
      STEP_LIMIT_MS,
    );
  });
  try {
    return await Promise.race([promise, limit]);
  } finally {
    realClearTimeout(timer);
  }
}

describe("SchoolBackendClient", () => {
  const originalSecret = process.env.PAPER_SEARCH_FAKE_PARENT_SECRET;
  const originalSchoolDataDir = process.env.SCHOOL_DATA_DIR;
  let tempDir: string;
  let profileDir: string;
  let userDefaultProfileDir: string;
  let logPath: string;

  beforeEach(() => {
    tempDir = mkdtempSync(join(tmpdir(), "paper-search school;safe-"));
    profileDir = join(tempDir, "paper-search-owned-profile");
    userDefaultProfileDir = join(tempDir, "user-default-school-profile");
    logPath = join(tempDir, "fake calls;not-shell.jsonl");
    process.env.PAPER_SEARCH_FAKE_PARENT_SECRET = "must-not-reach-child";
    process.env.SCHOOL_DATA_DIR = userDefaultProfileDir;
  });

  afterEach(() => {
    jest.useRealTimers();
    // A test that failed with its client still waiting leaves no backend behind to keep jest running.
    for (const pid of startedPids().filter(isProcessAlive)) {
      try {
        process.kill(pid, "SIGKILL");
      } catch {
        // It ended meanwhile.
      }
    }
    if (originalSecret === undefined)
      delete process.env.PAPER_SEARCH_FAKE_PARENT_SECRET;
    else process.env.PAPER_SEARCH_FAKE_PARENT_SECRET = originalSecret;
    if (originalSchoolDataDir === undefined)
      delete process.env.SCHOOL_DATA_DIR;
    else process.env.SCHOOL_DATA_DIR = originalSchoolDataDir;
    rmSync(tempDir, { recursive: true, force: true });
  });

  it("freezes the production profile and timeout defaults", () => {
    expect(
      resolveDefaultSchoolProfileDir(
        { XDG_DATA_HOME: "/tmp/xdg-data" },
        "/tmp/home",
      ),
    ).toBe(join(resolve("/tmp/xdg-data"), "paper-search-cli", "school"));
    expect(resolveDefaultSchoolProfileDir({}, "/tmp/home")).toBe(
      join("/tmp/home", ".local", "share", "paper-search-cli", "school"),
    );
    expect(SCHOOL_STARTUP_TIMEOUT_MS).toBe(15_000);
    expect(SCHOOL_DOWNLOAD_TIMEOUT_MS).toBe(1_200_000);
  });

  it("delivers only request-bound fixed stages through the stable optional callback", async () => {
    const events: SchoolProgress[] = [];
    const outcome = await fakeClient("progress_valid").downloadLegalDoi({
      identifier: "https://doi.org/10.1000/TARGET",
      outputDir: tempDir,
      onProgress: (event) => events.push(event),
    });
    expect(outcome.kind).toBe("success");
    expect(events.map((event) => event.stage)).toEqual([
      "opening_article",
      "waiting_login",
      "waiting_verification",
      "fetching_pdf",
    ]);
    for (const event of events) {
      expect(event.identifier).toBe("10.1000/target");
      expect(event.message).toMatch(/[\u4e00-\u9fff]/);
      expect(Object.keys(event).sort()).toEqual([
        "identifier",
        "message",
        "stage",
      ]);
    }
    expect(JSON.stringify(events)).not.toMatch(
      /cookie|token|private|https|do-not-leak/,
    );
    const calls = readLog().filter((entry) => entry.event === "call");
    expect(calls.map((entry) => entry.tool)).toEqual([
      "school_cache_clear",
      "school_download",
    ]);
    expect(Object.keys(calls[1].arguments!).sort()).toEqual([
      "bibtex",
      "identifier",
      "output_dir",
      "scihub_enabled",
      "strategy",
      "use_tor",
    ]);
    await expectAllChildrenExited();
  });

  it("keeps older servers without progress compatible", async () => {
    const onProgress = jest.fn();
    const result = await fakeClient("success").downloadLegalDoi({
      identifier: "10.1000/target",
      outputDir: tempDir,
      onProgress,
    });
    expect(result.kind).toBe("success");
    expect(onProgress).not.toHaveBeenCalled();
  });

  it("asks an extension older than the Markdown for no page alone: it says to update it", async () => {
    // The fake's download tool has no fulltext field, as an extension from before 0.7.0.
    const client = fakeClient("success");
    const pageOnly = await client.downloadLegalDoi({ identifier: "10.1000/target", outputDir: tempDir, fulltext: "only" });
    expect(pageOnly).toEqual(expect.objectContaining({ kind: "attempt_error", code: "school_update_needed",
      message: expect.stringContaining("paper-search school update") }));
    expect(readLog().filter((entry) => entry.event === "call" && entry.tool === "school_download")).toEqual([]);
    // A visit for the PDF goes on, without the page.
    const withPdf = await client.downloadLegalDoi({ identifier: "10.1000/target", outputDir: tempDir, fulltext: "with" });
    expect(withPdf.kind).toBe("success");
  });

  it("asks an extension that cannot take another school for none: the user's school would not be used (2026-11-17)", async () => {
    // The fake's download tool has no school field, as an extension from before several saved schools.
    const client = fakeClient("success");
    const other = await client.downloadLegalDoi({ identifier: "10.1000/target", outputDir: tempDir, school: "Red Magnolia University" });
    expect(other).toEqual(expect.objectContaining({ kind: "attempt_error", code: "school_update_needed" }));
    expect(readLog().filter((entry) => entry.event === "call" && entry.tool === "school_download")).toEqual([]);
  });

  it("does not let a progress observer change the result or leak its exception", async () => {
    const result = await fakeClient("progress_valid").downloadLegalDoi({
      identifier: "10.1000/target",
      outputDir: tempDir,
      onProgress: () => {
        throw new Error("cookie=private");
      },
    });
    expect(result.kind).toBe("success");
    expect(JSON.stringify(result)).not.toContain("private");
  });

  it("does not deliver a notification for a different request token", async () => {
    const onProgress = jest.fn();
    const result = await fakeClient("progress_wrong_token").downloadLegalDoi({
      identifier: "10.1000/target",
      outputDir: tempDir,
      onProgress,
    });
    expect(onProgress).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      kind: "attempt_error",
      code: "invalid_download_result",
    });
    expect(JSON.stringify(result)).not.toContain("progressToken");
  });

  it("stops progress on cancellation and releases the profile lock", async () => {
    const controller = new AbortController();
    const events: SchoolProgress[] = [];
    const result = await fakeClient("progress_hang").downloadLegalDoi({
      identifier: "10.1000/target",
      outputDir: tempDir,
      signal: controller.signal,
      onProgress: (event) => {
        events.push(event);
        controller.abort();
      },
    });
    expect(result).toMatchObject({ kind: "attempt_error", code: "cancelled" });
    expect(events).toHaveLength(1);
    expect(existsSync(join(profileDir, ".paper-search-download.lock"))).toBe(
      false,
    );
    await expectAllChildrenExited();
  });

  it("keeps the download deadline bounded despite progress heartbeats", async () => {
    const result = await fakeClient("progress_heartbeat", {
      downloadTimeoutMs: 150,
    }).downloadLegalDoi({
      identifier: "10.1000/target",
      outputDir: tempDir,
      onProgress: () => {},
    });
    expect(result).toMatchObject({
      kind: "attempt_error",
      code: "download_timeout",
    });
    await expectAllChildrenExited();
  });

  it("exposes a stable backend port without MCP-specific call methods", () => {
    const backend: SchoolBackend = createSchoolBackend();

    expect(typeof backend.probe).toBe("function");
    expect(typeof backend.downloadLegalDoi).toBe("function");
    expect(backend).not.toHaveProperty("callTool");
    expect(backend).not.toHaveProperty("transport");
    expect(schoolPort).not.toHaveProperty("SchoolBackendClient");
  });

  it("accepts the compatible contract and additive optional fields", async () => {
    const readiness = await fakeClient("extra_optional").probe();

    expect(readiness).toEqual({
      state: "available",
      code: "ready",
      message: "School backend MCP contract is compatible.",
      missing: [],
    });
    const [start] = readLog().filter((entry) => entry.event === "start");
    expect(start).toEqual(
      expect.objectContaining({
        dataDir: resolve(profileDir),
        parentSecretPresent: false,
        ioEncoding: "utf-8",
      }),
    );
    expect(start.argv).toContain(logPath);
    expect(existsSync(userDefaultProfileDir)).toBe(false);
    expect(readLog().filter((entry) => entry.event === "call")).toEqual([]);
  });

  it("tells the backend the version this command runs, as its package.json says (0.9.2 candidate, 2026-12-11)", async () => {
    // A constant of the client's own stayed 0.9.1 in the 0.9.2 candidate: the settings window opened from the progress
    // window judged the running version by it (updates.py), and the Markdown report named it.
    setPaperSearchVersion("9.9.9-test");
    try {
      expect((await fakeClient("extra_optional").probe()).state).toBe("available");
    } finally {
      setPaperSearchVersion("");
    }
    const [start] = readLog().filter((entry) => entry.event === "start");
    expect(start.version).toBe("9.9.9-test");
  });

  it.each([
    ["wrong_server", "server_name_mismatch"],
    ["missing_download", "missing_download_tool"],
    ["missing_clear", "missing_cache_clear_tool"],
    ["extra_required", "download_schema_incompatible"],
    ["bad_field_type", "download_schema_incompatible"],
    ["strategy_rejects_legal_only", "download_schema_incompatible"],
    ["scihub_requires_true", "download_schema_incompatible"],
    ["clear_without_identifier", "cache_clear_schema_incompatible"],
    ["duplicate_tools", "ambiguous_tool_contract"],
    ["pagination_cycle", "tools_list_incomplete"],
  ])("classifies %s as an incompatible backend", async (scenario, code) => {
    const readiness = await fakeClient(scenario).probe();

    expect(readiness).toEqual(
      expect.objectContaining({
        state: "incompatible",
        code,
        missing: [],
      }),
    );
    expect(readLog().filter((entry) => entry.event === "call")).toEqual([]);
  });

  it("accepts a cache-clear schema that requires the identifier", async () => {
    const readiness = await fakeClient("clear_identifier_required").probe();

    expect(readiness).toEqual(
      expect.objectContaining({ state: "available", code: "ready" }),
    );
    expect(readLog().filter((entry) => entry.event === "call")).toEqual([]);
  });

  it("accepts and invokes a newer contract requiring policy fields we already send", async () => {
    const outcome = await fakeClient("compatible_required").downloadLegalDoi({
      identifier: "10.1000/example",
      outputDir: tempDir,
    });

    expect(outcome.kind).toBe("success");
    expect(
      readLog()
        .filter((entry) => entry.event === "call")
        .map((entry) => entry.tool),
    ).toEqual(["school_cache_clear", "school_download"]);
  });

  it("reads all tool pages before declaring compatibility without invoking tools", async () => {
    const readiness = await fakeClient("paginated_tools").probe();

    expect(readiness.state).toBe("available");
    expect(
      readLog()
        .filter((entry) => entry.event === "list")
        .map((entry) => entry.cursor),
    ).toEqual([null, "download", "clear"]);
    expect(readLog().filter((entry) => entry.event === "call")).toEqual([]);
    await expectAllChildrenExited();
  });

  it("keeps later tool pages inside the startup deadline", async () => {
    holdClientClock();
    const probe = fakeClient("pagination_hang", {
      startupTimeoutMs: 500,
    }).probe();
    // The second page is asked for and never answered; then the startup deadline passes. A page with a
    // deadline of its own (the tool timeout) would still be waiting.
    await waitUntil(
      () => readLog().filter((entry) => entry.event === "list").length === 2,
      "the second tool page",
    );
    await jest.advanceTimersByTimeAsync(500);
    const readiness = await settles(probe, "the probe at its startup deadline");
    jest.useRealTimers();

    expect(readiness.code).toBe("startup_timeout");
    expect(readLog().filter((entry) => entry.event === "list")).toHaveLength(2);
    await expectAllChildrenExited();
  });

  it("rechecks an upstream change on the next session instead of caching readiness", async () => {
    const scenarioPath = join(tempDir, "upstream-scenario.txt");
    writeFileSync(scenarioPath, "success");
    const client = new SchoolBackendClient({
      command: process.execPath,
      args: [FIXTURE, "--scenario-file", scenarioPath, "--log", logPath],
      profileDir,
    });
    expect((await client.probe()).state).toBe("available");

    writeFileSync(scenarioPath, "extra_required");
    const outcome = await client.downloadLegalDoi({
      identifier: "10.1000/example",
      outputDir: tempDir,
    });
    expect(outcome).toEqual(
      expect.objectContaining({
        kind: "backend_unavailable",
        readiness: expect.objectContaining({
          code: "download_schema_incompatible",
        }),
      }),
    );
    expect(readLog().filter((entry) => entry.event === "call")).toEqual([]);
    await expectAllChildrenExited();
  });

  it("classifies a missing executable without leaking the attempted command", async () => {
    const client = new SchoolBackendClient({
      command: join(tempDir, "missing school;do-not-run"),
      args: ["run"],
      profileDir,
      startupTimeoutMs: 200,
      cleanupTimeoutMs: 500,
    });

    const readiness = await client.probe();

    expect(readiness).toEqual({
      state: "absent",
      code: "executable_missing",
      message: "School backend executable was not found.",
      missing: ["school"],
    });
    expect(JSON.stringify(readiness)).not.toContain(tempDir);
  });

  it("uses one canonical DOI for clear then download with fixed safe arguments", async () => {
    const outputDir = join(tempDir, "downloads");
    const outcome = await fakeClient("success").downloadLegalDoi({
      identifier: "https://doi.org/10.1000/Example",
      outputDir,
    });

    expect(outcome).toEqual({
      kind: "success",
      identifier: "10.1000/example",
      path: "/tmp/fake-school.pdf",
      source: "Publisher(Campus)",
    });
    const entries = readLog();
    const starts = entries.filter((entry) => entry.event === "start");
    const calls = entries.filter((entry) => entry.event === "call");
    expect(starts).toHaveLength(1);
    expect(starts[0]).toEqual(
      expect.objectContaining({
        dataDir: resolve(profileDir),
        parentSecretPresent: false,
      }),
    );
    expect(calls.map((entry) => entry.tool)).toEqual([
      "school_cache_clear",
      "school_download",
    ]);
    expect(calls[0].arguments).toEqual({ identifier: "10.1000/example" });
    expect(calls[1].arguments).toEqual({
      identifier: "10.1000/example",
      output_dir: resolve(outputDir),
      scihub_enabled: false,
      use_tor: false,
      bibtex: false,
      strategy: "legal_only",
    });
  });

  it.each([
    ["strategy_enum_institutional", "institutional_only"],
    ["strategy_enum_without_institutional", "legal_only"],
    ["success", "legal_only"],
  ])(
    "selects the download strategy from the advertised schema (%s)",
    async (scenario, strategy) => {
      const client = fakeClient(scenario);
      expect(await client.probe()).toEqual(
        expect.objectContaining({ state: "available", code: "ready" }),
      );
      const outcome = await client.downloadLegalDoi({
        identifier: "10.1000/strategy",
        outputDir: tempDir,
      });
      expect(outcome.kind).toBe("success");
      const download = readLog().find(
        (entry) =>
          entry.event === "call" && entry.tool === "school_download",
      );
      expect(download?.arguments).toEqual(
        expect.objectContaining({
          strategy,
          scihub_enabled: false,
          use_tor: false,
        }),
      );
    },
  );

  it("injects the dedicated profile and clears the DOI on every invocation", async () => {
    const client = fakeClient("success");

    await client.downloadLegalDoi({
      identifier: "10.1000/one",
      outputDir: tempDir,
    });
    await client.downloadLegalDoi({
      identifier: "10.1000/two",
      outputDir: tempDir,
    });

    const entries = readLog();
    expect(
      entries
        .filter((entry) => entry.event === "start")
        .map((entry) => entry.dataDir),
    ).toEqual([resolve(profileDir), resolve(profileDir)]);
    expect(
      entries
        .filter((entry) => entry.event === "call")
        .map((entry) => [entry.tool, entry.arguments?.identifier]),
    ).toEqual([
      ["school_cache_clear", "10.1000/one"],
      ["school_download", "10.1000/one"],
      ["school_cache_clear", "10.1000/two"],
      ["school_download", "10.1000/two"],
    ]);
  });

  it("treats cache clear zero as a successful no-op", async () => {
    const outcome = await fakeClient("clear_zero").downloadLegalDoi({
      identifier: "doi:10.1000/no-cache",
      outputDir: tempDir,
    });

    expect(outcome.kind).toBe("success");
    expect(
      readLog()
        .filter((entry) => entry.event === "call")
        .map((entry) => entry.tool),
    ).toEqual(["school_cache_clear", "school_download"]);
  });

  it.each(["clear_is_error", "clear_malformed", "clear_hang"])(
    "does not download when DOI-scoped cache clear fails in %s",
    async (scenario) => {
      // Only the clear that hangs is given a short time: the others answer, and are to be judged by what they say.
      const outcome = await fakeClient(scenario, {
        toolTimeoutMs: scenario === "clear_hang" ? 100 : undefined,
      }).downloadLegalDoi({
        identifier: "10.1000/cache-failure",
        outputDir: tempDir,
      });

      expect(outcome).toEqual(
        expect.objectContaining({
          kind: "backend_unavailable",
          readiness: expect.objectContaining({
            state: "incompatible",
            code: "cache_clear_failed",
          }),
        }),
      );
      expect(JSON.stringify(outcome)).not.toMatch(/do-not-leak|https?:\/\//);
      expect(
        readLog()
          .filter((entry) => entry.event === "call")
          .map((entry) => entry.tool),
      ).toEqual(["school_cache_clear"]);
      await expectAllChildrenExited();
    },
  );

  it("keeps a business download failure request-scoped and redacted", async () => {
    const client = fakeClient("business_error");
    const readinessBefore = await client.probe();
    const outcome = await client.downloadLegalDoi({
      identifier: "10.1000/paywall",
      outputDir: tempDir,
    });
    const readinessAfter = await client.probe();

    expect(readinessBefore.state).toBe("available");
    expect(readinessAfter.state).toBe("available");
    expect(outcome).toEqual(
      expect.objectContaining({
        kind: "attempt_error",
        identifier: "10.1000/paywall",
        code: "login_required",
      }),
    );
    expect(JSON.stringify(outcome)).not.toMatch(
      /do-not-leak|cookie|https?:\/\//i,
    );
  });

  it.each([
    "download_is_error",
    "download_malformed",
    "download_multiple_blocks",
  ])(
    "rejects an unusable download tool result in %s without changing compatibility",
    async (scenario) => {
      const client = fakeClient(scenario);
      const outcome = await client.downloadLegalDoi({
        identifier: "10.1000/unusable",
        outputDir: tempDir,
      });

      expect(outcome).toEqual(
        expect.objectContaining({
          kind: "attempt_error",
          identifier: "10.1000/unusable",
          code: "invalid_download_result",
        }),
      );
      expect(JSON.stringify(outcome)).not.toMatch(/do-not-leak|https?:\/\//);
      expect((await client.probe()).state).toBe("available");
    },
  );

  it("keeps unknown source labels as diagnostics rather than compatibility gates", async () => {
    const source = "Future Publisher Route";
    const outcome = await fakeClient("success", { source }).downloadLegalDoi({
      identifier: "10.1000/future-source",
      outputDir: tempDir,
    });

    expect(outcome).toEqual(
      expect.objectContaining({
        kind: "success",
        source,
      }),
    );
  });

  it("times out a stalled download, closes the child, and reports an attempt error", async () => {
    const outcome = await fakeClient("download_hang", {
      downloadTimeoutMs: 100,
    }).downloadLegalDoi({
      identifier: "10.1000/timeout",
      outputDir: tempDir,
    });

    expect(outcome).toEqual(
      expect.objectContaining({
        kind: "attempt_error",
        identifier: "10.1000/timeout",
        code: "download_timeout",
      }),
    );
    await expectAllChildrenExited();
  });

  it("times out a stalled initialize handshake and closes the child", async () => {
    holdClientClock();
    const probe = fakeClient("initialize_hang", {
      startupTimeoutMs: 500,
    }).probe();
    await waitUntil(
      () => readLog().some((entry) => entry.event === "initialize"),
      "the initialize request",
    );
    await jest.advanceTimersByTimeAsync(500);
    const readiness = await settles(probe, "the probe at its startup deadline");
    jest.useRealTimers();

    expect(readiness).toEqual({
      state: "incompatible",
      code: "startup_timeout",
      message: "School backend MCP startup timed out.",
      missing: [],
    });
    await expectAllChildrenExited();
  });

  it("uses one startup deadline across initialize and tools/list", async () => {
    holdClientClock();
    // Initialize is answered at once but takes 300 of the 500 ms on the client's clock; tools/list is never answered.
    const originalConnect = StdioRpcClient.prototype.connect;
    const connectSpy = jest
      .spyOn(StdioRpcClient.prototype, "connect")
      .mockImplementation(async function (
        this: StdioRpcClient,
        ...args: Parameters<StdioRpcClient["connect"]>
      ) {
        await originalConnect.apply(this, args);
        jest.advanceTimersByTime(300);
      });

    try {
      const probe = fakeClient("tools_list_hang", {
        startupTimeoutMs: 500,
      }).probe();
      await waitUntil(
        () => readLog().some((entry) => entry.event === "list"),
        "the tools/list request",
      );
      // One deadline leaves tools/list the 200 ms initialize did not use; two would give it 500 of its own.
      await jest.advanceTimersByTimeAsync(200);
      const readiness = await settles(probe, "the probe at its startup deadline");

      expect(readiness).toEqual(
        expect.objectContaining({
          state: "incompatible",
          code: "startup_timeout",
        }),
      );
    } finally {
      connectSpy.mockRestore();
      jest.useRealTimers();
    }
    await expectAllChildrenExited();
  });

  it("uses the same hard deadline across transport start and initialize", async () => {
    holdClientClock();
    // The transport's start takes 700 of the 1000 ms on the client's clock; initialize is never answered.
    const originalStart = StdioRpcTransport.prototype.start;
    const startSpy = jest
      .spyOn(StdioRpcTransport.prototype, "start")
      .mockImplementation(async function (this: StdioRpcTransport) {
        await originalStart.call(this);
        jest.advanceTimersByTime(700);
      });

    try {
      const probe = fakeClient("initialize_hang", {
        startupTimeoutMs: 1_000,
      }).probe();
      await waitUntil(
        () => readLog().some((entry) => entry.event === "initialize"),
        "the initialize request",
      );
      // The same deadline leaves initialize 300 ms; a deadline from the end of start would leave it 1000.
      await jest.advanceTimersByTimeAsync(300);
      const readiness = await settles(probe, "the probe at its startup deadline");

      expect(readiness).toEqual(
        expect.objectContaining({
          state: "incompatible",
          code: "startup_timeout",
        }),
      );
    } finally {
      startSpy.mockRestore();
      jest.useRealTimers();
    }
    await expectAllChildrenExited();
  });

  it("classifies a nonzero child exit after tools/list as incompatible", async () => {
    // The client looks for an exit 25 ms after the tool list; a loaded machine can take longer than that to
    // run the fake's exit, and the probe then said ready. The exit now comes before the client looks, as
    // from a backend that exits as soon as it has listed its tools.
    const originalListTools = StdioRpcClient.prototype.listTools;
    const listSpy = jest
      .spyOn(StdioRpcClient.prototype, "listTools")
      .mockImplementation(async function (
        this: StdioRpcClient,
        ...args: Parameters<StdioRpcClient["listTools"]>
      ) {
        const tools = await originalListTools.apply(this, args);
        const pids = startedPids();
        await waitUntil(
          () => pids.length > 0 && !pids.some(isProcessAlive),
          "the backend to exit after its tool list",
        );
        return tools;
      });

    try {
      const readiness = await fakeClient("exit_nonzero_after_list").probe();

      expect(readiness).toEqual({
        state: "incompatible",
        code: "process_exited_nonzero",
        message: "School backend MCP process exited with an error.",
        missing: [],
      });
    } finally {
      listSpy.mockRestore();
    }
    await expectAllChildrenExited();
  });

  it("captures an immediate nonzero child exit during startup", async () => {
    const readiness = await new SchoolBackendClient({
      command: process.execPath,
      args: [EXIT_IMMEDIATELY_FIXTURE],
      profileDir,
      startupTimeoutMs: 15_000,
      cleanupTimeoutMs: 5_000,
    }).probe();

    expect(readiness).toEqual({
      state: "incompatible",
      code: "process_exited_nonzero",
      message: "School backend MCP process exited with an error.",
      missing: [],
    });
  });

  it("rejects malformed MCP stdout even if the server later responds", async () => {
    const readiness = await fakeClient("stdout_malformed").probe();

    expect(readiness).toEqual({
      state: "incompatible",
      code: "protocol_error",
      message: "School backend MCP stdout contained invalid protocol data.",
      missing: [],
    });
    expect(readLog().filter((entry) => entry.event === "call")).toEqual([]);
    await expectAllChildrenExited();
  });

  it("cancels an in-flight download and still closes the child", async () => {
    const controller = new AbortController();
    const promise = fakeClient("download_hang").downloadLegalDoi({
      identifier: "10.1000/cancelled",
      outputDir: tempDir,
      signal: controller.signal,
    });
    void abortOnceLogged(
      controller,
      (entry) => entry.event === "call" && entry.tool === "school_download",
    );

    await expect(promise).resolves.toEqual({
      kind: "attempt_error",
      identifier: "10.1000/cancelled",
      code: "cancelled",
      message: "School backend download was cancelled.",
    });
    await expectAllChildrenExited();
  });

  it("classifies a cancelled readiness probe before startup timeout", async () => {
    const controller = new AbortController();
    const promise = fakeClient("startup_hang").probe(controller.signal);
    void abortOnceLogged(controller, (entry) => entry.event === "start");

    await expect(promise).resolves.toEqual({
      state: "incompatible",
      code: "probe_cancelled",
      message: "School backend MCP readiness probe was cancelled.",
      missing: [],
    });
    await expectAllChildrenExited();
  });

  it("bounds failed-open cleanup by the configured cleanup deadline", async () => {
    holdClientClock();
    const startedAt = Date.now();
    let endedAt: number | undefined;
    const probe = new SchoolBackendClient({
      command: process.execPath,
      args: [LIFECYCLE_FIXTURE, "--log", logPath],
      profileDir,
      startupTimeoutMs: 300,
      cleanupTimeoutMs: 100,
    }).probe();
    void probe.then(() => {
      endedAt = Date.now();
    });
    // The child is up with its SIGTERM handler set; then the startup deadline passes and cleanup begins.
    await waitUntil(
      () => readLog().some((entry) => entry.event === "start"),
      "the child to start",
    );
    await jest.advanceTimersByTimeAsync(300);
    // The child ignores the end of its input and SIGTERM: what is left is SIGKILL, inside the cleanup's 100 ms.
    await moveClockThroughCleanup(100, () => endedAt !== undefined);
    const readiness = await settles(probe, "the probe's cleanup");
    jest.useRealTimers();

    expect(readiness).toEqual(
      expect.objectContaining({
        state: "incompatible",
        code: expect.stringMatching(/^(?:startup_timeout|cleanup_failed)$/),
      }),
    );
    expect(endedAt! - startedAt).toBeLessThanOrEqual(300 + 100);
    expectSigtermLogged();
    await expectAllChildrenExited();
  });

  it("escalates cleanup to SIGKILL when the child ignores SIGTERM", async () => {
    // The cleanup's own time (5 s): the child has seconds to take SIGTERM and the client to see it end
    // after SIGKILL, where 1 s left each 250 ms.
    const outcome = await fakeClient("ignore_sigterm", {
      downloadTimeoutMs: 100,
    }).downloadLegalDoi({
      identifier: "10.1000/ignore-term",
      outputDir: tempDir,
    });

    expect(outcome).toEqual(
      expect.objectContaining({
        kind: "attempt_error",
        code: "download_timeout",
      }),
    );
    expectSigtermLogged();
    await expectAllChildrenExited();
  });

  it("rejects an invalid DOI before spawning the school backend", async () => {
    const outcome = await fakeClient("success").downloadLegalDoi({
      identifier: "not-a-doi",
      outputDir: tempDir,
    });

    expect(outcome).toEqual({
      kind: "attempt_error",
      identifier: "",
      code: "invalid_identifier",
      message: "A valid DOI is required for school subscription downloads.",
    });
    expect(existsSync(logPath)).toBe(false);
  });

  it("serializes downloads across backend instances and releases the lock after cancellation", async () => {
    const controller = new AbortController();
    const first = fakeClient("download_hang", {
      downloadTimeoutMs: 10_000,
    }).downloadLegalDoi({
      identifier: "10.1000/first",
      outputDir: tempDir,
      signal: controller.signal,
    });
    try {
      await waitUntil(
        () => readLog().some((entry) => entry.tool === "school_download"),
        "the first download",
      );
      expect(
        await fakeClient("success").downloadLegalDoi({
          identifier: "10.1000/second",
          outputDir: tempDir,
        }),
      ).toMatchObject({ kind: "attempt_error", code: "profile_busy" });
      expect(readLog().filter((entry) => entry.event === "start")).toHaveLength(
        1,
      );
    } finally {
      controller.abort();
    }
    expect(await first).toMatchObject({
      kind: "attempt_error",
      code: "cancelled",
    });
    expect(existsSync(join(profileDir, ".paper-search-download.lock"))).toBe(
      false,
    );
    expect(
      await fakeClient("success").downloadLegalDoi({
        identifier: "10.1000/second",
        outputDir: tempDir,
      }),
    ).toMatchObject({ kind: "success" });
    await expectAllChildrenExited();
  });

  it.each(["normal", "cancelled", "verification_timeout"])("keeps one backend and lock through a %s batch", async (mode) => {
    const client = fakeClient(mode === "verification_timeout" ? "batch_browser_verification_timeout" : "batch_browser");
    const lock = join(profileDir, ".paper-search-download.lock");
    const batch = { id: "batch-browser", index: 1, total: 2, done: 0, succeeded: 0, failed: 0 };
    const run = client.withBatchSession(async (backend) => {
      expect(await backend.downloadLegalDoi({ identifier: "10.1000/first", outputDir: tempDir, batch }))
        .toMatchObject(mode === "verification_timeout"
          ? { kind: "attempt_error", code: "download_timeout" } : { kind: "success" });
      expect(existsSync(lock)).toBe(true);
      if (mode === "cancelled") throw new Error("batch cancelled");
      expect(await backend.downloadLegalDoi({ identifier: "10.1000/second", outputDir: tempDir,
        batch: { ...batch, index: 2, done: 1, succeeded: 1 } })).toMatchObject({ kind: "success" });
    });
    if (mode === "cancelled") await expect(run).rejects.toThrow("batch cancelled");
    else await run;
    expect(readLog().filter((row) => row.event === "start")).toHaveLength(1);
    const calls = readLog().filter((row) => row.event === "call");
    expect(calls.filter((row) => row.tool === "school_download").map((row) => row.arguments?.keep_browser))
      .toEqual(mode === "cancelled" ? [true] : [true, true]);
    expect(calls.at(-1)?.tool).toBe("school_close_batch_browser");
    expect(existsSync(lock)).toBe(false);
    await expectAllChildrenExited();
  });

  it("downloads a batch's papers at once on one backend, each in its window (并行下载)", async () => {
    const batch = { id: "batch-windows", index: 1, total: 3, done: 0, succeeded: 0, failed: 0 };
    await fakeClient("batch_browser_windows").withBatchSession(async (backend) => {
      // No backend yet: the setting is not asked for on one started for it.
      expect(await backend.parallelSetting!()).toBeUndefined();
      expect(readLog().filter((row) => row.event === "start")).toHaveLength(0);
      // Three at once: the first starts the backend, the others wait for it and share it.
      const outcomes = await Promise.all([
        backend.downloadLegalDoi({ identifier: "10.1000/first", outputDir: tempDir, batch, window: 0 }),
        backend.downloadLegalDoi({ identifier: "10.1000/second", outputDir: tempDir, batch: { ...batch, index: 2 }, window: 1,
          parallel: true }),
        backend.downloadLegalDoi({ identifier: "10.1000/third", outputDir: tempDir, batch: { ...batch, index: 3 }, window: 2,
          parallel: true }),
      ]);
      expect(outcomes.map((outcome) => outcome.kind)).toEqual(["success", "success", "success"]);
      // The setting as the backend says it, its prefixes' publishers checked.
      expect(await backend.parallelSetting!()).toEqual({ publishers: 2, perPublisher: 1, prefixes: { "10.1000": "Fixture Press" } });
      expect(await backend.closeWindow!(2)).toBe(true);
      expect(await backend.closeWindow!(0)).toBe(false);  // the first window holds the browser
    });
    expect(readLog().filter((row) => row.event === "start")).toHaveLength(1);
    const calls = readLog().filter((row) => row.event === "call");
    expect(calls.filter((row) => row.tool === "school_download")
      .map((row) => [row.arguments?.identifier, row.arguments?.window, row.arguments?.parallel]).sort()).toEqual([
      ["10.1000/first", 0, undefined], ["10.1000/second", 1, true], ["10.1000/third", 2, true]]);
    expect(calls.filter((row) => row.tool === "school_close_window").map((row) => (row as { window?: number }).window)).toEqual([2]);
    expect(calls.at(-1)?.tool).toBe("school_close_batch_browser");
    await expectAllChildrenExited();

    // A backend without windows gets none, and says no setting.
    rmSync(logPath, { force: true });
    await fakeClient("batch_browser").withBatchSession(async (backend) => {
      await backend.downloadLegalDoi({ identifier: "10.1000/first", outputDir: tempDir, batch, window: 0, parallel: true });
      expect(await backend.parallelSetting!()).toBeUndefined();
      expect(await backend.closeWindow!(1)).toBe(false);
    });
    expect(readLog().filter((row) => row.event === "call" && row.tool === "school_download")
      .every((row) => row.arguments?.window === undefined && row.arguments?.parallel === undefined)).toBe(true);
    await expectAllChildrenExited();
  });

  it("tries a batch's papers once more on a new backend when the backend exits under them (并行下载)", async () => {
    // Windows, 2026-12-07: one window's browser call never returned and the backend exited (code 75); the papers in
    // the other windows ended as invalid_download_result ("check backend version compatibility").
    const batch = { id: "batch-exit", index: 1, total: 3, done: 0, succeeded: 0, failed: 0 };
    const three = (backend: SchoolBackend) => Promise.all([
      backend.downloadLegalDoi({ identifier: "10.1000/first", outputDir: tempDir, batch, window: 0, parallel: true }),
      backend.downloadLegalDoi({ identifier: "10.1000/stuck", outputDir: tempDir, batch: { ...batch, index: 2 }, window: 1,
        parallel: true }),
      backend.downloadLegalDoi({ identifier: "10.1000/third", outputDir: tempDir, batch: { ...batch, index: 3 }, window: 2,
        parallel: true }),
    ]);
    const downloads = () => readLog().filter((row) => row.event === "call" && row.tool === "school_download")
      .map((row) => row.arguments?.identifier).sort();
    expect((await fakeClient("batch_browser_windows_exit").withBatchSession(three)).map((outcome) => outcome.kind))
      .toEqual(["success", "success", "success"]);
    expect(readLog().filter((row) => row.event === "start")).toHaveLength(2);
    expect(downloads()).toEqual(["10.1000/first", "10.1000/first", "10.1000/stuck", "10.1000/stuck", "10.1000/third",
      "10.1000/third"]);
    await expectAllChildrenExited();

    // Exited again under the second try: said as such, not as an unusable result, and not tried a third time.
    rmSync(logPath, { force: true });
    const twice = await fakeClient("batch_browser_windows_exit_always").withBatchSession(three);
    expect(twice).toEqual(["10.1000/first", "10.1000/stuck", "10.1000/third"].map((identifier) =>
      expect.objectContaining({ kind: "attempt_error", identifier, code: "backend_exited" })));
    expect(readLog().filter((row) => row.event === "start")).toHaveLength(2);
    expect(downloads()).toHaveLength(6);
    await expectAllChildrenExited();
  });

  it("starts a new backend for the next paper once the driver is gone", async () => {
    // Windows, 2026-11-18: the driver went away, and every later paper of the kept backend failed at once.
    const batch = { id: "batch-driver", index: 1, total: 2, done: 0, succeeded: 0, failed: 0 };
    await fakeClient("batch_browser_driver_lost").withBatchSession(async (backend) => {
      expect(await backend.downloadLegalDoi({ identifier: "10.1000/first", outputDir: tempDir, batch }))
        .toMatchObject({ kind: "attempt_error", code: "browser_connection_lost" });
      expect(await backend.downloadLegalDoi({ identifier: "10.1000/second", outputDir: tempDir,
        batch: { ...batch, index: 2, done: 1, failed: 1 } })).toMatchObject({ kind: "success" });
    });
    // The first paper tried once more on a new backend (its driver gone again there), the second on a third.
    expect(readLog().filter((row) => row.event === "start")).toHaveLength(3);
    await expectAllChildrenExited();
  });

  it("downloads a batch's paper once more, once, when its browser went away under it (2026-12-12)", async () => {
    const batch = { id: "batch-closed", index: 1, total: 3, done: 0, succeeded: 0, failed: 0 };
    const three = (backend: SchoolBackend) => Promise.all(["first", "stuck", "third"].map((name, at) =>
      backend.downloadLegalDoi({ identifier: `10.1000/${name}`, outputDir: tempDir, batch: { ...batch, index: at + 1 } })));
    const stuckTries = () => readLog().filter((row) => row.event === "call" && row.tool === "school_download"
      && row.arguments?.identifier === "10.1000/stuck").length;
    expect((await fakeClient("batch_browser_closed").withBatchSession(three)).map((outcome) => outcome.kind))
      .toEqual(["success", "success", "success"]);
    expect(stuckTries()).toBe(2);
    await expectAllChildrenExited();
    rmSync(logPath, { force: true });
    rmSync(`${logPath}.closed`, { force: true });
    const outcomes = await fakeClient("batch_browser_closed_always").withBatchSession(three);
    expect(outcomes.map((outcome) => outcome.kind === "attempt_error" ? outcome.code : outcome.kind))
      .toEqual(["success", "browser_closed", "success"]);
    expect(stuckTries()).toBe(2);
    await expectAllChildrenExited();
  });

  it("takes download_batch's content in download_cnki: CNKI's PDF, nothing refused (WorkBuddy, 2026-12-12)", () => {
    const item = { id: "cnki:Pe2nFq1PBOM11SpCErZ-LwM1UHjV0uMR", title: "电针对膝关节骨关节炎的影响" };
    expect(DownloadCnkiSchema.safeParse({ items: [item], content: "pdf,supplements" }).success).toBe(true);
    expect(DownloadCnkiSchema.safeParse({ items: [item], content: ["pdf"] }).success).toBe(true);
  });

  it("says a slow large PDF with its size, tries it again at the end, and counts it apart from 原因不明", () => {
    expect(schoolPort.schoolAttemptDetails("pdf_transfer_timeout", { pdfSizeMb: 69 } as never).message).toContain("PDF 很大（69 MB）");
    expect(schoolPort.transferReason(69)).toBe("PDF 很大（69 MB），传输超时");
    expect(schoolPort.transferReason(undefined)).toBe("PDF 很大传输超时");
    expect(classifyFailureCode("pdf_transfer_timeout")).toBe("external");
    const failed = { status: "error", message: "", attempts: [{ stage: "entitled_access", status: "error", code: "pdf_transfer_timeout",
      message: "", pdfSizeMb: 69 }] } as never;
    expect(onceMoreAtEnd(failed)).toBe(true);
    expect(onceMoreSaid([failed])).toBe("PDF 很大、传输超时的 1 篇再试一次");
  });

  it("goes on with a batch's next paper when the lock's file could not be deleted (WorkBuddy, 2026-12-12)", async () => {
    // WorkBuddy refused to delete more files after 50: the lock's file stayed after a stuck tab's backend was ended,
    // and the batch's next 52 papers failed at once as 浏览器被占用. The lock here is this process's, let go of before.
    if (process.platform === "win32" || process.getuid?.() === 0) return;
    const lock = join(profileDir, ".paper-search-download.lock");
    mkdirSync(profileDir, { recursive: true });
    writeFileSync(lock, `${JSON.stringify({ pid: process.pid })}\n`);
    chmodSync(profileDir, 0o555);  // nothing in it can be deleted
    const batch = { id: "batch-lock-left", index: 1, total: 2, done: 0, succeeded: 0, failed: 0 };
    try {
      const outcomes = await fakeClient("batch_browser_driver_lost").withBatchSession(async (backend) => [
        await backend.downloadLegalDoi({ identifier: "10.1000/first", outputDir: tempDir, batch }),
        await backend.downloadLegalDoi({ identifier: "10.1000/second", outputDir: tempDir,
          batch: { ...batch, index: 2, done: 1, failed: 1 } }),
      ]);
      expect(outcomes.map((outcome) => outcome.kind === "attempt_error" ? outcome.code : outcome.kind))
        .toEqual(["browser_connection_lost", "success"]);
      expect(readLog().filter((row) => row.event === "start")).toHaveLength(3);
      expect(JSON.parse(readFileSync(lock, "utf8")).pid).toBe(process.pid);
    } finally {
      chmodSync(profileDir, 0o755);
    }
    await expectAllChildrenExited();
  });

  it("leaves a batch's later papers untried once the profile stays held by another download", async () => {
    const lock = join(profileDir, ".paper-search-download.lock");
    mkdirSync(profileDir, { recursive: true });
    writeFileSync(lock, `${JSON.stringify({ pid: process.ppid })}\n`);  // a live process's
    const batch = { id: "batch-held", index: 1, total: 3, done: 0, succeeded: 0, failed: 0 };
    const outcomes = await fakeClient("batch_browser").withBatchSession(async (backend) => [
      await backend.downloadLegalDoi({ identifier: "10.1000/first", outputDir: tempDir, batch }),
      await backend.downloadLegalDoi({ identifier: "10.1000/second", outputDir: tempDir, batch: { ...batch, index: 2 } }),
      await backend.downloadLegalDoi({ identifier: "10.1000/third", outputDir: tempDir, batch: { ...batch, index: 3 } }),
    ]);
    expect(outcomes.map((outcome) => outcome.kind === "attempt_error" ? outcome.code : outcome.kind))
      .toEqual(["profile_busy", "profile_busy_untried", "profile_busy_untried"]);
    expect(schoolPort.schoolAttemptDetails("profile_busy_untried").message).toContain("没有去试");
    expect(readLog().filter((row) => row.event === "start")).toHaveLength(0);
    expect(JSON.parse(readFileSync(lock, "utf8")).pid).toBe(process.ppid);
  });

  it("ends the download browser left on the profile, only a process naming the profile", async () => {
    if (process.platform === "win32") return;
    const profiles = join(profileDir, "browser_profiles");
    const holder = (dir: string) => spawn(process.execPath, ["-e", "setTimeout(() => {}, 30000)", dir], { stdio: "ignore" });
    mkdirSync(join(profiles, "chrome"), { recursive: true });
    const left = holder(profiles);
    symlinkSync(`host-${left.pid}`, join(profiles, "chrome", "SingletonLock"));
    await waitUntil(() => isProcessAlive(left.pid!), "the stand-in browser");
    expect(await endLeftoverBrowser(profileDir, 50)).toBe(true);
    await waitUntil(() => !isProcessAlive(left.pid!), "the stand-in browser ended");
    rmSync(join(profiles, "chrome", "SingletonLock"));
    const other = holder(tempDir);  // a process not naming the profile is never ended
    symlinkSync(`host-${other.pid}`, join(profiles, "chrome", "SingletonLock"));
    try {
      await waitUntil(() => isProcessAlive(other.pid!), "the other process");
      expect(await endLeftoverBrowser(profileDir, 50)).toBe(false);
      expect(isProcessAlive(other.pid!)).toBe(true);
    } finally {
      other.kill("SIGKILL");
    }
  });

  it("starts the download browser no more once the app running the command keeps it from starting (record 732)", async () => {
    // WorkBuddy, 2026-12-11: macOS kept Chrome's helpers from starting; each of 11 papers went to the backend again.
    const batch = { id: "batch-sandbox", index: 1, total: 3, done: 0, succeeded: 0, failed: 0 };
    const outcomes = await fakeClient("batch_browser_sandbox").withBatchSession(async (backend) => [
      await backend.downloadLegalDoi({ identifier: "10.1000/first", outputDir: tempDir, batch }),
      await backend.downloadLegalDoi({ identifier: "10.1000/second", outputDir: tempDir, batch: { ...batch, index: 2, done: 1, failed: 1 } }),
      await backend.downloadLegalDoi({ identifier: "10.1000/third", outputDir: tempDir, batch: { ...batch, index: 3, done: 2, failed: 2 } }),
    ]);
    expect(outcomes.map((outcome) => outcome.kind === "attempt_error" ? outcome.code : outcome.kind))
      .toEqual(["chrome_sandbox_blocked", "chrome_sandbox_blocked", "chrome_sandbox_blocked"]);
    const said = outcomes.map((outcome) => outcome.kind === "attempt_error" ? schoolPort.schoolAttemptDetails(outcome.code, outcome.trace).message : "");
    expect(said.map((message) => message.includes("终端"))).toEqual([true, false, false]);
    expect(readLog().filter((row) => row.event === "call" && row.tool === "school_download")).toHaveLength(1);
    await expectAllChildrenExited();
  });

  it("starts a new backend for what comes next once the browser stopped after a saved PDF", async () => {
    // IEEE, 2026-11-18: the PDF step ran past its time; the Markdown's visit for the page alone
    // went to the same backend and failed in 3 s.
    const batch = { id: "batch-stopped", index: 1, total: 2, done: 0, succeeded: 0, failed: 0 };
    await fakeClient("batch_browser_stopped_after_pdf").withBatchSession(async (backend) => {
      expect(await backend.downloadLegalDoi({ identifier: "10.1000/first", outputDir: tempDir, batch }))
        .toMatchObject({ kind: "success", trace: { state: "pdf_response_captured", browserStopped: true } });
      expect(await backend.downloadLegalDoi({ identifier: "10.1000/second", outputDir: tempDir,
        batch: { ...batch, index: 2, done: 1, succeeded: 1 } })).toMatchObject({ kind: "success" });
    });
    expect(readLog().filter((row) => row.event === "start")).toHaveLength(2);
    await expectAllChildrenExited();
  });

  it("keeps the publisher's session on the batch's backend only, never starting one", async () => {
    const batch = { id: "batch-keep", index: 1, total: 2, done: 0, succeeded: 0, failed: 0 };
    await fakeClient("batch_browser_keep").withBatchSession(async (backend) => {
      // No backend yet: nothing to keep, and none is started for it.
      expect(await backend.keepSession!()).toBe(false);
      expect(readLog().filter((row) => row.event === "start")).toHaveLength(0);
      expect(await backend.downloadLegalDoi({ identifier: "10.1000/first", outputDir: tempDir, batch }))
        .toMatchObject({ kind: "success" });
      expect(await backend.keepSession!()).toBe(true);
      // How long a publisher still waits under the hourly limit as the user set it now (2026-11-19).
      expect(await backend.hourlyWait!("Elsevier")).toEqual({ waitSec: 0, limit: 500 });
      expect(await backend.hourlyWait!("Wiley")).toEqual({ waitSec: 1200, limit: 100 });
    });
    expect(readLog().filter((row) => row.event === "start")).toHaveLength(1);
    expect(readLog().filter((row) => row.event === "call" && row.tool === "school_keep_session")).toHaveLength(1);
    expect(readLog().filter((row) => row.event === "call" && row.tool === "school_hourly_wait").map((row) => row.publisher))
      .toEqual(["Elsevier", "Wiley"]);
    await expectAllChildrenExited();

    // A backend without the tool is not asked.
    rmSync(logPath, { force: true });
    await fakeClient("batch_browser").withBatchSession(async (backend) => {
      await backend.downloadLegalDoi({ identifier: "10.1000/first", outputDir: tempDir, batch });
      expect(await backend.keepSession!()).toBe(false);
      expect(await backend.hourlyWait!("Elsevier")).toBeUndefined();
    });
    expect(readLog().some((row) => row.tool === "school_keep_session" || row.tool === "school_hourly_wait")).toBe(false);
    await expectAllChildrenExited();
  });

  it("sends a batch's papers on its backend, starting one only for the last list", async () => {
    const update = { id: "batch-papers", folder: tempDir,
      papers: [{ index: 1, doi: "10.1000/one", title: "One", journal: "", state: "open" as const }] };
    await fakeClient("batch_browser_lanes").withBatchSession(async (backend) => {
      // No backend yet: a list in the middle of the batch waits for one.
      expect(await backend.reportBatchPapers!(update)).toBe(false);
      expect(readLog().filter((row) => row.event === "start")).toHaveLength(0);
      // The last one starts it; the finished card's report goes on the same process.
      expect(await backend.reportBatchPapers!(update, true)).toBe(true);
      expect(await backend.reportBatchProgress!({ id: "batch-papers", total: 1, done: 1, succeeded: 0, failed: 1, finished: true }))
        .toBe(true);
    });
    expect(readLog().filter((row) => row.event === "start")).toHaveLength(1);
    expect(readLog().filter((row) => row.event === "call" && row.tool === "school_batch_papers")
      .map((row) => row.arguments)).toEqual([{ batch_id: "batch-papers", folder: tempDir, papers: update.papers }]);
    await expectAllChildrenExited();

    // A backend without the lists is asked once.
    rmSync(logPath, { force: true });
    await fakeClient("batch_browser").withBatchSession(async (backend) => {
      expect(await backend.reportBatchPapers!(update, true)).toBe(false);
      expect(await backend.reportBatchPapers!(update, true)).toBe(false);
    });
    expect(readLog().filter((row) => row.event === "start")).toHaveLength(1);
    expect(readLog().some((row) => row.tool === "school_batch_papers")).toBe(false);
    await expectAllChildrenExited();
  });

  it("sends the papers held for a later try and the next school only to a backend that declares them", async () => {
    // The window's ring and its card (user, 2026-11-23): their counts by why, the blocked ones' time in seconds.
    const update = { id: "batch-later", total: 9, done: 3, succeeded: 2, failed: 1, finished: false, switchTo: "红木兰大学",
      later: { noAccess: 2, unexplained: 1, blocked: 1, blockedAt: 1_800_000_000_400, login: 0,
        papers: { noAccess: ["10.1/a", "10.1/b"], unexplained: ["10.1/c"], blocked: ["10.1/d"], login: [] } } };
    expect(await fakeClient("batch_later").reportBatchProgress(update)).toBe(true);
    expect(await fakeClient("batch").reportBatchProgress(update)).toBe(true);
    const sent = readLog().filter((row) => row.event === "call" && row.tool === "school_batch_progress").map((row) => row.arguments);
    // Each kind's papers by DOI too, for the window's 重试 list (user, 2026-11-24).
    expect(sent[0]).toMatchObject({ later: { no_access: 2, unexplained: 1, blocked: 1, blocked_at: 1_800_000_000, login: 0,
      papers: { no_access: ["10.1/a", "10.1/b"], unexplained: ["10.1/c"], blocked: ["10.1/d"], login: [] } },
      switch_to: "红木兰大学" });
    expect(sent[1]).not.toHaveProperty("later");
    expect(sent[1]).not.toHaveProperty("switch_to");
    // A count that is not one is no report; a report of them alone goes to no backend that does not show them, nor
    // starts one.
    expect(await fakeClient("batch_later").reportBatchProgress({ ...update, later: { ...update.later, blocked: -1 } })).toBe(false);
    expect(await fakeClient("batch").reportBatchProgress({ ...update, laterOnly: true })).toBe(false);
    expect(readLog().filter((row) => row.tool === "school_batch_progress")).toHaveLength(2);
    await expectAllChildrenExited();
  });

  it("sends the publishers' hourly limits a batch waits for only to a backend that declares them, never starting one", async () => {
    // Windows, 2026-12-10: the batch waited an hour for them, the window saying only "等待下一篇", without 终止.
    rmSync(logPath, { force: true });
    const batch = { id: "batch-hourly", index: 1, total: 3, done: 0, succeeded: 0, failed: 0 };
    const update = { id: "batch-hourly", total: 3, done: 1, succeeded: 1, failed: 0, finished: false,
      hourly: [{ publisher: "IEEE", until: 1_800_000_672_400 }, { publisher: "Wiley", until: 1_800_003_600_000 }] };
    // No backend yet: none is started for it.
    expect(await fakeClient("batch_browser_hourly").reportBatchProgress(update)).toBe(false);
    expect(readLog().filter((row) => row.event === "start")).toHaveLength(0);
    for (const scenario of ["batch_browser_hourly", "batch_browser"]) {
      await fakeClient(scenario).withBatchSession(async (backend) => {
        await backend.downloadLegalDoi({ identifier: "10.1000/first", outputDir: tempDir, batch });
        expect(await backend.reportBatchProgress!(update)).toBe(scenario === "batch_browser_hourly");
        // A publisher that is not one is no report.
        expect(await backend.reportBatchProgress!({ ...update, hourly: [{ publisher: " ", until: 1_800_000_672_400 }] })).toBe(false);
      });
    }
    const sent = readLog().filter((row) => row.event === "call" && row.tool === "school_batch_progress"
      && (row.arguments as { batch_id?: string }).batch_id === "batch-hourly").map((row) => row.arguments);
    // When each goes on, in seconds as the window counts them.
    expect(sent).toEqual([expect.objectContaining({ hourly: [{ publisher: "IEEE", until: 1_800_000_672 }, { publisher: "Wiley", until: 1_800_003_600 }] })]);
    await expectAllChildrenExited();
  });

  function fakeClient(
    scenario: string,
    overrides: {
      source?: string;
      startupTimeoutMs?: number;
      toolTimeoutMs?: number;
      downloadTimeoutMs?: number;
      cleanupTimeoutMs?: number;
    } = {},
  ): SchoolBackendClient {
    const args = [FIXTURE, "--scenario", scenario, "--log", logPath];
    if (overrides.source) args.push("--source", overrides.source);
    // A limit the test is not about is the product's own (a download's 15 s rather than 20 min): a
    // loaded machine can take seconds to start the fake backend, which loads the MCP SDK, and to stop it.
    return new SchoolBackendClient({
      command: process.execPath,
      args,
      profileDir,
      startupTimeoutMs: overrides.startupTimeoutMs ?? 15_000,
      toolTimeoutMs: overrides.toolTimeoutMs ?? 15_000,
      downloadTimeoutMs: overrides.downloadTimeoutMs ?? 15_000,
      cleanupTimeoutMs: overrides.cleanupTimeoutMs ?? 5_000,
    });
  }

  /**
   * Holds the client's clock: its timers and Date move only when the test moves them, while the fake
   * backend and the test's own waiting run on real time. A deadline under test then passes once the
   * backend has reached the step the test is about, however long the machine takes to get it there.
   * Back to real timers after each test.
   */
  function holdClientClock(): void {
    jest.useFakeTimers({
      doNotFake: [
        "hrtime",
        "nextTick",
        "performance",
        "queueMicrotask",
        "requestAnimationFrame",
        "cancelAnimationFrame",
        "requestIdleCallback",
        "cancelIdleCallback",
        "setImmediate",
        "clearImmediate",
      ],
    });
  }

  /**
   * Moves the held clock on by `ms`, a millisecond at a time, until `done()`. Whenever the client has
   * just signalled the fake backend, the clock waits until the backend has taken the signal (logged
   * SIGTERM, or ended): a cleanup's SIGTERM and SIGKILL then come at the times its deadline sets,
   * however long the machine takes to deliver them.
   */
  async function moveClockThroughCleanup(
    ms: number,
    done: () => boolean,
  ): Promise<void> {
    const kill = jest.spyOn(ChildProcess.prototype, "kill");
    let taken = 0;
    try {
      for (let step = 0; step < ms && !done(); step += 1) {
        for (; taken < kill.mock.calls.length; taken += 1) {
          const [signal] = kill.mock.calls[taken];
          const { pid } = kill.mock.contexts[taken] as ChildProcess;
          await waitUntil(
            () =>
              !isProcessAlive(pid!) ||
              (signal === "SIGTERM" && sigtermLogged()),
            `the backend to take ${String(signal)}`,
          );
        }
        await jest.advanceTimersByTimeAsync(1);
        await new Promise((resolvePromise) => setImmediate(resolvePromise));
      }
    } finally {
      kill.mockRestore();
    }
  }

  function readLog(): FakeLogEntry[] {
    if (!existsSync(logPath)) return [];
    return readFileSync(logPath, "utf8")
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line) as FakeLogEntry);
  }

  // Cleanup asks the child to stop with SIGTERM first. Windows has no such signal: Node ends the
  // child at once (TerminateProcess), so the child cannot log it; that cleanup ends it is checked after.
  function expectSigtermLogged(): void {
    if (process.platform === "win32") return;
    expect(sigtermLogged()).toBe(true);
  }

  function sigtermLogged(): boolean {
    return readLog().some(
      (entry) => entry.event === "signal" && entry.signal === "SIGTERM",
    );
  }

  function startedPids(): number[] {
    return readLog()
      .filter((entry) => entry.event === "start" && entry.pid)
      .map((entry) => entry.pid as number);
  }

  // Cancel only once the fake child has reached the step under test; a fixed delay can fire before
  // a slow machine has even started the child, and then there is no child to check.
  async function abortOnceLogged(
    controller: AbortController,
    reached: (entry: FakeLogEntry) => boolean,
  ): Promise<void> {
    // Cancelled anyway at the limit: the test then fails on what it finds, not on a run that never ends.
    await waitUntil(() => readLog().some(reached), "the step to cancel at").catch(
      () => undefined,
    );
    controller.abort();
  }

  async function expectAllChildrenExited(): Promise<void> {
    const pids = startedPids();
    expect(pids.length).toBeGreaterThan(0);
    await waitUntil(
      () => !pids.some(isProcessAlive),
      "the backend processes to end",
    ).catch(() => undefined);
    expect(pids.filter(isProcessAlive)).toEqual([]);
  }
});

function isProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}
