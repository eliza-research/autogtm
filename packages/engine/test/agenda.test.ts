// spec/engine/index.md, "Story: Coordinate parallel agents"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Schema as S } from "effect";
import { expect, onTestFinished, test } from "vitest";
import { adResults } from "../src/ad-results.ts";
import { agenda } from "../src/agenda.ts";
import { analyticsCommand } from "../src/analytics.ts";
import { registerAsset } from "../src/assets.ts";
import { day } from "../src/contacts.ts";
import { reserve } from "../src/dispatch.ts";
import { distribution } from "../src/distribution.ts";
import { Workspace } from "../src/engine.ts";
import { fingerprint } from "../src/ledger.ts";
import { socialExamples } from "../src/social-input.ts";
import { motionExamples } from "../src/vertical.ts";

const product = "private-product";
const reviewer = "private-reviewer";
const evidence = "https://private.example/notes";
const brief = { id: product, name: "Private Studio", url: "https://private.example/", description: "A private description.",
  audience: "Operators", markets: ["West"], goals: ["Review results"], channels: ["email", "x", "youtube"] };
const account = { id: "private-account", channel: "x", sender: "private-sender", dailyCap: 10, warmupDay: 10,
  risk: 0, suspended: false, linkFree: false };
const post = { id: "private-post", channel: "x", accountId: account.id, kind: "post", campaign: "private-campaign", target: "public",
  rights: "Original footage", review: reviewer, source: evidence, body: "Private generated content." };
const contact = (id: string) => ({
  id, name: "Private Person", company: "Private Company", segment: "Independents", role: "buyer",
  profiles: { email: id + "@private.example" }, sources: [evidence], basis: "consent", permission: "Private request",
  minor: false, banned: false, timeZone: "UTC", fit: { audience: true, market: true, stage: false, size: true },
});
function setup(options:object = {}) {
  const w = new Workspace(":memory:");
  onTestFinished(() => w.close());
  w.create({ brief:{ ...brief, ...options } });
  const tables = w.tables(product);
  const run = (command: string, value: unknown = {}) => w.run(product, command, value);
  run("advance", { milliseconds: 0 });
  const next = (value: unknown = {}) => agenda(w, product, value);
  const approve = (id: string) => {
    const { fingerprint } = tables.actions.get(id);
    run("approve", { id, reviewer, fingerprint });
    return fingerprint;
  };
  return { w, tables, run, next, approve };
}

test("inspects only available work, distinguishes expired leases and blocked reports, and keeps personal data out of the queue", () => {
  const { w, run, next } = setup();
  const first = next();
  expect(first.items).toContainEqual(expect.objectContaining({ reason: "roster-empty",
    next: { command: "contacts", input: {}, pointer: "", detail: { command: "roster", fields: ["contacts"] } } }));
  const available = first.items.find(item => item.reason === "available");
  expect(available?.next).toMatchObject({ command: "plan", input: {}, detail: { command: "claim", fields: ["agent","taskId"] } });
  const task = w.claim(product, { agent: "private-agent" });
  expect(task.taskId).toBe(available?.taskId);
  expect(next().taskCounts.leased).toBe(1);
  expect(next().items.some(row => row.taskId === task.taskId)).toBe(false);
  run("advance", { milliseconds: 1_800_000 });
  expect(next().items).toContainEqual(expect.objectContaining({ reason: "lease-expired", taskId: task.taskId }));
  const other = w.claim(product, { agent: "private-worker", taskId: task.taskId });
  run("report", { taskId: other.taskId, token: other.token, report: { status: "blocked", deliverables: [], sources: [],
    gaps: ["private evidence"], nextStep: "private instruction" } });
  const audit = w.store.verify();
  const result = next();
  expect(result.blockers).toContainEqual({ group: "agents", reason: "evidence-gap", count: 1 });
  expect(result.items).toContainEqual(expect.objectContaining({ reason: "evidence-gap", gaps: 1 }));
  expect(w.store.transaction(() => next())).toEqual(result);
  expect(w.store.verify()).toEqual(audit);
  expect(JSON.stringify(result)).not.toMatch(/private-|@|https:|credential|token|approve"|deliver"|run-due/i);
  expect(JSON.stringify(result)).not.toContain(other.token);
  for (const input of [{ offset: -1 }, { limit: 101 }, { limit: 0 }, { group: "other" }, { execute: true }, { id: "private" }]) {
    expect(() => next(input)).toThrow(/offset/);
  }
  expect(() => agenda(w, "other", {})).toThrow(/Unknown product/);
});

