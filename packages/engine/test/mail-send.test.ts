// spec/engine/index.md, "Story: Review one exact action before release"
// spec/engine/marketingPolicy.md, "Story: Send and review local-device Gmail outreach safely"
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Schema as S } from "effect";
import { expect, onTestFinished, test } from "vitest";
import { draftMail, pollMail, verifyMail } from "../src/correspondence.ts";
import { reserve } from "../src/dispatch.ts";
import { Workspace } from "../src/engine.ts";
import { sendMail, startMailEmulator } from "../src/mail.ts";

const sender = "studio@field-notes.example";
const target = "mira+demo@market.example";
const body = "Your requested pilot is available.\n\nField Notes\n100 Example Plaza\nReply STOP to opt out.";
const reviewer = "Operator";
const product = "walk";
const id = "pilot";
const post = "POST /gmail/v1/users/me/messages/send";
const profile = "GET /gmail/v1/users/me/profile";

async function setup(options: { basis?: string; reviewed?: boolean; scoped?: boolean; body?: string; allowed?: string; due?: boolean; draftOnly?: boolean; freeze?: boolean } = {}) {
  const w = new Workspace(":memory:");
  const service = await startMailEmulator(sender);
  onTestFinished(async () => { w.close(); await service.close(); });
  w.create({ brief: { id: product, name: "Field Notes", url: "https://field-notes.example", description: "A pilot walk",
    audience: "Venues", markets: ["Brooklyn"], goals: ["One meeting"], channels: ["email"] } });
  const run = (command: string, value: unknown) => w.run(product, command, value);
  if (options.freeze) run("advance", { milliseconds: 0 });
  const account = { id: "studio", channel: "email", sender, postalAddress: "100 Example Plaza",
    dailyCap: 5, warmupDay: 3, risk: 0, linkFree: true, suspended: false };
  run("account", account);
  await verifyMail(w, product, { id: "studio", allowlist: [options.allowed ?? target] }, service);
  service.calls.length = 0;
  const consent = { id: "mira", source: "https://market.example/pilot", permission: "Requested this pilot by email",
    basis: options.basis ?? "consent", adultConfirmed: true,
    ...(options.scoped === false ? {} : { scope: { channel: "email", campaign: "walks" } }) };
  run("contact", { id: "mira", name: "Mira", company: "Market", segment: "Venues", role: "buyer",
    profiles: { email: target, instagram: "@mira" }, sources: ["https://market.example/team"], timeZone: "America/New_York",
    basis: "consent", permission: "Reported but not reviewed", minor: false, banned: false,
    fit: { audience: true, market: true, stage: false, size: false } });
  const { preview } = S.decodeUnknownSync(S.Struct({ preview: S.String }))(run("contact-review", consent));
  if (options.reviewed !== false) run("contact-review", { ...consent, preview, reviewer });
  const draft = { id, accountId: "studio", channel: "email", kind: "message", contactId: "mira", campaign: "walks",
    subject: "Your requested pilot 📝", body: options.body ?? body, source: consent.source, ...(options.due ? { dueAt: w.now() } : {}) };
  run("draft", draft);
  const tables = w.tables(product);
  const approval = { id, fingerprint: tables.actions.get(id).fingerprint, reviewer };
  if (!options.draftOnly) run("approve", approval);
  const release = { ...approval, intent: "rehearse", expectedOperational: true, consent: preview };
  const send = (patch: object = {}) => sendMail(w, product, { ...release, ...patch }, service);
  const recover = (messageId?: string) => sendMail(w, product,
    { ...approval, intent: "recover", ...(messageId ? { messageId } : {}) }, service);
  const check = () => sendMail(w, product, { id, intent: "check", fingerprint: approval.fingerprint }, service);
  return { w, service, run, tables, send, recover, release, check, approval, account, draft };
}

