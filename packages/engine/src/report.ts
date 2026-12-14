// spec/engine/index.md, "Story: Measure acquisition and guard paid distribution"
import { attributable, audienceMatch, capCharge, mayReconcile, responseBase, responseBps, videoHighlight, videoSample } from "../gen/engine.ts";
import { measuredAsset } from "./assets.ts";
import { queue } from "./agents.ts";
import { analyticsReport } from "./analytics.ts";
import { isSuppressed } from "./contacts.ts";
import { reserved, summarizeCost } from "./dispatch.ts";
import { fingerprint, parse, requireThat } from "./ledger.ts";
import { acquisitions } from "./spending.ts";
import { listOpportunities } from "./opportunities.ts";
import { performance, resultInput, videoMetrics, type Action, type Tables } from "./records.ts";

export function attribute(tables: Tables, input: unknown, at: number, subject?: string) {
  const event = parse(resultInput, input);
  const old = tables.results.find(event.id);
  if (old) {
    requireThat(fingerprint(old) === fingerprint({ ...event, at: old.at }), "Conflicting event ID");
    return old;
  }
  const action = tables.actions.get(event.actionId);
  requireThat(attributable(action.packet.kind,action.state.phase === "Confirmed"), "Only confirmed actions can convert after outreach or publication");
  requireThat(!action.erased, "Cannot attach new evidence to an erased action");
  const monetary = ["sale", "refund", "commitment", "funded"].includes(event.event);
  requireThat(monetary === !!event.valueCents, "Provide positive cents only for monetary events");
  if (event.event === "refund") {
    requireThat(event.originalId, "Reference a sale for a refund");
    const sale = tables.results.get(event.originalId);
    const refunded = tables.results.list().filter(item => item.event === "refund" && item.originalId === sale.id)
      .reduce((sum, item) => sum + (item.valueCents ?? 0), 0);
    requireThat(sale.event === "sale" && sale.actionId === event.actionId &&
      refunded + (event.valueCents ?? 0) <= (sale.valueCents ?? 0), "Refund exceeds attributed sale");
  }
  if (/^[a-f0-9]{64}$/u.test(event.evidence)) {
    requireThat(!tables.outcomeKeys.find(event.evidence), "This proof has already been attributed");
    tables.outcomeKeys.put(event.evidence, { claim: fingerprint([action.packet.productId,event]) }, at, "manual proof bound");
  }
  return tables.results.put(event.id, { ...event, at, ...(subject ? { subject } : {}) }, at, event.event);
}

// spec/engine/index.md, "Story: Produce and track marketing videos"
export function measure(tables: Tables, input: unknown, at: number) {
  const sample = parse(videoMetrics, input);
  const action = tables.actions.get(sample.actionId);
  const prior = tables.video.find(sample.actionId);
  if (prior && fingerprint(prior) === fingerprint(sample)) return prior;
  const counted = sample.views !== null || sample.likes !== undefined || sample.comments !== undefined || sample.shares !== undefined;
  requireThat(counted && (sample.views !== null || (sample.completions === undefined && sample.watchSeconds === undefined)) &&
    ["post", "ad", "submit"].includes(action.packet.kind) &&
    sample.observed <= at && sample.observed >= (action.verifiedAt ?? at) &&
    videoSample(action.state.phase === "Confirmed", prior?.observed ?? 0, sample.observed, sample.views ?? 0, sample.completions ?? 0),
  "Invalid, stale or unpublished measurement");
  measuredAsset(tables, action.packet, at);
  tables.samples.put(fingerprint([sample.actionId, sample.observed]), sample, at, "measurement recorded");
  return tables.video.put(sample.actionId, sample, at, "measured");
}

