/**
 * The Zotero app on this computer: whether it is open, opening it for the user, and what can be
 * done with it now (`paper-search zotero`, and the Zotero page of the settings window, which
 * asks that command). What the user has to do once is said in their words, with where:
 * the option in Zotero's settings for reading, "Always Allow" in Zotero's dialog for writing.
 */
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { getConfigValue, setUserConfigValue, unsetUserConfigValue } from "../../config/ConfigService.js";
import { ZoteroClient, ZoteroError, majorOf, type ZoteroErrorCode } from "./ZoteroClient.js";
import { FIELD_NAMES, ZONE_NAMES, metricSettings, type MetricName, type MetricField, type ZoneTable } from "./metrics.js";

/** Zotero's own words for its option (zh-CN, 10.0.9), as the user finds it in 设置 → 高级. */
export const ZOTERO_OPTION = "允许此计算机上的其他应用程序与 Zotero 通讯";

/** Zotero's address when it is not the usual one: a port changed by hand in its hidden settings, or a test. */
export const zoteroUrl = (): string | undefined => process.env.PAPER_SEARCH_ZOTERO_URL || undefined;

/** The client with the saved key; a key Zotero gives for good is saved, one it no longer takes dropped. */
export function zoteroClient(options: { allowTimeoutMs?: number } = {}): ZoteroClient {
  return new ZoteroClient({
    url: zoteroUrl(),
    key: getConfigValue("ZOTERO_LOCAL_KEY"),
    onKey: (key) => { if (key) setUserConfigValue("ZOTERO_LOCAL_KEY", key); else unsetUserConfigValue("ZOTERO_LOCAL_KEY"); },
    ...options,
  });
}

/** Supplementary files go into Zotero with the paper unless the user turned it off (the settings window's switch). */
export const supplementsOn = (): boolean => getConfigValue("PAPER_SEARCH_ZOTERO_SUPPLEMENTS") !== "false";

export interface ZoteroState {
  running: boolean;
  /** "10.0.9"; "" when Zotero is not open. */
  version: string;
  /** The library can be read (the option is ticked). */
  read: boolean;
  /** allowed: the saved key is taken; none: not allowed yet; old: before Zotero 10; unknown: cannot be told (not open, not readable). */
  write: "allowed" | "none" | "old" | "unknown";
  /** The switch: supplementary files are saved into Zotero too. */
  supplements: boolean;
  /** The journal's metrics written into the items: on or not, the zone's table (absent when not chosen), each one's field. */
  metrics: { on: boolean; zone?: ZoneTable; fields: Record<MetricName, MetricField> };
  /** EasyScholar's key is there: the impact factor and the zone can be looked up. */
  easyscholar: boolean;
  /** The user's library, when it can be read. */
  library?: { items: number; collections: number };
  /** This call opened Zotero. */
  opened?: boolean;
  /** What is in the way, when something is. */
  code?: ZoteroErrorCode;
  /** What to do next, in the user's words. */
  next?: string;
}

/** What each thing in the way asks of the user. */
export const ZOTERO_NEXT: Readonly<Record<ZoteroErrorCode, string>> = {
  zotero_not_running: "Zotero 没有打开，也没能替你打开。请先打开 Zotero。",
  zotero_read_off: `请在 Zotero 的“设置 → 高级”里勾选“${ZOTERO_OPTION}”。`,
  zotero_too_old: "这个版本的 Zotero 太旧，用不了：需要 Zotero 10 及以上，请在 Zotero 的“帮助 → 检查更新”里升级。",
  zotero_write_needs_10: "需要 Zotero 10 及以上，请在 Zotero 的“帮助 → 检查更新”里升级。",
  zotero_write_denied: "在 Zotero 的弹窗里选了“拒绝”，没有写入。要写入请再试一次，并选“始终允许”。",
  zotero_write_once: "在 Zotero 的弹窗里只允许了一次。这项操作要连续写入，请再试一次，并选“始终允许”。",
  zotero_write_busy: "Zotero 暂时不再弹出授权窗口，请一分钟后再试。",
  zotero_no_answer: "Zotero 的授权弹窗没有等到回答。请再试一次，并在弹窗里选“始终允许”。",
  zotero_collection_unknown: "Zotero 里没有这个分类。用 zotero_items 不带参数可以看到全部分类的名称。",
  zotero_collection_ambiguous: "有几个同名的分类，请用“父分类/子分类”的写法或分类的编号指明是哪一个。",
  zotero_item_unknown: "Zotero 里没有这个条目。",
  zotero_bad_request: "参数不对，详见 message。",
  zotero_error: "Zotero 的回答不在预料之内，详见 message。",
};

