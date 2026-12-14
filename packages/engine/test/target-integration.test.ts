import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Schema as S } from "effect";
import { expect, onTestFinished, test } from "vitest";
import { agenda } from "../src/agenda.ts";
import { analyticsCommand, analyticsReport, startCollector } from "../src/analytics.ts";
import { session } from "../src/assistant-tools.ts";
import { draftMail, verifyMail } from "../src/correspondence.ts";
import { deliver } from "../src/delivery.ts";
import { dashboard } from "../src/demo.ts";
import { reserve } from "../src/dispatch.ts";
import { Workspace } from "../src/engine.ts";
import { fingerprint } from "../src/ledger.ts";
import { sendMail, startMailEmulator } from "../src/mail.ts";
import { outcomes } from "../src/outcomes.ts";
import { planLaunch } from "../src/strategy.ts";
import { videoBrief } from "../src/video-brief.ts";

const product = "tour";
const site = "https://studio.example";
const reviewer = "studio-operator";
const sender = "desk@studio.example";
const address = "guest@venue.example";
const west = { id: "operator.west", audience: "Local venues", campaign: "west-tour", hypothesis: "Venue pilots convert",
  channels: ["email", "meta-ads", "video"], successMetric: "signup" };
const east = { ...west, id: "operator.east", audience: "Independent guides", campaign: "east-tour",
  hypothesis: "Guides adopt tours", channels: [...west.channels, "youtube"] };
const brief = { id: product, name: "Sound Walk", url: site, description: "A sound walk through a market.",
  markets: ["Local"], goals: ["Run a pilot"], audience: "Tour operators", channels: east.channels, audiences: [west, east] };
const digest = S.decodeUnknownSync(S.Struct({ preview: S.String }));
const proof = S.Struct({ url: S.String, claim: S.String, observedOn: S.String });

function setup(adapter?: unknown) {
  const w = new Workspace(":memory:");
  const directory = mkdtempSync(join(tmpdir(), "target-integration-"));
  onTestFinished(() => {
    w.close();
    rmSync(directory, { recursive: true, force: true });
  });
  const audiences = adapter ? brief.audiences.map(row => ({ ...row, successMetric: "outcome" })) : brief.audiences;
  const created = w.create({ brief: { ...brief, audiences },
    limits: { turns: 100, sends: 10, armed: true, perTask: 800, daily: 1200, monthly: 2400 } }, adapter);
  const run = (command: string, input: unknown = {}) => w.run(product, command, input);
  run("advance", { milliseconds: 0 });
  const tables = w.tables(product);
  const observedOn = new Date(created.product.created).toISOString().slice(0, 10);
  const revise = (patch: object) => {
    const request = { brief: { ...tables.products.get(product).brief, ...patch }, reason: "Reviewed change" };
    const { preview } = digest(run("brief-review", request));
    return run("brief-review", { ...request, preview, reviewer });
  };
  const approve = (id: string) => {
    const selection = { id, fingerprint: tables.actions.get(id).fingerprint };
    run("approve", { ...selection, reviewer });
    return selection;
  };
  const confirm = (id: string) => run("reconcile", { id, reviewer, outcome: "confirmed", evidence: "Receipt " + id });
  const html = (name: string) => readFileSync(dashboard(w, product, join(directory, name + ".html")).output, "utf8");
  for (const channel of ["email", "meta-ads"]) {
    run("account", { id: channel, channel, sender: channel === "email" ? sender : "Studio",
      postalAddress: "1 Studio Street", dailyCap: 10, warmupDay: 20, risk: 0, linkFree: false, suspended: false });
  }
  run("contact", { id: "guest", name: "Local guest", company: "Venue", role: "buyer", segment: west.id, timeZone: "UTC",
    profiles: { email: address }, sources: [site + "/pilot"], basis: "consent", permission: "Requested pilot",
    minor: false, banned: false, fit: { audience: true, market: true, stage: true, size: true } });
  return { w, tables, run, approve, confirm, revise, observedOn, directory, html };
}

