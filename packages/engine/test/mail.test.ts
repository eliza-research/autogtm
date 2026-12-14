import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, onTestFinished, test, vi } from "vitest";
import { draftMail, mailReviews, pollMail, verifyMail } from "../src/correspondence.ts";
import { reserve } from "../src/dispatch.ts";
import { Workspace } from "../src/engine.ts";
import { fingerprint } from "../src/ledger.ts";
import {
  createGmailDraft, readGmailReplies, saveMailDraft, startMailEmulator, verifyGmailSender, type MailThread,
} from "../src/mail.ts";

const sender = "pilot@studio.example";
const target = "mira+walk@market.example";
const subject = "The pilot you requested";
const body = "Mira,\n\nHere’s the outline 📝.\r\n\tPlan a walk.\n100 Example Plaza\nReply STOP to opt out.";
const product = "walk";
const route = "/gmail/v1/users/me/";
const profile = "GET " + route + "profile";
const createDraft = "POST " + route + "drafts";
const proposal = {
  id: "invite", accountId: "studio", channel: "email", kind: "message", contactId: "mira",
  source: "https://studio.example/pilot", campaign: "walks", subject, body,
};

function setup(title = subject, owner = sender, recipient = target) {
  const directory = mkdtempSync(join(tmpdir(), "autogtm-mail-"));
  const path = join(directory, "review.eml");
  const workspace = new Workspace(":memory:");
  onTestFinished(() => {
    workspace.close();
    rmSync(directory, { recursive: true, force: true });
  });
  workspace.create({ brief: {
    id: product, name: "Walk", url: "https://studio.example", description: "A pilot walk",
    audience: "Venues", markets: ["New York"], goals: ["One meeting"], channels: ["email"],
  } });
  const run = (command: string, input: unknown) => workspace.run(product, command, input);
  run("account", {
    id: proposal.accountId, channel: "email", sender: owner, postalAddress: "100 Example Plaza",
    mail: { configured: true, enabled: true, allowlist: [recipient], verifiedAt: workspace.now() },
    dailyCap: 5, warmupDay: 3, risk: 0, linkFree: true, suspended: false,
  });
  run("contact", {
    id: proposal.contactId, name: "Mira", company: "Market", segment: "Venue", role: "buyer",
    profiles: { email: recipient, instagram: "@mira" }, sources: ["https://market.example/team"],
    timeZone: "America/New_York", basis: "consent", permission: "Requested a pilot",
    minor: false, banned: false, fit: { audience: true, market: true, stage: true, size: true },
  });
  run("draft", { ...proposal, subject: title });
  const tables = workspace.tables(product);
  function claim(id = proposal.id) {
    const { fingerprint } = tables.actions.get(id);
    run("approve", { id, fingerprint, reviewer: "Editor" });
    return workspace.store.transaction(() => reserve(tables, product, id, workspace.now(), fingerprint));
  }
  return { workspace, path, tables, run, claim };
}

async function emulator(mailbox = sender) {
  const service = await startMailEmulator(mailbox);
  onTestFinished(service.close);
  return service;
}

// spec/engine/index.md, "Story: Review one exact action before release"
test("only a reserved exact action produces private CRLF MIME and one byte-identical Gmail draft", async () => {
  const { path, claim, tables } = setup();
  expect(() => saveMailDraft(tables.actions.get("invite"), path)).toThrow("Reserve");
  const action = claim();
  const draft = saveMailDraft(action, path);
  const bytes = readFileSync(path);
  expect(statSync(path).mode & 0o777).toBe(0o600);
  expect(draft.sha256).toBe(createHash("sha256").update(bytes).digest("hex"));
  const mime = bytes.toString("utf8");
  expect(mime).not.toMatch(/(?<!\r)\n|\r(?!\n)/);
  const [head, content] = mime.split("\r\n\r\n");
  expect(head.split("\r\n")).toEqual([
    expect.stringMatching(/^Date: .+ \+0000$/), "From: " + sender, "To: " + target, "Subject: " + subject,
    expect.stringMatching(/^Message-ID: <[a-f0-9]{64}@studio\.example>$/), "X-Unsent: 1", "MIME-Version: 1.0",
    "Content-Type: text/plain; charset=UTF-8", "Content-Transfer-Encoding: base64",
  ]);
  expect(head).toContain("Message-ID: " + draft.messageId);
  expect(content.split("\r\n").every(line => line.length <= 76)).toBe(true);
  expect(Buffer.from(content, "base64").toString("utf8")).toBe(body.replaceAll(/\r?\n/g, "\r\n"));
  expect(() => saveMailDraft(action, path)).toThrow(/EEXIST/);
  const service = await emulator();
  const receipt = await createGmailDraft(action, draft, service);
  expect(service.calls).toEqual([profile, createDraft]);
  expect(service.drafts).toHaveLength(1);
  const [stored] = service.drafts;
  expect(Buffer.from(stored.message.raw, "base64url")).toEqual(bytes);
  expect(receipt).toMatchObject({ draftId: stored.id, draftMessageId: stored.message.id, threadId: stored.message.threadId,
    messageId: draft.messageId, actionId: action.packet.id, fingerprint: action.fingerprint, sender, target, subject });
  expect(tables.actions.get("invite").state.phase).toBe("Reserved");
  await expect(readGmailReplies(action, receipt, service)).rejects.toThrow("Reconcile");
  expect(service.calls).toHaveLength(2);
});

