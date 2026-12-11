import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "@jest/globals";

/**
 * The npm package is also a DeepSeek Harness (DSH) plugin: DSH's 添加插件 installs a
 * package only when package.json declares a bundle patch; the patch mounts dsh/index.js, which offers skills/ to
 * DSH sessions; the plugins page shows locale/<language>.json's meta and the manifest's icon (SVG, at most 256 KiB).
 */
const ROOT = process.cwd();
const pkg = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8"));
const NEW_FILES = ["dsh/cordis.patch.yml", "dsh/index.js", "dsh/icon.svg", "locale/en.json", "locale/zh.json"];

// Run in plain Node, as DSH loads the plugin; js-yaml (installed with eslint) parses the patch and the Skill's frontmatter.
const PROBE = `
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
const root = process.cwd();
const yaml = createRequire(root + "/package.json")("js-yaml");
const plugin = await import(pathToFileURL(root + "/dsh/index.js").href);
let provider;
const warnings = [];
plugin.apply({
  skills: { registerProvider: (create) => { provider = create({ signal: new AbortController().signal, invalidate() {} }); } },
  logger: { warn: (message) => warnings.push(message) },
});
const listed = await provider.list({});
const loaded = await provider.get(listed[0], {});
const skill = readFileSync(root + "/skills/paper-search/SKILL.md", "utf8");
console.log(JSON.stringify({
  name: plugin.name, inject: plugin.inject, provider: provider.name, listed, loaded, warnings,
  patch: yaml.load(readFileSync(root + "/dsh/cordis.patch.yml", "utf8")),
  frontmatter: yaml.load(/^---\\r?\\n([\\s\\S]*?)\\r?\\n---/.exec(skill)[1]),
}));
`;

describe("DeepSeek Harness plugin", () => {
  it("is declared in package.json and its files are listed for npm", () => {
    expect(pkg.dsh).toEqual({ bundle: { patch: "./dsh/cordis.patch.yml" } });
    expect(pkg.icon).toBe("./dsh/icon.svg");
    expect(pkg.files).toEqual(expect.arrayContaining(["dsh/", "locale/"]));
    // DSH refuses a package whose engines.dsh does not match its version.
    expect(pkg.engines.dsh).toBeUndefined();
    // DSH resolves papersearch/package.json and papersearch/locale/*.json; an exports map would have to export both.
    expect(pkg.exports).toBeUndefined();
    for (const file of NEW_FILES) expect(existsSync(join(ROOT, file))).toBe(true);
  });

  it("mounts a skill provider that offers skills/paper-search", () => {
    const probe = JSON.parse(execFileSync(process.execPath, ["--input-type=module", "-e", PROBE], { cwd: ROOT, encoding: "utf8" }));
    expect(probe.patch).toEqual([{ insert: [{ id: "papersearch-skills", name: "./index.js" }] }]);
    expect(probe.name).toBe("papersearch-skills");
    expect(probe.inject).toEqual(["skills"]);
    expect(probe.provider).toBe("papersearch");
    expect(probe.warnings).toEqual([]);
    expect(probe.listed).toHaveLength(1);
    const [candidate] = probe.listed;
    expect(candidate).toMatchObject({
      name: probe.frontmatter.name,
      description: probe.frontmatter.description.trim(),
      invocation: { modelInvocable: true, userInvocable: true },
      provider: "papersearch",
      source: "bundled",
      rank: 600,
      resourceBase: { kind: "directory" },
    });
    expect(candidate.resourceBase.path).toMatch(/\/skills\/paper-search$/);
    expect(probe.loaded.rank).toBeUndefined();
    expect(probe.loaded.locator).toBeUndefined();
    expect(probe.loaded.content.startsWith("# Literature search and download (paper-search)")).toBe(true);
  });

  it("has display text in English and Chinese and an SVG icon of at most 256 KiB", () => {
    expect(readdirSync(join(ROOT, "locale")).sort()).toEqual(["en.json", "zh.json"]);
    for (const language of ["en", "zh"]) {
      const { meta } = JSON.parse(readFileSync(join(ROOT, "locale", `${language}.json`), "utf8"));
      expect(meta.title).toBe("PaperSearch");
      expect(meta.description).toMatch(/\S[.。]$/);
    }
    const icon = join(ROOT, pkg.icon);
    expect(statSync(icon).size).toBeLessThanOrEqual(256 * 1024);
    expect(readFileSync(icon, "utf8")).toMatch(/^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
  });

  it("ships the plugin's files in the npm package", () => {
    const [pack] = JSON.parse(execFileSync("npm", ["pack", "--dry-run", "--json", "--ignore-scripts"],
      { cwd: ROOT, encoding: "utf8", shell: process.platform === "win32", stdio: ["ignore", "pipe", "ignore"] }));
    const packed = pack.files.map((file: { path: string }) => file.path);
    expect(packed).toEqual(expect.arrayContaining([...NEW_FILES, "package.json", "skills/paper-search/SKILL.md"]));
  }, 120000);
});