export function observePerformance(tables: Tables, input: unknown, at: number) {
  const sample = parse(performance,input);
  const { actionId, observed, impressions, clicks, spentCents } = sample;
  const row = tables.actions.get(actionId);
  const old = tables.performance.list().filter(entry => entry.actionId === actionId).sort((a,b) => b.observed - a.observed)[0];
  if (old && fingerprint(old) === fingerprint(sample)) return old;
  requireThat(row.state.phase === "Confirmed" && ["post", "ad", "submit"].includes(row.packet.kind) &&
    observed >= (row.verifiedAt ?? at) && observed <= at && observed > (old?.observed ?? 0) &&
    (spentCents === 0 || row.packet.amountCents) && spentCents >= (row.metrics?.spentCents ?? 0),
  "Expected a fresh cumulative delivery report on a confirmed action");
  const metrics = { spentCents, impressions, clicks };
  tables.actions.put(actionId, { ...row, metrics }, at, "performance observed");
  return tables.performance.put(fingerprint([actionId,observed]),sample,at,"performance history");
}

type Reply = ReturnType<Tables["replies"]["get"]>;

// spec/engine/index.md, "Story: Attribute responses and honor opt-outs"
// spec/engine/index.md, "Story: Measure acquisition and guard paid distribution"
function audience(cohort: Action[], threads: Map<string, Reply[]>) {
  const recipients = new Set<string>(), responders = new Set<string>(), positive = new Set<string>();
  let humanReplies = 0, ambiguousReplies = 0, bounced = 0;
  for (const { packet } of cohort) {
    const { contactId, id, kind } = packet;
    if (!contactId || kind === "reply") continue;
    const replies = threads.get(id) ?? [];
    const matched = replies.filter(reply => !reply.review && reply.matched !== false);
    ambiguousReplies += replies.length - matched.length;
    if (!responseBase(true, true, matched.some(reply => reply.type === "bounce"), false)) {
      bounced++;
      continue;
    }
    recipients.add(contactId);
    for (const reply of matched) {
      if (!reply.human) continue;
      humanReplies++;
      responders.add(contactId);
      if (reply.type === "positive") positive.add(contactId);
    }
  }
  const rate = responseBps(responders.size, recipients.size);
  const positiveRate = responseBps(positive.size, recipients.size);
  const reportable = recipients.size > 0 && ambiguousReplies === 0;
  return {
    delivered: recipients.size, replies: responders.size, positive: positive.size, bounced, humanReplies, ambiguousReplies,
    responseBps: rate, positiveBps: positiveRate,
    measuredResponseBps: reportable ? rate : null, measuredPositiveBps: reportable ? positiveRate : null,
  };
}

// spec/engine/index.md, "Story: Measure acquisition and guard paid distribution"
function spending(rows: Action[], cohort: Action[], at: number) {
  const costs = summarizeCost(rows, at);
  let budgetExposureCents = costs.held;
  for (const row of rows) {
    if (row.state.phase === "Confirmed") {
      budgetExposureCents += capCharge(row.packet.amountCents ?? 0, row.metrics?.spentCents ?? 0);
    }
  }
  requireThat(Number.isSafeInteger(budgetExposureCents), "Budget exposure exceeds safe precision");
  const paid = cohort.filter(row => row.packet.amountCents);
  const observations = paid.flatMap(row => row.metrics ? [row.metrics.spentCents] : []);
  const unmeasuredPlacements = paid.length - observations.length;
  return {
    spendCents: costs.total, reservedCents: costs.held, budgetExposureCents,
    dailyExposureCents: costs.daily, monthlyExposureCents: costs.monthly,
    measuredSpendCents: unmeasuredPlacements ? null : known(observations), unmeasuredPlacements,
  };
}

function known(values: (number | null | undefined)[]) {
  const reported = values.filter(value => value !== null && value !== undefined);
  return reported.length ? reported.reduce((sum,value) => sum + value,0) : null;
}

// spec/engine/index.md, "Story: Produce and track marketing videos"
function isVideo(tables: Tables, packet: Action["packet"]) {
  return packet.asset ? tables.media.find(packet.asset)?.format.startsWith("video/") === true :
    ["youtube", "tiktok", "video"].includes(packet.channel);
}