// spec/engine/index.md, "Story: Review one exact action before release"
test("encodes long Unicode subjects and literal encoded words without splitting UTF-8 characters", () => {
  const title = "=?UTF-8?B?YWJj?=  " + "Walk 🦋 café 日本語 ".repeat(12).trim();
  const { path, claim } = setup(title);
  saveMailDraft(claim(), path);
  const encoded = readFileSync(path, "utf8").split("Subject: ")[1].split("\r\nMessage-ID:")[0];
  const words = encoded.split("\r\n ");
  expect(words.length).toBeGreaterThan(1);
  const decoded = words.map(word => {
    expect(word.length).toBeLessThanOrEqual(75);
    expect(word).toMatch(/^=\?UTF-8\?B\?[a-zA-Z0-9+/]+=*\?=$/);
    return Buffer.from(word.slice(10, -2), "base64").toString("utf8");
  });
  expect(decoded.join("")).toBe(title);
});

// spec/engine/index.md, "Story: Review one exact action before release"
test("rejects injection, aliases of self, changed bytes, altered packets and unreviewed destinations before HTTP", async () => {
  const { path, claim } = setup();
  const action = claim();
  for (const patch of [
    { target: target + ",other@market.example" }, { sender: "Someone <" + sender + ">" }, { target: "two..dots@market.example" },
    { sender: "a@gmail.com", target: "a+tag@googlemail.com" }, { target: "mira@-market.example" }, { target: "a".repeat(65) + "@market.example" },
    { subject: "Hi\r\nBcc: other@market.example" }, { subject: "Hi\u2028To: another" }, { subject: "" },
    { body: "Hi\0!" }, { body: "Hi\rBcc: someone" }, { body: "Bad\ud800" }, { channel: "sms" }, { asset: "extra" },
  ]) {
    const packet = { ...action.packet, ...patch };
    expect(() => saveMailDraft({ ...action, packet, fingerprint: fingerprint(packet) }, path)).toThrow();
  }
  expect(() => saveMailDraft(action, path + ".txt")).toThrow(".eml");
  const service = await emulator();
  const draft = saveMailDraft(action, path);
  const altered = { ...action, packet: { ...action.packet, body: "changed" } };
  await expect(createGmailDraft(altered, draft, service)).rejects.toThrow("reviewed");
  await expect(createGmailDraft(action, { ...draft, target: sender }, service)).rejects.toThrow("differs");
  for (const origin of ["https://gmail.googleapis.com", "http://127.0.0.1", "http://127.0.0.1:0",
    "http://user@127.0.0.1:5444", "http://localhost:5555", "http://127.0.0.1:4500/elsewhere"]) {
    await expect(createGmailDraft(action, draft, { origin })).rejects.toThrow("loopback");
  }
  writeFileSync(path, readFileSync(path, "utf8").replace("MIME-Version: 1.0", "MIME-Version: 2.0"));
  await expect(createGmailDraft(action, draft, service)).rejects.toThrow("contents changed");
  expect(service.calls).toEqual([]);
});

// spec/engine/index.md, "Story: Review one exact action before release"
test("checks the signed-in primary address with an isolated rehearsal credential", async () => {
  const service = await emulator();
  vi.stubEnv("AUTOGTM_GMAIL_TOKEN", "unusable rehearsal value");
  onTestFinished(() => { vi.unstubAllEnvs(); });
  await expect(verifyGmailSender(sender, service)).resolves.toEqual({ sender });
  await expect(verifyGmailSender(target, service)).rejects.toMatchObject({ state: "takeover" });
  await expect(verifyGmailSender("invalid", service)).rejects.toThrow("single Gmail sender");
  expect(service.calls).toEqual([profile, profile]);
});

// spec/engine/index.md, "Story: Review one exact action before release"
test("a different signed-in sender prevents creating a draft", async () => {
  const { path, claim } = setup();
  const action = claim();
  const service = await emulator("pilot+other@studio.example");
  await expect(createGmailDraft(action, saveMailDraft(action, path), service)).rejects.toMatchObject({ state: "takeover" });
  expect(service.calls).toEqual([profile]);
  expect(service.drafts).toEqual([]);
});

// spec/engine/index.md, "Story: Review one exact action before release"
test("does not follow redirects or retry rejected, unauthorized or unacknowledged drafts", async () => {
  for (const fault of ["refused", "auth", "redirect", "lost", "malformed"] as const) {
    const { path, claim, tables } = setup();
    const service = await emulator();
    const action = claim();
    service.fault = fault;
    const state = fault === "refused" ? "rejected" : fault === "auth" ? "takeover" : "uncertain";
    await expect(createGmailDraft(action, saveMailDraft(action, path), service)).rejects.toMatchObject({ state });
    expect(service.calls).toEqual([profile, createDraft]);
    expect(service.drafts).toHaveLength(fault === "lost" || fault === "malformed" ? 1 : 0);
    expect(tables.actions.get("invite").state.phase).toBe("Reserved");
  }
});

const data = (value: string) => ({ data: Buffer.from(value).toString("base64url") });
const fields = (headers: Record<string, string>) => Object.entries(headers).map(([name, value]) => ({ name, value }));
type Message = Awaited<ReturnType<typeof startMailEmulator>>["messages"][number];

function incoming(thread: MailThread, id: string, value: string, extra: Record<string, string> = {}): Message {
  return {
    id, threadId: thread.threadId, labelIds: ["INBOX"],
    payload: { mimeType: "text/plain", body: data(value), headers: fields({
      From: '"Mira, Demo" <' + thread.target + ">", To: thread.sender, Subject: "Re: " + subject,
      "Message-Id": "<" + id + "@market.example>", "In-Reply-To": thread.messageId, ...extra,
    }) },
  };
}

