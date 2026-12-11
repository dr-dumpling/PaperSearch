/**
 * The PaperSearch version this command runs: its package.json's, which the command line sets as it starts (cli.ts), as
 * it does the edition (edition.ts). The one place a release changes is package.json: the backend this command starts is
 * told this one (PAPER_SEARCH_VERSION, which the settings window's update check and the Markdown report read), and each
 * run keeps it in run.json (接着下 tries again a paper not supported then only once PaperSearch has been updated since,
 * resume.ts, user 2026-11-24). A constant of its own in SchoolBackendClient.ts stayed 0.9.1 in the 0.9.2 candidate
 * (2026-12-11). Unset (tests): "".
 */
let version = "";
export function setPaperSearchVersion(value) {
    version = value;
}
export function paperSearchVersion() {
    return version;
}
//# sourceMappingURL=version.js.map