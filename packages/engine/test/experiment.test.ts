// spec/engine/index.md, "Story: Measure acquisition and guard paid distribution"
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Schema as S } from "effect";
import { expect, onTestFinished, test } from "vitest";
import { day } from "../src/contacts.ts";
import { Workspace } from "../src/engine.ts";
import { experiment, experimentPlan, experimentSample, experimentSummary } from "../src/experiment.ts";
import { fingerprint, parse } from "../src/ledger.ts";

const file = (path: string): unknown => JSON.parse(readFileSync(new URL("../../../" + path, import.meta.url), "utf8"));
const pilot = parse(S.Struct({ op: S.Literal("preview"), plan: experimentPlan }), file("examples/launch/experiment.json"));
const { exampleSample } = S.decodeUnknownSync(S.Struct({ exampleSample: experimentSample }))(file("resources/experiment.json"));
const iso = (at: number) => new Date(at).toISOString().slice(0, 10);
const brief = { id: "field-notes", name: "Field Notes", description: "A self-guided audio walk.",
  audience: "Visitors", markets: ["Brooklyn"], channels: ["email"], goals: ["Complete a walk"],
  url: "https://field-notes.example/", evidence: [exampleSample.url] };
const reviewer = "growth-desk";
type Sample = typeof experimentSample.Type;

function setup(path = ":memory:") {
  const w = new Workspace(path);
  onTestFinished(() => w.close());
  w.create({ brief });
  const run = (value: unknown = {}) => experiment(w, brief.id, value);
  const clock = (milliseconds: number) => w.run(brief.id, "advance", { milliseconds });
  clock(0);
  const begins = w.now() - w.now() % day + day;
  const ends = begins + 14 * day;
  const plan = { ...pilot.plan, startsOn: iso(begins), through: iso(ends - day), budgetCents: 1200 };
  const sample: Sample = { ...exampleSample, through: plan.through, observedOn: iso(ends),
    control: { ...exampleSample.control, costCents: 600 }, variant: { ...exampleSample.variant, costCents: 500 },
    assignmentAudit: fingerprint("Fixture aggregate assignment audit") };
  function preview(input = plan) {
    const row = run({ op: "preview", plan: input });
    if (row.op !== "preview") throw new Error("Expected a proposed pilot");
    return { op: "register", plan: input, preview: row.preview, reviewer };
  }
  function source(sample: unknown) {
    const row = run({ op: "source", id: plan.id, sample });
    if (row.op !== "source") throw new Error("Expected an aggregate citation");
    const command = { op: "observe", id: plan.id, sample, preview: row.preview };
    const attest = () => w.run(brief.id, "attest", { ...row.source, reviewer, note: "Reviewed local aggregate export" });
    return { command, attest };
  }
  function submit(sample: Sample) {
    const { command, attest } = source(sample);
    attest();
    expect(run(command)).toMatchObject({ op: "observe", duplicate: false });
    return command;
  }
  function report() {
    const result = run();
    if (result.op !== "report") throw new Error("Expected a report");
    return result;
  }
  return { w, plan, sample, preview, source, submit, run, report, begins, ends, until: (at: number) => clock(at - w.now()) };
}

test("bind an immutable pre-flight review to the product and strategy before the first UTC day", () => {
  const { w, preview, plan, run, report, until, begins } = setup();
  const approval = preview();
  expect(report().experiments).toEqual([]);
  expect(() => run({ ...approval, plan: { ...plan, minimumPerArm: 5 } })).toThrow(/preview/u);
  expect(() => run({ ...approval, plan: { ...plan, through: "2030-02-29" } })).toThrow(/calendar/u);
  expect(() => run({ ...approval, plan: { ...plan, hypothesis: "Contact name@private.example" } })).toThrow();
  expect(() => run({ ...approval, plan: { ...plan, contacts: ["private"] } })).toThrow();
  expect(() => run({ ...approval, plan: { ...plan, channel: "x" } })).toThrow(/channel/u);
  w.create({ brief: { ...brief, id: "other" } });
  expect(() => experiment(w, "other", approval)).toThrow(/preview/u);
  expect(run(approval)).toMatchObject({ duplicate: false, registration: { skill: "experiment", reviewer } });
  const ledger = w.store.verify();
  expect(run(approval)).toMatchObject({ duplicate: true });
  expect(() => run(preview({ ...plan, variant: "New intervention" }))).toThrow(/cannot be changed/u);
  const late = preview({ ...plan, id: "late" });
  expect(w.store.verify()).toEqual(ledger);
  until(begins);
  expect(() => run(late)).toThrow(/first UTC day/u);
  expect(report()).toMatchObject({ hold: 1, authorizesSpend: false, experiments: [{ control: null, estimate: null }] });
});

