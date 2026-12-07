import type { Paper } from "../../../../models/Paper.js";
import { withTimeout } from "../../../../infrastructure/security/SecurityUtils.js";
import { namingFields } from "../../outputLayout.js";
import type { DownloadTierContext } from "./DownloadTier.js";

/** Normalized cache key for a per-download getPaperByDoi lookup. */
export function doiCacheKey(source: string, id: string): string {
  return `${source.trim().toLowerCase()}:${id.trim().toLowerCase()}`;
}

/**
 * Look up a paper by DOI through ``source`` once per download, sharing the result
 * across direct_pdf_url, title verification, preprint spelling recovery, and
 * post-download output naming.
 */
export async function lookupPaperByDoi(
  context: DownloadTierContext,
  source: string,
  id: string,
  timeoutMs?: number,
  timeoutMessage?: string,
): Promise<Paper | null> {
  const searcher = (context.searchers as unknown as Record<string, { getPaperByDoi?: (value: string) => Promise<Paper | null> }>)[source];
  if (!searcher?.getPaperByDoi) return null;

  const cache = (context.doiCache ??= new Map<string, Paper | null>());
  const key = doiCacheKey(source, id);
  if (cache.has(key)) {
    return cache.get(key) ?? null;
  }

  try {
    const request = searcher.getPaperByDoi(id);
    const paper = timeoutMs
      ? await withTimeout(request, timeoutMs, timeoutMessage || `${source} DOI lookup timed out`)
      : await request;
    const found = paper ?? null;
    cache.set(key, found);
    if (found) {
      if (found.title && !context.title?.trim()) {
        context.title = String(found.title);
      }
      const fields = namingFields(found);
      context.outputMetadata = {
        ...fields,
        ...Object.fromEntries(
          Object.entries(context.outputMetadata ?? {}).filter(([, value]) => value !== undefined && value !== ""),
        ),
      };
    }
    return found;
  } catch (error) {
    cache.set(key, null);
    throw error;
  }
}
