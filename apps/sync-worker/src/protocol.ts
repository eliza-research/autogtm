// spec/engine/index.md, "Story: Enforce outreach safety"
export const DEFAULT_SYNC_HOST = "https://autogtm.xyz";
export const SYNC_AUTH_INFO = "autogtm-v2-auth";
export const SYNC_E2E_INFO = "autogtm-v2-e2e";
export const SYNC_EDGE_INFO = "autogtm-v2-edge";
export const DUTY_DISPATCH_TARGET_KEY = "duty:dispatch";
export const SYNC_SERVICE_NAME = "autogtm-sync";
export const SYNC_PROTOCOL_VERSION = 2;
export const DEFAULT_LEASE_TTL_SECONDS = 900;
export const MIN_LEASE_TTL_SECONDS = 5;
export const MAX_LEASE_TTL_SECONDS = 86_400;
export const DEFAULT_PULL_LIMIT = 200;
export const MAX_PULL_LIMIT = 500;
export const MAX_PUSH_BATCH = 500;

export type SyncOpKind = "patch" | "append" | "suppress";
export type EdgeEventKind = "unsubscribe" | "bounce" | "booking";

export interface EdgeEventRequest {
  readonly eventId: string;
  readonly kind: EdgeEventKind;
  readonly targetHash?: string;
  readonly reason?: string;
  readonly payload?: Readonly<Record<string, unknown>>;
  readonly occurredAt?: number;
}

export type EdgeEventResponse =
  | { readonly ok: true; readonly headSeq: number; readonly suppressed: true }
  | { readonly ok: true; readonly headSeq: number; readonly accepted: true };

export interface EdgeRegisterRequest {
  readonly edgeAuthHash?: string;
  readonly edgeToken?: string;
}

export interface EdgeRegisterResponse {
  readonly ok: true;
  readonly edgeRegistered: true;
}

export interface SyncOp {
  readonly opId: string;
  readonly kind: SyncOpKind;
  readonly entityTable: string;
  readonly entityId: string;
  readonly hlc: string;
  readonly deviceId: string;
  readonly encrypted?: boolean;
  readonly fields?: Readonly<Record<string, unknown>>;
  readonly payload?: unknown;
  readonly targetHash?: string;
  readonly reason?: string;
  readonly ciphertext?: string;
  readonly nonce?: string;
}

export interface StoredSyncOp {
  readonly seq: number;
  readonly opId: string;
  readonly kind: SyncOpKind;
  readonly entityTable: string;
  readonly entityId: string;
  readonly hlc: string;
  readonly deviceId: string;
  readonly encrypted: boolean;
  readonly fields?: Readonly<Record<string, unknown>>;
  readonly payload?: unknown;
  readonly targetHash?: string;
  readonly reason?: string;
  readonly ciphertext?: string;
  readonly nonce?: string;
  readonly receivedAt: number;
}

export interface SuppressionRecord {
  readonly targetHash: string;
  readonly reason: string;
  readonly hlc: string;
  readonly deviceId: string;
  readonly seq: number;
  readonly createdAt: number;
}

export interface LeaseRecord {
  readonly targetKey: string;
  readonly ownerId: string;
  readonly fencingToken: number;
  readonly acquiredAt: number;
  readonly expiresAt: number;
}

export interface PushRequest {
  readonly deviceId: string;
  readonly ops: readonly SyncOp[];
}

export interface PushResponse {
  readonly ok: true;
  readonly headSeq: number;
  readonly accepted: number;
  readonly duplicates: number;
}

export interface PullResponse {
  readonly ok: true;
  readonly projectId: string;
  readonly headSeq: number;
  readonly ops: readonly StoredSyncOp[];
  readonly suppressions: readonly SuppressionRecord[];
  readonly leases: readonly LeaseRecord[];
}

export interface LeaseAcquireRequest {
  readonly targetKey: string;
  readonly ownerId: string;
  readonly ttlSeconds?: number;
}

export interface LeaseRenewRequest {
  readonly targetKey: string;
  readonly ownerId: string;
  readonly fencingToken: number;
  readonly ttlSeconds?: number;
}

export interface LeaseReleaseRequest {
  readonly targetKey: string;
  readonly ownerId: string;
  readonly fencingToken?: number;
}

export interface HealthResponse {
  readonly ok: true;
  readonly service: typeof SYNC_SERVICE_NAME;
  readonly version: typeof SYNC_PROTOCOL_VERSION;
}

