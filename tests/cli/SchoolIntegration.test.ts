import { spawnSync } from "child_process";
import { textPdf } from "../fixtures/textPdf.js";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "fs";
import { join } from "path";
import { pathToFileURL } from "url";
import { tmpdir } from "os";
import { afterEach, beforeEach, describe, expect, it } from "@jest/globals";

// Each download saves into its own <YYYYMMDD-HHmmss>_PaperSearchDownload folder inside the download folder (2026-11-11).
const escapeRe = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const runFolder = (root: string, below = "") =>
  new RegExp("^" + escapeRe(root) + "[\\\\/]\\d{8}-\\d{6}_PaperSearchDownload" + below);
// A file URL: Node takes a Windows path given to --import for a URL with scheme "c:".
const EMPTY_PMC = pathToFileURL(join(process.cwd(), "tests/fixtures/school/fake/empty-pmc.mjs")).href;

describe("School backend CLI integration", () => {
  let tempDir: string;

  beforeEach(() => {
    tempDir = mkdtempSync(join(tmpdir(), "paper-search-school-cli-"));
  });

  afterEach(() => {
    rmSync(tempDir, { recursive: true, force: true });
  });

  it("downloads through the stable entitled-access port after explicitly skipping Sci-Hub", () => {
    const binDir = join(tempDir, "bin");
    const outputDir = join(tempDir, "downloads");
    const xdgDataHome = join(tempDir, "xdg-data");
    const logPath = join(tempDir, "fake-school.log");
    const pdfPath = join(tempDir, "fake-entitled.pdf");
    const fixturePath = join(
      process.cwd(),
      "tests/fixtures/school/fake/fake-school-mcp.mjs",
    );
    const canonicalDoi = "10.1000/test.doi";

    mkdirSync(binDir, { recursive: true });
    writeFileSync(
      pdfPath,
      textPdf([["Example article", `https://doi.org/${canonicalDoi}`]]),
    );
    const wrapperPath = writeFakeCommand(binDir, [
      process.execPath, fixturePath, "--scenario", "success", "--log", logPath, "--file", pdfPath,
    ]);
    writeFileSync(
      join(tempDir, "config.json"),
      JSON.stringify({
        PAPER_SEARCH_SCHOOL_EXECUTABLE: wrapperPath,
      }),
    );

    const args = {
      source: "no_searcher",
      paperId: "10.1000/TEST.DOI",
      doi: "",
      title: "",
      savePath: outputDir,
      useSciHub: false,
    };
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      PATH: "",
      HOME: tempDir,
      XDG_DATA_HOME: xdgDataHome,
      PAPER_SEARCH_CONFIG_FILE: join(tempDir, "config.json"),
      PAPER_SEARCH_HIDE_SETUP_HINT: "1",
      PAPER_SEARCH_SCHOOL_ENABLED: "true",
      PAPER_SEARCH_FAKE_PARENT_SECRET: "must-not-cross-process-boundary",
      PAPER_SEARCH_TEST_PMC_LOG: join(tempDir, "pmc-requests.log"),
    };
    delete env.PAPER_SEARCH_UNPAYWALL_EMAIL;
    delete env.UNPAYWALL_EMAIL;
    delete env.PAPER_SEARCH_SCHOOL_EXECUTABLE;

    const result = spawnSync(
      process.execPath,
      [
        "--import", "tsx", "--import", EMPTY_PMC,
        "src/cli.ts",
        "run",
        "download_with_fallback",
        "--json-args",
        JSON.stringify(args),
        "--pretty",
      ],
      { cwd: process.cwd(), env, encoding: "utf8", timeout: 30_000 },
    );

    expect(result.error).toBeUndefined();
    expect(result.status).toBe(0);
    expect(readFileSync(join(tempDir, "pmc-requests.log"), "utf8").trim()).toBe(canonicalDoi);
    const output = JSON.parse(result.stdout);
    expect(output).toEqual(
      expect.objectContaining({ ok: true, tool: "download_with_fallback" }),
    );
    expect(output.data).toEqual(
      expect.objectContaining({
        status: "ok",
        path: expect.stringMatching(runFolder(outputDir, "[\\\\/][^\\\\/]+\\.pdf$")),
        attempts: [
          expect.objectContaining({ stage: "primary", status: "skipped" }),
          expect.objectContaining({
            stage: "direct_pdf_url",
            status: "skipped",
          }),
          expect.objectContaining({ stage: "repositories", status: "skipped" }),
          expect.objectContaining({ stage: "unpaywall", status: "skipped" }),
          expect.objectContaining({ stage: "doi_landing", status: "skipped" }),
          expect.objectContaining({
            stage: "publisher_api",
            status: "skipped",
          }),
          expect.objectContaining({ stage: "scihub", status: "skipped" }),
          expect.objectContaining({ stage: "entitled_access", status: "ok" }),
        ],
      }),
    );
    expect(existsSync(pdfPath)).toBe(true);

    const events = readFileSync(logPath, "utf8")
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));
    const start = events.find((event) => event.event === "start");
    const calls = events.filter((event) => event.event === "call");
    expect(start).toEqual(
      expect.objectContaining({
        parentSecretPresent: false,
        dataDir: join(xdgDataHome, "paper-search-cli", "school"),
        // The version the command runs, its package.json's (config/version.ts): the backend's settings window reads it.
        version: JSON.parse(readFileSync("package.json", "utf8")).version,
      }),
    );
    expect(calls).toEqual([
      expect.objectContaining({
        tool: "school_cache_clear",
        arguments: { identifier: canonicalDoi },
      }),
      expect.objectContaining({
        tool: "school_download",
        arguments: {
          identifier: canonicalDoi,
          output_dir: expect.stringMatching(runFolder(outputDir, "[\\\\/][^\\\\/]+$")),
          scihub_enabled: false,
          use_tor: false,
          bibtex: false,
          strategy: "legal_only",
        },
      }),
    ]);
    expect(() => process.kill(start.pid, 0)).toThrow();
  });

  it.each([
    ["globally disabled", "false", undefined],
    ["disabled for the request", "true", false],
  ])(
    "does not create a school backend backend when entitled access is %s",
    (_label, enabled, useEntitledAccess) => {
      const marker = join(tempDir, "scan-marker.log");
      const binDir = installMarkerExecutable(marker);
      const args: Record<string, unknown> = {
        source: "no_searcher",
        paperId: "10.1000/test.doi",
        doi: "",
        title: "",
        savePath: join(tempDir, "downloads"),
        useSciHub: false,
      };
      if (useEntitledAccess !== undefined)
        args.useEntitledAccess = useEntitledAccess;

      const result = runCli(
        [
          "run",
          "download_with_fallback",
          "--json-args",
          JSON.stringify(args),
          "--pretty",
        ],
        {
          PATH: binDir,
          PAPER_SEARCH_SCHOOL_ENABLED: enabled,
        },
      );

      expect(result.status).toBe(0);
      expect(JSON.parse(result.stdout).data.attempts).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            stage: "entitled_access",
            status: "skipped",
          }),
        ]),
      );
      expect(existsSync(marker)).toBe(false);
    },
  );

  it("never probes the school backend for config, status, tools, or mock smoke commands", () => {
    const marker = join(tempDir, "scan-marker.log");
    const binDir = installMarkerExecutable(marker);
    const env = {
      PATH: binDir,
      PAPER_SEARCH_SCHOOL_ENABLED: "true",
    };
    const commands = [
      ["config", "keys", "--pretty"],
      ["status", "--pretty"],
      ["tools", "--pretty"],
      ["smoke", "--mock", "--skills-root", tempDir, "--pretty"],
    ];

    for (const command of commands) {
      const result = runCli(command, env);
      expect(result.status).toBe(0);
    }
    expect(existsSync(marker)).toBe(false);
  });

  it("probes exactly once for doctor and reuses that readiness snapshot", () => {
    const logPath = join(tempDir, "doctor-school.log");
    const pdfPath = join(tempDir, "unused.pdf");
    const binDir = installFakeExecutable(logPath, pdfPath);

    const result = runCli(["doctor", "--pretty"], {
      PATH: binDir,
      XDG_DATA_HOME: join(tempDir, "xdg-data"),
      PAPER_SEARCH_SCHOOL_ENABLED: "true",
    });

    expect(result.status).toBe(0);
    const output = JSON.parse(result.stdout);
    expect(
      output.capabilityProfile.entries.find(
        (entry: any) => entry.id === "entitled_access",
      ).readiness,
    ).toEqual({
      state: "available",
      code: "ready",
    });
    const events = readEvents(logPath);
    expect(events.filter((event) => event.event === "start")).toHaveLength(1);
    expect(events.filter((event) => event.event === "call")).toEqual([]);
  });

  it.each([
    ["business_error", "login_required"],
    ["success", "pdf_identity_mismatch"],
  ])(
    "returns a structured %s failure without treating it as a successful PDF",
    (scenario, code) => {
      const pdfPath = join(tempDir, "other-paper.pdf");
      writeFileSync(
        pdfPath,
        textPdf([["Another article", "doi:10.1000/other"]]),
      );
      const binDir = installFakeExecutable(
        join(tempDir, "calls.jsonl"),
        pdfPath,
        scenario,
      );
      const result = runCli(
        [
          "run",
          "download_with_fallback",
          "--json-args",
          JSON.stringify({
            source: "no_searcher",
            paperId: "10.1000/target",
            doi: "",
            title: "",
            useSciHub: false,
            savePath: join(tempDir, "downloads"),
          }),
        ],
        {
          PATH: binDir,
          XDG_DATA_HOME: join(tempDir, "xdg-data"),
          PAPER_SEARCH_SCHOOL_ENABLED: "true",
        },
      );
      expect(result.error).toBeUndefined();
      const output = JSON.parse(result.stdout);
      expect(output.data.status).toBe("error");
      expect(output.data.path).toBeUndefined();
      expect(output.data.attempts.find((attempt: any) => attempt.stage === "entitled_access")).toMatchObject({
        stage: "entitled_access",
        status: "error",
        code,
      });
      if (scenario === "success") {
        expect(output.data.review).toEqual({ path: expect.stringMatching(/[\\/]diagnostics[\\/]/), reason: code });
        expect(readFileSync(output.data.review.path)).toEqual(readFileSync(pdfPath));
        expect(existsSync(pdfPath)).toBe(true);
      }
      expect(result.stdout).not.toMatch(/do-not-leak|session-secret|cookie=/);
    },
  );

  it("saves a PDF its first page does not confirm as one to check, not as a failure (PDF 待核对, 2026-12-11)", () => {
    const pdfPath = join(tempDir, "unconfirmed.pdf");
    writeFileSync(pdfPath, textPdf([["Proceedings of a meeting held somewhere in the spring", "Session overview and remarks"]]));
    const binDir = installFakeExecutable(join(tempDir, "calls.jsonl"), pdfPath, "success");
    const result = runCli(
      ["run", "download_with_fallback", "--json-args", JSON.stringify({ source: "no_searcher", paperId: "10.1000/target", doi: "",
        title: "", useSciHub: false, savePath: join(tempDir, "downloads") })],
      { PATH: binDir, XDG_DATA_HOME: join(tempDir, "xdg-data"), PAPER_SEARCH_SCHOOL_ENABLED: "true" },
    );
    expect(result.error).toBeUndefined();
    const output = JSON.parse(result.stdout);
    expect(output.data.status).toBe("ok");
    // Saved in the download folder as a confirmed one would be, a copy left in the run's diagnostics (2026-12-11).
    expect(output.data.path).toMatch(/_PaperSearchDownload[\\/][^\\/]+\.pdf$/);
    expect(output.data.review).toEqual({ path: expect.stringMatching(/[\\/]diagnostics[\\/]/), reason: "pdf_identity_unverified", saved: true });
    expect([readFileSync(output.data.path), readFileSync(output.data.review.path)]).toEqual([readFileSync(pdfPath), readFileSync(pdfPath)]);
    expect(output.message).toBe("Download with fallback ok (PDF to check: saved, but its first page did not match the paper; open it to check).");
  });

  it("writes fixed live progress to CLI stderr while stdout remains JSON", () => {
    const pdfPath = join(tempDir, "target.pdf");
    writeFileSync(
      pdfPath,
      textPdf([["Example article", "doi:10.1000/target"]]),
    );
    const binDir = installFakeExecutable(
      join(tempDir, "progress-calls.jsonl"),
      pdfPath,
      "progress_valid",
    );
    const result = runCli(
      [
        "run",
        "download_with_fallback",
        "--json-args",
        JSON.stringify({
          source: "no_searcher",
          paperId: "10.1000/target",
          useSciHub: false,
          savePath: join(tempDir, "downloads"),
        }),
      ],
      {
        PATH: binDir,
        XDG_DATA_HOME: join(tempDir, "xdg-data"),
        PAPER_SEARCH_SCHOOL_ENABLED: "true",
      },
    );
    expect(result.status).toBe(0);
    expect(JSON.parse(result.stdout).data.status).toBe("ok");
    expect(result.stderr).toContain("[学校订阅] 正在等待机构登录");
    expect(result.stderr).toContain("[学校订阅] 正在等待人工安全验证");
    expect(result.stderr).toContain("[学校订阅] 正在获取 PDF");
    expect(result.stdout).not.toContain("[学校订阅]");
    // Check the fixture URL, since CI stack traces can contain macOS's /private/tmp.
    expect(result.stdout + result.stderr).not.toMatch(
      /do-not-leak|cookie=|token=|https:\/\/example\.org\//,
    );
  });

  function runCli(args: string[], extraEnv: NodeJS.ProcessEnv = {}) {
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      HOME: tempDir,
      PAPER_SEARCH_CONFIG_FILE: join(tempDir, "config.json"),
      PAPER_SEARCH_HIDE_SETUP_HINT: "1",
      ...extraEnv,
    };
    delete env.PAPER_SEARCH_UNPAYWALL_EMAIL;
    delete env.UNPAYWALL_EMAIL;
    return spawnSync(
      process.execPath,
      ["--import", "tsx", "--import", EMPTY_PMC, "src/cli.ts", ...args],
      {
        cwd: process.cwd(),
        env,
        encoding: "utf8",
        timeout: 30_000,
      },
    );
  }

  function installMarkerExecutable(marker: string): string {
    const binDir = join(tempDir, "marker-bin");
    mkdirSync(binDir, { recursive: true });
    const windows = process.platform === "win32";
    const executable = join(binDir, windows ? "paper-search-school.cmd" : "paper-search-school");
    writeFileSync(
      executable,
      windows
        ? `@echo off\r\necho spawned>> "${marker}"\r\nexit /b 1\r\n`
        : `#!/bin/sh\nprintf spawned >> ${shellQuote(marker)}\nexit 1\n`,
    );
    chmodSync(executable, 0o755);
    return binDir;
  }

  function installFakeExecutable(
    logPath: string,
    resultFile: string,
    scenario = "success",
  ): string {
    const binDir = join(tempDir, "fake-bin");
    const fixturePath = join(
      process.cwd(),
      "tests/fixtures/school/fake/fake-school-mcp.mjs",
    );
    mkdirSync(binDir, { recursive: true });
    writeFakeCommand(binDir, [
      process.execPath, fixturePath, "--scenario", scenario, "--log", logPath, "--file", resultFile,
    ]);
    return binDir;
  }
});

function readEvents(logPath: string): any[] {
  return readFileSync(logPath, "utf8")
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
}

function shellQuote(value: string): string {
  return `'${value.replace(/'/g, `'"'"'`)}'`;
}

/**
 * A paper-search-school the CLI can start here: a shell script, or on Windows a .cmd file
 * (found on PATH through PATHEXT, like the real one's .exe), passing its own arguments on.
 */
function writeFakeCommand(binDir: string, argv: string[]): string {
  const windows = process.platform === "win32";
  const path = join(binDir, windows ? "paper-search-school.cmd" : "paper-search-school");
  writeFileSync(
    path,
    windows
      ? `@echo off\r\n${argv.map((arg) => `"${arg}"`).join(" ")} %*\r\n`
      : `#!/bin/sh\nexec ${argv.map(shellQuote).join(" ")} "$@"\n`,
  );
  chmodSync(path, 0o755);
  return path;
}
