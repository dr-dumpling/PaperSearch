/** The windows' languages, as the backend lists them (school/paper_search_school/ui/i18n.py's LANGUAGES). */
export declare const WINDOW_LANGUAGES: readonly ["zh", "zh-Hant", "en", "ja", "ko", "fr"];
export type WindowLanguage = (typeof WINDOW_LANGUAGES)[number];
/** The windows' language when the system's is none of theirs. */
export declare const FALLBACK_LANGUAGE: WindowLanguage;
export declare const isWindowLanguage: (value: unknown) => value is WindowLanguage;
/**
 * The windows' language for a locale's name ("zh-Hans-CN", "zh_TW.UTF-8", "fr-CA"): Chinese by its script, else by
 * its region (Taiwan, Hong Kong and Macao traditional); undefined for another language or none ("C", ""). As the
 * backend's settings/system_language.py; both are checked against school/tests/fixtures/system_languages.json.
 */
export declare function languageOf(locale: string | undefined): WindowLanguage | undefined;
/** What a command printed; undefined when it could not run, failed or took too long. */
export type Run = (file: string, args: string[]) => string | undefined;
/** The first entry of an array as ``defaults read`` prints it: `(\n    "en-CN",\n    "zh-Hans-CN"\n)`. */
export declare function firstListed(text: string): string;
/** The first name of a value as ``reg query`` prints it: `    PreferredUILanguages    REG_MULTI_SZ    zh-CN\0en-US`. */
export declare function registryFirst(text: string, name: string): string;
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
export declare function systemLocale({ platform, env, run }?: SystemProbe): string;
/** The windows' language for the system's display language; English for a language they do not speak. */
export declare function systemLanguage(probe?: SystemProbe): WindowLanguage;
/**
 * The windows' language, as the backend decides it (settings/user_settings.py's ``language``; user, 2026-12-09): the
 * one the user picked in the settings window's language menu, which the backend saves in its config.json as
 * ``progress_language``; none picked (no desktop extension, the menu never used, a file that cannot be read), the
 * system's display language, English when the windows do not speak it. Read here without the backend, which need not
 * be installed. ``system``: the system's language (tests give their own).
 */
export declare function windowLanguage(env?: Record<string, string | undefined>, system?: () => WindowLanguage): WindowLanguage;
//# sourceMappingURL=windowLanguage.d.ts.map