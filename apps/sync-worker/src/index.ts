// spec/engine/index.md, "Projects are kept outside the codebase"
// spec/engine/index.md, "Story: Coordinate parallel agents"

export const SYNC_WORKER_SERVICE = "autogtm-sync-worker" as const;
export const ENVELOPE_FORMAT = "autogtm-cf-e2e/v1" as const;
export const SNAPSHOT_SCHEMA_VERSION = "autogtm-shared-state/v2" as const;
export const MAX_BODY_BYTES = 2 * 1024 * 1024;
export const D1_MAX_RECORD_BYTES = 1_999_000;
const PUT_ATTEMPTS = 3;

const PROJECT_ID_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,99}$/u;
const FORBIDDEN_PERSONAL_PROJECT_PATTERN = /^nubs[-_.]?personal$/iu;
const BEARER_TOKEN_PATTERN = /^[A-Za-z0-9_-]{32,128}$/u;
const BASE64URL_PATTERN = /^[A-Za-z0-9_-]+$/u;
const SHA256_HEX_PATTERN = /^[a-f0-9]{64}$/u;
const LOOPBACK_ORIGIN_PATTERN = /^http:\/\/(?:127\.0\.0\.1|localhost)(?::\d{1,5})?$/u;

const ENVELOPE_ALLOWED_KEYS = new Set([
  "format",
  "projectId",
  "schemaVersion",
  "version",
  "iv",
  "ciphertext",
  "tag",
  "sealedAt",
  "envelopeSha256",
  "expectedVersion",
]);

const PLAINTEXT_REJECT_KEYS = new Set([
  "projects",
  "brief",
  "signals",
  "enrichments",
  "waves",
  "warmTouches",
  "contentQueue",
  "accountRoster",
  "suppressionDigests",
  "snapshotDigest",
  "secretKey",
  "encKey",
  "authToken",
  "password",
  "apiKey",
]);

export interface WorkerCiphertextEnvelope {
  readonly format: typeof ENVELOPE_FORMAT;
  readonly projectId: string;
  readonly schemaVersion: typeof SNAPSHOT_SCHEMA_VERSION;
  readonly version: number;
  readonly iv: string;
  readonly ciphertext: string;
  readonly tag: string;
  readonly sealedAt: number;
  readonly envelopeSha256: string;
}

export interface StoredProjectRecord {
  readonly projectId: string;
  readonly authTokenHash: string;
  readonly version: number;
  readonly updatedAt: number;
  readonly envelope: WorkerCiphertextEnvelope;
}

export interface StorageAdapter {
  readonly maxRecordBytes?: number;
  get(projectId: string): Promise<StoredProjectRecord | null>;
  put(projectId: string, record: StoredProjectRecord, previous: StoredProjectRecord | null): Promise<boolean>;
}

export interface KvNamespaceLike {
  get(key: string): Promise<string | null>;
  put(key: string, value: string): Promise<void>;
}

export interface R2ObjectBodyLike {
  readonly etag: string;
  text(): Promise<string>;
}

export interface R2BucketLike {
  get(key: string): Promise<R2ObjectBodyLike | null>;
  put(key: string, value: string, options: { onlyIf: { etagMatches: string } | Headers }): Promise<unknown>;
}

export interface D1PreparedStatementLike {
  bind(...values: unknown[]): D1PreparedStatementLike;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  run(): Promise<{ readonly meta: { readonly changes: number } }>;
}

export interface D1DatabaseLike {
  prepare(query: string): D1PreparedStatementLike;
}

export interface SyncWorkerEnv {
  readonly SYNC_KV?: KvNamespaceLike;
  readonly SYNC_R2?: R2BucketLike;
  readonly SYNC_D1?: D1DatabaseLike;
  readonly ALLOWED_ORIGIN?: string;
}

