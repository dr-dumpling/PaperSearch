import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "@jest/globals";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import {
  RpcError,
  RpcErrorCode,
  StdioRpcClient,
  StdioRpcTransport,
  backendBaseEnvironment,
} from "../../src/infrastructure/school/StdioRpcClient.js";

/** A backend written line by line in Node: what it does is in its own messages. */
const RAW_SERVER = String.raw`
const lines = [];
let buffered = "";
const write = (message) => process.stdout.write(JSON.stringify(message) + "\n");
process.stdin.on("data", (chunk) => {
  buffered += chunk;
  let end;
  while ((end = buffered.indexOf("\n")) !== -1) {
    const line = buffered.slice(0, end); buffered = buffered.slice(end + 1);
    const message = JSON.parse(line);
    require("node:fs").appendFileSync(process.env.LOG, line + "\n");
    if (message.method === "initialize") {
      write({ jsonrpc: "2.0", id: message.id, result: { protocolVersion: "2025-06-18", capabilities: {},
        serverInfo: { name: "raw", version: "1" } } });
    } else if (message.method === "tools/list") {
      write({ jsonrpc: "2.0", id: message.id, result: { tools: [{ name: "t", inputSchema: { type: "object" } }] } });
    } else if (message.method === "tools/call") {
      const name = message.params.name;
      const token = message.params._meta && message.params._meta.progressToken;
      if (name === "progress") {
        for (const step of [1, 2, 3]) write({ jsonrpc: "2.0", method: "notifications/progress",
          params: { progressToken: token, progress: step, message: "step " + step } });
        write({ jsonrpc: "2.0", id: message.id, result: { content: [{ type: "text", text: "done" }] } });
      } else if (name === "hang") {
        // never answered
      } else if (name === "garbage") {
        process.stdout.write("this is not json\n");
        write({ jsonrpc: "2.0", id: message.id, result: { content: [] } });
      } else if (name === "stranger") {
        write({ jsonrpc: "2.0", id: 999, result: {} });
        write({ jsonrpc: "2.0", id: message.id, result: { content: [] } });
      } else if (name === "error") {
        write({ jsonrpc: "2.0", id: message.id, error: { code: -32602, message: "bad params" } });
      } else if (name === "ping_back") {
        write({ jsonrpc: "2.0", id: "s1", method: "ping" });
        write({ jsonrpc: "2.0", id: message.id, result: { content: [{ type: "text", text: "pinged" }] } });
      } else if (name === "split") {
        const text = JSON.stringify({ jsonrpc: "2.0", id: message.id, result: { content: [{ type: "text", text: "知网" }] } }) + "\n";
        const bytes = Buffer.from(text, "utf8");
        const cut = bytes.indexOf(Buffer.from("网", "utf8")) + 1;
        process.stdout.write(bytes.subarray(0, cut));
        setTimeout(() => process.stdout.write(bytes.subarray(cut)), 50);
      }
    }
  }
});
`;

function python(): string | undefined {
  for (const candidate of ["python3", "python"]) {
    const found = spawnSync(candidate, ["-c", "import sys; print(sys.version_info >= (3, 11))"], { encoding: "utf8" });
    if (found.status === 0 && found.stdout.trim() === "True") return candidate;
  }
  return undefined;
}

/** A backend built on school/paper_search_school/entrypoints/stdio_server.py alone (standard library only). */
const PYTHON_SERVER = String.raw`
import asyncio, importlib.util, sys
spec = importlib.util.spec_from_file_location("stdio_server", sys.argv[1])
module = importlib.util.module_from_spec(spec); sys.modules["stdio_server"] = module; spec.loader.exec_module(module)
from stdio_server import Context, StdioServer
from typing import Literal
app = StdioServer(name="paper-search-school", version="0.1.0")

@app.tool()
async def school_download(identifier: str, strategy: Literal["legal_only", "institutional_only"] | None = None,
                          ctx: Context = None) -> str:
    """Download."""
    for step in (1, 2):
        await ctx.report_progress(progress=step, message="school.stage:opening_article")
    return '{"success": true, "identifier": "' + identifier + '"}'

@app.tool()
def school_cache_clear(identifier: str | None = None) -> str:
    return '{"cleared": 0}'

app.run()
`;

