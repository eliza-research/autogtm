// spec/engine/index.md, "Story: Enforce outreach safety"
import {
  clampLeaseTtlSeconds,
  compareHlc,
  DEFAULT_PULL_LIMIT,
  isRecord,
  MAX_PULL_LIMIT,
  timingSafeEqual,
  type EdgeEventRequest,
  type EdgeEventResponse,
  type LeaseAcquireRequest,
  type LeaseRecord,
  type LeaseReleaseRequest,
  type LeaseRenewRequest,
  type PullResponse,
  type PushResponse,
  type StoredSyncOp,
  type SuppressionRecord,
  type SyncOp,
  type SyncOpKind,
} from "./protocol.ts";

export type SqlValue = string | number | null | ArrayBuffer | Uint8Array;

export interface SqlCursor {
  toArray(): readonly Record<string, unknown>[];
}

export interface SqlExecutor {
  exec(query: string, ...bindings: readonly SqlValue[]): SqlCursor;
}

export type AuthCheckResult =
  | { readonly ok: true; readonly claimed: boolean }
  | { readonly ok: false };

export type LeaseAcquireResult =
  | { readonly ok: true; readonly status: 200; readonly lease: LeaseRecord }
  | { readonly ok: false; readonly status: 403; readonly error: "suppressed"; readonly targetKey: string }
  | { readonly ok: false; readonly status: 409; readonly error: "lease_held"; readonly lease: LeaseRecord };

export type LeaseRenewResult =
  | { readonly ok: true; readonly status: 200; readonly lease: LeaseRecord }
  | { readonly ok: false; readonly status: 409; readonly error: "lease_conflict"; readonly lease: LeaseRecord | null };

export type LeaseReleaseResult =
  | { readonly ok: true; readonly status: 200 }
  | { readonly ok: false; readonly status: 409; readonly error: "lease_held"; readonly lease: LeaseRecord };

export interface PushOpsResult {
  readonly response: PushResponse;
  readonly newSuppressions: readonly string[];
}

export interface EdgeEventApplyResult {
  readonly response: EdgeEventResponse;
  readonly opAccepted: boolean;
  readonly newSuppressions: readonly string[];
}

const DUTY_LEASE_PREFIX = "duty:";
const CONTACT_LEASE_PREFIX = "contact:";
const ORG_LEASE_PREFIX = "org:";

