import axios, {
  type AxiosInstance,
  type AxiosRequestConfig,
  type CreateAxiosDefaults,
  type GenericAbortSignal,
  type InternalAxiosRequestConfig
} from 'axios';
import { HttpsProxyAgent } from 'https-proxy-agent';
import { SocksProxyAgent } from 'socks-proxy-agent';
import { logDebug } from '../../utils/Logger.js';

const installedRstRetryInstances = new WeakSet<AxiosInstance>();
const MAX_TCP_RST_RETRIES = 2;
const TCP_RST_RETRY_DELAYS_MS = [50, 100];
const IDEMPOTENT_HTTP_METHODS = new Set(['get', 'head', 'options']);
const TCP_RST_ERROR_CODES = new Set(['ECONNRESET', 'EPIPE', 'ERR_SOCKET_CLOSED']);
const TCP_RST_MESSAGE_RE =
  /Client network socket disconnected before secure TLS connection was established|socket hang up|ECONNRESET/i;

interface TcpRstRetryConfig extends InternalAxiosRequestConfig {
  __tcpRstRetryCount?: number;
}

function isAbortError(error: unknown): boolean {
  if (!error || typeof error !== 'object') {
    return false;
  }
  const err = error as { name?: unknown; code?: unknown };
  return (
    err.name === 'AbortError' ||
    err.name === 'CanceledError' ||
    err.code === 'ERR_CANCELED' ||
    err.code === 'ABORT_ERR'
  );
}

function abortableSleep(ms: number, signal?: GenericAbortSignal): Promise<void> {
  if (signal?.aborted) {
    const err = new Error('Request aborted');
    err.name = 'AbortError';
    return Promise.reject(err);
  }
  return new Promise<void>((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      const err = new Error('Request aborted');
      err.name = 'AbortError';
      reject(err);
    };
    const timer = setTimeout(() => {
      if (signal && 'removeEventListener' in signal && typeof signal.removeEventListener === 'function') {
        signal.removeEventListener('abort', onAbort);
      }
      resolve();
    }, ms);
    if (signal && 'addEventListener' in signal && typeof signal.addEventListener === 'function') {
      signal.addEventListener('abort', onAbort, { once: true });
    }
  });
}

/** Returns true when an Axios error looks like a pre-response TCP RST / socket reset. */
export function isTcpRstError(error: unknown): boolean {
  if (!error || typeof error !== 'object' || isAbortError(error)) {
    return false;
  }
  const err = error as { code?: unknown; message?: unknown; response?: unknown };
  if (err.response !== undefined) {
    return false;
  }
  if (typeof err.code === 'string' && TCP_RST_ERROR_CODES.has(err.code)) {
    return true;
  }
  return typeof err.message === 'string' && TCP_RST_MESSAGE_RE.test(err.message);
}

/** Installs a fast-retry response interceptor for transient TCP RST / socket resets (idempotent). */
export function installTcpRstRetryInterceptor(instance: AxiosInstance): AxiosInstance {
  if (installedRstRetryInstances.has(instance)) {
    return instance;
  }
  installedRstRetryInstances.add(instance);
  instance.interceptors.response.use(undefined, async (error: any) => {
    if (!isTcpRstError(error)) {
      return Promise.reject(error);
    }
    const config = error?.config as TcpRstRetryConfig | undefined;
    if (!config) {
      return Promise.reject(error);
    }
    const method = String(config.method || 'get').toLowerCase();
    if (!IDEMPOTENT_HTTP_METHODS.has(method)) {
      return Promise.reject(error);
    }
    const retryCount = config.__tcpRstRetryCount ?? 0;
    if (retryCount >= MAX_TCP_RST_RETRIES) {
      return Promise.reject(error);
    }
    if (config.signal?.aborted) {
      return Promise.reject(error);
    }
    const delayMs = TCP_RST_RETRY_DELAYS_MS[retryCount] ?? 100;
    config.__tcpRstRetryCount = retryCount + 1;
    logDebug(
      `[HttpClient] Fast-retrying ${method.toUpperCase()} ${config.url || ''} after ${error?.code || 'TCP RST'} (attempt ${config.__tcpRstRetryCount}/${MAX_TCP_RST_RETRIES}, delay ${delayMs}ms)`
    );
    await abortableSleep(delayMs, config.signal);
    return instance.request(config);
  });
  return instance;
}

/** Creates an Axios instance with transient TCP RST fast-retry enabled. */
export function createAxiosClient(config?: CreateAxiosDefaults): AxiosInstance {
  return installTcpRstRetryInterceptor(axios.create(config));
}

installTcpRstRetryInterceptor(axios);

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
    return;
  }

  try {
    // Never include a proxy URL in logs: it may contain credentials or other
    // sensitive routing details.
    logDebug('Configuring global HTTP/HTTPS proxy');
    const agent = proxy.startsWith('socks')
      ? new SocksProxyAgent(proxy)
      : new HttpsProxyAgent(proxy);

    // Inject agent as default for both http and https protocols
    axios.defaults.httpAgent = agent;
    axios.defaults.httpsAgent = agent;
  } catch (error: any) {
    logDebug(`Failed to initialize global proxy agent: ${error.message}`);
  }
}
