import { NO_SCREEN, chromeCandidates, hasScreen } from "../../src/management/school/runtime.js";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "@jest/globals";
import {
  InstallError,
  installSchool,
  schoolStatus,
  renderStatusText,
  uninstallSchool,
  updateSchool,
  type CommandResult,
  type InstallContext,
  type InstallerHost,
  type InstallOptions,
} from "../../src/management/school/installer.js";
import { UV_ARCHIVES, UV_WHEELS, uvArchiveUrl } from "../../src/management/school/runtime.js";
import { PYTHON_MIRROR } from "../../src/management/mirrors.js";
import { zipOf } from "../helpers/zip.js";
import { autoUpdateSchool, withAutoUpdate } from "../../src/management/school/autoUpdate.js";
import { createNodeHost } from "../../src/management/school/host.js";
import type { SchoolBackend } from "../../src/infrastructure/school/index.js";

const ARCHIVE = UV_ARCHIVES["darwin-arm64"];

interface Fake {
  host: InstallerHost;
  calls: string[];
  config: Record<string, string>;
  context: InstallContext;
  root: string;
  logs: string[];
  /** The user's Google Chrome (in ~/Applications, so the machine running the test does not matter). */
  chrome: string;
  /** Where an install from before Chrome left its Camoufox build. */
  camoufoxDir: string;
}

const CHROME_CHECK = { browser: "Google Chrome", version: "156.0.8078.81", tested: "156.0.8078.80", outdated: false,
  driver: "patchright 1.64.4" };

/** A Mac without uv: every command answers as a working install would. */
function fakeMachine(overrides: {
  platform?: NodeJS.Platform;
  respond?: (command: string, args: string[]) => CommandResult | undefined;
  sha256?: string;
  answers?: string[];
  config?: Record<string, string>;
  notifications?: boolean;
  chrome?: Partial<typeof CHROME_CHECK>;
} = {}): Fake {
  const base = mkdtempSync(join(tmpdir(), "psc-install-"));
  const home = join(base, "home");
  const data = join(base, "data");
  const packageRoot = join(base, "package");
  mkdirSync(join(packageRoot, "school", "paper_search_school", "__pycache__"), { recursive: true });
  mkdirSync(join(packageRoot, "school", "tests"), { recursive: true });
  mkdirSync(join(packageRoot, "school", "vendor"), { recursive: true });
  writeFileSync(join(packageRoot, "school", "pyproject.toml"), [
    "[project]", 'name = "paper-search-school"', 'version = "0.1.0"', "[project.scripts]",
    'paper-search-school = "paper_search_school.cli:main"', "[tool.setuptools.packages.find]", 'where = ["."]',
    'include = ["paper_search_school*"]', ""].join("\n"));
  writeFileSync(join(packageRoot, "school", "paper_search_school", "__init__.py"), "");
  writeFileSync(join(packageRoot, "school", "paper_search_school", "__pycache__", "x.pyc"), "");
  writeFileSync(join(packageRoot, "school", "tests", "test_x.py"), "");
  writeFileSync(join(packageRoot, "school", "vendor", "proxy_tools-0.1.0-py3-none-any.whl"), "wheel");
  const root = join(data, "paper-search-cli", "school-runtime");
  const chrome = join(home, "Applications", "Google Chrome.app", "Contents", "MacOS", "Google Chrome");
  mkdirSync(join(chrome, ".."), { recursive: true });
  writeFileSync(chrome, "");
  const camoufoxDir = join(home, "Library", "Caches", "camoufox", "browsers", "official", "156.0.1-beta.36-0ad5663e");
  const calls: string[] = [];
  const logs: string[] = [];
  const answers = [...(overrides.answers ?? ["红木兰大学"])];
  const config: Record<string, string> = { ...(overrides.config ?? {}) };
  const host: InstallerHost = {
    platform: overrides.platform ?? "darwin",
    arch: "arm64",
    home,
    env: { XDG_DATA_HOME: data },
    async run(command, args) {
      // The installer joins paths the way the machine running the test does ("\\" on Windows):
      // the calls are kept with "/", as on the Mac this fakes.
      const name = command.split(/[\\/]/).pop()!;
      calls.push(`${name} ${args.join(" ")}`.replaceAll(pathToFileURL(root).href, "file://<root>")
        .replaceAll(pathToFileURL(packageRoot).href, "file://<package>").replaceAll(root, "<root>").replaceAll(sep, "/"));
      const custom = overrides.respond?.(name, args);
      if (custom) return custom;
      if (name === "paper-search-school" && args.slice(0, 2).join(" ") === "config set") {
        // The backend's config, in its data directory (status checks it is there).
        mkdirSync(join(data, "paper-search-cli", "school"), { recursive: true });
        writeFileSync(join(data, "paper-search-cli", "school", "config.json"), "{}");
      }
      if (name === "paper-search-school" && args.join(" ") === "config get progress_notify") {
        return { code: 0, stdout: JSON.stringify({ progress_notify: overrides.notifications ?? false }), stderr: "" };
      }
      if (name === "uv" && args[0] === "--version" && command === "uv") return { code: 1, stdout: "", stderr: "not found" };
      if (name === "uv" && args[0] === "venv") {
        mkdirSync(join(args[1], "bin"), { recursive: true });
        writeFileSync(join(args[1], "bin", "python"), "");
      }
      if (name === "uv" && args[0] === "pip") {
        mkdirSync(join(root, "venv", "bin"), { recursive: true });
        writeFileSync(join(root, "venv", "bin", "paper-search-school"), "");
      }
      if (name === "tar") {
        const dir = join(root, "bin", "uv-aarch64-apple-darwin");
        mkdirSync(dir, { recursive: true });
        writeFileSync(join(dir, "uv"), "");
      }
      if (name === "python" && args[0] === "--version") return { code: 0, stdout: "Python 3.12.7\n", stderr: "" };
      if (name === "python" && args[1]?.includes("importlib.metadata")) return { code: 0, stdout: "0.1.0\n", stderr: "" };
      if (name === "python" && args[1]?.includes("browser_check")) {
        const found = existsSync(chrome) ? { ...CHROME_CHECK, path: chrome, ...overrides.chrome }
          : { browser: "", path: "", version: "", tested: "156.0.8078.80", outdated: false, driver: "patchright 1.64.4" };
        return { code: 0, stdout: JSON.stringify({ chrome: found, ego: "" }), stderr: "" };
      }
      if (name === "python" && args[1]?.includes("_any_institutional_configured")) {
        return { code: 0, stdout: JSON.stringify({ configured: false, school: "" }), stderr: "" };
      }
      return { code: 0, stdout: "", stderr: "" };
    },
    async download(_url, file) {
      writeFileSync(file, "archive");
    },
    sha256: async () => overrides.sha256 ?? ARCHIVE.sha256,
    freeBytes: () => 100 * 1024 ** 3,
    confirm: async () => (answers.shift() ?? "") === "y",
    ask: async () => answers.shift() ?? "",
    log: (line) => logs.push(line),
  };
  const context: InstallContext = {
    packageRoot,
    paperSearchVersion: "0.3.4",
    dataDir: join(data, "paper-search-cli", "school"),
    getConfig: (key) => config[key] ?? "",
    setConfig: (key, value) => {
      config[key] = value;
    },
    unsetConfig: (key) => {
      delete config[key];
    },
    readiness: async () => ({ state: "available" }),
    now: () => new Date("2026-11-01T15:00:00Z"),
  };
  return { host, calls, config, context, root, logs, chrome, camoufoxDir };
}

const YES: InstallOptions = { browser: "chrome", yes: true, force: false, skipSchool: false };
/** The backend as the wheel packed from the package, with the package's prebuilt wheels; nothing built (--no-build). */
const WHEELS = "paper-search-school[ego] @ file://<root>/wheels/paper_search_school-0.1.0-py3-none-any.whl " +
  "proxy-tools @ file://<package>/school/vendor/proxy_tools-0.1.0-py3-none-any.whl";
const PIP_INSTALL = `uv pip install --python <root>/venv/bin/python --no-build ${WHEELS}`;
const PIP_UPDATE = `uv pip install --python <root>/venv/bin/python --no-build --reinstall-package paper-search-school --exact ${WHEELS}`;
/** Started after a yes already given (setup's question): the questions after the start are still asked. */
const CONFIRMED: InstallOptions = { ...YES, yes: false, confirmed: true };

