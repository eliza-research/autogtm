// spec/engine/index.md, "Story: Configure composable project modules"
import { randomBytes } from "node:crypto";
import { canAcquireLease, defaultSyncUrl, leaseOwnedBy, resolveSyncUrl, syncCredentialsReady } from "../../gen/engine.ts";
import { isJsonObject, parseJsonObject, readBoolean, readNonEmptyString, readNumber, readString } from "../core/json.ts";
import type { JsonObject } from "../core/json.ts";
import { decryptPayloadE2E, deriveSyncKeys, encryptPayloadE2E, normalizeSyncUrl } from "../core/safety.ts";
import type { ClaimLeaseRow, SyncOp, SyncRecordRow, ToolResponse, WorkspaceRow } from "../core/types.ts";
import { createUlid } from "../core/ulid.ts";
import { defaultModulesConfig, parseWorkspaceModules, queryAll, queryOne } from "../db/database.ts";
import { applyPulledSyncData } from "../sync/applier.ts";
import { loadEncryptedSecret, saveEncryptedSecret } from "../sync/secrets.ts";
import { runSyncWatch } from "../sync/watch.ts";
import type { EngineContext } from "./context.ts";
import { errResponse, getActiveLease, okResponse, resolveHomouBridge, resolveWorkspace } from "./context.ts";

async function maybeConfigureHomouCloudflareSync(
  ctx: EngineContext,
  ws: WorkspaceRow | undefined,
  args: JsonObject,
  projectId: string,
  secretKey: string | undefined,
  syncUrl: string,
  e2e: boolean,
): Promise<boolean> {
  if (!ws) return false;
  const bridge = resolveHomouBridge(ctx, ws, args);
  if (!bridge) return false;
  const res = await bridge.configureCloudflareSync({
    projectId,
    ...(secretKey ? { secretKey } : {}),
    url: syncUrl,
    e2e,
  });
  return res.ok;
}

function generateSecretKey(): string {
  return `agtm_sec_${randomBytes(24).toString("hex")}`;
}

function secretRefKey(workspaceId: string): string {
  return `sync:${workspaceId}`;
}

function persistWorkspaceSecret(ctx: EngineContext, workspaceId: string, secretKey: string, nowMs: number): void {
  const refKey = secretRefKey(workspaceId);
  saveEncryptedSecret(refKey, secretKey, ctx.secretsPath);
  ctx.db
    .prepare(
      `INSERT INTO _sync (id, workspace_id, record_kind, record_key, status, payload_json, updated_at)
       VALUES (?, ?, 'secret_ref', ?, 'active', ?, ?)
       ON CONFLICT(workspace_id, record_kind, record_key)
       DO UPDATE SET status = 'active', payload_json = excluded.payload_json, updated_at = excluded.updated_at`,
    )
    .run(createUlid(nowMs), workspaceId, refKey, JSON.stringify({ ref: refKey }), nowMs);
}

function getSecretForWorkspace(ctx: EngineContext, workspaceId: string, args: JsonObject, nowMs: number): string | undefined {
  const fromArg = readNonEmptyString(args, "secret_key");
  if (fromArg) {
    persistWorkspaceSecret(ctx, workspaceId, fromArg, nowMs);
    return fromArg;
  }
  const fromDisk = loadEncryptedSecret(secretRefKey(workspaceId), ctx.secretsPath);
  if (fromDisk && fromDisk.trim().length > 0) {
    return fromDisk.trim();
  }
  const fromEnv = process.env["AUTOGTM_SYNC_SECRET"];
  if (fromEnv && fromEnv.trim().length > 0) {
    return fromEnv.trim();
  }
  return undefined;
}

