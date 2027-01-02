// spec/engine/index.md, "Story: Configure composable project modules"
import { spawn } from "node:child_process";
import { homedir } from "node:os";
import { join } from "node:path";
import { readBoolean, readNonEmptyString, readNumber } from "../core/json.ts";
import type { JsonObject } from "../core/json.ts";
import type { ToolName, ToolResponse } from "../core/types.ts";
import { migrateToHomou } from "../db/migrate-to-homou.ts";
import { defaultDbPath, openDatabase } from "../db/open.ts";
import { createEngine } from "../engine.ts";
import type { AutoGtmEngine } from "../engine.ts";
import { startHomouServer } from "../homou/launcher.ts";
import { startMcpServer } from "../mcp/server.ts";
import { startPostizStack, stopPostizStack } from "../postiz/launcher.ts";
import type { RunCommand } from "../postiz/launcher.ts";
import { connectedProject, runRepoOp } from "../repo/connect.ts";
import { fillInProject, TOOL_DEFINITIONS } from "../tools/registry.ts";

export interface CliIo {
  runCommand?: RunCommand;
  postizDir?: string;
  stdout?: (chunk: string) => void;
  stderr?: (chunk: string) => void;
  fetchImpl?: typeof fetch;
  secretsPath?: string;
  openPage?: (url: string) => void;
}

export interface CliRunResult {
  exitCode: number;
  output: string;
}

const NOUN_TO_TOOL: Readonly<Record<string, ToolName>> = Object.fromEntries(
  TOOL_DEFINITIONS.map((def) => [def.noun, def.name]),
);

