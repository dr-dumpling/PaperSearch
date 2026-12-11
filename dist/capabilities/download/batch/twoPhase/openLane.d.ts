/** The open-access lane: every paper checked without a browser, OPEN_AT_ONCE at a time; the browser's part of those it found. */
import type { SchoolBackend } from "../../../../infrastructure/school/index.js";
import { type BatchState } from "./state.js";
/** The open-access lane's papers checked at once (user, 2026-11-29: fixed, not a setting). */
export declare const OPEN_AT_ONCE = 3;
/**
 * The open-access lane checks OPEN_AT_ONCE papers at once (user, 2026-11-29), each site within its own limit
 * (infrastructure/http/hostGate.ts); a paper it misses goes to the browser's lane as soon as it is known.
 */
export declare const openLane: (state: BatchState) => Promise<void>;
/** One paper's open-access check, and where it goes then. */
export declare const openItem: (state: BatchState, offset: number) => Promise<void>;
/**
 * The browser's part of an open-access paper: its supplementary files (the visit also
 * saves the page when the Markdown is wanted), then its Markdown.
 */
export declare const finishOpenItem: (state: BatchState, offset: number, laneBackend?: SchoolBackend | undefined) => Promise<void>;
//# sourceMappingURL=openLane.d.ts.map