async function inbox(owner = sender, recipient = target) {
  const fixture = setup(subject, owner, recipient);
  const { workspace, path, run, tables } = fixture;
  const service = await emulator(owner);
  const { fingerprint: hash } = tables.actions.get(proposal.id);
  run("approve", { id: proposal.id, fingerprint: hash, reviewer: "Editor" });
  const saved = await draftMail(workspace, product, { id: proposal.id, fingerprint: hash, destination: "rehearse", path }, service);
  if (!saved.threadId) throw new Error("No thread ID");
  const thread = { ...saved, threadId: saved.threadId, sender: owner, target: recipient, subject };
  const sent: Message = {
    id: "sent1", threadId: thread.threadId, labelIds: ["SENT"],
    payload: { mimeType: "text/plain", headers: fields({ From: owner, To: recipient, Subject: subject, "Message-ID": thread.messageId }) },
  };
  service.messages.push(sent);
  run("reconcile", { id: "invite", outcome: "confirmed", evidence: sent.id, reviewer: "Operator" });
  const confirmed = tables.actions.get("invite");
  async function record() {
    const result = await readGmailReplies(confirmed, thread, service);
    for (const reply of result.replies) run("reply", reply);
    return result;
  }
  const poll = () => pollMail(workspace, product, { id: proposal.id }, service);
  return { ...fixture, confirmed, service, sent, thread, record, poll };
}

// spec/engine/index.md, "Story: Attribute responses and honor opt-outs"
// spec/engine/index.md, "Story: Review one exact action before release"
test("reads a direct reply once, skips attachments and quoted copy, and binds the next draft to the reviewed conversation", async () => {
  const { service, thread, record, tables, claim, path, run } = await inbox();
  const reply = incoming(thread, "reply1", "");
  reply.payload = { mimeType: "multipart/mixed", headers: reply.payload.headers, parts: [
    { mimeType: "text/plain", filename: "stop.txt", body: data("STOP") },
    { mimeType: "message/rfc822", parts: [{ mimeType: "text/plain", body: data("STOP") }] },
    { mimeType: "multipart/alternative", parts: [
      { mimeType: "text/plain", body: data("Yes, let's meet.\r\n\r\nOn Mon, Studio wrote:\r\n> Reply STOP to opt out.") },
      { mimeType: "text/html", body: data("<strong>STOP</strong>") },
    ] },
  ] };
  service.messages.push(reply);
  const { replies, review } = await record();
  expect(review).toEqual([]);
  expect(replies).toMatchObject([{ from: target, actionId: "invite", body: "Yes, let's meet.\n\nOn Mon, Studio wrote:\n> Reply STOP to opt out." }]);
  expect(await record()).toEqual({ replies, review });
  expect(tables.replies.list()).toMatchObject([{ type: "positive", human: true }]);
  expect(tables.suppressed.list()).toHaveLength(0);
  run("draft", { ...proposal, kind: "reply", id: "answer", subject: "Re: " + subject, parent: "invite" });
  const followup = claim("answer");
  const file = path + ".reply.eml";
  expect(() => saveMailDraft(followup, file)).toThrow("matching saved");
  expect(() => saveMailDraft(followup, file, { ...thread, target: sender })).toThrow("matching saved");
  const draft = saveMailDraft(followup, file, thread);
  expect(readFileSync(file, "utf8")).toContain("In-Reply-To: " + thread.messageId + "\r\nReferences: " + thread.messageId + "\r\n");
  expect(await createGmailDraft(followup, draft, service)).toMatchObject({ threadId: thread.threadId, actionId: "answer" });
  expect(service.drafts).toHaveLength(2);
});

// spec/engine/index.md, "Story: Attribute responses and honor opt-outs"
test("honors References-only STOP across linked routes while away messages stay nonhuman", async () => {
  const { service, thread, record, tables, run } = await inbox();
  service.messages.push(
    incoming(thread, "away1", "Yes, please unsubscribe.", { "Auto-Submitted": "auto-replied" }),
    incoming(thread, "away2", "STOP", { Subject: "Automatic reply: On leave" }),
    incoming(thread, "away3", "Yes", { Subject: "=?UTF-8?Q?Automatic_reply=3A?= =?UTF-8?B?IE9uIGxlYXZl?=" }),
  );
  await record();
  expect(tables.replies.list()).toMatchObject(Array.from({ length: 3 }, () => ({ type: "away", human: false })));
  expect(tables.suppressed.list()).toHaveLength(0);
  const stop = incoming(thread, "stop", "STOP", { References: "<earlier@market.example>\r\n\t" + thread.messageId });
  stop.payload.headers = stop.payload.headers.filter(field => field.name !== "In-Reply-To");
  service.messages.push(stop);
  await record();
  expect(tables.replies.list().at(-1)).toMatchObject({ actionId: "invite", type: "stop", human: true });
  expect(tables.suppressed.list()).toMatchObject([{ reason: "stop" }, { reason: "stop" }]);
  expect(run("contacts", {})).toMatchObject([{ id: "mira", suppressed: true }]);
});

