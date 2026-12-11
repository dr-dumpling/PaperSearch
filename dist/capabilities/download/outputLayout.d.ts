import type { Searchers } from '../../registry/searchers.js';
import type { Paper } from '../../models/Paper.js';
export type OutputMetadata = Partial<Pick<Paper, 'title' | 'journal' | 'year' | 'publishedDate'>> & {
    /** The journal's abbreviation ("Sci Transl Med"): NLM's, else the publisher's short title. */
    journalAbbreviation?: string;
    /** When the paper first came out: "2024-11", or "2024" without a month. */
    issued?: string;
    /** The journal's ISSNs, for NLM's abbreviation. */
    issn?: string[];
    /** The kind of literature the progress window says before the journal (a CNKI record's 期刊, 博士论文…); never in names. */
    kind?: string;
    /** The repository that keeps a paper without a journal (a DataCite record's: Zenodo…), named in the journal's place. */
    repository?: string;
};
/**
 * Where one paper's files go (user, 2026-11-11): main texts lie side by side in the download
 * folder; a paper with supplementary files saved has a folder of its own there, its main text
 * in it. A paper is downloaded in its own folder either way (``paperDir``), the backend writing
 * its packet into ``workDiagnosticsDir``; the diagnostics then go to the run's folder in
 * PaperSearch's own data, kept 30 days, never beside the papers (``diagnosticsDir``). With a
 * run's folder the packet is written there from the start: no diagnostics folder shows in the
 * download folder while a paper downloads either (user, 2026-11-11).
 */
export interface OutputLayout {
    /** The paper's own folder: where it is downloaded, and with supplementary files saved where it stays. */
    paperDir: string;
    /** Where its main text ends up without supplementary files: the download folder (flat) or ``paperDir``. */
    fileDir: string;
    /** Where the backend writes its diagnostic packet while downloading: beside the run's diagnostics, inside ``paperDir`` only without them. */
    workDiagnosticsDir: string;
    /** Where the diagnostics end up. */
    diagnosticsDir: string;
    name: string;
    metadata: OutputMetadata & {
        identity: string;
    };
}
export interface OutputPlacement {
    /** The main text lies in the download folder unless supplementary files were saved with it. */
    flat?: boolean;
    /** The run's diagnostics folder (RunLedger.diagnostics); else the download folder's diagnostics/. */
    diagnosticsDir?: string;
}
/**
 * Diagnostics keep full addresses and may carry login tokens (unmasked by the
 * user's choice, 2026-10-29); the guide and the Skill say not to pass them on.
 */
export declare const DIAGNOSTICS_FOLDER = "diagnostics";
export declare function safeComponent(value: string, limit: number): string;
/** The journal, year and title a download is named with; ``{}`` when no source answers in time. */
export declare function lookupOutputMetadata(searchers: Searchers, source: string, id: string): Promise<OutputMetadata>;
/**
 * The main text an earlier download saved for this paper in ``root``: its PDF in its own folder, or lying in ``root``,
 * named for any download folder's length (its title cut elsewhere: the papers copied to another folder, a folder
 * renamed), this folder's name first. A batch of the files or the Markdown alone puts them beside it: they went to a
 * new folder (Windows, 2026-12-10: "Br J Surg_2026-10_Combined versus staged resection of synchronous" held the PDF,
 * "…synchronous rectal cancer" got the files and the Markdown). Undefined when there is none.
 */
export declare function savedMainText(root: string, identity: string, metadata: OutputMetadata): string | undefined;
export declare function createOutputLayout(root: string, identity: string, metadata: OutputMetadata, preprint?: boolean, placement?: OutputPlacement): OutputLayout;
/** The layout with another folder for the paper (an existing download's, its supplementary files beside its main text). */
export declare function inPaperDir(layout: OutputLayout, paperDir: string): OutputLayout;
/**
 * ``layout`` beside a main text saved before (``mainPath``, given or ``savedMainText``'s): in its folder; lying in
 * ``root``, in the folder of the file's own name (another paper's of that name in this run takes name_2), which the main
 * text moves into, not renamed; as it was when the main text is elsewhere. The file's name, not the one looked up now:
 * its date or its title's cut may differ (Windows, 2026-12-10: 接着下 moved "Osteoarthritis Cartilage_2025-10_Effectiveness
 * of exercise therapy in.pdf" into "…_2026-05_…", the issue's month where the PDF had been named with another).
 */
export declare function besideMainText(layout: OutputLayout, root: string, mainPath: string): OutputLayout;
/** The paper's working folder is not left behind once nothing is in it (its main text lies in the download folder). */
export declare function removeWorkFolder(layout: OutputLayout): void;
/** A saved supplementary file came with this result: the paper keeps a folder of its own. */
export declare function savedSupplements(result: {
    supplements?: import('./types.js').SupplementFile[];
}): boolean;
/**
 * Move a main text that lies in the download folder into the paper's own folder, once
 * supplementary files were saved for it later (an open-access main text, its files
 * fetched from the article page after it). The moved file's path; the same one when
 * it is already in a folder of its own.
 */
export declare function moveIntoPaperDir(mainPath: string, layout: OutputLayout): string;
/** Never overwrite an existing download, including a different revision of the same paper. */
export declare function placeFile(source: string, target: string, ownedDir: string): string;
/** Rewrite only known local record paths, never arbitrary page strings or URLs. */
export declare function updateRecordPaths(paths: unknown[], replacements: Map<string, string>): void;
/**
 * Finalize only files reported by this request, preserving unrelated files.
 * The main text goes to ``fileDir``, the supplementary files to the paper's
 * folder; what there is to look at goes to the diagnostics folder under the
 * paper's own name: the backend's record or diagnostic packet with its
 * screenshots, a PDF left for review, the supplementary files' manifest. A
 * paper that went fine (saved, every supplementary file too) keeps them in
 * ``recordsDir`` instead (user, 2026-11-10).
 */
export declare function organizeFiles<T extends {
    status?: string;
    path?: string;
    format?: string;
    review?: {
        path: string;
    };
    supplements?: import('./types.js').SupplementFile[];
    trace?: Record<string, unknown>;
}>(result: T, paperLayout: OutputLayout, ownedDir: string, now?: Date, recordsDir?: string): T;
//# sourceMappingURL=outputLayout.d.ts.map