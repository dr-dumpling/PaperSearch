/** One source's part in a search: how many papers it returned, and how many it matched in all. */
export interface SourceSearchDetail {
    /** Papers this source returned. */
    returned: number;
    /** Records the source matched in all; `null` when it gives no number that can be relied on. */
    hits: number | null;
    /**
     * `exact`: `hits` counts every record that matches the query. `ranked`: a relevance list in
     * which any one word may match; its own total is not reported. `unknown`: the source gives none.
     */
    hits_kind: 'exact' | 'ranked' | 'unknown';
    /**
     * Which papers it took: by relevance, the newest, the most cited, the oldest or the least cited (`--sort-order asc`),
     * the first posted since `since` (`oldest`), or in the source's own order.
     */
    order?: 'relevance' | 'relevance-recent' | 'newest' | 'most-cited' | 'oldest-first' | 'least-cited' | 'oldest' | 'unknown';
    /** With `oldest`: the first day of the postings it listed. */
    since?: string;
    /** The source has more than it returned: `hits` is larger, or a list without a total came back full. */
    more: boolean;
    /** The query as the source ran it (PubMed and PubMed Central report theirs). */
    query_run?: string;
    /** Records the source listed that could not be read, so are not among the papers. */
    unread?: number;
    /**
     * It gave fewer papers than asked for because records were left out after they came back (not
     * papers, or not by the author asked for): how many records it listed in all.
     */
    listed?: number;
    /** With `listed`: what its records were checked for, when not the author alone (`in the years asked for`). */
    listed_match?: string;
    /** The newest or the most cited were chosen from its top `pool` papers by relevance. */
    pool?: number;
    /**
     * With a date window: the window (`2026-11-12 to 2026-12-12`), and the papers it took that were left out as
     * first published outside it or as having no date (`returned` counts those kept).
     */
    date_window?: string;
    outside_window?: number;
    undated?: number;
    /** With a date window: papers dated only by a year or a month that runs over its edge, left out apart. */
    imprecise?: number;
    /**
     * With a date window, when the source could not search by its days: `years` (it searched the window's years, and the
     * days were checked on what it gave) or `none` (it cannot search by date: the window was checked on what it gave).
     */
    window_by?: 'years' | 'none';
    /** Records it listed that were more records or versions of a paper it gave (merged into that paper). */
    merged?: number;
    /** With `pool`: which of its papers the pool was, when not its top by relevance (`added to it most recently`). */
    pool_by?: string;
    /** Why it was not searched (`it needs search words`). */
    not_searched?: string;
    /** How many more of its matches it has than it gave (its total less those it took), where it counts every match. */
    more_available?: number;
    /** The order asked for that it could not give (`sorting by citations`, `oldest first`). */
    sort_not_applied?: string;
    /** Limits given (`author`, `journal`, `year`, ...) that this source did not apply. */
    not_applied?: string[];
    /** Why the source gave nothing, when it failed. */
    error?: string;
    /** Not searched: it needs a key that is not set. */
    not_configured?: boolean;
}
export interface MultiSourceSearchResult {
    query: string;
    sources_requested: string;
    sources_used: string[];
    /** Sources the search would have asked that need a key nobody has set; not searched, and not in `summary`. */
    not_configured: string[];
    /** The key each of them needs, for when the user asks which keys would add sources. */
    not_configured_keys: Record<string, string[]>;
    source_results: Record<string, number>;
    /** Per source: returned, hits, what the hits mean, whether there is more, the query it ran, its error. */
    source_details: Record<string, SourceSearchDetail>;
    /** Some source has more than it returned. */
    truncated: boolean;
    /**
     * The report: the total after merging first, one line per source (how many it matched, which it
     * took), a note when sources gave counts, those that could not be searched and why, and the
     * sources that have more. Sources without their key are left out.
     */
    summary: string;
    /** With `--from`/`--to`: the window, and the papers left out in all as first published outside it or undated. */
    date_window?: {
        from: string | null;
        to: string | null;
        outside: number;
        undated: number;
        imprecise?: number;
    };
    errors: Record<string, string>;
    failed_sources: string[];
    warnings: string[];
    total: number;
    raw_total: number;
    papers: Record<string, unknown>[];
}
//# sourceMappingURL=types.d.ts.map