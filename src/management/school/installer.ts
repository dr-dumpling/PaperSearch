import {
  appendFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  rmSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve, sep, win32 } from "node:path";
import { pathToFileURL } from "node:url";
import {
  camoufoxBuildDir,
  CHROME_DOWNLOAD_URL,
  chromeCandidates,
  egoAppCandidates,
  hasScreen,
  NO_SCREEN,
  PYTHON_VERSION,
  runtimePaths,
  runtimeRoot,
  UV_ARCHIVES,
  uvArchiveUrl,
  UV_VERSION,
  UV_WHEELS,
  type RuntimePaths,
} from "./runtime.js";
import { closeLegacyProgressWindow, legacyRuntimeRoot } from "./legacy.js";
import {
  mirrorMode,
  orderSources,
  PYPI_INDEXES,
  PYTHON_MIRROR,
  userPythonIndex,
  userPythonMirror,
  type Candidate,
  type MirrorMode,
  type Probe,
  type PypiIndex,
} from "../mirrors.js";
import { extractZipEntry } from "./zip.js";
import { packSchoolWheel, vendoredWheels } from "./wheel.js";

/**
 * `paper-search school install / status` (ADR 0013). Every step is recorded in
 * install.json as it completes; running install again continues from the
 * step that failed. Everything outside the process goes through the host, so
 * tests run the steps without network, downloads or windows.
 */
export type InstallBrowser = "chrome" | "ego";

export const INSTALL_STEPS = ["preflight", "uv", "python", "backend", "browser", "config", "school", "notifications", "check"] as const;
export type InstallStep = (typeof INSTALL_STEPS)[number];

export interface InstallOptions {
  browser: InstallBrowser;
  /** This run installs the extension for the first time (no finished install before it): the only one that turns it on. */
  firstInstall?: boolean;
  /** Do not ask before installing or before replacing another configured backend, nor about system notifications
   * (the current setting is kept). */
  yes: boolean;
  /** The start was confirmed already (setup's question, or --install-school): only
   * the start is not asked again; replacing another configured backend still is. */
  confirmed?: boolean;
  /** Start again from the first step. */
  force: boolean;
  skipSchool: boolean;
}

export interface CommandResult {
  code: number;
  stdout: string;
  stderr: string;
}

export interface InstallerHost {
  platform: NodeJS.Platform;
  arch: string;
  home: string;
  env: Record<string, string | undefined>;
  run(command: string, args: string[], options?: { env?: Record<string, string>; echo?: boolean }): Promise<CommandResult>;
  download(url: string, file: string): Promise<void>;
  /** How fast a download source answers (mirrors.ts); without it the official sources come first. */
  probe?: Probe;
  sha256(file: string): Promise<string>;
  /** Free bytes on the volume holding ``path`` (or its nearest existing parent). */
  freeBytes(path: string): number;
  confirm(question: string): Promise<boolean>;
  ask(question: string): Promise<string>;
  log(line: string): void;
}

/** What install needs from PaperSearch itself. */
export interface InstallContext {
  /** The npm package's root: holds school/ with the backend's source. */
  packageRoot: string;
  paperSearchVersion: string;
  /** The backend's data directory (school, logins), as PaperSearch passes it. */
  dataDir: string;
  /** PaperSearch's own config file and the keys in it that are not PaperSearch's (status names them). */
  configFile?: string;
  foreignConfigKeys?(): string[];
  getConfig(key: "PAPER_SEARCH_SCHOOL_ENABLED" | "PAPER_SEARCH_SCHOOL_EXECUTABLE" | "PAPER_SEARCH_SCHOOL_AUTO_UPDATE"): string;
  setConfig(key: "PAPER_SEARCH_SCHOOL_ENABLED" | "PAPER_SEARCH_SCHOOL_EXECUTABLE", value: string): void;
  unsetConfig(key: "PAPER_SEARCH_SCHOOL_ENABLED" | "PAPER_SEARCH_SCHOOL_EXECUTABLE"): void;
  /** The MCP handshake with the backend at ``executable``: its readiness state. */
  readiness(executable: string): Promise<{ state: string; message?: string }>;
  now(): Date;
}

export interface InstallRecord {
  schema: 1;
  paperSearchVersion: string;
  /** "camoufox" in installs from before Chrome (ADR 0016); install and update move them to "chrome". */
  browser: InstallBrowser | "camoufox";
  startedAt: string;
  finishedAt?: string;
  steps: Partial<Record<InstallStep, string>>;
  uv?: string;
  python?: string;
  backend?: string;
  /** Where uv, Python and the backend's dependencies were downloaded from (an official source or a mirror). */
  sources?: { uv?: string; python?: string; packages?: string };
  executable?: string;
  /** The user's Google Chrome (or Microsoft Edge, when there is no Chrome) as the browser step found it. */
  chrome?: { path: string; version: string };
  /** Installs from before Chrome: the Camoufox build they downloaded (left for the user to delete). */
  camoufoxBrowser?: string;
  ego?: string;
  school?: string;
  notifications?: boolean;
  /** Set by update: when the extension was last brought to this PaperSearch version. */
  updatedAt?: string;
  warnings?: string[];
}

export class InstallError extends Error {
  constructor(readonly step: InstallStep | "update", message: string, readonly logFile: string) {
    super(message);
    this.name = "InstallError";
  }
}

const GB = 1024 ** 3;

export function readInstallRecord(paths: RuntimePaths): InstallRecord | undefined {
  try {
    return JSON.parse(readFileSync(paths.installFile, "utf8")) as InstallRecord;
  } catch {
    return undefined;
  }
}

/**
 * ``browser`` left out (``school install`` without --browser, setup's question): the one the extension was installed
 * with, chrome for a first install (settings audit, 2026-12-11: an ego user's reinstall was put back on chrome).
 */
export type InstallRequest = Omit<InstallOptions, "browser" | "firstInstall"> & { browser?: InstallBrowser };

