// spec/engine/index.md, "Story: Configure composable project modules"
import { canAcquireLease, defaultSyncUrl, leaseOwnedBy, resolveSyncUrl, syncCredentialsReady } from "../../gen/engine.ts";
import { isJsonObject, parseJsonObject, readBoolean, readNonEmptyString, readNumber, readObject, readString } from "../core/json.ts";
import type { JsonObject } from "../core/json.ts";
import { decryptText, deriveSyncKeys, encryptText, normalizeSyncUrl } from "../core/safety.ts";
import type { ClaimLeaseRow, SyncRecordRow, ToolResponse, WorkspaceRow } from "../core/types.ts";
import { createUlid } from "../core/ulid.ts";
import {
  createWorkspace,
  defaultModulesConfig,
  insertSuppression,
  parseWorkspaceModules,
  queryAll,
  queryOne,
  requireWorkspace,
} from "../db/database.ts";
import { applyPulledSyncData, saveLease } from "../sync/applier.ts";
import { markRowAsSynced, queueRow } from "../sync/outbox.ts";
import { ensureSyncSecret, loadSyncSecret, saveEncryptedSecret } from "../sync/secrets.ts";
import { runSyncWatch } from "../sync/watch.ts";
import type { EngineContext } from "./context.ts";
import { disabledModule, errResponse, getActiveLease, okResponse, resolveHomouBridge, resolveWorkspace } from "./context.ts";

const PAGE_SIZE = 200;
const NO_SECRET = "requires secret_key (run gtm_sync share or join first)";

async function maybeConfigureHomouCloudflareSync(ctx: EngineContext, ws: WorkspaceRow, secretKey: string | undefined): Promise<boolean> {
  const bridge = resolveHomouBridge(ctx, ws);
  if (!bridge) return false;
  const res = await bridge.configureCloudflareSync({
    projectId: ws.id,
    ...(secretKey ? { secretKey } : {}),
    url: ws.sync_url,
    e2e: ws.sync_mode === "cloud_e2e",
  });
  return res.ok;
}

function updateSyncSettings(
  ctx: EngineContext,
  ws: WorkspaceRow,
  settings: { syncUrl: string; syncMode: WorkspaceRow["sync_mode"] },
): WorkspaceRow {
  const modules = parseWorkspaceModules(ws.modules_json);
  if (settings.syncMode !== "local") modules.enabled.sync = true;
  ctx.db
    .prepare("UPDATE workspaces SET sync_url = ?, sync_mode = ?, modules_json = ?, updated_at = ? WHERE id = ?")
    .run(settings.syncUrl, settings.syncMode, JSON.stringify(modules), Date.now(), ws.id);
  return requireWorkspace(ctx.db, ws.id);
}

function getSecretForWorkspace(ctx: EngineContext, workspaceId: string, args: JsonObject): string | undefined {
  const fromArg = readNonEmptyString(args, "secret_key");
  if (fromArg) {
    saveEncryptedSecret(`sync:${workspaceId}`, fromArg, ctx.secretsPath);
    return fromArg;
  }
  return loadSyncSecret(workspaceId, ctx.secretsPath);
}

function readCursor(ctx: EngineContext, workspaceId: string, key: "head" | "suppressions"): number | undefined {
  const row = queryOne<{ server_seq: number | null }>(
    ctx.db,
    "SELECT server_seq FROM _sync WHERE workspace_id = ? AND record_kind = 'cursor' AND record_key = ?",
    workspaceId,
    key,
  );
  return row?.server_seq ?? undefined;
}

function saveCursor(ctx: EngineContext, workspaceId: string, key: "head" | "suppressions", seq: number): void {
  ctx.db
    .prepare(
      `INSERT INTO _sync (id, workspace_id, record_kind, record_key, server_seq, status, payload_json, updated_at)
       VALUES (?, ?, 'cursor', ?, ?, 'active', '{}', ?)
       ON CONFLICT(workspace_id, record_kind, record_key)
       DO UPDATE SET server_seq = excluded.server_seq, updated_at = excluded.updated_at`,
    )
    .run(createUlid(), workspaceId, key, seq, Date.now());
}

