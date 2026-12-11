import { existsSync } from "node:fs";
import { join } from "node:path";
/**
 * Switches that change what is installed on this computer, or remind about releases: off by default when
 * PaperSearch runs from a source checkout (user 2026-12-07). A development run had copied another session's
 * unfinished Skill into the Skill the user's AI tools read; the guard was a variable each session had to remember.
 * An installed package (npm, a test build from `npm pack`, the private install from GitHub) has no git work tree
 * beside it, so users keep all three on.
 */
export const SOURCE_CHECKOUT_OFF = [
    "PAPER_SEARCH_SKILL_AUTO_UPDATE",
    "PAPER_SEARCH_SCHOOL_AUTO_UPDATE",
    "PAPER_SEARCH_UPDATE_NOTIFY",
];
/** PaperSearch runs from a git work tree (a checkout or a worktree, whose `.git` is a file), not an installed package. */
export function isSourceCheckout(packageRoot) {
    return existsSync(join(packageRoot, ".git"));
}
/**
 * In a source checkout, the switches above default to "false"; a value set in the environment or the config file
 * (loaded into the environment before this runs) wins, so a developer can still turn one on to test it.
 * Returns the switches this turned off.
 */
export function applySourceCheckoutDefaults(packageRoot, env = process.env) {
    if (!isSourceCheckout(packageRoot))
        return [];
    const off = [];
    for (const key of SOURCE_CHECKOUT_OFF) {
        if (env[key] !== undefined && env[key] !== "")
            continue;
        env[key] = "false";
        off.push(key);
    }
    return off;
}
//# sourceMappingURL=sourceCheckout.js.map