test("orders local dates on either side of the date line and separates permission gaps from cross-product opt-outs", () => {
  const { w, run, next } = setup();
  w.create({ brief: { ...brief, id: "other" } });
  const zone = "Pacific/Honolulu";
  const today = new Intl.DateTimeFormat("sv-SE", { timeZone: zone }).format(w.now());
  const later = new Date(w.now() + 3 * 86_400_000).toISOString().slice(0, 10);
  run("contact", { ...contact("private-due"), timeZone: zone, nextOn: today });
  run("contact", { ...contact("private-late"), timeZone: "Pacific/Kiritimati", nextOn: today });
  run("contact", { ...contact("private-next"), nextOn: later });
  run("contact", { ...contact("private-invalid"), nextOn: "private bad date" });
  run("contact", { ...contact("private-pending"), basis: "research" });
  run("contact", { ...contact("private-expiring"), scope: { channel: "email", expiresAt: w.now() + 1 } });
  run("advance", { milliseconds: 1 });
  const rows = next({ group: "contacts" });
  expect(rows.items).toHaveLength(6);
  expect(rows.items[0]).toMatchObject({ timing: "overdue", reason: "follow-up", timeZone: "Pacific/Kiritimati",
    next: { command: "contacts", input: {}, pointer: "/1" } });
  expect(rows.items[1]).toMatchObject({ timing: "due", timeZone: zone, nextOn: today });
  expect(rows.items.at(-1)).toMatchObject({ timing: "later", nextOn: later });
  expect(rows.blockers).toContainEqual({ reason: "permission", count: 2, group: "contacts" });
  expect(rows.blockers).toContainEqual({ reason: "invalid-date", count: 1, group: "contacts" });
  const page = next({ group: "contacts", limit: 2 });
  expect(page.total).toBe(rows.items.length);
  expect(next({ group: "contacts", offset: page.nextOffset }).items).toEqual(rows.items.slice(2));
  expect(JSON.stringify(rows)).not.toMatch(/private-|@/i);
  w.run("other", "contact", contact("private-late"));
  w.run("other", "stop", { contactId: "private-late", reason: "Private refusal" });
  expect(next().items[0]).toMatchObject({ reason: "restricted", blocked: true, priority: 0 });
  expect(next({ group: "contacts" }).items.some(item => item.ref === rows.items[0].ref)).toBe(false);
  expect(agenda(w, "other", { group: "contacts" }).total).toBe(0);
  expect(next().optOutRequests).toBe(0);
});

// spec/engine/index.md, "Story: Plan a launch from product evidence"
// spec/engine/index.md, "Story: Measure acquisition and guard paid distribution"
test("uses the selected audience for contact reminders and holds approved mail after tracking is revoked", () => {
  const audience = { id:"Independents", campaign:"pilot", audience:"Independent teams", hypothesis:"Offer a pilot",
    channels:["email"], successMetric:"activation" };
  const { w, run, next, approve } = setup({ audiences:[audience] });
  w.create({ brief:{ ...brief, id:"public", audiences:[{ ...audience, channels:["x"] }] } });
  expect(agenda(w, "public", { group:"setup" }).items).toEqual([]);
  expect(next({ group:"setup" }).items).toMatchObject([{ reason:"roster-empty" }]);
  const today = new Date(w.now()).toISOString().slice(0,10);
  run("contact", { ...contact("eligible"), nextOn:today, scope:{ channel:"email", campaign:"pilot" } });
  run("contact", { ...contact("other"), nextOn:today, scope:{ channel:"email", campaign:"unrelated" } });
  run("contact", { ...contact("outside"), nextOn:today, segment:"Other" });
  const reminders = next({ group:"contacts" });
  expect(reminders.items.filter(item => item.reason === "permission")).toHaveLength(2);
  expect(reminders.items.filter(item => item.reason === "follow-up")).toMatchObject([{ next:{ pointer:"/0" } }]);
  run("account", { ...account, channel:"email", sender:"team@studio.example", postalAddress:"1 Studio Lane" });
  const tag = analyticsCommand(w, product, { operation:"issue", campaign:"pilot", actionId:"invite",
    contactId:"eligible", consent:true, evidence:"Documented pilot opt-in" });
  if (!("tracking" in tag)) throw new Error("Missing email measurement");
  run("draft", { id:"invite", channel:"email", accountId:account.id, kind:"message", subject:"Invitation",
    contactId:"eligible", body:"Pilot. 1 Studio Lane. Reply STOP to opt out.", source:evidence, campaign:"pilot", tracking:tag.tracking });
  approve("invite");
  expect(next({ group:"publishing" }).items).toMatchObject([{ reason:"approved-review" }]);
  analyticsCommand(w, product, { operation:"revoke", id:tag.id });
  const held = next({ group:"publishing" });
  expect(held.items).toMatchObject([{ reason:"route-held", blocked:true }]);
  expect(JSON.stringify(held)).not.toContain(tag.tracking.token);
});

