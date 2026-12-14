// spec/engine/index.md, "Story: Produce and track marketing videos"
// spec/engine/index.md, "Story: Measure acquisition and guard paid distribution"
import { Schema as S } from "effect";
import { creativeComparable } from "../gen/engine.ts";
import { acquisitionOwners } from "./acquisition.ts";
import { distributionSource } from "./distribution-check.ts";
import { fingerprint, parse, requireThat } from "./ledger.ts";
import { amount, id, type Action, type Tables } from "./records.ts";
import { reserved } from "./spending.ts";

const filters = S.Struct({ campaign: S.optionalKey(id), asset: S.optionalKey(id), channel: S.optionalKey(id) });
const decodeFilters = S.decodeUnknownOption(filters, { onExcessProperty: "error" });
type Outcome = ReturnType<Tables["results"]["get"]>;
type Delivery = Pick<ReturnType<Tables["performance"]["get"]>, "observed" | "impressions" | "clicks" | "spentCents">;
type Count = number | null | undefined;
type Metric = "completionBps" | "clickThroughBps";

function group<T>(rows: T[], key: (row: T) => string) {
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    const name = key(row);
    const entries = groups.get(name);
    if (entries) entries.push(row);
    else groups.set(name, [row]);
  }
  return groups;
}

function sum(values: number[]) {
  const total = values.reduce((a, b) => a + b, 0);
  requireThat(Number.isSafeInteger(total), "Video report total exceeds safe precision");
  return total;
}

function complete(values: Count[]) {
  const known = values.filter(value => value !== undefined && value !== null);
  return known.length && known.length === values.length ? sum(known) : null;
}

function bps(count: Count, base: Count) {
  if (count === null || count === undefined || !base) return null;
  const rate = Number(BigInt(count) * 10000n / BigInt(base));
  requireThat(Number.isSafeInteger(rate), "Video report rate exceeds safe precision");
  return rate;
}

function playback(views: number | null, completions: number | null, watchSeconds: number | null) {
  return {
    views, completions, watchSeconds, completionBps: bps(completions, views),
    averageWatchSeconds: views && watchSeconds !== null ? watchSeconds / views : null,
  };
}

function changes(current: Record<string, number | null>, previous?: Record<string, number | null>) {
  const delta: Record<string, number | null> = {};
  const corrections: string[] = [];
  for (const [key, value] of Object.entries(current)) {
    const before = previous?.[key];
    const change = value === null || before === undefined || before === null ? null : value - before;
    delta[key] = change;
    if (change !== null && change < 0) corrections.push(key);
  }
  return { delta: previous ? delta : null, corrections };
}

function series<T extends { observed: number }, M extends Record<string, number | null>>(
  rows: T[], start: number, end: number, read: (row: T) => M,
) {
  const ordered = rows.filter(row => row.observed >= start && row.observed <= end).sort((a, b) => a.observed - b.observed);
  const counts = ordered.map(read);
  return counts.map((current, i) => ({
    observed: ordered[i].observed, ...current, ...changes(current, counts[i - 1]),
  }));
}

function attribution(events: Outcome[]) {
  const counts = new Map<Outcome["event"], number>();
  for (const { event } of events) counts.set(event, (counts.get(event) ?? 0) + 1);
  const cents = (kind: "sale" | "refund") => sum(events.filter(row => row.event === kind).map(row => row.valueCents ?? 0));
  const salesCents = cents("sale"), refundCents = cents("refund");
  return { outcomes: Object.fromEntries(counts), salesCents, refundCents, revenueCents: salesCents - refundCents };
}

function observations(tables: Tables, at: number) {
  const samples = group(tables.samples.list(), row => row.actionId);
  const delivery = group(tables.performance.list(), row => row.actionId);
  const outcomes = group(tables.results.list(), row => row.actionId);
  return (row: Action, verifiedAt: number) => {
    const { id: actionId, amountCents = 0 } = row.packet;
    const history = series(samples.get(actionId) ?? [], verifiedAt, at, sample => ({
      views: sample.views, completions: sample.completions ?? null, watchSeconds: sample.watchSeconds ?? null,
      likes: sample.likes ?? null, comments: sample.comments ?? null, shares: sample.shares ?? null,
    })).map(point => ({ ...point, ...playback(point.views, point.completions, point.watchSeconds) }));
    const metrics: Delivery[] = delivery.get(actionId) ?? (row.metrics ? [{ observed: verifiedAt, ...row.metrics }] : []);
    const performanceHistory = series(metrics, verifiedAt, at, ({ impressions, clicks, spentCents }) =>
      ({ impressions, clicks, spentCents })).map(point => ({ ...point, clickThroughBps: bps(point.clicks, point.impressions) }));
    const latestPerformance = performanceHistory.at(-1) ?? null;
    const events = (outcomes.get(actionId) ?? []).filter(event => event.at >= verifiedAt && event.at <= at);
    const attributed = attribution(events);
    const acquired = new Set(acquisitionOwners(new Map([[actionId, row]]), events).values());
    return {
      history, latest: history.at(-1) ?? null, performanceHistory, latestPerformance,
      authorizedCents: amountCents, measuredSpendCents: latestPerformance?.spentCents ?? null,
      spendCents: latestPerformance?.spentCents ?? amountCents, spendBasis: latestPerformance ? "observed" : amountCents ? "authorized" : "unpaid",
      ...attributed, acquisitions: acquired.size,
    };
  };
}

