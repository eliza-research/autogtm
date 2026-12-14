// spec/engine/index.md, "Story: Plan a launch from product evidence"
import { readFileSync } from "node:fs";
import { Schema as S } from "effect";
import { expect, onTestFinished, test } from "vitest";
import { reserve } from "../src/dispatch.ts";
import { Workspace } from "../src/engine.ts";
import { brief, target } from "../src/records.ts";
import { planLaunch } from "../src/strategy.ts";
import { testTarget } from "../src/vertical.ts";

function example(file: string): unknown {
  return JSON.parse(readFileSync(new URL("../../../examples/" + file + ".json", import.meta.url), "utf8"));
}
const adapter = S.decodeUnknownSync(target)(example("targets/contribution"));
const readLaunch = S.decodeUnknownSync(S.Struct({ brief }));
const alpha = readLaunch(example("launch/alpha-phone")).brief;
const network = readLaunch(example("launch/the-network")).brief;
const readPlan = S.decodeUnknownSync(S.Array(S.Struct({
  id: S.String, audienceId: S.String, campaign: S.String, dependsOn: S.Array(S.String),
  prompt: S.String, status: S.String,
})));
const readSource = S.decodeUnknownSync(S.Struct({ url: S.String, observedOn: S.String, claim: S.String }));
const account = { id: "desk", channel: "email", sender: "desk@studio.example", postalAddress: "100 Example Plaza",
  dailyCap: 5, warmupDay: 3, risk: 0, linkFree: true, suspended: false };
const contact = { id: "guest", name: "Jules", company: "Demo", role: "creator", timeZone: "UTC",
  profiles: { email: "guest@team.example" }, sources: ["https://team.example/directory"], minor: false, banned: false,
  basis: "consent", permission: "Requested this conversation", fit: { audience: true, market: true, stage: true, size: true } };

function setup(input: unknown, extra?: unknown) {
  const workspace = new Workspace(":memory:");
  onTestFinished(() => workspace.close());
  const { product } = workspace.create(input, extra);
  const key = product.brief.id;
  const run = (command: string, value: unknown = {}) => workspace.run(key, command, value);
  const claim = (audienceId: string, taskId?: string) => workspace.claim(key, { agent: "reviewer", audienceId, ...(taskId ? { taskId } : {}) });
  const observedOn = new Date(product.created).toISOString().slice(0, 10);
  return { workspace, run, claim, product, observedOn, tables: workspace.tables(key) };
}

// spec/engine/index.md, "Story: Coordinate parallel agents"
test("keeps parallel Alpha Phone experiments independent from planning through review", () => {
  const { run, claim, product } = setup(example("launch/alpha-phone"));
  expect(run("audiences")).toEqual(alpha.audiences);
  const plan = readPlan(run("plan"));
  expect(new Set(plan.map(task => task.id)).size).toBe(plan.length);
  for (const experiment of product.brief.audiences ?? []) {
    const selected = readPlan(run("plan", { audienceId: experiment.id }));
    expect(selected).toEqual(plan.filter(task => task.campaign === experiment.campaign));
    expect(selected.every(task => task.dependsOn.every(key => selected.some(item => item.id === key)))).toBe(true);
    expect(selected.at(-1)?.id).toBe(experiment.id + ".review");
    expect(selected[0].prompt).toContain(experiment.hypothesis);
    expect(selected.every(task => task.audienceId === experiment.id)).toBe(true);
  }
  expect(() => run("plan", { audienceId: "other" })).toThrow("Unknown audience");
  expect(() => claim("contributors", "enterprise.evidence")).toThrow("eligible");
  const first = claim("contributors");
  expect(first.prompt).not.toContain("managed pilot");
  expect(claim("enterprise").taskId).toBe("enterprise.evidence");
  run("report", { taskId: first.taskId, token: first.token, report: {
    status: "blocked", gaps: ["Need build instructions"], nextStep: "Ask maintainer", deliverables: [], sources: [],
  } });
  expect(readPlan(run("plan", { audienceId: "contributors" }))[0].status).toBe("blocked");
  expect(claim("enthusiasts").taskId).toBe("enthusiasts.evidence");
});

