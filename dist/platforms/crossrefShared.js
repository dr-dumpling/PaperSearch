/**
 * One queue for every search that goes to Crossref: Crossref itself, ACM and the publisher routes
 * (SSRN, NBER, ...). Crossref counts them all against one address: with a mailto it allows 3 at once
 * and 3 a second, without one 1 and 1 (its `x-concurrency-limit` and `x-rate-limit-limit`
 * headers, 2026-12-07). A request past the third is refused at once (429, no Retry-After), and each
 * one took 13 to 20 seconds that day, so two searches at the same time (an AI tool often runs them
 * side by side) were refused: the three places are shared by every PaperSearch on this computer,
 * through files in the temporary folder, besides this process's own queue.
 */
import { closeSync, mkdirSync, openSync, readFileSync, unlinkSync, writeSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Gate } from '../infrastructure/http/hostGate.js';
import { RateLimiter } from '../infrastructure/rate-limit/RateLimiter.js';
// Two of the three in one process, so a second search on this computer is not shut out.
const AT_ONCE = 2;
const crossrefGate = new Gate(AT_ONCE);
const crossrefPace = new RateLimiter({ requestsPerSecond: 3, burstCapacity: AT_ONCE });
/** Crossref's places on this computer. */
export const MACHINE_SLOTS = 3;
const SLOT_DIR = join(tmpdir(), 'papersearch-crossref-slots');
/** A place held longer than this is taken to be left behind (Crossref answers within a minute). */
const STALE_MS = 120_000;
/** How long a request waits for a place before it goes without one (and may be refused). */
const WAIT_MS = 40_000;
function alive(pid) {
    try {
        process.kill(pid, 0);
        return true;
    }
    catch (error) {
        return error?.code === 'EPERM';
    }
}
/** A place file whose process has ended or that is too old. */
function leftBehind(path, now) {
    try {
        const [pid, since] = readFileSync(path, 'utf8').trim().split(/\s+/).map(Number);
        return !Number.isFinite(pid) || !alive(pid) || !Number.isFinite(since) || now - since > STALE_MS;
    }
    catch {
        return false;
    }
}
/**
 * Take a free place in `dir`: its path, `null` when all are held, `undefined` when the folder
 * cannot be used (then requests go without places, as before).
 */
export function takeSlot(dir = SLOT_DIR, slots = MACHINE_SLOTS, now = Date.now()) {
    try {
        mkdirSync(dir, { recursive: true });
    }
    catch {
        return undefined;
    }
    for (let index = 0; index < slots; index += 1) {
        const path = join(dir, `slot-${index}`);
        for (let attempt = 0; attempt < 2; attempt += 1) {
            try {
                const fd = openSync(path, 'wx');
                writeSync(fd, `${process.pid} ${now}`);
                closeSync(fd);
                return path;
            }
            catch (error) {
                if (error?.code !== 'EEXIST')
                    return undefined;
                if (!leftBehind(path, now))
                    break;
                try {
                    unlinkSync(path);
                }
                catch {
                    break;
                }
            }
        }
    }
    return null;
}
export function releaseSlot(path) {
    if (!path)
        return;
    try {
        unlinkSync(path);
    }
    catch {
        // Already taken back as left behind.
    }
}
async function machineSlot() {
    const until = Date.now() + WAIT_MS;
    for (;;) {
        const slot = takeSlot();
        if (slot !== null || Date.now() >= until)
            return slot;
        await new Promise(resolve => setTimeout(resolve, 300 + Math.floor(Math.random() * 300)));
    }
}
/** `request` (one call to api.crossref.org) when Crossref's limits allow it. */
export function withCrossref(request) {
    return crossrefGate.run(async () => {
        const slot = await machineSlot();
        try {
            await crossrefPace.waitForPermission();
            return await request();
        }
        finally {
            releaseSlot(slot);
        }
    });
}
//# sourceMappingURL=crossrefShared.js.map