/** An install finished by an earlier PaperSearch with Camoufox (before ADR 0016). */
function legacyInstall(m: Fake): void {
  mkdirSync(join(m.root, "venv", "bin"), { recursive: true });
  writeFileSync(join(m.root, "venv", "bin", "python"), "");
  writeFileSync(join(m.root, "venv", "bin", "paper-search-school"), "");
  mkdirSync(m.camoufoxDir, { recursive: true });
  writeFileSync(join(m.root, "install.json"), JSON.stringify({
    schema: 1, paperSearchVersion: "0.3.3", browser: "camoufox", startedAt: "2026-11-01T10:00:00.000Z",
    finishedAt: "2026-11-01T10:30:00.000Z", uv: "uv", python: "Python 3.12.7", backend: "0.1.0",
    camoufoxBrowser: "156.0.1-beta.36-0ad5663e", school: "红木兰大学", notifications: false,
    steps: Object.fromEntries(["preflight", "uv", "python", "backend", "browser", "config", "school", "notifications", "check"]
      .map((step) => [step, "2026-11-01T10:00:00.000Z"])),
  }));
  m.config.PAPER_SEARCH_SCHOOL_EXECUTABLE = join(m.root, "venv", "bin", "paper-search-school");
  m.config.PAPER_SEARCH_SCHOOL_ENABLED = "true";
}

