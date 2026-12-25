// spec/app/index.md, "Story: Approve messages and answer replies"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { expect, it, onTestFinished } from "vitest";
import { sharedNodeCompileCacheDir, startConsoleBridgeServer } from "../server/console-bridge.ts";
import { createEngine } from "../server/engine-runner.ts";
import { type Audit, forgetReports } from "../server/pipeline-setup.ts";
import { createApi } from "../src/console/api.ts";
import { dayNumber, firstLine, inboxGroups, inboxItems, localDate, nextAfter, openItem, sharedHold, waitingReplies } from "../src/console/messages.ts";
import { readPost, settleFirst } from "../src/console/post.ts";
import { readRoute, toInbox, toSetup } from "../src/console/route.ts";
import { accountStamp } from "../src/console/view.ts";
import { desk, fieldNotes, projects } from "./support/console-fixture.ts";
import { seedLedger } from "./support/ledger.ts";

const product = "field-notes";
const posts = {
  clear: "Target: public\nInspection notes that stay with the van.\nNeeds Legal Review: NO\n\nFirst reply: https://fieldnotes.example/demo",
  blocked: "Inspection notes that stay with the van.\nNeeds Legal Review: yes, pricing line",
  marked: "Ask us about fleets. [LEGAL confirm the price]",
};

async function open(options: { simulated?: boolean; audit?: Audit; seed?: string } = {}) {
  const { simulated = true, audit, seed = "" } = options;
  const directory = mkdtempSync(join(tmpdir(), "pipeline-"));
  const dbPath = join(directory, "ledger.sqlite");
  await seedLedger(dbPath, sharedNodeCompileCacheDir(), `
    const [path, simulated, posts] = process.argv.slice(1);
    const w = new Workspace(path, simulated === "true");
    try {
      if (w.simulated) w.startClock(Date.parse("2026-06-18T13:30:00Z"));
      w.create({ brief: { id: "field-notes", name: "Field Notes", url: "https://www.fieldnotes.internal/", description: "Inspection notes.",
        audience: "Fleet managers", goals: ["Review pilot"], markets: ["New York"], channels: ["x", "email"], evidence: ["https://fieldnotes.internal/"] } });
      w.run("field-notes", "account", { id: "x-main", channel: "x", sender: "fieldnotes", dailyCap: 9, warmupDay: 20, risk: 0, linkFree: true, suspended: false });
      w.run("field-notes", "account", { id: "mail", channel: "email", sender: "desk@gmail.com", postalAddress: "1 Demo Plaza", dailyCap: 9, warmupDay: 20, risk: 0, linkFree: true, suspended: false });
      for (const [id, body] of Object.entries(JSON.parse(posts))) w.run("field-notes", "draft", { id, accountId: "x-main", channel: "x", kind: "post", body,
        target: "public", source: "https://fieldnotes.internal/", campaign: "launch", rights: "Original copy.", review: "Checked." });
      ${seed}
    } finally { w.close(); }
  `, String(simulated), JSON.stringify(posts));
  const server = await startConsoleBridgeServer({ dbPath, port: 0, audit });
  onTestFinished(async () => {
    await server.close();
    forgetReports();
    rmSync(directory, { recursive: true, force: true });
  });
  const phase = (id: string) => {
    const db = new DatabaseSync(dbPath, { readOnly: true });
    try {
      const row = db.prepare("SELECT data FROM documents WHERE scope=? AND collection='action' AND key=?").get(product, id);
      return (JSON.parse(String(row?.data)) as { state: { phase: string } }).state.phase;
    } finally {
      db.close();
    }
  };
  return { api: createApi(server.origin), phase, dbPath, origin: server.origin };
}

