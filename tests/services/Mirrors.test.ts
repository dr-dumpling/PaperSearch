import { describe, expect, it } from "@jest/globals";
import { mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  mirrorMode,
  NPM_MIRROR,
  orderSources,
  speedProbe,
  userNpmRegistry,
  userPythonIndex,
  userPythonMirror,
  type Candidate,
} from "../../src/management/mirrors.js";
import { extractZipEntry } from "../../src/management/school/zip.js";
import { zipOf } from "../helpers/zip.js";

// Downloads from the official sources or the mirrors in China, the faster (user, 2026-12-01).
const home = () => mkdtempSync(join(tmpdir(), "papersearch-mirrors-"));
const put = (file: string, text: string) => { mkdirSync(join(file, ".."), { recursive: true }); writeFileSync(file, text); };

const SOURCES: Candidate<string>[] = [
  { name: "official", official: true, probeUrl: "https://official.example/f", value: "official" },
  { name: "mirror A", official: false, probeUrl: "https://a.example/f", value: "a" },
  { name: "mirror B", official: false, probeUrl: "https://b.example/f", value: "b" },
];

describe("where downloads come from", () => {
  it("reads PAPER_SEARCH_MIRROR, auto unless official or china", () => {
    expect(mirrorMode({})).toBe("auto");
    expect(mirrorMode({ PAPER_SEARCH_MIRROR: "China" })).toBe("china");
    expect(mirrorMode({ PAPER_SEARCH_MIRROR: " official " })).toBe("official");
    expect(mirrorMode({ PAPER_SEARCH_MIRROR: "cn" })).toBe("auto");
  });

  it("orders the sources by the mode and by a speed test", async () => {
    const values = async (...args: Parameters<typeof orderSources<string>>) => (await orderSources(...args)).map((c) => c.value);
    expect(await values(SOURCES, "official", async () => 1)).toEqual(["official"]);
    expect(await values(SOURCES, "china")).toEqual(["a", "b", "official"]);
    // No test to run: the official source first, the mirrors in case it fails.
    expect(await values(SOURCES, "auto")).toEqual(["official", "a", "b"]);
    const speeds: Record<string, number | undefined> = { "https://official.example/f": 20_000, "https://a.example/f": 900_000,
      "https://b.example/f": 3_000_000 };
    expect(await values(SOURCES, "auto", async (url) => speeds[url])).toEqual(["b", "a", "official"]);
    // A source the test did not reach comes last, official before mirrors.
    expect(await values(SOURCES, "auto", async (url) => (url.includes("a.example") ? 1 : undefined))).toEqual(["a", "official", "b"]);
    expect(await values(SOURCES, "auto", async () => { throw new Error("offline"); })).toEqual(["official", "a", "b"]);
  });

  it("times the start of a file with a range request, within its time", async () => {
    let clock = 0;
    const requests: Array<{ url: string; range: string }> = [];
    const fetcher = (async (url: string, init: RequestInit) => {
      requests.push({ url, range: new Headers(init.headers).get("Range") ?? "" });
      clock += 500;
      return new Response(new Uint8Array(1000));
    }) as unknown as typeof fetch;
    const probe = speedProbe({ fetch: fetcher, bytes: 1000, now: () => clock });
    expect(await probe("https://a.example/f")).toBe(2000);
    expect(requests).toEqual([{ url: "https://a.example/f", range: "bytes=0-999" }]);
    expect(await speedProbe({ fetch: (async () => new Response("", { status: 404 })) as unknown as typeof fetch })("https://x")).toBeUndefined();
    expect(await speedProbe({ fetch: (async () => { throw new Error("reset"); }) as unknown as typeof fetch })("https://x")).toBeUndefined();
    const hanging = ((_url: string, init: RequestInit) => new Promise<Response>((_resolve, reject) => {
      init.signal!.addEventListener("abort", () => reject(new Error("aborted")));
    })) as unknown as typeof fetch;
    expect(await speedProbe({ fetch: hanging, timeoutMs: 20 })("https://slow.example")).toBeUndefined();
    // A source that sends some and then stalls past the time: slow, by what arrived, not failed.
    const trickle = ((_url: string, init: RequestInit) => Promise.resolve(new Response(new ReadableStream<Uint8Array>({
      start(stream) {
        stream.enqueue(new Uint8Array(300));
        init.signal!.addEventListener("abort", () => stream.error(new Error("aborted")));
      },
    })))) as unknown as typeof fetch;
    clock = 0;
    const slow = speedProbe({ fetch: trickle, timeoutMs: 20, bytes: 1000, now: () => (clock += 100) });
    expect(await slow("https://slow.example")).toBe(3000);
  });

  it("keeps the npm registry the user set, and only that line of .npmrc is read", () => {
    const dir = home();
    expect(userNpmRegistry({}, dir)).toBe("");
    put(join(dir, ".npmrc"), "//registry.npmjs.org/:_authToken=secret\nregistry=https://registry.npmjs.org/\n");
    expect(userNpmRegistry({}, dir)).toBe("");
    put(join(dir, ".npmrc"), "//npm.corp.example/:_authToken=secret\nregistry = https://npm.corp.example/\n");
    expect(userNpmRegistry({}, dir)).toBe("https://npm.corp.example");
    expect(userNpmRegistry({ npm_config_registry: `${NPM_MIRROR}/` }, dir)).toBe(NPM_MIRROR);
    // npm sets its own registry for the commands it runs (npx): npm's own is no choice of the user's.
    expect(userNpmRegistry({ npm_config_registry: "https://registry.npmjs.org/" }, home())).toBe("");
  });

  it("keeps the Python index the user set for uv, and gives uv the one set for pip", () => {
    const dir = home();
    expect(userPythonIndex({}, dir, "darwin")).toEqual({ uv: false, pip: "" });
    expect(userPythonIndex({ UV_DEFAULT_INDEX: "https://idx.example/simple" }, dir, "darwin")).toEqual({ uv: true, pip: "" });
    put(join(dir, ".config", "pip", "pip.conf"), "[global]\nindex-url = https://pip.example/simple/\n");
    expect(userPythonIndex({}, dir, "darwin")).toEqual({ uv: false, pip: "https://pip.example/simple" });
    expect(userPythonIndex({ PIP_INDEX_URL: "https://env.example/simple" }, dir, "linux")).toEqual({ uv: false, pip: "https://env.example/simple" });
    put(join(dir, ".config", "uv", "uv.toml"), "[[index]]\nurl = \"https://uv.example/simple\"\ndefault = true\n");
    expect(userPythonIndex({}, dir, "darwin")).toEqual({ uv: true, pip: "" });
    const windows = home();
    put(join(windows, "AppData", "pip", "pip.ini"), "[global]\nindex-url=https://win.example/simple\n");
    expect(userPythonIndex({ APPDATA: join(windows, "AppData") }, windows, "win32")).toEqual({ uv: false, pip: "https://win.example/simple" });
  });

  it("keeps where the user told uv to download Python from", () => {
    const dir = home();
    expect(userPythonMirror({}, dir, "darwin")).toBe(false);
    expect(userPythonMirror({ UV_PYTHON_INSTALL_MIRROR: "https://py.example" }, dir, "darwin")).toBe(true);
    put(join(dir, ".config", "uv", "uv.toml"), "python-install-mirror = \"https://py.example\"\n");
    expect(userPythonMirror({}, dir, "linux")).toBe(true);
  });
});

