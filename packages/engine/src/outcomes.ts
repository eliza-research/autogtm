// spec/engine/index.md, "Story: Measure acquisition and guard paid distribution"
import { createHash } from "node:crypto";
import { Schema as S } from "effect";
import { attributable, outcomeEligible, outcomeRefund, outcomeSource, outcomeValue, responseBase, responseBps } from "../gen/engine.ts";
import { acquisitionOwners } from "./acquisition.ts";
import { active } from "./authority.ts";
import { day } from "./contacts.ts";
import type { Workspace } from "./engine.ts";
import { fingerprint, parse, requireThat } from "./ledger.ts";
import { amount, id, resultInput, type Action, type Tables } from "./records.ts";
import { attribute } from "./report.ts";

const opt = S.optionalKey;
const hash = S.String.check(S.isPattern(/^[a-f0-9]{64}$/u));
const reviewer = id.check(S.isPattern(/^[a-z][a-z0-9-]{1,63}$/u));
const period = S.Literals(["week", "month"]);
const entry = S.Struct({
  source: S.Literals(["product", "billing", "crm", "hiring", "finance"]),
  ref: hash, proof: hash, subject: opt(hash), occurredAt: amount, actionId: id, fingerprint: hash, event: resultInput.fields.event,
  currency: opt(S.Literal("USD")), valueCents: opt(amount.check(S.isGreaterThan(0))), originalId: opt(id),
});
const decode = S.decodeUnknownOption(S.Union([
  S.Struct({ period: opt(period) }),
  S.Struct({ events: S.Array(entry).check(S.isBetweenLength(1, 100)), preview: opt(hash), reviewer: opt(reviewer) }),
]), { onExcessProperty: "error" });
const review = S.Struct({ batch: hash, reviewerHash: hash, refs: S.Array(hash), at: amount });
type Period = typeof period.Type;
type Event = typeof entry.Type;
type Result = ReturnType<Tables["results"]["get"]>;
type Reply = ReturnType<Tables["replies"]["get"]>;
const sha = (value: string) => createHash("sha256").update(value).digest("hex");

function add(left: number, right: number) {
  const total = left + right;
  requireThat(Number.isSafeInteger(total), "Outcome aggregate exceeds safe precision");
  return total;
}

function start(at: number, period: Period) {
  const date = new Date(at);
  if (period === "month") return date.toISOString().slice(0, 7) + "-01";
  return new Date(at - ((date.getUTCDay() + 6) % 7) * day).toISOString().slice(0, 10);
}

