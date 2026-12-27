// spec/engine/index.md, "Story: Configure composable project modules"
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createEngine, createInMemoryDatabase, type AutoGtmEngine } from "@autogtm/engine";
import { createHarness, type TestHarness } from "./harness.ts";

type Row = Record<string, unknown>;

describe("AutoGTM engines syncing through the real worker", () => {
  let dir: string;
  let harness: TestHarness;
  let uploads: string[];
  let engines: AutoGtmEngine[];

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "autogtm-engine-sync-"));
    harness = createHarness(Date.now());
    uploads = [];
    engines = [];
  });
  afterEach(() => {
    for (const engine of engines) engine.close();
    rmSync(dir, { recursive: true, force: true });
  });

  function teammate(name: string): AutoGtmEngine {
    const engine = createEngine(createInMemoryDatabase(), {
      approvalSecret: name,
      actorId: name,
      deviceId: name,
      secretsPath: join(dir, name, "secrets.enc"),
      fetchImpl: (input, init) => {
        if (typeof init?.body === "string") uploads.push(init.body);
        const url = new URL(input instanceof Request ? input.url : input);
        return harness.request(`${url.pathname}${url.search}`, init);
      },
    });
    engines.push(engine);
    return engine;
  }

  async function sync(engine: AutoGtmEngine, op: string, args: Row = {}): Promise<Row> {
    const res = await engine.execute("gtm_sync", { op, ...args });
    expect(res.error).toBeUndefined();
    return res.data ?? {};
  }

  async function shareProject(owner: AutoGtmEngine, id: string): Promise<{ project_id: string; secret_key: string }> {
    await owner.execute("gtm_setup", { op: "init", id, name: "Shared project", slug: id });
    await owner.execute("gtm_setup", { op: "modules.enable", module: "claims" });
    const shared = await sync(owner, "share");
    expect(shared).toMatchObject({ sync_mode: "cloud_e2e", join_command: `gtm sync join ${id} ${String(shared["secret_key"])}` });
    return { project_id: id, secret_key: String(shared["secret_key"]) };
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
    expect(await sync(bob, "join", credentials)).toMatchObject({ pulled: true, sync_mode: "cloud_e2e", workspace: { name: "Shared project" } });
    expect(await claims(bob)).toMatchObject([{ pattern_regex: "fedramp", requires_review: "legal", polarity: "dont_say" }]);
    const drafts = (await bob.execute("gtm_outreach", { op: "draft.list" })).data?.["drafts"];
    expect(drafts).toMatchObject([
      { subject: "Hi Quinn", body: "Long careful copy", recipient_email: "quinn@labs.example", segment_id: segment["id"], created_by: "alice" },
    ]);

    await alice.execute("gtm_markets", { op: "segment.upsert", name: "Labs", icp_summary: "Research labs" });
    await alice.execute("gtm_markets", { op: "claim.upsert", code: "S1", text: "Provisioned in 48 hours" });
    await sync(alice, "push");
    uploads.length = 0;
    await bob.execute("gtm_crm", { op: "contact.upsert", name: "Secret Person", email: "secret@person.example" });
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
    expect(await sync(alice, "push")).toMatchObject({ pushed: 452 });
    const bob = teammate("bob");
    await sync(bob, "join", credentials);
    expect(await claims(bob)).toHaveLength(450);
    expect(await sync(bob, "pull")).toMatchObject({ ops: [], opsApplied: 0 });
  });

  it("keeps the newest edit of every field, whoever pulls first", async () => {
    const alice = teammate("alice");
    const credentials = await shareProject(alice, "team-3");
    await alice.execute("gtm_markets", { op: "claim.upsert", code: "K", text: "first", category: "product" });
    await sync(alice, "push");
    const bob = teammate("bob");
    await sync(bob, "join", credentials);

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
    await sync(victor, "join", credentials);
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

  // spec/engine/index.md, "Story: Enforce outreach safety"
  it("spreads a STOP to teammates and refuses a wrong key", async () => {
    const alice = teammate("alice");
    const credentials = await shareProject(alice, "team-5");
    await alice.execute("gtm_inbox", { op: "ingest", from_addr: "Ann Lee <Ann@acme.example>", body_text: "please unsubscribe me" });
    await sync(alice, "push");
    const bob = teammate("bob");
    await sync(bob, "join", credentials);
    const draft = await bob.execute("gtm_outreach", { op: "draft.stage", email: "ann@acme.example", body: "hello" });
    expect(draft.error).toContain("STOP");

    const eve = teammate("eve");
    const joined = await eve.execute("gtm_sync", { op: "join", project_id: credentials.project_id, secret_key: "agtm_sec_wrong" });
    expect(joined.data).toMatchObject({ pulled: false, pull_error: "unauthorized" });
    expect(await claims(eve)).toEqual([]);
  });
});