const NOUN_HELP: Readonly<Record<string, string[]>> = {
  repo: [
    "gtm repo — Use AutoGTM from the repository of a product. No file that git tracks changes, and git status stays the same",
    "",
    "Ops (run them inside that repository):",
    "  connect               Connect it to a project (--workspace-id <slug>, once there are several projects; [--client all|claude|codex|cursor|antigravity|windsurf|chatgpt])",
    "                        Commands run there are for that project unless they name another. Links the eleven skills into the skills folders of your account,",
    "                        adds the MCP server to Claude Code for this folder only, and prints the settings for everything else",
    "  status                Which project it is connected to, and whether every skill is in place",
    "  disconnect            Remove what connect made. The skill links stay while another repository is connected ([--all] for every repository)",
  ],
  setup: [
    "gtm setup — Project init, Homou connect, Today standup, tracks/pipelines, modules, presets, MCP wiring",
    "",
    "Ops:",
    "  init                  Create a workspace (--name, --slug, --domain, --preset, [--homou-url], [--homou-token])",
    "  list                  List workspaces in gtm.sqlite",
    "  status | today        Daily summary line & live Homou Today status (--workspace-id, --pipeline-slug)",
    "  homou.connect         Attach Homou URL and encrypted API token (--workspace-id, --homou-url, [--homou-token])",
    "  homou.bootstrap       One-command Homou setup: project, pipelines, segments, always_ask token, every STOP, dual MCP settings. Stays on this computer",
    "  homou.status          Check live Homou health, whether it is new enough, projects/segments counts, MCP, and whether its own sync is on",
    "  postiz.connect        Attach the project's Postiz and its encrypted key (--workspace-id, [--postiz-url http://localhost:4007], --postiz-key). Short: gtm postiz connect",
    "  postiz.status         Whether Postiz runs, whether its key is accepted, and the channels connected in it. Short: gtm postiz status",
    "  modules.enable        Enable optional module (--workspace-id, --module signals|content|claims|events|scoreboard|multi_pipeline|sync|seo|influencers). sync is team sharing: off until you switch it on",
    "  modules.disable       Disable optional module (--workspace-id, --module <name>)",
    "  budget.set            Set what paid lookups may spend in this project (--workspace-id, --budget-cap-cents)",
    "  preset.apply          Apply starter module preset (--workspace-id, --preset product|agency|job_search|creator|fundraise)",
    "  pipeline.upsert       Create or update a campaign track (--workspace-id, --slug, --name, --status active|paused, --goal, --stages)",
    "  pipeline.set_status   Pause or reactivate a track (--workspace-id, --slug, --status active|paused)",
    "  pipeline.list         List tracks in a project (--workspace-id, [--status active|paused])",
    "  footer.set            Save the sender's postal address (--postal-address). From then on a cold email needs it and a line that says how to opt out",
    "  board.show            The board: a Kanban of the groundwork a new project starts with, drawn as text (--workspace-id). Short: gtm board",
    "  board.move            Move a card (--card <key> --to todo|doing|done|skipped; done needs --result, skipped needs --reason,",
    "                        and a card that a person signs off needs --signed-off-by <name>). Short: gtm board move <key> --to done",
    "  board.add             Add a card (--title, [--card <key>], [--area], [--detail], [--skill], [--needs-sign-off])",
    "  board.seed            Put the groundwork cards on the board of an older project. Never makes a second copy",
    "  board.open            Write the board as a page and open it in the browser ([--out <file>]). Short: gtm board open",
    "  connect               Print MCP configs (Homou, AutoGTM and treg for live data) for Claude Code, Codex, Cursor, Antigravity, ChatGPT (--client all|claude|codex|cursor|antigravity|chatgpt, --workspace-id once there are several projects)",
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
    "  entry.upsert | entry.set_stage",
    "  workbook.query | import.json | search",
  ],
  enrich: [
    "gtm enrich — Free-first waterfall enrichment (Cache -> RepoCsv -> PublicDnsMx -> AgentResearch -> ByokApi)",
    "",
    "Ops:",
    "  preview               Mandatory cost preview before any paid run (--workspace-id, --tier, --provider treg|apollo|hunter|exa|firecrawl|pdl, --count, [--estimated-cents], --free-exhausted)",
    "  run                   Record what a tier found & write it back to Homou (--workspace-id, --tier, --provider, --contact-id, --free-exhausted, --previewed, --fields '{...}')",
    "                        A paid lookup goes through treg unless you name another provider. Keyword, ranking and backlink lookups are recorded here too, with no --contact-id",
    "  list                  List enrichment runs and total spend (--workspace-id)",
  ],
  signals: [
    "gtm signals — Live intent triggers, switching-pain monitors & event/CfP deadlines with a Homou task due 21 days before",
    "",
    "Ops:",
    "  record | list | dismiss | stage_draft | event.upsert",
  ],
  outreach: [
    "gtm outreach — Claims-linted drafting, staging for a person's yes in Homou (For review) & dispatch checks (armed=false default)",
    "",
    "Ops:",
    "  draft.stage | draft.stage_homou | draft.edit | draft.hold | draft.skip | draft.list | dispatch.check",
    "",
    "Messages on LinkedIn, X and other sites wait in Homou as cards that a person sends by hand",
    "  (--channel linkedin|x|..., [--message-kind connect|message|story|comment], --post-url for a comment)",
  ],
  inbox: [
    "gtm inbox — Multichannel reply triage, LiveReply vs OOO wave guard & sticky global STOP fences mirrored to Homou",
    "",
    "Ops:",
    "  ingest | list | reply.read | reply.stage | stop.add",
  ],
  content: [
    "gtm content — Multi-platform editorial calendar, Claims linting, Standing Answers & engager promotion",
    "",
    "Ops:",
    "  upsert | list | standing.upsert | standing.list | engager.promote",
  ],
  sync: [
    "gtm sync — Team sharing between computers. Off until setup modules.enable --module sync, because two people work together best by signing in to one hosted Homou",
    "",
    "Ops:",
    "  share                 Make the key and print the line a teammate runs (--workspace-id). Uploads nothing yet",
    "  join                  Join a teammate's project (join <project_id> <secret_key> --e2e true|false)",
    "  push                  Upload this project's changes, encrypted unless it was shared with --e2e false (--workspace-id)",
    "  pull | watch          Fetch changes once, or keep watching (--workspace-id)",
    "  config | status | lease.acquire | lease.renew | lease.release",
  ],
  seo: [
    "gtm seo — Organic search: website, keywords, competitors, blog posts and landing pages, indexing, and what was measured. Off until setup modules.enable --module seo",
    "",
    "Ops:",
    "  site.set | site.get   The website and where it is measured (--site-url, --search-console-property, --analytics-property, --repo-path, --content-dir, --sitemap-url)",
    "  keyword.upsert        Record a keyword and what you looked up (--keyword, --intent informational|commercial|transactional|navigational, --volume, --difficulty, --position, --segment-id, --provider, --source-url)",
    "  keyword.list          Keywords, best score first; unknown numbers have no score (--status candidate|targeted|ranking|dropped, --cluster, --segment-id)",
    "  competitor.upsert     Record a competitor (--domain, --name, --kind direct|indirect|search, --positioning, --strengths, --weaknesses, --metrics '{...}', --source-url)",
    "  competitor.list",
    "  page.upsert           Save a blog post or landing page (--kind blog_post|landing_page|comparison|docs, --title, --page-path, --target-keyword, --meta-title, --meta-description, --body-md, --status)",
    "                        A person puts it on the website; then --status published --url https://...",
    "  page.list             Pages and each one's next step towards Google (--status, --kind)",
    "  index.record          What Google knows about a published page (--id|--url, --index-state unknown|not_indexed|indexed|excluded, --in-sitemap true|false)",
    "  metrics.record        What Search Console or Analytics measured (--source search_console|analytics, --period-start, --period-end, --metrics '{...}', [--id|--url] for one page)",
    "  report                Keywords to go for, pages by status, what waits for Google, and the change since the period before",
  ],
  influencer: [
    "gtm influencer — Digital influencers: AI-generated creator personas, their channels, their videos, blog posts and social posts, approvals and metrics. Off until setup modules.enable --module influencers",
    "",
    "Ops:",
    "  persona.upsert        Save a persona (--name, --handle, --niche, --topics '[...]', --voice-rules '[...]', --intro-line, --signoff-line, --ai-disclosure, --never-mention '[...]',",
    "                        --product-names '[...]', --phase audience|promotion, --likeness-path, --assets-dir). It says it is AI-generated and is never saved as a real person",
    "  persona.list",
    "  channel.upsert        Plan or record a channel (--persona, --platform tiktok|instagram|youtube|x|linkedin|bluesky|threads|linktree|blog|website, --handle, --url, --status planned|claimed|live,",
    "                        --owner <who keeps the login>). A person claims the account; no password is kept here",
    "                        Keep all logins of one persona in a browser profile of its own, so an agent can work there or import its cookies",
    "  channel.list          Channels with their latest numbers (--persona)",
    "  channel.link          Link a claimed channel to the one its owner connected in Postiz (--persona, --platform, [--postiz-id] when Postiz has several on the platform)",
    "  piece.upsert          Save a video, blog post or social post (--persona, --kind video|blog|social, --title, --hook, --script, --topic, --asset-path, --due-on, --disclosure,",
    "                        --status idea|scripted|recorded|edited, --id to change one). Refused while the text contains a held-back word",
    "  piece.list            Pieces (--persona, --status, --kind)",
    "  piece.approve         The yes of a named person for an edited piece (--id, --approved-by <name>). Ask them; never approve for them",
    "  post.record           Where a person posted an approved piece (--id, --platform, --url, [--posted-on])",
    "  post.queue            Queue an approved piece in Postiz for a linked channel (--id, --platform, [--at 2027-01-15T17:00:00Z], [--settings '{...}']). Left out, --at is now",
    "  post.unqueue          Take a queued piece out of Postiz (--id, --platform)",
    "  post.sync             Ask Postiz what went out: a published post is recorded as posted with its address, a failed one with what the platform answered",
    "  metrics.pull          Record the numbers Postiz has for a linked channel (--persona, --platform, [--id for one piece], [--days 7])",
    "  metrics.record        What was measured on a day (--persona, --platform, [--id for one piece], [--day], --metrics '{\"followers\":120}', [--source-url])",
    "  report                Each persona with its channels, pieces by status, what is due next and the latest numbers",
    "  dashboard             Write that as a page and open it in the browser ([--persona], [--out <file>])",
  ],
  postiz: [
    "gtm postiz — The project's own Postiz, the open-source scheduler that publishes approved influencer pieces. It runs on this computer in Docker",
    "",
    "Ops:",
    "  start                 Write its files to ~/.autogtm/postiz and start it with Docker at http://localhost:4007 ([--port 4007]). The first start downloads images and takes minutes",
    "                        Its settings file postiz.env is written once and never changed: put the keys of your own developer apps there, then start again",
    "  stop                  Stop it. Its data stays",
    "  status                Whether it runs, whether the key is accepted, the channels connected in it, and which app keys are set (--workspace-id)",
    "  connect               Save its key for a project (--workspace-id, --postiz-key <key from Settings, Developers, Public API>, [--postiz-url])",
    "",
    "Then: gtm influencer channel.link, post.queue, post.sync, metrics.pull",
  ],
  homou: [
    "gtm homou — Homou lifecycle, one-command bootstrap, status check, and guarded /api/* bridge",
    "",
    "Ops:",
    "  status                Check Homou health, version, projects/segments count, MCP, and whether its own sync is on (--workspace-id <slug> or --homou-url http://127.0.0.1:4747)",
    "  bootstrap             Ensure project, pipelines & segments, create encrypted hm_live_* token (always_ask), hand over every STOP, print MCP setup",
    "                        (--workspace-id <slug> --homou-url http://127.0.0.1:4747; the address is needed once per project)",
    "  start                 Launch local Homou server from detected HOMOU_DIR / ../homou ([--port 4747] [--data-dir ~/.homou/default])",
    "  call                  Guarded /api/* request (--method GET|POST|PATCH --path /api/... [--body '{...}'])",
    "",
    "Note: For full native CRM/projects/segments MCP access (`homou_projects_segments`), run `homou mcp` alongside `gtm mcp` (see `gtm setup connect --client all --workspace-id <slug>`).",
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
    "  gtm <noun> <op> [--flag value] [--db path]",
    "  gtm homou status | bootstrap | start | call [--flag value]",
    "  gtm postiz start | stop | status | connect [--flag value]",
    "  gtm <noun> --help",
    "",
    "11 Orthogonal GTM Domain Nouns:",
    "  setup      init | list | status | today | homou.connect | modules.enable | modules.disable | budget.set | preset.apply | pipeline.* | connect",
    "  markets    segment.upsert | segment.set_status | segment.list | demand.record | claim.upsert | claim.list | claim.delete | scoreboard.*",
    "  crm        org.* | contact.* | entry.* | workbook.query | import.json | search",
    "  enrich     preview | run | list",
    "  signals    record | list | dismiss | stage_draft | event.upsert",
    "  outreach   draft.stage | draft.stage_homou | draft.edit | draft.hold | draft.skip | draft.list | dispatch.check",
    "  inbox      ingest | list | reply.read | reply.stage | stop.add",
    "  content    upsert | list | standing.upsert | standing.list | engager.promote",
    "  sync       config | share | join | push | pull | watch | lease.acquire | lease.renew | lease.release | status",
    "  seo        site.set | site.get | keyword.upsert | keyword.list | competitor.* | page.upsert | page.list | index.record | metrics.record | report",
    "  influencer persona.upsert | persona.list | channel.upsert | channel.list | channel.link | piece.upsert | piece.list | piece.approve | post.record | post.queue | post.unqueue | post.sync | metrics.record | metrics.pull | report | dashboard",
    "",
    "Postiz, the scheduler that publishes approved influencer pieces, on this computer in Docker:",
    "  postiz     start | stop | status | connect",
    "",
    "Homou Lifecycle & Guarded Bridge (native CRM/projects/segments MCP runs via `homou mcp`):",
    "  homou      status | bootstrap | start | call",
    "",
    "The board (short for setup board.*): a Kanban of the groundwork a new project starts with",
    "  board      [show] | move <card> --to todo|doing|done|skipped | add --title ... | seed | open   (--json prints the cards)",
    "",
    "In the repository of a product:",
    "  repo       connect --workspace-id <slug> | status | disconnect [--all]",
    "",
    "Runtime Commands:",
    "  mcp                       Start AutoGTM stdio JSON-RPC 2.0 MCP server (12 tools: 11 gtm_* + homou_call)",
    "  connect                   Print Homou + AutoGTM + treg MCP configs (Claude Code / Codex / Cursor / Antigravity / ChatGPT)",
    "  migrate-homou             Copy an old ~/.autogtm/v2.sqlite (read-only) once into ~/.autogtm/gtm.sqlite + Homou",
    "  --help                    Show this help message (or: gtm <noun> --help)",
  ];
  return `${lines.join("\n")}\n`;
}

