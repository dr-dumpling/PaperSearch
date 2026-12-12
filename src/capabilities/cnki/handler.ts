import type { Searchers } from "../../registry/searchers.js";
import type { CnkiCondition, CnkiField, CnkiRecord, SchoolBackend } from "../../infrastructure/school/index.js";
import { batchSaveFolder, handleDownloadBatch, type DownloadBatchItem } from "../download/index.js";
import { namingOf, writeCnkiRecords } from "./records.js";

function jsonTextResponse(text: string) {
  return { content: [{ type: "text" as const, text }] };
}

/** A search that did not run or did not finish: a failed tool call (ok:false), not results (2026-12-09: it was ok:true). */
function failedResponse(text: string) {
  return { ...jsonTextResponse(text), isError: true as const };
}

/** CNKI sent the network to its overseas site, which PaperSearch does not use (school/paper_search_school/cnki.py). */
const OVERSEAS = "cnki_overseas_site";
const OVERSEAS_ADVICE =
  "CNKI sent this network to its overseas site; PaperSearch uses CNKI's mainland site only. " +
  "Tell the user: 知网转到了国际版，请换成中国大陆网络再试（开着代理的话关掉全局模式）。";

/** Neither Google Chrome nor Microsoft Edge on this computer (browser/backend.py BROWSER_MISSING). */
const BROWSER_MISSING = "browser_missing";
const BROWSER_ADVICE =
  "Neither Google Chrome nor Microsoft Edge was found on this computer; CNKI runs in one of them. " +
  "Tell the user: 没有找到 Google Chrome 或 Microsoft Edge，请先安装 Chrome（https://www.google.com/chrome/）再试。";

const NO_EXTENSION =
  "CNKI runs in the desktop extension's download browser (学校订阅下载), which is not installed or not enabled here. " +
  "Tell the user it is needed for CNKI (paper-search school status); do not install it on your own.";

/** search_cnki: CNKI's search through the backend (school_cnki_search). */
export async function handleSearchCnki(
  args: {
    query?: string; field?: string; type?: string; pages?: number;
    conditions?: CnkiCondition[]; yearFrom?: number; yearTo?: number; degree?: string;
  },
  backend?: SchoolBackend,
) {
  if (!backend) return failedResponse(`CNKI search unavailable. ${NO_EXTENSION}`);
  if (!backend.cnkiSearch) return failedResponse("CNKI search unavailable: this PaperSearch has no CNKI search.");
  const combined = !!(args.conditions?.length || args.yearFrom || args.yearTo || args.degree);
  const outcome = await backend.cnkiSearch({
    ...(args.query ? { query: args.query } : {}),
    ...(args.field ? { field: args.field as never } : {}),
    ...(args.type ? { type: args.type as never } : {}),
    ...(args.pages ? { pages: args.pages } : {}),
    ...(args.conditions?.length ? { conditions: args.conditions } : {}),
    ...(args.yearFrom ? { yearFrom: args.yearFrom } : {}),
    ...(args.yearTo ? { yearTo: args.yearTo } : {}),
    ...(args.degree ? { degree: args.degree as never } : {}),
  });
  if (outcome.kind === "update_needed") {
    return failedResponse(
      "CNKI search unavailable: the desktop extension needs updating (paper-search school update)" +
      `${combined ? "; its CNKI search has no combined search (conditions, years, degree) yet"
        : args.type && args.type !== "all" ? "; its CNKI search does not keep to one kind of literature yet" : ""}.`);
  }
  if (outcome.kind === "backend_unavailable") {
    return failedResponse(`CNKI search unavailable: ${outcome.readiness.message} (${outcome.readiness.code}). ${NO_EXTENSION}`);
  }
  if (outcome.kind === "failed") {
    const why = outcome.reason === "cnki_bad_conditions"
      ? " The combined search's conditions, years or degree could not be used: see detail, fix them and search again."
      : outcome.reason === "cnki_verification_repeated"
      ? " CNKI asked for a verification twice within ten minutes: stopped so that CNKI does not block the school's network; try again after ten minutes or more."
      : outcome.reason === "cnki_verification_not_passed"
      ? " CNKI's verification (its slider or check page) was not passed within the wait: the progress window asked the user; complete it in the download browser and search again, or try later."
      : outcome.reason === OVERSEAS ? ` ${OVERSEAS_ADVICE}`
      : outcome.reason === BROWSER_MISSING ? ` ${BROWSER_ADVICE}` : "";
    return failedResponse(`CNKI search did not finish: ${outcome.reason}.${why}\n\n${JSON.stringify(outcome, null, 2)}`);
  }
  const shown = outcome.total === undefined ? `${outcome.results.length}` : `${outcome.results.length} of ${outcome.total}`;
  return jsonTextResponse(
    `Found ${shown} CNKI papers (${outcome.expression ? `expression ${outcome.expression}` : `field ${outcome.field}`}` +
    `${outcome.years ? `, ${outcome.years[0] || "…"}–${outcome.years[1] || "…"}` : ""}` +
    `${outcome.degree ? `, ${outcome.degree} theses only` : outcome.type !== "all" ? `, ${outcome.type} only` : ""}). ` +
    `Download them with download_cnki (id, title, doi, journal, published).\n\n${JSON.stringify(outcome, null, 2)}`,
  );
}

/**
 * download_cnki: the articles as a batch through the school alone (download_batch's entitled_only), one after another;
 * their search records kept in the batch's folder (cnki/records.ts) for 接着下 and zotero_save.
 */
export async function handleDownloadCnki(
  args: {
    items: Array<CnkiRecord & { published?: string }>;
    savePath?: string;
    folderName?: string;
    school?: string;
    content?: string | string[];
  },
  searchers: Searchers,
  backend?: SchoolBackend,
) {
  // CNKI gives a PDF only: anything else asked for is said, not refused (download_batch's content, 2026-12-12).
  const asked = (Array.isArray(args.content) ? args.content : String(args.content ?? "").split(/[,\s]+/))
    .map((kind) => kind.trim().toLowerCase()).filter(Boolean);
  const notThere = asked.filter((kind) => !["pdf", "main"].includes(kind));
  if (notThere.length) {
    process.stderr.write(`[知网] 知网只提供 PDF，${notThere.join("、")} 没有下载（只下 PDF）\n`);
  }
  if (!backend) return jsonTextResponse(`CNKI download unavailable. ${NO_EXTENSION}`);
  const items: DownloadBatchItem[] = args.items.map((item) => ({
    source: "cnki",
    paperId: item.id,
    title: item.title,
    ...(item.doi ? { doi: item.doi } : {}),
    ...namingOf(item),
  }));
  const folder = batchSaveFolder({ items, ...(args.savePath ? { savePath: args.savePath } : {}),
    ...(args.folderName ? { folderName: args.folderName } : {}) });
  writeCnkiRecords(folder, args.items);
  return handleDownloadBatch({
    items,
    mode: "entitled_only",
    useSciHub: false,
    useEntitledAccess: true,
    ...(args.savePath ? { savePath: args.savePath } : {}),
    ...(args.folderName ? { folderName: args.folderName } : {}),
    ...(args.school?.trim() ? { school: args.school.trim() } : {}),
  }, searchers, backend, folder);
}
