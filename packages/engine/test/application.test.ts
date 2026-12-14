// spec/engine/index.md, "Story: Discover open roles on a public job board"
// spec/engine/index.md, "Story: Qualify a job, recruiting mandate or compute deal"
import { readFileSync } from "node:fs";
import { Schema as S } from "effect";
import { createEmulatorControlClient } from "vibestack/emulate";
import { afterEach, beforeEach, expect, it } from "vitest";
import { application } from "../src/application.ts";
import { startBoardsEmulator } from "../src/boards-emulator.ts";
import { day } from "../src/contacts.ts";
import { Workspace } from "../src/engine.ts";
import { jobWatch } from "../src/job-watch.ts";
import { brief } from "../src/records.ts";

const file = (path: string): unknown => JSON.parse(readFileSync(new URL("../../../" + path, import.meta.url), "utf8"));
const { rehearsal, gap } = S.decodeUnknownSync(S.Struct({
  rehearsal: S.Struct({ create: S.Struct({ brief }), attest: S.Array(S.JsonObject), watch: S.String, application: S.String }),
  gap: S.JsonObject,
}))(file("resources/application.json"));
const input = S.decodeUnknownSync(S.Struct({
  watch: S.String, posting: S.String, applicant: S.String,
  matrix: S.Array(S.Struct({ kind: S.String, requirement: S.String, topic: S.String,
    experience: S.Struct({ source: S.String, fact: S.String, observedOn: S.String }) })),
}))(file(rehearsal.application));
const product = rehearsal.create.brief.id;
const [first, second] = input.matrix;
const scan = { op: "scan", id: input.watch };
const original = process.env.BOARDS_BASE_URL;
let w: Workspace;
let server: Awaited<ReturnType<typeof startBoardsEmulator>>;

beforeEach(async () => {
  server = await startBoardsEmulator();
  process.env.BOARDS_BASE_URL = server.origin;
  w = new Workspace(":memory:");
  w.create(rehearsal.create);
  for (const item of rehearsal.attest) w.run(product, "attest", item);
  await jobWatch(w, product, file(rehearsal.watch));
});
afterEach(async () => {
  if (original === undefined) delete process.env.BOARDS_BASE_URL;
  else process.env.BOARDS_BASE_URL = original;
  w.close();
  await server.close();
});

it("prepares an editable private packet from the watched example, then hands off only an unsubmitted research opportunity", async () => {
  const control = createEmulatorControlClient(server.origin);
  const reads = await control.state();
  const before = w.store.verify();
  const result = await application(w, product, input);
  expect(result).toMatchObject({
    op: "preview", acknowledged: false, existingId: null,
    packet: {
      simulated: true, role: { title: "Documentation Engineer", posting: input.posting, applyUrl: input.posting, revision: 1 },
      draft: { experienceLines: [first.experience.fact, second.experience.fact] },
      gaps: [{ requirement: second.requirement, missing: "No direct example supplied" }],
      nextCheck: { command: "job-watch", input: { op: "report", id: input.watch } },
    },
    opportunity: { details: { motion: "job", materials: first.experience } },
  });
  expect(result.packet.interview[1].prompt).toContain("transfers");
  expect(result.packet.draft.letter).toContain(first.experience.fact);
  expect(result.packet.draft.letter).not.toMatch(/record:|@|example-applicant|https:|interviewed/u);
  const request = { ...input, reviewer: input.applicant, preview: result.preview };
  const reviewed = await application(w, product, request);
  expect(reviewed.acknowledged).toBe(true);
  expect(reviewed.packet).toEqual(result.packet);
  expect(await control.state()).toEqual(reads);
  expect(w.store.verify()).toEqual(before);
  const tables = w.tables(product);
  expect(tables.actions.list()).toEqual([]);
  expect(tables.contacts.list()).toEqual([]);
  expect(tables.results.list()).toEqual([]);
  expect(tables.opportunities.list()).toEqual([]);
  const proposal = reviewed.opportunity;
  if (!proposal) throw new Error("Expected a research proposal");
  expect(proposal.details).not.toHaveProperty("application");
  expect(proposal.details).not.toHaveProperty("interview");
  expect(w.run(product, "opportunity", proposal)).toMatchObject({ row: { stage: "research" }, review: { ready: false } });
  await expect(application(w, product, request)).rejects.toThrow(/exact current/);
  expect(await application(w, product, input)).toMatchObject({ existingId: proposal.id, opportunity: null });
  w.run(product, "opportunity", { ...proposal, details: { ...proposal.details,
    application: { source: "record:application-receipt", on: proposal.details.observedOn } } });
  await expect(application(w, product, input)).rejects.toThrow(/application history/);
}, 60_000);

// spec/engine/index.md, "Story: Plan a launch from product evidence"
it("binds applicant review and existing opportunities to the selected audience campaign", async () => {
  const key = "portfolios";
  const audiences = ["teams", "studios"].map(name => ({
    id: name, campaign: "pilot-" + name, audience: name, hypothesis: "Find suitable roles", channels: ["research"], successMetric: "outcome",
  }));
  w.create({ brief: { ...rehearsal.create.brief, id: key, audiences } });
  for (const item of rehearsal.attest) w.run(key, "attest", item);
  await jobWatch(w, key, file(rehearsal.watch));
  await expect(application(w, key, input)).rejects.toThrow(/campaign/);
  const chosen = { ...input, campaign: "pilot-teams" };
  const preview = await application(w, key, chosen);
  expect(preview).toMatchObject({ packet: { campaign: chosen.campaign }, opportunity: { campaign: chosen.campaign } });
  expect(preview.packet.draft.letter).not.toContain(chosen.campaign);
  const reviewed = { ...chosen, reviewer: input.applicant, preview: preview.preview };
  await expect(application(w, key, { ...reviewed, campaign: "pilot-studios" })).rejects.toThrow(/exact current/);
  const result = await application(w, key, reviewed);
  expect(result.acknowledged).toBe(true);
  if (!result.opportunity) throw new Error("Expected a research proposal");
  w.run(key, "opportunity", { ...result.opportunity, id: "manual" });
  expect(await application(w, key, chosen)).toMatchObject({ existingId: "manual", opportunity: null });
  await expect(application(w, key, { ...input, campaign: "pilot-studios" })).rejects.toThrow(/another campaign/);
}, 60_000);

