// spec/engine/index.md, "Story: Configure composable project modules"
import { execFile } from "node:child_process";
import { chmodSync, mkdtempSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";
import {
  CORE_MODULES,
  createEngine,
  createInMemoryDatabase,
  decryptText,
  DEFAULT_SYNC_URL,
  deriveSyncKeys,
  encryptText,
  ensureSchemaMigrations,
  handleMcpRequest,
  hashSuppressionTarget,
  loadEncryptedSecret,
  MODULE_PRESETS,
  normalizeSyncUrl,
  openDatabase,
  OPTIONAL_MODULES,
  runSyncWatch,
  saveEncryptedSecret,
  SCHEMA_INDEXES_DDL,
} from "../src/index.ts";
import type { AutoGtmEngine, PipelineDefinition, SyncOp, SyncWebSocketFactory } from "../src/index.ts";

describe("Story: Configure composable project modules", () => {
  it("keeps core modules active, toggles optional modules, rejects unknown modules, and applies presets", async () => {
    const db = createInMemoryDatabase();
    const engine = createEngine(db);
    try {
      await engine.execute("gtm_setup", { op: "init", name: "Modular GTM", slug: "modular-gtm" });
      expect(CORE_MODULES).toEqual(["markets", "crm", "outreach_inbox"]);
      expect(OPTIONAL_MODULES.length).toBe(7);

      const disableCore = await engine.execute("gtm_setup", { op: "modules.disable", module: "crm" });
      expect(disableCore.ok).toBe(false);

      const enableUnknown = await engine.execute("gtm_setup", { op: "modules.enable", module: "nonexistent" });
      expect(enableUnknown.ok).toBe(false);

      const enableSignals = await engine.execute("gtm_setup", { op: "modules.enable", module: "signals" });
      expect(enableSignals.ok).toBe(true);
      expect(enableSignals.data?.["active"]).toBe(true);

      const disableSignals = await engine.execute("gtm_setup", { op: "modules.disable", module: "signals" });
      expect(disableSignals.ok).toBe(true);
      expect(disableSignals.data?.["active"]).toBe(false);

      const applyPreset = await engine.execute("gtm_setup", { op: "preset.apply", preset: "job_search" });
      expect(applyPreset.ok).toBe(true);
      expect(Object.keys(MODULE_PRESETS)).toContain("job_search");
      const statusRes = await engine.execute("gtm_setup", { op: "status" });
      const modules = statusRes.data?.["modules"] as { enabled: Record<string, boolean>; labels: { org: string } };
      expect(modules.enabled["events"]).toBe(true);
      expect(modules.enabled["content"]).toBe(false);
      expect(modules.labels.org).toBe("Employer");
    } finally {
      engine.close();
    }
  });

  it("closes all 4 Option C sync gaps: HLC pull materializer, WS watch, remote default leases, and encrypted secret persistence", async () => {
    expect(DEFAULT_SYNC_URL).toBe("https://autogtm.xyz");
    expect(normalizeSyncUrl("")).toBe("https://autogtm.xyz");
    expect(normalizeSyncUrl("https://sync.example.com/")).toBe("https://sync.example.com");

    const keys = deriveSyncKeys("proj_alpha_1", "agtm_sec_supersecret");
    expect(keys.authToken).toHaveLength(64);
    expect(keys.e2eKey).toHaveLength(32);

    const encrypted = encryptText("e2e1", JSON.stringify({ name: "Encrypted Segment" }), keys.e2eKey);
    expect(encrypted.startsWith("e2e1:")).toBe(true);
    expect(decryptText("e2e1", encrypted, keys.e2eKey)).toBe(JSON.stringify({ name: "Encrypted Segment" }));

    const dir = mkdtempSync(join(tmpdir(), "autogtm-sync-gaps-"));
    const secretsPath = join(dir, "secrets.enc");
    const dbPath = join(dir, "gtm.sqlite");
    const pushedOps: SyncOp[] = [];
    const remoteLeaseCalls: Array<{ url: string; body: Record<string, unknown> }> = [];
    let pullCalls = 0;

    const fakeFetch: typeof fetch = (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.endsWith("/push")) {
        const body = JSON.parse(typeof init?.body === "string" ? init.body : "{}") as { ops: SyncOp[] };
        pushedOps.push(...body.ops);
        return Promise.resolve(
          new Response(JSON.stringify({ ok: true, headSeq: pushedOps.length, accepted: body.ops.length, duplicates: 0 }), {
            status: 200,
            headers: { "content-type": "application/json" },
          }),
        );
      }
      if (url.includes("/pull")) {
        pullCalls += 1;
        return Promise.resolve(
          new Response(
            JSON.stringify({
              ok: true,
              projectId: "proj_alpha_1",
              headSeq: 10,
              ops: [
                {
                  op_id: "op_seg_new",
                  op_kind: "patch",
                  table_name: "segments",
                  row_id: "seg_remote_1",
                  hlc: "000000000000200-000001-peerB",
                  payload: encryptText("e2e1", 
                    JSON.stringify({ slug: "remote-icp", name: "Remote ICP v2", status: "active", verdict: "validated" }),
                    deriveSyncKeys("proj_alpha_1", loadEncryptedSecret("sync:proj_alpha_1", secretsPath) ?? "").e2eKey,
                  ),
                  encrypted: true,
                },
                {
                  op_id: "op_seg_stale",
                  op_kind: "patch",
                  table_name: "segments",
                  row_id: "seg_remote_1",
                  hlc: "000000000000100-000001-peerA",
                  payload: encryptText("e2e1", 
                    JSON.stringify({ name: "Stale Name Must Not Overwrite" }),
                    deriveSyncKeys("proj_alpha_1", loadEncryptedSecret("sync:proj_alpha_1", secretsPath) ?? "").e2eKey,
                  ),
                  encrypted: true,
                },
              ],
              suppressions: [{ targetHash: hashSuppressionTarget("edge-stop@example.com", "email"), kind: "email", reason: "unsubscribe", seq: 2 }],
              leases: [{ targetKey: "contact:c1", ownerId: "teammate", fencingToken: 3, expiresAt: Date.now() + 60_000 }],
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          ),
        );
      }
      if (url.includes("/leases/")) {
        const body = JSON.parse(typeof init?.body === "string" ? init.body : "{}") as Record<string, unknown>;
        remoteLeaseCalls.push({ url, body });
        return Promise.resolve(
          new Response(
            JSON.stringify({
              ok: true,
              lease: {
                targetKey: body["targetKey"],
                ownerId: body["ownerId"],
                fencingToken: 7,
                expiresAt: Date.now() + 120_000,
              },
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          ),
        );
      }
      return Promise.resolve(new Response(JSON.stringify({ ok: false, error: "not_found" }), { status: 404 }));
    };

    const wsSuppressHash = hashSuppressionTarget("ws-instant-stop@example.com", "email");
    const fakeWsFactory: SyncWebSocketFactory = () => {
      const listeners = new Map<string, Array<(ev: { data: unknown }) => void>>();
      const emit = (type: string, data?: unknown) => {
        for (const fn of listeners.get(type) ?? []) {
          fn({ data });
        }
      };
      return {
        addEventListener(type: string, listener: (ev: { data: unknown }) => void) {
          const list = listeners.get(type) ?? [];
          list.push(listener);
          listeners.set(type, list);
          if (type === "message") {
            void Promise.resolve().then(() => {
              emit("message", JSON.stringify({ type: "head", projectId: "proj_alpha_1", headSeq: 11 }));
              emit("message", JSON.stringify({ type: "suppress", projectId: "proj_alpha_1", headSeq: 12, targetHashes: [wsSuppressHash], reason: "unsubscribe" }));
              emit("message", JSON.stringify({ type: "lease", projectId: "proj_alpha_1", targetKey: "duty:dispatch", lease: { ownerId: "peer-cloud", fencingToken: 9, expiresAt: Date.now() + 120_000 } }));
              emit("close");
            });
          }
        },
        close() {
          emit("close");
        },
      };
    };

    try {
      const db1 = new DatabaseSync(dbPath);
      db1.close();
      const engine1 = createEngine(openDatabase(dbPath), { fetchImpl: fakeFetch, secretsPath });
      let secretKey = "";
      try {
        await engine1.execute("gtm_setup", { op: "init", id: "proj_alpha_1", name: "Alpha Sync", slug: "alpha-sync" });
        for (const op of ["share", "push", "pull", "watch"]) {
          expect((await engine1.execute("gtm_sync", { op })).error).toContain("signing in to one hosted Homou");
        }
        await engine1.execute("gtm_setup", { op: "modules.enable", module: "sync" });
        expect((await engine1.execute("gtm_sync", { op: "push" })).error).toContain("not shared yet");
        const shareRes = await engine1.execute("gtm_sync", { op: "share", e2e: true });
        expect(shareRes.ok).toBe(true);
        expect(shareRes.data?.["secret_persisted"]).toBe(true);
        secretKey = String(shareRes.data?.["secret_key"]);
        expect(secretKey.startsWith("agtm_sec_")).toBe(true);
        expect(shareRes.data?.["join_command"]).toBe(`gtm sync join proj_alpha_1 ${secretKey} --e2e true`);
        await engine1.execute("gtm_sync", { op: "config", url: "https://sync.custom.dev/" });
        expect(pushedOps).toEqual([]);
      } finally {
        engine1.close();
      }

      const engine2 = createEngine(openDatabase(dbPath), {
        fetchImpl: fakeFetch,
        secretsPath,
        webSocketFactory: fakeWsFactory,
      });
      try {
        const statusAfterRestart = await engine2.execute("gtm_sync", { op: "status", workspace_id: "proj_alpha_1" });
        expect(statusAfterRestart.ok).toBe(true);
        expect(statusAfterRestart.data?.["credentials_ready"]).toBe(true);

        const pullRes = await engine2.execute("gtm_sync", { op: "pull", workspace_id: "proj_alpha_1", since: 0 });
        expect(pullRes.ok).toBe(true);
        expect(pullRes.data?.["opsApplied"]).toBe(1);
        expect(pullRes.data?.["opsSkippedStale"]).toBe(1);
        expect(pullRes.data?.["suppressionsApplied"]).toBe(1);
        expect(pullRes.data?.["leasesUpdated"]).toBe(1);

        const segs = (await engine2.execute("gtm_markets", { op: "segment.list", workspace_id: "proj_alpha_1" })).data?.["segments"] as Array<{
          id: string;
          name: string;
        }>;
        expect(segs.find((s) => s.id === "seg_remote_1")?.name).toBe("Remote ICP v2");

        const dutyLease = await engine2.execute("gtm_sync", {
          op: "lease.acquire",
          workspace_id: "proj_alpha_1",
          target_key: "duty:dispatch",
          owner_id: "agent-1",
        });
        expect(dutyLease.ok).toBe(true);
        expect(dutyLease.data?.["remote"]).toBe(true);
        expect(remoteLeaseCalls.some((c) => c.url.endsWith("/leases/acquire") && c.body["targetKey"] === "duty:dispatch")).toBe(true);

        const watchRes = await engine2.execute("gtm_sync", { op: "watch", workspace_id: "proj_alpha_1", max_frames: 3 });
        expect(watchRes.ok).toBe(true);
        expect(watchRes.data?.["framesReceived"]).toBe(3);
        expect(watchRes.data?.["pullsTriggered"]).toBe(1);
        expect(watchRes.data?.["suppressionsApplied"]).toBe(1);
        expect(pullCalls).toBeGreaterThanOrEqual(2);

        const wsSupRow = engine2.db.prepare("SELECT digest FROM suppressions WHERE digest = ?").get(wsSuppressHash) as
          | { digest: string }
          | undefined;
        expect(wsSupRow?.digest).toBe(wsSuppressHash);
      } finally {
        engine2.close();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("manages multi-track pipelines inside one project and auto-migrates legacy schema columns idempotently", async () => {
    const db = createInMemoryDatabase();
    const engine = createEngine(db);
    try {
      await engine.execute("gtm_setup", { op: "init", name: "MultiTrack", slug: "multitrack" });
      const addTrack = await engine.execute("gtm_setup", {
        op: "pipeline.upsert",
        slug: "capital",
        name: "Equipment Finance & Capital",
        goal: "Close sovereign infra financing",
        stages: ["target", "intro", "pitched", "committed", "passed"],
      });
      expect(addTrack.ok).toBe(true);
      expect(addTrack.data?.["created"]).toBe(true);

      const pauseTrack = await engine.execute("gtm_setup", { op: "pipeline.set_status", slug: "capital", status: "paused" });
      expect(pauseTrack.ok).toBe(true);
      expect((pauseTrack.data?.["pipeline"] as PipelineDefinition).status).toBe("paused");

      const activeList = await engine.execute("gtm_setup", { op: "pipeline.list", status: "active" });
      const pausedList = await engine.execute("gtm_setup", { op: "pipeline.list", status: "paused" });
      expect((activeList.data?.["pipelines"] as PipelineDefinition[]).some((p) => p.slug === "capital")).toBe(false);
      expect((pausedList.data?.["pipelines"] as PipelineDefinition[]).some((p) => p.slug === "capital")).toBe(true);
    } finally {
      engine.close();
    }

    const legacyDb = new DatabaseSync(":memory:");
    try {
      legacyDb.exec(`
        CREATE TABLE workspaces (id TEXT PRIMARY KEY, slug TEXT NOT NULL UNIQUE, name TEXT NOT NULL, domain TEXT, brief_json TEXT NOT NULL DEFAULT '{}', modules_json TEXT NOT NULL DEFAULT '{}', safety_json TEXT NOT NULL DEFAULT '{}', sync_mode TEXT NOT NULL DEFAULT 'local', sync_url TEXT NOT NULL DEFAULT 'https://autogtm.xyz', created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, deleted_at INTEGER) STRICT;
        CREATE TABLE segments (id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, slug TEXT NOT NULL, name TEXT NOT NULL, verdict TEXT NOT NULL DEFAULT 'test_first', icp_json TEXT NOT NULL DEFAULT '{}', experiment_json TEXT NOT NULL DEFAULT '{}', repeat_queries_json TEXT NOT NULL DEFAULT '[]', demand_score INTEGER, aeo_score INTEGER, owner_id TEXT, updated_at INTEGER NOT NULL, deleted_at INTEGER) STRICT;
        CREATE TABLE signals (id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, segment_id TEXT, kind TEXT NOT NULL, lane TEXT NOT NULL DEFAULT 'trigger', tier TEXT NOT NULL DEFAULT 'warm', score INTEGER NOT NULL DEFAULT 50, source_adapter TEXT NOT NULL, external_id TEXT, source_url TEXT, repeat_query TEXT, summary TEXT NOT NULL, evidence_json TEXT NOT NULL DEFAULT '{}', status TEXT NOT NULL DEFAULT 'new', observed_at INTEGER NOT NULL, expires_at INTEGER, updated_at INTEGER NOT NULL, deleted_at INTEGER) STRICT;
        CREATE TABLE outreach_drafts (id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, segment_id TEXT, signal_id TEXT, sequence_key TEXT, touch_number INTEGER NOT NULL DEFAULT 1, cadence_mode TEXT NOT NULL DEFAULT 'single_touch', channel TEXT NOT NULL, copy_variant TEXT, subject TEXT, body TEXT NOT NULL, claim_citations_json TEXT NOT NULL DEFAULT '[]', lint_status TEXT NOT NULL DEFAULT 'pending', lint_findings_json TEXT NOT NULL DEFAULT '[]', copy_sha256 TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending_approval', approval_token_sig TEXT, approved_by TEXT, approved_at INTEGER, scheduled_for INTEGER, expires_at INTEGER, lease_fencing_token INTEGER, created_by TEXT NOT NULL, updated_at INTEGER NOT NULL, deleted_at INTEGER) STRICT;
        CREATE TABLE content_items (id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, segment_id TEXT, account_handle TEXT NOT NULL, platform TEXT NOT NULL, format TEXT NOT NULL, topic_pillar TEXT, title TEXT, body_md TEXT NOT NULL, first_reply_md TEXT, media_artifact_sha256 TEXT, claim_citations_json TEXT NOT NULL DEFAULT '[]', lint_status TEXT NOT NULL DEFAULT 'pending', lint_findings_json TEXT NOT NULL DEFAULT '[]', status TEXT NOT NULL DEFAULT 'draft', approval_token_sig TEXT, approved_by TEXT, approved_at INTEGER, scheduled_for INTEGER, published_at INTEGER, external_post_url TEXT, metrics_json TEXT NOT NULL DEFAULT '{}', created_by TEXT NOT NULL, updated_at INTEGER NOT NULL, deleted_at INTEGER) STRICT;
        CREATE TABLE entity_links (id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, local_kind TEXT NOT NULL, local_key TEXT NOT NULL, homou_table TEXT NOT NULL, homou_id TEXT NOT NULL, metadata_json TEXT NOT NULL DEFAULT '{}', updated_at INTEGER NOT NULL) STRICT;
        INSERT INTO workspaces (id, slug, name, created_at, updated_at) VALUES ('ws1', 'legacy', 'Legacy V2', 1, 1);
        INSERT INTO segments (id, workspace_id, slug, name, verdict, updated_at) VALUES ('s1', 'ws1', 'dropped-seg', 'Dropped Seg', 'dropped', 1);
      `);
      ensureSchemaMigrations(legacyDb);
      ensureSchemaMigrations(legacyDb);
      legacyDb.exec(SCHEMA_INDEXES_DDL);
      const migratedSeg = legacyDb.prepare("SELECT pipeline_slug, status, ignored_reason FROM segments WHERE id = 's1'").get() as {
        pipeline_slug: string;
        status: string;
        ignored_reason: string | null;
      };
      expect(migratedSeg.pipeline_slug).toBe("default");
      expect(migratedSeg.status).toBe("ignored");
      expect(migratedSeg.ignored_reason).toBeNull();
    } finally {
      legacyDb.close();
    }
  });

  it("still takes the records an older version writes into a new database", () => {
    const db = createInMemoryDatabase();
    try {
      db.exec("INSERT INTO workspaces (id, slug, name, created_at, updated_at) VALUES ('ws1', 'old', 'Old copy', 1, 1)");
      const insert = db.prepare("INSERT INTO _sync (id, workspace_id, record_kind, record_key, updated_at) VALUES (?, 'ws1', ?, 'key', 1)");
      for (const kind of ["cursor", "outbox_op", "field_clock", "lease_cache", "local_sender", "artifact_ref", "secret_ref"]) insert.run(kind, kind);
      expect(() => insert.run("typo", "typo")).toThrow("CHECK");
    } finally {
      db.close();
    }
  });

  it("keeps the database readable by its owner only, a new one and one from before", () => {
    const dir = mkdtempSync(join(tmpdir(), "autogtm-owner-only-"));
    const readModes = () => Object.fromEntries(readdirSync(join(dir, "new")).map((file) => [file, (statSync(join(dir, "new", file)).mode & 0o777).toString(8)]));
    const dbPath = join(dir, "new", "gtm.sqlite");
    const allPrivate = { "gtm.sqlite": "600", "gtm.sqlite-shm": "600", "gtm.sqlite-wal": "600" };
    try {
      const first = openDatabase(dbPath);
      first.exec("INSERT INTO workspaces (id, slug, name, created_at, updated_at) VALUES ('ws1', 'one', 'One', 1, 1)");
      expect(readModes()).toEqual(allPrivate);
      for (const file of Object.keys(allPrivate)) chmodSync(join(dir, "new", file), 0o644);
      const second = openDatabase(dbPath);
      expect(readModes()).toEqual(allPrivate);
      expect(second.prepare("SELECT name FROM workspaces").all()).toMatchObject([{ name: "One" }]);
      second.close();
      first.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("never overwrites secrets it cannot open", () => {
    const dir = mkdtempSync(join(tmpdir(), "autogtm-secrets-"));
    const secretsPath = join(dir, "secrets.enc");
    try {
      saveEncryptedSecret("one", "first", secretsPath);
      saveEncryptedSecret("two", "second", secretsPath);
      expect(statSync(secretsPath).mode & 0o777).toBe(0o600);
      expect(readdirSync(dir).toSorted()).toEqual([".machine.key", "secrets.enc", "secrets.enc.lock"]);

      const keyPath = join(dir, ".machine.key");
      renameSync(keyPath, `${keyPath}.bak`);
      expect(() => { saveEncryptedSecret("three", "third", secretsPath); }).toThrow("key");
      writeFileSync(keyPath, "ab".repeat(32));
      expect(() => { saveEncryptedSecret("three", "third", secretsPath); }).toThrow("Nothing was changed");
      renameSync(`${keyPath}.bak`, keyPath);
      expect([loadEncryptedSecret("one", secretsPath), loadEncryptedSecret("two", secretsPath)]).toEqual(["first", "second"]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("loses no key when several programs save one at the same moment", async () => {
    const dir = mkdtempSync(join(tmpdir(), "autogtm-secrets-race-"));
    const secretsPath = join(dir, "secrets.enc");
    const module = join(import.meta.dirname, "../src/sync/secrets.ts");
    const startAt = Date.now() + 1500;
    const program = (i: number) => `
      import { ensureSyncSecret, saveEncryptedSecret } from ${JSON.stringify(module)};
      while (Date.now() < ${startAt});
      saveEncryptedSecret("key-${i}", "value-${i}", ${JSON.stringify(secretsPath)});
      console.log(ensureSyncSecret({ id: "shared", sync_url: "" }, ${JSON.stringify(secretsPath)}));`;
    try {
      const printed = await Promise.all(
        [1, 2, 3, 4].map(async (i) => (await promisify(execFile)(process.execPath, ["--input-type=module", "-e", program(i)])).stdout.trim()),
      );
      expect([1, 2, 3, 4].map((i) => loadEncryptedSecret(`key-${i}`, secretsPath))).toEqual(["value-1", "value-2", "value-3", "value-4"]);
      expect(new Set([...printed, loadEncryptedSecret("sync:shared", secretsPath)]).size).toBe(1);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("keeps team sharing off in every preset and switches it off where an older version switched it on unasked", async () => {
    const dir = mkdtempSync(join(tmpdir(), "autogtm-sharing-off-"));
    const dbPath = join(dir, "gtm.sqlite");
    const projects = Object.keys(MODULE_PRESETS);
    const sharing = async (engine: AutoGtmEngine, workspace_id: string) => {
      const status = (await engine.execute("gtm_sync", { op: "status", workspace_id })).data;
      return [status?.["sync_enabled"], status?.["sync_mode"]];
    };
    try {
      const before = createEngine(openDatabase(dbPath));
      for (const preset of projects) {
        await before.execute("gtm_setup", { op: "init", id: preset, name: preset, slug: preset, preset });
        expect(await sharing(before, preset)).toEqual([false, "local"]);
      }
      before.db.exec(`
        UPDATE workspaces SET modules_json = json_set(modules_json, '$.enabled.sync', json('true')), sync_mode = 'cloud_e2e';
        INSERT INTO _sync (id, workspace_id, record_kind, record_key, server_seq, updated_at) SELECT 'c', id, 'cursor', 'head', 4, 1 FROM workspaces WHERE slug = 'product';
        PRAGMA user_version = 0;
      `);
      before.close();

      const after = createEngine(openDatabase(dbPath));
      expect(await sharing(after, "product")).toEqual([true, "cloud_e2e"]);
      expect(await sharing(after, "fundraise")).toEqual([false, "local"]);
      await after.execute("gtm_setup", { op: "modules.enable", workspace_id: "fundraise", module: "sync" });
      await after.execute("gtm_setup", { op: "preset.apply", workspace_id: "fundraise", preset: "fundraise" });
      after.close();
      const again = createEngine(openDatabase(dbPath));
      expect(await sharing(again, "fundraise")).toEqual([true, "local"]);
      again.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("watches with the token in a header, waits longer between tries, and stops when a pull fails", async () => {
    const upgrades: Array<{ url: string | undefined; authorization: string | undefined }> = [];
    const server = createServer();
    server.on("upgrade", (request, socket) => {
      upgrades.push({ url: request.url, authorization: request.headers.authorization });
      socket.destroy();
    });
    await new Promise<void>((resolve) => {
      server.listen(0, "127.0.0.1", resolve);
    });
    const { port } = server.address() as AddressInfo;
    const waits: number[] = [];
    const watch = {
      syncUrl: `http://127.0.0.1:${port}`,
      projectId: "p1",
      authToken: "secret-token",
      deviceId: "d1",
      maxAttempts: 4,
      waitForRetry: (delayMs: number) => Promise.resolve(void waits.push(delayMs)),
      checkServer: () => Promise.resolve(),
      onHead: () => Promise.reject(new Error("pull failed")),
      onSuppress: () => Promise.resolve(),
      onLease: () => {},
    };
    try {
      expect(await runSyncWatch(watch)).toMatchObject({ attempts: 4, framesReceived: 0 });
      expect(waits).toEqual([500, 1000, 2000]);
      expect(upgrades).toEqual(Array.from({ length: 4 }, () => ({ url: "/v2/workspaces/p1/ws", authorization: "Bearer secret-token" })));
    } finally {
      server.close();
    }

    const oneHead: SyncWebSocketFactory = () => ({
      addEventListener(type: string, listener: (event: { data: unknown }) => void) {
        if (type === "message") void Promise.resolve().then(() => { listener({ data: '{"type":"head"}' }); });
      },
      close() {},
    });
    await expect(runSyncWatch({ ...watch, webSocketFactory: oneHead })).rejects.toThrow("pull failed");
  });

  const channelThat = (...script: ("opens and drops" | "stays closed")[]): SyncWebSocketFactory => () => {
    const step = script.shift() ?? "stays closed";
    const listeners = new Map<string, (event: { data: unknown }) => void>();
    void Promise.resolve().then(() => {
      if (step === "opens and drops") listeners.get("open")?.({ data: null });
      listeners.get("close")?.({ data: null });
    });
    return { addEventListener: (type: string, listener: (event: { data: unknown }) => void) => void listeners.set(type, listener), close: () => {} };
  };

  it("keeps watching through dropped connections, catches up each time, and stops when the server refuses the key", async () => {
    let pulls = 0;
    let checks = 0;
    const watch = {
      syncUrl: "https://sync.example",
      projectId: "p1",
      authToken: "secret-token",
      deviceId: "d1",
      waitForRetry: () => Promise.resolve(),
      onHead: () => Promise.resolve(void (pulls += 1)),
      onSuppress: () => Promise.resolve(),
      onLease: () => {},
      checkServer: () => {
        checks += 1;
        return checks < 8 ? Promise.resolve() : Promise.reject(new Error("unauthorized"));
      },
    };
    const drops = channelThat("opens and drops", "opens and drops", "stays closed", "opens and drops");
    await expect(runSyncWatch({ ...watch, webSocketFactory: drops })).rejects.toThrow("unauthorized");
    expect([pulls, checks]).toEqual([3, 8]);

    checks = 0;
    expect(await runSyncWatch({ ...watch, webSocketFactory: channelThat() })).toMatchObject({ opened: false, attempts: 5 });
  });

  it("says that a live channel never opened, and leaves an agent's connection free", async () => {
    const dir = mkdtempSync(join(tmpdir(), "autogtm-watch-"));
    const engine = createEngine(createInMemoryDatabase(), {
      secretsPath: join(dir, "secrets.enc"),
      fetchImpl: () => Promise.reject(new Error("offline")),
      webSocketFactory: channelThat("stays closed", "opens and drops", "stays closed"),
    });
    try {
      await engine.execute("gtm_setup", { op: "init", name: "P", slug: "p" });
      await engine.execute("gtm_setup", { op: "modules.enable", module: "sync" });
      await engine.execute("gtm_sync", { op: "share" });
      const watch = { op: "watch", max_attempts: 1 };
      expect(await engine.execute("gtm_sync", watch)).toMatchObject({ ok: false, error: expect.stringContaining("never opened") as string });
      expect((await engine.execute("gtm_sync", watch)).error).toContain("a pull failed");

      const viaMcp = await handleMcpRequest(engine, { id: 1, method: "tools/call", params: { name: "gtm_sync", arguments: watch } });
      expect(viaMcp?.result).toMatchObject({ isError: true, structuredContent: { error: expect.stringContaining("gtm_sync pull") as string } });
      const status = await handleMcpRequest(engine, { id: 2, method: "tools/call", params: { name: "gtm_sync", arguments: { op: "status" } } });
      expect(status?.result).toMatchObject({ isError: false });
    } finally {
      engine.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
