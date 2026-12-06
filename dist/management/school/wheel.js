import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { deflateRawSync } from "node:zlib";
/** The time every zip entry carries, the earliest a zip can hold: the same sources make the same wheel. */
const ZIP_TIME = { time: 0, date: (0 << 9) | (1 << 5) | 1 };
export function packSchoolWheel(schoolDir, outDir) {
    const pyproject = parseToml(readFileSync(join(schoolDir, "pyproject.toml"), "utf8"));
    const project = table(pyproject.project, "[project]");
    for (const key of ["dynamic", "gui-scripts", "entry-points"]) {
        if (key in project)
            throw new Error(`pyproject.toml 的 [project] 里有打包程序不支持的 ${key}`);
    }
    const name = text(project.name, "project.name");
    const version = text(project.version, "project.version");
    const stem = `${name.replace(/[-_.]+/g, "_").toLowerCase()}-${version}`;
    const info = `${stem}.dist-info`;
    const files = packageFiles(schoolDir, table(table(pyproject.tool ?? {}, "[tool]").setuptools ?? {}, "[tool.setuptools]"));
    const entries = files.map((file) => ({
        name: file.name, data: readFileSync(file.path), executable: file.executable
    }));
    const licenses = strings(project["license-files"] ?? [], "project.license-files");
    const scripts = table(project.scripts ?? {}, "[project.scripts]");
    const meta = (file, content) => entries.push({ name: `${info}/${file}`, data: Buffer.from(content), executable: false });
    meta("METADATA", metadata(schoolDir, project, name, version, licenses));
    meta("WHEEL", "Wheel-Version: 1.0\nGenerator: papersearch (src/management/school/wheel.ts)\nRoot-Is-Purelib: true\nTag: py3-none-any\n\n");
    if (Object.keys(scripts).length) {
        meta("entry_points.txt", `[console_scripts]\n${Object.entries(scripts)
            .map(([command, target]) => `${command} = ${text(target, `project.scripts.${command}`)}`).join("\n")}\n\n`);
    }
    meta("top_level.txt", `${[...new Set(files.map((file) => file.name.split("/")[0]))].sort().join("\n")}\n`);
    for (const license of licenses)
        meta(license, readFileSync(join(schoolDir, license)));
    const record = entries.map((entry) => {
        if (/[,"\r\n]/.test(entry.name))
            throw new Error(`文件名不能放进 RECORD：${entry.name}`);
        const digest = createHash("sha256").update(entry.data).digest("base64url");
        return `${entry.name},sha256=${digest},${entry.data.length}`;
    });
    meta("RECORD", `${[...record, `${info}/RECORD,,`].join("\n")}\n`);
    mkdirSync(outDir, { recursive: true });
    const file = join(outDir, `${stem}-py3-none-any.whl`);
    // Written beside and moved into place: an install that stops halfway leaves no half wheel behind.
    const partial = `${file}.partial`;
    writeFileSync(partial, zip(entries));
    renameSync(partial, file);
    return { file, name, version };
}
/**
 * The files setuptools puts into the wheel for this pyproject: every package that `packages.find` finds (namespace
 * packages too, its default in pyproject: every directory without a dot in its name), each with its *.py modules and
 * the files its `package-data` patterns match. Sorted, so every build is the same zip.
 */
function packageFiles(schoolDir, setuptools) {
    // setuptools' own search without it (automatic discovery) is not followed here.
    const find = table(table(setuptools.packages, "[tool.setuptools.packages]").find, "[tool.setuptools.packages.find]");
    for (const key of Object.keys(find)) {
        if (!["where", "include"].includes(key))
            throw new Error(`pyproject.toml 的 packages.find 里有打包程序不支持的 ${key}`);
    }
    const where = strings(find.where ?? ["."], "packages.find.where");
    if (where.length !== 1 || where[0] !== ".")
        throw new Error("pyproject.toml 的 packages.find.where 只支持 [\".\"]");
    const include = strings(find.include ?? ["*"], "packages.find.include").map(globToRegExp(true));
    const data = table(setuptools["package-data"] ?? {}, "[tool.setuptools.package-data]");
    const found = new Map();
    const add = (name, path) => {
        found.set(name, { name, path, executable: (statSync(path).mode & 0o111) !== 0 });
    };
    const walk = (dir, parts) => {
        for (const entry of readdirSync(dir, { withFileTypes: true })) {
            if (!entry.isDirectory() || entry.name.includes("."))
                continue;
            const packageParts = [...parts, entry.name];
            const packageDir = join(dir, entry.name);
            if (include.some((pattern) => pattern.test(packageParts.join(".")))) {
                for (const module of readdirSync(packageDir, { withFileTypes: true })) {
                    if (module.isFile() && module.name.endsWith(".py"))
                        add([...packageParts, module.name].join("/"), join(packageDir, module.name));
                }
                const patterns = data[packageParts.join(".")];
                if (patterns !== undefined) {
                    const matchers = strings(patterns, `package-data.${packageParts.join(".")}`).map(globToRegExp(false));
                    for (const relative of filesUnder(packageDir)) {
                        if (matchers.some((pattern) => pattern.test(relative)))
                            add([...packageParts, relative].join("/"), join(packageDir, ...relative.split("/")));
                    }
                }
            }
            walk(packageDir, packageParts);
        }
    };
    walk(schoolDir, []);
    for (const key of Object.keys(data)) {
        if (![...found.keys()].some((name) => name.startsWith(`${key.replaceAll(".", "/")}/`))) {
            throw new Error(`pyproject.toml 的 package-data 写了没有找到的包：${key}`);
        }
    }
    if (!found.size)
        throw new Error(`没有找到后端的源码：${schoolDir}`);
    return [...found.values()].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}
function filesUnder(dir, prefix = "") {
    const files = [];
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
        if (entry.isDirectory())
            files.push(...filesUnder(join(dir, entry.name), relative));
        else if (entry.isFile())
            files.push(relative);
    }
    return files;
}
/** A glob as setuptools reads it: `*` and `?` within one name (or, for package names, across their dots), `**` over folders. */
function globToRegExp(dotted) {
    return (glob) => {
        let pattern = "";
        for (let i = 0; i < glob.length; i++) {
            const c = glob[i];
            if (c === "*" && glob[i + 1] === "*" && !dotted) {
                pattern += glob[i + 2] === "/" ? "(?:.*/)?" : ".*";
                i += glob[i + 2] === "/" ? 2 : 1;
            }
            else if (c === "*")
                pattern += dotted ? ".*" : "[^/]*";
            else if (c === "?")
                pattern += dotted ? "." : "[^/]";
            else
                pattern += c.replace(/[\\^$+.()|{}[\]]/g, "\\$&");
        }
        return new RegExp(`^${pattern}$`);
    };
}
function metadata(schoolDir, project, name, version, licenses) {
    const lines = ["Metadata-Version: 2.1", `Name: ${name}`, `Version: ${version}`];
    if (project.description !== undefined)
        lines.push(`Summary: ${text(project.description, "project.description")}`);
    const authors = (project.authors === undefined ? [] : list(project.authors, "project.authors"))
        .map((author) => table(author, "project.authors"));
    const named = authors.filter((author) => author.name !== undefined).map((author) => text(author.name, "author.name"));
    if (named.length)
        lines.push(`Author: ${named.join(", ")}`);
    if (project.license !== undefined)
        lines.push(`License: ${text(project.license, "project.license")}`);
    if (project["requires-python"] !== undefined)
        lines.push(`Requires-Python: ${text(project["requires-python"], "project.requires-python")}`);
    for (const license of licenses)
        lines.push(`License-File: ${license}`);
    for (const requirement of strings(project.dependencies ?? [], "project.dependencies"))
        lines.push(`Requires-Dist: ${requirement}`);
    for (const [extra, requirements] of Object.entries(table(project["optional-dependencies"] ?? {}, "[project.optional-dependencies]"))) {
        lines.push(`Provides-Extra: ${extra}`);
        for (const requirement of strings(requirements, `optional-dependencies.${extra}`)) {
            lines.push(`Requires-Dist: ${requirement.includes(";") ? `${requirement.replace(/\s*;\s*/, "; (")}) and extra == "${extra}"` : `${requirement}; extra == "${extra}"`}`);
        }
    }
    let readme = "";
    if (project.readme !== undefined) {
        const file = text(project.readme, "project.readme");
        if (!file.toLowerCase().endsWith(".md"))
            throw new Error("pyproject.toml 的 readme 只支持 Markdown 文件");
        lines.push("Description-Content-Type: text/markdown");
        readme = readFileSync(join(schoolDir, file), "utf8");
    }
    return `${lines.join("\n")}\n\n${readme}`;
}
// ---- a zip, as a wheel is --------------------------------------------------------------------------------------
const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++)
        c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
});
function crc32(data) {
    let crc = 0xffffffff;
    for (const byte of data)
        crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
    return (crc ^ 0xffffffff) >>> 0;
}
/** Deflated entries, made on Unix (so their permissions count: the macOS notifier stays executable), dated 1980-01-01. */
function zip(entries) {
    const parts = [];
    const central = [];
    let offset = 0;
    for (const entry of entries) {
        const name = Buffer.from(entry.name, "utf8");
        const body = deflateRawSync(entry.data);
        const crc = crc32(entry.data);
        const local = Buffer.alloc(30);
        local.writeUInt32LE(0x04034b50, 0);
        local.writeUInt16LE(20, 4);
        local.writeUInt16LE(0x0800, 6); // UTF-8 names
        local.writeUInt16LE(8, 8);
        local.writeUInt16LE(ZIP_TIME.time, 10);
        local.writeUInt16LE(ZIP_TIME.date, 12);
        local.writeUInt32LE(crc, 14);
        local.writeUInt32LE(body.length, 18);
        local.writeUInt32LE(entry.data.length, 22);
        local.writeUInt16LE(name.length, 26);
        const header = Buffer.alloc(46);
        header.writeUInt32LE(0x02014b50, 0);
        header.writeUInt16LE((3 << 8) | 20, 4); // made on Unix
        header.writeUInt16LE(20, 6);
        header.writeUInt16LE(0x0800, 8);
        header.writeUInt16LE(8, 10);
        header.writeUInt16LE(ZIP_TIME.time, 12);
        header.writeUInt16LE(ZIP_TIME.date, 14);
        header.writeUInt32LE(crc, 16);
        header.writeUInt32LE(body.length, 20);
        header.writeUInt32LE(entry.data.length, 24);
        header.writeUInt16LE(name.length, 28);
        header.writeUInt32LE(((entry.executable ? 0o100755 : 0o100644) << 16) >>> 0, 38);
        header.writeUInt32LE(offset, 42);
        parts.push(local, name, body);
        central.push(header, name);
        offset += local.length + name.length + body.length;
    }
    const directory = Buffer.concat(central);
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0);
    end.writeUInt16LE(entries.length, 8);
    end.writeUInt16LE(entries.length, 10);
    end.writeUInt32LE(directory.length, 12);
    end.writeUInt32LE(offset, 16);
    return Buffer.concat([...parts, directory, end]);
}
// ---- the TOML pyproject.toml uses ---------------------------------------------------------------------------
function table(value, where) {
    if (value === undefined || typeof value !== "object" || Array.isArray(value))
        throw new Error(`pyproject.toml 的 ${where} 应是表`);
    return value;
}
function list(value, where) {
    if (!Array.isArray(value))
        throw new Error(`pyproject.toml 的 ${where} 应是数组`);
    return value;
}
function text(value, where) {
    if (typeof value !== "string")
        throw new Error(`pyproject.toml 的 ${where} 应是字符串`);
    return value;
}
function strings(value, where) {
    return list(value, where).map((item) => text(item, where));
}
/**
 * TOML as pyproject.toml writes it: tables, dotted and quoted keys, basic and literal strings on one line, arrays
 * over several lines, inline tables, booleans and plain numbers. Anything else (multi-line strings, arrays of
 * tables, dates) stops it with the line it is on.
 */
