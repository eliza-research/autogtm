// spec/engine/index.md, "Story: Measure acquisition and guard paid distribution"
import { readFileSync } from "node:fs";
import { Schema as S } from "effect";
import { adClickBps, adCoverageGap, adReportStop, adReportTotals, adReportWindow } from "../gen/engine.ts";
import { active } from "./authority.ts";
import { distributionSource } from "./distribution-check.ts";
import type { Workspace } from "./engine.ts";
import { fingerprint, parse, requireThat } from "./ledger.ts";
import { amount, id, type Action } from "./records.ts";
import { observePerformance } from "./report.ts";
import { summarizeCost } from "./spending.ts";

const opt = S.optionalKey;
const hash = S.String.check(S.isPattern(/^[a-f0-9]{64}$/u));
const channel = S.Literals(["meta-ads", "x-ads", "linkedin-ads", "google-ads", "tiktok-ads"]);
const format = S.Literals(["instagram-feed", "instagram-reels", "facebook-feed", "promoted-post",
  "single-image", "responsive-search", "non-spark-vertical"]);
const clickKind = S.Literals(["link-clicks", "clicks", "destination-clicks", "landing-page-clicks"]);
const guide = parse(S.Struct({
  scope: S.String, freeze: S.String, correction: S.String, workflow: S.Array(S.String),
  channels: S.Record(channel, S.Struct({ dashboard: S.String, clickKind, fields: S.String, sources: S.Array(S.String) })),
}), JSON.parse(readFileSync(new URL("../../../resources/ad-results.json", import.meta.url), "utf8")));
const fields = {
  actionId: id.check(S.isPattern(/^distribution-[a-f0-9]{64}$/u)), fingerprint: hash, receipt: hash, channel, format,
  level: S.Literal("ad"), currency: S.Literal("USD"), runRef: hash, adRef: hash, proof: hash,
  from: amount, through: amount, observed: amount, clickKind,
};
const clicks = amount.check(S.isLessThanOrEqualTo(900_000_000_000));
const statement = S.Struct({ ...fields, mediaCents: amount, otherCents: amount, impressions: amount, clicks });
const supplied = S.Struct({ ...fields, mediaCents: opt(S.NullOr(amount)), otherCents: opt(S.NullOr(amount)),
  impressions: opt(S.NullOr(amount)), clicks: opt(S.NullOr(clicks)) });
const complete = S.is(statement);
const decode = S.decodeUnknownOption(S.Struct({
  rows: opt(S.Array(supplied).check(S.isBetweenLength(1, 50))), preview: opt(hash),
  reviewer: opt(id.check(S.isPattern(/^[a-z][a-z0-9-]{1,63}$/u))),
}), { onExcessProperty: "error" });
const reviewed = S.Struct({ batch: hash, reviewerHash: hash, proofs: S.Array(hash), at: amount });
type Reading = typeof statement.Type;
type Row = typeof supplied.Type;

function mapping(action: Action) {
  const { packet, receipt, verifiedAt } = action;
  if (packet.kind !== "ad" || action.erased || action.state.phase !== "Confirmed" || !receipt || !verifiedAt) return;
  let source: ReturnType<typeof distributionSource>;
  try { source = distributionSource(packet); }
  catch { return; }
  const plan = source?.plan;
  if (!source || !plan || !("begins" in plan) || plan.channel !== packet.channel || plan.accountId !== packet.accountId ||
      plan.amountCents !== packet.amountCents || fingerprint(packet) !== action.fingerprint) return;
  const settings = S.decodeUnknownOption(S.Struct({ format }))(source.settings);
  if (settings._tag === "None") return;
  return {
    actionId: packet.id, fingerprint: action.fingerprint, receipt: fingerprint(receipt), channel: plan.channel,
    format: settings.value.format, level: "ad" as const, currency: plan.currency,
    clickKind: guide.channels[plan.channel].clickKind, from: plan.begins, ends: plan.ends,
    confirmed: verifiedAt, ceilingCents: plan.amountCents, goal: plan.goal,
  };
}

