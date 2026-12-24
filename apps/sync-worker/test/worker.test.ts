// spec/engine/index.md, "Projects are kept outside the codebase"
// spec/engine/index.md, "Story: Coordinate parallel agents"
import { execFile } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { afterEach, describe, expect, test } from "vitest";
import workerDefault, {
  ENVELOPE_FORMAT,
  MAX_BODY_BYTES,
  SYNC_WORKER_SERVICE,
  createD1StorageAdapter,
  createKvStorageAdapter,
  createMemoryStorageAdapter,
  createR2StorageAdapter,
  createSyncWorker,
  type D1DatabaseLike,
  type KvNamespaceLike,
  type R2BucketLike,
  type WorkerCiphertextEnvelope,
} from "../src/index.ts";

const execFileAsync = promisify(execFile);
const engineMainPath = resolve(fileURLToPath(new URL("../../../packages/engine/src/main.vibe", import.meta.url)));
const vibelangRegisterUrl = pathToFileURL(createRequire(import.meta.url).resolve("vibelang/register")).href;

const WORKER_ORIGIN = "http://127.0.0.1:8787";
const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "autogtm-sync-worker-"));
  tempDirs.push(dir);
  return dir;
}

async function runEngineCli(args: readonly string[]): Promise<Record<string, unknown>> {
  const { stdout } = await execFileAsync(
    process.execPath,
    ["--import", vibelangRegisterUrl, engineMainPath, ...args],
    { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 },
  );
  return JSON.parse(stdout.trim()) as Record<string, unknown>;
}