it("keeps a gap explicit and declines unsourced, mismatched, protected or personally identifying claims", async () => {
  const withGap = { ...input, matrix: [first, gap] };
  const result = await application(w, product, withGap);
  expect(result.packet.gaps).toEqual([{ requirement: second.requirement, missing: "No example supplied" }]);
  expect(result.packet.draft.experienceLines).toEqual([first.experience.fact]);
  for (const change of [
    { matrix: [gap] }, { matrix: [first, first] }, { matrix: [{ ...first, requirement: "Documentation Engineer" }] },
    { matrix: [{ ...first, topic: "samples" }] }, { matrix: [{ ...first, requirement: "Invent a new credential" }] },
    { matrix: [{ ...first, experience: { ...first.experience, fact: "I earned a certificate for these tutorials." } }] },
    { matrix: [{ ...first, experience: { ...first.experience, source: "https://portfolio.example/work" } }] },
    { applicant: "another-person" }, { send: true }, { reviewer: input.applicant }, { posting: "https://other.example/jobs/301" },
  ]) await expect(application(w, product, { ...input, ...change })).rejects.toThrow();
  for (const fact of ["I wrote tutorials when I was 35 years old.", "I publish tutorials at private@example.test."]) {
    w.run(product, "attest", { ...rehearsal.attest[0], claim: fact });
    await expect(application(w, product, { ...input, matrix: [{ ...first, experience: { ...first.experience, fact } }] }))
      .rejects.toThrow(/personal attributes/);
  }
  w.run(product, "attest", { ...rehearsal.attest[0], reviewer: "someone-else" });
  await expect(application(w, product, input)).rejects.toThrow(/attestation/);
}, 60_000);

it("invalidates review on an evidence edit, new scan, changed selection or different reviewer", async () => {
  const result = await application(w, product, input);
  const request = { ...input, preview: result.preview, reviewer: input.applicant };
  await expect(application(w, product, { ...request, reviewer: "another-person" })).rejects.toThrow(/applicant/);
  await expect(application(w, product, { ...request, matrix: [first, gap] })).rejects.toThrow(/exact current/);
  w.run(product, "attest", { ...rehearsal.attest[0], note: "Checked the revised example" });
  await expect(application(w, product, request)).rejects.toThrow(/exact current/);
  const revised = await application(w, product, input);
  await jobWatch(w, product, scan);
  await expect(application(w, product, { ...request, preview: revised.preview })).rejects.toThrow(/exact current/);
  const amendment = { brief: { ...rehearsal.create.brief, goals: ["Revise the portfolio"] }, reason: "Change the brief" };
  const { preview } = S.decodeUnknownSync(S.Struct({ preview: S.String }))(w.run(product, "brief-review", amendment));
  w.run(product, "brief-review", { ...amendment, preview, reviewer: input.applicant });
  await expect(application(w, product, input)).rejects.toThrow(/revised product/);
}, 60_000);

it("refuses incomplete, closed and stale watched roles without a new fetch", async () => {
  const control = createEmulatorControlClient(server.origin);
  await jobWatch(w, product, { ...scan, limit: 1 });
  await expect(application(w, product, input)).rejects.toThrow(/latest complete/);
  await control.armFault({ path: "/v1/boards/example/jobs", status: 200, body: {
    jobs: [{ id: 301, title: "Documentation Engineer", absolute_url: input.posting, status: "closed" }], meta: { total: 1 },
  } });
  await jobWatch(w, product, scan);
  await expect(application(w, product, input)).rejects.toThrow(/latest complete/);
  await jobWatch(w, product, scan);
  expect((await application(w, product, input)).acknowledged).toBe(false);
  w.run(product, "advance", { milliseconds: day });
  const before = await control.state();
  await expect(application(w, product, input)).rejects.toThrow(/latest complete/);
  expect(await control.state()).toEqual(before);
}, 60_000);

// spec/engine/index.md, "Story: Freeze operations and separate product accounts"
it("refuses recruiting, another product's attestations, paused briefs and a workspace freeze", async () => {
  const role = rehearsal.create.brief;
  w.create({ brief: { ...role, id: "agency", motion: "recruit" } });
  await expect(application(w, "agency", input)).rejects.toThrow(/job-seeker/);
  w.create({ brief: { ...role, id: "other" } });
  await jobWatch(w, "other", file(rehearsal.watch));
  await expect(application(w, "other", input)).rejects.toThrow(/attestation/);
  w.run(product, "pause", { reason: "Recheck the portfolio" });
  await expect(application(w, product, input)).rejects.toThrow(/active/);
  w.run(product, "resume", { reason: "Reviewed" });
  w.run(product, "lockdown", { reviewer: input.applicant, reason: "Hold all work" });
  await expect(application(w, product, input)).rejects.toThrow(/active/);
}, 60_000);
