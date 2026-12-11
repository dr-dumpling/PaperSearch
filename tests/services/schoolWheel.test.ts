import { createHash } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, sep } from "node:path";
import { describe, expect, it } from "@jest/globals";
import { packSchoolWheel, parseToml, vendoredWheels } from "../../src/management/school/wheel.js";
import { zipEntries } from "../helpers/zip.js";

const SCHOOL = join(process.cwd(), "school");
const INFO = "paper_search_school-0.1.0.dist-info";

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === "__pycache__" ? [] : sourceFiles(path);
    return [relative(SCHOOL, path).split(sep).join("/")];
  });
}

describe("the backend's wheel, packed by PaperSearch (nothing built on the user's computer)", () => {
  const out = mkdtempSync(join(tmpdir(), "psc-wheel-"));
  const wheel = packSchoolWheel(SCHOOL, out);
  const entries = zipEntries(readFileSync(wheel.file));
  const text = (name: string) => entries.get(name)!.data.toString("utf8");
  const pyproject = parseToml(readFileSync(join(SCHOOL, "pyproject.toml"), "utf8")) as any;

  it("is named for pyproject's distribution and holds every module and the files package-data names", () => {
    expect(wheel).toMatchObject({ name: "paper-search-school", version: pyproject.project.version });
    expect(wheel.file).toBe(join(out, "paper_search_school-0.1.0-py3-none-any.whl"));
    const sources = sourceFiles(join(SCHOOL, "paper_search_school"));
    const packed = [...entries.keys()].filter((name) => !name.startsWith(INFO));
    for (const module of sources.filter((file) => file.endsWith(".py") && !file.split("/").slice(0, -1).some((d) => d.includes(".")))) {
      expect(packed).toContain(module);
    }
    for (const data of ["paper_search_school/assets/capsule.html", "paper_search_school/assets/papersearch-notifier",
      "paper_search_school/publishers/schema.json"]) expect(packed).toContain(data);
    expect(packed.filter((name) => /\.pyc$|__pycache__|^tests\/|\.pyx$/.test(name))).toEqual([]);
    for (const name of packed) expect(entries.get(name)!.data.equals(readFileSync(join(SCHOOL, name)))).toBe(true);
  });

  it("keeps the macOS notifier executable", () => {
    const notifier = entries.get("paper_search_school/assets/papersearch-notifier")!;
    expect(notifier.mode & 0o111).toBe(statSync(join(SCHOOL, "paper_search_school/assets/papersearch-notifier")).mode & 0o111);
    expect(entries.get("paper_search_school/cli.py")!.mode).toBe(0o100644);
  });

  it("carries pyproject's requirements, extras and command, as setuptools writes them", () => {
    const metadata = text(`${INFO}/METADATA`);
    const head = metadata.split("\n\n")[0].split("\n");
    expect(head.slice(0, 3)).toEqual(["Metadata-Version: 2.1", "Name: paper-search-school", `Version: ${pyproject.project.version}`]);
    expect(head.filter((line) => line.startsWith("Requires-Dist: ") && !line.includes("extra =="))
      .map((line) => line.slice("Requires-Dist: ".length))).toEqual(pyproject.project.dependencies);
    expect(head).toContain("Provides-Extra: ego");
    expect(head).toContain('Requires-Dist: websockets>=13,<18; extra == "ego"');
    expect(head).toContain(`Requires-Python: ${pyproject.project["requires-python"]}`);
    expect(metadata.split("\n\n").slice(1).join("\n\n")).toBe(readFileSync(join(SCHOOL, "README.md"), "utf8"));
    expect(text(`${INFO}/entry_points.txt`)).toBe("[console_scripts]\npaper-search-school = paper_search_school.entrypoints.cli:main\n\n");
    expect(text(`${INFO}/WHEEL`)).toContain("Root-Is-Purelib: true\nTag: py3-none-any\n");
    expect(text(`${INFO}/LICENSE`)).toBe(readFileSync(join(SCHOOL, "LICENSE"), "utf8"));
  });

  it("lists every file in RECORD with its hash and size", () => {
    const record = text(`${INFO}/RECORD`).trim().split("\n");
    expect(record.pop()).toBe(`${INFO}/RECORD,,`);
    expect(record.map((line) => line.split(",")[0]).sort()).toEqual([...entries.keys()].filter((name) => name !== `${INFO}/RECORD`).sort());
    for (const line of record) {
      const [name, hash, size] = line.split(",");
      const data = entries.get(name)!.data;
      expect([hash, Number(size)]).toEqual([`sha256=${createHash("sha256").update(data).digest("base64url")}`, data.length]);
    }
  });

  it("is the same zip from the same sources", () => {
    const again = packSchoolWheel(SCHOOL, mkdtempSync(join(tmpdir(), "psc-wheel-")));
    expect(readFileSync(again.file).equals(readFileSync(wheel.file))).toBe(true);
  });

  it("carries proxy-tools prebuilt, the one dependency PyPI has only as source", () => {
    const vendored = vendoredWheels(join(SCHOOL, "vendor"));
    expect(vendored.map((wheel) => wheel.name)).toEqual(["proxy-tools"]);
    const metadata = zipEntries(readFileSync(vendored[0].file)).get("proxy_tools-0.1.0.dist-info/METADATA")!.data.toString("utf8");
    expect(metadata).toContain("Name: proxy_tools\nVersion: 0.1.0\n");
    expect(createHash("sha256").update(readFileSync(vendored[0].file)).digest("hex"))
      .toBe("5fa5b47081a4e759c8871bdf3d6f11dd2f3b8a693c910c621fdabb8a74d01625");
  });

  it("carries each prebuilt wheel's license texts, which the wheel itself lacks", () => {
    // proxy_tools' wheel has no license file (2026-12-10): vendor/LICENSE-<name> goes with the backend's wheel, and with
    // the npm package (package.json's files has school/vendor/).
    for (const file of readdirSync(join(SCHOOL, "vendor")).filter((name) => name.endsWith(".whl"))) {
      const license = `vendor/LICENSE-${file.split("-")[0]}`;
      expect(pyproject.project["license-files"]).toContain(license);
      expect(text(`${INFO}/${license}`)).toBe(readFileSync(join(SCHOOL, license), "utf8"));
      expect(text(`${INFO}/NOTICE`)).toContain(license);
    }
  });
});