// spec/engine/index.md, "Story: Attribute responses and honor opt-outs"
test("follows a recipient's replies back to Sent in reverse order and honors a deep STOP exactly once", async () => {
  const { workspace, service, thread, tables, run, poll } = await inbox();
  const first = incoming(thread, "first", "Yes, let's meet.");
  const second = incoming(thread, "second", "The room seats forty.", { "In-Reply-To": "<first@market.example>" });
  const third = incoming(thread, "third", "What is the price?", {
    References: thread.messageId + " <first@market.example>\r\n\t<second@market.example>",
  });
  third.payload.headers = third.payload.headers.filter(field => field.name !== "In-Reply-To");
  const stop = incoming(thread, "last", "STOP", {
    "In-Reply-To": "<third@market.example>", References: "<second@market.example> <third@market.example>",
  });
  service.messages.push(stop, third, second, first);
  const result = await poll();
  expect(result.review).toEqual([]);
  expect(result.replies).toMatchObject([
    { type: "positive", human: true }, { type: "neutral", human: true },
    { type: "objection", human: true }, { type: "stop", human: true },
  ]);
  expect(tables.suppressed.list()).toMatchObject([{ reason: "stop" }, { reason: "stop" }]);
  expect(run("status", {})).toMatchObject({ totals: { replies: 1, stopped: 1 } });
  expect(mailReviews(workspace, product)).toEqual([]);
  const audit = workspace.store.verify();
  service.messages.reverse();
  expect(await poll()).toEqual(result);
  expect(tables.replies.list()).toEqual(result.replies);
  expect(workspace.store.verify()).toEqual(audit);
});

// spec/engine/index.md, "Story: Attribute responses and honor opt-outs"
test("keeps a private orphan out of reply counts until the missing parent verifies", async () => {
  const { workspace, service, thread, tables, run, poll } = await inbox();
  const orphan = incoming(thread, "orphan", "Yes, private meeting details.", {
    "In-Reply-To": "<missing@market.example>", References: thread.messageId + " <missing@market.example>",
  });
  service.messages.push(orphan);
  const first = await poll();
  expect(first).toEqual({ replies: [], review: ["orphan"] });
  const entries = [{ id: fingerprint([sender, orphan.id]), actionDigest: thread.fingerprint, reason: "unresolved-parent" }];
  expect(mailReviews(workspace, product)).toEqual(entries);
  expect(tables.replies.list()).toEqual([]);
  expect(run("status", {})).toMatchObject({ totals: { replies: 0, positive: 0, stopped: 0 } });
  const audit = workspace.store.verify();
  expect(await poll()).toEqual(first);
  expect(mailReviews(workspace, product)).toEqual(entries);
  expect(workspace.store.verify()).toEqual(audit);
  service.messages.push(incoming(thread, "missing", "Can we talk?"));
  expect(await poll()).toMatchObject({
    replies: [{ human: true }, { id: entries[0].id, type: "positive", human: true }], review: [],
  });
  expect(mailReviews(workspace, product)).toEqual([]);
  expect(tables.replies.list()).toHaveLength(2);
});

// spec/engine/index.md, "Story: Attribute responses and honor opt-outs"
// spec/engine/index.md, "Story: Review one exact action before release"
test("two confirmed actions in the same thread share a single unresolved review", async () => {
  const { workspace, service, thread, run, poll, path, tables } = await inbox();
  service.messages.push(incoming(thread, "first", "Yes"));
  await poll();
  const id = "followup";
  run("draft", { ...proposal, id, kind: "reply", parent: proposal.id, subject: "Re: " + subject });
  const { fingerprint: hash } = tables.actions.get(id);
  run("approve", { id, fingerprint: hash, reviewer: "Editor" });
  const saved = await draftMail(workspace, product, { id, fingerprint: hash, path: path + ".reply.eml", destination: "rehearse" }, service);
  expect(saved.threadId).toBe(thread.threadId);
  service.messages.push({
    id: "sent2", threadId: thread.threadId, labelIds: ["SENT"],
    payload: { mimeType: "text/plain", headers: fields({
      From: sender, To: target, "Message-ID": saved.messageId, "In-Reply-To": thread.messageId,
    }) },
  }, incoming(thread, "orphan", "Yes", { "In-Reply-To": "<absent@market.example>" }),
  incoming(thread, "second", "Yes", { "In-Reply-To": saved.messageId }));
  run("reconcile", { id, outcome: "confirmed", evidence: "sent2", reviewer: "Operator" });
  const followup = () => pollMail(workspace, product, { id }, service);
  expect(await followup()).toMatchObject({ replies: [{ actionId: id }], review: ["orphan"] });
  const audit = workspace.store.verify();
  expect(await poll()).toMatchObject({ replies: [{ actionId: proposal.id }], review: ["orphan"] });
  expect(await followup()).toMatchObject({ replies: [{ actionId: id }], review: ["orphan"] });
  expect(mailReviews(workspace, product)).toHaveLength(1);
  expect(workspace.store.verify()).toEqual(audit);
});

// spec/engine/index.md, "Story: Attribute responses and honor opt-outs"
// spec/engine/marketingPolicy.md, "Story: Send and review local-device Gmail outreach safely"
test.each(["stop", "report", "bounce"])("suppresses an unresolved %s without attributing a human response", async reason => {
  const { workspace, service, thread, tables, run, poll } = await inbox();
  const parent = { "In-Reply-To": "<not-in-thread@market.example>" };
  const item = reason === "bounce" ? incoming(thread, "failure", "", {
    ...parent, From: "mailer-daemon@studio.example", "X-Failed-Recipients": target, Action: "failed", Status: "5.1.1",
  }) : incoming(thread, "refusal", reason === "report" ? "I reported this as spam." : "STOP", parent);
  service.messages.push(item);
  const result = await poll();
  expect(result).toEqual({ replies: [], review: [item.id] });
  expect(mailReviews(workspace, product)).toEqual([{ id: fingerprint([sender, item.id]), actionDigest: thread.fingerprint, reason }]);
  expect(tables.replies.list()).toEqual([]);
  expect(tables.suppressed.list()).toMatchObject([{ reason }, { reason }]);
  expect(run("status", {})).toMatchObject({ totals: { replies: 0, positive: 0, stopped: 1 } });
  const audit = workspace.store.verify();
  expect(await poll()).toEqual(result);
  expect(workspace.store.verify()).toEqual(audit);
  run("forget", { id: proposal.contactId });
  expect(mailReviews(workspace, product)).toEqual([]);
});

