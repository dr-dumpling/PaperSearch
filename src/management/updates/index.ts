import { mkdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { randomUUID } from "node:crypto";
import { paperSearchDataRoot } from "../skills/autoSync.js";
import { mirrorMode, NPM_MIRROR, NPM_OFFICIAL, userNpmRegistry, type MirrorMode } from "../mirrors.js";
import { changesFor, mergeSummaries, RELEASES, summariesOf, type ReleaseSummary } from "./releaseNotes.js";

const DAY = 24 * 60 * 60 * 1000;
const RETRY = 60 * 60 * 1000;
// npm's answer took 1.52 s on a Mac, past the 1.5 s once allowed: every check failed and no
// reminder came for days (2026-11-16). A check alongside a command waits 5 s, one asked for 10 s.
const BACKGROUND_TIMEOUT = 5_000;
const MANUAL_TIMEOUT = 10_000;
// Every install's 完整说明, the private one's too (user, 2026-12-01: the Releases, not the CHANGELOG).
export const RELEASE_NOTES = RELEASES;
const REGISTRIES = [NPM_OFFICIAL, NPM_MIRROR];

interface Version { parts: number[]; prerelease: boolean }
function version(value: string): Version | undefined {
  const match = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/.exec(value);
  if (!match) return undefined;
  const parts = match.slice(1, 4).map(Number);
  return parts.every(Number.isSafeInteger) ? { parts, prerelease: Boolean(match[4]) } : undefined;
}

/** Only recommend stable releases. A newer local prerelease is never downgraded. */
export function compareStableRelease(current: string, latest: string): number | undefined {
  const installed = version(current), published = version(latest);
  if (!installed || !published || published.prerelease) return undefined;
  for (let i = 0; i < 3; i += 1) {
    if (published.parts[i] !== installed.parts[i]) return Math.sign(published.parts[i] - installed.parts[i]);
  }
  return installed.prerelease ? 1 : 0;
}

/**
 * Upgrade the installation being used, including temporary npx and local installs. ``registry``: npmmirror when the
 * version came from it (npm's own registry slower or not answering) and the user set no registry of their own.
 */
export function upgradeCommand(latest: string, packageRoot = "", registry = ""): string {
  const path = packageRoot.replace(/\\/g, "/").toLowerCase();
  const flag = registry && registry !== NPM_OFFICIAL ? ` --registry=${registry}` : "";
  if (path.includes("/_npx/")) return `npx${flag} papersearch@${latest}`;
  if (path.includes("/pnpm/") || path.includes("/.pnpm/")) {
    return `pnpm add${/\/global\//.test(path) ? " -g" : ""} papersearch@${latest}${flag}`;
  }
  if (path.includes("/yarn/global/")) return `yarn global add papersearch@${latest}${flag}`;
  const local = path.includes("/node_modules/") && !/\/(lib|npm)\/node_modules\//.test(path);
  return `npm install${local ? "" : " -g"} papersearch@${latest}${flag}`;
}

/** notifiedAt: when a reminder was last printed (none for 24 h after one, user 2026-11-16). */
/** registry: the one ``latest`` came from (npm's own unless npmmirror answered first). */
interface Cache { schemaVersion: 1; checkedAt: number; latest?: string; latestCheckedAt?: number; registry?: string; notifiedAt?: number }
/** A version and the registry that gave it, with the versions' one-sentence notes its package.json has (releaseNotes.ts). */
export interface LatestAnswer { version: string; registry: string; summaries?: ReleaseSummary[] }
export interface UpdateOptions {
  current: string;
  packageRoot?: string;
  dataRoot?: string;
  now?: () => number;
  queryLatest?: (signal: AbortSignal) => Promise<string | LatestAnswer>;
  /** The registry the user set for npm ("" for none); read from npm's settings when not given. */
  userRegistry?: string;
  /** The installed package's own one-sentence notes, for the versions the registry's answer does not have. */
  summaries?: ReleaseSummary[];
}
export interface UpdateResult {
  ok: boolean;
  currentVersion: string;
  latestVersion: string | null;
  updateAvailable: boolean | null;
  status: "update_available" | "up_to_date" | "newer_than_registry" | "unavailable";
  source: "npm";
  checkedAt: string | null;
  upgradeCommand?: string;
  releaseNotesUrl: string;
  /** What changed: each version after the installed one up to the newest (at most five), or the installed one. */
  changes?: ReleaseSummary[];
}

function cacheFile(options: UpdateOptions): string {
  return join(options.dataRoot ?? paperSearchDataRoot(), "update-check.json");
}
function readCache(options: UpdateOptions, now: number): Cache | undefined {
  try {
    const file = cacheFile(options);
    if (statSync(file).size > 16 * 1024) return undefined;
    const data = JSON.parse(readFileSync(file, "utf8")) as Cache;
    if (data.schemaVersion !== 1 || !Number.isFinite(data.checkedAt) || data.checkedAt <= 0 || data.checkedAt > now + 60_000) return undefined;
    if (data.latest !== undefined && (typeof data.latest !== "string" || compareStableRelease("0.0.0", data.latest) === undefined ||
        !Number.isFinite(data.latestCheckedAt) || Number(data.latestCheckedAt) > now + 60_000 || Number(data.latestCheckedAt) <= 0)) return undefined;
    if (data.notifiedAt !== undefined && (!Number.isFinite(data.notifiedAt) || data.notifiedAt <= 0 || data.notifiedAt > now + 60_000)) return undefined;
    if (data.registry !== undefined && !REGISTRIES.includes(data.registry)) delete data.registry;
    return data;
  } catch { return undefined; } // Optional cache: missing/corrupt files never break a paper command.
}
function saveCache(options: UpdateOptions, data: Cache): void {
  const target = cacheFile(options);
  const temp = `${target}.${randomUUID()}.tmp`;
  try {
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(temp, JSON.stringify(data), { mode: 0o600, flag: "wx" });
    renameSync(temp, target);
  } catch { /* Optional cache; read-only homes still allow the original command. */ }
  finally { try { unlinkSync(temp); } catch { /* Already renamed or never created. */ } }
}

/** A fixed public endpoint (npm's registry or npmmirror), no credentials, bounded response and no redirects. */
export async function queryLatestFrom(registry: string, signal: AbortSignal): Promise<string> {
  return (await queryManifestFrom(registry, signal)).version;
}

/** The newest version's package.json as the registry has it: its version, and the one-sentence notes it carries. */
async function queryManifestFrom(registry: string, signal: AbortSignal): Promise<{ version: string; summaries: ReleaseSummary[] }> {
  const response = await fetch(`${registry}/papersearch/latest`, { signal, redirect: "error", headers: { Accept: "application/json" } });
  if (!response.ok || !response.body) throw new Error("registry_unavailable");
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const part = await reader.read();
      if (part.done) break;
      size += part.value.byteLength;
      if (size > 128 * 1024) throw new Error("registry_response_too_large");
      chunks.push(part.value);
    }
  } finally { await reader.cancel().catch(() => {}); }
  const data = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  if (data.name !== "papersearch" || typeof data.version !== "string" || data.deprecated ||
      compareStableRelease("0.0.0", data.version) === undefined || typeof data.dist?.tarball !== "string" ||
      !data.dist.tarball.startsWith(`${registry}/papersearch/-/`)) {
    throw new Error("invalid_registry_metadata");
  }
  return { version: data.version, summaries: summariesOf(data) };
}