describe("the TOML pyproject.toml is written in", () => {
  it("reads tables, keys, strings, arrays over lines and inline tables", () => {
    expect(parseToml([
      "# comment", "[project]", 'name = "a-b" # trailing', "n = 3", "on = true", "authors = [{ name = \"Yu\", email = 'x' }]",
      "deps = [", '  "x>=1,<2",  # why', "  'y',", "]", "[tool.setuptools.package-data]", 'pkg = ["a/*.json"]',
      'quoted."k.k" = "\\u00e9\\"q"', "",
    ].join("\n"))).toEqual({
      project: { name: "a-b", n: 3, on: true, authors: [{ name: "Yu", email: "x" }], deps: ["x>=1,<2", "y"] },
      tool: { setuptools: { "package-data": { pkg: ["a/*.json"], quoted: { "k.k": 'é"q' } } } },
    });
  });

  it("stops, naming the line, at what it does not read", () => {
    expect(() => parseToml('[a]\nx = """\nmulti\n"""\n')).toThrow("pyproject.toml 第 2 行：不支持多行字符串");
    expect(() => parseToml("[[bin]]\n")).toThrow("第 1 行：不支持表数组");
    expect(() => parseToml("a = 1\na = 2\n")).toThrow("第 2 行：a 重复了");
    expect(() => parseToml("d = 2026-12-05\n")).toThrow("第 1 行：不支持的值");
  });
});