test("holds a scheduled post during account challenges, active attempts, timeouts and workspace freeze", () => {
  const { w, tables, run, next, approve } = setup();
  run("account", account);
  const dueAt = w.now() + 5_000;
  run("draft", { ...post, dueAt });
  const schedule = () => next({ group: "publishing" }).items[0];
  expect(schedule()).toMatchObject({ reason: "draft-review", blocked: true, next: { command: "schedule", pointer: "/posts/0" } });
  const hash = approve(post.id);
  expect(schedule()).toMatchObject({ reason: "scheduled", timing: "later", dueAt });
  run("advance", { milliseconds: 5_000 });
  expect(schedule()).toMatchObject({ reason: "post-due", timing: "due" });
  run("challenge", { id: account.id, evidence });
  expect(schedule()).toMatchObject({ reason: "account-unavailable", blocked: true });
  run("resolve", { id: account.id, evidence });
  w.store.transaction(() => reserve(tables, product, post.id, w.now(), hash, { token: "private-flight" }));
  run("draft", { ...post, id: "private-other" });
  expect(schedule()).toMatchObject({ reason: "account-busy" });
  run("lockdown", { reason: "Private freeze", reviewer });
  const frozen = next();
  expect(frozen).toMatchObject({ locked: true, paused: true, groups: { safety: 1, receipts: 1 }, total: 2 });
  expect(frozen.items.map(item => item.reason)).toEqual(["lockdown", "in-flight"]);
  expect(JSON.stringify(frozen)).not.toMatch(/private-|token|fingerprint|approve"|deliver"/i);
  expect(next({ group: "agents" }).items).toEqual([]);
  run("advance", { milliseconds: 600_000 });
  expect(next().items[1].reason).toBe("expired-flight");
  run("reconcile", { id: post.id, reviewer, outcome: "uncertain", evidence });
  expect(next().items[1].reason).toBe("receipt-missing");
  run("reconcile", { id: post.id, reviewer, outcome: "confirmed", evidence });
  expect(next().items.map(item => item.reason)).toEqual(["lockdown"]);
  run("unlock", { reviewer, reason: "Resolved" });
  run("pause", { reason: "Check again" });
  expect(next().items.map(item => item.reason)).toEqual(["paused"]);
  run("resume", { reason: "Resolved" });
  const amendment = { brief: { ...brief, goals: ["Revise the offer"] }, reason: "Private learning" };
  const { preview } = S.decodeUnknownSync(S.Struct({ preview: S.String }))(run("brief-review", amendment));
  run("brief-review", { ...amendment, reviewer, preview });
  expect(next().briefRevision).toBe(1);
  expect(schedule()).toMatchObject({ reason: "brief-changed", blocked: true });
});

