// spec/engine/index.md, "Story: Enforce outreach safety"
import { hkdfSync } from "node:crypto";
import { describe, expect, it } from "vitest";
import { deriveSyncKeys, SYNC_SERVICE_CHECK } from "@autogtm/engine";
import {
  DUTY_DISPATCH_TARGET_KEY,
  parseEdgeEventRequest,
  sha256Hex,
  SYNC_PROTOCOL_VERSION,
  SYNC_SERVICE_NAME,
  timingSafeEqual,
  type LeaseRecord,
  type PullResponse,
  type PushResponse,
  type SyncOp,
} from "../src/index.ts";
import { createHarness, type TestHarness } from "./harness.ts";

function authHeaders(
  secretKey: string,
  projectId: string,
  deviceId = "dev_alpha",
  extra?: Record<string, string>,
): Record<string, string> {
  return {
    authorization: `Bearer ${deriveSyncKeys(projectId, secretKey).authToken}`,
    "x-autogtm-device": deviceId,
    "content-type": "application/json",
    ...extra,
  };
}

async function startProject(harness: TestHarness, projectId: string, secretKey: string): Promise<void> {
  const res = await harness.request(`/v2/workspaces/${projectId}/push`, {
    method: "POST",
    headers: authHeaders(secretKey, projectId),
    body: JSON.stringify({ ops: [] }),
  });
  expect(res.status).toBe(200);
}