describe("paper-search school install", () => {
  it.each([
    { answer: "y", previous: false, expected: true },
    { answer: "n", previous: true, expected: false },
    { answer: "", previous: true, expected: true },
    { answer: "", previous: false, expected: false },
  ])("records the notification choice $answer without forcing it on", async ({ answer, previous, expected }) => {
    const m = fakeMachine({ answers: ["示例大学", answer], notifications: previous });
    const result = await installSchool(m.host, CONFIRMED, m.context);
    expect(result.record?.notifications).toBe(expected);
    const writes = m.calls.filter(call => call.includes("config set progress_notify"));
    expect(writes).toEqual(answer ? [`paper-search-school config set progress_notify ${expected}`] : []);
    const before = [...m.calls];
    expect((await installSchool(m.host, CONFIRMED, m.context)).status).toBe("already_installed");
    expect(m.calls).toEqual(before);
  });

  it.each([true, false])("with --yes keeps the notification setting (%s) without asking", async (previous) => {
    const m = fakeMachine({ answers: ["示例大学"], notifications: previous });
    const asked: string[] = [];
    const ask = m.host.ask;
    m.host.ask = async (question) => { asked.push(question); return ask(question); };
    const result = await installSchool(m.host, YES, m.context);
    expect(result.status).toBe("installed");
    expect(result.record?.notifications).toBe(previous);
    expect(asked.filter((question) => question.includes("系统通知"))).toEqual([]);
    expect(m.calls.filter((call) => call.includes("config set progress_notify"))).toEqual([]);
    expect(m.logs).toContain(`系统通知已${previous ? "开启" : "关闭"}；胶囊的琥珀色提醒始终保留。`);
  });

  it("rejects invalid notification choices instead of treating them as consent", async () => {
    const m = fakeMachine({ answers: ["示例大学", "maybe", "y"] });
    expect((await installSchool(m.host, CONFIRMED, m.context)).record?.notifications).toBe(true);
    expect(m.logs).toContain("请输入 y（开启）或 n（关闭），也可以回车保留当前设置。");
  });

  it("uses the computer's uv only when it can do exact installs (0.4.22 on)", async () => {
    const withUv = (version: string) => fakeMachine({ respond: (name, args) =>
      (name === "uv" && args[0] === "--version" ? { code: 0, stdout: `uv ${version} (1a2b3c4 2026-01-01)\n`, stderr: "" } : undefined) });
    const old = withUv("0.4.20");
    expect((await installSchool(old.host, YES, old.context)).record?.uv).toContain("uv-aarch64-apple-darwin");
    const recent = withUv("0.13.6");
    expect((await installSchool(recent.host, YES, recent.context)).record?.uv).toBe("uv");
    expect(recent.calls.filter((call) => call.startsWith("tar "))).toEqual([]);
  });

  it("clears uv's download cache once installed or updated, and keeps it for an install that stopped", async () => {
    let cache = "";
    const fill = (name: string, args: string[]) => {
      if (name === "uv" && args[0] === "pip") mkdirSync(join(cache, "wheels"), { recursive: true });
      return undefined;
    };
    const m = fakeMachine({ respond: fill });
    cache = join(m.root, "uv-cache");
    await installSchool(m.host, YES, m.context);
    expect(existsSync(cache)).toBe(false);
    m.context.paperSearchVersion = "0.3.5";
    expect((await updateSchool(m.host, { force: false }, m.context)).status).toBe("updated");
    expect(existsSync(cache)).toBe(false);
    const stopped = fakeMachine({ respond: (name, args) => fill(name, args) ??
      (name === "python" && args[1]?.includes("browser_check") ? { code: 1, stdout: "", stderr: "no Chrome" } : undefined) });
    cache = join(stopped.root, "uv-cache");
    await expect(installSchool(stopped.host, YES, stopped.context)).rejects.toMatchObject({ step: "browser" });
    expect(existsSync(cache)).toBe(true);
  });

  it("installs step by step and records each step", async () => {
    const m = fakeMachine();
    const outcome = await installSchool(m.host, YES, m.context);
    expect(outcome.status).toBe("installed");
    expect(m.calls).toEqual([
      "uv --version",
      "tar -xzf <root>/bin/uv-aarch64-apple-darwin.tar.gz -C <root>/bin",
      "uv --version",
      "uv python install 3.12",
      "uv venv <root>/venv --python 3.12",
      "python --version",
      PIP_INSTALL,
      expect.stringMatching(/^python -c import importlib\.metadata/),
      expect.stringMatching(/^python -c import json\nfrom paper_search_school\.browser/),
      "paper-search-school config set browser_backend chrome",
      expect.stringMatching(/^python -c import json\nfrom paper_search_school\.config/),
      "paper-search-school setup --institution 红木兰大学",
      "paper-search-school config get progress_notify",
    ]);
    const record = JSON.parse(readFileSync(join(m.root, "install.json"), "utf8"));
    expect(Object.keys(record.steps)).toEqual(["preflight", "uv", "python", "backend", "browser", "config", "school", "notifications", "check"]);
    expect(record).toMatchObject({
      browser: "chrome", python: "Python 3.12.7", backend: "0.1.0", chrome: { path: m.chrome, version: "156.0.8078.81" },
      school: "红木兰大学", finishedAt: "2026-11-01T15:00:00.000Z",
    });
    expect(record.camoufoxBrowser).toBeUndefined();
    expect(m.logs).toContain("== 检查 Google Chrome 或 Microsoft Edge");
    expect(m.logs).toContain(`  Google Chrome 156.0.8078.81：${m.chrome}；patchright 1.64.4`);
    expect(m.config).toEqual({
      PAPER_SEARCH_SCHOOL_EXECUTABLE: join(m.root, "venv", "bin", "paper-search-school"),
      PAPER_SEARCH_SCHOOL_ENABLED: "true",
    });
    // The backend goes in as the wheel packed from the package; no copy of its sources is built.
    expect(readdirSync(join(m.root, "wheels"))).toEqual(["paper_search_school-0.1.0-py3-none-any.whl"]);
    expect(existsSync(join(m.root, "src"))).toBe(false);
    expect(existsSync(join(m.root, "bin", "uv-aarch64-apple-darwin.tar.gz"))).toBe(false);
    expect(readFileSync(join(m.root, "install.log"), "utf8")).toContain("uv python install 3.12\n");
    // Installed: a second run changes nothing.
    m.calls.length = 0;
    expect((await installSchool(m.host, YES, m.context)).status).toBe("already_installed");
    expect(m.calls).toEqual([]);
  });

  it("keeps uv from putting python3.12 into the user's bin directory or the Windows registry", async () => {
    const m = fakeMachine();
    const envs: Array<Record<string, string>> = [];
    const run = m.host.run;
    m.host.run = async (command, args, options) => {
      if (args[0] === "python" && args[1] === "install") envs.push(options?.env ?? {});
      return run(command, args, options);
    };
    await installSchool(m.host, YES, m.context);
    expect(envs).toEqual([expect.objectContaining({ UV_PYTHON_INSTALL_BIN: "0", UV_PYTHON_INSTALL_REGISTRY: "0" })]);
  });

  it("continues from the step that failed", async () => {
    let failing = true;
    const m = fakeMachine({
      respond: (name, args) => (name === "uv" && args[0] === "pip" && failing
        ? { code: 1, stdout: "", stderr: "error: network unreachable" } : undefined),
    });
    await expect(installSchool(m.host, YES, m.context)).rejects.toMatchObject({
      name: "InstallError", step: "backend", message: "安装后端和依赖失败：error: network unreachable",
    });
    const record = JSON.parse(readFileSync(join(m.root, "install.json"), "utf8"));
    expect(Object.keys(record.steps)).toEqual(["preflight", "uv", "python"]);
    failing = false;
    m.calls.length = 0;
    expect((await installSchool(m.host, YES, m.context)).status).toBe("installed");
    expect(m.calls[0]).toBe(PIP_INSTALL);
    expect(m.calls).not.toContain("uv python install 3.12");
  });

  it("refuses a uv archive whose checksum differs", async () => {
    const m = fakeMachine({ sha256: "0".repeat(64) });
    const error = await installSchool(m.host, YES, m.context).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(InstallError);
    expect((error as InstallError).step).toBe("uv");
    expect(existsSync(join(m.root, "bin", ARCHIVE.file))).toBe(false);
    expect(m.calls).not.toContain("tar -xzf <root>/bin/uv-aarch64-apple-darwin.tar.gz -C <root>/bin");
  });

  it("needs a screen for the school login: a Linux server stops before anything is downloaded", async () => {
    const server = fakeMachine({ platform: "linux" });
    await expect(installSchool(server.host, YES, server.context)).rejects.toMatchObject({ step: "preflight", message: NO_SCREEN });
    expect(server.calls).toEqual([]);
    expect(hasScreen("linux", { WAYLAND_DISPLAY: "wayland-0" })).toBe(true);
    expect(hasScreen("linux", { DISPLAY: ":0" })).toBe(true);
    expect(hasScreen("darwin", {})).toBe(true);
    expect(hasScreen("win32", {})).toBe(true);
  });

  it("needs Google Chrome and says where to get it", async () => {
    const m = fakeMachine({ platform: "win32" });
    m.host.env = { ...m.host.env, PROGRAMFILES: join(m.host.home, "Program Files"), LOCALAPPDATA: join(m.host.home, "AppData") };
    const missing = `没有找到 Google Chrome 或 Microsoft Edge：请先从 https://www.google.com/chrome/ 安装 Chrome，再运行 paper-search school install`;
    await expect(installSchool(m.host, YES, m.context)).rejects.toMatchObject({ step: "preflight", message: missing });
    expect(m.calls).toEqual([]);
    // Installed at the usual place, or where the backend's chrome_executable says.
    const chrome = join(m.host.home, "AppData", "Google", "Chrome", "Application", "chrome.exe");
    mkdirSync(join(chrome, ".."), { recursive: true });
    writeFileSync(chrome, "");
    await expect(installSchool(m.host, YES, m.context)).rejects.not.toMatchObject({ step: "preflight" });
    const elsewhere = fakeMachine({ platform: "win32" });
    elsewhere.host.env = { ...elsewhere.host.env, PROGRAMFILES: join(elsewhere.host.home, "none") };
    mkdirSync(elsewhere.context.dataDir, { recursive: true });
    writeFileSync(join(elsewhere.context.dataDir, "config.json"), JSON.stringify({ chrome_executable: elsewhere.chrome }));
    await expect(installSchool(elsewhere.host, YES, elsewhere.context)).rejects.not.toMatchObject({ step: "preflight" });
  });

  it("stops at the browser step when the backend finds no Chrome, and reports an old one", async () => {
    const m = fakeMachine({ chrome: { version: "155.0.7000.1", outdated: true } });
    const outcome = await installSchool(m.host, YES, m.context);
    expect(outcome.status).toBe("installed");
    const outdated = "Google Chrome 155.0.7000.1 低于测试过的 156.0.8078.80：请先更新 Google Chrome";
    expect(m.logs).toContain(`  注意：${outdated}`);
    const status = await schoolStatus(m.host, m.context);
    expect(status.notes).toContain(outdated);
    expect(renderStatusText(status)).toContain(`  Google Chrome：155.0.7000.1（${m.chrome}；测试过的版本 156.0.8078.80）`);
    expect(renderStatusText(status)).toContain("  驱动：patchright 1.64.4");
    const gone = fakeMachine();
    const run = gone.host.run;
    gone.host.run = async (command, args, options) => {
      if (args[0] === "-c" && args[1]?.includes("browser_check")) rmSync(gone.chrome, { force: true });
      return run(command, args, options);
    };
    await expect(installSchool(gone.host, YES, gone.context)).rejects.toMatchObject({
      step: "browser", message: "没有找到 Google Chrome 或 Microsoft Edge：请先从 https://www.google.com/chrome/ 安装 Chrome，再运行 paper-search school install",
    });
  });

  it("writes nothing when the user does not confirm", async () => {
    const m = fakeMachine({ answers: ["n"] });
    expect((await installSchool(m.host, { ...YES, yes: false }, m.context)).status).toBe("cancelled");
    expect(existsSync(m.root)).toBe(false);
    expect(m.logs[0]).toBe("将要安装 PaperSearch 桌面扩展：");
  });

  it("offers ego lite only on macOS, and only when it is there", async () => {
    const linux = fakeMachine({ platform: "linux" });
    linux.host.env = { ...linux.host.env, DISPLAY: ":0" };
    await expect(installSchool(linux.host, { ...YES, browser: "ego" }, linux.context))
      .rejects.toMatchObject({ step: "preflight", message: "ego lite 目前只支持 macOS；请用 --browser chrome" });
    const mac = fakeMachine();
    await expect(installSchool(mac.host, { ...YES, browser: "ego" }, mac.context))
      .rejects.toMatchObject({ step: "preflight" });
    mkdirSync(join(mac.host.home, "Applications", "ego lite.app"), { recursive: true });
    mac.calls.length = 0;
    expect((await installSchool(mac.host, { ...YES, browser: "ego" }, mac.context)).status).toBe("installed");
    expect(mac.calls).toContain(PIP_INSTALL);
    expect(mac.logs).toContain("== 检测 ego lite");
    expect(mac.calls).toContain("paper-search-school config set browser_backend ego");
    expect(renderStatusText(await schoolStatus(mac.host, mac.context))).toContain("  浏览器：ego lite");
  });

  it("installs again with the browser it was installed with, and turns the extension on only the first time (settings audit, 2026-12-11)", async () => {
    const mac = fakeMachine();
    mkdirSync(join(mac.host.home, "Applications", "ego lite.app"), { recursive: true });
    expect((await installSchool(mac.host, { ...YES, browser: "ego" }, mac.context)).status).toBe("installed");
    expect(mac.config.PAPER_SEARCH_SCHOOL_ENABLED).toBe("true");
    // The user turns it off; `school install --force` without --browser: ego still, off still.
    mac.config.PAPER_SEARCH_SCHOOL_ENABLED = "false";
    mac.calls.length = 0;
    const { browser: _given, ...without } = YES;
    const again = await installSchool(mac.host, { ...without, force: true }, mac.context);
    expect([again.status, again.record?.browser]).toEqual(["installed", "ego"]);
    expect(mac.calls).toContain("paper-search-school config set browser_backend ego");
    expect(mac.calls).not.toContain("paper-search-school config set browser_backend chrome");
    expect(mac.config.PAPER_SEARCH_SCHOOL_ENABLED).toBe("false");
    // Already installed so: nothing done, nothing turned on.
    expect((await installSchool(mac.host, without, mac.context)).status).toBe("already_installed");
    expect(mac.config.PAPER_SEARCH_SCHOOL_ENABLED).toBe("false");
    // A first install without --browser: Chrome.
    const fresh = fakeMachine();
    expect((await installSchool(fresh.host, without, fresh.context)).record?.browser).toBe("chrome");
  });

  it("shows the school set after an install that skipped it", async () => {
    // Installed with --skip-school, the school set later with paper-search-school setup --institution
    // (Windows, 2026-11-11): the status reads the backend's settings now, not the install record.
    let school = "";
    const m = fakeMachine({
      respond: (name, args) => name === "python" && args[1]?.includes("_any_institutional_configured")
        ? { code: 0, stdout: JSON.stringify({ configured: Boolean(school), school }), stderr: "" }
        : undefined,
    });
    await installSchool(m.host, { ...YES, skipSchool: true }, m.context);
    expect(renderStatusText(await schoolStatus(m.host, m.context))).toContain("注意：还没有配置学校");
    school = "红木兰大学";
    const text = renderStatusText(await schoolStatus(m.host, m.context));
    expect(text).toContain("  学校：红木兰大学");
    expect(text).not.toContain("还没有配置学校");
  });

  it("says when the install is not what its record says, and what repairs it", async () => {
    // An AI tool, its install stopped by its sandbox, wrote install.json by hand and ran the backend with
    // SCHOOL_DATA_DIR at PaperSearch's config folder (Windows, 2026-12-05).
    const m = fakeMachine();
    await installSchool(m.host, YES, m.context);
    expect((await schoolStatus(m.host, m.context)).notes).toEqual([]);
    rmSync(join(m.context.dataDir, "config.json"));
    m.context.foreignConfigKeys = () => ["browser_backend", "school_name"];
    m.context.configFile = "/u/.config/paper-search-cli/config.json";
    m.host.env = { ...m.host.env, SCHOOL_DATA_DIR: "/u/.config/paper-search-cli" };
    const notes = (await schoolStatus(m.host, m.context)).notes;
    expect(notes).toEqual([
      expect.stringContaining("桌面扩展的设置不在它的数据目录里"),
      expect.stringContaining("（/u/.config/paper-search-cli/config.json）里有桌面扩展的设置项（browser_backend、school_name）"),
      expect.stringContaining("环境变量 SCHOOL_DATA_DIR 指向 /u/.config/paper-search-cli"),
    ]);
    expect(notes.slice(0, 2).every((note) => note.includes("运行 paper-search school install --force"))).toBe(true);
    const run = m.host.run;
    m.host.run = async (command, args, options) => (args[1]?.includes("browser_check")
      ? { code: 1, stdout: "", stderr: "ModuleNotFoundError" } : run(command, args, options));
    expect((await schoolStatus(m.host, m.context)).notes[0]).toMatch(/^后端运行不起来.*paper-search school install --force 重装$/);
  });

  it("takes the configured backend for this install's on Windows whatever its slashes and letter case", async () => {
    const m = fakeMachine({ platform: "win32" });
    const scripts = join(m.root, "venv", "Scripts");
    mkdirSync(scripts, { recursive: true });
    for (const file of ["python.exe", "paper-search-school.exe"]) writeFileSync(join(scripts, file), "");
    writeFileSync(join(m.root, "install.json"), JSON.stringify({ schema: 1, paperSearchVersion: "0.3.4", browser: "chrome",
      startedAt: "2026-11-01T10:00:00.000Z", finishedAt: "2026-11-01T10:30:00.000Z", steps: {} }));
    mkdirSync(m.context.dataDir, { recursive: true });
    writeFileSync(join(m.context.dataDir, "config.json"), "{}");
    m.config.PAPER_SEARCH_SCHOOL_EXECUTABLE = join(scripts, "paper-search-school.exe").replaceAll("/", "\\").toUpperCase();
    m.config.PAPER_SEARCH_SCHOOL_ENABLED = "true";
    const status = await schoolStatus(m.host, m.context);
    expect(status.usesThisInstall).toBe(true);
    expect(status.notes).toEqual([]);
  });

  it("asks before replacing another configured backend", async () => {
    const m = fakeMachine({
      answers: ["y", "n", ""],
      config: { PAPER_SEARCH_SCHOOL_EXECUTABLE: "/repo/school/bin/paper-search-school" },
    });
    const outcome = await installSchool(m.host, { ...YES, yes: false }, m.context);
    expect(outcome.status).toBe("installed");
    expect(m.config.PAPER_SEARCH_SCHOOL_EXECUTABLE).toBe("/repo/school/bin/paper-search-school");
    // No school given and no institutional access yet: CARSI is turned on, the school left to the chooser.
    expect(m.calls).toContain("paper-search-school setup --carsi");
    expect(outcome.record?.warnings).toEqual([
      "保留原来的后端配置：/repo/school/bin/paper-search-school",
      "还没有配置学校：机构登录时需要你在选校页自己选",
    ]);
  });

  it("does not ask to start again once setup confirmed it, but still asks before replacing a backend", async () => {
    const m = fakeMachine({
      answers: ["n", ""],
      config: { PAPER_SEARCH_SCHOOL_EXECUTABLE: "/repo/school/bin/paper-search-school" },
    });
    const outcome = await installSchool(m.host, { ...YES, yes: false, confirmed: true }, m.context);
    expect(outcome.status).toBe("installed");
    expect(m.config.PAPER_SEARCH_SCHOOL_EXECUTABLE).toBe("/repo/school/bin/paper-search-school");
  });

  it("lets the user pick one of the schools it could be, saved by its entityID", async () => {
    const candidates = [
      { name: "示例大学", name_en: "Example University", federation: "CARSI", domain: "example.edu.cn", entity_id: "https://idp.example.edu.cn/idp/shibboleth" },
      { name: "The Example University", name_en: "The Example University", federation: "HKAF", domain: "example.edu.hk", entity_id: "https://idp.example.edu.hk/idp/shibboleth" },
    ];
    const m = fakeMachine({
      answers: ["Example University", "2"],
      respond: (name, args) => {
        if (name !== "paper-search-school" || args[0] !== "setup" || args[1] !== "--institution" || !args[2]) return undefined;
        if (args[2] === "Example University") return { code: 1, stdout: JSON.stringify({ error: "school_ambiguous", count: 2, candidates }), stderr: "" };
        return { code: 0, stdout: JSON.stringify({ updated: true, settings: { school_name: "The Example University" } }), stderr: "" };
      },
    });
    const outcome = await installSchool(m.host, YES, m.context);
    expect(outcome.record?.school).toBe("The Example University");
    expect(m.calls).toContain("paper-search-school setup --institution https://idp.example.edu.hk/idp/shibboleth");
    expect(m.logs).toContain("  1. 示例大学（Example University，CARSI，example.edu.cn）");
    expect(m.logs).toContain("  2. The Example University（HKAF，example.edu.hk）");
  });

  it("asks again for a school found nowhere, and stops on unreachable lists or an unsupported federation", async () => {
    const m = fakeMachine({
      answers: ["Nowhere", "示例大学"],
      respond: (name, args) => {
        if (name !== "paper-search-school" || args[0] !== "setup" || !args[2]) return undefined;
        return args[2] === "Nowhere"
          ? { code: 1, stdout: JSON.stringify({ error: "school_not_found", query: "Nowhere" }), stderr: "" }
          : { code: 0, stdout: JSON.stringify({ settings: { school_name: "示例大学" } }), stderr: "" };
      },
    });
    expect((await installSchool(m.host, YES, m.context)).record?.school).toBe("示例大学");
    const offline = fakeMachine({
      respond: (name, args) => (name === "paper-search-school" && args[0] === "setup" && args[2]
        ? { code: 1, stdout: JSON.stringify({ error: "school_list_unavailable", detail: "ConnectionError: timed out" }), stderr: "" }
        : undefined),
    });
    await expect(installSchool(offline.host, YES, offline.context)).rejects.toMatchObject({
      step: "school", message: "取不到学校名单（ConnectionError: timed out）：稍后再运行本命令，或加 --skip-school 先跳过",
    });
    const elsewhere = fakeMachine({
      respond: (name, args) => (name === "paper-search-school" && args[0] === "setup" && args[2]
        ? { code: 1, stdout: JSON.stringify({ error: "federation_not_supported",
          found: [{ name: "Northern University", registration_authority: "http://ukfederation.org.uk" }] }), stderr: "" }
        : undefined),
    });
    await expect(installSchool(elsewhere.host, YES, elsewhere.context)).rejects.toMatchObject({
      step: "school", message: "找到了“红木兰大学”，但它所属的联盟还不支持：Northern University（http://ukfederation.org.uk）",
    });
  });

  it("reports an install that has not finished", async () => {
    const m = fakeMachine({ respond: (name) => (name === "tar" ? { code: 1, stdout: "", stderr: "bad archive" } : undefined) });
    await installSchool(m.host, YES, m.context).catch(() => undefined);
    const status = await schoolStatus(m.host, m.context);
    expect(status).toMatchObject({ installed: true, complete: false });
    expect(renderStatusText(status)).toContain("→ 安装没有完成（1/9 步）：再运行 paper-search school install 接着装");
  });

  it("updates the backend after PaperSearch moved on, and only then", async () => {
    const m = fakeMachine();
    await installSchool(m.host, YES, m.context);
    m.calls.length = 0;
    expect((await updateSchool(m.host, { force: false }, m.context)).status).toBe("up_to_date");
    expect(m.calls).toEqual([]);
    m.context.paperSearchVersion = "0.3.5";
    expect(renderStatusText(await schoolStatus(m.host, m.context)))
      .toContain("→ PaperSearch 已是 0.3.5，扩展是 0.3.4 时装的：运行 paper-search school update");
    m.calls.length = 0;
    const outcome = await updateSchool(m.host, { force: false }, m.context);
    expect(outcome.status).toBe("updated");
    expect(m.calls).toEqual([
      PIP_UPDATE,
      expect.stringMatching(/^python -c import importlib\.metadata/),
      expect.stringMatching(/^python -c import json\nfrom paper_search_school\.browser/),
    ]);
    expect(outcome.record).toMatchObject({ paperSearchVersion: "0.3.5", updatedAt: "2026-11-01T15:00:00.000Z", school: "红木兰大学" });
    // Not installed: nothing to update.
    const fresh = fakeMachine();
    await expect(updateSchool(fresh.host, { force: false }, fresh.context))
      .rejects.toMatchObject({ step: "update", message: "还没有装好：先运行 paper-search school install" });
  });

  it("uninstalls, keeping Chrome and the user's data unless asked", async () => {
    const m = fakeMachine();
    await installSchool(m.host, YES, m.context);
    mkdirSync(m.context.dataDir, { recursive: true });
    const kept = await uninstallSchool(m.host, { yes: false, removeData: false },
      { ...m.context, now: m.context.now });
    expect(kept.status).toBe("cancelled");
    expect(existsSync(m.root)).toBe(true);
    // Confirmed, then "no" to the data.
    const answers = ["y", "n"];
    m.host.confirm = async () => answers.shift() === "y";
    const outcome = await uninstallSchool(m.host, { yes: false, removeData: false }, m.context);
    expect(outcome.status).toBe("uninstalled");
    expect(existsSync(m.root)).toBe(false);
    expect(m.config).toEqual({});
    expect(existsSync(m.chrome)).toBe(true);
    expect(existsSync(m.context.dataDir)).toBe(true);
    expect(outcome.kept).toEqual([m.context.dataDir]);
    expect(m.logs).toContain("  Google Chrome 是你自己的浏览器，不受影响");
    expect((await uninstallSchool(m.host, { yes: true, removeData: false }, m.context)).status)
      .toBe("not_installed");
  });

  it("removes the data only when told to", async () => {
    const m = fakeMachine();
    await installSchool(m.host, YES, m.context);
    mkdirSync(m.context.dataDir, { recursive: true });
    const outcome = await uninstallSchool(m.host, { yes: true, removeData: true }, m.context);
    expect(outcome.removed).toEqual([m.root, expect.stringContaining("PAPER_SEARCH_SCHOOL_ENABLED"), m.context.dataDir]);
    expect([m.root, m.context.dataDir, m.chrome].map((path) => existsSync(path))).toEqual([false, false, true]);
  });

  it("removes the python3.12 that uv put into the user's bin directory for the runtime, and nothing else there", async () => {
    const m = fakeMachine();
    await installSchool(m.host, YES, m.context);
    const userBin = join(m.host.home, ".local", "bin");
    const dataBin = join(m.host.env.XDG_DATA_HOME!, "..", "bin"); // uv's choice when XDG_DATA_HOME is set
    for (const dir of [userBin, dataBin]) mkdirSync(dir, { recursive: true });
    const ours = join(dataBin, "python3.12");
    symlinkSync(join(m.root, "python", "cpython-3.12-macos-aarch64-none", "bin", "python3.12"), ours);
    // 0.6.0's runtime, gone already.
    const carsi = join(userBin, "python3.12");
    symlinkSync(join(m.root, "..", "carsi-runtime", "python", "cpython-3.12.11-macos-aarch64-none", "bin", "python3.12"), carsi);
    symlinkSync("/opt/homebrew/bin/python3.13", join(userBin, "python3.13"));
    symlinkSync(join(m.root, "python-old", "bin", "python3.11"), join(userBin, "python3.11"));
    writeFileSync(join(userBin, "python3"), "#!/bin/sh\n");
    const outcome = await uninstallSchool(m.host, { yes: true, removeData: false }, m.context);
    expect(outcome.removed).toEqual([m.root, ours, carsi, expect.stringContaining("PAPER_SEARCH_SCHOOL_ENABLED")]);
    expect(readdirSync(userBin).sort()).toEqual(["python3", "python3.11", "python3.13"]);
    expect(readdirSync(dataBin)).toEqual([]);
    expect(m.logs).toContain(`  删除以前装 Python 时 uv 放进命令目录的：${ours}、${carsi}`);
  });

  it("removes uv's python3.12.exe launcher on Windows when it starts the runtime's Python", async () => {
    const m = fakeMachine({ platform: "win32" });
    mkdirSync(m.root, { recursive: true });
    const bin = join(m.host.home, ".local", "bin");
    mkdirSync(bin, { recursive: true });
    const launcher = (python: string) => Buffer.concat([Buffer.from("MZ\0launcher\0"), Buffer.from(python), Buffer.alloc(16)]);
    const ours = join(bin, "python3.12.exe");
    writeFileSync(ours, launcher(join(m.root, "..", "carsi-runtime", "python", "cpython-3.12-windows-x86_64-none", "python.exe")
      .toUpperCase()));
    writeFileSync(join(bin, "python3.13.exe"), launcher(join(m.host.home, "AppData", "Roaming", "uv", "python", "python.exe")));
    const outcome = await uninstallSchool(m.host, { yes: true, removeData: false }, m.context);
    expect(outcome.removed).toEqual([m.root, ours]);
    expect(readdirSync(bin)).toEqual(["python3.13.exe"]);
  });

  it("moves a Camoufox install to Chrome on update, leaving the old build for the user", async () => {
    const m = fakeMachine();
    legacyInstall(m);
    const before = await schoolStatus(m.host, m.context);
    expect(before.notes).toContain("机构下载已改用 Google Chrome，不再用 Camoufox：运行 paper-search school update");
    expect(renderStatusText(before)).toContain("  浏览器：camoufox（已停用，运行 paper-search school update 改用 Google Chrome）");
    m.calls.length = 0;
    const outcome = await updateSchool(m.host, { force: false }, m.context);
    expect(outcome.status).toBe("updated");
    expect(m.calls).toEqual([
      // It was installed with the computer's uv, which is gone: the pinned one.
      "uv --version",
      "tar -xzf <root>/bin/uv-aarch64-apple-darwin.tar.gz -C <root>/bin",
      "uv --version",
      "uv python install 3.12",
      "uv venv <root>/venv --python 3.12",
      "python --version",
      PIP_UPDATE,
      expect.stringMatching(/^python -c import importlib\.metadata/),
      expect.stringMatching(/^python -c import json\nfrom paper_search_school\.browser/),
    ]);
    const note = `以前下载的 Camoufox 浏览器不再使用，可以手动删除：${m.camoufoxDir}（本机其他用 Camoufox 的程序可能也在用）`;
    expect(outcome.record).toMatchObject({ browser: "chrome", chrome: { path: m.chrome, version: "156.0.8078.81" },
      warnings: [note], school: "红木兰大学" });
    expect(outcome.record.camoufoxBrowser).toBeUndefined();
    expect(existsSync(m.camoufoxDir)).toBe(true);
    const after = renderStatusText(await schoolStatus(m.host, m.context));
    expect(after).toContain("  浏览器：Google Chrome");
    expect(after).toContain(`  注意：${note}`);
  });

  it("installs again from Python on when an old Camoufox install is installed over", async () => {
    const m = fakeMachine({ answers: [""] });
    legacyInstall(m);
    m.calls.length = 0;
    expect((await installSchool(m.host, YES, m.context)).status).toBe("installed");
    expect(m.calls.slice(0, 3)).toEqual(["uv python install 3.12", "uv venv <root>/venv --python 3.12", "python --version"]);
    expect(m.calls).toContain("paper-search-school config set browser_backend chrome");
    expect(m.calls).not.toContain("uv --version");
    const record = JSON.parse(readFileSync(join(m.root, "install.json"), "utf8"));
    expect(record).toMatchObject({ browser: "chrome", school: "红木兰大学" });
    expect(record.camoufoxBrowser).toBeUndefined();
    // The old build is named when the extension goes, never deleted.
    const outcome = await uninstallSchool(m.host, { yes: true, removeData: false }, m.context);
    expect(outcome.kept).not.toContain(m.camoufoxDir);
    expect(existsSync(m.camoufoxDir)).toBe(true);
  });

  it("names an old Camoufox build on uninstall without deleting it", async () => {
    const m = fakeMachine();
    legacyInstall(m);
    const outcome = await uninstallSchool(m.host, { yes: true, removeData: false }, m.context);
    expect(outcome.status).toBe("uninstalled");
    expect(outcome.kept).toContain(m.camoufoxDir);
    expect(existsSync(m.camoufoxDir)).toBe(true);
    expect(m.logs).toContain(`  以前下载的 Camoufox 浏览器（${m.camoufoxDir}）：不再使用，这里不删，可以手动删除`);
  });

  it("leaves another configured backend alone when uninstalling", async () => {
    const m = fakeMachine();
    await installSchool(m.host, YES, m.context);
    m.config.PAPER_SEARCH_SCHOOL_EXECUTABLE = "/repo/school/bin/paper-search-school";
    const outcome = await uninstallSchool(m.host, { yes: true, removeData: false }, m.context);
    expect(m.config).toEqual({
      PAPER_SEARCH_SCHOOL_EXECUTABLE: "/repo/school/bin/paper-search-school",
      PAPER_SEARCH_SCHOOL_ENABLED: "true",
    });
    expect(outcome.kept[0]).toBe("PaperSearch 配置（后端：/repo/school/bin/paper-search-school）");
  });
});