export interface WsHeadNotification {
  readonly type: "head";
  readonly headSeq: number;
  readonly projectId: string;
}

export interface WsLeaseNotification {
  readonly type: "lease";
  readonly projectId: string;
  readonly targetKey: string;
  readonly lease: LeaseRecord | null;
}

export interface WsSuppressNotification {
  readonly type: "suppress";
  readonly projectId: string;
  readonly headSeq: number;
  readonly targetHashes: readonly string[];
}

const TEXT_ENCODER = new TextEncoder();
const PROJECT_ID_PATTERN = /^[a-zA-Z0-9._-]{1,128}$/u;
const SHA256_HEX_PATTERN = /^[a-f0-9]{64}$/iu;

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readNonEmptyString(record: Record<string, unknown>, keys: readonly string[]): string | null {
  for (const key of keys) {
    const raw = record[key];
    if (typeof raw === "string" && raw.trim().length > 0) {
      return raw.trim();
    }
  }
  return null;
}

function readOptionalNumber(record: Record<string, unknown>, keys: readonly string[]): number | undefined {
  for (const key of keys) {
    const raw = record[key];
    if (typeof raw === "number" && Number.isFinite(raw)) {
      return raw;
    }
  }
  return undefined;
}

export function isValidProjectId(projectId: string): boolean {
  return PROJECT_ID_PATTERN.test(projectId);
}

export function isValidSha256Hex(value: string): boolean {
  return SHA256_HEX_PATTERN.test(value);
}

export function bytesToHex(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i++) {
    out += (bytes[i] ?? 0).toString(16).padStart(2, "0");
  }
  return out;
}

function toArrayBuffer(data: string | Uint8Array | ArrayBuffer): ArrayBuffer {
  if (typeof data === "string") {
    const encoded = TEXT_ENCODER.encode(data);
    return encoded.buffer.slice(encoded.byteOffset, encoded.byteOffset + encoded.byteLength);
  }
  if (data instanceof ArrayBuffer) {
    return data;
  }
  const copy = new Uint8Array(data.byteLength);
  copy.set(data);
  return copy.buffer;
}

export async function sha256Hex(data: string | Uint8Array | ArrayBuffer): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest("SHA-256", toArrayBuffer(data));
  return bytesToHex(new Uint8Array(digest));
}

export async function deriveHkdfKeyBytes(
  secretKey: string,
  projectId: string,
  info: string,
  lengthBytes = 32,
): Promise<Uint8Array> {
  const ikm = toArrayBuffer(secretKey);
  const salt = toArrayBuffer(projectId);
  const infoBuffer = toArrayBuffer(info);
  const baseKey = await globalThis.crypto.subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]);
  const bits = await globalThis.crypto.subtle.deriveBits(
    {
      name: "HKDF",
      hash: "SHA-256",
      salt,
      info: infoBuffer,
    },
    baseKey,
    lengthBytes * 8,
  );
  return new Uint8Array(bits);
}

export async function deriveAuthToken(secretKey: string, projectId: string): Promise<string> {
  const bytes = await deriveHkdfKeyBytes(secretKey, projectId, SYNC_AUTH_INFO, 32);
  return bytesToHex(bytes);
}

export async function deriveE2EKeyBytes(secretKey: string, projectId: string): Promise<Uint8Array> {
  return deriveHkdfKeyBytes(secretKey, projectId, SYNC_E2E_INFO, 32);
}

export async function deriveEdgeToken(projectId: string, secretKey: string): Promise<string> {
  const bytes = await deriveHkdfKeyBytes(secretKey, projectId, SYNC_EDGE_INFO, 32);
  return bytesToHex(bytes);
}

export function timingSafeEqual(left: string, right: string): boolean {
  const a = TEXT_ENCODER.encode(left);
  const b = TEXT_ENCODER.encode(right);
  const maxLength = Math.max(a.length, b.length);
  let diff = a.length ^ b.length;
  for (let i = 0; i < maxLength; i++) {
    diff |= (a[i] ?? 0) ^ (b[i] ?? 0);
  }
  return diff === 0 && maxLength > 0;
}

export function compareHlc(left: string, right: string): number {
  if (left < right) return -1;
  if (left > right) return 1;
  return 0;
}