function parseArgv(argv: readonly string[]): { positionals: string[]; flags: JsonObject; dbPath?: string; help: boolean } {
  const positionals: string[] = [];
  const flags: JsonObject = {};
  let help = false;

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i] ?? "";
    if (token === "--help" || token === "-h") {
      help = true;
    } else if (token.startsWith("--")) {
      const [, name = "", inlineValue] = /^--([^=]*)(?:=([\s\S]*))?$/.exec(token) ?? [];
      const next = argv[i + 1];
      const takesNext = inlineValue === undefined && next !== undefined && !next.startsWith("--");
      flags[name.replaceAll("-", "_")] = inlineValue ?? (takesNext ? next : true);
      if (takesNext) i += 1;
    } else {
      positionals.push(token);
    }
  }

  const { db, ...rest } = flags;
  return { positionals, flags: rest, ...(typeof db === "string" ? { dbPath: db } : {}), help };
}

async function runHomouCommand(engine: AutoGtmEngine, subOp: string, parsed: ReturnType<typeof parseArgv>, io: CliIo): Promise<ToolResponse> {
  const { flags, dbPath } = parsed;
  if (subOp === "status") {
    const status = await engine.execute("gtm_setup", { ...flags, op: "homou.status" });
    return { ...status, ok: status.data?.["running"] === true };
  }
  if (subOp === "start") {
    const port = readNumber(flags, "port");
    const homouDir = readNonEmptyString(flags, "homou_dir");
    const dataDir = readNonEmptyString(flags, "data_dir");
    const report = await startHomouServer({
      ...(port !== undefined ? { port } : {}),
      ...(dataDir ? { dataDir } : {}),
      ...(homouDir ? { homouDir } : {}),
      ...(io.fetchImpl ? { fetchImpl: io.fetchImpl } : {}),
    });
    return { ok: report.started, tool: "homou_call", op: subOp, data: { ...report } };
  }
  if (subOp === "bootstrap") {
    return engine.execute("gtm_setup", { ...flags, op: "homou.bootstrap", ...(dbPath ? { db: dbPath } : {}) });
  }
  if (subOp === "call") return engine.execute("homou_call", flags);
  return { ok: false, tool: "homou_call", op: subOp, error: `Unknown homou command "${subOp}"; expected status, bootstrap, start, or call` };
}