// spec/engine/index.md, "Story: Attribute responses and honor opt-outs"
test("checks an actual loopback Sent copy, preserves a replaced RFC ID, handles STOP and erases the binding", async () => {
  const { w, service, run, tables, send, recover } = await setup();
  service.fault = "rewrite";
  const result = await send();
  const [sent] = service.messages;
  expect(result).toMatchObject({ id, state: "Confirmed", receipt: sent.id, simulated: true, sent: false, recipientDelivery: "unknown" });
  expect(service.calls).toEqual([profile, post, "GET /gmail/v1/users/me/messages/" + sent.id,
    "GET /gmail/v1/users/me/threads/" + sent.threadId, "GET /gmail/v1/users/me/messages/" + sent.id]);
  expect(service.drafts).toHaveLength(0);
  expect(Buffer.from(sent.payload.body?.data ?? "", "base64url").toString()).toBe(body.replaceAll("\n", "\r\n"));
  expect(sent.payload.headers.map(item => item.name)).toEqual([
    "Date", "From", "To", "Subject", "Message-ID", "MIME-Version", "Content-Type", "Content-Transfer-Encoding",
  ]);
  const binding = tables.mail.get(id);
  expect(binding.messageId).toMatch(/^<provider-/u);
  expect(tables.actions.get(id)).toMatchObject({ receipt: sent.id, state: { phase: "Confirmed", attempts: 1 } });
  expect(tables.actions.get(id).pendingReceipt).toBeUndefined();
  await expect(send()).rejects.toThrow();
  await expect(recover(sent.id)).rejects.toThrow();
  expect(service.calls.filter(call => call === post)).toHaveLength(1);
  service.messages.push({ id: "stop", threadId: sent.threadId, labelIds: ["INBOX"], payload: {
    mimeType: "text/plain", body: { data: Buffer.from("STOP").toString("base64url") },
    headers: [{ name: "From", value: target }, { name: "To", value: sender }, { name: "Message-ID", value: "<stop@market.example>" },
      { name: "In-Reply-To", value: binding.messageId }],
  } });
  const polled = await pollMail(w, product, { id }, service);
  expect(polled.replies).toMatchObject([{ type: "stop" }]);
  expect(tables.suppressed.list()).toHaveLength(2);
  run("forget", { id: "mira" });
  expect(tables.mail.find(id)).toBeUndefined();
  expect(tables.accounts.get("studio").mail?.allowlist).toEqual([]);
  expect(JSON.stringify(tables.actions.get(id))).not.toContain(target);
  expect(w.store.verify().count).toBeGreaterThan(0);
});

test("refuses unscoped, unreviewed or non-consensual routes, ambiguous identities and scheduled sends before transport", async () => {
  for (const options of [
    { basis: "business" }, { reviewed: false }, { scoped: false }, { allowed: target.toUpperCase() },
    { body: body.replace("Field Notes\n", "") }, { body: body.replace("Reply STOP to opt out.", "Do not reply.") }, { due: true },
  ]) {
    const { tables, send, service } = await setup(options);
    await expect(send()).rejects.toThrow();
    expect(service.calls).toEqual([]);
    expect(tables.actions.get(id).state).toEqual({ phase: "Approved", attempts: 0 });
  }
  const { w, service, tables, run, send, release } = await setup();
  for (const patch of [
    { intent: "send" }, { fingerprint: "different" }, { reviewer: "Other" }, { consent: "other" },
    { expectedOperational: false }, { target }, { cc: sender }, { recipients: [target] }, { intent: "recover" },
  ]) await expect(send(patch)).rejects.toThrow();
  await expect(sendMail(w, product, release, { origin: "https://gmail.googleapis.com" })).rejects.toThrow("loopback");
  expect(service.calls).toEqual([]);
  const pending = send();
  run("stop", { contactId: "mira", reason: "Contact withdrew consent" });
  await expect(pending).rejects.toThrow();
  expect(service.calls).toEqual([profile]);
  expect(tables.mail.list()).toEqual([]);
  expect(tables.actions.get(id).state.attempts).toBe(0);
});

test("holds the attempt on a lost acknowledgement and allows only exact Sent recovery while paused", async () => {
  const { tables, service, run, send, recover } = await setup();
  service.fault = "lost";
  await expect(send()).rejects.toMatchObject({ state: "uncertain" });
  const [sent] = service.messages;
  expect(tables.actions.get(id).state).toEqual({ phase: "Uncertain", attempts: 1 });
  expect(tables.actions.get(id).pendingReceipt).toBeUndefined();
  expect(() => run("reconcile", { id, outcome: "confirmed", evidence: sent.id, reviewer })).toThrow();
  await expect(send()).rejects.toThrow();
  await expect(recover()).rejects.toThrow();
  const unrelated = { ...sent, id: "unrelated", payload: { ...sent.payload,
    headers: sent.payload.headers.map(field => field.name === "Message-ID" ? { ...field, value: "<other@field-notes.example>" } : field) } };
  service.messages.push(unrelated);
  await expect(recover(unrelated.id)).rejects.toThrow();
  expect(service.calls.filter(call => call.endsWith("/unrelated"))).toHaveLength(1);
  run("pause", { reason: "Read-only recovery" });
  await expect(recover(sent.id)).resolves.toMatchObject({ state: "Confirmed", receipt: sent.id });
  expect(tables.mail.get(id).threadId).toBe(sent.threadId);
  expect(service.calls.filter(call => call === post)).toHaveLength(1);
});

