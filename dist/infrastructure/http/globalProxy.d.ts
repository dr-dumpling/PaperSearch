/**
 * Whether a request to ``hostname``:``port`` goes direct under NO_PROXY (or no_proxy): entries split by
 * commas or spaces; `*` is every host; `example.com`, `.example.com` and `*.example.com` match the domain
 * and its subdomains; `host:port` and `[::1]:port` match that port only. Addresses on this computer always
 * go direct. CIDR ranges are not read (proxy-from-env, which axios uses, does not read them either).
 */
export declare function bypassesProxy(hostname: string, port: number, noProxy?: string): boolean;
/** The proxy PaperSearch's requests use, or "": the order it always had, ALL_PROXY last. */
export declare function proxyFromEnvironment(env?: NodeJS.ProcessEnv): string;
/** The variable the proxy comes from and its value, or undefined when none is set. */
export declare function proxyVariable(env?: NodeJS.ProcessEnv): {
    name: string;
    value: string;
} | undefined;
/** A proxy URL for reports: scheme, host and port, never the user name and password. */
export declare function proxyAddress(proxy: string): string;
/**
 * Initializes global HTTP/HTTPS and SOCKS proxy agents for Axios based on the standard proxy
 * environment variables. Hosts NO_PROXY names, and this computer's own addresses, go direct
 * (PR #9 of the public repository pointed out NO_PROXY was ignored, 2026-12-07). Axios's own
 * proxy handling is turned off while these agents are in place: it reads the variables again,
 * cannot use a SOCKS proxy, and stands aside for HTTPS only when the agent is an HttpsProxyAgent.
 */
export declare function setupGlobalProxy(env?: NodeJS.ProcessEnv): void;
//# sourceMappingURL=globalProxy.d.ts.map