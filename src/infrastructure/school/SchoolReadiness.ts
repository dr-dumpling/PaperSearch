import { resolve } from "node:path";
import { Ajv } from "ajv";
import type {
  SchoolBatchPosition,
  SchoolReadiness,
  SchoolToolDefinition,
} from "./types.js";
import { plainText } from "../../models/plainText.js";

const DOWNLOAD_TOOL = "school_download";
const CACHE_CLEAR_TOOL = "school_cache_clear";
const BATCH_PROGRESS_TOOL = "school_batch_progress";
const BATCH_PAPERS_TOOL = "school_batch_papers";
const KEEP_SESSION_TOOL = "school_keep_session";
const HOURLY_WAIT_TOOL = "school_hourly_wait";
const SWITCH_STATE_TOOL = "school_switch_state";
export const CLOSE_BATCH_BROWSER = "school_close_batch_browser";
/** 并行下载: a window of a batch whose papers run at once, no longer needed. */
export const CLOSE_WINDOW_TOOL = "school_close_window";
/** CNKI's search in the download browser (cnki.ts). */
export const CNKI_SEARCH_TOOL = "school_cnki_search";
const COMPATIBILITY_BATCH: SchoolBatchPosition = {
  id: "paper-search-compatibility",
  index: 1,
  total: 2,
  done: 0,
  succeeded: 0,
  failed: 0,
};

/** The MCP server name of the bundled backend (school/). */
export const ACCEPTED_SERVER_NAMES = new Set([
  "paper-search-school",
]);

// The backend's own schemas, compiled as the MCP SDK compiled them (strict off, no format checks needed).
const SCHEMA_VALIDATOR = new Ajv({ strict: false, validateFormats: false, validateSchema: false, allErrors: true });
const COMPATIBILITY_DOI = "10.1000/paper-search-compatibility";

/** Request policy sent to the backend. legal_only is the baseline every backend must accept. */
export type SchoolDownloadStrategy = "legal_only" | "institutional_only";

/** The probe and real invocation must validate and send the same policy. */
export function createSchoolDownloadArguments(
  identifier: string,
  outputDir: string,
  strategy: SchoolDownloadStrategy = "legal_only",
  batch?: SchoolBatchPosition,
  supplements?: "with" | "only",
  userWait?: "short",
  diagnosticsDir?: string,
  title?: string,
  fulltext?: "with" | "only",
  school?: string,
  doi?: string,
): Record<string, string | boolean | number> {
  const plainTitle = title ? plainText(title).slice(0, 500) : "";
  return {
    identifier,
    output_dir: resolve(outputDir),
    scihub_enabled: false,
    use_tor: false,
    bibtex: false,
    strategy,
    ...(batch
      ? {
          batch_id: batch.id,
          batch_index: batch.index,
          batch_total: batch.total,
          batch_done: batch.done,
          batch_succeeded: batch.succeeded,
          batch_failed: batch.failed,
        }
      : {}),
    ...(supplements ? { supplements } : {}),
    ...(userWait ? { user_wait: userWait } : {}),
    ...(diagnosticsDir ? { diagnostics_dir: resolve(diagnosticsDir) } : {}),
    ...(plainTitle ? { title: plainTitle } : {}),
    ...(fulltext ? { fulltext } : {}),
    ...(school ? { school } : {}),
    ...(doi ? { doi } : {}),
  };
}

