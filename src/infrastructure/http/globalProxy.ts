// The proxy every request of PaperSearch goes through: read from the environment, NO_PROXY honoured, set on axios.
import http from 'node:http';
import https from 'node:https';
import axios from 'axios';
import { HttpsProxyAgent } from 'https-proxy-agent';
import { SocksProxyAgent } from 'socks-proxy-agent';
import { logDebug } from '../../utils/Logger.js';

/** This computer's own addresses: an axios request to them never goes through a proxy (Zotero's client uses Node's http and never did). */
const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '::1']);

/**
 * Whether a request to ``hostname``:``port`` goes direct under NO_PROXY (or no_proxy): entries split by
 * commas or spaces; `*` is every host; `example.com`, `.example.com` and `*.example.com` match the domain
 * and its subdomains; `host:port` and `[::1]:port` match that port only. Addresses on this computer always
 * go direct. CIDR ranges are not read (proxy-from-env, which axios uses, does not read them either).
 */
export function bypassesProxy(
  hostname: string,
  port: number,
  noProxy: string = process.env.no_proxy || process.env.NO_PROXY || ''
): boolean {
  const host = hostname.trim().toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (!host) return false;
  if (LOOPBACK_HOSTS.has(host) || host.startsWith('127.')) return true;
  for (const raw of noProxy.split(/[\s,]+/)) {
    const entry = raw.trim().toLowerCase();
    if (!entry) continue;
    if (entry === '*') return true;
    const match = entry.match(/^\[([^\]]+)\](?::(\d+))?$/) || entry.match(/^([^:]+)(?::(\d+))?$/) || [entry, entry];
    const entryPort = match[2] ? Number(match[2]) : undefined;
    if (entryPort !== undefined && entryPort !== port) continue;
    const domain = match[1].replace(/^\*?\./, '');
    if (domain && (host === domain || host.endsWith(`.${domain}`))) return true;
  }
  return false;
}

/**
 * Hands each request to the direct agent or the proxy agent by NO_PROXY (bypassesProxy). One per protocol:
 * Node checks an agent's ``protocol`` against the request's.
 */
class ProxyRoutingAgent extends http.Agent {
  readonly protocol: 'http:' | 'https:';
  readonly defaultPort: number;

  constructor(protocol: 'http:' | 'https:', private readonly direct: http.Agent, private readonly viaProxy: http.Agent) {
    super({ keepAlive: true });
    this.protocol = protocol;
    this.defaultPort = protocol === 'https:' ? 443 : 80;
  }

  addRequest(request: http.ClientRequest, options: http.RequestOptions): void {
    const hostname = String(options.hostname || options.host || '').replace(/:\d+$/, '');
    const port = Number(options.port) || this.defaultPort;
    const target = bypassesProxy(hostname, port) ? this.direct : this.viaProxy;
    (target as unknown as { addRequest(request: http.ClientRequest, options: http.RequestOptions): void }).addRequest(request, options);
  }

  destroy(): void {
    this.direct.destroy();
    this.viaProxy.destroy();
    super.destroy();
  }
}

function proxyAgent(proxy: string): http.Agent {
  return proxy.startsWith('socks') ? new SocksProxyAgent(proxy, { keepAlive: true }) : new HttpsProxyAgent(proxy, { keepAlive: true });
}

/** The proxy PaperSearch's requests use, or "": the order it always had, ALL_PROXY last. */
export function proxyFromEnvironment(env: NodeJS.ProcessEnv = process.env): string {
  return proxyVariable(env)?.value || '';
}

const PROXY_ORDER = ['HTTPS_PROXY', 'HTTP_PROXY', 'https_proxy', 'http_proxy', 'ALL_PROXY', 'all_proxy'];

/** The variable the proxy comes from and its value, or undefined when none is set. */
export function proxyVariable(env: NodeJS.ProcessEnv = process.env): { name: string; value: string } | undefined {
  const name = PROXY_ORDER.find(key => env[key]);
  return name ? { name, value: env[name] as string } : undefined;
}

/** A proxy URL for reports: scheme, host and port, never the user name and password. */
export function proxyAddress(proxy: string): string {
  try {
    const url = new URL(proxy.includes('://') ? proxy : `http://${proxy}`);
    return `${url.protocol}//${url.host}`;
  } catch {
    return '(set)';
  }
}

/**
 * Initializes global HTTP/HTTPS and SOCKS proxy agents for Axios based on the standard proxy
 * environment variables. Hosts NO_PROXY names, and this computer's own addresses, go direct
 * (PR #9 of the public repository pointed out NO_PROXY was ignored, 2026-12-07). Axios's own
 * proxy handling is turned off while these agents are in place: it reads the variables again,
 * cannot use a SOCKS proxy, and stands aside for HTTPS only when the agent is an HttpsProxyAgent.
 */
export function setupGlobalProxy(env: NodeJS.ProcessEnv = process.env): void {
  const proxy = proxyFromEnvironment(env);

  if (!proxy) {
    return;
  }

  try {
    // Never include a proxy URL in logs: it may contain credentials or other
    // sensitive routing details.
    logDebug('Configuring global HTTP/HTTPS proxy');
    axios.defaults.proxy = false;
    axios.defaults.httpAgent = new ProxyRoutingAgent('http:', new http.Agent({ keepAlive: true }), proxyAgent(proxy));
    axios.defaults.httpsAgent = new ProxyRoutingAgent('https:', new https.Agent({ keepAlive: true }), proxyAgent(proxy));
  } catch (error: any) {
    logDebug(`Failed to initialize global proxy agent: ${error.message}`);
  }
}