// spec/app/index.md, "Approval covers the text on the screen"
it("approves only the text a person saw, by name, and holds a post with an open legal line", async () => {
  const { api, phase } = await open();
  const again = "When they have, skip this and prepare the post again without that line.";
  const { drafts } = await api.view(product);
  const clear = drafts.find(row => row.actionId === "clear");
  expect(drafts.filter(row => row.state === "held").map(row => [row.actionId, row.reason]).sort()).toEqual([
    ["blocked", "Legal must check this first: pricing line. " + again], ["marked", "Legal must check this first: confirm the price. " + again],
  ]);
  expect(clear).toMatchObject({ state: "to-approve", from: "fieldnotes", to: null, accountId: "x-main", campaign: "launch", contactId: null, approved: false });
  const approve = (actionId: string, body: string) => api.decide(product, { action: "approve", actionId, subject: null, body });
  await expect(approve("clear", posts.clear)).rejects.toThrow("Add your name first");
  await expect(api.name("42!")).rejects.toThrow("at least two letters");
  expect(await api.name("Maya Lopez")).toEqual({ operator: "maya-lopez" });
  expect((await api.list()).operator).toBe("maya-lopez");
  await expect(approve("clear", posts.clear + " Edited elsewhere.")).rejects.toThrow("The text changed after you opened it");
  await expect(approve("blocked", posts.blocked)).rejects.toThrow("Legal must check this first");
  expect(phase("clear")).toBe("Draft");
  await approve("clear", posts.clear);
  expect(phase("clear")).toBe("Approved");
  await expect(approve("clear", posts.clear)).rejects.toThrow("This changed in another window.");
  await expect(api.decide(product, { action: "report", actionId: "clear", answer: "sent", evidence: "Seen" })).rejects.toThrow("This changed in another window.");
  await expect(api.decide(product, { action: "edit", actionId: "marked", opener: "Hello." })).rejects.toThrow("Skip it, then prepare a new one");
  await api.decide(product, { action: "skip", actionId: "marked", reason: "Price is not settled" });
  expect(phase("marked")).toBe("Cancelled");
  await expect(api.decide(product, { action: "skip", actionId: "missing", reason: "Gone" })).rejects.toThrow("This changed in another window.");
}, 90_000);

// spec/engine/index.md, "Story: Freeze and isolate products"
it("lets anyone stop everything at once, and only a named person lift the stop", async () => {
  const { api } = await open();
  await expect(api.hold("pause", product)).rejects.toThrow("Add your name");
  expect(await api.hold("lockdown")).toMatchObject({ lockdown: { reviewer: "local-operator" }, paused: [] });
  await expect(api.hold("unlock")).rejects.toThrow("Add your name");
  await api.name("maya");
  await expect(api.decide(product, { action: "approve", actionId: "clear", subject: null, body: posts.clear })).rejects.toThrow("paused or everything is stopped");
  expect(await api.hold("unlock")).toEqual({ lockdown: null, paused: [] });
  await api.decide(product, { action: "approve", actionId: "clear", subject: null, body: posts.clear });
  expect(await api.hold("pause", product)).toEqual({ lockdown: null, paused: [product] });
  for (const project of ["elsewhere", undefined]) await expect(api.hold("pause", project)).rejects.toThrow("Choose a project first.");
  await expect(api.hold("resume")).rejects.toThrow("Choose a project first.");
  const view = await api.view(product);
  expect(view.hold).toBe("This project is paused or everything is stopped");
  expect(view.drafts.find(row => row.actionId === "clear")).toMatchObject({ state: "held", approved: true, reason: view.hold });
  expect(inboxItems("click", view, []).map(row => [row.title, row.tone])).toEqual([["Inspection notes that stay with the van.", undefined]]);
  expect((await api.list()).projects[0]).toMatchObject({ paused: true, next: "", toCheck: 0, toApprove: 2, toClick: 1 });
}, 90_000);

// spec/app/index.md, "Each message sits in one list"
it("counts a post that may have been sent apart from the ones to send, and waits for a person to settle it", async () => {
  const { api, phase } = await open();
  await api.name("maya");
  await api.decide(product, { action: "approve", actionId: "clear", subject: null, body: posts.clear });
  await api.decide(product, { action: "start", actionId: "clear" });
  await expect(api.decide(product, { action: "start", actionId: "clear" })).rejects.toThrow("This changed in another window.");
  await api.decide(product, { action: "report", actionId: "clear", answer: "not-sure", evidence: "The page froze" });
  expect(phase("clear")).toBe("Uncertain");
  expect((await api.list()).projects[0]).toMatchObject({ toCheck: 1, toApprove: 2, toClick: 0, next: "" });
  expect(inboxItems("todo", await api.view(product), []).map(row => [row.id, row.list, row.line])[0]).toEqual(["clear", "check", "May have been sent"]);
  await api.decide(product, { action: "report", actionId: "clear", answer: "not-sent", evidence: "It is not on the page" });
  expect((await api.list()).projects[0]).toMatchObject({ toCheck: 0, toClick: 0 });
}, 90_000);