// spec/engine/index.md, "Story: Plan a launch from product evidence"
// spec/engine/index.md, "Story: Measure acquisition and guard paid distribution"
test("separates pending exposure, measured spend and historical first-party outcomes on a shared account", () => {
  const { w, run, tables, approve, confirm, revise, html } = setup();
  const placement = (id: string, campaign: string, amountCents: number) => {
    run("draft", { id, campaign, channel: "meta-ads", accountId: "meta-ads", kind: "ad", amountCents,
      target: "Local operators", body: "Listen to a tour.", source: site, rights: "Original", review: reviewer });
    const action = approve(id);
    w.store.transaction(() => reserve(tables, product, id, w.now(), action.fingerprint));
    return { actionId: id, fingerprint: action.fingerprint };
  };
  const first = placement("first", west.campaign, 500);
  confirm(first.actionId);
  const second = placement("second", east.campaign, 400);
  expect(run("status")).toMatchObject({ audiences: [
    { id: west.id, reservedCents: 0, budgetExposureCents: 500, measuredSpendCents: null, unmeasuredPlacements: 1 },
    { id: east.id, reservedCents: 400, budgetExposureCents: 400, measuredSpendCents: null, unmeasuredPlacements: 0 },
  ] });
  const pending = html("pending").split('id="audiences"')[1].split("</section>")[0];
  expect(pending).toContain("Measured spend</span>Unknown</td>");
  expect(pending).toContain("Budget exposure</span>$4.00</td>");
  expect(pending).not.toContain("Measured spend</span>$5.00</td>");
  confirm(second.actionId);
  run("advance", { milliseconds: 10 });
  for (const [actionId, spentCents] of [[first.actionId, 280], [second.actionId, 0]]) {
    run("performance", { actionId, observed: w.now(), spentCents, impressions: 100, clicks: 2, evidence: "Operator export" });
  }
  const event = { ...first, occurredAt: w.now(), event: "signup", source: "product",
    ref: fingerprint("event-reference"), proof: fingerprint("verified-outcome") };
  const events = [event];
  const preview = digest(outcomes(w, product, { events })).preview;
  expect(outcomes(w, product, { events, preview, reviewer })).toMatchObject({ added: 1 });
  const third = { ...west, id: "new", campaign: "new-tour" };
  expect(revise({ audiences: [east, third, west] })).toMatchObject({ committed: true });
  expect(outcomes(w, product, { events, preview, reviewer })).toMatchObject({ added: 0, replay: true });
  expect(() => outcomes(w, product, { events: [{ ...event, ...second }] })).toThrow(/attributed/u);
  expect(run("status")).toMatchObject({
    audiences: [
      { id: east.id, successes: 0, measuredSpendCents: 0, budgetExposureCents: 400 },
      { id: third.id, successes: 0, measuredSpendCents: null, budgetExposureCents: 0 },
      { id: west.id, successes: 1, measuredSpendCents: 280, budgetExposureCents: 500 },
    ],
    analytics: { campaigns: [
      { audience: east.id, confirmedConversions: 0 }, { audience: third.id, confirmedConversions: 0 },
      { audience: west.id, confirmedConversions: 1 },
    ] },
    totals: { acquisitions: 1, measuredSpendCents: 280, budgetExposureCents: 900 },
  });
  const before = w.store.verify();
  const report = html("results");
  const rows = report.split('id="audiences"')[1].split("</section>")[0].split("<tbody>")[1].split("</tr>");
  expect(rows[0]).toContain("Measured spend</span>$0.00</td>");
  expect(rows[1]).toContain("Measured spend</span>Unknown</td>");
  expect(rows[2]).toContain("Measured spend</span>$2.80</td>");
  expect(rows[2]).toContain("Results</span>1</td>");
  for (const value of [event.proof, event.ref, event.fingerprint, address]) expect(report).not.toContain(value);
  expect(w.store.verify()).toEqual(before);
});

