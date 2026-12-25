import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { defaultCliIo, type CliIo } from "./io.ts";

export interface ConsoleCommandOptions {
  readonly rootDir: string;
  readonly io?: CliIo;
  readonly env?: Readonly<Record<string, string | undefined>>;
}

const CONSOLE_HELP = [
  "Usage: gtm console [--db <path>] [--port <number>] [--seed-demo]",
  "",
  "Start the local loopback-only AutoGTM v2 console server (127.0.0.1).",
  "",
  "Options:",
  "      --db <path>     SQLite database file path",
  "  -p, --port <number> Port number on 127.0.0.1 (default: 4310)",
  "      --seed-demo     Seed demo workspaces on startup",
  "  -h, --help          Show this help",
  "",
].join("\n");

export async function runConsoleCommand(
  argv: readonly string[],
  options: ConsoleCommandOptions,
): Promise<number> {
  const io = options.io ?? defaultCliIo;
  const env = options.env ?? process.env;

  let parsed: ReturnType<typeof parseArgs>;
  try {
    parsed = parseArgs({
      args: [...argv],
      allowPositionals: true,
      strict: true,
      options: {
        db: { type: "string" },
        port: { type: "string", short: "p" },
        "seed-demo": { type: "boolean", default: false },
        help: { type: "boolean", short: "h", default: false },
      },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    io.writeErr(`${message}\n`);
    return 2;
  }

  if (parsed.values.help === true) {
    io.writeOut(CONSOLE_HELP);
    return 0;
  }

  if (parsed.positionals.length > 0) {
    io.writeErr(`Unexpected argument "${parsed.positionals[0]}" for console.\n`);
    return 2;
  }

  const portRaw = typeof parsed.values.port === "string" ? parsed.values.port.trim() : undefined;
  if (portRaw !== undefined) {
    const portNum = Number(portRaw);
    if (!Number.isInteger(portNum) || portNum < 0 || portNum > 65535) {
      io.writeErr(`Invalid --port "${portRaw}". Expected an integer between 0 and 65535.\n`);
      return 2;
    }
  }

  const dbPath = typeof parsed.values.db === "string" ? parsed.values.db.trim() : undefined;
  if (dbPath !== undefined && dbPath.length === 0) {
    io.writeErr("Flag --db requires a non-empty path.\n");
    return 2;
  }

  const consoleScript = path.join(options.rootDir, "apps", "app", "server", "console.ts");
  if (!fs.existsSync(consoleScript)) {
    io.writeErr(`Console server entry not found at ${consoleScript}.\n`);
    return 1;
  }

  const args = [consoleScript];
  if (dbPath !== undefined) args.push("--db", dbPath);
  if (portRaw !== undefined) args.push("--port", portRaw);
  if (parsed.values["seed-demo"] === true) args.push("--seed-demo");

  return new Promise<number>((resolve) => {
    const capture = options.io !== undefined;
    const child = spawn(process.execPath, args, {
      cwd: options.rootDir,
      env: { ...env },
      stdio: capture ? ["ignore", "pipe", "pipe"] : "inherit",
    });

    if (capture) {
      child.stdout?.setEncoding("utf8");
      child.stderr?.setEncoding("utf8");
      child.stdout?.on("data", (chunk: string) => {
        io.writeOut(chunk);
      });
      child.stderr?.on("data", (chunk: string) => {
        io.writeErr(chunk);
      });
    }

    const onSigint = () => {
      child.kill("SIGINT");
    };
    const onSigterm = () => {
      child.kill("SIGTERM");
    };
    process.on("SIGINT", onSigint);
    process.on("SIGTERM", onSigterm);

    const cleanup = () => {
      process.off("SIGINT", onSigint);
      process.off("SIGTERM", onSigterm);
    };

    child.once("error", (error) => {
      cleanup();
      io.writeErr(`Failed to start console server: ${error.message}\n`);
      resolve(1);
    });
    child.once("close", (code) => {
      cleanup();
      resolve(code ?? 1);
    });
  });
}