test("does not confirm edited content, duplicate anchors, foreign recipients or a different signed-in sender", async () => {
  for (const fault of ["changed", "duplicate"] as const) {
    const { tables, service, run, send, recover } = await setup();
    service.fault = fault;
    await expect(send()).rejects.toMatchObject({ state: "uncertain" });
    const [sent] = service.messages;
    expect(tables.actions.get(id)).toMatchObject({ pendingReceipt: sent.id, state: { phase: "Uncertain", attempts: 1 } });
    expect(() => run("reconcile", { id, outcome: "confirmed", evidence: sent.id, reviewer })).toThrow();
    await expect(recover("other")).rejects.toThrow();
    await expect(recover()).rejects.toThrow();
    service.messages.splice(1);
    sent.payload.body = { data: Buffer.from(body.replaceAll("\n", "\r\n")).toString("base64url") };
    sent.payload.headers.push({ name: "Cc", value: "other@market.example" });
    await expect(recover()).rejects.toThrow();
    sent.payload.headers.pop();
    await expect(recover()).resolves.toMatchObject({ state: "Confirmed" });
    expect(service.calls.filter(call => call === post)).toHaveLength(1);
  }
  const { w, release, tables } = await setup();
  const wrong = await startMailEmulator("wrong@field-notes.example");
  onTestFinished(wrong.close);
  await expect(sendMail(w, product, release, wrong)).rejects.toMatchObject({ state: "takeover" });
  expect(wrong.calls).toEqual([profile]);
  expect(tables.accounts.get("studio").takeover).toBe(true);
  expect(tables.actions.get(id).state.attempts).toBe(0);
});

test("accounts for a refusal, challenge or incomplete acknowledgement exactly once without redirects or retries", async () => {
  for (const fault of ["refused", "auth", "redirect", "malformed"] as const) {
    const { tables, service, send } = await setup();
    service.fault = fault;
    await expect(send()).rejects.toMatchObject({ state: fault === "refused" ? "rejected" : fault === "auth" ? "takeover" : "uncertain" });
    expect(tables.actions.get(id).state).toEqual({ phase: fault === "refused" ? "Cancelled" : "Uncertain", attempts: 1 });
    expect(tables.accounts.get("studio").takeover).toBe(fault === "auth");
    await expect(send()).rejects.toThrow();
    expect(service.calls).toEqual([profile, post]);
    expect(service.messages).toHaveLength(fault === "malformed" ? 1 : 0);
  }
});

test("serializes concurrent releases and never converts a draft reservation into a direct send", async () => {
  const { tables, service, send } = await setup();
  const results = await Promise.allSettled([send(), send()]);
  expect(results.filter(row => row.status === "fulfilled")).toHaveLength(1);
  expect(service.calls.filter(call => call === post)).toHaveLength(1);
  expect(tables.actions.get(id).state.attempts).toBe(1);
  const draft = await setup();
  draft.w.store.transaction(() => reserve(draft.tables, product, id, draft.w.now(), draft.release.fingerprint));
  await expect(draft.send()).rejects.toThrow();
  await expect(draft.recover("other")).rejects.toThrow();
  expect(draft.service.calls).toEqual([]);
});

