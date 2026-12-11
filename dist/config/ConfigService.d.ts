export declare const CONFIG_KEYS: readonly ["SCIVERSE_API_TOKEN", "SEMANTIC_SCHOLAR_API_KEY", "PAPER_SEARCH_UNPAYWALL_EMAIL", "UNPAYWALL_EMAIL", "CORE_API_KEY", "CORE_MAX_RESULTS_CAP", "WOS_API_KEY", "WOS_API_VERSION", "PUBMED_API_KEY", "NCBI_EMAIL", "NCBI_TOOL", "ELSEVIER_API_KEY", "ELSEVIER_INSTTOKEN", "IEEE_API_KEY", "EASYSCHOLAR_KEY", "SPRINGER_API_KEY", "SPRINGER_OPENACCESS_API_KEY", "CROSSREF_MAILTO", "OPENALEX_API_KEY", "PAPER_SEARCH_SCHOOL_ENABLED", "PAPER_SEARCH_SCHOOL_EXECUTABLE", "PAPER_SEARCH_SCHOOL_DECLINED", "PAPER_SEARCH_SCHOOL_AUTO_UPDATE", "PAPER_SEARCH_SKILL_AUTO_UPDATE", "PAPER_SEARCH_UPDATE_NOTIFY", "PAPER_SEARCH_MIRROR", "ZOTERO_LOCAL_KEY", "PAPER_SEARCH_ZOTERO_SUPPLEMENTS", "PAPER_SEARCH_ZOTERO_METRICS", "PAPER_SEARCH_ZOTERO_ZONE", "PAPER_SEARCH_ZOTERO_IMPACT_FIELD", "PAPER_SEARCH_ZOTERO_ZONE_FIELD", "PAPER_SEARCH_ZOTERO_CITATIONS_FIELD", "DEFAULT_DOWNLOAD_PATH", "HTTP_PROXY", "HTTPS_PROXY", "GOOGLE_SCHOLAR_PROXY_URL", "SCHOLAR_RATE_LIMIT_RPS", "SCHOLAR_MAX_RETRIES", "SCHOLAR_TIMEOUT_MS"];
export type ConfigKey = (typeof CONFIG_KEYS)[number];
/** Keys PaperSearch saves by itself: the user is never asked to type them (`setup --all` leaves them out). */
export declare const PROGRAM_KEPT_KEYS: ReadonlySet<ConfigKey>;
/**
 * School subscription downloads were named for CARSI, the first federation they
 * supported, before 0.6.1. Their old keys are still read, from the config file and
 * the environment, and taken as the new ones; the new key wins when both are set.
 */
export declare const LEGACY_CONFIG_KEYS: Readonly<Record<string, ConfigKey>>;
/**
 * Keys nothing read (settings audit, 2026-12-11): no longer kept. A config file that still has them is rewritten without
 * them (migrateLegacyConfigFile); `config set` refuses them as it does any other unknown key.
 */
export declare const RETIRED_CONFIG_KEYS: ReadonlySet<string>;
/** A key as the user or an older Skill names it: the old names give the new keys. */
export declare function canonicalConfigKey(key: string): string;
/** Old keys in the environment set the new ones this process reads, unless those are set. */
export declare function applyLegacyEnvironment(env?: NodeJS.ProcessEnv): void;
/** Rewrites a config file that still has old keys with the new ones, and without the retired ones; true when it did. */
export declare function migrateLegacyConfigFile(): boolean;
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
export declare function getConfigPath(): string;
export declare function readUserConfig(): Record<string, string>;
/**
 * Keys in the config file in the school backend's style (lower case, browser_backend, school_name): never
 * PaperSearch's, whose keys are upper case. They are there when the backend was run with SCHOOL_DATA_DIR at this
 * folder (2026-12-05); PaperSearch ignores them, and its next write of the file leaves them out.
 */
export declare function foreignUserConfigKeys(): string[];
export declare function isConfigTrue(key: ConfigKey): boolean;
export declare function getConfigValue(key: ConfigKey): string;
/** Resolve once at task start; GUI edits share the CLI config, not a second preference. */
export declare function resolveDownloadPath(explicit?: string): string;
/** The folder one download run saves into: a new `<YYYYMMDD-HHmmss>_PaperSearchDownload` inside the download
 * folder, so the papers of different runs are not mixed (user, 2026-11-11). The steps of the run get this path
 * and keep it. */
export declare function runDownloadFolder(explicit?: string, now?: Date): string;
export declare function writeUserConfig(config: Record<string, string>): string;
export declare function initUserConfig(force?: boolean): {
    path: string;
    created: boolean;
};
export declare function setUserConfigValue(name: string, value: string): Record<string, string>;
export declare function unsetUserConfigValue(name: string): Record<string, string>;
export declare function importEnvFile(filePath: string): {
    path: string;
    imported: string[];
};
export declare function loadUserConfigIntoEnv(): string[];
export declare function listConfigEntries(includeMissing?: boolean): ConfigEntry[];
/** The keys whose saved value the shell's environment overrides (ConfigEntry.savedButOverridden). */
export declare function environmentOverrides(): ConfigEntry[];
/** What doctor, `config get` and `settings` say of them: one sentence naming the keys; undefined when there are none. */
export declare function environmentOverridesSaid(keys: string[]): string | undefined;
export declare function maskValue(key: string, value: string): string;
export declare function assertConfigKey(key: string): asserts key is ConfigKey;
//# sourceMappingURL=ConfigService.d.ts.map