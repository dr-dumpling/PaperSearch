import * as dotenv from "dotenv";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from "fs";
import { dirname, join } from "path";
import { homedir } from "os";

export const CONFIG_KEYS = [
  "SCIVERSE_API_TOKEN",
  "SEMANTIC_SCHOLAR_API_KEY",
  "PAPER_SEARCH_UNPAYWALL_EMAIL",
  "UNPAYWALL_EMAIL",
  "CORE_API_KEY",
  "CORE_MAX_RESULTS_CAP",
  "WOS_API_KEY",
  "WOS_API_VERSION",
  "PUBMED_API_KEY",
  "NCBI_EMAIL",
  "NCBI_TOOL",
  "ELSEVIER_API_KEY",
  "ELSEVIER_INSTTOKEN",
  "IEEE_API_KEY",
  "EASYSCHOLAR_KEY",
  "SPRINGER_API_KEY",
  "SPRINGER_OPENACCESS_API_KEY",
  "CROSSREF_MAILTO",
  "OPENALEX_API_KEY",
  "PAPER_SEARCH_SCHOOL_ENABLED",
  "PAPER_SEARCH_SCHOOL_EXECUTABLE",
  "PAPER_SEARCH_SCHOOL_DECLINED",
  "PAPER_SEARCH_SCHOOL_AUTO_UPDATE",
  "PAPER_SEARCH_SKILL_AUTO_UPDATE",
  "PAPER_SEARCH_UPDATE_NOTIFY",
  // Where installs and updates download from: auto (the faster of the official sources and the mirrors in China),
  // official, or china (src/management/mirrors.ts).
  "PAPER_SEARCH_MIRROR",
  // Zotero's local key for writing, given by Zotero's own dialog and saved by PaperSearch (never typed by the user).
  "ZOTERO_LOCAL_KEY",
  // Supplementary files saved into Zotero with the paper: on unless "false" (the settings window's switch).
  "PAPER_SEARCH_ZOTERO_SUPPLEMENTS",
  // The journal's impact factor and zone and the citations written into each item: on only when "true"; the zone's
  // table (jcr, cas_upgraded, cas_base, xr); the field each goes into (the settings window's Zotero page).
  "PAPER_SEARCH_ZOTERO_METRICS",
  "PAPER_SEARCH_ZOTERO_ZONE",
  "PAPER_SEARCH_ZOTERO_IMPACT_FIELD",
  "PAPER_SEARCH_ZOTERO_ZONE_FIELD",
  "PAPER_SEARCH_ZOTERO_CITATIONS_FIELD",
  "DEFAULT_DOWNLOAD_PATH",
  "HTTP_PROXY",
  "HTTPS_PROXY",
  "GOOGLE_SCHOLAR_PROXY_URL",
  "SCHOLAR_RATE_LIMIT_RPS",
  "SCHOLAR_MAX_RETRIES",
  "SCHOLAR_TIMEOUT_MS",
] as const;

export type ConfigKey = (typeof CONFIG_KEYS)[number];

/** Keys PaperSearch saves by itself: the user is never asked to type them (`setup --all` leaves them out). */
export const PROGRAM_KEPT_KEYS: ReadonlySet<ConfigKey> = new Set<ConfigKey>(["ZOTERO_LOCAL_KEY"]);

/**
 * School subscription downloads were named for CARSI, the first federation they
 * supported, before 0.6.1. Their old keys are still read, from the config file and
 * the environment, and taken as the new ones; the new key wins when both are set.
 */
export const LEGACY_CONFIG_KEYS: Readonly<Record<string, ConfigKey>> = {
  PAPER_SEARCH_CARSI_ENABLED: "PAPER_SEARCH_SCHOOL_ENABLED",
  PAPER_SEARCH_CARSI_EXECUTABLE: "PAPER_SEARCH_SCHOOL_EXECUTABLE",
  PAPER_SEARCH_CARSI_DECLINED: "PAPER_SEARCH_SCHOOL_DECLINED",
  PAPER_SEARCH_CARSI_AUTO_UPDATE: "PAPER_SEARCH_SCHOOL_AUTO_UPDATE",
};

/**
 * Keys nothing read (settings audit, 2026-12-11): no longer kept. A config file that still has them is rewritten without
 * them (migrateLegacyConfigFile); `config set` refuses them as it does any other unknown key.
 */
