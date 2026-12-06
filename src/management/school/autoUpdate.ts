import { existsSync } from "node:fs";
import type { CnkiSearchRequest, SchoolBackend, SchoolBatchPapers, SchoolBatchUpdate } from "../../infrastructure/school/index.js";
import { InstallError, readInstallRecord, updateSchool, type InstallContext, type InstallerHost } from "./installer.js";
import { legacyRuntimeRoot } from "./legacy.js";
import { runtimePaths, runtimeRoot } from "./runtime.js";

export type AutoUpdateOutcome = "off" | "not_needed" | "busy" | "updated" | "failed";

const MANUAL = "这次用旧版本继续；可以稍后运行 paper-search school update。";

/**
 * After a PaperSearch upgrade, the extension is brought up to it before its
 * first use (`school update`): a download, or the settings window it draws
 * (``next`` names it in what is said), as the Skill is synced after an upgrade;
 * PAPER_SEARCH_SCHOOL_AUTO_UPDATE=false turns this off. Only the extension this
 * PaperSearch installed and uses: another backend (a developer's) is left alone.
 * ``lock`` takes the download lock and answers how to release it (it throws
 * EEXIST while another PaperSearch holds it), so a download running elsewhere
 * keeps its backend and two upgrades never install at once. Every step is said
 * on stderr; a failed update leaves the old backend for this download.
 */
export async function autoUpdateSchool(
  host: InstallerHost,
  context: InstallContext,
  lock: () => () => void,
  next = "下载",
): Promise<AutoUpdateOutcome> {
  if (context.getConfig("PAPER_SEARCH_SCHOOL_AUTO_UPDATE") === "false") return "off";
  const paths = runtimePaths(runtimeRoot(host.env, host.home), host.platform);
  // 0.6.0's install (named for CARSI): updating installs it anew under its new name.
  const legacy = runtimePaths(legacyRuntimeRoot(host.env, host.home), host.platform);
  /** The PaperSearch version the extension was installed with, when it is behind this one. */
  const behind = (): string | undefined => {
    const record = readInstallRecord(paths);
    if (!record) {
      const old = readInstallRecord(legacy);
      return old?.finishedAt && existsSync(legacy.venvPython) ? old.paperSearchVersion : undefined;
    }
    return record.finishedAt && existsSync(paths.venvPython) && record.paperSearchVersion !== context.paperSearchVersion
      ? record.paperSearchVersion : undefined;
  };
  const configured = context.getConfig("PAPER_SEARCH_SCHOOL_EXECUTABLE");
  // 0.6.0's launcher had the old name (paper-search-carsi) inside its runtime.
  const ours = configured === paths.executable || (Boolean(configured) && configured.startsWith(legacy.root));
  if (!ours || !behind()) return "not_needed";
  let release: () => void;
  try {
    release = lock();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") {
      host.log(`桌面扩展没能自动更新：${(error as Error).message}。${MANUAL}`);
      return "failed";
    }
    host.log(`桌面扩展要更新到 PaperSearch ${context.paperSearchVersion}，但另一个 PaperSearch 正在用它；这次不更新，下次用到时再更新。`);
    return "busy";
  }
  try {
    // Another PaperSearch may have updated it just before the lock was taken.
    const installed = behind();
    if (!installed) return "not_needed";
    host.log(`桌面扩展是 PaperSearch ${installed} 时装的，先更新到 ${context.paperSearchVersion} 再${next}` +
      "（不想自动更新：paper-search config set PAPER_SEARCH_SCHOOL_AUTO_UPDATE false）。");
    await updateSchool(host, { force: false }, context);
    host.log(`扩展已更新，继续${next}。`);
    return "updated";
  } catch (error) {
    const log = error instanceof InstallError ? `（日志：${error.logFile}）` : "";
    host.log(`桌面扩展没能自动更新：${(error as Error).message}${log}。${MANUAL}`);
    return "failed";
  } finally {
    release();
  }
}

/**
 * ``backend`` with ``update`` run once, before the first call that starts the
 * backend process: a probe, a download, or a batch progress or papers report (a
 * batch session itself starts nothing). Calls made meanwhile wait for the same update.
 */
export function withAutoUpdate(backend: SchoolBackend, update: () => Promise<unknown>): SchoolBackend {
  let pending: Promise<unknown> | undefined;
  const ready = () => (pending ??= update());
  const wrap = (inner: SchoolBackend): SchoolBackend => ({
    probe: async (signal) => {
      await ready();
      return inner.probe(signal);
    },
    downloadLegalDoi: async (request) => {
      await ready();
      return inner.downloadLegalDoi(request);
    },
    ...(inner.withBatchSession
      ? { withBatchSession: <T>(run: (scoped: SchoolBackend) => Promise<T>) =>
          inner.withBatchSession!((scoped) => run(wrap(scoped))) }
      : {}),
    ...(inner.reportBatchProgress
      ? { reportBatchProgress: async (progress: SchoolBatchUpdate, signal?: AbortSignal) => {
          await ready();
          return inner.reportBatchProgress!(progress, signal);
        } }
      : {}),
    ...(inner.reportBatchPapers
      ? { reportBatchPapers: async (papers: SchoolBatchPapers, last?: boolean) => {
          await ready();
          return inner.reportBatchPapers!(papers, last);
        } }
      : {}),
    // Only on a backend the batch already has, which the update ran before.
    ...(inner.keepSession ? { keepSession: (signal?: AbortSignal, window?: number) => inner.keepSession!(signal, window) } : {}),
    ...(inner.closeWindow ? { closeWindow: (window: number) => inner.closeWindow!(window) } : {}),
    // It may start the batch's backend, as a progress report may: the update first.
    ...(inner.parallelSetting
      ? { parallelSetting: async (signal?: AbortSignal) => {
          await ready();
          return inner.parallelSetting!(signal);
        } }
      : {}),
    ...(inner.hourlyWait ? { hourlyWait: (publisher: string, signal?: AbortSignal) => inner.hourlyWait!(publisher, signal) } : {}),
    ...(inner.schoolSwitch ? { schoolSwitch: (signal?: AbortSignal) => inner.schoolSwitch!(signal) } : {}),
    ...(inner.holdSupported
      ? { holdSupported: async () => {
          await ready();
          return inner.holdSupported!();
        } }
      : {}),
    // It starts the backend as a download does: the update first.
    ...(inner.cnkiSearch
      ? { cnkiSearch: async (request: CnkiSearchRequest) => {
          await ready();
          return inner.cnkiSearch!(request);
        } }
      : {}),
    // What its reports' answers brought: nothing to update for.
    ...(inner.takeBatchRequests ? { takeBatchRequests: (batchId: string) => inner.takeBatchRequests!(batchId) } : {}),
  });
  return wrap(backend);
}