export async function installSchool(
  host: InstallerHost,
  request: InstallRequest,
  context: InstallContext,
): Promise<{ status: "installed" | "already_installed" | "cancelled"; record?: InstallRecord; paths: RuntimePaths }> {
  const paths = runtimePaths(runtimeRoot(host.env, host.home), host.platform);
  if (adoptLegacyInstall(host, paths, context)) host.log(RENAMED);
  let record = readInstallRecord(paths);
  const options: InstallOptions = { ...request, browser: request.browser ?? (record?.browser === "ego" ? "ego" : "chrome"),
    firstInstall: !record?.finishedAt };
  if (record?.browser === "camoufox" && !options.force) {
    // Installed with Camoufox: its environment has no Patchright. Everything
    // from Python on is done again (ADR 0016).
    record.browser = options.browser;
    for (const step of ["python", "backend", "browser", "config", "check"] as const) delete record.steps[step];
    delete record.finishedAt;
  }
  if (record?.finishedAt && record.browser === options.browser && !options.force) {
    host.log(`桌面扩展已安装（${record.finishedAt}）。查看：paper-search school status；重装：加 --force。`);
    return { status: "already_installed", record, paths };
  }
  if (!record || options.force) {
    record = { schema: 1, paperSearchVersion: context.paperSearchVersion, browser: options.browser,
      startedAt: context.now().toISOString(), steps: {} };
  } else if (record.browser !== options.browser) {
    // Another browser: the environment stays, the browser and what follows are redone.
    record.browser = options.browser;
    for (const step of ["browser", "config", "check"] as const) delete record.steps[step];
    delete record.finishedAt;
  }
  describePlan(host, paths, options);
  if (!options.yes && !options.confirmed && !(await host.confirm("开始安装？[y/N] "))) {
    host.log("已取消，没有写入任何文件。");
    return { status: "cancelled", paths };
  }
  mkdirSync(paths.root, { recursive: true });
  host = withLog(host, paths);
  const net = sourcesFor(host);
  const steps: Record<InstallStep, () => Promise<void>> = {
    preflight: () => preflight(host, paths, options, context),
    uv: async () => { record!.uv = await prepareUv(host, paths, net, record!); },
    python: () => preparePython(host, paths, record!, net),
    backend: () => installBackend(host, paths, options, context, record!, net),
    browser: () => installBrowser(host, paths, options, context, record!),
    config: () => writeConfig(host, paths, options, context, record!),
    school: () => askSchool(host, paths, options, context, record!),
    notifications: () => askNotifications(host, paths, options, context, record!),
    check: () => selfCheck(paths, context),
  };
  for (const step of INSTALL_STEPS) {
    if (record.steps[step]) continue;
    host.log(`== ${step === "browser" && options.browser === "ego" ? "检测 ego lite" : STEP_LABELS[step]}`);
    appendLog(paths, `== ${step} ${context.now().toISOString()}`);
    try {
      await steps[step]();
    } catch (error) {
      writeRecord(paths, record);
      const message = error instanceof InstallError ? error.message : describe(error);
      appendLog(paths, `!! ${step}: ${message}`);
      throw new InstallError(step, message, paths.logFile);
    }
    record.steps[step] = context.now().toISOString();
    writeRecord(paths, record);
  }
  clearUvCache(paths, record);
  removeLegacyRuntime(host, context, record);
  record.paperSearchVersion = context.paperSearchVersion;
  record.finishedAt = context.now().toISOString();
  writeRecord(paths, record);
  return { status: "installed", record, paths };
}

const RENAMED = "桌面扩展改了名字（原来叫 CARSI）：运行环境在新目录重装，学校设置、登录状态和系统通知偏好都保留。";

function legacyRuntime(host: InstallerHost): RuntimePaths {
  return runtimePaths(legacyRuntimeRoot(host.env, host.home), host.platform);
}

/**
 * 0.6.0's install (runtime ``carsi-runtime``) when there is none here yet: the
 * record for the new runtime, its school and notification answers kept so they
 * are not asked again; everything else is installed anew (its Python environment
 * cannot be moved). True when it was adopted.
 */
function adoptLegacyInstall(host: InstallerHost, paths: RuntimePaths, context: InstallContext): boolean {
  if (readInstallRecord(paths)) return false;
  const legacy = readInstallRecord(legacyRuntime(host));
  if (!legacy?.finishedAt) return false;
  const now = context.now().toISOString();
  writeRecord(paths, {
    schema: 1,
    paperSearchVersion: context.paperSearchVersion,
    browser: legacy.browser === "camoufox" ? "chrome" : legacy.browser,
    startedAt: now,
    steps: { school: legacy.steps.school ?? now, notifications: legacy.steps.notifications ?? now },
    ...(legacy.school ? { school: legacy.school } : {}),
    ...(legacy.notifications !== undefined ? { notifications: legacy.notifications } : {}),
    ...(legacy.warnings?.length ? { warnings: legacy.warnings } : {}),
  });
  return true;
}

/** Whether 0.6.0's install is all there is: ``school update`` installs it anew. */
export function legacyInstallOnly(host: InstallerHost): boolean {
  const paths = runtimePaths(runtimeRoot(host.env, host.home), host.platform);
  const legacy = legacyRuntime(host);
  return !readInstallRecord(paths) && Boolean(readInstallRecord(legacy)?.finishedAt) && existsSync(legacy.venvPython);
}

/**
 * 0.6.0's runtime, once this one is installed: removed unless PaperSearch is still
 * set to its backend (the user kept another backend). Its progress window runs
 * from it and is closed first; what cannot be removed is named for the user.
 */
function removeLegacyRuntime(host: InstallerHost, context: InstallContext, record: InstallRecord): void {
  const root = legacyRuntimeRoot(host.env, host.home);
  if (!existsSync(root)) return;
  const configured = context.getConfig("PAPER_SEARCH_SCHOOL_EXECUTABLE");
  if (configured && configured.startsWith(root)) return;
  closeLegacyProgressWindow(context.dataDir, host.platform);
  try {
    rmSync(root, { recursive: true, force: true });
    host.log(`  已删除旧的运行环境：${root}`);
  } catch (error) {
    warn(record, `旧的运行环境没能删除，可以手动删除：${root}（${describe(error)}）`);
  }
}

/** The same machine, with every command and its output in install.log. */
function withLog(host: InstallerHost, paths: RuntimePaths): InstallerHost {
  return {
    ...host,
    run: async (command, args, runOptions) => {
      appendLog(paths, `$ ${command} ${args.join(" ")}`);
      const result = await host.run(command, args, runOptions);
      appendLog(paths, `${result.stdout}${result.stderr}`.trimEnd() + `\n(exit ${result.code})`);
      return result;
    },
  };
}

const STEP_LABELS: Record<InstallStep, string> = {
  preflight: "检查系统和磁盘空间",
  uv: "准备 uv",
  python: `准备 Python ${PYTHON_VERSION} 和虚拟环境`,
  backend: "安装机构下载后端和依赖",
  browser: "检查 Google Chrome 或 Microsoft Edge",
  config: "写入配置",
  school: "学校",
  notifications: "系统通知偏好",
  check: "自检",
};

function describePlan(host: InstallerHost, paths: RuntimePaths, options: InstallOptions): void {
  host.log("将要安装 PaperSearch 桌面扩展：");
  host.log(`  安装目录：${paths.root}（uv、Python ${PYTHON_VERSION}、虚拟环境、安装记录）`);
  host.log(options.browser === "chrome"
    ? "  浏览器：使用你电脑上的 Google Chrome，没有时用 Microsoft Edge（下载时用单独的浏览器资料，不动你日常用的浏览器），不另下载浏览器"
    : "  浏览器：使用你的 ego lite，不另下载浏览器");
  host.log("  学校配置和登录会话：保留在原数据目录，不受安装影响");
  host.log("  需要下载约 100 MB；会把 PaperSearch 配置改为启用这个后端");
}

const CHROME_MISSING = `没有找到 Google Chrome 或 Microsoft Edge：请先从 ${CHROME_DOWNLOAD_URL} 安装 Chrome，再运行 paper-search school install`;
const CHROME_GONE = `没有找到 Google Chrome 或 Microsoft Edge：机构下载要用其中一个，请从 ${CHROME_DOWNLOAD_URL} 安装 Chrome`;

/** Chrome (or Edge) at its usual place, or at ``chrome_executable`` in the backend's config. */
function chromeFound(host: InstallerHost, context: InstallContext): boolean {
  if (host.platform === "linux") return true; // the backend searches PATH; the browser step checks
  let configured = "";
  try {
    configured = String(JSON.parse(readFileSync(join(context.dataDir, "config.json"), "utf8")).chrome_executable ?? "");
  } catch {
    // no backend config yet
  }
  return [configured.trim(), ...chromeCandidates(host.platform, host.home, host.env)].some((path) => path && existsSync(path));
}

