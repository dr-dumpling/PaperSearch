import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import * as z from "zod/v4";

function argumentValue(name) {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] || "" : "";
}

const scenarioFile = argumentValue("--scenario-file");
const scenario = scenarioFile
  ? readFileSync(scenarioFile, "utf8").trim()
  : argumentValue("--scenario") || "success";
const logPath = argumentValue("--log");
const resultFile = argumentValue("--file") || "/tmp/fake-school.pdf";
const resultSource = argumentValue("--source") || "Publisher(Campus)";

/** Ends the first download's wait (batch_browser_lanes) when the open-access lane reports beside it. */
let reportBesideDownload = () => {};
let downloadsSeen = 0;
/** batch_browser_windows_exit: the papers downloading in this process's windows. */
let windowsDownloading = 0;

function log(event, detail = {}) {
  if (!logPath) return;
  appendFileSync(logPath, `${JSON.stringify({ event, ...detail })}\n`, "utf8");
}

log("start", {
  pid: process.pid,
  dataDir: process.env.SCHOOL_DATA_DIR || null,
  parentSecretPresent: Boolean(process.env.PAPER_SEARCH_FAKE_PARENT_SECRET),
  ioEncoding: process.env.PYTHONIOENCODING || null,
  version: process.env.PAPER_SEARCH_VERSION || null,
  argv: process.argv.slice(2),
});

process.on("SIGTERM", () => {
  log("signal", { signal: "SIGTERM" });
  if (!scenario.includes("ignore_sigterm")) process.exit(0);
});

if (scenario === "stdout_malformed") {
  process.stdout.write("not-json\n");
}
if (scenario === "stderr_noise") {
  process.stderr.write(
    "startup token=do-not-leak https://publisher.example/private\n",
  );
}

