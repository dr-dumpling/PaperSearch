import type { DownloadTier, DownloadTierContext } from '../../DownloadTier.js';
export declare function createSciHubTier(): DownloadTier;
/**
 * The last year Sci-Hub took papers in: it stopped adding them in December 2021 (Scientometrics 2026,
 * 10.1007/s11192-026-05625-x; Anna's Archive). A paper first out after it is not looked for there (user,
 * 2026-11-30: 55 papers of 2026 none found, 49 s each, the open-access lane holding up the school's).
 */
export declare const SCIHUB_LAST_YEAR = 2021;
/** The year the paper first came out, as its metadata has it (the earliest it gives); undefined when unknown. */
export declare function firstYear(metadata: DownloadTierContext['outputMetadata']): number | undefined;
//# sourceMappingURL=scihub.d.ts.map