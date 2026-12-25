// spec/engine/index.md, "Story: Enforce outreach safety"
import { hkdfSync } from "node:crypto";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_SYNC_HOST,
  deriveAuthToken,
  deriveE2EKeyBytes,
  handleSyncRequest,
  ProjectSyncDO,
  sha256Hex,
  SYNC_AUTH_INFO,
  SYNC_PROTOCOL_VERSION,
  SYNC_SERVICE_NAME,
  timingSafeEqual,
  type DurableObjectNamespaceLike,
  type DurableObjectStateLike,
  type HibernatedWebSocket,
  type LeaseRecord,
  type PullResponse,
  type PushResponse,
  type R2BucketLike,
  type R2ObjectBodyLike,
  type SqlExecutor,
  type SqlValue,
  type SyncOp,
  type SyncWorkerEnv,
  type WebSocketPairFactory,
} from "../src/index.ts";

function createSqliteExecutor(): SqlExecutor {
  const db = new DatabaseSync(":memory:");
  return {
    exec(query: string, ...bindings: readonly SqlValue[]) {
      const stmt = db.prepare(query);
      const args = bindings as SQLInputValue[];
      const normalized = query.trim().toUpperCase();
      if (normalized.startsWith("SELECT") || normalized.includes("RETURNING")) {
        const rows = stmt.all(...args) as Record<string, unknown>[];
        return {
          toArray() {
            return rows;
          },
        };
      }
      stmt.run(...args);
      return {
        toArray() {
          return [];
        },
      };
    },
  };
}

interface MockSocket extends HibernatedWebSocket {
  readonly sent: string[];
  closed: boolean;
}

function createMockSocket(): MockSocket {
  const socket: MockSocket = {
    sent: [],
    closed: false,
    send(message: string | ArrayBuffer) {
      socket.sent.push(typeof message === "string" ? message : new TextDecoder().decode(message));
    },
    close() {
      socket.closed = true;
    },
  };
  return socket;
}

function createMockWsFactory(): {
  readonly factory: WebSocketPairFactory;
  readonly clients: MockSocket[];
  readonly servers: MockSocket[];
} {
  const clients: MockSocket[] = [];
  const servers: MockSocket[] = [];
  return {
    clients,
    servers,
    factory: {
      create() {
        const client = createMockSocket();
        const server = createMockSocket();
        clients.push(client);
        servers.push(server);
        return [client, server] as const;
      },
      upgradeResponse() {
        return new Response(null, { status: 200, headers: { "x-ws-upgraded": "1" } });
      },
    },
  };
}

function createMemoryR2(): R2BucketLike & { readonly objects: Map<string, { bytes: Uint8Array; contentType: string }> } {
  const objects = new Map<string, { bytes: Uint8Array; contentType: string }>();
  return {
    objects,
    async put(key, value, options) {
      let bytes: Uint8Array;
      if (typeof value === "string") {
        bytes = new TextEncoder().encode(value);
      } else if (value instanceof Uint8Array) {
        bytes = new Uint8Array(value);
      } else if (value instanceof ArrayBuffer) {
        bytes = new Uint8Array(value);
      } else {
        const chunks: Uint8Array[] = [];
        const reader = value.getReader();
        for (;;) {
          const step = await reader.read();
          if (step.done) break;
          chunks.push(step.value);
        }
        const total = chunks.reduce((sum, part) => sum + part.byteLength, 0);
        bytes = new Uint8Array(total);
        let offset = 0;
        for (const part of chunks) {
          bytes.set(part, offset);
          offset += part.byteLength;
        }
      }
      objects.set(key, {
        bytes,
        contentType: options?.httpMetadata?.contentType ?? "application/octet-stream",
      });
    },
    get(key): Promise<R2ObjectBodyLike | null> {
      const entry = objects.get(key);
      if (!entry) return Promise.resolve(null);
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(entry.bytes);
          controller.close();
        },
      });
      return Promise.resolve({
        body,
        size: entry.bytes.byteLength,
        httpMetadata: { contentType: entry.contentType },
      });
    },
  };
}

