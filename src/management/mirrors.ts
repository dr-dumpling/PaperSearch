/**
 * Where installs and updates download from (user, 2026-12-01): the official sources, or the mirrors in mainland China
 * when they are faster for this computer. The choice is a short speed test of each source, never the region or the
 * address. What the user set for npm, uv or pip is used as it is; a mirror that fails gives way to the official source.
 * PAPER_SEARCH_MIRROR: auto (the default), official (the official sources only), china (the mirrors first, no test).
 */
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export type MirrorMode = "auto" | "official" | "china";

export function mirrorMode(env: Record<string, string | undefined> = process.env): MirrorMode {
  const value = String(env.PAPER_SEARCH_MIRROR ?? "").trim().toLowerCase();
  return value === "official" || value === "china" ? value : "auto";
}

export const NPM_OFFICIAL = "https://registry.npmjs.org";
export const NPM_MIRROR = "https://registry.npmmirror.com";

/** A Python package index: its simple pages, and its files under the same paths as files.pythonhosted.org's. */
export interface PypiIndex { name: string; official: boolean; simple: string; files: string }
export const PYPI_INDEXES: readonly PypiIndex[] = [
  { name: "PyPI", official: true, simple: "https://pypi.org/simple", files: "https://files.pythonhosted.org/packages" },
  { name: "清华大学 PyPI 镜像", official: false, simple: "https://pypi.tuna.tsinghua.edu.cn/simple",
    files: "https://pypi.tuna.tsinghua.edu.cn/packages" },
  { name: "阿里云 PyPI 镜像", official: false, simple: "https://mirrors.aliyun.com/pypi/simple",
    files: "https://mirrors.aliyun.com/pypi/packages" },
];

/** python-build-standalone's releases, where uv downloads Python from (UV_PYTHON_INSTALL_MIRROR). */
export const PYTHON_MIRROR = { name: "npmmirror", url: "https://registry.npmmirror.com/-/binary/python-build-standalone" };

/** Bytes a second for the start of ``url``, or undefined: an error, or nothing done in time. */
export type Probe = (url: string) => Promise<number | undefined>;

/**
 * Reads up to ``bytes`` of ``url`` (a range request) for at most ``timeoutMs``: the speed of what arrived, also when
 * the time ran out first (a slow source is slow, not failed); undefined when nothing arrived. A smaller file is read whole.
 */
export function speedProbe(options: { fetch?: typeof globalThis.fetch; timeoutMs?: number; bytes?: number; now?: () => number } = {}): Probe {
  const get = options.fetch ?? fetch;
  const timeoutMs = options.timeoutMs ?? 5_000;
  const bytes = options.bytes ?? 1024 * 1024;
  const now = options.now ?? (() => performance.now());
  return async (url) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const start = now();
    let received = 0;
    const speed = () => (received ? received / (Math.max(now() - start, 1) / 1000) : undefined);
    try {
      const response = await get(url, { signal: controller.signal, redirect: "follow",
        headers: { Range: `bytes=0-${bytes - 1}` } });
      if (!response.ok || !response.body) return undefined;
      const reader = response.body.getReader();
      try {
        while (received < bytes) {
          const part = await reader.read();
          if (part.done) break;
          received += part.value.byteLength;
        }
      } finally { await reader.cancel().catch(() => {}); }
      return speed();
    } catch {
      return controller.signal.aborted ? speed() : undefined;
    } finally { clearTimeout(timer); }
  };
}

export interface Candidate<T> { name: string; official: boolean; probeUrl: string; value: T }

/**
 * The order to try the candidates in. official: the official ones only. china: the mirrors, then the official ones.
 * auto: all tested at once, the fastest first; those the test did not reach come last, official before mirrors.
 * Without a test (none given) the official ones come first, the mirrors after them in case those fail.
 */
export async function orderSources<T>(candidates: readonly Candidate<T>[], mode: MirrorMode, probe?: Probe): Promise<Candidate<T>[]> {
  const official = candidates.filter((c) => c.official);
  const mirrors = candidates.filter((c) => !c.official);
  if (mode === "official") return official;
  if (mode === "china") return [...mirrors, ...official];
  if (!probe) return [...official, ...mirrors];
  const speeds = await Promise.all(candidates.map((c) => probe(c.probeUrl).catch(() => undefined)));
  const tested = candidates.map((candidate, i) => ({ candidate, speed: speeds[i], i }));
  const reached = tested.filter((t) => t.speed !== undefined).sort((a, b) => b.speed! - a.speed! || a.i - b.i);
  const missed = tested.filter((t) => t.speed === undefined)
    .sort((a, b) => Number(b.candidate.official) - Number(a.candidate.official) || a.i - b.i);
  return [...reached, ...missed].map((t) => t.candidate);
}

