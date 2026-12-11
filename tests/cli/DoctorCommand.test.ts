import { execFile, spawnSync } from "child_process";
import { createServer } from "net";
import { mkdtempSync, rmSync, writeFileSync } from "fs";
import { join } from "path";
import { tmpdir } from "os";
import { afterEach, beforeEach, describe, expect, it } from "@jest/globals";

/** A temporary home: the CLI never writes the user's data or config directories
 * (doctor created ~/.local/share/paper-search-cli/school, 2026-11-02). */
function isolatedHome(dir: string): NodeJS.ProcessEnv {
  return { HOME: dir, XDG_DATA_HOME: join(dir, "data"), XDG_CONFIG_HOME: join(dir, "config") };
}

describe("doctor command", () => {
  let tempDir: string;

  beforeEach(() => {
    tempDir = mkdtempSync(join(tmpdir(), "paper-search-doctor-test-"));
  });

  afterEach(() => {
    rmSync(tempDir, { recursive: true, force: true });
  });

  it("returns masked config, capability profile, and platform status", () => {
    const result = spawnSync(
      process.execPath,
      [
        join(process.cwd(), "node_modules/tsx/dist/cli.mjs"),
        "src/cli.ts",
        "doctor",
        "--pretty",
      ],
      {
        cwd: process.cwd(),
        env: {
          ...process.env,
          ...isolatedHome(tempDir),
          PAPER_SEARCH_CONFIG_FILE: join(tempDir, "config.json"),
          PAPER_SEARCH_HIDE_SETUP_HINT: "1",
          EASYSCHOLAR_KEY: "easy-secret",
          ELSEVIER_API_KEY: "elsevier-secret",
          PAPER_SEARCH_SCHOOL_ENABLED: "false",
          WILEY_TDM_TOKEN: "legacy-token-must-be-ignored",
        },
        encoding: "utf8",
      },
    );

    expect(result.status).toBe(0);
    const output = JSON.parse(result.stdout);
    expect(output.ok).toBe(true);
    expect(
      output.config.entries.find(
        (entry: any) => entry.key === "EASYSCHOLAR_KEY",
      ),
    ).toEqual(
      expect.objectContaining({ configured: true, value: "easy...cret" }),
    );
    expect(
      output.capabilityProfile.entries.find(
        (entry: any) => entry.id === "journal_metrics",
      ),
    ).toEqual(
      expect.objectContaining({
        status: "available",
        requiredKeys: ["EASYSCHOLAR_KEY"],
      }),
    );
    expect(
      output.config.entries.find(
        (entry: any) => entry.key === "WILEY_TDM_TOKEN",
      ),
    ).toBeUndefined();
    expect(
      output.capabilityProfile.entries.find(
        (entry: any) => entry.id === "metadata_search",
      ),
    ).toEqual(
      expect.objectContaining({
        configured: expect.arrayContaining(["sciencedirect", "scopus"]),
      }),
    );
    expect(
      output.capabilityProfile.entries.find(
        (entry: any) => entry.id === "entitled_access",
      ),
    ).toEqual(
      expect.objectContaining({
        status: "unavailable",
        configured: [],
        missing: [],
        readiness: {
          state: "disabled",
          code: "integration_disabled",
        },
        reason: expect.stringMatching(/school/i),
      }),
    );
    expect(output.platformStatus.ok).toBe(true);
    expect(output.platformStatus.tool).toBe("get_platform_status");
  });

  it("renders text report without exposing raw secrets", () => {
    const result = spawnSync(
      process.execPath,
      [
        join(process.cwd(), "node_modules/tsx/dist/cli.mjs"),
        "src/cli.ts",
        "doctor",
        "--format",
        "text",
      ],
      {
        cwd: process.cwd(),
        env: {
          ...process.env,
          ...isolatedHome(tempDir),
          PAPER_SEARCH_CONFIG_FILE: join(tempDir, "config.json"),
          PAPER_SEARCH_HIDE_SETUP_HINT: "1",
          EASYSCHOLAR_KEY: "easy-secret",
          ELSEVIER_API_KEY: "elsevier-secret",
          PAPER_SEARCH_SCHOOL_ENABLED: "false",
        },
        encoding: "utf8",
      },
    );

    expect(result.status).toBe(0);
    expect(result.stdout).toContain("PaperSearch Doctor");
    expect(result.stdout).toContain("EASYSCHOLAR_KEY: easy...cret");
    expect(result.stdout).toContain("journal_metrics: available");
    expect(result.stdout).not.toContain("get EASYSCHOLAR_KEY at");
    expect(result.stdout).toContain("entitled_access: unavailable");
    expect(result.stdout).toContain(
      "Readiness: disabled (integration_disabled)",
    );
    expect(result.stdout).toMatch(/school/i);
    expect(result.stdout).not.toContain("easy-secret");
    expect(result.stdout).not.toContain("elsevier-secret");
  });

  // 联网方式 (user 2026-12-07): how search and open downloads connect, never a proxy's password.
  it("says how it connects: direct, a proxy and where it is set, a local proxy left out", async () => {
    const server = createServer((socket) => socket.destroy());
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const live = (server.address() as { port: number }).port;
    const doctor = (extra: NodeJS.ProcessEnv) => {
      const env: NodeJS.ProcessEnv = { ...process.env, ...isolatedHome(tempDir),
        PAPER_SEARCH_CONFIG_FILE: join(tempDir, "config.json"), PAPER_SEARCH_HIDE_SETUP_HINT: "1",
        PAPER_SEARCH_SCHOOL_ENABLED: "false", ...extra };
      for (const name of ["HTTPS_PROXY", "HTTP_PROXY", "https_proxy", "http_proxy", "ALL_PROXY", "all_proxy", "NO_PROXY", "no_proxy"]) {
        if (!(name in extra)) delete env[name];
      }
      return new Promise<{ stdout: string; stderr: string }>((resolve) => {
        execFile(process.execPath, [join(process.cwd(), "node_modules/tsx/dist/cli.mjs"), "src/cli.ts", "doctor", "--format", "text"],
          { cwd: process.cwd(), env, encoding: "utf8" }, (_error, stdout, stderr) => resolve({ stdout, stderr }));
      });
    };
    try {
      expect((await doctor({})).stdout).toContain("联网方式：直连（没有设代理；代理软件开着 TUN 时会经过它）");
      const proxied = await doctor({ HTTPS_PROXY: `http://user:secret@127.0.0.1:${live}`, NO_PROXY: "cnki.net" });
      expect(proxied.stdout).toContain(`联网方式：经代理 http://127.0.0.1:${live}（来自环境变量 HTTPS_PROXY；NO_PROXY 里的网站和本机地址直连）`);
      expect(proxied.stdout).not.toContain("secret");
      writeFileSync(join(tempDir, "config.json"), JSON.stringify({ HTTP_PROXY: `http://127.0.0.1:${live}` }));
      expect((await doctor({})).stdout).toContain(`联网方式：经代理 http://127.0.0.1:${live}（来自 PaperSearch 设置 HTTP_PROXY）`);
      rmSync(join(tempDir, "config.json"));
      const closed = await doctor({ HTTPS_PROXY: "http://127.0.0.1:9" });
      expect(closed.stdout).toContain("联网方式：直连（没有设代理；代理软件开着 TUN 时会经过它；本机代理 127.0.0.1:9 连不上，这次没用）");
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it("reports a broken config file as a plain error with its path", () => {
    const configFile = join(tempDir, "config.json");
    writeFileSync(configFile, '{\n  "EASYSCHOLAR_KEY": "secret-value"\n}\\n');
    const result = spawnSync(
      process.execPath,
      [join(process.cwd(), "node_modules/tsx/dist/cli.mjs"), "src/cli.ts", "doctor", "--format", "text"],
      {
        cwd: process.cwd(),
        env: {
          ...process.env,
          ...isolatedHome(tempDir),
          PAPER_SEARCH_CONFIG_FILE: configFile,
          PAPER_SEARCH_HIDE_SETUP_HINT: "1",
        },
        encoding: "utf8",
      },
    );

    expect(result.status).toBe(1);
    expect(result.stderr).toContain(`Config file is not valid JSON (line 3, column 2): ${configFile}`);
    expect(result.stderr).not.toContain("parseConfigFile");
    expect(result.stderr).not.toContain("Diagnostic:");
    expect(JSON.parse(result.stdout).error.code).toBe("CONFIG_INVALID");
    expect(result.stdout + result.stderr).not.toContain("secret-value");
  });

  it("says where to get each missing required key in the text report", () => {
    const result = spawnSync(
      process.execPath,
      [
        join(process.cwd(), "node_modules/tsx/dist/cli.mjs"),
        "src/cli.ts",
        "doctor",
        "--format",
        "text",
      ],
      {
        cwd: process.cwd(),
        env: {
          ...process.env,
          ...isolatedHome(tempDir),
          PAPER_SEARCH_CONFIG_FILE: join(tempDir, "config.json"),
          PAPER_SEARCH_HIDE_SETUP_HINT: "1",
          EASYSCHOLAR_KEY: "",
          SCIVERSE_API_TOKEN: "",
          SEMANTIC_SCHOLAR_API_KEY: "",
          PAPER_SEARCH_SCHOOL_ENABLED: "false",
        },
        encoding: "utf8",
      },
    );

    expect(result.status).toBe(0);
    expect(result.stdout).toContain(
      "To enable: get EASYSCHOLAR_KEY at https://www.easyscholar.cc/, then run paper-search setup EASYSCHOLAR_KEY",
    );
    expect(result.stdout).toContain(
      "To enable: get SCIVERSE_API_TOKEN at https://sciverse.space/tokens, then run paper-search setup SCIVERSE_API_TOKEN",
    );
    expect(result.stdout).toContain(
      "To enable: get SEMANTIC_SCHOLAR_API_KEY at https://www.semanticscholar.org/product/api, then run paper-search setup SEMANTIC_SCHOLAR_API_KEY",
    );
  });

  it("reports enabled school backend as absent without failing doctor when the executable is missing", () => {
    const emptyPath = join(tempDir, "empty-path");
    const result = spawnSync(
      process.execPath,
      [
        join(process.cwd(), "node_modules/tsx/dist/cli.mjs"),
        "src/cli.ts",
        "doctor",
        "--pretty",
      ],
      {
        cwd: process.cwd(),
        env: {
          ...process.env,
          ...isolatedHome(tempDir),
          PATH: emptyPath,
          PAPER_SEARCH_CONFIG_FILE: join(tempDir, "config.json"),
          PAPER_SEARCH_HIDE_SETUP_HINT: "1",
          PAPER_SEARCH_SCHOOL_ENABLED: "true",
        },
        encoding: "utf8",
      },
    );

    expect(result.status).toBe(0);
    const output = JSON.parse(result.stdout);
    expect(output.ok).toBe(true);
    expect(
      output.capabilityProfile.entries.find(
        (entry: any) => entry.id === "entitled_access",
      ),
    ).toEqual(
      expect.objectContaining({
        status: "unavailable",
        missing: ["school"],
        readiness: {
          state: "absent",
          code: "executable_missing",
        },
      }),
    );
  });
});