/** Batch progress support advertised by the backend (both optional extensions). */
export interface SchoolBatchSupport {
  /** The download tool declares and accepts the batch_* fields. */
  downloadFields: boolean;
  /** school_batch_progress exists with the expected arguments. */
  progressTool: boolean;
  /** The download tool declares the supplements field. */
  supplementsField: boolean;
  /** The download tool declares the user_wait field. */
  userWaitField: boolean;
  diagnosticsDirField?: boolean;
  /** The download tool declares ``title`` (the paper's title for the PDF identity check). */
  titleField?: boolean;
  /** The download tool declares ``fulltext`` (save the article's full-text page and figures). */
  fulltextField?: boolean;
  /** The download tool declares ``school`` (another saved school for this download alone). */
  schoolField?: boolean;
  /** The download tool declares ``doi`` (a CNKI article's DOI beside its cnki: identifier). */
  doiField?: boolean;
  /** school_cnki_search exists (CNKI's search in the download browser, cnki.ts). */
  cnkiSearchTool?: boolean;
  /** school_cnki_search declares ``kind`` (one kind of literature: journal, thesis, conference, newspaper). */
  cnkiKindField?: boolean;
  /** school_cnki_search declares ``conditions`` (a combined search: conditions, years, degree; 2026-12-06). */
  cnkiConditionsField?: boolean;
  keepBrowser?: boolean;
  /** school_batch_progress declares ``results`` (the finished window's summary). */
  progressResults?: boolean;
  /** school_batch_progress declares ``phase`` and ``channel`` (the open-access stretch). */
  progressPhase?: boolean;
  /** school_batch_progress declares ``lanes`` (the open-access lane beside a running download). */
  progressLanes?: boolean;
  /** school_batch_progress declares ``held`` (publishers held, a button to go on with them). */
  progressHeld?: boolean;
  /** school_batch_progress declares ``held_wait`` (only the held publishers left, waiting for the user). */
  progressHeldWait?: boolean;
  /** school_batch_progress declares ``later`` and ``switch_to`` (the papers held for a later try, the next school). */
  progressLater?: boolean;
  /** school_batch_progress declares ``hourly`` (the batch waits for publishers' hourly limits, with 终止). */
  progressHourly?: boolean;
  /** school_batch_papers exists (the papers behind the window's 成功, 失败 and 剩余). */
  papersTool?: boolean;
  /** school_keep_session exists (a batch's wait keeps the publisher's session alive). */
  keepSessionTool?: boolean;
  /** school_hourly_wait exists (a batch's wait for the hourly limit follows the setting as it changes). */
  hourlyWaitTool?: boolean;
  /** school_switch_state exists (a batch may take one journal's papers one after another). */
  switchStateTool?: boolean;
  /**
   * The download tool takes ``window`` and ``parallel`` with ``keep_browser``, and school_close_window exists: a batch
   * may download several papers at once, each in a window of its own (并行下载).
   */
  parallelWindows?: boolean;
}

