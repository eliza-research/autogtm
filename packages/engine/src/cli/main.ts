// spec/engine/index.md, "Story: Configure composable project modules"
import { homedir } from "node:os";
import { join } from "node:path";
import type { JsonObject } from "../core/json.ts";
import type { ToolName } from "../core/types.ts";
import { defaultDbPath, openDatabase } from "../db/database.ts";
import { migrateToHomou } from "../db/migrate-to-homou.ts";
import { createEngine } from "../engine.ts";
import { getHomouStatus, startHomouServer } from "../homou/launcher.ts";
import { startMcpServer } from "../mcp/server.ts";
import { TOOL_DEFINITIONS } from "../tools/registry.ts";

export interface CliIo {
  stdout?: (chunk: string) => void;
  stderr?: (chunk: string) => void;
  fetchImpl?: typeof fetch;
  secretsPath?: string;
}

export interface CliRunResult {
  exitCode: number;
  output: string;
}

const NOUN_TO_TOOL: Readonly<Record<string, ToolName>> = Object.fromEntries(
  TOOL_DEFINITIONS.map((def) => [def.noun, def.name]),
);

const NOUN_HELP: Readonly<Record<string, string[]>> = {
  setup: [
    "gtm setup — Project init, Homou profile connect, Today standup, tracks/pipelines, modules, presets, MCP wiring",
    "",
    "Ops:",
    "  init                  Create a workspace (--name, --slug, --domain, --preset, [--homou-url], [--homou-token])",
    "  list                  List workspaces in gtm.sqlite",
    "  status | today        Daily summary line & live Homou Today status (--workspace-id, --pipeline-slug)",
    "  homou.connect         Attach Homou URL, profile dir, and encrypted API token (--workspace-id, --homou-url, [--homou-token])",
    "  homou.bootstrap       One-command Homou setup: ensure project, sync pipelines/segments, mint always_ask token, configure CF sync, print dual MCP",
    "  homou.status          Check live Homou health, projects/segments counts, MCP availability, and Cloudflare sync status",
    "  modules.enable        Enable optional module (--workspace-id, --module signals|content|claims|events|scoreboard|multi_pipeline|sync)",
    "  modules.disable       Disable optional module (--workspace-id, --module <name>)",
    "  preset.apply          Apply starter module preset (--workspace-id, --preset product|agency|job_search|creator|fundraise)",
    "  pipeline.upsert       Create or update a campaign track (--workspace-id, --slug, --name, --status active|paused, --goal, --stages)",
    "  pipeline.set_status   Pause or reactivate a track (--workspace-id, --slug, --status active|paused)",
    "  pipeline.list         List tracks in a project (--workspace-id, [--status active|paused])",
    "  connect               Print MCP configs for Claude Code, Codex, Cursor, Antigravity, ChatGPT (--client all|claude|codex|cursor|antigravity|chatgpt)",
  ],
  markets: [
    "gtm markets — Target segments (ICP slices / PMF wedges) & lifecycle (active|testing|paused|ignored) mirrored to Homou /segments, demand/AEO, scoreboards, Claims Register",
    "",
    "Ops:",
    "  segment.upsert        Create/update a segment (--workspace-id, --name, --pipeline-slug, --icp-summary, --status active|testing|paused|ignored, --notes)",
    "  segment.set_status    Set segment lifecycle status (--workspace-id, --id|--slug, --status active|testing|paused|ignored, [--reason])",
    "  segment.list          List segments (--workspace-id, [--pipeline-slug], [--status], [--include-ignored true|false])",
    "  demand.record         Record Stage-0 demand & AEO scores (--workspace-id, --slug|--segment-id, --demand-score, --aeo-score, --verdict)",
    "  claim.upsert          Add/update Say/Don't Say claim (--workspace-id, --code, --polarity say|dont_say|standing_answer|lesson, --text, [--pattern-regex])",
    "  claim.list            List claims (--workspace-id, [--polarity])",
    "  claim.delete          Soft-delete a claim (--workspace-id, --code|--id)",
    "  scoreboard.set        Save Go/No-Go scoreboard JSON (--workspace-id, --scoreboard '{...}')",
    "  scoreboard.get        Read current scoreboard (--workspace-id)",
  ],
  crm: [
    "gtm crm — Homou-backed canonical orgs, contacts, multi-track deals, entity_links workbook & FTS5 search",
    "",
    "Ops:",
    "  org.upsert | org.list | org.get",
    "  contact.upsert | contact.list | contact.get",
    "  entry.upsert | entry.set_stage | entry.advance",
    "  workbook.query | import.json | search",
  ],
  enrich: [
    "gtm enrich — Free-first waterfall enrichment (Cache -> RepoCsv -> PublicDnsMx -> AgentResearch -> ByokApi)",
    "",
    "Ops:",
    "  preview               Mandatory cost preview before any paid BYOK run (--workspace-id, --tier, --provider, --count, --free-exhausted)",
    "  run                   Execute enrichment tier & write back to Homou (--workspace-id, --tier, --provider, --contact-id, --free-exhausted, --previewed, --fields '{...}')",
    "  list                  List enrichment runs and total spend (--workspace-id)",
  ],
  signals: [
    "gtm signals — Live intent triggers, switching-pain monitors & T-21d event/CfP deadlines",
    "",
    "Ops:",
    "  record | list | dismiss | stage_draft | event.upsert",
  ],
  outreach: [
    "gtm outreach — Claims-linted drafting, human-signed approvals, Homou approval staging & dispatch checks (armed=false default)",
    "",
    "Ops:",
    "  draft.stage | draft.stage_homou | draft.edit | draft.approve | draft.hold | draft.skip | draft.list | dispatch.check",
  ],
  inbox: [
    "gtm inbox — Multichannel reply triage, LiveReply vs OOO wave guard & sticky global STOP fences mirrored to Homou",
    "",
    "Ops:",
    "  ingest | list | reply.stage | stop.add",
  ],
  content: [
    "gtm content — Multi-platform editorial calendar, Claims linting, Standing Answers & engager promotion",
    "",
    "Ops:",
    "  upsert | list | standing.upsert | standing.list | engager.promote",
  ],
  sync: [
    "gtm sync — Cloudflare multiplayer auto-sync (https://autogtm.xyz default), HLC pull materializer, WS watch & remote Claim Leases",
    "",
    "Ops:",
    "  config | share | join | push | pull | watch | lease.acquire | lease.renew | lease.release | status",
  ],
  homou: [
    "gtm homou — Homou lifecycle, one-command bootstrap, status check, and guarded /api/* bridge",
    "",
    "Ops:",
    "  status                Check Homou health, version, projects/segments count, MCP, and Cloudflare sync (--homou-url http://127.0.0.1:4747)",
    "  bootstrap             Ensure project, sync pipelines & segments, create encrypted hm_live_* token (always_ask), configure CF sync, print MCP setup",
    "                        (--workspace-id <slug> [--homou-url http://127.0.0.1:4747] [--sync-url https://autogtm.xyz])",
    "  start                 Launch local Homou server from detected HOMOU_DIR / ../homou ([--port 4747] [--data-dir ~/.homou/default])",
    "  call                  Guarded /api/* request (--method GET|POST|PATCH|PUT|DELETE --path /api/... [--body '{...}'])",
    "",
    "Note: For full 15-tool native CRM/projects/segments MCP access (`homou_projects_segments`), run `homou mcp` alongside `gtm mcp` (see `gtm setup connect --client all`).",
  ],
};