describe("updating the extension after a PaperSearch upgrade", () => {
  /** The download lock as a test sees it: taken, released, or held by another PaperSearch. */
  function lock(held = false) {
    const events: string[] = [];
    const take = () => {
      if (held) throw Object.assign(new Error("lock held"), { code: "EEXIST" });
      events.push("taken");
      return () => { events.push("released"); };
    };
    return { take, events };
  }

  async function upgraded(): Promise<Fake> {
    const m = fakeMachine();
    await installSchool(m.host, YES, m.context);
    m.context.paperSearchVersion = "0.3.5";
    m.calls.length = 0;
    m.logs.length = 0;
    return m;
  }

  it("updates before the first download, holding the download lock, and says so", async () => {
    const m = await upgraded();
    const l = lock();
    expect(await autoUpdateSchool(m.host, m.context, l.take)).toBe("updated");
    expect(l.events).toEqual(["taken", "released"]);
    expect(m.calls[0]).toBe(PIP_UPDATE);
    expect(m.logs[0]).toBe("桌面扩展是 PaperSearch 0.3.4 时装的，先更新到 0.3.5 再下载" +
      "（不想自动更新：paper-search config set PAPER_SEARCH_SCHOOL_AUTO_UPDATE false）。");
    expect(m.logs.at(-1)).toBe("扩展已更新，继续下载。");
    // Up to date now: nothing more, not even the lock.
    const again = lock();
    expect(await autoUpdateSchool(m.host, m.context, again.take)).toBe("not_needed");
    expect(again.events).toEqual([]);
  });

  it("updates before the settings window too, and says that is what it goes on to", async () => {
    const m = await upgraded();
    const l = lock();
    expect(await autoUpdateSchool(m.host, m.context, l.take, "打开设置窗口")).toBe("updated");
    expect(l.events).toEqual(["taken", "released"]);
    expect(m.logs[0]).toBe("桌面扩展是 PaperSearch 0.3.4 时装的，先更新到 0.3.5 再打开设置窗口" +
      "（不想自动更新：paper-search config set PAPER_SEARCH_SCHOOL_AUTO_UPDATE false）。");
    expect(m.logs.at(-1)).toBe("扩展已更新，继续打开设置窗口。");
    // A batch running elsewhere holds the backend: the window opens on it, nothing waits.
    const busy = await upgraded();
    expect(await autoUpdateSchool(busy.host, busy.context, lock(true).take, "打开设置窗口")).toBe("busy");
    expect(busy.calls).toEqual([]);
  });

  it("leaves alone an extension that is current, switched off, not installed or not the one in use", async () => {
    const current = fakeMachine();
    await installSchool(current.host, YES, current.context);
    current.calls.length = 0;
    expect(await autoUpdateSchool(current.host, current.context, lock().take)).toBe("not_needed");

    const off = await upgraded();
    off.config.PAPER_SEARCH_SCHOOL_AUTO_UPDATE = "false";
    expect(await autoUpdateSchool(off.host, off.context, lock().take)).toBe("off");

    const developer = await upgraded();
    developer.config.PAPER_SEARCH_SCHOOL_EXECUTABLE = "/repo/school/bin/paper-search-school";
    expect(await autoUpdateSchool(developer.host, developer.context, lock().take)).toBe("not_needed");

    const none = fakeMachine();
    expect(await autoUpdateSchool(none.host, none.context, lock().take)).toBe("not_needed");
    expect([current, off, developer, none].flatMap((m) => m.calls)).toEqual([]);
  });

  it("does not update under another PaperSearch's download, and goes on when an update fails", async () => {
    const busy = await upgraded();
    expect(await autoUpdateSchool(busy.host, busy.context, lock(true).take)).toBe("busy");
    expect(busy.calls).toEqual([]);
    expect(busy.logs).toEqual(["桌面扩展要更新到 PaperSearch 0.3.5，但另一个 PaperSearch 正在用它；这次不更新，下次用到时再更新。"]);

    const failing = await upgraded();
    failing.host.run = async () => ({ code: 1, stdout: "", stderr: "no network" });
    const l = lock();
    expect(await autoUpdateSchool(failing.host, failing.context, l.take)).toBe("failed");
    expect(l.events).toEqual(["taken", "released"]);
    expect(failing.logs.at(-1)).toMatch(/^桌面扩展没能自动更新：.*（日志：.*）。这次用旧版本继续；可以稍后运行 paper-search school update。$/);
  });

  it("runs the update once, before the first call that starts the backend", async () => {
    const calls: string[] = [];
    const backend: SchoolBackend = {
      probe: async () => { calls.push("probe"); return { state: "available" } as any; },
      downloadLegalDoi: async () => { calls.push("download"); return { kind: "backend_unavailable" } as any; },
      reportBatchProgress: async () => { calls.push("progress"); return true; },
      withBatchSession: async (run) => { calls.push("session"); return run(backend); },
    };
    let release: () => void = () => undefined;
    const wrapped = withAutoUpdate(backend, () => {
      calls.push("update");
      return new Promise<void>((resolve) => { release = resolve; });
    });
    const batch = wrapped.withBatchSession!(async (scoped) => {
      expect(calls).toEqual(["session"]); // a session starts nothing
      const first = scoped.reportBatchProgress!({ batchId: "b", total: 5, done: 0 } as any);
      const second = scoped.downloadLegalDoi({ identifier: "10.1/x", outputDir: "out" });
      await Promise.resolve();
      expect(calls).toEqual(["session", "update"]);
      release();
      await Promise.all([first, second]);
    });
    await batch;
    await wrapped.probe();
    expect(calls).toEqual(["session", "update", "progress", "download", "probe"]);
  });
});