export interface SyncWorkerOptions {
  readonly allowedOrigin?: string;
  readonly now?: () => number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function canonicalJson(value: unknown): string {
  return JSON.stringify(value, (_key, item: unknown) =>
    isRecord(item)
      ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
      : item,
  );
}

async function sha256Hex(text: string): Promise<string> {
  const bytes = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

function decodeBase64UrlByteLength(value: string): number | null {
  if (!BASE64URL_PATTERN.test(value)) return null;
  const remainder = value.length % 4;
  if (remainder === 1) return null;
  const padded = value.replaceAll("-", "+").replaceAll("_", "/") + (remainder === 0 ? "" : "=".repeat(4 - remainder));
  try {
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    let roundTrip = "";
    for (let i = 0; i < bytes.length; i += 1) {
      roundTrip += String.fromCharCode(bytes[i] ?? 0);
    }
    const reencoded = btoa(roundTrip).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/u, "");
    if (reencoded !== value) return null;
    return bytes.length;
  } catch {
    return null;
  }
}

function corsHeaders(request: Request, allowedOrigin?: string): Record<string, string> {
  const origin = request.headers.get("origin");
  const resolved = allowedOrigin
    ? origin === allowedOrigin
      ? allowedOrigin
      : undefined
    : origin && LOOPBACK_ORIGIN_PATTERN.test(origin)
      ? origin
      : undefined;
  if (!resolved) return {};
  return {
    "Access-Control-Allow-Origin": resolved,
    "Access-Control-Allow-Methods": "GET, PUT, OPTIONS",
    "Access-Control-Allow-Headers": "Authorization, Content-Type, X-Expected-Version, If-Match",
    "Access-Control-Max-Age": "600",
    Vary: "Origin",
  };
}

function jsonResponse(
  request: Request,
  status: number,
  body: Record<string, unknown>,
  options?: { allowedOrigin?: string; extraHeaders?: Record<string, string> },
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      ...corsHeaders(request, options?.allowedOrigin),
      ...(options?.extraHeaders ?? {}),
    },
  });
}

function parseBearerToken(request: Request): string | null {
  const header = request.headers.get("authorization");
  if (!header) return null;
  const match = /^Bearer\s+([^\s]+)$/u.exec(header.trim());
  if (!match) return null;
  const token = match[1];
  if (!token || !BEARER_TOKEN_PATTERN.test(token)) return null;
  return token;
}

function parseExpectedVersionNumber(raw: string | null): number | null | "invalid" {
  if (raw === null || raw.trim() === "") return null;
  const cleaned = raw.trim().replace(/^"(.*)"$/u, "$1");
  if (!/^\d+$/u.test(cleaned)) return "invalid";
  const value = Number(cleaned);
  if (!Number.isSafeInteger(value) || value < 0 || value > 2_147_483_647) return "invalid";
  return value;
}

function resolveExpectedVersion(
  url: URL,
  request: Request,
  bodyExpected: unknown,
): { ok: true; value: number | undefined } | { ok: false; error: string } {
  const candidates: number[] = [];
  for (const raw of [
    url.searchParams.get("expectedVersion"),
    request.headers.get("x-expected-version"),
    request.headers.get("if-match"),
  ]) {
    const parsed = parseExpectedVersionNumber(raw);
    if (parsed === "invalid") return { ok: false, error: "Invalid expectedVersion" };
    if (parsed !== null) candidates.push(parsed);
  }
  if (bodyExpected !== undefined) {
    if (
      typeof bodyExpected !== "number"
      || !Number.isSafeInteger(bodyExpected)
      || bodyExpected < 0
      || bodyExpected > 2_147_483_647
    ) {
      return { ok: false, error: "Invalid expectedVersion in body" };
    }
    candidates.push(bodyExpected);
  }
  if (candidates.length === 0) return { ok: true, value: undefined };
  const first = candidates[0];
  if (candidates.some((item) => item !== first)) {
    return { ok: false, error: "Conflicting expectedVersion values" };
  }
  return { ok: true, value: first };
}

