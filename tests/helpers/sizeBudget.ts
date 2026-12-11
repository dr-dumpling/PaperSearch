/**
 * The architecture rules of docs/INTERNALS.zh.md §10, measured on the TypeScript side: sizes against the watch
 * line (the watch list) and the hard caps (the few known exceptions over them), and imports against the layers (the
 * known exceptions). The tests in tests/architecture/ compare these with the tables in that doc; `npx tsx
 * tests/helpers/sizeBudget.ts --write` rewrites the TypeScript rows of the tables from the code (keeping each row's
 * plan).
 */
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "fs";
import { dirname, join, relative, resolve } from "path";
import ts from "typescript";

export const DOC = "docs/INTERNALS.zh.md";
/** The watch line: over it an item is on the watch list, and may grow (the user, 2026-12-11). */
export const LIMITS = { file: 1000, function: 150, methods: 40, lets: 8 };
export const HINTS = { file: 600, function: 80, methods: 30, lets: 5 };
/** The hard caps: over them the tests fail (a function's top-level lets have none). */
export const CAPS = { file: 3000, function: 300, methods: 120 };
const ROOTS = ["src", "pro/src"];

export type Kind = "文件" | "函数" | "类" | "共享变量";
export interface Item { kind: Kind; path: string; name: string; size: number }

function sourceFiles(root: string): string[] {
  if (!existsSync(root)) return [];
  return readdirSync(root).flatMap((name) => {
    const path = join(root, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return name.endsWith(".ts") && !name.endsWith(".d.ts") ? [path] : [];
  });
}

export function tsFiles(): string[] {
  return ROOTS.flatMap(sourceFiles).map((path) => path.split("\\").join("/")).sort();
}

function lineCount(text: string): number {
  return text.split("\n").length - (text.endsWith("\n") ? 1 : 0);
}

function nameOf(node: ts.Node, src: ts.SourceFile): string | undefined {
  if ((ts.isFunctionDeclaration(node) || ts.isMethodDeclaration(node)) && node.name) return node.name.getText(src);
  if ((ts.isArrowFunction(node) || ts.isFunctionExpression(node)) && node.parent) {
    const parent = node.parent;
    if (ts.isVariableDeclaration(parent) || ts.isPropertyAssignment(parent) || ts.isPropertyDeclaration(parent)) return parent.name.getText(src);
  }
  return undefined;
}

/** Every file, named function (nested ones as outer.inner), class and function's top-level lets, with sizes. */
export function measureTs(): Item[] {
  const items: Item[] = [];
  for (const path of tsFiles()) {
    const text = readFileSync(path, "utf8");
    items.push({ kind: "文件", path, name: "—", size: lineCount(text) });
    const src = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true);
    const line = (pos: number) => src.getLineAndCharacterOfPosition(pos).line;
    const visit = (node: ts.Node, outer: string[]) => {
      let scope = outer;
      if (ts.isClassDeclaration(node) && node.name) {
        const methods = node.members.filter((member) => ts.isMethodDeclaration(member)).length;
        items.push({ kind: "类", path, name: node.name.getText(src), size: methods });
        scope = [...outer, node.name.getText(src)];
      }
      const name = nameOf(node, src);
      if (name) {
        const qualified = [...outer, name].join(".");
        items.push({ kind: "函数", path, name: qualified, size: line(node.end) - line(node.getStart(src)) + 1 });
        const body = (node as ts.FunctionLikeDeclaration).body;
        if (body && ts.isBlock(body)) {
          const lets = body.statements.filter((statement) => ts.isVariableStatement(statement) && statement.declarationList.flags & ts.NodeFlags.Let)
            .reduce((sum, statement) => sum + (statement as ts.VariableStatement).declarationList.declarations.length, 0);
          items.push({ kind: "共享变量", path, name: qualified, size: lets });
        }
        scope = [...outer, name];
      }
      ts.forEachChild(node, (child) => visit(child, scope));
    };
    visit(src, []);
  }
  return items;
}

const LIMIT_OF: Record<Kind, number> = { 文件: LIMITS.file, 函数: LIMITS.function, 类: LIMITS.methods, 共享变量: LIMITS.lets };
const HINT_OF: Record<Kind, number> = { 文件: HINTS.file, 函数: HINTS.function, 类: HINTS.methods, 共享变量: HINTS.lets };
const CAP_OF: Record<Kind, number> = { 文件: CAPS.file, 函数: CAPS.function, 类: CAPS.methods, 共享变量: Infinity };
export const overLimit = (item: Item) => item.size > LIMIT_OF[item.kind];
export const overHint = (item: Item) => item.size > HINT_OF[item.kind] && !overLimit(item);
export const overCap = (item: Item) => item.size > CAP_OF[item.kind];

