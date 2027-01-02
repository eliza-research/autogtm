// spec/engine/index.md, "Story: Configure composable project modules"
import { projectForCommand } from "../../gen/engine.ts";
import { readNonEmptyString, whyUnreadable } from "../core/json.ts";
import type { JsonObject } from "../core/json.ts";
import type { ToolDefinition, ToolName, ToolResponse } from "../core/types.ts";
import { queryAll } from "../db/database.ts";
import { queueChanges } from "../sync/outbox.ts";
import type { EngineContext } from "./context.ts";
import { errResponse, resolveWorkspace } from "./context.ts";
import { runContentTool } from "./content.ts";
import { IMPORT_FIELDS, runCrmTool } from "./crm.ts";
import { runEnrichTool } from "./enrich.ts";
import { runHomouCallTool } from "./homou.ts";
import { runInboxTool } from "./inbox.ts";
import { runInfluencerTool } from "./influencer.ts";
import { runMarketsTool } from "./markets.ts";
import { runOutreachTool } from "./outreach.ts";
import { runSeoTool } from "./seo.ts";
import { runSetupTool } from "./setup.ts";
import { runSignalsTool } from "./signals.ts";
import { runSyncTool } from "./sync.ts";

type InputSchema = Readonly<Record<string, unknown>>;

const NUMBER = { type: "number" };
const FLAG = { type: "boolean" };
const OBJECT = { type: "object" };
const LIST = { type: "array", items: { type: "string" } };
const PROJECT: InputSchema = {
  workspace_id: { type: "string", description: "Project slug or id. Once there is more than one project, every change and every read of people, companies or Homou needs it." },
  workspace: { type: "string", description: "Same as workspace_id" },
  project_id: { type: "string", description: "Same as workspace_id" },
};

function texts(...names: string[]): InputSchema {
  return Object.fromEntries(names.map((name) => [name, { type: "string" }]));
}

const CLAIM_INPUTS: InputSchema = {
  ...texts("code", "text", "polarity", "category", "pattern_regex", "source_url", "evidence_grade", "requires_review", "status"),
  expires_at: NUMBER,
};
const DRAFT_INPUTS: InputSchema = {
  ...texts(
    "segment_id",
    "contact_id",
    "homou_contact_id",
    "org_id",
    "homou_company_id",
    "email",
    "recipient_email",
    "recipient_handle",
    "signal_id",
    "sequence_key",
    "cadence_mode",
    "channel",
    "copy_variant",
    "subject",
    "body",
  ),
  message_kind: {
    type: "string",
    enum: ["connect", "message", "story", "comment"],
    description: "Only for a message on another site. Left out it is a message, and connect for the first one to somebody on LinkedIn, settled when it is staged.",
  },
  post_url: { type: "string", description: "The address of the post a comment goes under" },
  touch_number: NUMBER,
  scheduled_for: NUMBER,
  expires_at: NUMBER,
};