async function preflight(
  host: InstallerHost, paths: RuntimePaths, options: InstallOptions, context: InstallContext,
): Promise<void> {
  if (!UV_ARCHIVES[`${host.platform}-${host.arch}`]) {
    throw new Error(`此系统暂不支持（${host.platform}-${host.arch}）`);
  }
  if (!hasScreen(host.platform, host.env)) throw new Error(NO_SCREEN);
  if (options.browser === "ego") {
    if (host.platform !== "darwin") throw new Error("ego lite 目前只支持 macOS；请用 --browser chrome");
    if (!egoAppCandidates(host.home).some((app) => existsSync(app))) {
      throw new Error("没有找到 ego lite（~/Applications 或 /Applications 下的 “ego lite.app”）");
    }
  } else if (!chromeFound(host, context)) {
    throw new Error(CHROME_MISSING);
  }
  const need = 1 * GB;
  const free = host.freeBytes(paths.root);
  if (free < need) {
    throw new Error(`磁盘剩余 ${(free / GB).toFixed(1)} GB，至少需要 ${need / GB} GB`);
  }
}

/** `uv pip install --exact`, which an update uses, works from uv 0.4.22 on (added in 0.4.21, fixed in 0.4.22). */
const UV_EXACT_FROM = [0, 4, 22];

function uvDoesExact(versionLine: string): boolean {
  const version = /(\d+)\.(\d+)\.(\d+)/.exec(versionLine)?.slice(1).map(Number);
  if (!version) return false;
  const differs = version.findIndex((part, i) => part !== UV_EXACT_FROM[i]);
  return differs === -1 || version[differs] > UV_EXACT_FROM[differs];
}

/**
 * Where this run downloads from (mirrors.ts): the mode, and each source's speed tested once, so uv's download, Python
 * and the dependencies share one test of PyPI and its mirrors (uv's wheel on each).
 */
interface Sources { mode: MirrorMode; probe?: Probe; pypi(): Promise<PypiIndex[]> }

function sourcesFor(host: InstallerHost): Sources {
  const mode = mirrorMode(host.env);
  const tested = new Map<string, Promise<number | undefined>>();
  const probe: Probe | undefined = host.probe && ((url) => {
    if (!tested.has(url)) tested.set(url, host.probe!(url));
    return tested.get(url)!;
  });
  const wheel = UV_WHEELS[`${host.platform}-${host.arch}`];
  let pypi: Promise<PypiIndex[]> | undefined;
  return {
    mode, probe,
    pypi: () => (pypi ??= orderSources(PYPI_INDEXES.map((index) => ({ name: index.name, official: index.official,
      probeUrl: wheel ? `${index.files}/${wheel.path}` : index.simple, value: index })), mode, probe)
      .then((order) => order.map((candidate) => candidate.value))),
  };
}

interface UvDownload { kind: "archive" | "wheel"; url: string; file: string; sha256: string }

/**
 * The computer's own uv when it is new enough, else the pinned one: uv's release on GitHub, or the same uv as PyPI's
 * wheel from PyPI or a mirror, the fastest first. Each is checked against its SHA-256; one that fails gives way to the next.
 */
async function prepareUv(host: InstallerHost, paths: RuntimePaths, net: Sources, record?: InstallRecord): Promise<string> {
  const onPath = await host.run("uv", ["--version"]).catch(() => undefined);
  if (onPath?.code === 0 && uvDoesExact(onPath.stdout)) return "uv";
  const key = `${host.platform}-${host.arch}`;
  const archive = UV_ARCHIVES[key], wheel = UV_WHEELS[key];
  const candidates: Candidate<UvDownload>[] = [{ name: "GitHub", official: true, probeUrl: uvArchiveUrl(archive.file),
    value: { kind: "archive", url: uvArchiveUrl(archive.file), file: archive.file, sha256: archive.sha256 } }];
  if (wheel) {
    for (const index of PYPI_INDEXES) {
      const url = `${index.files}/${wheel.path}`;
      candidates.push({ name: index.name, official: index.official, probeUrl: url,
        value: { kind: "wheel", url, file: wheel.file, sha256: wheel.sha256 } });
    }
  }
  const order = await orderSources(candidates, net.mode, net.probe);
  mkdirSync(paths.bin, { recursive: true });
  const failures: string[] = [];
  for (const [i, source] of order.entries()) {
    const file = join(paths.bin, source.value.file);
    try {
      host.log(`下载 uv ${UV_VERSION}（${source.name}）`);
      await host.download(source.value.url, file);
      const actual = await host.sha256(file);
      if (actual !== source.value.sha256) {
        throw new Error(`uv 安装包校验不符（期望 ${source.value.sha256}，实际 ${actual}），已删除`);
      }
      const uv = source.value.kind === "archive" ? await unpackUvArchive(host, paths, file) : unpackUvWheel(host, paths, file);
      await check(host.run(uv, ["--version"]), "uv 无法运行");
      if (record) record.sources = { ...record.sources, uv: source.name };
      return uv;
    } catch (error) {
      rmSync(file, { force: true });
      failures.push(`${source.name}：${describe(error)}`);
      const next = order[i + 1];
      if (next) host.log(`  uv 下载出错（${source.name}：${describe(error)}），改用：${next.name}`);
    }
  }
  throw new Error(failures.length === 1 ? failures[0].slice(failures[0].indexOf("：") + 1) : `下载 uv 没有成功：${failures.join("；")}`);
}

async function unpackUvArchive(host: InstallerHost, paths: RuntimePaths, file: string): Promise<string> {
  const extract = await host.run("tar", [file.endsWith(".zip") ? "-xf" : "-xzf", file, "-C", paths.bin]);
  if (extract.code !== 0) throw new Error(`解压 uv 失败：${extract.stderr.trim()}`);
  rmSync(file, { force: true });
  const uv = findFile(paths.bin, host.platform === "win32" ? "uv.exe" : "uv");
  if (!uv) throw new Error("解压后没有找到 uv");
  return uv;
}

/** The uv program out of PyPI's wheel (uv-<version>.data/scripts/), into bin/uv-<version>/. */
function unpackUvWheel(host: InstallerHost, paths: RuntimePaths, file: string): string {
  const name = host.platform === "win32" ? "uv.exe" : "uv";
  const dir = join(paths.bin, `uv-${UV_VERSION}`);
  mkdirSync(dir, { recursive: true });
  extractZipEntry(file, `uv-${UV_VERSION}.data/scripts/${name}`, join(dir, name));
  rmSync(file, { force: true });
  return join(dir, name);
}

function uvEnv(paths: RuntimePaths): Record<string, string> {
  // Python and uv's download cache go into the runtime, not uv's global directories,
  // so uninstalling leaves nothing behind; only uv's own Pythons. From uv 0.8 on,
  // `uv python install` also puts python3.12 into the user's bin directory and, on
  // Windows, registers the Python in the registry: both off (an older uv ignores these).
  return { UV_PYTHON_INSTALL_DIR: paths.python, UV_CACHE_DIR: paths.uvCache, UV_PYTHON_PREFERENCE: "only-managed",
    UV_PYTHON_INSTALL_BIN: "0", UV_PYTHON_INSTALL_REGISTRY: "0" };
}

/**
 * What uv 0.8 and later put into the user's bin directory before uvEnv turned it off: a `python3.12` that starts the
 * runtime's Python, a symbolic link or, on Windows, a small launcher (python3.12.exe) with the path inside. Only
 * those starting a Python under ``pythonDirs``; anything else there is the user's.
 */