function upsertLeaseCache(
  ctx: EngineContext,
  workspaceId: string,
  targetKey: string,
  ownerId: string,
  fencingToken: number,
  expiresAt: number,
  status: "active" | "released",
  nowMs: number,
): ClaimLeaseRow {
  const existing = queryOne<{ id: string }>(
    ctx.db,
    "SELECT id FROM _sync WHERE workspace_id = ? AND record_kind = 'lease_cache' AND record_key = ?",
    workspaceId,
    targetKey,
  );
  if (existing) {
    ctx.db
      .prepare("UPDATE _sync SET holder_id = ?, fencing_token = ?, expires_at = ?, status = ?, updated_at = ? WHERE id = ?")
      .run(ownerId, fencingToken, expiresAt, status, nowMs, existing.id);
  } else {
    ctx.db
      .prepare(
        "INSERT INTO _sync (id, workspace_id, record_kind, record_key, holder_id, fencing_token, expires_at, status, payload_json, updated_at) VALUES (?, ?, 'lease_cache', ?, ?, ?, ?, ?, '{}', ?)",
      )
      .run(createUlid(nowMs), workspaceId, targetKey, ownerId, fencingToken, expiresAt, status, nowMs);
  }
  return { targetKey, ownerId, fencingToken, expiresAt, active: status === "active" && expiresAt > nowMs };
}

async function handleJoin(ctx: EngineContext, args: JsonObject, nowMs: number): Promise<ToolResponse> {
  const projectId = readNonEmptyString(args, "project_id") ?? "";
  const secretKey = readNonEmptyString(args, "secret_key") ?? "";
  if (!syncCredentialsReady(projectId, secretKey.length > 0)) {
    return errResponse("gtm_sync", "join", "join requires both project_id and secret_key");
  }
  const syncUrl = normalizeSyncUrl(readString(args, "url") ?? process.env["AUTOGTM_SYNC_URL"]);
  const syncMode: "cloud" | "cloud_e2e" = readBoolean(args, "e2e") ? "cloud_e2e" : "cloud";
  let ws = queryOne<WorkspaceRow>(ctx.db, "SELECT * FROM workspaces WHERE id = ? AND deleted_at IS NULL", projectId);

  if (!ws) {
    const modules = defaultModulesConfig();
    modules.enabled.sync = true;
    const slug = readNonEmptyString(args, "slug") ?? projectId.toLowerCase().replaceAll(/[^a-z0-9-]+/g, "-");
    const name = readNonEmptyString(args, "name") ?? projectId;
    ctx.db
      .prepare(
        "INSERT INTO workspaces (id, slug, name, brief_json, modules_json, safety_json, sync_mode, sync_url, created_at, updated_at) VALUES (?, ?, ?, '{}', ?, '{\"armed\":false,\"autoSend\":false,\"budgetCapCents\":2500,\"dailySendCap\":30}', ?, ?, ?, ?)",
      )
      .run(projectId, slug, name, JSON.stringify(modules), syncMode, syncUrl, nowMs, nowMs);
    ws = queryOne<WorkspaceRow>(ctx.db, "SELECT * FROM workspaces WHERE id = ?", projectId);
  } else {
    const modules = parseWorkspaceModules(ws.modules_json);
    modules.enabled.sync = true;
    ctx.db
      .prepare("UPDATE workspaces SET modules_json = ?, sync_mode = ?, sync_url = ?, updated_at = ? WHERE id = ?")
      .run(JSON.stringify(modules), syncMode, syncUrl, nowMs, ws.id);
    ws = queryOne<WorkspaceRow>(ctx.db, "SELECT * FROM workspaces WHERE id = ?", ws.id);
  }

  persistWorkspaceSecret(ctx, projectId, secretKey, nowMs);
  const homouSynced = await maybeConfigureHomouCloudflareSync(
    ctx,
    ws,
    args,
    projectId,
    secretKey,
    syncUrl,
    syncMode === "cloud_e2e",
  );
  const keys = deriveSyncKeys(projectId, secretKey);
  return okResponse("gtm_sync", "join", {
    joined: true,
    project_id: projectId,
    sync_url: syncUrl,
    sync_mode: syncMode,
    secret_persisted: true,
    homou_cloudflare_sync_configured: homouSynced,
    auth_token_preview: `${keys.authToken.slice(0, 12)}...`,
    workspace: ws,
  });
}

