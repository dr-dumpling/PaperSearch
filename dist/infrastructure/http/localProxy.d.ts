/** The proxy variables PaperSearch and the programs it starts (npm, uv) read. */
export declare const PROXY_VARIABLES: string[];
export interface DroppedProxy {
    /** host:port, never the whole value (it may carry a user name and password). */
    address: string;
    variables: string[];
}
/** The proxy on this computer a variable names: host and port, or undefined for any other value. */
export declare function loopbackProxy(value: string | undefined): {
    host: string;
    port: number;
} | undefined;
export declare function canConnect(host: string, port: number, timeoutMs?: number): Promise<boolean>;
/**
 * A proxy on this computer that no longer answers is left out of this run: its variables
 * are removed from ``env``, so PaperSearch and the programs it starts (npm, uv) connect
 * without it. Such a proxy is usually a temporary one another program set up and has since
 * closed (WorkBuddy gives what it starts a proxy on 127.0.0.1 at a random port; the
 * progress capsule outlives it, and its 更新 failed, 2026-12-07). Proxies on other
 * computers are left as they are; the user's settings are never changed.
 */
export declare function dropDeadLocalProxies(env?: NodeJS.ProcessEnv, reachable?: (host: string, port: number) => Promise<boolean>): Promise<DroppedProxy[]>;
export declare function droppedProxyNotice(dropped: DroppedProxy[]): string;
//# sourceMappingURL=localProxy.d.ts.map