export const RETIRED_CONFIG_KEYS: ReadonlySet<string> = new Set(["LOG_LEVEL", "MAX_FILE_SIZE_MB", "RATE_LIMIT_REQUESTS_PER_MINUTE",
  "RATE_LIMIT_BURST",
  // OpenAIRE is searched without a key (the user, 2026-12-11).
  "OPENAIRE_API_KEY"]);

/** A key as the user or an older Skill names it: the old names give the new keys. */
export function canonicalConfigKey(key: string): string {
  return LEGACY_CONFIG_KEYS[key] ?? key;
}

/** Old keys in the environment set the new ones this process reads, unless those are set. */
export function applyLegacyEnvironment(env: NodeJS.ProcessEnv = process.env): void {
  for (const [legacy, key] of Object.entries(LEGACY_CONFIG_KEYS)) {
    if (env[key] === undefined && env[legacy] !== undefined) env[key] = env[legacy];
  }
}

/** Rewrites a config file that still has old keys with the new ones, and without the retired ones; true when it did. */
export function migrateLegacyConfigFile(): boolean {
  const filePath = getConfigPath();
  if (!existsSync(filePath)) return false;
  const parsed = parseConfigFile(filePath);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return false;
  if (!Object.keys(parsed).some((key) => key in LEGACY_CONFIG_KEYS || RETIRED_CONFIG_KEYS.has(key))) return false;
  writeUserConfig(readUserConfig());
  return true;
}

export interface ConfigEntry {
  key: string;
  configured: boolean;
  source: "environment" | "user_config" | "missing";
  value: string;
  /**
   * The shell's environment sets it, over another value saved in the config file (the settings window's, `config set`):
   * that one, masked. The environment's still wins, so a change made in the window does not take effect (settings audit,
   * 2026-12-11).
   */
  savedButOverridden?: string;
}

const CONFIG_KEY_SET = new Set<string>(CONFIG_KEYS);
const APPLIED_FROM_USER_CONFIG = new Map<
  string,
  { configPath: string; value: string }
>();

export function getConfigPath(): string {
  if (process.env.PAPER_SEARCH_CONFIG_FILE)
    return process.env.PAPER_SEARCH_CONFIG_FILE;
  const configDir =
    process.env.PAPER_SEARCH_CONFIG_DIR ||
    join(homedir(), ".config", "paper-search-cli");
  return join(configDir, "config.json");
}

export function readUserConfig(): Record<string, string> {
  const filePath = getConfigPath();
  if (!existsSync(filePath)) return {};

  const parsed = parseConfigFile(filePath);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw configError(`Config file is not a JSON object: ${filePath}. ${CONFIG_FIX_HINT}`);
  }

  const config: Record<string, string> = {};
  const entries = parsed as Record<string, unknown>;
  for (const [key, value] of Object.entries(entries)) {
    const name = canonicalConfigKey(key);
    // An old key gives its new one only when the file does not have the new one.
    if (name !== key && name in entries) continue;
    if (CONFIG_KEY_SET.has(name) && value !== undefined && value !== null) {
      config[name] = String(value);
    }
  }
  return config;
}

/**
 * Keys in the config file in the school backend's style (lower case, browser_backend, school_name): never
 * PaperSearch's, whose keys are upper case. They are there when the backend was run with SCHOOL_DATA_DIR at this
 * folder (2026-12-05); PaperSearch ignores them, and its next write of the file leaves them out.
 */
export function foreignUserConfigKeys(): string[] {
  const filePath = getConfigPath();
  if (!existsSync(filePath)) return [];
  try {
    const parsed = parseConfigFile(filePath);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return [];
    return Object.keys(parsed).filter((key) => /^[a-z][a-z0-9_]*$/.test(key));
  } catch {
    return []; // a broken file is reported where it is read
  }
}

const CONFIG_FIX_HINT =
  'Fix it by hand so it holds one object of "KEY": "value" pairs with nothing after the closing brace, ' +
  "or rename it and run `paper-search setup` to create a new one.";

/**
 * Parse the user config. A UTF-8 BOM (which Windows editors add) is allowed.
 * A broken file names its path and the line and column; the parser's own
 * message is left out because it can quote the file, keys included.
 */