describe("StdioRpcClient", () => {
  let dir: string;
  let log: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "stdio-rpc-"));
    log = join(dir, "received.jsonl");
    writeFileSync(join(dir, "server.cjs"), RAW_SERVER);
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  async function raw(): Promise<{ client: StdioRpcClient; errors: Error[] }> {
    const client = new StdioRpcClient({ name: "test", version: "0" });
    const errors: Error[] = [];
    client.onerror = (error) => errors.push(error);
    await client.connect(new StdioRpcTransport({ command: process.execPath, args: [join(dir, "server.cjs")],
      env: { ...backendBaseEnvironment(), LOG: log }, stderr: "pipe" }));
    return { client, errors };
  }

  function received(): Array<Record<string, unknown>> {
    return readFileSync(log, "utf8").trim().split("\n").map((line: string) => JSON.parse(line));
  }

  it("initializes, then says it has", async () => {
    const { client } = await raw();
    expect(client.getServerVersion()).toEqual({ name: "raw", version: "1" });
    expect((await client.listTools()).tools.map((tool) => tool.name)).toEqual(["t"]);
    await client.close();
    expect(received().map((message) => message.method)).toEqual(["initialize", "notifications/initialized", "tools/list"]);
  });

  it("gives a call's progress, in order, before its answer", async () => {
    const { client } = await raw();
    const seen: string[] = [];
    const result = await client.callTool({ name: "progress", arguments: {} }, undefined, {
      onprogress: (progress) => seen.push(`${progress.progress}:${progress.message}`),
    });
    seen.push("answer");
    expect(result).toEqual({ content: [{ type: "text", text: "done" }] });
    expect(seen).toEqual(["1:step 1", "2:step 2", "3:step 3", "answer"]);
    await client.close();
  });

  it("gives up a call at its time and tells the backend", async () => {
    const { client } = await raw();
    await expect(client.callTool({ name: "hang" }, undefined, { timeout: 100 }))
      .rejects.toMatchObject({ code: RpcErrorCode.RequestTimeout });
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 100));
    await client.close();
    const cancel = received().find((message) => message.method === "notifications/cancelled");
    expect(cancel).toBeDefined();
  });

  it("cancels a call whose signal aborts", async () => {
    const { client } = await raw();
    const controller = new AbortController();
    const call = client.callTool({ name: "hang" }, undefined, { signal: controller.signal });
    setTimeout(() => controller.abort(), 50);
    await expect(call).rejects.toBeDefined();
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 100));
    await client.close();
    expect(received().some((message) => message.method === "notifications/cancelled")).toBe(true);
  });

  it("reports a line that is no message, and an answer to no request, as protocol faults", async () => {
    const { client, errors } = await raw();
    await client.callTool({ name: "garbage" });
    await client.callTool({ name: "stranger" });
    await client.close();
    expect(errors.map((error) => error.message)).toEqual([
      "The backend wrote a line that is not JSON.",
      "A response for an unknown request: 999",
    ]);
  });

  it("rejects with the backend's error, answers its ping, and reads a message split inside a character", async () => {
    const { client } = await raw();
    await expect(client.callTool({ name: "error" })).rejects.toEqual(new RpcError(-32602, "bad params"));
    expect(await client.callTool({ name: "ping_back" })).toMatchObject({ content: [{ text: "pinged" }] });
    expect(await client.callTool({ name: "split" })).toMatchObject({ content: [{ text: "知网" }] });
    await client.close();
    expect(received().some((message) => message.id === "s1" && JSON.stringify(message.result) === "{}")).toBe(true);
  });

  it("rejects what is waiting when the backend goes away", async () => {
    const { client } = await raw();
    const call = client.callTool({ name: "hang" });
    await client.close();
    await expect(call).rejects.toMatchObject({ code: RpcErrorCode.ConnectionClosed });
  });

  it("does not start a missing command", async () => {
    const client = new StdioRpcClient({ name: "test", version: "0" });
    await expect(client.connect(new StdioRpcTransport({ command: join(dir, "no-such-backend"), env: {} })))
      .rejects.toMatchObject({ code: "ENOENT" });
  });
});

