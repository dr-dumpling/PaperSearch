import type {
  CapturedFulltextPage,
  DownloadStageRecord,
  DownloadWithFallbackResult,
  FulltextSummary,
  SupplementFile,
} from "../../models/DownloadResult.js";

// A download's result and its parts are models (models/DownloadResult.ts): the run ledger and the school backend's client use them too.
export type { CapturedFulltextPage, DownloadStageRecord, DownloadWithFallbackResult, FulltextSummary, SupplementFile };

/**
 * Position of one download inside a caller's serial batch. The counts are the
 * batch totals before this item; the backend's progress window uses them to
 * show "k / N" for the whole batch.
 */
export interface DownloadBatchPosition {
  id: string;
  /** 1-based. */
  index: number;
  total: number;
  done: number;
  succeeded: number;
  failed: number;
}

/**
 * What a download fetches: the main text's PDF (default), only supplementary files, both,
 * or only the Markdown (the full-text package; the PDF when no source has one). Each kind
 * is fetched on its own (user, 2026-11-14): the Markdown beside the PDF or the
 * supplementary files is ``fulltext: true`` beside "main", "supplements" or "both"
 * (schemas.ts reads "supplements,markdown" and the like into that).
 */
export type DownloadContent = "main" | "supplements" | "both" | "markdown";

/** The kinds a download asked for, as the caller names them: "pdf", "supplements,markdown"… */
export function contentKinds(content: DownloadContent | undefined, markdown?: boolean): string {
  const kinds = content === "supplements" ? ["supplements"] : content === "both" ? ["pdf", "supplements"]
    : content === "markdown" ? [] : ["pdf"];
  return [...kinds, ...(markdown || content === "markdown" ? ["markdown"] : [])].join(",");
}

export interface DownloadWithFallbackOptions {
  /** Internal shared candidates across the two batch phases; not a tool argument. */
  preprintIds?: string[];
  source: string;
  paperId: string;
  doi?: string;
  title?: string;
  savePath?: string;
  /** When false, suppress the optional entitled-access tier. Default is true. */
  useEntitledAccess?: boolean;
  /** When false, skip Sci-Hub and continue to optional entitled access. Default is true. */
  useSciHub?: boolean;
  /** Set when this download is one item of a serial batch. */
  batch?: DownloadBatchPosition;
  /**
   * Set by the batch once an article waited on the user (login, verification)
   * until its time was up: later articles wait on the user only briefly.
   */
  shortUserWait?: boolean;
  /** Another saved school for this download alone, as the user asked; the configured one stays. */
  school?: string;
  /**
   * The journal and date the paper is named with, when the caller has them (a CNKI search's records): no
   * metadata lookup then, whose sources do not know CNKI's articles. Used only with a journal.
   */
  outputMetadata?: import("./outputLayout.js").OutputMetadata;
  /** A batch item's kind of paper from the search results (article_type), for the lists' words. */
  articleType?: import("../../models/articleType.js").ArticleType;
  /** Called after every stage (run ledger). */
  onStage?: (record: DownloadStageRecord) => void;
  /**
   * Where a download that went fine keeps the backend's record and screenshots: its
   * run's folder (user, 2026-11-10).
   */
  recordsDir?: string;
  /** Where a paper that did not go fine keeps its diagnostics: the run's folder too (user, 2026-11-11). */
  diagnosticsDir?: string;
  /** main (default) / supplements / both / markdown; see DownloadContent. */
  content?: DownloadContent;
  /** The paper's Markdown, its full-text package (original full text, article.md, figures); see content/markdown/step.ts. Always true for content "markdown". */
  fulltext?: boolean;
  /**
   * The Markdown from the article page the school's visit read alone, as the PDF in a batch's
   * entitled_only mode: no PubMed Central, no publisher API (user, 2026-11-17: Cell, "全部通过机构").
   */
  fulltextPageOnly?: boolean;
  /**
   * A PDF its first page did not confirm is not saved by this funnel (PDF 待核对): a later lane may still bring one
   * confirmed (a batch's open lane, the school's lane after it). Internal, not a tool argument.
   */
  reviewLater?: boolean;
  /** Such a PDF an earlier lane kept for review: saved here when this lane brings none confirmed. Internal. */
  reviewSoFar?: { path: string; reason: string };
}

