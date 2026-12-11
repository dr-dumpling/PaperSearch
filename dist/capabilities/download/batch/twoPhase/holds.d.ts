/** Holding a publisher's papers: a school login lapsed mid-batch, its site blocking the batch; the publisher a paper is counted under. */
import { type BlockedUntried } from "../../../../infrastructure/school/index.js";
import type { DownloadWithFallbackOptions } from "../../types.js";
import type { HourlyWatch } from "../hourlyWait.js";
import { type BatchState } from "./state.js";
/**
 * How long a publisher's papers wait after its site blocked one of them (被网站拦截: its human verification not passed,
 * its block page): the batch goes on with the other publishers meanwhile, then tries them once more (user, 2026-11-23).
 * Ten minutes: JAMA's first block in the publisher sweep had cleared within five (the re-check interval the user set for
 * a blocked journal, 2026-11-16), its second held for the 47 minutes the batch went on hitting it; with one retry only,
 * twice that interval. Shorter than the half hour after which a publisher's school session lapsed unused (Wiley,
 * 2026-11-12), so nothing is loaded from the blocking site to keep it.
 */
export declare const BLOCKED_PAUSE_MS: number;
export declare const prefixOf: (state: BatchState, offset: number) => string;
/**
 * A paper's publisher: its own visit's, else CNKI for a CNKI article (its site's verification holds all of them, whatever
 * their DOI: user, 2026-12-06), else its DOI prefix's as learned so far, else the prefix.
 */
export declare const publisherOf: (state: BatchState, offset: number) => string;
export declare const learnPublisher: (state: BatchState, offset: number, name: unknown) => void;
export declare const cameThrough: (state: BatchState, offset: number) => void;
export declare const wentThrough: (state: BatchState, offset: number) => boolean;
/**
 * The request, its school stage also naming its publisher (``learnPublisher``)
 * and where its wait on a school login ended (``waitEnded``).
 */
export declare const watchingSchool: <T extends DownloadWithFallbackOptions>(state: BatchState, request: T, offset: number) => T;
/**
 * ``offset`` stopped at the school's sign-in page: its publisher's papers wait for the user. A publisher whose school login
 * stops working mid-batch (its papers came through the school, then one stops at the school's own sign-in page): its
 * papers wait, their PDF, supplementary files and Markdown alike, the others go on, and they go on when the user presses
 * 登录并继续 in the window (the user, 2026-11-15: Science's session lapsed after 84 articles and a misread login page
 * failed the other 540). Publishers by name (user, 2026-11-17: a publisher's journals of other DOI prefixes, Elsevier's
 * 10.1053/ and ARD's 10.1136/ beside 10.1016/, wait with it), each paper's as its school visit named it, else its DOI
 * prefix's as learned so far, else the prefix itself (publisherOf).
 */
export declare const hold: (state: BatchState, offset: number) => void;
/** ``offset`` held its publisher before and stopped at the school's sign-in page again after 登录并继续: not held again. */
export declare const heldAgain: (state: BatchState, offset: number) => boolean;
/**
 * ``key``'s site blocked the batch (``why``): the publisher's papers wait, the others go on. ``offset``, the paper it
 * blocked, waits with them; none when the paper was saved and only its files were refused as too many requests.
 * A publisher whose site blocks the batch (被网站拦截: its human verification not passed, its block page): its papers
 * wait in ``held`` too, the others go on, and they are tried once more after BLOCKED_PAUSE_MS, without the user; blocked
 * again then, the publisher is given up for this batch (user, 2026-11-23: JAMA blocked after about 15 papers, and 21
 * of 28 each waited out its verification, at the end again with the retry of 原因不明 and with the next school).
 */
export declare const pauseBlocked: (state: BatchState, key: string, why: string, offset?: number) => void;
/** Pauses with none of their publisher's papers left to wait (its files refused on its last paper): not waited out. */
export declare const dropEmptyPauses: (state: BatchState) => void;
/** ``offset``'s publisher's site blocked it again after the pause, or at the batch's end: given up for this batch. */
export declare const giveUp: (state: BatchState, offset: number) => void;
/**
 * ``offset``, not saved, blocked by its publisher's site, without 失败后自动重试: one of BLOCKED_IN_ROW in a row. Its
 * publisher given up already (the paper was still in a window then): failed, counted for nothing, and not said to leave
 * the others going on (Windows, 2026-12-11: "连续第 1 篇……其他篇目接着试" after "本批不再试").
 */
export declare const blockedOnce: (state: BatchState, offset: number) => void;
/** Blocked publishers whose pause is over: their papers go first, once more. */
export declare const releaseBlocked: (state: BatchState) => void;
/** The user pressed 登录并继续 (or 终止) in the window: held papers go on first. Blocked ones whose pause is over too. */
export declare const takeRequests: (state: BatchState) => void;
/**
 * ``offset`` waits in place for its publisher's hour (one after another, or a page read at the batch's end): the window
 * says so every second and the user's stop there is heard (``takeRequests``). None for a backend that passes on no
 * requests: it would hear no stop.
 */
export declare const hourlyWatch: (state: BatchState, offset: number) => HourlyWatch | undefined;
/**
 * How a paper of a publisher given up was left untried (blocked_paused): its papers paused and blocked again when tried
 * once more (``triedAgain``), else BLOCKED_IN_ROW of them blocked one after another (giveUp, blockedOnce).
 */
export declare const givenUpHow: (state: BatchState, offset: number) => BlockedUntried;
/**
 * A paper its publisher's pause left untried: its school stage says so (``code``; ``how``, for blocked_paused, as it
 * came to it), or, its PDF from open access standing, its files.
 */
export declare const untried: (state: BatchState, offset: number, code: "login_paused" | "blocked_paused", files: string, how: BlockedUntried) => void;
/** The held papers end as paused (the batch stopped): returns them, no longer held. */
export declare const markPaused: (state: BatchState) => number[];
//# sourceMappingURL=holds.d.ts.map