test("rejects ambiguous campaigns and prevents retroactive changes to a hypothesis or target", () => {
  if (!alpha.audiences) throw new Error("Expected Alpha Phone audiences");
  const [one, two] = alpha.audiences;
  for (const patch of [{ id: one.id }, { campaign: one.campaign }, { channels: ["reddit"] }, { channels: ["email", "email"] }]) {
    expect(() => setup({ brief: { ...alpha, audiences: [one, { ...two, ...patch }] } })).toThrow("distinct");
  }
  const { run } = setup({ brief: { ...alpha, audiences: [one] } }, adapter);
  const revise = (patch: object) => run("brief-review", {
    brief: { ...alpha, target: adapter, ...patch }, reason: "Open an additional experiment",
  });
  expect(() => revise({ audiences: [{ ...one, hypothesis: "Assign new goals to this audience." }] })).toThrow("Preserve");
  expect(() => revise({ target: { ...adapter, stages: ["research", "merged"] } })).toThrow("identity");
  expect(revise({})).toMatchObject({ canCommit: true });
});

// spec/engine/index.md, "Story: Plan a launch from product evidence"
// spec/engine/index.md, "Story: Review one exact action before release"
// spec/engine/index.md, "Story: Measure acquisition and guard paid distribution"
test("keeps legacy outcomes and shared-account edits in their original campaigns across successive revisions", () => {
  const { audiences, ...original } = alpha;
  if (!audiences) throw new Error("Expected Alpha Phone audiences");
  const { workspace, run, tables } = setup({ brief: original });
  const first = { ...audiences[0], channels: ["x"], successMetric: "signup" };
  const second = { ...audiences[1], channels: ["x"], successMetric: "signup" };
  run("account", { ...account, channel: "x", sender: "@studio" });
  const post = { kind: "post", accountId: account.id, channel: "x", target: "public", source: alpha.url,
    body: "Try the new build.", rights: "Owned by studio", review: "Checked locally" };
  function publish(id: string, campaign: string) {
    run("draft", { ...post, id, campaign });
    const { fingerprint } = tables.actions.get(id);
    run("approve", { id, fingerprint, reviewer: "Editor" });
    workspace.store.transaction(() => reserve(tables, alpha.id, id, workspace.now(), fingerprint));
    run("reconcile", { id, outcome: "confirmed", evidence: "Simulated receipt " + id, reviewer: "Operator" });
    run("attribute", { id: id + "-signup", actionId: id, event: "signup", evidence: "Simulated signup" });
  }
  function append(next: typeof first[]) {
    const input = { brief: { ...original, audiences: next }, reason: "Test a new audience" };
    const { preview } = S.decodeUnknownSync(S.Struct({ preview: S.String }))(run("brief-review", input));
    return run("brief-review", { ...input, preview, reviewer: "Editor" });
  }
  publish("old", "legacy");
  expect(append([first])).toMatchObject({ committed: true });
  publish("pilot", first.campaign);
  expect(() => append([first, { ...second, campaign: "legacy" }])).toThrow("new campaigns");
  expect(append([first, second])).toMatchObject({ committed: true });
  expect(run("status")).toMatchObject({ audiences: [
    { campaign: first.campaign, successes: 1 }, { campaign: second.campaign, successes: 0 },
  ] });
  for (const kind of ["edit", "archive"]) {
    const change = { ...post, id: kind, target: "pilot", kind };
    expect(() => run("draft", { ...change, campaign: second.campaign })).toThrow("original campaign");
    expect(tables.actions.find(kind)).toBeUndefined();
    expect(run("draft", { ...change, campaign: first.campaign })).toMatchObject({ state: { phase: "Draft" } });
  }
});

