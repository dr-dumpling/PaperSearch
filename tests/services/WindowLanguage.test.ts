import { describe, expect, it } from "@jest/globals";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  firstListed, languageOf, registryFirst, systemLanguage, systemLocale, WINDOW_LANGUAGES, windowLanguage, type Run, type WindowLanguage,
} from "../../src/infrastructure/school/windowLanguage.js";

/** The cases the backend checks too (school/tests/test_system_language.py): both give the same answers. */
const CASES = JSON.parse(readFileSync("school/tests/fixtures/system_languages.json", "utf8")) as {
  locales: [string, WindowLanguage | null][];
  windows: [string | null, string, WindowLanguage][];
};
const MAC_LANGUAGES = '(\n    "en-CN",\n    "zh-Hans-CN"\n)\n';

/** The backend's settings in a folder of the test's own: ``saved`` the language in it, null for no file. */
function backendSettings(saved: string | null, text?: string): Record<string, string> {
  const env = { XDG_DATA_HOME: mkdtempSync(join(tmpdir(), "window-language-")) };
  if (saved !== null || text !== undefined) {
    mkdirSync(join(env.XDG_DATA_HOME, "paper-search-cli", "school"), { recursive: true });
    writeFileSync(join(env.XDG_DATA_HOME, "paper-search-cli", "school", "config.json"),
      text ?? JSON.stringify({ progress_language: saved, school_name: "红木兰大学" }));
  }
  return env;
}

/** A system whose display language is ``locale`` (a Linux one: its locale variables say it). */
const systemSays = (locale: string) => () => systemLanguage({ platform: "linux", env: { LANG: locale } });

/** A command runner that answers what it is given, by the command's last argument, and keeps what it was asked. */
function answering(answers: Record<string, string>, asked: string[][] = []): Run {
  return (file, args) => {
    asked.push([file, ...args]);
    const key = Object.keys(answers).find((wanted) => args.includes(wanted));
    return key === undefined ? undefined : answers[key];
  };
}

describe("the windows' language, as the backend decides it", () => {
  it("names the language of a locale", () => {
    for (const [locale, expected] of CASES.locales) expect([locale, languageOf(locale) ?? null]).toEqual([locale, expected]);
  });

  it("is the one picked, else the system's, else English", () => {
    for (const [saved, locale, expected] of CASES.windows) {
      expect([saved, locale, windowLanguage(backendSettings(saved), systemSays(locale))]).toEqual([saved, locale, expected]);
    }
  });

  it("reaches each of the six, picked and followed from the system", () => {
    expect(new Set(CASES.locales.map(([, expected]) => expected).filter(Boolean))).toEqual(new Set(WINDOW_LANGUAGES));
    for (const language of WINDOW_LANGUAGES) {
      expect(CASES.windows.some(([saved, , expected]) => saved === language && expected === language)).toBe(true);
      expect(CASES.windows.some(([saved, , expected]) => (saved === null || saved === "") && expected === language)).toBe(true);
    }
  });

  it("follows the system when the file is broken or names no language, as the backend reads it", () => {
    expect(windowLanguage(backendSettings(null, "{ not json"), systemSays("ko-KR"))).toBe("ko");
    expect(windowLanguage(backendSettings(null, JSON.stringify({ school_name: "红木兰大学" })), systemSays("fr-FR"))).toBe("fr");
    expect(windowLanguage(backendSettings(null, "null"), systemSays("ja-JP"))).toBe("ja");
    expect(windowLanguage(backendSettings(null, "﻿" + JSON.stringify({ progress_language: "zh-Hant" })), systemSays("en-US"))).toBe("zh-Hant");
  });
});

