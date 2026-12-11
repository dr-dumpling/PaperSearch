import { connect } from 'node:net';
/** The proxy variables PaperSearch and the programs it starts (npm, uv) read. */
export const PROXY_VARIABLES = ['HTTPS_PROXY', 'https_proxy', 'HTTP_PROXY', 'http_proxy', 'ALL_PROXY', 'all_proxy'];
const LOOPBACK = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);
const DEFAULT_PORTS = { 'http:': 80, 'https:': 443, 'socks:': 1080, 'socks4:': 1080, 'socks4a:': 1080, 'socks5:': 1080, 'socks5h:': 1080 };
/** The proxy on this computer a variable names: host and port, or undefined for any other value. */
export function loopbackProxy(value) {
    if (!value)
        return undefined;
    let url;
    try {
        url = new URL(value.includes('://') ? value : `http://${value}`);
    }
    catch {
        return undefined;
    }
    if (!LOOPBACK.has(url.hostname))
        return undefined;
    const port = url.port ? Number(url.port) : DEFAULT_PORTS[url.protocol];
    if (!port)
        return undefined;
    return { host: url.hostname.replace(/^\[|\]$/g, ''), port };
}
export function canConnect(host, port, timeoutMs = 800) {
    return new Promise(resolve => {
        const socket = connect({ host, port });
        const done = (ok) => {
            socket.destroy();
            resolve(ok);
        };
        socket.setTimeout(timeoutMs, () => done(false));
        socket.once('connect', () => done(true));
        socket.once('error', () => done(false));
    });
}
/**
 * A proxy on this computer that no longer answers is left out of this run: its variables
 * are removed from ``env``, so PaperSearch and the programs it starts (npm, uv) connect
 * without it. Such a proxy is usually a temporary one another program set up and has since
 * closed (WorkBuddy gives what it starts a proxy on 127.0.0.1 at a random port; the
 * progress capsule outlives it, and its 更新 failed, 2026-12-07). Proxies on other
 * computers are left as they are; the user's settings are never changed.
 */
export async function dropDeadLocalProxies(env = process.env, reachable = canConnect) {
    const byAddress = new Map();
    for (const name of PROXY_VARIABLES) {
        const proxy = loopbackProxy(env[name]);
        if (!proxy)
            continue;
        const address = `${proxy.host.includes(':') ? `[${proxy.host}]` : proxy.host}:${proxy.port}`;
        const known = byAddress.get(address);
        if (known)
            known.variables.push(name);
        else
            byAddress.set(address, { ...proxy, variables: [name] });
    }
    const dropped = [];
    await Promise.all([...byAddress].map(async ([address, proxy]) => {
        if (await reachable(proxy.host, proxy.port))
            return;
        for (const name of proxy.variables)
            delete env[name];
        dropped.push({ address, variables: proxy.variables });
    }));
    return dropped;
}
export function droppedProxyNotice(dropped) {
    return dropped.map(proxy => `paper-search：本机代理 ${proxy.address} 连不上，这次不经它联网。\n`).join('');
}
//# sourceMappingURL=localProxy.js.map