// spec/app/index.md, "A person reports what happened on the site"
it("records a past send while the project is paused and everything is stopped, and releases nothing", async () => {
  const { api, phase } = await open();
  await api.name("maya");
  await api.decide(product, { action: "approve", actionId: "clear", subject: null, body: posts.clear });
  await api.decide(product, { action: "start", actionId: "clear" });
  await api.hold("pause", product);
  await api.hold("lockdown");
  const evidence = "https://x.com/fieldnotes/status/7";
  const view = await api.decide(product, { action: "report", actionId: "clear", answer: "sent", evidence });
  expect(phase("clear")).toBe("Confirmed");
  expect(view?.drafts.find(row => row.actionId === "clear")).toMatchObject({ state: "sent", proof: evidence, sentAt: expect.any(Number) as number });
  expect(["blocked", "marked"].map(phase)).toEqual(["Draft", "Draft"]);
  expect(await api.list()).toMatchObject({ lockdown: { reviewer: "maya" }, projects: [{ paused: true, toCheck: 0, toClick: 0 }] });
}, 90_000);

const conversations = `
  const { reserve } = await import(new URL("dispatch.vibe", engine));
  const { Schema } = await import("effect");
  const tables = w.tables("field-notes"), run = (command, input) => w.run("field-notes", command, input);
  for (const [id, name, company, domain] of [["sam", "Sam Reed", "Hill Works", "hillworks.example"], ["kit", "Kit Marsh", "Quarry Lines", "quarry.example"]]) {
    const target = id + "@" + domain;
    run("contact", { id, name, company, segment: "fleet", role: "buyer", title: "Director", timeZone: "UTC", minor: false, banned: false, basis: "business",
      permission: "Reviewed business route", fit: { audience: true, market: true, stage: true, size: true }, profiles: { email: target }, sources: ["https://" + domain + "/team"] });
    run("draft", { id: "mail-" + id, contactId: id, accountId: "mail", channel: "email", kind: "message", source: "https://fieldnotes.internal/", campaign: "fleet",
      subject: "Your checklist", body: name + ", here is your checklist.\\nField Notes · 1 Demo Plaza\\nReply STOP to opt out." });
    const { fingerprint } = tables.actions.get("mail-" + id);
    run("approve", { id: "mail-" + id, fingerprint, reviewer: "operator" });
    w.store.transaction(() => reserve(tables, "field-notes", "mail-" + id, w.now(), fingerprint));
    run("reconcile", { id: "mail-" + id, reviewer: "operator", outcome: "confirmed", evidence: "simulated-receipt-" + id });
    run("advance", { milliseconds: 86400000 });
    run("reply", { id: "reply-" + id, actionId: "mail-" + id, from: target, body: "When can we review?" });
  }
  const { triageCommand } = await import(new URL("inbox-triage.vibe", engine));
  const thread = { op: "upsert", projectId: "field-notes", platform: "email", senderName: "Someone", subject: "Re: checklist", snippet: "Please remove me." };
  for (const senderHandle of ["ivo@elsewhere.example", "kit@quarry.example"]) triageCommand(w, { ...thread, threadKey: senderHandle, senderHandle, status: "closed_stop" });
  const comment = { id: "comment-1", platform: "x", eventKind: "comment", status: "pending_approval" };
  w.store.transaction(() => w.store.collection("field-notes", "meta-triage", Schema.Json).put(comment.id, comment, w.now(), "seen"));
`;

