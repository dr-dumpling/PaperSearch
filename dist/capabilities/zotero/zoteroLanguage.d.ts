import { type SystemProbe, type WindowLanguage } from "../../infrastructure/school/index.js";
export interface ZoteroLanguageOptions extends SystemProbe {
    home?: string;
    /** The windows' language (tests give their own). */
    window?: () => WindowLanguage;
}
/** Zotero's profile root: where its profiles.ini is. */
export declare function zoteroProfileRoot({ platform, env, home }?: ZoteroLanguageOptions): string;
/** The default profile's folder named in profiles.ini: the one marked ``Default=1``, else the first. */
export declare function defaultProfile(root: string, ini: string): string | undefined;
/**
 * The language asked for in a prefs.js: "zh-CN"; "" for Zotero's "Automatic" (no such line, or an empty one). The
 * first of a list.
 */
export declare function requestedLocale(prefs: string): string;
/** The locale Zotero shows: "" for its "Automatic"; undefined when its profile is not found or cannot be read. */
export declare function zoteroLocale(options?: ZoteroLanguageOptions): string | undefined;
/**
 * The language of what is written into Zotero: Zotero's own, its "Automatic" the system's display language; the
 * windows' language when that is none of theirs, or Zotero's profile is not found.
 */
export declare function zoteroLanguage(options?: ZoteroLanguageOptions): WindowLanguage;
//# sourceMappingURL=zoteroLanguage.d.ts.map