function uvPythonLinks(host: InstallerHost, pythonDirs: string[]): string[] {
  const { env } = host;
  // uv's bin directory is the first set of these when it ran: each is looked in.
  const binDirs = new Set([env.UV_PYTHON_BIN_DIR, env.XDG_BIN_HOME,
    env.XDG_DATA_HOME ? join(env.XDG_DATA_HOME, "..", "bin") : "", join(host.home, ".local", "bin")]
    .filter(Boolean).map((dir) => resolve(dir!)));
  const fold = (path: string) => (host.platform === "win32" ? path.toLowerCase() : path);
  const prefixes = pythonDirs.map((dir) => fold(dir + sep));
  const links: string[] = [];
  for (const dir of binDirs) {
    if (!existsSync(dir)) continue;
    for (const name of readdirSync(dir).filter((entry) => /^python/i.test(entry))) {
      const file = join(dir, name);
      const stat = lstatSync(file);
      let ours = false;
      if (stat.isSymbolicLink()) {
        const target = fold(resolve(dir, readlinkSync(file)));
        ours = prefixes.some((prefix) => target.startsWith(prefix));
      } else if (host.platform === "win32" && stat.isFile() && /\.exe$/i.test(name) && stat.size < 1024 * 1024) {
        // uv's launcher holds its Python's path as UTF-8.
        const content = fold(readFileSync(file).toString("utf8"));
        ours = prefixes.some((prefix) => content.includes(prefix));
      }
      if (ours) links.push(file);
    }
  }
  return links;
}

/** A way for uv to download: its name for the log and the record, and what it adds to uv's environment. */
interface Route { name: string; official: boolean; env: Record<string, string> }
const PYTHON_OFFICIAL: Route = { name: "官方源", official: true, env: {} };

/**
 * Where uv downloads Python from: what the user set for uv, the official source, or npmmirror's copy of the
 * same releases (uv checks each file's SHA-256 itself), the faster first.
 */
async function pythonRoutes(host: InstallerHost, uv: string, paths: RuntimePaths, net: Sources): Promise<Route[]> {
  if (userPythonMirror(host.env, host.home, host.platform)) return [{ name: "你在 uv 里设置的下载源", official: true, env: {} }];
  if (net.mode === "official") return [PYTHON_OFFICIAL];
  const mirror: Route = { name: PYTHON_MIRROR.name, official: false, env: { UV_PYTHON_INSTALL_MIRROR: PYTHON_MIRROR.url } };
  if (net.mode === "china") return [mirror, PYTHON_OFFICIAL];
  if (!net.probe) return [PYTHON_OFFICIAL, mirror];
  // The file uv would download, on both: its path after releases/download/ is the mirror's.
  const listed = await host.run(uv, ["python", "list", PYTHON_VERSION, "--only-downloads", "--output-format", "json"],
    { env: uvEnv(paths) }).catch(() => undefined);
  let url = "";
  try {
    const downloads = JSON.parse(listed?.stdout || "[]") as Array<{ implementation?: string; variant?: string; url?: string | null }>;
    url = downloads.find((d) => d.implementation === "cpython" && (d.variant ?? "default") === "default" && d.url)?.url ?? "";
  } catch {
    // an older uv without this listing: the official source first
  }
  const tail = url.split("/releases/download/")[1];
  if (!tail) return [PYTHON_OFFICIAL, mirror];
  const order = await orderSources([
    { name: PYTHON_OFFICIAL.name, official: true, probeUrl: url, value: PYTHON_OFFICIAL },
    { name: mirror.name, official: false, probeUrl: `${PYTHON_MIRROR.url}/${tail}`, value: mirror },
  ], "auto", net.probe);
  return order.map((candidate) => candidate.value);
}

/**
 * Where uv downloads the backend's dependencies from: what the user set for uv (uv reads it itself) or for pip (given
 * to uv, which does not read pip's settings), else PyPI or a mirror of it, the faster first.
 */
async function packageRoutes(host: InstallerHost, net: Sources): Promise<Route[]> {
  const user = userPythonIndex(host.env, host.home, host.platform);
  if (user.uv) return [{ name: "你在 uv 里设置的源", official: true, env: {} }];
  if (user.pip) return [{ name: `你在 pip 里设置的源（${user.pip}）`, official: true, env: { UV_INDEX_URL: user.pip } },
    { name: "PyPI", official: true, env: {} }];
  return (await net.pypi()).map((index): Route => ({ name: index.name, official: index.official,
    env: index.official ? {} : { UV_INDEX_URL: index.simple } }));
}

/** ``args`` with uv by each route in turn, until one succeeds; the route used is returned. */
async function uvByRoutes(
  host: InstallerHost, uv: string, args: string[], paths: RuntimePaths, routes: Route[], what: string, failure: string,
): Promise<Route> {
  const gap = /[A-Za-z0-9]$/.test(what) ? " " : "";
  for (const [i, route] of routes.entries()) {
    if (!route.official) host.log(`  下载源：${route.name}（${what}）`);
    const result = await host.run(uv, args, { env: { ...uvEnv(paths), ...route.env }, echo: true });
    if (result.code === 0) return route;
    const next = routes[i + 1];
    if (!next) await check(Promise.resolve(result), failure);
    host.log(`  ${what}${gap}下载出错（${route.name}），改用：${next.name}`);
  }
  throw new Error(failure);
}

async function preparePython(host: InstallerHost, paths: RuntimePaths, record: InstallRecord, net: Sources): Promise<void> {
  const uv = record.uv || "uv";
  const route = await uvByRoutes(host, uv, ["python", "install", PYTHON_VERSION], paths,
    await pythonRoutes(host, uv, paths, net), `Python ${PYTHON_VERSION}`, `下载 Python ${PYTHON_VERSION} 失败`);
  record.sources = { ...record.sources, python: route.name };
  rmSync(paths.venv, { recursive: true, force: true });
  await check(host.run(uv, ["venv", paths.venv, "--python", PYTHON_VERSION], { env: uvEnv(paths), echo: true }),
    "创建虚拟环境失败");
  record.python = (await check(host.run(paths.venvPython, ["--version"]), "虚拟环境里的 Python 无法运行")).stdout.trim();
}

async function installBackend(
  host: InstallerHost, paths: RuntimePaths, options: InstallOptions, context: InstallContext, record: InstallRecord,
  net: Sources, reinstall = false,
): Promise<void> {
  // Nothing is built on this computer (user, 2026-12-05): the backend goes in as the wheel PaperSearch packs from
  // its package (wheel.ts), the one dependency PyPI has only as source (proxy-tools, pywebview's) as the package's
  // prebuilt wheel (school/vendor), and every other dependency only as PyPI's wheels (--no-build). Installs until
  // then built the backend from a copy in src/, which is left where it is.
  const source = join(context.packageRoot, "school");
  if (!existsSync(join(source, "pyproject.toml"))) throw new Error(`安装包里没有后端源码：${source}`);
  const wheel = packSchoolWheel(source, paths.wheels);
  // Patchright, which drives either browser, is a base dependency; ego adds its relay.
  const extras = "ego";
  const requirements = [`${wheel.name}[${extras}] @ ${pathToFileURL(wheel.file).href}`,
    ...vendoredWheels(join(source, "vendor")).map((vendored) => `${vendored.name} @ ${pathToFileURL(vendored.file).href}`)];
  // The backend keeps its version number across PaperSearch releases, so an
  // update reinstalls it explicitly; its dependencies follow pyproject's pins and
  // ranges, and --exact removes those it no longer needs (PyMuPDF after pypdfium2).
  const reinstallArgs = reinstall ? ["--reinstall-package", "paper-search-school", "--exact"] : [];
  const route = await uvByRoutes(host, record.uv || "uv", ["pip", "install", "--python", paths.venvPython, "--no-build",
    ...reinstallArgs, ...requirements], paths, await packageRoutes(host, net), "依赖", "安装后端和依赖失败");
  record.sources = { ...record.sources, packages: route.name };
  record.backend = (await check(host.run(paths.venvPython, ["-c",
    "import importlib.metadata as m; print(m.version('paper-search-school'))"]), "后端没有装好")).stdout.trim();
  record.executable = paths.executable;
}