/** The layer of a source file (1 entry … 6 config and models) and its group inside layer 3. */
export function layerOf(path: string): { layer: number; group: string } | undefined {
  const rel = path.replace(/^pro\/src\//, "pro/");
  if (rel === "src/cli.ts") return { layer: 1, group: "cli" };
  const [top, second, third] = rel.split("/");
  // PaperSearch Pro's Markdown extends the download capability.
  if (top === "pro") return { layer: 3, group: "capabilities/download" };
  if (top !== "src") return undefined;
  switch (second) {
    case "core": return { layer: 2, group: "core" };
    case "capabilities": return { layer: 3, group: `capabilities/${third}` };
    case "management": case "skills": return { layer: 3, group: "management" };
    case "services": return { layer: 3, group: "services" };
    case "registry": case "platforms": return { layer: 4, group: "sources" };
    case "infrastructure": case "utils": return { layer: 5, group: "infrastructure" };
    case "config": case "models": return { layer: 6, group: "config" };
    default: return undefined;
  }
}

export interface Edge { from: string; to: string }

/**
 * Imports that go up a layer, or reach into another group of layer 3: one capability may use another
 * only through that capability's index.ts, its public entry.
 */
export function layerViolations(): Edge[] {
  const files = new Set(tsFiles());
  const edges: Edge[] = [];
  for (const path of files) {
    const text = readFileSync(path, "utf8");
    const from = layerOf(path);
    if (!from) continue;
    for (const match of text.matchAll(/(?:from\s+|import\s*\(\s*)["'](\.{1,2}\/[^"']+)["']/g)) {
      const target = resolve(dirname(path), match[1]).replace(/\.js$/, ".ts");
      const to = relative(process.cwd(), existsSync(target) ? target : join(target.replace(/\.ts$/, ""), "index.ts")).split("\\").join("/");
      const layer = layerOf(to);
      if (!layer || to === path) continue;
      const up = layer.layer < from.layer;
      const across = layer.layer === 3 && from.layer === 3 && layer.group !== from.group
        && !(layer.group.startsWith("capabilities/") && to === `src/${layer.group}/index.ts`);
      if (up || across) edges.push({ from: path, to });
    }
  }
  return [...new Map(edges.map((edge) => [`${edge.from} → ${edge.to}`, edge])).values()]
    .sort((a, b) => `${a.from}${a.to}`.localeCompare(`${b.from}${b.to}`));
}

/** The rows of a marked table in the doc: `<!-- name:start -->` … `<!-- name:end -->`. */
export function tableRows(doc: string, name: string): string[][] {
  const start = doc.indexOf(`<!-- ${name}:start -->`), end = doc.indexOf(`<!-- ${name}:end -->`);
  if (start < 0 || end < 0) return [];
  return doc.slice(start, end).split("\n").filter((line) => /^\|(?!\s*[-—]{3})/.test(line)).slice(1)
    .map((line) => line.split("|").slice(1, -1).map((cell) => cell.trim().replace(/^`|`$/g, "")));
}

function replaceRows(doc: string, name: string, keep: (row: string[]) => boolean, rows: string[][], header: string): string {
  const start = doc.indexOf(`<!-- ${name}:start -->`), end = doc.indexOf(`<!-- ${name}:end -->`);
  const kept = tableRows(doc, name).filter(keep);
  const all = [...kept, ...rows].sort((a, b) => a.join(" ").localeCompare(b.join(" ")));
  const cell = (text: string) => (/^[\w./-]+\/[\w./-]+$/.test(text) ? `\`${text}\`` : text);
  const body = all.map((row) => `| ${row.map(cell).join(" | ")} |`).join("\n");
  return `${doc.slice(0, start)}<!-- ${name}:start -->\n${header}\n${body}\n${doc.slice(end)}`;
}

const isTsPath = (path: string) => path.startsWith("src/") || path.startsWith("pro/");
export const sizeOf = (cell: string) => Number((cell.match(/\d+/) || ["NaN"])[0]);
const UNIT: Record<Kind, string> = { 文件: "行", 函数: "行", 类: "个方法", 共享变量: "个" };

if (process.argv[1] && process.argv[1].endsWith("sizeBudget.ts") && process.argv.includes("--write")) {
  let doc = readFileSync(DOC, "utf8");
  const plans = new Map(tableRows(doc, "size-list").map((row) => [`${row[0]} ${row[1]} ${row[2]}`, row[4]]));
  const rows = measureTs().filter(overLimit).map((item) => [item.kind, item.path, item.name, `${item.size} ${UNIT[item.kind]}`,
    plans.get(`${item.kind} ${item.path} ${item.name}`) || "待排期"]);
  doc = replaceRows(doc, "size-list", (row) => !isTsPath(row[1]), rows, "| 种类 | 位置 | 名称 | 现在 | 计划 |\n|---|---|---|---|---|");
  const capPlans = new Map(tableRows(doc, "over-cap").map((row) => [`${row[0]} ${row[1]} ${row[2]}`, row[4]]));
  const capped = measureTs().filter(overCap).map((item) => [item.kind, item.path, item.name, `${item.size} ${UNIT[item.kind]}`,
    capPlans.get(`${item.kind} ${item.path} ${item.name}`) || "待拆"]);
  doc = replaceRows(doc, "over-cap", (row) => !isTsPath(row[1]), capped, "| 种类 | 位置 | 名称 | 现在 | 计划 |\n|---|---|---|---|---|");
  const reasons = new Map(tableRows(doc, "layer-exceptions").map((row) => [`${row[0]} ${row[1]}`, row[2]]));
  const edges = layerViolations().map((edge) => [edge.from, edge.to, reasons.get(`${edge.from} ${edge.to}`) || "待理顺"]);
  doc = replaceRows(doc, "layer-exceptions", (row) => !isTsPath(row[0]), edges,
    "| 导入方 | 被导入 | 计划 |\n|---|---|---|");
  writeFileSync(DOC, doc);
  console.log(`size-list: ${rows.length} TypeScript rows; over-cap: ${capped.length}; layer-exceptions: ${edges.length}`);
}
if (process.argv[1] && process.argv[1].endsWith("sizeBudget.ts") && process.argv.includes("--hints")) {
  for (const item of measureTs().filter(overHint)) console.log(`${item.kind}\t${item.path}\t${item.name}\t${item.size}`);
}