function metrics(row: Reading) {
  return { spentCents: row.mediaCents + row.otherCents, impressions: row.impressions, clicks: row.clicks };
}

function rate(row: Reading) {
  return row.impressions ? adClickBps(row.clicks, row.impressions) : null;
}

function keys(row: Row) {
  return {
    placement: fingerprint(["ad", row.channel, row.adRef]),
    receipt: fingerprint(["receipt", row.channel, row.receipt]),
    proof: fingerprint(["evidence", row.proof]),
  };
}

function duplicates(rows: readonly Row[]) {
  const seen = new Set<string>(), repeats = new Set<string>();
  for (const row of rows) {
    for (const key of [row.actionId, ...Object.values(keys(row))]) {
      if (seen.has(key)) repeats.add(key);
      seen.add(key);
    }
  }
  return repeats;
}

function validate(row: Row, target: NonNullable<ReturnType<typeof mapping>>, prior: Reading | undefined, at: number) {
  const holds: string[] = [];
  if (row.channel !== target.channel || row.format !== target.format || row.clickKind !== target.clickKind ||
      row.receipt !== target.receipt || row.fingerprint !== target.fingerprint) holds.push("Check placement, receipt, fingerprint and click definition");
  if (new Set([row.adRef, row.runRef, row.proof, row.receipt, row.fingerprint]).size !== 5) holds.push("Use distinct evidence and identifiers");
  if (prior && (row.adRef !== prior.adRef || row.runRef !== prior.runRef)) holds.push("External mapping changed");
  if (!adReportWindow(target.from, target.ends, target.confirmed, row.from, row.through, row.observed,
    at, prior?.through ?? 0, prior?.observed ?? 0)) holds.push("Check launch, coverage, observation and confirmation times");
  if (!complete(row)) holds.push("Missing verified costs, impressions or clicks");
  else {
    if (!S.is(amount)(metrics(row).spentCents)) holds.push("Total cost exceeds supported ledger precision");
    if (!adReportTotals(row.mediaCents, row.otherCents, row.impressions, row.clicks,
      prior?.mediaCents ?? 0, prior?.otherCents ?? 0, prior?.impressions ?? 0, prior?.clicks ?? 0)) {
      holds.push("Reconcile a cumulative decrease or clicks without impressions");
    }
    if (prior && prior.through === row.through && prior.mediaCents === row.mediaCents && prior.otherCents === row.otherCents &&
      prior.clicks === row.clicks && prior.impressions === row.impressions) holds.push("Duplicate coverage and totals");
  }
  return holds;
}

function placementState(w: Workspace, productId: string, at: number, all: Action[]) {
  const tables = w.tables(productId);
  const { limits } = tables.products.get(productId);
  const records = w.store.collection(productId, "ad-report", statement);
  const available = active(tables, productId);
  const actions = all.filter(row => row.packet.productId === productId);
  const history = tables.performance.list();
  const latest = new Map<string, (typeof history)[number]>();
  for (const entry of history) {
    const previous = latest.get(entry.actionId);
    if (!previous || entry.observed > previous.observed) latest.set(entry.actionId, entry);
  }
  const proofs = new Set(history.map(row => row.evidence));
  const costs = (list: Action[]) => {
    const { daily, monthly, held } = summarizeCost(list, at);
    return { daily, monthly, held, dailyCap: limits.daily, monthlyCap: limits.monthly,
      overBudget: daily > limits.daily || monthly > limits.monthly };
  };
  const baseline = costs(actions);
  const placements = actions.flatMap(action => {
    const target = mapping(action);
    if (!target) return [];
    const previous = latest.get(target.actionId);
    const record = previous && records.find(previous.evidence);
    const prior = record && action.metrics && record.actionId === target.actionId && record.observed === previous?.observed &&
      fingerprint(metrics(record)) === fingerprint(action.metrics) ? record : undefined;
    const manual = !prior && !!(previous || action.metrics);
    const measuredCents = action.metrics?.spentCents ?? null;
    const ended = at >= target.ends;
    const gap = adCoverageGap(prior?.through ?? 0, target.ends, at, manual);
    const missing = gap !== "covered";
    const recommendation = adReportStop(measuredCents ?? 0, target.ceilingCents,
      baseline.overBudget || (measuredCents ?? 0) > limits.perTask, ended, missing || !available);
    return [{ target, prior, manual, gap, missing, recommendation, measuredCents }];
  });
  return { available, actions, baseline, costs, placements, proofs, records };
}