function bucket(lifetime = false) {
  const events = new Map<string, number>(resultInput.fields.event.literals.map(name => [name, 0]));
  const delivered = new Set<string>(), responders = new Set<string>(), positive = new Set<string>();
  let humanReplies = 0, ambiguousReplies = 0, bouncedThreads = 0;
  let imported = 0, manual = 0, sales = 0, refunds = 0, reviewedRevenue = 0, committed = 0, funded = 0;
  let acquired = 0, paid = 0, spend = 0, missing = false, placements = 0, anonymous = 0, paidAnonymous = 0;
  return {
    conversation(contact: string, replies: Reply[]) {
      const matched = replies.filter(row => !row.review && row.matched !== false);
      ambiguousReplies += replies.length - matched.length;
      if (!responseBase(true, true, matched.some(row => row.type === "bounce"), false)) {
        bouncedThreads++;
        return;
      }
      delivered.add(contact);
      for (const row of matched) {
        if (!row.human) continue;
        humanReplies++;
        responders.add(contact);
        if (row.type === "positive") positive.add(contact);
      }
    },
    placement(action: Action) {
      placements++;
      if (!action.metrics) missing = true;
      else spend = add(spend, action.metrics.spentCents);
    },
    record(row: Result, reviewed: Set<string>, owner: string | undefined, charged: boolean) {
      const { event, valueCents = 0 } = row;
      events.set(event, (events.get(event) ?? 0) + 1);
      if (reviewed.has(row.id)) imported++;
      else manual++;
      if (event === "sale") {
        sales = add(sales, valueCents);
        if (reviewed.has(row.id)) reviewedRevenue = add(reviewedRevenue, valueCents);
      } else if (event === "refund") {
        refunds = add(refunds, valueCents);
        if (row.originalId && reviewed.has(row.originalId)) reviewedRevenue = add(reviewedRevenue, -valueCents);
      } else if (event === "commitment") committed = add(committed, valueCents);
      else if (event === "funded") funded = add(funded, valueCents);
      if (owner) {
        acquired++;
        const publication = owner.startsWith("publication:");
        if (publication) anonymous++;
        if (charged) {
          paid++;
          if (publication) paidAnonymous++;
        }
      }
    },
    summary() {
      const measured = lifetime && placements && !missing ? spend : null;
      const cost = measured !== null && paid ? Math.round(measured / paid) : null;
      return { events: Object.fromEntries(events), imported, manual, acquisitions: acquired, paidAcquisitions: paid,
        delivered: delivered.size, responders: responders.size, positiveResponders: positive.size, humanReplies, ambiguousReplies, bouncedThreads,
        responseBps: delivered.size && !ambiguousReplies ? responseBps(responders.size, delivered.size) : null,
        salesCents: sales, refundCents: refunds, revenueCents: sales - refunds, reviewedRevenueCents: reviewedRevenue,
        committedCents: committed, fundedCents: funded, paidSpendCents: measured,
        identifiedAcquisitions: acquired - anonymous, convertingPublicationsWithoutIdentity: anonymous,
        paidAcquisitionsWithoutIdentity: paidAnonymous, costPerPaidAcquisitionCents: cost,
        costPerIdentifiedCustomerCents: paidAnonymous ? null : cost };
    },
  };
}

function returned(results: Result[]) {
  const values = new Map<string, number>();
  for (const row of results) {
    if (row.event === "refund" && row.originalId) values.set(row.originalId, add(values.get(row.originalId) ?? 0, row.valueCents ?? 0));
  }
  return values;
}

function summarize(actions: Map<string, Action>, replies: Reply[], results: Result[], reviewed: Set<string>, interval: Period) {
  const total = bucket(true);
  const groups = new Map<string, { startsOn: string; channel: string; sums: ReturnType<typeof bucket> }>();
  function group(startsOn: string, channel: string) {
    const key = startsOn + "/" + channel;
    const row = groups.get(key) ?? { startsOn, channel, sums: bucket() };
    groups.set(key, row);
    return row.sums;
  }
  const threads = new Map<string, Reply[]>();
  for (const reply of replies) {
    const thread = threads.get(reply.actionId) ?? [];
    thread.push(reply);
    threads.set(reply.actionId, thread);
  }
  for (const row of actions.values()) {
    const { packet, verifiedAt } = row;
    if (!verifiedAt) continue;
    if (packet.amountCents) {
      total.placement(row);
      group(start(verifiedAt, interval), packet.channel).placement(row);
    }
    if (packet.contactId && packet.kind !== "reply") {
      const messages = threads.get(packet.id) ?? [];
      total.conversation(packet.contactId, messages);
      group(start(verifiedAt, interval), packet.channel).conversation(packet.contactId, messages);
    }
  }
  const owners = acquisitionOwners(actions, results);
  const credited = new Set<string>();
  for (const row of [...results].sort((a, b) => a.at - b.at || a.id.localeCompare(b.id))) {
    const action = actions.get(row.actionId);
    if (!action) continue;
    const { channel, amountCents } = action.packet;
    const owner = owners.get(row.id);
    const first = owner && !credited.has(owner) ? owner : undefined;
    if (first) credited.add(first);
    const begins = start(row.at, interval);
    total.record(row, reviewed, first, !!amountCents);
    group(begins, channel).record(row, reviewed, first, !!amountCents);
  }
  const periods = [...groups.values()].sort((a,b) => a.startsOn.localeCompare(b.startsOn) || a.channel.localeCompare(b.channel))
    .map(({ startsOn, channel, sums }) => ({ startsOn, channel, ...sums.summary() }));
  return { totals: total.summary(), periods };
}

