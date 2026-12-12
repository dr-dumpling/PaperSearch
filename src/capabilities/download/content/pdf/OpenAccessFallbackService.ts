import { resolveDownloadPath } from "../../../../config/ConfigService.js";
import { runWithStageSignal } from "../../../../infrastructure/http/stageSignal.js";
import { createOutputLayout, lookupOutputMetadata, organizeFiles, removeWorkFolder, type OutputMetadata } from "../../outputLayout.js";
import { prepareArxiv } from "./arxiv.js";
import { createPreprintTier } from "./open/tiers/preprint.js";
import type { Searchers } from "../../../../registry/searchers.js";
import { TIMEOUTS } from "../../../../config/constants.js";
import { unlinkSync } from "node:fs";
import { verifyPdfIdentity, type PdfIdentityStatus } from "../../../../infrastructure/pdf/PdfIdentity.js";
import { sanitizeDoi, withTimeout } from "../../../../infrastructure/security/SecurityUtils.js";
import { identityRejection, savedToCheck } from "./identity.js";
import type {
  DownloadTier,
  DownloadTierContext,
  DownloadTierResult,
} from "./DownloadTier.js";
import type {
  DownloadWithFallbackOptions,
  DownloadWithFallbackResult,
} from "../../types.js";
import type { SchoolBackend } from "../../../../infrastructure/school/index.js";
import { createDirectPdfUrlTier } from "./open/tiers/directPdfUrl.js";
import { createDoiLandingTier } from "./open/tiers/doiLanding.js";
import { createEntitledAccessTier } from "./school.js";
import { createPrimaryTier } from "./open/tiers/primary.js";
import { createPublisherApiTier } from "./open/tiers/publisherApi.js";
import { createRepositoryTier } from "./open/tiers/repositories.js";
import { createSciHubTier } from "./open/tiers/scihub.js";
import { createUnpaywallTier } from "./open/tiers/unpaywall.js";
import { markdownBlocked } from "../markdown/pro.js";

export type {
  DownloadTier,
  DownloadTierContext,
  DownloadTierResult,
} from "./DownloadTier.js";
export type {
  DownloadWithFallbackOptions,
  DownloadWithFallbackResult,
} from "../../types.js";

export function createDefaultDownloadTiers(
  schoolBackend?: SchoolBackend,
): DownloadTier[] {
  return [
    createPrimaryTier(),
    createDirectPdfUrlTier(),
    createRepositoryTier(),
    createUnpaywallTier(),
    createDoiLandingTier(),
    createPublisherApiTier(),
    createSciHubTier(),
    createEntitledAccessTier(schoolBackend),
    createPreprintTier(),
  ];
}

export function insertDownloadTierBefore(
  tiers: DownloadTier[],
  beforeStage: string,
  tier: DownloadTier,
): DownloadTier[] {
  const index = tiers.findIndex((item) => item.stage === beforeStage);
  if (index < 0) return [...tiers, tier];
  return [...tiers.slice(0, index), tier, ...tiers.slice(index)];
}

export interface DownloadFallbackLimits {
  /** Wall-clock cap per non-entitled stage (entitled access has its own). */
  stageTimeoutMs?: number;
}

const STAGE_TIMEOUT = "paper-search-stage-timeout";

/**
 * A stage that outlives its deadline is recorded and skipped, never awaited, and cancelled: its requests and PDF
 * downloads stop and leave no file behind (stageSignal.ts; backlog 27). Entitled access has its own deadline and
 * cancellation (the school backend).
 */
async function runStage(
  tier: DownloadTier,
  context: DownloadTierContext,
  timeoutMs: number,
): Promise<DownloadTierResult> {
  if (tier.stage === "entitled_access") return tier.run(context);
  const controller = new AbortController();
  try {
    return await withTimeout(runWithStageSignal(controller.signal, () => tier.run(context)), timeoutMs, STAGE_TIMEOUT);
  } catch (error) {
    if (error instanceof Error && error.message === STAGE_TIMEOUT) {
      controller.abort();
      return {
        status: "error",
        code: "stage_timeout",
        message: `${tier.stage} did not finish within ${Math.round(timeoutMs / 1000)}s and was skipped.`,
      };
    }
    throw error;
  }
}

