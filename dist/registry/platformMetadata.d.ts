import type { SearchOptions } from '../platforms/PaperSource.js';
export type PlatformSourceKind = 'official-api' | 'metadata-proxy' | 'html' | 'alias';
export type CapabilityGroup = 'metadata_search' | 'citation_expansion' | 'body_snippet_search' | 'journal_metrics' | 'pdf_discovery' | 'entitled_access';
export type CapabilityProfileSourceGroup = 'metadata_free' | 'metadata_entitled' | 'pdf_open_access' | 'pdf_scihub';
export type PlatformSchemaKind = 'generic' | 'arxiv' | 'webofscience' | 'pubmed' | 'biorxiv' | 'medrxiv' | 'semantic-scholar' | 'google-scholar' | 'iacr' | 'core' | 'springer' | 'sciencedirect' | 'scopus' | 'crossref' | 'openalex' | 'pmc-style' | 'unpaywall' | 'scihub' | 'custom';
export interface PlatformMetadata {
    id: string;
    aliases?: string[];
    displayName: string;
    sourceKind: PlatformSourceKind;
    defaultInAll: boolean;
    /** Included in the explicit `no-key` bundle for normal metadata search. */
    noKeyDefault?: boolean;
    directTool?: boolean;
    toolName?: string;
    configKeys?: string[][];
    optionalConfigKeys?: string[][];
    supportedOptions: (keyof SearchOptions)[];
    schemaKind?: PlatformSchemaKind;
    optionCaps?: {
        maxResults?: number;
    };
    capabilityGroups?: CapabilityGroup[];
    supportsDoiLookup?: boolean;
    isRepository?: boolean;
    repositoryFallbackOrder?: number;
    doiLookupOrder?: number;
    capabilityProfileSources?: {
        group: CapabilityProfileSourceGroup;
        order: number;
        source?: string;
    }[];
    description?: string;
    /**
     * What the source's own total for a search means. `exact`: every record that matches
     * the query, reported to the user as the number of hits. `ranked`: a relevance list in
     * which any one word may match, so its total says nothing about how many papers are
     * relevant, and it is not reported. Absent: the source gives no total.
     */
    hitCount?: 'exact' | 'ranked';
    /** How long a search of several sources waits for this one, when it needs longer than the rest. */
    searchTimeoutMs?: number;
    /**
     * The key is optional, but without it the source refuses every search (Semantic Scholar answers
     * 429 to every keyless search, 2026-12-07): `all` and the subject groups leave it out and report
     * "no API key set" instead; named on its own it is still tried.
     */
    worksOnlyWithKey?: boolean;
    /**
     * The order the source lists its matches in, when nothing else is asked for, so the report can say
     * which ten it took (user, 2026-12-07). Checked on 2026-12-07 by the dates of the first ten for a
     * broad query: `relevance`; `newest` (OSTI, which ignores any other order); `relevance-recent`
     * (Europe PMC, whose relevance ranks recent papers first). Absent: the order is not known.
     */
    listOrder?: 'relevance' | 'newest' | 'relevance-recent';
    /**
     * The other orders the source takes when asked (`--sort-by date|citations`), checked on its API on
     * 2026-12-07. A source asked for one it does not take keeps its `listOrder`, and the report says so.
     */
    sorts?: ('date' | 'citations')[];
    /**
     * `days`: the source searches a date window (`--from`/`--to`) by its days itself, so papers in it are not crowded out
     * by others. Without it, a source that takes `year` is searched in the window's years, and one that does not is
     * not narrowed at all; either way the days are checked on what it gives, and its line says so (2026-12-12). `none`:
     * it takes `year` but checks it on the records it fetched (OpenReview), so it cannot search by date either.
     */
    dateWindow?: 'days' | 'none';
    /**
     * What the source can search by without search words (a journal's or an author's papers, 2026-12-12). A search with no
     * words is not sent to a source that cannot take its journal or author alone; its line says it needs search words.
     */
    withoutWords?: ('journal' | 'author')[];
}
export declare const PLATFORM_METADATA: PlatformMetadata[];
export declare const SEARCH_PLATFORM_VALUES: string[];
export declare const DEFAULT_ALL_SOURCES: string[];
export declare const NO_KEY_SOURCE_ALIASES: readonly ["no-key", "no_key", "free"];
/**
 * Subject groups (2026-12-07): `--sources engineering` searches the sources that cover a subject,
 * so an AI tool names one word instead of choosing sources itself (after research-hub's
 * FIELD_PRESETS). A member that needs a key and has none is not searched and is reported as
 * "no API key set". Kept in step with the Skill's routing table.
 */
export interface SourceBundle {
    id: string;
    aliases: string[];
    sources: string[];
}
export declare const SOURCE_BUNDLES: SourceBundle[];
/** The sources of a subject group by its name or an alias; undefined for any other word. */
export declare function getSourceBundle(name: string): string[] | undefined;
export declare function resolvePlatformId(platform: string): string;
export declare function isPlatformAlias(platform: string): boolean;
export declare function isKnownSearchPlatform(platform: string): boolean;
export declare function getPlatformMetadata(platform: string): PlatformMetadata | undefined;
export declare function getDefaultAllSources(): string[];
export declare function getNoKeySources(): string[];
export declare function getRepositoryFallbackSources(): string[];
export declare function getDoiLookupSources(): string[];
export declare function getCapabilityProfileSources(group: CapabilityProfileSourceGroup): string[];
export declare function getCapabilityProfileConfigKeysBySource(groups: CapabilityProfileSourceGroup[]): Record<string, string[]>;
export declare function getAliasMap(): Record<string, string>;
export declare function getGenericSearchToolPlatform(toolName: string): string | undefined;
export declare function getGenericSearchToolNames(): string[];
export declare function getPlatformToolDescriptors(): PlatformMetadata[];
export declare function getGenericPlatformToolDescriptors(): PlatformMetadata[];
//# sourceMappingURL=platformMetadata.d.ts.map