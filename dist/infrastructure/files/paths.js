/** Paths compared as the file system has them: links followed, one folder inside another. */
import { realpathSync } from 'node:fs';
import { isAbsolute, relative, resolve } from 'node:path';
/**
 * A path with its links followed where it exists: the backend reports real paths
 * (macOS: /private/tmp), the caller may have named the same folder through a link (/tmp).
 */
export function realPath(path) {
    try {
        return realpathSync(resolve(path));
    }
    catch {
        return resolve(path);
    }
}
/** ``path`` lies under ``dir`` (not ``dir`` itself), links followed. */
export function isInside(path, dir) {
    const local = relative(realPath(dir), realPath(path));
    return !!local && !local.startsWith('..') && !isAbsolute(local);
}
//# sourceMappingURL=paths.js.map