// spec/app/index.md, "A next step takes a reply off the list"
it("puts a reply off, refuses an early day and an answer to an older reply, and stops writing without a name", async () => {
  const { api, dbPath } = await open({ seed: conversations });
  const { messages: all, asOf } = await api.view(product);
  const messages = all.filter(row => row.actionId);
  const seenAt = messages.find(row => row.contactId === "sam")?.at ?? 0;
  const engineNext = async () => (await api.view(product)).next;
  const day = (days: number) => localDate(asOf + days * 86_400_000);
  const waiting = async () => (await api.list()).projects[0]?.toReply;
  expect(messages.map(row => [row.contactId, row.address]).sort()).toEqual([["kit", "kit@quarry.example"], ["sam", "sam@hillworks.example"]]);
  expect(await waiting()).toBe(4);
  expect((await api.list()).projects[0]).toMatchObject({ next: "", stopsHere: 1, stopsElsewhere: 1 });
  await expect(api.answer(product, { action: "answered", contactId: "sam", seenAt })).rejects.toThrow("Add your name first");
  await api.answer(product, { action: "stop", contactId: "kit" });
  expect((await api.view(product)).people.find(row => row.contactId === "kit")?.stage).toBe("Do not contact");
  expect(await waiting()).toBe(2);
  await api.name("maya");
  await expect(api.answer(product, { action: "later", contactId: "sam", seenAt, due: day(0) })).rejects.toThrow("Choose a day after today");
  await expect(api.answer(product, { action: "later", contactId: "sam", seenAt: seenAt - 1, due: day(3) })).rejects.toThrow("They wrote again");
  expect(await waiting()).toBe(2);
  expect((await api.view(product)).inbox.triage).toMatchObject({ stopsToConfirm: 1 });
  expect((await api.list()).projects[0]).toMatchObject({ next: "", stopsHere: 0, stopsElsewhere: 1 });
  await seedLedger(dbPath, sharedNodeCompileCacheDir(), `
    const { triageCommand } = await import(new URL("inbox-triage.vibe", engine));
    const w = new Workspace(process.argv[1], true);
    try {
      for (const { id } of triageCommand(w, { op: "list", status: "closed_stop" }).items) triageCommand(w, { op: "update", id, status: "closed_stop", confirmStop: true, reviewer: "maya" });
    } finally { w.close(); }
  `);
  expect((await api.list()).projects[0]).toMatchObject({ next: "", stopsHere: 0, stopsElsewhere: 0 });
  expect(await engineNext()).toBe("Answer the unanswered replies first.");
  const later = await api.answer(product, { action: "later", contactId: "sam", seenAt, due: day(3) });
  expect(await engineNext()).not.toContain("unanswered");
  expect(later?.followups).toMatchObject([{ contactId: "sam", owner: "maya", due: day(3), status: "open" }]);
  expect(await waiting()).toBe(1);
  expect((await api.answer(product, { action: "answered", contactId: "sam", seenAt }))?.followups).toMatchObject([{ contactId: "sam", status: "done" }]);
  expect(await waiting()).toBe(1);
  expect(await engineNext()).not.toContain("unanswered");
  const { revision } = await api.view(product);
  const step = { owner: "ines", due: day(5), next: "Send the contract", status: "open" as const };
  await api.change(product, revision, { op: "followup", contactId: "sam", ...step });
  expect((await api.answer(product, { action: "answered", contactId: "sam", seenAt }))?.followups).toMatchObject([step]);
  expect((await api.answer(product, { action: "later", contactId: "sam", seenAt, due: day(7) }))?.followups).toMatchObject([{ ...step, due: day(7) }]);
  expect(await waiting()).toBe(1);
}, 90_000);