/**
 * The newest stable version. auto: npm's registry and npmmirror asked at once, the first valid answer (one of them
 * may be slow or unreachable); official: npm's only; china: npmmirror, then npm's.
 */
export async function queryLatestAnswer(signal: AbortSignal, mode: MirrorMode = mirrorMode()): Promise<LatestAnswer> {
  const ask = (registry: string) => queryManifestFrom(registry, signal)
    .then(({ version, summaries }): LatestAnswer => ({ version, registry, ...(summaries.length ? { summaries } : {}) }));
  if (mode === "auto") {
    try { return await Promise.any(REGISTRIES.map(ask)); }
    catch (error) { throw (error as AggregateError).errors?.[0] ?? error; }
  }
  const order = mode === "official" ? [NPM_OFFICIAL] : [NPM_MIRROR, NPM_OFFICIAL];
  let last: unknown;
  for (const registry of order) {
    try { return await ask(registry); } catch (error) { last = error; }
  }
  throw last;
}

export async function queryLatestStable(signal: AbortSignal): Promise<string> {
  return (await queryLatestAnswer(signal)).version;
}

function resultFor(options: UpdateOptions, latest: string, checkedAt: number, registry = NPM_OFFICIAL,
  summaries: ReleaseSummary[] = []): UpdateResult {
  const compared = compareStableRelease(options.current, latest);
  if (compared === undefined) return unavailable(options);
  // npmmirror only when it gave the version and the user's npm has no registry of its own (which npm then uses).
  const flag = registry !== NPM_OFFICIAL && !(options.userRegistry ?? userNpmRegistry()) ? registry : "";
  return { ok: true, currentVersion: options.current, latestVersion: latest,
    updateAvailable: compared > 0, status: compared > 0 ? "update_available" : compared < 0 ? "newer_than_registry" : "up_to_date",
    source: "npm", checkedAt: new Date(checkedAt).toISOString(),
    ...(compared > 0 ? { upgradeCommand: upgradeCommand(latest, options.packageRoot, flag) } : {}), releaseNotesUrl: RELEASE_NOTES,
    changes: changesFor(mergeSummaries(summaries, options.summaries ?? []), options.current, latest) };
}
function unavailable(options: UpdateOptions): UpdateResult {
  return { ok: false, currentVersion: options.current, latestVersion: null, updateAvailable: null,
    status: "unavailable", source: "npm", checkedAt: null, releaseNotesUrl: RELEASE_NOTES };
}