/** A 0.6.0 install, named for CARSI: its runtime, record and launcher under carsi-runtime. */
function carsiInstall(m: Fake): string {
  const old = join(m.root, "..", "carsi-runtime");
  mkdirSync(join(old, "venv", "bin"), { recursive: true });
  writeFileSync(join(old, "venv", "bin", "python"), "");
  const launcher = join(old, "venv", "bin", "paper-search-carsi");
  writeFileSync(launcher, "");
  const at = "2026-10-01T00:00:00Z";
  writeFileSync(join(old, "install.json"), JSON.stringify({
    schema: 1, paperSearchVersion: "0.6.0", browser: "chrome", startedAt: at, finishedAt: at,
    steps: Object.fromEntries(["preflight", "uv", "python", "backend", "browser", "config", "school", "notifications", "check"]
      .map((step) => [step, at])),
    school: "红木兰大学", notifications: true,
  }));
  m.config.PAPER_SEARCH_SCHOOL_EXECUTABLE = launcher; // the config's old keys read as the new ones
  m.config.PAPER_SEARCH_SCHOOL_ENABLED = "true";
  return old;
}

describe("an install from before the rename (0.6.0, carsi-runtime)", () => {
  it("is installed anew by update, keeps the school and the notification choice, and the old runtime goes", async () => {
    const m = fakeMachine({ answers: [] });
    const old = carsiInstall(m);
    expect((await schoolStatus(m.host, m.context)).notes.join("\n")).toContain("paper-search school update");
    const outcome = await updateSchool(m.host, { force: false }, m.context);
    expect(outcome.status).toBe("updated");
    expect(m.config.PAPER_SEARCH_SCHOOL_EXECUTABLE).toBe(join(m.root, "venv", "bin", "paper-search-school"));
    expect(existsSync(old)).toBe(false);
    const record = JSON.parse(readFileSync(join(m.root, "install.json"), "utf8"));
    expect(record).toMatchObject({ school: "红木兰大学", notifications: true, paperSearchVersion: "0.3.4" });
    expect(record.finishedAt).toBeTruthy();
    // Neither the school nor the notifications are asked again.
    expect(m.calls.filter((call) => /setup --institution|progress_notify|setup --school/.test(call))).toEqual([]);
    expect(m.logs.join("\n")).toContain("原来叫 CARSI");
  });

  it("is brought over by the update before the first download", async () => {
    const m = fakeMachine({ answers: [] });
    carsiInstall(m);
    expect(await autoUpdateSchool(m.host, m.context, () => () => undefined)).toBe("updated");
    expect(m.config.PAPER_SEARCH_SCHOOL_EXECUTABLE).toBe(join(m.root, "venv", "bin", "paper-search-school"));
  });

  it("keeps the old runtime while PaperSearch is set to its backend", async () => {
    const m = fakeMachine({ answers: ["n"] });
    const old = carsiInstall(m);
    // Installing by hand asks before replacing the configured backend; the user keeps the old one.
    const outcome = await installSchool(m.host, { ...YES, yes: false, confirmed: true }, m.context);
    expect(outcome.status).toBe("installed");
    expect(existsSync(old)).toBe(true);
  });
});

