// spec/engine/index.md, "Story: Enforce outreach safety"
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createEngine, openDatabase } from "../src/index.ts";
import type { AutoGtmEngine } from "../src/index.ts";
import { createFakeHomou } from "./fake-homou.ts";
import type { FakeHomou } from "./fake-homou.ts";

type Row = Record<string, unknown>;

describe("A database from an older version", () => {
  let dir: string;
  let homou: FakeHomou;
  let engine: AutoGtmEngine;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "autogtm-old-database-"));
    const dbPath = join(dir, "gtm.sqlite");
    const old = openDatabase(dbPath);
    old.exec(`
      ALTER TABLE suppressions DROP COLUMN old_code;
      ALTER TABLE suppressions DROP COLUMN alias_of;
      ALTER TABLE suppressions DROP COLUMN delivered_to_json;
      ALTER TABLE outreach_drafts DROP COLUMN homou_approval_url;
      PRAGMA user_version = 0;
      INSERT INTO workspaces (id, slug, name, homou_url, created_at, updated_at) VALUES ('a', 'a', 'A', 'http://127.0.0.1:4747', 1, 1), ('b', 'b', 'B', 'http://127.0.0.1:4747', 1, 1);
    `);
    const link = old.prepare("INSERT INTO entity_links (id, workspace_id, local_kind, local_key, homou_table, homou_id, metadata_json, updated_at) VALUES (?, ?, 'contact', ?, 'contacts', ?, ?, 1)");
    const people = [
      { id: "rival-a", project: "a", name: "Rival One", email: "rival@corp.example", restriction: "do_not_contact" },
      { id: "rival-b", project: "b", name: "Rival One", email: "rival@corp.example" },
      { id: "ann-b", project: "b", name: "Ann Ray", email: "ann@corp.example", x_handle: "@annray" },
    ];
    for (const { id, project, ...person } of people) link.run(id, project, person.email, id, JSON.stringify({ readiness: "ready", restriction: "none", ...person }));
    const stop = old.prepare("INSERT INTO suppressions (digest, kind, reason, value_hint, created_by, created_at) VALUES (?, ?, 'stop', ?, 'operator', 1)");
    stop.run(createHash("sha256").update("email:@bobx").digest("hex"), "email", "@bo***");
    const draft = old.prepare("INSERT INTO outreach_drafts (id, workspace_id, homou_contact_id, homou_approval_id, recipient_handle, channel, body, copy_sha256, status, created_by, updated_at) VALUES (?, 'b', ?, ?, ?, ?, 'hello', 'x', ?, 'operator', 1)");
    draft.run("to-rival", "rival-b", null, null, "linkedin", "pending_approval");
    draft.run("to-bob", null, null, "@bobx", "x", "pending_approval");
    draft.run("to-ann", "ann-b", null, "@annray", "linkedin", "pending_approval");
    draft.run("staged-to-rival", "rival-b", "approval-1", null, "email", "staged");
    old.close();

    homou = createFakeHomou((made) => `h-${made}`);
    for (const { id, name, email } of people) homou.addContact({ id, firstName: name, email });
    homou.approvals.set("approval-1", { id: "approval-1", tool: "send_email", args: { contactId: "rival-b" }, status: "pending" });
    engine = createEngine(openDatabase(dbPath), { secretsPath: join(dir, "secrets.enc"), fetchImpl: homou.fetchImpl });
  });
  afterEach(() => {
    engine.close();
    rmSync(dir, { recursive: true, force: true });
  });

  const run = async (tool: Parameters<AutoGtmEngine["execute"]>[0], args: Row) => engine.execute(tool, { workspace_id: "b", ...args });
  const listStatuses = async () =>
    Object.fromEntries(((await run("gtm_outreach", { op: "draft.list" })).data?.["drafts"] as Row[]).map((draft) => [String(draft["id"]), draft["status"]] as const));

  it("counts a person marked do not contact by hand as stopped in every project, and holds what waited for stopped people", async () => {
    expect(await listStatuses()).toEqual({ "to-rival": "paused_gate", "staged-to-rival": "paused_gate", "to-bob": "paused_gate", "to-ann": "pending_approval" });
    for (const recipient of [{ contact_id: "rival-b" }, { email: "rival@corp.example" }, { recipient_handle: "bobx" }]) {
      expect((await run("gtm_outreach", { op: "draft.stage", body: "hello", ...recipient })).error).toContain("STOP");
    }
    expect((await run("gtm_setup", { op: "today" })).data).toMatchObject({ warnings: [], counts: { pendingDrafts: 1 } });
    homou.sayYes("approval-1");
    const text = { op: "draft.stage", contact_id: "ann-b", subject: "Hi", body: "hello", stage_homou: true };
    homou.sayYes(((await run("gtm_outreach", text)).data?.["homouStage"] as Row)["homouApprovalId"]);
    expect(homou.sent).toMatchObject([{ to: "ann@corp.example" }]);
  });

  it("records the STOP of a reply that an older version only labelled as one, and leaves the other replies alone", async () => {
    const link = engine.db.prepare("INSERT INTO entity_links (id, workspace_id, local_kind, local_key, homou_table, homou_id, metadata_json, updated_at) VALUES (?, 'b', ?, ?, ?, ?, ?, 1)");
    for (const [name, triage_bucket, contact] of [["una", "Unsubscribe", { homou_contact_id: "ann-b" }], ["sid", "stop"], ["bo", "bounce_hard"], ["pia", "positive"], ["nat", "not_interested"]] as const) {
      const from_addr = `${name}@reply.example`;
      link.run(`reply-${name}`, "thread_message", `email:${from_addr}`, "messages", `message-${name}`, JSON.stringify({ from_addr, triage_bucket, event_type: "reply", thread_status: "hot", ...contact }));
    }
    engine.db.exec("PRAGMA user_version = 2");
    engine.close();
    engine = createEngine(openDatabase(join(dir, "gtm.sqlite")), { secretsPath: join(dir, "secrets.enc"), fetchImpl: homou.fetchImpl });

    const draft = async (email: string) => run("gtm_outreach", { op: "draft.stage", body: "hello", email });
    for (const email of ["una@reply.example", "ann@corp.example", "sid@reply.example", "bo@reply.example"]) expect((await draft(email)).error).toContain("STOP");
    for (const email of ["pia@reply.example", "nat@reply.example"]) expect((await draft(email)).ok).toBe(true);
    expect(await listStatuses()).toMatchObject({ "to-ann": "paused_gate" });
    expect(engine.db.prepare("SELECT reason FROM suppressions WHERE created_by = 'stop-thread' AND alias_of IS NULL ORDER BY reason").all()).toEqual([{ reason: "bounce_hard" }, { reason: "stop" }, { reason: "unsubscribe" }]);
    expect((await run("gtm_setup", { op: "today" })).data).toMatchObject({ warnings: [], counts: { hotReplies: 2 } });
    expect(homou.contacts.get("ann-b")).toMatchObject({ dnd: { all: true } });
  });

  // spec/engine/index.md, "Story: Enforce outreach safety / Messages on other sites wait as cards that only a person sends"
  it("goes on holding the STOP of a Facebook page whose number an older version did not keep, and spreads it to nobody", async () => {
    const page = (id: number) => `https://www.facebook.com/profile.php?id=${id}`;
    const [code, alias] = ["profile.php", "@profile.php"].map((text) => createHash("sha256").update(text).digest("hex"));
    const stop = engine.db.prepare("INSERT INTO suppressions (digest, kind, reason, value_hint, created_by, created_at, alias_of, old_code) VALUES (?, 'handle', 'stop', 'pro***', 'operator', 1, ?, 0)");
    stop.run(code ?? "", null);
    stop.run(alias ?? "", code ?? "");
    engine.db.exec("ALTER TABLE outreach_drafts DROP COLUMN message_kind; ALTER TABLE outreach_drafts DROP COLUMN post_url; ALTER TABLE outreach_drafts DROP COLUMN card_address; PRAGMA user_version = 3");
    engine.close();
    engine = createEngine(openDatabase(join(dir, "gtm.sqlite")), { secretsPath: join(dir, "secrets.enc"), fetchImpl: homou.fetchImpl });
    homou.addContact({ id: "c-gus", firstName: "Gus", custom: { facebook_url: page(3) } });

    const write = async (recipient_handle: string, more: Row = {}) => run("gtm_outreach", { op: "draft.stage", contact_id: "ann-b", channel: "facebook", body: "hello", recipient_handle, ...more });
    for (const id of [1, 2]) expect((await write(page(id))).error).toContain("STOP");
    expect((await write("https://m.facebook.com/profile.php?ref=1&id=1")).error).toContain("STOP");
    expect((await run("homou_call", { method: "POST", path: "/social", body: { contactId: "ann-b", site: "facebook", text: "hello", address: page(1) } })).error).toContain("STOP");
    expect(await run("gtm_outreach", { op: "draft.stage", contact_id: "c-gus", channel: "facebook", body: "hello", stage_homou: true })).toMatchObject({ data: { homouStage: { staged: false, error: expect.stringContaining("STOP") as string } } });
    expect((await write("https://www.facebook.com/ann.ray")).ok).toBe(true);
    expect((await write("@annray", { channel: "x" })).ok).toBe(true);
    expect((await run("gtm_setup", { op: "today" })).data).toMatchObject({ warnings: [] });
    for (const id of ["ann-b", "c-gus"]) expect(homou.contacts.get(id)?.["dnd"]).toEqual({});
    expect((await run("gtm_inbox", { op: "stop.add", target: page(4) })).ok).toBe(true);
    expect((await write(page(1))).error).toContain("STOP");
    expect(homou.cards.size).toBe(0);
  });

  // spec/engine/index.md, "Story: Enforce outreach safety / Messages on other sites wait as cards that only a person sends"
  it("does not take the name on X, which an older version put on every draft, for a page on LinkedIn", async () => {
    expect((await run("gtm_outreach", { op: "draft.stage_homou", id: "to-ann" })).data).toMatchObject({ draft: { status: "staged", message_kind: "connect", recipient_handle: null } });
    expect([...homou.cards.values()]).toMatchObject([{ id: "to-ann", site: "linkedin", kind: "connect", address: null }]);
    expect((await run("gtm_outreach", { op: "draft.list", status: "paused_gate" })).data).toMatchObject({ drafts: expect.arrayContaining([expect.objectContaining({ id: "to-bob", recipient_handle: "@bobx" })]) as Row[] });
  });

  it("does not hold a draft again that a person put back in the queue after the update", async () => {
    await run("gtm_outreach", { op: "draft.hold", id: "to-ann" });
    await run("gtm_outreach", { op: "draft.edit", id: "to-ann", body: "hello Ann" });
    await run("gtm_setup", { op: "today" });
    expect(await listStatuses()).toMatchObject({ "to-ann": "pending_approval", "to-rival": "paused_gate" });
  });
});
