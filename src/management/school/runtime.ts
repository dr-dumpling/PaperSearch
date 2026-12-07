import { homedir } from "node:os";
import { join, resolve } from "node:path";

/**
 * Where the institutional extension is installed (ADR 0013): uv when the
 * machine has none, a managed Python, the virtual environment with the backend,
 * the install record and log. The user's data (school, logins) stays in the
 * backend's data directory. The browser is the user's own Google Chrome (ADR 0016).
 */
export const UV_VERSION = "0.13.6";

/** uv's release archives and their SHA-256 (the release's .sha256 files, 2026-11-01). */
export const UV_ARCHIVES: Readonly<Record<string, { file: string; sha256: string }>> = {
  "darwin-arm64": {
    file: "uv-aarch64-apple-darwin.tar.gz",
    sha256: "60fbd5c8a1ed681845eea28d9d622fcde03c51e91a43465b64a1e17db1ed3472",
  },
  "darwin-x64": {
    file: "uv-x86_64-apple-darwin.tar.gz",
    sha256: "63ba17fdda55ad1a230d4b37fc6017ffa10c23688c83818bd3bfdf914c652a02",
  },
  "win32-x64": {
    file: "uv-x86_64-pc-windows-msvc.zip",
    sha256: "a2a8820d5eea32f08ef467ef3b7f66883a9b076d5737a2fc2fbb5f458d1bb50f",
  },
  "win32-arm64": {
    file: "uv-aarch64-pc-windows-msvc.zip",
    sha256: "c2426c0c8e28b53d8c440e47a18d96ad4db51e159866c0e81435b196d7f0081c",
  },
  "linux-x64": {
    file: "uv-x86_64-unknown-linux-gnu.tar.gz",
    sha256: "f29c3e94ffabd7e6f3ba521dba169a9b7ec12100bf3257087f0f24f6123f3645",
  },
  "linux-arm64": {
    file: "uv-aarch64-unknown-linux-gnu.tar.gz",
    sha256: "229e194255c7958d86d56e8790d969a6f74736592133f0dfd0076f754c642c1d",
  },
};

/**
 * The same uv as PyPI's wheels: their path under files.pythonhosted.org/packages/ (the mirrors keep it) and SHA-256
 * (PyPI's JSON, 2026-12-01). The program is the wheel's uv-<version>.data/scripts/uv (uv.exe on Windows).
 */
export const UV_WHEELS: Readonly<Record<string, { file: string; path: string; sha256: string }>> = {
  "darwin-arm64": {
    file: "uv-0.13.6-py3-none-macosx_11_0_arm64.whl",
    path: "f4/14/77230cc4f6a73a31578cb8070a5f67f58a76946ead643ae8a4155620d6da/uv-0.13.6-py3-none-macosx_11_0_arm64.whl",
    sha256: "51361029b7cf91185d0092c4b356d110b4ad629e9cb11593f1e006ac72a72ca9",
  },
  "darwin-x64": {
    file: "uv-0.13.6-py3-none-macosx_10_12_x86_64.whl",
    path: "33/55/ff10d3f756c39a239e492e57262bd22fcda412a9f85a268175447cf33b09/uv-0.13.6-py3-none-macosx_10_12_x86_64.whl",
    sha256: "95f042b95e67ef8c3d3569bb6e9d895e592002c5e871cf3f1afe407c9d77a294",
  },
  "win32-x64": {
    file: "uv-0.13.6-py3-none-win_amd64.whl",
    path: "7c/9d/714523188aea3054644d8e69ae8089aac70325a3cee2d3d05509d4f23398/uv-0.13.6-py3-none-win_amd64.whl",
    sha256: "7c9bc35ccb65932d8dc10a0669f9c805eaa3c9827ce18ecbecb1bd67944b2cdf",
  },
  "win32-arm64": {
    file: "uv-0.13.6-py3-none-win_arm64.whl",
    path: "6a/7d/5ebb4cccbb11ae9e10f6cda704ce382722ab9dc68c9280a5b810378aee3e/uv-0.13.6-py3-none-win_arm64.whl",
    sha256: "722c7f96803f115e53918b8ee8858d1680ea6077c614b6db750747d709ab8d9a",
  },
  "linux-x64": {
    file: "uv-0.13.6-py3-none-manylinux_2_17_x86_64.manylinux2014_x86_64.whl",
    path: "5c/43/0688ff5142934238f2812e348f4a24e09b57d48bfb38dd8f850325a0d9de/uv-0.13.6-py3-none-manylinux_2_17_x86_64.manylinux2014_x86_64.whl",
    sha256: "22759b8895e1103578de6fb4cd27e94b4399d021023378d29f01333717751fba",
  },
  "linux-arm64": {
    file: "uv-0.13.6-py3-none-manylinux_2_17_aarch64.manylinux2014_aarch64.musllinux_1_1_aarch64.whl",
    path: "05/3b/f78583af6504f1270da95fd0d0935e381f58330c007260f450e81a1e5e1b/uv-0.13.6-py3-none-manylinux_2_17_aarch64.manylinux2014_aarch64.musllinux_1_1_aarch64.whl",
    sha256: "7ec5486476d67a4214c460b5492393ee2300d84e1de17b293100a019b413568b",
  },
};