const SCHEMA_STATEMENTS: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS meta (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS ops (
    seq INTEGER PRIMARY KEY AUTOINCREMENT,
    op_id TEXT NOT NULL UNIQUE,
    kind TEXT NOT NULL,
    entity_table TEXT NOT NULL,
    entity_id TEXT NOT NULL,
    hlc TEXT NOT NULL,
    device_id TEXT NOT NULL,
    encrypted INTEGER NOT NULL DEFAULT 0,
    fields_json TEXT,
    payload_json TEXT,
    target_hash TEXT,
    reason TEXT,
    ciphertext TEXT,
    nonce TEXT,
    received_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS field_clocks (
    entity_table TEXT NOT NULL,
    entity_id TEXT NOT NULL,
    field_name TEXT NOT NULL,
    hlc TEXT NOT NULL,
    device_id TEXT NOT NULL,
    value_json TEXT NOT NULL,
    seq INTEGER NOT NULL,
    PRIMARY KEY (entity_table, entity_id, field_name)
  )`,
  `CREATE TABLE IF NOT EXISTS suppressions (
    target_hash TEXT PRIMARY KEY,
    reason TEXT NOT NULL,
    hlc TEXT NOT NULL,
    device_id TEXT NOT NULL,
    seq INTEGER NOT NULL,
    created_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS leases (
    target_key TEXT PRIMARY KEY,
    owner_id TEXT NOT NULL,
    fencing_token INTEGER NOT NULL,
    acquired_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL
  )`,
];

function rowString(row: Record<string, unknown>, key: string): string {
  const value = row[key];
  return typeof value === "string" ? value : "";
}

function rowOptionalString(row: Record<string, unknown>, key: string): string | undefined {
  const value = row[key];
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

function rowNumber(row: Record<string, unknown>, key: string): number {
  const value = row[key];
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "bigint") return Number(value);
  return 0;
}

function parseJsonSafe(raw: string | undefined): unknown {
  if (!raw) return undefined;
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    return undefined;
  }
}

function toOpKind(value: string): SyncOpKind {
  if (value === "append" || value === "suppress") return value;
  return "patch";
}

function toStoredSyncOp(row: Record<string, unknown>): StoredSyncOp {
  const parsedFields = parseJsonSafe(rowOptionalString(row, "fields_json"));
  const fields = isRecord(parsedFields) ? parsedFields : undefined;
  const payload = parseJsonSafe(rowOptionalString(row, "payload_json"));
  const targetHash = rowOptionalString(row, "target_hash");
  const reason = rowOptionalString(row, "reason");
  const ciphertext = rowOptionalString(row, "ciphertext");
  const nonce = rowOptionalString(row, "nonce");
  return {
    seq: rowNumber(row, "seq"),
    opId: rowString(row, "op_id"),
    kind: toOpKind(rowString(row, "kind")),
    entityTable: rowString(row, "entity_table"),
    entityId: rowString(row, "entity_id"),
    hlc: rowString(row, "hlc"),
    deviceId: rowString(row, "device_id"),
    encrypted: rowNumber(row, "encrypted") === 1,
    ...(fields ? { fields } : {}),
    ...(payload !== undefined ? { payload } : {}),
    ...(targetHash ? { targetHash } : {}),
    ...(reason ? { reason } : {}),
    ...(ciphertext ? { ciphertext } : {}),
    ...(nonce ? { nonce } : {}),
    receivedAt: rowNumber(row, "received_at"),
  };
}

function toSuppressionRecord(row: Record<string, unknown>): SuppressionRecord {
  return {
    targetHash: rowString(row, "target_hash"),
    reason: rowString(row, "reason"),
    hlc: rowString(row, "hlc"),
    deviceId: rowString(row, "device_id"),
    seq: rowNumber(row, "seq"),
    createdAt: rowNumber(row, "created_at"),
  };
}

function toLeaseRecord(row: Record<string, unknown>): LeaseRecord {
  return {
    targetKey: rowString(row, "target_key"),
    ownerId: rowString(row, "owner_id"),
    fencingToken: rowNumber(row, "fencing_token"),
    acquiredAt: rowNumber(row, "acquired_at"),
    expiresAt: rowNumber(row, "expires_at"),
  };
}

export class ProjectSyncStore {
  readonly #sql: SqlExecutor;

  constructor(sql: SqlExecutor) {
    this.#sql = sql;
    this.initSchema();
  }

  initSchema(): void {
    for (const statement of SCHEMA_STATEMENTS) {
      this.#sql.exec(statement);
    }
  }

  #getMeta(key: string): string | null {
    const rows = this.#sql.exec("SELECT value FROM meta WHERE key = ?", key).toArray();
    const first = rows[0];
    return first ? rowString(first, "value") : null;
  }

  #setMeta(key: string, value: string): void {
    this.#sql.exec(
      "INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
      key,
      value,
    );
  }

  verifyAuth(tokenHashHex: string, allowClaim: boolean): AuthCheckResult {
    const existing = this.#getMeta("auth_hash");
    if (existing === null) {
      if (allowClaim) {
        this.#setMeta("auth_hash", tokenHashHex);
        return { ok: true, claimed: true };
      }
      return { ok: true, claimed: false };
    }
    if (timingSafeEqual(existing, tokenHashHex)) {
      return { ok: true, claimed: false };
    }
    return { ok: false };
  }

  hasClaimedAuth(): boolean {
    return this.#getMeta("auth_hash") !== null;
  }

  setEdgeAuthHash(edgeTokenHashHex: string): void {
    this.#setMeta("edge_auth_hash", edgeTokenHashHex.toLowerCase());
  }

  getEdgeAuthHash(): string | null {
    return this.#getMeta("edge_auth_hash");
  }

  verifyEdgeAuth(tokenHashHex: string): boolean {
    const primary = this.#getMeta("auth_hash");
    if (primary !== null && timingSafeEqual(primary, tokenHashHex)) {
      return true;
    }
    const edge = this.#getMeta("edge_auth_hash");
    if (edge !== null && timingSafeEqual(edge, tokenHashHex)) {
      return true;
    }
    return false;
  }

  getHeadSeq(): number {
    const rows = this.#sql.exec("SELECT COALESCE(MAX(seq), 0) AS head_seq FROM ops").toArray();
    const first = rows[0];
    return first ? rowNumber(first, "head_seq") : 0;
  }

  #nextFencingToken(): number {
    const currentRaw = this.#getMeta("fencing_counter");
    const current = currentRaw ? Number.parseInt(currentRaw, 10) : 0;
    const next = (Number.isFinite(current) ? current : 0) + 1;
    this.#setMeta("fencing_counter", String(next));
    return next;
  }

  #isSuppressed(targetHash: string): boolean {
    const rows = this.#sql
      .exec("SELECT 1 AS present FROM suppressions WHERE target_hash = ?", targetHash)
      .toArray();
    return rows.length > 0;
  }

  #isLeaseTargetSuppressed(targetKey: string): boolean {
    if (targetKey.startsWith(DUTY_LEASE_PREFIX)) {
      return false;
    }
    if (this.#isSuppressed(targetKey)) {
      return true;
    }
    if (targetKey.startsWith(CONTACT_LEASE_PREFIX)) {
      const targetHash = targetKey.slice(CONTACT_LEASE_PREFIX.length);
      if (targetHash.length > 0 && this.#isSuppressed(targetHash)) {
        return true;
      }
    }
    if (targetKey.startsWith(ORG_LEASE_PREFIX)) {
      const targetHash = targetKey.slice(ORG_LEASE_PREFIX.length);
      if (targetHash.length > 0 && this.#isSuppressed(targetHash)) {
        return true;
      }
    }
    return false;
  }

  #applyPatchFields(op: SyncOp, seq: number): void {
    if (op.encrypted === true || !op.fields) return;
    if (op.entityTable === "suppressions") return;
    for (const [fieldName, fieldValue] of Object.entries(op.fields)) {
      const existingRows = this.#sql
        .exec(
          "SELECT hlc, device_id FROM field_clocks WHERE entity_table = ? AND entity_id = ? AND field_name = ?",
          op.entityTable,
          op.entityId,
          fieldName,
        )
        .toArray();
      const existing = existingRows[0];
      if (existing) {
        const existingHlc = rowString(existing, "hlc");
        const existingDevice = rowString(existing, "device_id");
        const cmp = compareHlc(op.hlc, existingHlc);
        if (cmp < 0 || (cmp === 0 && op.deviceId < existingDevice)) {
          continue;
        }
      }
      this.#sql.exec(
        `INSERT INTO field_clocks (entity_table, entity_id, field_name, hlc, device_id, value_json, seq)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(entity_table, entity_id, field_name) DO UPDATE SET
           hlc = excluded.hlc,
           device_id = excluded.device_id,
           value_json = excluded.value_json,
           seq = excluded.seq`,
        op.entityTable,
        op.entityId,
        fieldName,
        op.hlc,
        op.deviceId,
        JSON.stringify(fieldValue),
        seq,
      );
    }
  }

  #applySuppression(op: SyncOp, seq: number, nowMs: number): string | null {
    const targetHash = op.targetHash ?? op.entityId;
    if (!targetHash) return null;
    const existed = this.#isSuppressed(targetHash);
    const reason = op.reason ?? "stop";
    this.#sql.exec(
      `INSERT OR IGNORE INTO suppressions (target_hash, reason, hlc, device_id, seq, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
      targetHash,
      reason,
      op.hlc,
      op.deviceId,
      seq,
      nowMs,
    );
    return existed ? null : targetHash;
  }

  pushOpsWithMeta(ops: readonly SyncOp[], nowMs: number = Date.now()): PushOpsResult {
    let accepted = 0;
    let duplicates = 0;
    const newSuppressions: string[] = [];
    for (const op of ops) {
      const duplicateRows = this.#sql
        .exec("SELECT seq FROM ops WHERE op_id = ?", op.opId)
        .toArray();
      if (duplicateRows.length > 0) {
        duplicates += 1;
        continue;
      }
      const inserted = this.#sql
        .exec(
          `INSERT INTO ops (
            op_id, kind, entity_table, entity_id, hlc, device_id,
            encrypted, fields_json, payload_json, target_hash, reason, ciphertext, nonce, received_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING seq`,
          op.opId,
          op.kind,
          op.entityTable,
          op.entityId,
          op.hlc,
          op.deviceId,
          op.encrypted === true ? 1 : 0,
          op.fields ? JSON.stringify(op.fields) : null,
          op.payload !== undefined ? JSON.stringify(op.payload) : null,
          op.targetHash ?? null,
          op.reason ?? null,
          op.ciphertext ?? null,
          op.nonce ?? null,
          nowMs,
        )
        .toArray();
      const seq = inserted[0] ? rowNumber(inserted[0], "seq") : this.getHeadSeq();
      if (op.kind === "patch") {
        this.#applyPatchFields(op, seq);
      } else if (op.kind === "suppress") {
        const addedHash = this.#applySuppression(op, seq, nowMs);
        if (addedHash !== null) {
          newSuppressions.push(addedHash);
        }
      }
      accepted += 1;
    }
    return {
      response: {
        ok: true,
        headSeq: this.getHeadSeq(),
        accepted,
        duplicates,
      },
      newSuppressions,
    };
  }

  pushOps(ops: readonly SyncOp[], nowMs: number = Date.now()): PushResponse {
    return this.pushOpsWithMeta(ops, nowMs).response;
  }

  applyEdgeEvent(event: EdgeEventRequest, nowMs: number = Date.now()): EdgeEventApplyResult {
    const eventTimeMs = event.occurredAt ?? nowMs;
    const hlc = `${new Date(eventTimeMs).toISOString()}-0000-edge`;
    const opId = `edge:${event.eventId}`;

    if (event.kind === "unsubscribe" || event.kind === "bounce") {
      const targetHash = event.targetHash ?? "";
      const reason = event.reason ?? event.kind;
      const op: SyncOp = {
        opId,
        kind: "suppress",
        entityTable: "suppressions",
        entityId: targetHash,
        hlc,
        deviceId: "edge",
        targetHash,
        reason,
        ...(event.payload ? { payload: event.payload } : {}),
      };
      const pushed = this.pushOpsWithMeta([op], nowMs);
      return {
        response: {
          ok: true,
          headSeq: pushed.response.headSeq,
          suppressed: true,
        },
        opAccepted: pushed.response.accepted > 0,
        newSuppressions: pushed.newSuppressions,
      };
    }

    const op: SyncOp = {
      opId,
      kind: "append",
      entityTable: "edge_events",
      entityId: event.eventId,
      hlc,
      deviceId: "edge",
      ...(event.targetHash ? { targetHash: event.targetHash } : {}),
      ...(event.reason ? { reason: event.reason } : {}),
      payload: {
        eventId: event.eventId,
        kind: event.kind,
        ...(event.targetHash ? { targetHash: event.targetHash } : {}),
        ...(event.reason ? { reason: event.reason } : {}),
        ...(event.payload ? { payload: event.payload } : {}),
        occurredAt: eventTimeMs,
      },
    };
    const pushed = this.pushOpsWithMeta([op], nowMs);
    return {
      response: {
        ok: true,
        headSeq: pushed.response.headSeq,
        accepted: true,
      },
      opAccepted: pushed.response.accepted > 0,
      newSuppressions: [],
    };
  }

  pull(
    projectId: string,
    since: number,
    limit?: number,
    nowMs: number = Date.now(),
    sinceSuppressionSeq?: number,
  ): PullResponse {
    const safeSince = Number.isFinite(since) && since > 0 ? Math.trunc(since) : 0;
    const rawLimit = limit !== undefined && Number.isFinite(limit) ? Math.trunc(limit) : DEFAULT_PULL_LIMIT;
    const safeLimit = Math.min(Math.max(rawLimit, 1), MAX_PULL_LIMIT);
    const safeSinceSuppressionSeq =
      sinceSuppressionSeq !== undefined && Number.isFinite(sinceSuppressionSeq) && sinceSuppressionSeq > 0
        ? Math.trunc(sinceSuppressionSeq)
        : 0;
    const opRows = this.#sql
      .exec("SELECT * FROM ops WHERE seq > ? ORDER BY seq ASC LIMIT ?", safeSince, safeLimit)
      .toArray();
    const suppressionRows =
      safeSinceSuppressionSeq > 0
        ? this.#sql
            .exec("SELECT * FROM suppressions WHERE seq > ? ORDER BY seq ASC", safeSinceSuppressionSeq)
            .toArray()
        : this.#sql.exec("SELECT * FROM suppressions ORDER BY seq ASC").toArray();
    const leaseRows = this.#sql
      .exec("SELECT * FROM leases WHERE expires_at > ? ORDER BY target_key ASC", nowMs)
      .toArray();
    return {
      ok: true,
      projectId,
      headSeq: this.getHeadSeq(),
      ops: opRows.map(toStoredSyncOp),
      suppressions: suppressionRows.map(toSuppressionRecord),
      leases: leaseRows.map(toLeaseRecord),
    };
  }

  getResolvedEntity(entityTable: string, entityId: string): Record<string, unknown> {
    const rows = this.#sql
      .exec(
        "SELECT field_name, value_json FROM field_clocks WHERE entity_table = ? AND entity_id = ? ORDER BY field_name ASC",
        entityTable,
        entityId,
      )
      .toArray();
    const state: Record<string, unknown> = {};
    for (const row of rows) {
      state[rowString(row, "field_name")] = parseJsonSafe(rowOptionalString(row, "value_json"));
    }
    return state;
  }

  acquireLease(input: LeaseAcquireRequest, nowMs: number = Date.now()): LeaseAcquireResult {
    if (this.#isLeaseTargetSuppressed(input.targetKey)) {
      return { ok: false, status: 403, error: "suppressed", targetKey: input.targetKey };
    }
    const existingRows = this.#sql
      .exec("SELECT * FROM leases WHERE target_key = ?", input.targetKey)
      .toArray();
    const existing = existingRows[0] ? toLeaseRecord(existingRows[0]) : null;
    if (existing && existing.expiresAt > nowMs && existing.ownerId !== input.ownerId) {
      return { ok: false, status: 409, error: "lease_held", lease: existing };
    }
    const fencingToken = this.#nextFencingToken();
    const ttlMs = clampLeaseTtlSeconds(input.ttlSeconds) * 1000;
    const expiresAt = nowMs + ttlMs;
    this.#sql.exec(
      `INSERT INTO leases (target_key, owner_id, fencing_token, acquired_at, expires_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(target_key) DO UPDATE SET
         owner_id = excluded.owner_id,
         fencing_token = excluded.fencing_token,
         acquired_at = excluded.acquired_at,
         expires_at = excluded.expires_at`,
      input.targetKey,
      input.ownerId,
      fencingToken,
      nowMs,
      expiresAt,
    );
    return {
      ok: true,
      status: 200,
      lease: {
        targetKey: input.targetKey,
        ownerId: input.ownerId,
        fencingToken,
        acquiredAt: nowMs,
        expiresAt,
      },
    };
  }

  renewLease(input: LeaseRenewRequest, nowMs: number = Date.now()): LeaseRenewResult {
    const existingRows = this.#sql
      .exec("SELECT * FROM leases WHERE target_key = ?", input.targetKey)
      .toArray();
    const existing = existingRows[0] ? toLeaseRecord(existingRows[0]) : null;
    if (
      !existing ||
      existing.expiresAt <= nowMs ||
      existing.ownerId !== input.ownerId ||
      existing.fencingToken !== input.fencingToken
    ) {
      return { ok: false, status: 409, error: "lease_conflict", lease: existing };
    }
    const ttlMs = clampLeaseTtlSeconds(input.ttlSeconds) * 1000;
    const expiresAt = nowMs + ttlMs;
    this.#sql.exec(
      "UPDATE leases SET expires_at = ? WHERE target_key = ?",
      expiresAt,
      input.targetKey,
    );
    return {
      ok: true,
      status: 200,
      lease: {
        ...existing,
        expiresAt,
      },
    };
  }

  releaseLease(input: LeaseReleaseRequest): LeaseReleaseResult {
    const existingRows = this.#sql
      .exec("SELECT * FROM leases WHERE target_key = ?", input.targetKey)
      .toArray();
    const existing = existingRows[0] ? toLeaseRecord(existingRows[0]) : null;
    if (!existing) {
      return { ok: true, status: 200 };
    }
    if (
      existing.ownerId !== input.ownerId ||
      (input.fencingToken !== undefined && existing.fencingToken !== input.fencingToken)
    ) {
      return { ok: false, status: 409, error: "lease_held", lease: existing };
    }
    this.#sql.exec("DELETE FROM leases WHERE target_key = ?", input.targetKey);
    return { ok: true, status: 200 };
  }
}
