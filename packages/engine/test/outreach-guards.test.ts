// spec/engine/index.md, "Story: Enforce outreach safety"
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { hashSuppressionTarget } from "../src/index.ts";
import { engineWithHomou } from "./fake-homou.ts";
import type { EngineWithHomou } from "./fake-homou.ts";

type Row = Record<string, unknown>;
const YEAR = new Date().getUTCFullYear();

describe("Outreach guards", () => {
  let homou: EngineWithHomou;

  beforeEach(async () => {
    homou = await engineWithHomou({ modules: ["claims", "signals"] });
  });
  afterEach(() => {
    homou.close();
  });

  const stage = async (args: Row) => (await homou.run("gtm_outreach", { op: "draft.stage", ...args }))["draft"] as Row;
  const refusal = async (tool: Parameters<EngineWithHomou["run"]>[0], args: Row) => {
    const res = await homou.engine.execute(tool, args);
    expect(res.ok).toBe(false);
    return res.error ?? "";
  };

  it("lets homou_call neither send, approve nor change address, however the path is written", async () => {
    await homou.run("gtm_inbox", { op: "stop.add", target: "no@acme.example" });
    homou.calls.length = 0;
    for (const path of [
      "messages",
      "/api/messages/",
      "/messages?x=1",
      "//api//messages",
      "/api/contacts/../messages",
      "/api/mess%61ges",
      "/contacts/message",
      "/ai/approvals/a1/approve",
      "/workflows/w1/publish",
      "/workflows/w1/people",
      "/mcp",
    ]) {
      const error = await refusal("homou_call", { method: "POST", path, body: { approvalId: "made-up", body: "hi" } });
      expect(error).toContain("Zero Autonomous Sends");
    }
    const approval = { method: "POST", path: "/ai/approvals?x=1", body: { tool: "send_email", args: { to: "no@acme.example", body: "hi" } } };
    expect(await refusal("homou_call", approval)).toContain("STOP");
    expect(await refusal("homou_call", { ...approval, workspace_id: "typo" })).toBe("Workspace not found");
    expect(homou.calls).toEqual([]);

    expect(await refusal("homou_call", { path: "contacts?limit=5", homou_url: "https://other.example" })).toContain('does not know "homou_url"');
    await homou.run("homou_call", { path: "contacts?limit=5" });
    expect(homou.calls).toMatchObject([{ url: "http://127.0.0.1:4747/api/contacts?limit=5", authorized: true }]);
  });

  it("recognises the same person in every spelling and refuses what is no address", async () => {
    await homou.run("gtm_inbox", { op: "ingest", from_addr: "Ann Lee <Ann@acme.example>", body_text: "please unsubscribe me" });
    expect(await refusal("gtm_outreach", { op: "draft.stage", email: "ann@acme.example", body: "hi" })).toContain("STOP");
    await homou.run("gtm_inbox", { op: "stop.add", target: "@dana" });
    expect(await refusal("gtm_outreach", { op: "draft.stage", recipient_handle: "Dana", channel: "x", body: "hi" })).toContain("STOP");
    await homou.run("gtm_inbox", { op: "stop.add", target: "https://www.rival.example/about", kind: "domain" });
    expect(await refusal("gtm_outreach", { op: "draft.stage", email: "sales@rival.example", body: "hi" })).toContain("STOP");
    expect(hashSuppressionTarget("+1 (555) 010-2222", "phone")).toBe(hashSuppressionTarget("+15550102222", "phone"));
    expect(await refusal("gtm_inbox", { op: "stop.add", target: "not an address", kind: "email" })).toContain("not a valid email");
  });

  it.each([
    ["STOP", "SuppressForever"],
    ["Stop.\n\nSent from my phone", "SuppressForever"],
    ["Hi, please remove me from your list. Thanks, Ann", "SuppressForever"],
    ["Please stop emailing me", "SuppressForever"],
    ["> Reply STOP to opt out.\n\nunsubscribe", "SuppressForever"],
    ["Yes please, Tuesday works.\n> Reply STOP to opt out.", "PauseWave"],
    ["Yes please.\n\nOn Tue, Dec 1, Alpha wrote:\nHello Ann\nReply STOP to opt out.", "PauseWave"],
    ["We can't stop talking about it. Call me Tuesday?", "PauseWave"],
    ["Out of office until 2027-02-01.\n> Reply STOP to opt out.", "DeferUntilResume"],
    ["I would like to opt out", "SuppressForever"],
    ["I want to unsubscribe from these emails", "SuppressForever"],
    ["Please stop these emails", "SuppressForever"],
    ["No more emails please", "SuppressForever"],
    ["Remove my address from your database", "SuppressForever"],
    ["Leave me alone", "SuppressForever"],
    ["Never contact me again", "SuppressForever"],
    ["I no longer wish to receive these emails", "SuppressForever"],
    ["I do not want to receive any more emails from you", "SuppressForever"],
    ["I don't want your emails", "SuppressForever"],
    ["Quit emailing me", "SuppressForever"],
    ["Please don't reach out again", "SuppressForever"],
    ["Take my name off your list", "SuppressForever"],
    ["Please remove this address from your list", "SuppressForever"],
    ["I don't want to wait, can we meet on Monday?", "PauseWave"],
    ["Please take my name off the title slide, then send the deck", "PauseWave"],
    ["We no longer use them, so tell me more", "PauseWave"],
    ["Great, let us talk by the end of the week. Can you send the deck?", "PauseWave"],
    ["Sorry, this landed in my spam folder. Are you GDPR compliant?", "PauseWave"],
  ])("reads %j as %s", async (body_text, outcome) => {
    const reply = await homou.run("gtm_inbox", { op: "ingest", from_addr: "ann@acme.example", body_text });
    expect(reply).toMatchObject({ waveOutcome: outcome, suppressed: outcome === "SuppressForever" });
    expect("checkStop" in reply).toBe(body_text.includes("can't stop"));
  });

  it.each([
    "Not interested",
    "Don't email me, call me instead",
    "Will you delete our data after the trial?",
    "We want to opt out of the AWS contract, can you help?",
    "Bitte keine weiteren E-Mails",
    "Cancel",
    "No longer interested",
    "Please cease all contact",
    "Fuck off",
    "Please refrain from contacting me",
    "Delete me from your database",
    "Remove from list",
    "Ne me contactez plus",
    "Kein Interesse",
    "Hören Sie auf, mir zu schreiben",
    "No me interesa, gracias",
    "停止",
    "Thank you for thinking of us. For the future, please do not\ncontact me about this again.",
    "On Mon, Dec 22, 2026 at 9:00 AM Nubs wrote:\nHi Kim, one more idea for you.\n\nSTOP",
    "On Mon, Dec 22, 2026 at 9:00 AM Nubs wrote:\nHi Kim, one more idea for you.\n\nPlease unsubscribe me",
    "From: Nubs <nubs@alpha.example>\nSent: Monday\nSubject: idea\n\nHi Kim, one more idea.\n\nPlease take me off your list",
  ])("asks a person to read %j", async (body_text) => {
    const reply = await homou.run("gtm_inbox", { op: "ingest", from_addr: "ann@acme.example", body_text });
    expect(reply).toMatchObject({ waveOutcome: "PauseWave", message: { triage_bucket: "check_stop", check_stop: true } });
    expect(await refusal("gtm_outreach", { op: "draft.stage", email: "ann@acme.example", body: "hi" })).toContain("may be a STOP");
  });

  it.each([
    [{ body_text: "Could you please take\nme off your list" }],
    [{ body_text: "We do not need this. I want no\nmore emails from you" }],
    [{ body_text: "unsub" }],
    [{ body_text: "ＳＴＯＰ" }],
    [{ subject: "Re: STOP", body_text: "see subject" }],
    [{ subject: "AW: Re: unsubscribe", body_text: "" }],
  ])("records the STOP in %j", async (reply) => {
    expect(await homou.run("gtm_inbox", { op: "ingest", from_addr: "ann@acme.example", ...reply })).toMatchObject({ suppressed: true });
  });

  it.each([
    "it's a 15 year old asking",
    "my 15 year old son, you are texting his phone",
    "My 15-year-old brother, I’m his twin",
    "I’m 16, is that ok?",
    "I told him \"I'm 16\"",
    "Yes, almost 17 lol",
    "I'll soon be turning 17",
    "me and my sister are turning 16",
    "17F, is this open to me?",
    "I'm in 10th grade.",
    "I'm a high school junior and my dad is a coach.",
    "The owner of this company is 15 years old",
    "Is there a spot for a 16 year old rapper?",
    "I'm a 16 year old app developer",
    "He is only 12 years old, please ask his mother",
    `I was born in ${YEAR - 15}`,
    `My son was born in ${YEAR - 15}. This is his phone.`,
    "Tengo 17 años",
    "This is Ella's mother. You should not be messaging her.",
    "sorry my mom has my phone after 8, what did u want",
    "This number belongs to my kid. Who gave it to you?",
    "Das ist die Nummer meines Sohnes. Er ist 13.",
    "im in yr 10 so no",
    `class of ${YEAR + 2} here, still got two yrs of high school left`,
    "legally i cant open a business account till next yr when im 18",
    "just turned 16 last week!! can i still get the job",
    "Out of office until 2099-01-05. I'm 15",
  ])("asks a person to read %j, which may come from a minor", async (body_text) => {
    const reply = await homou.run("gtm_inbox", { op: "ingest", from_addr: "ann@acme.example", body_text });
    expect(reply).toMatchObject({ suppressed: false, checkStop: expect.stringContaining("under 18") as string, message: { check_stop: true } });
    expect(await refusal("gtm_outreach", { op: "draft.stage", email: "ann@acme.example", body: "hi" })).toContain("under 18");
  });

  it.each([
    "Our company is 12 years old",
    "I have a 12-year-old business",
    "I drive a 10-year-old car",
    "Our system is 10 years old, we want to replace it",
    "My 17-year-old son will be there",
    "My daughter is 6 going on 16, so I'd love to hear about the family plan",
    "I am 18 years old",
    "I'm 17 minutes away",
    "I'm 5 years in at Acme",
    "Almost 10 people signed up",
    "We are turning 15 leads into customers",
    "I am a high school teacher",
    "Our company was born in 2015",
    `I'm a coach for kids born in ${YEAR - 15}`,
    "J'ai 10 ans d'expérience",
    "I teach 8th grade science and would love a demo for our department",
    "We run after school programs for kids aged 6 to 12",
    "I have a 9 year old and a newborn, so keep it short",
    "My daughter just turned 13 so this week is chaos. Try me Monday?",
    "My father still signs the checks, so he needs to be on the call",
    "We signed a contract through 2028, check back then",
    "Seat count is under 18 today, but we plan to hire",
  ])("does not take %j for a minor", async (body_text) => {
    const reply = await homou.run("gtm_inbox", { op: "ingest", from_addr: "ann@acme.example", body_text });
    expect(reply).toMatchObject({ waveOutcome: "PauseWave", message: { triage_bucket: "positive", check_stop: false } });
  });

  it("takes back what waits for a person who may be a minor, until somebody has read the reply", async () => {
    homou.addContact({ id: "c-ann", email: "ann@acme.example" });
    const draft = await stage({ contact_id: "c-ann", email: "ann@acme.example", body: "hi" });
    const waiting = (await homou.run("gtm_outreach", { op: "draft.stage_homou", id: draft["id"] }))["homouApprovalId"];
    await homou.run("gtm_inbox", { op: "ingest", from_addr: "ann@acme.example", contact_id: "c-ann", subject: "I'm 15", body_text: "Who is this?" });
    homou.sayYes(waiting);
    expect(homou.sent).toEqual([]);
    expect(await homou.run("gtm_setup", { op: "today" })).toMatchObject({ nextAction: expect.stringContaining("under 18") as string });
    await homou.run("gtm_inbox", { op: "reply.read", thread_key: "email:ann@acme.example" });
    await stage({ contact_id: "c-ann", email: "ann@acme.example", body: "hi" });

    expect(await homou.run("gtm_inbox", { op: "ingest", from_addr: "ann@acme.example", body_text: "I'm 15, stop texting me" })).toMatchObject({ suppressed: true });
  });

  it("holds a person whose out-of-office reply may be an opt-out, and only moves the date for the others", async () => {
    homou.addContact({ id: "c-ann", email: "ann@acme.example" });
    homou.addContact({ id: "c-bob", email: "bob@acme.example" });
    const [ann, bob] = [await stage({ contact_id: "c-ann", email: "ann@acme.example", body: "hi" }), await stage({ contact_id: "c-bob", email: "bob@acme.example", body: "hi" })];
    const waiting = (await homou.run("gtm_outreach", { op: "draft.stage_homou", id: ann["id"] }))["homouApprovalId"];
    const away = { op: "ingest", body_text: "Out of office until 2099-01-05." };
    const reply = await homou.run("gtm_inbox", { ...away, from_addr: "ann@acme.example", contact_id: "c-ann", body_text: `${away.body_text} Please do not contact me about this.` });
    expect(reply).toMatchObject({ waveOutcome: "DeferUntilResume", message: { triage_bucket: "check_stop", check_stop: true }, draftsPaused: 1, draftsStillInHomou: 0 });
    expect(homou.approvals.get(String(waiting))).toMatchObject({ status: "denied" });
    expect(await homou.run("gtm_inbox", { ...away, from_addr: "bob@acme.example", contact_id: "c-bob" })).toMatchObject({ message: { triage_bucket: "ooo_away", check_stop: false } });
    const drafts = (await homou.run("gtm_outreach", { op: "draft.list" }))["drafts"] as Row[];
    expect(drafts.find((draft) => draft["id"] === ann["id"])).toMatchObject({ status: "paused_gate" });
    expect(drafts.find((draft) => draft["id"] === bob["id"])).toMatchObject({ status: "pending_approval", scheduled_for: Date.parse("2099-01-05") });
  });

  it("does not take our own words in a reply for an opt-out", async () => {
    await stage({ email: "ann@acme.example", subject: "Stop paying twice for GPUs", body: "Hi Ann,\nno more emails between teams, one queue. Not interested? Tell me why." });
    const quoted = "Sounds good, call me on Friday.\n\nFrom: Nubs <nubs@alpha.example>\nSubject: Stop paying twice for GPUs\n\nHi Ann, no more emails\nbetween teams, one queue. Not interested? Tell me why.";
    for (const reply of [{ subject: "Re: Stop paying twice for GPUs", body_text: quoted }, { subject: "RE: Friday", body_text: "Works for me.\n\nOn Tue, Dec 1, Nubs wrote:\nHi Ann, shall we talk?" }]) {
      expect(await homou.run("gtm_inbox", { op: "ingest", from_addr: "ann@acme.example", ...reply })).toMatchObject({ message: { triage_bucket: "positive", check_stop: false } });
    }
    await stage({ email: "ann@acme.example", body: "Friday it is" });
  });

  it("records a clear STOP and holds a possible one even when the caller calls it something else", async () => {
    const ingest = { op: "ingest", from_addr: "ann@acme.example", reply_kind: "LiveReply" };
    for (const body_text of ["Please don't email me about this.", "Not interested in Friday, but Monday works"]) {
      const reply = await homou.run("gtm_inbox", { ...ingest, body_text });
      expect(reply).toMatchObject({ suppressed: false, replyKind: "LiveReply", message: { triage_bucket: "check_stop", check_stop: true } });
      expect(await refusal("gtm_outreach", { op: "draft.stage", email: "ann@acme.example", body: "hi" })).toContain("may be a STOP");
      await homou.run("gtm_inbox", { op: "reply.read", thread_key: "email:ann@acme.example" });
    }
    await stage({ email: "ann@acme.example", body: "Monday it is" });
    expect(await homou.run("gtm_inbox", { ...ingest, body_text: "STOP" })).toMatchObject({ suppressed: true });
  });

  it("takes the text back from Homou before a staged draft changes, and stages only open drafts it can send", async () => {
    homou.addContact({ id: "c1", email: "zoe@acme.example" });
    const draft = await stage({ contact_id: "c1", email: "zoe@acme.example", subject: "Hi", body: "first text" });
    const first = (await homou.run("gtm_outreach", { op: "draft.stage_homou", id: draft["id"] }))["homouApprovalId"];
    expect(homou.approvals.get(String(first))).toMatchObject({ status: "pending", args: { contactId: "c1", subject: "Hi", body: "first text" } });
    expect(await refusal("gtm_outreach", { op: "draft.stage_homou", id: draft["id"] })).toContain("staged");

    homou.setOnline(false);
    expect(await refusal("gtm_outreach", { op: "draft.edit", id: draft["id"], body: "second text" })).toContain("could not be withdrawn");
    homou.setOnline(true);
    const edited = await homou.run("gtm_outreach", { op: "draft.edit", id: draft["id"], body: "second text" });
    expect(homou.approvals.get(String(first))).toMatchObject({ status: "denied" });
    expect(edited).toMatchObject({ draft: { status: "pending_approval", homou_approval_id: null, body: "second text" } });

    const second = (await homou.run("gtm_outreach", { op: "draft.stage_homou", id: draft["id"] }))["homouApprovalId"];
    const stop = await homou.run("gtm_inbox", { op: "stop.add", target: "zoe@acme.example" });
    expect(stop).toMatchObject({ draftsPaused: 1, draftsStillInHomou: 0, homouBlocklistMirrored: true });
    expect(homou.approvals.get(String(second))).toMatchObject({ status: "denied" });

    const skipped = await stage({ email: "kim@acme.example", body: "hello" });
    await homou.run("gtm_outreach", { op: "draft.skip", id: skipped["id"] });
    expect(await refusal("gtm_outreach", { op: "draft.stage_homou", id: skipped["id"] })).toContain("skipped");
    const elsewhere = await stage({ recipient_handle: "kim", channel: "github", body: "hello" });
    expect(await refusal("gtm_outreach", { op: "draft.stage_homou", id: elsewhere["id"] })).toContain("by hand");
    const expired = await stage({ email: "kim@acme.example", body: "hello", expires_at: 1_600_000_000_000 });
    expect(await refusal("gtm_outreach", { op: "draft.stage_homou", id: expired["id"] })).toContain("expired");
    const nobody = await stage({ email: "kim@acme.example", body: "hello" });
    expect(await refusal("gtm_outreach", { op: "draft.stage_homou", id: nobody["id"] })).toContain("contact.upsert");
  });

  it("leaves the yes to a person in Homou, and dispatch.check believes nobody else", async () => {
    homou.addContact({ id: "c1", email: "zoe@acme.example" });
    const draft = await stage({ contact_id: "c1", email: "zoe@acme.example", subject: "Hi", body: "hello" });
    const check = async () => await homou.run("gtm_outreach", { op: "dispatch.check", id: draft["id"] });
    expect(await refusal("gtm_outreach", { op: "draft.approve", id: draft["id"] })).toContain("For review");
    expect(await refusal("gtm_outreach", { op: "dispatch.check", id: draft["id"], armed: true })).toContain('does not know "armed"');

    homou.engine.db
      .prepare("UPDATE outreach_drafts SET status = 'approved', approval_token_sig = 'signed by an older version', approved_by = 'agent' WHERE id = ?")
      .run(String(draft["id"]));
    homou.engine.db.exec(`UPDATE workspaces SET safety_json = '{"armed":true}'`);
    expect(await check()).toMatchObject({ allowed: false, checks: { armed: true, approvalOk: false } });

    const approval = (await homou.run("gtm_outreach", { op: "draft.stage_homou", id: draft["id"] }))["homouApprovalId"];
    expect(await check()).toMatchObject({ allowed: false });
    homou.sayYes(approval);
    expect(homou.sent).toMatchObject([{ to: "zoe@acme.example", body: "hello" }]);
    expect(await check()).toMatchObject({ allowed: true, checks: { approvalOk: true } });

    homou.engine.db.exec(`UPDATE workspaces SET safety_json = '{"armed":false}'`);
    expect(await check()).toMatchObject({ allowed: false });
    expect(await refusal("gtm_outreach", { op: "draft.edit", id: draft["id"], body: "changed" })).toContain("already approved");
  });

  it("checks in homou_call exactly the text and every address that Homou gets", async () => {
    homou.addContact({ id: "c1", email: "zoe@acme.example" });
    homou.addContact({ id: "c2", email: "eve@stop.example" });
    await homou.run("gtm_markets", { op: "claim.upsert", code: "D1", polarity: "dont_say", text: "guaranteed returns" });
    await homou.run("gtm_inbox", { op: "stop.add", target: "eve@stop.example" });
    const post = (body: Row, more: Row = {}) => ({ method: "POST", path: "/ai/approvals", body: { tool: "send_email", ...body }, ...more });
    const clean = { contactId: "c1", subject: "Hi", body: "hello" };

    for (const [request, reason] of [
      [post({ args: { ...clean, body: "guaranteed returns" }, input: {} }), "either args or input"],
      [post({ args: { ...clean, footer: { text: "guaranteed returns" } } }), "Claims Truth Guard"],
      [post({ input: { ...clean, cc: "Bob <bob@acme.example>, eve@stop.example" } }), "STOP"],
      [post({ args: { ...clean, to: ["zoe@acme.example", "eve@stop.example"] } }), "STOP"],
      [post({ args: { ...clean, bcc: "nobody" } }), "not an address"],
      [post({ args: { ...clean, contactId: "c2" } }), "STOP"],
      [post({ contactId: "c2", args: { subject: "Hi", body: "hello" } }, { contact_id: "c1" }), "one contact"],
      [post({ args: { ...clean, contactId: "c9" } }), "does not have the contact c9"],
      [post({ args: { subject: "Hi", body: "hello" } }), "name the one contact"],
      [post({ tool: "message_people", input: { contactIds: ["c1"], channel: "sms", body: "hello" } }), "Only send_email and send_sms"],
      [post({ tool: "message_people", input: { filters: { match: "all", conditions: [] }, channel: "sms", body: "hello" } }), "Only send_email and send_sms"],
      [post({ tool: "set_do_not_disturb", input: { contactId: "c2", all: false } }), "Only send_email and send_sms"],
      [post({ args: { ...clean, to: "other@acme.example" } }), "would write to zoe@acme.example"],
    ] as const) {
      expect(await refusal("homou_call", request)).toContain(reason);
    }
    expect(homou.approvals.size).toBe(0);
    expect(await refusal("homou_call", { method: "PATCH", path: "/contacts/c2", body: { dnd: { all: false } } })).toContain("never off");
    for (const dnd of [{}, { sms: true }]) await homou.run("homou_call", { method: "PATCH", path: "/contacts/c2", body: { dnd } });
    expect(homou.contacts.get("c2")).toMatchObject({ dnd: { all: true, sms: true } });
    homou.addContact({ id: "c3", email: "uma@acme.example" });
    await homou.run("homou_call", { method: "PATCH", path: "/contacts/c3", body: { dnd: { sms: true }, city: "Ghent" } });
    expect(homou.contacts.get("c3")).toMatchObject({ dnd: { sms: true }, city: "Ghent" });
    expect(await refusal("homou_call", post({ args: { ...clean, contactId: "c3" } }))).toContain("asked for no contact in Homou");

    await homou.run("homou_call", post({ args: JSON.stringify({ ...clean, cc: '"Lee, Bob" <bob@acme.example>' }) }));
    expect([...homou.approvals.values()]).toMatchObject([{ status: "pending", args: { ...clean, cc: '"Lee, Bob" <bob@acme.example>' } }]);
    expect((await homou.run("gtm_outreach", { op: "draft.list" }))["drafts"]).toMatchObject([{ status: "staged", channel: "email", subject: "Hi", body: "hello", homou_contact_id: "c1" }]);
    await homou.run("gtm_inbox", { op: "ingest", from_addr: "ann@acme.example", body_text: "Not interested" });
    expect([...homou.approvals.values()]).toMatchObject([{ status: "pending" }]);
    await homou.run("gtm_inbox", { op: "ingest", from_addr: "zoe@acme.example", contact_id: "c1", body_text: "Not interested" });
    expect([...homou.approvals.values()]).toMatchObject([{ status: "denied" }]);
  });

  it("applies the same checks to drafts from signals and replies", async () => {
    await homou.run("gtm_inbox", { op: "stop.add", target: "no@acme.example" });
    const contact = (await homou.run("gtm_crm", { op: "contact.upsert", name: "No Body", email: "no@acme.example" }))["contact"] as Row;
    const signal = (await homou.run("gtm_signals", { op: "record", summary: "CTO left", contact_id: contact["id"] }))["signal"] as Row;
    const text = { subject: "infra", body: "hello" };
    expect(await refusal("gtm_signals", { op: "stage_draft", signal_id: signal["id"] })).toContain("requires body");
    expect(await refusal("gtm_signals", { op: "stage_draft", signal_id: signal["id"], ...text })).toContain("STOP");

    await homou.run("gtm_inbox", { op: "ingest", from_addr: "pat@acme.example", subject: "Re: infra", body_text: "Tell me more" });
    const reply = await homou.run("gtm_inbox", { op: "reply.stage", thread_key: "email:pat@acme.example", body: "Sure" });
    expect(reply["draft"]).toMatchObject({ recipient_email: "pat@acme.example", subject: "Re: infra", expires_at: expect.any(Number) as number });
    await homou.run("gtm_inbox", { op: "stop.add", target: "pat@acme.example" });
    expect(await refusal("gtm_inbox", { op: "reply.stage", thread_key: "email:pat@acme.example", body: "Sure" })).toContain("STOP");
  });

  it("keeps a Don't Say rule's pattern when only its text changes", async () => {
    const claim = { op: "claim.upsert", code: "D1", polarity: "dont_say", text: "no certification claims", pattern_regex: "fedramp", requires_review: "legal" };
    await homou.run("gtm_markets", claim);
    const updated = await homou.run("gtm_markets", { op: "claim.upsert", code: "D1", text: "never claim a certification" });
    expect(updated["claim"]).toMatchObject({ polarity: "dont_say", pattern_regex: "fedramp", requires_review: "legal" });
    expect(await stage({ email: "ok@acme.example", body: "We are FedRAMP ready" })).toMatchObject({ status: "paused_gate" });
    expect(await refusal("gtm_markets", { ...claim, polarity: "never_say" })).toContain("polarity");
    expect(await refusal("gtm_markets", { ...claim, pattern_regex: "(" })).toContain("regular expression");
  });

  it("keeps one Homou task per event, due three weeks before the deadline", async () => {
    const day = 86_400_000;
    const deadline = Date.now() + 60 * day;
    const event = (await homou.run("gtm_signals", { op: "event.upsert", title: "CfP", deadline_at: deadline, eligibility_verdict: "go" }))["event"] as Row;
    expect(homou.calls.at(-1)).toMatchObject({ method: "POST", path: "/tasks", body: { dueAt: deadline - 21 * day } });
    await homou.run("gtm_signals", { op: "event.upsert", id: event["id"], title: "CfP moved", deadline_at: deadline + day });
    const tasks = homou.calls.filter((call) => call.path.startsWith("/tasks"));
    expect(tasks.map((call) => call.method)).toEqual(["POST", "PATCH"]);
    expect(tasks[1]?.body["dueAt"]).toBe(deadline - 20 * day);
    const listed = (await homou.run("gtm_signals", { op: "list" }))["signals"] as Row[];
    expect(JSON.parse(String(listed[0]?.["evidence_json"]))).toMatchObject({ eligibility_verdict: "go" });
  });
});