async function callSyncServer(
  ctx: EngineContext,
  ws: WorkspaceRow,
  secretKey: string,
  path: string,
  body?: JsonObject,
): Promise<{ ok: true; body: JsonObject } | { ok: false; error: string; body: JsonObject }> {
  const { authToken, edgeAuthHash } = deriveSyncKeys(ws.id, secretKey);
  const syncUrl = normalizeSyncUrl(ws.sync_url);
  let response: Response;
  try {
    response = await ctx.fetchImpl(`${syncUrl}/v2/workspaces/${encodeURIComponent(ws.id)}/${path}`, {
      method: body ? "POST" : "GET",
      headers: {
        authorization: `Bearer ${authToken}`,
        "x-autogtm-device": ctx.deviceId,
        ...(path === "push" ? { "x-autogtm-edge-hash": edgeAuthHash } : {}),
        ...(body ? { "content-type": "application/json" } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
  } catch (err) {
    return { ok: false, error: `Sync server ${syncUrl} is unreachable: ${err instanceof Error ? err.message : String(err)}`, body: {} };
  }
  const answer = parseJsonObject(await response.text());
  if (response.ok && answer["ok"] === true) return { ok: true, body: answer };
  return { ok: false, error: readNonEmptyString(answer, "error") ?? `Sync server ${syncUrl} answered ${response.status}`, body: answer };
}

async function handleJoin(ctx: EngineContext, args: JsonObject): Promise<ToolResponse> {
  const projectId = readNonEmptyString(args, "project_id") ?? "";
  const secretKey = readNonEmptyString(args, "secret_key") ?? "";
  if (!syncCredentialsReady(projectId, secretKey.length > 0)) {
    return errResponse("gtm_sync", "join", "join requires both project_id and secret_key");
  }
  const syncUrl = normalizeSyncUrl(readString(args, "url") ?? process.env["AUTOGTM_SYNC_URL"]);
  const syncMode = readBoolean(args, "e2e") === false ? "cloud" : "cloud_e2e";
  const existing = queryOne<WorkspaceRow>(ctx.db, "SELECT * FROM workspaces WHERE id = ? AND deleted_at IS NULL", projectId);
  const local =
    existing ??
    createWorkspace(ctx.db, {
      id: projectId,
      slug: readNonEmptyString(args, "slug") ?? projectId.toLowerCase().replaceAll(/[^a-z0-9-]+/g, "-"),
      name: readNonEmptyString(args, "name") ?? projectId,
      modules: defaultModulesConfig(),
      sync_mode: syncMode,
      sync_url: syncUrl,
    });
  const ws = updateSyncSettings(ctx, local, { syncUrl, syncMode });
  if (!existing) markRowAsSynced(ctx.db, projectId, "workspaces", projectId);
  saveEncryptedSecret(`sync:${projectId}`, secretKey, ctx.secretsPath);
  const homouSynced = await maybeConfigureHomouCloudflareSync(ctx, ws, secretKey);
  const pulled = await handlePull(ctx, ws, { since: 0 });
  return okResponse("gtm_sync", "join", {
    joined: true,
    project_id: projectId,
    sync_url: syncUrl,
    sync_mode: syncMode,
    secret_persisted: true,
    homou_cloudflare_sync_configured: homouSynced,
    pulled: pulled.ok,
    ...(pulled.ok ? { opsApplied: pulled.data?.["opsApplied"] } : { pull_error: pulled.error }),
    workspace: requireWorkspace(ctx.db, projectId),
  });
}

async function handleLeaseOps(
  ctx: EngineContext,
  ws: WorkspaceRow,
  op: "lease.acquire" | "lease.renew" | "lease.release",
  args: JsonObject,
): Promise<ToolResponse> {
  const targetKey = readNonEmptyString(args, "target_key") ?? readNonEmptyString(args, "contact_id");
  if (!targetKey) {
    return errResponse("gtm_sync", op, `${op} requires target_key (e.g. contact:<id> or duty:dispatch)`);
  }
  const normalizedKey = targetKey.includes(":") ? targetKey : `contact:${targetKey}`;
  const ownerId = readNonEmptyString(args, "owner_id") ?? ctx.actorId;
  const ttlSeconds = Math.max(5, readNumber(args, "ttl_seconds") ?? (normalizedKey === "duty:dispatch" ? 120 : 900));
  const expiresAt = Date.now() + ttlSeconds * 1000;
  const cacheLease = (lease: Omit<ClaimLeaseRow, "active" | "targetKey">, status: "active" | "released"): ClaimLeaseRow => {
    saveLease(ctx.db, ws.id, { ...lease, targetKey: normalizedKey, status });
    return { ...lease, targetKey: normalizedKey, active: status === "active" };
  };

  if (readBoolean(args, "remote") ?? ws.sync_mode !== "local") {
    const secretKey = getSecretForWorkspace(ctx, ws.id, args);
    if (!secretKey) return errResponse("gtm_sync", op, `Remote lease ${NO_SECRET}`);
    const answer = await callSyncServer(ctx, ws, secretKey, op.replace("lease.", "leases/"), {
      targetKey: normalizedKey,
      ownerId,
      fencingToken: readNumber(args, "fencing_token"),
      ttlSeconds,
    });
    if (!answer.ok) return errResponse("gtm_sync", op, answer.error, answer.body);
    if (op === "lease.release") {
      cacheLease({ ownerId, fencingToken: 0, expiresAt: Date.now() }, "released");
      return okResponse("gtm_sync", op, { released: true, targetKey: normalizedKey, remote: true });
    }
    const remote = readObject(answer.body, "lease");
    const lease = cacheLease(
      {
        ownerId: readNonEmptyString(remote, "ownerId") ?? ownerId,
        fencingToken: readNumber(remote, "fencingToken") ?? 1,
        expiresAt: readNumber(remote, "expiresAt") ?? expiresAt,
      },
      "active",
    );
    return okResponse("gtm_sync", op, { lease, remote: true });
  }

  const current = getActiveLease(ctx.db, ws.id, normalizedKey);
  if (op === "lease.acquire") {
    if (!canAcquireLease(current?.ownerId ?? "", ownerId, !current?.active)) {
      return errResponse("gtm_sync", op, `Lease held by ${current?.ownerId ?? ""}`, { lease: current });
    }
    const lease = cacheLease({ ownerId, fencingToken: (current?.fencingToken ?? 0) + 1, expiresAt }, "active");
    return okResponse("gtm_sync", op, { lease, remote: false });
  }
  if (op === "lease.renew") {
    if (!current || !leaseOwnedBy(current.ownerId, ownerId, !current.active)) {
      return errResponse("gtm_sync", op, "Cannot renew lease not held by requester", { lease: current });
    }
    const expectedToken = readNumber(args, "fencing_token");
    if (expectedToken !== undefined && expectedToken !== current.fencingToken) {
      return errResponse("gtm_sync", op, "Fencing token mismatch", { lease: current });
    }
    const lease = cacheLease({ ownerId, fencingToken: current.fencingToken, expiresAt }, "active");
    return okResponse("gtm_sync", op, { lease, remote: false });
  }
  if (current?.active && !leaseOwnedBy(current.ownerId, ownerId, false)) {
    return errResponse("gtm_sync", op, `Cannot release lease held by ${current.ownerId}`, { lease: current });
  }
  cacheLease({ ownerId, fencingToken: current?.fencingToken ?? 0, expiresAt: Date.now() }, "released");
  return okResponse("gtm_sync", op, { released: true, targetKey: normalizedKey, remote: false });
}

async function handlePush(ctx: EngineContext, ws: WorkspaceRow, args: JsonObject): Promise<ToolResponse> {
  const secretKey = getSecretForWorkspace(ctx, ws.id, args);
  if (!secretKey) return errResponse("gtm_sync", "push", `push ${NO_SECRET}`);
  const { e2eKey } = deriveSyncKeys(ws.id, secretKey);
  const encrypted = ws.sync_mode === "cloud_e2e";
  const totals = { pushed: 0, accepted: 0, duplicates: 0, headSeq: 0 };
  let pending: SyncRecordRow[];
  do {
    pending = queryAll<SyncRecordRow>(
      ctx.db,
      "SELECT * FROM _sync WHERE workspace_id = ? AND record_kind = 'outbox_op' AND status = 'pending' ORDER BY id ASC LIMIT ?",
      ws.id,
      PAGE_SIZE,
    );
    const ops = pending.map((row) => {
      const op = parseJsonObject(row.payload_json);
      return { ...op, encrypted, payload: encrypted ? encryptText("e2e1", JSON.stringify(op["payload"]), e2eKey) : op["payload"] };
    });
    const answer = await callSyncServer(ctx, ws, secretKey, "push", { deviceId: ctx.deviceId, ops });
    if (!answer.ok) return errResponse("gtm_sync", "push", answer.error, { ...answer.body, pushed: totals.pushed });
    for (const row of pending) {
      ctx.db.prepare("UPDATE _sync SET status = 'synced', updated_at = ? WHERE id = ?").run(Date.now(), row.id);
    }
    totals.pushed += ops.length;
    totals.accepted += readNumber(answer.body, "accepted") ?? ops.length;
    totals.duplicates += readNumber(answer.body, "duplicates") ?? 0;
    totals.headSeq = readNumber(answer.body, "headSeq") ?? totals.headSeq;
  } while (pending.length === PAGE_SIZE);
  return okResponse("gtm_sync", "push", { ...totals, sync_url: normalizeSyncUrl(ws.sync_url) });
}

async function handlePull(ctx: EngineContext, ws: WorkspaceRow, args: JsonObject): Promise<ToolResponse> {
  const secretKey = getSecretForWorkspace(ctx, ws.id, args);
  if (!secretKey) return errResponse("gtm_sync", "pull", `pull ${NO_SECRET}`);
  const { e2eKey } = deriveSyncKeys(ws.id, secretKey);
  const totals = { opsApplied: 0, opsSkippedStale: 0, opsRejected: 0, suppressionsApplied: 0, leasesUpdated: 0 };
  const received: JsonObject[] = [];
  let since = readNumber(args, "since") ?? readCursor(ctx, ws.id, "head") ?? 0;
  let sinceSuppression = readNumber(args, "since_suppression_seq") ?? readCursor(ctx, ws.id, "suppressions") ?? 0;
  let headSeq: number;
  let advanced: boolean;
  do {
    const answer = await callSyncServer(
      ctx,
      ws,
      secretKey,
      `pull?since=${since}&limit=${PAGE_SIZE}&sinceSuppressionSeq=${sinceSuppression}`,
    );
    if (!answer.ok) return errResponse("gtm_sync", "pull", answer.error, answer.body);
    const ops = (Array.isArray(answer.body["ops"]) ? answer.body["ops"] : []).filter(isJsonObject).map((op) => {
      const sealed = op["encrypted"] === true ? (readString(op, "payload") ?? readString(op, "ciphertext")) : undefined;
      return sealed ? { ...op, payload: parseJsonObject(decryptText("e2e1", sealed, e2eKey)), encrypted: false } : op;
    });
    const suppressions = (Array.isArray(answer.body["suppressions"]) ? answer.body["suppressions"] : []).filter(isJsonObject);
    const leases = (Array.isArray(answer.body["leases"]) ? answer.body["leases"] : []).filter(isJsonObject);
    const report = applyPulledSyncData(ctx.db, ws.id, { ops, suppressions, leases });
    for (const key of Object.keys(totals) as (keyof typeof totals)[]) totals[key] += report[key];
    received.push(...ops);

    const last = Math.max(since, ...ops.map((op) => readNumber(op, "seq") ?? 0));
    sinceSuppression = Math.max(sinceSuppression, ...suppressions.map((item) => readNumber(item, "seq") ?? 0));
    saveCursor(ctx, ws.id, "head", last);
    saveCursor(ctx, ws.id, "suppressions", sinceSuppression);
    headSeq = readNumber(answer.body, "headSeq") ?? last;
    advanced = last > since;
    since = last;
  } while (advanced && since < headSeq);

  return okResponse("gtm_sync", "pull", {
    project_id: ws.id,
    headSeq,
    ops: received,
    ...totals,
    sync_url: normalizeSyncUrl(ws.sync_url),
  });
}

async function handleWatch(ctx: EngineContext, ws: WorkspaceRow, args: JsonObject): Promise<ToolResponse> {
  const secretKey = getSecretForWorkspace(ctx, ws.id, args);
  if (!secretKey) return errResponse("gtm_sync", "watch", `watch ${NO_SECRET}`);
  const maxFrames = readNumber(args, "max_frames");

  const summary = await runSyncWatch({
    syncUrl: normalizeSyncUrl(ws.sync_url),
    projectId: ws.id,
    authToken: deriveSyncKeys(ws.id, secretKey).authToken,
    deviceId: ctx.deviceId,
    maxAttempts: readNumber(args, "max_attempts") ?? 1,
    ...(maxFrames !== undefined ? { maxFrames } : {}),
    ...(ctx.webSocketFactory ? { webSocketFactory: ctx.webSocketFactory } : {}),
    onHead: async () => {
      const pulled = await handlePull(ctx, ws, {});
      if (!pulled.ok) throw new Error(`Stopped watching, because a pull failed: ${pulled.error ?? "unknown error"}`);
    },
    onSuppress: ({ targetHash, reason, kind }) => {
      insertSuppression(ctx.db, { digest: targetHash, kind, reason, source_workspace_id: ws.id, created_by: "sync" });
    },
    onLease: ({ targetKey, lease }) => {
      saveLease(ctx.db, ws.id, {
        ...(lease ?? { ownerId: "", fencingToken: 0, expiresAt: Date.now() }),
        targetKey,
        status: lease ? "active" : "released",
      });
    },
  });

  return okResponse("gtm_sync", "watch", { project_id: ws.id, ...summary });
}

export async function runSyncTool(ctx: EngineContext, args: JsonObject): Promise<ToolResponse> {
  const op = readNonEmptyString(args, "op") ?? "status";
  if (op === "join") return handleJoin(ctx, args);
  const ws = resolveWorkspace(ctx.db, args);
  if (!ws) return errResponse("gtm_sync", op, "Workspace not found");

  if (op === "config") {
    const customUrl = readString(args, "url") ?? process.env["AUTOGTM_SYNC_URL"] ?? resolveSyncUrl(ws.sync_url);
    const mode = readNonEmptyString(args, "sync_mode") ?? readNonEmptyString(args, "mode");
    const updated = updateSyncSettings(ctx, ws, {
      syncUrl: normalizeSyncUrl(customUrl),
      syncMode: mode === "local" || mode === "cloud" || mode === "cloud_e2e" ? mode : ws.sync_mode,
    });
    const secretKey = getSecretForWorkspace(ctx, ws.id, args);
    return okResponse("gtm_sync", op, {
      project_id: ws.id,
      sync_url: updated.sync_url,
      default_sync_url: defaultSyncUrl,
      sync_mode: updated.sync_mode,
      sync_enabled: parseWorkspaceModules(updated.modules_json).enabled.sync,
      homou_cloudflare_sync_configured:
        updated.sync_mode !== "local" && (await maybeConfigureHomouCloudflareSync(ctx, updated, secretKey)),
    });
  }
  if (op === "share") {
    const secretKey = getSecretForWorkspace(ctx, ws.id, args) ?? ensureSyncSecret(ws.id, ctx.secretsPath);
    const encrypted = readBoolean(args, "e2e") ?? ws.sync_mode !== "cloud";
    const updated = updateSyncSettings(ctx, ws, {
      syncUrl: normalizeSyncUrl(readString(args, "url") ?? process.env["AUTOGTM_SYNC_URL"] ?? ws.sync_url),
      syncMode: encrypted ? "cloud_e2e" : "cloud",
    });
    queueRow(ctx, ws.id, "workspaces", ws.id);
    const flags = `${updated.sync_url === defaultSyncUrl ? "" : ` --url ${updated.sync_url}`}${encrypted ? "" : " --e2e false"}`;
    return okResponse("gtm_sync", op, {
      project_id: ws.id,
      secret_key: secretKey,
      secret_persisted: true,
      sync_url: updated.sync_url,
      sync_mode: updated.sync_mode,
      homou_cloudflare_sync_configured: await maybeConfigureHomouCloudflareSync(ctx, updated, secretKey),
      join_command: `gtm sync join ${ws.id} ${secretKey}${flags}`,
    });
  }
  if (op === "status") {
    const pendingOps =
      queryOne<{ c: number }>(
        ctx.db,
        "SELECT COUNT(*) as c FROM _sync WHERE workspace_id = ? AND record_kind = 'outbox_op' AND status = 'pending'",
        ws.id,
      )?.c ?? 0;
    const leases = queryAll<SyncRecordRow>(
      ctx.db,
      "SELECT * FROM _sync WHERE workspace_id = ? AND record_kind = 'lease_cache' AND status = 'active' AND expires_at > ?",
      ws.id,
      Date.now(),
    ).map((row) => ({
      targetKey: row.record_key,
      ownerId: row.holder_id ?? "",
      fencingToken: row.fencing_token ?? 0,
      expiresAt: row.expires_at ?? 0,
      active: true,
    }));
    return okResponse("gtm_sync", op, {
      project_id: ws.id,
      sync_enabled: parseWorkspaceModules(ws.modules_json).enabled.sync,
      sync_mode: ws.sync_mode,
      sync_url: normalizeSyncUrl(ws.sync_url),
      head_seq: readCursor(ctx, ws.id, "head") ?? 0,
      pending_ops: pendingOps,
      credentials_ready: syncCredentialsReady(ws.id, getSecretForWorkspace(ctx, ws.id, args) !== undefined),
      leases,
    });
  }

  const disabled = disabledModule(ws, ["sync"]);
  if (disabled) return errResponse("gtm_sync", op, disabled);
  if (op === "lease.acquire" || op === "lease.renew" || op === "lease.release") return handleLeaseOps(ctx, ws, op, args);
  if (op === "push") return handlePush(ctx, ws, args);
  if (op === "pull") return handlePull(ctx, ws, args);
  if (op === "watch") return handleWatch(ctx, ws, args);
  return errResponse("gtm_sync", op, `Unsupported gtm_sync op "${op}"`);
}
