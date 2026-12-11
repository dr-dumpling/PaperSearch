/**
 * A path with its links followed where it exists: the backend reports real paths
 * (macOS: /private/tmp), the caller may have named the same folder through a link (/tmp).
 */
export declare function realPath(path: string): string;
/** ``path`` lies under ``dir`` (not ``dir`` itself), links followed. */
export declare function isInside(path: string, dir: string): boolean;
//# sourceMappingURL=paths.d.ts.map