// spec/engine/index.md, "Story: Review one exact action before release"
// spec/engine/index.md, "Story: Coordinate parallel agents"
// spec/engine/index.md, "Story: Measure acquisition and guard paid distribution"
// spec/engine/marketingPolicy.md, "Story: Send and review local-device Gmail outreach safely"
test("keeps tracked MIME on the reviewed draft route and stops collecting after a revised exclusion", async () => {
  const { w, run, tables, approve, confirm, revise, directory, html } = setup();
  const service = await startMailEmulator(sender);
  onTestFinished(service.close);
  const issue = { operation: "issue", consent: true, evidence: "Local consent note", contactId: "guest", actionId: "tour-invite" };
  expect(() => analyticsCommand(w, product, { ...issue, campaign: east.campaign })).toThrow(/audience/u);
  await verifyMail(w, product, { id: "email", allowlist: [address] }, service);
  service.calls.length = 0;
  const consent = { id: "guest", adultConfirmed: true, basis: "consent", source: site + "/pilot",
    permission: "Requested a pilot by email", scope: { channel: "email", campaign: west.campaign } };
  const { preview } = digest(run("contact-review", consent));
  run("contact-review", { ...consent, preview, reviewer });
  const prepare = (id: string) => {
    const binding = analyticsCommand(w, product, { ...issue, actionId: id, campaign: west.campaign });
    if (!("tracking" in binding)) throw new Error("Missing tracking binding");
    run("draft", { id, tracking: binding.tracking, kind: "message", channel: "email", accountId: "email", contactId: "guest",
      campaign: west.campaign, subject: "Requested tour", source: site, body: "Here is the tour.\n\nSound Walk\n1 Studio Street\nReply STOP to opt out." });
    return { action: approve(id), binding };
  };
  const { action, binding } = prepare(issue.actionId);
  await expect(sendMail(w, product, { ...action, intent: "check" }, service)).rejects.toThrow("mail-draft");
  await expect(sendMail(w, product, { ...action, intent: "rehearse", expectedOperational: true, reviewer, consent: preview }, service))
    .rejects.toThrow("mail-draft");
  await expect(deliver(w, product, { ...action, intent: "rehearse" })).rejects.toThrow("mail-draft");
  expect(service.calls).toEqual([]);
  expect(tables.actions.get(action.id).state).toEqual({ phase: "Approved", attempts: 0 });
  expect(tables.mail.list()).toEqual([]);
  const path = join(directory, "invite.eml");
  await draftMail(w, product, { ...action, path, destination: "file" });
  expect(readFileSync(path, "utf8")).toContain("multipart/alternative");
  confirm(action.id);
  const collector = await startCollector(w, product, {});
  onTestFinished(collector.close);
  const url = collector.origin + new URL(binding.endpoint).pathname + "/open.gif";
  const read = async () => {
    const response = await fetch(url, { headers: { "user-agent": "Mozilla/5.0 Safari/605.1.15" } });
    expect(response.status).toBe(200);
    await response.arrayBuffer();
  };
  await read();
  const stale = prepare("stale");
  analyticsCommand(w, product, { operation: "revoke", id: stale.binding.id });
  expect(agenda(w, product, { group: "publishing" }).items).toMatchObject([{ reason: "route-held", blocked: true }]);
  await expect(draftMail(w, product, { ...stale.action, path: join(directory, "stale.eml"), destination: "file" })).rejects.toThrow(/Tracking/u);
  expect(revise({ exclusions: ["venue.example"] })).toMatchObject({ committed: true });
  await read();
  const report = analyticsReport(tables, product);
  expect(report.campaigns).toMatchObject([
    { audience: west.id, trackedDeliveries: 1, opens: 1, rawHits: 1, duplicateHits: 0, confirmedConversions: 0 },
    { audience: east.id, trackedDeliveries: 0, openBps: null, rawHits: 0 },
  ]);
  expect(run("status")).toMatchObject({ audiences: [{ id: west.id, delivered: 1, successes: 0 }, { id: east.id, delivered: 0 }] });
  const local = html("review");
  for (const value of [address, binding.tracking.token, issue.evidence, consent.permission]) expect(local).not.toContain(value);
});