async function handleLeaseOps(
  ctx: EngineContext,
  ws: WorkspaceRow,
  op: "lease.acquire" | "lease.renew" | "lease.release",
  args: JsonObject,
  nowMs: number,
): Promise<ToolResponse> {
  const targetKey = readNonEmptyString(args, "target_key") ?? readNonEmptyString(args, "contact_id");
  if (!targetKey) {
    return errResponse("gtm_sync", op, `${op} requires target_key (e.g. contact:<id> or duty:dispatch)`);
  }
  const normalizedKey = targetKey.includes(":") ? targetKey : `contact:${targetKey}`;
  const ownerId = readNonEmptyString(args, "owner_id") ?? ctx.actorId;
  const ttlSeconds = Math.max(5, readNumber(args, "ttl_seconds") ?? (normalizedKey === "duty:dispatch" ? 120 : 900));
  const defaultRemote = ws.sync_mode !== "local";
  const useRemote = readBoolean(args, "remote") ?? defaultRemote;
  const secretKey = getSecretForWorkspace(ctx, ws.id, args, nowMs);

  if (useRemote) {
    if (!secretKey) {
      return errResponse("gtm_sync", op, "Remote lease requires persisted sync secret_key (run gtm_sync share or join first)");
    }
    const syncUrl = normalizeSyncUrl(ws.sync_url);
    const { authToken } = deriveSyncKeys(ws.id, secretKey);
    const endpoint = op === "lease.acquire" ? "leases/acquire" : op === "lease.renew" ? "leases/renew" : "leases/release";
    const response = await ctx.fetchImpl(`${syncUrl}/v2/workspaces/${encodeURIComponent(ws.id)}/${endpoint}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${authToken}`,
        "x-autogtm-device": ctx.deviceId,
      },
      body: JSON.stringify({ targetKey: normalizedKey, ownerId, fencingToken: readNumber(args, "fencing_token"), ttlSeconds }),
    });
    const rawBody: unknown = await response.json();
    const body = isJsonObject(rawBody) ? rawBody : {};
    if (!response.ok) {
      return errResponse("gtm_sync", op, readNonEmptyString(body, "error") ?? `Remote lease error (${response.status})`, body);
    }
    if (op === "lease.release") {
      upsertLeaseCache(ctx, ws.id, normalizedKey, ownerId, 0, nowMs, "released", nowMs);
      return okResponse("gtm_sync", op, { released: true, targetKey: normalizedKey, remote: true });
    }
    const remoteLease = isJsonObject(body["lease"]) ? body["lease"] : {};
    const cached = upsertLeaseCache(
      ctx,
      ws.id,
      normalizedKey,
      readNonEmptyString(remoteLease, "ownerId") ?? ownerId,
      readNumber(remoteLease, "fencingToken") ?? 1,
      readNumber(remoteLease, "expiresAt") ?? nowMs + ttlSeconds * 1000,
      "active",
      nowMs,
    );
    return okResponse("gtm_sync", op, { lease: cached, remote: true });
  }

  const current = getActiveLease(ctx.db, ws.id, normalizedKey, nowMs);
  if (op === "lease.acquire") {
    const holder = current ? current.ownerId : "";
    const expired = current ? !current.active : true;
    if (!canAcquireLease(holder, ownerId, expired)) {
      return errResponse("gtm_sync", op, `Lease held by ${holder}`, { lease: current });
    }
    const lease = upsertLeaseCache(ctx, ws.id, normalizedKey, ownerId, (current?.fencingToken ?? 0) + 1, nowMs + ttlSeconds * 1000, "active", nowMs);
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
    const lease = upsertLeaseCache(ctx, ws.id, normalizedKey, ownerId, current.fencingToken, nowMs + ttlSeconds * 1000, "active", nowMs);
    return okResponse("gtm_sync", op, { lease, remote: false });
  }
  if (current && current.active && !leaseOwnedBy(current.ownerId, ownerId, false)) {
    return errResponse("gtm_sync", op, `Cannot release lease held by ${current.ownerId}`, { lease: current });
  }
  upsertLeaseCache(ctx, ws.id, normalizedKey, ownerId, current?.fencingToken ?? 0, nowMs, "released", nowMs);
  return okResponse("gtm_sync", op, { released: true, targetKey: normalizedKey, remote: false });
}