// spec/engine/index.md, "Story: Run digital influencers / An approved piece is queued in Postiz only for a linked channel, and is posted once Postiz says so"
async function runPostizCommand(engine: AutoGtmEngine, subOp: string, parsed: ReturnType<typeof parseArgv>, io: CliIo): Promise<ToolResponse> {
  const { flags } = parsed;
  const port = readNumber(flags, "port");
  const stack = {
    ...(port !== undefined ? { port } : {}),
    ...(io.postizDir ? { dir: io.postizDir } : {}),
    ...(io.fetchImpl ? { fetchImpl: io.fetchImpl } : {}),
    ...(io.runCommand ? { runCommand: io.runCommand } : {}),
  };
  if (subOp === "start") {
    const report = await startPostizStack(stack);
    return { ok: report.started, tool: "gtm_setup", op: "postiz.start", ...(report.started ? { data: { ...report } } : { error: report.error ?? "Postiz did not start", data: { ...report } }) };
  }
  if (subOp === "stop") {
    const report = await stopPostizStack(stack);
    return { ok: report.stopped, tool: "gtm_setup", op: "postiz.stop", ...(report.stopped ? { data: { ...report } } : { error: report.error ?? "Postiz did not stop" }) };
  }
  if (subOp === "status" || subOp === "connect") return engine.execute("gtm_setup", { ...flags, op: `postiz.${subOp}` });
  return { ok: false, tool: "gtm_setup", op: subOp, error: `Unknown postiz command "${subOp}"; expected start, stop, status, or connect` };
}

