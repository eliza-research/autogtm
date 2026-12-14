// spec/engine/index.md, "Story: Discover open roles on a public job board"
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createEmulatorControlClient } from "vibestack/emulate";
import { afterEach, beforeEach, expect, it } from "vitest";
import { startBoardsEmulator } from "../src/boards-emulator.ts";
import { discoverJobs } from "../src/boards.ts";
import { Workspace } from "../src/engine.ts";
import { jobWatch } from "../src/job-watch.ts";
import { inspectOpportunity, motionExamples } from "../src/vertical.ts";

const sample: unknown = JSON.parse(readFileSync(new URL("../../../examples/motions/watch.json", import.meta.url), "utf8"));
const product = (motion: string) => ({ brief: {
  id: motion, motion, name: "Engineering watch", description: "Review technical roles.",
  audience: "Hiring teams", url: "https://lab.example/", markets: ["Remote"], goals: ["Review a role"], channels: ["research"],
} });
const greenhouse = { employer: "Example Studio", provider: "greenhouse", board: "example" };
const scan = { op: "scan", id: "engineering" };
const initial = { ...scan, boards: [greenhouse], roles: ["Engineer"] };
const request = { op: "report", id: scan.id };
let dir: string;
let w: Workspace;
let server: Awaited<ReturnType<typeof startBoardsEmulator>>;
const original = process.env.BOARDS_BASE_URL;

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "job-watch-"));
  server = await startBoardsEmulator();
  process.env.BOARDS_BASE_URL = server.origin;
  w = new Workspace(join(dir, "simulation.sqlite"));
  w.create(product("job"));
  w.create(product("recruit"));
});

afterEach(async () => {
  if (original === undefined) delete process.env.BOARDS_BASE_URL;
  else process.env.BOARDS_BASE_URL = original;
  w.close();
  await server.close();
  rmSync(dir, { recursive: true, force: true });
});

async function view(value: unknown, productId = "job") {
  const result = await jobWatch(w, productId, value);
  if (result.op === "select") throw new Error("Expected the board report");
  return result;
}

it("keeps the same watch across restarts, groups by declared employer, and hands a single opening to qualification for review", async () => {
  const control = createEmulatorControlClient(server.origin);
  const first = await view(sample);
  expect(first.summary).toMatchObject({ boards: 3, current: 3, openings: 5, seen: 0, new: 5 });
  expect(first.employers.map(row => [row.employer, row.sources.length])).toEqual([["Example Studio", 1], ["Sample Test Lab", 2]]);
  const board = first.employers[0].sources[0];
  const role = board.openings[0];
  expect(role).toMatchObject({ title: "Documentation Engineer", change: "new", url: "https://careers.example/jobs/301",
    applyUrl: "https://careers.example/jobs/301", signals: { roles: ["Engineer"], workplaces: ["remote"] } });
  expect(role.fact).toContain("maintain code samples");
  expect(board.last.pages[0].sha256).toMatch(/^[a-f0-9]{64}$/);
  const audit = w.store.verify();
  w.close();
  w = new Workspace(join(dir, "simulation.sqlite"));
  const saved = await view(request);
  expect(saved.eventCount).toBe(5);
  expect(saved.employers).toEqual(first.employers);
  const selected = await jobWatch(w, "job", role.select);
  if (selected.op !== "select" || !selected.opportunity) throw new Error("Expected a proposal");
  expect(selected.review.ready).toBe(false);
  expect(selected.opportunity).not.toHaveProperty("campaign");
  await expect(jobWatch(w, "job", { ...role.select, campaign: "unknown" })).rejects.toThrow(/campaign/);
  expect(selected.opportunity.details).toMatchObject({ motion: "job", role: {
    title: role.title, evidence: { source: role.url, observedOn: role.observedAt.slice(0, 10), fact: role.fact },
  } });
  expect(w.store.verify()).toEqual(audit);
  expect(await control.state()).toEqual({ reads: 4 });
  expect(w.tables("job").opportunities.list()).toEqual([]);
  expect(w.run("job", "opportunity", selected.opportunity)).toMatchObject({ review: { ready: false }, row: { stage: "research" } });
  expect(await jobWatch(w, "job", role.select)).toMatchObject({ opportunity: null, existingId: selected.opportunity.id });
  const next = await view(sample);
  expect(next).toMatchObject({ eventCount: 5, changes: [], summary: { new: 0, seen: 5, changed: 0, removed: 0 } });
  await expect(jobWatch(w, "job", role.select)).rejects.toThrow(/current exact/);
  expect(w.tables("job").actions.list()).toEqual([]);
  expect(w.tables("job").contacts.list()).toEqual([]);
}, 60_000);

