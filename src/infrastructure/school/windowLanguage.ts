import { execFileSync } from "child_process";
import { existsSync, readFileSync } from "fs";
import { join } from "path";
import { resolveDefaultSchoolProfileDir } from "./SchoolBackendClient.js";

/** The windows' languages, as the backend lists them (school/paper_search_school/ui/i18n.py's LANGUAGES). */
export const WINDOW_LANGUAGES = ["zh", "zh-Hant", "en", "ja", "ko", "fr"] as const;
export type WindowLanguage = (typeof WINDOW_LANGUAGES)[number];
/** The windows' language when the system's is none of theirs. */
export const FALLBACK_LANGUAGE: WindowLanguage = "en";

export const isWindowLanguage = (value: unknown): value is WindowLanguage => (WINDOW_LANGUAGES as readonly unknown[]).includes(value);

/** Chinese of these regions is written in traditional characters when its script is not named. */
const TRADITIONAL_REGIONS = new Set(["tw", "hk", "mo"]);
const LANGUAGES: ReadonlyMap<string, WindowLanguage> = new Map<string, WindowLanguage>([["en", "en"], ["ja", "ja"], ["ko", "ko"], ["fr", "fr"]]);

/**
 * The windows' language for a locale's name ("zh-Hans-CN", "zh_TW.UTF-8", "fr-CA"): Chinese by its script, else by
 * its region (Taiwan, Hong Kong and Macao traditional); undefined for another language or none ("C", ""). As the
 * backend's settings/system_language.py; both are checked against school/tests/fixtures/system_languages.json.
 */
export function languageOf(locale: string | undefined): WindowLanguage | undefined {
  const parts = String(locale ?? "").trim().split(/[.@]/, 1)[0].replace(/_/g, "-").toLowerCase().split("-").filter(Boolean);
  if (!parts.length) return undefined;
  if (parts[0] === "zh") {
    const rest = parts.slice(1);
    if (rest.includes("hant") || rest.includes("cht")) return "zh-Hant";
    if (rest.includes("hans") || rest.includes("chs")) return "zh";
    return rest.some((part) => TRADITIONAL_REGIONS.has(part)) ? "zh-Hant" : "zh";
  }
  return LANGUAGES.get(parts[0]);
}

/** What a command printed; undefined when it could not run, failed or took too long. */
export type Run = (file: string, args: string[]) => string | undefined;
const runQuietly: Run = (file, args) => {
  try {
    return execFileSync(file, args, { encoding: "utf8", timeout: 5_000, windowsHide: true, stdio: ["ignore", "pipe", "ignore"] });
  } catch {
    return undefined;  // not there, refused or failed: the next place says it
  }
};

/** The first entry of an array as ``defaults read`` prints it: `(\n    "en-CN",\n    "zh-Hans-CN"\n)`. */
export function firstListed(text: string): string {
  for (const line of text.split(/\r?\n/)) {
    const entry = line.trim().replace(/,$/, "").trim().replace(/^"|"$/g, "");
    if (entry && entry !== "(" && entry !== ")") return entry;
  }
  return "";
}

/** The first name of a value as ``reg query`` prints it: `    PreferredUILanguages    REG_MULTI_SZ    zh-CN\0en-US`. */
export function registryFirst(text: string, name: string): string {
  for (const line of text.split(/\r?\n/)) {
    const found = line.match(/^\s*(\S+)\s+REG_\w+\s+(.*)$/);
    if (found && found[1].toLowerCase() === name.toLowerCase()) return found[2].split("\\0")[0].trim();
  }
  return "";
}

/** Where macOS keeps AppleLanguages: the user's settings, else the computer's (set when it was installed). */
const MAC_DOMAINS = ["-g", "/Library/Preferences/.GlobalPreferences"];
const macLocale = (run: Run): string => {
  for (const domain of MAC_DOMAINS) {
    const found = firstListed(run("/usr/bin/defaults", ["read", domain, "AppleLanguages"]) ?? "");
    if (found) return found;
  }
  return "";
};

/**
 * The Windows display language: the user's own (set in Settings), else the computer's (MuiCached), as the registry
 * keeps them; PowerShell's UI culture only when neither is there (it takes a second to start).
 */
const windowsLocale = (run: Run): string => {
  const value = (key: string, name: string) => registryFirst(run("reg.exe", ["query", key, "/v", name]) ?? "", name);
  return value("HKCU\\Control Panel\\Desktop", "PreferredUILanguages")
    || value("HKCU\\Control Panel\\Desktop\\MuiCached", "MachinePreferredUILanguages")
    || (run("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", "[Globalization.CultureInfo]::CurrentUICulture.Name"]) ?? "").trim();
};

const LOCALE_VARIABLES = ["LC_ALL", "LC_MESSAGES", "LANGUAGE", "LANG"];
const envLocale = (env: Record<string, string | undefined>): string => {
  for (const variable of LOCALE_VARIABLES) {
    const value = String(env[variable] ?? "").trim();
    if (value) return value.split(":")[0];  // LANGUAGE lists several: "zh_CN:en"
  }
  return "";
};

export interface SystemProbe {
  platform?: NodeJS.Platform;
  env?: Record<string, string | undefined>;
  run?: Run;
}

/**
 * The name of the system's display language ("en-CN", "zh-CN"); "" when nothing says it. The language the system's
 * own menus are in, not its regional format (what Node's Intl follows on Windows; on macOS it follows LANG): on macOS
 * the first of AppleLanguages; on Windows the user's display language; elsewhere, and where those cannot be read, the
 * first of LC_ALL, LC_MESSAGES, LANGUAGE and LANG that is set. As the backend's settings/system_language.py.
 */
export function systemLocale({ platform = process.platform, env = process.env, run = runQuietly }: SystemProbe = {}): string {
  const own = platform === "darwin" ? macLocale(run) : platform === "win32" ? windowsLocale(run) : "";
  return own || envLocale(env);
}

/** The windows' language for the system's display language; English for a language they do not speak. */
export function systemLanguage(probe: SystemProbe = {}): WindowLanguage {
  return languageOf(systemLocale(probe)) ?? FALLBACK_LANGUAGE;
}

/**
 * The windows' language, as the backend decides it (settings/user_settings.py's ``language``; user, 2026-12-09): the
 * one the user picked in the settings window's language menu, which the backend saves in its config.json as
 * ``progress_language``; none picked (no desktop extension, the menu never used, a file that cannot be read), the
 * system's display language, English when the windows do not speak it. Read here without the backend, which need not
 * be installed. ``system``: the system's language (tests give their own).
 */
export function windowLanguage(env: Record<string, string | undefined> = process.env,
  system: () => WindowLanguage = () => systemLanguage({ env })): WindowLanguage {
  const file = join(resolveDefaultSchoolProfileDir(env), "config.json");
  if (!existsSync(file)) return system();
  let saved: unknown;
  try {
    saved = (JSON.parse(readFileSync(file, "utf8").replace(/^﻿/, "")) as Record<string, unknown> | null)?.progress_language;
  } catch (error) {
    if (error instanceof SyntaxError) return system();  // the backend reads a broken file as its defaults too
    throw error;
  }
  return isWindowLanguage(saved) ? saved : system();
}
