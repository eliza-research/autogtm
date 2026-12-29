import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseArgs, stripVTControlCharacters } from "node:util";
import {
  resolveStage,
  verifyDeploymentEndpoints,
  type DeploymentReceipt,
  type StageTarget,
} from "vibestack/alchemy";
import { SYNC_SERVICE_CHECK } from "@autogtm/engine";
import { defaultCliIo, type CliIo } from "./io.ts";

export interface DeployCommandOptions {
  readonly rootDir: string;
  readonly io?: CliIo;
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly homeDir?: string;
}

export interface DeploySummary {
  readonly action: "plan" | "deploy" | "destroy";
  readonly mode: "alchemy" | "offline-dry-run" | "verify";
  readonly stage: StageTarget["stage"];
  readonly stageKind: StageTarget["kind"];
  readonly config: string;
  readonly command?: readonly string[];
  readonly exitCode: number;
  readonly url?: string;
  readonly receipt?: DeploymentReceipt;
  readonly output?: string;
  readonly hint?: string;
}

const MAX_SUMMARY_OUTPUT = 8192;

const DEPLOY_HELP = [
  "Usage: gtm deploy [--stage <name>] [--dry-run] [--verify] [--destroy [--confirm <stage>]] [--url <url>] [--json]",
  "",
  "Plan, deploy, verify, or destroy the AutoGTM Cloudflare stack via Alchemy v2 (alchemy.run.ts).",
  "",
  "Options:",
  "  -s, --stage <name>  Target stage (default: dev_<user>_<worktree>)",
  "      --dry-run       Run an Alchemy v2 plan without modifying Cloudflare resources",
  "      --verify        Probe the deployed URL (or explicit --url)",
  "      --destroy       Destroy the target stage",
  "      --confirm       The name of the stage again. Production is not destroyed without it",
  "      --url <url>     Explicit URL to probe with --verify",
  "      --json          Emit structured JSON output",
  "  -h, --help          Show this help",
  "",
].join("\n");

function isAppUrl(candidate: string): boolean {
  return !candidate.includes("alchemy.run")
    && !candidate.includes("cloudflare.com/client/v4")
    && !candidate.includes("dash.cloudflare.com");
}

function extractDeployedUrl(output: string): string | undefined {
  const clean = stripVTControlCharacters(output);
  for (const line of clean.split(/\r?\n/).toReversed()) {
    const trimmed = line.trim();
    if (!trimmed.startsWith("{")) continue;
    try {
      const parsed: unknown = JSON.parse(trimmed);
      if (
        typeof parsed === "object"
        && parsed !== null
        && "url" in parsed
        && typeof parsed.url === "string"
        && /^https?:\/\//.test(parsed.url)
        && isAppUrl(parsed.url)
      ) {
        return parsed.url;
      }
    } catch {
      continue;
    }
  }
  const matches = clean.match(/https?:\/\/[^\s"'<>]+/g);
  if (!matches) return undefined;
  for (const candidate of matches.toReversed()) {
    const cleaned = candidate.replace(/[.,);\]}]+$/, "");
    if (isAppUrl(cleaned)) return cleaned;
  }
  return undefined;
}

function summarizeOutput(output: string): string | undefined {
  const clean = stripVTControlCharacters(output).trim();
  if (clean.length === 0) return undefined;
  return clean.length > MAX_SUMMARY_OUTPUT ? clean.slice(-MAX_SUMMARY_OUTPUT) : clean;
}

function findAlchemyBin(rootDir: string): string | undefined {
  const binName = process.platform === "win32" ? "alchemy.cmd" : "alchemy";
  for (let dir = path.resolve(rootDir); ; ) {
    const candidate = path.join(dir, "node_modules", ".bin", binName);
    if (fs.existsSync(candidate)) return candidate;
    const parent = path.dirname(dir);
    if (parent === dir) return undefined;
    dir = parent;
  }
}

function hasCloudflareCredentials(
  env: Readonly<Record<string, string | undefined>>,
  homeDir: string,
): boolean {
  if (typeof env.CLOUDFLARE_API_TOKEN === "string" && env.CLOUDFLARE_API_TOKEN.trim().length > 0) {
    return true;
  }
  const profilePath = path.join(homeDir, ".alchemy", "profiles.json");
  if (!fs.existsSync(profilePath)) return false;
  try {
    const raw = fs.readFileSync(profilePath, "utf8");
    return /cloudflare/i.test(raw);
  } catch {
    return false;
  }
}

