// spec/engine/index.md, "Story: Enforce outreach safety"
import type { DatabaseSync } from "node:sqlite";
import { hostname } from "node:os";
import { parseJsonObject, readNonEmptyString } from "../core/json.ts";
import type { JsonObject } from "../core/json.ts";
import { hashSuppressionTarget } from "../core/safety.ts";
import type { ClaimLeaseRow, ClaimRow, OptionalModule, SyncOp, ToolName, ToolResponse, WorkspaceRow } from "../core/types.ts";
import { createHlc, createUlid } from "../core/ulid.ts";
import { parseSafetyConfig, parseWorkspaceModules, queryAll, queryOne } from "../db/database.ts";
import { createHomouBridge } from "../homou/bridge.ts";
import type { HomouBridge } from "../homou/bridge.ts";
import { defaultSecretsPath, loadEncryptedSecret } from "../sync/secrets.ts";
import type { SyncWebSocketFactory } from "../sync/watch.ts";

export interface EngineContext {
  db: DatabaseSync;
  approvalSecret: string;
  deviceId: string;
  actorId: string;
  fetchImpl: typeof fetch;
  secretsPath: string;
  webSocketFactory?: SyncWebSocketFactory;
  homouUrl?: string;
  homouToken?: string;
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

export function resolveHomouBridge(
  ctx: EngineContext,
  ws?: WorkspaceRow,
  args?: JsonObject,
): HomouBridge | null {
  const url =
    (args ? readNonEmptyString(args, "homou_url") : undefined) ??
    ws?.homou_url ??
    ctx.homouUrl ??
    process.env["AUTOGTM_HOMOU_URL"];
  if (!url || url.trim().length === 0) {
    return null;
  }
  const tokenFromRef = ws?.homou_token_ref ? loadEncryptedSecret(ws.homou_token_ref, ctx.secretsPath) : undefined;
  const token =
    (args ? readNonEmptyString(args, "homou_token") : undefined) ??
    tokenFromRef ??
    ctx.homouToken ??
    process.env["AUTOGTM_HOMOU_TOKEN"];
  return createHomouBridge({
    baseUrl: url,
    ...(token ? { token } : {}),
    fetchImpl: ctx.fetchImpl,
  });
}

export function disabledModule(ws: WorkspaceRow, modules: readonly OptionalModule[]): string | null {
  const { enabled } = parseWorkspaceModules(ws.modules_json);
  if (modules.some((name) => enabled[name])) return null;
  return `The ${modules.join(" / ")} module is off for "${ws.slug}". Turn it on with gtm_setup modules.enable (module: "${modules[0] ?? ""}").`;
}

export function getWorkspaceClaims(db: DatabaseSync, workspaceId: string): ClaimRow[] {
  return queryAll<ClaimRow>(db, "SELECT * FROM claims WHERE workspace_id = ? AND deleted_at IS NULL ORDER BY code ASC", workspaceId);
}

export function isTargetSuppressed(
  db: DatabaseSync,
  workspaceId: string,
  candidates: ReadonlyArray<{ value: string | null | undefined; kind: "email" | "domain" | "handle" | "phone" }>,
): boolean {
  for (const item of candidates) {
    if (!item.value || item.value.trim().length === 0) {
      continue;
    }
    const kindDigest = hashSuppressionTarget(item.value, item.kind);
    const bareDigest = hashSuppressionTarget(item.value);
    const row = queryOne<{ digest: string }>(
      db,
      "SELECT digest FROM suppressions WHERE digest IN (?, ?) AND (scope = 'global' OR scope = ?) LIMIT 1",
      kindDigest,
      bareDigest,
      workspaceId,
    );
    if (row) {
      return true;
    }
    if (item.kind === "email" && item.value.includes("@")) {
      const domain = item.value.split("@")[1] ?? "";
      if (domain.length > 0) {
        const domainDigest = hashSuppressionTarget(domain, "domain");
        const domainRow = queryOne<{ digest: string }>(
          db,
          "SELECT digest FROM suppressions WHERE digest = ? AND (scope = 'global' OR scope = ?) LIMIT 1",
          domainDigest,
          workspaceId,
        );
        if (domainRow) {
          return true;
        }
      }
    }
  }
  return false;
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

export function recordOutboxOp(
  ctx: EngineContext,
  workspaceId: string,
  opKind: "patch" | "append" | "suppress",
  tableName: string,
  rowId: string,
  payload: Record<string, unknown>,
): SyncOp {
  const nowMs = Date.now();
  const opId = createUlid(nowMs);
  const hlc = createHlc(ctx.deviceId, nowMs);
  const op: SyncOp = {
    op_id: opId,
    op_kind: opKind,
    table_name: tableName,
    row_id: rowId,
    hlc,
    payload,
  };
  ctx.db
    .prepare(
      `INSERT INTO _sync (
        id, workspace_id, record_kind, record_key, hlc, status, payload_json, updated_at
      ) VALUES (?, ?, 'outbox_op', ?, ?, 'pending', ?, ?)`,
    )
    .run(createUlid(nowMs), workspaceId, opId, hlc, JSON.stringify(op), nowMs);
  return op;
}

export function defaultDeviceId(): string {
  const fromEnv = process.env["AUTOGTM_DEVICE_ID"];
  if (fromEnv && fromEnv.trim().length > 0) {
    return fromEnv.trim();
  }
  return `dev-${hostname().replaceAll(/[^a-zA-Z0-9-]/g, "").slice(0, 16) || "local"}`;
}

export function resolveSecretsPath(explicit?: string): string {
  return explicit && explicit.trim().length > 0 ? explicit.trim() : defaultSecretsPath();
}

export function getWorkspaceRuntimeMeta(workspace: WorkspaceRow) {
  return {
    modules: parseWorkspaceModules(workspace.modules_json),
    safety: parseSafetyConfig(workspace.safety_json),
    brief: parseJsonObject(workspace.brief_json),
  };
}