export const TOOL_DEFINITIONS: readonly ToolDefinition[] = [
  {
    name: "gtm_setup",
    noun: "setup",
    description: "Initialize or inspect AutoGTM v2 projects, bootstrap or inspect Homou servers, daily Today summary, tracks/pipelines, Composable Feature Modules, presets, dual Homou+AutoGTM MCP wiring, and the board: a Kanban of the groundwork every new project starts with (customer, positioning, competitors, keywords, demand, statistics, thesis, claims, website for search and AI search, sign-offs). board.show returns the cards and a text drawing, board.move moves one, board.open writes the page.",
    inputSchema: {
      type: "object",
      properties: {
        op: {
          type: "string",
          enum: [
            "init",
            "status",
            "today",
            "homou.connect",
            "homou.bootstrap",
            "homou.status",
            "postiz.connect",
            "postiz.status",
            "modules.enable",
            "modules.disable",
            "budget.set",
            "preset.apply",
            "pipeline.upsert",
            "pipeline.set_status",
            "pipeline.list",
            "footer.set",
            "board.show",
            "board.seed",
            "board.add",
            "board.move",
            "board.open",
            "connect",
            "list",
          ],
        },
        ...PROJECT,
        ...texts("name", "slug", "id", "project_name", "domain", "preset", "module", "goal", "pipeline_slug", "client", "db"),
        ...texts("homou_url", "url", "homou_token", "token", "token_name", "homou_dir", "postiz_url"),
        postiz_key: { type: "string", description: "postiz.connect: the key from Postiz under Settings, Developers, Public API. Kept encrypted on this computer" },
        card: { type: "string", description: "A card on the board, by its key such as website-signoff, or by id" },
        to: { type: "string", enum: ["todo", "doing", "done", "skipped"], description: "The column a card moves to. done needs result, skipped needs reason" },
        ...texts("title", "detail", "area", "skill", "result", "reason"),
        signed_off_by: { type: "string", description: "The name of the person who said yes to a card that a person signs off. Ask them and never fill it in yourself" },
        needs_sign_off: FLAG,
        postal_address: { type: "string", description: "For footer.set: the sender's postal address. Once saved, every cold email has to carry it and say how to opt out" },
        out: { type: "string", description: "Where board.open writes the page. Left out, it goes next to the database under boards/" },
        status: { type: "string", enum: ["active", "paused"] },
        stages: LIST,
        budget_cap_cents: NUMBER,
        brief: OBJECT,
      },
      required: ["op"],
      additionalProperties: false,
    },
    withoutProject: ["init", "list", "pipeline.list"],
  },
  {
    name: "gtm_markets",
    noun: "markets",
    description: "Manage target segments (ICP slices / PMF wedges) and lifecycle (active/testing/paused/ignored) mirrored live to Homou /segments, Stage-0 demand and AEO scores, Go/No-Go scoreboards, and the Say/Don't Say Claims Register.",
    inputSchema: {
      type: "object",
      properties: {
        op: {
          type: "string",
          enum: [
            "segment.upsert",
            "segment.set_status",
            "segment.list",
            "claim.upsert",
            "claim.list",
            "claim.delete",
            "scoreboard.set",
            "scoreboard.get",
            "demand.record",
          ],
        },
        ...PROJECT,
        ...CLAIM_INPUTS,
        ...texts("id", "name", "slug", "segment_id", "pipeline_slug", "reason", "ignored_reason", "verdict", "icp_summary", "notes"),
        status: { type: "string", description: "Segment: active, testing, paused, ignored. Claim: verified, spec, unverified, deprecated." },
        include_ignored: FLAG,
        icp: OBJECT,
        experiment: OBJECT,
        repeat_queries: LIST,
        demand_score: NUMBER,
        aeo_score: NUMBER,
        scoreboard: OBJECT,
      },
      required: ["op"],
      additionalProperties: false,
    },
    withoutProject: ["segment.list", "claim.list", "scoreboard.get"],
  },
  {
    name: "gtm_crm",
    noun: "crm",
    description: "Homou-backed canonical organizations, contacts, multi-pipeline deals, entity_links workbook overlay, JSON imports, and FTS5 search.",
    inputSchema: {
      type: "object",
      properties: {
        op: {
          type: "string",
          enum: [
            "org.upsert",
            "org.list",
            "org.get",
            "contact.upsert",
            "contact.list",
            "contact.get",
            "entry.upsert",
            "entry.set_stage",
            "workbook.query",
            "import.json",
            "search",
          ],
        },
        ...PROJECT,
        ...texts("id", "name", "domain", "canonical_domain", "website", "location", "dossier_md"),
        ...texts("email", "email_status", "phone", "x_handle", "linkedin_url", "title", "role", "line_level", "readiness", "restriction"),
        ...texts("org_id", "homou_company_id", "contact_id", "homou_contact_id", "homou_project_id", "segment_id", "homou_segment_id"),
        ...texts("pipeline_slug", "stage", "priority", "q", "query"),
        holds: LIST,
        score: NUMBER,
        value_cents: NUMBER,
        deadline_at: NUMBER,
        overwrite: FLAG,
        items: { type: "array", description: `Rows for import.json. Each may have ${IMPORT_FIELDS.join(", ")}`, items: { type: "object" } },
        page: NUMBER,
        limit: NUMBER,
      },
      required: ["op"],
      additionalProperties: false,
    },
    withoutProject: [],
  },
  {
    name: "gtm_enrich",
    noun: "enrich",
    description: "Record what you found for a contact or company, free tiers first (Cache -> RepoCsv -> PublicDnsMx -> AgentResearch -> ByokApi), with cost previews, a project budget, typed hold codes, and Homou contact writeback. It looks nothing up itself. A paid lookup goes through treg (the provider unless you name another; no key of your own) or an API key you bring. Every other paid lookup, such as keyword or backlink data, is recorded here too, with no contact, so one budget covers them all.",
    inputSchema: {
      type: "object",
      properties: {
        op: { type: "string", enum: ["preview", "run", "list"] },
        ...PROJECT,
        ...texts("tier", "provider", "contact_id", "homou_contact_id", "org_id", "homou_company_id", "provenance_url"),
        free_exhausted: FLAG,
        previewed: FLAG,
        fields: OBJECT,
        holds: LIST,
        count: NUMBER,
        credits_used: NUMBER,
        estimated_cents: NUMBER,
        budget_cap_cents: NUMBER,
      },
      required: ["op"],
      additionalProperties: false,
    },
    withoutProject: ["preview"],
  },
  {
    name: "gtm_signals",
    noun: "signals",
    description: "Record, list, dismiss, and convert live buying signals and T-21d event/CfP deadlines into pending approval outreach drafts and Homou tasks.",
    inputSchema: {
      type: "object",
      properties: {
        op: { type: "string", enum: ["record", "list", "dismiss", "stage_draft", "event.upsert"] },
        ...PROJECT,
        ...DRAFT_INPUTS,
        ...texts("id", "pipeline_slug", "summary", "title", "kind", "lane", "tier", "status", "stage", "next_step", "eligibility_verdict"),
        ...texts("source_adapter", "external_id", "source_url", "repeat_query"),
        evidence: OBJECT,
        score: NUMBER,
        observed_at: NUMBER,
        deadline_at: NUMBER,
      },
      required: ["op"],
      additionalProperties: false,
    },
    withoutProject: [],
  },
  {
    name: "gtm_outreach",
    noun: "outreach",
    description: "Stage, edit and lint drafts against the Claims Register, stage email and sms drafts into Homou /api/ai/approvals for a person to approve there under For review (guarded by canStageToHomou), and dispatch-check drafts. A draft for linkedin, x, instagram, facebook, threads, bluesky, tiktok, reddit, telegram, whatsapp or discord becomes a card there instead: a person sends it on the site and says so, and 'sent' never means more than that. No program can take a card back; when one still waits, tell the person to press Skip in Homou. It has no approval of its own.",
    inputSchema: {
      type: "object",
      properties: {
        op: {
          type: "string",
          enum: [
            "draft.stage",
            "draft.stage_homou",
            "draft.edit",
            "draft.hold",
            "draft.skip",
            "draft.list",
            "dispatch.check",
          ],
        },
        ...PROJECT,
        ...DRAFT_INPUTS,
        ...texts("id", "draft_id", "pipeline_slug", "owner_id", "status"),
        stage_homou: FLAG,
      },
      required: ["op"],
      additionalProperties: false,
    },
    withoutProject: [],
  },
  {
    name: "gtm_inbox",
    noun: "inbox",
    description: "Ingest and triage multichannel replies, enforce LiveReply vs OOO wave guard, stage claims-safe replies, and record irreversible STOP suppressions mirrored to Homou blocklist. pressSkip in an answer names cards that a person still has to skip in Homou.",
    inputSchema: {
      type: "object",
      properties: {
        op: { type: "string", enum: ["ingest", "list", "reply.read", "reply.stage", "stop.add"] },
        ...PROJECT,
        ...texts("from_addr", "from", "to_addr", "channel", "subject", "body_text", "body", "thread_key", "thread_status", "reply_kind"),
        ...texts("contact_id", "homou_contact_id", "org_id", "homou_company_id", "draft_id", "pipeline_slug", "triage_bucket", "ooo_resume_on"),
        ...texts("target", "email", "kind", "reason"),
        occurred_at: NUMBER,
      },
      required: ["op"],
      additionalProperties: false,
    },
    withoutProject: [],
  },
  {
    name: "gtm_content",
    noun: "content",
    description: "Manage multi-platform editorial calendars with live Claims linting, Standing Answers, and promoting high-fit engagers into signals.",
    inputSchema: {
      type: "object",
      properties: {
        op: { type: "string", enum: ["upsert", "list", "standing.upsert", "standing.list", "engager.promote"] },
        ...PROJECT,
        ...CLAIM_INPUTS,
        ...texts("id", "pipeline_slug", "segment_id", "account_handle", "platform", "format", "topic_pillar", "title", "body_md", "body", "first_reply_md"),
        ...texts("handle", "engager", "content_id", "summary", "contact_id", "homou_contact_id", "org_id", "homou_company_id"),
        score: NUMBER,
        scheduled_for: NUMBER,
      },
      required: ["op"],
      additionalProperties: false,
    },
    withoutProject: ["list", "standing.list"],
  },
  {
    name: "gtm_sync",
    noun: "sync",
    description: "Team sharing between computers, off until the sync module is switched on for a project. Two people work together best by signing in to one hosted Homou. Share and join a project, push and pull its changes (https://autogtm.xyz or a custom URL), watch for changes from a terminal, and manage Claim Leases.",
    inputSchema: {
      type: "object",
      properties: {
        op: {
          type: "string",
          enum: [
            "config",
            "share",
            "join",
            "push",
            "pull",
            "watch",
            "lease.acquire",
            "lease.renew",
            "lease.release",
            "status",
          ],
        },
        ...PROJECT,
        ...texts("secret_key", "url", "sync_mode", "mode", "target_key", "contact_id", "owner_id"),
        e2e: FLAG,
        remote: FLAG,
        since: NUMBER,
        fencing_token: NUMBER,
        ttl_seconds: NUMBER,
        max_frames: NUMBER,
        max_attempts: NUMBER,
      },
      required: ["op"],
      additionalProperties: false,
    },
    withoutProject: ["join", "status"],
  },
  {
    name: "gtm_seo",
    noun: "seo",
    description:
      "Organic search, when the seo module is on: the website and its Search Console and Analytics properties, keywords ranked by intent, volume and difficulty, competitors, blog posts and landing pages checked against the Claims Register and the basics a search result needs, what Google has indexed, and what was measured. It looks nothing up and publishes nothing: you look up (treg has keyword, ranking, backlink, Search Console and Analytics data) and record it here with its source; a person puts a page on the website and asks Google for indexing. Record what a paid lookup cost with gtm_enrich.",
    inputSchema: {
      type: "object",
      properties: {
        op: {
          type: "string",
          enum: [
            "site.set",
            "site.get",
            "keyword.upsert",
            "keyword.list",
            "competitor.upsert",
            "competitor.list",
            "page.upsert",
            "page.list",
            "index.record",
            "metrics.record",
            "report",
          ],
        },
        ...PROJECT,
        ...texts("site_url", "search_console_property", "analytics_property", "repo_path", "content_dir", "sitemap_url"),
        ...texts("id", "keyword", "cluster", "segment_id", "content_id", "provider", "source_url", "ranking_url"),
        ...texts("domain", "name", "positioning", "strengths", "weaknesses"),
        ...texts("title", "body_md", "body", "page_path", "target_keyword", "meta_title", "meta_description", "url", "pipeline_slug"),
        ...texts("source", "period_start", "period_end"),
        intent: { type: "string", enum: ["informational", "commercial", "transactional", "navigational"] },
        kind: { type: "string", description: "Page: blog_post, landing_page, comparison, docs. Competitor: direct, indirect, search." },
        status: { type: "string", description: "Keyword: candidate, targeted, ranking, dropped. Page: idea, draft, pending_approval, scheduled, published, archived." },
        index_state: { type: "string", enum: ["unknown", "not_indexed", "indexed", "excluded"] },
        volume: NUMBER,
        difficulty: NUMBER,
        cpc_cents: NUMBER,
        position: NUMBER,
        limit: NUMBER,
        in_sitemap: FLAG,
        serp: OBJECT,
        metrics: OBJECT,
      },
      required: ["op"],
      additionalProperties: false,
    },
    withoutProject: ["site.get", "keyword.list", "competitor.list", "page.list", "report"],
  },
  {
    name: "gtm_influencer",
    noun: "influencer",
    description:
      "Digital influencers, when the influencers module is on: creator personas the project owns that say openly that they are AI-generated, their channels, their videos, blog posts and social posts from idea to posted, who approved each piece, and what was measured. A persona is never saved as a real person. A piece is refused while its text contains a word the persona holds back, or names the product without a disclosure line. It makes no video, creates no account and keeps no password, and nothing goes out without a person's yes: a person claims each account, a named person approves each piece (piece.approve with approved_by; ask them and never fill it in yourself). Then a person posts it and post.record says where, or post.queue puts it in the project's Postiz for a channel that channel.link linked, post.sync records what Postiz published, post.unqueue takes it out, and metrics.pull reads the numbers Postiz has. dashboard writes a page with every persona, its channels, its pieces by status, what is due next and the latest numbers.",
    inputSchema: {
      type: "object",
      properties: {
        op: {
          type: "string",
          enum: [
            "persona.upsert",
            "persona.list",
            "channel.upsert",
            "channel.list",
            "piece.upsert",
            "piece.list",
            "piece.approve",
            "channel.link",
            "post.record",
            "post.queue",
            "post.unqueue",
            "post.sync",
            "metrics.record",
            "metrics.pull",
            "report",
            "dashboard",
          ],
        },
        ...PROJECT,
        persona: { type: "string", description: "The persona, by its slug such as emma. Left out when the project has only one" },
        ...texts("name", "handle", "niche", "intro_line", "signoff_line", "likeness_path", "assets_dir"),
        ai_disclosure: { type: "string", description: "The text that says the persona is AI-generated, as it stands on every profile. A persona is never saved without it" },
        real_person: { type: "boolean", description: "A persona is never a real person: true is refused" },
        phase: { type: "string", enum: ["audience", "promotion"], description: "audience: pieces leave out never_mention and product_names. promotion: a piece that names the product needs disclosure" },
        topics: LIST,
        voice_rules: LIST,
        never_mention: { ...LIST, description: "Words no piece contains while the persona builds an audience" },
        product_names: { ...LIST, description: "What the product is called. Held back in the audience phase; in promotion a piece that contains one needs disclosure" },
        platform: { type: "string", enum: ["tiktok", "instagram", "youtube", "x", "linkedin", "bluesky", "threads", "linktree", "blog", "website"] },
        postiz_id: { type: "string", description: "channel.link: the channel in Postiz, by the id gtm postiz status lists. Left out when Postiz has one channel on the platform" },
        at: { type: "string", description: "post.queue: when Postiz publishes, such as 2027-01-15T17:00:00Z. Left out it goes out now" },
        settings: { type: "object", description: "post.queue: what the platform asks besides the text, such as {\"type\":\"unlisted\"} on youtube. The mark that says made with AI stays on" },
        days: NUMBER,
        owner: { type: "string", description: "The person who made the account and keeps its login. Never a password" },
        url: { type: "string", description: "channel.upsert: the address of the profile. post.record: the address of the post" },
        id: { type: "string", description: "A piece, by the id piece.upsert gave" },
        kind: { type: "string", enum: ["video", "blog", "social"] },
        status: { type: "string", description: "Channel: planned, claimed, live. Piece: idea, scripted, recorded, edited. approved is set only by piece.approve, posted only by post.record" },
        ...texts("title", "hook", "script", "topic", "asset_path"),
        disclosure: { type: "string", description: "The line that says the persona belongs to the maker of the product or is paid by it. Needed once a piece names the product" },
        due_on: { type: "string", description: "The day a piece is due, such as 2027-01-15" },
        approved_by: { type: "string", description: "The name of the person who watched or read the piece and said yes. Ask them and never fill it in yourself" },
        posted_on: { type: "string", description: "The day a person posted it. Left out it is today" },
        day: { type: "string", description: "The day the numbers were read. Left out it is today" },
        metrics: { type: "object", description: "Whole numbers for followers, views, likes, comments, shares, link_clicks. Leave out what nobody read" },
        source_url: { type: "string" },
        out: { type: "string", description: "Where dashboard writes the page. Left out, it goes next to the database under influencers/" },
      },
      required: ["op"],
      additionalProperties: false,
    },
    withoutProject: ["persona.list", "channel.list", "piece.list", "report"],
  },
  {
    name: "homou_call",
    noun: "homou",
    description: "Read any Homou /api/* endpoint (everything in that Homou, unless the path has a projectId), and write plain CRM records, locks, new approvals and new cards for other sites (POST /api/ai/approvals and POST /api/social with contactId, site, kind, text and address are checked with canStageToHomou; the same card asked for again is the one that waits). It cannot send a message, approve one, change a card or say what became of it. Use native `homou` MCP for full CRM/projects/segments access (`homou_projects_segments`).",
    inputSchema: {
      type: "object",
      properties: {
        method: { type: "string", enum: ["GET", "POST", "PATCH"] },
        path: { type: "string" },
        body: { type: "object" },
        ...PROJECT,
        ...texts("segment_id", "contact_id", "email", "owner_id"),
      },
      required: ["path"],
      additionalProperties: false,
    },
    withoutProject: [],
  },
];