// The official sources or the mirrors in China, the faster for this computer (user, 2026-12-01).
describe("where the extension downloads from", () => {
  const WHEEL = UV_WHEELS["darwin-arm64"];
  const TUNA_WHEEL = `https://pypi.tuna.tsinghua.edu.cn/packages/${WHEEL.path}`;
  const ALIYUN_WHEEL = `https://mirrors.aliyun.com/pypi/packages/${WHEEL.path}`;
  const PYTHON_URL = "https://releases.astral.sh/github/python-build-standalone/releases/download/20261026/" +
    "cpython-3.12.16%2B20261026-aarch64-apple-darwin-install_only_stripped.tar.gz";
  const listing = (name: string, args: string[]): CommandResult | undefined => (name === "uv" && args[0] === "python" && args[1] === "list"
    ? { code: 0, stdout: JSON.stringify([{ implementation: "cpython", variant: "default", url: PYTHON_URL }]), stderr: "" } : undefined);
  const mirrorFast = (url: string) => (url.startsWith("https://pypi.tuna") || url.startsWith(PYTHON_MIRROR.url) ? 5_000_000
    : url.startsWith("https://mirrors.aliyun") ? 1_000_000 : 20_000);
  const officialFast = (url: string) => (url.startsWith("https://pypi.tuna") || url.startsWith("https://mirrors.aliyun")
    || url.startsWith(PYTHON_MIRROR.url) ? 20_000 : 8_000_000);

  /** Downloads that write what is published (uv's wheel a zip with the program in it), commands seen with their environment. */
  function sourcing(m: Fake, speeds: (url: string) => number | undefined, options: {
    fail?: (url: string) => boolean; refuse?: (call: string, env: Record<string, string>) => boolean;
  } = {}) {
    const downloads: string[] = [];
    const probed: string[] = [];
    const envs: Array<{ call: string; env: Record<string, string> }> = [];
    const files = new Map<string, string>();
    m.host.probe = async (url) => { probed.push(url); return speeds(url); };
    m.host.download = async (url, file) => {
      downloads.push(url);
      if (options.fail?.(url)) throw new Error("connection reset");
      writeFileSync(file, url.endsWith(".whl") ? zipOf([{ name: "uv-0.13.6.data/scripts/uv", data: "uv program" }]) : "archive");
      files.set(file, url);
    };
    m.host.sha256 = async (file) => (files.get(file)?.endsWith(".whl") ? WHEEL.sha256 : ARCHIVE.sha256);
    const run = m.host.run;
    m.host.run = async (command, args, runOptions) => {
      const call = `${command.split(/[\\/]/).pop()} ${args.slice(0, 2).join(" ")}`;
      const env = runOptions?.env ?? {};
      envs.push({ call, env });
      if (options.refuse?.(call, env)) return { code: 1, stdout: "", stderr: "HTTP 503 Service Unavailable" };
      return run(command, args, runOptions);
    };
    const envOf = (call: string) => envs.filter((e) => e.call === call).map((e) => e.env);
    return { downloads, probed, envs, files, envOf };
  }

  it("takes uv, Python and the dependencies from a mirror that is faster", async () => {
    const m = fakeMachine({ respond: listing });
    const s = sourcing(m, mirrorFast);
    const outcome = await installSchool(m.host, YES, m.context);
    expect(s.downloads).toEqual([TUNA_WHEEL]);
    // The same uv as GitHub's, out of PyPI's wheel; the wheel is not kept.
    expect(outcome.record?.uv).toBe(join(m.root, "bin", "uv-0.13.6", "uv"));
    expect(readFileSync(outcome.record!.uv!, "utf8")).toBe("uv program");
    expect(existsSync(join(m.root, "bin", WHEEL.file))).toBe(false);
    expect(s.envOf("uv python install")[0].UV_PYTHON_INSTALL_MIRROR).toBe(PYTHON_MIRROR.url);
    expect(s.envOf("uv pip install")[0].UV_INDEX_URL).toBe("https://pypi.tuna.tsinghua.edu.cn/simple");
    expect(outcome.record?.sources).toEqual({ uv: "清华大学 PyPI 镜像", python: "npmmirror", packages: "清华大学 PyPI 镜像" });
    expect(m.logs).toEqual(expect.arrayContaining(["下载 uv 0.13.6（清华大学 PyPI 镜像）", "  下载源：npmmirror（Python 3.12）",
      "  下载源：清华大学 PyPI 镜像（依赖）"]));
    // Each source is tested once for the whole install: uv's wheel on PyPI and each mirror, GitHub's archive, Python on both.
    expect(new Set(s.probed).size).toBe(s.probed.length);
    expect(s.probed).toEqual(expect.arrayContaining([uvArchiveUrl(ARCHIVE.file), `https://files.pythonhosted.org/packages/${WHEEL.path}`,
      TUNA_WHEEL, ALIYUN_WHEEL, PYTHON_URL, `${PYTHON_MIRROR.url}/20261026/cpython-3.12.16%2B20261026-aarch64-apple-darwin-install_only_stripped.tar.gz`]));
  });

  it("keeps to the official sources when they are faster, and when told to", async () => {
    const m = fakeMachine({ respond: listing });
    const s = sourcing(m, officialFast);
    const outcome = await installSchool(m.host, YES, m.context);
    expect(s.downloads).toEqual([uvArchiveUrl(ARCHIVE.file)]);
    expect(outcome.record?.sources).toEqual({ uv: "GitHub", python: "官方源", packages: "PyPI" });
    for (const { env } of s.envs) expect([env.UV_INDEX_URL, env.UV_PYTHON_INSTALL_MIRROR]).toEqual([undefined, undefined]);
    expect(m.logs.filter((line) => line.includes("下载源"))).toEqual([]);
    const told = fakeMachine({ respond: listing });
    told.host.env.PAPER_SEARCH_MIRROR = "official";
    const t = sourcing(told, mirrorFast);
    expect((await installSchool(told.host, YES, told.context)).record?.sources).toEqual({ uv: "GitHub", python: "官方源", packages: "PyPI" });
    expect(t.probed).toEqual([]);
    expect(told.calls.some((call) => call.startsWith("uv python list"))).toBe(false);
  });

  it("goes back to the official source when a mirror fails", async () => {
    const m = fakeMachine();
    m.host.env.PAPER_SEARCH_MIRROR = "china";
    const s = sourcing(m, mirrorFast, {
      fail: (url) => url === TUNA_WHEEL,
      refuse: (call, env) => (call === "uv python install" && Boolean(env.UV_PYTHON_INSTALL_MIRROR))
        || (call === "uv pip install" && Boolean(env.UV_INDEX_URL)),
    });
    const outcome = await installSchool(m.host, YES, m.context);
    expect(s.probed).toEqual([]); // china: the mirrors first, no test
    expect(s.downloads).toEqual([TUNA_WHEEL, ALIYUN_WHEEL]);
    expect(s.envOf("uv pip install").map((env) => env.UV_INDEX_URL)).toEqual([
      "https://pypi.tuna.tsinghua.edu.cn/simple", "https://mirrors.aliyun.com/pypi/simple", undefined]);
    expect(outcome.record?.sources).toEqual({ uv: "阿里云 PyPI 镜像", python: "官方源", packages: "PyPI" });
    expect(m.logs).toEqual(expect.arrayContaining([
      "  uv 下载出错（清华大学 PyPI 镜像：connection reset），改用：阿里云 PyPI 镜像",
      "  Python 3.12 下载出错（npmmirror），改用：官方源",
      "  依赖下载出错（清华大学 PyPI 镜像），改用：阿里云 PyPI 镜像",
      "  依赖下载出错（阿里云 PyPI 镜像），改用：PyPI",
    ]));
    // All of them failing: the last one's reason.
    const none = fakeMachine();
    sourcing(none, mirrorFast, { refuse: (call) => call === "uv pip install" });
    await expect(installSchool(none.host, YES, none.context)).rejects.toMatchObject({ step: "backend",
      message: "安装后端和依赖失败：HTTP 503 Service Unavailable" });
  });

  it("checks every uv against its SHA-256, wherever it came from", async () => {
    const m = fakeMachine({ respond: listing });
    const s = sourcing(m, mirrorFast);
    m.host.sha256 = async (file) => (s.files.get(file) === TUNA_WHEEL ? "0".repeat(64) : WHEEL.sha256);
    const outcome = await installSchool(m.host, YES, m.context);
    expect(s.downloads).toEqual([TUNA_WHEEL, ALIYUN_WHEEL]);
    expect(outcome.record?.sources?.uv).toBe("阿里云 PyPI 镜像");
    expect(m.logs.some((line) => line.startsWith("  uv 下载出错（清华大学 PyPI 镜像：uv 安装包校验不符"))).toBe(true);
  });

  it("keeps what the user set for uv and for pip", async () => {
    const m = fakeMachine({ respond: listing });
    Object.assign(m.host.env, { UV_INDEX_URL: "https://corp.example/simple", UV_PYTHON_INSTALL_MIRROR: "https://py.corp.example" });
    const s = sourcing(m, mirrorFast);
    const outcome = await installSchool(m.host, YES, m.context);
    // uv reads its own settings: nothing is set over them.
    expect(s.envOf("uv pip install")[0].UV_INDEX_URL).toBeUndefined();
    expect(s.envOf("uv python install")[0].UV_PYTHON_INSTALL_MIRROR).toBeUndefined();
    expect(outcome.record?.sources).toMatchObject({ python: "你在 uv 里设置的下载源", packages: "你在 uv 里设置的源" });
    const pip = fakeMachine({ respond: listing });
    mkdirSync(join(pip.host.home, ".config", "pip"), { recursive: true });
    writeFileSync(join(pip.host.home, ".config", "pip", "pip.conf"), "[global]\nindex-url = https://pip.corp.example/simple\n");
    const p = sourcing(pip, mirrorFast);
    const done = await installSchool(pip.host, YES, pip.context);
    // pip's index, which uv does not read, given to uv.
    expect(p.envOf("uv pip install")[0].UV_INDEX_URL).toBe("https://pip.corp.example/simple");
    expect(done.record?.sources?.packages).toBe("你在 pip 里设置的源（https://pip.corp.example/simple）");
  });

  it("updates the extension from the same sources", async () => {
    const m = fakeMachine({ respond: listing });
    await installSchool(m.host, YES, m.context);
    m.context.paperSearchVersion = "0.3.5";
    const s = sourcing(m, mirrorFast);
    const outcome = await updateSchool(m.host, { force: false }, m.context);
    expect(s.envOf("uv pip install")[0].UV_INDEX_URL).toBe("https://pypi.tuna.tsinghua.edu.cn/simple");
    expect(outcome.record.sources?.packages).toBe("清华大学 PyPI 镜像");
  });
});