export function parseToml(source) {
    const root = {};
    const defined = new Set();
    let current = root;
    let i = 0;
    let line = 1;
    const fail = (what) => {
        throw new Error(`pyproject.toml 第 ${line} 行：${what}`);
    };
    const space = (newlines) => {
        while (i < source.length) {
            const c = source[i];
            if (c === " " || c === "\t" || c === "\r")
                i++;
            else if (c === "\n" && newlines) {
                i++;
                line++;
            }
            else if (c === "#")
                while (i < source.length && source[i] !== "\n")
                    i++;
            else
                break;
        }
    };
    const basic = () => {
        if (source.startsWith('"""', i))
            fail("不支持多行字符串");
        i++;
        let value = "";
        while (source[i] !== '"') {
            if (i >= source.length || source[i] === "\n")
                fail("字符串没有结束");
            if (source[i] === "\\") {
                const c = source[i + 1];
                const simple = { '"': '"', "\\": "\\", n: "\n", t: "\t", r: "\r", b: "\b", f: "\f" };
                if (c in simple) {
                    value += simple[c];
                    i += 2;
                }
                else if (c === "u" || c === "U") {
                    const size = c === "u" ? 4 : 8;
                    const hex = source.slice(i + 2, i + 2 + size);
                    if (!new RegExp(`^[0-9A-Fa-f]{${size}}$`).test(hex))
                        fail("转义写错了");
                    value += String.fromCodePoint(parseInt(hex, 16));
                    i += 2 + size;
                }
                else
                    fail("不支持的转义");
            }
            else
                value += source[i++];
        }
        i++;
        return value;
    };
    const literal = () => {
        if (source.startsWith("'''", i))
            fail("不支持多行字符串");
        const end = source.indexOf("'", i + 1);
        const value = source.slice(i + 1, end);
        if (end < 0 || value.includes("\n"))
            fail("字符串没有结束");
        i = end + 1;
        return value;
    };
    const key = () => {
        const path = [];
        for (;;) {
            space(false);
            const c = source[i];
            if (c === '"')
                path.push(basic());
            else if (c === "'")
                path.push(literal());
            else {
                const bare = /^[A-Za-z0-9_-]+/.exec(source.slice(i))?.[0];
                if (!bare)
                    fail("键写错了");
                path.push(bare);
                i += bare.length;
            }
            space(false);
            if (source[i] !== ".")
                return path;
            i++;
        }
    };
    const value = () => {
        const c = source[i];
        if (c === '"')
            return basic();
        if (c === "'")
            return literal();
        if (c === "[") {
            i++;
            const items = [];
            for (;;) {
                space(true);
                if (source[i] === "]")
                    break;
                items.push(value());
                space(true);
                if (source[i] === ",")
                    i++;
                else if (source[i] !== "]")
                    fail("数组写错了");
            }
            i++;
            return items;
        }
        if (c === "{") {
            i++;
            const inline = {};
            space(false);
            if (source[i] === "}") {
                i++;
                return inline;
            }
            for (;;) {
                const path = key();
                if (source[i] !== "=")
                    fail("缺少 =");
                i++;
                space(false);
                assign(inline, path, value());
                space(false);
                if (source[i] === "}")
                    break;
                if (source[i] !== ",")
                    fail("内联表写错了");
                i++;
            }
            i++;
            return inline;
        }
        const word = /^(?:true|false|[+-]?\d+(?:\.\d+)?)(?=[\s,\]}#]|$)/.exec(source.slice(i))?.[0];
        if (!word)
            return fail("不支持的值");
        i += word.length;
        return word === "true" ? true : word === "false" ? false : Number(word);
    };
    const descend = (start, path, create) => {
        let node = start;
        for (const part of path) {
            if (node[part] === undefined && create)
                node[part] = {};
            const next = node[part];
            if (next === undefined || typeof next !== "object" || Array.isArray(next))
                fail(`${path.join(".")} 不是表`);
            node = next;
        }
        return node;
    };
    const assign = (target, path, item) => {
        const parent = descend(target, path.slice(0, -1), true);
        const last = path[path.length - 1];
        if (last in parent)
            fail(`${path.join(".")} 重复了`);
        parent[last] = item;
    };
    for (;;) {
        space(true);
        if (i >= source.length)
            return root;
        if (source[i] === "[") {
            if (source[i + 1] === "[")
                fail("不支持表数组 [[...]]");
            i++;
            const path = key();
            if (source[i] !== "]")
                fail("表名写错了");
            i++;
            current = descend(root, path, true);
            if (defined.has(current))
                fail(`[${path.join(".")}] 重复了`);
            defined.add(current);
        }
        else {
            const path = key();
            if (source[i] !== "=")
                fail("缺少 =");
            i++;
            space(false);
            assign(current, path, value());
        }
        space(false);
        if (i < source.length && source[i] !== "\n")
            fail("一行只能写一项");
    }
}
/** The prebuilt wheels the package carries (school/vendor): name and file, the name as pip writes it. */
export function vendoredWheels(dir) {
    if (!existsSync(dir))
        return [];
    return readdirSync(dir).filter((file) => file.endsWith(".whl")).sort()
        .map((file) => ({ name: file.split("-")[0].replace(/_/g, "-"), file: join(dir, file) }));
}
//# sourceMappingURL=wheel.js.map