// The backend's own look at the browsers (backend.browser_check), with its config.
const BROWSER_PROBE = [
  "import json",
  "from paper_search_school.browser import backend as b",
  "from paper_search_school.config import load_config",
  "c = load_config()",
  "print(json.dumps({'chrome': b.browser_check(c), 'ego': b.ego_app_version(c)}))",
].join("\n");

interface BrowserProbe {
  /** The Chrome the backend would run ("" browser when none) and its version against the tested one. */
  chrome: { browser: string; path: string; version: string; tested: string; outdated: boolean; driver: string };
  ego: string;
}

async function browserProbe(host: InstallerHost, paths: RuntimePaths, context: InstallContext): Promise<BrowserProbe> {
  const result = await check(host.run(paths.venvPython, ["-c", BROWSER_PROBE], { env: { SCHOOL_DATA_DIR: context.dataDir } }),
    "读取浏览器版本失败");
  return JSON.parse(result.stdout.trim().split("\n").pop() || "{}");
}

function outdatedChrome(chrome: BrowserProbe["chrome"]): string {
  const name = chrome.browser || "Google Chrome";
  return `${name} ${chrome.version} 低于测试过的 ${chrome.tested}：请先更新 ${name}`;
}

async function installBrowser(
  host: InstallerHost, paths: RuntimePaths, options: InstallOptions, context: InstallContext, record: InstallRecord,
): Promise<void> {
  const probe = await browserProbe(host, paths, context);
  if (options.browser === "chrome") {
    if (!probe.chrome?.browser) throw new Error(CHROME_MISSING);
    record.chrome = { path: probe.chrome.path, version: probe.chrome.version };
    host.log(`  ${probe.chrome.browser} ${probe.chrome.version || "（版本未知）"}：${probe.chrome.path}；${probe.chrome.driver}`);
    if (probe.chrome.outdated) host.log(`  注意：${outdatedChrome(probe.chrome)}`);
  }
  if (probe.ego) record.ego = probe.ego;
  if (record.camoufoxBrowser) {
    // Not deleted here: other programs on this computer may use Camoufox's cache.
    const old = camoufoxBuildDir(host.platform, record.camoufoxBrowser, host.home, host.env);
    if (existsSync(old)) {
      const note = `以前下载的 Camoufox 浏览器不再使用，可以手动删除：${old}（本机其他用 Camoufox 的程序可能也在用）`;
      host.log(`  ${note}`);
      warn(record, note);
    }
    delete record.camoufoxBrowser;
  }
}

async function writeConfig(
  host: InstallerHost, paths: RuntimePaths, options: InstallOptions, context: InstallContext, record: InstallRecord,
): Promise<void> {
  const current = context.getConfig("PAPER_SEARCH_SCHOOL_EXECUTABLE");
  if (current && !samePath(host.platform, current, paths.executable) && !options.yes) {
    host.log(`现在配置的后端是：${current}`);
    if (!(await host.confirm("改用这次安装的后端？[y/N] "))) {
      warn(record, `保留原来的后端配置：${current}`);
      return;
    }
  }
  context.setConfig("PAPER_SEARCH_SCHOOL_EXECUTABLE", paths.executable);
  // Turned on by the first install alone: a later one (--force, another browser) keeps the user's switch (settings audit,
  // 2026-12-11: a reinstall turned back on an extension the user had turned off).
  if (options.firstInstall) context.setConfig("PAPER_SEARCH_SCHOOL_ENABLED", "true");
  await check(host.run(paths.executable, ["config", "set", "browser_backend", options.browser],
    { env: { SCHOOL_DATA_DIR: context.dataDir } }), "写入浏览器设置失败");
}

// The backend's own rule for "some institutional access is configured" (a federation);
// without it the backend skips the browser download altogether.
const ACCESS_PROBE = [
  "import json",
  "from paper_search_school.config import load_config",
  "from paper_search_school.engine.bridge import _any_institutional_configured",
  "c = load_config()",
  "print(json.dumps({'configured': _any_institutional_configured(c), 'school': c.get('school_name') or ''}))",
].join("\n");

async function accessProbe(host: InstallerHost, paths: RuntimePaths, context: InstallContext): Promise<{ configured: boolean; school: string }> {
  const probe = await check(host.run(paths.venvPython, ["-c", ACCESS_PROBE], { env: { SCHOOL_DATA_DIR: context.dataDir } }), "读取机构访问设置失败");
  const access = JSON.parse(probe.stdout.trim().split("\n").pop() || "{}") as { configured?: boolean; school?: string };
  return { configured: Boolean(access.configured), school: access.school || "" };
}

const NO_SCHOOL = "还没有配置学校：机构登录时需要你在选校页自己选";

async function askSchool(
  host: InstallerHost, paths: RuntimePaths, options: InstallOptions, context: InstallContext, record: InstallRecord,
): Promise<void> {
  const env = { SCHOOL_DATA_DIR: context.dataDir };
  const access = await accessProbe(host, paths, context);
  let school = access.school;
  const answer = options.skipSchool ? "" : (await host.ask(school
    ? `学校（现在是“${school}”，回车保留）：`
    : "请输入你的学校（中文名、英文名或学校域名都可以；香港等地的学校请用英文名；回车跳过，登录时在选校页自己选）：")).trim();
  if (answer) school = (await saveSchool(host, paths, env, answer)) || school;
  if (!school && !access.configured) {
    // CARSI on, the school chosen by the user on the chooser.
    await check(host.run(paths.executable, ["setup", "--carsi"], { env }), "开启 CARSI 失败");
  }
  if (school) record.school = school;
  else warn(record, NO_SCHOOL);
}

interface SchoolCandidate { name: string; name_en: string; domain: string; entity_id: string; federation?: string; country?: string }

async function askNotifications(
  host: InstallerHost, paths: RuntimePaths, options: InstallOptions, context: InstallContext, record: InstallRecord,
): Promise<void> {
  const env = { SCHOOL_DATA_DIR: context.dataDir };
  const result = await check(host.run(paths.executable, ["config", "get", "progress_notify"], { env }),
    "读取系统通知设置失败");
  const current: unknown = JSON.parse(result.stdout).progress_notify;
  if (typeof current !== "boolean") throw new Error("系统通知设置必须为 true 或 false");
  const keep = (enabled: boolean) => {
    record.notifications = enabled;
    host.log(`系统通知已${enabled ? "开启" : "关闭"}；胶囊的琥珀色提醒始终保留。`);
  };
  // --yes asks nothing here either and keeps the setting, as Enter does (user, 2026-12-02: run over SSH with --yes,
  // the install waited two hours on this question, its input never closed).
  if (options.yes) return keep(current);
  for (let attempt = 0; attempt < 3; attempt++) {
    const answer = (await host.ask(
      `需要登录或手动处理时，是否发送系统通知？[y/n，回车保留${current ? "开启" : "关闭"}]（以后可在胶囊齿轮中修改）：`,
    )).trim();
    if (answer && !/^(?:y(?:es)?|n(?:o)?)$/i.test(answer)) {
      host.log("请输入 y（开启）或 n（关闭），也可以回车保留当前设置。");
      continue;
    }
    const enabled = answer ? /^y(?:es)?$/i.test(answer) : current;
    if (answer) await check(host.run(paths.executable,
      ["config", "set", "progress_notify", String(enabled)], { env }), "保存系统通知设置失败");
    return keep(enabled);
  }
  throw new Error("尚未选择系统通知偏好，请重新运行安装命令继续配置");
}