interface TestHarness {
  readonly env: SyncWorkerEnv;
  readonly r2: ReturnType<typeof createMemoryR2>;
  readonly getDO: (projectId: string) => ProjectSyncDO;
  readonly getSockets: (projectId: string) => readonly MockSocket[];
  readonly advanceClock: (deltaMs: number) => void;
  readonly request: (path: string, init?: RequestInit) => Promise<Response>;
}

function createHarness(initialTimeMs = 1_750_000_000_000): TestHarness {
  let nowMs = initialTimeMs;
  const r2 = createMemoryR2();
  const instances = new Map<string, ProjectSyncDO>();
  const socketsByProject = new Map<string, MockSocket[]>();

  function ensureProjectDO(projectId: string): ProjectSyncDO {
    const existing = instances.get(projectId);
    if (existing) return existing;
    const wsSockets: MockSocket[] = [];
    socketsByProject.set(projectId, wsSockets);
    const mockWs = createMockWsFactory();
    const state: DurableObjectStateLike = {
      storage: { sql: createSqliteExecutor() },
      acceptWebSocket(ws) {
        wsSockets.push(ws as MockSocket);
      },
      getWebSockets() {
        return wsSockets.filter((socket) => !socket.closed);
      },
    };
    const instance = new ProjectSyncDO(state, undefined, {
      now: () => nowMs,
      wsFactory: mockWs.factory,
    });
    instances.set(projectId, instance);
    return instance;
  }

  const namespace: DurableObjectNamespaceLike = {
    idFromName(name: string) {
      return name;
    },
    get(id: unknown) {
      const projectId = String(id);
      const instance = ensureProjectDO(projectId);
      return {
        fetch(input: Request | string, init?: RequestInit) {
          const req = typeof input === "string" ? new Request(input, init) : input;
          return instance.fetch(req);
        },
      };
    },
  };

  const env: SyncWorkerEnv = {
    PROJECT_SYNC: namespace,
    AUTOGTM_BLOBS: r2,
  };

  return {
    env,
    r2,
    getDO(projectId: string) {
      return ensureProjectDO(projectId);
    },
    getSockets(projectId: string) {
      return socketsByProject.get(projectId) ?? [];
    },
    advanceClock(deltaMs: number) {
      nowMs += deltaMs;
    },
    request(path: string, init?: RequestInit) {
      return handleSyncRequest(new Request(`${DEFAULT_SYNC_HOST}${path}`, init), env);
    },
  };
}

async function authHeaders(
  secretKey: string,
  projectId: string,
  deviceId = "dev_alpha",
  extra?: Record<string, string>,
): Promise<Record<string, string>> {
  const token = await deriveAuthToken(secretKey, projectId);
  return {
    authorization: `Bearer ${token}`,
    "x-autogtm-device": deviceId,
    "content-type": "application/json",
    ...extra,
  };
}

