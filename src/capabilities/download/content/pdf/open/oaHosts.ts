import type { NotPdfKind } from "../../../../../infrastructure/pdf/PdfDownload.js";

/**
 * Where an open-access PDF URL may be fetched from.
 *
 * "browser": the host refuses plain HTTP PDF downloads behind bot protection
 * (Cloudflare, Akamai, proof-of-work pages; checked 2026-10). Its copies are
 * left to the browser stage (entitled access), which reads them like a reader.
 * "preprint": defer arXiv until all published-version routes finish.
 *
 * mdpi.com and springer.com were "browser" from 2026-10 to 2026-12-07. On
 * 2026-12-07 a plain request got the PDF on three networks (a VPS in the US,
 * a Mac and a Windows PC in China, through their own proxies):
 * 10.3390/rs17132152 (MDPI, 8.1 MB) and 10.1007/s10584-021-03226-6
 * (link.springer.com, 1.2 MB), while Wiley's pdfdirect and ScienceDirect's
 * pdfft still answered 403 there. They are tried with a plain request first;
 * a verification page or a web page from them is reported browser_only, so the
 * browser stage still gets them. Move them back to BROWSER_ONLY_HOSTS if
 * verification pages come back. biomedcentral.com was not tested the same way.
 */
const BROWSER_ONLY_HOSTS = [
  "wiley.com",
  "sciencedirect.com",
  "elsevier.com",
  "cell.com",
  "thelancet.com",
  "biomedcentral.com",
  "medrxiv.org",
  "core.ac.uk",
  "ncbi.nlm.nih.gov",
  "europepmc.org",
];
/** Tried with a plain request first; a verification page or a web page from them goes to the browser. */
const PLAIN_FIRST_HOSTS = ["mdpi.com", "springer.com"];
const PREPRINT_HOSTS = ["arxiv.org"];

export type OaHostPolicy = "http" | "browser" | "excluded" | "preprint";

export function oaHostPolicy(url: string): OaHostPolicy {
  let host = "";
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return "excluded";
  }
  const within = (domain: string) => host === domain || host.endsWith(`.${domain}`);
  if (PREPRINT_HOSTS.some(within)) return "preprint";
  return BROWSER_ONLY_HOSTS.some(within) ? "browser" : "http";
}

/** A host whose verification page or web page means "a browser may get it" (PLAIN_FIRST_HOSTS). */
export function browserFallsBack(url: string): boolean {
  let host = "";
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return false;
  }
  return PLAIN_FIRST_HOSTS.some((domain) => host === domain || host.endsWith(`.${domain}`));
}

/** An open copy that was not downloaded: its host, why, and what answered instead of a PDF. */
export interface OpenCopyFailure {
  host: string;
  message: string;
  kind?: NotPdfKind;
}

/**
 * The failure code of an open stage whose copies all failed: a verification page (被网站拦截) over a web
 * page or another file instead of a PDF (网站给的不是 PDF); none for other errors (refused, not found, timed out).
 */
export function openCopyFailureCode(failures: OpenCopyFailure[]): string | undefined {
  if (failures.some((failure) => failure.kind === "verification")) return "verification_page";
  if (failures.some((failure) => failure.kind && failure.kind !== "verification")) return "not_pdf";
  return undefined;
}
