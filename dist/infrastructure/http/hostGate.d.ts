/**
 * How many requests one site gets at once (user, 2026-11-29: a batch's open-access lane checks three papers at once,
 * within each site's limit). The limits are those the school backend keeps for the same sites (its network.py,
 * ``_DEFAULT_HOST_CONCURRENCY``); a site not listed has none here. Sci-Hub gets two at once, whichever of its mirrors.
 */
/** Each site's limit, by its host or a host under it. Keep in step with school/paper_search_school/network.py. */
export declare const HOST_CONCURRENCY: Readonly<Record<string, number>>;
/** Sci-Hub at once, whichever mirror (user, 2026-11-29). */
export declare const SCIHUB_AT_ONCE = 2;
/** At most ``limit`` runs at once; the others wait their turn, in order. */
export declare class Gate {
    readonly limit: number;
    private running;
    private readonly waiting;
    constructor(limit: number);
    run<T>(work: () => Promise<T>): Promise<T>;
}
/** The site ``url`` is on, as HOST_CONCURRENCY names it; "" for one it does not list. */
export declare function limitedHost(url: string): string;
/** ``work`` (a request to ``url``) within its site's limit; at once for a site without one. */
export declare function withHost<T>(url: string, work: () => Promise<T>): Promise<T>;
/** Sci-Hub's own: at most SCIHUB_AT_ONCE at once. */
export declare const sciHubGate: Gate;
//# sourceMappingURL=hostGate.d.ts.map