function result(event: Event, action: Action | undefined, motion: string, now: number): Result {
  const { source, ref, proof, occurredAt, actionId, event: kind, valueCents, originalId } = event;
  requireThat(outcomeSource(motion, source, kind), "Use the first-party source for this event and motion");
  requireThat(outcomeValue(kind, valueCents ?? 0, event.currency === "USD", !!originalId),
    "Use positive USD cents only for monetary events and link only refunds to original sales");
  requireThat(action && outcomeEligible(action.fingerprint === event.fingerprint && action.fingerprint === fingerprint(action.packet),
    !!action.reviewedBy && !!action.receipt, !!action.erased, action.verifiedAt ?? 0, occurredAt, now),
  "Expected a matching confirmed outreach or publication followed by a dated event");
  requireThat(!event.subject || (!action.packet.contactId && event.subject !== ref && event.subject !== proof &&
    ["signup", "activation", "sale", "hire", "funded"].includes(kind)), "Use a separate subject digest only for public acquisition events");
  const subject = event.subject ? fingerprint([action.packet.productId, event.subject]) : undefined;
  return { ...(subject ? { subject } : {}), ...parse(resultInput, { id: ref, actionId, event: kind, evidence: "first-party:" + source + ":" + proof,
    ...(valueCents ? { valueCents } : {}), ...(originalId ? { originalId } : {}) }), at: occurredAt };
}