// spec/engine/index.md, "Story: Coordinate parallel agents"
// spec/engine/index.md, "Story: Qualify a job, recruiting mandate or compute deal"
// spec/engine/index.md, "Story: Plan a launch from product evidence"
test("keeps an intermediate custom milestone open and retires only the configured outcome from the operator queue", () => {
  const target = { id: "tour-license", name: "Tour license", outcome: "Guide launched", guidance: "Review the signed pilot.",
    roles: ["buyer"], stages: ["research", "won", "launched"], requirements: [{ key: "pilot", requirement: "Verify the pilot." }] };
  const { w, run, observedOn } = setup(target);
  const assignment = { id: "pilot", campaign: west.campaign, contactId: "guest", evidence: "Reviewed participation",
    details: { motion: "custom", target: target.id, facts: {
      pilot: { source: site + "/pilot", fact: "A pilot was requested.", confirmed: true },
    } } };
  const next = () => agenda(w, product, { group: "pipeline" });
  const attest = (value: unknown) => run("attest", { ...S.decodeUnknownSync(proof)(value), reviewer, note: "Read the record" });
  const result = S.decodeUnknownSync(S.Struct({ review: S.Struct({ sources: S.Array(proof) }) }))(run("opportunity", assignment));
  expect(next()).toMatchObject({ motion: target.id, items: [{ reason: "qualification-gap" }] });
  for (const source of result.review.sources) attest(source);
  expect(run("opportunity", assignment)).toMatchObject({ review: { ready: true } });
  const advance = (stage: string) => {
    const input = { id: assignment.id, stage, evidence: "Observed milestone", source: { url: site + "/progress", observedOn } };
    const source = run("stage-source", input);
    attest(source);
    return run("stage", { ...input, source });
  };
  expect(advance("won")).toMatchObject({ stage: "won", ready: true });
  expect(next().items).toMatchObject([{ reason: "opportunity-review" }]);
  expect(run("status")).toMatchObject({ audiences: [{ successes: 0 }, { successes: 0 }] });
  expect(advance("launched")).toMatchObject({ stage: "launched", ready: true });
  expect(next().items).toEqual([]);
  expect(run("status")).toMatchObject({ audiences: [
    { id: west.id, successes: 1, goal: target.outcome }, { id: east.id, successes: 0 },
  ] });
  expect(() => advance("lost")).toThrow(/Terminal/u);
});

// spec/engine/index.md, "Story: Plan a launch from product evidence"
// spec/engine/index.md, "Story: Produce and track marketing videos"
test("uses a dotted audience ID to find a sourced storyboard and checks the campaign and every cut", () => {
  const { w, tables, run, observedOn } = setup();
  const taskId = west.id + ".prepare-video";
  const choice = { taskId, campaign: west.campaign, deliverable: "timed-storyboard", brand: brief.name,
    claim: brief.description, cta: "Explore the market", variants: [{ id: "tour", channel: "video", hook: "What can you hear?" }] };
  const clip = { id: "guide", channel: "youtube", hook: "Who runs the stalls?" };
  const script = [choice.variants[0].hook, clip.hook, choice.claim, choice.cta].join("\n");
  const source = { id: "tour", observedOn, url: brief.url, claim: brief.description };
  for (const task of planLaunch(tables.products.get(product).brief)) {
    const lease = w.claim(product, { agent: "Author", audienceId: west.id, taskId: task.id });
    run("report", { taskId: task.id, token: lease.token, report: { status: "ready", nextStep: "Review the cut.",
      gaps: [], sources: [source], deliverables: task.deliverables.map(name =>
        ({ name, sourceIds: [source.id], content: name === choice.deliverable ? script : "Review this walk." })) } });
    if (task.id === taskId) break;
  }
  const before = w.store.verify();
  expect(videoBrief(w, product, choice)).toMatchObject({
    created: 0, manifest: { campaign: west.campaign }, provenance: { taskId }, scripts: [{ channel: "video" }],
  });
  expect(() => videoBrief(w, product, { ...choice, campaign: east.campaign })).toThrow(/audience/u);
  expect(() => videoBrief(w, product, { ...choice, variants: [...choice.variants, clip] })).toThrow(/channel/u);
  expect(w.store.verify()).toEqual(before);
});