export function selectSchoolBatchSupport(
  tools: readonly SchoolToolDefinition[],
  strategy: SchoolDownloadStrategy,
): SchoolBatchSupport {
  const download = tools.find((tool) => tool.name === DOWNLOAD_TOOL);
  const progress = tools.filter((tool) => tool.name === BATCH_PROGRESS_TOOL);
  const close = tools.filter((tool) => tool.name === CLOSE_BATCH_BROWSER);
  const papers = tools.filter((tool) => tool.name === BATCH_PAPERS_TOOL);
  const keep = tools.filter((tool) => tool.name === KEEP_SESSION_TOOL);
  const hourly = tools.filter((tool) => tool.name === HOURLY_WAIT_TOOL);
  const switchState = tools.filter((tool) => tool.name === SWITCH_STATE_TOOL);
  const closeWindow = tools.filter((tool) => tool.name === CLOSE_WINDOW_TOOL);
  const keepBrowser = !!download && close.length === 1 && acceptsDeclaredArguments(close[0].inputSchema, {}) &&
    acceptsDeclaredArguments(download.inputSchema, {
      ...createSchoolDownloadArguments(COMPATIBILITY_DOI, "output", strategy, COMPATIBILITY_BATCH),
      keep_browser: true,
    });
  return {
    downloadFields:
      !!download &&
      acceptsDeclaredArguments(
        download.inputSchema,
        createSchoolDownloadArguments(
          COMPATIBILITY_DOI,
          "paper-search-school-output",
          strategy,
          COMPATIBILITY_BATCH,
        ),
      ),
    supplementsField:
      !!download &&
      acceptsDeclaredArguments(
        download.inputSchema,
        createSchoolDownloadArguments(
          COMPATIBILITY_DOI,
          "paper-search-school-output",
          strategy,
          undefined,
          "with",
        ),
      ),
    userWaitField:
      !!download &&
      acceptsDeclaredArguments(
        download.inputSchema,
        createSchoolDownloadArguments(
          COMPATIBILITY_DOI,
          "paper-search-school-output",
          strategy,
          undefined,
          undefined,
          "short",
        ),
      ),
    diagnosticsDirField: !!download && acceptsDeclaredArguments(download.inputSchema,
      createSchoolDownloadArguments(COMPATIBILITY_DOI, "output", strategy, undefined, undefined, undefined, "diagnostics")),
    ...(!!download && acceptsDeclaredArguments(download.inputSchema, createSchoolDownloadArguments(COMPATIBILITY_DOI,
      "output", strategy, undefined, undefined, undefined, undefined, "A compatibility title")) ? { titleField: true } : {}),
    ...(!!download && acceptsDeclaredArguments(download.inputSchema, createSchoolDownloadArguments(COMPATIBILITY_DOI,
      "output", strategy, undefined, undefined, undefined, undefined, undefined, "with")) ? { fulltextField: true } : {}),
    ...(!!download && acceptsDeclaredArguments(download.inputSchema, createSchoolDownloadArguments(COMPATIBILITY_DOI,
      "output", strategy, undefined, undefined, undefined, undefined, undefined, undefined, "A school")) ? { schoolField: true } : {}),
    ...(!!download && acceptsDeclaredArguments(download.inputSchema, createSchoolDownloadArguments(COMPATIBILITY_DOI,
      "output", strategy, undefined, undefined, undefined, undefined, undefined, undefined, undefined, COMPATIBILITY_DOI))
      ? { doiField: true } : {}),
    ...(tools.filter((tool) => tool.name === CNKI_SEARCH_TOOL).length === 1 ? { cnkiSearchTool: true } : {}),
    ...(tools.filter((tool) => tool.name === CNKI_SEARCH_TOOL && Object.hasOwn(tool.inputSchema.properties ?? {}, "kind")).length === 1
      ? { cnkiKindField: true } : {}),
    ...(tools.filter((tool) => tool.name === CNKI_SEARCH_TOOL && Object.hasOwn(tool.inputSchema.properties ?? {}, "conditions")).length === 1
      ? { cnkiConditionsField: true } : {}),
    ...(keepBrowser ? { keepBrowser: true } : {}),
    ...(progress.length === 1 && Object.hasOwn(progress[0].inputSchema.properties ?? {}, "results")
      ? { progressResults: true } : {}),
    ...(progress.length === 1 && ["phase", "channel"].every((name) =>
      Object.hasOwn(progress[0].inputSchema.properties ?? {}, name))
      ? { progressPhase: true } : {}),
    ...(progress.length === 1 && Object.hasOwn(progress[0].inputSchema.properties ?? {}, "lanes")
      ? { progressLanes: true } : {}),
    ...(progress.length === 1 && Object.hasOwn(progress[0].inputSchema.properties ?? {}, "held")
      ? { progressHeld: true } : {}),
    ...(progress.length === 1 && Object.hasOwn(progress[0].inputSchema.properties ?? {}, "held_wait")
      ? { progressHeldWait: true } : {}),
    ...(progress.length === 1 && ["later", "switch_to"].every((name) =>
      Object.hasOwn(progress[0].inputSchema.properties ?? {}, name))
      ? { progressLater: true } : {}),
    ...(progress.length === 1 && Object.hasOwn(progress[0].inputSchema.properties ?? {}, "hourly")
      ? { progressHourly: true } : {}),
    ...(papers.length === 1 && ["batch_id", "folder", "papers"].every((name) =>
      Object.hasOwn(papers[0].inputSchema.properties ?? {}, name)) ? { papersTool: true } : {}),
    ...(keep.length === 1 && acceptsDeclaredArguments(keep[0].inputSchema, {}) ? { keepSessionTool: true } : {}),
    ...(hourly.length === 1 && acceptsDeclaredArguments(hourly[0].inputSchema, { publisher: "Elsevier" })
      ? { hourlyWaitTool: true } : {}),
    ...(switchState.length === 1 && acceptsDeclaredArguments(switchState[0].inputSchema, {}) ? { switchStateTool: true } : {}),
    ...(keepBrowser && closeWindow.length === 1 && acceptsDeclaredArguments(closeWindow[0].inputSchema, { window: 1 })
      && acceptsDeclaredArguments(download!.inputSchema, {
        ...createSchoolDownloadArguments(COMPATIBILITY_DOI, "output", strategy, COMPATIBILITY_BATCH),
        keep_browser: true, window: 1, parallel: true,
      }) ? { parallelWindows: true } : {}),
    progressTool:
      progress.length === 1 &&
      acceptsDeclaredArguments(progress[0].inputSchema, {
        batch_id: COMPATIBILITY_BATCH.id,
        total: 2,
        done: 1,
        succeeded: 1,
        failed: 0,
        current: COMPATIBILITY_DOI,
        finished: false,
      }),
  };
}

