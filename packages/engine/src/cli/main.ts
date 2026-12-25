// spec/engine/index.md, "Story: Configure composable project modules"
import type { JsonObject } from "../core/json.ts";
import type { ToolName } from "../core/types.ts";
import { defaultDbPath, openDatabase } from "../db/database.ts";
import { ingestRealProjects } from "../db/ingest-repos.ts";
import type { IngestRealProjectsOptions } from "../db/ingest-repos.ts";
import { migrateV1Database } from "../db/migrate-v1.ts";
import { seedDemoWorkspace } from "../db/seed-demo.ts";
import { createEngine } from "../engine.ts";
import { startMcpServer } from "../mcp/server.ts";
import { TOOL_DEFINITIONS } from "../tools/registry.ts";

export interface CliIo {
  stdout?: (chunk: string) => void;
  stderr?: (chunk: string) => void;
  fetchImpl?: typeof fetch;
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
    "gtm setup — Project init, Today standup, tracks/pipelines, modules, presets, MCP wiring",
    "",
    "Ops:",
    "  init                  Create a workspace (--name, --slug, --domain, --preset)",
    "  list                  List workspaces in SQLite",
    "  status | today        Daily summary line & counts (--workspace-id, --pipeline-slug)",
    "  modules.enable        Enable optional module (--workspace-id, --module signals|content|claims|events|scoreboard|multi_pipeline|sync)",
    "  modules.disable       Disable optional module (--workspace-id, --module <name>)",
    "  preset.apply          Apply starter module preset (--workspace-id, --preset product|agency|job_search|creator|fundraise)",
    "  pipeline.upsert       Create or update a campaign track (--workspace-id, --slug, --name, --status active|paused, --goal, --stages)",
    "  pipeline.set_status   Pause or reactivate a track (--workspace-id, --slug, --status active|paused)",
    "  pipeline.list         List tracks in a project (--workspace-id, [--status active|paused])",
    "  connect               Print MCP configs for Claude Code, Codex, Cursor, Antigravity, ChatGPT (--client all|claude|codex|cursor|antigravity|chatgpt)",
    "",
    "Examples:",
    '  gtm setup today --workspace-id alpha-compute',
    '  gtm setup pipeline.upsert --workspace-id alpha-compute --slug capital --name "Capital" --goal "Close infra investors"',
    '  gtm setup pipeline.set_status --workspace-id alpha-compute --slug capital --status paused',
    '  gtm setup connect --client all',
  ],
  markets: [
    "gtm markets — Market segments & lifecycle (active|testing|paused|ignored), demand/AEO, scoreboards, Claims Register",
    "",
    "Ops:",
    "  segment.upsert        Create/update a market (--workspace-id, --name, --pipeline-slug, --icp-summary, --status active|testing|paused|ignored, --notes)",
    "  segment.set_status    Set market lifecycle status (--workspace-id, --id|--slug, --status active|testing|paused|ignored, [--reason])",
    "  segment.list          List markets (--workspace-id, [--pipeline-slug], [--status], [--include-ignored true|false])",
    "  demand.record         Record Stage-0 demand & AEO scores (--workspace-id, --slug|--segment-id, --demand-score, --aeo-score, --verdict)",
    "  claim.upsert          Add/update Say/Don't Say claim (--workspace-id, --code, --polarity say|dont_say|standing_answer|lesson, --text, [--pattern-regex])",
    "  claim.list            List claims (--workspace-id, [--polarity])",
    "  claim.delete          Soft-delete a claim (--workspace-id, --code|--id)",
    "  scoreboard.set        Save Go/No-Go scoreboard JSON (--workspace-id, --scoreboard '{...}')",
    "  scoreboard.get        Read current scoreboard (--workspace-id)",
    "",
    "Examples:",
    '  gtm markets segment.set_status --workspace-id alpha-compute --slug consumer-cloud-gaming --status ignored --reason "Low ACV — out of ICP"',
    '  gtm markets segment.list --workspace-id alpha-compute --include-ignored true',
  ],
  crm: [
    "gtm crm — Canonical orgs, contacts, multi-track pipeline entries, paginated workbook & FTS5 search",
    "",
    "Ops:",
    "  org.upsert            Create/update canonical org (--workspace-id, --name, --domain, --website, --location, --dossier-md)",
    "  org.list              List orgs (--workspace-id, [--pipeline-slug], [--limit])",
    "  org.get               Get org with contacts & entries (--workspace-id, --id|--domain)",
    "  contact.upsert        Create/update contact with STOP check (--workspace-id, --org-id, --name, --email, --title, --readiness)",
    "  contact.list          List contacts (--workspace-id, [--pipeline-slug], [--readiness], [--limit])",
    "  contact.get           Get single contact (--workspace-id, --id)",
    "  entry.upsert          Create/update pipeline entry (--workspace-id, --pipeline-slug, --org-id, --contact-id, --title, --stage, --score)",
    "  entry.set_stage       Set deal stage by entry id or org_id+pipeline_slug (--workspace-id, --id|--org-id, [--pipeline-slug], --stage)",
    "  entry.advance         Alias for entry.set_stage (--workspace-id, --id|--org-id, --stage)",
    "  workbook.query        Paginated SQL+FTS5 workbook (--workspace-id, [--pipeline-slug], [--segment-id], [--readiness], [--stage], [--q], [--page], [--limit])",
    "  import.json           Diff-import JSON items (--workspace-id, --items '[...]')",
    "  search                Full-text FTS5 search (--workspace-id, --query, [--limit])",
    "",
    "Examples:",
    '  gtm crm workbook.query --workspace-id alpha-compute --pipeline-slug gpu-sales --readiness ready --page 1 --limit 25',
    '  gtm crm entry.set_stage --workspace-id alpha-compute --org-id org_helix_ai --pipeline-slug gpu-sales --stage meeting',
  ],
  enrich: [
    "gtm enrich — Free-first waterfall enrichment (Cache -> RepoCsv -> PublicDnsMx -> AgentResearch -> ByokApi)",
    "",
    "Ops:",
    "  preview               Mandatory cost preview before any paid BYOK run (--workspace-id, --tier, --provider, --count, --free-exhausted)",
    "  run                   Execute enrichment tier (--workspace-id, --tier, --provider, --contact-id, --free-exhausted, --previewed, --fields '{...}')",
    "  list                  List enrichment runs and total spend (--workspace-id)",
    "",
    "Examples:",
    '  gtm enrich preview --workspace-id alpha-compute --tier ByokApi --provider hunter --count 25 --free-exhausted true',
  ],
  signals: [
    "gtm signals — Live intent triggers, switching-pain monitors & T-21d event/CfP deadlines",
    "",
    "Ops:",
    "  record                Record a deduplicated signal (--workspace-id, --pipeline-slug, --summary, --kind, --lane, --tier, --score, --source-adapter, --external-id)",
    "  list                  List signals (--workspace-id, [--pipeline-slug], [--status], [--kind])",
    "  dismiss               Dismiss a signal (--workspace-id, --id)",
    "  stage_draft           Promote signal into pending_approval draft (--workspace-id, --signal-id, [--channel], [--subject], [--body])",
    "  event.upsert          Upsert event/CfP/grant deadline (--workspace-id, --title, --pipeline-slug, --deadline-at, --eligibility-verdict)",
  ],
  outreach: [
    "gtm outreach — Claims-linted drafting, human-signed approvals & dispatch safety checks (armed=false default)",
    "",
    "Ops:",
    "  draft.stage           Stage a new draft (--workspace-id, --pipeline-slug, --segment-id, --contact-id, --channel, --subject, --body)",
    "  draft.edit            Edit draft copy (invalidates any prior approval signature) (--workspace-id, --id, [--subject], --body)",
    "  draft.approve         Human-sign a clean draft (--workspace-id, --id, --approved-by)",
    "  draft.hold            Move draft to paused_gate (--workspace-id, --id)",
    "  draft.skip            Mark draft skipped (--workspace-id, --id)",
    "  draft.list            List drafts (--workspace-id, [--pipeline-slug], [--status])",
    "  dispatch.check        Verify all 6 safety invariants before sending (--workspace-id, --id, [--armed], [--owner-id])",
  ],
  inbox: [
    "gtm inbox — Multichannel reply triage, LiveReply vs OOO wave guard & sticky global STOP fences",
    "",
    "Ops:",
    "  ingest                Ingest reply and classify LiveReply | OooAway | StopSignal (--workspace-id, --from-addr, --channel, --subject, --body-text)",
    "  list                  List messages (--workspace-id, [--pipeline-slug], [--thread-status])",
    "  reply.stage           Stage a Claims-linted reply draft (--workspace-id, --thread-key, --body, [--pipeline-slug])",
    "  stop.add              Write irreversible SHA-256 global STOP suppression (--workspace-id, --target, [--kind email|domain|handle|phone], [--reason])",
  ],
  content: [
    "gtm content — Multi-platform editorial calendar, Claims linting, Standing Answers & engager promotion",
    "",
    "Ops:",
    "  upsert                Create/update post with Main + First Reply split (--workspace-id, --pipeline-slug, --platform, --body-md, [--first-reply-md], [--title])",
    "  list                  List content items (--workspace-id, [--pipeline-slug], [--platform], [--status])",
    "  standing.upsert       Save reusable Standing Answer (--workspace-id, --code, --text, [--category])",
    "  standing.list         List Standing Answers (--workspace-id)",
    "  engager.promote       Promote high-fit engager to hot signal (--workspace-id, --handle, [--content-id], [--pipeline-slug], [--summary])",
  ],
  sync: [
    "gtm sync — Cloudflare multiplayer auto-sync (https://autogtm.xyz default) & atomic Contact Claim Leases",
    "",
    "Ops:",
    "  config                Configure sync endpoint & mode (--workspace-id, [--url], [--mode cloud|cloud_e2e|local])",
    "  share                 Generate project_id + secret_key to share workspace (--workspace-id, [--url], [--e2e true])",
    "  join                  Join shared workspace (gtm sync join <project_id> <secret_key> [--url])",
    "  push                  Push local outbox deltas (--workspace-id, --secret-key)",
    "  pull                  Pull remote deltas, suppressions & leases (--workspace-id, --secret-key, [--since])",
    "  lease.acquire         Acquire exclusive Contact Claim Lease (--workspace-id, --contact-id|--target-key, --owner-id, [--ttl-ms])",
    "  lease.renew           Renew active lease (--workspace-id, --contact-id|--target-key, --owner-id, --fencing-token)",
    "  lease.release         Release lease (--workspace-id, --contact-id|--target-key, --owner-id)",
    "  status                Show sync mode, URL, cursor & active leases (--workspace-id)",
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
    "AutoGTM v2 — Local-first, agent-native Go-To-Market OS",
    "",
    "Usage:",
    "  gtm <noun> <op> [--flag value] [--db path] [--json]",
    "  gtm <noun> --help",
    "",
    "9 Orthogonal Domain Nouns:",
    "  setup      init | list | status | today | modules.enable | modules.disable | preset.apply | pipeline.upsert | pipeline.set_status | pipeline.list | connect",
    "  markets    segment.upsert | segment.set_status | segment.list | demand.record | claim.upsert | claim.list | claim.delete | scoreboard.set | scoreboard.get",
    "  crm        org.upsert | org.list | org.get | contact.upsert | contact.list | contact.get | entry.upsert | entry.set_stage | entry.advance | workbook.query | import.json | search",
    "  enrich     preview | run | list",
    "  signals    record | list | dismiss | stage_draft | event.upsert",
    "  outreach   draft.stage | draft.edit | draft.approve | draft.hold | draft.skip | draft.list | dispatch.check",
    "  inbox      ingest | list | reply.stage | stop.add",
    "  content    upsert | list | standing.upsert | standing.list | engager.promote",
    "  sync       config | share | join | push | pull | lease.acquire | lease.renew | lease.release | status",
    "",
    "Runtime Commands:",
    "  mcp                       Start unified stdio JSON-RPC 2.0 MCP server (9 tools)",
    "  connect                   Shortcut for setup connect (Claude Code / Codex / Cursor / Antigravity / ChatGPT)",
    "  ingest                    Ingest & deduplicate real GTM repos + v1 DB into v2 SQLite (--db, --home-dir, --v1-db)",
    "  seed-demo                 Seed rich multi-project demo workspaces into SQLite",
    "  migrate-v1                Migrate a v1 sales.sqlite database into v2 schema",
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

  if (command === "migrate-v1") {
    const sourceDbPath =
      (typeof parsed.flags["source"] === "string" ? parsed.flags["source"] : undefined) ??
      parsed.positionals[1];
    const targetDbPath =
      (typeof parsed.flags["target"] === "string" ? parsed.flags["target"] : undefined) ??
      parsed.positionals[2] ??
      dbTarget;
    if (!sourceDbPath) {
      const msg = "Usage: gtm migrate-v1 --source <v1.sqlite> --target <v2.sqlite> [--dry-run]\n";
      writeErr(msg);
      return { exitCode: 1, output: msg };
    }
    const report = migrateV1Database({
      sourceDbPath,
      targetDbPath,
      dryRun: parsed.flags["dry_run"] === true,
    });
    const out = `${JSON.stringify(report, null, 2)}\n`;
    writeOut(out);
    return { exitCode: 0, output: out };
  }

  const db = openDatabase(dbTarget);
  const engine = createEngine(db, io.fetchImpl ? { fetchImpl: io.fetchImpl } : {});

  try {
    if (command === "mcp") {
      await startMcpServer(engine);
      return { exitCode: 0, output: "" };
    }

    if (command === "seed-demo") {
      const result = seedDemoWorkspace(db);
      const out = `${JSON.stringify(result, null, 2)}\n`;
      writeOut(out);
      return { exitCode: 0, output: out };
    }

    if (command === "ingest") {
      const ingestOpts: IngestRealProjectsOptions = {};
      if (typeof parsed.flags["home_dir"] === "string") ingestOpts.homeDir = parsed.flags["home_dir"];
      if (typeof parsed.flags["v1_db"] === "string") ingestOpts.v1DbPath = parsed.flags["v1_db"];
      if (typeof parsed.flags["alpha_compute_dir"] === "string") ingestOpts.alphaComputeDir = parsed.flags["alpha_compute_dir"];
      if (typeof parsed.flags["grace_dir"] === "string") ingestOpts.graceDir = parsed.flags["grace_dir"];
      if (typeof parsed.flags["alpha_phone_dir"] === "string") ingestOpts.alphaPhoneDir = parsed.flags["alpha_phone_dir"];
      if (typeof parsed.flags["alpha_market_research_dir"] === "string") ingestOpts.alphaMarketResearchDir = parsed.flags["alpha_market_research_dir"];
      if (typeof parsed.flags["slop_marcom_dir"] === "string") ingestOpts.slopMarcomDir = parsed.flags["slop_marcom_dir"];
      if (typeof parsed.flags["slop_max_prospects"] === "number") ingestOpts.slopMaxProspects = parsed.flags["slop_max_prospects"];
      const report = ingestRealProjects(db, ingestOpts);
      const out = `${JSON.stringify(report, null, 2)}\n`;
      writeOut(out);
      return { exitCode: 0, output: out };
    }

    if (command === "connect") {
      const response = await engine.setup({ op: "connect", ...parsed.flags });
      const out = `${JSON.stringify(response, null, 2)}\n`;
      writeOut(out);
      return { exitCode: response.ok ? 0 : 1, output: out };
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