test("checks exact content before approval without a write, profile lookup or restrictions on manual draft review", async () => {
  const { w, check, run, send, service, approval, draft } = await setup({ draftOnly: true });
  const before = w.store.verify();
  await expect(check()).resolves.toMatchObject({ id, contentChecked: true, sent: false });
  await expect(send()).rejects.toThrow("approved action");
  expect(() => run("draft", { ...draft, id: "trailing", body: body + "\n" })).toThrow();
  expect(w.store.verify()).toEqual(before);
  expect(service.calls).toEqual([]);
  run("approve", approval);
  await expect(send()).resolves.toMatchObject({ state: "Confirmed" });
  const manual = await setup({ draftOnly: true, body: body.replace("Field Notes\n", "") });
  await expect(manual.check()).rejects.toThrow("separate lines");
  expect(manual.service.calls).toEqual([]);
  manual.run("approve", manual.approval);
  const directory = mkdtempSync(join(tmpdir(), "mail-check-"));
  try {
    await expect(draftMail(manual.w, product, { id, fingerprint: manual.approval.fingerprint, destination: "rehearse",
      path: join(directory, "review.eml") }, manual.service)).resolves.toMatchObject({ sent: false, state: "Reserved" });
    expect(manual.service.drafts).toHaveLength(1);
    expect(manual.service.messages).toHaveLength(0);
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

test("expires verification at 24 hours and refuses a caller-supplied timestamp or changed allowlist", async () => {
  const { w, send, run, check, tables, account, service } = await setup({ freeze: true });
  const expires = w.now() + 86_400_000;
  const mail = tables.accounts.get(account.id).mail;
  if (!mail) throw new Error("Expected verified mail settings");
  run("advance", { milliseconds: 86_399_999 });
  await expect(check()).resolves.toMatchObject({ senderVerificationExpiresAt: expires });
  run("account", { ...account, mail: { ...mail, allowlist: [target, "another@market.example"] } });
  await expect(send()).rejects.toThrow("exact sender settings");
  run("account", { ...account, mail });
  run("advance", { milliseconds: 1 });
  await expect(send()).rejects.toThrow("24 hours");
  run("account", { ...account, mail: { ...mail, verifiedAt: w.now() } });
  await expect(send()).rejects.toThrow("exact sender settings");
  expect(service.calls).toEqual([]);
  expect(tables.actions.get(id).state.attempts).toBe(0);
  await verifyMail(w, product, { id: account.id, allowlist: [target] }, service);
  await expect(send()).resolves.toMatchObject({ state: "Confirmed" });
});

test("keeps a post-acceptance access challenge uncertain until the original approver verifies Sent with reads only", async () => {
  for (const code of [401, 403] as const) {
    const { w, run, tables, send, recover, service, approval } = await setup();
    service.readbackFault = code;
    const attempt = send();
    await expect(attempt).rejects.toMatchObject({ state: "uncertain" });
    await expect(attempt).rejects.toThrow(/Do not resend/u);
    const [sent] = service.messages;
    expect(tables.actions.get(id)).toMatchObject({ pendingReceipt: sent.id, state: { phase: "Uncertain", attempts: 1 } });
    expect(tables.accounts.get("studio").takeover).toBe(true);
    await expect(recover()).rejects.toThrow("account hold");
    run("resolve", { id: "studio", evidence: "Operator verified mailbox access" });
    const before = service.calls.length;
    await expect(sendMail(w, product, { ...approval, intent: "recover", reviewer: "Other operator" }, service))
      .rejects.toThrow("approving reviewer");
    await expect(send()).rejects.toThrow("Never resend");
    expect(service.calls).toHaveLength(before);
    run("pause", { reason: "Resolve outstanding mail" });
    await expect(recover()).resolves.toMatchObject({ state: "Confirmed", receipt: sent.id });
    expect(service.calls.slice(before).every(call => call.startsWith("GET "))).toBe(true);
    expect(service.calls.filter(call => call === post)).toHaveLength(1);
    expect(tables.actions.get(id).pendingReceipt).toBeUndefined();
  }
});

test("normalizes LF and CRLF for Sent verification without accepting an edited or appended line", async () => {
  const { send, recover, service } = await setup({ body: body.replaceAll("\n", "\r\n") });
  service.fault = "changed";
  await expect(send()).rejects.toMatchObject({ state: "uncertain" });
  const [sent] = service.messages;
  for (const changed of [body + " ", body + "\n", body.replace("\n", "\r"), body.replace("Field Notes", "Other sender")]) {
    sent.payload.body = { data: Buffer.from(changed).toString("base64url") };
    await expect(recover()).rejects.toThrow();
  }
  sent.payload.body = { data: Buffer.from(body).toString("base64url") };
  await expect(recover()).resolves.toMatchObject({ state: "Confirmed" });
  expect(service.calls.filter(call => call === post)).toHaveLength(1);
});

test("halts a fourth operational email on the same recipient-local date before another submission", async () => {
  const { w, run, tables, send, service, draft, release } = await setup({ freeze: true });
  await send();
  for (const key of ["second", "third", "fourth"]) {
    run("draft", { ...draft, id: key, subject: "Requested update " + key });
    const fingerprint = tables.actions.get(key).fingerprint;
    run("approve", { id: key, fingerprint, reviewer });
    const attempt = sendMail(w, product, { ...release, id: key, fingerprint }, service);
    if (key === "fourth") await expect(attempt).rejects.toThrow("cooldown");
    else await expect(attempt).resolves.toMatchObject({ state: "Confirmed" });
  }
  expect(service.calls.filter(call => call === post)).toHaveLength(3);
  expect(tables.actions.get("fourth").state.attempts).toBe(0);
});