export async function downloadWithFallback(
  searchers: Searchers,
  options: DownloadWithFallbackOptions,
  tiers: DownloadTier[] = createDefaultDownloadTiers(),
  limits: DownloadFallbackLimits = {},
  verifyIdentity: PdfIdentityCheck = verifyPdfIdentity,
): Promise<DownloadWithFallbackResult> {
  const stageTimeoutMs = limits.stageTimeoutMs ?? TIMEOUTS.FALLBACK_STAGE;
  const savePath = resolveDownloadPath(options.savePath);
  const attempts: DownloadWithFallbackResult["attempts"] = [];
  let review: DownloadWithFallbackResult["review"];
  const reviewPaths: string[] = [];
  const context: DownloadTierContext = {
    searchers,
    preprintIds: options.preprintIds || [],
    source: normalizeSource(options.source),
    paperId: options.paperId,
    doi: options.doi,
    title: options.title,
    savePath,
    useEntitledAccess: options.useEntitledAccess !== false,
    useSciHub: options.useSciHub !== false,
    ...(options.batch ? { batch: options.batch } : {}),
    ...(options.content === "both" ? { withSupplements: true } : {}),
    // The page is saved for the Markdown only when PaperSearch Pro can convert it (markdown/pro.ts).
    ...(options.fulltext && !markdownBlocked() ? { withFulltext: true } : {}),
    ...(options.shortUserWait ? { shortUserWait: true } : {}),
    ...(options.school ? { school: options.school } : {}),
  };
  let supplements: DownloadWithFallbackResult["supplements"];
  let fulltextPage: DownloadWithFallbackResult["fulltextPage"];
  await prepareArxiv(context);
  context.outputMetadata = context.arxivOnly ? context.arxivPaper || {}
    : options.outputMetadata?.journal ? { ...options.outputMetadata }
    : await lookupOutputMetadata(searchers, context.doi ? "crossref" : context.source, context.doi || context.paperId);
  context.title ||= context.outputMetadata.title;
  context.titleLookedUp = true;
  // The main text lies in the download folder; with supplementary files saved, in the paper's folder (user, 2026-11-11).
  const placement = { flat: true, diagnosticsDir: options.diagnosticsDir };
  const layout = createOutputLayout(savePath, context.doi || context.paperId,
    { ...context.outputMetadata, title: context.title }, !!context.arxivOnly, placement);
  let paper = {
    ...(context.title ? { title: context.title } : {}),
    ...(context.outputMetadata.journal ? { journal: context.outputMetadata.journal } : {}),
  };
  context.savePath = layout.paperDir;
  context.diagnosticsDir = layout.workDiagnosticsDir;

  for (const tier of tiers) {
    const startedAt = Date.now();
    let result: DownloadTierResult;
    if (SELF_VERIFYING_STAGES.has(tier.stage)) {
      // These tiers check identity themselves; give them the title first.
      const doi = context.doi && sanitizeDoi(context.doi).valid ? context.doi : "";
      if (doi) await fillTitle(context, doi);
    }
    try {
      result = context.arxivOnly && tier.stage !== "preprint"
        ? { status: "skipped", message: context.arxivLookupError
            ? "arXiv publication metadata unavailable; published DOI could not be resolved."
            : "No published DOI is linked to this arXiv identifier." }
        : await runStage(tier, context, stageTimeoutMs);
    } catch (error) {
      notifyStage(options, tier.stage, startedAt, {
        status: "error",
        code: "stage_exception",
        message: error instanceof Error ? `${error.name}: ${error.message}` : String(error),
      });
      throw error;
    }
    result = await identityGate(result, context, verifyIdentity);
    // The record the DOI leads to names a paper the indexes knew nothing of (doi_landing: DataCite), not 未知期刊_未知年份.
    const named = result.status === "ok" && result.naming && !context.outputMetadata.journal
      ? { ...result.naming, ...known(context.outputMetadata), ...(context.title ? { title: context.title } : {}) } : undefined;
    if (named) {
      paper = { ...paper, ...(named.title ? { title: named.title } : {}), ...(named.journal ? { journal: named.journal } : {}) };
    }
    try {
      const destination = result.version === "preprint"
        ? createOutputLayout(savePath, `arxiv:${result.arxivId}`, context.arxivPaper || {}, true, placement)
        : named ? createOutputLayout(savePath, context.doi || context.paperId, named, false, placement) : layout;
      const savedAt = result.path;
      organizeFiles(result, destination, context.savePath, undefined, options.recordsDir);
      // A step that told where it saved the file named the paper's working folder, emptied once the file is filed and
      // named before the paper's record could name it ("未知期刊_未知年份/doi_….pdf" for a Zenodo paper, 2026-12-09); the
      // file may move again beside its supplementary files. Where it is stays the result's ``path`` alone.
      if (result.status === "ok" && savedAt && result.message === savedAt && result.path !== savedAt) {
        result.message = result.format === "jats-xml" ? "Full text (JATS XML) saved." : "PDF saved.";
      }
    } catch (error) {
      // Keep the retrieved file and report a concrete filing failure.
      attempts.push({ stage: "output_layout", status: "error", code: "output_layout_failed",
        message: `File organization failed (${error instanceof Error ? error.name : "Error"}); use the returned file paths.` });
    }
    notifyStage(options, tier.stage, startedAt, result);
    attempts.push({
      stage: tier.stage,
      status: result.status,
      message: result.message,
      ...(result.code ? { code: result.code } : {}),
      ...(result.retryAfterSec ? { retryAfterSec: result.retryAfterSec } : {}),
      ...(result.hourlyPublisher ? { hourlyPublisher: result.hourlyPublisher } : {}),
      ...(result.school ? { school: result.school } : {}),
      ...(result.schools ? { schools: result.schools } : {}),
      ...(typeof result.trace?.challengeType === "string" ? { challengeType: result.trace.challengeType } : {}),
      ...(typeof result.trace?.pageKind === "string" ? { pageKind: result.trace.pageKind } : {}),
      ...(typeof result.trace?.pdfSizeMb === "number" ? { pdfSizeMb: result.trace.pdfSizeMb } : {}),
    });
    if (result.review) {
      review = result.review;
      reviewPaths.push(result.review.path);
    }
    // An empty list too: checked, none listed (not "never checked").
    if (Array.isArray(result.supplements)) supplements = result.supplements;
    if (result.fulltextPage) fulltextPage = result.fulltextPage;
    if (result.status === "ok" && result.path) {
      discardReviews(reviewPaths, result.path);
      removeWorkFolder(layout);
      return {
        status: "ok",
        ...paper,
        path: result.path,
        ...(result.version ? { version: result.version, arxivId: result.arxivId } : {}),
        ...(result.publishedDoi || context.arxivId && context.doi ? { publishedDoi: result.publishedDoi || context.doi } : {}),
        ...(result.format && result.format !== "pdf"
          ? { format: result.format }
          : {}),
        attempts,
        ...(supplements ? { supplements } : {}),
        ...(fulltextPage ? { fulltextPage } : {}),
        ...(result.fulltextNotShown ? { fulltextNotShown: true } : {}),
      };
    }
    if (["batch_stopped", "user_skipped"].includes(result.code || "")) break;
  }

  // None confirmed: one to check saved all the same, unless the user stopped it or a later lane may confirm one.
  const stopped = attempts.some((attempt) => ["batch_stopped", "user_skipped"].includes(attempt.code ?? ""));
  const kept = stopped || options.reviewLater ? undefined : savedToCheck([review, options.reviewSoFar], layout, supplements);
  removeWorkFolder(layout);
  return {
    status: kept ? "ok" : "error",
    ...paper,
    ...(kept ? { path: kept.path } : {}),
    attempts,
    ...(kept ? { review: kept.review } : review ? { review } : {}),
    ...(supplements ? { supplements } : {}),
    ...(fulltextPage ? { fulltextPage } : {}),
  };
}