// spec/engine/index.md, "Story: Produce and track marketing videos"
function latestVideo(tables: Tables, rows: Action[], samples: (typeof videoMetrics.Type)[], at: number) {
  const actions = new Map(rows.map(row => [row.packet.id, row]));
  let latest: typeof videoMetrics.Type | undefined;
  for (const sample of samples) {
    const action = actions.get(sample.actionId);
    if (!action || action.erased) continue;
    const measured = [sample.views, sample.likes, sample.comments, sample.shares].some(value => typeof value === "number");
    if (videoHighlight(action.state.phase === "Confirmed", isVideo(tables, action.packet), measured,
      action.verifiedAt ?? 0, sample.observed, at, latest?.observed ?? 0)) latest = sample;
  }
  let reel: {observed:number; plays:number} | undefined;
  for (const action of rows) {
    if (action.erased || action.packet.channel !== "facebook" || !action.packet.assetHash) continue;
    const sample = tables.pageReels.latest.find(action.packet.id);
    if (sample && sample.receipt === action.receipt && sample.fingerprint === action.fingerprint &&
      videoHighlight(action.state.phase === "Confirmed",isVideo(tables,action.packet),true,
        action.verifiedAt ?? 0,sample.observed,at,reel?.observed ?? latest?.observed ?? 0)) reel = sample;
  }
  if (reel) return {observed:reel.observed,plays:reel.plays,views:null,likes:null,comments:null,shares:null};
  return latest ? { observed: latest.observed, views: latest.views, likes: latest.likes ?? null,
    comments: latest.comments ?? null, shares: latest.shares ?? null } : null;
}

// spec/engine/index.md, "Story: Freeze operations and separate product accounts"
function reservationAlert(row: Action, at: number) {
  return mayReconcile(row.flight?.until ?? 0, at, false, true)
    ? "Reconcile " + row.packet.id + " before retrying this account"
    : "Delivery active for " + row.packet.id + ". Wait for the current attempt to finish.";
}

