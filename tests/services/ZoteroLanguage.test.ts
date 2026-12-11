import { describe, expect, it } from "@jest/globals";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { defaultProfile, requestedLocale, zoteroLanguage, zoteroLocale, zoteroProfileRoot } from "../../src/capabilities/zotero/zoteroLanguage.js";
import { WINDOW_LANGUAGES, type WindowLanguage } from "../../src/infrastructure/school/index.js";

/** As on the user's Mac (2026-12-09): one profile, relative, the default. */
const PROFILES = "[General]\nStartWithLastProfile=1\n\n[Profile0]\nName=default\nIsRelative=1\nPath=Profiles/7pmjp4he.default\nDefault=1\n";
const MAC_LANGUAGES = '(\n    "en-CN",\n    "zh-Hans-CN"\n)\n';
/** Zotero's language picked in its settings, each of the six. */
const PICKED: [string, WindowLanguage][] = [["zh-CN", "zh"], ["zh-TW", "zh-Hant"], ["en-US", "en"], ["ja", "ja"], ["ko", "ko"], ["fr", "fr"]];
/** A system in each of the six. */
const SYSTEMS: [string, WindowLanguage][] = [["zh-Hans-CN", "zh"], ["zh-Hant-HK", "zh-Hant"], ["en-GB", "en"], ["ja-JP", "ja"], ["ko-KR", "ko"], ["fr-CA", "fr"]];

/** A Mac home with Zotero's profile whose prefs.js is ``prefs`` (undefined: no prefs.js). */
function macZotero(prefs: string | undefined, ini = PROFILES): string {
  const home = mkdtempSync(join(tmpdir(), "zotero-language-"));
  const root = zoteroProfileRoot({ platform: "darwin", home });
  mkdirSync(join(root, "Profiles", "7pmjp4he.default"), { recursive: true });
  writeFileSync(join(root, "profiles.ini"), ini);
  if (prefs !== undefined) writeFileSync(join(root, "Profiles", "7pmjp4he.default", "prefs.js"), prefs);
  return home;
}
const requested = (locale: string) => `user_pref("browser.cache.disk.capacity", 1048576);\nuser_pref("intl.locale.requested", "${locale}");\n`;
/** On a Mac whose display language is ``system``; the windows' language ``window``. */
const onMac = (home: string, system: string, window: WindowLanguage = "ko") => ({
  platform: "darwin" as const, home, env: {}, window: () => window,
  run: (_file: string, args: string[]) => (args.includes("-g") ? `(\n    "${system}"\n)\n` : undefined),
});