function context(packet: Action["packet"]) {
  const plan = distributionSource(packet)?.plan;
  if (packet.kind === "ad" && (!plan || !("asset" in plan))) return;
  const placement = plan && "asset" in plan ? [
    plan.goal, plan.market, plan.begins, plan.ends, "placement" in plan ? plan.placement : null,
    "keyword" in plan ? plan.keyword : null, "sound" in plan ? plan.sound : null,
  ] : null;
  return fingerprint([packet.campaign, packet.channel, packet.kind, packet.accountHash, packet.target,
    packet.briefHash, packet.privacy, packet.madeForKids, packet.provider, packet.amountCents, placement]);
}

function publications(tables: Tables, at: number, filter: typeof filters.Type) {
  const read = observations(tables, at);
  const reelSamples = group(tables.pageReels.samples.list(), sample => sample.fingerprint);
  const holds = new Map<string, number>();
  const confirmed = tables.actions.list().flatMap(row => {
    const { packet, verifiedAt, reservedAt } = row;
    const { asset, assetHash, campaign, channel, kind, productId } = packet;
    const held = reservedAt !== undefined && reservedAt <= at && (reserved(row) || (verifiedAt !== undefined && verifiedAt > at));
    if (row.erased || (kind !== "post" && kind !== "ad") || !asset || !assetHash ||
      (filter.asset && filter.asset !== asset) || (filter.campaign && filter.campaign !== campaign) ||
      (filter.channel && filter.channel !== channel) || (!held && row.state.phase !== "Confirmed")) return [];
    const media = tables.media.find(asset);
    const review = tables.creative.find(asset);
    const owner = tables.assetOwners.find(assetHash);
    if (!row.reviewedBy || row.fingerprint !== fingerprint(packet) || media?.id !== asset ||
      !media.format.startsWith("video/") || media.digest !== assetHash || review?.digest !== assetHash ||
      review.id !== asset || review.productId !== productId || owner?.productId !== productId || owner.assetId !== asset) return [];
    const key = JSON.stringify([assetHash, channel]);
    if (held) {
      if (packet.amountCents) holds.set(key, sum([holds.get(key) ?? 0, packet.amountCents]));
      return [];
    }
    if (!row.receipt || verifiedAt === undefined || verifiedAt > at) return [];
    const reelPlays = (reelSamples.get(row.fingerprint) ?? [])
      .filter(sample => sample.receipt === row.receipt && sample.observed >= verifiedAt && sample.observed <= at)
      .sort((a,b) => a.observed - b.observed).map(({observed,plays}) => ({observed,plays}));
    const publication = { actionId: packet.id, asset, campaign, channel, kind, verifiedAt, ...read(row, verifiedAt),
      ...(reelPlays.length ? {facebook:{metric:"blue_reels_play_count",period:"lifetime",excludesReplays:true,history:reelPlays}} : {}) };
    return [{ key, digest: assetHash, context: context(packet), publication }];
  });
  confirmed.sort((a, b) => a.publication.verifiedAt - b.publication.verifiedAt ||
    a.publication.actionId.localeCompare(b.publication.actionId));
  return { confirmed, holds };
}

type Copy = ReturnType<typeof publications>["confirmed"][number];

