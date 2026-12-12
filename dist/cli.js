#!/usr/bin/env node
import * as dotenv from "dotenv";
import { randomBytes } from "crypto";
import { readFileSync, unlinkSync } from "fs";
import { createInterface as createPromiseInterface } from "readline/promises";
import { emitKeypressEvents } from "readline";
import { toolList } from "./core/tools.js";
import { proFeatures, proFeaturesOf, setPackageProFeatures } from "./config/edition.js";
import { initializeSearchers } from "./registry/searchers.js";
import { handleToolCall } from "./core/handleToolCall.js";
import { diagnoseError, diagnoseToolResult, diagnosticContextFromCli, getRequirementStatus, } from "./management/diagnostics/index.js";
import { buildCapabilityProfile } from "./management/capability-profile/index.js";
import { resolveSchoolReadiness } from "./management/capability-profile/schoolReadiness.js";
import { createSchoolBackend, } from "./infrastructure/school/index.js";
import { CONFIG_KEYS, PROGRAM_KEPT_KEYS, foreignUserConfigKeys, getConfigPath, importEnvFile, initUserConfig, listConfigEntries, loadUserConfigIntoEnv, maskValue, readUserConfig, assertConfigKey, applyLegacyEnvironment, canonicalConfigKey, getConfigValue, environmentOverrides, environmentOverridesSaid, migrateLegacyConfigFile, setUserConfigValue, isConfigTrue, resolveDownloadPath, unsetUserConfigValue, } from "./management/config/index.js";
import { DEFAULT_SETUP_PROMPTS } from "./management/config/setupPrompts.js";
import { apiKeySignupUrl } from "./config/apiKeySignup.js";
import { openZotero, zoteroClient, zoteroProblem, zoteroReady, zoteroState, zoteroStateText } from "./capabilities/zotero/app.js";
import { ZoteroError } from "./capabilities/zotero/ZoteroClient.js";
import { proxyAddress, proxyVariable, setupGlobalProxy } from "./infrastructure/http/globalProxy.js";
import { autoSyncSkill, defaultSkillTargetIds, describeSkillTargets, diffSkillTargets, installSkillTargets, parseSkillTargets, skillLocations, statusSkillTargets, workBuddySkillCopy, } from "./management/skills/index.js";
import { firstInstallNextSteps, nextStepsNotice } from "./management/skills/nextSteps.js";
import { renderDoctorTextReport, renderSkillDiffTextReport, } from "./management/reports/index.js";
import { beginUpdateNotification, checkForUpdate, renderUpdateNotice } from "./management/updates/index.js";
import { checkSelf, globalPrefixOf, installedCopies, installSelf, latestRelease, updateSourceOf } from "./management/updates/selfUpdate.js";
import { installedWithWorkBuddyNode, WORKBUDDY_NODE_NOTE, workBuddyMove } from "./management/workbuddy.js";
import { fetchReleaseNotes, mergeSummaries, releaseOf, releaseUrl, RELEASES, summariesAfter, summariesOf, summaryLine } from "./management/updates/releaseNotes.js";
import { speedProbe } from "./management/mirrors.js";
import { exportFailureReport } from "./management/failures/exportReport.js";
import { exportMarkdownReport, markdownPages, markdownSites, renderMarkdownSitesText } from "./management/failures/markdownReport.js";
import { prepareProSchoolLogin, proSchoolLoginNotice } from "./capabilities/download/content/markdown/pro.js";
import { renderFailuresText, summarizeFailures } from "./management/failures/index.js";
import { createNodeHost } from "./management/school/host.js";
import { InstallError, installSchool, schoolStatus, renderStatusText, uninstallSchool, updateSchool, } from "./management/school/installer.js";
import { markdownProEntry, resolveDefaultSchoolProfileDir, takeDownloadLock } from "./infrastructure/school/index.js";
import { autoUpdateSchool, withAutoUpdate } from "./management/school/autoUpdate.js";
import { withCliSchoolProgress } from "./management/school/cliProgress.js";
import { openSettingsWindow, settingsWindowEnv as windowEnv } from "./management/school/settingsWindow.js";
import { activatePro, activationStatus } from "./management/pro/activate.js";
import { checkPro, installPro, proStatus } from "./management/pro/install.js";
import { schoolLogin } from "./management/school/login.js";
import { moveLegacyDataDir } from "./management/school/legacy.js";
import { paperSearchCommand } from "./config/selfCommand.js";
import { TESTABLE_KEYS, probeKeyFor, testApiKey } from "./config/apiKeyTest.js";
import { hasScreen } from "./management/school/runtime.js";
import { isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";
import { resolveRunLogRoot, setPaperSearchVersion } from "./infrastructure/runlog/RunLedger.js";
import { applySourceCheckoutDefaults, isSourceCheckout, SOURCE_CHECKOUT_OFF } from "./config/sourceCheckout.js";
import { listRuns, renderRunListText, renderRunText, showRun } from "./management/runs/index.js";
import { NPM_UNINSTALL, renderUninstallPlan, runUninstall, uninstallPlan } from "./management/uninstall/index.js";
import { runLiveSmoke } from "./management/smoke/index.js";
import { dropDeadLocalProxies, droppedProxyNotice } from "./infrastructure/http/localProxy.js";
dotenv.config();
// Keys from before 0.6.1 (PAPER_SEARCH_CARSI_*) count as the new ones.
applyLegacyEnvironment();
// A broken config file is reported by main() like any other error, not as a stack trace.
let configLoadError;
try {
    migrateLegacyConfigFile();
    loadUserConfigIntoEnv();
}
catch (error) {
    configLoadError = error;
}
class CliError extends Error {
    code;
    exitCode;
    constructor(message, code = "CLI_ERROR", exitCode = 1) {
        super(message);
        this.code = code;
        this.exitCode = exitCode;
        this.name = "CliError";
    }
}
const GLOBAL_FLAGS = new Set([
    "pretty",
    "format",
    "includeText",
    "include-text",
    "help",
    "h",
    "version",
    "v",
]);
function packageJson() {
    return JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
}
function packageVersion() {
    return packageJson().version || "0.0.0";
}
const NOTES_USAGE = "Usage: paper-search update notes [<version> [--full]] [--since <version>] [--lang zh|zh-Hant|en]";
/**
 * paper-search update notes (user, 2026-12-01): what each version changed, one sentence each (releaseNotes.ts), as the
 * settings window lists them: the versions after the installed one up to the newest, or the installed one's when it is
 * the newest; --since, those after a version; a version, its own; with --full, its whole Release (GitHub's). The
 * sentences come with the newest version's package.json (npm's, npmmirror's, or the private repository's); without an
 * answer, the installed package's own.
 */
async function updateNotes(version, flags, source) {
    const language = (flags.lang === undefined ? "zh" : String(flags.lang));
    // "--full 0.8.2" reads the version as the flag's value.
    const asked = typeof flags.full === "string" ? flags.full : version;
    const since = flags.since === undefined ? undefined : String(flags.since);
    if (!["zh", "zh-Hant", "en"].includes(language) || (asked !== undefined && !releaseOf(asked))
        || (since !== undefined && !releaseOf(since)) || (flags.full && since !== undefined)) {
        throw new CliError(NOTES_USAGE);
    }
    const text = flags.format === "text";
    const current = packageVersion();
    if (flags.full) {
        const notes = await fetchReleaseNotes(asked ?? current);
        if (!notes.ok) {
            if (text)
                throw new CliError(notes.message, "RELEASE_NOTES_UNAVAILABLE");
            return { ...notes, exitCode: 1 };
        }
        return text ? (language === "en" ? notes.en || notes.zh : notes.zh || notes.en) : notes;
    }
    const local = summariesOf(packageJson());
    const found = await latestRelease({ current, source, summaries: local, timeoutMs: 10_000 });
    const latest = found.ok && releaseOf(found.latest) ? found.latest : null;
    const all = mergeSummaries(found.ok ? found.summaries : [], local);
    const newer = latest !== null && releaseOf(latest) !== releaseOf(current) && summariesAfter(all, current, latest).length > 0;
    const changes = asked !== undefined ? all.filter((s) => s.version === releaseOf(asked))
        : since !== undefined ? summariesAfter(all, since, latest ?? "")
            : newer ? summariesAfter(all, current, latest ?? "") : all.filter((s) => s.version === releaseOf(current));
    if (!changes.length && since !== undefined) {
        // A range with no release in it (a test build, a version not released, or none newer): said, not an error.
        const message = language === "en" ? `No release notes after ${releaseOf(since)}.`
            : language === "zh-Hant" ? `${releaseOf(since)} 之後沒有版本說明。` : `${releaseOf(since)} 之后没有版本说明。`;
        if (text)
            return message;
        return { ok: true, current, latest, ...(found.ok ? {} : { checked: false }), changes, message, releaseNotesUrl: RELEASES };
    }
    if (!changes.length) {
        const url = asked !== undefined ? releaseUrl(asked) : RELEASES;
        const message = asked !== undefined ? `没有 ${releaseOf(asked)} 的一句话说明（只保留最近 10 版），完整说明见 ${url}`
            : `没有可列出的一句话说明，完整说明见 ${url}`;
        if (text)
            throw new CliError(message, "RELEASE_SUMMARY_MISSING");
        return { ok: false, code: "release_summary_missing", message, url, current, latest, exitCode: 1 };
    }
    if (text) {
        return [...changes.map((s) => summaryLine(s, language)), (language === "en" ? "Full notes: " : "完整说明：") + RELEASES].join("\n");
    }
    return { ok: true, current, latest, ...(found.ok ? {} : { checked: false, message: found.message }), changes,
        releaseNotesUrl: RELEASES };
}
/** This package's own Skill, whatever the working directory. */
/** Where this PaperSearch is installed (the package's root). */
const PACKAGE_ROOT = fileURLToPath(new URL("..", import.meta.url));
/** `skills status/update` with WorkBuddy's copy alone: WorkBuddy updates it, nothing is added elsewhere. */
const WORKBUDDY_SKILL_NOTE = "paper-search 的 Skill 是从 WorkBuddy 的技能市场装的，由 WorkBuddy 更新（可在 WorkBuddy 里打开“技能自动更新”），这里没有改动。要给其他 AI 工具也装上，运行 paper-search skills update --targets claude（换成你用的工具：codex、cursor 等）。";
const PACKAGE_SKILL_ROOT = fileURLToPath(new URL("../skills/paper-search", import.meta.url));
/** The usage; without PaperSearch Pro's features (config/edition.ts), no Markdown and no \`pro\`. */
function usage(pro = proFeatures()) {
    return `paper-search - PaperSearch, an agent-friendly academic paper search command

Usage:
  paper-search search <query> [--platform crossref] [--max-results 10] [--year 2024]
  paper-search search <query> [--from YYYY-MM-DD] [--to YYYY-MM-DD]
  paper-search search <query> [--sources crossref,openalex,pmc] [--max-results 10]
  paper-search search <query> [--sources no-key] [--max-results 10]
  paper-search journal-metrics <journal...> [--include-raw]
  paper-search cnki search [<query>] [--field SU|TI|KY|AU|DOI|…] [--where "[AND|OR|NOT ]FIELD=value[|value…]"]…
                           [--from YEAR] [--to YEAR] [--degree doctoral|master] [--type journal|thesis|conference|newspaper] [--pages 1-5]
  paper-search cnki download <cnki:id> --title <title> [--doi <DOI>] [--journal <name>] [--published <date>] [--folder-name <name>]
  paper-search cnki download --items <results.json> [--folder-name <name>]
  paper-search zotero [open|allow] [--format text]
  paper-search run <tool-name> --json-args '{"query":"machine learning","maxResults":5}'
  paper-search update check [--format text]
  paper-search update install
  paper-search update notes [<version> [--full]] [--since <version>] [--lang zh|zh-Hant|en] [--format text]
  paper-search status [--validate]
  paper-search doctor [--validate]
  paper-search runs [--limit 10] [--format text]
  paper-search runs show <run id|latest> [--format text]
  paper-search failures [--run <id>|latest] [--since 2026-11-01] [--runs 5] [--doi <DOI>] [--export <file.zip>] [--all]
${pro ? `  paper-search failures --markdown [--run <id>|latest] [--export [<file.zip>]]
` : ""}  paper-search school <install|status> [--browser chrome|ego] [--yes] [--force] [--skip-school]
  paper-search school update [--force]
  paper-search school login --doi <DOI> [--max-wait <seconds>]
  paper-search school uninstall [--yes] [--remove-data]
  paper-search uninstall [--dry-run] [--yes]
  paper-search smoke --mock|--live
  paper-search skills <status|update|diff> [--targets agents,codex]
  paper-search tools
  paper-search diagnostics
  paper-search config <init|set|get|unset|list|doctor|path|import-env|keys|test>
  paper-search settings [about|download|wait|keys|zotero|${pro ? "markdown|" : ""}<API_KEY_NAME>]
${pro ? `  paper-search pro <status|check|install> [--from <folder|address|github:owner/repo>] [--progress]
` : ""}  paper-search setup [--all] [--install-skills agents,codex] [--skip-skills] [--skip-school|--install-school]
  paper-search download <paper-id> --platform pmc [--save-path ./downloads]${pro ? " [--content pdf|markdown|pdf,markdown] [--markdown]" : ""}

Global flags:
  --pretty         Pretty-print JSON output
  --format text    Print only the human-readable tool text
  --include-text   Include raw tool response text in JSON output
  --version, -v    Print the CLI version

Examples:
  paper-search search "large language model evaluation" --platform crossref --max-results 5 --pretty
  paper-search search "machine learning" --sources crossref,openalex --max-results 2 --pretty
  paper-search search "machine learning" --sources no-key --max-results 5 --pretty
  paper-search journal-metrics "Nature" "BMJ" --pretty
  paper-search setup
  paper-search config set SEMANTIC_SCHOLAR_API_KEY sk_xxx
  paper-search run search_pubmed --arg query="osteoarthritis occupational exposure" --arg maxResults=3
  paper-search doctor --pretty
  paper-search doctor --format text
  paper-search failures --format text
  paper-search runs show latest --format text
  paper-search skills status --pretty
  paper-search skills diff --format text
`;
}
function parseCli(argv) {
    if (argv[0] === "--help" || argv[0] === "-h") {
        return { command: "help", positionals: [], flags: { help: true } };
    }
    if (argv[0] === "--version" || argv[0] === "-v") {
        return { command: "version", positionals: [], flags: { version: true } };
    }
    const [command = "help", ...rest] = argv;
    const flags = {};
    const positionals = [];
    for (let i = 0; i < rest.length; i += 1) {
        const token = rest[i];
        if (token === "--") {
            positionals.push(...rest.slice(i + 1));
            break;
        }
        if (token.startsWith("--")) {
            const withoutPrefix = token.slice(2);
            const eqIndex = withoutPrefix.indexOf("=");
            const rawKey = eqIndex >= 0 ? withoutPrefix.slice(0, eqIndex) : withoutPrefix;
            const key = toCamelKey(rawKey);
            let value = true;
            if (eqIndex >= 0) {
                value = withoutPrefix.slice(eqIndex + 1);
            }
            else if (rest[i + 1] && !rest[i + 1].startsWith("-")) {
                value = rest[i + 1];
                i += 1;
            }
            if (key === "arg" || key === "where") {
                // Repeated, in order (`cnki search`'s --where: each a condition).
                const existing = flags[key];
                flags[key] = Array.isArray(existing)
                    ? [...existing, String(value)]
                    : [String(value)];
            }
            else {
                flags[key] = value;
            }
            continue;
        }
        if (token.startsWith("-") && token.length > 1) {
            if (token === "-h") {
                flags.help = true;
                continue;
            }
            if (token === "-v") {
                flags.version = true;
                continue;
            }
            throw new CliError(`Unsupported short flag: ${token}`, "UNSUPPORTED_FLAG");
        }
        positionals.push(token);
    }
    return { command, positionals, flags };
}
function toCamelKey(key) {
    return key.replace(/-([a-z])/g, (_, letter) => letter.toUpperCase());
}
function coerceValue(value) {
    if (typeof value === "boolean")
        return value;
    if (value === "true")
        return true;
    if (value === "false")
        return false;
    if (value === "null")
        return null;
    if (/^-?\d+(\.\d+)?$/.test(value))
        return Number(value);
    if ((value.startsWith("{") && value.endsWith("}")) ||
        (value.startsWith("[") && value.endsWith("]"))) {
        return JSON.parse(value);
    }
    return value;
}
function parseJsonArgs(value) {
    if (!value)
        return {};
    if (typeof value !== "string") {
        throw new CliError("--json-args expects a JSON string or @file path", "INVALID_JSON_ARGS");
    }
    // Windows PowerShell 5.1 writes UTF-8 files with a BOM.
    const raw = (value.startsWith("@")
        ? readFileSync(value.slice(1), "utf8")
        : value).replace(/^\uFEFF/, "");
    let parsed;
    try {
        parsed = JSON.parse(raw);
    }
    catch (error) {
        // Windows PowerShell drops the double quotes inside an argument it passes on (DeepSeek, 2026-11-11).
        throw new CliError(`--json-args is not valid JSON (${error?.message || String(error)}). In Windows PowerShell the double quotes inside the argument are dropped before paper-search sees them: write the JSON to a UTF-8 file and pass --json-args '@<file>'.`, "INVALID_JSON_ARGS");
    }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        throw new CliError("--json-args must decode to a JSON object", "INVALID_JSON_ARGS");
    }
    return parsed;
}
function parseArgFlags(value) {
    if (!value)
        return {};
    const entries = Array.isArray(value) ? value : [String(value)];
    const args = {};
    for (const entry of entries) {
        const eqIndex = entry.indexOf("=");
        if (eqIndex <= 0) {
            throw new CliError(`--arg must use key=value form: ${entry}`, "INVALID_ARG");
        }
        const key = toCamelKey(entry.slice(0, eqIndex));
        const rawValue = entry.slice(eqIndex + 1);
        const stringKeys = new Set([
            "paperId",
            "doi",
            "dois",
            "doiOrUrl",
            "source",
            "title",
            "savePath",
        ]);
        args[key] = stringKeys.has(key) ? rawValue : coerceValue(rawValue);
    }
    return args;
}
function flagsToArgs(flags) {
    const args = {};
    for (const [key, value] of Object.entries(flags)) {
        if (GLOBAL_FLAGS.has(key) || key === "arg" || key === "jsonArgs")
            continue;
        args[key] = coerceValue(value === true ? "true" : String(value));
    }
    return args;
}
function formatOutput(payload, flags) {
    return JSON.stringify(payload, null, flags.pretty ? 2 : 0);
}
function prepareOutput(result) {
    if (!result || typeof result !== "object" || Array.isArray(result)) {
        return { payload: result };
    }
    const exitCode = result.exitCode;
    if (typeof exitCode !== "number") {
        return { payload: result };
    }
    const { exitCode: _exitCode, ...payload } = result;
    return { payload, exitCode };
}
function extractText(response) {
    const content = response?.content;
    if (!Array.isArray(content))
        return "";
    return content
        .filter((item) => item?.type === "text")
        .map((item) => String(item.text || ""))
        .join("\n");
}
function extractFirstJsonValue(text) {
    const start = text.search(/[\[{]/);
    if (start < 0)
        return undefined;
    const open = text[start];
    const close = open === "[" ? "]" : "}";
    let depth = 0;
    let inString = false;
    let escaped = false;
    for (let i = start; i < text.length; i += 1) {
        const char = text[i];
        if (inString) {
            if (escaped) {
                escaped = false;
            }
            else if (char === "\\") {
                escaped = true;
            }
            else if (char === '"') {
                inString = false;
            }
            continue;
        }
        if (char === '"') {
            inString = true;
            continue;
        }
        if (char === open)
            depth += 1;
        if (char === close)
            depth -= 1;
        if (depth === 0) {
            return JSON.parse(text.slice(start, i + 1));
        }
    }
    return undefined;
}
function firstLine(text) {
    return (text
        .split("\n")
        .find((line) => line.trim())
        ?.trim() || "");
}
async function callTool(tool, args, flags) {
    const searchers = initializeSearchers();
    const schoolBackend = schoolBackendForToolCall(tool, args);
    const response = await handleToolCall(tool, args, searchers, {
        schoolBackend,
    });
    const text = extractText(response);
    if (flags.format === "text") {
        return text;
    }
    const payload = {
        ok: !response?.isError,
        tool,
        message: firstLine(text),
        data: extractFirstJsonValue(text),
    };
    const diagnostic = diagnoseToolResult({
        tool,
        args,
        platform: typeof args.platform === "string" ? args.platform : undefined,
        sources: typeof args.sources === "string" ? args.sources : undefined,
        data: payload.data,
        message: String(payload.message || ""),
    });
    if (diagnostic) {
        payload.diagnostic = diagnostic;
    }
    if (flags.includeText) {
        payload.text = text;
    }
    return payload;
}
function schoolBackendForToolCall(tool, args) {
    const isDownloadTool = tool === "download_paper" ||
        tool === "download_with_fallback" ||
        tool === "download_batch" ||
        // CNKI: its search and download run in the desktop extension's download browser.
        tool === "search_cnki" ||
        tool === "download_cnki";
    if (!isDownloadTool ||
        args.useEntitledAccess === false ||
        !isConfigTrue("PAPER_SEARCH_SCHOOL_ENABLED")) {
        return undefined;
    }
    // After an upgrade, the extension is updated before the backend first starts.
    return withCliSchoolProgress(withAutoUpdate(createSchoolBackend(), updateSchoolFirst));
}
/**
 * After a PaperSearch upgrade: the extension brought up to it (autoUpdateSchool), under the
 * download lock, before a download or ``next`` (what is said it goes on to).
 */
function updateSchoolFirst(next) {
    return autoUpdateSchool(createNodeHost(() => Promise.resolve("")), schoolContext(), () => {
        const lockPath = takeDownloadLock(resolveDefaultSchoolProfileDir());
        return () => unlinkSync(lockPath);
    }, next);
}
function getToolNames() {
    return toolList().map((tool) => tool.name);
}
function assertToolName(tool) {
    if (!getToolNames().includes(tool)) {
        throw new CliError(`Unknown tool: ${tool}. Run "paper-search tools" to list tools.`, "UNKNOWN_TOOL");
    }
}
/**
 * The flag a command gives a tool's parameter under another name, and how it is written (`cnki`): its parser and
 * its `--help` both go by this (user 2026-12-09: the help listed --year-from, --year-to and --conditions, which
 * `cnki search` ignored without a word).
 */
const COMMAND_FLAGS = {
    search_cnki: {
        conditions: { flag: "where", kind: 'repeated, each "[AND|OR|NOT ]FIELD=value[|value…]"' },
        yearFrom: { flag: "from" },
        yearTo: { flag: "to" },
    },
    download_cnki: { items: { flag: "items", kind: "a file of search_cnki's results" } },
};
/** Flags of a command that are no parameter of its tool: one CNKI article's own fields. */
const COMMAND_EXTRA_FLAGS = { download_cnki: ["title", "doi", "journal", "published"] };
const kebab = (key) => key.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
/** The flags (as parsed: camelCase) a command calling ``tool`` takes, besides the global ones. */
function commandFlags(tool) {
    const schema = (toolList().find((item) => item.name === tool)?.inputSchema || {});
    return [...Object.keys(schema.properties || {}).map((key) => COMMAND_FLAGS[tool]?.[key]?.flag ?? key), ...(COMMAND_EXTRA_FLAGS[tool] ?? [])];
}
/** A flag the command does not take is an error that names it, not silently ignored. */
function rejectUnknownFlags(flags, allowed, command) {
    const unknown = Object.keys(flags).filter((key) => !GLOBAL_FLAGS.has(key) && !allowed.includes(key));
    if (unknown.length === 0)
        return;
    throw new CliError(`Unknown flag${unknown.length > 1 ? "s" : ""} for ${command}: ${unknown.map((key) => `--${kebab(key)}`).join(", ")}. ` +
        `It takes ${allowed.map((key) => `--${kebab(key)}`).join(", ")} (paper-search ${command} --help).`, "UNKNOWN_FLAG");
}
/** The tool each command calls, for its parameters in its `--help`. */
function commandTool(command, positionals) {
    if (command === "run")
        return positionals[0];
    if (command === "search")
        return "search_papers";
    if (command === "download")
        return "download_paper";
    if (command === "journal-metrics" || command === "metrics")
        return "query_journal_metrics";
    if (command === "cnki")
        return positionals[0] === "download" ? "download_cnki" : positionals[0] === "search" ? "search_cnki" : undefined;
    return undefined;
}
/**
 * `paper-search <command> --help` and `paper-search help <command>`: that command's usage lines and examples, and the
 * parameters of the tool it calls (user 2026-12-07: an AI asking how to call one command got the whole usage and had
 * to read `tools` for the parameters). Undefined for a command it does not know: the whole usage then.
 */
function commandHelp(command, positionals) {
    const name = command === "metrics" ? "journal-metrics" : command;
    const lines = usage().split("\n");
    const pick = (from, to) => {
        const picked = [];
        for (let i = from; i < to; i += 1) {
            if (!lines[i].startsWith(`  paper-search ${name} `) && lines[i] !== `  paper-search ${name}`)
                continue;
            picked.push(lines[i]);
            for (let j = i + 1; j < to && /^ {3,}\S/.test(lines[j]) && !lines[j].trimStart().startsWith("paper-search "); j += 1) {
                picked.push(lines[j]);
            }
        }
        return picked;
    };
    const usageStart = lines.indexOf("Usage:");
    const flagsStart = lines.indexOf("Global flags:");
    const examplesStart = lines.indexOf("Examples:");
    const forms = pick(usageStart + 1, flagsStart);
    const examples = examplesStart >= 0 ? pick(examplesStart + 1, lines.length) : [];
    const toolName = commandTool(command, positionals);
    const tool = toolName ? toolList().find((item) => item.name === toolName) : undefined;
    if (forms.length === 0 && !tool)
        return undefined;
    const out = [`paper-search ${name}`, ""];
    if (forms.length)
        out.push("Usage:", ...forms, "");
    if (tool) {
        const schema = (tool.inputSchema || {});
        const required = new Set(schema.required || []);
        out.push(command === "run"
            ? `Parameters of ${tool.name} (--arg name=value, or --json-args '{...}'):`
            : `Parameters (tool ${tool.name}; give them as flags):`);
        for (const [key, spec] of Object.entries(schema.properties || {})) {
            const own = command === "run" ? undefined : COMMAND_FLAGS[tool.name]?.[key];
            const flag = command === "run" ? key : `--${kebab(own?.flag ?? key)}`;
            const kind = own?.kind ?? (Array.isArray(spec.enum) ? spec.enum.join("|") : spec.type || "");
            const facts = [kind, required.has(key) ? "required" : "", spec.default !== undefined ? `default ${JSON.stringify(spec.default)}` : ""]
                .filter(Boolean).join(", ");
            const description = String(spec.description || "").split(/(?<=\.)\s/)[0].slice(0, 200);
            out.push(`  ${flag}${facts ? ` (${facts})` : ""}${description ? `: ${description}` : ""}`);
        }
        out.push("");
    }
    if (examples.length)
        out.push("Examples:", ...examples, "");
    return out.join("\n").trimEnd();
}
async function run(parsed) {
    const { command, positionals, flags } = parsed;
    if (flags.help || command === "help") {
        const topic = command === "help" ? positionals[0] : command;
        return (topic ? commandHelp(topic, command === "help" ? positionals.slice(1) : positionals) : undefined) ?? usage();
    }
    if (flags.version || command === "version") {
        return packageVersion();
    }
    if (command === "update") {
        if (!["check", "install", "notes"].includes(positionals[0]) || positionals.length > (positionals[0] === "notes" ? 2 : 1)) {
            throw new CliError("Usage: paper-search update check | paper-search update install | paper-search update notes [<version> [--full]] [--since <version>]");
        }
        // Where this install updates itself from (package.json's paperSearch.updateFrom): the private install from its
        // repository on GitHub, any other from npm (selfUpdate.ts; the settings window's 更新, user 2026-11-21).
        const source = updateSourceOf(packageJson());
        if (positionals[0] === "notes")
            return updateNotes(positionals[1], flags, source);
        if (positionals[0] === "install" || source.kind === "github") {
            const checked = await checkSelf({ current: packageVersion(), source, summaries: summariesOf(packageJson()) });
            if (positionals[0] === "check" || !checked.ok || !checked.update) {
                return { ...checked, ...(checked.ok ? {} : { exitCode: 1 }), ...(positionals[0] === "install" && checked.ok ? { installed: false } : {}) };
            }
            // Over this copy, wherever it is installed: not a second one where another node's npm would put it.
            // From npm's registry or npmmirror, the faster first (mirrors.ts).
            const done = await installSelf(checked, { source, prefix: globalPrefixOf(fileURLToPath(new URL("..", import.meta.url))),
                probe: speedProbe() });
            return { ...done, ...(done.ok ? { installed: true } : { exitCode: 1 }) };
        }
        const result = await checkForUpdate({ current: packageVersion(), packageRoot: fileURLToPath(new URL("..", import.meta.url)),
            summaries: summariesOf(packageJson()) });
        if (flags.format === "text") {
            if (!result.ok)
                throw new CliError("Unable to check the npm version. Please try again later.", "UPDATE_CHECK_UNAVAILABLE");
            return result.updateAvailable ? renderUpdateNotice(result).trimEnd()
                : `Installed: ${result.currentVersion}; latest stable on npm: ${result.latestVersion}. ${result.status === "newer_than_registry" ? "Your installed version is newer." : "You are up to date."}`;
        }
        return { ...result, ...(result.ok ? {} : { exitCode: 1 }) };
    }
    if (command === "tools") {
        return {
            ok: true,
            tools: toolList().map((tool) => ({
                name: tool.name,
                description: tool.description,
                inputSchema: tool.inputSchema,
            })),
        };
    }
    if (command === "diagnostics" || command === "requirements") {
        return {
            ok: true,
            requirements: getRequirementStatus(),
        };
    }
    if (command === "smoke") {
        return handleSmokeCommand(flags);
    }
    if (command === "skills") {
        return handleSkillsCommand(positionals, flags);
    }
    if (command === "config") {
        return handleConfigCommand(positionals, flags);
    }
    if (command === "setup") {
        return handleSetupCommand(positionals, flags);
    }
    if (command === "doctor") {
        return handleDoctorCommand(flags);
    }
    if (command === "runs") {
        const root = resolveRunLogRoot();
        if (!root)
            throw new CliError("Run records are turned off (PAPER_SEARCH_RUNLOG=0).", "RUNLOG_OFF");
        const sub = positionals[0] || "list";
        if (sub === "list") {
            const runs = listRuns(root, typeof flags.limit === "string" ? Number(flags.limit) || 10 : 10);
            return flags.format === "text" ? renderRunListText(runs) : { ok: true, runs };
        }
        if (sub === "show") {
            const record = showRun(root, positionals[1] || "latest");
            if (!record)
                throw new CliError(`No run record ${positionals[1] || "yet"}; "paper-search runs" lists them.`, "RUN_NOT_FOUND");
            return flags.format === "text" ? renderRunText(record) : { ok: true, run: record };
        }
        throw new CliError("Usage: paper-search runs [--limit 10] | paper-search runs show <run id|latest> [--format text]", "UNKNOWN_RUNS_COMMAND");
    }
    if (command === "failures") {
        return handleFailuresCommand(flags);
    }
    // "carsi": the command's name before 0.6.1, still taken from older Skills and scripts.
    // PaperSearch Pro's school sign-in for the backend these commands may start (markdown/pro.ts).
    if (["school", "carsi", "settings", "download"].includes(command)
        || (command === "cnki" && positionals[0] === "download")
        || (command === "run" && /^download/.test(String(positionals[0] ?? "")))) {
        await prepareProSchoolLogin().catch((error) => process.stderr.write(`[学校订阅] PaperSearch Pro 的自动登录没有准备好：${error instanceof Error ? error.message : String(error)}\n`));
        // Saved schools whose sign-in is not filled in this time, said once: a batch says it in its own first lines.
        const signInOff = proSchoolLoginNotice();
        if (signInOff && !(command === "run" && positionals[0] === "download_batch"))
            process.stderr.write(`[学校订阅] ${signInOff}\n`);
    }
    if (command === "cnki") {
        return handleCnkiCommand(positionals, flags);
    }
    if (command === "school" || command === "carsi") {
        return handleSchoolCommand(positionals, flags);
    }
    if (command === "uninstall") {
        return handleUninstallCommand(flags);
    }
    if (command === "zotero") {
        return handleZoteroCommand(positionals, flags);
    }
    if (command === "pro" && proFeatures()) {
        return handleProCommand(positionals, flags);
    }
    if (command === "settings") {
        // Keys are typed into the window, which saves them; none pass through this command.
        // The window is the backend's: after an upgrade it is updated first, as before a download.
        const opened = await openSettingsWindow({
            executable: () => getConfigValue("PAPER_SEARCH_SCHOOL_EXECUTABLE"),
            target: positionals[0],
            env: settingsWindowEnv(),
            update: () => updateSchoolFirst("打开设置窗口"),
        });
        // The settings the shell's environment decides: a change made in the window does not take effect (settings audit).
        const overridden = environmentOverrides().map((entry) => entry.key);
        const said = environmentOverridesSaid(overridden);
        if (flags.format === "text" && opened.ok)
            return said ? `设置窗口已打开。\n${said}` : "设置窗口已打开。";
        return said && typeof opened === "object" && opened ? { ...opened, environmentOverrides: overridden, message: said } : opened;
    }
    if (command === "status") {
        return callTool("get_platform_status", { validate: flags.validate === true }, flags);
    }
    if (command === "search") {
        const query = typeof flags.query === "string"
            ? flags.query
            : positionals.join(" ").trim();
        // A journal's or an author's papers need no words (2026-12-12); with neither, words are needed.
        const scoped = [flags.journal, flags.author].some((value) => typeof value === "string" && value.trim());
        if (!query && !scoped) {
            throw new CliError("Missing search query (or --journal / --author to list their papers)", "MISSING_QUERY");
        }
        const args = {
            ...flagsToArgs(flags),
            query,
        };
        return callTool("search_papers", args, flags);
    }
    if (command === "download") {
        const paperId = typeof flags.paperId === "string" ? flags.paperId : positionals[0];
        if (!paperId)
            throw new CliError("Missing paper id", "MISSING_PAPER_ID");
        if (!flags.platform)
            throw new CliError("Missing --platform", "MISSING_PLATFORM");
        return callTool("download_paper", {
            ...flagsToArgs(flags),
            paperId,
        }, flags);
    }
    if (command === "journal-metrics" || command === "metrics") {
        const journals = typeof flags.journals === "string"
            ? flags.journals
            : positionals.join("\n").trim();
        const file = typeof flags.file === "string" ? flags.file : undefined;
        if (!journals && !file) {
            throw new CliError("Missing journal name or --file", "MISSING_JOURNAL");
        }
        return callTool("query_journal_metrics", {
            ...flagsToArgs(flags),
            journals,
            file,
        }, flags);
    }
    if (command === "run") {
        const tool = positionals[0];
        if (!tool)
            throw new CliError("Missing tool name", "MISSING_TOOL");
        assertToolName(tool);
        const args = {
            ...parseJsonArgs(flags.jsonArgs),
            ...parseArgFlags(flags.arg),
            ...flagsToArgs(flags),
        };
        return callTool(tool, args, flags);
    }
    throw new CliError(`Unknown command: ${command}`, "UNKNOWN_COMMAND");
}
/**
 * One `--where` of `cnki search`: "[AND|OR|NOT ]FIELD=value[|value…]", e.g. "NOT TI=综述", "LY=中华骨科杂志|中国骨伤".
 */
function cnkiCondition(text) {
    const match = /^\s*(?:(AND|OR|NOT)\s+)?([A-Za-z]{2,3})\s*=\s*(.+)$/i.exec(text);
    if (!match)
        throw new CliError(`--where ${JSON.stringify(text)}: "[AND|OR|NOT ]FIELD=value[|value…]"`, "INVALID_WHERE");
    const values = match[3].split("|").map((value) => value.trim()).filter(Boolean);
    return { field: match[2].toUpperCase(), values, ...(match[1] ? { op: match[1].toUpperCase() } : {}) };
}
/**
 * `paper-search cnki`: CNKI's search (search_cnki) and the download of what it found (download_cnki), both in the
 * desktop extension's download browser. ``download`` takes one article (its id, title and what else the search
 * gave) or ``--items``: a file holding search_cnki's results (its JSON, or the list alone).
 */
async function handleCnkiCommand(positionals, flags) {
    const subcommand = positionals[0];
    const text = (value) => (typeof value === "string" && value.trim() ? value.trim() : undefined);
    const tool = subcommand === "search" ? "search_cnki" : subcommand === "download" ? "download_cnki" : undefined;
    if (tool)
        rejectUnknownFlags(flags, commandFlags(tool), `cnki ${subcommand}`);
    if (subcommand === "search") {
        const query = text(flags.query) ?? positionals.slice(1).join(" ").trim();
        const where = (Array.isArray(flags.where) ? flags.where : typeof flags.where === "string" ? [flags.where] : [])
            .map(cnkiCondition);
        if (!query && !where.length)
            throw new CliError("Missing search query (or --where)", "MISSING_QUERY");
        return callTool("search_cnki", {
            ...(query ? { query } : {}),
            ...(text(flags.field) ? { field: text(flags.field).toUpperCase() } : {}),
            ...(text(flags.type) ? { type: text(flags.type).toLowerCase() } : {}),
            ...(text(flags.pages) ? { pages: Number(flags.pages) } : {}),
            ...(where.length ? { conditions: where } : {}),
            ...(text(flags.from) ? { yearFrom: Number(flags.from) } : {}),
            ...(text(flags.to) ? { yearTo: Number(flags.to) } : {}),
            ...(text(flags.degree) ? { degree: text(flags.degree).toLowerCase() } : {}),
        }, flags);
    }
    if (subcommand === "download") {
        let items;
        const file = text(flags.items);
        if (file) {
            const read = JSON.parse(readFileSync(file, "utf8"));
            const listed = Array.isArray(read) ? read
                : read?.results ?? read?.data?.results;
            if (!Array.isArray(listed))
                throw new CliError("--items: a file with search_cnki's results", "INVALID_ITEMS");
            items = listed;
        }
        else {
            const id = positionals[1];
            if (!id)
                throw new CliError("Missing the article's cnki: id, or --items", "MISSING_PAPER_ID");
            const title = text(flags.title);
            if (!title)
                throw new CliError("Missing --title: a CNKI article is found by its title", "MISSING_TITLE");
            items = [{ id, title, ...(text(flags.doi) ? { doi: text(flags.doi) } : {}),
                    ...(text(flags.journal) ? { journal: text(flags.journal) } : {}),
                    ...(text(flags.published) ? { published: text(flags.published) } : {}) }];
        }
        return callTool("download_cnki", {
            items,
            ...(text(flags.savePath) ? { savePath: text(flags.savePath) } : {}),
            ...(text(flags.folderName) ? { folderName: text(flags.folderName) } : {}),
            ...(text(flags.school) ? { school: text(flags.school) } : {}),
        }, flags);
    }
    throw new CliError("Usage: paper-search cnki search <query> | paper-search cnki download <cnki:id> --title <title>", "UNKNOWN_COMMAND");
}
/**
 * `paper-search zotero`: what can be done with the Zotero on this computer now; `open` starts it
 * when it is not running; `allow` asks Zotero to let PaperSearch write (its own dialog, the user's
 * "Always Allow"). The settings window's Zotero page asks these too.
 */
async function handleZoteroCommand(positionals, flags) {
    const subcommand = positionals[0] || "status";
    const client = zoteroClient();
    const said = (state) => (flags.format === "text" ? zoteroStateText(state) : { ok: true, ...state });
    if (subcommand === "status")
        return said(await zoteroState(client));
    if (subcommand === "open" || subcommand === "allow") {
        try {
            const { running, opened } = await openZotero(client);
            if (!running)
                throw new ZoteroError("zotero_not_running", "Zotero is not running and could not be started");
            if (subcommand === "allow") {
                await zoteroReady(client);
                await client.allowLasting();
            }
            return said({ ...(await zoteroState(client)), ...(opened ? { opened } : {}) });
        }
        catch (error) {
            const problem = zoteroProblem(error);
            if (flags.format === "text")
                throw new CliError(problem.next, problem.code);
            return { ...problem, exitCode: 1 };
        }
    }
    throw new CliError("Usage: paper-search zotero [open|allow]", "UNKNOWN_ZOTERO_COMMAND");
}
async function handleConfigCommand(positionals, flags) {
    const subcommand = positionals[0] || "list";
    if (subcommand === "test") {
        return testConfiguredKeys(positionals[1], flags);
    }
    if (subcommand === "path") {
        return { ok: true, path: getConfigPath() };
    }
    if (subcommand === "keys") {
        return { ok: true, keys: CONFIG_KEYS };
    }
    if (subcommand === "init") {
        const result = initUserConfig(flags.force === true);
        return { ok: true, ...result };
    }
    if (subcommand === "list") {
        return {
            ok: true,
            path: getConfigPath(),
            entries: listConfigEntries(flags.all === true),
        };
    }
    if (subcommand === "doctor") {
        const entries = listConfigEntries(true);
        return {
            ok: true,
            path: getConfigPath(),
            message: "Use `paper-search doctor --pretty` for capability and health checks.",
            configured: entries.filter((entry) => entry.configured).length,
            missing: entries
                .filter((entry) => !entry.configured)
                .map((entry) => entry.key),
            entries,
        };
    }
    if (subcommand === "get") {
        if (!positionals[1])
            throw new CliError("Missing config key", "MISSING_CONFIG_KEY");
        const key = canonicalConfigKey(positionals[1]);
        assertConfigKey(key);
        const entry = listConfigEntries(true).find((item) => item.key === key);
        const value = process.env[key] || readUserConfig()[key] || "";
        const overridden = entry?.savedButOverridden !== undefined;
        return {
            ok: true,
            key,
            configured: Boolean(value),
            value: flags.raw === true ? value : maskValue(key, value),
            source: entry?.source || "missing",
            // The saved value the environment's wins over, and that a change in the settings window does not take effect.
            ...(overridden ? { savedButOverridden: flags.raw === true ? readUserConfig()[key] : entry.savedButOverridden,
                message: environmentOverridesSaid([key]) } : {}),
        };
    }
    if (subcommand === "set") {
        const parsed = parseConfigAssignment(positionals.slice(1), flags);
        setUserConfigValue(parsed.key, parsed.value);
        process.env[parsed.key] = parsed.value;
        return {
            ok: true,
            path: getConfigPath(),
            key: parsed.key,
            value: maskValue(parsed.key, parsed.value),
        };
    }
    if (subcommand === "unset" ||
        subcommand === "delete" ||
        subcommand === "remove") {
        if (!positionals[1])
            throw new CliError("Missing config key", "MISSING_CONFIG_KEY");
        const key = canonicalConfigKey(positionals[1]);
        unsetUserConfigValue(key);
        return { ok: true, path: getConfigPath(), key, removed: true };
    }
    if (subcommand === "import-env") {
        const envPath = positionals[1] || (typeof flags.file === "string" ? flags.file : ".env");
        const result = importEnvFile(envPath);
        return {
            ok: true,
            path: result.path,
            imported: result.imported,
            count: result.imported.length,
        };
    }
    throw new CliError(`Unknown config command: ${subcommand}`, "UNKNOWN_CONFIG_COMMAND");
}
const AUTO_EMAIL_CONFIG_KEYS = new Set([
    "PAPER_SEARCH_UNPAYWALL_EMAIL",
    "UNPAYWALL_EMAIL",
    "CROSSREF_MAILTO",
]);
function setupPromptsFor(flags, positionals) {
    const keysFlag = typeof flags.keys === "string" ? flags.keys : positionals[0];
    if (keysFlag) {
        return keysFlag
            .split(",")
            .map((key) => key.trim())
            .filter(Boolean)
            .map((key) => {
            assertConfigKey(key);
            return { key, label: key, secret: isSecretConfigKey(key) };
        });
    }
    if (flags.all === true) {
        return CONFIG_KEYS.filter((key) => !PROGRAM_KEPT_KEYS.has(key)).map((key) => ({
            key,
            label: key,
            secret: isSecretConfigKey(key),
        }));
    }
    return DEFAULT_SETUP_PROMPTS;
}
function isSecretConfigKey(key) {
    const normalized = key.toLowerCase();
    return (normalized.includes("key") ||
        normalized.includes("token") ||
        normalized.includes("proxy"));
}
async function handleSetupCommand(positionals, flags) {
    const { path } = initUserConfig(false);
    const prompts = setupPromptsFor(flags, positionals);
    const entries = new Map(listConfigEntries(true).map((entry) => [entry.key, entry]));
    const session = new PromptSession();
    const updated = [];
    const kept = [];
    const skipped = [];
    const autoGenerated = [];
    let defaultEmail = "";
    const skillsRoot = typeof flags.skillsRoot === "string" ? flags.skillsRoot : undefined;
    const skipSkills = flags.skipSkills === true;
    const explicitSkillTargets = typeof flags.installSkills === "string"
        ? parseSkillTargets(flags.installSkills, skillsRoot)
        : undefined;
    process.stderr.write(`PaperSearch setup\n`);
    process.stderr.write(`Config file: ${path}\n`);
    process.stderr.write(`Press Enter to keep an existing value or skip an optional value.\n`);
    process.stderr.write(`For Unpaywall/Crossref email fields, Enter auto-generates a random Gmail-format address.\n\n`);
    try {
        for (const prompt of prompts) {
            const entry = entries.get(prompt.key);
            const current = entry?.configured
                ? ` current=${entry.value} source=${entry.source}`
                : " not configured";
            const signupUrl = apiKeySignupUrl(prompt.key);
            const question = `${prompt.label}\n${signupUrl ? `Get it at ${signupUrl}\n` : ""}${prompt.key} (${current})`;
            const answer = prompt.secret
                ? await session.secret(question)
                : await session.line(`${question}: `);
            const value = answer.trim();
            if (!value) {
                if (entry?.configured) {
                    kept.push(prompt.key);
                }
                else if (AUTO_EMAIL_CONFIG_KEYS.has(prompt.key)) {
                    defaultEmail ||= randomCommonEmail();
                    setUserConfigValue(prompt.key, defaultEmail);
                    process.env[prompt.key] = defaultEmail;
                    updated.push(prompt.key);
                    autoGenerated.push(prompt.key);
                }
                else {
                    skipped.push(prompt.key);
                }
                continue;
            }
            setUserConfigValue(prompt.key, value);
            process.env[prompt.key] = value;
            updated.push(prompt.key);
        }
        let selectedSkillTargets = [];
        if (!skipSkills) {
            if (explicitSkillTargets) {
                selectedSkillTargets = explicitSkillTargets;
            }
            else {
                selectedSkillTargets = await promptSkillTargets(session, skillsRoot);
            }
        }
        const skillDestinations = describeSkillTargets(selectedSkillTargets, skillsRoot);
        const skillResult = selectedSkillTargets.length > 0
            ? installSkillTargets(selectedSkillTargets, { skillsRoot })
            : undefined;
        const school = await offerSchoolInstall(session, flags);
        const schoolReadiness = await resolveSchoolReadiness(isConfigTrue("PAPER_SEARCH_SCHOOL_ENABLED"));
        const capabilityProfile = buildCapabilityProfile({ schoolReadiness });
        const move = installedWithWorkBuddyNode(PACKAGE_ROOT) ? workBuddyMove(PACKAGE_ROOT) : undefined;
        if (move)
            process.stderr.write(`\n${WORKBUDDY_NODE_NOTE}\n`);
        const nextSteps = [
            ...(move ? [WORKBUDDY_NODE_NOTE] : []),
            'Run "paper-search doctor --pretty" to review capability and platform health.',
            'Run "paper-search smoke --mock --pretty" for an offline self-check.',
            'Run "paper-search search \\"machine learning\\" --platform crossref --max-results 1 --pretty" for a no-key search check.',
            ...(school.installed || school.skipped
                ? []
                : ['Run "paper-search school install" to download papers through your school\'s subscription.']),
        ];
        return {
            ok: skillResult ? skillResult.ok : true,
            path,
            updated,
            kept,
            skipped,
            autoGenerated,
            capabilityProfile,
            skills: {
                skipped: skipSkills || selectedSkillTargets.length === 0,
                destinations: skillDestinations,
                result: skillResult,
            },
            school,
            nextSteps,
        };
    }
    finally {
        session.close();
    }
}
/**
 * Setup's last question (ADR 0013): install the institutional download
 * extension. Not asked when it is installed already, with --skip-school, or on
 * a computer without a screen (a server: the school login needs a visible
 * browser); --install-school installs without asking.
 */
async function offerSchoolInstall(session, flags) {
    const host = createNodeHost((question) => session.line(question));
    const context = schoolContext();
    if ((await schoolStatus(host, context)).complete)
        return { installed: true, asked: false };
    // --skip-carsi and --install-carsi: their names before 0.6.1.
    const install = flags.installSchool === true || flags.installCarsi === true;
    if (flags.skipSchool === true || flags.skipCarsi === true)
        return { installed: false, asked: false };
    // The user said no before (PAPER_SEARCH_SCHOOL_DECLINED, the Skill sets it): not asked again (settings audit,
    // 2026-12-11); --install-school still installs.
    if (!install && isConfigTrue("PAPER_SEARCH_SCHOOL_DECLINED"))
        return { installed: false, asked: false, skipped: "declined" };
    if (!install && !hasScreen(host.platform, host.env))
        return { installed: false, asked: false, skipped: "no_screen" };
    const answer = install
        ? "y"
        : await session.line("Install the desktop extension? It downloads papers through your school's subscription in your Google Chrome (Microsoft Edge when there is no Chrome), and opens the progress and settings windows. [y/N]: ");
    if (!/^y(es)?$/i.test(answer.trim()))
        return { installed: false, asked: true };
    try {
        const outcome = await installSchool(
        // Confirmed by setup's question or by --install-school: not asked again (an agent's
        // setup without a terminal cancelled itself here, review 2026-11-02).
        host, { yes: false, confirmed: true, force: false, skipSchool: false }, context);
        return { installed: outcome.status === "installed", asked: true, outcome: outcome.status };
    }
    catch (error) {
        if (!(error instanceof InstallError))
            throw error;
        return { installed: false, asked: true, error: error.message, hint: installFailedHint(error) };
    }
}
/**
 * What an install or update that stopped says to whoever runs it, an AI tool too (user, 2026-12-05: one, its install
 * stopped by its sandbox, wrote the install record by hand and ran the backend with SCHOOL_DATA_DIR at PaperSearch's
 * config folder).
 */
function installFailedHint(error) {
    const command = error.step === "update" ? "paper-search school update" : "paper-search school install";
    return `把上面的原因告诉用户，处理后再运行 ${command}${error.step === "update" ? "" : "，会从停下的这一步接着装"}。` +
        "不要手动修改安装记录（install.json）或配置文件，不要直接运行后端，也不要设置 SCHOOL_DATA_DIR 来绕过；" +
        `在 AI 工具里运行时文件的写入或删除被拦截、或窗口一片空白，请用户在系统终端（Windows 的 PowerShell、Mac 的“终端”）运行 ${command}。`;
}
function schoolContext() {
    return {
        packageRoot: fileURLToPath(new URL("..", import.meta.url)),
        paperSearchVersion: packageVersion(),
        dataDir: resolveDefaultSchoolProfileDir(),
        configFile: getConfigPath(),
        foreignConfigKeys: () => foreignUserConfigKeys(),
        getConfig: (key) => getConfigValue(key),
        setConfig: (key, value) => {
            setUserConfigValue(key, value);
        },
        unsetConfig: (key) => {
            unsetUserConfigValue(key);
        },
        readiness: (executable) => resolveSchoolReadiness(true, () => createSchoolBackend(executable)),
        now: () => new Date(),
    };
}
/**
 * `config test [KEY] [--stdin]`: whether the services take the keys, one small
 * request each. With --stdin the values to test come as a JSON object on stdin
 * (the settings window tests what is typed before it is saved; nothing goes on
 * the command line). Without KEY, every testable key that is set.
 */
async function testConfiguredKeys(key, flags) {
    if (key !== undefined) {
        assertConfigKey(key);
        if (!probeKeyFor(key))
            throw new CliError(`没有在线测试：${key}`, "UNTESTABLE_CONFIG_KEY");
    }
    const typed = flags.stdin === true ? JSON.parse(readFileSync(0, "utf8") || "{}") : {};
    const value = (name) => (typeof typed[name] === "string" ? String(typed[name]) : getConfigValue(name)).trim();
    const values = {};
    for (const name of CONFIG_KEYS)
        values[name] = value(name);
    const keys = key !== undefined ? [key] : TESTABLE_KEYS.filter((name) => values[name]);
    const results = [];
    for (const name of keys)
        results.push(await testApiKey(name, values));
    const ok = results.length > 0 && results.every((result) => result.status === "valid");
    if (flags.format === "text") {
        const lines = results.length ? results.map((result) => `${result.key}：${result.message}`) : ["没有已填的 key 可以测试。"];
        return lines.join("\n");
    }
    return key !== undefined ? { ok, ...results[0], exitCode: ok ? 0 : 1 } : { ok, results, exitCode: ok ? 0 : 1 };
}
/**
 * `paper-search pro <status|check|activate|install>`: PaperSearch Pro (the Markdown) on this
 * computer. activate takes the code, or reads it from standard input (the settings window's
 * 激活并安装 hands it so, out of the process list). install takes `--from <folder|address>` (else
 * Pro's release address) and, with `--progress`, writes a line of progress as it downloads (the
 * settings window's 安装 reads them).
 */
async function handleProCommand(positionals, flags) {
    const action = positionals[0] || "status";
    if (action === "status")
        return { ...proStatus(), activation: activationStatus() };
    if (action === "activate") {
        const code = positionals[1] ?? (process.stdin.isTTY ? "" : readFileSync(0, "utf8"));
        const result = await activatePro({ code });
        return result.ok ? result : { ...result, exitCode: 1 };
    }
    if (action === "check") {
        const from = typeof flags.from === "string" ? flags.from : undefined;
        const result = await checkPro(from ? { from } : {});
        return result.ok ? result : { ...result, exitCode: 1 };
    }
    if (action === "install") {
        const from = typeof flags.from === "string" ? flags.from : undefined;
        const result = await installPro({ ...(from ? { from } : {}),
            ...(flags.progress === true ? { onProgress: (done, total) => process.stdout.write(`${JSON.stringify({ event: "progress", done, total })}\n`) } : {}) });
        return result.ok ? result : { ...result, exitCode: 1 };
    }
    return { ok: false, error: `没有这个命令：paper-search pro ${action}（可用 status、check、activate、install）`, exitCode: 2 };
}
/** What the settings window needs: the backend's data directory, this config, and this CLI for key tests. */
function settingsWindowEnv() {
    return windowEnv({ dataDir: resolveDefaultSchoolProfileDir(), configFile: getConfigPath(), cli: paperSearchCommand(),
        proEntry: markdownProEntry(), version: packageVersion() });
}
/**
 * `paper-search uninstall [--dry-run] [--yes]` (user, 2026-11-11): PaperSearch's data (school
 * subscription downloads with the school's login, run records), its config and every copy of
 * the Skill, in one go once the user agrees; --dry-run only lists them. Downloaded papers stay;
 * the npm package goes last, by the user.
 */
async function handleUninstallCommand(flags) {
    let downloads;
    try {
        downloads = resolveDownloadPath();
    }
    catch (error) {
        if (error?.code !== "CONFIG_INVALID")
            throw error; // a broken config file names no download folder
    }
    const plan = uninstallPlan(process.env, undefined, { downloads });
    const text = flags.format === "text";
    if (!plan.items.length) {
        const message = `没有找到 PaperSearch 的数据、配置或 Skill。最后运行 ${NPM_UNINSTALL} 删除命令本身。`;
        return text ? message : { ok: true, status: "nothing", ...plan, next: NPM_UNINSTALL };
    }
    const lines = renderUninstallPlan(plan);
    if (flags.dryRun === true) {
        return text ? lines.join("\n") : { ok: true, status: "planned", ...plan, next: NPM_UNINSTALL };
    }
    process.stderr.write(`${lines.join("\n")}\n`);
    if (flags.yes !== true) {
        const session = new PromptSession();
        let answer = "";
        try {
            answer = await session.line("确认全部删除？删除后不能恢复。[y/N] ");
        }
        finally {
            session.close();
        }
        if (!/^y(?:es)?$/i.test(answer.trim())) {
            return text ? "已取消，没有删除任何东西。" : { ok: false, status: "cancelled", ...plan, exitCode: 1 };
        }
    }
    const result = runUninstall(plan);
    const done = result.failed.length === 0;
    const hint = done
        ? `最后运行 ${NPM_UNINSTALL} 删除命令本身。`
        : "有文件正被占用：关掉 PaperSearch 的进度窗口和下载用的 Chrome 窗口后，再运行一次 paper-search uninstall。";
    if (text) {
        return [done ? "已删除 PaperSearch 的数据、配置和 Skill。" : "没有全部删完。",
            ...result.failed.map((item) => `  没删掉：${item.path}（${item.error}）`), hint].join("\n");
    }
    return { ok: done, status: done ? "uninstalled" : "partial", ...result, kept: plan.kept,
        next: done ? NPM_UNINSTALL : "paper-search uninstall", hint, ...(done ? {} : { exitCode: 1 }) };
}
/** Install or inspect school subscription downloads (ADR 0013). */
async function handleSchoolCommand(positionals, flags) {
    const sub = positionals[0];
    let session;
    const host = createNodeHost((question) => {
        session ??= new PromptSession();
        return session.line(question);
    });
    const context = schoolContext();
    try {
        if (sub === "install") {
            // "camoufox", retired (ADR 0016), still means the default browser.
            if (flags.browser !== undefined && !["chrome", "ego", "camoufox"].includes(String(flags.browser))) {
                return { ok: false, error: "--browser 只能是 chrome 或 ego" };
            }
            // Not given: the browser the extension was installed with (installSchool), not chrome every time.
            const browser = flags.browser === undefined ? undefined : flags.browser === "ego" ? "ego" : "chrome";
            const outcome = await installSchool(host, {
                browser,
                yes: flags.yes === true,
                force: flags.force === true,
                skipSchool: flags.skipSchool === true,
            }, context);
            if (outcome.status === "installed") {
                host.log("安装完成，机构下载已启用。第一次下载时，在弹出的浏览器里登录学校。");
                // First setup: the settings window at its first page, the list of all its pages (user, 2026-12-01: not
                // straight to the API keys); the user closes it when done.
                const opened = await openSettingsWindow({
                    executable: getConfigValue("PAPER_SEARCH_SCHOOL_EXECUTABLE"),
                    env: settingsWindowEnv(),
                });
                if (opened.ok)
                    host.log("已打开设置窗口：可以在里面填 API key、改下载文件夹；不需要的话点右上角 × 关掉。");
                else if (typeof opened.error === "string")
                    host.log(`设置窗口没有打开：${opened.error}`);
                if (browser === "ego") {
                    host.log("用 ego 前，请在 ego 里打开 chrome://inspect/#remote-debugging，勾选 “Allow remote debugging for this browser instance”。");
                }
            }
            const status = await schoolStatus(host, context);
            return flags.format === "text"
                ? renderStatusText(status)
                : { ok: outcome.status !== "cancelled", outcome: outcome.status, ...status };
        }
        if (sub === "login") {
            // The backend's own steps of a download up to the article's access (no PDF).
            await updateSchoolFirst();
            return schoolLogin({
                executable: getConfigValue("PAPER_SEARCH_SCHOOL_EXECUTABLE"),
                doi: typeof flags.doi === "string" ? flags.doi : "",
                ...(Number(flags.maxWait) > 0 ? { maxWait: Number(flags.maxWait) } : {}),
                env: settingsWindowEnv(),
            });
        }
        if (sub === "status") {
            const status = await schoolStatus(host, context);
            return flags.format === "text" ? renderStatusText(status) : { ok: true, ...status };
        }
        if (sub === "update") {
            const outcome = await updateSchool(host, { force: flags.force === true }, context);
            if (outcome.status === "updated")
                host.log("更新完成。");
            const status = await schoolStatus(host, context);
            return flags.format === "text"
                ? renderStatusText(status)
                : { ok: true, outcome: outcome.status, ...status };
        }
        if (sub === "uninstall") {
            const outcome = await uninstallSchool(host, {
                yes: flags.yes === true,
                removeData: flags.removeData === true,
            }, context);
            if (flags.format === "text") {
                return [
                    outcome.status === "uninstalled" ? "已卸载桌面扩展。" : outcome.status === "cancelled" ? "已取消。" : "没有安装。",
                    ...outcome.removed.map((item) => `  已删除：${item}`),
                    ...outcome.kept.map((item) => `  保留：${item}`),
                ].join("\n");
            }
            return { ok: outcome.status !== "cancelled", ...outcome };
        }
        return {
            ok: false,
            error: "用法：paper-search school <install|status|update|uninstall|login>（见 paper-search --help）",
        };
    }
    catch (error) {
        if (error instanceof InstallError) {
            return { ok: false, step: error.step, error: error.message, log: error.logFile, hint: installFailedHint(error) };
        }
        throw error;
    }
    finally {
        session?.close();
    }
}
/** A run's download folder (its run.json's savePath), when absolute. */
function batchFolder(root, runId) {
    if (!runId)
        return undefined;
    try {
        const run = JSON.parse(readFileSync(join(root, runId, "run.json"), "utf8"));
        return typeof run.savePath === "string" && isAbsolute(run.savePath) ? run.savePath : undefined;
    }
    catch {
        return undefined;
    }
}
/** Failed institutional downloads from the run ledgers, by class (ADR 0012). */
async function handleFailuresCommand(flags) {
    const root = resolveRunLogRoot();
    if (!root) {
        return { ok: false, error: "运行记录已关闭（PAPER_SEARCH_RUNLOG=0），没有可汇总的失败。" };
    }
    // The Markdown is one of PaperSearch Pro's features (config/edition.ts).
    if (flags.markdown !== undefined && !proFeatures())
        throw new Error("这个版本没有 --markdown。");
    for (const name of ["export", "doi", "run", "since", "runs"]) {
        // The Markdown report's ZIP goes to the batch's folder when no path is given.
        if (name === "export" && flags.markdown === true && flags.export === true)
            continue;
        if (flags[name] !== undefined && (typeof flags[name] !== "string" || !String(flags[name]).trim())) {
            throw new Error(`--${name} 需要一个值。`);
        }
    }
    if (flags.runs !== undefined && (!/^\d+$/.test(String(flags.runs)) || !Number.isSafeInteger(Number(flags.runs)) || Number(flags.runs) < 1)) {
        throw new Error("--runs 需要正整数。");
    }
    if ([flags.run, flags.since, flags.runs].filter((value) => value !== undefined).length > 1) {
        throw new Error("--run、--since、--runs 只能选择一个。");
    }
    if (flags.since && !/^\d{4}-\d{2}-\d{2}$/.test(String(flags.since))) {
        throw new Error("--since 使用 YYYY-MM-DD 格式。");
    }
    const query = {
        ...(typeof flags.doi === "string" ? { doi: flags.doi.trim().replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, "") } : {}),
        ...(typeof flags.run === "string" ? { run: flags.run } : {}),
        ...(typeof flags.since === "string" ? { since: flags.since } : {}),
        ...(typeof flags.runs === "string" && Number(flags.runs) > 0 ? { runs: Number(flags.runs) } : {}),
    };
    // Pages from sites not yet supported whose Markdown was not kept (user, 2026-11-16).
    if (flags.markdown === true) {
        const pages = markdownPages(root, query);
        if (flags.export === undefined) {
            const sites = markdownSites(pages);
            return flags.format === "text" ? renderMarkdownSitesText(sites) : { ok: true, sites, papers: pages.length };
        }
        const runs = [...new Set(pages.map((page) => page.runId))];
        const report = await exportMarkdownReport({ pages, folder: batchFolder(root, runs.at(-1)) ?? process.cwd(),
            ...(typeof flags.export === "string" ? { output: flags.export } : {}), version: packageVersion(),
            command: getConfigValue("PAPER_SEARCH_SCHOOL_EXECUTABLE") || "paper-search-school" });
        return flags.format === "text"
            ? `已导出 ${report.papers} 篇的 Markdown 报告：${report.path}\n公开前请阅读包内 summary.md 并核对个人信息。提 issue（已填好网站、版本和篇数，不含 DOI 和题目）：${report.issueUrl}`
            : report;
    }
    if (typeof flags.export === "string") {
        const report = await exportFailureReport({ root, query, output: flags.export, version: packageVersion(),
            command: getConfigValue("PAPER_SEARCH_SCHOOL_EXECUTABLE") || "paper-search-school" });
        return flags.format === "text"
            ? `已导出 ${report.papers} 篇失败记录：${report.path}\n公开前请阅读包内 summary.md 并核对个人信息；${report.incompletePapers} 篇存在材料缺项或限制。`
            : report;
    }
    const summary = summarizeFailures(root, query);
    if (flags.format === "text") {
        return renderFailuresText(summary, { all: flags.all === true });
    }
    return { ok: true, ...summary };
}
async function handleDoctorCommand(flags) {
    const platformStatus = await callTool("get_platform_status", { validate: flags.validate === true }, {});
    const configEntries = listConfigEntries(true);
    const schoolReadiness = await resolveSchoolReadiness(isConfigTrue("PAPER_SEARCH_SCHOOL_ENABLED"));
    const capabilityProfile = buildCapabilityProfile({ schoolReadiness });
    const extension = await schoolStatus(createNodeHost(() => Promise.resolve("")), schoolContext());
    const report = {
        ok: true,
        skills: skillReport(),
        copies: installedCopies(),
        ...(installedWithWorkBuddyNode(PACKAGE_ROOT)
            ? { workBuddyNode: WORKBUDDY_NODE_NOTE, workBuddyMove: workBuddyMove(PACKAGE_ROOT) }
            : {}),
        network: networkReport(),
        ...(isSourceCheckout(PACKAGE_ROOT)
            ? { sourceCheckout: { path: PACKAGE_ROOT.replace(/[\\/]+$/, ""), on: SOURCE_CHECKOUT_OFF.filter((key) => getConfigValue(key) !== "false") } }
            : {}),
        school: {
            installed: extension.installed,
            complete: extension.complete,
            enabled: extension.enabled,
            upToDate: extension.upToDate,
            usesThisInstall: extension.usesThisInstall,
            notes: extension.notes,
        },
        config: {
            path: getConfigPath(),
            configured: configEntries.filter((entry) => entry.configured).length,
            missing: configEntries
                .filter((entry) => !entry.configured)
                .map((entry) => entry.key),
            entries: configEntries,
            // Saved values the shell's environment wins over: a change in the settings window does not take effect.
            ...(configEntries.some((entry) => entry.savedButOverridden !== undefined)
                ? { environmentOverrides: configEntries.filter((entry) => entry.savedButOverridden !== undefined).map((entry) => entry.key) }
                : {}),
        },
        capabilityProfile,
        platformStatus,
    };
    if (flags.format === "text") {
        return renderDoctorTextReport(report);
    }
    return report;
}
/** The proxies on this computer left out of this run because they did not answer (localProxy.ts). */
let unreachableProxies = [];
/**
 * How search, citations, metrics and open downloads connect, for doctor's 联网方式 line: directly, or through
 * the proxy setupGlobalProxy uses and where it is set (user 2026-12-07: say which way it goes at a glance).
 */
function networkReport() {
    const unreachable = unreachableProxies.map((proxy) => proxy.address);
    const found = proxyVariable();
    if (!found)
        return { route: "direct", ...(unreachable.length ? { unreachable } : {}) };
    // The config file's value is loaded into the environment unless the environment had its own (ConfigService).
    const fromConfig = readUserConfig()[found.name] === found.value;
    return {
        route: "proxy",
        proxy: proxyAddress(found.value),
        from: fromConfig ? `config ${found.name}` : `environment ${found.name}`,
        ...(process.env.NO_PROXY || process.env.no_proxy ? { noProxy: true } : {}),
        ...(unreachable.length ? { unreachable } : {}),
    };
}
/** The installed copies of the Skill and whether they follow upgrades, for doctor. */
function skillReport() {
    const autoUpdate = getConfigValue("PAPER_SEARCH_SKILL_AUTO_UPDATE") !== "false";
    try {
        const workbuddy = workBuddySkillCopy();
        return {
            autoUpdate,
            locations: skillLocations({ sourceRoot: PACKAGE_SKILL_ROOT }),
            ...(workbuddy ? { workbuddy } : {}),
            version: packageVersion(),
        };
    }
    catch (error) {
        return {
            autoUpdate,
            locations: [],
            error: error?.message || String(error),
            version: packageVersion(),
        };
    }
}
async function handleSmokeCommand(flags) {
    const mode = typeof flags.mode === "string"
        ? flags.mode
        : flags.live === true
            ? "live"
            : "mock";
    if (flags.live === true || mode === "live") {
        const schoolReadiness = await resolveSchoolReadiness(isConfigTrue("PAPER_SEARCH_SCHOOL_ENABLED"));
        const capabilityProfile = buildCapabilityProfile({ schoolReadiness });
        const skillsRoot = typeof flags.skillsRoot === "string" ? flags.skillsRoot : undefined;
        const skillStatus = statusSkillTargets(defaultSkillTargetIds(skillsRoot), {
            skillsRoot,
        });
        return runLiveSmoke({
            capabilityProfile,
            schoolReadiness,
            skillStatus,
            hasConfig: (key) => Boolean(process.env[key] || readUserConfig()[key]),
            callTool: (tool, args) => callTool(tool, args, {}),
        });
    }
    const capabilityProfile = buildCapabilityProfile();
    const skillStatus = statusSkillTargets(defaultSkillTargetIds(typeof flags.skillsRoot === "string" ? flags.skillsRoot : undefined), {
        skillsRoot: typeof flags.skillsRoot === "string" ? flags.skillsRoot : undefined,
    });
    const cases = [
        {
            name: "metadata_search excludes Sci-Hub",
            ok: !capabilityProfile.entries
                .find((entry) => entry.id === "metadata_search")
                ?.configured.includes("scihub"),
        },
        {
            name: "citation_expansion uses OpenAlex",
            ok: capabilityProfile.entries
                .find((entry) => entry.id === "citation_expansion")
                ?.configured.includes("openalex") === true,
        },
        {
            name: "pdf_discovery has source groups",
            ok: Boolean(capabilityProfile.entries.find((entry) => entry.id === "pdf_discovery")?.sourceGroups?.open_access_sources) &&
                Boolean(capabilityProfile.entries.find((entry) => entry.id === "pdf_discovery")?.sourceGroups?.entitled_access_sources) &&
                Boolean(capabilityProfile.entries.find((entry) => entry.id === "pdf_discovery")?.sourceGroups?.scihub_sources),
        },
        {
            name: "journal_metrics uses EASYSCHOLAR_KEY",
            ok: capabilityProfile.entries
                .find((entry) => entry.id === "journal_metrics")
                ?.requiredKeys?.join(",") === "EASYSCHOLAR_KEY",
        },
        {
            name: "skill status runs offline",
            ok: skillStatus.ok,
        },
    ];
    const failed = cases.filter((item) => !item.ok);
    return {
        ok: failed.length === 0,
        mode: "mock",
        cases,
        failedCases: failed,
        capabilityProfile,
        skillStatus,
    };
}
function handleSkillsCommand(positionals, flags) {
    const subcommand = positionals[0] || "status";
    const skillsRoot = typeof flags.skillsRoot === "string" ? flags.skillsRoot : undefined;
    const sourceRoot = typeof flags.sourceRoot === "string" ? flags.sourceRoot : undefined;
    const targetIds = flags.all === true
        ? parseSkillTargets("all", skillsRoot)
        : parseSkillTargets(typeof flags.targets === "string" ? flags.targets : "", skillsRoot);
    // No copy but WorkBuddy's, and no tool named: nothing to install here (defaultSkillTargetIds).
    const workbuddy = targetIds.length === 0 && flags.all !== true && typeof flags.targets !== "string"
        ? workBuddySkillCopy(skillsRoot)
        : undefined;
    const workBuddyNote = workbuddy && { workbuddy, note: WORKBUDDY_SKILL_NOTE };
    if (subcommand === "status") {
        return { ...statusSkillTargets(targetIds, { skillsRoot, sourceRoot }), ...workBuddyNote };
    }
    if (subcommand === "update") {
        if (workBuddyNote)
            return { ...installSkillTargets([], { skillsRoot, sourceRoot }), ...workBuddyNote };
        const before = statusSkillTargets(targetIds, { skillsRoot, sourceRoot });
        const result = installSkillTargets(targetIds, { skillsRoot, sourceRoot });
        // A first install usually happens inside an AI chat that cannot read the new Skill yet: the
        // output carries what the AI should do next, since the Skill's own first-use steps are not loaded.
        const fresh = before.targets.some((target) => target.status === "missing");
        if (!fresh || result.installedCount === 0)
            return result;
        const nextSteps = firstInstallNextSteps();
        process.stderr.write(nextStepsNotice(nextSteps));
        return { ...result, nextSteps };
    }
    if (subcommand === "diff") {
        const result = diffSkillTargets(targetIds, { skillsRoot, sourceRoot });
        if (flags.format === "text") {
            return renderSkillDiffTextReport(result);
        }
        return result;
    }
    throw new CliError(`Unknown skills command: ${subcommand}`, "UNKNOWN_SKILLS_COMMAND");
}
async function promptSkillTargets(session, skillsRoot) {
    const defaults = defaultSkillTargetIds(skillsRoot);
    const destinations = describeSkillTargets(defaults, skillsRoot);
    process.stderr.write("\n[Optional] Install paper-search Skill\n");
    process.stderr.write("Purpose: teach local AI agents to use paper-search CLI for literature tasks.\n");
    const workbuddy = defaults.length === 0 ? workBuddySkillCopy(skillsRoot) : undefined;
    if (workbuddy) {
        process.stderr.write(`WorkBuddy already has it (${workbuddy.path}); press Enter to add none elsewhere.\n`);
    }
    process.stderr.write("Detected destinations:\n");
    for (const item of destinations) {
        process.stderr.write(`  ${item.target.padEnd(12)} ${item.path}\n`);
    }
    const answer = await session.line(`Install targets [agents/codex/claude/cursor/gemini/antigravity/all/skip] (${defaults.join(",")}): `);
    if (!answer.trim())
        return defaults;
    return parseSkillTargets(answer, skillsRoot);
}
function randomCommonEmail() {
    return `paper.search.${randomBytes(6).toString("hex")}@gmail.com`;
}
class PromptSession {
    rl;
    scriptedAnswers;
    constructor() {
        if (!process.stdin.isTTY) {
            this.scriptedAnswers = readFileSync(0, "utf8").split(/\r?\n/);
        }
    }
    async line(question) {
        if (this.scriptedAnswers) {
            process.stderr.write(question);
            const answer = this.scriptedAnswers.shift() || "";
            process.stderr.write("\n");
            return answer;
        }
        this.rl ??= createPromiseInterface({
            input: process.stdin,
            output: process.stderr,
        });
        return this.rl.question(question);
    }
    async secret(question) {
        if (!process.stdin.isTTY ||
            !process.stderr.isTTY ||
            typeof process.stdin.setRawMode !== "function") {
            return this.line(`${question}: `);
        }
        this.close();
        return readHiddenLine(`${question}: `);
    }
    close() {
        this.rl?.close();
        this.rl = undefined;
    }
}
function readHiddenLine(question) {
    return new Promise((resolve, reject) => {
        let value = "";
        const stdin = process.stdin;
        const wasRaw = stdin.isRaw;
        const cleanup = () => {
            stdin.off("keypress", onKeypress);
            if (!wasRaw)
                stdin.setRawMode(false);
            stdin.pause();
        };
        const onKeypress = (text, key) => {
            if (key?.ctrl && key.name === "c") {
                cleanup();
                process.stderr.write("\n");
                reject(new CliError("Interrupted", "INTERRUPTED", 130));
                return;
            }
            if (key?.name === "return" || key?.name === "enter") {
                cleanup();
                process.stderr.write("\n");
                resolve(value);
                return;
            }
            if (key?.name === "backspace" || key?.name === "delete") {
                if (value.length > 0) {
                    value = value.slice(0, -1);
                    process.stderr.write("\b \b");
                }
                return;
            }
            if (text && !key?.ctrl && !key?.meta) {
                value += text;
                process.stderr.write("*");
            }
        };
        process.stderr.write(question);
        emitKeypressEvents(stdin);
        stdin.setRawMode(true);
        stdin.resume();
        stdin.on("keypress", onKeypress);
    });
}
function parseConfigAssignment(positionals, flags) {
    const first = positionals[0];
    if (!first)
        throw new CliError("Missing config assignment", "MISSING_CONFIG_ASSIGNMENT");
    const eqIndex = first.indexOf("=");
    if (eqIndex > 0) {
        return {
            key: canonicalConfigKey(first.slice(0, eqIndex)),
            value: first.slice(eqIndex + 1),
        };
    }
    const value = positionals[1] ?? flags.value;
    if (typeof value !== "string") {
        throw new CliError('Missing config value. Use "paper-search config set KEY VALUE".', "MISSING_CONFIG_VALUE");
    }
    return { key: canonicalConfigKey(first), value };
}
/** 0.6.0's data directory takes its new name once nothing uses it (management/school/legacy.ts). */
function moveLegacySchoolData() {
    const move = moveLegacyDataDir();
    if (move.outcome === "failed") {
        process.stderr.write(`桌面扩展的数据目录没能改名（${move.error}），这次仍用 ${move.from}，下次再试。\n`);
    }
}
async function main() {
    // Whether this edition has PaperSearch Pro's features (config/edition.ts).
    setPackageProFeatures(proFeaturesOf(packageJson()));
    // The version each run's record says (runlog/RunLedger.ts).
    setPaperSearchVersion(packageVersion());
    const parsed = parseCli(process.argv.slice(2));
    let update;
    try {
        // Uninstalling works with a broken config file too: the file goes with the rest.
        if (configLoadError && parsed.command !== "uninstall")
            throw configLoadError;
        // From a source checkout, nothing installed on this computer changes by default (config/sourceCheckout.ts).
        applySourceCheckoutDefaults(PACKAGE_ROOT);
        // A proxy on this computer that has closed is left out before anything connects (localProxy.ts).
        unreachableProxies = await dropDeadLocalProxies();
        process.stderr.write(droppedProxyNotice(unreachableProxies));
        setupGlobalProxy();
        if (!parsed.flags.help && !parsed.flags.version && !["help", "version", "uninstall"].includes(parsed.command)) {
            moveLegacySchoolData();
        }
        maybePrintSetupHint(parsed);
        maybeAutoSyncSkill(parsed);
        const exempt = parsed.flags.help || parsed.flags.version || ["help", "version", "config", "setup", "update", "uninstall"].includes(parsed.command);
        update = beginUpdateNotification({ current: packageVersion(),
            packageRoot: fileURLToPath(new URL("..", import.meta.url)),
            enabled: !exempt && !process.env.CI && getConfigValue("PAPER_SEARCH_UPDATE_NOTIFY") !== "false",
            allowNetwork: ["search", "download", "journal-metrics", "doctor", "status"].includes(parsed.command) ||
                (parsed.command === "run" && parsed.positionals[0] !== "get_platform_status"),
            write: (text) => process.stderr.write(text),
        });
        const result = await run(parsed);
        const output = prepareOutput(result);
        if (typeof output.exitCode === "number") {
            process.exitCode = output.exitCode;
        }
        if (typeof output.payload === "string") {
            process.stdout.write(`${output.payload}\n`);
        }
        else {
            process.stdout.write(`${formatOutput(output.payload, parsed.flags)}\n`);
        }
    }
    catch (error) {
        const diagnostic = error?.code === "CONFIG_INVALID" ? undefined : diagnoseError(error, diagnosticContextFromCli(parsed.command, parsed.positionals, parsed.flags));
        const errorPayload = {
            name: error?.name || "Error",
            code: error?.code || "ERROR",
            message: error?.message || String(error),
        };
        const payload = {
            ok: false,
            error: errorPayload,
        };
        if (diagnostic) {
            payload.diagnostic = diagnostic;
        }
        process.stderr.write(`${errorPayload.message}\n`);
        if (diagnostic) {
            process.stderr.write(`Diagnostic: ${diagnostic.summary}\n`);
            if (diagnostic.actions[0]) {
                process.stderr.write(`Next: ${diagnostic.actions[0]}\n`);
            }
        }
        process.stdout.write(`${formatOutput(payload, parsed.flags)}\n`);
        process.exitCode = error?.exitCode || 1;
    }
    finally {
        await update?.finish();
    }
}
function maybePrintSetupHint(parsed) {
    if (process.env.PAPER_SEARCH_HIDE_SETUP_HINT === "1")
        return;
    if (parsed.command !== "status" && parsed.command !== "doctor")
        return;
    if (listConfigEntries(false).length > 0)
        return;
    process.stderr.write([
        "No PaperSearch API credentials are configured yet.",
        "Free metadata search and biomedical body snippets still work; snippets in other fields and higher provider limits need optional keys.",
        'Run "paper-search setup" to add keys, or "paper-search doctor --pretty" to inspect config and capabilities.',
        "",
    ].join("\n"));
}
const SKILL_SYNC_EXEMPT = new Set(["skills", "setup", "help", "version", "update", "uninstall"]);
/**
 * The first run after an install or upgrade brings the Skill copies the user
 * installed up to this package's Skill (PAPER_SEARCH_SKILL_AUTO_UPDATE=false
 * turns it off); stdout stays the command's own output.
 */
function maybeAutoSyncSkill(parsed) {
    if (SKILL_SYNC_EXEMPT.has(parsed.command))
        return;
    if (getConfigValue("PAPER_SEARCH_SKILL_AUTO_UPDATE") === "false")
        return;
    try {
        const result = autoSyncSkill({
            sourceRoot: PACKAGE_SKILL_ROOT,
            version: packageVersion(),
        });
        if (result.notice)
            process.stderr.write(`${result.notice}\n`);
    }
    catch (error) {
        process.stderr.write(`paper-search：检查已安装的 Skill 时出错：${error?.message || String(error)}\n`);
    }
}
/**
 * Download commands can leave a network request behind when a stage hits its
 * wall-clock deadline. Once the result has been written, exit instead of
 * waiting for such a socket; the write callbacks guarantee nothing is lost.
 */
function exitWhenFlushed() {
    const command = process.argv[2];
    if (command !== "run" && command !== "download")
        return;
    let pending = 2;
    const done = () => {
        pending -= 1;
        if (pending === 0)
            process.exit();
    };
    process.stdout.write("", done);
    process.stderr.write("", done);
}
main().then(exitWhenFlushed);
//# sourceMappingURL=cli.js.map