/** The fields of ``metadata`` that have a value. */
function known(metadata: OutputMetadata): OutputMetadata {
  return Object.fromEntries(Object.entries(metadata).filter(([, value]) => value !== undefined && value !== "")) as OutputMetadata;
}

/** Tiers that verify the PDF's identity themselves (publisher APIs, the browser backend). */
const SELF_VERIFYING_STAGES = new Set(["publisher_api", "entitled_access"]);

export type PdfIdentityCheck = (
  path: string,
  identifier: string,
  title?: string,
) => Promise<PdfIdentityStatus>;

/**
 * Every PDF must be this article before the funnel stops: tiers that did not
 * check it themselves are checked here. A PDF that fails is kept for review and
 * the next tier runs. Without a DOI the current rules cannot check, so the PDF
 * is accepted as before and marked "not_checked" in the ledger trace.
 */
async function identityGate(
  result: DownloadTierResult,
  context: DownloadTierContext,
  verifyIdentity: PdfIdentityCheck,
): Promise<DownloadTierResult> {
  if (result.status !== "ok" || !result.path || result.verified || (result.format && result.format !== "pdf")) {
    return result;
  }
  const doi = context.doi && sanitizeDoi(context.doi).valid ? context.doi : "";
  if (!doi) return { ...result, trace: { ...result.trace, identity: "not_checked" } };
  await fillTitle(context, doi);
  const identity = await verifyIdentity(result.path, doi, context.title);
  const rejection = identityRejection(identity, result.path);
  return rejection
    ? { ...rejection, trace: { ...result.trace, identity } }
    : { ...result, verified: true, trace: { ...result.trace, identity } };
}