async function readBoundedBodyText(
  request: Request,
  maxBytes: number,
): Promise<{ ok: true; text: string } | { ok: false; status: number; error: string }> {
  const contentLengthHeader = request.headers.get("content-length");
  if (contentLengthHeader !== null) {
    const declared = Number(contentLengthHeader);
    if (Number.isFinite(declared) && declared > maxBytes) {
      return { ok: false, status: 413, error: "Payload exceeds 2 MiB limit" };
    }
  }
  if (!request.body) {
    return { ok: false, status: 400, error: "Empty request body" };
  }
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        return { ok: false, status: 413, error: "Payload exceeds 2 MiB limit" };
      }
      chunks.push(value);
    }
  } catch {
    return { ok: false, status: 400, error: "Failed to read request body" };
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  try {
    return { ok: true, text: new TextDecoder("utf-8", { fatal: true }).decode(merged) };
  } catch {
    return { ok: false, status: 400, error: "Request body must be valid UTF-8" };
  }
}

async function validateEnvelopePayload(
  raw: unknown,
  pathProjectId: string,
): Promise<{ ok: true; envelope: WorkerCiphertextEnvelope; bodyExpectedVersion: unknown } | { ok: false; error: string }> {
  if (!isRecord(raw)) {
    return { ok: false, error: "Expected JSON object body" };
  }
  for (const key of Object.keys(raw)) {
    if (PLAINTEXT_REJECT_KEYS.has(key)) {
      return {
        ok: false,
        error: "Plaintext snapshots and secrets are rejected; only autogtm-cf-e2e/v1 ciphertext envelopes are accepted",
      };
    }
    if (!ENVELOPE_ALLOWED_KEYS.has(key)) {
      return { ok: false, error: `Unexpected envelope field "${key}"` };
    }
  }
  if (raw.format !== ENVELOPE_FORMAT) {
    return { ok: false, error: `Envelope format must be "${ENVELOPE_FORMAT}"` };
  }
  if (raw.schemaVersion !== SNAPSHOT_SCHEMA_VERSION) {
    return { ok: false, error: `Envelope schemaVersion must be "${SNAPSHOT_SCHEMA_VERSION}"` };
  }
  if (typeof raw.projectId !== "string" || raw.projectId !== pathProjectId) {
    return { ok: false, error: "Envelope projectId must match URL projectId" };
  }
  if (
    typeof raw.version !== "number"
    || !Number.isSafeInteger(raw.version)
    || raw.version < 1
    || raw.version > 2_147_483_647
  ) {
    return { ok: false, error: "Envelope version must be a positive integer" };
  }
  if (typeof raw.sealedAt !== "number" || !Number.isSafeInteger(raw.sealedAt) || raw.sealedAt < 0) {
    return { ok: false, error: "Envelope sealedAt must be a non-negative integer" };
  }
  if (typeof raw.iv !== "string" || decodeBase64UrlByteLength(raw.iv) !== 12) {
    return { ok: false, error: "Envelope iv must be a canonical 12-byte base64url string" };
  }
  if (typeof raw.tag !== "string" || decodeBase64UrlByteLength(raw.tag) !== 16) {
    return { ok: false, error: "Envelope tag must be a canonical 16-byte base64url string" };
  }
  const cipherLen = typeof raw.ciphertext === "string" ? decodeBase64UrlByteLength(raw.ciphertext) : null;
  if (cipherLen === null || cipherLen < 1) {
    return { ok: false, error: "Envelope ciphertext must be a non-empty canonical base64url string" };
  }
  if (typeof raw.envelopeSha256 !== "string" || !SHA256_HEX_PATTERN.test(raw.envelopeSha256)) {
    return { ok: false, error: "Envelope envelopeSha256 must be a 64-character lowercase SHA-256 hex digest" };
  }

  const envelopeCore = {
    format: ENVELOPE_FORMAT,
    projectId: raw.projectId,
    schemaVersion: SNAPSHOT_SCHEMA_VERSION,
    version: raw.version,
    iv: raw.iv,
    ciphertext: raw.ciphertext as string,
    tag: raw.tag,
    sealedAt: raw.sealedAt,
  };
  const expectedDigest = await sha256Hex(canonicalJson(envelopeCore));
  if (!constantTimeEqual(expectedDigest, raw.envelopeSha256)) {
    return { ok: false, error: "Envelope envelopeSha256 integrity check failed" };
  }
  return {
    ok: true,
    envelope: { ...envelopeCore, envelopeSha256: raw.envelopeSha256 },
    bodyExpectedVersion: raw.expectedVersion,
  };
}

