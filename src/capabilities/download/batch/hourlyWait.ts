/** A publisher's hourly limit: an item's download, or its page's visit, waits it out with its session kept. */
import type { SchoolBackend, SchoolBatchUpdate } from "../../../infrastructure/school/index.js";
import { fulltextPageVisit } from "../content/markdown/pageVisit.js";
import type { FulltextPageVisit } from "../content/markdown/step.js";
import type { DownloadWithFallbackResult } from "../types.js";
import { endedByStop, notReached, rateLimitWait } from "./itemOutcome.js";

/**
 * How often a batch waiting for the hourly limit keeps the publisher's session alive:
 * Wiley's institutional session lapsed after about half an hour without a request,
 * and the school's login had expired by then too (Windows, 2026-11-12).
 */
export const KEEP_SESSION_EVERY_MS = 10 * 60_000;

/**
 * How often a batch waiting for the hourly limit asks the backend how long it still waits: with
 * the settings window's 马上生效 on, a limit raised there, or none, goes on at once (the user,
 * 2026-11-19). Each ask reads the backend's settings and count only.
 */
export const HOURLY_RECHECK_EVERY_MS = 10_000;

/**
 * How often a batch waiting for the hourly limit tells its window so and hears a stop pressed there (终止): the stop
 * ends the batch within 2 s (release test 0.9.2 §3.2). Windows, 2026-12-10: the window said only "等待下一篇", showed no
 * 终止, and a stop asked for at 15:30 was still unread at 15:36, the batch waiting out its hour.
 */
export const HOURLY_STOP_EVERY_MS = 1_000;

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
export function batchWatch(run: { backend: SchoolBackend | undefined; batchId: string; stopped: boolean }, doi: string,
  counts: () => Pick<SchoolBatchUpdate, "total" | "done" | "succeeded" | "failed">): HourlyWatch | undefined {
  const backend = run.backend;
  if (!backend?.takeBatchRequests) return undefined;
  return {
    say: async (publisher, until) => {
      if (publisher) {
        await backend.reportBatchProgress?.({ id: run.batchId, ...counts(), current: doi, finished: false, hourly: [{ publisher, until }] })
          .catch(() => false);
      }
      if (backend.takeBatchRequests!(run.batchId).stop) run.stopped = true;
    },
    stopped: () => run.stopped,
  };
}

/**
 * Runs the item again after each wait the publisher's hourly limit asks for. During a
 * wait, the backend's keepSession runs every KEEP_SESSION_EVERY_MS. Stopped in the
 * window meanwhile (``watch``): the item ends as not downloaded (batch_stopped), its
 * hourly limit's note no longer saying the batch downloads it later (``endedByStop``).
 */
export async function pastHourlyLimit(
  run: () => Promise<DownloadWithFallbackResult>,
  log: (line: string) => void,
  pause: (ms: number) => Promise<void>,
  backend?: SchoolBackend,
  watch?: HourlyWatch,
): Promise<DownloadWithFallbackResult> {
  let result = await run();
  for (let held = rateLimitWait(result); held; held = rateLimitWait(result)) {
    if (await waitOutHour(held.wait, log, pause, backend, held.publisher, watch)) return endedByStop(result);
    result = await run();
  }
  return result;
}

/**
 * The wait the publisher's hourly limit asks for, said once, the session kept alive meanwhile.
 * A backend that can say how long ``publisher`` still waits is asked every
 * HOURLY_RECHECK_EVERY_MS: the wait ends as soon as the limit the user set allows the article.
 * ``watch``: the window told every HOURLY_STOP_EVERY_MS, the wait ending once the user stops the
 * batch. True when it was stopped.
 */
export async function waitOutHour(
  wait: number,
  log: (line: string) => void,
  pause: (ms: number) => Promise<void>,
  backend?: SchoolBackend,
  publisher?: string,
  watch?: HourlyWatch,
): Promise<boolean> {
  const resume = new Date(Date.now() + wait * 1000).toTimeString().slice(0, 5);
  log(`[批量] 这家出版社一小时内的下载已到上限（防止学校被暂停访问），${resume} 继续这一篇`);
  const recheck = publisher && backend?.hourlyWait ? () => backend.hourlyWait!(publisher) : undefined;
  let sinceKeep = 0;
  let sinceRecheck = 0;
  for (let left = wait * 1000; left > 0;) {
    if (watch) {
      await watch.say(publisher ?? "", Date.now() + left);
      if (watch.stopped()) return true;
    }
    const step = Math.min(left, KEEP_SESSION_EVERY_MS - sinceKeep, recheck ? HOURLY_RECHECK_EVERY_MS - sinceRecheck : Infinity,
      watch ? HOURLY_STOP_EVERY_MS : Infinity);
    await pause(step);
    left -= step;
    sinceKeep += step;
    sinceRecheck += step;
    if (left <= 0) break;
    const now = recheck && sinceRecheck >= HOURLY_RECHECK_EVERY_MS ? await recheck().catch(() => undefined) : undefined;
    if (sinceRecheck >= HOURLY_RECHECK_EVERY_MS) sinceRecheck = 0;
    if (now?.waitSec === 0) {
      log(`[批量] 按现在的每小时上限（${now.limit > 0 ? `${now.limit} 篇` : "不限"}）可以接着下这一篇`);
      return false;
    }
    if (now) left = now.waitSec * 1000;
    if (sinceKeep >= KEEP_SESSION_EVERY_MS) {
      sinceKeep = 0;
      await backend?.keepSession?.().catch(() => false);
    }
  }
  return watch?.stopped() ?? false;
}

/**
 * A batch's visit for an article page alone (its Markdown), waiting out the publisher's
 * hourly limit as a download does: the page reads count toward it, and with no PDF in the
 * Markdown's place there is no download to wait in (user, 2026-11-16).
 */
export function pageVisit(
  backend: SchoolBackend | undefined,
  request: Parameters<typeof fulltextPageVisit>[1],
  log: (line: string) => void,
  pause: (ms: number) => Promise<void>,
  seen?: (trace: Record<string, unknown> | undefined) => void,
  watch?: HourlyWatch,
): FulltextPageVisit | undefined {
  const visit = fulltextPageVisit(backend, request);
  if (!visit) return undefined;
  return async (doi, outputDir, diagnosticsDir) => {
    let outcome = await visit(doi, outputDir, diagnosticsDir);
    while (outcome?.code === "rate_limited") {
      if (await waitOutHour(Math.max(1, Math.min(3600, outcome.retryAfterSec ?? 60)), log, pause, backend,
        outcome.hourlyPublisher, watch)) {
        // Stopped in the window meanwhile: the page not read, as the backend answers a visit the stop came before.
        return { code: "batch_stopped", message: notReached().message };
      }
      outcome = await visit(doi, outputDir, diagnosticsDir);
    }
    seen?.(outcome?.trace);
    return outcome;
  };
}

export const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