// spec/app/index.md, "A domain check covers only the project's own domains"
it("checks the project's own domain on a live ledger, tells a failed lookup from a missing record, and adds a project", async () => {
  const asked: string[] = [];
  let online = false;
  const { api } = await open({ simulated: false, audit: {
    reachable: domain => { asked.push(domain); return Promise.resolve(online); },
    check: () => Promise.resolve({ grade: "C", readyForColdEmail: false, mx: { valid: true, records: [{ exchange: "mx.fieldnotes.internal" }] }, spf: { valid: false }, dmarc: { valid: false },
      dkim: { verifiedSelectors: [] }, fixes: [{ recordType: "TXT", host: "@", issue: "Add an SPF record", suggestedRecord: "v=spf1 -all" }], providerBlueprints: [] }),
  } });
  expect((await api.domains(product)).domains).toEqual([
    { domain: "fieldnotes.internal", checkable: true, note: "", report: null },
    { domain: "gmail.com", checkable: false, note: "A free mailbox. Its provider manages the records.", report: null },
  ]);
  expect(asked).toEqual([]);
  expect((await api.checkDomain(product, "fieldnotes.internal")).domains[0]?.report).toMatchObject({ state: "unknown", fixes: [] });
  online = true;
  const report = (await api.checkDomain(product, "fieldnotes.internal")).domains[0]?.report;
  expect(report).toMatchObject({ state: "fix", grade: "C", fixes: [{ record: "v=spf1 -all" }] });
  expect(report?.checks.map(row => row.state)).toEqual(["ok", "missing", "missing", "missing"]);
  await expect(api.checkDomain(product, "someone-else.com")).rejects.toThrow("only this project's own");
  expect(asked).toEqual(["fieldnotes.internal", "fieldnotes.internal"]);
  expect(await api.create({ name: "Tide Tables", url: "https://tidetables.example", offer: "Tide charts for small ports", audience: "Harbor masters", goal: "5 pilots by June", markets: ["Lisbon"] })).toEqual({ ok: true, id: "tide-tables" });
  const offer = { name: "Loom Room", url: "http://loomroom.example", offer: "Shared looms", audience: "Weavers", goal: "5 pilots by June", markets: ["Lisbon"] };
  await expect(api.create(offer)).rejects.toThrow("Start the website with https://");
  await expect(api.create({ ...offer, name: "\u{1F9F6}" })).rejects.toThrow("Use at least one letter or number in the name.");
  // spec/app/index.md, "The project that needs a person first is on top"
  await api.create({ name: "Kiln Club", url: "https://kilnclub.example", offer: "Shared kilns", audience: "Potters", goal: "5 pilots by June", markets: ["Lisbon"] });
  await api.name("maya");
  await api.hold("pause", "kiln-club");
  expect((await api.list()).projects.map(row => [row.name, row.toApprove, row.step])).toEqual([["Field Notes", 3, "segments"], ["Tide Tables", 0, "segments"], ["Kiln Club", 0, "segments"]]);
}, 90_000);

// spec/engine/index.md, "Keep account profiles without their secrets"
it("saves which browser profile each account uses on a live ledger, and never a password", async () => {
  const { api } = await open({ simulated: false });
  const x = { id: "x-main", channel: "x", sender: "fieldnotes", profile: "Field Notes desk", owner: "robin", vaultItem: "Field Notes X", login: "ready" as const };
  const enrolled = { status: "ready", dailyCap: 9, warmupDay: 20, postalAddress: null };
  expect((await api.accounts(product)).accounts.map(row => [row.id, row.login, row.profile])).toEqual([["x-main", "unknown", null], ["mail", "unknown", null]]);
  expect((await api.saveAccount(product, x)).accounts.find(row => row.id === "x-main")).toEqual({ ...x, ...enrolled });
  const linkedin = { ...x, id: "linkedin", channel: "linkedin", sender: "Field Notes page", vaultItem: null, owner: null, login: "needs-login" as const };
  expect((await api.saveAccount(product, linkedin)).accounts.find(row => row.id === "linkedin"))
    .toEqual({ ...linkedin, status: "not enrolled", dailyCap: 0, warmupDay: 0, postalAddress: null });
  expect((await api.list()).projects[0]?.signedOut).toEqual([{ id: "linkedin", channel: "linkedin", sender: "Field Notes page" }]);
  const added = { channel: "instagram", sender: "@field.notes", profile: null, owner: null, vaultItem: null, login: "unknown" as const };
  const { accounts } = await api.saveAccount(product, added);
  expect(accounts[0]?.id).toBe("linkedin");
  expect(accounts.find(row => row.channel === "instagram")?.id).toBe("instagram-field-notes");
  await expect(api.saveAccount(product, added)).rejects.toThrow("This account is already here");
  await expect(api.saveAccount(product, { ...added, sender: " " })).rejects.toThrow("Write the address or handle");
  await expect(api.saveAccount(product, { ...x, vaultItem: "password: tide-table" })).rejects.toThrow("looks like a password");
  const email = { ...added, channel: "email", sender: "not an email" };
  await expect(api.saveAccount(product, email)).rejects.toThrow("Write a full email address");
  const zoe = async (more: object) => (await api.saveAccount(product, { ...email, sender: "zoe@fieldnotes.internal", ...more })).accounts.find(row => row.sender.startsWith("zoe"));
  expect(await zoe({})).toMatchObject({ status: "not enrolled", postalAddress: null });
  expect(await zoe({ postalAddress: "2 Demo Plaza" })).toMatchObject({ status: "ready", postalAddress: "2 Demo Plaza" });
  const mailbox = (await api.accounts(product)).accounts.find(row => row.sender.startsWith("zoe"));
  if (!mailbox) throw new Error("The mailbox was not saved");
  const change = (more: object) => api.saveAccount(product, { ...email, id: mailbox.id, sender: mailbox.sender, ...more });
  await expect(change({ sender: "ada@fieldnotes.internal" })).rejects.toThrow("This account already sends. Add the new address as another account.");
  await expect(change({ postalAddress: " " })).rejects.toThrow("This mailbox needs its postal address.");
  const seen = accountStamp(mailbox);
  expect((await change({ owner: "maya", seen })).accounts.find(row => row.id === mailbox.id)).toMatchObject({ owner: "maya", postalAddress: "2 Demo Plaza" });
  await expect(change({ owner: "ines", seen })).rejects.toThrow("This changed in another window.");
  expect((await api.accounts(product)).accounts.find(row => row.id === "x-main")).toEqual({ ...x, ...enrolled });
}, 90_000);

