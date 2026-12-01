/**
 * The publish workflow's check before npm (user, 2026-12-01: every release carries its one-sentence notes, the same
 * words as its Release): package.json has this version's, the first sentences of the tag's notes word for word, ten
 * versions at most (src/management/updates/releaseNotes.ts). maintainer/release-summary.ts writes them.
 *
 *   node --import tsx scripts/check-release-summary.ts <the tag's notes>
 */
import { readFileSync } from "node:fs";
import { summaryProblem } from "../src/management/updates/releaseNotes.js";

const notesFile = process.argv[2];
if (!notesFile) {
  console.error("Usage: node --import tsx scripts/check-release-summary.ts <notes file>");
  process.exit(2);
}
const pkg = JSON.parse(readFileSync("package.json", "utf8")) as { version: string };
const problem = summaryProblem(pkg, pkg.version, readFileSync(notesFile, "utf8"));
if (problem) {
  console.error(problem);
  process.exit(1);
}
console.log(`${pkg.version}: package.json's one-sentence notes are the tag's first sentences`);