interface SetupReply {
  error?: string;
  detail?: string;
  count?: number;
  candidates?: SchoolCandidate[];
  found?: { name: string; registration_authority: string }[];
  settings?: { school_name?: string };
}

function setupReply(stdout: string): SetupReply {
  try {
    return JSON.parse(stdout.trim()) as SetupReply;
  } catch {
    return {}; // not a setup reply: the exit code decides
  }
}

/**
 * The backend looks the school up in the supported federations' member lists
 * (CARSI, HKAF, ...) and saves it with its federation. Matches that are not
 * certain are numbered for the user to pick one (saved by its entityID); a
 * name found nowhere is asked again. An empty answer leaves the school as it
 * was ("" is returned).
 */
async function saveSchool(
  host: InstallerHost, paths: RuntimePaths, env: Record<string, string>, first: string,
): Promise<string> {
  const setup = (school: string) => host.run(paths.executable, ["setup", "--institution", school], { env });
  let answer = first;
  for (let attempt = 1; answer; attempt++) {
    let result = await setup(answer);
    const reply = setupReply(result.stdout);
    if (result.code !== 0 && reply.error === "school_list_unavailable") {
      throw new Error(`取不到学校名单（${reply.detail ?? ""}）：稍后再运行本命令，或加 --skip-school 先跳过`);
    }
    if (result.code !== 0 && reply.error === "federation_not_supported") {
      const where = (reply.found ?? []).map((f) => `${f.name}（${f.registration_authority}）`).join("、");
      throw new Error(`找到了“${answer}”，但它所属的联盟还不支持：${where}`);
    }
    if (result.code !== 0 && reply.error === "school_not_found") {
      const why = "可能是名称写法和联盟名单不同；也可能这所学校没有接入学术身份联盟或 OpenAthens，只能用校园网、VPN 或图书馆代理访问，学校订阅下载无法为它登录";
      if (attempt >= 3) throw new Error(`没有找到“${answer}”：${why}`);
      host.log(`没有找到“${answer}”：${why}。`);
      answer = (await host.ask("请换个写法再试（学校正式名称、英文名或学校域名；回车跳过）：")).trim();
      continue;
    }
    if (result.code !== 0 && reply.error === "school_ambiguous" && reply.candidates?.length) {
      const candidates = reply.candidates;
      const more = (reply.count ?? 0) > candidates.length ? `（共 ${reply.count} 所，列出前 ${candidates.length} 所）` : "";
      host.log(`“${answer}”对应的学校还需要你确认${more}：`);
      candidates.forEach((c, i) => host.log(
        `  ${i + 1}. ${c.name}（${[c.name_en !== c.name ? c.name_en : "", c.federation, c.domain].filter(Boolean).join("，")}）`));
      const pick = candidates[Number((await host.ask("输入序号（回车跳过）：")).trim()) - 1];
      if (!pick) return "";
      result = await setup(pick.entity_id);
    }
    await check(Promise.resolve(result), "保存学校失败");
    return setupReply(result.stdout).settings?.school_name || answer;
  }
  return "";
}

async function selfCheck(paths: RuntimePaths, context: InstallContext): Promise<void> {
  const readiness = await context.readiness(paths.executable);
  if (readiness.state !== "available") {
    throw new Error(`后端握手没有通过（${readiness.state}${readiness.message ? `：${readiness.message}` : ""}）`);
  }
}

/**
 * After a PaperSearch upgrade: the backend and its dependencies from the new
 * package, the browser check, and the handshake. The school, logins, Chrome and
 * ego lite are left alone. An install from before Chrome gets a new Python
 * environment first (its Camoufox build stays where it is, named for the user).
 */
export async function updateSchool(
  host: InstallerHost,
  options: { force: boolean },
  context: InstallContext,
): Promise<{ status: "updated" | "up_to_date"; record: InstallRecord; paths: RuntimePaths }> {
  const paths = runtimePaths(runtimeRoot(host.env, host.home), host.platform);
  if (legacyInstallOnly(host)) {
    const legacy = readInstallRecord(legacyRuntime(host))!;
    const outcome = await installSchool(host, {
      browser: legacy.browser === "ego" ? "ego" : "chrome", yes: true, confirmed: true, force: false, skipSchool: true,
    }, context);
    return { status: "updated", record: outcome.record!, paths };
  }
  const record = readInstallRecord(paths);
  if (!record?.finishedAt || !existsSync(paths.venvPython)) {
    throw new InstallError("update", "还没有装好：先运行 paper-search school install", paths.logFile);
  }
  if (record.paperSearchVersion === context.paperSearchVersion && !options.force) {
    host.log(`已是最新（PaperSearch ${context.paperSearchVersion}）。要强制重装后端，加 --force。`);
    return { status: "up_to_date", record, paths };
  }
  host = withLog(host, paths);
  const net = sourcesFor(host);
  appendLog(paths, `== update ${record.paperSearchVersion} -> ${context.paperSearchVersion} ${context.now().toISOString()}`);
  const legacy = record.browser === "camoufox";
  const settings: InstallOptions = { browser: legacy ? "chrome" : record.browser as InstallBrowser,
    yes: true, force: false, skipSchool: true };
  try {
    // The computer's uv may since have gone or be too old for --exact; a downloaded one may be gone.
    if (record.uv === "uv" || (record.uv && !existsSync(record.uv))) record.uv = await prepareUv(host, paths, net, record);
    if (legacy) {
      host.log("== 改用 Google Chrome：重建 Python 环境（不再下载 Camoufox）");
      await preparePython(host, paths, record, net);
      record.browser = "chrome";
    }
    host.log("== 更新机构下载后端和依赖");
    await installBackend(host, paths, settings, context, record, net, true);
    host.log(`== ${settings.browser === "ego" ? "检测 ego lite" : STEP_LABELS.browser}`);
    await installBrowser(host, paths, settings, context, record);
    host.log("== 自检");
    await selfCheck(paths, context);
  } catch (error) {
    writeRecord(paths, record);
    const message = describe(error);
    appendLog(paths, `!! update: ${message}`);
    throw new InstallError("update", message, paths.logFile);
  }
  clearUvCache(paths, record);
  removeLegacyRuntime(host, context, record);
  record.paperSearchVersion = context.paperSearchVersion;
  record.updatedAt = context.now().toISOString();
  writeRecord(paths, record);
  return { status: "updated", record, paths };
}

export interface UninstallOptions {
  /** Do not ask; keep the user's data unless told to remove it. */
  yes: boolean;
  removeData: boolean;
}

/**
 * Remove the runtime and turn the integration off, with the python3.12 that uv
 * put into the user's bin directory for it before uvEnv turned that off. The
 * user's data (school, logins) is kept unless the user chooses to remove it;
 * Chrome and ego lite are the user's own and never touched. A Camoufox build
 * left by an install from before Chrome is named for the user, never deleted here.
 */
