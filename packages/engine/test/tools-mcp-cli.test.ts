// spec/engine/index.md, "Story: Configure composable project modules"
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import {
  createEngine,
  createHomouBridge,
  createInMemoryDatabase,
  deterministicUuidV5,
  executeTool,
  formatCliHelp,
  formatNounHelp,
  handleMcpRequest,
  migrateToHomou,
  runCli,
  SIDECAR_TABLES,
  TOOL_DEFINITIONS,
} from "../src/index.ts";

describe("Story: Configure composable project modules", () => {
  it("creates exact 9 focused GTM sidecar tables + _sync + fts_gtm and exposes 10 lean MCP tools + dual homou/autogtm connect", async () => {
    const db = createInMemoryDatabase();
    const engine = createEngine(db);
    try {
      const tables = db
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE 'fts_gtm_%'")
        .all() as Array<{ name: string }>;
      const names = tables.map((t) => t.name);
      expect(SIDECAR_TABLES).toHaveLength(10);
      for (const expected of SIDECAR_TABLES) {
        expect(names).toContain(expected);
      }
      expect(names).toContain("fts_gtm");
      expect(names).not.toContain("orgs");
      expect(names).not.toContain("contacts");
      expect(names).not.toContain("pipeline_entries");
      expect(names).not.toContain("messages");

      const initResp = await handleMcpRequest(engine, { id: 1, method: "initialize" });
      expect(initResp?.result?.["protocolVersion"]).toBe("2024-11-05");

      const listResp = await handleMcpRequest(engine, { id: 2, method: "tools/list" });
      const mcpTools = listResp?.result?.["tools"] as Array<{ name: string }>;
      expect(mcpTools).toHaveLength(TOOL_DEFINITIONS.length);
      expect(mcpTools).toHaveLength(10);
      expect(mcpTools.map((t) => t.name)).toContain("gtm_setup");
      expect(mcpTools.map((t) => t.name)).toContain("homou_call");

      const connectRes = await engine.setup({ op: "connect", client: "all" });
      expect(connectRes.ok).toBe(true);
      const targets = connectRes.data?.["targets"] as Array<{ client: string; mcpServers?: Record<string, unknown> }>;
      const claudeCfg = targets.find((t) => t.client === "claude");
      expect(claudeCfg?.mcpServers).toHaveProperty("homou");
      expect(claudeCfg?.mcpServers).toHaveProperty("autogtm");

      const unknownResp = await handleMcpRequest(engine, {
        id: 4,
        method: "tools/call",
        params: { name: "gtm_unknown", arguments: {} },
      });
      expect(unknownResp?.error?.code).toBe(-32602);
    } finally {
      engine.close();
    }
  });

  it("supports HomouBridge local (X-CRM: 1) and remote Bearer auth plus live CRM/signals/content/CLI flows", async () => {
    const seenHeaders: Array<{ url: string; xCrm: string | null; auth: string | null }> = [];
    const fakeFetch: typeof fetch = (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      const headers = new Headers(init?.headers);
      seenHeaders.push({ url, xCrm: headers.get("x-crm"), auth: headers.get("authorization") });
      return Promise.resolve(
        new Response(JSON.stringify({ id: "homou_rec_1", ok: true, items: [] }), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
      );
    };

    const localBridge = createHomouBridge({ baseUrl: "http://127.0.0.1:4747", fetchImpl: fakeFetch });
    const localPing = await localBridge.ping();
    expect(localPing.ok).toBe(true);
    expect(seenHeaders[0]?.xCrm).toBe("1");
    expect(seenHeaders[0]?.auth).toBeNull();

    const remoteBridge = createHomouBridge({
      baseUrl: "https://crm.team.example",
      token: "hm_live_testtoken",
      fetchImpl: fakeFetch,
    });
    const remoteCompanies = await remoteBridge.listCompanies({ limit: 10 });
    expect(remoteCompanies.ok).toBe(true);
    expect(seenHeaders[1]?.auth).toBe("Bearer hm_live_testtoken");
    expect(seenHeaders[1]?.xCrm).toBeNull();

    await localBridge.importContactsCsv("email,name\na@example.com,Alice\n");
    await localBridge.acquireLock({ contactId: "c_99", ownerId: "alice", ttlSeconds: 120 });
    await localBridge.getLock("c_99");
    expect(seenHeaders.some((h) => h.url.endsWith("/api/contacts/import-csv"))).toBe(true);
    expect(seenHeaders.some((h) => h.url.endsWith("/api/locks?targetKey=contact%3Ac_99"))).toBe(true);

    const db = createInMemoryDatabase();
    const engine = createEngine(db, { fetchImpl: fakeFetch });
    try {
      await engine.setup({
        op: "init",
        name: "Alpha Compute",
        slug: "alpha-compute",
        preset: "product",
        homou_url: "http://127.0.0.1:4747",
      });

      const todayRes = await executeTool(engine, "gtm_setup", { op: "today", workspace_id: "alpha-compute" });
      expect(todayRes.ok).toBe(true);
      expect((todayRes.data?.["homou"] as { connected: boolean }).connected).toBe(true);

      const importRes = await engine.crm({
        op: "import.json",
        workspace_id: "alpha-compute",
        items: [
          {
            org_name: "Kestrel Compute",
            domain: "kestrel.compute",
            contact_name: "Nora Lin",
            email: "nora@kestrel.compute",
            pipeline_slug: "sales",
            stage: "qualified",
          },
        ],
      });
      expect(importRes.ok).toBe(true);
      expect(importRes.data?.["orgsCreated"]).toBe(1);

      const searchRes = await engine.crm({ op: "search", workspace_id: "alpha-compute", query: "Kestrel" });
      expect(searchRes.ok).toBe(true);
      expect((searchRes.data?.["hits"] as unknown[]).length).toBeGreaterThanOrEqual(1);

      const sigRes = await engine.signals({
        op: "record",
        workspace_id: "alpha-compute",
        summary: "Kestrel announced 256-GPU training cluster expansion",
        source_adapter: "hn_watch",
        external_id: "hn-9901",
      });
      expect(sigRes.ok).toBe(true);
      const signalId = (sigRes.data?.["signal"] as { id: string }).id;
      const stageFromSig = await engine.signals({ op: "stage_draft", workspace_id: "alpha-compute", signal_id: signalId });
      expect(stageFromSig.ok).toBe(true);

      const contentRes = await engine.content({
        op: "upsert",
        workspace_id: "alpha-compute",
        platform: "x",
        body_md: "Short launch note",
        first_reply_md: "Link + proof in first reply",
      });
      expect(contentRes.ok).toBe(true);

      const homouLockRes = await engine.homou("homou_call", {
        method: "POST",
        path: "/api/locks/acquire",
        workspace_id: "alpha-compute",
        body: { contactId: "hc_1", ownerId: "operator" },
      });
      expect(homouLockRes.ok).toBe(true);
    } finally {
      engine.close();
    }
  });

  it("migrates v2.sqlite read-only to gtm.sqlite + Homou with zero data loss and inferred_only email safety", async () => {
    const dir = mkdtempSync(join(tmpdir(), "autogtm-migrate-homou-"));
    const srcPath = join(dir, "v2.sqlite");
    const dstPath = join(dir, "gtm.sqlite");
    const pushedCompanies: Record<string, unknown>[] = [];
    const pushedContacts: Record<string, unknown>[] = [];
    const pushedOpps: Record<string, unknown>[] = [];
    const pushedBlocklist: unknown[] = [];

    const fakeFetch: typeof fetch = (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      const body = typeof init?.body === "string" ? (JSON.parse(init.body) as Record<string, unknown>) : {};
      if (url.endsWith("/api/companies") && init?.method === "POST") {
        pushedCompanies.push(body);
        return Promise.resolve(new Response(JSON.stringify({ id: body["id"] ?? "c_new" }), { status: 200, headers: { "content-type": "application/json" } }));
      }
      if (url.endsWith("/api/contacts") && init?.method === "POST") {
        pushedContacts.push(body);
        return Promise.resolve(new Response(JSON.stringify({ id: body["id"] ?? "p_new" }), { status: 200, headers: { "content-type": "application/json" } }));
      }
      if (url.endsWith("/api/opportunities") && init?.method === "POST") {
        pushedOpps.push(body);
        return Promise.resolve(new Response(JSON.stringify({ id: body["id"] ?? "o_new" }), { status: 200, headers: { "content-type": "application/json" } }));
      }
      if (url.endsWith("/api/blocklist") && init?.method === "POST") {
        pushedBlocklist.push(body);
        return Promise.resolve(new Response(JSON.stringify({ ok: true }), { status: 200, headers: { "content-type": "application/json" } }));
      }
      return Promise.resolve(new Response(JSON.stringify({ ok: true, id: "ok_1" }), { status: 200, headers: { "content-type": "application/json" } }));
    };

    try {
      const src = new DatabaseSync(srcPath);
      src.exec(`
        CREATE TABLE workspaces (id TEXT PRIMARY KEY, slug TEXT NOT NULL UNIQUE, name TEXT NOT NULL, domain TEXT, brief_json TEXT NOT NULL DEFAULT '{}', modules_json TEXT NOT NULL DEFAULT '{}', safety_json TEXT NOT NULL DEFAULT '{}', sync_mode TEXT NOT NULL DEFAULT 'local', sync_url TEXT NOT NULL DEFAULT 'https://autogtm.xyz', created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, deleted_at INTEGER) STRICT;
        CREATE TABLE segments (id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, pipeline_slug TEXT NOT NULL DEFAULT 'default', slug TEXT NOT NULL, name TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'active', ignored_reason TEXT, verdict TEXT NOT NULL DEFAULT 'test_first', icp_json TEXT NOT NULL DEFAULT '{}', experiment_json TEXT NOT NULL DEFAULT '{}', repeat_queries_json TEXT NOT NULL DEFAULT '[]', demand_score INTEGER, aeo_score INTEGER, owner_id TEXT, updated_at INTEGER NOT NULL, deleted_at INTEGER) STRICT;
        CREATE TABLE claims (id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, code TEXT NOT NULL, polarity TEXT NOT NULL, category TEXT NOT NULL DEFAULT 'product', status TEXT NOT NULL DEFAULT 'verified', text TEXT NOT NULL, pattern_regex TEXT, source_url TEXT, evidence_grade TEXT, requires_review TEXT NOT NULL DEFAULT 'none', expires_at INTEGER, updated_at INTEGER NOT NULL, deleted_at INTEGER) STRICT;
        CREATE TABLE orgs (id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, canonical_domain TEXT, name TEXT NOT NULL, aliases_json TEXT NOT NULL DEFAULT '[]', kind TEXT NOT NULL DEFAULT 'company', website TEXT, location TEXT, size_band TEXT, external_ids_json TEXT NOT NULL DEFAULT '{}', sources_json TEXT NOT NULL DEFAULT '[]', dossier_md TEXT, custom_json TEXT NOT NULL DEFAULT '{}', updated_at INTEGER NOT NULL, deleted_at INTEGER) STRICT;
        CREATE TABLE contacts (id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, org_id TEXT, name TEXT NOT NULL, title TEXT, role TEXT NOT NULL DEFAULT 'buyer', line_level TEXT, email TEXT, email_status TEXT NOT NULL DEFAULT 'unknown', inferred_email TEXT, catch_all INTEGER NOT NULL DEFAULT 0, phones_json TEXT NOT NULL DEFAULT '[]', linkedin_url TEXT, x_handle TEXT, profiles_json TEXT NOT NULL DEFAULT '{}', timezone TEXT, readiness TEXT NOT NULL DEFAULT 'unverified', holds_json TEXT NOT NULL DEFAULT '[]', restriction TEXT NOT NULL DEFAULT 'none', custom_json TEXT NOT NULL DEFAULT '{}', updated_at INTEGER NOT NULL, deleted_at INTEGER) STRICT;
        CREATE TABLE pipeline_entries (id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, pipeline_slug TEXT NOT NULL DEFAULT 'default', segment_id TEXT, org_id TEXT, contact_id TEXT, title TEXT NOT NULL, stage TEXT NOT NULL, stage_type TEXT NOT NULL DEFAULT 'open', priority TEXT NOT NULL DEFAULT 'P2', score INTEGER DEFAULT 0, value_cents INTEGER NOT NULL DEFAULT 0, currency TEXT NOT NULL DEFAULT 'USD', owner_id TEXT, eligibility_verdict TEXT, deadline_at INTEGER, next_step TEXT, next_action_on TEXT, qualification_json TEXT NOT NULL DEFAULT '{}', notes_md TEXT, custom_json TEXT NOT NULL DEFAULT '{}', updated_at INTEGER NOT NULL, deleted_at INTEGER) STRICT;
        CREATE TABLE signals (id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, pipeline_slug TEXT NOT NULL DEFAULT 'default', org_id TEXT, contact_id TEXT, segment_id TEXT, kind TEXT NOT NULL, lane TEXT NOT NULL DEFAULT 'trigger', tier TEXT NOT NULL DEFAULT 'warm', score INTEGER NOT NULL DEFAULT 50, source_adapter TEXT NOT NULL, external_id TEXT, source_url TEXT, repeat_query TEXT, summary TEXT NOT NULL, evidence_json TEXT NOT NULL DEFAULT '{}', status TEXT NOT NULL DEFAULT 'new', observed_at INTEGER NOT NULL, expires_at INTEGER, updated_at INTEGER NOT NULL, deleted_at INTEGER) STRICT;
        CREATE TABLE outreach_drafts (id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, pipeline_slug TEXT NOT NULL DEFAULT 'default', segment_id TEXT, org_id TEXT, contact_id TEXT, signal_id TEXT, sequence_key TEXT, touch_number INTEGER NOT NULL DEFAULT 1, cadence_mode TEXT NOT NULL DEFAULT 'single_touch', channel TEXT NOT NULL, copy_variant TEXT, subject TEXT, body TEXT NOT NULL, claim_citations_json TEXT NOT NULL DEFAULT '[]', lint_status TEXT NOT NULL DEFAULT 'pending', lint_findings_json TEXT NOT NULL DEFAULT '[]', copy_sha256 TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending_approval', approval_token_sig TEXT, approved_by TEXT, approved_at INTEGER, scheduled_for INTEGER, expires_at INTEGER, lease_fencing_token INTEGER, created_by TEXT NOT NULL, updated_at INTEGER NOT NULL, deleted_at INTEGER) STRICT;
        CREATE TABLE content_items (id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, pipeline_slug TEXT NOT NULL DEFAULT 'default', segment_id TEXT, account_handle TEXT NOT NULL, platform TEXT NOT NULL, format TEXT NOT NULL, topic_pillar TEXT, title TEXT, body_md TEXT NOT NULL, first_reply_md TEXT, media_artifact_sha256 TEXT, claim_citations_json TEXT NOT NULL DEFAULT '[]', lint_status TEXT NOT NULL DEFAULT 'pending', lint_findings_json TEXT NOT NULL DEFAULT '[]', status TEXT NOT NULL DEFAULT 'draft', approval_token_sig TEXT, approved_by TEXT, approved_at INTEGER, scheduled_for INTEGER, published_at INTEGER, external_post_url TEXT, metrics_json TEXT NOT NULL DEFAULT '{}', created_by TEXT NOT NULL, updated_at INTEGER NOT NULL, deleted_at INTEGER) STRICT;
        CREATE TABLE suppressions (digest TEXT PRIMARY KEY, scope TEXT NOT NULL DEFAULT 'global', kind TEXT NOT NULL, reason TEXT NOT NULL, value_hint TEXT, source_workspace_id TEXT, created_by TEXT NOT NULL, created_at INTEGER NOT NULL) STRICT;

        INSERT INTO workspaces VALUES ('ws_1', 'alpha-compute', 'Alpha Compute', 'alphacompute.io', '{}', '{}', '{}', 'local', 'https://autogtm.xyz', 1, 1, NULL);
        INSERT INTO segments VALUES ('seg_1', 'ws_1', 'gpu-sales', 'ai-infra', 'AI Infra', 'active', NULL, 'validated', '{}', '{}', '[]', 90, 80, NULL, 1, NULL);
        INSERT INTO claims VALUES ('clm_1', 'ws_1', 'D1', 'dont_say', 'product', 'verified', 'guaranteed 10x', NULL, NULL, 'A', 'none', NULL, 1, NULL);
        INSERT INTO orgs VALUES ('org_1', 'ws_1', 'helix.ai', 'Helix AI', '[]', 'company', 'https://helix.ai', 'SF', '50-200', '{}', '[]', '# Helix Dossier', '{}', 1, NULL);
        INSERT INTO contacts VALUES ('cnt_1', 'ws_1', 'org_1', 'Maya Verified', 'CTO', 'buyer', 'atl', 'maya@helix.ai', 'vendor_verified', NULL, 0, '[]', NULL, NULL, '{}', NULL, 'ready', '[]', 'none', '{}', 1, NULL);
        INSERT INTO contacts VALUES ('cnt_2', 'ws_1', 'org_1', 'Inferred Person', 'VP', 'buyer', 'atl', 'guess@helix.ai', 'inferred_only', 'guess@helix.ai', 0, '[]', NULL, NULL, '{}', NULL, 'needs_email', '[]', 'none', '{}', 1, NULL);
        INSERT INTO pipeline_entries VALUES ('ent_1', 'ws_1', 'gpu-sales', 'seg_1', 'org_1', NULL, 'Helix Research', 'researching', 'open', 'P2', 50, 0, 'USD', NULL, NULL, NULL, NULL, NULL, '{}', NULL, '{}', 1, NULL);
        INSERT INTO pipeline_entries VALUES ('ent_2', 'ws_1', 'gpu-sales', 'seg_1', 'org_1', NULL, 'Helix Active Deal', 'dataroom_dd', 'open', 'P0', 95, 5000000, 'USD', NULL, NULL, NULL, NULL, NULL, '{}', NULL, '{}', 1, NULL);
        INSERT INTO pipeline_entries VALUES ('ent_3', 'ws_1', 'events', 'seg_1', 'org_1', NULL, 'GTC CfP', 'research', 'open', 'P1', 80, 0, 'USD', NULL, 'go', 1900000000000, NULL, NULL, '{}', NULL, '{}', 1, NULL);
        INSERT INTO signals VALUES ('sig_1', 'ws_1', 'gpu-sales', 'org_1', 'cnt_1', 'seg_1', 'event_deadline', 'opening', 'hot', 90, 'events', 'ev1', NULL, NULL, 'GTC deadline', '{}', 'new', 1, 1900000000000, 1, NULL);
        INSERT INTO outreach_drafts VALUES ('drf_1', 'ws_1', 'gpu-sales', 'seg_1', 'org_1', 'cnt_1', NULL, NULL, 1, 'single_touch', 'email', 'A', 'Blocked', 'guaranteed 10x', '[]', 'blocked', '[]', 'abc', 'paused_gate', NULL, NULL, NULL, NULL, NULL, NULL, 'op', 1, NULL);
        INSERT INTO content_items VALUES ('cnti_1', 'ws_1', 'gpu-sales', 'seg_1', '@alpha', 'x', 'post', NULL, NULL, 'Post', NULL, NULL, '[]', 'pass', '[]', 'draft', NULL, NULL, NULL, NULL, NULL, NULL, '{}', 'op', 1, NULL);
        INSERT INTO suppressions VALUES ('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', 'global', 'domain', 'competitor_conflict', 'riv***', 'ws_1', 'op', 1);
      `);
      src.close();

      expect(deterministicUuidV5("company:ws_1:org_1")).toBe(deterministicUuidV5("company:ws_1:org_1"));

      const report = await migrateToHomou({
        sourceDbPath: srcPath,
        targetDbPath: dstPath,
        homouUrl: "http://127.0.0.1:4747",
        fetchImpl: fakeFetch,
      });

      expect(report.totals.workspaces).toBe(1);
      expect(report.totals.orgs).toBe(1);
      expect(report.totals.contacts).toBe(2);
      expect(report.totals.inferredEmailsKeptCustomOnly).toBe(1);
      expect(report.totals.promotedDealsDeduplicated).toBe(2);
      expect(report.totals.draftsBlockedKeptInSidecar).toBe(1);
      expect(report.totals.suppressions).toBe(1);
      expect(pushedCompanies).toHaveLength(1);
      expect(pushedContacts).toHaveLength(2);
      expect(pushedContacts.find((c) => c["firstName"] === "Maya")?.["email"]).toBe("maya@helix.ai");
      expect(pushedContacts.find((c) => c["firstName"] === "Inferred")?.["email"]).toBeUndefined();
      expect(pushedOpps).toHaveLength(2);
      expect(pushedOpps.some((o) => o["valueCents"] === 5000000)).toBe(true);
      expect(pushedBlocklist).toHaveLength(1);
      expect(pushedBlocklist[0]).toMatchObject({
        digests: ["aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"],
        reason: "competitor_conflict",
        sticky: true,
      });

      const cliRes = await runCli(["migrate-homou", "--source", srcPath, "--target", dstPath, "--dry-run"], {
        stdout: () => {},
        stderr: () => {},
      });
      expect(cliRes.exitCode).toBe(0);
      expect(cliRes.output).toContain("promotedDealsDeduplicated");
      expect(formatCliHelp()).toContain("10 tools: 9 gtm_* + homou_call");
      expect(formatNounHelp("homou")).toContain("homou mcp");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