export function formatNounHelp(noun: string): string | null {
  const lines = NOUN_HELP[noun.toLowerCase()];
  if (!lines) {
    return null;
  }
  return `${lines.join("\n")}\n`;
}

export function formatCliHelp(): string {
  const lines = [
    "AutoGTM v2 — Thin Agentic GTM OS + HomouBridge",
    "",
    "Usage:",
    "  gtm <noun> <op> [--flag value] [--db path] [--json]",
    "  gtm homou <domain> <op> [--workspace-id slug] [--homou-url url]",
    "  gtm <noun> --help",
    "",
    "9 Orthogonal GTM Domain Nouns:",
    "  setup      init | list | status | today | homou.connect | modules.enable | modules.disable | preset.apply | pipeline.* | connect",
    "  markets    segment.upsert | segment.set_status | segment.list | demand.record | claim.upsert | claim.list | claim.delete | scoreboard.*",
    "  crm        org.* | contact.* | entry.* | workbook.query | import.json | search",
    "  enrich     preview | run | list",
    "  signals    record | list | dismiss | stage_draft | event.upsert",
    "  outreach   draft.stage | draft.stage_homou | draft.edit | draft.approve | draft.hold | draft.skip | draft.list | dispatch.check",
    "  inbox      ingest | list | reply.stage | stop.add",
    "  content    upsert | list | standing.upsert | standing.list | engager.promote",
    "  sync       config | share | join | push | pull | watch | lease.acquire | lease.renew | lease.release | status",
    "",
    "Homou Lifecycle & Guarded Bridge (native 15-tool CRM/projects/segments MCP runs via `homou mcp`):",
    "  homou      status | bootstrap | start | call",
    "",
    "Runtime Commands:",
    "  mcp                       Start AutoGTM stdio JSON-RPC 2.0 MCP server (10 tools: 9 gtm_* + homou_call)",
    "  connect                   Print dual Homou + AutoGTM MCP configs (Claude Code / Codex / Cursor / Antigravity / ChatGPT)",
    "  migrate-homou             Zero-loss read-only migration from ~/.autogtm/v2.sqlite to ~/.autogtm/gtm.sqlite + Homou",
    "  --help                    Show this help message (or: gtm <noun> --help)",
  ];
  return `${lines.join("\n")}\n`;
}