async function spawnAlchemy(
  binPath: string,
  args: readonly string[],
  cwd: string,
  env: Readonly<Record<string, string | undefined>>,
  io: CliIo,
  options: { readonly capture: boolean; readonly tee: boolean },
): Promise<{ readonly exitCode: number; readonly output: string; readonly error?: Error }> {
  return new Promise((resolve) => {
    const child = spawn(binPath, [...args], {
      cwd,
      env: { ...env, ALCHEMY_FAST_DISTILLED: "1" },
      stdio: options.capture ? ["ignore", "pipe", "pipe"] : "inherit",
      ...(process.platform === "win32" ? { shell: true } : {}),
    });
    const chunks: string[] = [];
    if (options.capture) {
      child.stdout?.setEncoding("utf8");
      child.stderr?.setEncoding("utf8");
      child.stdout?.on("data", (chunk: string) => {
        chunks.push(chunk);
        if (options.tee) io.writeOut(chunk);
      });
      child.stderr?.on("data", (chunk: string) => {
        chunks.push(chunk);
        if (options.tee) io.writeErr(chunk);
      });
    }
    child.once("error", (error) => {
      resolve({ exitCode: 1, output: chunks.join(""), error });
    });
    child.once("close", (code) => {
      resolve({ exitCode: code ?? 1, output: chunks.join("") });
    });
  });
}

function emitError(io: CliIo, json: boolean, message: string, data?: DeploySummary): void {
  if (json) {
    io.writeOut(`${JSON.stringify({ ok: false, command: "deploy", error: message, ...(data ? { data } : {}) }, null, 2)}\n`);
    return;
  }
  io.writeErr(`${message}\n`);
}

function emitSuccess(io: CliIo, json: boolean, data: DeploySummary, lines: readonly string[]): void {
  if (json) {
    io.writeOut(`${JSON.stringify({ ok: true, command: "deploy", data }, null, 2)}\n`);
    return;
  }
  for (const line of lines) {
    io.writeOut(`${line}\n`);
  }
}

