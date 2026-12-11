/** A publisher's hourly limit: an item's download, or its page's visit, waits it out with its session kept. */
import type { SchoolBackend, SchoolBatchUpdate } from "../../../infrastructure/school/index.js";
import { fulltextPageVisit } from "../content/markdown/pageVisit.js";
import type { FulltextPageVisit } from "../content/markdown/step.js";
import type { DownloadWithFallbackResult } from "../types.js";
/**
 * How often a batch waiting for the hourly limit keeps the publisher's session alive:
 * Wiley's institutional session lapsed after about half an hour without a request,
 * and the school's login had expired by then too (Windows, 2026-11-12).
 */
export declare const KEEP_SESSION_EVERY_MS: number;
/**
 * How often a batch waiting for the hourly limit asks the backend how long it still waits: with
 * the settings window's 马上生效 on, a limit raised there, or none, goes on at once (the user,
 * 2026-11-19). Each ask reads the backend's settings and count only.
 */
export declare const HOURLY_RECHECK_EVERY_MS = 10000;
/**
 * How often a batch waiting for the hourly limit tells its window so and hears a stop pressed there (终止): the stop
 * ends the batch within 2 s (release test 0.9.2 §3.2). Windows, 2026-12-10: the window said only "等待下一篇", showed no
 * 终止, and a stop asked for at 15:30 was still unread at 15:36, the batch waiting out its hour.
 */
export declare const HOURLY_STOP_EVERY_MS = 1000;
/** A batch's window while a paper waits for its publisher's hour: told of the wait, and the user's stop heard. */
export interface HourlyWatch {
    /** Said every HOURLY_STOP_EVERY_MS while ``publisher``'s hour holds the paper until ``until`` (epoch ms). */
    say(publisher: string, until: number): Promise<unknown>;
    /** The user stopped the batch (heard by ``say``'s report, or the batch's other lane). */
    stopped(): boolean;
}
/**
 * The HourlyWatch of a batch that keeps its counts itself (per_item; the files or the Markdown alone): ``doi`` waits in
 * place, the window told with the counts ``counts`` gives; ``run.stopped`` set once its answer says the user stopped
 * the batch. None for a backend that passes on no requests: it would hear no stop.
 */
export declare function batchWatch(run: {
    backend: SchoolBackend | undefined;
    batchId: string;
    stopped: boolean;
}, doi: string, counts: () => Pick<SchoolBatchUpdate, "total" | "done" | "succeeded" | "failed">): HourlyWatch | undefined;
/**
 * Runs the item again after each wait the publisher's hourly limit asks for. During a
 * wait, the backend's keepSession runs every KEEP_SESSION_EVERY_MS. Stopped in the
 * window meanwhile (``watch``): the item ends as not downloaded (batch_stopped), its
 * hourly limit's note no longer saying the batch downloads it later (``endedByStop``).
 */
export declare function pastHourlyLimit(run: () => Promise<DownloadWithFallbackResult>, log: (line: string) => void, pause: (ms: number) => Promise<void>, backend?: SchoolBackend, watch?: HourlyWatch): Promise<DownloadWithFallbackResult>;
/**
 * The wait the publisher's hourly limit asks for, said once, the session kept alive meanwhile.
 * A backend that can say how long ``publisher`` still waits is asked every
 * HOURLY_RECHECK_EVERY_MS: the wait ends as soon as the limit the user set allows the article.
 * ``watch``: the window told every HOURLY_STOP_EVERY_MS, the wait ending once the user stops the
 * batch. True when it was stopped.
 */
export declare function waitOutHour(wait: number, log: (line: string) => void, pause: (ms: number) => Promise<void>, backend?: SchoolBackend, publisher?: string, watch?: HourlyWatch): Promise<boolean>;
/**
 * A batch's visit for an article page alone (its Markdown), waiting out the publisher's
 * hourly limit as a download does: the page reads count toward it, and with no PDF in the
 * Markdown's place there is no download to wait in (user, 2026-11-16).
 */
export declare function pageVisit(backend: SchoolBackend | undefined, request: Parameters<typeof fulltextPageVisit>[1], log: (line: string) => void, pause: (ms: number) => Promise<void>, seen?: (trace: Record<string, unknown> | undefined) => void, watch?: HourlyWatch): FulltextPageVisit | undefined;
export declare const wait: (ms: number) => Promise<void>;
//# sourceMappingURL=hourlyWait.d.ts.map