// spec/engine/index.md, "Story: Measure acquisition and guard paid distribution"
test("routes private paid coverage checks through ad-results, including daily refresh, freeze and final reconciliation", () => {
  const { w, next } = setup();
  const key = "private-sponsor";
  const channel = "google-ads";
  w.create({ brief: { ...brief, id: key, channels: [channel], evidence: [evidence] },
    limits: { turns: 50, sends: 5, armed: true, perTask: 5000, daily: 5000, monthly: 5000 } });
  const run = (command: string, value: unknown) => w.run(key, command, value);
  const advance = (milliseconds: number) => run("advance", { milliseconds });
  const start = w.now();
  const end = start + 3 * day;
  run("account", { ...account, channel });
  const source = { url: evidence, observedOn: new Date(start).toISOString().slice(0, 10) };
  const cite = (claim: string) => ({ ...source, claim });
  const plan = {
    id: "private-placement", campaign: "pilot", channel, accountId: account.id, headline: cite("Venue tours"),
    alternatives: ["Visit local markets", "Meet the guides"].map(cite),
    claims: ["Choose a local route", "Listen while you walk"].map(cite),
    market: "West", destination: evidence, category: "standard", keyword: "venue tours", match: "phrase",
    goal: "visit", currency: "USD", amountCents: 1200, authorizedCents: 1200, authorization: source, begins: start, ends: end,
  };
  const inspect = () => {
    const packet = distribution(w, key, { op: "preview", plan });
    if (packet.op !== "preview") throw new Error("Expected ad preview");
    return packet;
  };
  for (const fact of [plan.headline, ...plan.alternatives, ...plan.claims, ...inspect().required]) {
    run("attest", { ...fact, reviewer, note: "Simulated placement" });
  }
  const drafted = distribution(w, key, { op: "draft", plan, preview: inspect().preview });
  if (drafted.op !== "draft") throw new Error("Expected ad draft");
  const id = drafted.action.packet.id;
  const exact = drafted.action.fingerprint;
  run("approve", { id, reviewer, fingerprint: exact });
  w.store.transaction(() => reserve(w.tables(key), key, id, start, exact));
  run("reconcile", { id, reviewer, outcome: "confirmed", evidence: "private-ad-receipt" });
  const paid = () => agenda(w, key).items.filter(item => item.next.command === "ad-results");
  const measure = (through: number) => {
    const rows = [{
      actionId: id, fingerprint: exact, channel, receipt: fingerprint("private-ad-receipt"), level: "ad", format: "responsive-search",
      currency: "USD", runRef: fingerprint("run"), adRef: fingerprint("ad"), proof: fingerprint(["report", through]),
      from: start, through, observed: w.now(), mediaCents: 450, otherCents: 0, impressions: 200, clickKind: "clicks", clicks: 3,
    }];
    const result = adResults(w, key, { rows });
    if (result.op !== "preview") throw new Error("Expected billing preview");
    adResults(w, key, { rows, preview: result.preview, reviewer: "review-operator" });
  };
  expect(paid()).toMatchObject([{ reason: "ad-missing", group: "receipts", priority: 1, blocked: true,
    next: { command: "ad-results", pointer: "/placements/0", input: {} } }]);
  expect(agenda(w, key, { group: "measurement" }).items).toEqual([]);
  advance(1000);
  measure(w.now());
  advance(day - 1);
  expect(paid()).toEqual([]);
  advance(1);
  expect(paid()).toMatchObject([{ reason: "ad-stale", priority: 1 }]);
  run("pause", { reason: "Hold for review" });
  const before = w.store.verify();
  expect(w.store.transaction(paid)).toMatchObject([{ reason: "ad-paused", priority: 0 }, { reason: "ad-stale", priority: 1 }]);
  expect(JSON.stringify(paid())).not.toMatch(/private-|distribution-|[0-9a-f]{64}|fingerprint|claim"|approve"/iu);
  expect(next().items.some(item => item.next.command === "ad-results")).toBe(false);
  expect(w.store.verify()).toEqual(before);
  run("resume", { reason: "Reviewed" });
  measure(w.now());
  expect(paid()).toEqual([]);
  advance(end - w.now());
  expect(paid()).toMatchObject([{ reason: "ad-verify-stop", priority: 0 }, { reason: "ad-final-missing", priority: 1 }]);
  measure(end);
  expect(paid()).toMatchObject([{ reason: "ad-verify-stop", priority: 0 }]);
});