function openInBrowser(url: string): void {
  const opener = process.platform === "darwin" ? "open" : process.platform === "win32" ? "explorer" : "xdg-open";
  spawn(opener, [url], { stdio: "ignore", detached: true }).unref();
}

async function runBoardCommand(engine: AutoGtmEngine, parsed: ReturnType<typeof parseArgv>, io: CliIo): Promise<CliRunResult> {
  const { json, ...flags } = parsed.flags;
  const [, op = "show", card] = parsed.positionals;
  const response = await engine.execute("gtm_setup", { ...(card ? { card } : {}), ...flags, op: `board.${op.replace(/^board\./, "")}` });
  const url = readNonEmptyString(response.data ?? {}, "url");
  if (response.ok && url) (io.openPage ?? openInBrowser)(url);
  const text = readNonEmptyString(response.data ?? {}, "text");
  const out = response.ok && text && json !== true ? `${url ? `${url}\n\n` : ""}${text}` : `${JSON.stringify(response, null, 2)}\n`;
  (response.ok ? (io.stdout ?? ((chunk: string) => { process.stdout.write(chunk); })) : (io.stderr ?? ((chunk: string) => { process.stderr.write(chunk); })))(out);
  return { exitCode: response.ok ? 0 : 1, output: out };
}

export async function runCli(argv: readonly string[], io: CliIo = {}): Promise<CliRunResult> {
  try {
    return await runCommand(argv, io);
  } catch (err) {
    const message = `${err instanceof Error ? err.message : String(err)}\n`;
    (io.stderr ?? ((chunk: string) => { process.stderr.write(chunk); }))(message);
    return { exitCode: 1, output: message };
  }
}

