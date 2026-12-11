import { type SchoolBackend, type SchoolTurn } from "../../../infrastructure/school/index.js";
import type { Searchers } from "../../../registry/searchers.js";
import { type FulltextPageVisit } from "../content/markdown/step.js";
import type { DownloadWithFallbackOptions, DownloadWithFallbackResult } from "../types.js";
import type { DownloadBatchItemResult, DownloadBatchOptions } from "./batchTypes.js";
import type { NetworkWatch } from "./networkLoss.js";
/** The other saved schools a batch's papers without access go to at its end: none for a batch given its school. */
export declare function schoolsAfterDefault(backend: SchoolBackend | undefined, options: DownloadBatchOptions): Promise<SchoolTurn[]>;
/**
 * 失败后自动重试 (the settings' 等待和提醒 page; user, 2026-11-24: off by default, whoever wants it turns it on): 原因不明
 * tried once more at the batch's end, a publisher whose site blocked it paused and tried once more after BLOCKED_PAUSE_MS.
 * Off, or a backend that does not say: 原因不明 fails at once, and a blocking site's publisher is given up for the batch
 * (接着下 goes on with it). Neither 没权限时换下一所学校 (its own switch) nor a lapsed school login (登录并继续) is one.
 */
export declare function retrySetting(backend: SchoolBackend | undefined): Promise<boolean>;
/**
 * 没权限时换下一所学校 at a batch's end (PaperSearch Pro; user, 2026-11-22): the papers still without access go to each
 * other saved school in turn, all of them with one before the next, so that the school's login is switched once, not at
 * every paper (switching to and fro had a school's login ask for a picture code, Windows 2026-11-22). ``visit`` tries
 * one paper with a school.
 */
export declare function laterSchools(schools: SchoolTurn[], waiting: () => number[], announce: (school: SchoolTurn, count: number) => Promise<void>, visit: (offset: number, school: SchoolTurn, lane?: SchoolBackend) => Promise<void>, stopped: () => boolean, together?: (offsets: number[], each: (offset: number, lane?: SchoolBackend) => Promise<void>) => Promise<void>): Promise<void>;
/**
 * A paper still without access after its schools: its last school stage says how many said so (N 所学校都没有权限); a
 * school whose visit settled nothing of access is not one of them (``accessStillMissing``).
 */
export declare function triedSchools(result: DownloadWithFallbackResult): void;
/**
 * The paper's conclusion after its visit with another saved school (``school``, its name): when that visit failed
 * without saying anything of access (the school's login system's error, a timeout, the user's turn: not 没权限, not
 * saved, not stopped), the earlier schools' 没权限 stands, the visit's end said in its message. The attempt to add after
 * the visit's own, its last school stage; undefined when the visit's outcome is the conclusion. C (Windows,
 * 2026-12-10): 出版社没开通本校 with the first school, 学校没有订阅 with the second, the third's login not back to the
 * publisher; the paper ended 外部原因 · 学校登录系统出错, where 12-08 it ended 学校没有订阅.
 */
export declare function accessStillMissing(before: DownloadWithFallbackResult, result: DownloadWithFallbackResult, school: string): DownloadWithFallbackResult["attempts"][number] | undefined;
/**
 * A saved paper's supplementary files and Markdown that lacked access, asked for again with ``request``'s school, its PDF
 * standing: the files' visit reads the page for the Markdown too when that is wanted again, as a paper's first visit
 * does (``finishOpenItem``); else the Markdown's own visit (``visit``).
 */
export declare function partsAgain(item: DownloadBatchItemResult, request: DownloadWithFallbackOptions, backend: SchoolBackend | undefined, searchers: Searchers, visit: FulltextPageVisit | undefined, watch: NetworkWatch): Promise<void>;
//# sourceMappingURL=otherSchools.d.ts.map