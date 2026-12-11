/**
 * The language Zotero shows (user, 2026-12-09): what PaperSearch writes into Zotero's fields (the zone, zoneWords.ts)
 * is in it, not in PaperSearch's windows' language, so that it reads like the rest of the user's Zotero.
 *
 * Zotero keeps it in its default profile: the profile root's profiles.ini names the profiles, the one marked
 * ``Default=1`` (else the first) is used, its path relative to the root when ``IsRelative=1``; its prefs.js has
 * ``user_pref("intl.locale.requested", "zh-CN");`` once the user picked a language in Zotero's settings (a list of
 * several, the first). No such line, or an empty one, is Zotero's "Automatic": it shows the system's display language.
 * A language PaperSearch's windows do not speak, or no profile found (Zotero not installed here, or kept elsewhere):
 * the windows' language.
 */
import { existsSync, readFileSync } from "fs";
import { homedir } from "os";
import { isAbsolute, join } from "path";
import { languageOf, systemLanguage, systemLocale, windowLanguage, type SystemProbe, type WindowLanguage } from "../../infrastructure/school/index.js";

export interface ZoteroLanguageOptions extends SystemProbe {
  home?: string;
  /** The windows' language (tests give their own). */
  window?: () => WindowLanguage;
}

/** Zotero's profile root: where its profiles.ini is. */
export function zoteroProfileRoot({ platform = process.platform, env = process.env, home = homedir() }: ZoteroLanguageOptions = {}): string {
  if (platform === "darwin") return join(home, "Library", "Application Support", "Zotero");
  if (platform === "win32") return join(env.APPDATA || join(home, "AppData", "Roaming"), "Zotero", "Zotero");
  return join(home, ".zotero", "zotero");
}

/** The default profile's folder named in profiles.ini: the one marked ``Default=1``, else the first. */
export function defaultProfile(root: string, ini: string): string | undefined {
  const profiles: Record<string, string>[] = [];
  let section: Record<string, string> | undefined;
  for (const line of ini.split(/\r?\n/)) {
    const header = line.trim().match(/^\[(.+)\]$/);
    if (header) {
      section = /^Profile\d+$/i.test(header[1]) ? {} : undefined;
      if (section) profiles.push(section);
      continue;
    }
    const pair = line.match(/^\s*([^=;#]+?)\s*=\s*(.*?)\s*$/);
    if (section && pair) section[pair[1]] = pair[2];
  }
  const chosen = profiles.find((profile) => profile.Default === "1") ?? profiles[0];
  if (!chosen?.Path) return undefined;
  return chosen.IsRelative === "1" || (chosen.IsRelative === undefined && !isAbsolute(chosen.Path)) ? join(root, chosen.Path) : chosen.Path;
}

/**
 * The language asked for in a prefs.js: "zh-CN"; "" for Zotero's "Automatic" (no such line, or an empty one). The
 * first of a list.
 */
export function requestedLocale(prefs: string): string {
  const found = prefs.match(/^\s*user_pref\(\s*"intl\.locale\.requested"\s*,\s*"([^"]*)"\s*\)\s*;/m);
  return (found?.[1] ?? "").split(",")[0].trim();
}

/** The locale Zotero shows: "" for its "Automatic"; undefined when its profile is not found or cannot be read. */
export function zoteroLocale(options: ZoteroLanguageOptions = {}): string | undefined {
  const root = zoteroProfileRoot(options);
  const iniFile = join(root, "profiles.ini");
  if (!existsSync(iniFile)) return undefined;
  const profile = defaultProfile(root, readFileSync(iniFile, "utf8"));
  if (!profile || !existsSync(profile)) return undefined;
  const prefsFile = join(profile, "prefs.js");
  return existsSync(prefsFile) ? requestedLocale(readFileSync(prefsFile, "utf8")) : "";
}

/**
 * The language of what is written into Zotero: Zotero's own, its "Automatic" the system's display language; the
 * windows' language when that is none of theirs, or Zotero's profile is not found.
 */
export function zoteroLanguage(options: ZoteroLanguageOptions = {}): WindowLanguage {
  const window = options.window ?? (() => windowLanguage(options.env ?? process.env, () => systemLanguage(options)));
  const requested = zoteroLocale(options);
  if (requested === undefined) return window();
  return languageOf(requested || systemLocale(options)) ?? window();
}
