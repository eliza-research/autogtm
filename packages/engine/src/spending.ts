// spec/engine/index.md, "Story: Measure acquisition and guard paid distribution"
import { Schema as S } from "effect";
import { acquisitionOwners } from "./acquisition.ts";
import { adAllowed, capCharge, responseBase } from "../gen/engine.ts";
import { queuePressurePaused } from "../gen/engine__marketingPolicy.ts";
import { active } from "./authority.ts";
import { day } from "./contacts.ts";
import { parse, requireThat } from "./ledger.ts";
import { campaignPolicy } from "./policy.ts";
import { amount, id, type Action, type Tables } from "./records.ts";

export const reserved = (row: Action) => row.state.phase === "Reserved" || row.state.phase === "Uncertain";

function add(total: number, value: number) {
  const sum = total + value;
  requireThat(Number.isSafeInteger(sum) && value >= 0, "Invalid or overflowing campaign ledger");
  return sum;
}

export function summarizeCost(rows: Action[], at: number) {
  const today = new Date(at).toISOString().slice(0, 10);
  let daily = 0, monthly = 0, total = 0, held = 0;
  for (const row of rows) {
    const cents = row.packet.amountCents ?? 0;
    if (reserved(row)) {
      held = add(held, cents);
    } else if (row.state.phase === "Confirmed") {
      const date = new Date(row.reservedAt ?? row.created).toISOString().slice(0, 10);
      const actual = row.metrics?.spentCents ?? cents;
      const charge = capCharge(cents, actual);
      total = add(total, actual);
      if (date === today) daily = add(daily, charge);
      if (date.slice(0, 7) === today.slice(0, 7)) monthly = add(monthly, charge);
    }
  }
  return { daily: add(daily, held), monthly: add(monthly, held), total, held };
}

const signals = S.Struct({ ftcFailCount: S.optionalKey(amount), cpaCents: S.optionalKey(amount) });
const hasSignal = S.makeFilter<typeof signals.Type>(value =>
  value.ftcFailCount !== undefined || value.cpaCents !== undefined || "Missing FTC or CPA signal");
const decodeSignal = S.decodeUnknownOption(S.fromJsonString(signals.check(hasSignal)), { onExcessProperty: "error" });
const prefix = (campaign: string) => `F59:${campaign}:`;
export const campaignOutcome = S.Struct({ campaign: id, ...signals.fields }).check(hasSignal);

export function campaignOutcomeClaim(input: typeof campaignOutcome.Type) {
  const { campaign, ...values } = parse(campaignOutcome, input);
  return prefix(campaign) + JSON.stringify(values);
}

function externalOutcomes(tables: Tables, campaign: string) {
  const tag = prefix(campaign);
  let ftcFailCount = 0, attestedCpaCents: number | null = null, invalidSignals = 0;
  for (const { claim } of tables.attestations.list()) {
    if (!claim.startsWith(tag)) continue;
    const decoded = decodeSignal(claim.slice(tag.length));
    if (decoded._tag === "None") {
      invalidSignals++;
      continue;
    }
    const { ftcFailCount: failures, cpaCents } = decoded.value;
    ftcFailCount = add(ftcFailCount, failures ?? 0);
    if (cpaCents !== undefined) attestedCpaCents = Math.max(attestedCpaCents ?? 0, cpaCents);
  }
  return { ftcFailCount, attestedCpaCents, invalidSignals };
}

export function acquisitions(tables: Tables, confirmed: Map<string, Action>) {
  return new Set(acquisitionOwners(confirmed, tables.results.list()).values()).size;
}

// spec/engine/marketingPolicy.md, "Story: Enforce anti-fraud payout caps, BD deal bounds, and bandit eligibility"
export function campaignHealth(tables: Tables, campaign: string, all = tables.actions.list()) {
  const confirmed = new Map<string, Action>();
  const recipients = new Set<string>(), stopped = new Set<string>();
  const bounced = new Set<string>(), optOuts = new Set(tables.optouts.list().map(row => row.actionId));
  for (const reply of tables.replies.list()) {
    if (reply.matched === false) continue;
    if (reply.type === "bounce") bounced.add(reply.actionId);
    if (reply.type === "stop" || reply.type === "report") optOuts.add(reply.actionId);
  }
  let spentCents = 0;
  const impressions = new Map<string, number>();
  for (const row of all) {
    const { packet, metrics } = row;
    if (packet.campaign !== campaign || row.state.phase !== "Confirmed") continue;
    if (packet.contactId) {
      if (optOuts.has(packet.id)) stopped.add(packet.contactId);
      else if (bounced.has(packet.id)) continue;
      if (responseBase(true,true,false,packet.kind === "reply")) recipients.add(packet.contactId);
    }
    confirmed.set(packet.id, row);
    if (packet.amountCents) {
      spentCents = add(spentCents, metrics?.spentCents ?? packet.amountCents);
      impressions.set(packet.id, metrics?.impressions ?? tables.video.find(packet.id)?.views ?? 0);
    }
  }
  if (impressions.size) {
    for (const { actionId, views } of tables.samples.list()) {
      const prior = impressions.get(actionId);
      if (prior !== undefined && views !== null && views > prior) impressions.set(actionId, views);
    }
  }
  const adImpressions = Array.from(impressions.values()).reduce(add, 0);
  for (const key of stopped) if (!recipients.has(key)) stopped.delete(key);
  const observed = {
    contactedCount: recipients.size, stoppedCount: stopped.size, spentCents, adImpressions,
    exposures: add(recipients.size, adImpressions), acquisitions: acquisitions(tables, confirmed),
    ...externalOutcomes(tables, campaign),
  };
  return { campaign, ...observed, ...campaignPolicy(observed) };
}

// spec/engine/index.md, "Story: Review one exact action before release"
export function checkSpend(tables: Tables, row: Action, all: Action[], at: number): void {
  const { packet } = row;
  const { limits } = tables.products.get(packet.productId);
  const paused = !active(tables, packet.productId);
  const product = all.filter(item => item.packet.productId === packet.productId);
  const costs = summarizeCost(product, at);
  const backlog = product.filter(item => item.state.phase === "Draft");
  const pressure = queuePressurePaused(false, backlog.filter(item => item.created < at - day).length,
    backlog.length, 100, product.filter(reserved).length, 20);
  const cents = packet.amountCents ?? 0;
  if (!adAllowed(cents, limits.perTask, costs.daily, limits.daily, costs.monthly, limits.monthly,
    limits.armed, paused, pressure, !!packet.rights, !!packet.review)) {
    requireThat(!paused, "Workspace lockdown or product pause blocks spend");
    requireThat(limits.armed, "Billing disarmed");
    requireThat(packet.rights && packet.review, "Paid creative needs rights and safety review");
    requireThat(!pressure, "Review or outbound queue pressure blocks spend");
    requireThat(cents > 0 && cents <= limits.perTask, "Spend must be positive and within the per-task cap");
    requireThat(costs.daily + cents <= limits.daily, "UTC daily spend cap exceeded including reservations");
    throw new Error("UTC monthly spend cap exceeded including reservations");
  }
  const health = campaignHealth(tables, packet.campaign, product);
  requireThat(health.allowed, `Campaign ${packet.campaign} refused spend. ${health.reasons.join(". ")}`);
}