const envelopes: { name: string; headers: Record<string, string>; text: string; reason: string }[] = [
  { name: "copy", headers: { Cc: "team@venue.example" }, text: "STOP", reason: "stop" },
  { name: "replyall", headers: { To: '"Desk, Venue" <team@venue.example>, Studio <' + sender + ">" },
    text: "I reported this as spam.", reason: "report" },
  { name: "case", headers: { From: target.toUpperCase() }, text: "I am 16 years old.", reason: "minor" },
  { name: "alternate", headers: { "Reply-To": "alternate@venue.example" }, text: "Please stop contacting me.", reason: "stop" },
  { name: "list", headers: { "List-Unsubscribe": "<https://venue.example/leave>" }, text: "STOP", reason: "stop" },
];

// spec/engine/index.md, "Story: Attribute responses and honor opt-outs"
// spec/engine/marketingPolicy.md, "Story: Send and review local-device Gmail outreach safely"
test.each(envelopes)("reviews a $name envelope for safety without granting it attribution", async ({ name, headers, text, reason }) => {
  const { workspace, service, thread, tables, poll, run, record } = await inbox();
  service.messages.push(incoming(thread, name, text, headers));
  expect(await record()).toEqual({ replies: [], review: [] });
  expect(service.calls.filter(call => call.includes("/messages/"))).toEqual([]);
  const result = await poll();
  expect(result).toEqual({ replies: [], review: [name] });
  expect(mailReviews(workspace, product)).toEqual([{ id: fingerprint([sender, name]), actionDigest: thread.fingerprint, reason }]);
  expect(tables.suppressed.list()).toMatchObject([{ reason }, { reason }]);
  expect(tables.replies.list()).toEqual([]);
  expect(run("status", {})).toMatchObject({ totals: { replies: 0, positive: 0, stopped: 1 } });
  const before = workspace.store.verify();
  expect(await poll()).toEqual(result);
  expect(workspace.store.verify()).toEqual(before);
  run("forget", { id: proposal.contactId });
  expect(mailReviews(workspace, product)).toEqual([]);
});

// spec/engine/index.md, "Story: Attribute responses and honor opt-outs"
test("recognizes canonical Gmail aliases for a blocked route without making a reply or a parent", async () => {
  const owner = "autogtm.fixture.desk+pilot@gmail.com";
  const { workspace, service, thread, tables, poll } = await inbox(owner, "autogtm.fixture.viewer+pilot@gmail.com");
  const headers = { From: "AutoGTMFixtureViewer@googlemail.com", "Delivered-To": "autogtmfixturedesk@gmail.com" };
  service.messages.push(incoming(thread, "alias", "Yes, I would love to meet.", headers),
    incoming(thread, "child", "Yes", { "In-Reply-To": "<alias@market.example>" }),
    incoming(thread, "automatic", "STOP", { ...headers, "Auto-Submitted": "auto-replied" }),
    incoming(thread, "failure", "Message not delivered", headers));
  expect(await poll()).toEqual({ replies: [], review: ["child", "alias", "automatic", "failure"] });
  expect(mailReviews(workspace, product).map(row => row.reason)).toEqual([
    "unresolved-parent", "ambiguous-envelope", "ambiguous-envelope", "ambiguous-envelope",
  ]);
  expect(tables.suppressed.list()).toEqual([]);
  service.messages.push(incoming(thread, "aliasstop", "STOP", headers));
  expect((await poll()).replies).toEqual([]);
  expect(mailReviews(workspace, product).at(-1)).toEqual({
    id: fingerprint([owner, "aliasstop"]), actionDigest: thread.fingerprint, reason: "stop",
  });
  expect(tables.suppressed.list()).toMatchObject([{ reason: "stop" }, { reason: "stop" }]);
  expect(tables.replies.list()).toEqual([]);
});

// spec/engine/index.md, "Story: Attribute responses and honor opt-outs"
test("a shared envelope cannot turn foreign, forwarded or unauthenticated metadata into a body request", async () => {
  const { workspace, service, thread, tables, poll } = await inbox();
  const foreign = "third@venue.example";
  const cases: Record<string, string>[] = [
    { From: foreign, "Reply-To": target }, { From: "mira@market.example" }, { From: sender },
    { From: foreign + ", " + target }, { FROM: target }, { Sender: foreign }, { "Delivered-To": foreign },
    { To: foreign, Cc: sender }, { To: sender + ", " + sender.toUpperCase() }, { TO: sender },
    { To: sender + ", broken" }, { "X-Original-To": foreign }, { "Resent-From": target }, { Bcc: foreign },
    { "Authentication-Results": "mx.google.com; dmarc=fail" }, { Precedence: "bulk" },
    { "Reply-To": foreign + ", " + target }, { From: "postmaster@market.example", "X-Failed-Recipients": target },
  ];
  for (const [i, fields] of cases.entries()) {
    service.messages.push(incoming(thread, "unsafe" + i, "STOP", { Cc: foreign, ...fields }));
  }
  expect(await poll()).toEqual({ replies: [], review: [] });
  expect(service.calls.filter(call => call.includes("/messages/"))).toEqual([]);
  expect(mailReviews(workspace, product)).toEqual([]);
  const item = incoming(thread, "swap", "STOP", { Cc: foreign });
  service.messages.push({ ...item, threadId: "foreignThread" }, item);
  expect(await poll()).toEqual({ replies: [], review: ["swap"] });
  expect(mailReviews(workspace, product).map(row => row.reason)).toEqual(["unreadable"]);
  expect(tables.suppressed.list()).toEqual([]);
});