// spec/engine/index.md, "Story: Prepare a paced campaign from sourced agent work"
// spec/engine/index.md, "Story: Measure acquisition and guard paid distribution"
test("uses only the independently sourced email template and contact segment of the selected campaign", { timeout: 60000 }, () => {
  const { workspace, run, claim, product, observedOn, tables } = setup(example("launch/alpha-phone"));
  const source = { id: "e", observedOn, url: alpha.url, claim: alpha.description };
  run("account", account);
  run("contact", { ...contact, segment: "enterprise", role: "buyer" });
  for (const task of planLaunch(product.brief).filter(task => task.audienceId === "enterprise")) {
    const { taskId, token } = claim("enterprise", task.id);
    expect(run("report", { taskId, token, report: {
      status: "ready", gaps: [], nextStep: "Review pilot", sources: [source],
      deliverables: task.deliverables.map(name => ({ name, content: "Can we discuss your deployment pilot?", sourceIds: ["e"] })),
    } })).toMatchObject({ report: { status: "ready" } });
  }
  const request = { id: "alpha-enterprise", accountId: account.id, taskId: "enterprise.prepare-email",
    deliverable: "message-preview", limit: 1, segment: "enterprise", subject: "Pilot" };
  const preview = (patch: object) => run("campaign-preview", { ...request, ...patch });
  expect(() => preview({ id: "unregistered" })).toThrow("configured audience");
  expect(() => preview({ segment: "contributors" })).toThrow("segment");
  expect(() => preview({ taskId: "contributors.prepare-email" })).toThrow("direct outreach");
  expect(() => preview({ id: "alpha-enthusiasts", segment: "enthusiasts", taskId: "enthusiasts.prepare-email" })).toThrow("sourced report");
  const { preview: hash } = S.decodeUnknownSync(S.Struct({ preview: S.String }))(preview({}));
  expect(run("campaign-draft", { ...request, preview: hash })).toMatchObject({
    drafts: [{ packet: { campaign: request.id, contactId: contact.id } }],
  });
  const [{ packet, fingerprint }] = tables.actions.list();
  expect(packet.body).toContain("deployment pilot");
  run("approve", { id: packet.id, fingerprint, reviewer: "Editor" });
  workspace.store.transaction(() => reserve(tables, alpha.id, packet.id, workspace.now(), fingerprint));
  run("reconcile", { id: packet.id, outcome: "confirmed", evidence: "Simulated receipt", reviewer: "Operator" });
  run("attribute", { id: "call", actionId: packet.id, event: "meeting", evidence: "Simulated appointment" });
  run("attribute", { id: "visit", actionId: packet.id, event: "activation", evidence: "Simulated activation" });
  expect(run("status")).toMatchObject({ audiences: [
    { id: "contributors", successes: 0 }, { id: "enthusiasts", successes: 0 }, { id: "enterprise", successes: 1 },
  ] });
});

// spec/engine/index.md, "Story: Qualify a job, recruiting mandate or compute deal"
test("tests reusable target definitions with complete and missing evidence and expected outcomes", () => {
  const cases = example("targets/contribution-cases");
  expect(testTarget(adapter).checks.map(check => check.ready)).toEqual([true, false, false]);
  expect(testTarget(adapter, cases).checks.map(check => check.ready)).toEqual([true, false]);
  expect(() => testTarget(adapter, [{ id: "bad", ready: true, details: { motion: "custom", target: adapter.id, facts: {} } }])).toThrow("Unexpected");
  expect(() => testTarget({ ...adapter, id: "job" })).toThrow("distinct target");
  expect(() => testTarget({ ...adapter, stages: ["research", "lost"] })).toThrow("ordered");
  expect(() => testTarget({ ...adapter, requirements: [adapter.requirements[0], adapter.requirements[0]] })).toThrow("distinct evidence");
  expect(() => setup({ brief: { ...alpha, motion: "job" } }, adapter)).toThrow("built-in motion");
  const { run, claim } = setup({ brief: alpha }, adapter);
  const tasks = readPlan(run("plan", { audienceId: "contributors" }));
  expect(tasks.find(task => task.id === "contributors.experiment")?.dependsOn).toContain("contributors.target-fit");
  expect(claim("contributors").prompt).toContain("Scope a first patch");
});

