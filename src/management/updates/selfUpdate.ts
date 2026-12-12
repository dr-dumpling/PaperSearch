/**
 * PaperSearch's own update, for the settings window's 更新 (user, 2026-11-21: one version, one button, Pro with it).
 * Where an install updates itself from is its package's `paperSearch.updateFrom`:
 * the private install says `github:<owner>/<repo>#<branch>` (written by maintainer/release-public.py), read with this
 * computer's GitHub login as Pro's releases are; any other install updates from npm's stable releases.
 * The install runs the npm that came with the node running PaperSearch, not whatever the window's PATH finds, and
 * puts the new version where this one is (its global prefix): a computer with two nodes (Homebrew's and fnm's on the
 * maintainer's Mac, 2026-11-21) ran this copy with the other node, whose npm would have made a second copy beside it.
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import axios from "axios";
import { USER_AGENT } from "../../config/constants.js";
import { GITHUB_LOGIN_REQUIRED, githubLoginMissing, githubToken } from "../pro/install.js";
import { compareStableRelease, queryLatestAnswer, RELEASE_NOTES, type LatestAnswer } from "./index.js";
import { changesFor, mergeSummaries, summariesOf, type ReleaseSummary } from "./releaseNotes.js";
import { mirrorMode, NPM_MIRROR, NPM_OFFICIAL, orderSources, userNpmRegistry, type Probe } from "../mirrors.js";

export interface UpdateSource { kind: "npm" | "github"; owner?: string; repo?: string; branch?: string }

/** The package's own update source: `github:<owner>/<repo>#<branch>`, else npm. */
export function updateSourceOf(pkg: unknown): UpdateSource {
  const given = String((pkg as { paperSearch?: { updateFrom?: unknown } } | undefined)?.paperSearch?.updateFrom ?? "");
  const github = /^github:([\w.-]+)\/([\w.-]+)(?:#([\w./-]+))?$/.exec(given);
  return github ? { kind: "github", owner: github[1], repo: github[2], branch: github[3] || "main" } : { kind: "npm" };
}

/** -1, 0 or 1 by precedence (pre-release parts compared as numbers where they are: preview.10 after preview.9);
 *  undefined for what is no version. */
export function compareVersions(a: string, b: string): number | undefined {
  const parse = (value: string) => /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/.exec(value.trim());
  const x = parse(a), y = parse(b);
  if (!x || !y) return undefined;
  for (let i = 1; i <= 3; i += 1) {
    const diff = Number(x[i]) - Number(y[i]);
    if (diff) return Math.sign(diff);
  }
  if (!x[4] !== !y[4]) return x[4] ? -1 : 1;
  if (!x[4]) return 0;
  const left = x[4].split("."), right = y[4].split(".");
  for (let i = 0; i < Math.max(left.length, right.length); i += 1) {
    if (left[i] === undefined) return -1;
    if (right[i] === undefined) return 1;
    const numeric = /^\d+$/.test(left[i]) && /^\d+$/.test(right[i]);
    const diff = numeric ? Number(left[i]) - Number(right[i]) : left[i].localeCompare(right[i]);
    if (diff) return Math.sign(diff);
  }
  return 0;
}

export type SelfCheck =
  | { ok: true; source: "npm" | "github"; current: string; latest: string; update: boolean; releaseNotesUrl: string;
      /** The installed version beside the newest release, as npm's check says it (a test build of the next is newer). */
      status?: "update_available" | "up_to_date" | "newer_than_registry";
      /** A private install's repository's version when the newest release is not there yet: what it updates to. */
      offered?: string; message?: string; changes?: ReleaseSummary[] }
  | { ok: false; source: "npm" | "github"; current: string; code: string; message: string };

/** No login to read: none on this computer, or one gh has that cannot be read here (over SSH on macOS). */
function noLogin(ghStatus?: () => string): { code: string; message: string } {
  const missing = githubLoginMissing(ghStatus);
  return missing.unreadable ? { code: "github_login_unreadable", message: missing.message }
    : { code: "github_login_required", message: missing.message };
}

function githubHeaders(token: string, accept: string): Record<string, string> {
  return { "User-Agent": USER_AGENT, "X-GitHub-Api-Version": "2022-11-28", Accept: accept, Authorization: `Bearer ${token}` };
}

export interface CheckOptions {
  current: string;
  source: UpdateSource;
  env?: Record<string, string | undefined>;
  timeoutMs?: number;
  queryNpm?: (signal: AbortSignal) => Promise<string | LatestAnswer>;
  /** The installed package's own one-sentence notes (releaseNotes.ts), for versions the answer does not have. */
  summaries?: ReleaseSummary[];
  get?: typeof axios.get;
  /** The GitHub login ("" for none); else this computer's. */
  githubToken?: string;
  /** gh's account list, when there is no login to read (githubLoginMissing). */
  ghStatus?: () => string;
}

/**
 * The newest version where this install updates from, with the one-sentence notes its package.json carries
 * (npm's or npmmirror's answer, or the private repository's package.json).
 */
export async function latestRelease(options: CheckOptions):
    Promise<{ ok: true; latest: string; offered?: string; summaries: ReleaseSummary[] } | { ok: false; code: string; message: string }> {
  const { source } = options;
  if (source.kind === "npm") return npmRelease(options);
  const token = options.githubToken ?? githubToken(options.env ?? process.env);
  if (!token) return { ok: false, ...noLogin(options.ghStatus) };
  // The newest release is npm's (the public repository's releases publish it); the private repository has a version
  // only once it is pushed there, and may be behind: it said 0.9.1 with 0.9.3 released (2026-12-12). Its own version
  // stays what this install updates to (`offered`); a preview pushed there ahead of npm is the newest.
  const [found, released] = await Promise.all([repositoryRelease(options, token), npmRelease(options)]);
  if (!found.ok || !released.ok || !((compareVersions(released.latest, found.latest) ?? 0) > 0)) {
    return found.ok && released.ok ? { ...found, summaries: mergeSummaries(found.summaries, released.summaries) } : found;
  }
  return { ok: true, latest: released.latest, offered: found.latest, summaries: mergeSummaries(released.summaries, found.summaries) };
}

/** npm's newest stable release (npm's registry or npmmirror, index.ts). */
async function npmRelease(options: CheckOptions):
    Promise<{ ok: true; latest: string; summaries: ReleaseSummary[] } | { ok: false; code: string; message: string }> {
  const timeout = options.timeoutMs ?? 15_000;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  try {
    const answer = await (options.queryNpm ?? queryLatestAnswer)(controller.signal);
    return typeof answer === "string" ? { ok: true, latest: answer, summaries: [] }
      : { ok: true, latest: answer.version, summaries: answer.summaries ?? [] };
  } catch {
    return { ok: false, code: "update_check_failed", message: "检查更新出错，请稍后再试" };
  } finally { clearTimeout(timer); }
}

/** The version in the private repository's package.json on its branch, read with the GitHub login. */
async function repositoryRelease(options: CheckOptions, token: string):
    Promise<{ ok: true; latest: string; summaries: ReleaseSummary[] } | { ok: false; code: string; message: string }> {
  const { source } = options;
  const timeout = options.timeoutMs ?? 15_000;
  try {
    const response = await (options.get ?? axios.get)<string>(
      `https://api.github.com/repos/${source.owner}/${source.repo}/contents/package.json?ref=${encodeURIComponent(source.branch ?? "main")}`,
      { timeout, headers: githubHeaders(token, "application/vnd.github.raw"), responseType: "text", transformResponse: (data) => data });
    const pkg = JSON.parse(String(response.data)) as { version?: unknown };
    return { ok: true, latest: String(pkg.version ?? ""), summaries: summariesOf(pkg) };
  } catch (error) {
    const status = axios.isAxiosError(error) ? error.response?.status ?? 0 : 0;
    return status === 401 || status === 403 || status === 404
      ? { ok: false, code: "github_login_required", message: GITHUB_LOGIN_REQUIRED }
      : { ok: false, code: "update_check_failed", message: "检查更新出错，请稍后再试" };
  }
}

/** The newest version where this install updates from, beside the one running, and what changed up to it. */
export async function checkSelf(options: CheckOptions): Promise<SelfCheck> {
  const { current, source } = options;
  const found = await latestRelease(options);
  if (!found.ok) return { ok: false, source: source.kind, current, code: found.code, message: found.message };
  const compared = source.kind === "npm" ? compareStableRelease(current, found.latest) : compareVersions(found.latest, current);
  if (compared === undefined) return { ok: false, source: source.kind, current, code: "update_check_failed", message: "检查更新出错" };
  const offered = found.offered;
  const update = offered ? (compareVersions(offered, current) ?? 0) > 0 : compared > 0;
  return { ok: true, source: source.kind, current, latest: found.latest, update,
    status: compared > 0 ? "update_available" : compared < 0 ? "newer_than_registry" : "up_to_date",
    ...(offered ? { offered } : {}),
    ...(offered && compared > 0 && !update
      // The versions are in `latest` and `offered`; one sentence for the settings window, in its six languages.
      ? { message: "最新版本还没有推送到这个安装更新所用的仓库，推送后才能更新" } : {}),
    releaseNotesUrl: RELEASE_NOTES,
    changes: changesFor(mergeSummaries(found.summaries, options.summaries ?? []), current, update && offered ? offered : found.latest) };
}

/**
 * The npm prefix a global install of PaperSearch sits in: `<prefix>/lib/node_modules/papersearch` with
 * `<prefix>/bin/paper-search`, or on Windows `<prefix>\node_modules\papersearch` with `<prefix>\paper-search.cmd`;
 * "" for anything else (a checkout, a project's own node_modules, npx).
 */
export function globalPrefixOf(packageRoot: string, platform = process.platform): string {
  const modules = dirname(resolve(packageRoot));
  if (basename(modules) !== "node_modules") return "";
  const above = dirname(modules);
  if (platform === "win32") return existsSync(join(above, "paper-search.cmd")) ? above : "";
  return basename(above) === "lib" && existsSync(join(dirname(above), "bin", "paper-search")) ? dirname(above) : "";
}

/**
 * The PaperSearch copies the PATH finds, one per package (a command linked from two places counts once). Two on one
 * computer are updated apart, and the older one, run, takes the school extension back to its own version (the
 * maintainer's Mac, 2026-11-21: fnm's node had 0.7.1-preview.1 before Homebrew's 0.7.2-preview.5 in the PATH).
 */
export function installedCopies(pathEnv = process.env.PATH ?? "", platform = process.platform): Array<{ command: string; version: string; root: string }> {
  const found = new Map<string, { command: string; version: string; root: string }>();
  for (const dir of pathEnv.split(platform === "win32" ? ";" : ":").filter(Boolean)) {
    const command = join(dir, platform === "win32" ? "paper-search.cmd" : "paper-search");
    let root: string;
    try {
      if (!existsSync(command)) continue;
      root = platform === "win32" ? join(dir, "node_modules", "papersearch") : dirname(dirname(realpathSync(command)));
      root = realpathSync(root);
    } catch {
      continue;
    }
    if (found.has(root)) continue;
    try {
      const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as { version?: unknown; bin?: unknown };
      // PaperSearch's own command, not another program's of the same name.
      if (!pkg.bin || typeof pkg.bin !== "object" || !("paper-search" in pkg.bin)) continue;
      found.set(root, { command, version: String(pkg.version ?? ""), root });
    } catch {
      // not a package
    }
  }
  return [...found.values()];
}

/** npm as the node running PaperSearch has it (its npm-cli.js beside it), else `npm` on the PATH. */
export function npmCommand(execPath = process.execPath, platform = process.platform): string[] {
  const cli = platform === "win32" ? join(dirname(execPath), "node_modules", "npm", "bin", "npm-cli.js")
    : join(dirname(execPath), "..", "lib", "node_modules", "npm", "bin", "npm-cli.js");
  return existsSync(cli) ? [execPath, cli] : [platform === "win32" ? "npm.cmd" : "npm"];
}

export type SelfInstall =
  | { ok: true; from: string; to: string }
  | { ok: false; code: string; message: string };

/**
 * The registries npm installs from, in turn ("" is npm's own setting): the user's when they set one, else npm's
 * registry or npmmirror, the faster first (mirrors.ts). The package's dependencies come from it too.
 */
async function npmRegistries(env: Record<string, string | undefined>, probe?: Probe, userRegistry?: string): Promise<string[]> {
  if (userRegistry ?? userNpmRegistry(env)) return [""];
  const order = await orderSources([
    { name: "npm", official: true, probeUrl: `${NPM_OFFICIAL}/papersearch/latest`, value: "" },
    { name: "npmmirror", official: false, probeUrl: `${NPM_MIRROR}/papersearch/latest`, value: NPM_MIRROR },
  ], mirrorMode(env), probe);
  return order.map((candidate) => candidate.value);
}

/**
 * The version ``checked`` found, installed over this one with npm (-g). An install that fails for any reason but
 * permissions is tried once more from the other registry.
 */
export async function installSelf(checked: Extract<SelfCheck, { ok: true }>, options: {
  source: UpdateSource;
  env?: Record<string, string | undefined>;
  npm?: string[];
  run?: (argv: string[]) => { status: number | null; stderr: string };
  get?: typeof axios.get;
  /** The GitHub login ("" for none); else this computer's. */
  githubToken?: string;
  /** gh's account list, when there is no login to read (githubLoginMissing). */
  ghStatus?: () => string;
  /** Where this copy is installed (globalPrefixOf): the new one goes there, not where the npm would put it. */
  prefix?: string;
  /** How fast a registry answers (mirrors.ts); without it npm's own registry comes first. */
  probe?: Probe;
  /** The registry the user set for npm ("" for none); read from npm's settings when not given. */
  userRegistry?: string;
}): Promise<SelfInstall> {
  const npm = options.npm ?? npmCommand();
  const run = options.run ?? ((argv: string[]) => {
    const done = spawnSync(argv[0], argv.slice(1), { encoding: "utf8", windowsHide: true, timeout: 600_000,
      shell: process.platform === "win32" && !argv[0].endsWith(".exe") && argv[0].endsWith(".cmd") });
    return { status: done.status, stderr: String(done.stderr ?? "") };
  });
  // A private install whose repository is behind the newest release updates to the repository's version (checkSelf).
  const version = checked.offered ?? checked.latest;
  let target = `papersearch@${version}`;
  let folder = "";
  try {
    if (options.source.kind === "github") {
      // The repository's own tarball, read with the login (npm cannot send one), kept as a file npm installs.
      const token = options.githubToken ?? githubToken(options.env ?? process.env);
      if (!token) return { ok: false, ...noLogin(options.ghStatus) };
      const { owner, repo, branch } = options.source;
      const response = await (options.get ?? axios.get)<ArrayBuffer>(
        `https://api.github.com/repos/${owner}/${repo}/tarball/${encodeURIComponent(branch ?? "main")}`,
        { timeout: 300_000, responseType: "arraybuffer", maxRedirects: 5, headers: githubHeaders(token, "application/vnd.github+json") });
      folder = mkdtempSync(join(tmpdir(), "papersearch-update-"));
      target = join(folder, `papersearch-${version}.tgz`);
      writeFileSync(target, Buffer.from(response.data));
    }
    const deniedBy = (stderr: string) => /EACCES|EPERM|permission denied/i.test(stderr);
    let done = { status: 1 as number | null, stderr: "" };
    for (const registry of await npmRegistries(options.env ?? process.env, options.probe, options.userRegistry)) {
      done = run([...npm, "install", "-g", ...(options.prefix ? ["--prefix", options.prefix] : []), "--no-audit", "--no-fund",
        ...(registry ? [`--registry=${registry}`] : []), target]);
      if (done.status === 0 || deniedBy(done.stderr)) break;
    }
    if (done.status !== 0) {
      const denied = deniedBy(done.stderr);
      return { ok: false, code: denied ? "npm_permission_denied" : "npm_install_failed",
        message: denied ? "没有权限更新全局安装的 PaperSearch，请在终端运行更新命令" : "更新 PaperSearch 出错" };
    }
    return { ok: true, from: checked.current, to: version };
  } catch {
    return { ok: false, code: "update_download_failed", message: "下载新版本出错，请稍后再试" };
  } finally {
    if (folder) rmSync(folder, { recursive: true, force: true });
  }
}