async function handlePush(ctx: EngineContext, ws: WorkspaceRow, args: JsonObject, nowMs: number): Promise<ToolResponse> {
  const secretKey = getSecretForWorkspace(ctx, ws.id, args, nowMs);
  if (!syncCredentialsReady(ws.id, Boolean(secretKey))) {
    return errResponse("gtm_sync", "push", "push requires secret_key (run gtm_sync share or join first)");
  }
  const { authToken, e2eKey, edgeAuthHash } = deriveSyncKeys(ws.id, secretKey ?? "");
  const pendingRows = queryAll<SyncRecordRow>(
    ctx.db,
    "SELECT * FROM _sync WHERE workspace_id = ? AND record_kind = 'outbox_op' AND status = 'pending' ORDER BY updated_at ASC LIMIT 200",
    ws.id,
  );
  const ops: SyncOp[] = pendingRows.map((row) => {
    const parsed = parseJsonObject(row.payload_json);
    const rawPayload = isJsonObject(parsed["payload"]) ? parsed["payload"] : {};
    const isE2e = ws.sync_mode === "cloud_e2e";
    const opKindRaw = readNonEmptyString(parsed, "op_kind");
    const opKind: SyncOp["op_kind"] = opKindRaw === "append" || opKindRaw === "suppress" ? opKindRaw : "patch";
    return {
      op_id: readNonEmptyString(parsed, "op_id") ?? row.record_key,
      op_kind: opKind,
      table_name: readNonEmptyString(parsed, "table_name") ?? "unknown",
      row_id: readNonEmptyString(parsed, "row_id") ?? row.record_key,
      hlc: readNonEmptyString(parsed, "hlc") ?? row.hlc ?? "",
      payload: isE2e ? encryptPayloadE2E(JSON.stringify(rawPayload), e2eKey) : rawPayload,
      encrypted: isE2e,
    };
  });
  const syncUrl = normalizeSyncUrl(ws.sync_url);
  const response = await ctx.fetchImpl(`${syncUrl}/v2/workspaces/${encodeURIComponent(ws.id)}/push`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${authToken}`,
      "x-autogtm-device": ctx.deviceId,
      "x-autogtm-edge-hash": edgeAuthHash,
    },
    body: JSON.stringify({ deviceId: ctx.deviceId, ops }),
  });
  const rawBody: unknown = await response.json();
  const body = isJsonObject(rawBody) ? rawBody : {};
  if (!response.ok) {
    return errResponse("gtm_sync", "push", readNonEmptyString(body, "error") ?? `Sync push failed (${response.status})`, body);
  }
  for (const row of pendingRows) {
    ctx.db.prepare("UPDATE _sync SET status = 'synced', updated_at = ? WHERE id = ?").run(nowMs, row.id);
  }
  const headSeq = readNumber(body, "headSeq") ?? 0;
  ctx.db
    .prepare(
      "INSERT INTO _sync (id, workspace_id, record_kind, record_key, server_seq, status, payload_json, updated_at) VALUES (?, ?, 'cursor', 'head', ?, 'active', '{}', ?) ON CONFLICT(workspace_id, record_kind, record_key) DO UPDATE SET server_seq = excluded.server_seq, updated_at = excluded.updated_at",
    )
    .run(createUlid(nowMs), ws.id, headSeq, nowMs);
  return okResponse("gtm_sync", "push", {
    pushed: ops.length,
    headSeq,
    accepted: readNumber(body, "accepted") ?? ops.length,
    duplicates: readNumber(body, "duplicates") ?? 0,
    sync_url: syncUrl,
  });
}

async function handlePull(ctx: EngineContext, ws: WorkspaceRow, args: JsonObject, nowMs: number): Promise<ToolResponse> {
  const secretKey = getSecretForWorkspace(ctx, ws.id, args, nowMs);
  if (!syncCredentialsReady(ws.id, Boolean(secretKey))) {
    return errResponse("gtm_sync", "pull", "pull requires secret_key (run gtm_sync share or join first)");
  }
  const { authToken, e2eKey } = deriveSyncKeys(ws.id, secretKey ?? "");
  const cursor = queryOne<SyncRecordRow>(
    ctx.db,
    "SELECT * FROM _sync WHERE workspace_id = ? AND record_kind = 'cursor' AND record_key = 'head' LIMIT 1",
    ws.id,
  );
  const supCursor = queryOne<SyncRecordRow>(
    ctx.db,
    "SELECT * FROM _sync WHERE workspace_id = ? AND record_kind = 'cursor' AND record_key = 'suppressions' LIMIT 1",
    ws.id,
  );
  const since = readNumber(args, "since") ?? cursor?.server_seq ?? 0;
  const limit = readNumber(args, "limit") ?? 200;
  const sinceSuppressionSeq = readNumber(args, "since_suppression_seq") ?? supCursor?.server_seq;
  const syncUrl = normalizeSyncUrl(ws.sync_url);
  const supQuery = sinceSuppressionSeq !== undefined ? `&sinceSuppressionSeq=${sinceSuppressionSeq}` : "";
  const response = await ctx.fetchImpl(
    `${syncUrl}/v2/workspaces/${encodeURIComponent(ws.id)}/pull?since=${since}&limit=${limit}${supQuery}`,
    {
      method: "GET",
      headers: { authorization: `Bearer ${authToken}`, "x-autogtm-device": ctx.deviceId },
    },
  );
  const rawBody: unknown = await response.json();
  const body = isJsonObject(rawBody) ? rawBody : {};
  if (!response.ok) {
    return errResponse("gtm_sync", "pull", readNonEmptyString(body, "error") ?? `Sync pull failed (${response.status})`, body);
  }
  const headSeq = readNumber(body, "headSeq") ?? since;
  const rawOps = Array.isArray(body["ops"]) ? body["ops"] : [];
  const decryptedOps: Record<string, unknown>[] = [];
  for (const item of rawOps) {
    if (!isJsonObject(item)) continue;
    const encryptedPayload = typeof item["payload"] === "string" ? item["payload"] : readNonEmptyString(item, "ciphertext");
    if (item["encrypted"] === true && encryptedPayload) {
      decryptedOps.push({ ...item, payload: parseJsonObject(decryptPayloadE2E(encryptedPayload, e2eKey)), encrypted: false });
    } else {
      decryptedOps.push(item);
    }
  }
  const rawSuppressions = Array.isArray(body["suppressions"]) ? body["suppressions"].filter(isJsonObject) : [];
  const rawLeases = Array.isArray(body["leases"]) ? body["leases"].filter(isJsonObject) : [];

  const applyReport = applyPulledSyncData(ctx.db, ws.id, {
    ops: decryptedOps,
    suppressions: rawSuppressions,
    leases: rawLeases,
    nowMs,
  });

  ctx.db
    .prepare(
      "INSERT INTO _sync (id, workspace_id, record_kind, record_key, server_seq, status, payload_json, updated_at) VALUES (?, ?, 'cursor', 'head', ?, 'active', '{}', ?) ON CONFLICT(workspace_id, record_kind, record_key) DO UPDATE SET server_seq = excluded.server_seq, updated_at = excluded.updated_at",
    )
    .run(createUlid(nowMs), ws.id, headSeq, nowMs);

  let maxSupSeq = sinceSuppressionSeq ?? 0;
  for (const sup of rawSuppressions) {
    const seq = readNumber(sup, "seq");
    if (seq !== undefined && seq > maxSupSeq) maxSupSeq = seq;
  }
  if (maxSupSeq > 0) {
    ctx.db
      .prepare(
        "INSERT INTO _sync (id, workspace_id, record_kind, record_key, server_seq, status, payload_json, updated_at) VALUES (?, ?, 'cursor', 'suppressions', ?, 'active', '{}', ?) ON CONFLICT(workspace_id, record_kind, record_key) DO UPDATE SET server_seq = excluded.server_seq, updated_at = excluded.updated_at",
      )
      .run(createUlid(nowMs), ws.id, maxSupSeq, nowMs);
  }

  return okResponse("gtm_sync", "pull", {
    project_id: ws.id,
    headSeq,
    ops: decryptedOps,
    opsApplied: applyReport.opsApplied,
    opsSkippedStale: applyReport.opsSkippedStale,
    suppressionsApplied: applyReport.suppressionsApplied,
    leasesUpdated: applyReport.leasesUpdated,
    sync_url: syncUrl,
  });
}

async function handleWatch(ctx: EngineContext, ws: WorkspaceRow, args: JsonObject, nowMs: number): Promise<ToolResponse> {
  const secretKey = getSecretForWorkspace(ctx, ws.id, args, nowMs);
  if (!syncCredentialsReady(ws.id, Boolean(secretKey))) {
    return errResponse("gtm_sync", "watch", "watch requires secret_key (run gtm_sync share or join first)");
  }
  const { authToken } = deriveSyncKeys(ws.id, secretKey ?? "");
  const syncUrl = normalizeSyncUrl(ws.sync_url);
  const maxAttempts = readNumber(args, "max_attempts") ?? 1;
  const maxFrames = readNumber(args, "max_frames");

  const summary = await runSyncWatch({
    syncUrl,
    projectId: ws.id,
    authToken,
    deviceId: ctx.deviceId,
    maxAttempts,
    ...(maxFrames !== undefined ? { maxFrames } : {}),
    ...(ctx.webSocketFactory ? { webSocketFactory: ctx.webSocketFactory } : {}),
    onHead: async () => {
      await handlePull(ctx, ws, { secret_key: secretKey ?? "" }, Date.now());
    },
    onSuppress: ({ targetHash, reason, kind }) => {
      ctx.db
        .prepare(
          `INSERT OR IGNORE INTO suppressions (
            digest, scope, kind, reason, value_hint, source_workspace_id, created_by, created_at
          ) VALUES (?, 'global', ?, ?, NULL, ?, 'sync:ws', ?)`,
        )
        .run(targetHash, kind, reason, ws.id, Date.now());
      return Promise.resolve();
    },
    onLease: ({ targetKey, lease }) => {
      if (lease) {
        upsertLeaseCache(ctx, ws.id, targetKey, lease.ownerId, lease.fencingToken, lease.expiresAt, "active", Date.now());
      } else {
        upsertLeaseCache(ctx, ws.id, targetKey, "", 0, Date.now(), "released", Date.now());
      }
      return Promise.resolve();
    },
  });

  return okResponse("gtm_sync", "watch", { project_id: ws.id, ...summary });
}

export async function runSyncTool(ctx: EngineContext, args: JsonObject): Promise<ToolResponse> {
  const op = readNonEmptyString(args, "op") ?? "status";
  const nowMs = Date.now();
  if (op === "join") return handleJoin(ctx, args, nowMs);
  const ws = resolveWorkspace(ctx.db, args);
  if (!ws) return errResponse("gtm_sync", op, "Workspace not found");

  if (op === "config") {
    const customUrl = readString(args, "url");
    const syncUrl =
      customUrl !== undefined
        ? normalizeSyncUrl(customUrl)
        : normalizeSyncUrl(process.env["AUTOGTM_SYNC_URL"] ?? resolveSyncUrl(ws.sync_url));
    const modeArg = readNonEmptyString(args, "sync_mode") ?? readNonEmptyString(args, "mode");
    const syncMode: "local" | "cloud" | "cloud_e2e" =
      modeArg === "local" || modeArg === "cloud" || modeArg === "cloud_e2e" ? modeArg : ws.sync_mode;
    const modules = parseWorkspaceModules(ws.modules_json);
    if (syncMode !== "local") modules.enabled.sync = true;
    ctx.db
      .prepare("UPDATE workspaces SET sync_url = ?, sync_mode = ?, modules_json = ?, updated_at = ? WHERE id = ?")
      .run(syncUrl, syncMode, JSON.stringify(modules), nowMs, ws.id);
    const secretKey = getSecretForWorkspace(ctx, ws.id, args, nowMs);
    const homouSynced =
      syncMode !== "local"
        ? await maybeConfigureHomouCloudflareSync(ctx, ws, args, ws.id, secretKey, syncUrl, syncMode === "cloud_e2e")
        : false;
    return okResponse("gtm_sync", op, {
      project_id: ws.id,
      sync_url: syncUrl,
      default_sync_url: defaultSyncUrl,
      sync_mode: syncMode,
      sync_enabled: modules.enabled.sync,
      homou_cloudflare_sync_configured: homouSynced,
    });
  }
  if (op === "share") {
    const rotate = readBoolean(args, "rotate") ?? false;
    let secretKey = rotate ? undefined : getSecretForWorkspace(ctx, ws.id, args, nowMs);
    if (!secretKey) {
      secretKey = generateSecretKey();
      persistWorkspaceSecret(ctx, ws.id, secretKey, nowMs);
    }
    const syncUrl = normalizeSyncUrl(readString(args, "url") ?? process.env["AUTOGTM_SYNC_URL"] ?? ws.sync_url);
    const syncMode: "cloud" | "cloud_e2e" = (readBoolean(args, "e2e") ?? ws.sync_mode === "cloud_e2e") ? "cloud_e2e" : "cloud";
    const modules = parseWorkspaceModules(ws.modules_json);
    modules.enabled.sync = true;
    ctx.db
      .prepare("UPDATE workspaces SET sync_url = ?, sync_mode = ?, modules_json = ?, updated_at = ? WHERE id = ?")
      .run(syncUrl, syncMode, JSON.stringify(modules), nowMs, ws.id);
    const homouSynced = await maybeConfigureHomouCloudflareSync(
      ctx,
      ws,
      args,
      ws.id,
      secretKey,
      syncUrl,
      syncMode === "cloud_e2e",
    );
    const urlFlag = syncUrl === defaultSyncUrl ? "" : ` --url ${syncUrl}`;
    return okResponse("gtm_sync", op, {
      project_id: ws.id,
      secret_key: secretKey,
      secret_persisted: true,
      sync_url: syncUrl,
      sync_mode: syncMode,
      homou_cloudflare_sync_configured: homouSynced,
      join_command: `gtm sync join ${ws.id} ${secretKey}${urlFlag}`,
    });
  }
  if (op === "status") {
    const cursor = queryOne<SyncRecordRow>(
      ctx.db,
      "SELECT * FROM _sync WHERE workspace_id = ? AND record_kind = 'cursor' AND record_key = 'head' LIMIT 1",
      ws.id,
    );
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
      nowMs,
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
      head_seq: cursor?.server_seq ?? 0,
      pending_ops: pendingOps,
      credentials_ready: syncCredentialsReady(ws.id, Boolean(getSecretForWorkspace(ctx, ws.id, args, nowMs))),
      leases,
    });
  }
  if (op === "lease.acquire" || op === "lease.renew" || op === "lease.release") {
    return handleLeaseOps(ctx, ws, op, args, nowMs);
  }
  if (op === "push") return handlePush(ctx, ws, args, nowMs);
  if (op === "pull") return handlePull(ctx, ws, args, nowMs);
  if (op === "watch") return handleWatch(ctx, ws, args, nowMs);
  return errResponse("gtm_sync", op, `Unsupported gtm_sync op "${op}"`);
}
