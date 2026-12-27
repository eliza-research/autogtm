// spec/engine/index.md, "Story: Enforce outreach safety"
import type { DatabaseSync } from "node:sqlite";
import { hostname } from "node:os";
import { readNonEmptyString } from "../core/json.ts";
import type { JsonObject } from "../core/json.ts";
import { normalizeSuppressionTarget, suppressionDigests } from "../core/safety.ts";
import type { ClaimLeaseRow, ClaimRow, OptionalModule, SuppressionKind, ToolName, ToolResponse, WorkspaceRow } from "../core/types.ts";
import { parseWorkspaceModules, queryAll, queryOne } from "../db/database.ts";
import { createHomouBridge } from "../homou/bridge.ts";
import type { HomouBridge } from "../homou/bridge.ts";
import { loadEncryptedSecret } from "../sync/secrets.ts";
import type { SyncWebSocketFactory } from "../sync/watch.ts";

export interface EngineContext {
  db: DatabaseSync;
  approvalSecret?: string;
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

export function resolveHomouBridge(ctx: EngineContext, ws: WorkspaceRow): HomouBridge | null {
  const url = ws.homou_url ?? process.env["AUTOGTM_HOMOU_URL"];
  if (!url || url.trim().length === 0) {
    return null;
  }
  const token =
    (ws.homou_token_ref ? loadEncryptedSecret(ws.homou_token_ref, ctx.secretsPath) : undefined) ??
    process.env["AUTOGTM_HOMOU_TOKEN"];
  return createHomouBridge({
    baseUrl: url,
    ...(token ? { token } : {}),
    fetchImpl: ctx.fetchImpl,
  });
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

export function isTargetSuppressed(
  db: DatabaseSync,
  workspaceId: string,
  candidates: ReadonlyArray<{ value: string | null | undefined; kind: SuppressionKind }>,
): boolean {
  const digests = candidates.flatMap(({ value, kind }) => {
    if (!value || value.trim().length === 0) return [];
    const domain = kind === "email" ? normalizeSuppressionTarget(value, "email")?.split("@")[1] : undefined;
    return [...suppressionDigests(value, kind), ...(domain ? suppressionDigests(domain, "domain") : [])];
  });
  if (digests.length === 0) return false;
  return (
    queryOne<{ digest: string }>(
      db,
      `SELECT digest FROM suppressions WHERE digest IN (${digests.map(() => "?").join(", ")}) AND (scope = 'global' OR scope = ?) LIMIT 1`,
      ...digests,
      workspaceId,
    ) !== undefined
  );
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