function parseConfigFile(filePath: string): unknown {
  const text = readFileSync(filePath, "utf8").replace(/^\uFEFF/, "");
  try {
    return JSON.parse(text);
  } catch (error) {
    const position = /position (\d+)/.exec(String((error as Error)?.message));
    const where = position ? ` (${lineAndColumn(text, Number(position[1]))})` : "";
    throw configError(`Config file is not valid JSON${where}: ${filePath}. ${CONFIG_FIX_HINT}`);
  }
}

/** `CONFIG_INVALID`: the CLI reports it as is, without a provider diagnostic. */
function configError(message: string): Error {
  return Object.assign(new Error(message), { code: "CONFIG_INVALID" });
}

function lineAndColumn(text: string, offset: number): string {
  const before = text.slice(0, offset).split("\n");
  return `line ${before.length}, column ${before[before.length - 1].length + 1}`;
}

export function isConfigTrue(key: ConfigKey): boolean {
  return effectiveConfigValue(key, readUserConfig()).value === "true";
}

export function getConfigValue(key: ConfigKey): string {
  return effectiveConfigValue(key, readUserConfig()).value;
}

/** Resolve once at task start; GUI edits share the CLI config, not a second preference. */
export function resolveDownloadPath(explicit?: string): string {
  if (explicit?.trim()) return explicit;
  const config = readUserConfig();
  const applied = APPLIED_FROM_USER_CONFIG.get("DEFAULT_DOWNLOAD_PATH");
  const inherited = applied?.configPath === getConfigPath()
    && applied.value === process.env.DEFAULT_DOWNLOAD_PATH;
  const value = (inherited ? config.DEFAULT_DOWNLOAD_PATH
    : process.env.DEFAULT_DOWNLOAD_PATH ?? config.DEFAULT_DOWNLOAD_PATH)?.trim();
  // None set: the PaperSearch folder in the Downloads folder (user, 2026-12-01), from each system's home folder;
  // the settings window shows the same (school/paper_search_school/settings/download_directory.py). It was ./downloads.
  if (!value) return join(homedir(), "Downloads", "PaperSearch");
  return value === "~" ? homedir() : value.startsWith("~/") || value.startsWith("~\\")
    ? join(homedir(), value.slice(2)) : value;
}

/** The folder one download run saves into: a new `<YYYYMMDD-HHmmss>_PaperSearchDownload` inside the download
 * folder, so the papers of different runs are not mixed (user, 2026-11-11). The steps of the run get this path
 * and keep it. */
export function runDownloadFolder(explicit?: string, now: Date = new Date()): string {
  const p = (n: number) => String(n).padStart(2, "0");
  const stamp = `${now.getFullYear()}${p(now.getMonth() + 1)}${p(now.getDate())}-${p(now.getHours())}${p(now.getMinutes())}${p(now.getSeconds())}`;
  return join(resolveDownloadPath(explicit), `${stamp}_PaperSearchDownload`);
}

export function writeUserConfig(config: Record<string, string>): string {
  const filePath = getConfigPath();
  mkdirSync(dirname(filePath), { recursive: true });
  writeFileSync(filePath, `${JSON.stringify(config, null, 2)}\n`, {
    mode: 0o600,
  });
  chmodSync(filePath, 0o600);
  return filePath;
}

export function initUserConfig(force = false): {
  path: string;
  created: boolean;
} {
  const filePath = getConfigPath();
  if (existsSync(filePath) && !force) {
    chmodSync(filePath, 0o600);
    return { path: filePath, created: false };
  }
  writeUserConfig({});
  return { path: filePath, created: true };
}

export function setUserConfigValue(
  name: string,
  value: string,
): Record<string, string> {
  const key = canonicalConfigKey(name);
  assertConfigKey(key);
  const config = readUserConfig();
  config[key] = value;
  writeUserConfig(config);
  followConfigWrite(key, value);
  return config;
}

export function unsetUserConfigValue(name: string): Record<string, string> {
  const key = canonicalConfigKey(name);
  assertConfigKey(key);
  const config = readUserConfig();
  delete config[key];
  writeUserConfig(config);
  followConfigWrite(key, undefined);
  return config;
}

/**
 * A value this process copied from the config file (loadUserConfigIntoEnv)
 * follows a later write of that file; a value the environment set itself still
 * wins. Without it, setup reported the institutional extension disabled right
 * after installing it: the copy said false (review 2026-11-02).
 */