/**
 * What each thing in the way asks, in the tools' own language: their first line reads "No collection "x" in Zotero.
 * <this>", all in English (it read "…in Zotero Zotero 里没有这个分类。…", 2026-12-09). ``next`` stays the user's words.
 */
export const ZOTERO_NEXT_EN: Readonly<Record<ZoteroErrorCode, string>> = {
  zotero_not_running: "Zotero is not open and could not be opened: the user opens Zotero.",
  zotero_read_off: "The user ticks \"Allow other applications on this computer to communicate with Zotero\" in Zotero's Settings → Advanced.",
  zotero_too_old: "This Zotero is too old: Zotero 10 or later is needed (Help → Check for Updates).",
  zotero_write_needs_10: "Writing needs Zotero 10 or later (Help → Check for Updates).",
  zotero_write_denied: "Deny was chosen in Zotero's dialog and nothing was written; to write, try again and choose Always Allow.",
  zotero_write_once: "Allow was chosen once in Zotero's dialog and this writes more than once: try again and choose Always Allow.",
  zotero_write_busy: "Zotero shows no more dialogs for now: try again in a minute.",
  zotero_no_answer: "Zotero's dialog was not answered: try again and choose Always Allow in it.",
  zotero_collection_unknown: "zotero_items without arguments lists every collection's name.",
  zotero_collection_ambiguous: "Name it by its path (parent/child) or its key.",
  zotero_item_unknown: "zotero_items finds an item's key by its DOI, words or collection.",
  zotero_bad_request: "Change the parameters as the message says.",
  zotero_error: "Zotero answered as not foreseen: see the message.",
};

/** A failure as the tools report it: its code, what happened, what to do. */
export function zoteroProblem(error: unknown): { ok: false; code: ZoteroErrorCode; message: string; next: string } {
  const code = error instanceof ZoteroError ? error.code : "zotero_error";
  return { ok: false, code, message: error instanceof Error ? error.message : String(error), next: ZOTERO_NEXT[code] };
}

/** Where Zotero is installed on Windows and Linux (macOS opens it by name). */
function zoteroExecutable(platform: NodeJS.Platform, env: NodeJS.ProcessEnv): string | undefined {
  const places = platform === "win32"
    ? [env.ProgramFiles, env["ProgramFiles(x86)"], env.LOCALAPPDATA].filter(Boolean).map((root) => join(root as string, "Zotero", "zotero.exe"))
    : ["/usr/bin/zotero", "/usr/local/bin/zotero", "/opt/zotero/zotero", join(env.HOME ?? "", "Zotero", "zotero")];
  return places.find((place) => existsSync(place));
}

/** Starts the Zotero app, in the background where the system lets it; false when it is not to be found. */
export function launchZotero(platform: NodeJS.Platform = process.platform, env: NodeJS.ProcessEnv = process.env): Promise<boolean> {
  return new Promise((resolve) => {
    // A Zotero somewhere else (a portable copy): the user names its program.
    const named = env.PAPER_SEARCH_ZOTERO_EXECUTABLE;
    if (named && !existsSync(named)) return resolve(false);
    const byName = platform === "darwin" && !named;
    const [command, args] = byName ? ["open", ["-g", "-a", "Zotero"]]
      : [named || (zoteroExecutable(platform, env) ?? (platform === "win32" ? "" : "zotero")), [] as string[]];
    if (!command) return resolve(false);
    try {
      const child = spawn(command, args, { detached: true, stdio: "ignore" });
      child.on("error", () => resolve(false));
      if (byName) child.on("exit", (code) => resolve(code === 0));  // `open` says whether there is such an app
      else child.on("spawn", () => { child.unref(); resolve(true); });
    } catch {
      resolve(false);
    }
  });
}

export interface OpenOptions {
  launch?: () => Promise<boolean>;
  /** How long Zotero has to answer after it was started. */
  waitMs?: number;
  everyMs?: number;
}

/**
 * Zotero open: as it is when it runs; started for the user when it does not, and waited for
 * until it answers (about 2 s on a Mac, 2026-11-30). opened: this call started it.
 */