// spec/engine/index.md, "Story: Plan a launch from product evidence"
it("shares board scans and binds a selected opening to its single or explicitly chosen campaign", async () => {
  const audiences = ["teams", "studios"].map(name => ({
    id: name, campaign: "pilot-" + name, audience: name, hypothesis: "Find suitable roles", channels: ["research"], successMetric: "outcome",
  }));
  w.create({ brief: { ...product("job").brief, id: "solo", audiences: audiences.slice(0, 1) } });
  const sole = (await view(initial, "solo")).employers[0].sources[0].openings[0].select;
  expect(await jobWatch(w, "solo", sole)).toMatchObject({ opportunity: { campaign: "pilot-teams" } });
  w.create({ brief: { ...product("recruit").brief, id: "agency", audiences } });
  await view(initial, "agency");
  const { select } = (await view(request, "agency")).employers[0].sources[0].openings[0];
  await expect(jobWatch(w, "agency", select)).rejects.toThrow(/campaign/);
  await expect(jobWatch(w, "agency", { ...select, campaign: "teams" })).rejects.toThrow(/campaign/);
  const choice = { ...select, campaign: "pilot-teams" };
  const selected = await jobWatch(w, "agency", choice);
  if (selected.op !== "select" || !selected.opportunity) throw new Error("Expected a recruiting proposal");
  expect(w.run("agency", "opportunity", selected.opportunity)).toMatchObject({ row: { campaign: choice.campaign, stage: "research" } });
  expect(await jobWatch(w, "agency", choice)).toMatchObject({ existingId: selected.opportunity.id, opportunity: null });
  await expect(jobWatch(w, "agency", { ...select, campaign: "pilot-studios" })).rejects.toThrow(/another campaign/);
}, 60_000);

it("keeps an incomplete board on hold and records each changed fact, closure and confirmed absence only once", async () => {
  const control = createEmulatorControlClient(server.origin);
  const path = "/v1/boards/example/jobs";
  const first = await view(initial);
  const take = first.employers[0].sources[0].openings[0];
  const partial = await view({ ...scan, limit: 1 });
  expect(partial).toMatchObject({ eventCount: 2, changes: [], summary: { current: 0, openings: 0, held: 2, removed: 0 } });
  expect(partial.employers[0].sources[0]).toMatchObject({ lastCompleteAt: take.observedAt, status: "held" });
  await expect(jobWatch(w, "job", take.select)).rejects.toThrow(/current exact/);
  await control.armFault({ path, status: 503, body: { private: "hidden_detail" } });
  const unavailable = await view(scan);
  expect(unavailable.summary).toMatchObject({ held: 2, removed: 0, closed: 0 });
  expect(JSON.stringify(unavailable)).not.toContain("hidden_detail");
  const current = { id: 301, title: "Senior Documentation Engineer", absolute_url: take.url,
    location: { name: "Remote" }, content: "Published job. Contact private@example.test." };
  const feed = (jobs: object[]) => control.armFault({ path, status: 200, body: { jobs, meta: { total: jobs.length } } });
  await feed([current]);
  const changed = await view(scan);
  expect(changed).toMatchObject({ eventCount: 4, summary: { openings: 1, changed: 1, removed: 1, new: 0 } });
  expect(changed.changes.find(row => row.change === "changed")?.changes).toContainEqual({
    field: "title", before: take.title, after: current.title,
  });
  expect(JSON.stringify(changed)).not.toContain("private@");
  await feed([current]);
  expect(await view(scan)).toMatchObject({ changes: [], eventCount: 4, summary: { seen: 1 } });
  await feed([{ ...current, status: "closed" }]);
  expect(await view(scan)).toMatchObject({ eventCount: 5, summary: { closed: 1, removed: 0, openings: 0 } });
  await feed([]);
  expect(await view(scan)).toMatchObject({ eventCount: 5, changes: [] });
  await feed([current]);
  const reopened = await view(scan);
  expect(reopened.summary.new).toBe(1);
  w.run("job", "advance", { milliseconds: 86_400_000 });
  expect((await view(request)).summary).toMatchObject({ held: 1, openings: 0 });
  await expect(jobWatch(w, "job", reopened.employers[0].sources[0].openings[0].select)).rejects.toThrow(/current exact/);
}, 60_000);