export function outcomes(w: Workspace, productId: string, value: unknown = {}) {
  requireThat(S.is(id)(productId), "Select an existing product");
  const decoded = decode(value);
  requireThat(decoded._tag === "Some", "Provide a period or 1 to 100 first-party events without personal fields");
  const input = decoded.value;
  const run = () => {
    const tables = w.tables(productId);
    const at = w.now();
    const product = tables.products.get(productId);
    const motion = product.brief.target?.id ?? product.brief.motion ?? "product";
    const scope = { motion, simulated: w.simulated, currency: "USD" as const };
    const actions = new Map(tables.actions.list().filter(row => row.packet.productId === productId &&
      attributable(row.packet.kind, row.state.phase === "Confirmed")).map(row => [row.packet.id, row]));
    const reviews = w.store.collection(productId, "outcome-review", review);
    const keys = tables.outcomeKeys;
    const reviewed = new Set(reviews.list().flatMap(row => row.refs));
    const existing = tables.results.list();
    const replies = tables.replies.list().filter(row => row.at <= at && actions.has(row.actionId));
    const included = existing.filter(row => actions.has(row.actionId));
    if (!("events" in input)) {
      const period = input.period ?? "week";
      return { op: "report" as const, ...scope, period, asOf: at, ...summarize(actions, replies, included, reviewed, period),
        note: "UTC weeks start Monday. Imports use event time, manual entries use recording time and replies follow the original delivery cohort. Ambiguous threads or no recipients leave the rate unknown. Spend and costs use lifetime measurements only. Anonymous publications count once, never as identified customers. Attribution is descriptive." };
    }
    const { events, reviewer, preview: expected } = input;
    requireThat(!!reviewer === !!expected, "Provide the exact preview and reviewer together");
    const aliases = new Set<string>();
    for (const row of existing) {
      if (reviewed.has(row.id)) continue;
      aliases.add(row.id);
      aliases.add(sha(row.id));
      aliases.add(sha(row.evidence));
      if (S.is(hash)(row.evidence)) aliases.add(row.evidence);
    }
    const seen = new Set<string>();
    const prior = new Map(existing.map(row => [row.id, row]));
    const pending: { event: Event; row: Result; claim: string }[] = [];
    const accepted = new Set(reviewed);
    for (const event of events) {
      const row = result(event, actions.get(event.actionId), motion, at);
      const claim = fingerprint([productId, event]);
      const { ref, proof } = event;
      for (const key of [ref, proof]) {
        requireThat(!seen.has(key), "Duplicate event reference or evidence in this batch");
        seen.add(key);
        requireThat(!aliases.has(key), "An event already exists in manual attribution");
      }
      const priorRef = keys.find(ref), priorProof = keys.find(proof);
      const old = prior.get(ref);
      if (priorRef || priorProof || old) {
        requireThat(priorRef?.claim === claim && priorProof?.claim === claim && old && reviewed.has(ref) &&
          fingerprint(old) === fingerprint(row), "Event or proof already attributed differently");
        continue;
      }
      pending.push({ event, row, claim });
      accepted.add(ref);
      prior.set(ref, row);
    }
    const refunded = returned(included);
    pending.sort((a,b) => a.row.at - b.row.at || Number(a.row.event === "refund") - Number(b.row.event === "refund"));
    for (const { row } of pending) {
      if (!row.originalId) continue;
      const sale = prior.get(row.originalId);
      const already = refunded.get(row.originalId) ?? 0;
      requireThat(sale && outcomeRefund(sale.event === "sale" && sale.actionId === row.actionId,
        sale.valueCents ?? 0, already, row.valueCents ?? 0, sale.at, row.at), "Refund exceeds or predates the original sale on this action");
      refunded.set(row.originalId, add(already, row.valueCents ?? 0));
    }
    const batch = fingerprint([productId, scope, events]);
    const previous = expected ? reviews.find(expected) : undefined;
    const preview = fingerprint({ batch, product, baseline: existing, actions: [...actions.values()], replies });
    const planned = pending.map(item => item.row);
    const projected = summarize(actions, replies, [...included, ...planned], accepted, "week").totals;
    const selected = new Map<string, { source: string; channel: string; event: string; count: number; valueCents: number }>();
    for (const { event } of pending) {
      const channel = actions.get(event.actionId)?.packet.channel;
      requireThat(channel, "Missing attribution channel");
      const key = event.source + "/" + channel + "/" + event.event;
      const row = selected.get(key) ?? { source: event.source, channel, event: event.event, count: 0, valueCents: 0 };
      row.count++;
      row.valueCents = add(row.valueCents, event.valueCents ?? 0);
      selected.set(key, row);
    }
    const request = { ...scope, previous: summarize(actions, replies, included, reviewed, "week").totals, projected,
      incoming: events.length, newEvents: planned.length, duplicates: events.length - planned.length, selected: [...selected.values()] };
    if (!reviewer) return { op: "preview" as const, ...request, preview, committed: false, added: 0, canCommit: active(tables, productId) };
    const reviewerHash = fingerprint(reviewer);
    if (previous) {
      requireThat(!planned.length && previous.batch === batch && previous.reviewerHash === reviewerHash,
        "This review belongs to a different selection or operator");
      return { op: "import" as const, ...request, preview: expected, committed: true, replay: true, added: 0 };
    }
    requireThat(expected === preview && active(tables, productId), "Review a fresh exact preview on an active product");
    for (const { event, row, claim } of pending) {
      const { at: occurredAt, subject, ...data } = row;
      attribute(tables, data, occurredAt, subject);
      for (const key of [event.ref, event.proof]) keys.put(key, { claim }, at, "first-party reference bound");
    }
    if (planned.length) reviews.put(preview, { batch, reviewerHash, refs: planned.map(row => row.id), at }, at, "reviewed first-party outcomes");
    return { op: "import" as const, ...request, preview, committed: true, replay: !planned.length, added: planned.length };
  };
  if (!("events" in input) && w.store.db.isTransaction) return run();
  return w.store.transaction(run);
}
