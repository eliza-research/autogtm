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

    expect(await refusal("gtm_outreach", { op: "draft.stage", contact_id: "c-sam", channel: "sms", body: "hello" })).toContain("STOP");
    const other = await stage({ contact_id: "c-ann", channel: "sms" });
    await homou.run("gtm_outreach", { op: "draft.stage_homou", id: other["id"] });
  });

  it("never lifts do not contact, whatever address comes next", async () => {
    const pat = (await homou.run("gtm_crm", { op: "contact.upsert", name: "Pat", email: "pat@acme.example" }))["contact"] as Row;
    await homou.run("gtm_inbox", { op: "stop.add", target: "pat@acme.example" });
    const again = await homou.run("gtm_crm", { op: "contact.upsert", id: pat["id"], name: "Pat", email: "pat@new.example", restriction: "none", readiness: "ready" });
    expect(again).toMatchObject({ suppressed: true, contact: { restriction: "do_not_contact", readiness: "fenced" } });
    expect(await refusal("gtm_outreach", { op: "draft.stage", email: "pat@new.example", body: "hello" })).toContain("STOP");
    const ann = await homou.run("gtm_crm", { op: "contact.upsert", name: "Ann", email: "ann@acme.example", email_status: "published", restriction: "none" });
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
    expect(await refusal("gtm_outreach", { op: "draft.stage", recipient_handle: "???", channel: "x", body: "hello" })).toContain("not exactly one handle");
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
    [{ op: "stop.add", target: "(555) 010-2222", kind: "phone" }, ["denied", "denied"]],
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

  it.each([
    ["whatsapp:+14155550122", "+1 415 555 0122", "+1 415 555 0144"],
    ["https://wa.me/14155550122", "+1 415 555 0122", "+1 415 555 0144"],
    ["+14155550122", "Mobile: +1 415 555 0122", "Mobile: +1 415 555 0144"],
    ["+14155550122", "Kim +1 415 555 0122", "Ann +1 415 555 0144"],
    ["https://www.linkedin.com/in/j%C3%B6rg-m%C3%BCller-1a2b", "https://www.linkedin.com/in/jörg-müller-1a2b/", "https://www.linkedin.com/in/jörg-maier-1a2b/"],
    ["https://www.linkedin.com/in/jörg-müller-1a2b", "https://www.linkedin.com/in/j%C3%B6rg-m%C3%BCller-1a2b/", "https://www.linkedin.com/in/j%C3%B6rg-maier/"],
    ["jana@bücher.example", "jana@xn--bcher-kva.example", "ina@xn--bcher-kva.example"],
    ["xn--bcher-kva.example", "jana@bücher.example", "jana@bucher.example"],
    ["kim@acme.example", "Kim <kim@acme.example>", "Ann <ann@acme.example>"],
    ["kim@acme.example", "mailto:kim@acme.example", "mailto:ann@acme.example"],
    ["acme.example", "kim@acme.example", "kim@acme-two.example"],
    ["@kimlee", "twitter: @kimlee", "twitter: @kimleeds"],
    ["@kim@social.example", "https://social.example/@kim", "https://other.example/@kim"],
  ])("knows that a STOP on %s covers %s and not %s", async (target, stopped, other) => {
    const waiting = await stage({ recipient_handle: stopped, channel: "x" });
    expect(await homou.run("gtm_inbox", { op: "stop.add", target })).toMatchObject({ draftsPaused: 1 });
    expect(await refusal("gtm_outreach", { op: "draft.stage", recipient_handle: stopped, channel: "x", body: "hello" })).toContain("STOP");
    expect((await homou.run("gtm_outreach", { op: "draft.list", status: "paused_gate" }))["drafts"]).toMatchObject([{ id: waiting["id"] }]);
    await stage({ recipient_handle: other, channel: "x" });
  });

  it("refuses a draft it cannot check, and one that is for nobody", async () => {
    for (const recipient_handle of ["Kim Lee", "@kim and @ann", "+1 415 555 0122 / +1 415 555 0144"]) {
      expect(await refusal("gtm_outreach", { op: "draft.stage", recipient_handle, channel: "x", body: "hello" })).toContain("not exactly one handle");
    }
    expect(await refusal("gtm_outreach", { op: "draft.stage", channel: "x", body: "hello" })).toContain("Say who this is for");
  });

  it.each([
    ["handle", "https://www.linkedin.com/in/ben-ray/", "https://www.linkedin.com/in/ben-ray"],
    ["phone", "+44 7911 123456", "+447911123456"],
    ["phone", "+44 7911 654 321", "+44 7911 654321"],
    ["domain", "+49 170 1234567", "+491701234567"],
    ["domain", "0170/1234567", "+49 170 1234567"],
    ["domain", "t.me/olga", "@olga"],
    ["email", "Pat <pat@stop.example>", "pat@stop.example"],
  ])("finds the %s STOP that somebody typed into an older version as %j", async (kind, typed, handle) => {
    homou.engine.db
      .prepare("INSERT INTO suppressions (digest, kind, reason, value_hint, created_by, created_at) VALUES (?, ?, 'stop', ?, 'operator', 1)")
      .run(createHash("sha256").update(`${kind}:${typed.toLowerCase()}`).digest("hex"), kind, `${typed.slice(0, 3)}***`);
    const waiting = await stage({ recipient_handle: "@somebody", channel: "x" });
    expect(await refusal("gtm_outreach", { op: "draft.stage", recipient_handle: handle, channel: "x", body: "hello" })).toContain("STOP");
    expect((await homou.run("gtm_setup", { op: "today" }))["warnings"]).toEqual([expect.stringContaining(`known as codes only: 1 (${typed.slice(0, 3)}***)`)]);
    await homou.run("gtm_inbox", { op: "stop.add", target: handle });
    expect((await homou.run("gtm_setup", { op: "today" }))["warnings"]).toEqual([]);
    expect((await homou.run("gtm_outreach", { op: "draft.list" }))["drafts"]).toMatchObject([{ id: waiting["id"], status: "pending_approval" }]);
  });

  it("keeps an edited draft on hold after a STOP or an unread possible STOP, and puts any other back in the queue", async () => {
    const [bob, eve, ann] = [await stage({ recipient_handle: "@bobx", channel: "x" }), await stage({ recipient_handle: "@evex", channel: "x" }), await stage({ recipient_handle: "@annx", channel: "x" })];
    await homou.run("gtm_inbox", { op: "stop.add", target: "@bobx" });
    await homou.run("gtm_inbox", { op: "ingest", from_addr: "@evex", channel: "x", body_text: "Not interested" });
    await homou.run("gtm_outreach", { op: "draft.hold", id: ann["id"] });
    const edit = async (draft: Row) => homou.run("gtm_outreach", { op: "draft.edit", id: draft["id"], body: "one more try" });
    expect(await edit(bob)).toMatchObject({ draft: { status: "paused_gate", body: "one more try" }, onHold: expect.stringContaining("STOP suppression") as string });
    expect(await edit(eve)).toMatchObject({ draft: { status: "paused_gate" }, onHold: expect.stringContaining("may be a STOP") as string });
    const edited = await edit(ann);
    expect(edited).toMatchObject({ draft: { status: "pending_approval" } });
    expect(edited).not.toHaveProperty("onHold");
    expect(await homou.run("gtm_setup", { op: "today" })).toMatchObject({ counts: { pendingDrafts: 1 } });
  });

  it.each([{ sms: true }, { email: true }, { call: true }, { all: true }])("counts %j in Homou as a STOP on every channel and in every project", async (dnd) => {
    await homou.run("gtm_setup", { op: "init", name: "Two", slug: "two", homou_url: "http://127.0.0.1:4747" });
    const save = async (name: string, address: string) =>
      (await homou.run("gtm_crm", { op: "contact.upsert", workspace_id: "fake", name, email: address, email_status: "published", linkedin_url: `https://www.linkedin.com/in/${name.toLowerCase()}-x` }))["contact"] as Row;
    const [kim, ann] = [await save("Kim", "kim@acme.example"), await save("Ann", "ann@acme.example")];
    const waiting = await stage({ workspace_id: "fake", contact_id: kim["id"], channel: "linkedin" });
    const elsewhere = await stage({ workspace_id: "two", email: "kim@acme.example" });
    Object.assign(homou.contacts.get(String(kim["id"])) ?? {}, { dnd });

    const today = await homou.run("gtm_setup", { op: "today", workspace_id: "fake" });
    expect(today).toMatchObject({ warnings: [expect.stringContaining("New contacts with do not disturb in Homou: 1")], counts: { pendingDrafts: 0 } });
    expect((await homou.run("gtm_setup", { op: "today", workspace_id: "fake" }))["warnings"]).toEqual([]);
    for (const [workspace_id, draft] of [["fake", waiting], ["two", elsewhere]] as const) {
      expect((await homou.run("gtm_outreach", { op: "draft.list", workspace_id }))["drafts"]).toMatchObject([{ id: draft["id"], status: "paused_gate" }]);
    }
    expect(await refusal("gtm_outreach", { op: "draft.stage", workspace_id: "fake", recipient_handle: "kim-x", channel: "linkedin", body: "hello" })).toContain("STOP");
    const text = await stage({ workspace_id: "fake", contact_id: ann["id"], subject: "Hi" });
    homou.sayYes((await homou.run("gtm_outreach", { op: "draft.stage_homou", workspace_id: "fake", id: text["id"] }))["homouApprovalId"]);
    expect(homou.sent).toMatchObject([{ to: "ann@acme.example" }]);
  });

  it.each([
    [{ op: "stop.add", target: "kim@acme.example" }],
    [{ op: "ingest", from_addr: "+1 415 555 0122", channel: "sms", body_text: "STOP" }],
    [{ op: "ingest", from_addr: "kim.private@mail.example", contact_id: "c-kim", body_text: "STOP" }],
  ])("leaves the setting of a person who only turned off texts in Homou alone, until %j", async (stop: Row) => {
    homou.addContact({ id: "c-kim", firstName: "Kim", email: "kim@acme.example", phone: "+14155550122", dnd: { sms: true } });
    homou.addContact({ id: "c-ann", firstName: "Ann", email: "ann@acme.example", dnd: { call: true } });
    const readSettings = () => ["c-kim", "c-ann"].map((id) => homou.contacts.get(id)?.["dnd"]);
    for (let day = 0; day < 2; day += 1) await homou.run("gtm_setup", { op: "today" });
    expect(await refusal("gtm_outreach", { op: "draft.stage", contact_id: "c-kim", body: "hello" })).toContain("STOP");
    expect(homou.neverEmail).toEqual([]);
    expect(readSettings()).toEqual([{ sms: true }, { call: true }]);

    await homou.run("gtm_inbox", stop);
    expect(readSettings()).toEqual([{ sms: true, all: true }, { call: true }]);
    expect(homou.neverEmail.map((entry) => entry["digest"])).not.toContain(createHash("sha256").update("ann@acme.example").digest("hex"));
  });

  it("asks Homou before it drafts to a contact it only knows from there", async () => {
    homou.addContact({ id: "c-kim", firstName: "Kim", email: "kim@acme.example", dnd: { sms: true } });
    homou.addContact({ id: "c-ann", firstName: "Ann", email: "ann@acme.example" });
    expect(await refusal("gtm_outreach", { op: "draft.stage", contact_id: "c-kim", channel: "linkedin", body: "hello" })).toContain("STOP");
    expect(await refusal("gtm_outreach", { op: "draft.stage", email: "kim@acme.example", body: "hello" })).toContain("STOP");
    await stage({ contact_id: "c-ann", channel: "linkedin" });
  });

  it.each([
    [{ op: "ingest", from_addr: "kim.private@mail.example", body_text: "STOP. Never write to me again." }],
    [{ op: "ingest", from_addr: "+1 415 555 0122", channel: "sms", body_text: "STOP" }],
  ])("closes every saved address of the person in every project after %j, and leaves the colleague at the same desk alone", async (args: Row) => {
    await homou.run("gtm_setup", { op: "init", name: "Two", slug: "two", homou_url: "http://127.0.0.1:4747" });
    const save = async (workspace_id: string, name: string, more: Row) =>
      ((await homou.run("gtm_crm", { op: "contact.upsert", workspace_id, name, ...more }))["contact"] as Row)["id"];
    const kim = await save("fake", "Kim Lee", { email: "kim@acme.example", phone: "+14155550122", x_handle: "@kimlee" });
    const desk = { op: "contact.upsert", workspace_id: "two", phone: args["channel"] ? "+14155550199" : "+14155550122" };
    const again = await save("two", "Kim Lee", { email: "kim@acme.example" });
    const byPhone = await save("two", "Kim Lee", { phone: "+14155550122" });
    const ann = await save("two", "Ann Ray", { ...desk, email: "ann@acme.example", email_status: "published" });
    await homou.run("gtm_inbox", { workspace_id: "fake", ...args, contact_id: args["channel"] ? undefined : kim });
    for (const recipient of [{ contact_id: again }, { contact_id: byPhone, channel: "sms" }, { email: "kim@acme.example" }, { recipient_handle: "@kimlee", channel: "x" }]) {
      expect(await refusal("gtm_outreach", { op: "draft.stage", workspace_id: "two", body: "hello", ...recipient })).toContain("STOP");
    }
    const draft = await stage({ workspace_id: "two", contact_id: ann, subject: "Hi" });
    homou.sayYes((await homou.run("gtm_outreach", { op: "draft.stage_homou", workspace_id: "two", id: draft["id"] }))["homouApprovalId"]);
    expect(homou.sent).toMatchObject([{ to: "ann@acme.example" }]);
  });

  it("holds the person in every project when a possible opt-out comes from another address of theirs", async () => {
    await homou.run("gtm_setup", { op: "init", name: "Two", slug: "two" });
    const save = async (workspace_id: string, name: string, email: string) =>
      ((await homou.run("gtm_crm", { op: "contact.upsert", workspace_id, name, email }))["contact"] as Row)["id"];
    const kim = await save("fake", "Kim Lee", "kim@acme.example");
    const again = await save("two", "Kim Lee", "kim@acme.example");
    const ann = await save("two", "Ann Ray", "ann@acme.example");
    await homou.run("gtm_inbox", { op: "ingest", workspace_id: "fake", from_addr: "kim.private@mail.example", contact_id: kim, body_text: "Not interested" });
    expect(await refusal("gtm_outreach", { op: "draft.stage", workspace_id: "two", contact_id: again, body: "hello" })).toContain("may be a STOP");
    await stage({ workspace_id: "two", contact_id: ann });
  });

  it("switches do not disturb on for a stopped person who is saved in Homou later", async () => {
    await homou.run("gtm_inbox", { op: "ingest", from_addr: "+14155550144", channel: "sms", body_text: "STOP" });
    homou.addContact({ id: "c-zoe", firstName: "Zoe", phone: "+14155550144" });
    homou.addContact({ id: "c-ann", firstName: "Ann", phone: "+14155550188" });
    await homou.run("gtm_setup", { op: "today" });
    expect([homou.contacts.get("c-zoe")?.["dnd"], homou.contacts.get("c-ann")?.["dnd"]]).toEqual([{ all: true }, {}]);

    const text = await stage({ contact_id: "c-ann", channel: "sms" });
    const waiting = (await homou.run("gtm_outreach", { op: "draft.stage_homou", id: text["id"] }))["homouApprovalId"];
    await homou.run("homou_call", { method: "PATCH", path: "/contacts/c-ann", body: { phone: "+1 (415) 555-0144" } });
    homou.sayYes(waiting);
    expect(homou.sent).toEqual([]);
    const made = (await homou.run("homou_call", { method: "POST", path: "/contacts", body: { firstName: "Zoe", additionalPhones: ["4155550144"] } }))["result"];
    expect(made).toMatchObject({ dnd: { all: true } });
    const other = (await homou.run("homou_call", { method: "POST", path: "/contacts", body: { firstName: "Bob", phone: "+14155550177" } }))["result"];
    expect(other).toMatchObject({ dnd: {} });
  });

  it("does not draft from the comment of somebody who said STOP later", async () => {
    for (const module of ["content", "signals"]) await homou.run("gtm_setup", { op: "modules.enable", module });
    const promote = async (handle: string) => ((await homou.run("gtm_content", { op: "engager.promote", handle }))["signal"] as Row)["id"];
    const [bob, ann] = [await promote("@bobx"), await promote("@annx")];
    await homou.run("gtm_inbox", { op: "stop.add", target: "@bobx" });
    expect(await refusal("gtm_signals", { op: "stage_draft", signal_id: bob, channel: "x", body: "hey" })).toContain("STOP");
    expect(await homou.run("gtm_signals", { op: "stage_draft", signal_id: ann, channel: "x", body: "hey" })).toMatchObject({ draft: { recipient_handle: "@annx" } });
    const nobody = ((await homou.run("gtm_signals", { op: "record", summary: "GPU prices rise" }))["signal"] as Row)["id"];
    expect(await refusal("gtm_signals", { op: "stage_draft", signal_id: nobody, channel: "x", body: "hey" })).toContain("Say who this is for");
  });
});
