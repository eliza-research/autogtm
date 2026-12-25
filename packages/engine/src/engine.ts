// spec/engine/index.md, "Story: Configure composable project modules"
import { randomBytes } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type { JsonObject } from "./core/json.ts";
import type {
  DashboardSnapshot,
  ToolName,
  ToolResponse,
  WorkbookQueryParams,
  WorkbookQueryResult,
  WorkspaceRow,
} from "./core/types.ts";
import { buildDashboardSnapshot, queryWorkbookRecords } from "./db/analytics.ts";
import { queryAll } from "./db/database.ts";
import type { EngineContext } from "./tools/context.ts";
import { defaultDeviceId } from "./tools/context.ts";
import { executeTool as runRegistryTool } from "./tools/registry.ts";

export interface EngineOptions {
  approvalSecret?: string;
  deviceId?: string;
  actorId?: string;
  fetchImpl?: typeof fetch;
}

export interface AutoGtmEngine {
  readonly db: DatabaseSync;
  readonly context: EngineContext;
  execute(toolName: ToolName, args: JsonObject): Promise<ToolResponse>;
  setup(args: JsonObject): Promise<ToolResponse>;
  markets(args: JsonObject): Promise<ToolResponse>;
  crm(args: JsonObject): Promise<ToolResponse>;
  enrich(args: JsonObject): Promise<ToolResponse>;
  signals(args: JsonObject): Promise<ToolResponse>;
  outreach(args: JsonObject): Promise<ToolResponse>;
  inbox(args: JsonObject): Promise<ToolResponse>;
  content(args: JsonObject): Promise<ToolResponse>;
  sync(args: JsonObject): Promise<ToolResponse>;
  listWorkspaces(): WorkspaceRow[];
  getDashboardSnapshot(workspaceId?: string, pipelineSlug?: string): DashboardSnapshot | null;
  queryWorkbook(params?: WorkbookQueryParams): WorkbookQueryResult;
  close(): void;
}

function isAutoGtmEngine(target: EngineContext | AutoGtmEngine): target is AutoGtmEngine {
  return "context" in target;
}

export async function executeTool(
  target: EngineContext | AutoGtmEngine,
  toolName: ToolName,
  args: JsonObject,
): Promise<ToolResponse> {
  const ctx = isAutoGtmEngine(target) ? target.context : target;
  return runRegistryTool(ctx, toolName, args);
}

function resolveApprovalSecret(explicit?: string): string {
  if (explicit && explicit.length > 0) {
    return explicit;
  }
  const fromEnv = process.env["AUTOGTM_APPROVAL_SECRET"];
  if (fromEnv && fromEnv.length > 0) {
    return fromEnv;
  }
  return randomBytes(32).toString("hex");
}

export function createEngine(db: DatabaseSync, options: EngineOptions = {}): AutoGtmEngine {
  const context: EngineContext = {
    db,
    approvalSecret: resolveApprovalSecret(options.approvalSecret),
    deviceId: options.deviceId ?? defaultDeviceId(),
    actorId: options.actorId ?? process.env["AUTOGTM_ACTOR_ID"] ?? "operator",
    fetchImpl: options.fetchImpl ?? fetch,
  };

  function listWorkspaces(): WorkspaceRow[] {
    return queryAll<WorkspaceRow>(db, "SELECT * FROM workspaces WHERE deleted_at IS NULL ORDER BY updated_at DESC");
  }

  function getDashboardSnapshot(workspaceId?: string, pipelineSlug?: string): DashboardSnapshot | null {
    return buildDashboardSnapshot(db, workspaceId, pipelineSlug);
  }

  function queryWorkbook(params: WorkbookQueryParams = {}): WorkbookQueryResult {
    return queryWorkbookRecords(db, params);
  }

  return {
    db,
    context,
    execute: (toolName, args) => runRegistryTool(context, toolName, args),
    setup: (args) => runRegistryTool(context, "gtm_setup", args),
    markets: (args) => runRegistryTool(context, "gtm_markets", args),
    crm: (args) => runRegistryTool(context, "gtm_crm", args),
    enrich: (args) => runRegistryTool(context, "gtm_enrich", args),
    signals: (args) => runRegistryTool(context, "gtm_signals", args),
    outreach: (args) => runRegistryTool(context, "gtm_outreach", args),
    inbox: (args) => runRegistryTool(context, "gtm_inbox", args),
    content: (args) => runRegistryTool(context, "gtm_content", args),
    sync: (args) => runRegistryTool(context, "gtm_sync", args),
    listWorkspaces,
    getDashboardSnapshot,
    queryWorkbook,
    close: () => {
      db.close();
    },
  };
}