describe("uv out of its wheel", () => {
  it("takes one file out of a zip archive, deflated or stored", () => {
    const dir = home();
    const archive = join(dir, "uv.whl");
    writeFileSync(archive, zipOf([
      { name: "uv-0.13.6.dist-info/METADATA", data: "Name: uv\n" },
      { name: "uv-0.13.6.data/scripts/uv", data: "#!uv program\n".repeat(100) },
      { name: "uv-0.13.6.data/scripts/uvx", data: "uvx", stored: true },
    ]));
    extractZipEntry(archive, "uv-0.13.6.data/scripts/uv", join(dir, "uv"));
    expect(readFileSync(join(dir, "uv"), "utf8")).toBe("#!uv program\n".repeat(100));
    if (process.platform !== "win32") expect(statSync(join(dir, "uv")).mode & 0o111).toBeTruthy();
    extractZipEntry(archive, "uv-0.13.6.data/scripts/uvx", join(dir, "uvx"));
    expect(readFileSync(join(dir, "uvx"), "utf8")).toBe("uvx");
    expect(() => extractZipEntry(archive, "uv-0.13.6.data/scripts/uv.exe", join(dir, "x"))).toThrow("zip 里没有");
    writeFileSync(join(dir, "plain"), "not a zip");
    expect(() => extractZipEntry(join(dir, "plain"), "x", join(dir, "y"))).toThrow("不是 zip 文件");
  });
});
