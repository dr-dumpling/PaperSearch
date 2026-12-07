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
import { composeAbortSignals, getActiveAbortSignal } from '../security/SecurityUtils.js';

let globalAxiosAbortInterceptorInstalled = false;
const installedAbortInstances = new WeakSet<AxiosInstance>();

function mergeAxiosSignal(
  existing: GenericAbortSignal | undefined,
  active: AbortSignal
): GenericAbortSignal {
  if (!existing) {
    return active;
  }
  if (existing instanceof AbortSignal) {
    return composeAbortSignals(existing, active) ?? active;
  }
  const controller = new AbortController();
  if (existing.aborted) {
    controller.abort();
    return controller.signal;
  }
  if (active.aborted) {
    controller.abort(active.reason);
    return controller.signal;
  }
  const onExistingAbort = () => controller.abort();
  const onActiveAbort = () => controller.abort(active.reason);
  existing.addEventListener?.('abort', onExistingAbort, { once: true });
  active.addEventListener('abort', onActiveAbort, { once: true });
  return controller.signal;
}

export function attachActiveAbortSignal(
  config: InternalAxiosRequestConfig
): InternalAxiosRequestConfig {
  const active = getActiveAbortSignal();
  if (!active) {
    return config;
  }
  config.signal = mergeAxiosSignal(config.signal, active);
  return config;
}

/** Installs the active AbortSignal request interceptor once on the default Axios instance. */
export function ensureGlobalAxiosAbortInterceptor(): void {
  if (globalAxiosAbortInterceptorInstalled) {
    return;
  }
  globalAxiosAbortInterceptorInstalled = true;
  axios.interceptors.request.use(attachActiveAbortSignal);
}

/** Installs the active AbortSignal request interceptor on an Axios instance (idempotent). */
export function installAbortSignalInterceptor(instance: AxiosInstance): AxiosInstance {
  if (!installedAbortInstances.has(instance)) {
    installedAbortInstances.add(instance);
    instance.interceptors.request.use(attachActiveAbortSignal);
  }
  return instance;
}

/** Creates an Axios instance with active `withTimeout` AbortSignal propagation enabled. */
export function createAxiosClient(config?: CreateAxiosDefaults): AxiosInstance {
  ensureGlobalAxiosAbortInterceptor();
  return installAbortSignalInterceptor(axios.create(config));
}

ensureGlobalAxiosAbortInterceptor();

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