// spec/engine/index.md, "Share progress without delegating dispatch"
it("prepares a handoff another copy can read", async () => {
  const { api } = await open({ simulated: false });
  await api.name("maya");
  expect(await api.sync(product)).toMatchObject({ snapshot: null, handoff: null });
  const shared = await api.share(product);
  expect(shared.snapshot?.sequence).toBeGreaterThan(0);
  expect(shared.handoff).toContain('"format": "autogtm-prospect-1"');
  expect(shared.handoff).not.toContain("Inspection notes that stay");
  for (const made of [{ made: "up" }, "", undefined]) await expect(api.receive(product, made)).rejects.toThrow("That file is not a handoff. Ask for a new one.");
}, 90_000);

it("answers in plain words when the engine hangs or breaks, instead of waiting for ever", async () => {
  const directory = mkdtempSync(join(tmpdir(), "engine-"));
  onTestFinished(() => rmSync(directory, { recursive: true, force: true }));
  const run = (source: string) => {
    const mainPath = join(directory, String(source.length) + ".mjs");
    writeFileSync(mainPath, source);
    const engine = createEngine({ mainPath, env: process.env, timeoutMs: 2000 });
    onTestFinished(() => engine.close());
    return engine;
  };
  const hung = run("setInterval(() => {}, 1000);\nexport const executeCli = () => new Promise(() => {}), formatCliError = String;");
  await expect(hung.write(["approve"])).rejects.toMatchObject({ status: 504 });
  await expect(hung.read(["status"])).rejects.toMatchObject({ status: 504 });
  await expect(run("process.stdout.write('not json');").write(["approve"])).rejects.toMatchObject({ status: 502 });
  await expect(run("process.stderr.write(JSON.stringify({ error: 'Not today' })); process.exitCode = 1;").write(["approve"])).rejects.toMatchObject({ status: 400, message: "Not today" });
}, 30_000);

// spec/app/index.md, "A next step takes a reply off the list"
it("puts a reply off until its day, then shows it again and calls it overdue", () => {
  const view = fieldNotes();
  const [message] = view.messages;
  if (!message) throw new Error("The fixture has no reply");
  const tomorrow = dayNumber(localDate(view.asOf)) + 1;
  const date = (days: number) => new Date((tomorrow - 1 + days) * 86_400_000).toISOString().slice(0, 10);
  const step = (due: string, status: "open" | "done", at?: number) =>
    ({ contactId: "sam", owner: "office", due, next: "Send it", status, ...(at === undefined ? {} : { at }) });
  const waits = (...followups: ReturnType<typeof step>[]) => waitingReplies({ ...view, followups }).map(row => row.overdue);
  expect(waitingReplies(view).map(row => [row.text, row.address, row.overdue])).toEqual([[message.text, "sam@hillworks.example", false]]);
  expect(waits(step(date(1), "open", message.at - 1))).toEqual([false]);
  expect(waits(step(date(1), "open", message.at))).toEqual([]);
  expect(waits(step(date(0), "open", message.at))).toEqual([false]);
  expect(waits(step(date(-1), "open", message.at))).toEqual([true]);
  expect(waits(step(date(-1), "done", message.at))).toEqual([]);
  expect(waits(step(date(1), "open"))).toEqual([false]);
  expect(waitingReplies({ ...view, messages: [], inbox: view.inbox })).toMatchObject([{ actionId: "mail-sam", text: "", address: "sam@hillworks.example" }]);
});