describe("AutoGTM v2 Cloudflare Sync Worker", () => {
  it("matches Node HKDF-SHA256 derivation and serves health + localhost CORS", async () => {
    const projectId = "proj_alpha_01";
    const secretKey = "agtm_sec_live_test_key_9f4a";
    const { authToken } = deriveSyncKeys(projectId, secretKey);
    const nodeDerived = Buffer.from(
      hkdfSync("sha256", secretKey, projectId, "autogtm-v2-auth", 32),
    ).toString("hex");
    expect(authToken).toBe(nodeDerived);
    expect(timingSafeEqual(authToken, nodeDerived)).toBe(true);
    expect(timingSafeEqual(authToken, `${nodeDerived.slice(0, -1)}0`)).toBe(false);

    const harness = createHarness();
    const healthRes = await harness.request("/health", {
      headers: { origin: "http://127.0.0.1:4199" },
    });
    expect(healthRes.status).toBe(200);
    expect(healthRes.headers.get("access-control-allow-origin")).toBe("http://127.0.0.1:4199");
    const health: unknown = await healthRes.json();
    expect(health).toEqual({ ok: true, service: SYNC_SERVICE_NAME, version: SYNC_PROTOCOL_VERSION });
    expect(SYNC_SERVICE_CHECK.expectJson(health)).toBe(true);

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
      headers: authHeaders(ownerSecret, projectId, "dev_owner"),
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
      headers: authHeaders(wrongSecret, projectId, "dev_evil"),
      body: JSON.stringify({ deviceId: "dev_evil", ops: [] }),
    });
    expect(wrongPush.status).toBe(401);

    const wrongPull = await harness.request(`/v2/workspaces/${projectId}/pull?since=0`, {
      headers: authHeaders(wrongSecret, projectId, "dev_evil"),
    });
    expect(wrongPull.status).toBe(401);

    const wrongLease = await harness.request(`/v2/workspaces/${projectId}/leases/acquire`, {
      method: "POST",
      headers: authHeaders(wrongSecret, projectId, "dev_evil"),
      body: JSON.stringify({ targetKey: "contact_1", ownerId: "evil" }),
    });
    expect(wrongLease.status).toBe(401);
  });

  it("gives a project to the first valid request, and nobody listens before that", async () => {
    const [stranger, owner] = ["agtm_sec_stranger", "agtm_sec_owner"];
    const send = async (harness: TestHarness, secret: string, path: string, body: unknown, extra: Record<string, string> = {}) =>
      (await harness.request(`/v2/workspaces/p1/${path}`, { method: "POST", headers: authHeaders(secret, "p1", "dev", extra), body: JSON.stringify(body) })).status;
    const listen = async (harness: TestHarness, secret: string, query = "") =>
      (await harness.request(`/v2/workspaces/p1/ws${query}`, { headers: { ...(secret ? authHeaders(secret, "p1") : {}), upgrade: "websocket" } })).status;

    const lease = { targetKey: "contact:c1", ownerId: "alice" };
    for (const [path, body] of [["push", { ops: [] }], ["leases/acquire", lease], ["edge/register", { edgeAuthHash: "a".repeat(64) }]] as const) {
      const harness = createHarness();
      expect(await listen(harness, stranger)).toBe(409);
      for (const invalid of ["push", "leases/acquire", "leases/renew", "leases/release", "edge/register"]) expect(await send(harness, stranger, invalid, { ops: "?" })).toBe(400);
      expect(await send(harness, stranger, "push", { ops: [] }, { "x-sync-edge-hash": "not a hash" })).toBe(400);
      expect(await send(harness, stranger, "leases/renew", { ...lease, fencingToken: 1 })).toBe(409);

      expect(await send(harness, owner, path, body)).toBe(200);
      expect(await send(harness, stranger, "push", { ops: [] })).toBe(401);
      expect([await listen(harness, stranger), await listen(harness, owner)]).toEqual([401, 200]);
      expect(await listen(harness, "", `?token=${deriveSyncKeys("p1", owner).authToken}`)).toBe(401);
      expect(harness.getSockets("p1")).toHaveLength(1);
    }
  });

  it("converges push/pull deltas, deduplicates op_id, and broadcasts head updates to hibernated WebSockets", async () => {
    const harness = createHarness();
    const projectId = "proj_delta_ws";
    const secret = "agtm_sec_delta_secret";
    const headersA = authHeaders(secret, projectId, "dev_a");
    const headersB = authHeaders(secret, projectId, "dev_b");
    await startProject(harness, projectId, secret);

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

  it("hands back every device's patch in order with its HLC, so clients can merge field by field", async () => {
    const harness = createHarness();
    const projectId = "proj_lww_merge";
    const secret = "agtm_sec_lww_secret";

    await harness.request(`/v2/workspaces/${projectId}/push`, {
      method: "POST",
      headers: authHeaders(secret, projectId, "dev_a"),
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
      headers: authHeaders(secret, projectId, "dev_b"),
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

    const pullRes = (await (
      await harness.request(`/v2/workspaces/${projectId}/pull?since=0`, { headers: authHeaders(secret, projectId, "dev_c") })
    ).json()) as PullResponse;
    expect(pullRes.ops).toMatchObject([
      { opId: "op_a_1", hlc: "2026-12-24T18:10:00.000Z-0001-dev_a", fields: { name: "Ada Lovelace", stage: "qualified", title: "VP Engineering" } },
      { opId: "op_b_stale_stage", hlc: "2026-12-24T18:09:00.000Z-0001-dev_b", fields: { stage: "cold" } },
      { opId: "op_b_fresh_owner", hlc: "2026-12-24T18:11:00.000Z-0001-dev_b", fields: { owner: "alice", title: "CTO" } },
    ]);
  });

  // spec/engine/index.md, "Story: Enforce outreach safety / Sticky global STOP blocks outreach forever"
  it("preserves sticky G-Set STOP suppressions and refuses reversion or lease acquisition", async () => {
    const harness = createHarness();
    const projectId = "proj_sticky_stop";
    const secret = "agtm_sec_stop_secret";
    const targetHash = await sha256Hex("prospect@example.com");

    await harness.request(`/v2/workspaces/${projectId}/push`, {
      method: "POST",
      headers: authHeaders(secret, projectId, "dev_a"),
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
      headers: authHeaders(secret, projectId, "dev_b"),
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
        headers: authHeaders(secret, projectId, "dev_b"),
      })
    ).json()) as PullResponse;

    expect(pullRes.suppressions).toHaveLength(1);
    expect(pullRes.suppressions[0]?.targetHash).toBe(targetHash);
    expect(pullRes.suppressions[0]?.reason).toBe("stop_reply");

    const leaseBlocked = await harness.request(`/v2/workspaces/${projectId}/leases/acquire`, {
      method: "POST",
      headers: authHeaders(secret, projectId, "dev_b"),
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
    const headersA = authHeaders(secret, projectId, "dev_a");
    const headersB = authHeaders(secret, projectId, "dev_b");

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

  it("refuses a request that is far too large, announced or not, and keeps nothing of it", async () => {
    const harness = createHarness();
    const projectId = "proj_size_limit";
    const push = async (secret: string, text: string, headers: Record<string, string> = {}) =>
      harness.request(`/v2/workspaces/${projectId}/push`, {
        method: "POST",
        headers: authHeaders(secret, projectId, "dev_a", headers),
        body: JSON.stringify({ ops: [{ opId: `op_${text.length}`, kind: "append", entityTable: "messages", entityId: "m1", hlc: "1", payload: { text } }] }),
      });
    const stranger = "agtm_sec_made_up";
    expect((await push(stranger, "x".repeat(17 * 1024 * 1024))).status).toBe(413);
    expect((await push(stranger, "short", { "content-length": String(10 ** 9) })).status).toBe(413);
    const owner = await push("agtm_sec_owner", "x".repeat(5 * 1024 * 1024));
    expect(await owner.json()).toMatchObject({ ok: true, headSeq: 1, accepted: 1 });
  });

  it("answers a badly written project name with an error, and still knows an encoded one", async () => {
    const harness = createHarness();
    const headers = authHeaders("agtm_sec_owner", "proj_encoded");
    for (const name of ["%E0%A4%A", "a%2Fb", "%20"]) {
      const res = await harness.request(`/v2/workspaces/${name}/pull`, { headers });
      expect([name, res.status, await res.json()]).toEqual([name, 400, { ok: false, error: "invalid_project_id" }]);
    }
    expect((await harness.request("/v2/workspaces/proj%5Fencoded/pull", { headers })).status).toBe(200);
  });

  it("takes no file uploads", async () => {
    const harness = createHarness();
    const projectId = "proj_no_files";
    const file = new TextEncoder().encode("anything");
    for (const method of ["PUT", "GET"]) {
      const res = await harness.request(`/v2/workspaces/${projectId}/blobs/${await sha256Hex(file)}`, {
        method,
        headers: authHeaders("agtm_sec_made_up", projectId),
        ...(method === "PUT" ? { body: file } : {}),
      });
      expect([method, res.status]).toEqual([method, 404]);
    }
    const preflight = await harness.request(`/v2/workspaces/${projectId}/push`, { method: "OPTIONS", headers: { origin: "http://localhost:5173" } });
    expect(preflight.headers.get("access-control-allow-methods")).toBe("GET, POST, OPTIONS");
  });

  it("passes zero-knowledge AES-256-GCM E2E encrypted ops through without inspecting plaintext", async () => {
    const harness = createHarness();
    const projectId = "proj_e2e_zk";
    const secret = "agtm_sec_zk_secret_key";
    const keyCopy = new Uint8Array(deriveSyncKeys(projectId, secret).e2eKey);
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
      headers: authHeaders(secret, projectId, "dev_e2e_a"),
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

    const pullRes = (await (
      await harness.request(`/v2/workspaces/${projectId}/pull?since=0`, {
        headers: authHeaders(secret, projectId, "dev_e2e_b"),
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
      headers: authHeaders(secret, projectId, "dev_engine_1"),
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

    const pullRes = (await (
      await harness.request(`/v2/workspaces/${projectId}/pull?since=0`, {
        headers: authHeaders(secret, projectId, "dev_engine_2"),
      })
    ).json()) as PullResponse;
    expect(pullRes.ops[0]).toMatchObject({ entityTable: "orgs", entityId: "org_eng_1", fields: { name: "Engine Sync Org", stage: "pilot" } });
    expect(pullRes.suppressions).toHaveLength(1);
    expect(pullRes.suppressions[0]?.targetHash).toBe(stopDigest);
    expect(pullRes.suppressions[0]?.reason).toBe("unsubscribe");
    expect(pullRes.ops[2]?.encrypted).toBe(true);
    expect(pullRes.ops[2]?.ciphertext).toBe("e2e1:AAAAAAAAAAAAAAAA:BBBBBBBBBBBBBBBBBBBBBB==:Q0lQSEVSVEVYVA==");
  });

  it("derives HKDF-SHA256 edge tokens and strictly validates edge event payloads", () => {
    const projectId = "proj_edge_hkdf";
    const secretKey = "agtm_sec_edge_derivation_key";
    const edgeToken = deriveSyncKeys(projectId, secretKey).edgeToken;
    const nodeDerived = Buffer.from(
      hkdfSync("sha256", secretKey, projectId, "autogtm-v2-edge", 32),
    ).toString("hex");
    expect(edgeToken).toBe(nodeDerived);

    const authToken = deriveSyncKeys(projectId, secretKey).authToken;
    expect(edgeToken).not.toBe(authToken);

    expect(
      parseEdgeEventRequest({
        eventId: "ev_unsub_1",
        kind: "unsubscribe",
        targetHash: "a".repeat(64),
        reason: "one_click_unsubscribe",
        occurredAt: 1_750_000_000_000,
      }),
    ).toEqual({
      eventId: "ev_unsub_1",
      kind: "unsubscribe",
      targetHash: "a".repeat(64),
      reason: "one_click_unsubscribe",
      occurredAt: 1_750_000_000_000,
    });

    expect(
      parseEdgeEventRequest({
        eventId: "ev_booking_1",
        kind: "booking",
        payload: { calendarId: "cal_1", slot: "2026-12-27T17:00:00Z" },
      }),
    ).toEqual({
      eventId: "ev_booking_1",
      kind: "booking",
      payload: { calendarId: "cal_1", slot: "2026-12-27T17:00:00Z" },
    });

    expect(parseEdgeEventRequest({ eventId: "ev_bad_1", kind: "unsubscribe" })).toBeNull();
    expect(parseEdgeEventRequest({ eventId: "ev_bad_2", kind: "bounce" })).toBeNull();
    expect(parseEdgeEventRequest({ eventId: "ev_bad_3", kind: "unknown" })).toBeNull();
    expect(parseEdgeEventRequest({ eventId: "", kind: "booking" })).toBeNull();
    expect(parseEdgeEventRequest({ eventId: "ev_bad_4", kind: "booking", payload: "not_object" })).toBeNull();
    expect(parseEdgeEventRequest({ eventId: "ev_bad_5", kind: "booking", occurredAt: -5 })).toBeNull();
  });

  // spec/engine/index.md, "Story: Enforce outreach safety / Sticky global STOP blocks outreach forever"
  it("registers edge auth, ingests edge unsubscribe/bounce/booking events, broadcasts WS suppress, and blocks contact:<hash> leases", async () => {
    const harness = createHarness();
    const projectId = "proj_edge_events";
    const secret = "agtm_sec_edge_events_secret";
    const wrongSecret = "agtm_sec_wrong_edge_secret";
    const primaryHeaders = authHeaders(secret, projectId, "dev_primary");
    const edgeToken = deriveSyncKeys(projectId, secret).edgeToken;
    const wrongEdgeToken = deriveSyncKeys(projectId, wrongSecret).edgeToken;
    const edgeAuthHash = await sha256Hex(edgeToken);
    const unsubHash = await sha256Hex("unsub@example.com");
    const bounceHash = await sha256Hex("bounce@example.com");

    const preRegisterEvent = await harness.request(`/v2/workspaces/${projectId}/edge/events`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${edgeToken}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        eventId: "ev_pre_1",
        kind: "unsubscribe",
        targetHash: unsubHash,
      }),
    });
    expect(preRegisterEvent.status).toBe(401);

    const registerRes = await harness.request(`/v2/workspaces/${projectId}/edge/register`, {
      method: "POST",
      headers: primaryHeaders,
      body: JSON.stringify({ edgeAuthHash }),
    });
    expect(registerRes.status).toBe(200);
    expect(await registerRes.json()).toEqual({ ok: true, edgeRegistered: true });

    const wrongRegisterRes = await harness.request(`/v2/workspaces/${projectId}/edge/register`, {
      method: "POST",
      headers: authHeaders(wrongSecret, projectId, "dev_evil"),
      body: JSON.stringify({ edgeAuthHash }),
    });
    expect(wrongRegisterRes.status).toBe(401);

    const edgeCannotPull = await harness.request(`/v2/workspaces/${projectId}/pull?since=0`, {
      headers: { authorization: `Bearer ${edgeToken}` },
    });
    expect(edgeCannotPull.status).toBe(401);

    const edgeCannotPush = await harness.request(`/v2/workspaces/${projectId}/push`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${edgeToken}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ deviceId: "edge", ops: [] }),
    });
    expect(edgeCannotPush.status).toBe(401);

    const wsRes = await harness.request(`/v2/workspaces/${projectId}/ws`, {
      headers: {
        ...primaryHeaders,
        upgrade: "websocket",
      },
    });
    expect(wsRes.status).toBe(200);

    const wrongTokenEvent = await harness.request(`/v2/workspaces/${projectId}/edge/events`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${wrongEdgeToken}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        eventId: "ev_wrong_token",
        kind: "unsubscribe",
        targetHash: unsubHash,
      }),
    });
    expect(wrongTokenEvent.status).toBe(401);

    const unsubRes = await harness.request(`/v2/workspaces/${projectId}/edge/events`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${edgeToken}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        eventId: "ev_unsub_1",
        kind: "unsubscribe",
        targetHash: unsubHash,
        reason: "rfc8058_one_click",
      }),
    });
    expect(unsubRes.status).toBe(200);
    expect(await unsubRes.json()).toEqual({ ok: true, headSeq: 1, suppressed: true });

    const sockets = harness.getSockets(projectId);
    expect(sockets[0]?.sent).toEqual([
      JSON.stringify({
        type: "suppress",
        projectId,
        headSeq: 1,
        targetHashes: [unsubHash],
      }),
      JSON.stringify({
        type: "head",
        headSeq: 1,
        projectId,
      }),
    ]);

    const unsubDupRes = await harness.request(`/v2/workspaces/${projectId}/edge/events`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${edgeToken}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        eventId: "ev_unsub_1",
        kind: "unsubscribe",
        targetHash: unsubHash,
        reason: "rfc8058_one_click",
      }),
    });
    expect(unsubDupRes.status).toBe(200);
    expect(await unsubDupRes.json()).toEqual({ ok: true, headSeq: 1, suppressed: true });
    expect(sockets[0]?.sent).toHaveLength(2);

    const revertAttempt = await harness.request(`/v2/workspaces/${projectId}/push`, {
      method: "POST",
      headers: primaryHeaders,
      body: JSON.stringify({
        deviceId: "dev_primary",
        ops: [
          {
            opId: "op_revert_edge_unsub",
            kind: "patch",
            entityTable: "suppressions",
            entityId: unsubHash,
            hlc: "2026-12-26T23:30:00.000Z-0001-dev_primary",
            deviceId: "dev_primary",
            fields: { active: false, removed: true },
          },
        ],
      }),
    });
    expect(revertAttempt.status).toBe(200);

    const contactLeaseRefused = await harness.request(`/v2/workspaces/${projectId}/leases/acquire`, {
      method: "POST",
      headers: primaryHeaders,
      body: JSON.stringify({ targetKey: `contact:${unsubHash}`, ownerId: "agent_a" }),
    });
    expect(contactLeaseRefused.status).toBe(403);
    expect(await contactLeaseRefused.json()).toEqual({
      ok: false,
      error: "suppressed",
      targetKey: `contact:${unsubHash}`,
    });

    const bounceRes = await harness.request(`/v2/workspaces/${projectId}/edge/events`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${edgeToken}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        eventId: "ev_bounce_1",
        kind: "bounce",
        targetHash: bounceHash,
      }),
    });
    expect(bounceRes.status).toBe(200);
    expect(await bounceRes.json()).toEqual({ ok: true, headSeq: 3, suppressed: true });

    const bookingRes = await harness.request(`/v2/workspaces/${projectId}/edge/events`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${edgeToken}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        eventId: "ev_booking_1",
        kind: "booking",
        payload: { contactEmail: "buyer@example.com", slot: "2026-12-28T16:00:00Z" },
      }),
    });
    expect(bookingRes.status).toBe(200);
    expect(await bookingRes.json()).toEqual({ ok: true, headSeq: 4, accepted: true });

    const pullAll = (await (
      await harness.request(`/v2/workspaces/${projectId}/pull?since=0`, { headers: primaryHeaders })
    ).json()) as PullResponse;
    expect(pullAll.suppressions.map((item) => [item.targetHash, item.reason])).toEqual([
      [unsubHash, "rfc8058_one_click"],
      [bounceHash, "bounce"],
    ]);
    const bookingOp = pullAll.ops.find((op) => op.opId === "edge:ev_booking_1");
    expect(bookingOp?.kind).toBe("append");
    expect(bookingOp?.entityTable).toBe("edge_events");

    const pullIncrementalSuppressions = (await (
      await harness.request(`/v2/workspaces/${projectId}/pull?since=0&sinceSuppressionSeq=1`, {
        headers: primaryHeaders,
      })
    ).json()) as PullResponse;
    expect(pullIncrementalSuppressions.suppressions.map((item) => item.targetHash)).toEqual([bounceHash]);
  });

  it("supports X-AutoGTM-Edge-Hash registration on push and broadcasts WS suppress on /push suppress ops", async () => {
    const harness = createHarness();
    const projectId = "proj_push_edge_hdr";
    const secret = "agtm_sec_push_edge_hdr";
    const edgeToken = deriveSyncKeys(projectId, secret).edgeToken;
    const edgeHash = await sha256Hex(edgeToken);
    const primaryHeaders = authHeaders(secret, projectId, "dev_primary");
    const stopHash = await sha256Hex("stop-via-push@example.com");
    await startProject(harness, projectId, secret);

    const wsRes = await harness.request(`/v2/workspaces/${projectId}/ws`, {
      headers: {
        ...primaryHeaders,
        upgrade: "websocket",
      },
    });
    expect(wsRes.status).toBe(200);

    const pushRes = await harness.request(`/v2/workspaces/${projectId}/push`, {
      method: "POST",
      headers: {
        ...primaryHeaders,
        "x-autogtm-edge-hash": edgeHash,
      },
      body: JSON.stringify({
        deviceId: "dev_primary",
        ops: [
          {
            opId: "op_push_stop_1",
            kind: "suppress",
            entityTable: "suppressions",
            entityId: stopHash,
            targetHash: stopHash,
            reason: "stop_reply",
            hlc: "2026-12-26T23:31:00.000Z-0001-dev_primary",
            deviceId: "dev_primary",
          },
        ],
      }),
    });
    expect(pushRes.status).toBe(200);
    expect(await pushRes.json()).toEqual({ ok: true, headSeq: 1, accepted: 1, duplicates: 0 });

    const sockets = harness.getSockets(projectId);
    expect(sockets[0]?.sent).toEqual([
      JSON.stringify({
        type: "suppress",
        projectId,
        headSeq: 1,
        targetHashes: [stopHash],
      }),
      JSON.stringify({
        type: "head",
        headSeq: 1,
        projectId,
      }),
    ]);

    const edgeEventRes = await harness.request(`/v2/workspaces/${projectId}/edge/events`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${edgeToken}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        eventId: "ev_booking_after_hdr",
        kind: "booking",
        payload: { source: "edge_widget" },
      }),
    });
    expect(edgeEventRes.status).toBe(200);
    expect(await edgeEventRes.json()).toEqual({ ok: true, headSeq: 2, accepted: true });
  });

  // spec/engine/index.md, "Story: Enforce outreach safety / Contact Claim Leases prevent double-touching across teammates"
  it("coordinates single-leader duty:dispatch lease acquire, 409 contention, renew, TTL takeover, and release without suppression blocks", async () => {
    const harness = createHarness();
    const projectId = "proj_duty_dispatch";
    const secret = "agtm_sec_duty_dispatch";
    const peerA = authHeaders(secret, projectId, "peer_a");
    const peerB = authHeaders(secret, projectId, "peer_b");

    await harness.request(`/v2/workspaces/${projectId}/push`, {
      method: "POST",
      headers: peerA,
      body: JSON.stringify({
        deviceId: "peer_a",
        ops: [
          {
            opId: "op_suppress_duty_attempt",
            kind: "suppress",
            entityTable: "suppressions",
            entityId: DUTY_DISPATCH_TARGET_KEY,
            targetHash: DUTY_DISPATCH_TARGET_KEY,
            reason: "malformed_attempt",
            hlc: "2026-12-26T23:32:00.000Z-0001-peer_a",
            deviceId: "peer_a",
          },
        ],
      }),
    });

    const acquireA = await harness.request(`/v2/workspaces/${projectId}/leases/acquire`, {
      method: "POST",
      headers: peerA,
      body: JSON.stringify({ targetKey: DUTY_DISPATCH_TARGET_KEY, ownerId: "peer_a", ttlSeconds: 120 }),
    });
    expect(acquireA.status).toBe(200);
    const leaseA = (await acquireA.json()) as { ok: true; lease: LeaseRecord };
    expect(leaseA.lease.targetKey).toBe("duty:dispatch");
    expect(leaseA.lease.ownerId).toBe("peer_a");
    expect(leaseA.lease.fencingToken).toBe(1);

    const contendB = await harness.request(`/v2/workspaces/${projectId}/leases/acquire`, {
      method: "POST",
      headers: peerB,
      body: JSON.stringify({ targetKey: DUTY_DISPATCH_TARGET_KEY, ownerId: "peer_b", ttlSeconds: 120 }),
    });
    expect(contendB.status).toBe(409);
    const conflictB = (await contendB.json()) as { ok: false; error: string; lease: LeaseRecord };
    expect(conflictB.error).toBe("lease_held");
    expect(conflictB.lease.ownerId).toBe("peer_a");

    harness.advanceClock(30_000);
    const renewA = await harness.request(`/v2/workspaces/${projectId}/leases/renew`, {
      method: "POST",
      headers: peerA,
      body: JSON.stringify({
        targetKey: DUTY_DISPATCH_TARGET_KEY,
        ownerId: "peer_a",
        fencingToken: 1,
        ttlSeconds: 120,
      }),
    });
    expect(renewA.status).toBe(200);
    const renewedA = (await renewA.json()) as { ok: true; lease: LeaseRecord };
    expect(renewedA.lease.fencingToken).toBe(1);
    expect(renewedA.lease.expiresAt).toBeGreaterThan(leaseA.lease.expiresAt);

    harness.advanceClock(121_000);
    const takeoverB = await harness.request(`/v2/workspaces/${projectId}/leases/acquire`, {
      method: "POST",
      headers: peerB,
      body: JSON.stringify({ targetKey: DUTY_DISPATCH_TARGET_KEY, ownerId: "peer_b", ttlSeconds: 120 }),
    });
    expect(takeoverB.status).toBe(200);
    const leaseB = (await takeoverB.json()) as { ok: true; lease: LeaseRecord };
    expect(leaseB.lease.ownerId).toBe("peer_b");
    expect(leaseB.lease.fencingToken).toBe(2);

    const staleRenewA = await harness.request(`/v2/workspaces/${projectId}/leases/renew`, {
      method: "POST",
      headers: peerA,
      body: JSON.stringify({
        targetKey: DUTY_DISPATCH_TARGET_KEY,
        ownerId: "peer_a",
        fencingToken: 1,
        ttlSeconds: 120,
      }),
    });
    expect(staleRenewA.status).toBe(409);

    const releaseB = await harness.request(`/v2/workspaces/${projectId}/leases/release`, {
      method: "POST",
      headers: peerB,
      body: JSON.stringify({
        targetKey: DUTY_DISPATCH_TARGET_KEY,
        ownerId: "peer_b",
        fencingToken: 2,
      }),
    });
    expect(releaseB.status).toBe(200);
    expect(await releaseB.json()).toEqual({ ok: true });

    const reacquireA = await harness.request(`/v2/workspaces/${projectId}/leases/acquire`, {
      method: "POST",
      headers: peerA,
      body: JSON.stringify({ targetKey: DUTY_DISPATCH_TARGET_KEY, ownerId: "peer_a", ttlSeconds: 120 }),
    });
    expect(reacquireA.status).toBe(200);
    const leaseA2 = (await reacquireA.json()) as { ok: true; lease: LeaseRecord };
    expect(leaseA2.lease.fencingToken).toBe(3);
  });

  it("supports brand-neutral x-sync-device and x-sync-edge-hash headers seamlessly alongside x-autogtm-* headers", async () => {
    const harness = createHarness();
    const projectId = "proj_dual_headers";
    const secret = "agtm_sec_dual_header_interop";
    const authToken = deriveSyncKeys(projectId, secret).authToken;
    const edgeToken = deriveSyncKeys(projectId, secret).edgeToken;
    const edgeHash = await sha256Hex(edgeToken);

    const preflight = await harness.request(`/v2/workspaces/${projectId}/push`, {
      method: "OPTIONS",
      headers: { origin: "http://127.0.0.1:4747" },
    });
    expect(preflight.status).toBe(204);
    const allowedHeaders = preflight.headers.get("access-control-allow-headers") ?? "";
    expect(allowedHeaders).toContain("X-Sync-Device");
    expect(allowedHeaders).toContain("X-Sync-Edge-Hash");
    expect(allowedHeaders).toContain("X-AutoGTM-Device");
    expect(allowedHeaders).toContain("X-AutoGTM-Edge-Hash");

    const neutralPush = await harness.request(`/v2/workspaces/${projectId}/push`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${authToken}`,
        "content-type": "application/json",
        "x-sync-device": "homou_dev_a",
        "x-sync-edge-hash": edgeHash,
      },
      body: JSON.stringify({
        ops: [
          {
            opId: "op_neutral_1",
            kind: "patch",
            entityTable: "segments",
            entityId: "seg_1",
            hlc: "2026-12-27T01:00:00.000Z-0001-homou_dev_a",
            fields: { name: "AI Infra", status: "active" },
          },
        ],
      }),
    });
    expect(neutralPush.status).toBe(200);
    expect(await neutralPush.json()).toEqual({ ok: true, headSeq: 1, accepted: 1, duplicates: 0 });

    const autogtmPush = await harness.request(`/v2/workspaces/${projectId}/push`, {
      method: "POST",
      headers: authHeaders(secret, projectId, "autogtm_dev_b"),
      body: JSON.stringify({
        ops: [
          {
            opId: "op_autogtm_2",
            kind: "patch",
            entityTable: "segments",
            entityId: "seg_1",
            hlc: "2026-12-27T01:00:01.000Z-0001-autogtm_dev_b",
            fields: { demandScore: 92 },
          },
        ],
      }),
    });
    expect(autogtmPush.status).toBe(200);

    const pullRes = (await (
      await harness.request(`/v2/workspaces/${projectId}/pull?since=0`, {
        headers: {
          authorization: `Bearer ${authToken}`,
          "x-sync-device": "homou_dev_a",
        },
      })
    ).json()) as PullResponse;
    expect(pullRes.ops).toHaveLength(2);
    expect(pullRes.ops[0]?.deviceId).toBe("homou_dev_a");
    expect(pullRes.ops[1]?.deviceId).toBe("autogtm_dev_b");
    expect(pullRes.ops.map((op) => op.fields)).toEqual([{ name: "AI Infra", status: "active" }, { demandScore: 92 }]);

    const edgeRes = await harness.request(`/v2/workspaces/${projectId}/edge/events`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${edgeToken}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        eventId: "ev_neutral_hdr_1",
        kind: "booking",
        payload: { source: "homou_booking" },
      }),
    });
    expect(edgeRes.status).toBe(200);

    const registerNeutral = await harness.request(`/v2/workspaces/${projectId}/edge/register`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${authToken}`,
        "x-sync-edge-hash": edgeHash,
      },
    });
    expect(registerNeutral.status).toBe(200);
    expect(await registerNeutral.json()).toEqual({ ok: true, edgeRegistered: true });
  });
});
