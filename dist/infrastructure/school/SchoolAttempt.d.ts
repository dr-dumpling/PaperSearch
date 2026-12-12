import type { SchoolTrace } from "./types.js";
/**
 * Chrome did not start where this command runs, without its own sandbox either (the launch's rule, backend.py
 * _chrome_persistent, record 732; WorkBuddy, 2026-12-11: macOS forbade its helpers their sandbox). The backend says
 * browser_closed with chrome_sandbox_blocked; the command line gives it this code of its own, the user's way out being
 * another: the system terminal, not the app it runs in (leaving WorkBuddy's command sandbox did not help, as told).
 */
export declare const CHROME_SANDBOX_BLOCKED = "chrome_sandbox_blocked";
/** What to do about it, said once a batch: its first paper's note, last line, finished card, JSON, `paper-search failures`. */
export declare const CHROME_BLOCKED_HINT = "\u8BF7\u5728\u7CFB\u7EDF\u7EC8\u7AEF\uFF08macOS \u7684\u201C\u7EC8\u7AEF\u201D\u3001Windows \u7684 PowerShell\uFF09\u91CC\u8FD0\u884C\u540C\u4E00\u6761\u4E0B\u8F7D\u547D\u4EE4";
/**
 * A batch's paper after the download profile could not be had (another download on it, or this command's own browser
 * that would not end): not tried this way, left for 接着下 (SchoolBackendClient.profileStuck, 2026-12-12).
 */
export declare const PROFILE_BUSY_UNTRIED = "profile_busy_untried";
/**
 * How a blocking publisher's paper was left untried (blocked_paused), each said as it happened. Windows, 2026-12-10:
 * PLOS answered three papers in a row with HTTP 429, the batch gave its other 7 up at once, no pause, no stop, and their
 * note said "暂停 10 分钟再试时仍被拦截，或任务已终止". ``after_pause``: its papers paused, blocked again when tried once
 * more; ``in_row``: ``{count}`` of its papers blocked one after another without 失败后自动重试, no pause; ``stopped``: the
 * user stopped the batch while its papers were paused.
 */
export type BlockedUntried = "after_pause" | "in_row" | "stopped";
export declare function blockedUntriedDetails(how: BlockedUntried, inRow: number): {
    code: "blocked_paused";
    message: string;
};
export declare function stoppedNote(code: string | undefined): string | undefined;
/** ``code``'s own cause behind its merged wording; undefined where the wording says it all. */
export declare function schoolReasonDetail(code: string | undefined): string | undefined;
/** The wording with its code's own cause after it: "学校没有权限（出版社没开通本校）". */
export declare function schoolReasonWithDetail(code: string | undefined, unknown?: string): string;
/** A slow large PDF in a few words with its size: "PDF 很大（69 MB），传输超时"; without a size, the short reason. */
export declare function transferReason(sizeMb: number | undefined): string;
export declare function schoolShortReason(code: string | undefined, unknown?: string): string;
/**
 * A supplementary file's failure in a few words. The main text's reasons that speak of the PDF ("没拿到 PDF") say
 * 附录没下载成功 instead: the paper's PDF is saved (Windows, 2026-12-08: "附录未下全 1 篇：没取到 PDF 1").
 */
export declare function supplementShortReason(code: string | undefined): string;
export declare function blockedBySite(code: string | undefined): boolean;
/**
 * The kinds of verification the backend tells apart on a verification page (browser/challenge/kinds.py
 * LABELS, the same keys and names): the record names the one a paper last waited on (the user, 2026-11-25).
 */
export declare const CHALLENGE_TYPE_LABELS: Readonly<Record<string, string>>;
export declare function unrecognisedVerification(code: string | undefined, trace?: {
    challengeType?: unknown;
}): boolean;
export declare function schoolAttemptDetails(code: string, trace?: SchoolTrace): {
    code: string;
    message: string;
};
//# sourceMappingURL=SchoolAttempt.d.ts.map