import { createServer, type Server } from "node:net";
import { afterEach, describe, expect, it } from "@jest/globals";
import {
  canConnect,
  dropDeadLocalProxies,
  droppedProxyNotice,
  loopbackProxy,
} from "../../src/infrastructure/http/localProxy.js";

describe("a proxy on this computer that has closed", () => {
  let server: Server | undefined;

  afterEach(async () => {
    await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()));
    server = undefined;
  });

  async function listening(): Promise<number> {
    server = createServer((socket) => socket.destroy());
    await new Promise<void>((resolve) => server!.listen(0, "127.0.0.1", resolve));
    return (server!.address() as { port: number }).port;
  }

  async function closedPort(): Promise<number> {
    const probe = createServer();
    await new Promise<void>((resolve) => probe.listen(0, "127.0.0.1", resolve));
    const port = (probe.address() as { port: number }).port;
    await new Promise<void>((resolve) => probe.close(() => resolve()));
    return port;
  }

  it("reads loopback proxies only", () => {
    expect(loopbackProxy("http://127.0.0.1:58857")).toEqual({ host: "127.0.0.1", port: 58857 });
    expect(loopbackProxy("socks5://localhost:7891")).toEqual({ host: "localhost", port: 7891 });
    expect(loopbackProxy("http://[::1]:8080")).toEqual({ host: "::1", port: 8080 });
    expect(loopbackProxy("127.0.0.1:7890")).toEqual({ host: "127.0.0.1", port: 7890 });
    expect(loopbackProxy("http://user:secret@127.0.0.1:3128")).toEqual({ host: "127.0.0.1", port: 3128 });
    expect(loopbackProxy("http://proxy.example.edu:3128")).toBeUndefined();
    expect(loopbackProxy("http://10.0.0.2:3128")).toBeUndefined();
    expect(loopbackProxy("")).toBeUndefined();
    expect(loopbackProxy("not a url")).toBeUndefined();
  });

  it("removes the variables of a loopback proxy that refuses connections and keeps the rest", async () => {
    const live = await listening();
    const dead = await closedPort();
    expect(await canConnect("127.0.0.1", live)).toBe(true);
    expect(await canConnect("127.0.0.1", dead)).toBe(false);
    const env: NodeJS.ProcessEnv = {
      HTTPS_PROXY: `http://127.0.0.1:${dead}`,
      HTTP_PROXY: `http://127.0.0.1:${dead}`,
      ALL_PROXY: `socks5://127.0.0.1:${live}`,
      http_proxy: "http://proxy.example.edu:3128",
      NO_PROXY: "localhost",
    };
    const dropped = await dropDeadLocalProxies(env);
    expect(dropped).toEqual([{ address: `127.0.0.1:${dead}`, variables: ["HTTPS_PROXY", "HTTP_PROXY"] }]);
    expect(env).toEqual({
      ALL_PROXY: `socks5://127.0.0.1:${live}`,
      http_proxy: "http://proxy.example.edu:3128",
      NO_PROXY: "localhost",
    });
  });

  it("checks each address once and never names a password", async () => {
    const calls: string[] = [];
    const env: NodeJS.ProcessEnv = {
      HTTPS_PROXY: "http://user:secret@127.0.0.1:9",
      https_proxy: "http://user:secret@127.0.0.1:9",
    };
    const dropped = await dropDeadLocalProxies(env, async (host, port) => {
      calls.push(`${host}:${port}`);
      return false;
    });
    expect(calls).toEqual(["127.0.0.1:9"]);
    const notice = droppedProxyNotice(dropped);
    expect(notice).toBe("paper-search：本机代理 127.0.0.1:9 连不上，这次不经它联网。\n");
    expect(notice).not.toContain("secret");
    expect(droppedProxyNotice([])).toBe("");
  });
});
