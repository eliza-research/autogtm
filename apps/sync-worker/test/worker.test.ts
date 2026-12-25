// spec/engine/index.md, "Projects are kept outside the codebase"
// spec/engine/index.md, "Story: Coordinate parallel agents"
import { spawn, type ChildProcess } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { fileURLToPath, pathToFileURL } from "node:url";
import { afterAll, afterEach, beforeAll, describe, expect, test } from "vitest";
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
  type StorageAdapter,
  type WorkerCiphertextEnvelope,
} from "../src/index.ts";

const engineMainPath = resolve(fileURLToPath(new URL("../../../packages/engine/src/main.vibe", import.meta.url)));
const vibelangRegisterUrl = pathToFileURL(createRequire(import.meta.url).resolve("vibelang/register")).href;

const WORKER_ORIGIN = "http://127.0.0.1:8787";
const tempDirs: string[] = [];

type EngineIpcResponse =
  | { ready: true }
  | { id: number; ok: true; result: Record<string, unknown> }
  | { id: number; ok: false; error: string };

interface PendingEngineCall {
  resolve: (value: Record<string, unknown>) => void;
  reject: (reason: Error) => void;
}

const ENGINE_IPC_RUNNER = [
  'import { pathToFileURL } from "node:url";',
  'const { executeCli } = await import(pathToFileURL(process.argv[1]).href);',
  'process.on("message", async (msg) => {',
  '  if (!msg || typeof msg !== "object" || !Array.isArray(msg.args)) return;',
  '  try {',
  '    const result = await executeCli(msg.args);',
  '    process.send?.({ id: msg.id, ok: true, result });',
  '  } catch (err) {',
  '    const error = err instanceof Error ? err.message : String(err);',
  '    process.send?.({ id: msg.id, ok: false, error });',
  '  }',
  '});',
  'process.send?.({ ready: true });',
].join("\n");

class EngineCliWorker {
  private child: ChildProcess | null = null;
  private nextId = 1;
  private stderrChunks: string[] = [];
  private readonly pending = new Map<number, PendingEngineCall>();

  async start(): Promise<void> {
    if (this.child) return;
    const child = spawn(
      process.execPath,
      ["--import", vibelangRegisterUrl, "--input-type=module", "-e", ENGINE_IPC_RUNNER, engineMainPath],
      { stdio: ["ignore", "pipe", "pipe", "ipc"] },
    );
    this.child = child;
    this.stderrChunks = [];
    child.stderr?.setEncoding("utf8");
    child.stderr?.on("data", (chunk: string) => {
      this.stderrChunks.push(chunk);
    });

    await new Promise<void>((resolveReady, rejectReady) => {
      let settled = false;
      const failPending = (reason: Error) => {
        if (!settled) {
          settled = true;
          rejectReady(reason);
        }
        for (const call of this.pending.values()) call.reject(reason);
        this.pending.clear();
      };

      child.on("message", (raw: unknown) => {
        if (!raw || typeof raw !== "object") return;
        const msg = raw as EngineIpcResponse;
        if ("ready" in msg && msg.ready) {
          if (!settled) {
            settled = true;
            resolveReady();
          }
          return;
        }
        if ("id" in msg) {
          const call = this.pending.get(msg.id);
          if (!call) return;
          this.pending.delete(msg.id);
          if (msg.ok) call.resolve(msg.result);
          else call.reject(new Error(msg.error));
        }
      });

      child.on("error", (err) => {
        failPending(err instanceof Error ? err : new Error(String(err)));
      });

      child.on("exit", (code, signal) => {
        this.child = null;
        if (!settled || this.pending.size > 0) {
          const stderr = this.stderrChunks.join("").trim();
          const detail = stderr ? `: ${stderr}` : "";
          failPending(new Error(`Engine CLI worker exited (${String(code ?? signal)})${detail}`));
        }
      });
    });
  }

  async run(args: readonly string[]): Promise<Record<string, unknown>> {
    const child = this.child;
    if (!child || !child.connected) {
      throw new Error("Engine CLI worker is not running");
    }
    const id = this.nextId++;
    return new Promise<Record<string, unknown>>((resolveCall, rejectCall) => {
      this.pending.set(id, { resolve: resolveCall, reject: rejectCall });
      child.send({ id, args: [...args] }, (err) => {
        if (err) {
          this.pending.delete(id);
          rejectCall(err);
        }
      });
    });
  }

  async stop(): Promise<void> {
    const child = this.child;
    this.child = null;
    if (!child) return;
    if (child.connected) child.disconnect();
    child.kill("SIGTERM");
    await new Promise<void>((resolveStop) => {
      if (child.exitCode !== null || child.signalCode !== null) {
        resolveStop();
        return;
      }
      child.once("exit", () => resolveStop());
    });
  }
}

const engineWorker = new EngineCliWorker();

beforeAll(async () => {
  await engineWorker.start();
}, 300_000);

afterAll(async () => {
  await engineWorker.stop();
});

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
  return engineWorker.run(args);
}

function makeR2(): R2BucketLike {
  const objects = new Map<string, { value: string; etag: string }>();
  return {
    get: (key) => {
      const found = objects.get(key);
      return Promise.resolve(found ? { etag: found.etag, text: () => Promise.resolve(found.value) } : null);
    },
    put: (key, value, { onlyIf }) => {
      const found = objects.get(key);
      const applies = onlyIf instanceof Headers ? !(onlyIf.get("If-None-Match") === "*" && found) : found?.etag === onlyIf.etagMatches;
      if (!applies) return Promise.resolve(null);
      const etag = createHash("md5").update(value).digest("hex");
      objects.set(key, { value, etag });
      return Promise.resolve({ etag });
    },
  };
}

