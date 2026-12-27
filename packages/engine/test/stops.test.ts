// spec/engine/index.md, "Story: Enforce outreach safety"
import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { engineWithHomou } from "./fake-homou.ts";
import type { EngineWithHomou } from "./fake-homou.ts";

type Row = Record<string, unknown>;

describe("STOP is forever", () => {
  let homou: EngineWithHomou;

  beforeEach(async () => {
    homou = await engineWithHomou();
  });
  afterEach(() => {
    homou.close();
  });

  const stage = async (args: Row) => (await homou.run("gtm_outreach", { op: "draft.stage", body: "hello", ...args }))["draft"] as Row;
  const refusal = async (tool: Parameters<EngineWithHomou["run"]>[0], args: Row) => {
    const res = await homou.engine.execute(tool, args);
    expect(res.ok).toBe(false);
    return res.error ?? "";
  };

  it.each([
    ["handle:@bobx", { recipient_handle: "@BobX", channel: "x" }],
    ["handle:@bobx", { recipient_handle: "bobx", channel: "x" }],
    ["email:@bobx", { recipient_handle: "https://x.com/BobX", channel: "x" }],
    ["domain:bobx", { recipient_handle: "bobx", channel: "telegram" }],
    ["email:pat@old.example", { email: "Pat <PAT@old.example>" }],
    ["domain:old.example", { email: "anyone@mail.old.example" }],
    ["phone:(555) 010-2222", { recipient_handle: "+1 555 010 2222", channel: "sms" }],
    ["handle:+1-555-010-2222", { recipient_handle: "5550102222", channel: "sms" }],
  ])("keeps the STOP %j that an older version saved", async (saved, draft) => {
    await stage(draft);
    homou.engine.db
      .prepare("INSERT INTO suppressions (digest, scope, kind, reason, created_by, created_at) VALUES (?, 'global', 'handle', 'stop', 'older version', 1)")
      .run(createHash("sha256").update(saved).digest("hex"));
    expect(await refusal("gtm_outreach", { op: "draft.stage", body: "hello", ...draft })).toContain("STOP");
    await stage({ email: "someone@else.example" });
  });

  it.each([
    ["@bobx", "handle", ["handle:@bobx", "@bobx"]],
    ["stopco.example", "domain", ["domain:stopco.example"]],
    ["Eve <eve@stop.example>", "email", ["eve@stop.example"]],
  ])("saves the STOP on %s in a way an older version understands", async (target, kind, looksFor) => {
    await homou.run("gtm_inbox", { op: "stop.add", target, kind });
    const saved = homou.engine.db.prepare("SELECT digest FROM suppressions").all().map((row) => row["digest"]);
    expect(looksFor.some((text) => saved.includes(createHash("sha256").update(text).digest("hex")))).toBe(true);
  });

  it.each([
    ["kim@acme.example;"],
    ["kim@acme.example."],
    ["mailto:kim@acme.example?subject=x"],
    ["Kim (KIM@acme.example)"],
    ["kim\u200B@acme.example"],
  ])("knows a stopped address written as %j and still writes to others", async (email) => {
    const other = await stage({ email: email.replaceAll(/kim/gi, "ann") });
    expect(other["recipient_email"]).toBe("ann@acme.example");
    await homou.run("gtm_inbox", { op: "stop.add", target: "kim@acme.example" });
    expect(await refusal("gtm_outreach", { op: "draft.stage", email, body: "hello" })).toContain("STOP");
  });

  it("takes one clean address per draft and knows a handle by its profile link", async () => {
    for (const email of ["kim@acme.example, ann@acme.example", "kim", "kim@x@acme.example"]) {
      expect(await refusal("gtm_outreach", { op: "draft.stage", email, body: "hello" })).toContain("not exactly one email address");
    }
    await homou.run("gtm_inbox", { op: "stop.add", target: "https://www.linkedin.com/in/kim-lee/" });
    for (const recipient_handle of ["kim-lee", "@Kim-Lee", "linkedin.com/in/kim-lee?x=1"]) {
      expect(await refusal("gtm_outreach", { op: "draft.stage", recipient_handle, channel: "linkedin", body: "hello" })).toContain("STOP");
    }
    await stage({ recipient_handle: "kim-leeds", channel: "linkedin" });
  });

  it("brings a STOP to Homou later when Homou was closed, and stages nothing until it is there", async () => {
    homou.addContact({ id: "c-eve", firstName: "Eve", email: "eve@stop.example" });
    homou.addContact({ id: "c-ann", firstName: "Ann", email: "ann@fine.example" });
    homou.setOnline(false);
    const stop = await homou.run("gtm_inbox", { op: "ingest", from_addr: "eve@stop.example", body_text: "STOP. Do not email me again." });
    expect(stop).toMatchObject({ suppressed: true, homouBlocklistMirrored: false });
    const draft = await stage({ contact_id: "c-ann", email: "ann@fine.example" });
    homou.setOnline(true);

    const listFails = homou.engine.db.prepare("SELECT COUNT(*) AS missing FROM suppressions WHERE delivered_to_json = '[]'").get();
    expect(listFails?.["missing"]).toBe(1);
    await homou.run("gtm_outreach", { op: "draft.stage_homou", id: draft["id"] });
    expect(homou.neverEmail).toHaveLength(1);
    expect(homou.contacts.get("c-eve")).toMatchObject({ dnd: { all: true } });
    expect(homou.contacts.get("c-ann")).toMatchObject({ dnd: {} });

    homou.neverEmail.length = 0;
    await homou.run("gtm_setup", { op: "homou.connect" });
    expect(homou.neverEmail).toHaveLength(1);
  });

  it("stages nothing while Homou refuses the STOP list", async () => {
    homou.addContact({ id: "c-ann", email: "ann@fine.example" });
    homou.setOnline(false);
    await homou.run("gtm_inbox", { op: "stop.add", target: "eve@stop.example" });
    homou.setOnline(true);
    homou.neverEmail.push = () => 0;
    const draft = await stage({ contact_id: "c-ann", email: "ann@fine.example" });
    expect(await refusal("gtm_outreach", { op: "draft.stage_homou", id: draft["id"] })).toContain("not taken every STOP");
    expect(homou.approvals.size).toBe(0);
  });

  it("stops texts to the contact when the STOP came from a phone number", async () => {
    homou.addContact({ id: "c-sam", firstName: "Sam", phone: "+15550102222" });
    homou.addContact({ id: "c-ann", firstName: "Ann", phone: "+15550103333" });
    const draft = await stage({ contact_id: "c-sam", channel: "sms" });
    const waiting = (await homou.run("gtm_outreach", { op: "draft.stage_homou", id: draft["id"] }))["homouApprovalId"];
    await homou.run("gtm_inbox", { op: "ingest", from_addr: "(555) 010-2222", channel: "sms", body_text: "Stop" });
    expect(homou.contacts.get("c-sam")).toMatchObject({ dnd: { all: true } });
    expect(homou.approvals.get(String(waiting))).toMatchObject({ status: "denied" });
    homou.sayYes(waiting);
    expect(homou.sent).toEqual([]);

    const next = await stage({ contact_id: "c-sam", channel: "sms" });
    expect(await refusal("gtm_outreach", { op: "draft.stage_homou", id: next["id"] })).toContain("STOP");
    const other = await stage({ contact_id: "c-ann", channel: "sms" });
    await homou.run("gtm_outreach", { op: "draft.stage_homou", id: other["id"] });
  });

  it("never lifts do not contact, whatever address comes next", async () => {
    const pat = (await homou.run("gtm_crm", { op: "contact.upsert", name: "Pat", email: "pat@acme.example" }))["contact"] as Row;
    await homou.run("gtm_inbox", { op: "stop.add", target: "pat@acme.example" });
    const again = await homou.run("gtm_crm", { op: "contact.upsert", id: pat["id"], name: "Pat", email: "pat@new.example", restriction: "none", readiness: "ready" });
    expect(again).toMatchObject({ suppressed: true, contact: { restriction: "do_not_contact", readiness: "fenced" } });
    expect(await refusal("gtm_outreach", { op: "draft.stage", email: "pat@new.example", body: "hello" })).toContain("STOP");
    const ann = await homou.run("gtm_crm", { op: "contact.upsert", name: "Ann", email: "ann@acme.example", restriction: "none" });
    expect(ann).toMatchObject({ suppressed: false, contact: { readiness: "ready" } });
  });

  it("treats a person marked do not contact by hand like a STOP, also in an import", async () => {
    await homou.run("gtm_setup", { op: "init", name: "Two", slug: "two" });
    const draft = await stage({ workspace_id: "two", email: "rival@corp.example" });
    const items = [
      { name: "Rival", email: "rival@corp.example", restriction: "do_not_contact" },
      { name: "Ann", email: "ann@corp.example" },
    ];
    await homou.run("gtm_crm", { op: "import.json", workspace_id: "fake", items });
    expect((await homou.run("gtm_outreach", { op: "draft.list", workspace_id: "two" }))["drafts"]).toMatchObject([{ id: draft["id"], status: "paused_gate" }]);
    expect(homou.neverEmail).toHaveLength(1);
    await stage({ workspace_id: "two", email: "ann@corp.example" });
  });

  it("holds a person whose reply may be an opt-out until the reply is read", async () => {
    const ingest = { op: "ingest", from_addr: "ann@acme.example", body_text: "Not interested, thanks" };
    expect(await homou.run("gtm_inbox", ingest)).toMatchObject({ suppressed: false, message: { triage_bucket: "check_stop" } });
    await homou.run("gtm_inbox", { ...ingest, body_text: "Sent from my phone" });
    await homou.run("gtm_inbox", { ...ingest, from_addr: "+15550102222", channel: "sms" });
    await stage({ recipient_handle: "???", channel: "x" });
    await stage({ email: "bob@acme.example" });
    expect(await refusal("gtm_outreach", { op: "draft.stage", email: "ann@acme.example", body: "hello" })).toContain("may be a STOP");
    await homou.run("gtm_inbox", { op: "reply.read", thread_key: "email:ann@acme.example" });
    await stage({ email: "ann@acme.example" });
  });

  it("covers every project on this computer", async () => {
    await homou.run("gtm_setup", { op: "init", name: "Two", slug: "two" });
    await homou.run("gtm_crm", { op: "contact.upsert", workspace_id: "two", name: "Eve", email: "eve@stop.example" });
    const draft = await stage({ workspace_id: "two", email: "eve@stop.example" });
    expect(await homou.run("gtm_inbox", { op: "stop.add", workspace_id: "fake", target: "eve@stop.example" })).toMatchObject({ draftsPaused: 1 });
    const drafts = (await homou.run("gtm_outreach", { op: "draft.list", workspace_id: "two" }))["drafts"];
    expect(drafts).toMatchObject([{ id: draft["id"], status: "paused_gate" }]);
    const contacts = (await homou.run("gtm_crm", { op: "contact.list", workspace_id: "two", readiness: "fenced" }))["contacts"];
    expect(contacts).toMatchObject([{ restriction: "do_not_contact" }]);
  });

  it.each([
    [{ op: "stop.add", target: "stop.example", kind: "domain" }, ["denied", "denied"]],
    [{ op: "stop.add", target: "(555) 010-2222", kind: "phone" }, ["failed", "denied"]],
    [{ op: "ingest", from_addr: "Eve@stop.example", body_text: "Not interested" }, ["denied", "denied"]],
    [{ op: "ingest", from_addr: "(555) 010-2222", channel: "sms", homou_contact_id: "c-eve", body_text: "Not interested" }, ["denied", "denied"]],
  ])("sends nothing that waits for the same person in another project after %j", async (args, expected) => {
    homou.addContact({ id: "c-eve", firstName: "Eve", email: "eve@stop.example", phone: "+15550102222" });
    homou.addContact({ id: "c-ann", firstName: "Ann", email: "ann@fine.example" });
    await homou.run("gtm_setup", { op: "init", name: "Two", slug: "two", homou_url: "http://127.0.0.1:4747" });
    const waiting = async (contact_id: string, channel: string) => {
      const draft = await stage({ workspace_id: "two", contact_id, channel });
      return String((await homou.run("gtm_outreach", { op: "draft.stage_homou", workspace_id: "two", id: draft["id"] }))["homouApprovalId"]);
    };
    const [email, sms, other] = [await waiting("c-eve", "email"), await waiting("c-eve", "sms"), await waiting("c-ann", "email")];
    await homou.run("gtm_inbox", { workspace_id: "fake", ...args });
    for (const approval of [email, sms, other]) homou.sayYes(approval);
    expect([email, sms].map((approval) => homou.approvals.get(approval)?.["status"])).toEqual(expected);
    expect(homou.sent).toMatchObject([{ to: "ann@fine.example" }]);
  });

  it("pauses the texts to somebody who answers from the same number written another way", async () => {
    const eve = await stage({ recipient_handle: "+1 555 010 2222", channel: "sms" });
    const ann = await stage({ recipient_handle: "+1 555 010 3333", channel: "sms" });
    await homou.run("gtm_inbox", { op: "ingest", from_addr: "(555) 010-2222", channel: "sms", body_text: "Sure, call me tomorrow" });
    const drafts = (await homou.run("gtm_outreach", { op: "draft.list" }))["drafts"] as Row[];
    expect(Object.fromEntries(drafts.map((draft) => [draft["id"], draft["status"]]))).toEqual({
      [String(eve["id"])]: "paused_gate",
      [String(ann["id"])]: "pending_approval",
    });
  });
});