// spec/engine/index.md, "Story: Qualify a job, recruiting mandate or compute deal"
test("requires verified target evidence, a matching campaign and sequential dated receipts", () => {
  const { run, observedOn, tables } = setup({ brief: network });
  run("account", account);
  run("contact", { ...contact, role: "customer", segment: "gatherings" });
  const facts = {
    eligibility: { source: "https://example.org/terms", fact: "Adult eligibility and availability confirmed", confirmed: true },
    permission: { source: "https://example.org/request", fact: "Invitation requested", confirmed: true },
  };
  const details = { motion: "custom", target: "invitation", facts };
  const input = { id: "invite", campaign: "nyc-gatherings", contactId: contact.id, evidence: "Operator review", details };
  const packet = { id: "invitation", kind: "message", channel: "email", accountId: account.id, contactId: contact.id,
    subject: "Gathering", body: "Review the gathering. Reply STOP to opt out. 100 Example Plaza",
    source: network.url, campaign: input.campaign };
  const linked = { ...packet, opportunityId: input.id };
  const attest = (proof: unknown) => run("attest", { ...readSource(proof), reviewer: "Reviewer", note: "Read the source." });
  expect(() => run("opportunity", { ...input, details: { motion: "product" } })).toThrow("workflow");
  expect(() => run("opportunity", { ...input, details: { ...details, facts: { ...facts, extra: facts.permission } } })).toThrow("Unknown");
  expect(() => run("opportunity", { ...input, campaign: "other" })).toThrow("configured audience");
  const initial = run("opportunity", input);
  expect(initial).toMatchObject({ review: { sample: false, ready: false } });
  expect(() => run("draft", linked)).toThrow("qualified opportunity");
  const { review } = S.decodeUnknownSync(S.Struct({ review: S.Struct({ sources: S.Array(S.Json) }) }))(initial);
  for (const source of review.sources) attest(source);
  expect(run("opportunity", { ...input, details: { ...details, facts: { ...facts,
    permission: { ...facts.permission, through: "2020-01-01" },
  } } })).toMatchObject({ review: { ready: false } });
  expect(run("opportunity", input)).toMatchObject({ row: { motion: "invitation", campaign: input.campaign }, review: { ready: true } });
  expect(() => run("opportunity", { ...input, campaign: "nyc-introductions" })).toThrow("campaign cannot change");
  expect(() => run("draft", packet)).toThrow("qualified opportunity");
  expect(() => run("draft", { ...linked, campaign: "nyc-introductions" })).toThrow("segment");
  expect(run("draft", linked)).toMatchObject({ state: { phase: "Draft" } });
  const advance = (stage: string) => {
    const event = { id: input.id, stage, evidence: "Receipt", source: { observedOn, url: "https://example.org/event" } };
    const source = readSource(run("stage-source", event));
    attest(source);
    return run("stage", { ...event, source });
  };
  expect(() => advance("confirmed")).toThrow("milestone");
  for (const stage of ["requested", "invited", "confirmed"]) expect(advance(stage)).toMatchObject({ stage, ready: true });
  expect(() => advance("lost")).toThrow("Terminal");
  expect(() => run("opportunity", input)).toThrow("Terminal");
  expect(() => run("draft", { ...linked, id: "again" })).toThrow("qualified opportunity");
  expect(tables.opportunities.get(input.id)).toMatchObject({ stage: "confirmed", campaign: "nyc-gatherings", ready: true });
  expect(run("status")).toMatchObject({ audiences: [
    { id: "gatherings", goal: network.target?.outcome, successes: 1 }, { id: "introductions", successes: 0 },
  ] });
});