/**
 * The title is evidence of its own (PdfIdentity): it settles a PDF that also
 * prints other DOIs. Requests that name only a DOI get the title from Crossref
 * once, for this check and for the tiers that follow.
 */
async function fillTitle(context: DownloadTierContext, doi: string): Promise<void> {
  if (context.title?.trim() || context.titleLookedUp) return;
  context.titleLookedUp = true;
  const crossref = (context.searchers as any)?.crossref;
  if (!crossref?.getPaperByDoi) return;
  try {
    const paper = (await withTimeout(crossref.getPaperByDoi(doi), 10_000, "title lookup timed out")) as { title?: string } | null;
    if (paper?.title) context.title = String(paper.title);
  } catch {
    // Without a title the check still runs on the DOI evidence alone.
  }
}

/** A later tier succeeded: files kept for review by earlier tiers are not needed. */
function discardReviews(paths: string[], keep: string): void {
  for (const path of paths) {
    if (path === keep) continue;
    try {
      unlinkSync(path);
    } catch {
      // Already gone or not ours to remove; the download result is unaffected.
    }
  }
}

function notifyStage(
  options: DownloadWithFallbackOptions,
  stage: string,
  startedAt: number,
  result: DownloadTierResult,
): void {
  options.onStage?.({
    stage,
    status: result.status,
    message: result.message,
    ...(result.code ? { code: result.code } : {}),
    ...(result.path ? { path: result.path } : {}),
    startedAt: new Date(startedAt).toISOString(),
    durationMs: Date.now() - startedAt,
    ...(result.trace ? { trace: result.trace } : {}),
  });
}

function normalizeSource(source: string): string {
  const normalized = source.trim().toLowerCase();
  if (normalized === "google_scholar") return "googlescholar";
  if (normalized === "pubmed_central") return "pmc";
  if (normalized === "europe_pmc") return "europepmc";
  return normalized;
}