export async function uninstallSchool(
  host: InstallerHost,
  options: UninstallOptions,
  context: InstallContext,
): Promise<{ status: "uninstalled" | "cancelled" | "not_installed"; removed: string[]; kept: string[] }> {
  const paths = runtimePaths(runtimeRoot(host.env, host.home), host.platform);
  const legacyRoot = legacyRuntimeRoot(host.env, host.home);
  if (!existsSync(paths.root) && existsSync(legacyRoot)) {
    // Only 0.6.0's runtime: it is the one uninstalled.
    return uninstallRuntime(host, options, context, runtimePaths(legacyRoot, host.platform));
  }
  return uninstallRuntime(host, options, context, paths);
}

async function uninstallRuntime(
  host: InstallerHost,
  options: UninstallOptions,
  context: InstallContext,
  paths: RuntimePaths,
): Promise<{ status: "uninstalled" | "cancelled" | "not_installed"; removed: string[]; kept: string[] }> {
  if (!existsSync(paths.root)) {
    host.log("没有安装桌面扩展。");
    return { status: "not_installed", removed: [], kept: [] };
  }
  const record = readInstallRecord(paths);
  const oldBrowser = record?.camoufoxBrowser
    ? camoufoxBuildDir(host.platform, record.camoufoxBrowser, host.home, host.env) : "";
  const hasOldBrowser = Boolean(oldBrowser) && existsSync(oldBrowser);
  const hasData = existsSync(context.dataDir);
  const configured = context.getConfig("PAPER_SEARCH_SCHOOL_EXECUTABLE");
  const ours = samePath(host.platform, configured, paths.executable);
  const leftover = legacyRuntimeRoot(host.env, host.home);
  // python3.12 that uv put into the user's bin directory for this runtime or 0.6.0's (uvEnv).
  const links = uvPythonLinks(host, [...new Set([paths.python, runtimePaths(leftover, host.platform).python])]);
  host.log("将要卸载 PaperSearch 桌面扩展：");
  host.log(`  删除安装目录：${paths.root}（${(directoryBytes(paths.root) / GB).toFixed(2)} GB）`);
  if (links.length) host.log(`  删除以前装 Python 时 uv 放进命令目录的：${links.join("、")}`);
  host.log(ours
    ? "  PaperSearch 配置：关闭机构下载，清除后端路径"
    : `  PaperSearch 配置：不改（用的是另一个后端：${configured || "未配置"}）`);
  if (hasData) host.log(`  学校配置和登录会话（${context.dataDir}）：默认保留`);
  host.log(record?.browser === "ego" ? "  ego lite 是你自己的浏览器，不受影响" : "  Google Chrome 是你自己的浏览器，不受影响");
  if (hasOldBrowser) host.log(`  以前下载的 Camoufox 浏览器（${oldBrowser}）：不再使用，这里不删，可以手动删除`);
  if (!options.yes && !(await host.confirm("确认卸载？[y/N] "))) {
    host.log("已取消，没有删除任何东西。");
    return { status: "cancelled", removed: [], kept: [] };
  }
  const removeData = hasData && (options.removeData || (!options.yes && await host.confirm(
    "也删除学校配置和登录会话？删除后要重新配置学校、重新登录。[y/N] ")));
  const removed: string[] = [];
  const kept: string[] = [];
  try {
    rmSync(paths.root, { recursive: true, force: true });
  } catch (error) {
    throw new Error(`没能删完 ${paths.root}（${describe(error)}）：关掉 PaperSearch 的进度窗口和下载用的浏览器，` +
      "再在系统终端（Windows 的 PowerShell、Mac 的“终端”）运行 paper-search school uninstall；不要在 AI 工具里一个个删文件");
  }
  removed.push(paths.root);
  // 0.6.0's runtime left beside this one (it could not be removed when this one was installed).
  if (leftover !== paths.root && existsSync(leftover)) {
    rmSync(leftover, { recursive: true, force: true });
    removed.push(leftover);
  }
  for (const link of links) {
    unlinkSync(link);
    removed.push(link);
  }
  if (ours) {
    context.unsetConfig("PAPER_SEARCH_SCHOOL_EXECUTABLE");
    context.unsetConfig("PAPER_SEARCH_SCHOOL_ENABLED");
    removed.push("PaperSearch 配置 PAPER_SEARCH_SCHOOL_ENABLED、PAPER_SEARCH_SCHOOL_EXECUTABLE");
  } else {
    kept.push(`PaperSearch 配置（后端：${configured || "未配置"}）`);
  }
  if (hasOldBrowser) kept.push(oldBrowser);
  if (hasData) (removeData ? removed : kept).push(context.dataDir);
  if (removeData) rmSync(context.dataDir, { recursive: true, force: true });
  return { status: "uninstalled", removed, kept };
}

export interface SchoolStatus {
  installed: boolean;
  complete: boolean;
  root: string;
  record?: InstallRecord;
  executable: string;
  executableExists: boolean;
  enabled: boolean;
  configuredExecutable: string;
  usesThisInstall: boolean;
  paperSearchVersion: string;
  upToDate: boolean;
  versions?: BrowserProbe;
  /** The backend's current school (set during or after the install); absent when it could not be read. */
  access?: { configured: boolean; school: string };
  runtimeBytes: number;
  notes: string[];
}

export async function schoolStatus(host: InstallerHost, context: InstallContext): Promise<SchoolStatus> {
  const paths = runtimePaths(runtimeRoot(host.env, host.home), host.platform);
  const record = readInstallRecord(paths);
  const executableExists = existsSync(paths.executable);
  const configuredExecutable = context.getConfig("PAPER_SEARCH_SCHOOL_EXECUTABLE");
  const enabled = context.getConfig("PAPER_SEARCH_SCHOOL_ENABLED") === "true";
  const notes: string[] = [];
  let versions: SchoolStatus["versions"];
  let access: SchoolStatus["access"];
  let runs = false;
  if (existsSync(paths.venvPython)) {
    versions = await browserProbe(host, paths, context).catch(() => undefined);
    access = await accessProbe(host, paths, context).catch(() => undefined);
    runs = Boolean(versions);
  }
  const complete = Boolean(record?.finishedAt) && executableExists;
  const usesThisInstall = samePath(host.platform, configuredExecutable, paths.executable);
  const upToDate = record?.paperSearchVersion === context.paperSearchVersion;
  if (!record && legacyInstallOnly(host)) {
    notes.push("桌面扩展改了名字（原来叫 CARSI），运行环境要在新目录重装：运行 paper-search school update（学校设置和登录状态不变）；下次下载前也会自动做");
  } else if (!record) notes.push("还没有安装：paper-search school install");
  else if (!record.finishedAt) {
    const done = INSTALL_STEPS.filter((step) => record.steps[step]).length;
    notes.push(`安装没有完成（${done}/${INSTALL_STEPS.length} 步）：再运行 paper-search school install 接着装`);
  }
  if (complete && record?.browser === "camoufox") {
    notes.push("机构下载已改用 Google Chrome，不再用 Camoufox：运行 paper-search school update");
  } else if (complete && !upToDate) {
    notes.push(`PaperSearch 已是 ${context.paperSearchVersion}，扩展是 ${record?.paperSearchVersion} 时装的：运行 paper-search school update`);
  }
  if (complete && record?.browser !== "ego" && versions?.chrome) {
    if (!versions.chrome.browser) notes.push(CHROME_GONE);
    else if (versions.chrome.outdated) notes.push(outdatedChrome(versions.chrome));
  }
  if (complete && !usesThisInstall) notes.push(`PaperSearch 用的是另一个后端：${configuredExecutable || "（未配置）"}`);
  if (complete && !enabled) notes.push("机构下载没有启用：paper-search config set PAPER_SEARCH_SCHOOL_ENABLED true");
  notes.push(...installProblems(host, paths, context, { complete, runs, usesThisInstall }));
  return {
    installed: Boolean(record), complete, root: paths.root, ...(record ? { record } : {}),
    executable: paths.executable, executableExists, enabled, configuredExecutable,
    usesThisInstall,
    paperSearchVersion: context.paperSearchVersion, upToDate,
    ...(versions ? { versions } : {}),
    ...(access ? { access } : {}),
    runtimeBytes: directoryBytes(paths.root), notes,
  };
}