test("keeps a missing video sample distinct from missing views and a measured zero", () => {
  const { w, tables, run, next, approve } = setup();
  const dir = mkdtempSync(join(tmpdir(), "agenda-"));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "private.mp4");
  writeFileSync(path, Buffer.from(socialExamples.youtube.videoBase64, "base64"));
  const asset = "private-asset";
  run("account", { ...account, channel: "youtube" });
  registerAsset(w, product, { id: asset, description: "Private video", path });
  expect(next({ group: "publishing" }).items[0].reason).toBe("asset-review");
  run("asset-review", { id: asset, stage: "VideoScript", evidence });
  run("asset-review", { id: asset, stage: "VideoVoiceRender", safetyLintPass: true, evidence });
  run("asset-review", { id: asset, stage: "VideoQa", qaApproved: true, evidence });
  expect(next({ group: "publishing" }).items[0].reason).toBe("asset-available");
  run("draft", { ...post, asset, channel: "youtube" });
  const hash = approve(post.id);
  w.store.transaction(() => reserve(tables, product, post.id, w.now(), hash));
  expect(next({ group: "measurement" }).total).toBe(0);
  run("reconcile", { id: post.id, reviewer, outcome: "confirmed", evidence });
  const metrics = () => next({ group: "measurement" });
  expect(metrics().items[0]).toMatchObject({ reason: "video-missing", next: { detail: { command: "history", fields: ["id"] } } });
  run("measure", { actionId: post.id, views: null, likes: 1, observed: w.now(), evidence });
  expect(metrics().items[0].reason).toBe("views-unknown");
  run("advance", { milliseconds: 1 });
  run("measure", { actionId: post.id, views: 0, observed: w.now(), evidence });
  expect(metrics().items).toEqual([]);
  expect(tables.samples.list()).toHaveLength(2);
});

// spec/engine/index.md, "Story: Qualify a job, recruiting mandate or compute deal"
test("keeps custom milestones open until the adapter's final stage", () => {
  const target = { id:"renewal", name:"Renewal", outcome:"Renewed", guidance:"Confirm a second booking", roles:["buyer"],
    stages:["research","won","renewed"], requirements:[{ key:"request", requirement:"Confirm the request" }] };
  const { w, run, next } = setup({ target });
  const observedOn = new Date(w.now()).toISOString().slice(0,10);
  const claim = "Renewal requested";
  run("attest", { url:evidence, observedOn, claim, reviewer, note:"Reviewed locally" });
  const id = "lead";
  const details = { motion:"custom", target:target.id, facts:{ request:{ source:evidence, fact:claim, confirmed:true } } };
  expect(run("opportunity", { id, details, evidence })).toMatchObject({ review:{ ready:true } });
  const pipeline = () => next({ group:"pipeline" });
  expect(pipeline()).toMatchObject({ motion:"renewal", items:[{ reason:"opportunity-review" }] });
  for (const stage of ["won","renewed"]) {
    const input = { id, stage, evidence:"Confirmed booking", source:{ url:evidence, observedOn } };
    const source = S.decodeUnknownSync(S.Struct({ url:S.String, observedOn:S.String, claim:S.String }))(run("stage-source", input));
    run("attest", { ...source, reviewer, note:"Checked booking" });
    run("stage", { ...input, source });
    expect(pipeline().items.map(row => row.reason)).toEqual(stage === "won" ? ["opportunity-review"] : []);
  }
});

test("uses current evidence across five motions and drops terminal opportunities", () => {
  const { w } = setup();
  for (const motion of ["product","job","recruit","fundraise","gpu"]) {
    w.create({ brief: { ...brief, id: motion, motion } });
    w.run(motion, "opportunity", { id: "private-lead", details: { motion }, evidence });
    const result = agenda(w, motion, { group: "pipeline" });
    expect(result.motion).toBe(motion);
    expect(result.items).toHaveLength(1);
    expect(result.items[0]).toMatchObject({ reason: "qualification-gap", blocked: true,
      next: { command: "opportunities", input: {}, pointer: "/0" } });
    expect(result.items[0].gaps).toBeGreaterThan(0);
    expect(JSON.stringify(result)).not.toMatch(/private-|@|https:/i);
  }
  w.run("product", "opportunity", { id: "other", details: motionExamples.product, evidence });
  expect(agenda(w, "product", { group: "pipeline" }).items.map(item => item.reason)).toEqual(["qualification-gap", "opportunity-review"]);
  w.run("product", "stage", { id: "other", stage: "lost", evidence });
  expect(agenda(w, "product", { group: "pipeline" }).items.map(item => item.reason)).toEqual(["qualification-gap"]);
});