export function clampLeaseTtlSeconds(ttlSeconds: number | undefined): number {
  if (ttlSeconds === undefined || !Number.isFinite(ttlSeconds)) {
    return DEFAULT_LEASE_TTL_SECONDS;
  }
  const rounded = Math.trunc(ttlSeconds);
  if (rounded < MIN_LEASE_TTL_SECONDS) return MIN_LEASE_TTL_SECONDS;
  if (rounded > MAX_LEASE_TTL_SECONDS) return MAX_LEASE_TTL_SECONDS;
  return rounded;
}

export function extractBearerToken(authorizationHeader: string | null): string | null {
  if (!authorizationHeader) return null;
  const trimmed = authorizationHeader.trim();
  if (!trimmed.toLowerCase().startsWith("bearer ")) return null;
  const token = trimmed.slice(7).trim();
  return token.length > 0 ? token : null;
}

function isSyncOpKind(value: string): value is SyncOpKind {
  return value === "patch" || value === "append" || value === "suppress";
}

function isEdgeEventKind(value: string): value is EdgeEventKind {
  return value === "unsubscribe" || value === "bounce" || value === "booking";
}

export function parseSyncOp(raw: unknown, fallbackDeviceId: string): SyncOp | null {
  if (!isRecord(raw)) return null;
  const opId = readNonEmptyString(raw, ["opId", "op_id"]);
  const rawKind = readNonEmptyString(raw, ["kind", "op_kind", "opKind"]);
  const entityTable = readNonEmptyString(raw, ["entityTable", "entity_table", "table_name", "tableName", "table"]);
  const entityId = readNonEmptyString(raw, ["entityId", "entity_id", "row_id", "rowId"]);
  const hlc = readNonEmptyString(raw, ["hlc"]);
  const deviceId = readNonEmptyString(raw, ["deviceId", "device_id"]) ?? fallbackDeviceId;
  if (!opId || !rawKind || !isSyncOpKind(rawKind) || !entityTable || !entityId || !hlc || !deviceId) {
    return null;
  }
  const encrypted = raw.encrypted === true;
  const payloadRecord = isRecord(raw.payload) ? raw.payload : undefined;
  const fields = isRecord(raw.fields)
    ? raw.fields
    : !encrypted && rawKind === "patch" && payloadRecord
      ? payloadRecord
      : undefined;
  const targetHash =
    readNonEmptyString(raw, ["targetHash", "target_hash"]) ??
    (payloadRecord ? readNonEmptyString(payloadRecord, ["targetHash", "target_hash", "digest"]) : null) ??
    undefined;
  const reason =
    readNonEmptyString(raw, ["reason"]) ??
    (payloadRecord ? readNonEmptyString(payloadRecord, ["reason"]) : null) ??
    undefined;
  const ciphertext =
    readNonEmptyString(raw, ["ciphertext"]) ??
    (encrypted && typeof raw.payload === "string" && raw.payload.trim().length > 0 ? raw.payload.trim() : null) ??
    undefined;
  const nonce = readNonEmptyString(raw, ["nonce"]) ?? undefined;
  if (encrypted && !ciphertext) {
    return null;
  }
  return {
    opId,
    kind: rawKind,
    entityTable,
    entityId,
    hlc,
    deviceId,
    ...(encrypted ? { encrypted: true } : {}),
    ...(fields ? { fields } : {}),
    ...(raw.payload !== undefined ? { payload: raw.payload } : {}),
    ...(targetHash ? { targetHash } : {}),
    ...(reason ? { reason } : {}),
    ...(ciphertext ? { ciphertext } : {}),
    ...(nonce ? { nonce } : {}),
  };
}

export function parsePushRequest(raw: unknown, headerDeviceId: string | null): PushRequest | null {
  if (!isRecord(raw)) return null;
  const deviceId = readNonEmptyString(raw, ["deviceId", "device_id"]) ?? headerDeviceId?.trim() ?? null;
  if (!deviceId) return null;
  if (!Array.isArray(raw.ops) || raw.ops.length > MAX_PUSH_BATCH) return null;
  const ops: SyncOp[] = [];
  for (const item of raw.ops) {
    const parsed = parseSyncOp(item, deviceId);
    if (!parsed) return null;
    ops.push(parsed);
  }
  return { deviceId, ops };
}

export function parseLeaseAcquireRequest(raw: unknown): LeaseAcquireRequest | null {
  if (!isRecord(raw)) return null;
  const targetKey = readNonEmptyString(raw, ["targetKey", "target_key"]);
  const ownerId = readNonEmptyString(raw, ["ownerId", "owner_id"]);
  if (!targetKey || !ownerId) return null;
  const ttlSeconds = readOptionalNumber(raw, ["ttlSeconds", "ttl_seconds"]);
  return {
    targetKey,
    ownerId,
    ...(ttlSeconds !== undefined ? { ttlSeconds } : {}),
  };
}

