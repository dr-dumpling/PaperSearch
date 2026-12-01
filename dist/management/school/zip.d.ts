/**
 * One file out of a zip archive (uv's wheel, whose uv program is all that is needed): stored or deflated entries,
 * no ZIP64. The archive's SHA-256 is checked before this, so its content is what was expected.
 */
export declare function extractZipEntry(archive: string, entry: string, target: string, mode?: number): void;
//# sourceMappingURL=zip.d.ts.map