export function isToolName(name: string): name is ToolName {
  return TOOL_DEFINITIONS.some((def) => def.name === name);
}

const RUN_TOOL: Readonly<Record<ToolName, (ctx: EngineContext, args: JsonObject) => ToolResponse | Promise<ToolResponse>>> = {
  gtm_setup: runSetupTool,
  gtm_markets: runMarketsTool,
  gtm_crm: runCrmTool,
  gtm_enrich: runEnrichTool,
  gtm_signals: runSignalsTool,
  gtm_outreach: runOutreachTool,
  gtm_inbox: runInboxTool,
  gtm_content: runContentTool,
  gtm_sync: runSyncTool,
  gtm_seo: runSeoTool,
  gtm_influencer: runInfluencerTool,
  homou_call: runHomouCallTool,
};

const NAMED_OTHERWISE: ReadonlyMap<string, readonly string[]> = new Map([
  ["homou.bootstrap", ["slug", "project_name", "name"]],
  ["homou.status", ["homou_url", "url"]],
  ["postiz.status", ["postiz_url"]],
  ["connect", ["homou_url"]],
]);
const NOT_GIVEN: ReadonlySet<unknown> = new Set([undefined, null, ""]);
const NAMES_NO_PROJECT: ReadonlySet<string> = new Set(["init", "list", ...NAMED_OTHERWISE.keys()]);