export const PYTHON_VERSION = "3.12";

export function uvArchiveUrl(file: string): string {
  return `https://github.com/astral-sh/uv/releases/download/${UV_VERSION}/${file}`;
}

/** `${XDG_DATA_HOME:-~/.local/share}/paper-search-cli/school-runtime`, beside the backend's data directory. */
export function runtimeRoot(env: Record<string, string | undefined> = process.env, home: string = homedir()): string {
  const base = env.XDG_DATA_HOME ? resolve(env.XDG_DATA_HOME) : join(home, ".local", "share");
  return join(base, "paper-search-cli", "school-runtime");
}

export interface RuntimePaths {
  root: string;
  bin: string;
  python: string;
  /** uv's download cache, kept here so uninstalling removes it too. */
  uvCache: string;
  venv: string;
  /** The backend's wheel, packed from the package for each install and update (wheel.ts). */
  wheels: string;
  /** Until 2026-12-05, the backend's sources the install built it from; left in place. */
  src: string;
  venvPython: string;
  executable: string;
  installFile: string;
  logFile: string;
}

export function runtimePaths(root: string, platform: NodeJS.Platform): RuntimePaths {
  const windows = platform === "win32";
  const venv = join(root, "venv");
  const scripts = join(venv, windows ? "Scripts" : "bin");
  return {
    root,
    bin: join(root, "bin"),
    python: join(root, "python"),
    uvCache: join(root, "uv-cache"),
    venv,
    wheels: join(root, "wheels"),
    src: join(root, "src"),
    venvPython: join(scripts, windows ? "python.exe" : "python"),
    // pip writes this launcher from pyproject's [project.scripts]; on Windows an .exe.
    executable: join(scripts, windows ? "paper-search-school.exe" : "paper-search-school"),
    installFile: join(root, "install.json"),
    logFile: join(root, "install.log"),
  };
}

/**
 * Whether this computer can show windows. School subscription downloads need a
 * visible browser for the school login: on Linux an X or Wayland display (a
 * server has neither); macOS and Windows always have one.
 */
export function hasScreen(platform: NodeJS.Platform, env: Record<string, string | undefined>): boolean {
  return platform === "darwin" || platform === "win32" || Boolean(env.DISPLAY || env.WAYLAND_DISPLAY);
}

export const NO_SCREEN =
  "桌面扩展要开浏览器登录学校、显示窗口，需要图形界面；这台电脑没有（没有 DISPLAY 或 WAYLAND_DISPLAY），不能安装。" +
  "检索、查影响因子、开放获取下载都不需要它；API key 用 paper-search setup <KEY> 填。";

/** ego lite, the user's own browser; only looked for on macOS (ADR 0013). */
export function egoAppCandidates(home: string = homedir()): string[] {
  return [join(home, "Applications", "ego lite.app"), "/Applications/ego lite.app"];
}

export const CHROME_DOWNLOAD_URL = "https://www.google.com/chrome/";

/**
 * Where Google Chrome installs itself, then Microsoft Edge (used when there is no Chrome, user 2026-12-05), as the
 * backend looks for them (browser/backend.py find_chrome); on Linux the backend searches PATH itself.
 */
export function chromeCandidates(
  platform: NodeJS.Platform,
  home: string = homedir(),
  env: Record<string, string | undefined> = process.env,
): string[] {
  if (platform === "darwin") {
    const bases = ["/Applications", join(home, "Applications")];
    return [...bases.map((base) => join(base, "Google Chrome.app", "Contents", "MacOS", "Google Chrome")),
      ...bases.map((base) => join(base, "Microsoft Edge.app", "Contents", "MacOS", "Microsoft Edge"))];
  }
  if (platform === "win32") {
    // Both Program Files folders of the system drive when the environment does not name them: a program started
    // with part of its parent's environment (an MCP client passes PROGRAMFILES on, not PROGRAMFILES(X86), Edge's).
    const drive = env.SYSTEMDRIVE || "C:";
    const roots = [...new Set([env.PROGRAMFILES || `${drive}\\Program Files`,
      env["PROGRAMFILES(X86)"] || `${drive}\\Program Files (x86)`, env.LOCALAPPDATA])]
      .filter((root): root is string => Boolean(root));
    return [...roots.map((root) => join(root, "Google", "Chrome", "Application", "chrome.exe")),
      ...roots.map((root) => join(root, "Microsoft", "Edge", "Application", "msedge.exe"))];
  }
  return [];
}

/**
 * Where an install from before Chrome had its Camoufox browser build:
 * Camoufox's own cache (platformdirs' user cache directory for "camoufox").
 */
export function camoufoxBuildDir(
  platform: NodeJS.Platform,
  build: string,
  home: string = homedir(),
  env: Record<string, string | undefined> = process.env,
): string {
  const cache = platform === "darwin"
    ? join(home, "Library", "Caches", "camoufox")
    : platform === "win32"
      ? join(env.LOCALAPPDATA || join(home, "AppData", "Local"), "camoufox", "camoufox", "Cache")
      : join(env.XDG_CACHE_HOME || join(home, ".cache"), "camoufox");
  return join(cache, "browsers", "official", build);
}