function followConfigWrite(key: string, value: string | undefined): void {
  const applied = APPLIED_FROM_USER_CONFIG.get(key);
  if (
    !applied ||
    applied.configPath !== getConfigPath() ||
    process.env[key] !== applied.value
  ) {
    return;
  }
  if (value === undefined) {
    delete process.env[key];
    APPLIED_FROM_USER_CONFIG.delete(key);
    return;
  }
  process.env[key] = value;
  APPLIED_FROM_USER_CONFIG.set(key, { configPath: applied.configPath, value });
}

export function importEnvFile(filePath: string): {
  path: string;
  imported: string[];
} {
  if (!existsSync(filePath)) throw new Error(`Env file not found: ${filePath}`);
  const parsed = dotenv.parse(readFileSync(filePath));
  const config = readUserConfig();
  const imported: string[] = [];

  for (const [name, value] of Object.entries(parsed)) {
    const key = canonicalConfigKey(name);
    if (!CONFIG_KEY_SET.has(key)) continue;
    config[key] = value;
    imported.push(key);
  }

  writeUserConfig(config);
  return { path: getConfigPath(), imported };
}

export function loadUserConfigIntoEnv(): string[] {
  const config = readUserConfig();
  const configPath = getConfigPath();
  const applied: string[] = [];

  for (const [key, value] of Object.entries(config)) {
    if (process.env[key] !== undefined) continue;
    process.env[key] = value;
    APPLIED_FROM_USER_CONFIG.set(key, { configPath, value });
    applied.push(key);
  }

  return applied;
}

export function listConfigEntries(includeMissing = false): ConfigEntry[] {
  const config = readUserConfig();
  return CONFIG_KEYS.map((key) => {
    const { value, source } = effectiveConfigValue(key, config);
    const saved = config[key];

    return {
      key,
      configured: Boolean(value),
      source,
      value: value ? maskValue(key, value) : "",
      ...(source === "environment" && saved !== undefined && saved !== value ? { savedButOverridden: maskValue(key, saved) || '""' } : {}),
    };
  }).filter((entry) => includeMissing || entry.configured);
}

/** The keys whose saved value the shell's environment overrides (ConfigEntry.savedButOverridden). */
export function environmentOverrides(): ConfigEntry[] {
  return listConfigEntries(true).filter((entry) => entry.savedButOverridden !== undefined);
}

/** What doctor, `config get` and `settings` say of them: one sentence naming the keys; undefined when there are none. */
export function environmentOverridesSaid(keys: string[]): string | undefined {
  return keys.length
    ? `The shell environment sets ${keys.join(", ")}, over the value saved in the config file (the settings window's): `
      + "the environment's is used, and a change in the settings window does not take effect until it is unset there."
    : undefined;
}

function effectiveConfigValue(
  key: ConfigKey,
  config: Record<string, string>,
): Pick<ConfigEntry, "source" | "value"> {
  const environmentValue = process.env[key];
  if (environmentValue !== undefined) {
    const provenance = APPLIED_FROM_USER_CONFIG.get(key);
    const source =
      provenance?.configPath === getConfigPath() &&
      provenance.value === environmentValue &&
      config[key] === environmentValue
        ? "user_config"
        : "environment";
    return { value: environmentValue, source };
  }
  if (config[key] !== undefined) {
    return { value: config[key], source: "user_config" };
  }
  return { value: "", source: "missing" };
}

export function maskValue(key: string, value: string): string {
  if (!value) return "";
  if (
    key === "GOOGLE_SCHOLAR_PROXY_URL" ||
    key === "HTTP_PROXY" ||
    key === "HTTPS_PROXY"
  ) {
    return "***configured***";
  }
  if (key.toLowerCase().includes("email") || value.includes("@")) {
    const [name, domain] = value.split("@");
    if (!domain) return "***";
    return `${name.slice(0, 2)}***@${domain}`;
  }
  if (value.length <= 8) return "***";
  return `${value.slice(0, 4)}...${value.slice(-4)}`;
}

export function assertConfigKey(key: string): asserts key is ConfigKey {
  if (!CONFIG_KEY_SET.has(key)) {
    throw new Error(
      `Unsupported config key: ${key}. Run "paper-search config keys" to list supported keys.`,
    );
  }
}
