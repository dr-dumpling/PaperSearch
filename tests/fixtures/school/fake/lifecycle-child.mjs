import { appendFileSync } from "node:fs";

const logIndex = process.argv.indexOf("--log");
const logPath = logIndex >= 0 ? process.argv[logIndex + 1] : undefined;

// The handler is set before the start is logged: a test that sees the start may signal at once.
process.on("SIGTERM", () => {
  if (logPath) {
    appendFileSync(
      logPath,
      `${JSON.stringify({ event: "signal", signal: "SIGTERM" })}\n`,
      "utf8",
    );
  }
});

if (logPath) {
  appendFileSync(
    logPath,
    `${JSON.stringify({
      event: "start",
      pid: process.pid,
      dataDir: process.env.SCHOOL_DATA_DIR || null,
    })}\n`,
    "utf8",
  );
}

setInterval(() => {}, 60_000);