function coerceScalar(raw: string): unknown {
  if (raw === "true") return true;
  if (raw === "false") return false;
  if (/^-?\d+$/.test(raw)) {
    const parsed = Number(raw);
    if (Number.isSafeInteger(parsed)) return parsed;
  }
  if ((raw.startsWith("{") && raw.endsWith("}")) || (raw.startsWith("[") && raw.endsWith("]"))) {
    try {
      return JSON.parse(raw);
    } catch {
      return raw;
    }
  }
  return raw;
}

function parseArgv(argv: readonly string[]): {
  positionals: string[];
  flags: JsonObject;
  dbPath?: string;
  asJson: boolean;
  help: boolean;
} {
  const positionals: string[] = [];
  const flags: JsonObject = {};
  let dbPath: string | undefined;
  let asJson = false;
  let help = false;

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i] ?? "";
    if (token === "--help" || token === "-h") {
      help = true;
      continue;
    }
    if (token === "--json") {
      asJson = true;
      continue;
    }
    if (token.startsWith("--")) {
      const stripped = token.slice(2);
      const eqIdx = stripped.indexOf("=");
      let key: string;
      let val: unknown;
      if (eqIdx >= 0) {
        key = stripped.slice(0, eqIdx).replaceAll("-", "_");
        val = coerceScalar(stripped.slice(eqIdx + 1));
      } else {
        key = stripped.replaceAll("-", "_");
        const next = argv[i + 1];
        if (next !== undefined && !next.startsWith("--")) {
          val = coerceScalar(next);
          i += 1;
        } else {
          val = true;
        }
      }
      if (key === "db" && typeof val === "string") {
        dbPath = val;
      } else {
        flags[key] = val;
      }
      continue;
    }
    positionals.push(token);
  }

  return { positionals, flags, ...(dbPath ? { dbPath } : {}), asJson, help };
}