// spec/engine/index.md, "Story: Attribute responses and honor opt-outs"
// spec/engine/marketingPolicy.md, "Story: Send and review local-device Gmail outreach safely"
test("a forged author, wrong destination or another recipient cannot seed ancestry or suppress a contact", async () => {
  const { workspace, service, thread, tables, run, poll } = await inbox();
  const foreign = "other@market.example";
  run("contact", {
    id: "other", name: "Other", company: "Market", segment: "Venue", role: "buyer", profiles: { email: foreign },
    sources: ["https://market.example/team"], timeZone: "America/New_York", basis: "consent", permission: "Requested a pilot",
    minor: false, banned: false, fit: { audience: true, market: true, stage: true, size: true },
  });
  const parent = { "In-Reply-To": "<absent@market.example>" };
  service.messages.push(
    incoming(thread, "foreign", "STOP", { From: foreign }),
    incoming(thread, "forged", "STOP", { ...parent, From: foreign, "Reply-To": target }),
    incoming(thread, "impersonation", "Yes", { "Authentication-Results": "mx.google.com; dmarc=fail header.from=market.example" }),
    incoming(thread, "delegate", "STOP", { ...parent, Sender: foreign }),
    incoming(thread, "self", "STOP", { ...parent, From: sender }),
    incoming(thread, "wrong", "STOP", { ...parent, To: foreign }),
    incoming(thread, "redirect", "STOP", { ...parent, "Delivered-To": foreign }),
    incoming(thread, "bulk", "STOP", { ...parent, Precedence: "bulk" }),
    incoming(thread, "badfailure", "", {
      ...parent, From: "postmaster@market.example", "X-Failed-Recipients": foreign, Action: "failed", Status: "5.1.1",
    }),
    incoming(thread, "child", "Yes", { "In-Reply-To": "<foreign@market.example>" }),
    incoming(thread, "automatic", "STOP", { ...parent, "Auto-Submitted": "auto-replied" }),
  );
  expect(await poll()).toEqual({ replies: [], review: ["child", "automatic"] });
  expect(service.calls.filter(call => call.includes("/messages/"))).toEqual([
    "GET " + route + "messages/child", "GET " + route + "messages/automatic",
  ]);
  expect(mailReviews(workspace, product).map(row => row.reason)).toEqual(["unresolved-parent", "unresolved-parent"]);
  expect(tables.suppressed.list()).toEqual([]);
  expect(run("contacts", {})).toMatchObject([{ suppressed: false }, { suppressed: false }]);
  service.messages.push(incoming(thread, "known", "STOP", parent));
  expect((await poll()).replies).toEqual([]);
  expect(run("contacts", {})).toMatchObject([{ id: "mira", suppressed: true }, { id: "other", suppressed: false }]);
});

// spec/engine/index.md, "Story: Attribute responses and honor opt-outs"
test("cycles, conflicting references and unreadable messages cannot authenticate replies", async () => {
  const { workspace, service, thread, tables, poll } = await inbox();
  const unreadable = incoming(thread, "html", "<p>STOP</p>");
  unreadable.payload.mimeType = "text/html";
  service.messages.push(
    incoming(thread, "cycle1", "Yes", { "In-Reply-To": "<cycle2@market.example>" }),
    incoming(thread, "cycle2", "Yes", { "In-Reply-To": "<cycle1@market.example>" }),
    incoming(thread, "conflict", "Yes", { References: thread.messageId + " <cycle2@market.example>" }),
    incoming(thread, "unsupported", "Message not delivered", { "In-Reply-To": "<absent@market.example>" }),
    unreadable, incoming(thread, "descendant", "Yes", { "In-Reply-To": "<html@market.example>" }),
  );
  const result = await poll();
  expect(result.replies).toEqual([]);
  expect(result.review).toEqual(["html", "cycle1", "cycle2", "conflict", "unsupported", "descendant"]);
  expect(mailReviews(workspace, product).map(row => row.reason)).toEqual([
    "unreadable", "unresolved-parent", "unresolved-parent", "invalid-ancestry", "unresolved-parent", "unresolved-parent",
  ]);
  expect(tables.suppressed.list()).toEqual([]);
  const audit = workspace.store.verify();
  expect(await poll()).toEqual(result);
  expect(workspace.store.verify()).toEqual(audit);
});

// spec/engine/index.md, "Story: Attribute responses and honor opt-outs"
test("ambiguous RFC identifiers prevent attribution without hiding an opt-out from the exact recipient", async () => {
  const { workspace, service, thread, tables, poll } = await inbox();
  const missing = incoming(thread, "missing", "STOP");
  missing.payload.headers = missing.payload.headers.filter(field => field.name !== "Message-Id");
  service.messages.push(
    incoming(thread, "duplicate", "Yes"),
    incoming(thread, "collision", "Yes", { "Message-Id": "<duplicate@market.example>" }),
    incoming(thread, "child", "Yes", { "In-Reply-To": "<duplicate@market.example>" }),
    missing,
  );
  expect(await poll()).toEqual({ replies: [], review: ["duplicate", "collision", "child", "missing"] });
  expect(tables.suppressed.list()).toMatchObject([{ reason: "stop" }, { reason: "stop" }]);
  expect(mailReviews(workspace, product).map(row => row.reason)).toEqual([
    "invalid-ancestry", "invalid-ancestry", "unresolved-parent", "stop",
  ]);
  service.messages.push(incoming(thread, "copy", "Yes", { "Message-Id": thread.messageId }), incoming(thread, "direct", "Yes"));
  expect((await poll()).replies).toEqual([]);
  expect(tables.replies.list()).toEqual([]);
});

