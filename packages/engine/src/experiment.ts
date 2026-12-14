// spec/engine/index.md, "Story: Measure acquisition and guard paid distribution"
import { Schema as S } from "effect";
import { experimentComparison, experimentDecision, experimentHarm, experimentRegistration } from "../gen/engine.ts";
import { evidence, queue } from "./agents.ts";
import { active } from "./authority.ts";
import { day } from "./contacts.ts";
import type { Workspace } from "./engine.ts";
import { fingerprint, parse, requireThat } from "./ledger.ts";
import { amount, id, label } from "./records.ts";
import { revisionHash } from "./revisions.ts";
import { audienceTask, experimentFor } from "./targets.ts";

const alias = id.check(S.isPattern(/^[a-z][a-z0-9-]{0,63}$/u));
const phrase = label.check(S.isPattern(/^(?!.*(?:\d[ .()-]*){7})[\p{L}\p{M}\p{N} ,.'’%()+-]+$/u));
const hash = S.String.check(S.isPattern(/^[a-f0-9]{64}$/u));
const date = S.String.check(S.isPattern(/^\d{4}-\d{2}-\d{2}$/u));
const count = S.Int.check(S.isGreaterThanOrEqualTo(0), S.isLessThanOrEqualTo(1_000_000_000));
const bps = count.check(S.isLessThanOrEqualTo(10000));
export const experimentPlan = S.Struct({
  campaign: S.optionalKey(id),
  id: alias, channel: id, hypothesis: phrase, eligible: phrase, exclude: phrase, unit: S.Literals(["account", "visitor", "user"]),
  control: phrase, variant: phrase, design: S.Literals(["randomized", "descriptive"]), variantShareBps: S.optionalKey(bps),
  startsOn: date, through: date, primary: S.Literals(["activation", "sale"]), conversion: phrase,
  minimumPerArm: count.check(S.isGreaterThan(0)), minimumLiftBps: bps.check(S.isGreaterThan(0)),
  guardrail: S.Literals(["opt-out", "complaint", "failure", "refund"]), ceilingBps: bps, budgetCents: amount,
  retentionDay: S.optionalKey(count.check(S.isGreaterThan(0))),
});
const metric = S.optionalKey(S.NullOr(count));
const cohort = S.Struct({
  eligible: S.NullOr(count), activated: metric, customers: metric, harmed: metric,
  retentionEligible: metric, retained: metric, costCents: S.optionalKey(S.NullOr(amount)),
});
export const experimentSample = S.Struct({
  through: date, observedOn: date, control: cohort, variant: cohort, assignmentAudit: S.optionalKey(hash),
  url: label.check(S.isPattern(/^(?:record:[a-zA-Z0-9._-]+|https:\/\/[a-z0-9.-]+\/[a-zA-Z0-9/_-]*)$/u)),
  correction: S.optionalKey(S.Struct({ replaces: hash, reason: S.Literals(["counting", "attribution", "cost", "assignment", "late-data"]) })),
});
const record = S.Struct({ plan: experimentPlan, skill: id, briefHash: hash, strategyHash: hash, preview: hash, reviewer: alias, at: amount });
const source = S.Struct({ url: label, observedOn: date, claim: S.NonEmptyString });
const capture = S.Struct({ id: alias, sample: experimentSample, preview: hash, source, at: amount });
const command = S.Union([
  S.Struct({ op: S.Literal("preview"), plan: experimentPlan }),
  S.Struct({ op: S.Literal("register"), plan: experimentPlan, preview: hash, reviewer: alias }),
  S.Struct({ op: S.Literal("source"), id: alias, sample: experimentSample }),
  S.Struct({ op: S.Literal("observe"), id: alias, sample: experimentSample, preview: hash }),
  S.Struct({ op: S.tagDefaultOmit("report"), id: S.optionalKey(alias) }),
]);
type Plan = typeof experimentPlan.Type;
type Cohort = typeof cohort.Type;
type Capture = typeof capture.Type;
type Registration = typeof record.Type;
const arms = ["control", "variant"] as const;

function midnight(value: string) {
  const at = Date.parse(value);
  requireThat(Number.isFinite(at) && new Date(at).toISOString().slice(0, 10) === value, "Invalid UTC calendar date");
  return at;
}

function store(w: Workspace, productId: string) {
  return {
    registrations: w.store.collection(productId, "experiment", record),
    exports: w.store.collection(productId, "experiment-export", capture),
  };
}

function validate(input: Plan, row: typeof experimentSample.Type, now: number) {
  const end = midnight(row.through);
  const observed = midnight(row.observedOn);
  requireThat(row.through >= input.startsOn && row.through <= input.through &&
    observed >= end + day && observed <= now, "Use completed UTC days within the registered flight and a real capture date");
  requireThat(!row.assignmentAudit || input.design === "randomized", "A descriptive cohort cannot claim random assignment");
  for (const arm of arms) {
    const group = row[arm];
    const { eligible, retentionEligible, retained } = group;
    requireThat([group.activated, group.customers, group.harmed, retentionEligible].every(n => n == null || eligible == null || n <= eligible),
      "Aggregate counts cannot exceed eligible units");
    requireThat((retained == null || (retentionEligible != null && retained <= retentionEligible)) &&
      (retentionEligible == null || (input.retentionDay && (!retentionEligible || end >= midnight(input.startsOn) + input.retentionDay * day))),
    "Retention requires a registered day, a mature cohort and a matching denominator");
  }
}

function current(rows: Capture[]) {
  const latest = new Map(rows.map(row => [row.sample.through, row]));
  return [...latest.values()].sort((a, b) => a.sample.through.localeCompare(b.sample.through));
}

function validateRevision(history: Capture[], entry: Capture) {
  const prior = history.find(item => item.sample.through === entry.sample.through);
  const correction = entry.sample.correction;
  requireThat(prior ? correction?.replaces === prior.preview && prior.sample.observedOn <= entry.sample.observedOn :
    !correction && (!history.length || entry.sample.through > history[history.length - 1].sample.through),
  "A correction must replace the current export for that date. Otherwise advance the measurement horizon");
  const series = current([...history, entry]);
  for (const arm of arms) {
    for (const field of ["eligible", "activated", "customers", "harmed", "retentionEligible", "retained", "costCents"] as const) {
      let priorCount = 0;
      for (const { sample } of series) {
        const value = sample[arm][field];
        if (value == null) continue;
        requireThat(value >= priorCount, "Cumulative counts decreased. Correct the conflicting export");
        priorCount = value;
      }
    }
  }
}

function breaches(input: Plan, row: Capture) {
  const { control, variant } = row.sample;
  const reasons = arms.filter(arm => {
    const { eligible, harmed } = row.sample[arm];
    return harmed != null && eligible != null && experimentHarm(harmed, eligible, input.ceilingBps);
  }).map(arm => arm + " " + input.guardrail + " above ceiling");
  if ((control.costCents ?? 0) + (variant.costCents ?? 0) > input.budgetCents) reasons.push("Cost above ceiling");
  return reasons.map(reason => ({ through: row.sample.through, reason }));
}

const ratio = (n: number | null | undefined, d: number | null | undefined) => n == null || !d ? null : n / d;
function measures(input: Plan, row: Cohort) {
  const primary = (input.primary === "activation" ? row.activated : row.customers) ?? null;
  return {
    eligible: row.eligible, primary, rate: ratio(primary, row.eligible), harmRate: ratio(row.harmed, row.eligible),
    activationRate: ratio(row.activated, row.eligible), retentionRate: ratio(row.retained, row.retentionEligible),
    settledCents: row.costCents ?? null, cacCents: ratio(row.costCents, row.customers),
    costPerActivationCents: ratio(row.costCents, row.activated),
  };
}

function wilson(p: number, n: number) {
  const z = 1.959963984540054;
  const center = p + z * z / (2 * n);
  const margin = z * Math.sqrt((p * (1 - p) + z * z / (4 * n)) / n);
  const scale = 1 + z * z / n;
  return { low: p === 0 ? 0 : (center - margin) / scale, high: p === 1 ? 1 : (center + margin) / scale };
}

function interval(p: number, q: number, controlN: number, variantN: number, minimum: number) {
  const control = wilson(p, controlN);
  const variant = wilson(q, variantN);
  const low = q - p - Math.hypot(q - variant.low, control.high - p);
  const high = q - p + Math.hypot(variant.high - q, p - control.low);
  return {
    method: "Newcombe 95% difference using Wilson score limits", control, variant, low, high,
    estimatedIncrementalUnits: (q - p) * variantN,
    comparison: experimentComparison(Math.floor(low * 10000), Math.ceil(high * 10000), minimum),
  };
}

function evaluate(registration: Registration, series: Capture[], now: number, supported: boolean, sameBrief: boolean) {
  const { plan } = registration;
  const latest = series.at(-1) ?? null;
  const measurement = latest?.sample;
  const ends = midnight(plan.through) + day;
  const closed = now >= ends;
  const randomized = plan.design === "randomized";
  const verified = !!measurement?.assignmentAudit;
  const breachesFound = series.flatMap(row => breaches(plan, row));
  const control = measurement && measures(plan, measurement.control);
  const variant = measurement && measures(plan, measurement.variant);
  const holds: string[] = [];
  if (!sameBrief) holds.push("The registered product brief changed");
  if (!closed) holds.push("Wait for the last UTC day to finish");
  if (!measurement || measurement.through !== plan.through) holds.push("The final cumulative export is missing");
  if (!supported) holds.push("Recheck the aggregate evidence");
  if (randomized && !verified) holds.push("Verify assignment integrity and allocation balance");
  for (const [arm, group] of [["control", control], ["variant", variant]] as const) {
    if (group?.eligible == null) holds.push(arm + " lacks an eligible count");
    else if (group.eligible < plan.minimumPerArm) holds.push(arm + " is below minimum sample");
    if (group?.rate == null) holds.push(arm + " lacks a conversion rate");
    if (group?.harmRate == null) holds.push(arm + " lacks a guardrail rate");
    if (group?.settledCents == null) holds.push(arm + " lacks settled acquisition costs");
  }
  const complete = sameBrief && supported && measurement?.through === plan.through &&
    [control, variant].every(group => group?.rate != null && group.harmRate != null && group.settledCents != null);
  const decision = experimentDecision(!!breachesFound.length, closed, complete, control?.eligible ?? 0,
    variant?.eligible ?? 0, plan.minimumPerArm, randomized, verified);
  const difference = control?.rate != null && variant?.rate != null ? variant.rate - control.rate : null;
  const estimate = decision === "review" && control?.rate != null && variant?.rate != null &&
    control.eligible != null && variant.eligible != null ?
    interval(control.rate, variant.rate, control.eligible, variant.eligible, plan.minimumLiftBps) : null;
  return {
    id: plan.id, registration, decision, holds, breaches: breachesFound, closed, closesAt: new Date(ends).toISOString(),
    latest, control: control ?? null, variant: variant ?? null, observedDifference: difference, estimate,
    actualVariantShare: control?.eligible != null && variant?.eligible != null ?
      ratio(variant.eligible, control.eligible + variant.eligible) : null,
  };
}

export function experimentSummary(w: Workspace, productId: string, selected?: string) {
  const tables = w.tables(productId);
  const product = tables.products.get(productId);
  const { registrations, exports } = store(w, productId);
  const plans = selected ? [registrations.get(selected)] : registrations.list();
  const history = plans.length ? exports.list() : [];
  const assess = history.length ? evidence(tables, productId).assess : undefined;
  const now = w.now();
  const experiments = plans.map(entry => {
    const series = current(history.filter(row => row.id === entry.plan.id));
    const supported = series.every(row => assess?.({ id: "pilot", ...row.source }).origin === "attested");
    return evaluate(entry, series, now, supported, entry.briefHash === revisionHash(product.brief, product.revision));
  });
  const total = (state: string) => experiments.filter(row => row.decision === state).length;
  return { experiments, stop: total("stop"), hold: total("hold"), review: total("review"), descriptive: total("descriptive") };
}

export function experiment(w: Workspace, productId: string, value: unknown = {}) {
  const data = parse(command, value);
  return w.store.transaction(() => {
    const tables = w.tables(productId);
    const product = tables.products.get(productId);
    const { registrations, exports } = store(w, productId);
    const at = w.now();
    const scope = { productId, simulated: w.simulated, authorizesSpend: false };
    if (data.op === "report") {
      const history = exports.list().filter(item => !data.id || item.id === data.id);
      return { ...scope, op: data.op, ...experimentSummary(w, productId, data.id), history };
    }
    if (data.op === "preview" || data.op === "register") {
      const { plan } = data;
      // spec/engine/index.md, "Story: Plan a launch from product evidence"
      const audience = experimentFor(product.brief, plan.campaign, plan.channel);
      const tasks = queue(tables, productId, at).tasks;
      const task = tasks.find(row => row.id === audienceTask("experiment", audience)) ??
        tasks.find(row => row.id === audienceTask("prepare-" + plan.channel, audience));
      requireThat(task && product.brief.channels.includes(plan.channel), "Register a selected channel and strategy");
      const strategyHash = fingerprint([task.prompt, task.revision]);
      const briefHash = revisionHash(product.brief, product.revision);
      const reviewed = { ...scope, plan, skill: task.id, briefHash, strategyHash };
      const preview = fingerprint(reviewed);
      const share = plan.variantShareBps;
      requireThat(plan.design === "randomized" ? share && share < 10000 : share === undefined,
        "Specify a nontrivial planned allocation only for randomized cohorts");
      requireThat(plan.control.toLowerCase() !== plan.variant.toLowerCase(), "Specify a distinct variant");
      const begins = midnight(plan.startsOn);
      const ends = midnight(plan.through) + day;
      requireThat(begins < ends, "Invalid flight");
      if (data.op === "preview") return { ...reviewed, op: data.op, preview, deliverables: task.deliverables };
      const previous = registrations.find(plan.id);
      if (previous) {
        requireThat(previous.preview === preview && data.preview === preview && previous.reviewer === data.reviewer,
          "A preregistration cannot be changed");
        return { ...scope, op: data.op, registration: previous, duplicate: true };
      }
      requireThat(experimentRegistration(data.preview === preview, active(tables, productId), at, begins, ends),
        "Use the exact preview on an active product before the first UTC day");
      const registration = registrations.put(plan.id, { plan, skill: task.id, briefHash, strategyHash, preview,
        reviewer: data.reviewer, at }, at, "preregistered aggregate experiment");
      return { ...scope, op: data.op, registration, duplicate: false };
    }
    const { id, sample } = data;
    const registration = registrations.get(id);
    validate(registration.plan, sample, at);
    requireThat(product.brief.evidence?.includes(sample.url), "Reference an aggregate source in the product brief");
    const preview = fingerprint([registration.preview, sample]);
    const correction = sample.correction ? "Replaces " + sample.correction.replaces + " for " + sample.correction.reason + ". " : "";
    const source = {
      url: sample.url, observedOn: sample.observedOn,
      claim: correction + "Cumulative aggregate " + preview + " for " + productId + " experiment " + id + " through " +
        sample.through + " counts each eligible unit once under registration " + registration.preview + ". Control " +
        JSON.stringify(sample.control) +
        " and variant " + JSON.stringify(sample.variant) + ". " + (sample.assignmentAudit ?
          "Independent assignment, allocation balance and full inclusion verified in audit " + sample.assignmentAudit + "." :
          "Randomized attribution unverified."),
    };
    const row = { id, sample, preview, source, at };
    const duplicate = exports.find(preview);
    if (!duplicate) validateRevision(current(exports.list().filter(item => item.id === id)), row);
    if (data.op === "source") return { ...scope, op: data.op, preview, source, duplicate: !!duplicate };
    requireThat(data.preview === preview, "Review the exact aggregate export");
    if (duplicate) return { ...scope, op: data.op, observation: duplicate, duplicate: true };
    requireThat(evidence(tables, productId).assess({ id: "pilot", ...source }).origin === "attested",
      "Attest the exact aggregate claim before recording it");
    const observation = exports.put(preview, row, at, "reviewed cumulative experiment export");
    return { ...scope, op: data.op, observation, duplicate: false };
  });
}
