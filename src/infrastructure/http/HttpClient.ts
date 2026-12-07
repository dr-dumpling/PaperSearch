import http from 'node:http';
import https from 'node:https';
import axios, { type AxiosRequestConfig } from 'axios';
import { HttpsProxyAgent } from 'https-proxy-agent';
import { SocksProxyAgent } from 'socks-proxy-agent';
import { logDebug } from '../../utils/Logger.js';

export interface HttpPolicy {
  rateLimit?: { rps: number; burst?: number };
  cache?: { ttlMs: number; maxSize?: number };
  timeoutMs?: number;
  retry?: { maxRetries: number };
  userAgent?: string;
  validateStatus?: (status: number) => boolean;
}

export interface HttpRequestConfig extends AxiosRequestConfig {
  cacheKey?: string;
}

export class HttpClient {
  constructor(private readonly policy: HttpPolicy = {}) {}

  async request<T>(config: HttpRequestConfig): Promise<T> {
    const response = await axios.request<T>({
      ...config,
      timeout: config.timeout ?? this.policy.timeoutMs,
      validateStatus: config.validateStatus ?? this.policy.validateStatus,
      headers: this.policy.userAgent
        ? {
            ...config.headers,
            'User-Agent': this.policy.userAgent
          }
        : config.headers
    });
    return response.data;
  }
}

/**
 * Checks whether a target host/port should bypass proxy according to NO_PROXY / no_proxy.
 * Supports `*`, exact hostnames, suffix domains (both `example.com` and `.example.com`),
 * and optional `host:port` rules.
 */
export function shouldBypassProxy(
  hostname: string,
  port: number,
  noProxy: string = process.env.no_proxy || process.env.NO_PROXY || ''
): boolean {
  const raw = noProxy.trim();
  if (!raw) {
    return false;
  }

  const host = hostname.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!host) {
    return false;
  }

  for (const token of raw.split(',')) {
    const entry = token.trim().toLowerCase();
    if (!entry) {
      continue;
    }
    if (entry === '*') {
      return true;
    }

    let entryHost = entry;
    let entryPort: number | undefined;

    if (entry.startsWith('[')) {
      const closeIdx = entry.indexOf(']');
      if (closeIdx !== -1) {
        entryHost = entry.slice(1, closeIdx);
        const rest = entry.slice(closeIdx + 1);
        if (rest.startsWith(':')) {
          const parsed = Number(rest.slice(1));
          if (Number.isFinite(parsed)) {
            entryPort = parsed;
          }
        }
      }
    } else {
      const colonIdx = entry.lastIndexOf(':');
      if (colonIdx !== -1 && entry.indexOf(':') === colonIdx) {
        const parsed = Number(entry.slice(colonIdx + 1));
        if (Number.isFinite(parsed)) {
          entryHost = entry.slice(0, colonIdx);
          entryPort = parsed;
        }
      }
    }

    if (entryPort !== undefined && entryPort !== port) {
      continue;
    }

    const domain = entryHost.replace(/^\./, '');
    if (!domain) {
      continue;
    }

    if (host === domain || host.endsWith(`.${domain}`)) {
      return true;
    }
  }

  return false;
}

class ProxyRoutingAgent extends http.Agent {
  public readonly protocol: 'http:' | 'https:';
  public readonly defaultPort: number;

  constructor(
    protocol: 'http:' | 'https:',
    private readonly directAgent: http.Agent,
    private readonly proxyAgent: http.Agent
  ) {
    super({ keepAlive: true });
    this.protocol = protocol;
    this.defaultPort = protocol === 'https:' ? 443 : 80;
  }

  addRequest(req: http.ClientRequest, options: http.RequestOptions): void {
    const rawHost = String(options.hostname || options.host || '');
    let hostname = rawHost;
    let parsedPort: number | undefined;

    if (!options.hostname && rawHost.includes(':') && !rawHost.startsWith('[')) {
      const idx = rawHost.lastIndexOf(':');
      const maybePort = Number(rawHost.slice(idx + 1));
      if (Number.isFinite(maybePort)) {
        hostname = rawHost.slice(0, idx);
        parsedPort = maybePort;
      }
    }

    const port = Number(options.port) || parsedPort || this.defaultPort;
    const target = shouldBypassProxy(hostname, port) ? this.directAgent : this.proxyAgent;
    (target as unknown as { addRequest: (r: http.ClientRequest, o: http.RequestOptions) => void }).addRequest(
      req,
      options
    );
  }

  destroy(): void {
    this.directAgent.destroy();
    this.proxyAgent.destroy();
    super.destroy();
  }
}

function createProxyAgent(proxyUrl: string): http.Agent {
  return proxyUrl.startsWith('socks')
    ? new SocksProxyAgent(proxyUrl, { keepAlive: true })
    : new HttpsProxyAgent(proxyUrl, { keepAlive: true });
}

/**
 * Initializes global HTTP/HTTPS and SOCKS proxy agents for Axios
 * based on standard proxy environment variables, while honoring NO_PROXY
 * and enabling HTTP keep-alive on both direct and proxied connections.
 */
export function setupGlobalProxy(): void {
  const allProxy = process.env.all_proxy || process.env.ALL_PROXY;
  const httpProxy = process.env.http_proxy || process.env.HTTP_PROXY || allProxy;
  const httpsProxy =
    process.env.https_proxy ||
    process.env.HTTPS_PROXY ||
    process.env.http_proxy ||
    process.env.HTTP_PROXY ||
    allProxy;

  if (!httpProxy && !httpsProxy) {
    return;
  }

  try {
    // Never include a proxy URL in logs: it may contain credentials or other
    // sensitive routing details.
    logDebug('Configuring global HTTP/HTTPS proxy with NO_PROXY support');

    // Disable axios built-in proxy handling so our routing agents control both
    // CONNECT tunneling and NO_PROXY bypass without double-proxying.
    axios.defaults.proxy = false;

    const directHttpAgent = new http.Agent({ keepAlive: true });
    const directHttpsAgent = new https.Agent({ keepAlive: true });

    if (httpProxy) {
      axios.defaults.httpAgent = new ProxyRoutingAgent(
        'http:',
        directHttpAgent,
        createProxyAgent(httpProxy)
      );
    } else {
      axios.defaults.httpAgent = directHttpAgent;
    }

    if (httpsProxy) {
      axios.defaults.httpsAgent = new ProxyRoutingAgent(
        'https:',
        directHttpsAgent,
        createProxyAgent(httpsProxy)
      );
    } else {
      axios.defaults.httpsAgent = directHttpsAgent;
    }
  } catch (error: any) {
    logDebug(`Failed to initialize global proxy agent: ${error.message}`);
  }
}
