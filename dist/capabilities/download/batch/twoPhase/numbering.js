/** Papers saved so far, open access and through the school. */
export function savedCount(counts) {
    return counts.openSettled + counts.succeeded;
}
/** Papers finished so far: saved, failed or left by the stop. */
export function doneCount(counts) {
    return savedCount(counts) + counts.failed + counts.stoppedPapers;
}
/**
 * The school lane's step in its log line: the papers it finished, those waiting for the end, those downloading beside
 * this one (Windows 2026-11-22: every line said 1/7 while papers waited; 并行下载, 2026-11-29: four at once said 2/21).
 */
export function schoolStep(counts) {
    return counts.succeeded + counts.failed + counts.stoppedPapers + counts.withoutAccessYet + counts.unexplainedYet + counts.inFlight;
}
/** The window's position of the next paper finished: one after those done. */
export function nextPosition(id, total, counts) {
    const done = doneCount(counts);
    return { id, index: done + 1, total, done, succeeded: savedCount(counts), failed: counts.failed };
}
/**
 * A paper's position for its school visit: after those gone through, the waiting ones counted (the window's "k / N"
 * goes on); the counts are of those finished.
 */
export function schoolVisitPosition(id, total, counts) {
    const position = nextPosition(id, total, counts);
    return { ...position, index: position.index + counts.withoutAccessYet + counts.partsYet + counts.unexplainedYet };
}
//# sourceMappingURL=numbering.js.map