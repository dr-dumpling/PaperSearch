/** File layout only: no publisher rules, browser operations or download routes. */
import { createHash } from 'node:crypto';
import { copyFileSync, constants, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmdirSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { basename, dirname, extname, join, relative, resolve } from 'node:path';
import type { Searchers } from '../../registry/searchers.js';
import { dateText, type Paper } from '../../models/Paper.js';
import { isInside, realPath } from '../../infrastructure/files/paths.js';
import { withTimeout } from '../../infrastructure/security/SecurityUtils.js';
import { plainText } from '../../models/plainText.js';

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
  metadata: OutputMetadata & { identity: string };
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
export const DIAGNOSTICS_FOLDER = 'diagnostics';

const hash = (value: string | Buffer) => createHash('sha256').update(value).digest('hex').slice(0, 10);

/**
 * A folder's name ends with its paper's title, no code after it (user, 2026-11-17:
 * "_5ff26f9e82" took the title's room; no hidden file either). Folders given out in this process
 * by name: another paper of the same name in this run takes name_2. A folder an earlier run left
 * is taken for the same paper; should another paper of that name land in it, its files keep
 * their own names (placeFile never overwrites).
 */
const claimed = new Map<string, string>();

/** Folders earlier versions named with their paper's code ("…_5ff26f9e82"), by code: read once per download folder. */
const codedFolders = new Map<string, Map<string, string>>();

/**
 * The folder an earlier version gave this paper, its name ending with the paper's code: a
 * batch resumed after the codes went must not start a second folder for it (art.43357's PDF,
 * Markdown and files saved again beside the old ones, Windows, 2026-11-17).
 */
function codedFolder(base: string, key: string): string | undefined {
  let found = codedFolders.get(base);
  if (!found) {
    found = new Map();
    try {
      for (const entry of readdirSync(base, { withFileTypes: true })) {
        const code = entry.isDirectory() ? /_([0-9a-f]{10})$/.exec(entry.name)?.[1] : undefined;
        if (code) found.set(code, join(base, entry.name));
      }
    } catch {
      // No download folder yet: no earlier folders.
    }
    codedFolders.set(base, found);
  }
  return found.get(key);
}

/**
 * ``name``'s folder for ``identity`` (``key``: its code): the one an earlier version gave it,
 * unless a later run's folder of its name is there too; else its own in this process, else the
 * first of name, name_2, … no other paper here has.
 */
function paperFolder(base: string, name: string, identity: string, key: string): string {
  const earlier = codedFolder(base, key);
  const named = join(base, name);
  const namedIsIts = claimed.has(named) ? claimed.get(named) === identity : existsSync(named);
  if (earlier && !namedIsIts && (claimed.get(earlier) ?? identity) === identity) {
    claimed.set(earlier, identity);
    return earlier;
  }
  for (let n = 1; n < 100; n += 1) {
    const dir = join(base, n === 1 ? name : `${name}_${n}`);
    const owner = claimed.get(dir);
    if (owner !== undefined && owner !== identity) continue;
    claimed.set(dir, identity);
    return dir;
  }
  return join(base, `${name}_${hash(identity)}`);
}

export function safeComponent(value: string, limit: number): string {
  let text = plainText(value.normalize('NFC')).replace(/[<>:"/\\|?*\x00-\x1f\x7f]/g, '_').replace(/\s+/g, ' ').trim().replace(/[. ]+$/g, '');
  if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(text)) text = '_' + text;
  // Limit UTF-8 bytes too: Windows and Unix count path components differently.
  while (text.length > limit || Buffer.byteLength(text) > limit * 2) text = Array.from(text).slice(0, -1).join('');
  return text.replace(/[. ]+$/g, '') || 'unknown';
}

/**
 * The title within ``limit`` characters and ``bytes`` UTF-8 bytes, a colon written " - "; one cut
 * short ends at a word's end ("…microneedle patch provides", not "…provides sust") unless that loses too much.
 */
function titleComponent(value: string, limit: number, bytes: number): string {
  // A colon would become "_", the fields' separator: "memristors_ a high-uniformity".
  value = plainText(value).replace(/\s*:\s*/g, ' - ');
  let cut = safeComponent(value, limit);
  while (Buffer.byteLength(cut) > bytes && cut.length > 8) cut = Array.from(cut).slice(0, -1).join('');
  const whole = safeComponent(value, 100_000);
  if (cut === whole || !whole.startsWith(cut) || /^\s/.test(whole.slice(cut.length))) return cut;
  const space = cut.lastIndexOf(' ');
  // Its end as safeComponent's: no trailing dot or space, which Windows drops from a folder's name, so
  // the folder the backend made and the one read back differed ("…(CorGI-REx). I.", Windows 2026-11-25).
  const atWord = space >= cut.length * 0.6 ? cut.slice(0, space).replace(/[\s,;:.–—-]+$/u, '') : '';
  return atWord || cut;
}

/**
 * Where a DOI's journal and year are asked next when Crossref gives none: rate-limited
 * or queued past the lookup's time, a paper was named 未知期刊_未知年份 (Windows, 2026-11-11).
 */
const DOI_FALLBACKS = ['openalex', 'pubmed'];
/** A DOI's journal and year once found: the open lane's lookup also names its institutional download. */
const foundByDoi = new Map<string, OutputMetadata>();

/** NLM's abbreviation of a journal by its ISSNs, once asked ('' when it has none). */
const abbreviationByIssn = new Map<string, string>();

/**
 * The journal's abbreviation a paper is named with (user, 2026-11-15: "期刊名称要用缩写"):
 * NLM's ("Arthritis Rheumatol"), asked once per journal; else the publisher's short title
 * when it is shorter than the name ("Int. J. Neur. Syst."; Wiley gives the full name).
 */
async function abbreviationFor(searchers: Searchers, found: OutputMetadata): Promise<string | undefined> {
  const issns = (found.issn ?? []).filter((issn) => typeof issn === 'string');
  const pubmed = (searchers as unknown as Record<string, { journalAbbreviation?: (issns: string[]) => Promise<string | undefined> }>).pubmed;
  if (issns.length && pubmed?.journalAbbreviation) {
    const key = [...issns].sort().join(',');
    if (!abbreviationByIssn.has(key)) {
      let nlm = '';
      try {
        nlm = (await withTimeout(pubmed.journalAbbreviation(issns), 4_000, 'Journal abbreviation lookup timed out')) || '';
      } catch {
        // Naming metadata is optional: the publisher's short title or the name serves.
      }
      if (abbreviationByIssn.size >= 1_000) abbreviationByIssn.clear();
      abbreviationByIssn.set(key, nlm);
    }
    const nlm = abbreviationByIssn.get(key);
    if (nlm) return nlm;
  }
  const own = found.journalAbbreviation;
  return own && found.journal && plainText(own).length < plainText(found.journal).length ? own : undefined;
}

/** A paper record's fields for its file name. */
function namingFields(paper: Paper): OutputMetadata {
  const extra = paper.extra ?? {};
  return {
    ...paper,
    ...(typeof extra.journalAbbreviation === 'string' ? { journalAbbreviation: extra.journalAbbreviation } : {}),
    ...(typeof extra.issued === 'string' ? { issued: extra.issued } : {}),
    ...(Array.isArray(extra.issn) ? { issn: extra.issn } : {}),
  };
}

/** The journal, year and title a download is named with; ``{}`` when no source answers in time. */
export async function lookupOutputMetadata(searchers: Searchers, source: string, id: string): Promise<OutputMetadata> {
  const doi = source === 'crossref' ? id.trim().toLowerCase() : '';
  const known = doi ? foundByDoi.get(doi) : undefined;
  if (known) return known;
  let found = await lookupOnce(searchers, source, id);
  for (const other of doi && !found.journal ? DOI_FALLBACKS : []) {
    const more = await lookupOnce(searchers, other, id);
    if (!more.journal) continue;
    // What the first source did give (a title) stays.
    found = { ...more, ...Object.fromEntries(Object.entries(found).filter(([, value]) => value !== undefined && value !== '')) };
    break;
  }
  if (found.journal) {
    const abbreviation = await abbreviationFor(searchers, found);
    found = { ...found, journalAbbreviation: abbreviation };
  }
  if (doi && found.journal) {
    if (foundByDoi.size >= 1_000) foundByDoi.clear();
    foundByDoi.set(doi, found);
  }
  return found;
}

async function lookupOnce(searchers: Searchers, source: string, id: string): Promise<OutputMetadata> {
  const searcher = (searchers as unknown as Record<string, { getPaperByDoi?: (id: string) => Promise<Paper | null> }>)[source];
  if (!searcher?.getPaperByDoi) return {};
  try {
    const paper = await withTimeout(searcher.getPaperByDoi(id), 4_000, 'Output metadata lookup timed out');
    return paper ? namingFields(paper) : {};
  } catch {
    // Naming metadata is optional; never block an otherwise valid download.
    return {};
  }
}

/** The shortest and longest names a download folder leaves room for (``nameBudget``). */
const NAME_BUDGETS = { least: 32, most: 120 };

/**
 * The room for a paper's name under ``base``: its folder and its main text inside it, both within traditional Windows
 * paths, <root>/<name>[_NN]/<name>.pdf.
 */
function nameBudget(base: string): number {
  return Math.min(NAME_BUDGETS.most, Math.floor((238 - base.length - '/_NN/.pdf'.length) / 2));
}

/**
 * A paper's name in ``budget`` characters: journal, year-month and title (user, 2026-11-15), as "Sci Transl Med_2024-11_A
 * wearable osmotic microneedle patch": the journal's abbreviation, when the paper first came out. What the journal and
 * date leave is the title's.
 */
function paperName(identity: string, metadata: OutputMetadata, preprint: boolean, budget: number): string {
  const year = metadata.year || metadata.publishedDate?.getUTCFullYear();
  const abbreviation = metadata.journalAbbreviation?.replace(/\./g, ' ').replace(/\s+/g, ' ').trim();
  const journal = preprint ? 'arXiv' : abbreviation || metadata.journal || metadata.repository || '未知期刊';
  const issued = /^\d{4}(?:-(?:0[1-9]|1[0-2]))?$/.test(metadata.issued ?? '') ? metadata.issued
    // As precise as it is known (dateText): a year alone is not its January.
    : preprint && metadata.publishedDate ? dateText(metadata.publishedDate).slice(0, 7) : undefined;
  const prefix = `${safeComponent(journal, Math.min(28, Math.floor(budget / 3)))}_${issued || (year && Number.isInteger(year) ? year : '未知年份')}_`;
  // UTF-8 bytes too: a folder name is at most 255 bytes (macOS, Linux), "_NN" after it.
  return `${prefix}${titleComponent(metadata.title || identity, Math.max(8, budget - prefix.length), 240 - Buffer.byteLength(prefix))}`;
}

/**
 * The main text an earlier download saved for this paper in ``root``: its PDF in its own folder, or lying in ``root``,
 * named for any download folder's length (its title cut elsewhere: the papers copied to another folder, a folder
 * renamed), this folder's name first. A batch of the files or the Markdown alone puts them beside it: they went to a
 * new folder (Windows, 2026-12-10: "Br J Surg_2026-10_Combined versus staged resection of synchronous" held the PDF,
 * "…synchronous rectal cancer" got the files and the Markdown). Undefined when there is none.
 */
export function savedMainText(root: string, identity: string, metadata: OutputMetadata): string | undefined {
  const base = resolve(root);
  const own = nameBudget(base);
  const names = new Set<string>();
  for (let budget = NAME_BUDGETS.most; budget >= NAME_BUDGETS.least; budget -= 1) names.add(paperName(identity, metadata, false, budget));
  for (const name of own >= NAME_BUDGETS.least ? [paperName(identity, metadata, false, own), ...names] : names) {
    const found = [join(base, name, `${name}.pdf`), join(base, `${name}.pdf`)].find((file) => existsSync(file));
    if (found) return found;
  }
  return undefined;
}

export function createOutputLayout(
  root: string, identity: string, metadata: OutputMetadata, preprint = false, placement: OutputPlacement = {},
): OutputLayout {
  const base = resolve(root);
  const owner = identity.trim().toLowerCase();
  const key = hash(owner);
  const budget = nameBudget(base);
  if (budget < NAME_BUDGETS.least) throw new Error('Download root is too long; choose a shorter savePath.');
  const name = paperName(identity, metadata, preprint, budget);
  // Another paper of the same name in this run takes name_2; the same paper its own folder again.
  const paperDir = paperFolder(base, name, owner, key);
  return {
    name, paperDir, fileDir: placement.flat ? base : paperDir,
    workDiagnosticsDir: placement.diagnosticsDir ? join(placement.diagnosticsDir, `work-${key}`) : join(paperDir, DIAGNOSTICS_FOLDER),
    diagnosticsDir: placement.diagnosticsDir || join(base, DIAGNOSTICS_FOLDER),
    metadata: { ...metadata, identity, ...(preprint ? { journal: 'arXiv' } : {}) },
  };
}

/** The layout with another folder for the paper (an existing download's, its supplementary files beside its main text). */
export function inPaperDir(layout: OutputLayout, paperDir: string): OutputLayout {
  const inside = layout.workDiagnosticsDir === join(layout.paperDir, DIAGNOSTICS_FOLDER);
  return { ...layout, paperDir, fileDir: paperDir, workDiagnosticsDir: inside ? join(paperDir, DIAGNOSTICS_FOLDER) : layout.workDiagnosticsDir };
}

/**
 * ``layout`` beside a main text saved before (``mainPath``, given or ``savedMainText``'s): in its folder; lying in
 * ``root``, in the folder of the file's own name (another paper's of that name in this run takes name_2), which the main
 * text moves into, not renamed; as it was when the main text is elsewhere. The file's name, not the one looked up now:
 * its date or its title's cut may differ (Windows, 2026-12-10: 接着下 moved "Osteoarthritis Cartilage_2025-10_Effectiveness
 * of exercise therapy in.pdf" into "…_2026-05_…", the issue's month where the PDF had been named with another).
 */
export function besideMainText(layout: OutputLayout, root: string, mainPath: string): OutputLayout {
  const base = resolve(root);
  const dir = dirname(mainPath);
  if (isInside(dir, base)) return inPaperDir(layout, dir);
  if (realPath(dir) !== realPath(base)) return layout;
  const owner = layout.metadata.identity.trim().toLowerCase();
  return inPaperDir(layout, paperFolder(base, basename(mainPath, extname(mainPath)), owner, hash(owner)));
}

/** The paper's working folder is not left behind once nothing is in it (its main text lies in the download folder). */
export function removeWorkFolder(layout: OutputLayout): void {
  pruneWork(layout);
  pruneEmpty(layout.paperDir);
}

/**
 * The backend's working diagnostics folder once nothing is left in it; in the run's
 * folder, the run's diagnostics folder too when it holds nothing else (a paper that
 * went fine leaves none).
 */
function pruneWork(layout: Pick<OutputLayout, 'paperDir' | 'workDiagnosticsDir'>): void {
  pruneEmpty(layout.workDiagnosticsDir);
  if (existsSync(layout.workDiagnosticsDir) || isInside(layout.workDiagnosticsDir, layout.paperDir)) return;
  // It still holds a diagnostic (or is gone already): it stays as it is.
  removeEmptyDir(dirname(layout.workDiagnosticsDir));
}

/** A saved supplementary file came with this result: the paper keeps a folder of its own. */
export function savedSupplements(result: { supplements?: import('./types.js').SupplementFile[] }): boolean {
  return (result.supplements ?? []).some((file) => file.status === 'saved' && !!file.file);
}

/**
 * Move a main text that lies in the download folder into the paper's own folder, once
 * supplementary files were saved for it later (an open-access main text, its files
 * fetched from the article page after it). The moved file's path; the same one when
 * it is already in a folder of its own.
 */
export function moveIntoPaperDir(mainPath: string, layout: OutputLayout): string {
  if (!existsSync(mainPath) || isInside(mainPath, layout.paperDir)) return mainPath;
  return placeFile(mainPath, join(layout.paperDir, basename(mainPath)), dirname(mainPath));
}

/** When a diagnostic was made, local time: 20261109-153012. */
function stampOf(date: Date): string {
  const two = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}${two(date.getMonth() + 1)}${two(date.getDate())}-${two(date.getHours())}${two(date.getMinutes())}${two(date.getSeconds())}`;
}

/** How ``what`` ends a diagnostic's name, and the room it leaves in front for the paper's name. */
function diagnosticEnd(layout: OutputLayout, what: string): { end: string; room: number } {
  const extension = /^\.[a-z0-9]{1,10}$/i.test(extname(what)) ? extname(what) : '';
  const room = 238 - layout.diagnosticsDir.length - 1 - extension.length;
  const tail = safeComponent(basename(what, extension), Math.max(12, Math.min(80, room)));
  return { end: tail + extension, room: room - tail.length - 1 };
}

/**
 * A diagnostic file's name: the paper's own name (as its PDF), when, and what it
 * is, e.g. "Nature_2020_Array programming with NumPy_20261109-153012_login_timeout.json".
 * The paper's name gives way first when the path would pass Windows' limit, cut
 * the same for every file of one run (``room``, the least any of them leaves),
 * then, under a very long download folder, the end of what it is.
 */
function diagnosticName(layout: OutputLayout, what: string, room = diagnosticEnd(layout, what).room): string {
  return `${room >= 8 ? `${safeComponent(layout.name, room)}_` : ''}${diagnosticEnd(layout, what).end}`;
}

/** Remove ``dir`` and the folders under it when they hold no file; never one that does. */
function pruneEmpty(dir: string): void {
  if (!existsSync(dir) || !statSync(dir).isDirectory()) return;
  for (const entry of readdirSync(dir)) pruneEmpty(join(dir, entry));
  if (readdirSync(dir).length === 0) removeEmptyDir(dir);
}

/**
 * Remove an empty folder; one the system will not remove stays where it is, the paper unaffected. WorkBuddy deletes
 * through a broker of its own that refused every empty paper folder ("[safe-delete] broker delete failed (EISDIR)"), and
 * each paper whose PDF was saved failed with it and went to the school's lane (2026-12-11, record 732).
 */
function removeEmptyDir(dir: string): void {
  try {
    rmdirSync(dir);
  } catch {
    // Left in place: an empty folder, nothing lost.
  }
}

/** Never overwrite an existing download, including a different revision of the same paper. */
export function placeFile(source: string, target: string, ownedDir: string): string {
  if (resolve(source) === resolve(target)) return source;
  mkdirSync(dirname(target), { recursive: true });
  let destination = target;
  if (existsSync(destination)) {
    const data = readFileSync(source);
    if (statSync(destination).size !== data.length || !readFileSync(destination).equals(data)) {
      destination = join(dirname(target), `${basename(target, extname(target))}_${hash(data)}${extname(target)}`);
    }
  }
  try {
    copyFileSync(source, destination, constants.COPYFILE_EXCL);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST' || !readFileSync(destination).equals(readFileSync(source))) throw error;
  }
  if (isInside(source, ownedDir) && !resolve(source).startsWith(resolve(destination) + '/')) unlinkSync(source);
  return destination;
}

/** Rewrite only known local record paths, never arbitrary page strings or URLs. */
export function updateRecordPaths(paths: unknown[], replacements: Map<string, string>): void {
  const update = (value: any): any => {
    if (Array.isArray(value)) return value.map(update);
    if (!value || typeof value !== 'object') return value;
    return Object.fromEntries(Object.entries(value).map(([key, val]) => [key,
      ['pdf_path', 'file', 'path', 'screenshot', 'html'].includes(key) && typeof val === 'string' ? replacements.get(val) || val : update(val)]));
  };
  for (const path of paths) {
    if (typeof path !== 'string' || !existsSync(path)) continue;
    const data = update(JSON.parse(readFileSync(path, 'utf8')));
    const temporary = `${path}.tmp`;
    writeFileSync(temporary, JSON.stringify(data, null, 2));
    renameSync(temporary, path);
  }
}

/**
 * Finalize only files reported by this request, preserving unrelated files.
 * The main text goes to ``fileDir``, the supplementary files to the paper's
 * folder; what there is to look at goes to the diagnostics folder under the
 * paper's own name: the backend's record or diagnostic packet with its
 * screenshots, a PDF left for review, the supplementary files' manifest. A
 * paper that went fine (saved, every supplementary file too) keeps them in
 * ``recordsDir`` instead (user, 2026-11-10).
 */
export function organizeFiles<T extends { status?: string; path?: string; format?: string; review?: { path: string }; supplements?: import('./types.js').SupplementFile[]; trace?: Record<string, unknown> }>(
  result: T, paperLayout: OutputLayout, ownedDir: string, now: Date = new Date(), recordsDir?: string,
): T {
  // A site without a supplementary-file rule is no fault of this download (user, 2026-11-11).
  const fine = !!recordsDir && result.status === 'ok' && (result.supplements ?? [])
    .every((file) => file.status === 'saved' || file.reason === 'supplements_not_supported');
  const layout = fine ? { ...paperLayout, diagnosticsDir: recordsDir } : paperLayout;
  const replacements = new Map<string, string>();
  const stamp = stampOf(now);
  const inside = isInside;
  // The backend's working diagnostics folder is this request's own too, wherever it is.
  const workDir = paperLayout.workDiagnosticsDir;
  const owned = (path: string) => inside(path, ownedDir) || resolve(path) === resolve(workDir) || inside(path, workDir);
  const ownerOf = (path: string) => (inside(path, workDir) ? workDir : ownedDir);
  // The files for the diagnostics folder are gathered first and placed together,
  // so that those of one run share one cut of the paper's name.
  const toPlace: { source: string; what: string; then?: (placed: string) => void }[] = [];
  const toDiagnostics = (source: string, what: string, then?: (placed: string) => void) => {
    toPlace.push({ source, what: `${stamp}_${what}`, then });
  };
  if (result.path && existsSync(result.path)) {
    const home = savedSupplements(result) ? layout.paperDir : layout.fileDir;
    const target = join(home, `${layout.name}${result.format === 'jats-xml' ? '.xml' : '.pdf'}`);
    const placed = placeFile(result.path, target, ownedDir);
    replacements.set(result.path, placed);
    result.path = placed;
  }
  const review = result.review;
  if (review && existsSync(review.path)) {
    toDiagnostics(review.path, `review${extname(review.path) || '.pdf'}`, (placed) => { review.path = placed; });
  }
  const manifests = new Set<string>();
  for (const file of result.supplements || []) {
    if (!file.file || !existsSync(file.file)) continue;
    manifests.add(join(dirname(file.file), 'manifest.json'));
    const targetDir = join(layout.paperDir, 'supplements');
    const extension = /^\.[a-z0-9]{1,10}$/i.test(extname(file.file)) ? extname(file.file) : '';
    const budget = Math.max(12, Math.min(100, 238 - targetDir.length - 1 - extension.length));
    const filename = safeComponent(basename(file.file, extension), budget) + extension;
    const placed = placeFile(file.file, join(targetDir, filename), ownedDir);
    replacements.set(file.file, placed);
    file.file = placed;
  }
  // Old backend compatibility: its per-call packet sat in the paper's folder.
  const legacy = join(ownedDir, '.browser_runs');
  if (existsSync(legacy)) {
    mkdirSync(layout.diagnosticsDir, { recursive: true });
    const dest = join(layout.diagnosticsDir, diagnosticName(layout, `${stamp}_legacy`));
    renameSync(legacy, dest);
    for (const key of ['record', 'diagnostic']) {
      const path = result.trace?.[key];
      if (typeof path === 'string' && inside(path, legacy)) result.trace![key] = join(dest, relative(legacy, path));
    }
  }
  // The backend's packet (its record, or its diagnostic with the screenshots beside
  // it, and a manifest): out of its run folder, under the paper's name.
  const runFolders = new Set<string>();
  const moved: string[] = [];
  // The same file may be reached through a link to the download folder (macOS /tmp): compared by its real path.
  const gathered = (file: string) => toPlace.some(({ source }) => realPath(source) === realPath(file));
  const state = typeof result.trace?.state === 'string' && /^[a-z0-9_]{1,64}$/.test(result.trace.state) ? result.trace.state : 'failed';
  for (const key of ['diagnostic', 'record'] as const) {
    const path = result.trace?.[key];
    if (typeof path !== 'string' || !existsSync(path) || !owned(path)) continue;
    // <run>/<doi>.json, or <run>/diagnostics/<doi>/diagnostic.json
    runFolders.add(key === 'diagnostic' ? dirname(dirname(dirname(path))) : dirname(path));
    manifests.add(join(dirname(path), 'manifest.json'));
    // A visit for the page alone keeps its own name (<doi>_page-visit.json): not taken for the paper's PDF record.
    const own = basename(path) === 'manifest.json' ? 'supplements-manifest.json' : key === 'diagnostic' ? `${state}.json`
      : basename(path).endsWith('_page-visit.json') ? 'page-visit.json' : 'record.json';
    toDiagnostics(path, own, (placed) => { moved.push(placed); result.trace![key] = placed; });
    // Screenshots and page structures: beside the diagnostic, or in the record's own folder.
    const pictures = key === 'diagnostic' ? dirname(path) : join(dirname(path), 'diagnostics', basename(path, '.json'));
    if (existsSync(pictures) && statSync(pictures).isDirectory() && owned(pictures)) {
      for (const entry of readdirSync(pictures)) {
        const file = join(pictures, entry);
        if (statSync(file).isFile() && !gathered(file)) toDiagnostics(file, entry);
      }
    }
  }
  for (const manifest of manifests) {
    if (existsSync(manifest) && owned(manifest) && !gathered(manifest)) {
      toDiagnostics(manifest, 'supplements-manifest.json', (placed) => moved.push(placed));
    }
  }
  // Whatever else the backend left in the paper's working diagnostics folder (the
  // supplements-only visit's page snapshots, 0.5.11 on Windows) goes with the rest:
  // nothing diagnostic stays beside the papers.
  const sweep = (dir: string) => {
    if (!existsSync(dir) || !statSync(dir).isDirectory() || !owned(dir)) return;
    for (const entry of readdirSync(dir)) {
      const file = join(dir, entry);
      if (statSync(file).isDirectory()) sweep(file);
      else if (!gathered(file)) toDiagnostics(file, entry);
    }
  };
  sweep(paperLayout.workDiagnosticsDir);
  const room = Math.min(...toPlace.map(({ what }) => diagnosticEnd(layout, what).room));
  for (const { source, what, then } of toPlace) {
    const placed = placeFile(source, join(layout.diagnosticsDir, diagnosticName(layout, what, room)), ownerOf(source));
    replacements.set(source, placed);
    then?.(placed);
  }
  updateRecordPaths(moved, replacements);
  if (typeof result.trace?.file === 'string') result.trace.file = replacements.get(result.trace.file) || result.trace.file;
  // Emptied run folders and the backend's working diagnostics folder.
  for (const folder of runFolders) {
    if (owned(folder)) pruneEmpty(folder);
  }
  pruneWork(paperLayout);
  return result;
}