// spec/engine/index.md, "Story: Plan a launch from product evidence"
test("bind pilots to one audience even when several campaigns use the same channel", () => {
  const { w, plan } = setup();
  const audiences = ["owners", "visitors"].map((name, i) => ({
    id:name, campaign:"test-" + name, audience:name, hypothesis:"Trial for " + name,
    channels:i ? ["email"] : ["email","x"], successMetric:"activation",
  }));
  for (const motion of ["product", "job"]) {
    w.create({ brief:{ ...brief, id:motion, motion, channels:["email","x"], audiences } });
    const run = (value:unknown) => experiment(w, motion, value);
    const selected = { ...plan, campaign:"test-visitors" };
    const preview = (input:unknown) => run({ op:"preview", plan:input });
    expect(() => preview(plan)).toThrow("configured audience");
    expect(() => preview({ ...selected, campaign:"absent" })).toThrow("configured audience");
    expect(() => preview({ ...selected, channel:"x" })).toThrow("configured audience");
    const result = preview(selected);
    if (result.op !== "preview") throw new Error("Expected a pilot preview");
    const skill = motion === "job" ? "visitors.prepare-email" : "visitors.experiment";
    expect(result.skill).toBe(skill);
    const register = { op:"register", plan:selected, preview:result.preview, reviewer };
    expect(() => run({ ...register, plan:{ ...selected, campaign:"test-owners" } })).toThrow("exact preview");
    expect(run(register)).toMatchObject({ duplicate:false, registration:{ skill, plan:selected } });
    expect(run({})).toMatchObject({ experiments:[{ registration:{ skill, plan:selected } }] });
  }
});

test("wait for a full final UTC day and its exact evidence, then reopen an audited independent comparison", () => {
  const dir = mkdtempSync(join(tmpdir(), "autogtm-experiment-"));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "pilot.sqlite");
  const { w, run, source, submit, preview, report, sample, until, ends } = setup(path);
  run(preview());
  until(ends - 1);
  expect(() => source(sample)).toThrow(/completed UTC days/u);
  submit({ ...sample, through: iso(ends - 2 * day), observedOn: iso(ends - 1) });
  expect(report().experiments[0]).toMatchObject({ decision: "hold", closed: false, estimate: null });
  until(ends);
  expect(report().experiments[0]).toMatchObject({ decision: "hold", closed: true, estimate: null });
  expect(() => source({ ...sample, observedOn: sample.through })).toThrow(/completed UTC days/u);
  const { command, attest } = source(sample);
  expect(() => run(command)).toThrow(/Attest/u);
  attest();
  expect(() => run({ ...command, preview: fingerprint("changed") })).toThrow(/exact aggregate/u);
  run(command);
  const before = w.store.verify();
  expect(run(command)).toMatchObject({ duplicate: true });
  expect(w.store.verify()).toEqual(before);
  const final = report();
  expect(final.history).toHaveLength(2);
  expect(final.review).toBe(1);
  const [result] = final.experiments;
  expect(result).toMatchObject({ holds: [], decision: "review",
    control: { eligible: 1000, rate: 0.1, retentionRate: 0.07, cacCents: 30 },
    variant: { eligible: 1000, rate: 0.15, cacCents: 20 },
    estimate: { comparison: "meets-minimum" } });
  expect(result.observedDifference).toBeCloseTo(0.05, 8);
  expect(result.estimate?.estimatedIncrementalUnits).toBeCloseTo(50, 8);
  expect(result.estimate?.control.low).toBeCloseTo(0.08290944359, 8);
  expect(result.estimate?.variant.high).toBeCloseTo(0.17346865843, 8);
  expect(result.estimate?.low).toBeCloseTo(0.02104619705, 8);
  expect(result.estimate?.high).toBeCloseTo(0.07903213817, 8);
  const reopened = new Workspace(path);
  try {
    expect(experiment(reopened, brief.id)).toEqual(final);
    expect(experimentSummary(reopened, brief.id).experiments).toEqual(final.experiments);
    expect(reopened.tables(brief.id).actions.list()).toEqual([]);
    expect(reopened.store.verify()).toEqual(before);
  } finally { reopened.close(); }
});

test("retain early harm despite later dilution and require a reviewed correction of the exact export", () => {
  const { run, source, submit, preview, report, sample, until, ends } = setup();
  run(preview());
  until(ends - day);
  const early = { ...sample, through: iso(ends - 2 * day), observedOn: iso(ends - day),
    control: { ...sample.control, harmed: 11 } };
  const first = submit(early);
  expect(report().stop).toBe(1);
  expect(() => source({ ...early, control: { ...early.control, harmed: 10 } })).toThrow(/correction/u);
  until(ends);
  const final = { ...sample, control: { ...sample.control, harmed: 11, eligible: 2000 },
    variant: { ...sample.variant, eligible: 2000 } };
  submit(final);
  expect(report().experiments[0]).toMatchObject({ decision: "stop", estimate: null, breaches: [{ through: early.through }] });
  const fix: Sample = { ...early, control: { ...early.control, harmed: 10 },
    correction: { replaces: first.preview, reason: "counting" } };
  submit(fix);
  expect(() => source({ ...fix, control: { ...fix.control, harmed: 9 } })).toThrow(/correction/u);
  expect(run(first)).toMatchObject({ duplicate: true });
  expect(report()).toMatchObject({ review: 1, stop: 0, experiments: [{ breaches: [] }] });
  expect(report().history).toHaveLength(3);
});