// spec/engine/index.md, "Story: Attribute responses and honor opt-outs"
test("rejects unbound addresses, duplicate recipients, foreign threads, weak references and bulk mail before reading bodies", async () => {
  const { service, thread, record, tables, confirmed } = await inbox();
  const foreign = "other@market.example";
  const cases: Record<string, string>[] = [
    { From: foreign }, { From: "mira@market.example" }, { From: sender }, { From: foreign + ", Mira <" + target + ">" },
    { To: foreign }, { To: sender + ", " + foreign }, { Cc: foreign }, { Bcc: foreign }, { TO: sender },
    { "Reply-To": foreign }, { "Resent-To": foreign }, { "Delivered-To": foreign }, { "List-Id": "News" },
    { Precedence: "bulk" }, { "Message-Id": thread.messageId }, { "In-Reply-To": "<wrong@example.org>" },
    { "In-Reply-To": "prefix" + thread.messageId }, { References: thread.messageId + " <other@market.example>" },
    { "In-Reply-To": "<wrong@example.org>", References: thread.messageId },
    { From: "mailer-daemon@market.example", "X-Failed-Recipients": foreign, Action: "failed", Status: "5.1.1" },
    { From: "mailer-daemon@market.example" },
  ];
  for (const [i, patch] of cases.entries()) service.messages.push(incoming(thread, "bad" + i, "STOP", patch));
  const noReference = incoming(thread, "unbound", "STOP");
  noReference.payload.headers = noReference.payload.headers.filter(field => field.name !== "In-Reply-To");
  service.messages.push(noReference, { ...incoming(thread, "other", "STOP"), threadId: "anotherThread" },
    { ...incoming(thread, "unsent", "STOP"), labelIds: ["DRAFT"] });
  expect(await record()).toEqual({ replies: [], review: [] });
  expect(service.calls).toEqual([profile, createDraft, profile, "GET " + route + "threads/" + thread.threadId]);
  for (const change of [{ target: foreign }, { sender: foreign }, { actionId: "another" }, { threadId: "../messages" }]) {
    await expect(readGmailReplies(confirmed, { ...thread, ...change }, service)).rejects.toThrow("Saved thread");
  }
  expect(service.calls).toHaveLength(4);
  const wrong = await emulator(foreign);
  await expect(readGmailReplies(confirmed, thread, wrong)).rejects.toMatchObject({ state: "takeover" });
  expect(wrong.calls).toEqual([profile]);
  expect(tables.replies.list()).toHaveLength(0);
  expect(tables.suppressed.list()).toHaveLength(0);
});

// spec/engine/index.md, "Story: Attribute responses and honor opt-outs"
test("requires a unique sent anchor with the exact recipient and RFC Message-ID even for a confirmed action", async () => {
  const { service, sent, thread, record, confirmed } = await inbox();
  service.messages.push(incoming(thread, "reply1", "Yes"));
  await expect(readGmailReplies(confirmed, { ...thread, messageId: "<wrong@studio.example>" }, service)).rejects.toThrow("unique sent");
  service.messages.push({ ...sent, id: "sent2" });
  await expect(record()).rejects.toThrow("unique sent");
  service.messages.pop();
  sent.labelIds = ["DRAFT"];
  await expect(record()).rejects.toThrow("unique sent");
  sent.labelIds = ["SENT"];
  sent.payload.headers = fields({ From: sender, To: "other@market.example", "Message-ID": thread.messageId });
  await expect(record()).rejects.toThrow("unique sent");
  expect(service.calls.some(call => call.includes("/messages/"))).toBe(false);
});

// spec/engine/index.md, "Story: Attribute responses and honor opt-outs"
test("only a matched permanent failure suppresses, with the delivery service retained in reply metadata", async () => {
  const { service, thread, record, tables } = await inbox();
  function report(id: string, targetAddress: string, status: string, action: string) {
    const failure = incoming(thread, id, "", {
      From: "Mail Delivery Subsystem <mailer-daemon@studio.example>", "Auto-Submitted": "auto-generated",
      "Content-Type": "multipart/report; report-type=delivery-status", Subject: "Delivery Status Notification",
    });
    failure.payload = { headers: failure.payload.headers, mimeType: "multipart/report", parts: [
      { mimeType: "text/plain", body: data("Message not delivered to " + target + ".") },
      { mimeType: "message/delivery-status", body: data("Reporting-MTA: dns; mx.studio.example\r\n\r\nFinal-Recipient: rfc822; " +
        targetAddress + "\r\nAction: " + action + "\r\nStatus: " + status + "\r\n") },
      { mimeType: "message/rfc822", body: data("STOP") },
    ] };
    return failure;
  }
  service.messages.push(report("delay", target, "4.2.2", "delayed"), report("foreign", sender, "5.1.1", "failed"),
    report("conflict", target, "4.2.2", "failed"), report("multiple", target + "\r\nFinal-Recipient: rfc822; " + sender, "5.1.1", "failed"));
  expect((await record()).review).toEqual(["foreign", "conflict", "multiple"]);
  expect(tables.replies.list()).toMatchObject([{ type: "delay", human: false }]);
  expect(tables.suppressed.list()).toHaveLength(0);
  service.messages.push(report("failure", target, "5.1.1", "failed"));
  const result = await record();
  expect(result.replies.at(-1)).toMatchObject({ from: target, headers: { from: "Mail Delivery Subsystem <mailer-daemon@studio.example>", status: "5.1.1" } });
  expect(tables.replies.list()).toMatchObject([{ type: "delay", human: false }, { type: "bounce", human: false }]);
  expect(tables.suppressed.list()).toMatchObject([{ reason: "bounce" }, { reason: "bounce" }]);
});

