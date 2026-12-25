// spec/engine/index.md, "Story: Configure composable project modules"
import path from "node:path";
import { formatCliHelp, runCli } from "@autogtm/engine";
import { runConsoleCommand } from "./console.ts";
import { runDeployCommand } from "./deploy.ts";
import { defaultCliIo, type CliIo } from "./io.ts";

export { runConsoleCommand, type ConsoleCommandOptions } from "./console.ts";
export { runDeployCommand, type DeployCommandOptions, type DeploySummary } from "./deploy.ts";
export { defaultCliIo, type CliIo } from "./io.ts";

export interface AutoGtmCliOptions {
  readonly rootDir?: string;
  readonly io?: CliIo;
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly homeDir?: string;
  readonly fetchImpl?: typeof fetch;
}

const DEFAULT_ROOT_DIR = path.resolve(import.meta.dirname, "../../..");

export function formatAutoGtmHelp(): string {
  const base = formatCliHelp().trimEnd();
  return [
    base,
    "  console                   Start local loopback-only AutoGTM console (127.0.0.1)",
    "  deploy                    Plan, deploy, verify, or destroy via Alchemy v2 (alchemy.run.ts)",
    "",
  ].join("\n");
}

export async function runAutoGtmCli(
  argv: readonly string[],
  options: AutoGtmCliOptions = {},
): Promise<number> {
  const io = options.io ?? defaultCliIo;
  const rootDir = options.rootDir ?? DEFAULT_ROOT_DIR;
  const first = argv[0]?.toLowerCase();

  if (!first || first === "--help" || first === "-h" || first === "help") {
    io.writeOut(formatAutoGtmHelp());
    return 0;
  }

  if (first === "console") {
    return runConsoleCommand(argv.slice(1), {
      rootDir,
      ...(options.io ? { io: options.io } : {}),
      ...(options.env ? { env: options.env } : {}),
    });
  }

  if (first === "deploy") {
    return runDeployCommand(argv.slice(1), {
      rootDir,
      io,
      ...(options.env ? { env: options.env } : {}),
      ...(options.homeDir ? { homeDir: options.homeDir } : {}),
    });
  }

  const result = await runCli(argv, {
    stdout: io.writeOut,
    stderr: io.writeErr,
    ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}),
  });
  return result.exitCode;
}