function parseStoredRecord(rawText: string): StoredProjectRecord | null {
  try {
    const parsed: unknown = JSON.parse(rawText);
    if (!isRecord(parsed)) return null;
    if (
      typeof parsed.projectId !== "string"
      || typeof parsed.authTokenHash !== "string"
      || !SHA256_HEX_PATTERN.test(parsed.authTokenHash)
      || typeof parsed.version !== "number"
      || typeof parsed.updatedAt !== "number"
      || !isRecord(parsed.envelope)
    ) {
      return null;
    }
    return parsed as unknown as StoredProjectRecord;
  } catch {
    return null;
  }
}

export function createMemoryStorageAdapter(): StorageAdapter & {
  readonly dump: () => ReadonlyMap<string, StoredProjectRecord>;
} {
  const store = new Map<string, StoredProjectRecord>();
  return {
    get(projectId) {
      return Promise.resolve(store.get(projectId) ?? null);
    },
    put(projectId, record, previous) {
      if ((store.get(projectId) ?? null) !== previous) return Promise.resolve(false);
      store.set(projectId, record);
      return Promise.resolve(true);
    },
    dump: () => store,
  };
}

export function createKvStorageAdapter(kv: KvNamespaceLike): StorageAdapter {
  const keyFor = (projectId: string) => `project:${projectId}`;
  return {
    async get(projectId) {
      const raw = await kv.get(keyFor(projectId));
      return raw === null ? null : parseStoredRecord(raw);
    },
    async put(projectId, record) {
      await kv.put(keyFor(projectId), JSON.stringify(record));
      return true;
    },
  };
}

export function createR2StorageAdapter(bucket: R2BucketLike): StorageAdapter {
  const keyFor = (projectId: string) => `v1/projects/${projectId}/snapshot.json`;
  const etags = new WeakMap<StoredProjectRecord, string>();
  return {
    async get(projectId) {
      const obj = await bucket.get(keyFor(projectId));
      if (!obj) return null;
      const record = parseStoredRecord(await obj.text());
      if (record) etags.set(record, obj.etag);
      return record;
    },
    async put(projectId, record, previous) {
      const etag = previous && etags.get(previous);
      const onlyIf = etag ? { etagMatches: etag } : new Headers({ "If-None-Match": "*" });
      return await bucket.put(keyFor(projectId), JSON.stringify(record), { onlyIf }) !== null;
    },
  };
}

export function createD1StorageAdapter(db: D1DatabaseLike): StorageAdapter {
  return {
    maxRecordBytes: D1_MAX_RECORD_BYTES,
    async get(projectId) {
      const row = await db
        .prepare("SELECT record_json FROM sync_snapshots WHERE project_id = ?")
        .bind(projectId)
        .first<{ record_json?: unknown }>();
      if (!row || typeof row.record_json !== "string") return null;
      return parseStoredRecord(row.record_json);
    },
    async put(projectId, record, previous) {
      const raw = JSON.stringify(record);
      const { meta } = await (previous
        ? db
          .prepare(
            "UPDATE sync_snapshots SET record_json = ? WHERE project_id = ? AND json_extract(record_json, '$.authTokenHash') = ? AND json_extract(record_json, '$.envelope.envelopeSha256') = ?",
          )
          .bind(raw, projectId, previous.authTokenHash, previous.envelope.envelopeSha256)
        : db
          .prepare("INSERT INTO sync_snapshots (project_id, record_json) VALUES (?, ?) ON CONFLICT(project_id) DO NOTHING")
          .bind(projectId, raw)
      ).run();
      return meta.changes > 0;
    },
  };
}

