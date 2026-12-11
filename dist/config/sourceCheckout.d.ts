/**
 * Switches that change what is installed on this computer, or remind about releases: off by default when
 * PaperSearch runs from a source checkout (user 2026-12-07). A development run had copied another session's
 * unfinished Skill into the Skill the user's AI tools read; the guard was a variable each session had to remember.
 * An installed package (npm, a test build from `npm pack`, the private install from GitHub) has no git work tree
 * beside it, so users keep all three on.
 */
export declare const SOURCE_CHECKOUT_OFF: readonly ["PAPER_SEARCH_SKILL_AUTO_UPDATE", "PAPER_SEARCH_SCHOOL_AUTO_UPDATE", "PAPER_SEARCH_UPDATE_NOTIFY"];
/** PaperSearch runs from a git work tree (a checkout or a worktree, whose `.git` is a file), not an installed package. */
export declare function isSourceCheckout(packageRoot: string): boolean;
/**
 * In a source checkout, the switches above default to "false"; a value set in the environment or the config file
 * (loaded into the environment before this runs) wins, so a developer can still turn one on to test it.
 * Returns the switches this turned off.
 */
export declare function applySourceCheckoutDefaults(packageRoot: string, env?: NodeJS.ProcessEnv): string[];
//# sourceMappingURL=sourceCheckout.d.ts.map