export function validateSchoolContract(
  serverName: string | undefined,
  tools: readonly SchoolToolDefinition[],
): SchoolReadiness {
  if (!ACCEPTED_SERVER_NAMES.has(serverName ?? "")) {
    return incompatible(
      "server_name_mismatch",
      "The MCP server is not paper-search-school.",
    );
  }

  const download = tools.find((tool) => tool.name === DOWNLOAD_TOOL);
  if (!download) {
    return incompatible(
      "missing_download_tool",
      "School backend does not expose the required download tool.",
    );
  }

  const cacheClear = tools.find((tool) => tool.name === CACHE_CLEAR_TOOL);
  if (!cacheClear) {
    return incompatible(
      "missing_cache_clear_tool",
      "School backend does not expose identifier-scoped cache clear.",
    );
  }

  if (
    tools.filter((tool) => tool.name === DOWNLOAD_TOOL).length !== 1 ||
    tools.filter((tool) => tool.name === CACHE_CLEAR_TOOL).length !== 1
  ) {
    return incompatible(
      "ambiguous_tool_contract",
      "School backend advertises conflicting definitions for a required tool.",
    );
  }

  if (!isCompatibleDownloadSchema(download.inputSchema)) {
    return incompatible(
      "download_schema_incompatible",
      "The school backend's download schema does not accept the required legal-only request. Update the PaperSearch adapter before using this backend.",
    );
  }

  if (!isCompatibleCacheClearSchema(cacheClear.inputSchema)) {
    return incompatible(
      "cache_clear_schema_incompatible",
      "The school backend's cache-clear schema does not accept an identifier-scoped request. Update the PaperSearch adapter before using this backend.",
    );
  }

  return {
    state: "available",
    code: "ready",
    message: "School backend MCP contract is compatible.",
    missing: [],
  };
}

/**
 * institutional_only tells the backend to skip its own public/OA race, which
 * PaperSearch has already run. It is only sent when the schema explicitly
 * enumerates the value; a plain string schema keeps legal_only.
 */
export function selectSchoolDownloadStrategy(
  schema: SchoolToolDefinition["inputSchema"],
): SchoolDownloadStrategy {
  const strategySchema = schema.properties?.strategy;
  if (
    !enumeratedStrings(strategySchema, schema).has("institutional_only") ||
    !acceptsDeclaredArguments(
      schema,
      createSchoolDownloadArguments(
        COMPATIBILITY_DOI,
        "paper-search-school-output",
        "institutional_only",
      ),
    )
  ) {
    return "legal_only";
  }
  return "institutional_only";
}

function enumeratedStrings(
  node: unknown,
  root: SchoolToolDefinition["inputSchema"],
  depth = 0,
  seen = new Set<string>(),
): Set<string> {
  const found = new Set<string>();
  if (!node || typeof node !== "object" || Array.isArray(node) || depth > 8) {
    return found;
  }
  const record = node as Record<string, unknown>;
  if (Array.isArray(record.enum)) {
    for (const value of record.enum)
      if (typeof value === "string") found.add(value);
  }
  if (typeof record.const === "string") found.add(record.const);
  for (const key of ["anyOf", "oneOf", "allOf"]) {
    const branches = record[key];
    if (Array.isArray(branches)) {
      for (const branch of branches) {
        for (const value of enumeratedStrings(branch, root, depth + 1, seen))
          found.add(value);
      }
    }
  }
  if (
    typeof record.$ref === "string" &&
    record.$ref.startsWith("#/") &&
    !seen.has(record.$ref)
  ) {
    seen.add(record.$ref);
    let target: unknown = root;
    for (const segment of record.$ref.slice(2).split("/")) {
      target =
        target && typeof target === "object"
          ? (target as Record<string, unknown>)[segment]
          : undefined;
    }
    for (const value of enumeratedStrings(target, root, depth + 1, seen))
      found.add(value);
  }
  return found;
}

export function isCompatibleDownloadSchema(
  schema: SchoolToolDefinition["inputSchema"],
): boolean {
  return acceptsDeclaredArguments(
    schema,
    createSchoolDownloadArguments(
      COMPATIBILITY_DOI,
      "paper-search-school-output",
    ),
  );
}

export function isCompatibleCacheClearSchema(
  schema: SchoolToolDefinition["inputSchema"],
): boolean {
  return acceptsDeclaredArguments(schema, { identifier: COMPATIBILITY_DOI });
}

function acceptsDeclaredArguments(
  schema: SchoolToolDefinition["inputSchema"],
  args: Record<string, string | boolean | number>,
): boolean {
  if (schema.type !== "object" || !schema.properties) return false;
  // Additional properties alone do not advertise support for our policy flags.
  // Validate values using JSON Schema itself so compatible required/oneOf/$ref
  // changes do not depend on a particular generator's schema spelling.
  return (
    Object.keys(args).every((field) =>
      Object.prototype.hasOwnProperty.call(schema.properties, field),
    ) && schemaAccepts(schema, args)
  );
}

function incompatible(code: string, message: string): SchoolReadiness {
  return {
    state: "incompatible",
    code,
    message,
    missing: [],
  };
}

function schemaAccepts(
  schema: SchoolToolDefinition["inputSchema"],
  value: Record<string, unknown>,
): boolean {
  try {
    return SCHEMA_VALIDATOR.validate(schema as Record<string, unknown>, value) === true;
  } catch {
    return false;
  }
}
