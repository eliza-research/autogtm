// spec/engine/index.md, "Story: Configure composable project modules"
import { canAcquireLease, defaultSyncUrl, leaseOwnedBy, resolveSyncUrl, sharingAllowed, syncCredentialsReady } from "../../gen/engine.ts";
import { isJsonObject, parseJsonObject, readBoolean, readNonEmptyString, readNumber, readObject, readString } from "../core/json.ts";
import type { JsonObject } from "../core/json.ts";
import { decryptText, deriveSyncKeys, encryptText, normalizeSyncUrl } from "../core/safety.ts";
import type { ClaimLeaseRow, OutreachDraftRow, SyncPullApplyReport, SyncRecordRow, ToolResponse, WorkspaceRow } from "../core/types.ts";
import { createUlid } from "../core/ulid.ts";
import { parseWorkspaceModules, queryAll, queryOne, requireWorkspace } from "../db/database.ts";
import { insertSuppression } from "../db/suppressions.ts";
import { describeHomouSync } from "../homou/launcher.ts";
import { applyPulledSyncData, saveLease } from "../sync/applier.ts";
import { acceptRemoteProject, forgetRemoteProject, markStopKnown, queueChanges } from "../sync/outbox.ts";
import { ensureSyncSecret, loadSyncSecret, saveSyncSecret } from "../sync/secrets.ts";
import { runSyncWatch } from "../sync/watch.ts";
import type { EngineContext } from "./context.ts";
import { disabledModule, errResponse, getActiveLease, okResponse, resolveHomouBridge, resolveWorkspace, SHARING_IS_OFF } from "./context.ts";
import { pressSkip } from "./review.ts";
import { enforceStops } from "./stops.ts";

const PAGE_SIZE = 200;
const PAGE_BYTES = 4 * 1024 * 1024;
const REFUSALS = [400, 401, 403, 404];
const NOT_SHARED = "This project is not shared yet. Run gtm_sync share, or join it with the line a teammate gives you";

async function findHomouSyncProblem(ctx: EngineContext, ws: WorkspaceRow): Promise<string | null> {
  const bridge = resolveHomouBridge(ctx, ws);
  const ownSync = bridge ? await describeHomouSync(bridge) : null;
  return ownSync?.cloudflareProjectId === ws.id ? (ownSync.warnings[0] ?? null) : null;
}

function saveSyncSettings(ctx: EngineContext, ws: Pick<WorkspaceRow, "id" | "sync_url" | "sync_mode">): WorkspaceRow {
  ctx.db
    .prepare("UPDATE workspaces SET sync_url = ?, sync_mode = ?, updated_at = ? WHERE id = ?")
    .run(ws.sync_url, ws.sync_mode, Date.now(), ws.id);
  return requireWorkspace(ctx.db, ws.id);
}

function findSyncKey(ctx: EngineContext, ws: WorkspaceRow): string | undefined {
  return ws.sync_mode === "local" ? undefined : loadSyncSecret(ws, ctx.secretsPath);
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
): Promise<{ ok: true; body: JsonObject } | { ok: false; status: number; error: string; body: JsonObject }> {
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
    return { ok: false, status: 0, error: `Sync server ${syncUrl} is unreachable: ${err instanceof Error ? err.message : String(err)}`, body: {} };
  }
  const answer = parseJsonObject(await response.text());
  if (response.ok && answer["ok"] === true) return { ok: true, body: answer };
  const { status } = response;
  return { ok: false, status, error: readNonEmptyString(answer, "error") ?? `Sync server ${syncUrl} answered ${status}`, body: answer };
}

