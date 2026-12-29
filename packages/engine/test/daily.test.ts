// spec/engine/index.md, "Story: Enforce outreach safety"
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { engineWithHomou } from "./fake-homou.ts";
import type { EngineWithHomou } from "./fake-homou.ts";

type Row = Record<string, unknown>;

const DAY = 86_400_000;

describe("Texts that wait for a yes", () => {
  let homou: EngineWithHomou;

  beforeEach(async () => {
    homou = await engineWithHomou({ modules: ["claims"] });
    homou.addContact({ id: "c-ann", firstName: "Ann", email: "ann@acme.example" });
    homou.addContact({ id: "c-bob", firstName: "Bob", email: "bob@fine.example" });
  });
  afterEach(() => {
    homou.close();
  });

  const draft = async (args: Row) => (await homou.run("gtm_outreach", { op: "draft.stage", subject: "Hi", body: "hello", ...args }))["draft"] as Row;
  const stage = async (id: unknown) => String((await homou.run("gtm_outreach", { op: "draft.stage_homou", id }))["homouApprovalId"]);
  const today = async (args: Row = {}) => homou.run("gtm_setup", { op: "today", ...args });
  const readDraft = async (id: unknown) => ((await homou.run("gtm_outreach", { op: "draft.list" }))["drafts"] as Row[]).find((saved) => saved["id"] === id);
  const refusal = async (tool: Parameters<EngineWithHomou["run"]>[0], args: Row) => {
    const res = await homou.engine.execute(tool, args);
    expect(res.ok).toBe(false);
    return res.error ?? "";
  };

  it.each([
    ["its segment is switched off", async (segment_id: unknown) => homou.run("gtm_markets", { op: "segment.set_status", segment_id, status: "ignored", reason: "legal" }), "is ignored (legal)"],
    ["its pipeline is paused", async () => homou.run("gtm_setup", { op: "pipeline.set_status", slug: "capital", status: "paused" }), 'pipeline "capital" is paused'],
    ["a rule forbids its wording", async () => homou.run("gtm_markets", { op: "claim.upsert", code: "D1", polarity: "dont_say", text: "guaranteed returns" }), "Claims Truth Guard"],
    ["it expires", () => homou.engine.db.exec("UPDATE outreach_drafts SET expires_at = 1 WHERE body = 'guaranteed returns'"), "expired"],
    ["its address turns out to be a guess", async () => homou.run("gtm_enrich", { op: "run", contact_id: "c-ann", fields: { email_status: "inferred_only" } }), "only a guess"],
  ])("takes a text back from Homou when %s, and leaves the others there", async (_change, change, reason) => {
    const segment = (await homou.run("gtm_markets", { op: "segment.upsert", name: "Banks", status: "active", pipeline_slug: "capital" }))["segment"] as Row;
    await homou.run("gtm_setup", { op: "pipeline.upsert", slug: "capital" });
    await homou.run("gtm_crm", { op: "contact.upsert", id: "c-ann", name: "Ann", email: "ann@acme.example", email_status: "published" });
    const text = await draft({ contact_id: "c-ann", segment_id: segment["id"], body: "guaranteed returns" });
    const [waiting, other] = [await stage(text["id"]), await stage((await draft({ contact_id: "c-bob" }))["id"])];
    expect((await today())["warnings"]).toEqual([]);

    await change(segment["id"]);
    const [warning, ...others] = (await today())["warnings"] as string[];
    expect(warning).toContain("changed after they were staged: 1 (");
    expect(warning).toContain(reason);
    expect(others).toEqual([]);
    expect((await today())["warnings"]).toEqual([]);
    expect(await readDraft(text["id"])).toMatchObject({ status: "paused_gate", homou_approval_id: null });
    for (const approval of [waiting, other]) homou.sayYes(approval);
    expect(homou.sent).toMatchObject([{ to: "bob@fine.example" }]);
  });

  it("takes an outdated text back before it stages the next one", async () => {
    const waiting = await stage((await draft({ contact_id: "c-ann" }))["id"]);
    homou.engine.db.exec("UPDATE outreach_drafts SET expires_at = 1");
    await stage((await draft({ contact_id: "c-bob" }))["id"]);
    expect(homou.approvals.get(waiting)).toMatchObject({ status: "denied" });
  });

  it("does not count an expired draft, and an edit gives it another week", async () => {
    const [old, fresh] = [await draft({ contact_id: "c-ann", expires_at: 1_600_000_000_000 }), await draft({ contact_id: "c-bob" })];
    expect(await today()).toMatchObject({ counts: { pendingDrafts: 1 } });
    expect(await refusal("gtm_outreach", { op: "draft.stage_homou", id: old["id"] })).toContain("expired");
    await homou.run("gtm_outreach", { op: "draft.edit", id: old["id"], body: "hello again" });
    expect(await today()).toMatchObject({ counts: { pendingDrafts: 2 } });
    await stage(old["id"]);
    await stage(fresh["id"]);

    const planned = await draft({ contact_id: "c-ann", scheduled_for: Date.now() + 30 * DAY });
    expect(Number(planned["expires_at"])).toBeGreaterThan(Date.now() + 36 * DAY);
    const long = await draft({ contact_id: "c-ann", expires_at: Date.now() + 90 * DAY });
    await homou.run("gtm_outreach", { op: "draft.edit", id: long["id"], body: "hello again" });
    expect(await readDraft(long["id"])).toMatchObject({ expires_at: long["expires_at"] });
  });

  it("drafts nothing in a paused pipeline but the answer to somebody who wrote", async () => {
    await homou.run("gtm_setup", { op: "pipeline.upsert", slug: "capital", name: "Capital", status: "paused" });
    const old = await draft({ contact_id: "c-ann" });
    homou.engine.db.exec("UPDATE outreach_drafts SET pipeline_slug = 'capital'");
    expect(await refusal("gtm_outreach", { op: "draft.stage", contact_id: "c-ann", body: "hello", pipeline_slug: "Capital" })).toContain('pipeline "capital" is paused');
    expect(await refusal("gtm_outreach", { op: "draft.stage_homou", id: old["id"] })).toContain('pipeline "capital" is paused');
    expect(await homou.run("gtm_outreach", { op: "dispatch.check", id: old["id"] })).toMatchObject({ homouStageAllowed: false });
    await stage((await draft({ contact_id: "c-bob" }))["id"]);

    await homou.run("gtm_inbox", { op: "ingest", from_addr: "ann@acme.example", contact_id: "c-ann", subject: "Hi", body_text: "Tell me more" });
    const answer = (await homou.run("gtm_inbox", { op: "reply.stage", thread_key: "email:ann@acme.example", pipeline_slug: "capital", body: "Sure" }))["draft"] as Row;
    const waiting = await stage(answer["id"]);
    await today();
    homou.sayYes(waiting);
    expect(homou.sent).toMatchObject([{ to: "ann@acme.example", body: "Sure" }]);
  });

  it("counts a reply as answered only while its answer is on its way or sent", async () => {
    const ingest = async () => homou.run("gtm_inbox", { op: "ingest", from_addr: "ann@acme.example", contact_id: "c-ann", subject: "Hi", body_text: "Tell me more" });
    const answer = async (body: string) => (await homou.run("gtm_inbox", { op: "reply.stage", thread_key: "email:ann@acme.example", body }))["draft"] as Row;
    const listHot = async () => (await homou.run("gtm_inbox", { op: "list", thread_status: "hot" }))["messages"];
    const hot = { counts: { hotReplies: 1 }, nextAction: expect.stringContaining("hot inbox replies") as string };
    await homou.run("gtm_markets", { op: "claim.upsert", code: "D1", polarity: "dont_say", text: "guaranteed returns" });
    await ingest();
    expect(await today()).toMatchObject(hot);

    expect(await answer("guaranteed returns")).toMatchObject({ status: "paused_gate" });
    expect(await today()).toMatchObject(hot);
    const refused = await answer("Sure");
    expect(await today()).toMatchObject({ counts: { hotReplies: 0, pendingDrafts: 1 }, nextAction: expect.stringContaining("Stage pending drafts") as string });
    expect(await listHot()).toEqual([]);
    const waiting = await stage(refused["id"]);
    expect(await today()).toMatchObject({ counts: { hotReplies: 0, stagedDrafts: 1 }, summaryLine: expect.stringContaining("1 drafts await OK") as string, nextAction: expect.stringContaining("For review: 1") as string });
    await homou.run("homou_call", { method: "POST", path: `/ai/approvals/${waiting}/deny` });
    expect(await today()).toMatchObject(hot);
    expect(await listHot()).toHaveLength(1);
    expect(await readDraft(refused["id"])).toMatchObject({ status: "skipped" });

    const sent = await answer("Sure, on Monday");
    homou.sayYes(await stage(sent["id"]));
    expect(await today()).toMatchObject({ counts: { hotReplies: 0, pendingDrafts: 0, stagedDrafts: 0 }, nextAction: expect.stringContaining("Source or enrich") as string });
    expect(await readDraft(sent["id"])).toMatchObject({ status: "sent" });
    expect(await refusal("gtm_outreach", { op: "draft.edit", id: sent["id"], body: "changed" })).toContain("already approved");
    await ingest();
    expect(await today()).toMatchObject(hot);
  });

  it("says when Homou could not send a text that got a yes, and leaves the queue alone while Homou is closed", async () => {
    const waiting = await stage((await draft({ contact_id: "c-ann" }))["id"]);
    homou.setOnline(false);
    expect(await today()).toMatchObject({ warnings: [], counts: { stagedDrafts: 1 } });
    homou.setOnline(true);
    Object.assign(homou.approvals.get(waiting) ?? {}, { status: "failed", result: "No mailbox is connected" });
    expect(await today()).toMatchObject({ warnings: ["Texts that got a yes but that Homou could not send: 1 (No mailbox is connected)"], counts: { stagedDrafts: 0 } });
    expect(await today()).toMatchObject({ warnings: [] });
  });

  it.each([
    ["stop.add", { op: "stop.add", target: "ann@acme.example" }, 0],
    ["reply.read", { op: "reply.read", thread_key: "email:ann@acme.example" }, 0],
    ["nothing", null, 1],
  ])("puts a reply that may be a STOP first until %s settles it", async (_name, settle, left) => {
    const unread = { op: "ingest", from_addr: "ann@acme.example", body_text: "Out of office. Please do not contact me about this." };
    await homou.run("gtm_inbox", { ...unread, from_addr: "bob@fine.example", body_text: "Tell me more" });
    expect(await today()).toMatchObject({ warnings: [], counts: { possibleStops: 0, hotReplies: 1 } });
    expect(await homou.run("gtm_inbox", unread)).toMatchObject({ message: { thread_status: "snoozed", check_stop: true } });
    expect(await today()).toMatchObject({
      warnings: [expect.stringContaining("may be a STOP and wait to be read: 1 (email:ann@acme.example)")],
      counts: { possibleStops: 1 },
      nextAction: expect.stringContaining("may be a STOP first") as string,
    });
    if (settle) await homou.run("gtm_inbox", settle);
    expect(await today()).toMatchObject({ counts: { possibleStops: left, hotReplies: 1 } });
  });

  it("closes the thread of somebody who was stopped after a hot reply", async () => {
    for (const from_addr of ["ann@acme.example", "bob@fine.example"]) await homou.run("gtm_inbox", { op: "ingest", from_addr, body_text: "Tell me more" });
    await homou.run("gtm_inbox", { op: "stop.add", target: "ann@acme.example" });
    expect(await today()).toMatchObject({ counts: { hotReplies: 1 } });
  });

  it("says when a cold draft names no segment, or goes to a company that waits for an answer", async () => {
    const cold = async (args: Row) => (await homou.run("gtm_outreach", { op: "draft.stage", body: "hello", ...args }))["notes"];
    const saveSegment = async (name: string, status: string) => ((await homou.run("gtm_markets", { op: "segment.upsert", name, status }))["segment"] as Row)["id"];
    const banks = await saveSegment("Banks", "active");
    expect(await cold({ contact_id: "c-ann" })).toBeUndefined();
    await saveSegment("Casinos", "ignored");
    expect(await cold({ contact_id: "c-ann" })).toEqual([expect.stringContaining("off: Casinos")]);
    expect(await cold({ contact_id: "c-ann", segment_id: banks })).toBeUndefined();

    for (const domain of ["otis.example", "fine.example"]) await homou.run("gtm_crm", { op: "org.upsert", name: domain, domain });
    await homou.run("gtm_inbox", { op: "ingest", from_addr: "elena@otis.example", body_text: "Tell me more" });
    expect(await cold({ email: "pat@otis.example", segment_id: banks })).toEqual([expect.stringContaining("email:elena@otis.example")]);
    expect(await cold({ email: "bob@fine.example", segment_id: banks })).toBeUndefined();
    await homou.run("gtm_inbox", { op: "reply.stage", thread_key: "email:elena@otis.example", body: "Sure" });
    expect(await cold({ email: "pat@otis.example", segment_id: banks })).toBeUndefined();
  });
});