function read(file: string | undefined): string {
  if (!file) return "";
  try { return readFileSync(file, "utf8"); } catch { return ""; }
}

/** The first value of ``key`` in an ini-like file's text ("key = value"; comments and quotes left out). */
function setting(text: string, key: string): string {
  const match = new RegExp(`^\\s*${key}\\s*=\\s*["']?([^"'\\s#;]+)`, "m").exec(text);
  return match?.[1] ?? "";
}

const bare = (url: string) => url.trim().replace(/\/+$/, "");

/** The npm registry the user set (npm's environment or ~/.npmrc); "" for none, or npm's own. Only that line is read. */
export function userNpmRegistry(env: Record<string, string | undefined> = process.env, home: string = homedir()): string {
  const fromEnv = env.npm_config_registry ?? env.NPM_CONFIG_REGISTRY;
  const value = bare(fromEnv ?? setting(read(env.npm_config_userconfig || env.NPM_CONFIG_USERCONFIG || join(home, ".npmrc")), "registry"));
  return value && value !== NPM_OFFICIAL ? value : "";
}

function uvConfigFiles(env: Record<string, string | undefined>, home: string, platform: NodeJS.Platform): string[] {
  if (env.UV_CONFIG_FILE) return [env.UV_CONFIG_FILE];
  return platform === "win32"
    ? [env.APPDATA && join(env.APPDATA, "uv", "uv.toml"), env.PROGRAMDATA && join(env.PROGRAMDATA, "uv", "uv.toml")]
      .filter((f): f is string => Boolean(f))
    : [join(env.XDG_CONFIG_HOME || join(home, ".config"), "uv", "uv.toml"), "/etc/uv/uv.toml"];
}

function pipConfigFiles(env: Record<string, string | undefined>, home: string, platform: NodeJS.Platform): string[] {
  if (env.PIP_CONFIG_FILE) return [env.PIP_CONFIG_FILE];
  if (platform === "win32") {
    return [env.APPDATA && join(env.APPDATA, "pip", "pip.ini"), join(home, "pip", "pip.ini")].filter((f): f is string => Boolean(f));
  }
  return [
    ...(platform === "darwin" ? [join(home, "Library", "Application Support", "pip", "pip.conf")] : []),
    join(env.XDG_CONFIG_HOME || join(home, ".config"), "pip", "pip.conf"), join(home, ".pip", "pip.conf"), "/etc/pip.conf",
  ];
}

/**
 * The Python package index the user set. ``uv``: uv's own settings (its environment, uv.toml), which uv reads by
 * itself; nothing is to be set then. ``pip``: pip's (PIP_INDEX_URL, pip.conf), which uv does not read, so it is
 * given to uv; "" for none.
 */
export function userPythonIndex(
  env: Record<string, string | undefined> = process.env, home: string = homedir(), platform: NodeJS.Platform = process.platform,
): { uv: boolean; pip: string } {
  const uv = ["UV_INDEX_URL", "UV_DEFAULT_INDEX", "UV_INDEX"].some((key) => env[key]?.trim())
    || uvConfigFiles(env, home, platform).some((file) => /^\s*(?:index-url|default-index)\s*=|^\s*\[\[index\]\]/m.test(read(file)));
  if (uv) return { uv: true, pip: "" };
  const pip = env.PIP_INDEX_URL?.trim() || pipConfigFiles(env, home, platform).map((file) => setting(read(file), "index-url")).find(Boolean) || "";
  return { uv: false, pip: bare(pip) };
}

/** Whether the user set where uv downloads Python from (UV_PYTHON_INSTALL_MIRROR, or uv.toml's python-install-mirror). */
export function userPythonMirror(
  env: Record<string, string | undefined> = process.env, home: string = homedir(), platform: NodeJS.Platform = process.platform,
): boolean {
  return Boolean(env.UV_PYTHON_INSTALL_MIRROR?.trim())
    || uvConfigFiles(env, home, platform).some((file) => /^\s*python-install-mirror\s*=/m.test(read(file)));
}