export async function openZotero(client: ZoteroClient, options: OpenOptions = {}): Promise<{ running: boolean; opened: boolean }> {
  if ((await client.probe()).running) return { running: true, opened: false };
  if (!(await (options.launch ?? launchZotero)())) return { running: false, opened: false };
  const until = Date.now() + (options.waitMs ?? 60_000);
  while (Date.now() < until) {
    await new Promise((resolve) => setTimeout(resolve, options.everyMs ?? 500));
    if ((await client.probe()).running) return { running: true, opened: true };
  }
  return { running: false, opened: false };
}

/** Before a tool's work: Zotero open (started when it is not) and reading; otherwise why not. */
export async function zoteroReady(client: ZoteroClient, options: OpenOptions = {}): Promise<{ opened: boolean }> {
  const { running, opened } = await openZotero(client, options);
  if (!running) throw new ZoteroError("zotero_not_running", "Zotero is not running and could not be started");
  const probe = await client.probe();
  if (!probe.readable) {
    throw majorOf(probe.version) > 0 && majorOf(probe.version) < 7
      ? new ZoteroError("zotero_too_old", `Zotero ${probe.version} has no local interface`)
      : new ZoteroError("zotero_read_off", "Zotero's option to let other applications communicate with it is not ticked", 403);
  }
  return { opened };
}

const totalOf = async (client: ZoteroClient, path: string): Promise<number> =>
  Number((await client.read(path, { limit: 1 })).headers["total-results"] ?? 0);

/** What can be done with Zotero now. It opens nothing: `open` does. */
export async function zoteroState(client: ZoteroClient = zoteroClient()): Promise<ZoteroState> {
  const chosen = metricSettings();
  const settings = { supplements: supplementsOn(), easyscholar: Boolean(getConfigValue("EASYSCHOLAR_KEY").trim()),
    metrics: { on: chosen.on, ...(chosen.zoneSet ? { zone: chosen.zone } : {}), fields: chosen.fields } };
  const probe = await client.probe();
  if (!probe.running) {
    return { running: false, version: "", read: false, write: "unknown", ...settings, code: "zotero_not_running",
      next: "Zotero 没有打开。运行 paper-search zotero open 可以打开它。" };
  }
  if (!probe.readable) {
    const code: ZoteroErrorCode = majorOf(probe.version) > 0 && majorOf(probe.version) < 7 ? "zotero_too_old" : "zotero_read_off";
    return { running: true, version: probe.version, read: false, write: "unknown", ...settings, code, next: ZOTERO_NEXT[code] };
  }
  const library = { items: await totalOf(client, "/items/top"), collections: await totalOf(client, "/collections") };
  const base = { running: true, version: probe.version, read: true, ...settings, library };
  if (!probe.writes) return { ...base, write: "old", next: ZOTERO_NEXT.zotero_write_needs_10 };
  if (await client.keyTaken()) return { ...base, write: "allowed" };
  return { ...base, write: "none",
    next: "还没允许写入。第一次写入时 Zotero 会弹窗，请选“始终允许”；也可以现在运行 paper-search zotero allow。" };
}

/** The state as `paper-search zotero --format text` says it. */
export function zoteroStateText(state: ZoteroState): string {
  if (!state.running) return state.next ?? "Zotero 没有打开。";
  const lines = [`Zotero ${state.version} 正在运行${state.opened ? "（刚替你打开）" : ""}`];
  if (!state.read) return [...lines, `读取：还不行。${state.next ?? ""}`].join("\n");
  lines.push("读取：可以");
  lines.push(state.write === "allowed" ? "写入：可以（已授权）" : `写入：还不行。${state.next ?? ""}`);
  if (state.library) lines.push(`我的文库：${state.library.items} 条，${state.library.collections} 个分类`);
  if (state.metrics.on) {
    const into = (name: MetricName) => FIELD_NAMES[state.metrics.fields[name]];
    lines.push(`影响因子、中文核心和被引次数：开（影响因子写到${into("impact")}；${ZONE_NAMES[state.metrics.zone ?? "jcr"]}和中文核心写到${into("zone")}；被引次数写到${into("citations")}`
      + `${state.easyscholar ? "" : "；没填 EasyScholar key，只写被引次数"}）`);
  }
  return lines.join("\n");
}