// spec/app/index.md, "Each message sits in one list"
it("groups what waits, opens the group a link names and says once what holds the rest", () => {
  const view = fieldNotes();
  const items = inboxItems("todo", view, desk("field-notes").metaCua?.triageItems ?? []);
  expect(inboxGroups(items).map(group => [group.label, group.items.map(row => row.id)])).toEqual([
    ["Check first", ["mail-lost"]], ["Reply", ["reply-sam", "comment-1"]],
    ["Approve", ["prospect-noor", "prospect-kit", "prospect-drew-2", "post-held"]], ["Send by hand", ["mail-ready"]],
  ]);
  const route = (tab: "todo" | "approve", item = "") => ({ screen: "inbox" as const, project: "field-notes", tab, item });
  expect([route("todo"), route("approve"), route("approve", "gone")].map(place => openItem(items, place)?.id)).toEqual(["mail-lost", "prospect-noor", undefined]);
  const [, sam] = items;
  expect(sam && nextAfter(items, sam)?.id).toBe("comment-1");
  expect(items[0]).toMatchObject({ title: "Message from desk@fieldnotes.example", line: "May have been sent", tone: "bad" });
  expect(items.find(row => row.id === "post-held")).toMatchObject({ title: "Inspection notes that stay with the van.", line: "Legal must check this first: pricing line", tone: "warn" });
  const [row] = projects().projects;
  if (!row) throw new Error("The fixture has no project");
  const lost = view.drafts.map(draft => draft.actionId === "mail-ready" ? { ...draft, unsure: true } : draft);
  const pending = { accountId: "fleet-mail", scope: "s", status: "review" as const, checkedAt: 1, lastReadAt: 1, messages: 2, pending: 1, safety: 0 };
  const mail = { ...view, hold: "Check the message that may have been sent first", nativeMail: { ...view.nativeMail, uncertain: 1 }, drafts: lost };
  expect(sharedHold(row, mail, false)?.cause).toBe("All email waits until you check the message to Drew Lane.");
  expect(sharedHold(row, { ...view, hold: "Read this project's mailbox first" }, false)?.cause).toBe("Read this project's mailbox first.");
  expect(sharedHold(row, { ...view, instantly: [pending], hold: "Read this project's mailbox first" }, false)?.cause).toBe("A reply may be a request to stop. Check it first.");
  expect([sharedHold({ ...row, paused: true }, view, false)?.cause, sharedHold(row, mail, true), sharedHold(row, view, false)])
    .toEqual(["Field Notes is paused.", undefined, undefined]);
  expect(firstLine("Hi Maya,\n\nCan you do Thursday?")).toBe("Can you do Thursday?");
});

it("splits a post from its first reply and its internal lines without losing any", () => {
  expect(readPost(posts.clear)).toEqual({ post: "Inspection notes that stay with the van.", firstReply: "https://fieldnotes.example/demo", unresolved: "",
    internal: ["Target: public", "Needs Legal Review: NO"] });
  expect(readPost(posts.marked)).toMatchObject({ post: "", unresolved: posts.marked });
  expect(readPost("Price holds until June. [LEGAL CLEAR]").unresolved).toBe("");
  expect(readPost("Depends on the weather, mostly.").internal).toEqual([]);
  expect(["Needs IR Review: yes", "Depends on: the June price list.", "Ready [TODO add the link]"].map(line => settleFirst(line).split(". ")[0]))
    .toEqual(["Investor relations must check this first", "This waits for the June price list", "Finish this first: add the link"]);
});

it("opens every address it writes and falls back to Today for the rest", () => {
  expect(readRoute(toInbox("field-notes", "approve", "a/b c"))).toEqual({ screen: "inbox", project: "field-notes", tab: "approve", item: "a/b c" });
  expect(readRoute("#/project/field-notes/nowhere")).toEqual({ screen: "project", project: "field-notes", section: "segments" });
  expect(readRoute("#/inbox/all/nowhere/%E0%A4%A")).toEqual({ screen: "inbox", project: "", tab: "todo", item: "" });
  expect(readRoute(toSetup("field-notes", "x-main"))).toEqual({ screen: "setup", project: "field-notes", account: "x-main" });
  expect(readRoute("#/elsewhere")).toEqual({ screen: "today" });
});
