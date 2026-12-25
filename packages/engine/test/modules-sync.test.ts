// spec/engine/index.md, "Story: Configure composable project modules"
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import {
  CORE_MODULES,
  createEngine,
  createInMemoryDatabase,
  decryptPayloadE2E,
  DEFAULT_SYNC_URL,
  deriveSyncKeys,
  encryptPayloadE2E,
  ensureSchemaMigrations,
  hashSuppressionTarget,
  MODULE_PRESETS,
  normalizeSyncUrl,
  OPTIONAL_MODULES,
  SCHEMA_INDEXES_DDL,
} from "../src/index.ts";
import type { ContactRow, PipelineDefinition, SyncOp } from "../src/index.ts";

describe("Story: Configure composable project modules", () => {
  it("keeps core modules active, toggles optional modules, rejects unknown modules, and applies presets", async () => {
    const db = createInMemoryDatabase();
    const engine = createEngine(db);
    try {
      await engine.setup({ op: "init", name: "Modular GTM", slug: "modular-gtm" });
      expect(CORE_MODULES).toEqual(["markets", "crm", "outreach_inbox"]);
      expect(OPTIONAL_MODULES.length).toBe(7);

      const disableCore = await engine.setup({ op: "modules.disable", module: "crm" });
      expect(disableCore.ok).toBe(false);

      const enableUnknown = await engine.setup({ op: "modules.enable", module: "nonexistent" });
      expect(enableUnknown.ok).toBe(false);

      const enableSignals = await engine.setup({ op: "modules.enable", module: "signals" });
      expect(enableSignals.ok).toBe(true);
      expect(enableSignals.data?.["active"]).toBe(true);

      const disableSignals = await engine.setup({ op: "modules.disable", module: "signals" });
      expect(disableSignals.ok).toBe(true);
      expect(disableSignals.data?.["active"]).toBe(false);

      const applyPreset = await engine.setup({ op: "preset.apply", preset: "job_search" });
      expect(applyPreset.ok).toBe(true);
      expect(Object.keys(MODULE_PRESETS)).toContain("job_search");
      const snap = engine.getDashboardSnapshot();
      expect(snap?.modules.enabled.events).toBe(true);
      expect(snap?.modules.enabled.content).toBe(false);
      expect(snap?.modules.labels.org).toBe("Employer");
    } finally {
      engine.close();
    }
  });

  it("defaults sync URL to https://autogtm.xyz, honors custom URL override, and roundtrips HKDF + AES-256-GCM E2E", async () => {
    expect(DEFAULT_SYNC_URL).toBe("https://autogtm.xyz");
    expect(normalizeSyncUrl("")).toBe("https://autogtm.xyz");
    expect(normalizeSyncUrl("https://sync.example.com/")).toBe("https://sync.example.com");

    const keys = deriveSyncKeys("proj_alpha_1", "agtm_sec_supersecret");
    expect(keys.authToken).toHaveLength(64);
    expect(keys.e2eKey).toHaveLength(32);

    const encrypted = encryptPayloadE2E(JSON.stringify({ email: "ceo@acme.ai" }), keys.e2eKey);
    expect(encrypted.startsWith("e2e1:")).toBe(true);
    expect(encrypted).not.toContain("ceo@acme.ai");
    expect(decryptPayloadE2E(encrypted, keys.e2eKey)).toBe(JSON.stringify({ email: "ceo@acme.ai" }));

    const pushedOps: SyncOp[] = [];
    let lastAuthHeader = "";
    let lastUrl = "";

    const fakeFetch: typeof fetch = (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      lastUrl = url;
      const headers = new Headers(init?.headers);
      lastAuthHeader = headers.get("authorization") ?? "";

      if (url.endsWith("/push")) {
        const rawBody = typeof init?.body === "string" ? init.body : "{}";
        const body = JSON.parse(rawBody) as { ops: SyncOp[] };
        pushedOps.push(...body.ops);
        return Promise.resolve(
          new Response(JSON.stringify({ ok: true, headSeq: pushedOps.length, accepted: body.ops.length, duplicates: 0 }), {
            status: 200,
            headers: { "content-type": "application/json" },
          }),
        );
      }
      if (url.includes("/pull")) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              ok: true,
              projectId: "proj_alpha_1",
              headSeq: pushedOps.length,
              ops: pushedOps,
              suppressions: [{ digest: "deadbeef1234", kind: "email", reason: "stop" }],
              leases: [{ targetKey: "contact:c1", ownerId: "teammate", fencingToken: 3, expiresAt: Date.now() + 60_000 }],
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          ),
        );
      }
      return Promise.resolve(new Response(JSON.stringify({ ok: false, error: "not_found" }), { status: 404 }));
    };

    const db = createInMemoryDatabase();
    const engine = createEngine(db, { fetchImpl: fakeFetch });
    try {
      await engine.setup({ op: "init", id: "proj_alpha_1", name: "Alpha Sync", slug: "alpha-sync" });
      const shareRes = await engine.sync({ op: "share", e2e: true });
      expect(shareRes.ok).toBe(true);
      const secretKey = String(shareRes.data?.["secret_key"]);
      expect(secretKey.startsWith("agtm_sec_")).toBe(true);
      expect(shareRes.data?.["sync_url"]).toBe("https://autogtm.xyz");

      const cfgRes = await engine.sync({ op: "config", url: "https://sync.custom.dev/" });
      expect(cfgRes.ok).toBe(true);
      expect(cfgRes.data?.["sync_url"]).toBe("https://sync.custom.dev");

      await engine.crm({ op: "org.upsert", name: "Encrypted Org", domain: "enc.example" });
      const pushRes = await engine.sync({ op: "push", secret_key: secretKey });
      expect(pushRes.ok).toBe(true);
      expect(lastUrl).toBe("https://sync.custom.dev/v2/workspaces/proj_alpha_1/push");
      const expectedAuth = `Bearer ${deriveSyncKeys("proj_alpha_1", secretKey).authToken}`;
      expect(lastAuthHeader).toBe(expectedAuth);
      expect(pushedOps.length).toBeGreaterThan(0);
      expect(pushedOps[0]?.encrypted).toBe(true);
      expect(typeof pushedOps[0]?.payload).toBe("string");

      const pullRes = await engine.sync({ op: "pull", secret_key: secretKey, since: 0 });
      expect(pullRes.ok).toBe(true);
      expect(pullRes.data?.["suppressionsApplied"]).toBe(1);
      expect(pullRes.data?.["leasesUpdated"]).toBe(1);
      const pulledOps = pullRes.data?.["ops"] as Array<{ encrypted: boolean; payload: Record<string, unknown> }>;
      expect(pulledOps[0]?.encrypted).toBe(false);
      expect(pulledOps[0]?.payload["name"]).toBe("Encrypted Org");

      const badJoin = await engine.sync({ op: "join", project_id: "proj_x", secret_key: "" });
      expect(badJoin.ok).toBe(false);
    } finally {
      engine.close();
    }
  });

  it("applies sync-worker targetHash suppressions on pull, counts only inserted rows, and blocks outreach", async () => {
    const stopEmail = "stop-pulled@prospect.example";
    const stopHash = hashSuppressionTarget(stopEmail, "email");
    const fakeWorkerFetch: typeof fetch = () =>
      Promise.resolve(
        new Response(
          JSON.stringify({
            ok: true,
            projectId: "proj_sup_1",
            headSeq: 2,
            ops: [],
            suppressions: [
              {
                targetHash: stopHash,
                reason: "stop",
                hlc: "000000000000001-000001-dev1",
                deviceId: "dev1",
                seq: 2,
                createdAt: Date.now(),
              },
              {
                reason: "malformed_missing_hash",
              },
            ],
            leases: [],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        ),
      );

    const db = createInMemoryDatabase();
    const engine = createEngine(db, { fetchImpl: fakeWorkerFetch });
    try {
      await engine.setup({ op: "init", id: "proj_sup_1", name: "Sup Sync", slug: "sup-sync" });
      const contact = (
        await engine.crm({ op: "contact.upsert", name: "Pulled Stop", email: stopEmail })
      ).data?.["contact"] as ContactRow;
      const secretKey = String((await engine.sync({ op: "share" })).data?.["secret_key"]);

      const pull1 = await engine.sync({ op: "pull", secret_key: secretKey, since: 0 });
      expect(pull1.ok).toBe(true);
      expect(pull1.data?.["suppressionsApplied"]).toBe(1);

      const snap = engine.getDashboardSnapshot("proj_sup_1");
      expect(snap?.suppressions.some((s) => s.digest === stopHash)).toBe(true);

      const pull2 = await engine.sync({ op: "pull", secret_key: secretKey, since: 0 });
      expect(pull2.ok).toBe(true);
      expect(pull2.data?.["suppressionsApplied"]).toBe(0);

      const stageBlocked = await engine.outreach({
        op: "draft.stage",
        contact_id: contact.id,
        body: "Must be blocked by pulled STOP suppression",
      });
      expect(stageBlocked.ok).toBe(false);
    } finally {
      engine.close();
    }
  });

  it("manages multi-track pipelines inside one project and auto-migrates legacy v2 SQLite tables idempotently", async () => {
    const db = createInMemoryDatabase();
    const engine = createEngine(db);
    try {
      await engine.setup({ op: "init", name: "MultiTrack", slug: "multitrack" });
      const addTrack = await engine.setup({
        op: "pipeline.upsert",
        slug: "capital",
        name: "Equipment Finance & Capital",
        goal: "Close sovereign infra financing",
        stages: ["target", "intro", "pitched", "committed", "passed"],
      });
      expect(addTrack.ok).toBe(true);
      expect(addTrack.data?.["created"]).toBe(true);

      const pauseTrack = await engine.setup({ op: "pipeline.set_status", slug: "capital", status: "paused" });
      expect(pauseTrack.ok).toBe(true);
      expect((pauseTrack.data?.["pipeline"] as PipelineDefinition).status).toBe("paused");

      const activeList = await engine.setup({ op: "pipeline.list", status: "active" });
      const pausedList = await engine.setup({ op: "pipeline.list", status: "paused" });
      expect((activeList.data?.["pipelines"] as PipelineDefinition[]).some((p) => p.slug === "capital")).toBe(false);
      expect((pausedList.data?.["pipelines"] as PipelineDefinition[]).some((p) => p.slug === "capital")).toBe(true);

      const snap = engine.getDashboardSnapshot("multitrack");
      expect(snap?.modules.enabled.multi_pipeline).toBe(true);
      expect(snap?.tracks.some((t) => t.slug === "capital" && t.status === "paused")).toBe(true);
    } finally {
      engine.close();
    }

    const legacyDb = new DatabaseSync(":memory:");
    try {
      legacyDb.exec(`
        CREATE TABLE workspaces (id TEXT PRIMARY KEY, slug TEXT NOT NULL UNIQUE, name TEXT NOT NULL, domain TEXT, brief_json TEXT NOT NULL DEFAULT '{}', modules_json TEXT NOT NULL DEFAULT '{}', safety_json TEXT NOT NULL DEFAULT '{}', sync_mode TEXT NOT NULL DEFAULT 'local', sync_url TEXT NOT NULL DEFAULT 'https://autogtm.xyz', created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, deleted_at INTEGER) STRICT;
        CREATE TABLE segments (id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, slug TEXT NOT NULL, name TEXT NOT NULL, verdict TEXT NOT NULL DEFAULT 'test_first', icp_json TEXT NOT NULL DEFAULT '{}', experiment_json TEXT NOT NULL DEFAULT '{}', repeat_queries_json TEXT NOT NULL DEFAULT '[]', demand_score INTEGER, aeo_score INTEGER, owner_id TEXT, updated_at INTEGER NOT NULL, deleted_at INTEGER) STRICT;
        CREATE TABLE pipeline_entries (id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, pipeline_slug TEXT NOT NULL DEFAULT 'default', segment_id TEXT, org_id TEXT, contact_id TEXT, title TEXT NOT NULL, stage TEXT NOT NULL, stage_type TEXT NOT NULL DEFAULT 'open', priority TEXT NOT NULL DEFAULT 'P2', score INTEGER NOT NULL DEFAULT 0, value_cents INTEGER NOT NULL DEFAULT 0, currency TEXT NOT NULL DEFAULT 'USD', owner_id TEXT, eligibility_verdict TEXT, deadline_at INTEGER, next_step TEXT, next_action_on TEXT, qualification_json TEXT NOT NULL DEFAULT '{}', notes_md TEXT, custom_json TEXT NOT NULL DEFAULT '{}', closed_at INTEGER, close_reason TEXT, updated_at INTEGER NOT NULL, deleted_at INTEGER) STRICT;
        CREATE TABLE signals (id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, org_id TEXT, contact_id TEXT, segment_id TEXT, kind TEXT NOT NULL, lane TEXT NOT NULL DEFAULT 'trigger', tier TEXT NOT NULL DEFAULT 'warm', score INTEGER NOT NULL DEFAULT 50, source_adapter TEXT NOT NULL, external_id TEXT, source_url TEXT, repeat_query TEXT, summary TEXT NOT NULL, evidence_json TEXT NOT NULL DEFAULT '{}', status TEXT NOT NULL DEFAULT 'new', observed_at INTEGER NOT NULL, expires_at INTEGER, updated_at INTEGER NOT NULL, deleted_at INTEGER) STRICT;
        CREATE TABLE outreach_drafts (id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, segment_id TEXT, org_id TEXT, contact_id TEXT, signal_id TEXT, sequence_key TEXT, touch_number INTEGER NOT NULL DEFAULT 1, cadence_mode TEXT NOT NULL DEFAULT 'single_touch', channel TEXT NOT NULL, copy_variant TEXT, subject TEXT, body TEXT NOT NULL, claim_citations_json TEXT NOT NULL DEFAULT '[]', lint_status TEXT NOT NULL DEFAULT 'pending', lint_findings_json TEXT NOT NULL DEFAULT '[]', copy_sha256 TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending_approval', approval_token_sig TEXT, approved_by TEXT, approved_at INTEGER, scheduled_for INTEGER, expires_at INTEGER, lease_fencing_token INTEGER, created_by TEXT NOT NULL, updated_at INTEGER NOT NULL, deleted_at INTEGER) STRICT;
        CREATE TABLE content_items (id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, segment_id TEXT, account_handle TEXT NOT NULL, platform TEXT NOT NULL, format TEXT NOT NULL, topic_pillar TEXT, title TEXT, body_md TEXT NOT NULL, first_reply_md TEXT, media_artifact_sha256 TEXT, claim_citations_json TEXT NOT NULL DEFAULT '[]', lint_status TEXT NOT NULL DEFAULT 'pending', lint_findings_json TEXT NOT NULL DEFAULT '[]', status TEXT NOT NULL DEFAULT 'draft', approval_token_sig TEXT, approved_by TEXT, approved_at INTEGER, scheduled_for INTEGER, published_at INTEGER, external_post_url TEXT, metrics_json TEXT NOT NULL DEFAULT '{}', created_by TEXT NOT NULL, updated_at INTEGER NOT NULL, deleted_at INTEGER) STRICT;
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
});