describe("AutoGTM v2 Cloudflare Sync Worker", () => {
  it("matches Node HKDF-SHA256 derivation and serves health + localhost CORS", async () => {
    const projectId = "proj_alpha_01";
    const secretKey = "agtm_sec_live_test_key_9f4a";
    const webCryptoToken = await deriveAuthToken(secretKey, projectId);
    const nodeDerived = Buffer.from(
      hkdfSync("sha256", secretKey, projectId, SYNC_AUTH_INFO, 32),
    ).toString("hex");
    expect(webCryptoToken).toBe(nodeDerived);
    expect(timingSafeEqual(webCryptoToken, nodeDerived)).toBe(true);
    expect(timingSafeEqual(webCryptoToken, `${nodeDerived.slice(0, -1)}0`)).toBe(false);

    const harness = createHarness();
    const healthRes = await harness.request("/health", {
      headers: { origin: "http://127.0.0.1:4199" },
    });
    expect(healthRes.status).toBe(200);
    expect(healthRes.headers.get("access-control-allow-origin")).toBe("http://127.0.0.1:4199");
    expect(await healthRes.json()).toEqual({
      ok: true,
      service: SYNC_SERVICE_NAME,
      version: SYNC_PROTOCOL_VERSION,
    });

    const preflight = await harness.request("/v2/workspaces/proj_alpha_01/push", {
      method: "OPTIONS",
      headers: { origin: "http://localhost:5173" },
    });
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get("access-control-allow-origin")).toBe("http://localhost:5173");
  });

  it("enforces permissionless first-write auth lock and rejects wrong secret keys with 401", async () => {
    const harness = createHarness();
    const projectId = "proj_claim_lock";
    const ownerSecret = "agtm_sec_owner_secret_1";
    const wrongSecret = "agtm_sec_attacker_secret_2";

    const missingAuth = await harness.request(`/v2/workspaces/${projectId}/push`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ deviceId: "dev_a", ops: [] }),
    });
    expect(missingAuth.status).toBe(401);

    const firstPush = await harness.request(`/v2/workspaces/${projectId}/push`, {
      method: "POST",
      headers: await authHeaders(ownerSecret, projectId, "dev_owner"),
      body: JSON.stringify({
        deviceId: "dev_owner",
        ops: [
          {
            opId: "op_init_1",
            kind: "patch",
            entityTable: "orgs",
            entityId: "org_1",
            hlc: "2026-12-24T18:00:00.000Z-0001-dev_owner",
            deviceId: "dev_owner",
            fields: { name: "Alpha Compute" },
          },
        ],
      }),
    });
    expect(firstPush.status).toBe(200);
    const firstBody = (await firstPush.json()) as PushResponse;
    expect(firstBody).toEqual({ ok: true, headSeq: 1, accepted: 1, duplicates: 0 });

    const wrongPush = await harness.request(`/v2/workspaces/${projectId}/push`, {
      method: "POST",
      headers: await authHeaders(wrongSecret, projectId, "dev_evil"),
      body: JSON.stringify({ deviceId: "dev_evil", ops: [] }),
    });
    expect(wrongPush.status).toBe(401);

    const wrongPull = await harness.request(`/v2/workspaces/${projectId}/pull?since=0`, {
      headers: await authHeaders(wrongSecret, projectId, "dev_evil"),
    });
    expect(wrongPull.status).toBe(401);

    const wrongLease = await harness.request(`/v2/workspaces/${projectId}/leases/acquire`, {
      method: "POST",
      headers: await authHeaders(wrongSecret, projectId, "dev_evil"),
      body: JSON.stringify({ targetKey: "contact_1", ownerId: "evil" }),
    });
    expect(wrongLease.status).toBe(401);
  });

  it("converges push/pull deltas, deduplicates op_id, and broadcasts head updates to hibernated WebSockets", async () => {
    const harness = createHarness();
    const projectId = "proj_delta_ws";
    const secret = "agtm_sec_delta_secret";
    const headersA = await authHeaders(secret, projectId, "dev_a");
    const headersB = await authHeaders(secret, projectId, "dev_b");

    const wsRes = await harness.request(`/v2/workspaces/${projectId}/ws`, {
      headers: {
        ...headersB,
        upgrade: "websocket",
      },
    });
    expect(wsRes.status).toBe(200);
    expect(harness.getSockets(projectId)).toHaveLength(1);

    const batch: SyncOp[] = [
      {
        opId: "op_1",
        kind: "patch",
        entityTable: "orgs",
        entityId: "org_acme",
        hlc: "2026-12-24T18:01:00.000Z-0001-dev_a",
        deviceId: "dev_a",
        fields: { name: "Acme Labs", stage: "qualified" },
      },
      {
        opId: "op_2",
        kind: "append",
        entityTable: "messages",
        entityId: "msg_1",
        hlc: "2026-12-24T18:01:01.000Z-0001-dev_a",
        deviceId: "dev_a",
        payload: { channel: "email", direction: "inbound", body: "Interested!" },
      },
    ];

    const push1 = await harness.request(`/v2/workspaces/${projectId}/push`, {
      method: "POST",
      headers: headersA,
      body: JSON.stringify({ deviceId: "dev_a", ops: batch }),
    });
    expect(await push1.json()).toEqual({ ok: true, headSeq: 2, accepted: 2, duplicates: 0 });

    const sockets = harness.getSockets(projectId);
    expect(sockets[0]?.sent).toEqual([JSON.stringify({ type: "head", headSeq: 2, projectId })]);

    const pushDup = await harness.request(`/v2/workspaces/${projectId}/push`, {
      method: "POST",
      headers: headersA,
      body: JSON.stringify({ deviceId: "dev_a", ops: batch }),
    });
    expect(await pushDup.json()).toEqual({ ok: true, headSeq: 2, accepted: 0, duplicates: 2 });
    expect(sockets[0]?.sent).toHaveLength(1);

    const pullAll = (await (
      await harness.request(`/v2/workspaces/${projectId}/pull?since=0&limit=10`, { headers: headersB })
    ).json()) as PullResponse;
    expect(pullAll.headSeq).toBe(2);
    expect(pullAll.ops.map((op) => [op.seq, op.opId, op.kind])).toEqual([
      [1, "op_1", "patch"],
      [2, "op_2", "append"],
    ]);

    const pullDelta = (await (
      await harness.request(`/v2/workspaces/${projectId}/pull?since=1&limit=10`, { headers: headersB })
    ).json()) as PullResponse;
    expect(pullDelta.ops.map((op) => op.opId)).toEqual(["op_2"]);

    const projectDO = harness.getDO(projectId);
    const serverSocket = sockets[0];
    expect(serverSocket).toBeDefined();
    if (serverSocket) {
      projectDO.webSocketMessage(serverSocket, JSON.stringify({ type: "ping" }));
      expect(serverSocket.sent[1]).toBe(JSON.stringify({ type: "pong", headSeq: 2 }));
    }
  });

  it("merges concurrent field-level patches across two devices using HLC LWW", async () => {
    const harness = createHarness();
    const projectId = "proj_lww_merge";
    const secret = "agtm_sec_lww_secret";

    await harness.request(`/v2/workspaces/${projectId}/push`, {
      method: "POST",
      headers: await authHeaders(secret, projectId, "dev_a"),
      body: JSON.stringify({
        deviceId: "dev_a",
        ops: [
          {
            opId: "op_a_1",
            kind: "patch",
            entityTable: "contacts",
            entityId: "ct_1",
            hlc: "2026-12-24T18:10:00.000Z-0001-dev_a",
            deviceId: "dev_a",
            fields: {
              name: "Ada Lovelace",
              stage: "qualified",
              title: "VP Engineering",
            },
          },
        ],
      }),
    });

    await harness.request(`/v2/workspaces/${projectId}/push`, {
      method: "POST",
      headers: await authHeaders(secret, projectId, "dev_b"),
      body: JSON.stringify({
        deviceId: "dev_b",
        ops: [
          {
            opId: "op_b_stale_stage",
            kind: "patch",
            entityTable: "contacts",
            entityId: "ct_1",
            hlc: "2026-12-24T18:09:00.000Z-0001-dev_b",
            deviceId: "dev_b",
            fields: {
              stage: "cold",
            },
          },
          {
            opId: "op_b_fresh_owner",
            kind: "patch",
            entityTable: "contacts",
            entityId: "ct_1",
            hlc: "2026-12-24T18:11:00.000Z-0001-dev_b",
            deviceId: "dev_b",
            fields: {
              owner: "alice",
              title: "CTO",
            },
          },
        ],
      }),
    });

    const resolved = harness.getDO(projectId).store.getResolvedEntity("contacts", "ct_1");
    expect(resolved).toEqual({
      name: "Ada Lovelace",
      owner: "alice",
      stage: "qualified",
      title: "CTO",
    });
  });

  // spec/engine/index.md, "Story: Enforce outreach safety / Sticky global STOP blocks outreach forever"
  it("preserves sticky G-Set STOP suppressions and refuses reversion or lease acquisition", async () => {
    const harness = createHarness();
    const projectId = "proj_sticky_stop";
    const secret = "agtm_sec_stop_secret";
    const targetHash = await sha256Hex("prospect@example.com");

    await harness.request(`/v2/workspaces/${projectId}/push`, {
      method: "POST",
      headers: await authHeaders(secret, projectId, "dev_a"),
      body: JSON.stringify({
        deviceId: "dev_a",
        ops: [
          {
            opId: "op_stop_1",
            kind: "suppress",
            entityTable: "suppressions",
            entityId: targetHash,
            targetHash,
            reason: "stop_reply",
            hlc: "2026-12-24T18:20:00.000Z-0001-dev_a",
            deviceId: "dev_a",
          },
        ],
      }),
    });

    await harness.request(`/v2/workspaces/${projectId}/push`, {
      method: "POST",
      headers: await authHeaders(secret, projectId, "dev_b"),
      body: JSON.stringify({
        deviceId: "dev_b",
        ops: [
          {
            opId: "op_attempt_revert",
            kind: "patch",
            entityTable: "suppressions",
            entityId: targetHash,
            hlc: "2026-12-24T18:25:00.000Z-0001-dev_b",
            deviceId: "dev_b",
            fields: { active: false, deleted: true },
          },
          {
            opId: "op_stop_duplicate_hash",
            kind: "suppress",
            entityTable: "suppressions",
            entityId: targetHash,
            targetHash,
            reason: "attempted_overwrite",
            hlc: "2026-12-24T18:26:00.000Z-0001-dev_b",
            deviceId: "dev_b",
          },
        ],
      }),
    });

    const pullRes = (await (
      await harness.request(`/v2/workspaces/${projectId}/pull?since=0`, {
        headers: await authHeaders(secret, projectId, "dev_b"),
      })
    ).json()) as PullResponse;

    expect(pullRes.suppressions).toHaveLength(1);
    expect(pullRes.suppressions[0]?.targetHash).toBe(targetHash);
    expect(pullRes.suppressions[0]?.reason).toBe("stop_reply");

    const leaseBlocked = await harness.request(`/v2/workspaces/${projectId}/leases/acquire`, {
      method: "POST",
      headers: await authHeaders(secret, projectId, "dev_b"),
      body: JSON.stringify({ targetKey: targetHash, ownerId: "teammate_b" }),
    });
    expect(leaseBlocked.status).toBe(403);
    expect(await leaseBlocked.json()).toEqual({
      ok: false,
      error: "suppressed",
      targetKey: targetHash,
    });
  });

  // spec/engine/index.md, "Story: Enforce outreach safety / Contact Claim Leases prevent double-touching across teammates"
  it("enforces atomic claim leases, 409 contention, monotonic fencing tokens, TTL takeover, renew, and release", async () => {
    const harness = createHarness();
    const projectId = "proj_leases";
    const secret = "agtm_sec_lease_secret";
    const headersA = await authHeaders(secret, projectId, "dev_a");
    const headersB = await authHeaders(secret, projectId, "dev_b");

    const acquireA = await harness.request(`/v2/workspaces/${projectId}/leases/acquire`, {
      method: "POST",
      headers: headersA,
      body: JSON.stringify({ targetKey: "contact_42", ownerId: "alice", ttlSeconds: 60 }),
    });
    expect(acquireA.status).toBe(200);
    const bodyA = (await acquireA.json()) as { ok: true; lease: LeaseRecord };
    expect(bodyA.lease.ownerId).toBe("alice");
    expect(bodyA.lease.fencingToken).toBe(1);

    const conflictB = await harness.request(`/v2/workspaces/${projectId}/leases/acquire`, {
      method: "POST",
      headers: headersB,
      body: JSON.stringify({ targetKey: "contact_42", ownerId: "bob", ttlSeconds: 60 }),
    });
    expect(conflictB.status).toBe(409);
    const bodyConflict = (await conflictB.json()) as { ok: false; error: string; lease: LeaseRecord };
    expect(bodyConflict.error).toBe("lease_held");
    expect(bodyConflict.lease.ownerId).toBe("alice");

    const renewBadToken = await harness.request(`/v2/workspaces/${projectId}/leases/renew`, {
      method: "POST",
      headers: headersA,
      body: JSON.stringify({ targetKey: "contact_42", ownerId: "alice", fencingToken: 99, ttlSeconds: 120 }),
    });
    expect(renewBadToken.status).toBe(409);

    const renewOk = await harness.request(`/v2/workspaces/${projectId}/leases/renew`, {
      method: "POST",
      headers: headersA,
      body: JSON.stringify({ targetKey: "contact_42", ownerId: "alice", fencingToken: 1, ttlSeconds: 120 }),
    });
    expect(renewOk.status).toBe(200);
    const renewed = (await renewOk.json()) as { ok: true; lease: LeaseRecord };
    expect(renewed.lease.expiresAt).toBeGreaterThan(bodyA.lease.expiresAt);

    const releaseWrongOwner = await harness.request(`/v2/workspaces/${projectId}/leases/release`, {
      method: "POST",
      headers: headersB,
      body: JSON.stringify({ targetKey: "contact_42", ownerId: "bob" }),
    });
    expect(releaseWrongOwner.status).toBe(409);

    harness.advanceClock(121_000);

    const takeoverB = await harness.request(`/v2/workspaces/${projectId}/leases/acquire`, {
      method: "POST",
      headers: headersB,
      body: JSON.stringify({ targetKey: "contact_42", ownerId: "bob", ttlSeconds: 60 }),
    });
    expect(takeoverB.status).toBe(200);
    const bodyB = (await takeoverB.json()) as { ok: true; lease: LeaseRecord };
    expect(bodyB.lease.ownerId).toBe("bob");
    expect(bodyB.lease.fencingToken).toBe(2);

    const reacquireB = await harness.request(`/v2/workspaces/${projectId}/leases/acquire`, {
      method: "POST",
      headers: headersB,
      body: JSON.stringify({ targetKey: "contact_42", ownerId: "bob", ttlSeconds: 90 }),
    });
    expect(reacquireB.status).toBe(200);
    const bodyB2 = (await reacquireB.json()) as { ok: true; lease: LeaseRecord };
    expect(bodyB2.lease.fencingToken).toBe(3);

    const releaseB = await harness.request(`/v2/workspaces/${projectId}/leases/release`, {
      method: "POST",
      headers: headersB,
      body: JSON.stringify({ targetKey: "contact_42", ownerId: "bob", fencingToken: 3 }),
    });
    expect(releaseB.status).toBe(200);
    expect(await releaseB.json()).toEqual({ ok: true });

    const pullAfterRelease = (await (
      await harness.request(`/v2/workspaces/${projectId}/pull?since=0`, { headers: headersA })
    ).json()) as PullResponse;
    expect(pullAfterRelease.leases).toHaveLength(0);
  });

  it("uploads, SHA-256 verifies, and downloads content-addressed R2 blobs while rejecting mismatches", async () => {
    const harness = createHarness();
    const projectId = "proj_blobs";
    const secret = "agtm_sec_blob_secret";
    const wrongSecret = "agtm_sec_wrong_blob_secret";
    const payloadBytes = new TextEncoder().encode("AutoGTM v2 dossier attachment payload");
    const validHash = await sha256Hex(payloadBytes);
    const wrongHash = "a".repeat(64);

    const mismatchRes = await harness.request(`/v2/workspaces/${projectId}/blobs/${wrongHash}`, {
      method: "PUT",
      headers: await authHeaders(secret, projectId, "dev_a", { "content-type": "text/plain" }),
      body: payloadBytes,
    });
    expect(mismatchRes.status).toBe(400);
    expect(await mismatchRes.json()).toEqual({ ok: false, error: "sha256_mismatch" });

    const putRes = await harness.request(`/v2/workspaces/${projectId}/blobs/${validHash}`, {
      method: "PUT",
      headers: await authHeaders(secret, projectId, "dev_a", { "content-type": "text/plain" }),
      body: payloadBytes,
    });
    expect(putRes.status).toBe(200);
    expect(await putRes.json()).toEqual({
      ok: true,
      sha256: validHash,
      sizeBytes: payloadBytes.byteLength,
    });
    expect(harness.r2.objects.has(`ws/${projectId}/${validHash}`)).toBe(true);

    const unauthorizedGet = await harness.request(`/v2/workspaces/${projectId}/blobs/${validHash}`, {
      method: "GET",
      headers: await authHeaders(wrongSecret, projectId, "dev_evil"),
    });
    expect(unauthorizedGet.status).toBe(401);

    const getRes = await harness.request(`/v2/workspaces/${projectId}/blobs/${validHash}`, {
      method: "GET",
      headers: await authHeaders(secret, projectId, "dev_b"),
    });
    expect(getRes.status).toBe(200);
    expect(getRes.headers.get("content-type")).toBe("text/plain");
    expect(await getRes.text()).toBe("AutoGTM v2 dossier attachment payload");

    const missingRes = await harness.request(`/v2/workspaces/${projectId}/blobs/${"b".repeat(64)}`, {
      method: "GET",
      headers: await authHeaders(secret, projectId, "dev_b"),
    });
    expect(missingRes.status).toBe(404);
  });

  it("passes zero-knowledge AES-256-GCM E2E encrypted ops through without inspecting plaintext", async () => {
    const harness = createHarness();
    const projectId = "proj_e2e_zk";
    const secret = "agtm_sec_zk_secret_key";
    const e2eKeyBytes = await deriveE2EKeyBytes(secret, projectId);
    const keyCopy = new Uint8Array(e2eKeyBytes);
    const aesKey = await globalThis.crypto.subtle.importKey("raw", keyCopy, "AES-GCM", false, [
      "encrypt",
      "decrypt",
    ]);

    const plaintextObj = { email: "ceo@secret-startup.io", note: "Zero-knowledge payload" };
    const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
    const encryptedBuffer = await globalThis.crypto.subtle.encrypt(
      { name: "AES-GCM", iv },
      aesKey,
      new TextEncoder().encode(JSON.stringify(plaintextObj)),
    );
    const ciphertext = Buffer.from(new Uint8Array(encryptedBuffer)).toString("base64");
    const nonce = Buffer.from(iv).toString("base64");

    const pushRes = await harness.request(`/v2/workspaces/${projectId}/push`, {
      method: "POST",
      headers: await authHeaders(secret, projectId, "dev_e2e_a"),
      body: JSON.stringify({
        deviceId: "dev_e2e_a",
        ops: [
          {
            opId: "op_e2e_1",
            kind: "patch",
            entityTable: "contacts",
            entityId: "ct_secret_1",
            hlc: "2026-12-24T18:30:00.000Z-0001-dev_e2e_a",
            deviceId: "dev_e2e_a",
            encrypted: true,
            ciphertext,
            nonce,
          },
        ],
      }),
    });
    expect(pushRes.status).toBe(200);
    expect(harness.getDO(projectId).store.getResolvedEntity("contacts", "ct_secret_1")).toEqual({});

    const pullRes = (await (
      await harness.request(`/v2/workspaces/${projectId}/pull?since=0`, {
        headers: await authHeaders(secret, projectId, "dev_e2e_b"),
      })
    ).json()) as PullResponse;
    expect(pullRes.ops).toHaveLength(1);
    const pulled = pullRes.ops[0];
    expect(pulled?.encrypted).toBe(true);
    expect(pulled?.fields).toBeUndefined();
    expect(pulled?.ciphertext).toBe(ciphertext);
    expect(pulled?.nonce).toBe(nonce);

    const decryptedBuffer = await globalThis.crypto.subtle.decrypt(
      { name: "AES-GCM", iv: Buffer.from(pulled?.nonce ?? "", "base64") },
      aesKey,
      Buffer.from(pulled?.ciphertext ?? "", "base64"),
    );
    expect(JSON.parse(new TextDecoder().decode(decryptedBuffer))).toEqual(plaintextObj);
  });

  it("accepts @autogtm/engine snake_case SyncOp wire format including e2e1 encrypted payload strings", async () => {
    const harness = createHarness();
    const projectId = "proj_engine_wire";
    const secret = "agtm_sec_engine_compat_key";
    const stopDigest = await sha256Hex("email:optout@example.com");

    const pushRes = await harness.request(`/v2/workspaces/${projectId}/push`, {
      method: "POST",
      headers: await authHeaders(secret, projectId, "dev_engine_1"),
      body: JSON.stringify({
        deviceId: "dev_engine_1",
        ops: [
          {
            op_id: "op_eng_patch",
            op_kind: "patch",
            table_name: "orgs",
            row_id: "org_eng_1",
            hlc: "2026-12-24T19:00:00.000Z-0001-dev_engine_1",
            payload: { name: "Engine Sync Org", stage: "pilot" },
          },
          {
            op_id: "op_eng_stop",
            op_kind: "suppress",
            table_name: "suppressions",
            row_id: stopDigest,
            hlc: "2026-12-24T19:00:01.000Z-0001-dev_engine_1",
            payload: { digest: stopDigest, reason: "unsubscribe" },
          },
          {
            op_id: "op_eng_e2e",
            op_kind: "patch",
            table_name: "contacts",
            row_id: "ct_eng_e2e",
            hlc: "2026-12-24T19:00:02.000Z-0001-dev_engine_1",
            encrypted: true,
            payload: "e2e1:AAAAAAAAAAAAAAAA:BBBBBBBBBBBBBBBBBBBBBB==:Q0lQSEVSVEVYVA==",
          },
        ],
      }),
    });
    expect(pushRes.status).toBe(200);
    expect(await pushRes.json()).toEqual({ ok: true, headSeq: 3, accepted: 3, duplicates: 0 });
    expect(harness.getDO(projectId).store.getResolvedEntity("orgs", "org_eng_1")).toEqual({
      name: "Engine Sync Org",
      stage: "pilot",
    });

    const pullRes = (await (
      await harness.request(`/v2/workspaces/${projectId}/pull?since=0`, {
        headers: await authHeaders(secret, projectId, "dev_engine_2"),
      })
    ).json()) as PullResponse;
    expect(pullRes.suppressions).toHaveLength(1);
    expect(pullRes.suppressions[0]?.targetHash).toBe(stopDigest);
    expect(pullRes.suppressions[0]?.reason).toBe("unsubscribe");
    expect(pullRes.ops[2]?.encrypted).toBe(true);
    expect(pullRes.ops[2]?.ciphertext).toBe("e2e1:AAAAAAAAAAAAAAAA:BBBBBBBBBBBBBBBBBBBBBB==:Q0lQSEVSVEVYVA==");
  });
});