function startCheck(options: UpdateOptions, timeoutMs: number) {
  const now = options.now ?? Date.now;
  const old = readCache(options, now());
  const controller = new AbortController();
  let stopped = false;
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const done = (async (): Promise<UpdateResult> => {
    try {
      const answer = await (options.queryLatest ?? queryLatestAnswer)(controller.signal);
      const { version: latest, registry, summaries } = typeof answer === "string"
        ? { version: answer, registry: NPM_OFFICIAL, summaries: undefined } : answer;
      if (stopped) return unavailable(options);
      const checkedAt = now();
      const result = resultFor(options, latest, checkedAt, registry, summaries);
      const found: Cache = { ...old, schemaVersion: 1, checkedAt, latest, latestCheckedAt: checkedAt, registry };
      if (registry === NPM_OFFICIAL) delete found.registry; // npm's own, as caches before npmmirror have it
      saveCache(options, result.ok ? found : { ...old, schemaVersion: 1, checkedAt });
      return result;
    } catch {
      // A failed or timed-out request waits before the next one. A request cut
      // short by stop() is no attempt: counting it hid the reminder from every
      // command quicker than the registry's answer, for a day after another (2026-11-08).
      if (!stopped) saveCache(options, { ...old, schemaVersion: 1, checkedAt: now() });
      return unavailable(options); // Optional network errors never change a paper result.
    } finally { clearTimeout(timer); }
  })();
  return { done, stop() { stopped = true; controller.abort(); clearTimeout(timer); } };
}

export async function checkForUpdate(options: UpdateOptions): Promise<UpdateResult> {
  const check = startCheck(options, MANUAL_TIMEOUT);
  try { return await check.done; }
  finally { check.stop(); }
}

export function renderUpdateNotice(result: UpdateResult): string {
  return `PaperSearch update available: ${result.currentVersion} → ${result.latestVersion}\n` +
    `Run: ${result.upgradeCommand}\n`;
}

/**
 * Runs alongside the original command. finish() at command completion lets a
 * check still under way end within its own timeout (at most once a day), so a
 * quick command (journal-metrics, doctor) still gets the reminder; stop() cancels.
 *
 * A command tells a newer version once, then none for 24 h (user, 2026-11-16; it came
 * with every command); nothing is told without a command. A newer version once found is
 * told so until the update, also when npm does not answer later: a Mac whose checks all
 * timed out went days without one.
 */
export function beginUpdateNotification(options: UpdateOptions & {
  enabled: boolean; allowNetwork: boolean; write: (text: string) => void;
}): { stop(): void; done: Promise<void>; finish(): Promise<void> } {
  const idle = { stop() {}, done: Promise.resolve(), finish: () => Promise.resolve() };
  if (!options.enabled || !version(options.current)) return idle;
  const now = (options.now ?? Date.now)();
  const cached = readCache(options, now);
  let printed = false;
  const notify = (result: UpdateResult) => {
    if (printed || !result.ok || !result.updateAvailable) return;
    const at = (options.now ?? Date.now)();
    const seen = readCache(options, at);
    if (seen?.notifiedAt && at - seen.notifiedAt < DAY) return;
    printed = true;
    options.write(renderUpdateNotice(result));
    saveCache(options, { ...(seen ?? { checkedAt: at }), schemaVersion: 1, notifiedAt: at });
  };
  if (cached?.latest && cached.latestCheckedAt) {
    notify(resultFor(options, cached.latest, cached.latestCheckedAt, cached.registry));
  }
  const successful = cached?.latestCheckedAt === cached?.checkedAt && Boolean(cached?.latest);
  if (!options.allowNetwork || (cached && now - cached.checkedAt < (successful ? DAY : RETRY))) return idle;
  const check = startCheck(options, BACKGROUND_TIMEOUT);
  const done = check.done.then(notify);
  return { stop: check.stop, done, finish: () => done };
}
