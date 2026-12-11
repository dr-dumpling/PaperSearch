import type { CapabilityProfile } from "../capability-profile/index.js";
import type { SkillDiffResult, SkillLocation, WorkBuddySkill } from "../skills/index.js";
import { isNewerVersion } from "../skills/autoSync.js";
import { environmentOverridesSaid } from "../config/index.js";

interface DoctorReportInput {
  config: {
    path: string;
    configured: number;
    missing: string[];
    entries: Array<{
      key: string;
      configured: boolean;
      source: string;
      value: string;
      savedButOverridden?: string;
    }>;
    /** Keys whose saved value the shell's environment wins over (ConfigService.environmentOverrides). */
    environmentOverrides?: string[];
  };
  capabilityProfile: CapabilityProfile;
  platformStatus: any;
  school?: { installed: boolean; complete: boolean; enabled: boolean; notes: string[] };
  /** ``version``: this command's, which a newer Skill copy is told apart from. */
  skills?: { autoUpdate: boolean; locations: SkillLocation[]; workbuddy?: WorkBuddySkill; error?: string; version?: string };
  /** The PaperSearch copies on the PATH (selfUpdate.installedCopies): more than one is said. */
  copies?: Array<{ command: string; version: string; root?: string }>;
  /** Installed with WorkBuddy's own Node.js: the note saying it works in WorkBuddy alone. */
  workBuddyNode?: string;
  /** Its move to the system's Node.js: WorkBuddy's npm, and the system's when there is one (workbuddy.ts). */
  workBuddyMove?: { workBuddyNpm: string; systemNpm?: string; systemNodeVersion?: string };
  /** Running from a source checkout (config/sourceCheckout.ts): where, and which of its switches were turned on by hand. */
  sourceCheckout?: { path: string; on: string[] };
  /** How search and open downloads connect (cli.ts networkReport). */
  network?: { route: "direct" | "proxy"; proxy?: string; from?: string; noProxy?: boolean; unreachable?: string[] };
}

export function renderDoctorTextReport(report: DoctorReportInput): string {
  const lines = [
    "PaperSearch Doctor",
    "",
    ...(report.sourceCheckout ? [sourceCheckoutLine(report.sourceCheckout), ""] : []),
    `Config: ${report.config.path}`,
    `Configured keys: ${report.config.configured}`,
    `Missing keys: ${report.config.missing.length}`,
    ...(report.config.environmentOverrides?.length ? [environmentOverridesSaid(report.config.environmentOverrides)!] : []),
    "",
  ];

  if (report.network) {
    lines.push(networkLine(report.network), "");
  }

  if (report.school) {
    const extension = report.school;
    lines.push(
      `Desktop extension: ${extension.complete ? (extension.enabled ? "installed" : "installed, not enabled") : extension.installed ? "install not finished" : "not installed"}`,
      ...extension.notes.map((note) => `  ${note}`),
      "",
    );
  }

  if (report.skills) {
    lines.push(...renderSkillLines(report.skills), "");
  }

  if (report.workBuddyNode) {
    const move = report.workBuddyMove;
    lines.push(report.workBuddyNode);
    if (move?.systemNpm) lines.push(`  系统的 npm：${move.systemNpm}（Node.js ${move.systemNodeVersion ?? "?"}）`);
    else if (move) lines.push("  这台电脑上没有 WorkBuddy 以外的 Node.js 22 或更新版本。");
    if (move?.workBuddyNpm) lines.push(`  WorkBuddy 的 npm：${move.workBuddyNpm}`);
    lines.push("");
  }

  // Two copies update apart, and the older one takes the school extension back to its version (2026-11-21).
  if (report.copies && report.copies.length > 1) {
    lines.push(
      `PaperSearch copies on the PATH: ${report.copies.length} (keep one; the first is the one run)`,
      // Where each is installed (fnm's shells find theirs through a link of their own).
      ...report.copies.map((copy) => `  ${copy.version || "?"}  ${copy.root || copy.command}`),
      "  Remove the others with their own npm: npm uninstall -g papersearch",
      "",
    );
  }

  const configuredEntries = report.config.entries.filter(
    (entry) => entry.configured,
  );
  if (configuredEntries.length > 0) {
    lines.push("Configured:");
    for (const entry of configuredEntries) {
      lines.push(`- ${entry.key}: ${entry.value} (${entry.source}${entry.savedButOverridden !== undefined
        ? `, over the saved ${entry.savedButOverridden}` : ""})`);
    }
    lines.push("");
  }

  lines.push("Capability Profile:");
  for (const entry of report.capabilityProfile.entries) {
    lines.push(`- ${entry.id}: ${entry.status}`);
    lines.push(`  Reason: ${entry.reason}`);
    if (entry.readiness) {
      lines.push(
        `  Readiness: ${entry.readiness.state} (${entry.readiness.code})`,
      );
    }
    if (entry.missing.length > 0) {
      lines.push(`  Missing: ${entry.missing.join(", ")}`);
    }
    for (const setup of entry.keySetup ?? []) {
      lines.push(
        setup.signupUrl
          ? `  To enable: get ${setup.key} at ${setup.signupUrl}, then run ${setup.command}`
          : `  To enable: run ${setup.command}`,
      );
    }
  }
  lines.push("");

  const platformData = report.platformStatus?.data;
  if (Array.isArray(platformData)) {
    const counts = countBy(platformData, (item) =>
      String(item.apiKeyStatus || "unknown"),
    );
    lines.push("Platform API key status:");
    for (const [status, count] of Object.entries(counts).sort()) {
      lines.push(`- ${status}: ${count}`);
    }
    lines.push("");
  }

  lines.push("Next commands:");
  lines.push("- paper-search smoke --mock --pretty");
  lines.push("- paper-search smoke --live --pretty");
  lines.push("- paper-search skills status --pretty");

  return lines.join("\n");
}

