// spec/engine/index.md, "Story: Run free-first enrichment within budget"
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { engineWithHomou } from "./fake-homou.ts";
import type { EngineWithHomou } from "./fake-homou.ts";

type Row = Record<string, unknown>;

describe("Published addresses only, never guessed", () => {
  let homou: EngineWithHomou;

  beforeEach(async () => {
    homou = await engineWithHomou();
  });
  afterEach(() => {
    homou.close();
  });

  const ann = { name: "Ann Lee", email: "ann@acme.example" };
  const save = async (args: Row) => (await homou.run("gtm_crm", { op: "contact.upsert", ...args }))["contact"] as Row;
  const enrich = async (contact_id: unknown, fields: Row, more: Row = {}) => homou.run("gtm_enrich", { op: "run", tier: "AgentResearch", contact_id, fields, ...more });
  const inHomou = (id: unknown) => homou.contacts.get(String(id)) ?? {};
  const stage = async (args: Row) =>
    (await homou.run("gtm_outreach", { op: "draft.stage", subject: "Hi", body: "hello", stage_homou: true, ...args }))["homouStage"] as Row;
  const paid = { tier: "ByokApi", provider: "hunter", free_exhausted: true, previewed: true };

  it.each([undefined, "unknown", "guessed", "inferred", "unverified", "pattern", "Inferred_only", "inferred_only", "bounced"])(
    "keeps an address with the status %j out of Homou's email field and writes to nobody there",
    async (email_status) => {
      const contact = await save({ ...ann, email_status });
      expect(contact).toMatchObject({ email: null, inferred_email: ann.email, email_status: email_status ?? "unknown", readiness: "needs_email" });
      expect(inHomou(contact["id"])["email"] ?? null).toBeNull();
      expect(await stage({ contact_id: contact["id"] })).toMatchObject({ staged: false, error: expect.stringContaining("only a guess") as string });
      expect(homou.approvals.size).toBe(0);
    },
  );

  it.each(["published", "vendor_verified"])("writes to an address with the status %s", async (email_status) => {
    const contact = await save({ ...ann, email_status });
    expect(contact).toMatchObject({ email: ann.email, inferred_email: null, readiness: "ready" });
    homou.sayYes((await stage({ contact_id: contact["id"] }))["homouApprovalId"]);
    expect(homou.sent).toMatchObject([{ to: ann.email }]);
  });

  it("says after an import which addresses miss their source, and takes it from a second import", async () => {
    const items = [{ ...ann, title: "CTO" }, { name: "Bob Ray", email: "bob@acme.example", email_status: "published" }];
    expect(await homou.run("gtm_crm", { op: "import.json", items })).toMatchObject({ contactsCreated: 2, emailNote: expect.stringContaining("Addresses without email_status: 1.") as string });
    const readiness = async () => ((await homou.run("gtm_crm", { op: "contact.list", readiness: "ready" }))["contacts"] as Row[]).map((contact) => contact["name"]);
    expect(await readiness()).toEqual(["Bob Ray"]);

    const again = await homou.run("gtm_crm", { op: "import.json", items: [{ ...ann, title: "CEO", email_status: "published" }] });
    expect(again).toMatchObject({ contactsCreated: 0 });
    expect(again).not.toHaveProperty("emailNote");
    expect(await readiness()).toEqual(expect.arrayContaining(["Ann Lee", "Bob Ray"]));
    expect([...homou.contacts.values()].map((contact) => contact["email"])).toEqual(expect.arrayContaining([ann.email, "bob@acme.example"]));
    await homou.run("gtm_crm", { op: "import.json", items: [{ ...ann, email_status: "inferred_only" }] });
    expect(await readiness()).toHaveLength(2);
  });

  it.each([{}, paid])("does not call an address checked that a run found without a status (%j)", async (more) => {
    const contact = await save({ name: "Ann Lee" });
    const found = await enrich(contact["id"], { email: ann.email }, more);
    expect(found).toMatchObject({ contact: { email: null, inferred_email: ann.email, email_status: "unknown", readiness: "needs_email" }, emailNote: expect.stringContaining(ann.email) as string });
    expect(inHomou(contact["id"])["email"] ?? null).toBeNull();
    expect(await enrich(contact["id"], { email_status: "published" }, more)).toMatchObject({ contact: { email: ann.email, readiness: "ready" } });
    expect(inHomou(contact["id"])).toMatchObject({ email: ann.email });
  });

  it.each([
    ["contact.upsert", async (id: unknown) => save({ id, ...ann, email_status: "inferred_only" })],
    ["contact.upsert without the address", async (id: unknown) => save({ id, name: ann.name, email_status: "inferred_only" })],
    ["enrich run", async (id: unknown) => enrich(id, { email: ann.email, email_status: "inferred_only" })],
    ["enrich run that finds it dead", async (id: unknown) => enrich(id, { email_status: "bounced" })],
  ])("takes an address back out of Homou once %s says that it is only a guess", async (_name, correct) => {
    const contact = await save({ ...ann, email_status: "published" });
    expect(inHomou(contact["id"])).toMatchObject({ email: ann.email });
    await correct(contact["id"]);
    expect(inHomou(contact["id"])["email"]).toBeNull();
    expect((await homou.run("gtm_crm", { op: "contact.list", readiness: "needs_email" }))["contacts"]).toMatchObject([{ email: null, inferred_email: ann.email }]);
    expect(await stage({ contact_id: contact["id"], email: ann.email })).toMatchObject({ staged: false });
  });

  it("does not write to a guess that an older version left in Homou, and leaves the address a person typed there", async () => {
    const left = homou.addContact({ id: "c-ann", firstName: "Ann", email: ann.email, custom: { gtm_email_status: "inferred_only", gtm_inferred_email: ann.email } });
    expect(await stage({ contact_id: "c-ann" })).toMatchObject({ staged: false, error: expect.stringContaining("only a guess") as string });
    expect((await homou.engine.execute("homou_call", { method: "POST", path: "/ai/approvals", body: { tool: "send_email", args: { contactId: "c-ann", subject: "Hi", body: "hello" } } })).error).toContain("only a guess");
    await save({ id: "c-ann", name: "Ann Lee", title: "CTO" });
    expect(left["email"]).toBeNull();

    const bea = await save({ name: "Bea", email: "bea@acme.example", email_status: "published" });
    homou.engine.db.exec("UPDATE entity_links SET metadata_json = json_set(metadata_json, '$.email_status', 'guessed') WHERE local_key = 'bea@acme.example'");
    expect(await stage({ contact_id: bea["id"] })).toMatchObject({ staged: false, error: expect.stringContaining("only a guess") as string });
    await save({ id: bea["id"], name: "Bea", title: "CFO" });
    expect(inHomou(bea["id"])["email"]).toBeNull();

    Object.assign(left, { email: "ann.lee@acme.example" });
    await save({ id: "c-ann", name: "Ann Lee", title: "CEO" });
    expect(left["email"]).toBe("ann.lee@acme.example");
    expect(await stage({ contact_id: "c-ann" })).toMatchObject({ staged: true });
  });

  it("writes to a contact that lives in Homou, whatever AutoGTM saves about them later", async () => {
    homou.addContact({ id: "c-ann", firstName: "Ann", email: ann.email });
    await save({ id: "c-ann", name: "Ann Lee", title: "CTO" });
    await enrich("c-ann", { email: ann.email });
    homou.addContact({ id: "c-bob", firstName: "Bob", email: "bob@acme.example" });
    await enrich("c-bob", { email: "bob@acme.example" });
    await enrich("c-bob", { email: "b.ray@acme.example", email_status: "inferred_only" });
    for (const [contact_id, email] of [["c-ann", ann.email], ["c-bob", "bob@acme.example"]]) {
      expect(inHomou(contact_id)["email"]).toBe(email);
      expect(await stage({ contact_id })).toMatchObject({ staged: true });
    }
  });

  it("keeps the published address when somebody guesses another one", async () => {
    const contact = await save({ ...ann, email_status: "published" });
    await save({ id: contact["id"], name: ann.name, email: "a.lee@acme.example", email_status: "inferred_only" });
    expect(await save({ id: contact["id"], name: ann.name, email: "al@acme.example" })).toMatchObject({ email: ann.email, inferred_email: "al@acme.example", email_status: "published", readiness: "ready" });
    expect(await save({ id: contact["id"], name: ann.name, email: "lee@acme.example", email_status: "published" })).toMatchObject({ email: "lee@acme.example", readiness: "ready" });
    expect(inHomou(contact["id"])).toMatchObject({ email: "lee@acme.example" });
  });

  it.each(["unknown", "bounced"])("counts an address that an older version kept as %s as a guess, until somebody names its source", async (word) => {
    const approval = { method: "POST", path: "/ai/approvals", body: { tool: "send_email", args: { contactId: "c-cy", subject: "Hi", body: "hello" } } };
    const bea = await save({ name: "Bea", email: "bea@acme.example", email_status: "published" });
    const waiting = String((await stage({ contact_id: bea["id"] }))["homouApprovalId"]);
    homou.engine.db.prepare("UPDATE entity_links SET metadata_json = json_set(metadata_json, '$.email_status', ?) WHERE local_kind = 'contact'").run(word);
    Object.assign(inHomou(bea["id"]), { custom: { gtm_email_status: word } });
    homou.addContact({ id: "c-cy", firstName: "Cy", email: "cy@acme.example", custom: { gtm_email_status: word } });

    await homou.run("gtm_setup", { op: "today" });
    expect(homou.approvals.get(waiting)).toMatchObject({ status: "denied" });
    for (const contact_id of [bea["id"], "c-cy"]) expect(await stage({ contact_id })).toMatchObject({ staged: false, error: expect.stringContaining("only a guess") as string });
    expect((await homou.engine.execute("homou_call", approval)).error).toContain("only a guess");

    for (const [id, name] of [[bea["id"], "Bea"], ["c-cy", "Cy"]]) {
      await save({ id, name, email_status: "published" });
      expect(await stage({ contact_id: id })).toMatchObject({ staged: true });
    }
  });

  it("writes to the address a person typed into Homou for somebody saved without one, here and on a second computer", async () => {
    const [amy, bob] = [await save({ name: "Amy Lee", holds: ["find_email"] }), await save({ name: "Bob Ray" })];
    homou.engine.db.prepare("UPDATE entity_links SET metadata_json = json_set(metadata_json, '$.email_status', 'unknown') WHERE homou_id = ?").run(String(bob["id"]));
    Object.assign(inHomou(bob["id"]), { custom: { gtm_email_status: "unknown" } });
    Object.assign(inHomou(amy["id"]), { email: "amy@acme.example" });
    Object.assign(inHomou(bob["id"]), { email: "bob@acme.example" });
    for (const contact_id of [amy["id"], bob["id"]]) expect(await stage({ contact_id })).toMatchObject({ staged: true });

    homou.addContact({ id: "c-cy", firstName: "Cy", email: "cy@acme.example" });
    await save({ id: "c-cy", name: "Cy", title: "CTO" });
    homou.engine.db.exec("DELETE FROM entity_links WHERE local_kind = 'contact'");
    for (const contact_id of [amy["id"], "c-cy"]) {
      expect(inHomou(contact_id)["custom"]).not.toHaveProperty("gtm_email_status");
      expect(await stage({ contact_id })).toMatchObject({ staged: true });
    }
  });

  it("never takes a leftover guess for a published address when the published one is gone from Homou", async () => {
    homou.addContact({ id: "c-ann", firstName: "Ann", email: null, custom: { gtm_email_status: "published", gtm_inferred_email: "a.lee@acme.example" } });
    expect(await save({ id: "c-ann", name: "Ann Lee" })).toMatchObject({ email: null, inferred_email: "a.lee@acme.example", email_status: "unknown", readiness: "needs_email" });
  });

  it.each([
    ["contact.upsert", async (id: unknown) => homou.run("gtm_crm", { op: "contact.upsert", id, name: ann.name, email: "ann@new.example" })],
    ["enrich run", async (id: unknown) => enrich(id, { email: "ann@new.example" })],
  ])("says when %s did not take over a new address, and says nothing when it did", async (_name, change) => {
    const contact = await save({ ...ann, email_status: "published" });
    const kept = await change(contact["id"]);
    expect(kept).toMatchObject({ contact: { email: ann.email, readiness: "ready" }, emailNote: expect.stringMatching(/^ann@acme\.example stays the address.*ann@new\.example .*is not used/) as string });
    expect(await enrich(contact["id"], { email: ann.email.toUpperCase() })).not.toHaveProperty("emailNote");
    expect(await enrich(contact["id"], { email: "ann@new.example", email_status: "published" })).not.toHaveProperty("emailNote");
    expect(inHomou(contact["id"])).toMatchObject({ email: "ann@new.example" });
  });

  it("says after an import that an old address was not taken over", async () => {
    const contact = await save({ ...ann, email_status: "published" });
    await save({ id: contact["id"], name: ann.name, email: "ann@new.example", email_status: "published" });
    for (const overwrite of [false, true]) {
      expect(await homou.run("gtm_crm", { op: "import.json", overwrite, items: [ann] })).toMatchObject({ contactsCreated: 0, emailNote: expect.stringContaining("Addresses without email_status: 1.") as string });
      expect(inHomou(contact["id"])).toMatchObject({ email: "ann@new.example" });
    }
  });

  it("mails nobody on hold whatever their readiness says, not even when only Homou knows the hold", async () => {
    const holds = ["conflict_check"];
    homou.addContact({ id: "c-ann", firstName: "Ann", email: ann.email });
    homou.addContact({ id: "c-cy", firstName: "Cy", email: "cy@acme.example", custom: { gtm_holds: holds, gtm_readiness: "held" } });
    const bob = await save({ name: "Bob Ray", email: "bob@acme.example", email_status: "published", holds, readiness: "needs_fresh_check" });
    expect(await save({ id: "c-ann", name: ann.name, holds })).toMatchObject({ readiness: "needs_email" });
    const onHold = { staged: false, error: expect.stringContaining("on hold (conflict_check)") as string };
    for (const contact_id of ["c-ann", bob["id"], "c-cy"]) expect(await stage({ contact_id })).toMatchObject(onHold);
    await enrich("c-cy", { email: "cy@acme.example" });
    expect(await save({ id: "c-cy", name: "Cy", title: "CTO" })).toMatchObject({ holds });
    expect(inHomou("c-cy")["custom"]).toMatchObject({ gtm_holds: holds });
    expect(await stage({ contact_id: "c-cy" })).toMatchObject(onHold);

    const madeUp = await homou.engine.execute("gtm_outreach", { op: "draft.stage", contact_id: bob["id"], body: "hello", sequence_key: "reply:made-up", stage_homou: true });
    expect(madeUp.error).toContain("reply.stage");
    await homou.run("gtm_inbox", { op: "ingest", from_addr: "bob@acme.example", contact_id: bob["id"], body_text: "Tell me more" });
    const answer = (await homou.run("gtm_inbox", { op: "reply.stage", thread_key: "email:bob@acme.example", body: "Sure" }))["draft"] as Row;
    homou.sayYes((await homou.run("gtm_outreach", { op: "draft.stage_homou", id: answer["id"] }))["homouApprovalId"]);
    expect(homou.sent).toMatchObject([{ to: "bob@acme.example", body: "Sure" }]);
    await save({ id: "c-ann", name: ann.name, holds: [] });
    expect(await stage({ contact_id: "c-ann" })).toMatchObject({ staged: true });
  });

  it("keeps the hold of somebody whom an older version copied without it, until it is lifted by name", async () => {
    const dee = await save({ name: "Dee Fox", email: "dee@acme.example", email_status: "published", holds: ["needs_ir_review"] });
    homou.engine.db.exec("UPDATE entity_links SET metadata_json = json_remove(metadata_json, '$.holds') WHERE local_kind = 'contact'");
    await save({ id: dee["id"], name: "Dee Fox", title: "CFO" });
    await enrich(dee["id"], { line_level: "atl" });
    expect(inHomou(dee["id"])).toMatchObject({ custom: { gtm_holds: ["needs_ir_review"], title: "CFO", gtm_line_level: "atl" } });
    expect(await stage({ contact_id: dee["id"] })).toMatchObject({ staged: false, error: expect.stringContaining("on hold (needs_ir_review)") as string });
    await save({ id: dee["id"], name: "Dee Fox", holds: [] });
    expect(inHomou(dee["id"])).toMatchObject({ custom: { gtm_holds: [] } });
    expect(await stage({ contact_id: dee["id"] })).toMatchObject({ staged: true });
  });

  it("goes on by itself once the address it was missing is saved, and keeps every other hold", async () => {
    const saveTwice = async (name: string, holds: string[], more: Row) => save({ id: (await save({ name, holds }))["id"], name, ...more });
    const bob = await saveTwice("Bob Ray", ["find_email", "conflict_check"], { email: "bob@acme.example", email_status: "published" });
    expect(bob).toMatchObject({ holds: ["conflict_check"], readiness: "held" });
    expect(await saveTwice("Cy Oh", ["find_email"], { email: "cy@acme.example" })).toMatchObject({ holds: ["find_email"], readiness: "needs_email" });
    expect(await saveTwice("Dee Fox", [], { email: "dee@acme.example", email_status: "published", holds: ["find_email"] })).toMatchObject({ holds: ["find_email"], readiness: "held" });
    const found = await saveTwice("Ann Lee", ["find_email"], { email: ann.email, email_status: "published" });
    expect(found).toMatchObject({ holds: [], readiness: "ready" });
    expect(await stage({ contact_id: found["id"] })).toMatchObject({ staged: true });
  });

  it("mails nobody whose hold is open, still texts them, and goes on once the hold is cleared", async () => {
    const contact = await save({ ...ann, email_status: "vendor_verified", phone: "+14155550122", holds: ["validate_catch_all"] });
    expect(await stage({ contact_id: contact["id"] })).toMatchObject({ staged: false, error: expect.stringContaining("on hold (validate_catch_all)") as string });
    expect(await stage({ contact_id: contact["id"], channel: "sms" })).toMatchObject({ staged: true });
    await save({ id: contact["id"], name: ann.name, holds: [] });
    expect(await stage({ contact_id: contact["id"] })).toMatchObject({ staged: true });
  });

  it("lifts an address hold only when the save brings or confirms the address", async () => {
    const published = { ...ann, email_status: "published" };
    const id = (await save({ ...published, holds: ["verify_email"] }))["id"];
    expect(await save({ id, name: ann.name, title: "CTO" })).toMatchObject({ holds: ["verify_email"], readiness: "held" });
    await homou.run("gtm_crm", { op: "import.json", items: [published] });
    expect(await save({ id, ...published })).toMatchObject({ holds: ["verify_email"] });
    expect(await stage({ contact_id: id })).toMatchObject({ staged: false, error: expect.stringContaining("on hold (verify_email)") as string });
    expect(await save({ id, name: ann.name, email: "ann.lee@acme.example", email_status: "published" })).toMatchObject({ holds: [], readiness: "ready" });
  });

  it("takes back a waiting text when the person is put on hold, but not an answer to them", async () => {
    const id = (await save({ ...ann, email_status: "published" }))["id"];
    await homou.run("gtm_inbox", { op: "ingest", from_addr: ann.email, body_text: "What does it cost?" });
    const answer = (await homou.run("gtm_inbox", { op: "reply.stage", thread_key: `email:${ann.email}`, body: "It is free." }))["draft"] as Row;
    const sentOn = await homou.run("gtm_outreach", { op: "draft.stage_homou", id: answer["id"] });
    const cold = await stage({ contact_id: id });
    expect(cold["staged"]).toBe(true);
    await save({ id, name: ann.name, holds: ["conflict_check"] });
    expect(homou.approvals.get(String(cold["homouApprovalId"]))?.["status"]).toBe("denied");
    expect(homou.approvals.get(String(sentOn["homouApprovalId"]))?.["status"]).toBe("pending");
  });

  it("counts a hold that a teammate set in Homou for a person who is saved here too", async () => {
    const id = String((await save({ ...ann, email_status: "published" }))["id"]);
    homou.addContact({ ...inHomou(id), id, custom: { ...((inHomou(id)["custom"] ?? {}) as Row), gtm_holds: ["conflict_check"] } });
    expect(await stage({ contact_id: id })).toMatchObject({ staged: false, error: expect.stringContaining("on hold (conflict_check)") as string });
  });

  it("refuses holds that are no list, times in seconds and unreadable numbers in an import", async () => {
    const id = (await save({ ...ann, email_status: "published", holds: ["conflict_check"] }))["id"];
    const call = async (tool: Parameters<EngineWithHomou["run"]>[0], args: Row) => homou.run(tool, args).then(JSON.stringify, String);
    expect(await call("gtm_crm", { op: "contact.upsert", id, name: ann.name, holds: "stale_source" })).toContain("holds must be a list");
    expect(await save({ id, name: ann.name, holds: '["conflict_check"]' })).toMatchObject({ holds: ["conflict_check"] });
    expect(await call("gtm_outreach", { op: "draft.stage", contact_id: id, subject: "Hi", body: "hello", scheduled_for: 1_893_456_000 })).toContain("not in seconds");
    const items = [{ org_name: "Acme", name: "Deal", value_cents: "12,500" }];
    expect(await call("gtm_crm", { op: "import.json", items })).toContain("Row 1: value_cents must be a number");
  });
});
