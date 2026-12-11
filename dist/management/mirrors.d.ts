export type MirrorMode = "auto" | "official" | "china";
export declare function mirrorMode(env?: Record<string, string | undefined>): MirrorMode;
export declare const NPM_OFFICIAL = "https://registry.npmjs.org";
export declare const NPM_MIRROR = "https://registry.npmmirror.com";
/** A Python package index: its simple pages, and its files under the same paths as files.pythonhosted.org's. */
export interface PypiIndex {
    name: string;
    official: boolean;
    simple: string;
    files: string;
}
export declare const PYPI_INDEXES: readonly PypiIndex[];
/** python-build-standalone's releases, where uv downloads Python from (UV_PYTHON_INSTALL_MIRROR). */
export declare const PYTHON_MIRROR: {
    name: string;
    url: string;
};
/** Bytes a second for the start of ``url``, or undefined: an error, or nothing done in time. */
export type Probe = (url: string) => Promise<number | undefined>;
/**
 * Reads up to ``bytes`` of ``url`` (a range request) for at most ``timeoutMs``: the speed of what arrived, also when
 * the time ran out first (a slow source is slow, not failed); undefined when nothing arrived. A smaller file is read whole.
 */
export declare function speedProbe(options?: {
    fetch?: typeof globalThis.fetch;
    timeoutMs?: number;
    bytes?: number;
    now?: () => number;
}): Probe;
export interface Candidate<T> {
    name: string;
    official: boolean;
    probeUrl: string;
    value: T;
}
/**
 * The order to try the candidates in. official: the official ones only. china: the mirrors, then the official ones.
 * auto: all tested at once, the fastest first; those the test did not reach come last, official before mirrors.
 * Without a test (none given) the official ones come first, the mirrors after them in case those fail.
 */
export declare function orderSources<T>(candidates: readonly Candidate<T>[], mode: MirrorMode, probe?: Probe): Promise<Candidate<T>[]>;
/** The npm registry the user set (npm's environment or ~/.npmrc); "" for none, or npm's own. Only that line is read. */
export declare function userNpmRegistry(env?: Record<string, string | undefined>, home?: string): string;
/**
 * The Python package index the user set. ``uv``: uv's own settings (its environment, uv.toml), which uv reads by
 * itself; nothing is to be set then. ``pip``: pip's (PIP_INDEX_URL, pip.conf), which uv does not read, so it is
 * given to uv; "" for none.
 */
export declare function userPythonIndex(env?: Record<string, string | undefined>, home?: string, platform?: NodeJS.Platform): {
    uv: boolean;
    pip: string;
};
/** Whether the user set where uv downloads Python from (UV_PYTHON_INSTALL_MIRROR, or uv.toml's python-install-mirror). */
export declare function userPythonMirror(env?: Record<string, string | undefined>, home?: string, platform?: NodeJS.Platform): boolean;
//# sourceMappingURL=mirrors.d.ts.map