async function handleJoin(ctx: EngineContext, args: JsonObject): Promise<ToolResponse> {
  const projectId = readNonEmptyString(args, "project_id") ?? "";
  const secretKey = readNonEmptyString(args, "secret_key") ?? "";
  if (!syncCredentialsReady(projectId, secretKey.length > 0)) {
    return errResponse("gtm_sync", "join", "join requires both project_id and secret_key");
  }
  const known = queryOne<WorkspaceRow>(ctx.db, "SELECT * FROM workspaces WHERE id = ? AND deleted_at IS NULL", projectId);
  if (!known) {
    return errResponse(
      "gtm_sync",
      "join",
      `${SHARING_IS_OFF} To join anyway, make the project here first: gtm setup init --id ${projectId} --name "${projectId}", then gtm setup modules.enable --workspace-id ${projectId} --module sync, then run join again.`,
    );
  }
  if (!sharingAllowed(parseWorkspaceModules(known.modules_json).enabled.sync, projectId, secretKey.length > 0)) {
    return errResponse("gtm_sync", "join", disabledModule(known, ["sync"]) ?? NOT_SHARED);
  }
  const problem = await findHomouSyncProblem(ctx, known);
  if (problem) return errResponse("gtm_sync", "join", problem);
  const isFirstJoin = readCursor(ctx, projectId, "head") === undefined;
  if (isFirstJoin) acceptRemoteProject(ctx.db, projectId);
  const ws = saveSyncSettings(ctx, {
    id: projectId,
    sync_url: normalizeSyncUrl(readString(args, "url") ?? process.env["AUTOGTM_SYNC_URL"]),
    sync_mode: readBoolean(args, "e2e") === false ? "cloud" : "cloud_e2e",
  });
  const pulled = await pullChanges(ctx, ws, secretKey, 0);
  const failure = !pulled.ok
    ? (pulled.error ?? "the pull failed")
    : pulled.data?.["headSeq"] === 0
      ? `${ws.sync_url} has nothing of this project yet, so it cannot check the key. Whoever shares it has to run gtm sync push first`
      : undefined;
  if (failure) {
    saveSyncSettings(ctx, known);
    if (isFirstJoin) forgetRemoteProject(ctx.db, projectId);
    return errResponse("gtm_sync", "join", `Not joined: ${failure}. A key that was saved before is still there`);
  }
  saveSyncSecret(ws, secretKey, ctx.secretsPath);
  return okResponse("gtm_sync", "join", {
    ...pulled.data,
    ops: undefined,
    joined: true,
    sync_mode: ws.sync_mode,
    secret_persisted: true,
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
    const secretKey = findSyncKey(ctx, ws);
    if (!secretKey) return errResponse("gtm_sync", op, NOT_SHARED);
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

async function handlePush(ctx: EngineContext, ws: WorkspaceRow): Promise<ToolResponse> {
  const secretKey = findSyncKey(ctx, ws);
  if (!secretKey) return errResponse("gtm_sync", "push", NOT_SHARED);
  queueChanges(ctx, 0);
  const { e2eKey } = deriveSyncKeys(ws.id, secretKey);
  const encrypted = ws.sync_mode !== "cloud";
  const totals = { pushed: 0, accepted: 0, duplicates: 0, headSeq: 0 };
  let hasMore: boolean;
  do {
    const waiting = queryAll<SyncRecordRow>(
      ctx.db,
      "SELECT * FROM _sync WHERE workspace_id = ? AND record_kind = 'outbox_op' AND status = 'pending' ORDER BY id ASC LIMIT ?",
      ws.id,
      PAGE_SIZE,
    );
    let bytes = 0;
    const tooMuch = waiting.findIndex((row) => (bytes += Buffer.byteLength(row.payload_json)) > PAGE_BYTES);
    const pending = tooMuch === -1 ? waiting : waiting.slice(0, Math.max(1, tooMuch));
    hasMore = pending.length < waiting.length || waiting.length === PAGE_SIZE;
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
  } while (hasMore);
  return okResponse("gtm_sync", "push", { ...totals, sync_url: normalizeSyncUrl(ws.sync_url) });
}

function describePull(totals: SyncPullApplyReport, readable: number): string[] {
  return [
    ...(totals.opsRejected > 0 ? [`${totals.opsRejected} changes from teammates could not be used and are not in this copy`] : []),
    ...(readable > 0
      ? [`${readable} changes arrived unencrypted: a teammate's copy uploads readable text. It has to join again with --e2e true`]
      : []),
  ];
}

async function pullChanges(ctx: EngineContext, ws: WorkspaceRow, secretKey: string, from: number): Promise<ToolResponse> {
  const { e2eKey } = deriveSyncKeys(ws.id, secretKey);
  const totals: SyncPullApplyReport = { opsApplied: 0, opsSkippedStale: 0, opsRejected: 0, suppressionsApplied: 0, leasesUpdated: 0 };
  const received: JsonObject[] = [];
  queueChanges(ctx, 0);
  const stagedHere = queryAll<OutreachDraftRow>(
    ctx.db,
    "SELECT * FROM outreach_drafts WHERE workspace_id = ? AND status = 'staged' AND homou_approval_url IS NOT NULL",
    ws.id,
  );
  let readable = 0;
  let since = from;
  let sinceSuppression = from === 0 ? 0 : (readCursor(ctx, ws.id, "suppressions") ?? 0);
  let headSeq = from;
  let advanced: boolean;
  let failure: { error: string; body: JsonObject } | undefined;
  do {
    const answer = await callSyncServer(
      ctx,
      ws,
      secretKey,
      `pull?since=${since}&limit=${PAGE_SIZE}&sinceSuppressionSeq=${sinceSuppression}`,
    );
    if (!answer.ok) {
      failure = answer;
      break;
    }
    const ops = (Array.isArray(answer.body["ops"]) ? answer.body["ops"] : []).filter(isJsonObject).map((op) => {
      const sealed = op["encrypted"] === true ? (readString(op, "payload") ?? readString(op, "ciphertext")) : undefined;
      if (!sealed && ws.sync_mode !== "cloud" && op["kind"] === "patch" && !readString(op, "deviceId")?.startsWith("homou-")) readable += 1;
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

  for (const draft of stagedHere) {
    ctx.db
      .prepare("UPDATE outreach_drafts SET status = 'pending_approval', updated_at = ? WHERE id = ? AND status = 'staged' AND copy_sha256 <> ?")
      .run(Date.now(), draft.id, draft.copy_sha256);
  }
  const homou = await enforceStops(ctx);
  if (failure) return errResponse("gtm_sync", "pull", failure.error, failure.body);
  return okResponse("gtm_sync", "pull", {
    project_id: ws.id,
    headSeq,
    ops: received,
    ...totals,
    stillInHomou: homou.stillInHomou,
    warnings: [...describePull(totals, readable), ...(homou.cards.length > 0 ? [pressSkip(homou.cards)] : [])],
    sync_url: normalizeSyncUrl(ws.sync_url),
  });
}

async function handlePull(ctx: EngineContext, ws: WorkspaceRow, args: JsonObject): Promise<ToolResponse> {
  const secretKey = findSyncKey(ctx, ws);
  if (!secretKey) return errResponse("gtm_sync", "pull", NOT_SHARED);
  return pullChanges(ctx, ws, secretKey, readNumber(args, "since") ?? readCursor(ctx, ws.id, "head") ?? 0);
}

async function handleWatch(ctx: EngineContext, ws: WorkspaceRow, args: JsonObject): Promise<ToolResponse> {
  const secretKey = findSyncKey(ctx, ws);
  if (!secretKey) return errResponse("gtm_sync", "watch", NOT_SHARED);
  const maxFrames = readNumber(args, "max_frames");
  const maxAttempts = readNumber(args, "max_attempts");
  const warnings = new Set<string>();

  const summary = await runSyncWatch({
    syncUrl: normalizeSyncUrl(ws.sync_url),
    projectId: ws.id,
    authToken: deriveSyncKeys(ws.id, secretKey).authToken,
    deviceId: ctx.deviceId,
    ...(maxAttempts !== undefined ? { maxAttempts } : {}),
    ...(maxFrames !== undefined ? { maxFrames } : {}),
    ...(ctx.webSocketFactory ? { webSocketFactory: ctx.webSocketFactory } : {}),
    checkServer: async () => {
      const answer = await callSyncServer(ctx, ws, secretKey, "pull?limit=1");
      if (!answer.ok && REFUSALS.includes(answer.status)) throw new Error(`Stopped watching, because ${normalizeSyncUrl(ws.sync_url)} refused: ${answer.error}`);
      if (answer.ok && answer.body["headSeq"] === 0) throw new Error(`There is nothing to watch yet: ${normalizeSyncUrl(ws.sync_url)} has nothing of this project. Run gtm sync push first`);
    },
    onHead: async () => {
      const pulled = await handlePull(ctx, ws, {});
      if (!pulled.ok) throw new Error(`Stopped watching, because a pull failed: ${pulled.error ?? "unknown error"}`);
      for (const warning of (pulled.data?.["warnings"] ?? []) as string[]) warnings.add(warning);
    },
    onSuppress: async ({ targetHash, reason, kind }) => {
      const isNew = insertSuppression(ctx.db, { digest: targetHash, kind, reason, source_workspace_id: ws.id, created_by: "sync", old_code: 1 });
      markStopKnown(ctx.db, ws.id, targetHash, "0");
      if (isNew) await enforceStops(ctx);
    },
    onLease: ({ targetKey, lease }) => {
      saveLease(ctx.db, ws.id, {
        ...(lease ?? { ownerId: "", fencingToken: 0, expiresAt: Date.now() }),
        targetKey,
        status: lease ? "active" : "released",
      });
    },
  });

  const data = { project_id: ws.id, ...summary, warnings: [...warnings] };
  if (!summary.opened) return errResponse("gtm_sync", "watch", `The live channel never opened, ${summary.attempts} tries at ${summary.url}`, data);
  return okResponse("gtm_sync", "watch", data);
}

export async function runSyncTool(ctx: EngineContext, args: JsonObject): Promise<ToolResponse> {
  const op = readNonEmptyString(args, "op") ?? "status";
  if (op === "join") return handleJoin(ctx, args);
  const ws = resolveWorkspace(ctx.db, args);
  if (!ws) return errResponse("gtm_sync", op, "Workspace not found");

  if (op === "config") {
    const mode = readNonEmptyString(args, "sync_mode") ?? readNonEmptyString(args, "mode");
    if (mode !== undefined && mode !== "local" && mode !== "cloud" && mode !== "cloud_e2e") {
      return errResponse("gtm_sync", op, `Unknown sync_mode "${mode}"; expected local, cloud or cloud_e2e`);
    }
    if (mode !== undefined && mode !== "local" && ws.sync_mode === "local") return errResponse("gtm_sync", op, NOT_SHARED);
    const updated = saveSyncSettings(ctx, {
      id: ws.id,
      sync_url: normalizeSyncUrl(readString(args, "url") ?? process.env["AUTOGTM_SYNC_URL"] ?? resolveSyncUrl(ws.sync_url)),
      sync_mode: mode ?? ws.sync_mode,
    });
    return okResponse("gtm_sync", op, {
      project_id: ws.id,
      sync_url: updated.sync_url,
      default_sync_url: defaultSyncUrl,
      sync_mode: updated.sync_mode,
      sync_enabled: parseWorkspaceModules(updated.modules_json).enabled.sync,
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
      credentials_ready: syncCredentialsReady(ws.id, loadSyncSecret(ws, ctx.secretsPath) !== undefined),
      leases,
    });
  }

  const disabled = disabledModule(ws, ["sync"]);
  if (disabled) return errResponse("gtm_sync", op, disabled);
  if (op === "share") {
    const problem = await findHomouSyncProblem(ctx, ws);
    if (problem) return errResponse("gtm_sync", op, problem);
    const encrypted = readBoolean(args, "e2e") ?? ws.sync_mode !== "cloud";
    const sync_url = normalizeSyncUrl(readString(args, "url") ?? process.env["AUTOGTM_SYNC_URL"] ?? ws.sync_url);
    const secretKey = ensureSyncSecret({ id: ws.id, sync_url }, ctx.secretsPath);
    const updated = saveSyncSettings(ctx, { id: ws.id, sync_url, sync_mode: encrypted ? "cloud_e2e" : "cloud" });
    const url = updated.sync_url === defaultSyncUrl ? "" : ` --url ${updated.sync_url}`;
    return okResponse("gtm_sync", op, {
      project_id: ws.id,
      secret_key: secretKey,
      secret_persisted: true,
      sync_url: updated.sync_url,
      sync_mode: updated.sync_mode,
      join_command: `gtm sync join ${ws.id} ${secretKey}${url} --e2e ${encrypted}`,
      uploads: `Nothing yet. gtm sync push uploads this project's records and every STOP code to ${updated.sync_url}. The records are ${encrypted ? "encrypted first" : "readable there"}; the STOP codes are not encrypted.`,
    });
  }
  if (op === "lease.acquire" || op === "lease.renew" || op === "lease.release") return handleLeaseOps(ctx, ws, op, args);
  if (op === "push") return handlePush(ctx, ws);
  if (op === "pull") return handlePull(ctx, ws, args);
  if (op === "watch") return handleWatch(ctx, ws, args);
  return errResponse("gtm_sync", op, `Unsupported gtm_sync op "${op}"`);
}