test("missing denominators, absent audits, tiny samples and unknown acquisition costs never imply zero or a lift", () => {
  const { run, source, submit, preview, report, sample, until, ends } = setup();
  run(preview());
  until(ends);
  const { assignmentAudit, ...ordinary } = sample;
  expect(() => source({ ...ordinary, url: "https://unlisted.example/pilot" })).toThrow(/product brief/u);
  expect(() => source({ ...ordinary, control: { eligible: 1, customers: 2 } })).toThrow(/eligible/u);
  expect(() => source({ ...ordinary, control: { eligible: 10, retained: 3 } })).toThrow(/Retention/u);
  expect(() => source({ ...ordinary, variant: { eligible: 10, email: "test@example.com" } })).toThrow();
  const first = submit(ordinary);
  expect(report().experiments[0]).toMatchObject({ decision: "hold", estimate: null });
  const second = submit({ ...ordinary, assignmentAudit, control: { eligible: 0, activated: 0, costCents: null },
    correction: { replaces: first.preview, reason: "counting" } });
  expect(report().experiments[0]).toMatchObject({ decision: "hold", estimate: null, observedDifference: null,
    control: { rate: null, retentionRate: null, harmRate: null, cacCents: null, settledCents: null } });
  submit({ ...ordinary, control: { eligible: 1, costCents: 1201 }, variant: { eligible: null },
    correction: { replaces: second.preview, reason: "cost" } });
  expect(report().stop).toBe(1);
  expect(report().experiments[0]).toMatchObject({ actualVariantShare: null, variant: { eligible: null, rate: null } });
});

test("describe attributed new customers without converting an observational difference into incremental lift", () => {
  const { run, plan, source, sample, submit, preview, report, until, ends } = setup();
  const { variantShareBps, ...rest } = plan;
  expect(variantShareBps).toBe(5000);
  run(preview({ ...rest, design: "descriptive", primary: "sale", conversion: "New paid walk" }));
  until(ends);
  expect(() => source(sample)).toThrow(/descriptive/u);
  submit({ url: sample.url, through: sample.through, observedOn: sample.observedOn,
    control: { eligible: 1000, customers: 0, costCents: 0, harmed: 0 },
    variant: { eligible: 1000, customers: 12, costCents: 600, harmed: 0 } });
  expect(report().experiments[0]).toMatchObject({ decision: "descriptive", estimate: null, observedDifference: 0.012,
    control: { rate: 0, activationRate: null, cacCents: null }, variant: { rate: 0.012, cacCents: 50 } });
});

test("uncertainty spans no difference at zero conversions and a measured decline stays below control", () => {
  const { run, sample, preview, submit, report, until, ends } = setup();
  run(preview());
  until(ends);
  const empty = { eligible: 1000, activated: 0, costCents: 0, harmed: 0 };
  const first = submit({ ...sample, control: empty, variant: empty });
  const interval = report().experiments[0].estimate;
  expect(interval?.low).toBeLessThan(0);
  expect(interval?.high).toBeGreaterThan(0);
  expect(interval?.comparison).toBe("below-minimum");
  submit({ ...sample, control: { ...empty, activated: 1000 }, variant: empty,
    correction: { replaces: first.preview, reason: "counting" } });
  expect(report().experiments[0].estimate).toMatchObject({
    comparison: "below-control", low: -1, control: { high: 1 }, variant: { low: 0 },
  });
});

test("require the registered sample in both arms and preserve the original decision context after a brief change", () => {
  const { w, run, report, sample, preview, submit, until, ends } = setup();
  run(preview());
  until(ends);
  const first = submit({ ...sample, control: { ...sample.control, eligible: 999 } });
  expect(report().experiments[0]).toMatchObject({
    decision: "hold", holds: ["control is below minimum sample"], estimate: null,
  });
  submit({ ...sample, correction: { replaces: first.preview, reason: "late-data" } });
  expect(report().review).toBe(1);
  const revision = { brief: { ...brief, goals: ["Book a second visit"] }, reason: "Change the pilot objective" };
  const pending = S.decodeUnknownSync(S.Struct({ preview: S.String }))(w.run(brief.id, "brief-review", revision));
  w.run(brief.id, "brief-review", { ...revision, preview: pending.preview, reviewer });
  expect(report().experiments[0]).toMatchObject({
    decision: "hold", holds: ["The registered product brief changed"], estimate: null,
    registration: { plan: { primary: "activation" } },
  });
});
