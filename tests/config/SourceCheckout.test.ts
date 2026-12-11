import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "@jest/globals";
import { applySourceCheckoutDefaults, isSourceCheckout } from "../../src/config/sourceCheckout.js";

// User 2026-12-07: a development run had copied an unfinished Skill into the installed one.
describe("running from a source checkout", () => {
  const dirs: string[] = [];
  const dir = () => {
    const made = mkdtempSync(join(tmpdir(), "paper-search-checkout-"));
    dirs.push(made);
    return made;
  };
  afterEach(() => dirs.splice(0).forEach((made) => rmSync(made, { recursive: true, force: true })));

  it("is told by a git work tree beside the package: a checkout's .git folder or a worktree's .git file", () => {
    const checkout = dir();
    mkdirSync(join(checkout, ".git"));
    const worktree = dir();
    writeFileSync(join(worktree, ".git"), "gitdir: /somewhere/.git/worktrees/x\n");
    expect(isSourceCheckout(checkout)).toBe(true);
    expect(isSourceCheckout(worktree)).toBe(true);
    expect(isSourceCheckout(dir())).toBe(false);
  });

  it("turns the installing and reminding switches off unless set, and leaves an installed package as it is", () => {
    const checkout = dir();
    mkdirSync(join(checkout, ".git"));
    const env: NodeJS.ProcessEnv = { PAPER_SEARCH_UPDATE_NOTIFY: "true", PAPER_SEARCH_SCHOOL_AUTO_UPDATE: "" };
    expect(applySourceCheckoutDefaults(checkout, env)).toEqual(["PAPER_SEARCH_SKILL_AUTO_UPDATE", "PAPER_SEARCH_SCHOOL_AUTO_UPDATE"]);
    expect(env).toEqual({ PAPER_SEARCH_UPDATE_NOTIFY: "true", PAPER_SEARCH_SKILL_AUTO_UPDATE: "false", PAPER_SEARCH_SCHOOL_AUTO_UPDATE: "false" });

    const installed: NodeJS.ProcessEnv = {};
    expect(applySourceCheckoutDefaults(dir(), installed)).toEqual([]);
    expect(installed).toEqual({});
  });
});
