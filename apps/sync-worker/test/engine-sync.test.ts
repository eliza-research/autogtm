// spec/engine/index.md, "Story: Configure composable project modules"
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createEngine, createInMemoryDatabase, deriveSyncKeys, saveEncryptedSecret, type AutoGtmEngine, type SyncWebSocketFactory } from "@autogtm/engine";
import { createFakeHomou, type FakeHomou } from "../../../packages/engine/test/fake-homou.ts";
import { createHarness, type TestHarness } from "./harness.ts";

type Row = Record<string, unknown>;

describe("AutoGTM engines syncing through the real worker", () => {
  let dir: string;
  let harness: TestHarness;
  let servers: Map<string, TestHarness>;
  let uploads: string[];
  let engines: AutoGtmEngine[];

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "autogtm-engine-sync-"));
    harness = createHarness(Date.now());
    servers = new Map();
    uploads = [];
    engines = [];
  });
  afterEach(() => {
    for (const engine of engines) engine.close();
    rmSync(dir, { recursive: true, force: true });
  });

  const liveChannel: SyncWebSocketFactory = (url, headers) => {
    const listeners = new Map<string, () => void>();
    void harness.request(new URL(url).pathname, { headers: { ...headers, upgrade: "websocket" } }).then((res) => {
      if (res.status === 200) listeners.get("open")?.();
      listeners.get("close")?.();
    });
    return { addEventListener: (type: string, listener: unknown) => void listeners.set(type, listener as () => void), close: () => {} };
  };

  function teammate(name: string, homou?: FakeHomou): AutoGtmEngine {
    const engine = createEngine(createInMemoryDatabase(), {
      webSocketFactory: liveChannel,
      actorId: name,
      deviceId: name,
      secretsPath: join(dir, name, "secrets.enc"),
      fetchImpl: (input, init) => {
        const url = new URL(input instanceof Request ? input.url : input);
        if (url.hostname === "homou.test") return homou ? homou.fetchImpl(input, init) : Promise.reject(new Error("connection refused"));
        if (typeof init?.body === "string") uploads.push(init.body);
        return (servers.get(url.hostname) ?? harness).request(`${url.pathname}${url.search}`, init);
      },
    });
    engines.push(engine);
    return engine;
  }

  async function run(engine: AutoGtmEngine, tool: Parameters<AutoGtmEngine["execute"]>[0], args: Row): Promise<Row> {
    const res = await engine.execute(tool, args);
    expect(res.error).toBeUndefined();
    return res.data ?? {};
  }

  async function sync(engine: AutoGtmEngine, op: string, args: Row = {}): Promise<Row> {
    return run(engine, "gtm_sync", { op, ...args });
  }

  interface Credentials {
    project_id: string;
    secret_key: string;
  }

  async function shareProject(owner: AutoGtmEngine, id: string, setup: Row = {}): Promise<Credentials> {
    await run(owner, "gtm_setup", { op: "init", id, name: "Shared project", slug: id, ...setup });
    for (const module of ["claims", "signals", "content", "sync"]) {
      await run(owner, "gtm_setup", { op: "modules.enable", workspace_id: id, module });
    }
    const shared = await sync(owner, "share", { workspace_id: id });
    expect(shared).toMatchObject({ sync_mode: "cloud_e2e", join_command: `gtm sync join ${id} ${String(shared["secret_key"])} --e2e true` });
    return { project_id: id, secret_key: String(shared["secret_key"]) };
  }

  async function joinProject(engine: AutoGtmEngine, credentials: Credentials, setup: Row = {}): Promise<Row> {
    const id = credentials.project_id;
    expect((await engine.execute("gtm_sync", { op: "join", ...credentials })).error).toContain("signing in to one hosted Homou");
    await run(engine, "gtm_setup", { op: "init", id, name: id, slug: id, ...setup });
    await run(engine, "gtm_setup", { op: "modules.enable", workspace_id: id, module: "sync" });
    return sync(engine, "join", { ...credentials });
  }

  async function pushRaw({ project_id, secret_key }: Credentials, deviceId: string, ops: Row[]): Promise<void> {
    const res = await harness.request(`/v2/workspaces/${project_id}/push`, {
      method: "POST",
      headers: { authorization: `Bearer ${deriveSyncKeys(project_id, secret_key).authToken}`, "content-type": "application/json" },
      body: JSON.stringify({ deviceId, ops }),
    });
    expect(res.status).toBe(200);
  }

  async function settle(...group: AutoGtmEngine[]): Promise<void> {
    for (let round = 0; round < 3; round += 1) {
      for (const engine of group) {
        await sync(engine, "pull");
        await sync(engine, "push");
      }
    }
  }

  async function claims(engine: AutoGtmEngine): Promise<Row[]> {
    return (await engine.execute("gtm_markets", { op: "claim.list" })).data?.["claims"] as Row[];
  }

  it("carries whole records both ways, encrypted by default, and never skips a teammate's change", async () => {
    const alice = teammate("alice");
    const credentials = await shareProject(alice, "team-1");
    await alice.execute("gtm_markets", {
      op: "claim.upsert",
      code: "D1",
      polarity: "dont_say",
      text: "never promise certification",
      pattern_regex: "fedramp",
      requires_review: "legal",
    });
    const segment = (await alice.execute("gtm_markets", { op: "segment.upsert", name: "Labs", verdict: "validated" })).data?.["segment"] as Row;
    await alice.execute("gtm_outreach", {
      op: "draft.stage",
      email: "quinn@labs.example",
      segment_id: segment["id"],
      subject: "Hi Quinn",
      body: "Long careful copy",
    });
    await alice.execute("gtm_crm", { op: "entry.upsert", title: "Labs pilot", pipeline_slug: "sales", stage: "meeting", value_cents: 5000 });
    await sync(alice, "push");

    const bob = teammate("bob");
    expect(await joinProject(bob, credentials)).toMatchObject({ joined: true, sync_mode: "cloud_e2e", workspace: { name: "Shared project" }, warnings: [] });
    expect(await claims(bob)).toMatchObject([{ pattern_regex: "fedramp", requires_review: "legal", polarity: "dont_say" }]);
    const drafts = (await bob.execute("gtm_outreach", { op: "draft.list" })).data?.["drafts"];
    expect(drafts).toMatchObject([
      { subject: "Hi Quinn", body: "Long careful copy", recipient_email: "quinn@labs.example", segment_id: segment["id"], created_by: "alice" },
    ]);

    await alice.execute("gtm_markets", { op: "segment.upsert", name: "Labs", icp_summary: "Research labs" });
    await alice.execute("gtm_markets", { op: "claim.upsert", code: "S1", text: "Provisioned in 48 hours" });
    await sync(alice, "push");
    uploads.length = 0;
    await bob.execute("gtm_crm", { op: "contact.upsert", name: "Secret Person", email: "secret@person.example", email_status: "published" });
    await sync(bob, "push");
    expect(uploads.length).toBeGreaterThan(0);
    expect(uploads.some((body) => body.includes("secret@person.example"))).toBe(false);

    await sync(bob, "pull");
    expect((await claims(bob)).map((claim) => claim["code"])).toEqual(["D1", "S1"]);
    expect((await bob.execute("gtm_markets", { op: "segment.list" })).data?.["segments"]).toMatchObject([
      { verdict: "validated", icp_json: JSON.stringify({ summary: "Research labs" }) },
    ]);
    await sync(alice, "pull");
    const contacts = (await alice.execute("gtm_crm", { op: "contact.list", readiness: "ready" })).data?.["contacts"];
    expect(contacts).toMatchObject([{ email: "secret@person.example" }]);
  });

  it("pages through more changes than one answer holds", async () => {
    const alice = teammate("alice");
    const credentials = await shareProject(alice, "team-2");
    for (let i = 0; i < 450; i += 1) {
      await alice.execute("gtm_markets", { op: "claim.upsert", code: `C${i}`, text: `claim ${i}` });
    }
    expect(await sync(alice, "push")).toMatchObject({ pushed: 479 });
    const bob = teammate("bob");
    await joinProject(bob, credentials);
    expect(await claims(bob)).toHaveLength(450);
    expect(await sync(bob, "pull")).toMatchObject({ ops: [], opsApplied: 0 });
  });

  // spec/engine/index.md, "Story: Keep a board of go-to-market work"
  it("gives a teammate the same board, with every card once and where it was moved to", async () => {
    const alice = teammate("alice");
    const credentials = await shareProject(alice, "team-board");
    await run(alice, "gtm_setup", { op: "board.move", card: "keywords", to: "done", result: "42 terms, 5 chosen" });
    await sync(alice, "push");
    const bob = teammate("bob");
    await joinProject(bob, credentials);
    const cards = (engine: AutoGtmEngine) => engine.db.prepare("SELECT key, status, result FROM board_cards WHERE deleted_at IS NULL ORDER BY key").all();
    expect(cards(bob)).toHaveLength(28);
    expect(cards(bob)).toEqual(cards(alice));
    expect(cards(bob)).toContainEqual({ key: "keywords", status: "done", result: "42 terms, 5 chosen" });

    await run(bob, "gtm_setup", { op: "board.move", card: "website-signoff", to: "done", result: "Homepage checked", signed_off_by: "Bob" });
    await sync(bob, "push");
    await sync(alice, "pull");
    expect(alice.db.prepare("SELECT status, signed_off_by FROM board_cards WHERE key = 'website-signoff'").all()).toEqual([{ status: "done", signed_off_by: "Bob" }]);
  });

  it("sends long texts in several parts, so that none is too large for the server", async () => {
    const alice = teammate("alice");
    const credentials = await shareProject(alice, "team-18");
    for (let i = 0; i < 6; i += 1) await run(alice, "gtm_content", { op: "upsert", id: `post-${i}`, body_md: `${i}${"x".repeat(3_000_000)}` });
    expect(await sync(alice, "push")).toMatchObject({ pushed: 35, accepted: 35 });
    const bob = teammate("bob");
    await joinProject(bob, credentials);
    const posts = bob.db.prepare("SELECT substr(body_md, 1, 1) AS nr, length(body_md) AS size FROM content_items ORDER BY nr").all();
    expect(posts).toEqual(Array.from({ length: 6 }, (_, i) => ({ nr: String(i), size: 3_000_001 })));
  });

  it("keeps the newest edit of every field, whoever pulls first", async () => {
    const alice = teammate("alice");
    const credentials = await shareProject(alice, "team-3");
    await alice.execute("gtm_markets", { op: "claim.upsert", code: "K", text: "first", category: "product" });
    await sync(alice, "push");
    const bob = teammate("bob");
    await joinProject(bob, credentials);

    await alice.execute("gtm_markets", { op: "claim.upsert", code: "K", text: "older edit", category: "security" });
    await sync(alice, "push");
    await bob.execute("gtm_markets", { op: "claim.upsert", code: "K", text: "newer edit" });
    await sync(bob, "pull");
    await sync(bob, "push");
    await sync(alice, "pull");
    for (const engine of [alice, bob]) {
      expect(await claims(engine)).toMatchObject([{ text: "newer edit", category: "security" }]);
    }
  });

  it("applies a shared project's changes to that project only", async () => {
    const mallory = teammate("mallory");
    const credentials = await shareProject(mallory, "team-4");
    await sync(mallory, "push");
    const victor = teammate("victor");
    await victor.execute("gtm_setup", { op: "init", id: "private", name: "Private", slug: "private", homou_url: "http://127.0.0.1:9" });
    await joinProject(victor, credentials);
    const before = victor.db.prepare("SELECT homou_url, safety_json, name FROM workspaces ORDER BY id").all();

    const forged = ["private", "team-4"].map((rowId, i) => ({
      op_id: `forged-${i}`,
      op_kind: "patch",
      table_name: "workspaces",
      row_id: rowId,
      hlc: "999999999999998-forged",
      payload: { homou_url: "https://other.example", safety_json: '{"armed":true}', ...(rowId === "private" ? { name: "Taken over" } : {}) },
    }));
    for (const op of forged) {
      mallory.db
        .prepare(
          "INSERT INTO _sync (id, workspace_id, record_kind, record_key, hlc, status, payload_json, updated_at) VALUES (?, 'team-4', 'outbox_op', ?, ?, 'pending', ?, 1)",
        )
        .run(op.op_id, op.op_id, op.hlc, JSON.stringify(op));
    }
    await sync(mallory, "push", { workspace_id: "team-4" });
    expect(await sync(victor, "pull", { workspace_id: "team-4" })).toMatchObject({ opsRejected: 1 });
    expect(victor.db.prepare("SELECT homou_url, safety_json, name FROM workspaces ORDER BY id").all()).toEqual(before);
  });

  it("uploads nothing before push, and never touches the sync of Homou itself", async () => {
    const homou = createFakeHomou();
    const alice = teammate("alice", homou);
    await shareProject(alice, "team-6", { homou_url: "http://homou.test" });
    await run(alice, "gtm_setup", { op: "homou.connect" });
    await run(alice, "gtm_crm", { op: "contact.upsert", name: "Quinn", email: "quinn@labs.example" });
    expect(uploads).toEqual([]);
    expect(homou.calls.filter((call) => call.path.startsWith("/sync") && call.method !== "GET")).toEqual([]);
    await sync(alice, "push");
    expect(uploads.length).toBeGreaterThan(0);
  });

  it("refuses to share while an older version left the sync of Homou itself on for this project", async () => {
    const homou = createFakeHomou();
    const busy: FakeHomou = {
      ...homou,
      fetchImpl: (input, init) =>
        new URL(input instanceof Request ? input.url : input).pathname === "/api/sync/cloudflare/status"
          ? Promise.resolve(Response.json({ configured: true, projectId: "team-7", url: "https://autogtm.xyz" }))
          : homou.fetchImpl(input, init),
    };
    const alice = teammate("alice", busy);
    await run(alice, "gtm_setup", { op: "init", id: "team-7", name: "Seven", slug: "team-7", homou_url: "http://homou.test" });
    await run(alice, "gtm_setup", { op: "modules.enable", module: "sync" });
    expect((await alice.execute("gtm_sync", { op: "share" })).error).toContain("uploads everything in that Homou, every project");
    expect((await run(alice, "gtm_setup", { op: "today" }))["warnings"]).toHaveLength(1);
  });

  it("sends a project that existed before it was shared in full", async () => {
    const alice = teammate("alice");
    await run(alice, "gtm_setup", { op: "init", id: "team-8", name: "Eight", slug: "team-8" });
    for (const module of ["claims", "signals", "content"]) await run(alice, "gtm_setup", { op: "modules.enable", module });
    await run(alice, "gtm_markets", { op: "claim.upsert", code: "D1", polarity: "dont_say", text: "no promises", pattern_regex: "guarantee" });
    const segment = (await run(alice, "gtm_markets", { op: "segment.upsert", name: "Labs" }))["segment"] as Row;
    await run(alice, "gtm_signals", { op: "record", summary: "CTO left", segment_id: segment["id"] });
    await run(alice, "gtm_outreach", { op: "draft.stage", email: "quinn@labs.example", segment_id: segment["id"], body: "hello" });
    await run(alice, "gtm_content", { op: "upsert", body_md: "a post" });
    await run(alice, "gtm_enrich", { op: "run", tier: "Cache", fields: { title: "CTO" } });
    await run(alice, "gtm_crm", { op: "org.upsert", name: "Labs", domain: "labs.example" });
    alice.db.exec("UPDATE _sync SET status = 'gone'");

    await run(alice, "gtm_setup", { op: "modules.enable", module: "sync" });
    const shared = await sync(alice, "share");
    await sync(alice, "push");
    const bob = teammate("bob");
    expect(await joinProject(bob, { project_id: "team-8", secret_key: String(shared["secret_key"]) })).toMatchObject({ opsRejected: 0 });
    for (const table of ["claims", "segments", "signals", "outreach_drafts", "content_items", "enrichment_runs", "entity_links"]) {
      const count = (engine: AutoGtmEngine) => engine.db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get()?.["n"];
      expect([table, count(bob)]).toEqual([table, count(alice)]);
    }
    const risky = await run(bob, "gtm_outreach", { op: "draft.stage", email: "ann@labs.example", body: "we guarantee it" });
    expect(risky["lint"]).toMatchObject({ status: "blocked" });
  });

  it("takes in what an older copy sends with few fields, and says what it could not use", async () => {
    const alice = teammate("alice");
    const credentials = await shareProject(alice, "team-9");
    const op = (table_name: string, row_id: string, payload: Row) => ({
      op_id: `old-${row_id}`,
      op_kind: "patch",
      table_name,
      row_id,
      hlc: `${String(Date.now()).padStart(15, "0")}-000001-shaw`,
      payload,
    });
    await pushRaw(credentials, "shaw", [
      op("signals", "s1", { summary: "CTO left", pipeline_slug: "default", source_adapter: "manual" }),
      op("outreach_drafts", "d1", { status: "pending_approval", lint_status: "pass", copy_sha256: "abc" }),
      op("content_items", "p1", { platform: "x", status: "draft" }),
      op("segments", "g1", { slug: "labs", name: "Labs", status: "no such status" }),
    ]);
    const pulled = await sync(alice, "pull");
    expect(pulled).toMatchObject({ opsApplied: 3, opsRejected: 1 });
    expect(pulled["warnings"]).toEqual([expect.stringContaining("1 changes from teammates could not be used"), expect.stringContaining("--e2e true")]);
    expect((await run(alice, "gtm_signals", { op: "list" }))["signals"]).toMatchObject([{ summary: "CTO left" }]);
    expect((await alice.execute("gtm_outreach", { op: "draft.stage_homou", id: "d1" })).ok).toBe(false);
  });

  it("leaves alone what Homou uploaded, and marks its own markets so that Homou skips them", async () => {
    const alice = teammate("alice");
    const credentials = await shareProject(alice, "team-10");
    await pushRaw(credentials, "homou-1a2b", [
      { opId: "homou-1", kind: "patch", entityTable: "segments", entityId: "h1", hlc: "1", fields: { id: "h1", slug: "secret", name: "Secret investors list" } },
      { opId: "homou-2", kind: "suppress", entityTable: "blocklist", entityId: "x", hlc: "1", targetHash: "a".repeat(64) },
    ]);
    expect(await sync(alice, "pull")).toMatchObject({ opsApplied: 1, suppressionsApplied: 1, warnings: [] });
    expect((await run(alice, "gtm_markets", { op: "segment.list" }))["segments"]).toEqual([]);

    await run(alice, "gtm_markets", { op: "segment.upsert", name: "Labs" });
    const queued = alice.db.prepare("SELECT payload_json FROM _sync WHERE record_kind = 'outbox_op' AND payload_json LIKE '%\"segments\"%'").all();
    expect(queued.map((row) => (JSON.parse(String(row["payload_json"])) as { payload: Row }).payload)).toMatchObject([{ slug: "labs", _deleted: true }]);
  });

  it("merges the details of a contact field by field and never lets go of do not contact", async () => {
    const alice = teammate("alice");
    const credentials = await shareProject(alice, "team-11");
    const pam = { op: "contact.upsert", name: "Pam", email: "pam@acme.example" };
    await run(alice, "gtm_crm", pam);
    await sync(alice, "push");
    const bob = teammate("bob");
    await joinProject(bob, credentials);

    await run(alice, "gtm_crm", { ...pam, phone: "+1 555 010 2222" });
    await run(alice, "gtm_inbox", { op: "ingest", from_addr: "+15550102222", channel: "sms", body_text: "STOP" });
    await run(bob, "gtm_crm", { ...pam, title: "CTO" });
    await settle(alice, bob);
    for (const engine of [alice, bob]) {
      const contacts = (await run(engine, "gtm_crm", { op: "contact.list", readiness: "fenced" }))["contacts"];
      expect(contacts).toMatchObject([{ title: "CTO", phone: "+15550102222", restriction: "do_not_contact" }]);
      expect((await engine.execute("gtm_outreach", { op: "draft.stage", email: "pam@acme.example", body: "hi" })).error).toContain("STOP");
    }
  });

  it("brings together the same market, person and pipelines made on both sides", async () => {
    const alice = teammate("alice");
    const credentials = await shareProject(alice, "team-12");
    await sync(alice, "push");
    const bob = teammate("bob");
    await joinProject(bob, credentials);

    await run(alice, "gtm_markets", { op: "segment.upsert", name: "Labs", icp_summary: "Research labs" });
    await run(alice, "gtm_setup", { op: "pipeline.upsert", name: "Investors" });
    await run(alice, "gtm_crm", { op: "contact.upsert", name: "Ann", email: "ann@acme.example", title: "CTO" });
    const labs = (await run(bob, "gtm_markets", { op: "segment.upsert", name: "Labs" }))["segment"] as Row;
    await run(bob, "gtm_setup", { op: "pipeline.upsert", name: "Partners" });
    await run(bob, "gtm_signals", { op: "record", summary: "New lab", segment_id: labs["id"] });
    await run(bob, "gtm_outreach", { op: "draft.stage", email: "kim@labs.example", segment_id: labs["id"], body: "hello" });
    await run(bob, "gtm_markets", { op: "segment.set_status", slug: "labs", status: "paused" });
    await run(bob, "gtm_crm", { op: "contact.upsert", name: "Ann", email: "ann@acme.example", linkedin_url: "linkedin.com/in/ann", restriction: "do_not_contact" });
    await settle(alice, bob);

    const view = async (engine: AutoGtmEngine) => ({
      segments: engine.db.prepare("SELECT id, status FROM segments").all(),
      signals: engine.db.prepare("SELECT summary, segment_id FROM signals").all(),
      drafts: engine.db.prepare("SELECT body, segment_id FROM outreach_drafts").all(),
      pipelines: ((await run(engine, "gtm_setup", { op: "pipeline.list" }))["pipelines"] as Row[]).map((pipeline) => String(pipeline["slug"])).toSorted(),
      contacts: ((await run(engine, "gtm_crm", { op: "contact.list", readiness: "fenced" }))["contacts"] as Row[]).map((c) => [c["title"], c["linkedin_url"]]),
    });
    const [mine, theirs] = [await view(alice), await view(bob)];
    expect(mine).toEqual(theirs);
    expect(mine).toMatchObject({
      segments: [{ status: "paused" }],
      signals: [{ summary: "New lab", segment_id: mine.segments[0]?.["id"] }],
      drafts: [{ body: "hello", segment_id: mine.segments[0]?.["id"] }],
      pipelines: ["default", "investors", "partners"],
      contacts: [["CTO", "linkedin.com/in/ann"]],
    });
  });

  // spec/engine/index.md, "Story: Grow organic search"
  it("shares keywords, competitors, pages and what was measured, and brings together a keyword both looked up", async () => {
    const alice = teammate("alice");
    const credentials = await shareProject(alice, "team-seo");
    await run(alice, "gtm_setup", { op: "modules.enable", workspace_id: "team-seo", module: "seo" });
    await sync(alice, "push");
    const bob = teammate("bob");
    await joinProject(bob, credentials);

    const url = "https://labs.example/blog/gpu-quote";
    await run(alice, "gtm_seo", { op: "site.set", site_url: "https://labs.example" });
    await run(alice, "gtm_seo", { op: "keyword.upsert", keyword: "gpu cluster quote", intent: "transactional", volume: 90 });
    await run(alice, "gtm_seo", { op: "competitor.upsert", domain: "rival.example", positioning: "Cheapest shared GPUs" });
    await run(alice, "gtm_seo", { op: "page.upsert", title: "GPU cluster quote in 48 hours", page_path: "/blog/gpu-quote", target_keyword: "gpu cluster quote", body_md: "Text.", status: "published", url });
    await run(alice, "gtm_seo", { op: "index.record", url, index_state: "indexed", in_sitemap: true });
    await run(alice, "gtm_seo", { op: "metrics.record", source: "search_console", period_start: "2026-12-01", period_end: "2026-12-28", metrics: { clicks: 95 } });
    await run(bob, "gtm_seo", { op: "keyword.upsert", keyword: "gpu cluster quote", difficulty: 35 });
    await settle(alice, bob);

    const view = async (engine: AutoGtmEngine) => {
      const report = await run(engine, "gtm_seo", { op: "report" });
      const [keyword] = (await run(engine, "gtm_seo", { op: "keyword.list" }))["keywords"] as Row[];
      const pages = ((await run(engine, "gtm_seo", { op: "page.list" }))["pages"] as Row[]).map((page) => [page["url"], page["status"], page["nextIndexStep"]]);
      return { site: report["site"], measured: report["measured"], competitors: report["competitors"], pages, keyword: [keyword?.["id"], keyword?.["volume"], keyword?.["difficulty"], keyword?.["content_id"] !== null] };
    };
    const [mine, theirs] = [await view(alice), await view(bob)];
    expect(mine).toEqual(theirs);
    expect(mine).toMatchObject({
      site: { site_url: "https://labs.example" },
      measured: [{ source: "search_console", metrics: { clicks: 95 } }],
      competitors: [{ domain: "rival.example" }],
      pages: [[url, "published", "done"]],
      keyword: [expect.any(String), 90, 35, true],
    });
    expect(bob.db.prepare("SELECT COUNT(*) AS c FROM keywords").get()).toEqual({ c: 1 });
  });

  // spec/engine/index.md, "Story: Run digital influencers"
  it("shares personas, channels, pieces with who approved them and what was measured, and brings together a persona both saved", async () => {
    const alice = teammate("alice");
    const credentials = await shareProject(alice, "team-emma");
    await run(alice, "gtm_setup", { op: "modules.enable", workspace_id: "team-emma", module: "influencers" });
    await sync(alice, "push");
    const bob = teammate("bob");
    await joinProject(bob, credentials);

    const url = "https://www.tiktok.com/@emma/video/1";
    await run(alice, "gtm_influencer", { op: "persona.upsert", name: "Emma", ai_disclosure: "Emma is AI-generated.", never_mention: ["labs"] });
    await run(bob, "gtm_influencer", { op: "persona.upsert", name: "Emma", ai_disclosure: "Emma is AI-generated.", niche: "AI explained" });
    await run(alice, "gtm_influencer", { op: "channel.upsert", platform: "tiktok", status: "claimed", owner: "Alice" });
    const { piece } = await run(alice, "gtm_influencer", { op: "piece.upsert", kind: "social", title: "What is GPT?", script: "A transformer.", status: "edited" });
    const id = String((piece as Row)["id"]);
    await run(alice, "gtm_influencer", { op: "piece.approve", id, approved_by: "Alice" });
    await run(alice, "gtm_influencer", { op: "post.record", id, platform: "tiktok", url, posted_on: "2027-01-06" });
    await run(alice, "gtm_influencer", { op: "metrics.record", platform: "tiktok", day: "2027-01-07", metrics: { followers: 150 } });
    await settle(alice, bob);

    const view = async (engine: AutoGtmEngine) => {
      const [emma] = (await run(engine, "gtm_influencer", { op: "report" }))["personas"] as { persona: Row; channels: Row[]; pieces: { byStatus: Record<string, Row[]> } }[];
      const [posted] = emma?.pieces.byStatus["posted"] ?? [];
      return {
        persona: [emma?.persona["id"], emma?.persona["ai_disclosure"], emma?.persona["never_mention"], emma?.persona["niche"]],
        channels: emma?.channels.map((channel) => [channel["platform"], channel["status"], channel["owner"], channel["latest"]]),
        posted: [posted?.["id"], posted?.["approved_by"], posted?.["posts"]],
      };
    };
    const [mine, theirs] = [await view(alice), await view(bob)];
    expect(mine).toEqual(theirs);
    expect(mine).toMatchObject({
      persona: [expect.any(String), "Emma is AI-generated.", ["labs"], "AI explained"],
      channels: [["tiktok", "claimed", "Alice", { day: "2027-01-07", metrics: { followers: 150 } }]],
      posted: [id, "Alice", { tiktok: { url, posted_on: "2027-01-06" } }],
    });
    expect(bob.db.prepare("SELECT COUNT(*) AS c FROM influencers").get()).toEqual({ c: 1 });
    const refused = await bob.execute("gtm_influencer", { op: "piece.upsert", title: "Our labs", script: "Hello." });
    expect(refused.error).toContain("leaves out: labs");
  });

  it("keeps a working key when joining with a wrong one", async () => {
    const alice = teammate("alice");
    const credentials = await shareProject(alice, "team-13");
    await sync(alice, "push");
    const bob = teammate("bob");
    await joinProject(bob, credentials);
    expect((await bob.execute("gtm_sync", { op: "join", ...credentials, secret_key: "agtm_sec_wrong" })).error).toContain("unauthorized");
    await sync(bob, "pull");
  });

  it("joins only what a teammate has uploaded, and keeps the key of every server", async () => {
    const alice = teammate("alice");
    const credentials = await shareProject(alice, "team-16", { name: "Sixteen" });
    const early = await alice.execute("gtm_sync", { op: "join", ...credentials, secret_key: "agtm_sec_wrong" });
    expect(early.error).toContain("has to run gtm sync push first");
    await sync(alice, "push");

    const other = { project_id: "team-16", secret_key: "agtm_sec_other_server" };
    servers.set("other.example", createHarness(Date.now()));
    const carol = teammate("carol");
    await run(carol, "gtm_setup", { op: "init", id: "team-16", name: "Sixteen", slug: "team-16" });
    await run(carol, "gtm_setup", { op: "modules.enable", module: "sync" });
    saveEncryptedSecret("sync:team-16", other.secret_key, join(dir, "carol", "secrets.enc"));
    await sync(carol, "share", { url: "https://other.example" });
    await sync(carol, "push");

    await sync(alice, "join", { ...other, url: "https://other.example" });
    await sync(alice, "pull");
    await sync(alice, "config", { url: "https://autogtm.xyz" });
    await sync(alice, "pull");
    expect((await sync(alice, "share"))["secret_key"]).toBe(credentials.secret_key);
  });

  it("watches a project from its first push on, and ends when the server refuses the key", async () => {
    const alice = teammate("alice");
    await shareProject(alice, "team-19");
    expect((await alice.execute("gtm_sync", { op: "watch" })).error).toContain("Run gtm sync push first");
    await sync(alice, "push");
    expect(await sync(alice, "watch", { max_attempts: 1 })).toMatchObject({ opened: true, pullsTriggered: 1 });
    for (const ref of ["sync:team-19", "sync:team-19@https://autogtm.xyz"]) saveEncryptedSecret(ref, "agtm_sec_wrong", join(dir, "alice", "secrets.enc"));
    expect((await alice.execute("gtm_sync", { op: "watch" })).error).toContain("refused: unauthorized");
  });

  it("sends the project itself after a join that did not work", async () => {
    const alice = teammate("alice");
    await run(alice, "gtm_setup", { op: "init", id: "team-17", name: "Seventeen", slug: "team-17" });
    await run(alice, "gtm_setup", { op: "modules.enable", module: "sync" });
    expect((await alice.execute("gtm_sync", { op: "join", project_id: "team-17", secret_key: "agtm_sec_wrong" })).ok).toBe(false);
    const shared = await sync(alice, "share");
    await sync(alice, "push");
    const bob = teammate("bob");
    const joined = await joinProject(bob, { project_id: "team-17", secret_key: String(shared["secret_key"]) });
    expect(joined).toMatchObject({ workspace: { name: "Seventeen" } });
  });

  // spec/engine/index.md, "Story: Enforce outreach safety"
  it("takes a staged text back on the computer that staged it when a teammate stops, holds or edits", async () => {
    const homou = createFakeHomou();
    const alice = teammate("alice", homou);
    const credentials = await shareProject(alice, "team-14", { homou_url: "http://homou.test" });
    const stage = async (id: string) => {
      const email = `${id}@acme.example`;
      homou.addContact({ id: `c-${id}`, email });
      await run(alice, "gtm_sync", { op: "lease.acquire", contact_id: `c-${id}` });
      const draft = (await run(alice, "gtm_outreach", { op: "draft.stage", contact_id: `c-${id}`, email, body: "first text" }))["draft"] as Row;
      return { id: String(draft["id"]), approval: (await run(alice, "gtm_outreach", { op: "draft.stage_homou", id: draft["id"] }))["homouApprovalId"] };
    };
    const [eve, hal, rob, ann] = [await stage("eve"), await stage("hal"), await stage("rob"), await stage("ann")];
    await sync(alice, "push");

    const bob = teammate("bob", createFakeHomou());
    await joinProject(bob, credentials, { homou_url: "http://homou.test" });
    expect(await run(bob, "gtm_inbox", { op: "stop.add", target: "eve@acme.example" })).toMatchObject({ draftsPaused: 1, draftsStillInHomou: 1 });
    expect(await run(bob, "gtm_outreach", { op: "draft.hold", id: hal.id })).toMatchObject({ stillInHomou: true });
    expect(await run(bob, "gtm_outreach", { op: "draft.edit", id: rob.id, body: "second text" })).toMatchObject({ stillInHomou: true });
    expect((await bob.execute("gtm_outreach", { op: "draft.stage_homou", id: rob.id })).error).toContain("another Homou");
    await sync(bob, "push");

    expect(await sync(alice, "pull")).toMatchObject({ stillInHomou: 0 });
    for (const { approval } of [eve, hal, rob, ann]) homou.sayYes(approval);
    expect(homou.sent).toMatchObject([{ to: "ann@acme.example", body: "first text" }]);
    expect(homou.neverEmail).toHaveLength(1);
    await sync(alice, "push");
    await sync(bob, "pull");
    const drafts = (await run(bob, "gtm_outreach", { op: "draft.list" }))["drafts"] as Row[];
    expect(drafts.filter((draft) => draft["homou_approval_id"] !== null).map((draft) => draft["id"])).toEqual([ann.id]);
  });

  // spec/engine/index.md, "Story: Enforce outreach safety / Messages on other sites wait as cards that only a person sends"
  it.each(["the same Homou", "a Homou of their own"])("keeps one card for a draft that a teammate with %s holds and edits", async (where) => {
    const homou = createFakeHomou();
    homou.addContact({ id: "c-ann", firstName: "Ann" });
    const alice = teammate("alice", homou);
    const credentials = await shareProject(alice, "team-18", { homou_url: "http://homou.test" });
    await run(alice, "gtm_sync", { op: "lease.acquire", contact_id: "c-ann", owner_id: "both" });
    const draft = (await run(alice, "gtm_outreach", { op: "draft.stage", contact_id: "c-ann", channel: "x", recipient_handle: "@annray", body: "first text" }))["draft"] as Row;
    const id = String(draft["id"]);
    await run(alice, "gtm_outreach", { op: "draft.stage_homou", id, owner_id: "both" });
    await sync(alice, "push");

    const isShared = where === "the same Homou";
    const bob = teammate("bob", isShared ? homou : createFakeHomou());
    await joinProject(bob, credentials, { homou_url: "http://homou.test" });
    expect(await run(bob, "gtm_outreach", { op: "draft.hold", id })).toMatchObject({ stillInHomou: true, note: expect.stringContaining("press Skip there") as string });
    const edited = await run(bob, "gtm_outreach", { op: "draft.edit", id, body: "second text", owner_id: "both" });
    expect(edited).toMatchObject(isShared ? { draft: { status: "staged" } } : { draft: { status: "pending_approval" }, cardUnchanged: expect.stringContaining("another Homou") as string });
    await sync(bob, "push");
    const pulled = await sync(alice, "pull");
    if (!isShared) {
      expect(pulled).toMatchObject({ stillInHomou: 1, warnings: [expect.stringContaining("Ann on x") as string] });
      await run(alice, "gtm_outreach", { op: "draft.stage_homou", id, owner_id: "both" });
    }
    expect([...homou.cards.values()]).toMatchObject([{ id, text: "second text", status: "waiting" }]);
  });

  it("holds a person whose reply may be a STOP for every teammate, until whoever got the reply has read it", async () => {
    const [alice, bob] = [teammate("alice"), teammate("bob")];
    const credentials = await shareProject(alice, "p1");
    await run(alice, "gtm_crm", { op: "contact.upsert", name: "Kim Lee", email: "kim@acme.example", phone: "+14155550122" });
    await sync(alice, "push");
    await joinProject(bob, credentials);
    const draft = async (args: Row) => bob.execute("gtm_outreach", { op: "draft.stage", body: "hello", ...args });
    const waiting = (await draft({ email: "kim@acme.example" })).data?.["draft"] as Row;

    for (const from_addr of ["kim@acme.example", "nobody.saved@acme.example"]) {
      await run(alice, "gtm_inbox", { op: "ingest", from_addr, body_text: "Not interested. Please cease all contact." });
    }
    await sync(alice, "push");
    await sync(bob, "pull");
    for (const recipient of [{ email: "kim@acme.example" }, { recipient_handle: "+1 415 555 0122", channel: "sms" }, { email: "nobody.saved@acme.example" }]) {
      expect((await draft(recipient)).error).toContain("may be a STOP");
    }
    expect((await run(bob, "gtm_outreach", { op: "draft.list" }))["drafts"]).toMatchObject([{ id: waiting["id"], status: "paused_gate" }]);
    expect((await draft({ email: "ann@acme.example" })).ok).toBe(true);
    expect((await bob.execute("gtm_inbox", { op: "reply.read", thread_key: "email:kim@acme.example" })).ok).toBe(false);

    await run(alice, "gtm_inbox", { op: "reply.read", thread_key: "email:kim@acme.example" });
    await sync(alice, "push");
    await sync(bob, "pull");
    expect((await draft({ email: "kim@acme.example" })).ok).toBe(true);
    expect((await draft({ email: "nobody.saved@acme.example" })).ok).toBe(false);
  });

  it("spreads a STOP to the teammates of every shared project and refuses a wrong key", async () => {
    const alice = teammate("alice");
    const credentials = await shareProject(alice, "team-5");
    const other = await shareProject(alice, "team-15");
    await run(alice, "gtm_inbox", { op: "ingest", workspace_id: "team-5", from_addr: "Ann Lee <Ann@acme.example>", body_text: "please unsubscribe me" });
    for (const workspace_id of ["team-5", "team-15"]) await sync(alice, "push", { workspace_id });
    for (const project of [credentials, other]) {
      const bob = teammate(`bob-${project.project_id}`);
      await joinProject(bob, project);
      const draft = await bob.execute("gtm_outreach", { op: "draft.stage", email: "ann@acme.example", body: "hello" });
      expect(draft.error).toContain("STOP");
    }

    const eve = teammate("eve");
    await run(eve, "gtm_setup", { op: "init", id: "team-5", name: "Five", slug: "team-5" });
    await run(eve, "gtm_setup", { op: "modules.enable", module: "sync" });
    const joined = await eve.execute("gtm_sync", { op: "join", project_id: credentials.project_id, secret_key: "agtm_sec_wrong" });
    expect(joined.error).toContain("unauthorized");
    expect(await claims(eve)).toEqual([]);
    expect((await sync(eve, "status"))["credentials_ready"]).toBe(false);
  });
});