describe("Zotero's language", () => {
  it("finds the profile root of each system", () => {
    expect(zoteroProfileRoot({ platform: "darwin", home: "/Users/u" })).toBe(join("/Users/u", "Library", "Application Support", "Zotero"));
    expect(zoteroProfileRoot({ platform: "win32", home: "C:/Users/u", env: { APPDATA: "D:/Roaming" } })).toBe(join("D:/Roaming", "Zotero", "Zotero"));
    expect(zoteroProfileRoot({ platform: "win32", home: "C:/Users/u", env: {} })).toBe(join("C:/Users/u", "AppData", "Roaming", "Zotero", "Zotero"));
    expect(zoteroProfileRoot({ platform: "linux", home: "/home/u" })).toBe(join("/home/u", ".zotero", "zotero"));
  });

  it("reads the default profile, else the first, from profiles.ini", () => {
    expect(defaultProfile("/z", PROFILES)).toBe(join("/z", "Profiles/7pmjp4he.default"));
    const two = "[Profile1]\r\nName=work\r\nIsRelative=1\r\nPath=Profiles/b.work\r\nDefault=1\r\n\r\n[Profile0]\r\nName=default\r\nIsRelative=1\r\nPath=Profiles/a.default\r\n";
    expect(defaultProfile("/z", two)).toBe(join("/z", "Profiles/b.work"));
    expect(defaultProfile("/z", two.replace("Default=1", ""))).toBe(join("/z", "Profiles/b.work"));
    expect(defaultProfile("/z", "[General]\nStartWithLastProfile=1\n\n[Install8216C80C92C4E828]\nDefault=Profiles/x.other\n\n[Profile0]\nIsRelative=0\nPath=/data/zotero/p\n"))
      .toBe("/data/zotero/p");
    expect(defaultProfile("/z", "[General]\nStartWithLastProfile=1\n")).toBeUndefined();
  });

  it("reads the language asked for in prefs.js: the first of a list, none for Automatic", () => {
    expect(requestedLocale(requested("zh-CN"))).toBe("zh-CN");
    expect(requestedLocale(requested("fr-FR,en-US"))).toBe("fr-FR");
    expect(requestedLocale(requested(""))).toBe("");
    expect(requestedLocale('user_pref("intl.locale.requested.other", "ja");\n')).toBe("");
    expect(requestedLocale('user_pref("browser.cache.disk.capacity", 1048576);\n')).toBe("");
  });

  it("is the one picked in Zotero, whatever the system's and the windows'", () => {
    // The user's Mac: Zotero in Simplified Chinese, the system in English.
    const home = macZotero(requested("zh-CN"));
    expect(zoteroLocale(onMac(home, "en-CN"))).toBe("zh-CN");
    expect(zoteroLanguage(onMac(home, "en-CN", "en"))).toBe("zh");
    for (const [locale, language] of PICKED) expect([locale, zoteroLanguage(onMac(macZotero(requested(locale)), "en-CN"))]).toEqual([locale, language]);
    expect(new Set(PICKED.map(([, language]) => language))).toEqual(new Set(WINDOW_LANGUAGES));
  });

  it("on Automatic is the system's display language", () => {
    // The user's Windows: no such line in prefs.js, the computer's display language Chinese.
    for (const prefs of ['user_pref("browser.cache.disk.capacity", 1048576);\n', requested(""), undefined]) {
      for (const [locale, language] of SYSTEMS) {
        const home = macZotero(prefs);
        expect(zoteroLocale(onMac(home, locale))).toBe("");
        expect([locale, zoteroLanguage(onMac(home, locale))]).toEqual([locale, language]);
      }
    }
    expect(new Set(SYSTEMS.map(([, language]) => language))).toEqual(new Set(WINDOW_LANGUAGES));
    expect(zoteroLanguage({ ...onMac(macZotero(undefined), "x"), run: (_file, args) => (args.includes("-g") ? MAC_LANGUAGES : undefined) })).toBe("en");
  });

  it("reads Windows' display language from the registry on Automatic", () => {
    const appData = mkdtempSync(join(tmpdir(), "zotero-language-appdata-"));
    const root = zoteroProfileRoot({ platform: "win32", env: { APPDATA: appData } });
    mkdirSync(join(root, "Profiles", "x.default"), { recursive: true });
    writeFileSync(join(root, "profiles.ini"), PROFILES.replace("7pmjp4he", "x").replace(/\n/g, "\r\n"));
    writeFileSync(join(root, "Profiles", "x.default", "prefs.js"), 'user_pref("browser.cache.disk.capacity", 1048576);\r\n');
    const reg = "\r\nHKEY_CURRENT_USER\\Control Panel\\Desktop\\MuiCached\r\n    MachinePreferredUILanguages    REG_MULTI_SZ    zh-CN\r\n\r\n";
    const run = (_file: string, args: string[]) => (args.includes("MachinePreferredUILanguages") ? reg : undefined);
    expect(zoteroLanguage({ platform: "win32", env: { APPDATA: appData }, run, window: () => "fr" })).toBe("zh");
  });

  it("is the windows' language when Zotero's is none of theirs, or Zotero is not found", () => {
    for (const language of WINDOW_LANGUAGES) {
      expect(zoteroLanguage(onMac(macZotero(requested("de")), "en-US", language))).toBe(language);
      expect(zoteroLanguage(onMac(macZotero(undefined), "pt-BR", language))).toBe(language);  // Automatic, a system in another
      expect(zoteroLanguage(onMac(mkdtempSync(join(tmpdir(), "zotero-language-none-")), "ja-JP", language))).toBe(language);
      expect(zoteroLanguage(onMac(macZotero(requested("ja"), "[General]\nStartWithLastProfile=1\n"), "ja-JP", language))).toBe(language);
    }
  });
});