export function resolveStorageAdapter(env: SyncWorkerEnv): StorageAdapter | null {
  if (env.SYNC_KV) return createKvStorageAdapter(env.SYNC_KV);
  if (env.SYNC_R2) return createR2StorageAdapter(env.SYNC_R2);
  if (env.SYNC_D1) return createD1StorageAdapter(env.SYNC_D1);
  return null;
}

export function createSyncWorker(storage: StorageAdapter, options: SyncWorkerOptions = {}) {
  const now = options.now ?? (() => Date.now());
  const reply = (request: Request, status: number, body: Record<string, unknown>, extraHeaders?: Record<string, string>) =>
    jsonResponse(request, status, body, { allowedOrigin: options.allowedOrigin, extraHeaders });

  return {
    async fetch(request: Request): Promise<Response> {
      const method = request.method.toUpperCase();
      if (method === "OPTIONS") {
        return new Response(null, {
          status: 204,
          headers: {
            "Cache-Control": "no-store",
            ...corsHeaders(request, options.allowedOrigin),
          },
        });
      }

      const url = new URL(request.url);
      if (method === "GET" && url.pathname === "/health") {
        return reply(request, 200, {
          ok: true,
          service: SYNC_WORKER_SERVICE,
          zeroKnowledge: true,
        });
      }

      const match = /^\/v1\/projects\/([^/]+)\/snapshot$/u.exec(url.pathname);
      if (!match) {
        return reply(request, 404, { ok: false, error: "Not found" });
      }

      let projectId: string;
      try {
        projectId = decodeURIComponent(match[1] ?? "");
      } catch {
        return reply(request, 400, { ok: false, error: "Invalid projectId encoding" });
      }

      if (FORBIDDEN_PERSONAL_PROJECT_PATTERN.test(projectId.trim())) {
        return reply(request, 403, {
          ok: false,
          error: "Project nubs-personal is permanently excluded from cloud sync",
        });
      }
      if (!PROJECT_ID_PATTERN.test(projectId)) {
        return reply(request, 400, { ok: false, error: "Invalid projectId" });
      }

      if (method !== "GET" && method !== "PUT") {
        return reply(request, 405, { ok: false, error: "Method not allowed" }, { Allow: "GET, PUT, OPTIONS" });
      }

      const bearerToken = parseBearerToken(request);
      if (!bearerToken) {
        return reply(
          request,
          401,
          { ok: false, error: "Missing or invalid Authorization Bearer token" },
          { "WWW-Authenticate": "Bearer" },
        );
      }
      const incomingHash = await sha256Hex(bearerToken);

      if (method === "GET") {
        const existing = await storage.get(projectId);
        if (!existing) {
          return reply(request, 404, { ok: false, error: "Project snapshot not found" });
        }
        if (!constantTimeEqual(existing.authTokenHash, incomingHash)) {
          return reply(request, 401, { ok: false, error: "Unauthorized" }, { "WWW-Authenticate": "Bearer" });
        }
        return reply(
          request,
          200,
          {
            ok: true,
            zeroKnowledge: true,
            projectId: existing.projectId,
            version: existing.version,
            updatedAt: existing.updatedAt,
            envelope: existing.envelope,
          },
          { ETag: `"${existing.version}"` },
        );
      }

      const rawBody = await readBoundedBodyText(request, MAX_BODY_BYTES);
      if (!rawBody.ok) {
        return reply(request, rawBody.status, { ok: false, error: rawBody.error });
      }

      let parsedJson: unknown;
      try {
        parsedJson = JSON.parse(rawBody.text);
      } catch {
        return reply(request, 400, { ok: false, error: "Malformed JSON body" });
      }

      const validated = await validateEnvelopePayload(parsedJson, projectId);
      if (!validated.ok) {
        return reply(request, 400, { ok: false, error: validated.error });
      }

      const expectedCheck = resolveExpectedVersion(url, request, validated.bodyExpectedVersion);
      if (!expectedCheck.ok) {
        return reply(request, 400, { ok: false, error: expectedCheck.error });
      }
      const expectedVersion = expectedCheck.value;
      for (let attempt = 0; attempt < PUT_ATTEMPTS; attempt += 1) {
        const existing = await storage.get(projectId);

        if (existing) {
          if (!constantTimeEqual(existing.authTokenHash, incomingHash)) {
            return reply(request, 401, { ok: false, error: "Unauthorized" }, { "WWW-Authenticate": "Bearer" });
          }
          if (expectedVersion !== undefined && existing.version !== expectedVersion) {
            return reply(request, 409, {
              ok: false,
              error: "Optimistic concurrency version conflict",
              currentVersion: existing.version,
              expectedVersion,
            });
          }
          if (validated.envelope.version < existing.version) {
            return reply(request, 409, {
              ok: false,
              error: "Stale envelope version",
              currentVersion: existing.version,
              receivedVersion: validated.envelope.version,
            });
          }
          if (validated.envelope.version === existing.version) {
            if (constantTimeEqual(existing.envelope.envelopeSha256, validated.envelope.envelopeSha256)) {
              return reply(
                request,
                200,
                {
                  ok: true,
                  created: false,
                  idempotent: true,
                  zeroKnowledge: true,
                  projectId,
                  version: existing.version,
                  envelopeSha256: existing.envelope.envelopeSha256,
                },
                { ETag: `"${existing.version}"` },
              );
            }
            return reply(request, 409, {
              ok: false,
              error: "Version already exists with different ciphertext; increment version",
              currentVersion: existing.version,
            });
          }
        } else if (expectedVersion !== undefined && expectedVersion !== 0) {
          return reply(request, 409, {
            ok: false,
            error: "Optimistic concurrency version conflict: project does not exist yet",
            currentVersion: 0,
            expectedVersion,
          });
        }

        const record: StoredProjectRecord = {
          projectId,
          authTokenHash: existing ? existing.authTokenHash : incomingHash,
          version: validated.envelope.version,
          updatedAt: now(),
          envelope: validated.envelope,
        };
        if (storage.maxRecordBytes !== undefined && new TextEncoder().encode(JSON.stringify(record)).byteLength > storage.maxRecordBytes) {
          return reply(request, 413, { ok: false, error: `Payload exceeds the ${storage.maxRecordBytes}-byte limit of this Worker's storage` });
        }
        if (!await storage.put(projectId, record, existing)) continue;

        return reply(
          request,
          existing ? 200 : 201,
          {
            ok: true,
            created: !existing,
            zeroKnowledge: true,
            projectId,
            version: record.version,
            envelopeSha256: record.envelope.envelopeSha256,
          },
          { ETag: `"${record.version}"` },
        );
      }
      return reply(request, 409, { ok: false, error: "Another push is in progress; pull the latest version and try again" });
    },
  };
}

const workerEntrypoint = {
  fetch(request: Request, env: SyncWorkerEnv): Promise<Response> {
    const storage = resolveStorageAdapter(env);
    if (!storage) {
      return Promise.resolve(
        jsonResponse(
          request,
          500,
          { ok: false, error: "Storage binding not configured (set SYNC_KV, SYNC_R2, or SYNC_D1)" },
          { allowedOrigin: env.ALLOWED_ORIGIN },
        ),
      );
    }
    return createSyncWorker(storage, { allowedOrigin: env.ALLOWED_ORIGIN }).fetch(request);
  },
};

export default workerEntrypoint;