describe("the system's display language", () => {
  it("is on the Mac the first preferred language, else the computer's, else the locale variables", () => {
    const asked: string[][] = [];
    const env = { LANG: "fr_FR.UTF-8" };
    expect(systemLocale({ platform: "darwin", env, run: answering({ "-g": MAC_LANGUAGES }, asked) })).toBe("en-CN");
    expect(asked[0]).toEqual(["/usr/bin/defaults", "read", "-g", "AppleLanguages"]);
    expect(systemLocale({ platform: "darwin", env, run: answering({ "/Library/Preferences/.GlobalPreferences": '(\n    "ja-JP"\n)\n' }) })).toBe("ja-JP");
    expect(systemLocale({ platform: "darwin", env, run: answering({}) })).toBe("fr_FR.UTF-8");
    expect(systemLanguage({ platform: "darwin", env, run: answering({ "-g": MAC_LANGUAGES }) })).toBe("en");
  });

  it("reads what defaults prints", () => {
    expect(firstListed(MAC_LANGUAGES)).toBe("en-CN");
    expect(firstListed('(\n    en,\n    "zh-Hans"\n)')).toBe("en");
    expect(firstListed("(\n)\n")).toBe("");
    expect(firstListed("")).toBe("");
  });

  it("is on Windows the user's display language, else the computer's, else PowerShell's", () => {
    // As reg.exe printed them on the user's Windows (2026-12-09): no language of the user's own, the computer's zh-CN.
    const computers = "\r\nHKEY_CURRENT_USER\\Control Panel\\Desktop\\MuiCached\r\n    MachinePreferredUILanguages    REG_MULTI_SZ    zh-CN\r\n\r\n";
    const users = "\r\nHKEY_CURRENT_USER\\Control Panel\\Desktop\r\n    PreferredUILanguages    REG_MULTI_SZ    ja-JP\\0en-US\r\n\r\n";
    const asked: string[][] = [];
    expect(systemLocale({ platform: "win32", env: {}, run: answering({ MachinePreferredUILanguages: computers }, asked) })).toBe("zh-CN");
    expect(asked.map(([file]) => file)).toEqual(["reg.exe", "reg.exe"]);
    expect(systemLocale({ platform: "win32", env: {}, run: answering({ PreferredUILanguages: users, MachinePreferredUILanguages: computers }) })).toBe("ja-JP");
    expect(systemLocale({ platform: "win32", env: {}, run: answering({ "[Globalization.CultureInfo]::CurrentUICulture.Name": "ko-KR\r\n" }) })).toBe("ko-KR");
    expect(systemLocale({ platform: "win32", env: { LANG: "fr_FR" }, run: answering({}) })).toBe("fr_FR");
    expect(registryFirst(computers, "MachinePreferredUILanguages")).toBe("zh-CN");
    expect(registryFirst(users, "PreferredUILanguages")).toBe("ja-JP");
    expect(registryFirst(computers, "PreferredUILanguages")).toBe("");
  });

  it("is elsewhere the first of LC_ALL, LC_MESSAGES, LANGUAGE and LANG", () => {
    const locale = (env: Record<string, string>) => systemLocale({ platform: "linux", env });
    expect(locale({ LANG: "ko_KR.UTF-8" })).toBe("ko_KR.UTF-8");
    expect(locale({ LANGUAGE: "zh_TW:en", LANG: "en_US.UTF-8" })).toBe("zh_TW");
    expect(locale({ LC_MESSAGES: "ja_JP.UTF-8", LANGUAGE: "fr", LANG: "en_US.UTF-8" })).toBe("ja_JP.UTF-8");
    expect(locale({ LC_ALL: "C", LANG: "zh_CN.UTF-8" })).toBe("C");
    expect(locale({ LC_ALL: " ", LANG: "fr_FR" })).toBe("fr_FR");
    expect(locale({})).toBe("");
    expect(systemLanguage({ platform: "linux", env: { LC_ALL: "C" } })).toBe("en");
    expect(systemLanguage({ platform: "linux", env: {} })).toBe("en");
  });

  it("names one of the windows' languages on this computer", () => {
    expect(WINDOW_LANGUAGES).toContain(systemLanguage());
  });
});