async function runCommand(argv: readonly string[], io: CliIo): Promise<CliRunResult> {
  const writeOut = io.stdout ?? ((chunk: string) => { process.stdout.write(chunk); });
  const writeErr = io.stderr ?? ((chunk: string) => { process.stderr.write(chunk); });
  const parsed = parseArgv(argv);
  const command = (parsed.positionals[0] ?? "").toLowerCase();
  if (!command || parsed.help) {
    const text = formatNounHelp(command) ?? formatCliHelp();
    writeOut(text);
    return { exitCode: 0, output: text };
  }
  const { flags } = parsed;

  if (command === "migrate-homou") {
    const workspaceSlug = readNonEmptyString(flags, "workspace") ?? readNonEmptyString(flags, "workspace_id");
    const homouUrl = readNonEmptyString(flags, "homou_url");
    const homouToken = readNonEmptyString(flags, "homou_token");
    const report = await migrateToHomou({
      sourceDbPath: readNonEmptyString(flags, "source") ?? readNonEmptyString(flags, "from") ?? join(homedir(), ".autogtm", "v2.sqlite"),
      targetDbPath: readNonEmptyString(flags, "target") ?? parsed.dbPath ?? defaultDbPath(),
      dryRun: readBoolean(flags, "dry_run") ?? false,
      ...(workspaceSlug ? { workspaceSlug } : {}),
      ...(homouUrl ? { homouUrl } : {}),
      ...(homouToken ? { homouToken } : {}),
      ...(io.fetchImpl ? { fetchImpl: io.fetchImpl } : {}),
    });
    const out = `${JSON.stringify(report, null, 2)}\n`;
    writeOut(out);
    return { exitCode: 0, output: out };
  }

  const opened = createEngine(openDatabase(parsed.dbPath ?? defaultDbPath()), {
    ...(io.fetchImpl ? { fetchImpl: io.fetchImpl } : {}),
    ...(io.secretsPath ? { secretsPath: io.secretsPath } : {}),
  });
  try {
    if (command === "mcp") {
      await startMcpServer(opened);
      return { exitCode: 0, output: "" };
    }

    const engine: AutoGtmEngine = {
      ...opened,
      execute: (tool, args) => opened.execute(tool, fillInProject(tool, args, () => connectedProject(opened.db, process.cwd()))),
    };

    if (command === "board") return await runBoardCommand(engine, parsed, io);

    const toolName = command === "connect" || command === "repo" || command === "postiz" ? "gtm_setup" : NOUN_TO_TOOL[command];
    if (!toolName) {
      const msg = `Unknown command "${command}". Run "gtm --help" for available commands.\n`;
      writeErr(msg);
      return { exitCode: 1, output: msg };
    }
    const op = command === "connect" ? "connect" : (parsed.positionals[1] ?? readNonEmptyString(flags, "op") ?? "status");
    const [, , projectId, secretKey] = parsed.positionals;
    const response =
      command === "homou"
        ? await runHomouCommand(engine, op.toLowerCase(), parsed, io)
        : command === "postiz"
          ? await runPostizCommand(engine, op.toLowerCase(), parsed, io)
        : command === "repo"
          ? await runRepoOp(opened, op, { ...flags, ...(parsed.dbPath ? { db: parsed.dbPath } : {}) }, process.cwd())
        : await engine.execute(toolName, {
            ...(command === "sync" && op === "join" ? { project_id: projectId, secret_key: secretKey } : {}),
            ...flags,
            op,
          });
    const page = command === "influencer" && op === "dashboard" && response.ok ? readNonEmptyString(response.data ?? {}, "url") : undefined;
    if (page) (io.openPage ?? openInBrowser)(page);
    const out = `${JSON.stringify(response, null, 2)}\n`;
    if (response.ok) writeOut(out);
    else writeErr(out);
    return { exitCode: response.ok ? 0 : 1, output: out };
  } finally {
    opened.close();
  }
}
