import { supplementsOn, ZOTERO_NEXT_EN, zoteroClient, zoteroProblem, zoteroReady } from "./app.js";
import type { ZoteroClient } from "./ZoteroClient.js";
import { exportItems, findDuplicates, itemDetails, listCollections, listItems, lookup } from "./library.js";
import { countsLine, saveToZotero, type PaperToSave } from "./save.js";
import { editZotero, type EditOptions } from "./edit.js";
import { metricSettings } from "./metrics.js";
import { cnkiCited, cnkiItemData } from "../cnki/index.js";
import type { CnkiRecord } from "../../infrastructure/school/index.js";

function answer(message: string, data: unknown, isError = false) {
  return { content: [{ type: "text" as const, text: `${message}\n\n${JSON.stringify(data, null, 2)}` }], ...(isError ? { isError: true } : {}) };
}

/** A tool's work with Zotero open and reading (opened when it was not); a failure as its code and what to do. */
async function withZotero(work: (client: ZoteroClient) => Promise<{ message: string; data: Record<string, unknown> }>) {
  try {
    const client = zoteroClient();
    const { opened } = await zoteroReady(client);
    const { message, data } = await work(client);
    return answer(opened ? `${message} (Zotero was not running: opened it.)` : message, { ...data, ...(opened ? { opened: true } : {}) });
  } catch (error) {
    const problem = zoteroProblem(error);
    return answer(`${problem.message.replace(/([^.!?])$/, "$1.")} ${ZOTERO_NEXT_EN[problem.code]}`, problem, true);
  }
}

export function handleZoteroItems(args: {
  collection?: string; subcollections?: boolean; query?: string; fulltext?: boolean; tag?: string; dois?: string[]; pmids?: string[];
  missingPdf?: boolean; trash?: boolean; savedSearch?: string; collections?: boolean; limit?: number;
}) {
  return withZotero(async (client) => {
    if (args.dois?.length || args.pmids?.length) {
      const result = await lookup(client, { dois: args.dois, pmids: args.pmids });
      return { message: `${result.found.length} in Zotero, ${result.missing.length} not.`, data: result };
    }
    const asksItems = args.collection || args.query || args.tag || args.missingPdf || args.trash || args.savedSearch;
    if (args.collections || !asksItems) {
      const collections = await listCollections(client);
      const tags = (await client.readJson<Array<{ tag: string; meta?: { numItems?: number } }>>("/tags"))
        .map((each) => ({ tag: each.tag, items: Number(each.meta?.numItems ?? 0) }));
      return { message: `${collections.length} collection(s), ${tags.length} tag(s).`, data: { collections, tags } };
    }
    const listing = await listItems(client, args);
    return { message: `${listing.count} item(s)${args.missingPdf ? " without a PDF" : ""}${listing.collection ? ` in "${listing.collection}"` : ""}.`, data: { ...listing } };
  });
}

export function handleZoteroItem(args: { item: string; fulltext?: boolean; maxChars?: number }) {
  return withZotero(async (client) => {
    const details = await itemDetails(client, args.item, args);
    return { message: `${details.title || details.key}: ${details.attachments.length} attachment(s), ${details.notes.length} note(s), ${details.annotations.length} annotation(s).`, data: { ...details } };
  });
}

export function handleZoteroDuplicates(args: { collection?: string }) {
  return withZotero(async (client) => {
    const result = await findDuplicates(client, args);
    return { message: `${result.groups.length} paper(s) are in Zotero more than once. Merge them in Zotero's "Duplicate Items".`, data: { ...result } };
  });
}

export function handleZoteroExport(args: { items?: string[]; collection?: string; format: string; style?: string; output?: string }) {
  return withZotero(async (client) => {
    const result = await exportItems(client, args);
    return { message: `Exported ${result.count} item(s) as ${result.format}${result.output ? ` to ${result.output}` : ""}.`, data: { ...result } };
  });
}

export function handleZoteroSave(args: {
  folder?: string; dois?: string[]; pmids?: string[];
  papers?: Array<Omit<PaperToSave, "supplements" | "record"> & { supplements?: Array<string | { file: string; label?: string }>;
    cnki?: CnkiRecord & { published?: string } }>;
  collection?: string; tags?: string[]; supplements?: boolean; existingPdf?: "skip" | "add"; metrics?: boolean; dryRun?: boolean;
}) {
  return withZotero(async (client) => {
    const papers = args.papers?.map(({ cnki, ...paper }) => ({ ...paper,
      // A CNKI article given with its search result: its item from that, its title and year to find it in the library.
      ...(cnki ? { record: cnkiItemData(cnki), citedBy: cnkiCited(cnki), title: paper.title || cnki.title, doi: paper.doi || cnki.doi,
        year: paper.year || String(cnki.year || cnki.published || "").slice(0, 4) || undefined } : {}),
      supplements: paper.supplements?.map((each) => (typeof each === "string" ? { file: each } : each)) }));
    const metrics = args.metrics ?? metricSettings().on;
    const result = await saveToZotero(client, { ...args, papers, supplements: args.supplements ?? supplementsOn(), metrics });
    // English throughout; the user's lines in their words are data.summary.
    const counted = countsLine(result, args.existingPdf === "add");
    const said = result.dryRun ? `${counted}${metrics ? " Journal metrics go into empty fields." : ""} Nothing was written (dryRun).`
      : `${counted} Written: ${result.written?.created ?? 0} new item(s), ${result.written?.files ?? 0} file(s)${result.written?.metrics !== undefined ? `, metrics into ${result.written.metrics} item(s)` : ""}; ${result.written?.failed ?? 0} failed.`;
    return { message: said, data: { ...result } };
  });
}

export function handleZoteroEdit(args: EditOptions) {
  return withZotero(async (client) => {
    const result = await editZotero(client, args);
    const said = result.dryRun ? `${result.changes.filter((change) => !change.done).length} change(s) would be made. Nothing was written (dryRun).`
      : `${result.changed} changed, ${result.failed} failed, ${result.changes.length - result.changed - result.failed} already so.`;
    return { message: said, data: { ...result } };
  });
}