export function parseLeaseRenewRequest(raw: unknown): LeaseRenewRequest | null {
  if (!isRecord(raw)) return null;
  const targetKey = readNonEmptyString(raw, ["targetKey", "target_key"]);
  const ownerId = readNonEmptyString(raw, ["ownerId", "owner_id"]);
  const fencingToken = readOptionalNumber(raw, ["fencingToken", "fencing_token"]);
  if (!targetKey || !ownerId || fencingToken === undefined || !Number.isInteger(fencingToken) || fencingToken < 1) {
    return null;
  }
  const ttlSeconds = readOptionalNumber(raw, ["ttlSeconds", "ttl_seconds"]);
  return {
    targetKey,
    ownerId,
    fencingToken,
    ...(ttlSeconds !== undefined ? { ttlSeconds } : {}),
  };
}

export function parseLeaseReleaseRequest(raw: unknown): LeaseReleaseRequest | null {
  if (!isRecord(raw)) return null;
  const targetKey = readNonEmptyString(raw, ["targetKey", "target_key"]);
  const ownerId = readNonEmptyString(raw, ["ownerId", "owner_id"]);
  if (!targetKey || !ownerId) return null;
  const fencingToken = readOptionalNumber(raw, ["fencingToken", "fencing_token"]);
  if (fencingToken !== undefined && (!Number.isInteger(fencingToken) || fencingToken < 1)) {
    return null;
  }
  return {
    targetKey,
    ownerId,
    ...(fencingToken !== undefined ? { fencingToken } : {}),
  };
}

export function parseEdgeRegisterRequest(raw: unknown): EdgeRegisterRequest | null {
  if (!isRecord(raw)) return null;
  const hasHash = raw.edgeAuthHash !== undefined || raw.edge_auth_hash !== undefined;
  const edgeAuthHash = readNonEmptyString(raw, ["edgeAuthHash", "edge_auth_hash"]) ?? undefined;
  if (hasHash && (!edgeAuthHash || !isValidSha256Hex(edgeAuthHash))) {
    return null;
  }
  const hasToken = raw.edgeToken !== undefined || raw.edge_token !== undefined;
  const edgeToken = readNonEmptyString(raw, ["edgeToken", "edge_token"]) ?? undefined;
  if (hasToken && !edgeToken) {
    return null;
  }
  if (!edgeAuthHash && !edgeToken) {
    return null;
  }
  return {
    ...(edgeAuthHash ? { edgeAuthHash: edgeAuthHash.toLowerCase() } : {}),
    ...(edgeToken ? { edgeToken } : {}),
  };
}

export function parseEdgeEventRequest(raw: unknown): EdgeEventRequest | null {
  if (!isRecord(raw)) return null;
  const eventId = readNonEmptyString(raw, ["eventId", "event_id"]);
  const rawKind = readNonEmptyString(raw, ["kind"]);
  if (!eventId || !rawKind || !isEdgeEventKind(rawKind)) return null;

  const hasTargetHash = raw.targetHash !== undefined || raw.target_hash !== undefined;
  const targetHash = readNonEmptyString(raw, ["targetHash", "target_hash"]) ?? undefined;
  if (hasTargetHash && !targetHash) return null;
  if ((rawKind === "unsubscribe" || rawKind === "bounce") && !targetHash) return null;

  const hasReason = raw.reason !== undefined;
  const reason = readNonEmptyString(raw, ["reason"]) ?? undefined;
  if (hasReason && !reason) return null;

  let payload: Readonly<Record<string, unknown>> | undefined;
  if (raw.payload !== undefined) {
    if (!isRecord(raw.payload)) return null;
    payload = raw.payload;
  }

  const hasOccurredAt = raw.occurredAt !== undefined || raw.occurred_at !== undefined;
  const occurredAt = readOptionalNumber(raw, ["occurredAt", "occurred_at"]);
  if (hasOccurredAt && (occurredAt === undefined || occurredAt < 0)) return null;

  return {
    eventId,
    kind: rawKind,
    ...(targetHash ? { targetHash } : {}),
    ...(reason ? { reason } : {}),
    ...(payload ? { payload } : {}),
    ...(occurredAt !== undefined ? { occurredAt: Math.trunc(occurredAt) } : {}),
  };
}
