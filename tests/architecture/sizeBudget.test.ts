import { describe, expect, it } from "@jest/globals";
import { existsSync, readFileSync } from "fs";
import { CAPS, DOC, type Item, layerViolations, measureTs, overCap, overLimit, sizeOf, tableRows } from "../helpers/sizeBudget.js";

// docs/INTERNALS.zh.md §10: the watch list, the exceptions over the hard caps and the known layer exceptions,
// TypeScript rows. The doc is not in the public repository; there these checks are skipped. Rewrite the rows with
// `npx tsx tests/helpers/sizeBudget.ts --write` and check the plan column.
const doc = existsSync(DOC) ? readFileSync(DOC, "utf8") : "";
const withDoc = doc ? describe : describe.skip;
const isTs = (path: string) => path.startsWith("src/") || path.startsWith("pro/");
const key = (kind: string, path: string, name: string) => `${kind} ${path} ${name}`;

// The user, 2026-12-11: what belongs together may grow; the list over the watch line only shows where code is long
// (its items may grow), and only the hard caps stop it before it is thousands of lines.
withDoc("the watch list (§10.3), TypeScript", () => {
  const listed = new Map(tableRows(doc, "size-list").filter((row) => isTs(row[1]))
    .map((row) => [key(row[0], row[1], row[2]), sizeOf(row[3])]));
  const measured = new Map(measureTs().map((item: Item) => [key(item.kind, item.path, item.name), item]));
  const over = [...measured.values()].filter(overLimit);

  it("lists every file, function, class and shared-variable count over its watch line", () => {
    expect(over.filter((item) => !listed.has(key(item.kind, item.path, item.name)))
      .map((item) => `${key(item.kind, item.path, item.name)}: ${item.size}`)).toEqual([]);
  });

  it("keeps no item that is no longer over its watch line (drop it from the list)", () => {
    expect([...listed.keys()].filter((name) => !measured.has(name) || !overLimit(measured.get(name)!))).toEqual([]);
  });
});

describe("the hard caps (the user, 2026-12-11)", () => {
  it("are a file of 3000 lines, a function of 300 and a class of 120 methods; a function's lets have none", () => {
    // 120 methods: a bridge class, each method one entry point the window's page calls, belongs together (the user,
    // 2026-12-11: the progress window's Api, 84).
    expect(CAPS).toEqual({ file: 3000, function: 300, methods: 120 });
    const item = (kind: Item["kind"], size: number): Item => ({ kind, path: "src/x.ts", name: "x", size });
    expect([item("文件", 3000), item("文件", 3001), item("函数", 301), item("类", 121), item("共享变量", 100)].map(overCap))
      .toEqual([false, true, true, true, false]);
    // Over the watch line, under the cap: listed, free to grow.
    expect([overLimit(item("文件", 2000)), overCap(item("文件", 2000))]).toEqual([true, false]);
  });
});

withDoc("the hard caps (§10.3), TypeScript: a file of 3000 lines, a function of 300, a class of 120 methods", () => {
  const known = new Map(tableRows(doc, "over-cap").filter((row) => isTs(row[1]))
    .map((row) => [key(row[0], row[1], row[2]), sizeOf(row[3])]));
  const measured = new Map(measureTs().map((item: Item) => [key(item.kind, item.path, item.name), item]));
  const over = [...measured.values()].filter(overCap);

  it("has nothing over a hard cap outside the known exceptions", () => {
    expect(over.filter((item) => !known.has(key(item.kind, item.path, item.name)))
      .map((item) => `${key(item.kind, item.path, item.name)}: ${item.size}`)).toEqual([]);
  });

  it("lets no known exception grow, and keeps none under its cap", () => {
    expect(over.filter((item) => item.size > (known.get(key(item.kind, item.path, item.name)) ?? Infinity))
      .map((item) => `${key(item.kind, item.path, item.name)}: ${item.size}`)).toEqual([]);
    expect([...known.keys()].filter((name) => !measured.has(name) || !overCap(measured.get(name)!))).toEqual([]);
  });
});

withDoc("the layers (§10.2): imports go down, and into another capability only through its index.ts", () => {
  const listed = new Set(tableRows(doc, "layer-exceptions").filter((row) => isTs(row[0])).map((row) => `${row[0]} → ${row[1]}`));
  const found = new Set(layerViolations().map((edge) => `${edge.from} → ${edge.to}`));

  it("has no import against the layers outside the known exceptions", () => {
    expect([...found].filter((edge) => !listed.has(edge))).toEqual([]);
  });

  it("keeps no exception that is gone (drop it from the list)", () => {
    expect([...listed].filter((edge) => !found.has(edge))).toEqual([]);
  });
});