function connect(w: Workspace) {
  const handle = session(w, product);
  let sequence = 0;
  const request = (method: string, params: object = {}) => handle({ id: ++sequence, jsonrpc: "2.0", method, params });
  request("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "Operator", version: "1" } });
  handle({ jsonrpc: "2.0", method: "notifications/initialized" });
  const call = (name: string, args: object = {}) => request("tools/call", { name, arguments: args });
  return { request, call };
}

const data = (value: unknown): unknown => JSON.parse(S.decodeUnknownSync(S.Struct({
  result: S.Struct({ content: S.NonEmptyArray(S.Struct({ text: S.String })) }),
}))(value).result.content[0].text);

// spec/engine/index.md, "Story: Coordinate parallel agents"
// spec/engine/index.md, "Story: Plan a launch from product evidence"
test("leases only listed research through session-local aliases without sharing audience names or hypotheses", () => {
  const { w, tables, revise } = setup();
  const client = connect(w);
  const peer = connect(w);
  const status = () => S.decodeUnknownSync(S.Struct({ tasks: S.Array(S.Struct({ taskId: S.String, status: S.String })) }))(
    data(client.call("gtm_status"))).tasks;
  const tasks = status();
  const [first, second] = tasks.filter(task => task.taskId.startsWith("evidence."));
  expect(first.status).toBe("available");
  expect(second.status).toBe("available");
  expect(first.taskId).not.toBe(second.taskId);
  const listing = client.request("tools/list");
  const listingSchema = S.Struct({ result: S.Struct({ tools: S.Array(S.Struct({ name: S.String, inputSchema: S.Unknown })) }) });
  const tools = S.decodeUnknownSync(listingSchema)(listing).result.tools;
  expect(tools.find(tool => tool.name === "gtm_claim")?.inputSchema).toMatchObject({
    properties: { taskId: { type: "string", enum: tasks.map(task => task.taskId) } },
  });
  const claim = { taskId: first.taskId };
  expect(peer.call("gtm_claim", claim)).toMatchObject({ result: { isError: true } });
  expect(client.call("gtm_claim", { taskId: west.id + ".evidence" })).toMatchObject({ error: { code: -32602 } });
  expect(client.call("gtm_claim", { taskId: "prepare-video" })).toMatchObject({ error: { code: -32602 } });
  expect(tables.tasks.list()).toEqual([]);
  const lease = data(client.call("gtm_claim", claim));
  const { claimId } = S.decodeUnknownSync(S.Struct({ claimId: S.String }))(lease);
  expect(lease).toMatchObject({ ...claim, evidence: [], title: "Establish a defensible product brief" });
  expect(tables.tasks.get(west.id + ".evidence").status).toBe("leased");
  const report = data(client.call("gtm_report", { claimId, status: "blocked", deliverables: [],
    gaps: ["Missing evidence."], nextStep: "Ask the author." }));
  expect(report).toEqual({ ...claim, status: "blocked" });
  expect(status()).toContainEqual({ taskId: second.taskId, status: "available" });
  const queue = agenda(w, product, { group: "agents" });
  expect(queue.items.some(item => item.reason === "available" && item.next.command === "plan")).toBe(true);
  const publicData = JSON.stringify([tasks, listing, lease, report, queue]);
  for (const item of [...brief.audiences.flatMap(row => [row.id, row.campaign, row.audience, row.hypothesis]), address,
    brief.description, tables.tasks.get(west.id + ".evidence").token]) expect(publicData).not.toContain(item);
  expect(revise({ goals: ["Review a second pilot"] })).toMatchObject({ committed: true });
  expect(client.call("gtm_claim", claim)).toMatchObject({ result: { isError: true } });
  expect(status().some(task => task.taskId === first.taskId)).toBe(false);
});
