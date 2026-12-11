import { AsyncLocalStorage } from 'node:async_hooks';
import axios from 'axios';

/**
 * The cancel signal of the download stage the running code belongs to (OpenAccessFallbackService.runStage). A stage
 * past its deadline was only no longer awaited: its requests and PDF downloads went on in the background, could still
 * write a PDF into the paper's folder and kept their place in the site's queue (backlog 27; public PR #12, 2026-12-07).
 * Requests on axios's default instance started inside a stage carry its signal; PDF downloads and the site queues
 * listen to it too. Instances made with axios.create (the searchers' own metadata clients) are not covered.
 */
const stage = new AsyncLocalStorage<AbortSignal>();

export function currentStageSignal(): AbortSignal | undefined {
  return stage.getStore();
}

/** ``work`` with ``signal`` as its stage's cancel signal. */
export function runWithStageSignal<T>(signal: AbortSignal, work: () => Promise<T>): Promise<T> {
  return stage.run(signal, work);
}

axios.interceptors.request.use((config) => {
  const signal = stage.getStore();
  if (signal && !config.signal) config.signal = signal;
  return config;
});
