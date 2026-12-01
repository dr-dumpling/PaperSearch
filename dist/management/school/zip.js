import { readFileSync, writeFileSync } from "node:fs";
import { inflateRawSync } from "node:zlib";
/**
 * One file out of a zip archive (uv's wheel, whose uv program is all that is needed): stored or deflated entries,
 * no ZIP64. The archive's SHA-256 is checked before this, so its content is what was expected.
 */
export function extractZipEntry(archive, entry, target, mode = 0o755) {
    const zip = readFileSync(archive);
    let end = -1;
    for (let i = zip.length - 22; i >= Math.max(0, zip.length - 22 - 0xffff); i -= 1) {
        if (zip.readUInt32LE(i) === 0x06054b50) {
            end = i;
            break;
        }
    }
    if (end < 0)
        throw new Error("不是 zip 文件");
    const count = zip.readUInt16LE(end + 10);
    let at = zip.readUInt32LE(end + 16);
    for (let n = 0; n < count; n += 1) {
        if (zip.readUInt32LE(at) !== 0x02014b50)
            throw new Error("zip 目录损坏");
        const method = zip.readUInt16LE(at + 10);
        const size = zip.readUInt32LE(at + 20);
        const nameLength = zip.readUInt16LE(at + 28);
        const extraLength = zip.readUInt16LE(at + 30);
        const commentLength = zip.readUInt16LE(at + 32);
        const local = zip.readUInt32LE(at + 42);
        const name = zip.toString("utf8", at + 46, at + 46 + nameLength);
        at += 46 + nameLength + extraLength + commentLength;
        if (name !== entry)
            continue;
        if (zip.readUInt32LE(local) !== 0x04034b50)
            throw new Error("zip 文件头损坏");
        const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
        const data = zip.subarray(start, start + size);
        if (method !== 0 && method !== 8)
            throw new Error(`zip 压缩方式 ${method} 不支持`);
        writeFileSync(target, method === 8 ? inflateRawSync(data) : data, { mode });
        return;
    }
    throw new Error(`zip 里没有 ${entry}`);
}
//# sourceMappingURL=zip.js.map