const FOR_NO_PROJECT: ReadonlySet<string> = new Set(["gtm_setup init", "gtm_setup list", "gtm_sync join"]);

function isNamedBy(args: JsonObject, names: readonly string[]): boolean {
  return names.some((name) => readNonEmptyString(args, name));
}

function isList(value: unknown): boolean {
  return Array.isArray(value) || (typeof value === "string" && value.trim().startsWith("["));
}

function describeRefusal(ctx: EngineContext, toolName: ToolName, args: JsonObject): string | null {
  const tool = TOOL_DEFINITIONS.find((def) => def.name === toolName);
  if (!tool) return `Unknown tool "${toolName}"`;
  const known = Object.keys(tool.inputSchema.properties);
  const unknown = Object.keys(args).filter((name) => args[name] !== undefined && !known.includes(name));
  if (unknown.length > 0) return `${toolName} does not know ${unknown.map((name) => `"${name}"`).join(", ")}. Nothing was done. It takes: ${known.join(", ")}`;
  const unreadable = known.flatMap((name) => (tool.inputSchema.properties[name] === NUMBER ? (whyUnreadable(args, name) ?? []) : []))[0];
  if (unreadable) return `${unreadable}. Nothing was done`;
  const noList = known.find((name) => tool.inputSchema.properties[name] === LIST && !NOT_GIVEN.has(args[name]) && !isList(args[name]));
  if (noList) return `${noList} must be a list, such as ["${String(args[noList])}"]. Nothing was done`;

  const action = toolName === "homou_call" ? (readNonEmptyString(args, "method") ?? "GET").toUpperCase() : readNonEmptyString(args, "op");
  const naming = [...Object.keys(PROJECT), ...(NAMED_OTHERWISE.get(action ?? "") ?? [])];
  if (tool.withoutProject.includes(action ?? "") || isNamedBy(args, naming)) return null;
  const slugs = queryAll<{ slug: string }>(ctx.db, "SELECT slug FROM workspaces WHERE deleted_at IS NULL ORDER BY slug").map((ws) => ws.slug);
  return slugs.length > 1 ? `Say which project this is for: workspace_id is one of ${slugs.join(", ")}. Nothing was done` : null;
}

