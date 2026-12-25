// spec/app/index.md, "Story: Approve messages and answer replies"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { expect, it, onTestFinished } from "vitest";
import { defaultEngineMainPath, sharedNodeCompileCacheDir, startConsoleBridgeServer } from "../server/console-bridge.ts";
import { createEngine } from "../server/engine-runner.ts";
import { type Audit, forgetReports } from "../server/pipeline-setup.ts";
import { createApi } from "../src/console/api.ts";
import { inboxItems, waitingReplies } from "../src/console/inbox-items.ts";
import { linked, profileLink, webLink, withoutLink } from "../src/console/links.ts";
import { readPost } from "../src/console/post.ts";
import { readRoute, toInbox } from "../src/console/route.ts";
import { copied, fieldNotes } from "./support/console-fixture.ts";
import { seedLedger } from "./support/ledger.ts";

const product = "field-notes";
const posts = {
  clear: "Target: public\nInspection notes that stay with the van.\nNeeds Legal Review: NO\n\nFirst reply: https://fieldnotes.example/demo",
  blocked: "Inspection notes that stay with the van.\nNeeds Legal Review: yes, pricing line",
  marked: "Ask us about fleets. [LEGAL confirm the price]",
};

async function open(options: { simulated?: boolean; audit?: Audit } = {}) {
  const { simulated = true, audit } = options;
  const directory = mkdtempSync(join(tmpdir(), "pipeline-"));
  const dbPath = join(directory, "ledger.sqlite");
  await seedLedger(dbPath, sharedNodeCompileCacheDir(), `
    const [path, simulated, posts] = process.argv.slice(1);
    const w = new Workspace(path, simulated === "true");
    try {
      w.create({ brief: { id: "field-notes", name: "Field Notes", url: "https://www.fieldnotes.internal/", description: "Inspection notes.",
        audience: "Fleet managers", goals: ["Review pilot"], markets: ["New York"], channels: ["x", "email"], evidence: ["https://fieldnotes.internal/"] } });
      w.run("field-notes", "account", { id: "x-main", channel: "x", sender: "fieldnotes", dailyCap: 9, warmupDay: 20, risk: 0, linkFree: true, suspended: false });
      w.run("field-notes", "account", { id: "mail", channel: "email", sender: "desk@gmail.com", postalAddress: "1 Demo Plaza", dailyCap: 9, warmupDay: 20, risk: 0, linkFree: true, suspended: false });
      for (const [id, body] of Object.entries(JSON.parse(posts))) w.run("field-notes", "draft", { id, accountId: "x-main", channel: "x", kind: "post", body,
        target: "public", source: "https://fieldnotes.internal/", campaign: "launch", rights: "Original copy.", review: "Checked." });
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
  const { drafts } = await api.view(product);
  const clear = drafts.find(row => row.actionId === "clear");
  expect(drafts.filter(row => row.state === "held").map(row => [row.actionId, row.reason]).sort()).toEqual([
    ["blocked", "Settle this first: Needs Legal Review: yes, pricing line"], ["marked", "Settle this first: Ask us about fleets. [LEGAL confirm the price]"],
  ]);
  expect(clear).toMatchObject({ state: "to-approve", from: "fieldnotes", campaign: "launch", contactId: null });
  const approve = (actionId: string, body: string) => api.decide(product, { action: "approve", actionId, subject: null, body });
  await expect(approve("clear", posts.clear)).rejects.toThrow("Add your name in Setup first");
  await expect(api.name("Not A Name!")).rejects.toThrow("lowercase");
  expect(await api.name("maya")).toEqual({ operator: "maya" });
  await expect(approve("clear", posts.clear + " Edited elsewhere.")).rejects.toThrow("The text changed after you opened it");
  await expect(approve("blocked", posts.blocked)).rejects.toThrow("Settle this first");
  expect(phase("clear")).toBe("Draft");
  await approve("clear", posts.clear);
  expect(phase("clear")).toBe("Approved");
  await expect(approve("clear", posts.clear)).rejects.toThrow("not waiting for approval");
  await expect(api.decide(product, { action: "edit", actionId: "marked", opener: "Hello." })).rejects.toThrow("Skip it, then prepare a new one");
  await api.decide(product, { action: "skip", actionId: "marked", reason: "Price is not settled" });
  expect(phase("marked")).toBe("Cancelled");
  await expect(api.decide(product, { action: "skip", actionId: "missing", reason: "Gone" })).rejects.toThrow("no longer in the ledger");
}, 90_000);

// spec/engine/index.md, "Story: Freeze and isolate products"
it("lets anyone stop everything at once, and only a named person lift the stop", async () => {
  const { api } = await open();
  await expect(api.hold("pause", "Check the offer", product)).rejects.toThrow("Add your name");
  expect((await api.hold("lockdown", "A complaint came in")).lockdown).toMatchObject({ reviewer: "local-operator" });
  await expect(api.hold("unlock", "Checked")).rejects.toThrow("Add your name");
  await api.name("maya");
  await expect(api.decide(product, { action: "approve", actionId: "clear", subject: null, body: posts.clear })).rejects.toThrow("on hold");
  expect((await api.hold("unlock", "Checked")).lockdown).toBeNull();
  expect((await api.hold("pause", "Check the offer", product)).projects[0]).toMatchObject({ paused: true });
  await expect(api.hold("pause", " ", product)).rejects.toThrow("short reason");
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
  await api.create({ name: "Tide Tables", url: "https://tidetables.example", offer: "Tide charts for small ports", audience: "Harbor masters", goal: "5 pilots by June", markets: ["Lisbon"] });
  expect((await api.list()).projects.map(row => row.name).sort()).toEqual(["Field Notes", "Tide Tables"]);
}, 90_000);

// spec/engine/index.md, "Keep account profiles without their secrets"
it("saves which browser profile each account uses on a live ledger, and never a password", async () => {
  const { api } = await open({ simulated: false });
  const x = { id: "x-main", channel: "x", sender: "fieldnotes", profile: "Field Notes desk", owner: "robin", vaultItem: "Field Notes X", login: "ready" as const,
    accountType: "social" as const, label: "Launch profile", notes: null };
  const enrolled = { status: "ready", dailyCap: 9, warmupDay: 20 };
  expect((await api.accounts(product)).accounts.map(row => [row.id, row.login, row.profile])).toEqual([["x-main", "unknown", null], ["mail", "unknown", null]]);
  expect((await api.saveAccount(product, x)).accounts.find(row => row.id === "x-main")).toEqual({ ...x, ...enrolled });
  const linkedin = { ...x, id: "linkedin", channel: "linkedin", sender: "Field Notes page", vaultItem: null, owner: null, login: "needs-login" as const, label: null, notes: "Shared by two people" };
  expect((await api.saveAccount(product, linkedin)).accounts.find(row => row.id === "linkedin"))
    .toEqual({ ...linkedin, status: "not enrolled", dailyCap: 0, warmupDay: 0 });
  await expect(api.saveAccount(product, { ...x, vaultItem: "password: tide-table" })).rejects.toThrow("looks like a password");
  expect((await api.accounts(product)).accounts.find(row => row.id === "x-main")).toEqual({ ...x, ...enrolled });
}, 90_000);

// spec/app/index.md, "Copied threads wait beside replies"
// spec/engine/index.md, "Keep copied threads and activity in one inbox"
it("reads copied threads and posts from a live ledger, counts what waits, and never adds practice data to it", async () => {
  const { api, dbPath, origin } = await open({ simulated: false });
  const engine = createEngine({ mainPath: defaultEngineMainPath(), env: { ...process.env, NODE_COMPILE_CACHE: sharedNodeCompileCacheDir() }, timeoutMs: 60_000 });
  onTestFinished(() => engine.close());
  const copy = (command: string, input: object) => engine.write(["--live", "--db", dbPath, command, product], input);
  const thread = { op: "upsert", platform: "x", threadKey: "dm:wren", senderName: "Wren Hale", senderHandle: "@wren_hale", subject: "Trial", snippet: "Can we see it?", suggestedReply: "Yes, today." };
  await copy("triage", thread);
  await copy("triage", { ...thread, platform: "email", threadKey: "mail:9", senderName: "Lee North", senderHandle: "lee@north-arcade.example", status: "closed_stop" });
  await copy("triage", { ...thread, platform: "email", threadKey: "mail:own", senderName: "Desk", senderHandle: "desk@gmail.com", status: "seen" });
  await copy("activity", { op: "upsert", channel: "email", accountLabel: "Desk", accountType: "personal_gmail", direction: "inbound", status: "received", externalKey: "m:1",
    fromAddr: "pia@quay.example", toAddr: "desk@gmail.com", bodyPreview: "Can we talk Thursday?" });
  expect((await api.list()).projects[0]).toMatchObject({ simulated: false, toReply: 2 });
  const { threads, activity, stale, copies } = await api.inbox(product);
  const id = (name: string) => threads.find(row => row.senderName === name)?.id ?? "";
  expect(threads.find(row => row.senderName === "Lee North")).toMatchObject({ status: "closed_stop", suppressed: false, stopFenceHint: { target: "lee@north-arcade.example" } });
  expect(copies.map(row => row.channel)).toEqual(["email"]);
  expect(stale).toEqual([{ channel: "x", latestSyncedAt: null }]);
  await expect(api.changeThread(product, { op: "stop", id: id("Lee North") })).rejects.toThrow("Add your name in Setup first");
  await expect(api.changeThread(product, { op: "practice" })).rejects.toThrow("only in simulation");
  await expect(api.changeThread(product, { op: "move", id: "gone" })).rejects.toThrow("no longer in the ledger");
  await expect(api.changeThread(product, { op: "draft", id: id("Wren Hale"), text: "password: tide-table" })).rejects.toThrow();
  await api.name("maya");
  await expect(api.changeThread(product, { op: "stop", id: id("Desk") })).rejects.toThrow("your own accounts");
  const moved = await api.changeThread(product, { op: "move", id: activity[0]?.id ?? "" });
  expect(moved).toMatchObject({ status: "needs_reply", stopped: false });
  expect(await api.changeThread(product, { op: "status", id: moved.id, status: "resolved" })).toMatchObject({ before: "needs_reply", status: "resolved" });
  const post = (headers: Record<string, string>, body: object) => fetch(origin + "/api/pipeline/" + product + "/inbox", { method: "POST", headers, body: JSON.stringify(body) });
  expect((await post({ "content-type": "application/json", origin: "https://elsewhere.example" }, { op: "status", id: moved.id, status: "seen" })).status).toBe(403);
  expect((await post({ "content-type": "text/plain" }, { op: "status", id: moved.id, status: "seen" })).status).toBe(415);
  expect((await post({ "content-type": "application/json" }, { op: "send", id: moved.id })).status).toBe(400);
}, 180_000);

// spec/engine/index.md, "Share progress without delegating dispatch"
it("prepares a handoff another copy can read", async () => {
  const { api } = await open({ simulated: false });
  await api.name("maya");
  expect(await api.sync(product)).toMatchObject({ snapshot: null, handoff: null });
  const shared = await api.share(product);
  expect(shared.snapshot?.sequence).toBeGreaterThan(0);
  expect(shared.handoff).toContain('"format": "autogtm-prospect-1"');
  expect(shared.handoff).not.toContain("Inspection notes that stay");
  await expect(api.receive(product, { made: "up" })).rejects.toThrow();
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
it("keeps a reply on the list until a next step is newer than it", () => {
  const view = fieldNotes();
  const [message] = view.messages;
  if (!message) throw new Error("The fixture has no reply");
  const step = (at?: number) => ({ contactId: "sam", owner: "office", due: "2027-03-11", next: "Send it", status: "open" as const, ...(at === undefined ? {} : { at }) });
  expect(waitingReplies(view).map(row => row.text)).toEqual([message.text]);
  expect(waitingReplies({ ...view, followups: [step(message.at - 1)] })).toHaveLength(1);
  expect(waitingReplies({ ...view, followups: [step(message.at)] })).toHaveLength(0);
  expect(waitingReplies({ ...view, followups: [step()] })).toHaveLength(1);
  expect(waitingReplies({ ...view, messages: [], inbox: view.inbox })).toMatchObject([{ actionId: "mail-sam", text: "" }]);
});

// spec/app/index.md, "Copied threads wait beside replies"
it("shows a known person's copied thread once, and a next step or a stop takes it off the list", () => {
  const view = fieldNotes(), inbox = copied();
  const [first] = inbox.threads;
  if (!first) throw new Error("The fixture has no thread");
  const known = { ...inbox, threads: [{ ...first, contactId: "sam" }] };
  const message = { id: first.id, actionId: null, accountId: null, contactId: "sam", channel: "github", type: "neutral", at: first.lastMessageAt, text: first.snippet, answered: false, next: "Answer" };
  const both = { ...view, messages: [...view.messages, message] };
  const places = (next: typeof both) => inboxItems("reply", next, [], known).flatMap(row => row.kind === "thread" ? [row.place] : []);
  expect(inboxItems("reply", both, [], known).filter(row => row.id === first.id)).toHaveLength(1);
  expect(places(both)).toEqual(["reply"]);
  expect(places({ ...both, followups: [{ contactId: "sam", owner: "office", due: "2027-03-11", next: "Send it", status: "open", at: first.lastMessageAt }] })).toEqual(["waiting"]);
  expect(places({ ...both, people: view.people.map(row => row.contactId === "sam" ? { ...row, stage: "Do not contact" } : row) })).toEqual(["closed"]);
});

// spec/app/index.md, "A link opens only a web page"
it("opens only web pages without a login in them and shortens what it shows", () => {
  for (const bad of ["javascript:alert(1)", "data:text/html,hi", "file:///etc/hosts", "https://user:pass@x.com/1", "not a link", "", null]) expect(webLink(bad)).toBeNull();
  const text = "See https://www.canal-hall.example/a (or https://github.com/canal/hall/issues/7). Then https://user:pass@x.com/1!";
  expect(linked(text).filter(piece => piece.href).map(piece => [piece.text, piece.href])).toEqual([
    ["canal-hall.example/a", "https://www.canal-hall.example/a"], ["github.com/canal/hall#7", "https://github.com/canal/hall/issues/7"],
  ]);
  expect(linked("https://canal-hall.example/" + "x".repeat(90))[0]?.text).toHaveLength(58);
  expect(linked("Plain words.")).toEqual([{ at: 0, text: "Plain words." }]);
  expect(withoutLink("Warm\nURL: https://canal-hall.example/a", "https://canal-hall.example/a")).toBe("Warm");
  expect([profileLink("x", "@wren_hale"), profileLink("email", "lee@north-arcade.example"), profileLink("discord", "ola"), profileLink("x", "javascript:alert(1)")])
    .toEqual(["https://x.com/wren_hale", "mailto:lee@north-arcade.example", null, null]);
});

it("splits a post from its first reply and its internal lines without losing any", () => {
  expect(readPost(posts.clear)).toEqual({ post: "Inspection notes that stay with the van.", firstReply: "https://fieldnotes.example/demo", unresolved: "",
    internal: ["Target: public", "Needs Legal Review: NO"] });
  expect(readPost(posts.marked)).toMatchObject({ post: "", unresolved: posts.marked });
  expect(readPost("Price holds until June. [LEGAL CLEAR]").unresolved).toBe("");
  expect(readPost("Depends on the weather, mostly.").internal).toEqual([]);
});

it("opens every address it writes and falls back to Today for the rest", () => {
  expect(readRoute(toInbox("field-notes", "approve", "a/b c"))).toEqual({ screen: "inbox", project: "field-notes", tab: "approve", item: "a/b c" });
  expect(readRoute("#/project/field-notes/nowhere")).toEqual({ screen: "project", project: "field-notes", section: "segments" });
  expect(readRoute("#/inbox/all/nowhere/%E0%A4%A")).toEqual({ screen: "inbox", project: "", tab: "reply", item: "" });
  expect(readRoute("#/elsewhere")).toEqual({ screen: "today" });
});