// spec/engine/index.md, "Story: Coordinate parallel agents"
export function paidChecks(w: Workspace, productId: string, at: number, actions: Action[]) {
  if (!actions.some(row => row.packet.kind === "ad" && row.state.phase === "Confirmed" && !row.erased)) return [];
  return placementState(w, productId, at, actions).placements.map(({ target, gap, recommendation }) => ({
    id: target.actionId, channel: target.channel, ends: target.ends, gap, recommendation,
  }));
}

// spec/engine/index.md, "Story: Measure acquisition and guard paid distribution"
export function adResults(w: Workspace, productId: string, value: unknown = {}) {
  const parsed = decode(value);
  requireThat(parsed._tag === "Some", "Use 1–50 individual USD ad rows with digest references, UTC milliseconds and exact whole cents");
  const { rows, preview: expected, reviewer } = parsed.value;
  requireThat(!!expected === !!reviewer && (!expected || rows), "Supply the same rows with the exact preview and reviewer together");
  return w.store.transaction(() => {
    const tables = w.tables(productId);
    const product = tables.products.get(productId);
    const { limits } = product;
    const at = w.now();
    const scope = { productId, simulated: w.simulated, currency: "USD" as const };
    const reviews = w.store.collection(productId, "ad-review", reviewed);
    const claims = w.store.collection("workspace", "ad-claim", hash);
    const batch = fingerprint([scope, rows]);
    const old = expected && reviews.find(expected);
    if (old) {
      requireThat(old.batch === batch && old.reviewerHash === fingerprint(reviewer), "Review belongs to another selection or reviewer");
      return { ...scope, op: "import" as const, preview: expected, replay: true, added: 0, measuredDeltaCents: 0, proofs: old.proofs };
    }
    const { available, actions, baseline, costs, placements, proofs, records } =
      placementState(w, productId, at, tables.actions.list());
    if (!rows) {
      const outcomes = new Map<string, number>();
      for (const result of tables.results.list()) {
        const key = result.actionId + "/" + result.event;
        outcomes.set(key, (outcomes.get(key) ?? 0) + 1);
      }
      return {
        ...scope, op: "report" as const, asOf: at, budgetCents: baseline, active: available,
        placements: placements.map(({ target, prior, manual, gap, missing, recommendation, measuredCents }) => ({
          ...target, manual, gap, missing, recommendation, measuredCents, source: guide.channels[target.channel],
          lifetimeGoalEvents: outcomes.get(target.actionId + "/" + target.goal) ?? 0,
          last: prior ? { ...prior, clicksPerImpressionBps: rate(prior) } : null,
        })),
        unsupported: actions.filter(row => !row.erased && row.packet.kind === "ad" && row.state.phase === "Confirmed").length - placements.length,
        ...(!available ? { freeze: guide.freeze } : {}),
        ...(placements.some(item => item.manual) ? { historyReview: guide.correction } : {}),
        note: guide.scope,
      };
    }
    const existing = new Map(placements.map(item => [item.target.actionId, item]));
    const repeated = duplicates(rows);
    const candidates = rows.map(row => {
      const placement = existing.get(row.actionId);
      const { proof, receipt, placement: key } = keys(row);
      const owner = fingerprint([scope, row.actionId, row.fingerprint, row.receipt, row.runRef, row.adRef]);
      const holds = placement ? validate(row, placement.target, placement.prior, at) : ["No matching confirmed distribution ad"];
      if (placement?.manual) holds.push("Manual performance history needs reconciliation");
      if ([proof, receipt, key, row.actionId].some(ref => repeated.has(ref))) holds.push("Duplicate placement, receipt or proof in this batch");
      if (claims.find(proof) || proofs.has(row.proof)) holds.push("Proof already recorded");
      if ([key, receipt].some(ref => (claims.find(ref) ?? owner) !== owner)) holds.push("Placement or receipt already bound elsewhere");
      const sample = complete(row) && !holds.length ? row : undefined;
      const delta = sample ? metrics(sample).spentCents - (placement?.measuredCents ?? 0) : null;
      return { row, sample, placement, holds, delta, owner };
    });
    const held = candidates.filter(item => item.holds.length).length;
    const pending = new Map(candidates.flatMap(({ sample }) => sample ? [[sample.actionId, metrics(sample)] as const] : []));
    const projected = held ? null : costs(actions.map(row => {
      const next = pending.get(row.packet.id);
      return next ? { ...row, metrics: next } : row;
    }));
    const measuredDeltaCents = held ? null : candidates.reduce((sum, candidate) => sum + (candidate.delta ?? 0), 0);
    const selected = candidates.map(({ row, placement, holds, sample, delta }, i) => {
      const target = placement?.target;
      const lowerBound = (row.mediaCents ?? 0) + (row.otherCents ?? 0);
      const gap = target ? adCoverageGap(row.through, target.ends, at, !!placement?.manual) : null;
      const recommendation = target ? adReportStop(Math.max(placement?.measuredCents ?? 0, lowerBound), target.ceilingCents,
        (projected ?? baseline).overBudget || lowerBound > limits.perTask, at >= target.ends, !!held || !available || gap !== "covered") : "hold-for-review";
      return {
        position: i + 1, ...row, holds, gap, recommendation, ceilingCents: target?.ceilingCents ?? null,
        source: guide.channels[row.channel].dashboard, previousMeasuredCents: placement?.measuredCents ?? null,
        measuredDeltaCents: delta, spentCents: sample ? metrics(sample).spentCents : null,
        clicksPerImpressionBps: sample ? rate(sample) : null,
      };
    });
    const preview = fingerprint({ batch, product, available, baseline, projected, selected, utcDay: new Date(at).toISOString().slice(0, 10),
      previous: candidates.map(item => item.placement?.prior?.proof ?? null) });
    const canCommit = !held && available;
    if (!reviewer) return {
      ...scope, op: "preview" as const, preview, canCommit, held, selected, measuredDeltaCents, budgetCents: { baseline, projected },
      ...(!available ? { freeze: guide.freeze } : {}),
      ...(held ? { historyReview: guide.correction } : {}),
      note: "The first report adds its entire measured cost. Subsequent reports add only the increase. Budget exposure retains the authorized floor. Review stop notices in the provider. No account changes occur here.",
    };
    requireThat(canCommit && expected === preview, "Resolve holds and review a fresh exact preview on an active product");
    for (const { sample: reading, owner } of candidates) {
      requireThat(reading, "Incomplete placement measurement");
      const { actionId, observed, proof } = reading;
      observePerformance(tables, { actionId, observed, evidence: proof, ...metrics(reading) }, at);
      records.put(proof, reading, at, "reviewed dashboard statement");
      for (const key of Object.values(keys(reading))) {
        if (!claims.find(key)) claims.put(key, owner, at, "paid ad reference bound");
      }
    }
    const references = rows.map(row => row.proof);
    reviews.put(preview, { batch, reviewerHash: fingerprint(reviewer), proofs: references, at }, at, "paid dashboard import");
    return { ...scope, op: "import" as const, preview, added: rows.length, replay: false, measuredDeltaCents,
      proofs: references, selected, budgetCents: projected };
  });
}
