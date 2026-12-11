import type { SchoolBackend, SchoolBatchResults } from "../../../infrastructure/school/index.js";
import type { DownloadBatchItem, DownloadBatchResult } from "./batchTypes.js";
export declare class ResumeWindow {
    private readonly backend;
    /** The one batch the window knows the resume as. */
    readonly id: `${string}-${string}-${string}-${string}-${string}`;
    private readonly total;
    /** Every paper of the resume, in the order its batches take them, as the window lists it while waiting. */
    private readonly papers;
    /** The batches run so far: their papers and counts. */
    private before;
    /** Each batch's results, as its end would have shown them. */
    private readonly parts;
    /** The later batches' papers are in the window's lists (the first list that got through took them). */
    private announced;
    private folder;
    constructor(backend: SchoolBackend | undefined, items: DownloadBatchItem[]);
    /** One batch of the resume, of ``size`` papers: ``run`` downloads it with the backend whose reports are the resume's. */
    batch(size: number, run: (backend: SchoolBackend | undefined) => Promise<DownloadBatchResult>): Promise<DownloadBatchResult>;
    /**
     * The resume's end: the window's finished card, every batch counted. Papers of batches a stop in the window left
     * unrun are left by the stop, as a batch's papers not reached are.
     */
    finish(): Promise<void>;
    private view;
    /** A batch's papers after those before it; the first list that gets through brings the later batches' papers too. */
    private list;
}
/**
 * The resume's results from its batches', as one batch of the first one's content. A later batch of the files alone or
 * of the Markdown alone went on with papers saved before: what it did not get is what they still lack (补充材料, Markdown),
 * not their PDF, and a Markdown saved alone is counted as Markdown. ``unrun``: papers of batches a stop left unrun.
 */
export declare function mergeResults(parts: SchoolBatchResults[], unrun?: number): SchoolBatchResults;
//# sourceMappingURL=resumeWindow.d.ts.map