/**
 * How many requests one site gets at once (user, 2026-11-29: a batch's open-access lane checks three papers at once,
 * within each site's limit). The limits are those the school backend keeps for the same sites (its network.py,
 * ``_DEFAULT_HOST_CONCURRENCY``); a site not listed has none here. Sci-Hub gets two at once, whichever of its mirrors.
 */
/** Each site's limit, by its host or a host under it. Keep in step with school/paper_search_school/utils/network.py. */
export const HOST_CONCURRENCY = {
    "unpaywall.org": 3,
    "api.openalex.org": 5,
    "content.openalex.org": 3,
    "api.crossref.org": 5,
    "api.openaire.eu": 3,
    "doaj.org": 3,
    "api.semanticscholar.org": 3,
    "api.core.ac.uk": 3,
    "europepmc.org": 3,
    "www.ebi.ac.uk": 3,
    "arxiv.org": 2,
    "export.arxiv.org": 2,
    // Open-access PDFs by plain request since 2026-12-07 (oaHosts.ts): two at once, not the open lane's three.
    "mdpi.com": 2,
    "springer.com": 2,
};
/** Sci-Hub at once, whichever mirror (user, 2026-11-29). */
export const SCIHUB_AT_ONCE = 2;
/** At most ``limit`` runs at once; the others wait their turn, in order. */
export class Gate {
    limit;
    running = 0;
    waiting = [];
    constructor(limit) {
        this.limit = limit;
    }
    /** ``signal``: a run still waiting when it is cancelled leaves the queue at once (stageSignal.ts). */
    async run(work, signal) {
        if (signal?.aborted)
            throw new Error('Cancelled before its turn.');
        if (this.running >= this.limit) {
            await new Promise((resume, cancel) => {
                const onAbort = () => {
                    const at = this.waiting.indexOf(turn);
                    if (at >= 0)
                        this.waiting.splice(at, 1);
                    cancel(new Error('Cancelled while waiting for its turn.'));
                };
                const turn = () => {
                    signal?.removeEventListener('abort', onAbort);
                    resume();
                };
                this.waiting.push(turn);
                signal?.addEventListener('abort', onAbort, { once: true });
            });
        }
        else
            this.running += 1;
        try {
            return await work();
        }
        finally {
            const next = this.waiting.shift();
            if (next)
                next();
            else
                this.running -= 1;
        }
    }
}
const gates = new Map();
/** The site ``url`` is on, as HOST_CONCURRENCY names it; "" for one it does not list. */
export function limitedHost(url) {
    let host = "";
    try {
        host = new URL(url).hostname.toLowerCase();
    }
    catch {
        return "";
    }
    return Object.keys(HOST_CONCURRENCY).find((site) => host === site || host.endsWith(`.${site}`)) ?? "";
}
/** ``work`` (a request to ``url``) within its site's limit; at once for a site without one. */
export function withHost(url, work, signal) {
    const site = limitedHost(url);
    if (!site)
        return work();
    let gate = gates.get(site);
    if (!gate)
        gates.set(site, (gate = new Gate(HOST_CONCURRENCY[site])));
    return gate.run(work, signal);
}
/** Sci-Hub's own: at most SCIHUB_AT_ONCE at once. */
export const sciHubGate = new Gate(SCIHUB_AT_ONCE);
//# sourceMappingURL=hostGate.js.map