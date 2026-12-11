import { createServer as createHttpServer, type Server } from "node:http";
import { connect, createServer, type Server as NetServer } from "node:net";
import axios from "axios";
import { afterEach, beforeEach, describe, expect, it } from "@jest/globals";
import { bypassesProxy, proxyFromEnvironment, setupGlobalProxy } from "../../src/infrastructure/http/globalProxy.js";

describe("NO_PROXY (bypassesProxy)", () => {
  it("matches hosts, domains, ports and the wildcard; this computer always goes direct", () => {
    const list = "example.org, .ncbi.nlm.nih.gov *.cnki.net internal.edu:8080,[2001:db8::1]";
    expect(bypassesProxy("example.org", 443, list)).toBe(true);
    expect(bypassesProxy("api.example.org", 443, list)).toBe(true);
    expect(bypassesProxy("notexample.org", 443, list)).toBe(false);
    expect(bypassesProxy("eutils.ncbi.nlm.nih.gov", 443, list)).toBe(true);
    expect(bypassesProxy("ncbi.nlm.nih.gov", 443, list)).toBe(true);
    expect(bypassesProxy("kns.cnki.net", 443, list)).toBe(true);
    expect(bypassesProxy("internal.edu", 8080, list)).toBe(true);
    expect(bypassesProxy("internal.edu", 443, list)).toBe(false);
    expect(bypassesProxy("[2001:db8::1]", 443, list)).toBe(true);
    expect(bypassesProxy("api.crossref.org", 443, list)).toBe(false);
    expect(bypassesProxy("anything.org", 443, "*")).toBe(true);
    for (const host of ["localhost", "127.0.0.1", "::1", "[::1]"]) expect(bypassesProxy(host, 23119, "")).toBe(true);
  });

  it("keeps the order PaperSearch always read the proxy in, ALL_PROXY last", () => {
    expect(proxyFromEnvironment({ HTTP_PROXY: "http://a:1", HTTPS_PROXY: "http://b:2" })).toBe("http://b:2");
    expect(proxyFromEnvironment({ HTTP_PROXY: "http://a:1", ALL_PROXY: "socks5://c:3" })).toBe("http://a:1");
    expect(proxyFromEnvironment({ all_proxy: "socks5://c:3" })).toBe("socks5://c:3");
    expect(proxyFromEnvironment({})).toBe("");
  });
});

describe("the global proxy agents", () => {
  const saved = { ...axios.defaults };
  const savedEnv = { ...process.env };
  let target: Server;
  let proxy: NetServer;
  let targetPort = 0;
  let proxyPort = 0;
  let tunnels: string[] = [];
  let reached: string[] = [];

  beforeEach(async () => {
    tunnels = [];
    reached = [];
    target = createHttpServer((request, response) => {
      reached.push(`${request.headers.host}${request.url}`);
      response.end("ok");
    });
    await new Promise<void>((resolve) => target.listen(0, "127.0.0.1", resolve));
    targetPort = (target.address() as { port: number }).port;
    // A CONNECT proxy that sends every tunnel to the test server, whatever host it names.
    proxy = createServer((socket) => {
      socket.once("data", (head) => {
        const [line] = head.toString("latin1").split("\r\n");
        tunnels.push(line);
        const upstream = connect(targetPort, "127.0.0.1", () => {
          socket.write("HTTP/1.1 200 Connection Established\r\n\r\n");
          socket.pipe(upstream).pipe(socket);
        });
        upstream.on("error", () => socket.destroy());
      });
      socket.on("error", () => {});
    });
    await new Promise<void>((resolve) => proxy.listen(0, "127.0.0.1", resolve));
    proxyPort = (proxy.address() as { port: number }).port;
    for (const name of ["HTTPS_PROXY", "https_proxy", "HTTP_PROXY", "http_proxy", "ALL_PROXY", "all_proxy", "NO_PROXY", "no_proxy"]) delete process.env[name];
  });

  afterEach(async () => {
    (axios.defaults.httpAgent as any)?.destroy?.();
    (axios.defaults.httpsAgent as any)?.destroy?.();
    axios.defaults.httpAgent = saved.httpAgent;
    axios.defaults.httpsAgent = saved.httpsAgent;
    axios.defaults.proxy = saved.proxy;
    process.env = { ...savedEnv };
    await new Promise<void>((resolve) => target.close(() => resolve()));
    await new Promise<void>((resolve) => proxy.close(() => resolve()));
  });

  // The host never resolves: through the proxy it need not; direct, `lookup` points it at the test server.
  const get = () =>
    axios.get(`http://papersearch-test.invalid:${targetPort}/hello`, {
      lookup: async () => ["127.0.0.1", 4],
    } as any);

  it("sends requests through the proxy, and hosts NO_PROXY names direct", async () => {
    process.env.HTTPS_PROXY = `http://127.0.0.1:${proxyPort}`;
    setupGlobalProxy();
    expect((await get()).data).toBe("ok");
    expect(tunnels).toEqual([`CONNECT papersearch-test.invalid:${targetPort} HTTP/1.1`]);

    process.env.NO_PROXY = "localhost, .invalid";
    tunnels = [];
    expect((await get()).data).toBe("ok");
    expect(tunnels).toEqual([]);
    expect(reached).toEqual([`papersearch-test.invalid:${targetPort}/hello`, `papersearch-test.invalid:${targetPort}/hello`]);
  });

  it("leaves axios as it is when no proxy is set", () => {
    setupGlobalProxy();
    expect(axios.defaults.httpAgent).toBe(saved.httpAgent);
    expect(axios.defaults.httpsAgent).toBe(saved.httpsAgent);
    expect(axios.defaults.proxy).toBe(saved.proxy);
  });
});
