// spec/engine/index.md, "Story: Enforce outreach safety / Messages on other sites wait as cards that only a person sends"
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { engineWithHomou } from "./fake-homou.ts";
import type { EngineWithHomou } from "./fake-homou.ts";

type Row = Record<string, unknown>;

const DAY = 86_400_000;
const PRESS_SKIP = expect.stringContaining("a person has to press Skip there") as string;

describe("Messages on other sites", () => {
  let homou: EngineWithHomou;
  let kim: string;

  beforeEach(async () => {
    homou = await engineWithHomou({ modules: ["claims", "signals"] });
    kim = await save("Kim Lee", { linkedin_url: "https://www.linkedin.com/in/kim-lee-1a2b/", x_handle: "@kimlee" });
  });
  afterEach(() => {
    homou.close();
    expect(homou.calls.filter(({ method, path }) => method !== "GET" && /^\/social\/.+\/|^\/social\/(?:answers|limits)/.test(path))).toEqual([]);
  });

  const save = async (name: string, more: Row = {}) => {
    const email = `${name.split(" ")[0]?.toLowerCase() ?? ""}@acme.example.test`;
    return String(((await homou.run("gtm_crm", { op: "contact.upsert", name, email, email_status: "published", ...more }))["contact"] as Row)["id"]);
  };
  const outreach = async (op: string, args: Row) => homou.run("gtm_outreach", { op, ...args });
  const draft = async (args: Row = {}) => (await outreach("draft.stage", { contact_id: kim, channel: "linkedin", body: "hello", ...args }))["draft"] as Row;
  const stage = async (args: Row = {}) => {
    const made = await draft(args);
    return String((await outreach("draft.stage_homou", { id: made["id"] }))["homouApprovalId"]);
  };
  const refusal = async (tool: Parameters<EngineWithHomou["run"]>[0], args: Row) => {
    const res = await homou.engine.execute(tool, args);
    expect(res.ok).toBe(false);
    return res.error ?? "";
  };
  const readDraft = async (id: unknown) => ((await outreach("draft.list", {}))["drafts"] as Row[]).find((row) => row["id"] === id) ?? {};
  const today = async () => homou.run("gtm_setup", { op: "today" });

  it.each<[Row, Row]>([
    [{ channel: "linkedin" }, { kind: "connect", address: "https://www.linkedin.com/in/kim-lee-1a2b/" }],
    [{ channel: "linkedin", touch_number: 2 }, { kind: "message" }],
    [{ channel: "linkedin", message_kind: "message" }, { kind: "message" }],
    [{ channel: "x" }, { kind: "message", address: "@kimlee" }],
    [{ channel: "linkedin", message_kind: "comment", post_url: "https://www.linkedin.com/feed/update/urn:li:activity:7" }, { kind: "comment", address: "https://www.linkedin.com/feed/update/urn:li:activity:7" }],
    [{ channel: "instagram", message_kind: "story", recipient_handle: "kim.bakes" }, { kind: "story", address: "kim.bakes" }],
    [{ channel: "whatsapp" }, { kind: "message", address: null }],
    ...["facebook", "threads", "bluesky", "tiktok", "reddit", "telegram", "discord"].map((channel): [Row, Row] => [{ channel }, { kind: "message", address: null }]),
  ])("puts %j on one card that waits for a person, and sends nothing", async (args, card) => {
    const made = await draft(args);
    expect(await outreach("draft.stage_homou", { id: made["id"] })).toMatchObject({ homouApprovalId: made["id"], draft: { status: "staged", homou_approval_id: made["id"], message_kind: card["kind"] } });
    expect([...homou.cards.values()]).toMatchObject([{ id: made["id"], contactId: kim, site: args["channel"], text: "hello", status: "waiting", ...card }]);
    expect(homou.approvals.size).toBe(0);
    expect(homou.sent).toEqual([]);
    expect(await today()).toMatchObject({ warnings: [], counts: { stagedDrafts: 1 }, nextAction: expect.stringContaining("For review: 1") as string });
    expect(await outreach("dispatch.check", { id: made["id"] })).toMatchObject({ allowed: false, reasons: expect.arrayContaining([expect.stringContaining("no program sends this")]) as string[] });
  });

  it("asks to connect once, and answers and later drafts are messages", async () => {
    const first = await stage();
    homou.answerCard(first, "sent");
    await today();
    expect(await draft()).toMatchObject({ message_kind: "message" });
    const ann = { contact_id: await save("Ann Ray"), recipient_handle: "ann-ray" };
    await stage({ ...ann, message_kind: "comment", post_url: "https://www.linkedin.com/feed/update/urn:li:activity:7" });
    expect(homou.cards.get(await stage(ann))).toMatchObject({ kind: "connect" });
    expect(await draft(ann)).toMatchObject({ message_kind: "message" });
    await homou.run("gtm_inbox", { op: "ingest", from_addr: "https://www.linkedin.com/in/bo-berg", channel: "linkedin", contact_id: await save("Bo Berg"), body_text: "Tell me more" });
    const answer = (await homou.run("gtm_inbox", { op: "reply.stage", thread_key: "linkedin:https://www.linkedin.com/in/bo-berg", body: "Sure" }))["draft"] as Row;
    await outreach("draft.stage_homou", { id: answer["id"] });
    expect(homou.cards.get(String(answer["id"]))).toMatchObject({ kind: "message", address: "https://www.linkedin.com/in/bo-berg" });
    const signal = (await homou.run("gtm_signals", { op: "record", summary: "New CTO", contact_id: kim }))["signal"] as Row;
    expect(await homou.run("gtm_signals", { op: "stage_draft", signal_id: signal["id"], channel: "x", body: "hi" })).toMatchObject({ draft: { message_kind: "message", recipient_handle: "@kimlee" } });
  });

  it("opens the page a person typed into Homou, else the saved one, else the one the draft names, and refuses a draft that names another", async () => {
    const ann = await save("Ann Ray", { x_handle: "@annray" });
    expect(await draft({ contact_id: ann })).toMatchObject({ recipient_handle: null });
    expect(homou.cards.get(await stage({ contact_id: ann }))).toMatchObject({ address: null });
    expect(homou.cards.get(await stage({ contact_id: ann, channel: "telegram", recipient_handle: "@annray" }))).toMatchObject({ address: "@annray" });
    expect(homou.cards.get(await stage({ recipient_handle: "linkedin.com/in/Kim-Lee-1a2b" }))).toMatchObject({ address: "https://www.linkedin.com/in/kim-lee-1a2b/" });
    const other = await draft({ recipient_handle: "@kimlee" });
    expect(await refusal("gtm_outreach", { op: "draft.stage_homou", id: other["id"] })).toContain("the draft names @kimlee, but on linkedin this contact is https://www.linkedin.com/in/kim-lee-1a2b/");
    Object.assign(homou.contacts.get(kim)?.["custom"] ?? {}, { linkedin_url: "https://www.linkedin.com/in/typed-by-a-person", twitter: "@typed" });
    for (const channel of ["linkedin", "x"]) expect(homou.cards.get(await stage({ channel }))).toMatchObject({ address: null });
    const wrong = await draft({ channel: "x", recipient_handle: "@somebody" });
    expect(await refusal("gtm_outreach", { op: "draft.stage_homou", id: wrong["id"] })).toContain("on x this contact is @typed");
  });

  it.each([
    [{ message_kind: "comment" }, "names its post in post_url"],
    [{ post_url: "https://www.linkedin.com/feed/update/urn:li:activity:7" }, "names its post in post_url"],
    [{ message_kind: "poke" }, "message_kind is connect, message, story or comment"],
    [{ channel: "email", message_kind: "connect" }, "not for email"],
    [{ channel: "sms", post_url: "https://x.com/kimlee/status/1" }, "not for sms"],
  ])("refuses a draft with %j", async (args, reason) => {
    expect(await refusal("gtm_outreach", { op: "draft.stage", contact_id: kim, channel: "linkedin", body: "hello", ...args })).toContain(reason);
  });

  it("puts no card in front of a person that an email would not pass either", async () => {
    await homou.run("gtm_markets", { op: "claim.upsert", code: "D1", polarity: "dont_say", text: "guaranteed returns" });
    const segment = ((await homou.run("gtm_markets", { op: "segment.upsert", name: "Banks", status: "active" }))["segment"] as Row)["id"];
    const blocked = await draft({ body: "guaranteed returns" });
    const [off, planned, expired] = [await draft({ segment_id: segment }), await draft({ scheduled_for: Date.now() + 2 * DAY }), await draft({ expires_at: 1_600_000_000_000 })];
    const nobody = await draft({ contact_id: undefined, recipient_handle: "somebody-new" });
    const [ira, fay] = [await save("Ira Low", { holds: ["needs_ir_review"] }), await save("Fay Moss", { holds: ["find_email", "validate_catch_all"] })];
    const held = await draft({ contact_id: ira });
    const stopped = await draft({ channel: "x" });
    await homou.run("gtm_markets", { op: "segment.set_status", id: segment, status: "paused" });
    for (const [row, reason] of [
      [blocked, "Draft is paused_gate"],
      [off, 'market "Banks" is paused'],
      [planned, "planned for"],
      [expired, "expired"],
      [nobody, "contact.upsert"],
      [held, "on hold (needs_ir_review)"],
    ] as const) {
      expect(await refusal("gtm_outreach", { op: "draft.stage_homou", id: row["id"] })).toContain(reason);
    }
    await stage({ contact_id: fay });
    await homou.run("gtm_inbox", { op: "ingest", from_addr: "kim@acme.example.test", body_text: "STOP" });
    expect(await refusal("gtm_outreach", { op: "draft.stage_homou", id: stopped["id"] })).toContain("Draft is paused_gate");
    expect(await refusal("gtm_outreach", { op: "draft.stage", contact_id: kim, channel: "telegram", body: "hello" })).toContain("STOP");
    expect(await refusal("gtm_outreach", { op: "draft.stage", contact_id: fay, channel: "x", body: "hello", message_kind: "comment", post_url: "https://x.com/KimLee/status/1" })).toContain("STOP");
    expect([...homou.cards.values()]).toMatchObject([{ contactId: fay }]);
  });

  it("needs a claim lease in a shared project", async () => {
    await homou.run("gtm_setup", { op: "modules.enable", module: "sync" });
    const made = await draft();
    expect(await refusal("gtm_outreach", { op: "draft.stage_homou", id: made["id"] })).toContain("Claim Lease required");
    await homou.run("gtm_sync", { op: "lease.acquire", contact_id: kim, remote: false });
    await outreach("draft.stage_homou", { id: made["id"] });
    expect(homou.cards.size).toBe(1);
  });

  it.each([
    ["sent", 60, "sent"],
    ["skipped", 60, "skipped"],
    ["expired", 60, "expired"],
    ["sent", 3, "staged"],
    ["skipped", 3, "staged"],
  ] as const)("follows a card that a person marked as %s %i seconds ago: the draft is %s", async (answer, secondsAgo, status) => {
    const id = await stage();
    expect(await readDraft(id)).toMatchObject({ status: "staged" });
    homou.answerCard(id, answer, secondsAgo);
    homou.setOnline(false);
    await today();
    expect(await readDraft(id)).toMatchObject({ status: "staged" });
    homou.setOnline(true);
    await today();
    expect(await readDraft(id)).toMatchObject({ status, homou_approval_id: status === "staged" ? id : null });
  });

  it("takes a card for sent only once Homou notes that nobody can take it back, however long that is", async () => {
    const id = await stage();
    homou.answerCard(id, "sent", 60);
    Object.assign(homou.cards.get(id) ?? {}, { notedAt: null });
    await today();
    expect(await readDraft(id)).toMatchObject({ status: "staged", homou_approval_id: id });
    Object.assign(homou.cards.get(id) ?? {}, { status: "waiting" });
    await outreach("draft.edit", { id, body: "second text" });
    expect(homou.cards.get(id)).toMatchObject({ status: "waiting", text: "second text" });
    homou.answerCard(id, "sent");
    await today();
    expect(await readDraft(id)).toMatchObject({ status: "sent", homou_approval_id: null });
  });

  it("keeps the text and the page a person sent, not the ones the draft had", async () => {
    await homou.run("gtm_markets", { op: "claim.upsert", code: "D1", polarity: "dont_say", text: "guaranteed returns" });
    const id = await stage();
    await outreach("draft.edit", { id, body: "guaranteed returns" });
    Object.assign(homou.cards.get(id) ?? {}, { text: "hello, in their own words", address: "https://www.linkedin.com/in/kim-new/" });
    expect(await today()).toMatchObject({ counts: { blockedDrafts: 1 } });
    homou.answerCard(id, "sent");
    expect(await today()).toMatchObject({ counts: { blockedDrafts: 0 } });
    expect(await readDraft(id)).toMatchObject({ status: "sent", body: "hello, in their own words", recipient_handle: "https://www.linkedin.com/in/kim-new/" });
    expect(homou.sent).toMatchObject([{ body: "hello, in their own words" }]);
    const post = "https://x.com/somebody/status/1";
    const comment = await stage({ channel: "x", message_kind: "comment", post_url: post });
    homou.answerCard(comment, "sent");
    await today();
    expect(await readDraft(comment)).toMatchObject({ status: "sent", recipient_handle: "@kimlee", post_url: post });
  });

  it("leaves the post and the page that a person corrected on the card, until the draft gets another one", async () => {
    const post = (n: number) => `https://x.com/fay/status/${n}`;
    const id = await stage({ channel: "x", message_kind: "comment", post_url: post(1) });
    const correct = (card: string, address: string) => Object.assign(homou.cards.get(card) ?? {}, { address });
    correct(id, post(2));
    expect(await outreach("draft.edit", { id, body: "nicer" })).toMatchObject({ draft: { status: "staged" } });
    expect(homou.cards.get(id)).toMatchObject({ text: "nicer", address: post(2) });
    await outreach("draft.edit", { id, post_url: post(3) });
    expect(homou.cards.get(id)).toMatchObject({ text: "nicer", address: post(3) });
    correct(id, post(4));
    homou.answerCard(id, "sent");
    await today();
    expect(await readDraft(id)).toMatchObject({ status: "sent", body: "nicer", post_url: post(4), recipient_handle: "@kimlee" });

    homou.addContact({ id: "c-jo", firstName: "Jo" });
    const message = await stage({ contact_id: "c-jo", channel: "telegram", recipient_handle: "@wrongjo" });
    correct(message, "https://t.me/realjo");
    await outreach("draft.edit", { id: message, body: "nicer" });
    expect(homou.cards.get(message)).toMatchObject({ text: "nicer", address: "https://t.me/realjo" });
    const ann = await stage({ contact_id: await save("Ann Ray") });
    expect(homou.cards.get(ann)).toMatchObject({ address: null });
    await save("Ann Ray", { linkedin_url: "https://www.linkedin.com/in/ann-ray" });
    await outreach("draft.edit", { id: ann, body: "nicer" });
    expect(homou.cards.get(ann)).toMatchObject({ text: "nicer", address: "https://www.linkedin.com/in/ann-ray" });
  });

  it.each([
    ["sent", "sent"],
    ["skipped", "paused_gate"],
  ] as const)("changes nothing about a draft while a person can still take back that it was %s", async (answer, after) => {
    const id = await stage();
    homou.answerCard(id, answer, 3);
    for (const op of ["draft.edit", "draft.hold", "draft.skip"]) {
      expect(await refusal("gtm_outreach", { op, id, body: "second text" })).toBe("A person answered the card for Kim Lee on linkedin in Homou a moment ago and can still take that back. Try again in a few seconds");
    }
    expect(await readDraft(id)).toMatchObject({ status: "staged", body: "hello", homou_approval_id: id });
    const stop = await homou.run("gtm_inbox", { op: "stop.add", target: "kim@acme.example.test" });
    expect(stop).toMatchObject({ draftsPaused: 1, draftsStillInHomou: 0 });
    expect(stop).not.toHaveProperty("pressSkip");
    Object.assign(homou.cards.get(id) ?? {}, { decidedAt: 1, ...(answer === "sent" ? { notedAt: 2 } : {}) });
    expect(await today()).toMatchObject({ warnings: [] });
    expect(await readDraft(id)).toMatchObject({ status: after, body: "hello", homou_approval_id: null });
  });

  it("changes the text on the card with the draft while it waits, and only after the same checks", async () => {
    await homou.run("gtm_markets", { op: "claim.upsert", code: "D1", polarity: "dont_say", text: "guaranteed returns" });
    const id = await stage({ channel: "x", message_kind: "comment", post_url: "https://x.com/kimlee/status/1" });
    const edit = async (args: Row) => outreach("draft.edit", { id, ...args });
    const edited = await edit({ body: "second text", post_url: "https://x.com/kimlee/status/2" });
    expect(edited).toMatchObject({ draft: { status: "staged", body: "second text" } });
    expect(edited).not.toHaveProperty("stillInHomou");
    expect(homou.cards.get(id)).toMatchObject({ status: "waiting", text: "second text", address: "https://x.com/kimlee/status/2" });

    homou.setOnline(false);
    expect(await refusal("gtm_outreach", { op: "draft.edit", id, body: "third text" })).toContain("did not say what became of the card");
    homou.setOnline(true);
    expect(await readDraft(id)).toMatchObject({ status: "staged", body: "second text" });

    expect(await edit({ body: "guaranteed returns" })).toMatchObject({ draft: { status: "paused_gate" }, stillInHomou: true, note: PRESS_SKIP, cardUnchanged: expect.stringContaining("earlier text") as string });
    expect(homou.cards.get(id)).toMatchObject({ text: "second text" });
    expect(await edit({ body: "third text", post_url: "https://elsewhere.example.test/1" })).toMatchObject({ draft: { status: "pending_approval" }, cardUnchanged: expect.stringContaining("not a page on x") as string });
    expect(await edit({ post_url: "https://x.com/kimlee/status/3" })).toMatchObject({ draft: { status: "staged" } });
    expect(homou.cards.get(id)).toMatchObject({ text: "third text", address: "https://x.com/kimlee/status/3" });

    homou.answerCard(id, "sent");
    expect(await refusal("gtm_outreach", { op: "draft.edit", id, body: "too late" })).toContain("already said in Homou that they sent this");
    expect(await readDraft(id)).toMatchObject({ status: "sent", body: "third text" });
    expect(homou.cards.size).toBe(1);
    expect(await refusal("gtm_outreach", { op: "draft.edit", id: (await draft())["id"], post_url: "https://x.com/kimlee/status/2" })).toContain("Only a comment");
  });

  it.each(["draft.hold", "draft.skip"])("says after %s that the card still waits and what to press, until a person did", async (op) => {
    const id = await stage();
    const closed = await outreach(op, { id });
    expect(closed).toMatchObject({ stillInHomou: true, note: "Still waiting in Homou under For review: Kim Lee on linkedin. AutoGTM cannot take a card back, so a person has to press Skip there. Once Homou has a STOP, it no longer takes \"I sent it\" for that person" });
    expect(homou.cards.get(id)).toMatchObject({ status: "waiting" });
    expect(await today()).toMatchObject({ warnings: [closed["note"]] });
    homou.answerCard(id, "skipped");
    expect(await today()).toMatchObject({ warnings: [] });
    expect(await readDraft(id)).toMatchObject({ status: op === "draft.hold" ? "paused_gate" : "skipped", homou_approval_id: null });
    expect(await outreach(op, { id })).not.toHaveProperty("stillInHomou");
  });

  it("names the card that still waits when its segment was switched off, and leaves the others alone", async () => {
    const segment = ((await homou.run("gtm_markets", { op: "segment.upsert", name: "Banks", status: "active" }))["segment"] as Row)["id"];
    const [off, on] = [await stage({ segment_id: segment }), await stage({ channel: "x" })];
    await homou.run("gtm_markets", { op: "segment.set_status", id: segment, status: "paused" });
    expect(await today()).toMatchObject({ warnings: [expect.stringContaining('market "Banks" is paused') as string, expect.stringContaining("For review: Kim Lee on linkedin. ") as string] });
    expect([await readDraft(off), await readDraft(on)]).toMatchObject([{ status: "paused_gate" }, { status: "staged" }]);
  });

  it("does not take the name of somebody who commented on one site for their page on another", async () => {
    await homou.run("gtm_setup", { op: "modules.enable", module: "content" });
    const post = ((await homou.run("gtm_content", { op: "upsert", platform: "x", format: "post", body_md: "hello" }))["item"] as Row)["id"];
    const signal = ((await homou.run("gtm_content", { op: "engager.promote", handle: "@bobx", content_id: post }))["signal"] as Row)["id"];
    const answer = { op: "stage_draft", signal_id: signal, body: "hi" };
    expect(await refusal("gtm_signals", { ...answer, channel: "linkedin" })).toContain("@bobx is their name on x");
    expect(await homou.run("gtm_signals", { ...answer, channel: "linkedin", recipient_handle: "bob-berg" })).toMatchObject({ draft: { recipient_handle: "bob-berg" } });
    expect(await homou.run("gtm_signals", { ...answer, channel: "x" })).toMatchObject({ draft: { recipient_handle: "@bobx" } });
    for (const [tool, args] of [
      ["gtm_content", { op: "engager.promote", handle: "@cyx" }],
      ["gtm_signals", { op: "record", summary: "Asked for prices", evidence: { handle: "@cyx" } }],
    ] as const) {
      const { id: signal_id } = (await homou.run(tool, args))["signal"] as Row;
      const draftIt = { op: "stage_draft", signal_id, body: "hi" };
      expect(await refusal("gtm_signals", { ...draftIt, channel: "linkedin", contact_id: kim })).toContain("Pass recipient_handle with their page on linkedin");
      expect(await homou.run("gtm_signals", { ...draftIt, channel: "email", subject: "Hi", contact_id: kim })).toMatchObject({ draft: { channel: "email" } });
      expect(await homou.run("gtm_signals", { ...draftIt, channel: "x" })).toMatchObject({ draft: { recipient_handle: "@cyx" } });
    }
    const { id: signal_id } = (await homou.run("gtm_signals", { op: "record", summary: "New CTO", evidence: { handle: "https://www.linkedin.com/in/dee-day" } }))["signal"] as Row;
    expect(await homou.run("gtm_signals", { op: "stage_draft", signal_id, channel: "linkedin", body: "hi" })).toMatchObject({ draft: { recipient_handle: "https://www.linkedin.com/in/dee-day" } });
  });

  it("asks to connect with the one that is staged first, not with every draft that was written before", async () => {
    const [one, two, three] = [await draft({ body: "one" }), await draft({ body: "two" }), await draft({ body: "three" })];
    expect([one, two, three]).toMatchObject([{ message_kind: "connect" }, { message_kind: "connect" }, { message_kind: "connect" }]);
    for (const row of [two, one]) await outreach("draft.stage_homou", { id: row["id"] });
    expect([...homou.cards.values()]).toMatchObject([{ text: "two", kind: "connect" }, { text: "one", kind: "message" }]);
    expect(await readDraft(three["id"])).toMatchObject({ message_kind: "message" });
    expect(await outreach("draft.edit", { id: three["id"], message_kind: "connect" })).toMatchObject({ draft: { message_kind: "connect" } });
    await outreach("draft.stage_homou", { id: three["id"] });
    expect(homou.cards.get(String(three["id"]))).toMatchObject({ kind: "connect" });
  });

  it("changes the kind of a draft with draft.edit, or says that it cannot", async () => {
    const [made, waiting] = [await draft(), await stage({ channel: "x" })];
    const email = await draft({ channel: "email", subject: "Hi" });
    const post_url = "https://www.linkedin.com/feed/update/urn:li:activity:7";
    for (const [args, reason] of [
      [{ id: made["id"], message_kind: "comment" }, "cannot become a comment"],
      [{ id: made["id"], message_kind: "poke" }, "cannot become a poke"],
      [{ id: email["id"], message_kind: "message" }, "cannot become a message"],
      [{ id: waiting, message_kind: "story" }, "What waits in Homou keeps its message_kind"],
    ] as const) {
      expect(await refusal("gtm_outreach", { op: "draft.edit", body: "changed", ...args })).toMatch(new RegExp(`${reason}.*Nothing was changed`));
      expect(await readDraft(args.id)).toMatchObject({ body: "hello" });
    }
    expect(await outreach("draft.edit", { id: waiting, message_kind: "message", body: "changed" })).toMatchObject({ draft: { status: "staged" } });
    await outreach("draft.edit", { id: made["id"], message_kind: "comment", post_url });
    await outreach("draft.stage_homou", { id: made["id"] });
    expect(homou.cards.get(String(made["id"]))).toMatchObject({ kind: "comment", address: post_url, text: "hello" });
  });

  it.each([{ restriction: "do_not_contact" }, { holds: ["needs_ir_review"] }])("says which card still waits when the contact is saved with %j", async (change) => {
    const id = await stage();
    const saved = await homou.run("gtm_crm", { op: "contact.upsert", id: kim, name: "Kim Lee", ...change });
    expect(saved).toMatchObject({ draftsStillInHomou: 1, pressSkip: expect.stringContaining("Kim Lee on linkedin") as string });
    expect(await readDraft(id)).toMatchObject({ status: "paused_gate" });
    homou.answerCard(id, "skipped");
    expect(await homou.run("gtm_crm", { op: "contact.upsert", name: "Ann Ray" })).not.toHaveProperty("draftsStillInHomou");
  });

  it("notes that a person sent it after all, although the draft was on hold", async () => {
    const id = await stage();
    await outreach("draft.hold", { id });
    homou.answerCard(id, "sent");
    await today();
    expect(await readDraft(id)).toMatchObject({ status: "sent" });
  });

  it("leaves the card of a stopped person to Homou, which takes no \"I sent it\" for them", async () => {
    const id = await stage();
    const ann = await stage({ contact_id: await save("Ann Ray"), channel: "x", recipient_handle: "annray" });
    expect(await homou.run("gtm_inbox", { op: "stop.add", target: "kim@acme.example.test" })).toMatchObject({ draftsPaused: 1, draftsStillInHomou: 1, pressSkip: expect.stringContaining("Kim Lee on linkedin") as string });
    expect(await readDraft(id)).toMatchObject({ status: "paused_gate" });
    expect([homou.answerCard(id, "sent"), homou.answerCard(ann, "sent")]).toEqual(["refused", "taken"]);
    expect(homou.sent).toMatchObject([{ on: "x" }]);
    expect(await homou.run("gtm_inbox", { op: "ingest", from_addr: "annray", channel: "x", body_text: "Tell me more" })).toMatchObject({ draftsStillInHomou: 1, pressSkip: PRESS_SKIP });
    homou.answerCard(id, "skipped");
    expect(await homou.run("gtm_inbox", { op: "stop.add", target: "zed@acme.example.test" })).not.toHaveProperty("pressSkip");
  });

  const JO = "https://www.facebook.com/profile.php?id=1";
  const AL = "https://www.facebook.com/profile.php?id=2";
  it.each([
    ["the draft named", "x", "@joro", { recipient_handle: "@joro" }, {}],
    ["a person typed into Homou", "x", "@joro", {}, { x_url: "https://x.com/joro" }],
    ["with a number that the draft named", "facebook", JO, { recipient_handle: JO }, {}],
    ["with a number that a person typed into Homou", "facebook", "https://m.facebook.com/profile.php?ref=1&id=1", {}, { facebook_url: JO }],
  ])("stops the whole person and nobody else when the STOP comes from the page %s, before and after the card was sent", async (_where, channel, page, args, custom) => {
    homou.addContact({ id: "c-al", firstName: "Al", custom: { facebook_url: AL } });
    const al = await stage({ contact_id: "c-al", channel: "facebook", recipient_handle: AL });
    for (const contact_id of ["c-jo", "c-jo-2"]) homou.addContact({ id: contact_id, firstName: "Jo", custom });
    const [waiting, sent] = [await stage({ contact_id: "c-jo", channel, ...args }), await stage({ contact_id: "c-jo-2", channel, ...args })];
    homou.answerCard(sent, "sent");
    await today();
    expect(await homou.run("gtm_inbox", { op: "ingest", from_addr: page, channel, body_text: "STOP" })).toMatchObject({ suppressed: true, draftsStillInHomou: 1 });
    for (const contact_id of ["c-jo", "c-jo-2"]) {
      expect(homou.contacts.get(contact_id)).toMatchObject({ dnd: { all: true } });
      for (const other of ["x", "facebook", "email"]) expect(await refusal("gtm_outreach", { op: "draft.stage", contact_id, channel: other, body: "hello" })).toContain("STOP");
    }
    expect(homou.contacts.get("c-al")?.["dnd"]).not.toMatchObject({ all: true });
    expect([homou.answerCard(waiting, "sent"), homou.answerCard(al, "sent")]).toEqual(["refused", "taken"]);
    expect(await draft({ contact_id: "c-al", channel: "facebook" })).toMatchObject({ status: "pending_approval" });
  });

  const NUMBER = { page: "https://wa.me/14155550123", from: "+1 415 555 0123", channel: "whatsapp", contact: {} };
  const NAME = { page: "https://x.com/realjo", from: "@realjo", channel: "x", contact: { custom: { x_url: "https://x.com/wrongjo" } } };
  type Typed = typeof NUMBER | typeof NAME;
  const meetJo = async ({ page, channel, contact }: Typed) => {
    homou.addContact({ id: "c-jo", firstName: "Jo", email: "jo@acme.example.test", ...contact });
    const id = await stage({ contact_id: "c-jo", channel });
    const email = await draft({ contact_id: "c-jo", channel: "email", subject: "Hi" });
    await outreach("draft.stage_homou", { id: email["id"] });
    return { id, email: String(email["id"]), typePage: () => Object.assign(homou.cards.get(id) ?? {}, { address: page }) };
  };
  const sayStop = async ({ from, channel }: Typed) => homou.run("gtm_inbox", { op: "ingest", from_addr: from, channel, body_text: "STOP" });
  const expectJoStopped = async (email: string) => {
    expect(homou.contacts.get("c-jo")).toMatchObject({ dnd: { all: true } });
    expect(await readDraft(email)).toMatchObject({ status: "paused_gate", homou_approval_id: null });
    expect([...homou.approvals.values()]).toMatchObject([{ status: "denied" }]);
    expect(await refusal("gtm_outreach", { op: "draft.stage", contact_id: "c-jo", subject: "Hi", body: "hello", stage_homou: true })).toContain("STOP");
    expect(homou.contacts.get(kim)?.["dnd"]).not.toMatchObject({ all: true });
  };

  it.each([NUMBER, NAME])("stops the contact at once when the STOP comes from $page, which a person typed on the card", async (typed) => {
    const { email, typePage } = await meetJo(typed);
    typePage();
    expect(await sayStop(typed)).toMatchObject({ suppressed: true, draftsPaused: 2, draftsStillInHomou: 1, pressSkip: expect.stringContaining(`Jo on ${typed.channel}`) as string });
    await expectJoStopped(email);
  });

  it.each([NUMBER, NAME])("stops the contact at once when the STOP comes from $page and nobody has looked at the sent card since", async (typed) => {
    const { id, email, typePage } = await meetJo(typed);
    typePage();
    homou.answerCard(id, "sent");
    expect(await sayStop(typed)).toMatchObject({ suppressed: true, draftsStillInHomou: 0 });
    await expectJoStopped(email);
    expect(await readDraft(id)).toMatchObject({ status: "sent", recipient_handle: typed.page });
  });

  it.each([
    ["today", NUMBER, false],
    ["today", NAME, false],
    ["today", NUMBER, true],
    ["staging", NUMBER, false],
    ["a contact save", NUMBER, true],
  ] as const)("learns with %s that the page a person typed on the card had said STOP before: %j, on hold: %s", async (when, typed, isHeld) => {
    await sayStop(typed);
    const { id, email, typePage } = await meetJo(typed);
    if (isHeld) await outreach("draft.hold", { id });
    typePage();
    homou.answerCard(id, "sent");
    if (when === "today") await today();
    else if (when === "staging") expect(await refusal("gtm_outreach", { op: "draft.stage_homou", id: (await draft({ contact_id: "c-jo", channel: "telegram" }))["id"] })).toContain("STOP");
    else {
      await save("Ann Ray");
      expect(await refusal("gtm_outreach", { op: "draft.stage", contact_id: "c-jo", body: "hello" })).toContain("STOP");
      expect([...homou.approvals.values()]).toMatchObject([{ status: "denied" }]);
      await today();
    }
    await expectJoStopped(email);
  });

  it("makes a new card for a draft that was on hold until a person skipped the first one", async () => {
    const id = await stage();
    await outreach("draft.hold", { id });
    homou.answerCard(id, "skipped");
    expect(await outreach("draft.edit", { id, body: "second text" })).toMatchObject({ draft: { status: "pending_approval" } });
    for (const again of ["second text", "third text"]) {
      await outreach("draft.edit", { id, body: again });
      if (again === "second text") await outreach("draft.stage_homou", { id });
    }
    expect([...homou.cards.values()]).toMatchObject([{ id, status: "skipped", text: "hello" }, { id: `${id}-2`, status: "waiting", text: "third text" }]);
    homou.answerCard(`${id}-2`, "sent");
    await today();
    expect(await readDraft(id)).toMatchObject({ status: "sent" });
  });

  it("makes one card although the answer of Homou got lost", async () => {
    const made = await draft();
    const add = homou.cards.set.bind(homou.cards);
    homou.cards.set = (key, card) => {
      add(key, card);
      throw new Error("connection lost");
    };
    expect(await refusal("gtm_outreach", { op: "draft.stage_homou", id: made["id"] })).toContain("staging the draft again makes no second one");
    homou.cards.set = add;
    expect(await today()).toMatchObject({ warnings: [PRESS_SKIP], counts: { pendingDrafts: 1 } });
    await outreach("draft.edit", { id: made["id"], body: "second text" });
    expect([...homou.cards.values()]).toMatchObject([{ id: made["id"], text: "second text", status: "waiting" }]);
    expect(await readDraft(made["id"])).toMatchObject({ status: "staged" });
  });

  it("makes one card when homou_call asks for the same one again, also when the answer of Homou got lost", async () => {
    const card = { contactId: kim, site: "linkedin", text: "hello" };
    const ask = { method: "POST", path: "/social", body: card };
    const add = homou.cards.set.bind(homou.cards);
    homou.cards.set = (key, value) => {
      add(key, value);
      throw new Error("connection lost");
    };
    expect(await refusal("homou_call", ask)).toContain("The card may wait in Homou all the same");
    homou.cards.set = add;
    const [id = ""] = homou.cards.keys();
    expect(await today()).toMatchObject({ warnings: [PRESS_SKIP], counts: { pendingDrafts: 1 } });
    for (const again of ["pending_approval", "staged"]) {
      expect(await readDraft(id)).toMatchObject({ status: again });
      expect(await homou.run("homou_call", ask)).toMatchObject({ result: { id, status: "waiting", kind: "connect", text: "hello" } });
    }
    expect(homou.cards.size).toBe(1);
    expect((await outreach("draft.list", {}))["drafts"]).toMatchObject([{ id, status: "staged", homou_approval_id: id }]);
    expect(await homou.run("homou_call", { ...ask, body: { ...card, text: "second" } })).toMatchObject({ result: { kind: "message", text: "second" } });
    homou.answerCard(id, "sent");
    await today();
    await homou.run("homou_call", ask);
    expect([...homou.cards.values()]).toMatchObject([{ id, status: "sent" }, { text: "second" }, { text: "hello", status: "waiting" }]);
  });

  it("names the card in a STOP when the answer of Homou to homou_call got lost", async () => {
    const add = homou.cards.set.bind(homou.cards);
    homou.cards.set = (key, value) => {
      add(key, value);
      throw new Error("connection lost");
    };
    const ask = { method: "POST", path: "/social", body: { contactId: kim, site: "x", kind: "message", text: "hello" } };
    await refusal("homou_call", ask);
    homou.cards.set = add;
    expect(await homou.run("gtm_inbox", { op: "stop.add", target: "kim@acme.example.test" })).toMatchObject({ draftsPaused: 1, draftsStillInHomou: 1, pressSkip: expect.stringContaining("Kim Lee on x") as string });
    expect(await refusal("homou_call", ask)).toContain("STOP");
    expect(homou.cards.size).toBe(1);
  });

  it("keeps a card for somebody who is away off the list until they are back", async () => {
    const id = await stage();
    const back = new Date(Date.now() + 9 * DAY).toISOString().slice(0, 10);
    const away = { op: "ingest", from_addr: "kim@acme.example.test", contact_id: kim, body_text: `Out of office until ${back}.` };
    expect(await homou.run("gtm_inbox", away)).toMatchObject({ draftsDeferred: 1, draftsStillInHomou: 1, pressSkip: PRESS_SKIP });
    expect(await refusal("gtm_outreach", { op: "draft.stage_homou", id })).toContain(`planned for ${back}`);
    homou.engine.db.exec("UPDATE outreach_drafts SET scheduled_for = 1");
    await outreach("draft.stage_homou", { id });
    expect([...homou.cards.values()]).toMatchObject([{ id, status: "waiting" }]);
    expect(await readDraft(id)).toMatchObject({ status: "staged" });
  });

  it("says when Homou is too old for cards, and leaves the draft as it was", async () => {
    homou.setCardsKnown(false);
    const made = await draft();
    const before = await readDraft(made["id"]);
    const error = await refusal("gtm_outreach", { op: "draft.stage_homou", id: made["id"] });
    expect(error).toBe("This Homou is too old for messages on LinkedIn, X and other sites, so nothing was staged: update Homou first, the draft stays as it was");
    expect(await readDraft(made["id"])).toMatchObject({ status: before["status"], body: "hello", homou_approval_id: null });
    expect(await refusal("homou_call", { method: "POST", path: "/social", body: { contactId: kim, site: "x", kind: "message", text: "hello" } })).toBe(error);
    expect((await outreach("draft.list", {}))["drafts"]).toHaveLength(1);
    const email = await draft({ channel: "email", subject: "Hi" });
    expect(await outreach("draft.stage_homou", { id: email["id"] })).toMatchObject({ draft: { status: "staged" } });
    homou.setCardsKnown(true);
    await outreach("draft.stage_homou", { id: made["id"] });
    expect(homou.cards.size).toBe(1);
  });

  it("lets homou_call add a card through the same checks and touch nothing else about cards", async () => {
    await homou.run("gtm_markets", { op: "claim.upsert", code: "D1", polarity: "dont_say", text: "guaranteed returns" });
    const eve = await save("Eve Stone");
    await homou.run("gtm_inbox", { op: "stop.add", target: "eve@acme.example.test" });
    const card = { contactId: kim, site: "linkedin", kind: "message", text: "hello" };
    const post = (body: Row, more: Row = {}) => ({ method: "POST", path: "/api/social", body, ...more });
    for (const [request, reason] of [
      [post({ ...card, text: "guaranteed returns" }), "Claims Truth Guard"],
      [post({ ...card, contactId: eve }), "STOP"],
      [post({ ...card, address: "https://x.com/kimlee, https://x.com/eve" }), "not exactly one profile"],
      [post({ ...card, contactId: undefined }), "name the one contact"],
      [post(card, { contact_id: eve }), "one contact"],
      [post({ ...card, id: "mine" }), "not id"],
      [post({ ...card, status: "sent" }), "not status"],
      [post({ ...card, site: "email" }), "no cards"],
      [post({ ...card, text: "" }), "needs a text"],
      [post({ ...card, kind: "comment" }), "names its post"],
      [post(card, { segment_id: "unknown" }), "unknown"],
      ...["/social/c1/status", "/social/answers", "/social/limits", "/social/c1"].flatMap((path) => ["POST", "PATCH"].map((method) => [{ method, path, body: { status: "sent" } }, "Zero Autonomous Sends"] as const)),
    ] as const) {
      expect(await refusal("homou_call", request)).toContain(reason);
    }
    expect(homou.cards.size).toBe(0);

    const { result } = await homou.run("homou_call", post(card));
    const id = (result as Row)["id"];
    expect([...homou.cards.values()]).toMatchObject([{ id, status: "waiting", address: "https://www.linkedin.com/in/kim-lee-1a2b/", ...card }]);
    const [followed = {}] = (await outreach("draft.list", {}))["drafts"] as Row[];
    expect(followed).toMatchObject({ status: "staged", channel: "linkedin", message_kind: "message", body: "hello", homou_approval_id: id });
    await outreach("draft.edit", { id: followed["id"], body: "second text" });
    expect([...homou.cards.values()]).toMatchObject([{ id, text: "second text" }]);
    expect(await homou.run("homou_call", { path: "/social" })).toMatchObject({ result: [{ id }] });
    homou.answerCard(id, "skipped");
    await today();
    expect(await readDraft(followed["id"])).toMatchObject({ status: "skipped" });
  });
});
