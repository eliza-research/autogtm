// spec/engine/index.md, "Story: Enforce outreach safety"
import type { DatabaseSync } from "node:sqlite";
import { hostname } from "node:os";
import { readNonEmptyString } from "../core/json.ts";
import type { JsonObject } from "../core/json.ts";
import type { ClaimLeaseRow, ClaimRow, OptionalModule, ToolName, ToolResponse, WorkspaceRow } from "../core/types.ts";
import { parseWorkspaceModules, queryAll, queryOne } from "../db/database.ts";
import { createHomouBridge, normalizeHomouBaseUrl } from "../homou/bridge.ts";
import type { HomouBridge } from "../homou/bridge.ts";
import { loadEncryptedSecret } from "../sync/secrets.ts";
import type { SyncWebSocketFactory } from "../sync/watch.ts";

export interface EngineContext {
  db: DatabaseSync;
  deviceId: string;
  actorId: string;
  fetchImpl: typeof fetch;
  secretsPath: string;
  webSocketFactory?: SyncWebSocketFactory;
}

export function okResponse(tool: ToolName, op: string, data: Record<string, unknown>): ToolResponse {
  return { ok: true, tool, op, data };
}

export function errResponse(tool: ToolName, op: string, error: string, data?: Record<string, unknown>): ToolResponse {
  return data ? { ok: false, tool, op, error, data } : { ok: false, tool, op, error };
}

export function resolveWorkspace(db: DatabaseSync, args: JsonObject): WorkspaceRow | undefined {
  const ref = readNonEmptyString(args, "workspace_id") ?? readNonEmptyString(args, "workspace") ?? readNonEmptyString(args, "project_id");
  if (ref) {
    return queryOne<WorkspaceRow>(
      db,
      "SELECT * FROM workspaces WHERE (id = ? OR slug = ?) AND deleted_at IS NULL",
      ref,
      ref,
    );
  }
  return queryOne<WorkspaceRow>(db, "SELECT * FROM workspaces WHERE deleted_at IS NULL ORDER BY updated_at DESC LIMIT 1");
}

function readTokenVariable(homouUrl: string): string | undefined {
  const url = process.env["AUTOGTM_HOMOU_URL"];
  return url && normalizeHomouBaseUrl(url) === normalizeHomouBaseUrl(homouUrl) ? process.env["AUTOGTM_HOMOU_TOKEN"] : undefined;
}

export function resolveHomouBridge(ctx: EngineContext, ws: WorkspaceRow): HomouBridge | null {
  const url = ws.homou_url?.trim();
  if (!url) return null;
  const token = (ws.homou_token_ref ? loadEncryptedSecret(ws.homou_token_ref, ctx.secretsPath) : undefined) ?? readTokenVariable(url);
  return createHomouBridge({
    baseUrl: url,
    ...(token ? { token } : {}),
    fetchImpl: ctx.fetchImpl,
  });
}

const SHOWN = 10;

export function listSome(items: readonly string[]): string {
  return [...items.slice(0, SHOWN), ...(items.length > SHOWN ? [`${items.length - SHOWN} more`] : [])].join(", ");
}

export function describeCover(homouProjectId?: string | null): string {
  return homouProjectId
    ? "Only what belongs to this project in Homou. What has no project there is left out"
    : "Everything in this Homou, whatever project it belongs to";
}

export const SHARING_IS_OFF =
  "Team sharing is off, because two people work together best by signing in to one hosted Homou, and this older way copies records between computers instead.";

export function disabledModule(ws: WorkspaceRow, modules: readonly OptionalModule[]): string | null {
  const { enabled } = parseWorkspaceModules(ws.modules_json);
  if (modules.some((name) => enabled[name])) return null;
  const switchOn = `gtm_setup modules.enable (module: "${modules[0] ?? ""}")`;
  if (modules.includes("sync")) return `${SHARING_IS_OFF} To use it for "${ws.slug}" anyway, switch it on with ${switchOn}.`;
  return `The ${modules.join(" / ")} module is off for "${ws.slug}". Turn it on with ${switchOn}.`;
}

export function getWorkspaceClaims(db: DatabaseSync, workspaceId: string): ClaimRow[] {
  return queryAll<ClaimRow>(db, "SELECT * FROM claims WHERE workspace_id = ? AND deleted_at IS NULL ORDER BY code ASC", workspaceId);
}

export function getActiveLease(db: DatabaseSync, workspaceId: string, targetKey: string, nowMs = Date.now()): ClaimLeaseRow | null {
  const row = queryOne<{
    record_key: string;
    holder_id: string | null;
    fencing_token: number | null;
    expires_at: number | null;
    status: string;
  }>(
    db,
    "SELECT record_key, holder_id, fencing_token, expires_at, status FROM _sync WHERE workspace_id = ? AND record_kind = 'lease_cache' AND record_key = ? LIMIT 1",
    workspaceId,
    targetKey,
  );
  if (!row || !row.holder_id || row.status !== "active") {
    return null;
  }
  const expiresAt = row.expires_at ?? 0;
  return {
    targetKey: row.record_key,
    ownerId: row.holder_id,
    fencingToken: row.fencing_token ?? 0,
    expiresAt,
    active: expiresAt > nowMs,
  };
}

export function defaultDeviceId(): string {
  const fromEnv = process.env["AUTOGTM_DEVICE_ID"];
  if (fromEnv && fromEnv.trim().length > 0) {
    return fromEnv.trim();
  }
  return `dev-${hostname().replaceAll(/[^a-zA-Z0-9-]/g, "").slice(0, 16) || "local"}`;
}
