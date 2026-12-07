import https from 'node:https';
import axios, { type AxiosRequestConfig } from 'axios';
import { HttpsProxyAgent } from 'https-proxy-agent';
import { SocksProxyAgent } from 'socks-proxy-agent';
import { logDebug } from '../../utils/Logger.js';

const HTTPS_ALPN_PROTOCOLS = ['http/1.1'];

function createDirectHttpsAgent(): https.Agent {
  return new https.Agent({ keepAlive: true, ALPNProtocols: HTTPS_ALPN_PROTOCOLS });
}

function withAlpnHttp11<T extends { connect: (...args: any[]) => any }>(agent: T): T {
  // Ensure TLS upgrades to the target server advertise ALPN http/1.1; HttpsProxyAgent's
  // constructor ALPNProtocols only applies to TLS connections to an HTTPS proxy itself.
  const origConnect = agent.connect.bind(agent);
  agent.connect = ((req: any, opts: any) =>
    origConnect(req, {
      ...(opts?.secureEndpoint ? { ALPNProtocols: HTTPS_ALPN_PROTOCOLS } : {}),
      ...opts
    })) as typeof agent.connect;
  return agent;
}

axios.defaults.httpsAgent ??= createDirectHttpsAgent();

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
 * Initializes global HTTP/HTTPS and SOCKS proxy agents for Axios
 * based on standard proxy environment variables.
 */
export function setupGlobalProxy(): void {
  const proxy =
    process.env.HTTPS_PROXY ||
    process.env.HTTP_PROXY ||
    process.env.https_proxy ||
    process.env.http_proxy;

  if (!proxy) {
    axios.defaults.httpsAgent ??= createDirectHttpsAgent();
    return;
  }

  try {
    // Never include a proxy URL in logs: it may contain credentials or other
    // sensitive routing details.
    logDebug('Configuring global HTTP/HTTPS proxy');
    const agent = withAlpnHttp11(
      proxy.startsWith('socks')
        ? new SocksProxyAgent(proxy)
        : new HttpsProxyAgent(proxy)
    );

    // Inject agent as default for both http and https protocols
    axios.defaults.httpAgent = agent;
    axios.defaults.httpsAgent = agent;
  } catch (error: any) {
    logDebug(`Failed to initialize global proxy agent: ${error.message}`);
  }
}
