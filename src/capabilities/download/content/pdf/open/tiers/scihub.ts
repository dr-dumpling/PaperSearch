import type { DownloadTier, DownloadTierContext, DownloadTierResult } from '../../DownloadTier.js';
import { sciHubGate } from '../../../../../../infrastructure/http/hostGate.js';

export function createSciHubTier(): DownloadTier {
  return {
    id: 'scihub',
    stage: 'scihub',
    run: trySciHub
  };
}

/**
 * The last year Sci-Hub took papers in: it stopped adding them in December 2021 (Scientometrics 2026,
 * 10.1007/s11192-026-05625-x; Anna's Archive). A paper first out after it is not looked for there (user,
 * 2026-11-30: 55 papers of 2026 none found, 49 s each, the open-access lane holding up the school's).
 */
export const SCIHUB_LAST_YEAR = 2021;

/** The year the paper first came out, as its metadata has it (the earliest it gives); undefined when unknown. */
export function firstYear(metadata: DownloadTierContext['outputMetadata']): number | undefined {
  const years = [
    Number(/^(\d{4})/.exec(metadata?.issued ?? '')?.[1]),
    Number(metadata?.year),
    metadata?.publishedDate instanceof Date ? metadata.publishedDate.getUTCFullYear() : NaN,
  ].filter((year) => Number.isInteger(year) && year > 1000);
  return years.length ? Math.min(...years) : undefined;
}

async function trySciHub(context: DownloadTierContext): Promise<DownloadTierResult> {
  if (!context.useSciHub) {
    return { status: 'skipped', message: 'Sci-Hub fallback disabled by useSciHub=false.' };
  }
  const year = firstYear(context.outputMetadata);
  if (year !== undefined && year > SCIHUB_LAST_YEAR) {
    return { status: 'skipped', message: `Sci-Hub has added no papers since ${SCIHUB_LAST_YEAR}; this one came out in ${year}.` };
  }

  const identifier = context.doi || context.title || context.paperId;
  try {
    // At most two at once, whichever mirror (a batch's open-access lane checks three papers at once).
    const path = await sciHubGate.run(() => context.searchers.scihub.downloadPdf(identifier, { savePath: context.savePath }));
    return { status: 'ok', path, message: path };
  } catch (error: any) {
    return { status: 'error', message: error?.message || String(error) };
  }
}
