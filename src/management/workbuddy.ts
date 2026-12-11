// WorkBuddy's own Node.js (2026-12-07). Kept out of updates/selfUpdate.ts: what that file says goes to the settings
// window's 更新 and must be in its English table (school/tests/test_i18n.py); this is said by doctor and setup only.

import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";

/**
 * A PaperSearch installed with WorkBuddy's own Node.js (~/.workbuddy/binaries/node/, the npm an `npm install -g`
 * inside WorkBuddy finds first): its command is on WorkBuddy's PATH alone, so other AI tools and terminals do not
 * find it (2026-12-07; that folder is not on the login shell's PATH).
 */
export function installedWithWorkBuddyNode(packageRoot: string): boolean {
  return packageRoot.replace(/\\/g, "/").includes("/.workbuddy/binaries/node/");
}

export const WORKBUDDY_NODE_NOTE =
  "PaperSearch 装在 WorkBuddy 自带的 Node.js 里，只有 WorkBuddy 里的 AI 能用。改装到系统环境：先用系统的 npm 运行 npm install -g papersearch@latest，" +
  "能用后再用 WorkBuddy 的 npm 运行 npm uninstall -g papersearch；配置、API key 和学校登录不受影响。" +
  "没有系统的 Node.js 22 或更新版本时先装一个（nodejs.org，下载慢可用国内镜像 npmmirror.com/mirrors/node）。";

/** The npm of WorkBuddy's Node.js a package under it was installed with ("" when ``packageRoot`` is not under it). */
export function workBuddyNpm(packageRoot: string, platform: NodeJS.Platform = process.platform): string {
  const found = /^(.*[\\/]\.workbuddy[\\/]binaries[\\/]node[\\/]versions[\\/][^\\/]+)[\\/]/.exec(packageRoot);
  if (!found) return "";
  return platform === "win32" ? `${found[1]}\\npm.cmd` : `${found[1]}/bin/npm`;
}

export interface SystemNode {
  node: string;
  npm: string;
  version: string;
}

/**
 * A Node.js 22 or newer on this computer that is not WorkBuddy's: the PATH's first, then where its installers put
 * it. Its npm installs PaperSearch where every AI tool and terminal finds it (2026-12-08).
 */
export function findSystemNode(options: {
  env?: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
  home?: string;
  exists?: (path: string) => boolean;
  version?: (node: string) => string;
} = {}): SystemNode | undefined {
  const env = options.env ?? process.env;
  const windows = (options.platform ?? process.platform) === "win32";
  const home = options.home ?? homedir();
  const exists = options.exists ?? existsSync;
  const version = options.version ??
    ((node: string) => execFileSync(node, ["--version"], { encoding: "utf8", timeout: 5_000, windowsHide: true }).trim());
  const known = windows
    ? [`${env.ProgramFiles || "C:\\Program Files"}\\nodejs`]
    : ["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", `${home}/.volta/bin`];
  const seen = new Set<string>();
  for (const raw of [...String(env.PATH ?? env.Path ?? "").split(windows ? ";" : ":"), ...known]) {
    const dir = raw.trim().replace(/[\\/]+$/, "");
    if (!dir || seen.has(dir) || /[\\/]\.workbuddy[\\/]/.test(dir)) continue;
    seen.add(dir);
    const node = windows ? `${dir}\\node.exe` : `${dir}/node`;
    const npm = windows ? `${dir}\\npm.cmd` : `${dir}/npm`;
    if (!exists(node) || !exists(npm)) continue;
    let found = "";
    try {
      found = version(node);
    } catch {
      continue;
    }
    if (Number(/^v?(\d+)\./.exec(found)?.[1] ?? 0) >= 22) return { node, npm, version: found };
  }
  return undefined;
}

/** What doctor and setup give for moving a PaperSearch out of WorkBuddy's Node.js: the two npm commands' npm. */
export function workBuddyMove(packageRoot: string): { workBuddyNpm: string; systemNpm?: string; systemNodeVersion?: string } {
  const system = findSystemNode();
  return {
    workBuddyNpm: workBuddyNpm(packageRoot),
    ...(system ? { systemNpm: system.npm, systemNodeVersion: system.version } : {}),
  };
}
