import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { createServer } from "vite";
import { resolveConsoleDbPath } from "./console-bridge.ts";
import { consolePlugin } from "./console-plugin.ts";
import { readWorkspaceMeta } from "./ledger-reader.ts";
import { operatorName, saveOperator } from "./operator.ts";

const USAGE = [
  "AutoGTM operator console, on this computer only. It never sends.",
  "",
  "Usage: pnpm console [--live] [--db PATH] [--port PORT] [--media-dir PATH] [--operator NAME]",
  "",
  "Options:",
  "  --live            Require a live ledger even when selecting a database explicitly",
  "  --db PATH         Select a ledger (defaults to AUTOGTM_DB or ~/.autogtm/live.sqlite)",
  "  --port PORT       Loopback port on 127.0.0.1 (defaults to AUTOGTM_CONSOLE_PORT or 4173)",
  "  --media-dir PATH  Optional media directory for digest-verified MP4 playback",
  "  --operator NAME   Your short name on every decision (defaults to AUTOGTM_OPERATOR or the name saved in Setup)",
  "  -h, --help        Show this message",
  "",
].join("\n");

function parsePort(raw: string | undefined): number {
  const candidate = raw ?? process.env.AUTOGTM_CONSOLE_PORT ?? "4173";
  const parsed = Number(candidate);
  if (!Number.isInteger(parsed) || parsed < 0 || parsed > 65535) {
    throw new Error(`Invalid port: ${candidate}`);
  }
  return parsed;
}

async function run() {
  const { values } = parseArgs({
    args: process.argv.slice(2),
    options: {
      live: { type: "boolean" },
      db: { type: "string" },
      port: { type: "string" },
      "media-dir": { type: "string" },
      operator: { type: "string" },
      help: { type: "boolean", short: "h" },
    },
    allowPositionals: false,
  });

  if (values.help) {
    process.stdout.write(USAGE);
    return;
  }

  const dbPath = resolveConsoleDbPath(values.db, Boolean(values.live));
  const port = parsePort(values.port);
  const meta = readWorkspaceMeta(dbPath);

  process.env.AUTOGTM_CONSOLE = "1";
  process.env.AUTOGTM_DB = dbPath;
  if (values.operator && !operatorName.test(values.operator)) {
    throw new Error("Use 2 to 64 lowercase letters, numbers or hyphens for --operator, starting with a letter");
  }
  if (values.operator) saveOperator({ dbPath }, values.operator);
  if (values["media-dir"]) process.env.AUTOGTM_MEDIA_DIR = values["media-dir"];

  const configFile = fileURLToPath(new URL("../vite.config.ts", import.meta.url));
  const root = fileURLToPath(new URL("..", import.meta.url));
  const server = await createServer({
    root,
    configFile,
    plugins: [consolePlugin()],
    clearScreen: false,
    logLevel: "warn",
    server: {
      host: "127.0.0.1",
      port,
      strictPort: Boolean(values.port),
    },
  });

  await server.listen();
  const resolvedAddress = server.httpServer?.address();
  const actualPort = typeof resolvedAddress === "object" && resolvedAddress ? resolvedAddress.port : port;
  const modeBanner = meta.mode.simulated ? "Practice ledger. Nothing is sent." : "Real ledger. Approvals only. Nothing is sent.";

  process.stdout.write(
    [
      "",
      `AutoGTM Operator Console ready at http://127.0.0.1:${actualPort}/`,
      `  Mode:     ${modeBanner}`,
      `  Ledger:   ${dbPath}`,
      `  Products: ${meta.productIds.length} (${meta.productIds.join(", ") || "none"})`,
      "  Safety:   This computer only. A person does the last click on every site.",
      "",
    ].join("\n"),
  );

  await new Promise<void>((resolveStop) => {
    const stop = () => {
      void server.close().finally(resolveStop);
    };
    process.once("SIGINT", stop);
    process.once("SIGTERM", stop);
  });
}

run().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(`AutoGTM console error: ${message}\n`);
  process.exitCode = 1;
});
