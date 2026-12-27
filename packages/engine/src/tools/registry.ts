// spec/engine/index.md, "Story: Configure composable project modules"
import { readNonEmptyString } from "../core/json.ts";
import type { JsonObject } from "../core/json.ts";
import type { ToolDefinition, ToolName, ToolResponse } from "../core/types.ts";
import { queueChanges } from "../sync/outbox.ts";
import type { EngineContext } from "./context.ts";
import { errResponse } from "./context.ts";
import { runContentTool } from "./content.ts";
import { runCrmTool } from "./crm.ts";
import { runEnrichTool } from "./enrich.ts";
import { runHomouCallTool } from "./homou.ts";
import { runInboxTool } from "./inbox.ts";
import { runMarketsTool } from "./markets.ts";
import { runOutreachTool } from "./outreach.ts";
import { runSetupTool } from "./setup.ts";
import { runSignalsTool } from "./signals.ts";
import { runSyncTool } from "./sync.ts";

export const TOOL_DEFINITIONS: readonly ToolDefinition[] = [
  {
    name: "gtm_setup",
    noun: "setup",
    description: "Initialize or inspect AutoGTM v2 projects, bootstrap or inspect Homou servers, daily Today summary, tracks/pipelines, Composable Feature Modules, presets, and dual Homou+AutoGTM MCP wiring.",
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
            "modules.enable",
            "modules.disable",
            "budget.set",
            "preset.apply",
            "pipeline.upsert",
            "pipeline.set_status",
            "pipeline.list",
            "connect",
            "list",
          ],
        },
        workspace_id: { type: "string" },
        pipeline_slug: { type: "string" },
        project_name: { type: "string" },
        name: { type: "string" },
        slug: { type: "string" },
        homou_url: { type: "string" },
        homou_profile_dir: { type: "string" },
        homou_token: { type: "string" },
        homou_dir: { type: "string" },
        status: { type: "string", enum: ["active", "paused"] },
        goal: { type: "string" },
        stages: { type: "array", items: { type: "string" } },
        domain: { type: "string" },
        module: { type: "string" },
        budget_cap_cents: { type: "integer" },
        preset: { type: "string" },
        client: { type: "string" },
      },
      required: ["op"],
    },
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
        workspace_id: { type: "string" },
        pipeline_slug: { type: "string" },
        status: { type: "string", enum: ["active", "testing", "paused", "ignored"] },
        reason: { type: "string" },
        include_ignored: { type: "boolean" },
      },
      required: ["op"],
    },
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
        workspace_id: { type: "string" },
        pipeline_slug: { type: "string" },
        readiness: { type: "string" },
        stage: { type: "string" },
        q: { type: "string" },
        page: { type: "integer" },
        limit: { type: "integer" },
      },
      required: ["op"],
    },
  },
  {
    name: "gtm_enrich",
    noun: "enrich",
    description: "Record what you found for a contact or company, free tiers first (Cache -> RepoCsv -> PublicDnsMx -> AgentResearch -> ByokApi), with cost previews, a project budget, typed hold codes, and Homou contact writeback. It looks nothing up itself.",
    inputSchema: {
      type: "object",
      properties: {
        op: { type: "string", enum: ["preview", "run", "list"] },
        workspace_id: { type: "string" },
        tier: { type: "string" },
        provider: { type: "string" },
        homou_contact_id: { type: "string" },
        contact_id: { type: "string" },
        free_exhausted: { type: "boolean" },
        previewed: { type: "boolean" },
      },
      required: ["op"],
    },
  },
  {
    name: "gtm_signals",
    noun: "signals",
    description: "Record, list, dismiss, and convert live buying signals and T-21d event/CfP deadlines into pending approval outreach drafts and Homou tasks.",
    inputSchema: {
      type: "object",
      properties: {
        op: { type: "string", enum: ["record", "list", "dismiss", "stage_draft", "event.upsert"] },
        workspace_id: { type: "string" },
        pipeline_slug: { type: "string" },
      },
      required: ["op"],
    },
  },
  {
    name: "gtm_outreach",
    noun: "outreach",
    description: "Stage, edit and lint drafts against the Claims Register, stage email and sms drafts into Homou /api/ai/approvals for a person to approve (guarded by canStageToHomou), record a local sign-off a person gave you (draft.approve), and dispatch-check drafts.",
    inputSchema: {
      type: "object",
      properties: {
        op: {
          type: "string",
          enum: [
            "draft.stage",
            "draft.stage_homou",
            "draft.edit",
            "draft.approve",
            "draft.hold",
            "draft.skip",
            "draft.list",
            "dispatch.check",
          ],
        },
        workspace_id: { type: "string" },
        pipeline_slug: { type: "string" },
      },
      required: ["op"],
    },
  },
  {
    name: "gtm_inbox",
    noun: "inbox",
    description: "Ingest and triage multichannel replies, enforce LiveReply vs OOO wave guard, stage claims-safe replies, and record irreversible STOP suppressions mirrored to Homou blocklist.",
    inputSchema: {
      type: "object",
      properties: {
        op: { type: "string", enum: ["ingest", "list", "reply.stage", "stop.add"] },
        workspace_id: { type: "string" },
        pipeline_slug: { type: "string" },
      },
      required: ["op"],
    },
  },
  {
    name: "gtm_content",
    noun: "content",
    description: "Manage multi-platform editorial calendars with live Claims linting, Standing Answers, and promoting high-fit engagers into signals.",
    inputSchema: {
      type: "object",
      properties: {
        op: { type: "string", enum: ["upsert", "list", "standing.upsert", "standing.list", "engager.promote"] },
        workspace_id: { type: "string" },
        pipeline_slug: { type: "string" },
      },
      required: ["op"],
    },
  },
  {
    name: "gtm_sync",
    noun: "sync",
    description: "Team sharing between computers, off until the sync module is switched on for a project. Two people work together best by signing in to one hosted Homou. Share and join a project, push and pull its changes (https://autogtm.xyz or a custom URL), watch for changes, and manage Claim Leases.",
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
        workspace_id: { type: "string" },
      },
      required: ["op"],
    },
  },
  {
    name: "homou_call",
    noun: "homou",
    description: "Read any Homou /api/* endpoint, and write plain CRM records, locks and new approvals (POST /api/ai/approvals is checked with canStageToHomou). It cannot send a message or approve one. Use native `homou` MCP for full 15-tool CRM/projects/segments access (`homou_projects_segments`).",
    inputSchema: {
      type: "object",
      properties: {
        method: { type: "string", enum: ["GET", "POST", "PATCH"] },
        path: { type: "string" },
        body: { type: "object" },
        workspace_id: { type: "string" },
        segment_id: { type: "string" },
        contact_id: { type: "string" },
        email: { type: "string" },
        owner_id: { type: "string" },
      },
      required: ["path"],
    },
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
  homou_call: runHomouCallTool,
};

export async function executeTool(ctx: EngineContext, toolName: ToolName, args: JsonObject): Promise<ToolResponse> {
  try {
    const startedMs = Date.now();
    const response = await RUN_TOOL[toolName](ctx, args);
    queueChanges(ctx, startedMs);
    return response;
  } catch (err) {
    return errResponse(toolName, readNonEmptyString(args, "op") ?? "", err instanceof Error ? err.message : String(err));
  }
}