if (
  [
    "exit_nonzero_after_list",
    "initialize_hang",
    "tools_list_hang",
    "paginated_tools",
    "pagination_cycle",
    "pagination_hang",
    "duplicate_tools",
  ].includes(scenario)
) {
  await runRawScenario(scenario);
} else if (scenario.startsWith("startup_hang")) {
  setInterval(() => {}, 60_000);
} else {
  const server = new McpServer({
    name: scenario === "wrong_server" ? "other-server" : "paper-search-school",
    version: "0.1.0",
  });

  const downloadShape = {
    identifier: z.string(),
    output_dir: z.string().nullable().optional(),
    scihub_enabled: z.boolean().nullable().optional(),
    use_tor: z.boolean().optional(),
    use_vpnsci: z.boolean().optional(),
    bibtex: z.boolean().optional(),
    strategy: z.string().nullable().optional(),
  };

  if (scenario === "extra_required") {
    downloadShape.unexpected_required = z.string();
  }
  if (scenario === "extra_optional") {
    downloadShape.future_optional = z.string().optional();
  }
  if (scenario === "compatible_required") {
    downloadShape.strategy = z.literal("legal_only");
    downloadShape.scihub_enabled = z.literal(false);
    downloadShape.output_dir = z.string();
  }
  if (scenario === "bad_field_type") {
    downloadShape.scihub_enabled = z.string().nullable().optional();
  }
  if (scenario === "strategy_rejects_legal_only") {
    downloadShape.strategy = z.literal("oa_only").optional();
  }
  if (scenario === "strategy_enum_institutional") {
    downloadShape.strategy = z
      .enum(["fastest", "legal_only", "institutional_only"])
      .nullable()
      .optional();
  }
  if (scenario === "strategy_enum_without_institutional") {
    downloadShape.strategy = z
      .enum(["fastest", "legal_only"])
      .nullable()
      .optional();
  }
  if (scenario === "scihub_requires_true") {
    downloadShape.scihub_enabled = z.literal(true).optional();
  }
  if (scenario.startsWith("batch")) {
    Object.assign(downloadShape, {
      batch_id: z.string().nullable().optional(),
      batch_index: z.number().int().nullable().optional(),
      batch_total: z.number().int().nullable().optional(),
      batch_done: z.number().int().nullable().optional(),
      batch_succeeded: z.number().int().nullable().optional(),
      batch_failed: z.number().int().nullable().optional(),
    });
  }
  if (scenario.startsWith("batch_browser")) {
    downloadShape.keep_browser = z.boolean().optional();
    server.registerTool("school_close_batch_browser", { description: "Close retained browser", inputSchema: {} }, async () => {
      log("call", { tool: "school_close_batch_browser" });
      return { content: [{ type: "text", text: '{"closed":true}' }] };
    });
  }
  if (scenario.startsWith("batch_browser_windows")) {
    // 并行下载 (2026-11-29): a window for each paper downloading at once, one closing when no longer needed.
    downloadShape.window = z.number().int().nullable().optional();
    downloadShape.parallel = z.boolean().optional();
    server.registerTool("school_close_window", { description: "Close a window of the batch",
      inputSchema: { window: z.number().int() } }, async ({ window }) => {
      log("call", { tool: "school_close_window", window });
      return { content: [{ type: "text", text: JSON.stringify({ closed: window > 0 }) }] };
    });
  }
  if (scenario.startsWith("batch")) {
    // 失败后自动重试 on (off by default since 2026-11-24): the batches these scenarios check try 原因不明 again at the end.
    server.registerTool("school_switch_state", { description: "Schools to switch to, and the retry setting", inputSchema: {} }, async () => {
      log("call", { tool: "school_switch_state" });
      return { content: [{ type: "text", text: JSON.stringify({ on: false, schools: [], group: false, retry: true,
        ...(scenario.startsWith("batch_browser_windows")
          ? { parallel: { publishers: 2, per_publisher: 1, prefixes: { "10.1000": "Fixture Press", "10.1": "bad" } } } : {}) }) }] };
    });
  }
  if (scenario === "batch_browser_keep") {
    server.registerTool("school_keep_session", { description: "Keep the publisher's session", inputSchema: {} }, async () => {
      log("call", { tool: "school_keep_session" });
      return { content: [{ type: "text", text: '{"kept":true}' }] };
    });
    server.registerTool("school_hourly_wait", { description: "How long the hourly limit still holds",
      inputSchema: { publisher: z.string() } }, async ({ publisher }) => {
      log("call", { tool: "school_hourly_wait", publisher });
      return { content: [{ type: "text", text: JSON.stringify(publisher === "Elsevier" ? { wait_sec: 0, limit: 500 } : { wait_sec: 1200, limit: 100 }) }] };
    });
  }

  if (scenario !== "missing_download") {
    server.registerTool(
      "school_download",
      {
        description: "Fake school backend download tool",
        inputSchema: downloadShape,
      },
      async (args, extra) => {
        log("call", { tool: "school_download", arguments: args });
        if (scenario === "batch_browser_lanes") {
          // The first download lasts until the open-access lane reports beside it: a report that came after it
          // began, not one sent before (the lane checks three at once since 2026-11-29). The lane's papers after its
          // first wait until this file is there (PAPER_SEARCH_TEST_PMC_HOLD_UNTIL in empty-pmc.mjs), so it still has
          // papers to report however long this backend took to start. After 20 s the test finds none beside it.
          if (!downloadsSeen++) {
            const reported = new Promise((resolve) => { reportBesideDownload = resolve; });
            if (logPath) writeFileSync(`${logPath}.downloading`, "");
            await Promise.race([reported, delay(20_000)]);
          } else {
            await delay(100);
          }
          log("done", { tool: "school_download", identifier: args.identifier });
        }

        if (scenario.startsWith("batch_browser_windows_exit") && (scenario.endsWith("_always") || !existsSync(`${logPath}.exited`))) {
          // 并行下载 (Windows, 2026-12-07): one window's browser call stuck, the backend exits (watchdog.py, code 75)
          // under the other windows' papers; once, or every time (_always).
          windowsDownloading += 1;
          if (args.identifier.endsWith("/stuck")) {
            while (windowsDownloading < 3) await delay(10);
            writeFileSync(`${logPath}.exited`, "");
            log("exit", { pid: process.pid });
            process.exit(75);
          }
          // Still downloading when the backend exits under it, however long the third paper took to arrive.
          await new Promise(() => {});
        }

        if (scenario === "batch_browser_site_down") {
          // IEEE Xplore's maintenance page (Windows, 2026-12-08): /one shows it twice and is back at the batch's end,
          // /two shows it every time. Counted in a file: a later backend of the batch counts on.
          const counter = `${logPath}.down-${args.identifier.replace(/\W/g, "_")}`;
          const seen = existsSync(counter) ? Number(readFileSync(counter, "utf8")) : 0;
          writeFileSync(counter, String(seen + 1));
          if (args.identifier.endsWith("/two") || seen < 2) {
            return { content: [{ type: "text", text: JSON.stringify({
              success: false, identifier: args.identifier, error_type: "publisher_temporarily_unavailable",
              artifacts: { state: "publisher_temporarily_unavailable" },
            }) }] };
          }
        }

        if (scenario === "batch_browser_sandbox") {
          // macOS keeps the app running the command from letting Chrome's helpers start (record 730).
          return { content: [{ type: "text", text: JSON.stringify({
            success: false, identifier: args.identifier, error_type: "browser_closed",
            artifacts: { state: "browser_closed", chrome_sandbox_blocked: true },
          }) }] };
        }

        if (scenario.startsWith("batch_browser_closed") && args.identifier.endsWith("/stuck")
            && (scenario.endsWith("_always") || !existsSync(`${logPath}.closed`))) {
          // The download browser went away under the paper (closed or killed); once, or every time (_always).
          writeFileSync(`${logPath}.closed`, "");
          return { content: [{ type: "text", text: JSON.stringify({
            success: false, identifier: args.identifier, error_type: "browser_closed", artifacts: { state: "browser_closed" },
          }) }] };
        }

        if (scenario === "batch_browser_driver_lost" && args.identifier.endsWith("/first")) {
          return { content: [{ type: "text", text: JSON.stringify({
            success: false, identifier: args.identifier, error_type: "browser_connection_lost",
            action: "review_browser", artifacts: { state: "browser_connection_lost" },
          }) }] };
        }

        if (scenario === "batch_browser_stopped_after_pdf" && args.identifier.endsWith("/first")) {
          // The PDF was saved, then the watchdog ended every browser call of this backend.
          return { content: [{ type: "text", text: JSON.stringify({
            success: true, identifier: args.identifier, doi: args.identifier, file: resultFile, source: resultSource,
            artifacts: { state: "pdf_response_captured", browser_stopped: true },
          }) }] };
        }

        if (scenario === "batch_browser_verification_timeout" && args.identifier.endsWith("/first")) {
          return { content: [{ type: "text", text: JSON.stringify({
            success: false, identifier: args.identifier, error_type: "download_timeout",
            artifacts: { state: "challenge_or_viewer_timeout" },
          }) }] };
        }

        if (scenario.startsWith("progress_")) {
          const token = extra._meta?.progressToken;
          const sendProgress = (progress, message, progressToken = token) =>
            extra.sendNotification({
              method: "notifications/progress",
              params: { progressToken, progress, message },
            });
          if (scenario === "progress_wrong_token") {
            await sendProgress(
              1,
              "school.stage:waiting_login",
              Number(token) + 100,
            );
          } else {
            for (const [revision, message] of [
              [1, "school.stage:opening_article"],
              [2, "school.stage:waiting_login"],
              [2, "school.stage:waiting_verification"],
              [3, "school.stage:waiting_login"],
              [4, "cookie=do-not-leak https://example.org/?token=private"],
              [5, "school.stage:unknown-cookie=do-not-leak"],
              [6, "school.stage:waiting_verification"],
              [7, "school.stage:fetching_pdf"],
            ]) {
              await sendProgress(revision, message);
            }
          }
          if (scenario === "progress_hang") await new Promise(() => {});
          if (scenario === "progress_heartbeat") {
            let revision = 8;
            setInterval(() => {
              void sendProgress(
                revision++,
                "school.stage:fetching_pdf",
              ).catch(() => {});
            }, 20);
            await new Promise(() => {});
          }
        }

        if (scenario === "download_hang" || scenario === "ignore_sigterm") {
          setInterval(() => {}, 60_000);
          await new Promise(() => {});
        }
        if (scenario === "download_is_error") {
          return {
            isError: true,
            content: [
              {
                type: "text",
                text: "token=do-not-leak https://publisher.example/file?secret=value",
              },
            ],
          };
        }
        if (scenario === "download_malformed") {
          return { content: [{ type: "text", text: "{not-json" }] };
        }
        if (scenario === "download_multiple_blocks") {
          return {
            content: [
              { type: "text", text: '{"success":true}' },
              { type: "text", text: '{"file":"/tmp/ambiguous.pdf"}' },
            ],
          };
        }
        if (scenario === "business_error") {
          return {
            content: [
              {
                type: "text",
                text: JSON.stringify({
                  success: false,
                  identifier: args.identifier,
                  doi: args.identifier,
                  reason:
                    "login required at https://publisher.example/login?token=do-not-leak",
                  error_type: "paywall",
                  action: "login_required",
                  agent_hint: "cookie=session-secret",
                }),
              },
            ],
          };
        }

        return {
          content: [
            {
              type: "text",
              text: JSON.stringify({
                success: true,
                identifier: args.identifier,
                doi: args.identifier,
                file: resultFile,
                source: resultSource,
                size_kb: 42,
              }),
            },
          ],
        };
      },
    );
  }

  if (scenario !== "missing_clear") {
    server.registerTool(
      "school_cache_clear",
      {
        description: "Fake school backend cache clear tool",
        inputSchema:
          scenario === "clear_without_identifier"
            ? {}
            : scenario === "clear_identifier_required"
              ? { identifier: z.string() }
              : { identifier: z.string().nullable().optional() },
      },
      async (args) => {
        log("call", { tool: "school_cache_clear", arguments: args });

        if (scenario === "clear_hang") {
          await new Promise(() => {});
        }
        if (scenario === "clear_is_error") {
          return {
            isError: true,
            content: [
              { type: "text", text: "cache clear failed token=do-not-leak" },
            ],
          };
        }
        if (scenario === "clear_malformed") {
          return { content: [{ type: "text", text: '{"cleared":"all"}' }] };
        }

        return {
          content: [
            {
              type: "text",
              text: JSON.stringify({
                cleared: scenario === "clear_zero" ? 0 : 1,
              }),
            },
          ],
        };
      },
    );
  }

  if (scenario.startsWith("batch")) {
    server.registerTool(
      "school_batch_progress",
      {
        description: "Fake batch progress tool",
        inputSchema: {
          batch_id: z.string(),
          total: z.number().int(),
          done: z.number().int(),
          succeeded: z.number().int(),
          failed: z.number().int(),
          current: z.string().optional(),
          finished: z.boolean().optional(),
          ...(scenario.endsWith("_phase") || scenario.endsWith("_lanes")
            ? { phase: z.string().optional(), channel: z.string().optional() } : {}),
          ...(scenario.endsWith("_lanes") ? { lanes: z.string().optional() } : {}),
          ...(scenario.endsWith("_later")
            ? { later: z.record(z.string(), z.union([z.number(), z.record(z.string(), z.array(z.string()))])).optional(),
              switch_to: z.string().optional() } : {}),
          ...(scenario.endsWith("_hourly") ? { hourly: z.array(z.object({ publisher: z.string(), until: z.number() })).optional() } : {}),
        },
      },
      async (args) => {
        log("call", { tool: "school_batch_progress", arguments: args });
        if (!args.finished) reportBesideDownload();
        return { content: [{ type: "text", text: JSON.stringify({ updated: true }) }] };
      },
    );
  }

  if (scenario.endsWith("_lanes")) {
    server.registerTool(
      "school_batch_papers",
      {
        description: "Fake batch papers tool",
        inputSchema: { batch_id: z.string(), folder: z.string(), papers: z.array(z.any()) },
      },
      async (args) => {
        log("call", { tool: "school_batch_papers", arguments: args });
        return { content: [{ type: "text", text: JSON.stringify({ updated: true }) }] };
      },
    );
  }

  const transport = new StdioServerTransport();
  await server.connect(transport);
}