export function renderSkillDiffTextReport(report: SkillDiffResult): string {
  const lines = [
    "PaperSearch Skill Diff",
    "",
    `Skill: ${report.skill}`,
    `Root: ${report.root}`,
    `Targets: ${report.selected.join(", ") || "(none)"}`,
    "",
  ];

  for (const target of report.targets) {
    lines.push(`${target.target} (${target.label})`);
    lines.push(`Path: ${target.path}`);
    lines.push(`Status: ${target.status}`);
    lines.push(
      `Managed files: ${target.files}; installed files: ${target.installedFiles}`,
    );

    if (target.error) {
      lines.push(`Error: ${target.error}`);
    }
    if (target.missingFiles.length > 0) {
      lines.push(`Missing managed files: ${target.missingFiles.join(", ")}`);
    }
    if (target.staleFiles.length > 0) {
      lines.push(`Stale managed files: ${target.staleFiles.join(", ")}`);
    }
    if (target.retiredFiles.length > 0) {
      lines.push(`Files from an earlier version, moved to the backup on update: ${target.retiredFiles.join(", ")}`);
    }
    if (target.extraFiles.length > 0) {
      lines.push(
        `Extra Skill Files (${target.extraFiles.length}, names only): ${target.extraFiles.join(", ")}`,
      );
    }

    const diffs = target.managedFiles.filter(
      (file) => file.status === "stale" && file.diff,
    );
    for (const diff of diffs) {
      lines.push("");
      lines.push(String(diff.diff));
    }
    lines.push("");
  }

  return lines.join("\n").trimEnd();
}

function renderSkillLines(
  skills: NonNullable<DoctorReportInput["skills"]>,
): string[] {
  const lines = ["Agent Skill（paper-search）："];
  if (skills.error) {
    lines.push(`  检查出错：${skills.error}`);
  } else if (skills.locations.length === 0 && !skills.workbuddy) {
    lines.push(
      "  还没有给 AI 工具安装：运行 paper-search setup，或 paper-search skills update --targets <工具>（claude、codex、cursor 等）",
    );
  }
  for (const location of skills.locations) {
    lines.push(
      `  ${location.path}（${location.targets.join("、")}）：${skillLocationState(location, skills.version)}`,
    );
  }
  if (skills.workbuddy) {
    const { path, version } = skills.workbuddy;
    lines.push(
      isNewerVersion(version, skills.version)
        ? `  ${path}（WorkBuddy）：PaperSearch 有新版本 ${version}，本机版本为 ${skills.version}，请运行 npm install -g papersearch@latest 更新`
        : `  ${path}（WorkBuddy）：${version ? `${version}，` : ""}由 WorkBuddy 更新`,
    );
  }
  // WorkBuddy's copy alone: it follows WorkBuddy, not the command line.
  if (skills.workbuddy && skills.locations.length === 0) return lines;
  lines.push(
    skills.autoUpdate
      // Named as the Skill's: read under "please update", "自动更新" seemed to say PaperSearch updates itself (user, 2026-11-11).
      ? "  Skill 跟随命令行更新：升级命令行后第一次运行 paper-search 时，自动把这里的 Skill 换成同一版本（关闭：paper-search config set PAPER_SEARCH_SKILL_AUTO_UPDATE false）"
      : "  Skill 跟随命令行更新：已关闭，升级命令行后运行 paper-search skills update 手动同步",
  );
  return lines;
}

function skillLocationState(location: SkillLocation, version?: string): string {
  if (location.status === "error") return `出错：${location.error}`;
  // Never "run skills update" for a newer copy: that would put the older Skill back.
  if (isNewerVersion(location.version, version)) {
    return `PaperSearch 有新版本 ${location.version}，本机版本为 ${version}，请运行 npm install -g papersearch@latest 更新`;
  }
  if (location.status === "stale") {
    const files = location.staleFiles.length + location.missingFiles.length + location.retiredFiles.length;
    return `不是最新（${files} 个文件要更新），运行 paper-search skills update --targets ${location.targets[0]}`;
  }
  if (location.status === "extra_files") {
    return `最新（另有 ${location.extraFiles.length} 个自己加的文件，更新时保留）`;
  }
  return "最新";
}

function countBy<T>(
  items: T[],
  getKey: (item: T) => string,
): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const item of items) {
    const key = getKey(item);
    counts[key] = (counts[key] || 0) + 1;
  }
  return counts;
}

/** 联网方式: one line saying how search and open downloads connect (user 2026-12-07). */
export function networkLine(network: NonNullable<DoctorReportInput["network"]>): string {
  const skipped = network.unreachable?.length ? `；本机代理 ${network.unreachable.join("、")} 连不上，这次没用` : "";
  if (network.route === "direct") return `联网方式：直连（没有设代理；代理软件开着 TUN 时会经过它${skipped}）`;
  const from = network.from?.startsWith("config ")
    ? ` PaperSearch 设置 ${network.from.slice(7)}`
    : `环境变量 ${network.from?.replace(/^environment /, "") ?? ""}`;
  return `联网方式：经代理 ${network.proxy}（来自${from}${network.noProxy ? "；NO_PROXY 里的网站和本机地址直连" : ""}${skipped}）`;
}

/** 开发版: a source checkout, which changes nothing installed by default (user 2026-12-07). */
export function sourceCheckoutLine(checkout: NonNullable<DoctorReportInput["sourceCheckout"]>): string {
  const on = checkout.on.length ? `；已手动打开 ${checkout.on.join("、")}` : "";
  return `开发版（从源码目录运行：${checkout.path}）：默认不自动更新 Skill 和桌面扩展、不提示新版本${on}`;
}

