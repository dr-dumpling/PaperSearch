/**
 * One queue for every search that goes to Crossref: Crossref itself, ACM and the publisher routes
 * (SSRN, NBER, ...). Crossref counts them all against one address: with a mailto it allows 3 at once
 * and 3 a second, without one 1 and 1 (its `x-concurrency-limit` and `x-rate-limit-limit`
 * headers, 2026-12-07). A request past the third is refused at once (429, no Retry-After), and each
 * one took 13 to 20 seconds that day, so two searches at the same time (an AI tool often runs them
 * side by side) were refused: the three places are shared by every PaperSearch on this computer,
 * through files in the temporary folder, besides this process's own queue.
 */
/** Crossref's places on this computer. */
export declare const MACHINE_SLOTS = 3;
/**
 * Take a free place in `dir`: its path, `null` when all are held, `undefined` when the folder
 * cannot be used (then requests go without places, as before).
 */
export declare function takeSlot(dir?: string, slots?: number, now?: number): string | null | undefined;
export declare function releaseSlot(path: string | null | undefined): void;
/** `request` (one call to api.crossref.org) when Crossref's limits allow it. */
export declare function withCrossref<T>(request: () => Promise<T>): Promise<T>;
//# sourceMappingURL=crossrefShared.d.ts.map