export async function runDeployCommand(
  argv: readonly string[],
  options: DeployCommandOptions,
): Promise<number> {
  const io = options.io ?? defaultCliIo;
  const env = options.env ?? process.env;
  const homeDir = options.homeDir ?? os.homedir();
  const wantsJson = argv.includes("--json");

  let parsed: ReturnType<typeof parseArgs>;
  try {
    parsed = parseArgs({
      args: [...argv],
      allowPositionals: true,
      strict: true,
      options: {
        stage: { type: "string", short: "s" },
        "dry-run": { type: "boolean", default: false },
        verify: { type: "boolean", default: false },
        destroy: { type: "boolean", default: false },
        confirm: { type: "string" },
        url: { type: "string" },
        json: { type: "boolean", default: false },
        help: { type: "boolean", short: "h", default: false },
      },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    emitError(io, wantsJson, message);
    return 2;
  }

  const stage = typeof parsed.values.stage === "string" ? parsed.values.stage : undefined;
  const dryRun = parsed.values["dry-run"] === true;
  const verify = parsed.values.verify === true;
  const destroy = parsed.values.destroy === true;
  const url = typeof parsed.values.url === "string" ? parsed.values.url : undefined;
  const json = parsed.values.json === true;
  const help = parsed.values.help === true;

  if (help) {
    io.writeOut(DEPLOY_HELP);
    return 0;
  }

  if (parsed.positionals.length > 0) {
    emitError(io, json, `Unexpected argument "${parsed.positionals[0]}". Use --stage <name> to select a stage.`);
    return 2;
  }
  if (dryRun && destroy) {
    emitError(io, json, "Cannot combine --dry-run and --destroy.");
    return 2;
  }
  if (verify && (dryRun || destroy)) {
    emitError(io, json, "Cannot combine --verify with --dry-run or --destroy.");
    return 2;
  }
  if (parsed.values.confirm !== undefined && !destroy) {
    emitError(io, json, "Flag --confirm requires --destroy.");
    return 2;
  }
  if (url !== undefined && !verify) {
    emitError(io, json, "Flag --url requires --verify.");
    return 2;
  }
  if (stage !== undefined && stage.trim().length === 0) {
    emitError(io, json, "Flag --stage requires a non-empty stage name.");
    return 2;
  }
  if (url !== undefined && url.trim().length === 0) {
    emitError(io, json, "Flag --url requires a non-empty URL.");
    return 2;
  }

  const configPath = path.join(options.rootDir, "alchemy.run.ts");
  const configRel = path.relative(options.rootDir, configPath) || "alchemy.run.ts";
  const target = resolveStage({ stage, cwd: options.rootDir, env });
  if (destroy && target.kind === "production" && parsed.values.confirm !== target.stage) {
    const command = `gtm deploy --destroy --stage ${target.stage} --confirm ${target.stage}`;
    emitError(io, json, `This takes down the live sync server that shared projects use. Nothing was done. To do it: ${command}`);
    return 2;
  }

  if (verify && url) {
    const receipt = await verifyDeploymentEndpoints(
      url,
      [SYNC_SERVICE_CHECK],
      { throwOnFailure: false },
    );
    const data: DeploySummary = {
      action: "deploy",
      mode: "verify",
      stage: target.stage,
      stageKind: target.kind,
      config: configRel,
      exitCode: receipt.ok ? 0 : 1,
      url,
      receipt,
    };
    if (!receipt.ok) {
      emitError(io, json, `Verification failed for ${url}.`, data);
      return 1;
    }
    emitSuccess(io, json, data, [
      `✓ verified ${url} (${String(receipt.probes.length)}/${String(receipt.probes.length)} probes)`,
    ]);
    return 0;
  }

  if (!fs.existsSync(configPath)) {
    emitError(io, json, `No alchemy.run.ts found in ${options.rootDir}.`);
    return 1;
  }

  const alchemyBin = findAlchemyBin(options.rootDir);
  if (!alchemyBin) {
    emitError(io, json, "alchemy binary not found in node_modules/.bin. Run pnpm install.");
    return 1;
  }

  const action: DeploySummary["action"] = dryRun ? "plan" : destroy ? "destroy" : "deploy";
  const args = [
    "--fast-distilled",
    action,
    "--stage",
    target.stage,
    "--config",
    configPath,
    ...(action === "plan" ? ["--no-input"] : ["--yes", "--no-input"]),
    ...(json ? ["--log-format", "json"] : []),
  ];

  if (action === "plan" && !hasCloudflareCredentials(env, homeDir)) {
    const hint = "Set CLOUDFLARE_API_TOKEN or run `alchemy profile edit --add Cloudflare` for a live Alchemy plan.";
    const data: DeploySummary = {
      action: "plan",
      mode: "offline-dry-run",
      stage: target.stage,
      stageKind: target.kind,
      config: configRel,
      command: [alchemyBin, ...args],
      exitCode: 0,
      hint,
    };
    emitSuccess(io, json, data, [
      `✓ dry-run plan ${target.stage} (${configRel})`,
      `  command: alchemy ${args.join(" ")}`,
      `  note: ${hint}`,
    ]);
    return 0;
  }

  const capture = json || (verify && action === "deploy");
  const result = await spawnAlchemy(alchemyBin, args, options.rootDir, env, io, {
    capture,
    tee: capture && !json,
  });

  if (result.error) {
    emitError(io, json, result.error.message);
    return 1;
  }

  const detectedUrl = extractDeployedUrl(result.output);
  const output = capture ? summarizeOutput(result.output) : undefined;

  if (result.exitCode !== 0) {
    const data: DeploySummary = {
      action,
      mode: "alchemy",
      stage: target.stage,
      stageKind: target.kind,
      config: configRel,
      command: [alchemyBin, ...args],
      exitCode: result.exitCode,
      ...(detectedUrl ? { url: detectedUrl } : {}),
      ...(output ? { output } : {}),
    };
    emitError(io, json, `alchemy ${action} for stage "${target.stage}" exited with code ${String(result.exitCode)}.`, data);
    return result.exitCode;
  }

  let receipt: DeploymentReceipt | undefined;
  if (verify && action === "deploy") {
    if (!detectedUrl) {
      emitError(io, json, "No deployed URL found: pass --url <url>.");
      return 1;
    }
    receipt = await verifyDeploymentEndpoints(
      detectedUrl,
      [SYNC_SERVICE_CHECK],
      { throwOnFailure: false },
    );
  }

  const data: DeploySummary = {
    action,
    mode: "alchemy",
    stage: target.stage,
    stageKind: target.kind,
    config: configRel,
    command: [alchemyBin, ...args],
    exitCode: result.exitCode,
    ...(detectedUrl ? { url: detectedUrl } : {}),
    ...(receipt ? { receipt } : {}),
    ...(action === "plan" && output ? { output } : {}),
  };

  if (receipt && !receipt.ok) {
    emitError(io, json, `Verification failed for ${detectedUrl ?? "deployment"}.`, data);
    return 1;
  }

  emitSuccess(io, json, data, [
    `✓ ${action} ${target.stage}${detectedUrl ? ` ${detectedUrl}` : ""}`,
  ]);
  return 0;
}