// spec/engine/index.md, "Story: Measure acquisition and guard paid distribution"
export function snapshot(tables: Tables, productId: string, at: number, simulated: boolean) {
  const { brief, paused:localPause } = tables.products.get(productId);
  const paused = localPause || !!tables.control.find("lockdown")?.locked;
  const all = tables.actions.list();
  const confirmed = all.filter(row => row.state.phase === "Confirmed");
  const eligible = new Set(confirmed.filter(row => attributable(row.packet.kind,true)).map(row => row.packet.id));
  const results = tables.results.list().filter(row => eligible.has(row.actionId));
  const metrics = tables.video.list();
  const contacts = tables.contacts.list();
  const opportunities = listOpportunities(tables,productId,at);
  const outgoing = confirmed.filter(row => row.packet.contactId);
  const threads = new Map<string, Reply[]>();
  for (const reply of tables.replies.list()) {
    if (reply.at > at || !eligible.has(reply.actionId)) continue;
    const thread = threads.get(reply.actionId) ?? [];
    thread.push(reply);
    threads.set(reply.actionId, thread);
  }
  function measures(rows: Action[]) {
    const cohort = rows.filter(row => row.packet.productId === productId && row.verifiedAt && eligible.has(row.packet.id));
    return { ...audience(cohort, threads), ...spending(rows, cohort, at) };
  }
  const stopped = contacts.filter(row => isSuppressed(tables, row.profiles)).length;
  const value = (name: string) => results.filter(row => row.event === name).reduce((total, row) => total + (row.valueCents ?? 0), 0);
  const accounts = tables.accounts.list().map(account => ({
    id: account.id, channel: account.channel,
    status: account.takeover ? "takeover" : account.suspended ? "suspended" : paused ? "paused" : "ready",
  }));
  const tasks = queue(tables, productId, at).tasks.map(({ title, status, agent }) => ({ title, status, ...(agent ? { agent } : {}) }));
  const alertRows = all.filter(reserved).map(row => reservationAlert(row, at));
  const analytics = analyticsReport(tables,productId);
  const win = brief.target?.stages.at(-1) ??
    (brief.motion === "job" || brief.motion === "recruit" ? "accepted" : brief.motion === "fundraise" ? "committed" : "won");
  const audiences = (brief.audiences ?? []).map(experiment => {
    const { campaign, successMetric } = experiment;
    const rows = all.filter(({ packet }) =>
      audienceMatch(campaign, packet.campaign, experiment.channels.includes(packet.channel)));
    const ids = new Set(rows.map(row => row.packet.id));
    const successes = successMetric === "outcome"
      ? opportunities.filter(row => audienceMatch(campaign, row.campaign ?? "", true) && row.stage === win).length
      : results.filter(row => ids.has(row.actionId) && row.event === successMetric).length;
    return {
      id:experiment.id, audience:experiment.audience, campaign, hypothesis:experiment.hypothesis,
      successMetric, goal:successMetric === "outcome" ? brief.target?.outcome ?? win : successMetric,
      successes, ...measures(rows),
    };
  });
  return {
    product: brief.name, motion: brief.target?.name ?? brief.motion ?? "product", simulated, asOf: new Date(at).toISOString(),
    audiences, analytics,
    metricNote: "Use measuredSpendCents, measuredResponseBps and measuredPositiveBps for reporting. Legacy spendCents uses the authorization for missing costs. Legacy responseBps and positiveBps are raw ratios. Budget exposure includes holds and the higher of authorized and measured cost per confirmed placement. Use latestVideo for a single video observation per channel and impressions for reported delivery. Legacy channel views may include impressions.",
    totals: {
      sent: outgoing.length, ...measures(all), stopped,
      revenueCents: value("sale") - value("refund"), committedCents: opportunities.filter(row => row.stage === "committed").reduce((sum,row) => sum + row.cents, 0),
      fundedCents: value("funded"), acquisitions:acquisitions(tables,new Map(confirmed.map(row => [row.packet.id,row]))),
    },
    channels: brief.channels.map(channel => {
      const channelActions = all.filter(row => row.packet.channel === channel);
      const rows = channelActions.filter(row => row.state.phase === "Confirmed");
      const ids = new Set(rows.map(row => row.packet.id));
      const channelMetrics = metrics.filter(sample => ids.has(sample.actionId));
      return {
        channel, sent: rows.length, ...measures(channelActions),
        views: known(rows.map(row => tables.video.find(row.packet.id)?.views ?? row.metrics?.impressions)),
        latestVideo: latestVideo(tables, rows, channelMetrics, at),
        impressions: known(rows.map(row => row.metrics?.impressions)),
        clicks: known(rows.map(row => row.metrics?.clicks)),
        likes: known(channelMetrics.map(row => row.likes)), comments: known(channelMetrics.map(row => row.comments)),
        shares: known(channelMetrics.map(row => row.shares)),
        conversions: acquisitions(tables,new Map(rows.map(row => [row.packet.id,row]))),
      };
    }),
    tasks, accounts,
    pipeline: [
      ...contacts.map(row => ({ company: row.company, segment: row.segment, score: row.score, stage: row.stage,
        nextStep: isSuppressed(tables, row.profiles) ? "Suppressed" : row.nextStep ?? "Review fit" })),
      ...opportunities.map(row => ({ company: row.id, segment: row.motion, score: row.ready ? 100 : 0,
        stage: row.stage, nextStep: row.review.nextStep })),
    ],
    actions: all.map(({ packet, state }) => ({ id: packet.id, channel: packet.channel, campaign: packet.campaign, kind: packet.kind, phase: state.phase })),
    engagement: metrics,
    videos: metrics.flatMap(row => {
      const { packet } = tables.actions.get(row.actionId);
      if (row.views === null || !isVideo(tables, packet)) return [];
      return [{ label: packet.asset ?? packet.id, channel: packet.channel, views: row.views, watchSeconds: row.watchSeconds ?? null,
        completionBps: row.completions === undefined || !row.views ? null : responseBps(row.completions, row.views) }];
    }),
    alerts: [...(paused ? ["Emergency pause active"] : []), ...alertRows,
      ...accounts.filter(account => account.status !== "ready").map(account => account.id + " requires review"),
      ...tasks.filter(task => ["blocked","stale"].includes(task.status)).map(task => task.title + " needs evidence or replanning")],
  };
}