export function fillInProject(toolName: ToolName, args: JsonObject, findConnected: () => string): JsonObject {
  const op = readNonEmptyString(args, "op") ?? "";
  if (FOR_NO_PROJECT.has(`${toolName} ${op}`) || isNamedBy(args, NAMED_OTHERWISE.get(op) ?? [])) return args;
  const given = Object.keys(PROJECT).find((name) => args[name] !== undefined);
  const project = projectForCommand(given !== undefined, String(args[given ?? ""]), given ? "" : findConnected());
  return given || !project ? args : { ...args, workspace_id: project };
}

function nameProject(ctx: EngineContext, args: JsonObject, response: ToolResponse): ToolResponse {
  if (response.tool === "gtm_setup" && NAMES_NO_PROJECT.has(response.op) && !isNamedBy(args, Object.keys(PROJECT))) return response;
  const ws = resolveWorkspace(ctx.db, args);
  return ws ? { ...response, project: { slug: ws.slug, homou_url: ws.homou_url } } : response;
}

export async function executeTool(ctx: EngineContext, toolName: ToolName, args: JsonObject): Promise<ToolResponse> {
  try {
    const refusal = describeRefusal(ctx, toolName, args);
    if (refusal) return errResponse(toolName, readNonEmptyString(args, "op") ?? "", refusal);
    const startedMs = Date.now();
    const response = await RUN_TOOL[toolName](ctx, args);
    queueChanges(ctx, startedMs);
    return nameProject(ctx, args, response);
  } catch (err) {
    return errResponse(toolName, readNonEmptyString(args, "op") ?? "", err instanceof Error ? err.message : String(err));
  }
}