async function runRawScenario(rawScenario) {
  let buffer = "";

  process.stdin.setEncoding("utf8");
  process.stdin.on("data", (chunk) => {
    buffer += chunk;
    while (buffer.includes("\n")) {
      const newline = buffer.indexOf("\n");
      const line = buffer.slice(0, newline).replace(/\r$/, "");
      buffer = buffer.slice(newline + 1);
      if (!line) continue;
      void handleRawMessage(JSON.parse(line));
    }
  });

  async function handleRawMessage(message) {
    if (message.method === "initialize") {
      if (rawScenario === "initialize_hang") {
        // Never answered; the process ends with its input (the tests hold the client's clock meanwhile).
        log("initialize");
        return;
      }
      writeResult(message.id, {
        protocolVersion: "2025-11-25",
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: "paper-search-school", version: "0.1.0" },
      });
      return;
    }

    if (message.method === "tools/list") {
      log("list", { cursor: message.params?.cursor ?? null });
      if (rawScenario === "tools_list_hang") return;
      if (
        rawScenario.startsWith("pagination") ||
        rawScenario === "paginated_tools"
      ) {
        const cursor = message.params?.cursor;
        if (rawScenario === "pagination_cycle") {
          writeResult(message.id, {
            tools: compatibleRawTools(),
            nextCursor: "repeat",
          });
        } else if (cursor === undefined) {
          writeResult(message.id, { tools: [], nextCursor: "download" });
        } else if (rawScenario === "pagination_hang") {
          return;
        } else if (cursor === "download") {
          writeResult(message.id, {
            tools: compatibleRawTools().slice(0, 1),
            nextCursor: "clear",
          });
        } else {
          writeResult(message.id, { tools: compatibleRawTools().slice(1) });
        }
        return;
      }
      if (rawScenario === "duplicate_tools") {
        writeResult(message.id, {
          tools: [...compatibleRawTools(), compatibleRawTools()[0]],
        });
        return;
      }
      writeResult(message.id, { tools: compatibleRawTools() }, () => {
        if (rawScenario === "exit_nonzero_after_list") {
          setTimeout(() => process.exit(17), 1);
        }
      });
    }
  }
}

function compatibleRawTools() {
  return [
    {
      name: "school_download",
      inputSchema: {
        type: "object",
        properties: {
          identifier: { type: "string" },
          output_dir: { anyOf: [{ type: "string" }, { type: "null" }] },
          scihub_enabled: {
            anyOf: [{ type: "boolean" }, { type: "null" }],
          },
          use_tor: { type: "boolean" },
          use_vpnsci: { type: "boolean" },
          bibtex: { type: "boolean" },
          strategy: { anyOf: [{ type: "string" }, { type: "null" }] },
        },
        required: ["identifier"],
      },
    },
    {
      name: "school_cache_clear",
      inputSchema: {
        type: "object",
        properties: {
          identifier: { anyOf: [{ type: "string" }, { type: "null" }] },
        },
      },
    },
  ];
}

function writeResult(id, result, callback) {
  process.stdout.write(
    `${JSON.stringify({ jsonrpc: "2.0", id, result })}\n`,
    callback,
  );
}

function delay(milliseconds) {
  return new Promise((resolvePromise) =>
    setTimeout(resolvePromise, milliseconds),
  );
}