function summarize(copies: Copy[], reservedCents: number) {
  const rows = copies.map(copy => copy.publication);
  const latest = rows.map(row => row.latest);
  const views = complete(latest.map(row => row?.views));
  const completions = complete(latest.map(row => row?.completions));
  const watchSeconds = complete(latest.map(row => row?.watchSeconds));
  const impressions = complete(rows.map(row => row.latestPerformance?.impressions));
  const clicks = complete(rows.map(row => row.latestPerformance?.clicks));
  const outcomes = new Map<string, number>();
  for (const row of rows) {
    for (const [event, count] of Object.entries(row.outcomes)) outcomes.set(event, (outcomes.get(event) ?? 0) + count);
  }
  return {
    digest: copies[0].digest, channel: rows[0].channel, assets: [...new Set(rows.map(row => row.asset))],
    publicationCount: rows.length, sampledPublications: latest.filter(row => row !== null).length,
    ...playback(views, completions, watchSeconds), likes: complete(latest.map(row => row?.likes)),
    comments: complete(latest.map(row => row?.comments)), shares: complete(latest.map(row => row?.shares)),
    impressions, clicks, clickThroughBps: bps(clicks, impressions),
    authorizedCents: sum(rows.map(row => row.authorizedCents)), measuredSpendCents: complete(rows.map(row => row.measuredSpendCents)),
    spendCents: sum(rows.map(row => row.spendCents)), reservedCents,
    outcomes: Object.fromEntries(outcomes), acquisitions: sum(rows.map(row => row.acquisitions)),
    salesCents: sum(rows.map(row => row.salesCents)), refundCents: sum(rows.map(row => row.refundCents)),
    revenueCents: sum(rows.map(row => row.revenueCents)), publications: rows,
  };
}

type Cohort = { digest: string; actionIds: string[]; numerator: number; denominator: number; valueBps: number | null };

function compareRates(left: Cohort, right: Cohort) {
  return BigInt(left.numerator) * BigInt(right.denominator) - BigInt(right.numerator) * BigInt(left.denominator);
}

function compare(copies: Copy[], metric: Metric) {
  const groups = group(copies, copy => copy.digest);
  const windows = new Map<string, { observedOn: string; ageHours: number }>();
  const cohorts: Cohort[] = [];
  const completion = metric === "completionBps";
  let paired = 0, smallestBase = Number.MAX_SAFE_INTEGER;
  for (const [digest, members] of groups) {
    let numerator = 0, denominator = 0;
    const actionIds: string[] = [];
    for (const { publication } of members) {
      const { latest, latestPerformance, verifiedAt } = publication;
      const observed = completion ? latest?.observed : latestPerformance?.observed;
      const count = completion ? latest?.completions : latestPerformance?.clicks;
      const base = completion ? latest?.views : latestPerformance?.impressions;
      if (observed === undefined || count === undefined || count === null || base === undefined || base === null) continue;
      const ageHours = Math.floor((observed - verifiedAt) / 3_600_000);
      const observedOn = new Date(observed).toISOString().slice(0, 10);
      windows.set(observedOn + "/" + ageHours, { observedOn, ageHours });
      paired++;
      smallestBase = Math.min(smallestBase, base);
      numerator = sum([numerator, count]);
      denominator = sum([denominator, base]);
      actionIds.push(publication.actionId);
    }
    cohorts.push({ digest, actionIds, numerator, denominator, valueBps: bps(numerator, denominator) });
  }
  if (!creativeComparable(groups.size, copies.length, paired, smallestBase, windows.size === 1)) return [];
  const highest = cohorts.reduce((best, row) => compareRates(row, best) > 0n ? row : best);
  const strongest = cohorts.filter(row => compareRates(row, highest) === 0n).map(row => row.digest);
  const { campaign, channel } = copies[0].publication;
  const [window] = windows.values();
  return [{ campaign, channel, metric, ...window, cohorts, strongest }];
}

export function creativeReport(tables: Tables, at: number, input: unknown) {
  const filter = decodeFilters(input);
  requireThat(filter._tag === "Some", "Expected optional campaign, asset and channel IDs");
  const { confirmed, holds } = publications(tables, parse(amount, at), filter.value);
  const creatives = [...group(confirmed, copy => copy.key)].map(([key, copies]) => summarize(copies, holds.get(key) ?? 0));
  const contexts = group(confirmed, copy => copy.context ?? "");
  const comparisons = [...contexts].flatMap(([key, copies]) => key ? [
    ...compare(copies, "completionBps"), ...compare(copies, "clickThroughBps"),
  ] : []);
  return {
    asOf: at, simulated: tables.mode.get("clock").simulated,
    spendCents: sum(creatives.map(row => row.spendCents)), authorizedCents: sum(creatives.map(row => row.authorizedCents)),
    measuredSpendCents: complete(creatives.filter(row => row.authorizedCents > 0).map(row => row.measuredSpendCents)),
    reservedCents: sum([...holds.values()]), creatives, comparisons,
  };
}