describe("Cloudflare Zero-Knowledge E2E Sync Worker", () => {
  test("GET /health reports zeroKnowledge service metadata and handles loopback CORS preflight", async () => {
    const worker = createSyncWorker(createMemoryStorageAdapter());
    const res = await worker.fetch(new Request(`${WORKER_ORIGIN}/health`, { method: "GET" }));
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(await res.json()).toEqual({
      ok: true,
      service: SYNC_WORKER_SERVICE,
      zeroKnowledge: true,
    });

    const preflight = await worker.fetch(
      new Request(`${WORKER_ORIGIN}/v1/projects/alpha-phone/snapshot`, {
        method: "OPTIONS",
        headers: { Origin: "http://127.0.0.1:4173" },
      }),
    );
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get("access-control-allow-origin")).toBe("http://127.0.0.1:4173");
    expect(preflight.headers.get("access-control-allow-methods")).toContain("PUT");

    const noBinding = await workerDefault.fetch(new Request(`${WORKER_ORIGIN}/health`), {});
    expect(noBinding.status).toBe(500);
  });

  test("rejects nubs-personal with 403, plaintext snapshots with 400, oversized bodies with 413, and unknown projects with 404", async () => {
    const worker = createSyncWorker(createMemoryStorageAdapter());
    const validBearer = "Bearer " + "A".repeat(43);

    for (const badId of ["nubs-personal", "NUBS-PERSONAL", "nubs_personal"]) {
      const putPersonal = await worker.fetch(
        new Request(`${WORKER_ORIGIN}/v1/projects/${badId}/snapshot`, {
          method: "PUT",
          headers: { Authorization: validBearer, "Content-Type": "application/json" },
          body: JSON.stringify({ format: ENVELOPE_FORMAT }),
        }),
      );
      expect(putPersonal.status).toBe(403);

      const getPersonal = await worker.fetch(
        new Request(`${WORKER_ORIGIN}/v1/projects/${badId}/snapshot`, {
          method: "GET",
          headers: { Authorization: validBearer },
        }),
      );
      expect(getPersonal.status).toBe(403);
    }

    const missing = await worker.fetch(
      new Request(`${WORKER_ORIGIN}/v1/projects/alpha-phone/snapshot`, {
        method: "GET",
        headers: { Authorization: validBearer },
      }),
    );
    expect(missing.status).toBe(404);

    const noAuth = await worker.fetch(
      new Request(`${WORKER_ORIGIN}/v1/projects/alpha-phone/snapshot`, {
        method: "GET",
      }),
    );
    expect(noAuth.status).toBe(401);

    const plaintextPut = await worker.fetch(
      new Request(`${WORKER_ORIGIN}/v1/projects/alpha-phone/snapshot`, {
        method: "PUT",
        headers: { Authorization: validBearer, "Content-Type": "application/json" },
        body: JSON.stringify({
          schemaVersion: "autogtm-shared-state/v2",
          projects: [{ productId: "alpha-phone" }],
        }),
      }),
    );
    expect(plaintextPut.status).toBe(400);
    const plaintextBody = (await plaintextPut.json()) as { error: string };
    expect(plaintextBody.error).toMatch(/Plaintext snapshots/iu);

    const oversized = await worker.fetch(
      new Request(`${WORKER_ORIGIN}/v1/projects/alpha-phone/snapshot`, {
        method: "PUT",
        headers: { Authorization: validBearer, "Content-Type": "application/json" },
        body: "x".repeat(MAX_BODY_BYTES + 128),
      }),
    );
    expect(oversized.status).toBe(413);
  });

  test("enforces TOFU binding, constant-time authTokenHash checks, 401 wrong key, 409 optimistic locking, and full two-ledger SQLite E2E round-trip", async () => {
    const dir = makeTempDir();
    const dbA = join(dir, "client-a.sqlite");
    const dbB = join(dir, "client-b.sqlite");

    await runEngineCli(["--db", dbA, "projects", JSON.stringify({ op: "seed-v2" })]);

    const initA = (await runEngineCli([
      "--db",
      dbA,
      "cloud-sync",
      JSON.stringify({ op: "init", projectId: "alpha-phone" }),
    ])) as {
      projectId: string;
      secretKey: string;
      authToken: string;
      authTokenHash: string;
    };
    const wrongInit = (await runEngineCli([
      "--db",
      dbA,
      "cloud-sync",
      JSON.stringify({ op: "init", projectId: "alpha-phone" }),
    ])) as {
      secretKey: string;
      authToken: string;
    };

    const sealedV1 = (await runEngineCli([
      "--db",
      dbA,
      "cloud-sync",
      JSON.stringify({ op: "seal", projectId: "alpha-phone", secretKey: initA.secretKey, version: 1 }),
    ])) as {
      authToken: string;
      authTokenHash: string;
      envelope: WorkerCiphertextEnvelope;
    };
    expect(sealedV1.authToken).toBe(initA.authToken);
    expect(sealedV1.authTokenHash).toBe(initA.authTokenHash);

    const memory = createMemoryStorageAdapter();
    const worker = createSyncWorker(memory);

    const putCreate = await worker.fetch(
      new Request(`${WORKER_ORIGIN}/v1/projects/alpha-phone/snapshot`, {
        method: "PUT",
        headers: {
          Authorization: `Bearer ${sealedV1.authToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(sealedV1.envelope),
      }),
    );
    expect(putCreate.status).toBe(201);
    expect(await putCreate.json()).toMatchObject({
      ok: true,
      created: true,
      zeroKnowledge: true,
      projectId: "alpha-phone",
      version: 1,
      envelopeSha256: sealedV1.envelope.envelopeSha256,
    });

    const storedRecord = memory.dump().get("alpha-phone");
    expect(storedRecord).toBeDefined();
    expect(storedRecord?.authTokenHash).toBe(initA.authTokenHash);
    const storedSerialized = JSON.stringify(storedRecord);
    expect(storedSerialized).not.toContain(initA.secretKey);
    expect(storedSerialized).not.toContain(initA.authToken);
    expect(storedSerialized).not.toContain("Alpha Phone");
    expect(storedSerialized).not.toContain("enterprise@alphaphone.example");

    const wrongKeyGet = await worker.fetch(
      new Request(`${WORKER_ORIGIN}/v1/projects/alpha-phone/snapshot`, {
        method: "GET",
        headers: { Authorization: `Bearer ${wrongInit.authToken}` },
      }),
    );
    expect(wrongKeyGet.status).toBe(401);

    const wrongKeyPut = await worker.fetch(
      new Request(`${WORKER_ORIGIN}/v1/projects/alpha-phone/snapshot`, {
        method: "PUT",
        headers: {
          Authorization: `Bearer ${wrongInit.authToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(sealedV1.envelope),
      }),
    );
    expect(wrongKeyPut.status).toBe(401);

    const idempotentPut = await worker.fetch(
      new Request(`${WORKER_ORIGIN}/v1/projects/alpha-phone/snapshot`, {
        method: "PUT",
        headers: {
          Authorization: `Bearer ${sealedV1.authToken}`,
          "Content-Type": "application/json",
          "X-Expected-Version": "1",
        },
        body: JSON.stringify(sealedV1.envelope),
      }),
    );
    expect(idempotentPut.status).toBe(200);

    const sealedV1OtherIv = (await runEngineCli([
      "--db",
      dbA,
      "cloud-sync",
      JSON.stringify({ op: "seal", projectId: "alpha-phone", secretKey: initA.secretKey, version: 1 }),
    ])) as { envelope: WorkerCiphertextEnvelope };
    const sameVersionConflict = await worker.fetch(
      new Request(`${WORKER_ORIGIN}/v1/projects/alpha-phone/snapshot`, {
        method: "PUT",
        headers: {
          Authorization: `Bearer ${sealedV1.authToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(sealedV1OtherIv.envelope),
      }),
    );
    expect(sameVersionConflict.status).toBe(409);

    const sealedV2 = (await runEngineCli([
      "--db",
      dbA,
      "cloud-sync",
      JSON.stringify({ op: "seal", projectId: "alpha-phone", secretKey: initA.secretKey, version: 2 }),
    ])) as { envelope: WorkerCiphertextEnvelope };

    const wrongExpectedVersion = await worker.fetch(
      new Request(`${WORKER_ORIGIN}/v1/projects/alpha-phone/snapshot?expectedVersion=0`, {
        method: "PUT",
        headers: {
          Authorization: `Bearer ${sealedV1.authToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(sealedV2.envelope),
      }),
    );
    expect(wrongExpectedVersion.status).toBe(409);

    const updateV2 = await worker.fetch(
      new Request(`${WORKER_ORIGIN}/v1/projects/alpha-phone/snapshot`, {
        method: "PUT",
        headers: {
          Authorization: `Bearer ${sealedV1.authToken}`,
          "Content-Type": "application/json",
          "If-Match": "\"1\"",
        },
        body: JSON.stringify(sealedV2.envelope),
      }),
    );
    expect(updateV2.status).toBe(200);
    expect(await updateV2.json()).toMatchObject({ ok: true, created: false, version: 2 });

    const staleRollback = await worker.fetch(
      new Request(`${WORKER_ORIGIN}/v1/projects/alpha-phone/snapshot`, {
        method: "PUT",
        headers: {
          Authorization: `Bearer ${sealedV1.authToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(sealedV1.envelope),
      }),
    );
    expect(staleRollback.status).toBe(409);

    const getRes = await worker.fetch(
      new Request(`${WORKER_ORIGIN}/v1/projects/alpha-phone/snapshot`, {
        method: "GET",
        headers: { Authorization: `Bearer ${sealedV1.authToken}` },
      }),
    );
    expect(getRes.status).toBe(200);
    expect(getRes.headers.get("etag")).toBe("\"2\"");
    const pulled = (await getRes.json()) as {
      ok: boolean;
      zeroKnowledge: boolean;
      projectId: string;
      version: number;
      envelope: WorkerCiphertextEnvelope;
    };
    expect(pulled.ok).toBe(true);
    expect(pulled.zeroKnowledge).toBe(true);
    expect(pulled.version).toBe(2);

    const dryRunB = await runEngineCli([
      "--db",
      dbB,
      "cloud-sync",
      JSON.stringify({
        op: "open",
        secretKey: initA.secretKey,
        envelope: pulled.envelope,
        dryRun: true,
      }),
    ]);
    expect(dryRunB).toMatchObject({
      op: "open",
      ok: true,
      dryRun: true,
      imported: false,
      projectId: "alpha-phone",
      version: 2,
      armed: false,
      autoSend: false,
      liveSends: 0,
    });

    const openB = await runEngineCli([
      "--db",
      dbB,
      "cloud-sync",
      JSON.stringify({
        op: "open",
        secretKey: initA.secretKey,
        envelope: pulled.envelope,
      }),
    ]);
    expect(openB).toMatchObject({
      op: "open",
      ok: true,
      dryRun: false,
      imported: true,
      projectId: "alpha-phone",
      version: 2,
      armed: false,
      autoSend: false,
      liveSends: 0,
      nubsPersonalExcluded: true,
      importResult: {
        projectsTotal: 1,
        projectsCreated: 1,
      },
    });

    const projectsB = (await runEngineCli(["--db", dbB, "projects", JSON.stringify({ op: "list" })])) as {
      count: number;
      projects: Array<{ productId: string; signalsCount: number; armed: boolean }>;
    };
    expect(projectsB.count).toBe(1);
    expect(projectsB.projects[0]?.productId).toBe("alpha-phone");
    expect(projectsB.projects[0]?.signalsCount).toBeGreaterThan(0);
    expect(projectsB.projects[0]?.armed).toBe(false);
  }, 60_000);

  test("supports Cloudflare KV, R2, and D1 storage adapters through the default Worker export", async () => {
    const dir = makeTempDir();
    const db = join(dir, "adapter-test.sqlite");
    await runEngineCli(["--db", db, "projects", JSON.stringify({ op: "seed-v2" })]);
    const init = (await runEngineCli([
      "--db",
      db,
      "cloud-sync",
      JSON.stringify({ op: "init", projectId: "slop-cash" }),
    ])) as { secretKey: string; authToken: string };
    const sealed = (await runEngineCli([
      "--db",
      db,
      "cloud-sync",
      JSON.stringify({ op: "seal", projectId: "slop-cash", secretKey: init.secretKey, version: 1 }),
    ])) as { envelope: WorkerCiphertextEnvelope };

    const kvMap = new Map<string, string>();
    const kv: KvNamespaceLike = {
      get: (key) => Promise.resolve(kvMap.get(key) ?? null),
      put: (key, value) => {
        kvMap.set(key, value);
        return Promise.resolve();
      },
    };
    const r2Map = new Map<string, string>();
    const r2: R2BucketLike = {
      get: (key) => {
        const val = r2Map.get(key);
        return Promise.resolve(val === undefined ? null : { text: () => Promise.resolve(val) });
      },
      put: (key, value) => {
        r2Map.set(key, value);
        return Promise.resolve();
      },
    };
    const d1Map = new Map<string, string>();
    const d1: D1DatabaseLike = {
      prepare(query) {
        let bound: unknown[] = [];
        return {
          bind(...values) {
            bound = values;
            return this;
          },
          first<T>() {
            const key = typeof bound[0] === "string" ? bound[0] : "";
            const val = d1Map.get(key);
            return Promise.resolve((val === undefined ? null : { record_json: val }) as T | null);
          },
          run() {
            if (query.startsWith("INSERT")) {
              const key = typeof bound[0] === "string" ? bound[0] : "";
              const val = typeof bound[1] === "string" ? bound[1] : "";
              d1Map.set(key, val);
            }
            return Promise.resolve({ success: true });
          },
        };
      },
    };

    for (const [label, adapter, env] of [
      ["kv", createKvStorageAdapter(kv), { SYNC_KV: kv }],
      ["r2", createR2StorageAdapter(r2), { SYNC_R2: r2 }],
      ["d1", createD1StorageAdapter(d1), { SYNC_D1: d1 }],
    ] as const) {
      expect(adapter).toBeDefined();
      const putRes = await workerDefault.fetch(
        new Request(`${WORKER_ORIGIN}/v1/projects/slop-cash/snapshot`, {
          method: "PUT",
          headers: { Authorization: `Bearer ${init.authToken}`, "Content-Type": "application/json" },
          body: JSON.stringify(sealed.envelope),
        }),
        env,
      );
      expect(putRes.status, `${label} PUT`).toBe(201);
      const getRes = await workerDefault.fetch(
        new Request(`${WORKER_ORIGIN}/v1/projects/slop-cash/snapshot`, {
          method: "GET",
          headers: { Authorization: `Bearer ${init.authToken}` },
        }),
        env,
      );
      expect(getRes.status, `${label} GET`).toBe(200);
      const body = (await getRes.json()) as { envelope: WorkerCiphertextEnvelope };
      expect(body.envelope.envelopeSha256).toBe(sealed.envelope.envelopeSha256);
    }
  }, 60_000);
});