function makeD1(): D1DatabaseLike {
  const db = new DatabaseSync(":memory:");
  db.exec("CREATE TABLE sync_snapshots (project_id TEXT PRIMARY KEY, record_json TEXT NOT NULL)");
  return {
    prepare(query) {
      const statement = db.prepare(query);
      let bound: SQLInputValue[] = [];
      return {
        bind(...values) {
          bound = values as SQLInputValue[];
          return this;
        },
        first: <T,>() => Promise.resolve((statement.get(...bound) ?? null) as T | null),
        run: () => Promise.resolve({ meta: { changes: Number(statement.run(...bound).changes) } }),
      };
    },
  };
}

function makeEnvelope(projectId: string, version: number, cipherBytes = 24): WorkerCiphertextEnvelope {
  const core = {
    ciphertext: randomBytes(cipherBytes).toString("base64url"),
    format: ENVELOPE_FORMAT,
    iv: randomBytes(12).toString("base64url"),
    projectId,
    schemaVersion: "autogtm-shared-state/v2" as const,
    sealedAt: 1,
    tag: randomBytes(16).toString("base64url"),
    version,
  };
  return { ...core, envelopeSha256: createHash("sha256").update(JSON.stringify(core)).digest("hex") };
}

function clientFor(storage: StorageAdapter) {
  const worker = createSyncWorker(storage);
  const url = (projectId: string) => `${WORKER_ORIGIN}/v1/projects/${projectId}/snapshot`;
  return {
    push: async (token: string, envelope: WorkerCiphertextEnvelope, expected?: number) =>
      (await worker.fetch(new Request(url(envelope.projectId), {
        method: "PUT",
        headers: { Authorization: `Bearer ${token}`, ...(expected === undefined ? {} : { "X-Expected-Version": String(expected) }) },
        body: JSON.stringify(envelope),
      }))).status,
    pull: async (token: string, projectId: string) => {
      const response = await worker.fetch(new Request(url(projectId), { headers: { Authorization: `Bearer ${token}` } }));
      return { status: response.status, sha: ((await response.json()) as { envelope?: WorkerCiphertextEnvelope }).envelope?.envelopeSha256 };
    },
  };
}

describe("Cloudflare Zero-Knowledge E2E Sync Worker", () => {
  test("stores one of two simultaneous pushes and refuses the other", async () => {
    const [mine, theirs] = ["A".repeat(43), "B".repeat(43)];
    for (const make of [createMemoryStorageAdapter, () => createR2StorageAdapter(makeR2()), () => createD1StorageAdapter(makeD1())]) {
      const { push, pull } = clientFor(make());
      const first = [makeEnvelope("shared", 1), makeEnvelope("shared", 1)];
      const bound = await Promise.all([push(mine, first[0], 0), push(theirs, first[1], 0)]);
      expect(bound.toSorted()).toEqual([201, 401]);
      const owner = bound[0] === 201 ? mine : theirs;
      expect(await pull(owner, "shared")).toEqual({ status: 200, sha: first[bound.indexOf(201)].envelopeSha256 });

      const second = [makeEnvelope("shared", 2), makeEnvelope("shared", 2)];
      const guarded = await Promise.all(second.map((envelope) => push(owner, envelope, 1)));
      expect(guarded.toSorted()).toEqual([200, 409]);
      expect((await pull(owner, "shared")).sha).toBe(second[guarded.indexOf(200)].envelopeSha256);

      const loose = [makeEnvelope("shared", 3), makeEnvelope("shared", 3)];
      const open = await Promise.all(loose.map((envelope) => push(owner, envelope)));
      expect(open.toSorted()).toEqual([200, 409]);
      expect((await pull(owner, "shared")).sha).toBe(loose[open.indexOf(200)].envelopeSha256);
      expect(await push(owner, makeEnvelope("shared", 4), 3)).toBe(200);
    }
    const stuck = clientFor({ get: () => Promise.resolve(null), put: () => Promise.resolve(false) });
    expect(await stuck.push(mine, makeEnvelope("shared", 1))).toBe(409);
  });

  test("accepts every project ID the engine accepts and refuses records too large for D1", async () => {
    const token = "A".repeat(43);
    const memory = clientFor(createMemoryStorageAdapter());
    const d1 = clientFor(createD1StorageAdapter(makeD1()));
    expect(await memory.push(token, makeEnvelope("p".repeat(100), 1))).toBe(201);
    expect(await memory.push(token, makeEnvelope("p".repeat(101), 1))).toBe(400);
    const large = makeEnvelope("shared", 1, 1_500_000);
    expect(JSON.stringify(large).length).toBeLessThan(MAX_BODY_BYTES);
    expect(await memory.push(token, large)).toBe(201);
    expect(await d1.push(token, large)).toBe(413);
    expect((await d1.pull(token, "shared")).status).toBe(404);
    expect(await d1.push(token, makeEnvelope("shared", 1, 1_490_000))).toBe(201);
  }, 60_000);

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
  }, 120_000);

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
    const r2 = makeR2();
    const d1 = makeD1();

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
  }, 120_000);
});