// spec/engine/index.md, "Story: Attribute responses and honor opt-outs"
test("rechecks body identity and flags unreadable mail for manual review without guessing from snippets", async () => {
  const { service, thread, record, tables } = await inbox();
  const other = incoming(thread, "swapped", "STOP");
  const html = incoming(thread, "html", "<p>STOP</p>");
  html.payload.mimeType = "text/html";
  const broken = incoming(thread, "broken", "Yes");
  broken.payload.body = { data: "!!!" };
  service.messages.push({ ...other, threadId: "foreign" }, other, html, broken, incoming(thread, "real", "Please stop contacting me."));
  const result = await record();
  expect(result.review).toEqual(["swapped", "html", "broken"]);
  expect(tables.replies.list()).toMatchObject([{ type: "stop", human: true }]);
});

// spec/engine/index.md, "Story: Review one exact action before release"
// spec/engine/index.md, "Story: Attribute responses and honor opt-outs"
// spec/engine/marketingPolicy.md, "Story: Send and review local-device Gmail outreach safely"
test("refreshes the same identity, saves one unsent draft, confirms a distinct send, then suppresses its matched reply", async () => {
  const { workspace, path, tables, run } = setup();
  const service = await emulator();
  const { fingerprint: hash } = tables.actions.get(proposal.id);
  const request = {id:proposal.id, fingerprint:hash, path, destination:"rehearse"};
  run("approve",{id:proposal.id,fingerprint:hash,reviewer:"Editor"});
  await verifyMail(workspace,product,{id:proposal.accountId,allowlist:[target]},service);
  await expect(draftMail(workspace,product,{...request,destination:"gmail"},service)).rejects.toThrow("matching");
  const saved = await draftMail(workspace,product,request,service);
  expect(saved).toMatchObject({sent:false,state:"Reserved"});
  expect(service.drafts).toHaveLength(1);
  await expect(draftMail(workspace,product,request,service)).rejects.toThrow();
  const claim = {id:proposal.id,outcome:"confirmed",reviewer:"Operator"};
  expect(() => run("reconcile",{...claim,evidence:saved.draftMessageId})).toThrow("separately");
  if (!saved.threadId) throw new Error("No thread ID");
  const thread = { ...saved, threadId:saved.threadId, subject, sender, target };
  service.messages.push({id:"sent",threadId:saved.threadId,labelIds:["SENT"],
    payload:{mimeType:"text/plain",headers:fields({From:sender,To:target,Subject:subject,"Message-ID":saved.messageId})}},
    incoming(thread,"answer","Please unsubscribe me."));
  run("reconcile",{...claim,evidence:"sent"});
  const first = await pollMail(workspace,product,{id:proposal.id},service);
  expect(first.replies).toMatchObject([{type:"stop"}]);
  expect(await pollMail(workspace,product,{id:proposal.id},service)).toEqual(first);
  expect(tables.replies.list()).toHaveLength(1);
  expect(run("contacts",{})).toMatchObject([{suppressed:true}]);
  run("forget",{id:proposal.contactId});
  expect(tables.mail.list()).toEqual([]);
  expect(service.calls.every(route => !route.includes("send"))).toBe(true);
});

// spec/engine/index.md, "Story: Review one exact action before release"
test("an occupied local mail path keeps the exact reviewed action available without reserving a send", async () => {
  const { workspace, path, tables, run } = setup();
  const service = await emulator();
  const { fingerprint } = tables.actions.get(proposal.id);
  const request = {id:proposal.id, fingerprint, path, destination:"rehearse"};
  run("approve",{id:proposal.id,fingerprint,reviewer:"Editor"});
  writeFileSync(path, "keep");
  await expect(draftMail(workspace,product,request,service)).rejects.toThrow("EEXIST");
  expect(readFileSync(path,"utf8")).toBe("keep");
  expect(tables.actions.get(proposal.id).state.phase).toBe("Approved");
  expect(service.drafts).toHaveLength(0);
  expect(await draftMail(workspace,product,{...request,path:path + ".eml"},service)).toMatchObject({sent:false});
  expect(service.drafts).toHaveLength(1);
});

// spec/engine/index.md, "Story: Attribute responses and honor opt-outs"
// spec/engine/index.md, "Story: Freeze operations and separate product accounts"
test("a workspace stop blocks outgoing mail while preserving read-only receipt and opt-out processing", async () => {
  const { workspace, service, thread, run, poll } = await inbox();
  run("lockdown",{reviewer:"Editor",reason:"Investigate a duplicate"});
  service.messages.push(incoming(thread,"optout","STOP"));
  await expect(verifyMail(workspace,product,{id:proposal.accountId,allowlist:[target]},service)).rejects.toThrow("inactive");
  expect((await poll()).replies).toMatchObject([{type:"stop"}]);
  expect(run("contacts",{})).toMatchObject([{suppressed:true}]);
  expect(service.drafts).toHaveLength(1);
});