describe("the real machine's commands", () => {
  it("run with UTF-8 pipes, so the backend's replies arrive intact", async () => {
    const host = createNodeHost(async () => "");
    const result = await host.run(process.execPath, ["-e", "process.stdout.write(process.env.PYTHONIOENCODING || '')"]);
    expect(result).toEqual({ code: 0, stdout: "utf-8", stderr: "" });
  });
});

describe("where the desktop extension looks for its browser", () => {
  it("looks in both Program Files folders when the environment names only one (an MCP client's, 2026-12-07)", () => {
    const x86 = "D:\\Program Files (x86)";
    expect(chromeCandidates("win32", "/u", { PROGRAMFILES: "P", SYSTEMDRIVE: "D:" })).toEqual([
      join("P", "Google", "Chrome", "Application", "chrome.exe"), join(x86, "Google", "Chrome", "Application", "chrome.exe"),
      join("P", "Microsoft", "Edge", "Application", "msedge.exe"), join(x86, "Microsoft", "Edge", "Application", "msedge.exe")]);
  });

  it("looks for Google Chrome first, then Microsoft Edge (user, 2026-12-05)", () => {
    expect(chromeCandidates("win32", "/u", { PROGRAMFILES: "P", "PROGRAMFILES(X86)": "Q" })).toEqual([
      join("P", "Google", "Chrome", "Application", "chrome.exe"), join("Q", "Google", "Chrome", "Application", "chrome.exe"),
      join("P", "Microsoft", "Edge", "Application", "msedge.exe"), join("Q", "Microsoft", "Edge", "Application", "msedge.exe")]);
    expect(chromeCandidates("darwin", "/u", {})).toEqual([
      join("/Applications", "Google Chrome.app", "Contents", "MacOS", "Google Chrome"),
      join("/u", "Applications", "Google Chrome.app", "Contents", "MacOS", "Google Chrome"),
      join("/Applications", "Microsoft Edge.app", "Contents", "MacOS", "Microsoft Edge"),
      join("/u", "Applications", "Microsoft Edge.app", "Contents", "MacOS", "Microsoft Edge")]);
  });
});