export async function runCli(argv: readonly string[], io: CliIo = {}): Promise<CliRunResult> {
  const writeOut = io.stdout ?? ((chunk: string) => { process.stdout.write(chunk); });
  const writeErr = io.stderr ?? ((chunk: string) => { process.stderr.write(chunk); });
  const parsed = parseArgv(argv);

  if (parsed.positionals.length === 0) {
    const text = formatCliHelp();
    writeOut(text);
    return { exitCode: 0, output: text };
  }

  const command = (parsed.positionals[0] ?? "").toLowerCase();
  if (parsed.help) {
    const nounText = formatNounHelp(command);
    const text = nounText ?? formatCliHelp();
    writeOut(text);
    return { exitCode: 0, output: text };
  }
  const dbTarget = parsed.dbPath ?? defaultDbPath();

  if (command === "migrate-homou") {
    const sourceDbPath =
      (typeof parsed.flags["source"] === "string" ? parsed.flags["source"] : undefined) ??
      (typeof parsed.flags["from"] === "string" ? parsed.flags["from"] : undefined) ??
      join(homedir(), ".autogtm", "v2.sqlite");
    const targetDbPath =
      (typeof parsed.flags["target"] === "string" ? parsed.flags["target"] : undefined) ?? dbTarget;
    const workspaceSlug =
      typeof parsed.flags["workspace"] === "string"
        ? parsed.flags["workspace"]
        : typeof parsed.flags["workspace_id"] === "string"
          ? parsed.flags["workspace_id"]
          : undefined;
    const homouUrl = typeof parsed.flags["homou_url"] === "string" ? parsed.flags["homou_url"] : undefined;
    const homouToken = typeof parsed.flags["homou_token"] === "string" ? parsed.flags["homou_token"] : undefined;
    const report = await migrateToHomou({
      sourceDbPath,
      targetDbPath,
      dryRun: parsed.flags["dry_run"] === true,
      ...(workspaceSlug ? { workspaceSlug } : {}),
      ...(homouUrl ? { homouUrl } : {}),
      ...(homouToken ? { homouToken } : {}),
      ...(io.fetchImpl ? { fetchImpl: io.fetchImpl } : {}),
    });
    const out = `${JSON.stringify(report, null, 2)}\n`;
    writeOut(out);
    return { exitCode: 0, output: out };
  }

  const db = openDatabase(dbTarget);
  const engine = createEngine(db, {
    ...(io.fetchImpl ? { fetchImpl: io.fetchImpl } : {}),
    ...(io.secretsPath ? { secretsPath: io.secretsPath } : {}),
  });

  try {
    if (command === "mcp") {
      await startMcpServer(engine);
      return { exitCode: 0, output: "" };
    }

    if (command === "connect") {
      const response = await engine.execute("gtm_setup", { op: "connect", ...parsed.flags });
      const out = `${JSON.stringify(response, null, 2)}\n`;
      writeOut(out);
      return { exitCode: response.ok ? 0 : 1, output: out };
    }

    if (command === "homou") {
      const subOp = (parsed.positionals[1] ?? "").toLowerCase();
      if (subOp === "status") {
        const homouUrl =
          typeof parsed.flags["homou_url"] === "string"
            ? parsed.flags["homou_url"]
            : typeof parsed.flags["url"] === "string"
              ? parsed.flags["url"]
              : undefined;
        const homouDir = typeof parsed.flags["homou_dir"] === "string" ? parsed.flags["homou_dir"] : undefined;
        const report = await getHomouStatus({
          ...(homouUrl ? { homouUrl } : {}),
          ...(homouDir ? { homouDir } : {}),
          ...(io.fetchImpl ? { fetchImpl: io.fetchImpl } : {}),
        });
        const out = `${JSON.stringify({ ok: true, tool: "homou_call", op: "status", data: report }, null, 2)}\n`;
        writeOut(out);
        return { exitCode: report.running ? 0 : 1, output: out };
      }
      if (subOp === "start") {
        const port = typeof parsed.flags["port"] === "number" ? parsed.flags["port"] : undefined;
        const dataDir = typeof parsed.flags["data_dir"] === "string" ? parsed.flags["data_dir"] : undefined;
        const homouDir = typeof parsed.flags["homou_dir"] === "string" ? parsed.flags["homou_dir"] : undefined;
        const report = startHomouServer({
          ...(port !== undefined ? { port } : {}),
          ...(dataDir ? { dataDir } : {}),
          ...(homouDir ? { homouDir } : {}),
        });
        const out = `${JSON.stringify({ ok: report.started, tool: "homou_call", op: "start", data: report }, null, 2)}\n`;
        if (report.started) {
          writeOut(out);
          return { exitCode: 0, output: out };
        }
        writeErr(out);
        return { exitCode: 1, output: out };
      }
      if (subOp === "bootstrap") {
        const response = await engine.execute("gtm_setup", {
          ...parsed.flags,
          op: "homou.bootstrap",
          ...(parsed.dbPath ? { db: parsed.dbPath } : {}),
        });
        const out = `${JSON.stringify(response, null, 2)}\n`;
        if (response.ok) {
          writeOut(out);
          return { exitCode: 0, output: out };
        }
        writeErr(out);
        return { exitCode: 1, output: out };
      }
      const response = await engine.execute("homou_call", parsed.flags);
      const out = `${JSON.stringify(response, null, 2)}\n`;
      if (response.ok) {
        writeOut(out);
        return { exitCode: 0, output: out };
      }
      writeErr(out);
      return { exitCode: 1, output: out };
    }

    const toolName = NOUN_TO_TOOL[command];
    if (!toolName) {
      const msg = `Unknown command "${command}". Run "gtm --help" for available commands.\n`;
      writeErr(msg);
      return { exitCode: 1, output: msg };
    }

    const op = parsed.positionals[1] ?? (typeof parsed.flags["op"] === "string" ? parsed.flags["op"] : "status");
    const toolArgs: JsonObject = { ...parsed.flags, op };

    if (command === "sync" && op === "join") {
      if (parsed.positionals[2] && !toolArgs["project_id"]) {
        toolArgs["project_id"] = parsed.positionals[2];
      }
      if (parsed.positionals[3] && !toolArgs["secret_key"]) {
        toolArgs["secret_key"] = parsed.positionals[3];
      }
    }

    const response = await engine.execute(toolName, toolArgs);
    const out = `${JSON.stringify(response, null, 2)}\n`;
    if (response.ok) {
      writeOut(out);
      return { exitCode: 0, output: out };
    }
    writeErr(out);
    return { exitCode: 1, output: out };
  } finally {
    engine.close();
  }
}
