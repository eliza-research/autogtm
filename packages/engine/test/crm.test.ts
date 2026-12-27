// spec/engine/index.md, "Story: Enforce outreach safety"
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { engineWithHomou } from "./fake-homou.ts";
import type { EngineWithHomou } from "./fake-homou.ts";

type Row = Record<string, unknown>;

describe("CRM records", () => {
  let homou: EngineWithHomou;

  beforeEach(async () => {
    homou = await engineWithHomou();
  });
  afterEach(() => {
    homou.close();
  });

  it("creates a record in Homou later when Homou was down the first time, and moves its references along", async () => {
    homou.setOnline(false);
    const offline = await homou.run("gtm_crm", { op: "contact.upsert", name: "Ann Lee", email: "ann@late.example" });
    expect(offline).toMatchObject({ created: true, homouDelegated: false, homouError: expect.stringContaining("unreachable") as string });
    const localId = (offline["contact"] as Row)["id"];
    await homou.run("gtm_outreach", { op: "draft.stage", contact_id: localId, body: "hello" });

    homou.setOnline(true);
    const online = await homou.run("gtm_crm", { op: "contact.upsert", name: "Ann Lee", email: "ann@late.example" });
    expect(homou.calls.map((call) => `${call.method} ${call.path}`)).toEqual(["POST /contacts"]);
    expect(online).toMatchObject({ created: false, homouDelegated: true, contact: { id: "homou-1" } });
    expect((await homou.run("gtm_outreach", { op: "draft.list" }))["drafts"]).toMatchObject([{ homou_contact_id: "homou-1" }]);
  });

  it("keeps the token of every Homou it was ever connected to", async () => {
    await homou.run("gtm_setup", { op: "homou.connect", homou_url: "https://crm.example.test", homou_token: "hm_live_other" });
    homou.calls.length = 0;
    await homou.run("gtm_setup", { op: "homou.connect", homou_url: "http://127.0.0.1:4747" });
    expect(homou.calls.length).toBeGreaterThan(0);
    expect(homou.calls.every((call) => call.authorized && call.url.startsWith("http://127.0.0.1:4747"))).toBe(true);
  });

  it("moves a deal with its pipeline kept and tells Homou the stage", async () => {
    await homou.run("gtm_crm", { op: "entry.upsert", id: "deal-1", title: "Pilot", pipeline_slug: "sales", stage: "meeting", value_cents: 900 });
    expect(homou.calls.at(-1)?.body).toMatchObject({ pipelineId: "pipe-sales", stageId: "stage-meeting", status: "open" });

    expect((await homou.engine.execute("gtm_crm", { op: "entry.set_stage", id: "deal-1" })).ok).toBe(false);
    expect((await homou.engine.execute("gtm_crm", { op: "entry.set_stage", id: "deal-2", stage: "won" })).ok).toBe(false);
    const moved = await homou.run("gtm_crm", { op: "entry.set_stage", id: "deal-1", stage: "won" });
    expect(moved["entry"]).toMatchObject({ title: "Pilot", pipeline_slug: "sales", stage: "won", value_cents: 900 });
    expect(homou.calls.at(-1)).toMatchObject({ method: "PATCH", body: { stageId: "stage-won", status: "won" } });
    expect(homou.calls.at(-1)?.body).not.toHaveProperty("valueCents");
  });

  it("fills empty fields on import, never overwrites known ones, and names the deal after the company", async () => {
    await homou.run("gtm_crm", {
      op: "contact.upsert",
      name: "Sue Park",
      email: "sue@acme.example",
      title: "CEO",
      line_level: "atl",
      linkedin_url: "https://linkedin.com/in/sue",
      readiness: "replied",
    });
    const item = { company: "Acme", domain: "acme.example", name: "Sue P.", email: "sue@acme.example", title: "CTO", pipeline_slug: "sales" };
    await homou.run("gtm_crm", { op: "import.json", items: JSON.stringify([item]) });
    await homou.run("gtm_crm", { op: "entry.set_stage", org_id: "homou-2", pipeline_slug: "sales", stage: "meeting" });
    const again = await homou.run("gtm_crm", { op: "import.json", items: [{ ...item, shoe_size: 40 }] });
    expect(again).toMatchObject({ orgsCreated: 0, contactsCreated: 0, entriesCreated: 0, ignoredFields: ["shoe_size"] });

    const book = await homou.run("gtm_crm", { op: "workbook.query", q: "acme" });
    expect(book["items"]).toMatchObject([
      {
        primaryContact: { name: "Sue Park", title: "CEO", line_level: "atl", linkedin_url: "https://linkedin.com/in/sue", readiness: "replied" },
        entries: [{ title: "Acme", stage: "meeting" }],
      },
    ]);
  });

  it("calls a contact ready only with a verified address and no open holds", async () => {
    const guessed = { op: "contact.upsert", name: "Guess", email: "g@acme.example", email_status: "inferred_only" };
    expect(await homou.run("gtm_crm", guessed)).toMatchObject({ contact: { email: null, inferred_email: "g@acme.example", readiness: "needs_email" } });
    expect(homou.calls.at(-1)?.body).not.toHaveProperty("email");

    const held = { op: "contact.upsert", name: "Held", email: "h@acme.example", holds: ["validate_catch_all"], readiness: "ready" };
    expect(await homou.run("gtm_crm", held)).toMatchObject({ contact: { readiness: "held" } });
    expect(await homou.run("gtm_crm", { ...held, holds: [] })).toMatchObject({ contact: { readiness: "ready" } });
  });

  it("links the contact Homou already has instead of making a second one, and refuses an id nobody knows", async () => {
    homou.addContact({ id: "c-zoe", firstName: "Zoe", email: "zoe@acme.example", phone: "+15550102222" });
    const saved = await homou.run("gtm_crm", { op: "contact.upsert", id: "c-zoe", name: "Zoe", title: "CTO" });
    expect(saved).toMatchObject({ homouDelegated: true, contact: { id: "c-zoe", email: "zoe@acme.example", phone: "+15550102222" } });
    expect([...homou.contacts.values()]).toMatchObject([{ email: "zoe@acme.example", custom: { title: "CTO" } }]);

    const unknown = await homou.engine.execute("gtm_crm", { op: "contact.upsert", id: "c-nobody", name: "Nobody" });
    expect(unknown.error).toContain("Leave id out to create a new one");
    expect(homou.contacts.size).toBe(1);
    const zed = await homou.run("gtm_crm", { op: "contact.upsert", name: "Zed", email: "Zed <ZED@acme.example>" });
    expect(zed).toMatchObject({ created: true, contact: { email: "zed@acme.example" } });
  });

  it("searches for domains, addresses and words with punctuation", async () => {
    await homou.run("gtm_crm", { op: "contact.upsert", name: "Foo-Bar", email: "ann@acme.example" });
    for (const query of ["ann@acme.example", "acme.example", "foo-bar", 'AND "']) {
      expect((await homou.engine.execute("gtm_crm", { op: "search", query })).ok).toBe(true);
    }
    expect((await homou.run("gtm_crm", { op: "search", query: "ann@acme.example" }))["hits"]).toHaveLength(1);
  });
});
