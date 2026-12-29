// spec/engine/index.md, "Story: Enforce outreach safety"
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { engineWithHomou } from "./fake-homou.ts";
import type { EngineWithHomou } from "./fake-homou.ts";

type Row = Record<string, unknown>;

describe("Replies", () => {
  let homou: EngineWithHomou;

  beforeEach(async () => {
    homou = await engineWithHomou();
  });
  afterEach(() => {
    homou.close();
  });

  const stage = async (args: Row) => (await homou.run("gtm_outreach", { op: "draft.stage", subject: "Hi", body: "hello", ...args }))["draft"] as Row;
  const ingest = async (args: Row) => homou.run("gtm_inbox", { op: "ingest", ...args });
  const readDrafts = async () => (await homou.run("gtm_outreach", { op: "draft.list" }))["drafts"] as Row[];
  const readThreads = async () => (await homou.run("gtm_inbox", { op: "list" }))["messages"] as Row[];
  const refusal = async (tool: Parameters<EngineWithHomou["run"]>[0], args: Row) => {
    const res = await homou.engine.execute(tool, args);
    expect(res.ok).toBe(false);
    return res.error ?? "";
  };

  it.each([
    [{ triage_bucket: "stop" }, "stop"],
    [{ triage_bucket: "Unsubscribe" }, "unsubscribe"],
    [{ triage_bucket: "bounce_hard" }, "bounce_hard"],
    [{ triage_bucket: "unsubscribed" }, "unsubscribe"],
    [{ triage_bucket: "opt_out" }, "unsubscribe"],
    [{ triage_bucket: "Opt-out" }, "unsubscribe"],
    [{ triage_bucket: "do_not_contact" }, "do_not_contact"],
    [{ triage_bucket: "gdpr_forget" }, "gdpr_forget"],
    [{ triage_bucket: "competitor_conflict" }, "competitor_conflict"],
    [{ thread_status: "closed_stop" }, "stop"],
    [{ triage_bucket: "stop", reply_kind: "LiveReply" }, "stop"],
    [{ reply_kind: "StopSignal" }, "stop"],
  ])("records a STOP when the caller files the reply as %j", async (label, reason) => {
    homou.addContact({ id: "c-ann", firstName: "Ann", email: "ann@acme.example" });
    await stage({ contact_id: "c-ann", email: "ann@acme.example" });
    const reply = await ingest({ from_addr: "ann@acme.example", contact_id: "c-ann", body_text: "We are good here.", ...label });
    expect(reply).toMatchObject({ suppressed: true, draftsPaused: 1, message: { event_type: "stop", thread_status: "closed_stop" } });
    expect(await refusal("gtm_outreach", { op: "draft.stage", email: "ann@acme.example", body: "hello" })).toContain("STOP");
    expect(homou.contacts.get("c-ann")).toMatchObject({ dnd: { all: true } });
    expect(homou.engine.db.prepare("SELECT reason FROM suppressions WHERE alias_of IS NULL").all()).toEqual([{ reason }]);
  });

  it.each(["stop", "STOP", "live_reply"])("refuses the reply_kind %j and saves nothing", async (reply_kind) => {
    expect(await refusal("gtm_inbox", { op: "ingest", from_addr: "ann@acme.example", body_text: "We are good here.", reply_kind })).toContain("Nothing was saved");
    expect(await readThreads()).toEqual([]);
  });

  it.each([{}, { reply_kind: "LiveReply" }, { triage_bucket: "positive" }, { triage_bucket: "price", thread_status: "hot" }, { triage_bucket: "not_interested" }])(
    "keeps an ordinary answer filed as %j open for an answer",
    async (label) => {
      expect(await ingest({ from_addr: "ann@acme.example", body_text: "What does it cost?", ...label })).toMatchObject({ suppressed: false, message: { thread_status: "hot", check_stop: false } });
      await stage({ email: "ann@acme.example" });
    },
  );

  it.each([
    "Mail Delivery Subsystem <MAILER-DAEMON@googlemail.example>",
    "postmaster@acme.example",
    "MicrosoftExchange329e71ec88ae4615bbc36ab6ce41109e@acme.example",
  ])("takes a delivery report from %s for no reply, and stops the address once it is named", async (from_addr) => {
    const report = { op: "ingest", from_addr, subject: "Delivery Status Notification (Failure)", body_text: "Address not found: bea@acme.example" };
    for (const more of [{}, { triage_bucket: "bounce_hard" }]) expect(await refusal("gtm_inbox", { ...report, ...more })).toContain("bounce_hard");
    expect(await readThreads()).toEqual([]);
    await stage({ email: "bea@acme.example" });
    await homou.run("gtm_inbox", { op: "stop.add", target: "bea@acme.example", reason: "bounce_hard" });
    expect(await refusal("gtm_outreach", { op: "draft.stage", email: "bea@acme.example", body: "hello" })).toContain("STOP");
    expect(await ingest({ from_addr: "post@acme.example", body_text: "Mail delivery works for us, tell me more" })).toMatchObject({ message: { thread_status: "hot" } });
  });

  it("pauses the whole company when a colleague answers whom nobody saved", async () => {
    const saveCompany = async (name: string, domain: string) => ((await homou.run("gtm_crm", { op: "org.upsert", name, domain }))["org"] as Row)["id"];
    const [otis, other] = [await saveCompany("Otis", "otis.example"), await saveCompany("Other", "other.example")];
    const [elena, zoe] = [await stage({ email: "elena@otis.example" }), await stage({ org_id: other, email: "zoe@other.example" })];
    const readStatus = async () => {
      const drafts = await readDrafts();
      return [elena, zoe].map((draft) => drafts.find((saved) => saved["id"] === draft["id"])?.["status"]);
    };
    expect(await ingest({ from_addr: "pat@mail.example", body_text: "Tell me more" })).toMatchObject({ draftsPaused: 0, message: { homou_company_id: null } });
    expect(await readStatus()).toEqual(["pending_approval", "pending_approval"]);
    expect(await ingest({ from_addr: "Pat <pat@otis.example>", body_text: "Tell me more" })).toMatchObject({ draftsPaused: 1, message: { homou_company_id: otis } });
    expect(await readStatus()).toEqual(["paused_gate", "pending_approval"]);
  });

  it("sends nothing to somebody who is away before they are back, and asks for a date it cannot read", async () => {
    homou.addContact({ id: "c-ann", firstName: "Ann", email: "ann@acme.example" });
    homou.addContact({ id: "c-bob", firstName: "Bob", email: "bob@acme.example" });
    const stageHomou = async (id: unknown) => String((await homou.run("gtm_outreach", { op: "draft.stage_homou", id }))["homouApprovalId"]);
    const [ann, bob] = [await stage({ contact_id: "c-ann" }), await stage({ contact_id: "c-bob" })];
    const [waiting, other] = [await stageHomou(ann["id"]), await stageHomou(bob["id"])];
    const away = { from_addr: "ann@acme.example", contact_id: "c-ann", subject: "Automatic reply" };
    for (const body_text of ["I am back January 12.", "Away until 2020-01-05."]) {
      expect(await ingest({ ...away, body_text })).toMatchObject({ waveOutcome: "DeferUntilResume", notDeferred: expect.stringContaining("ooo_resume_on") as string });
    }
    expect(homou.approvals.get(waiting)).toMatchObject({ status: "pending" });

    const reply = await ingest({ ...away, body_text: "I am back January 12.", ooo_resume_on: "2099-01-12" });
    expect(reply).toMatchObject({ wavePaused: false, draftsDeferred: 1, draftsStillInHomou: 0 });
    expect(reply).not.toHaveProperty("notDeferred");
    for (const approval of [waiting, other]) homou.sayYes(approval);
    expect(homou.sent).toMatchObject([{ to: "bob@acme.example" }]);
    const deferred = (await readDrafts()).find((draft) => draft["id"] === ann["id"]);
    expect(deferred).toMatchObject({ status: "pending_approval", homou_approval_id: null, scheduled_for: Date.parse("2099-01-12") });
    expect(Number(deferred?.["expires_at"])).toBeGreaterThan(Date.parse("2099-01-12"));
    expect(homou.approvals.get(await stageHomou(ann["id"]))).toMatchObject({ args: { contactId: "c-ann", scheduledAt: "2099-01-12T09:00" } });
  });

  it("never moves a text to an earlier day because somebody is away until then", async () => {
    homou.addContact({ id: "c-ann", firstName: "Ann", email: "ann@acme.example" });
    const [later, sooner] = [Date.parse("2099-03-15"), Date.parse("2099-01-02")];
    const [planned, early] = [await stage({ contact_id: "c-ann", scheduled_for: later }), await stage({ contact_id: "c-ann", scheduled_for: sooner })];
    const waiting = String((await homou.run("gtm_outreach", { op: "draft.stage_homou", id: planned["id"] }))["homouApprovalId"]);
    expect(await ingest({ from_addr: "ann@acme.example", contact_id: "c-ann", body_text: "Out of office until 2099-01-10." })).toMatchObject({ draftsDeferred: 1 });
    const drafts = await readDrafts();
    expect(drafts.find((draft) => draft["id"] === planned["id"])).toMatchObject({ status: "staged", scheduled_for: later, expires_at: planned["expires_at"] });
    expect(drafts.find((draft) => draft["id"] === early["id"])).toMatchObject({ scheduled_for: Date.parse("2099-01-10") });
    expect(homou.approvals.get(waiting)).toMatchObject({ status: "pending", args: { scheduledAt: "2099-03-15T09:00" } });
  });

  it("moves a draft by its address when the person who is away is not saved", async () => {
    await stage({ email: "ann@acme.example" });
    await stage({ email: "bob@acme.example" });
    expect(await ingest({ from_addr: "Ann <ann@acme.example>", body_text: "Out of office, returning on 2099-01-05." })).toMatchObject({ draftsDeferred: 1 });
    expect((await readDrafts()).map((draft) => [draft["recipient_email"], draft["scheduled_for"]])).toEqual(
      expect.arrayContaining([["ann@acme.example", Date.parse("2099-01-05")], ["bob@acme.example", null]]),
    );
  });

  it("refuses a time it cannot read instead of dropping it", async () => {
    homou.addContact({ id: "c-ann", firstName: "Ann", email: "ann@acme.example" });
    const draft = { op: "draft.stage", contact_id: "c-ann", subject: "Hi", body: "hello", stage_homou: true };
    for (const given of [{ scheduled_for: "2099-01-20" }, { expires_at: "next week" }, { scheduled_for: true }]) {
      expect(await refusal("gtm_outreach", { ...draft, ...given })).toMatch(/must be a number.*milliseconds.*Nothing was done/);
    }
    expect(homou.approvals.size).toBe(0);
    expect(await readDrafts()).toEqual([]);
    const at = Date.parse("2099-01-20T10:00:00Z");
    for (const scheduled_for of [String(at), at, null, ""]) {
      expect(await stage({ contact_id: "c-ann", scheduled_for })).toMatchObject({ scheduled_for: scheduled_for ? at : null });
    }
  });

  it("tells Homou the planned time of a text, and none when it may go at once", async () => {
    homou.addContact({ id: "c-ann", firstName: "Ann", email: "ann@acme.example" });
    const at = Date.parse("2099-03-04T15:30:00Z");
    for (const [scheduled_for, scheduledAt] of [[at, "2099-03-04T15:30:00.000Z"], [1_600_000_000_000, undefined], [undefined, undefined]] as const) {
      const draft = await stage({ contact_id: "c-ann", scheduled_for });
      const approval = (await homou.run("gtm_outreach", { op: "draft.stage_homou", id: draft["id"] }))["homouApprovalId"];
      expect((homou.approvals.get(String(approval))?.["args"] as Row)["scheduledAt"]).toBe(scheduledAt);
    }
  });
});