describe("the backend's environment", () => {
  it("is the platform's basics and nothing of PaperSearch's", () => {
    const env = { PATH: "/bin", HOME: "/home/u", EASYSCHOLAR_KEY: "secret", FUNC: "() { echo; }", SHELL: "() { x; }" };
    expect(backendBaseEnvironment(env, "linux")).toEqual({ PATH: "/bin", HOME: "/home/u" });
  });

  it("has PROGRAMFILES(X86) on Windows, where Edge installs itself", () => {
    const env = { PATH: "C:\\Windows", PROGRAMFILES: "C:\\Program Files", "PROGRAMFILES(X86)": "C:\\Program Files (x86)",
      ELSEVIER_API_KEY: "secret" };
    expect(backendBaseEnvironment(env, "win32")).toEqual({ PATH: "C:\\Windows", PROGRAMFILES: "C:\\Program Files",
      "PROGRAMFILES(X86)": "C:\\Program Files (x86)" });
  });
});

/**
 * PaperSearch 0.9.1's transport: the SDK dispatches notifications in a microtask but responses at once, so
 * 0.9.1 yielded between messages for a call's progress to come before its answer.
 */
class SdkTransportAsIn091 extends StdioClientTransport {
  override async start(): Promise<void> {
    const onmessage = this.onmessage;
    let delivery = Promise.resolve();
    this.onmessage = (message) => {
      delivery = delivery.then(() => onmessage?.(message));
    };
    return super.start();
  }
}

const PYTHON = python();
const withPython = PYTHON ? describe : describe.skip;

withPython("the backend's stdio_server.py, spoken to by either client", () => {
  let dir: string;
  const serverModule = join(process.cwd(), "school/paper_search_school/entrypoints/stdio_server.py");

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "stdio-py-"));
    writeFileSync(join(dir, "server.py"), PYTHON_SERVER);
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it("answers PaperSearch's client, progress first", async () => {
    const client = new StdioRpcClient({ name: "papersearch", version: "test" });
    await client.connect(new StdioRpcTransport({ command: PYTHON!, args: [join(dir, "server.py"), serverModule],
      env: { ...backendBaseEnvironment(), PYTHONIOENCODING: "utf-8" }, stderr: "pipe" }));
    expect(client.getServerVersion()).toEqual({ name: "paper-search-school", version: "0.1.0" });
    const tools = (await client.listTools()).tools;
    expect(tools.map((tool) => tool.name)).toEqual(["school_download", "school_cache_clear"]);
    const steps: number[] = [];
    const result = await client.callTool({ name: "school_download", arguments: { identifier: "10.1000/x" } }, undefined,
      { onprogress: (progress) => steps.push(progress.progress) });
    expect(steps).toEqual([1, 2]);
    expect(result).toMatchObject({ isError: false, content: [{ type: "text" }] });
    await client.close();
  });

  it("answers the MCP SDK's client, as PaperSearch 0.9.1 and earlier speak", async () => {
    const client = new Client({ name: "papersearch", version: "0.9.1" }, { capabilities: {} });
    await client.connect(new SdkTransportAsIn091({ command: PYTHON!, args: [join(dir, "server.py"), serverModule],
      env: { PYTHONIOENCODING: "utf-8" }, stderr: "pipe" }));
    expect(client.getServerVersion()?.name).toBe("paper-search-school");
    const { tools } = await client.listTools();
    expect(tools.find((tool) => tool.name === "school_download")?.inputSchema.required).toEqual(["identifier"]);
    const messages: string[] = [];
    const result = await client.callTool({ name: "school_download", arguments: { identifier: "10.1000/x" } }, undefined,
      { onprogress: (progress) => messages.push(String(progress.message)) });
    expect(messages).toEqual(["school.stage:opening_article", "school.stage:opening_article"]);
    expect(result.structuredContent).toEqual({ result: '{"success": true, "identifier": "10.1000/x"}' });
    expect(await client.callTool({ name: "school_cache_clear", arguments: {} })).toMatchObject({ isError: false });
    await client.close();
  });
});