/** What repairs an install whose record and files disagree: everything again, the school asked again. */
const REPAIR = "paper-search school install --force";

/**
 * Whether the install is what its record says (user, 2026-12-05: an AI tool, its install stopped by its sandbox,
 * wrote install.json by hand and ran the backend with SCHOOL_DATA_DIR at PaperSearch's config folder; status said
 * 已安装 while the school's settings were in the wrong file). Each problem with what repairs it.
 */
function installProblems(
  host: InstallerHost, paths: RuntimePaths, context: InstallContext,
  state: { complete: boolean; runs: boolean; usesThisInstall: boolean },
): string[] {
  const problems: string[] = [];
  if (state.complete && !state.runs) {
    problems.push(`后端运行不起来（${paths.venvPython} 读不出浏览器设置）：运行 ${REPAIR} 重装`);
  }
  if (state.complete && state.usesThisInstall && !existsSync(join(context.dataDir, "config.json"))) {
    problems.push(`桌面扩展的设置不在它的数据目录里（没有 ${join(context.dataDir, "config.json")}）：运行 ${REPAIR} 重新写入`);
  }
  const foreign = context.foreignConfigKeys?.() ?? [];
  if (foreign.length) {
    const shown = foreign.slice(0, 5).join("、") + (foreign.length > 5 ? ` 等 ${foreign.length} 项` : "");
    problems.push(`PaperSearch 的配置文件${context.configFile ? `（${context.configFile}）` : ""}里有桌面扩展的设置项（${shown}），` +
      `是后端被指到了这个文件夹（SCHOOL_DATA_DIR）时写进来的：运行 ${REPAIR}，会去掉这些项、在正确的位置重新写入`);
  }
  const given = host.env.SCHOOL_DATA_DIR;
  if (given && !samePath(host.platform, given, context.dataDir)) {
    problems.push(`环境变量 SCHOOL_DATA_DIR 指向 ${given}：PaperSearch 会自己告诉后端数据目录（${context.dataDir}），请删掉这个环境变量`);
  }
  return problems;
}

/** Whether two paths name the same file: on Windows "/" and "\\" and letter case do not matter. */
function samePath(platform: NodeJS.Platform, a: string, b: string): boolean {
  if (!a || !b) return a === b;
  if (platform !== "win32") return resolve(a) === resolve(b);
  const normal = (path: string) => win32.normalize(path).replace(/[\\/]+$/, "").toLowerCase();
  return normal(a) === normal(b);
}

export function renderStatusText(status: SchoolStatus): string {
  const r = status.record;
  const lines = [
    `桌面扩展：${status.complete ? "已安装" : status.installed ? "安装未完成" : "未安装"}`,
    `  安装目录：${status.root}（${(status.runtimeBytes / GB).toFixed(2)} GB）`,
  ];
  if (r) {
    const chrome = status.versions?.chrome;
    lines.push(`  浏览器：${r.browser === "ego"
      ? `ego lite${status.versions?.ego || r.ego ? `（${status.versions?.ego || r.ego}）` : ""}`
      : r.browser === "camoufox" ? "camoufox（已停用，运行 paper-search school update 改用 Google Chrome）" : chrome?.browser || "Google Chrome"}`);
    if (chrome) {
      lines.push(chrome.browser
        ? `  ${chrome.browser}：${chrome.version || "版本未知"}（${chrome.path}；测试过的版本 ${chrome.tested}）`
        : "  Google Chrome 或 Microsoft Edge：没有找到");
      if (chrome.driver) lines.push(`  驱动：${chrome.driver}`);
    }
    lines.push(`  ego lite：${status.versions?.ego || r.ego || "未检测到"}`);
    lines.push(`  Python：${r.python || "-"}；后端：${r.backend || "-"}；uv：${r.uv || "-"}`);
    lines.push(`  学校：${(status.access ? status.access.school : r.school) || "未配置"}`);
    lines.push(`  安装时的 PaperSearch：${r.paperSearchVersion}（现在 ${status.paperSearchVersion}）`);
  }
  lines.push(`  PaperSearch 配置：${status.enabled ? "已启用" : "未启用"}，后端 ${status.configuredExecutable || "（未配置）"}`);
  // A school set after the install (paper-search-school setup --institution) makes the install's warning stale.
  for (const warning of r?.warnings ?? []) if (!(warning === NO_SCHOOL && status.access?.configured)) lines.push(`  注意：${warning}`);
  for (const note of status.notes) lines.push(`  → ${note}`);
  return lines.join("\n");
}

async function check(pending: Promise<CommandResult>, failure: string): Promise<CommandResult> {
  const result = await pending;
  if (result.code !== 0) {
    const detail = (result.stderr || result.stdout).trim().split("\n").slice(-3).join(" | ");
    throw new Error(`${failure}${detail ? `：${detail}` : ""}`);
  }
  return result;
}

/**
 * uv's download cache, once the environment is built: an update reinstalls only
 * the backend from the package and fetches only dependencies that changed, so
 * only a forced reinstall would use it again. An install that stopped keeps it,
 * for the next run to go on from.
 */
function clearUvCache(paths: RuntimePaths, record: InstallRecord): void {
  try {
    rmSync(paths.uvCache, { recursive: true, force: true });
  } catch (error) {
    warn(record, `下载缓存没能清掉，可以手动删除：${paths.uvCache}（${describe(error)}）`);
  }
}

function warn(record: InstallRecord, text: string): void {
  record.warnings = [...(record.warnings ?? []).filter((w) => w !== text), text];
}

function writeRecord(paths: RuntimePaths, record: InstallRecord): void {
  mkdirSync(paths.root, { recursive: true });
  writeFileSync(paths.installFile, `${JSON.stringify(record, null, 2)}\n`);
}

function appendLog(paths: RuntimePaths, text: string): void {
  mkdirSync(dirname(paths.logFile), { recursive: true });
  appendFileSync(paths.logFile, `${text}\n`);
}

function findFile(dir: string, name: string): string | undefined {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isFile() && entry.name === name) return path;
    if (entry.isDirectory()) {
      const found = findFile(path, name);
      if (found) return found;
    }
  }
  return undefined;
}

function directoryBytes(dir: string): number {
  if (!existsSync(dir)) return 0;
  let total = 0;
  const pending = [dir];
  while (pending.length) {
    const current = pending.pop()!;
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const path = join(current, entry.name);
      if (entry.isDirectory()) pending.push(path);
      else if (entry.isFile()) total += statSync(path).size;
    }
  }
  return total;
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

