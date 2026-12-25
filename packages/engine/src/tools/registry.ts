// spec/engine/index.md, "Story: Configure composable project modules"
import type { JsonObject } from "../core/json.ts";
import type { ToolDefinition, ToolName, ToolResponse } from "../core/types.ts";
import type { EngineContext } from "./context.ts";
import { runContentTool } from "./content.ts";
import { runCrmTool } from "./crm.ts";
import { runEnrichTool } from "./enrich.ts";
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
    description: "Initialize or inspect AutoGTM v2 projects, daily Today summary, tracks/pipelines, Composable Feature Modules, presets, and agent MCP wiring.",
    moduleGate: "core",
    inputSchema: {
      type: "object",
      properties: {
        op: {
          type: "string",
          enum: [
            "init",
            "status",
            "today",
            "modules.enable",
            "modules.disable",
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
        name: { type: "string" },
        slug: { type: "string" },
        status: { type: "string", enum: ["active", "paused"] },
        goal: { type: "string" },
        stages: { type: "array", items: { type: "string" } },
        domain: { type: "string" },
        module: { type: "string" },
        preset: { type: "string" },
        client: { type: "string" },
      },
      required: ["op"],
    },
  },
  {
    name: "gtm_markets",
    noun: "markets",
    description: "Manage target market segments and lifecycle (active/testing/paused/ignored), Stage-0 demand and AEO scores, Go/No-Go scoreboards, and the Say/Don't Say Claims Register.",
    moduleGate: "core",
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
    description: "Manage canonical organizations, contacts, multi-pipeline entries, stage updates, paginated Clay-style workbooks, JSON imports, and FTS5 search.",
    moduleGate: "core",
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
            "entry.advance",
            "entry.set_stage",
            "workbook.query",
            "import.json",
            "search",
          ],
        },
        workspace_id: { type: "string" },
        pipeline_slug: { type: "string" },
        segment_id: { type: "string" },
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
    description: "Run free-first waterfall enrichment (Cache -> RepoCsv -> PublicDnsMx -> AgentResearch -> ByokApi) with mandatory cost previews and budget caps.",
    moduleGate: "core",
    inputSchema: {
      type: "object",
      properties: {
        op: { type: "string", enum: ["preview", "run", "list"] },
        workspace_id: { type: "string" },
        tier: { type: "string" },
        provider: { type: "string" },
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
    description: "Record, list, dismiss, and convert live buying signals and event/CfP deadlines into pending approval outreach drafts.",
    moduleGate: "signals",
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
    description: "Stage, edit, lint against Claims Register, human-approve with signed receipts, hold/skip, and dispatch-check outreach drafts (armed=false default).",
    moduleGate: "core",
    inputSchema: {
      type: "object",
      properties: {
        op: { type: "string", enum: ["draft.stage", "draft.edit", "draft.approve", "draft.hold", "draft.skip", "draft.list", "dispatch.check"] },
        workspace_id: { type: "string" },
        pipeline_slug: { type: "string" },
      },
      required: ["op"],
    },
  },
  {
    name: "gtm_inbox",
    noun: "inbox",
    description: "Ingest and triage multichannel replies, enforce LiveReply vs OOO wave guard, stage claims-safe replies, and record irreversible STOP suppressions.",
    moduleGate: "core",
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
    moduleGate: "content",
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
    description: "Configure Cloudflare multiplayer sync (https://autogtm.xyz default or custom URL), share/join with project_id + secret_key, push/pull deltas, and manage atomic Contact Claim Leases.",
    moduleGate: "sync",
    inputSchema: {
      type: "object",
      properties: {
        op: { type: "string", enum: ["config", "share", "join", "push", "pull", "lease.acquire", "lease.renew", "lease.release", "status"] },
        workspace_id: { type: "string" },
      },
      required: ["op"],
    },
  },
];

export function isToolName(name: string): name is ToolName {
  return TOOL_DEFINITIONS.some((def) => def.name === name);
}

export async function executeTool(ctx: EngineContext, toolName: ToolName, args: JsonObject): Promise<ToolResponse> {
  switch (toolName) {
    case "gtm_setup":
      return runSetupTool(ctx, args);
    case "gtm_markets":
      return runMarketsTool(ctx, args);
    case "gtm_crm":
      return runCrmTool(ctx, args);
    case "gtm_enrich":
      return runEnrichTool(ctx, args);
    case "gtm_signals":
      return runSignalsTool(ctx, args);
    case "gtm_outreach":
      return runOutreachTool(ctx, args);
    case "gtm_inbox":
      return runInboxTool(ctx, args);
    case "gtm_content":
      return runContentTool(ctx, args);
    case "gtm_sync":
      return runSyncTool(ctx, args);
  }
}