it("commits a single revision across concurrent readers and holds an unsafe listing on its own board", async () => {
  const control = createEmulatorControlClient(server.origin);
  const results = await Promise.allSettled([view(sample), view(sample)]);
  expect(results.filter(result => result.status === "fulfilled")).toHaveLength(1);
  const refusal:unknown = results.find(result => result.status === "rejected")?.reason;
  expect(refusal).toBeInstanceOf(Error);
  expect(refusal instanceof Error && refusal.message).toMatch(/Watch changed/);
  const first = await view(request);
  expect(first).toMatchObject({ revision: 1, eventCount: 5 });
  await control.armFault({ path: "/v1/boards/example/jobs", status: 200, body: { jobs: [
    { id: 301, title: "Engineer private@example.test", absolute_url: "https://careers.example/jobs/301" },
  ], meta: { total: 1 } } });
  const held = await view(scan);
  expect(held).toMatchObject({ revision: 2, eventCount: 5, changes: [], summary: { current: 2, openings: 3, held: 2, seen: 3 } });
  expect(held.employers[0].sources[0].last.errors).toContainEqual({ page: 1, field: "unsafe posting" });
  expect(JSON.stringify(held)).not.toContain("private@");
  expect(await view(scan)).toMatchObject({ eventCount: 5, changes: [], summary: { current: 3, seen: 5 } });
}, 60_000);

it("preserves native board context alongside the strict job schema and leaves recruiting authorization outstanding", async () => {
  const board = { provider: "lever", board: "example", region: "eu" };
  const native = await discoverJobs(board, server);
  expect(native.context?.[0]).toEqual({ id: "role-27", workplace: "remote", country: "DE", employment: "Full-time" });
  expect(native.jobs[0]).not.toHaveProperty("employment");
  expect(inspectOpportunity({ ...motionExamples.recruit, role: native.jobs[0] }).ready).toBe(true);
  const filter = { ...initial, boards: [{ ...board, employer: "Lab" }], roles: ["Test Infrastructure Engineer"],
    employment: ["full-time"], workplaces: ["remote"], locations: ["DE"], skills: ["browser test", "build failures"] };
  const result = await view(filter, "recruit");
  expect(result.summary).toMatchObject({ new: 1, openings: 1 });
  const role = result.employers[0].sources[0].openings[0];
  expect(role.applyUrl).toBe("https://jobs.eu.lever.co/example/role-27/apply");
  expect(role.signals).toMatchObject({ locations: ["DE"], employment: ["full-time"], skills: filter.skills });
  const proposal = await jobWatch(w, "recruit", role.select);
  if (proposal.op !== "select" || !proposal.opportunity) throw new Error("Expected a recruiting proposal");
  expect(Object.keys(proposal.opportunity.details).sort()).toEqual(["motion", "observedOn", "role"]);
  expect(proposal.review.ready).toBe(false);
  expect(proposal.review.gaps).toHaveLength(3);
  expect(w.tables("recruit").opportunities.list()).toEqual([]);
  expect((await view({ ...filter, id: "missing-skill", skills: ["browser test", "Kotlin"] }, "recruit")).summary.openings).toBe(0);
  await expect(view(request)).rejects.toThrow(/Scan this watch first/);
}, 60_000);

it("blocks public reads without intent, pasted snapshots, revised scope, sensitive criteria and paused products", async () => {
  const control = createEmulatorControlClient(server.origin);
  for (const change of [
    { roles: [] }, { roles: ["*"] }, { skills: ["age over 30"] }, { exclude: ["religion"] }, { locations: ["citizenship"] },
    { workplace: "hybrid" }, { previous: { jobs: [] } }, { jobs: [] }, { origin: server.origin }, { intent: "submit" },
    { boards: [greenhouse, greenhouse] }, { boards: [{ ...greenhouse, board: "../jobs" }] },
    { boards: [{ ...greenhouse, region: "eu" }] }, { boards: [{ ...greenhouse, provider: "other" }] },
  ]) await expect(view({ ...initial, ...change })).rejects.toThrow();
  const live = new Workspace(join(dir, "live.sqlite"), false);
  try {
    live.create(product("job"));
    await expect(jobWatch(live, "job", initial)).rejects.toThrow(/public-read intent/);
    await expect(jobWatch(live, "job", request)).rejects.toThrow(/Scan this watch first/);
  } finally { live.close(); }
  expect(await control.state()).toEqual({ reads: 0 });
  await view(initial);
  await expect(view({ ...initial, roles: ["Analyst"] })).rejects.toThrow(/new watch ID/);
  w.run("job", "pause", { reason: "Recheck scope" });
  await expect(view(scan)).rejects.toThrow(/paused/);
  expect(await control.state()).toEqual({ reads: 1 });
}, 60_000);
