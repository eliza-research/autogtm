// spec/engine/index.md, "Story: Coordinate parallel agents"
import { readFileSync } from "node:fs";
import { Schema as S } from "effect";
import {
  agendaContact, agendaPriority, agendaTiming, agendaVisible, eligiblePermission, mayReconcile, motionStage, suppress,
} from "../gen/engine.ts";
import { maxPlatformReportRisk } from "../gen/engine__marketingPolicy.ts";
import { paidChecks } from "./ad-results.ts";
import { campaignDraftId, queue } from "./agents.ts";
import { checkTracking } from "./analytics.ts";
import { checkAsset } from "./assets.ts";
import { identity } from "./authority.ts";
import { checkPermission, counted, day, excluded, isSuppressed, targetFor } from "./contacts.ts";
import { mailReviews } from "./correspondence.ts";
import type { Workspace } from "./engine.ts";
import { fingerprint, parse, requireThat } from "./ledger.ts";
import { listOpportunities } from "./opportunities.ts";
import { amount, id, label, type Action, type Tables } from "./records.ts";
import { currentBrief } from "./revisions.ts";
import { schedule } from "./schedule.ts";
import { reserved } from "./spending.ts";
import { outreachTemplate } from "./strategy.ts";
import { targetStep } from "./targets.ts";
import { opportunityDetails } from "./vertical.ts";

const group = S.Literals(["safety", "receipts", "contacts", "publishing", "measurement", "pipeline", "agents", "setup"]);
const input = S.decodeUnknownOption(S.Struct({
  limit: S.optionalKey(S.Int.check(S.isBetween({ minimum: 1, maximum: 100 }))),
  offset: S.optionalKey(amount), group: S.optionalKey(group),
}), { onExcessProperty: "error" });
const guidance = S.Struct({ group, summary: label, blocked: S.Boolean });
const resource = new URL("../../../resources/agenda.json", import.meta.url);
const catalog = new Map(Object.entries(parse(S.Record(id, guidance), JSON.parse(readFileSync(resource, "utf8")))));
const citation = S.decodeUnknownOption(S.fromJsonString(S.Struct({ taskId: id, revision: id })));
type Group = typeof group.Type;
type Account = ReturnType<Tables["accounts"]["get"]>;
type Command = "status" | "schedule" | "contacts" | "opportunities" | "plan" | "credits" | "mail-review" | "ad-results";
type Detail = { command: "action" | "history" | "performance-history" | "opportunity-history" | "roster" | "contact-review" | "claim"; fields: string[] };
const locate = (command: Command, pointer: string, detail?: Detail) => ({ command, input: {}, pointer, ...(detail ? { detail } : {}) });
const action = (index: number) => locate("status", "/actions/" + index, { command: "action", fields: ["id"] });
const date = (at: number) => new Date(at).toISOString().slice(0, 10);
type Context = {
  channel?: string; dueAt?: number; nextOn?: string; timeZone?: string; timing?: string; taskId?: string; gaps?: number;
};
type Item = Context & typeof guidance.Type & {
  reason: string; ref: string; priority: number; next: ReturnType<typeof locate>;
};
type Add = (reason: string, key: string, next: Item["next"], context?: Context) => void;
const unhealthy = (account: Account) => account.takeover || account.suspended || !account.warmupDay || account.risk > maxPlatformReportRisk;

function calendar(now: number) {
  const zones = new Map<string, { today: number; zone: string }>();
  return (value?: string, timeZone = "UTC"): Context => {
    if (!value) return {};
    if (!/^\d{4}-\d{2}-\d{2}$/u.test(value) || !Number.isFinite(Date.parse(value)) || date(Date.parse(value)) !== value) return {};
    let local = zones.get(timeZone);
    if (!local) {
      const format = new Intl.DateTimeFormat("sv-SE", { timeZone });
      local = { today: Date.parse(format.format(now)), zone: format.resolvedOptions().timeZone };
      zones.set(timeZone, local);
    }
    return { nextOn: value, timeZone: local.zone, timing: agendaTiming(Date.parse(value), local.today) };
  };
}

function assignment(tables: Tables, productId: string, at: number, accounts: Account[], add: Add) {
  const { tasks } = queue(tables, productId, at);
  const states = new Map<string, number>();
  const revisions = new Map<string, string>();
  const enrolled = new Set(accounts.map(account => account.channel));
  for (const [index, task] of tasks.entries()) {
    const { status, channel, id } = task;
    const count = states.get(status) ?? 0;
    states.set(status, count + 1);
    const context = { ...(!task.audienceId ? { taskId: id } : {}), ...(channel ? { channel } : {}) };
    const row = locate("plan", "/" + index);
    if (status === "ready") {
      if (task.revision) revisions.set(id, task.revision);
      if (channel && !enrolled.has(channel) && (outreachTemplate(channel) ||
        ["x","instagram","facebook","threads","youtube","tiktok","bluesky","mastodon","linkedin"].includes(channel))) {
        add("account-missing", id, locate("status", "/accountDetails"), context);
      }
    } else if ((status === "stale" || status === "paused") && !count) {
      add(status === "stale" ? "plan-changed" : "task-limit", status, row);
    } else if (status === "blocked") {
      add("evidence-gap", id, row, { ...context, gaps: task.report?.gaps.length ?? 0 });
    } else if (status === "available") {
      const last = tables.tasks.find(id);
      const expired = last?.status === "leased" && last.version === task.planVersion && last.expires <= at;
      add(expired ? "lease-expired" : "available", id, locate("plan", "/" + index,
        { command: "claim", fields: ["agent", "taskId"] }), context);
    }
  }
  return { revisions, counts: Object.fromEntries(states) };
}

function recovery(w: Workspace, productId: string, tables: Tables, actions: Action[], at: number, add: Add) {
  for (const [index, row] of actions.entries()) {
    if (row.erased || !reserved(row)) continue;
    const { packet, flight } = row;
    const waiting = !mayReconcile(flight?.until ?? 0, at, false, true);
    const reason = waiting ? "in-flight" : tables.mail.find(packet.id) && row.providerSubmittedAt !== undefined ? "mail-direct" :
      flight ? "expired-flight" :
      row.pendingReceipt && packet.provider ? "provider-pending" : tables.mail.find(packet.id) ? "mail-handoff" : "receipt-missing";
    add(reason, packet.id, action(index), { channel: packet.channel,
      ...(flight ? { dueAt: flight.until, timing: agendaTiming(flight.until, at) } : {}) });
  }
  for (const [index, row] of w.apollo(productId).usage().entries()) {
    if (row.status !== "reserved" || row.reconcileAfter === undefined) continue;
    const dueAt = row.reconcileAfter;
    add(dueAt > at ? "credit-pending" : "credit-review", row.id, locate("credits", "/" + index), { dueAt, timing: agendaTiming(dueAt, at) });
  }
  for (const [index, row] of mailReviews(w, productId).entries()) {
    add(suppress(row.reason) ? "suppression-review" : "mail-review", row.id, locate("mail-review", "/" + index));
  }
}

// spec/engine/index.md, "Story: Qualify a job, recruiting mandate or compute deal"
// spec/engine/index.md, "Story: Measure acquisition and guard paid distribution"
function snapshot(w: Workspace, productId: string, query: ReturnType<typeof input>) {
  requireThat(query._tag === "Some", "Use a group, non-negative offset and a limit of 1 to 100");
  const { group: filter, offset = 0, limit = 25 } = query.value;
  const tables = w.tables(productId);
  const product = tables.products.get(productId);
  const { brief, limits } = product;
  const motion = brief.target?.id ?? brief.motion ?? "product";
  const { paused, posts, at } = schedule(w, productId);
  const locked = tables.control.find("lockdown")?.locked ?? false;
  const dates = calendar(at);
  const items: Item[] = [];
  const groups = new Map<Group, number>();
  const blockers = new Map<string, { reason: string; group: Group; count: number }>();
  const add: Add = (reason, key, next, context = {}) => {
    const entry = catalog.get(reason);
    requireThat(entry, "Unknown queue reason");
    if (!agendaVisible(!paused, entry.group)) return;
    groups.set(entry.group, (groups.get(entry.group) ?? 0) + 1);
    if (filter && filter !== entry.group) return;
    if (entry.blocked) blockers.set(reason, { group: entry.group, reason, count: (blockers.get(reason)?.count ?? 0) + 1 });
    const priority = agendaPriority(entry.group, entry.blocked, context.timing ?? "");
    const ref = fingerprint([productId, reason, key]).slice(0, 20);
    items.push({ priority, ...entry, reason, ref, next, ...context });
  };
  if (locked) add("lockdown", "global", locate("status", "/control"));
  if (product.paused) add("paused", "product", locate("status", "/settings/paused"));
  const accounts = tables.accounts.list();
  const accountMap = new Map(accounts.map(row => [row.id, row]));
  for (const [index, account] of accounts.entries()) {
    if (unhealthy(account)) add("account-held", account.id, locate("status", "/accountDetails/" + index), { channel: account.channel });
  }
  const actions = tables.actions.list();
  const byAction = new Map(actions.map(row => [row.packet.id, row]));
  const occupied = new Set<string>(), pending = new Set<string>(), answered = new Set<string>(), attached = new Set<string>();
  const usage = new Map<string, number>();
  let direct = 0;
  for (const row of actions) {
    const { packet } = row;
    if (reserved(row)) occupied.add(packet.accountId);
    if (counted(row) && (reserved(row) || Math.floor((row.reservedAt ?? 0) / day) === Math.floor(at / day))) {
      usage.set(packet.accountId, (usage.get(packet.accountId) ?? 0) + 1);
      if (packet.contactId || packet.community) direct++;
    }
    if (row.erased || row.state.phase === "Cancelled") continue;
    if (packet.asset) attached.add(packet.asset);
    if (packet.kind === "reply" && packet.parent) answered.add(packet.parent);
    if (packet.contactId && row.state.phase !== "Confirmed") pending.add(packet.contactId);
  }
  recovery(w, productId, tables, actions, at, add);
  // spec/engine/index.md, "Story: Measure acquisition and guard paid distribution"
  const monitored = new Set<string>();
  for (const [index, row] of paidChecks(w, productId, at, actions).entries()) {
    const { id, channel, gap, recommendation, ends } = row;
    monitored.add(id);
    const next = locate("ad-results", "/placements/" + index, { command: "performance-history", fields: ["id"] });
    const context = at >= ends ? { channel, dueAt: ends, timing: agendaTiming(ends, at) } : { channel };
    if (recommendation.startsWith("stop-") || recommendation === "verify-stop") {
      add("ad-" + recommendation, id, next, context);
    } else if (paused) add("ad-paused", id, next, context);
    if (gap !== "covered") add("ad-" + gap, id, next, context);
  }
  const contacts = tables.contacts.list().sort((a,b) => b.score - a.score);
  const people = new Map(contacts.map(row => [row.id, row]));
  const restricted = new Set<string>();
  const stopped = new Set<string>();
  const replies = tables.replies.list();
  const unresolved = new Map<string, number>();
  for (const [index, reply] of replies.entries()) {
    const original = byAction.get(reply.actionId);
    if (!original || original.erased || !original.packet.contactId) continue;
    if (reply.review) add("suppression-review", reply.id, locate("status", "/replies/" + index));
    if (reply.matched === false) continue;
    if (reply.type === "stop" || reply.type === "report") stopped.add(original.packet.contactId);
    if (reply.human && !suppress(reply.type) && !answered.has(reply.actionId)) unresolved.set(original.packet.contactId, index);
  }
  for (const row of tables.optouts.list()) {
    const original = byAction.get(row.actionId);
    if (original && !original.erased && original.packet.contactId) stopped.add(original.packet.contactId);
  }
  for (const [index, row] of contacts.entries()) {
    const { id, basis, scope } = row;
    const withheld = row.minor || row.banned || isSuppressed(tables, row.profiles) || excluded(tables, productId, row);
    if (withheld) restricted.add(id);
    const intro = (motion === "fundraise" || row.role === "investor") && (basis !== "intro" || !row.introduction);
    // spec/engine/index.md, "Story: Plan a launch from product evidence"
    const audience = brief.audiences?.find(item => item.id === row.segment);
    const authorized = basis !== "research" && !!row.permission && !intro && (scope?.expiresAt === undefined || scope.expiresAt > at) &&
      eligiblePermission(w.simulated, tables.permissions.find(id)?.contactId === id, withheld) &&
      (!brief.audiences || !!audience?.channels.some(channel => {
        try {
          checkPermission(tables, productId, row, channel, audience.campaign, at);
          return !!targetFor(row, channel);
        } catch { return false; }
      }));
    const status = agendaContact(withheld, authorized, pending.has(id), !!row.nextOn);
    const next = locate("contacts", "/" + index);
    if (status === "restricted") {
      if (row.nextOn && !pending.has(id)) add("restricted", id, next);
      continue;
    }
    if (paused) continue;
    const context = dates(row.nextOn, row.timeZone);
    if (status === "permission") {
      add(intro ? "introduction" : "permission", id, locate("contacts", "/" + index, { command: "contact-review",
        fields: ["id","source","permission","basis","adultConfirmed","scope", ...(intro ? ["introduction"] : [])] }), context);
    } else if (row.nextOn) {
      add(!context.nextOn ? "invalid-date" : status === "held" ? "contact-busy" : "follow-up", id, next, context);
    }
    const reply = unresolved.get(id);
    if (reply !== undefined && !pending.has(id)) add("reply", id, locate("status", "/replies/" + reply));
  }
  const jobs = new Map(posts.map((row,index) => [row.id, { index, status: row.status }]));
  const work = paused ? undefined : assignment(tables, productId, at, accounts, add);
  const pipeline = new Map<string, string>();
  if (!paused) {
    const directPlan = brief.audiences?.some(audience => audience.channels.some(outreachTemplate)) ?? brief.channels.some(outreachTemplate);
    if (!contacts.length && directPlan) {
      add("roster-empty", "contacts", locate("contacts", "", { command: "roster", fields: ["contacts"] }));
    }
    for (const [index, row] of listOpportunities(tables, productId, at).entries()) {
      const open = brief.target ? targetStep(brief.target, row.stage, "lost", false) : motionStage(motion, row.stage, "lost", false, 0);
      if (!open || (row.contactId && restricted.has(row.contactId))) continue;
      if (row.ready) pipeline.set(row.id, fingerprint(tables.opportunities.get(row.id)));
      const details = opportunityDetails(row.details);
      const context = dates("followUpOn" in details ? details.followUpOn : undefined);
      const reason = !row.ready ? "qualification-gap" : context.nextOn ? "hiring-follow-up" : "opportunity-review";
      add(reason, row.id, locate("opportunities", "/" + index, { command: "opportunity-history", fields: ["id"] }),
        { ...context, gaps: row.review.gaps.length });
    }
    for (const [index, row] of tables.creative.list().entries()) {
      if (row.stage === "VideoKilled" || attached.has(row.id)) continue;
      const ready = row.stage === "VideoQa" && row.qaApproved && row.safetyLintPass && row.qaEvidence && row.lintEvidence;
      add(ready ? "asset-available" : "asset-review", row.id, locate("status", "/creative/" + index));
    }
  }

  function readiness(row: Action) {
    const { packet } = row;
    const account = accountMap.get(packet.accountId);
    if (packet.contactId && restricted.has(packet.contactId)) return "recipient-held";
    if (!currentBrief(product, packet.briefHash)) return "brief-changed";
    if (!account || identity(account) !== packet.accountHash || (packet.opportunityId &&
      (!pipeline.has(packet.opportunityId) || pipeline.get(packet.opportunityId) !== packet.opportunityHash))) return "context-changed";
    if (packet.contactId) {
      const contact = people.get(packet.contactId);
      if (!contact) return "route-held";
      try {
        checkPermission(tables, productId, contact, packet.channel, packet.campaign, at);
        checkTracking(tables, packet, at);
        if (targetFor(contact, packet.channel) !== packet.target) return "route-held";
      } catch { return "route-held"; }
      if ((motion === "fundraise" || packet.channel === "vc" || contact.role === "investor") &&
        (contact.basis !== "intro" || !contact.introduction)) return "route-held";
      if (packet.id === campaignDraftId(productId, packet.campaign, packet.contactId)) {
        const source = citation(packet.source);
        if (source._tag === "None" || work?.revisions.get(source.value.taskId) !== source.value.revision) return "context-changed";
      }
    }
    if (occupied.has(account.id)) return "account-busy";
    if (unhealthy(account) || (usage.get(account.id) ?? 0) >= account.dailyCap ||
      ((packet.contactId || packet.community) && direct >= limits.sends)) return "account-unavailable";
    if (packet.amountCents && !limits.armed) return "spend-held";
    try { checkAsset(tables, packet); } catch { return "asset-held"; }
    if (row.state.phase === "Draft") return "draft-review";
    if (packet.dueAt && packet.dueAt > at) return "scheduled";
    return jobs.get(packet.id)?.status === "due" ? "post-due" : "approved-review";
  }

  for (const [index, row] of actions.entries()) {
    if (row.erased || row.state.phase === "Cancelled" || reserved(row)) continue;
    const { packet } = row;
    const { id, asset, channel, dueAt } = packet;
    if (row.state.phase === "Confirmed") {
      if (paused || !["post", "ad", "submit"].includes(packet.kind)) continue;
      if (asset && tables.media.find(asset)?.format.startsWith("video/")) {
        const sample = tables.video.find(id);
        if (!sample || sample.views === null) add(sample ? "views-unknown" : "video-missing", id,
          locate("status", "/actions/" + index, { command: "history", fields: ["id"] }), { channel });
      }
      if (packet.amountCents && !row.metrics && !monitored.has(id)) add("performance-missing", id,
        locate("status", "/actions/" + index, { command: "performance-history", fields: ["id"] }), { channel });
      continue;
    }
    if (paused && (!packet.contactId || !restricted.has(packet.contactId))) continue;
    const job = jobs.get(id);
    const next = job ? locate("schedule", "/posts/" + job.index, { command: "action", fields: ["id"] }) : action(index);
    add(readiness(row), id, next, { channel, ...(dueAt ? { dueAt, timing: agendaTiming(dueAt, at) } : {}) });
  }
  const order = (item: Item) => item.dueAt ?? (item.nextOn ? Date.parse(item.nextOn) : 0);
  items.sort((a,b) => a.priority - b.priority || order(a) - order(b));
  return {
    asOf: new Date(at).toISOString(), simulated: w.simulated, motion, paused, locked,
    briefRevision: product.revision ?? 0, revisedAt: product.revised ?? null,
    restricted: restricted.size, optOutRequests: stopped.size, taskCounts: work?.counts ?? {},
    groups: Object.fromEntries(groups), blockers: [...blockers.values()], total: items.length, offset,
    items: items.slice(offset, offset + limit), nextOffset: offset + limit < items.length ? offset + limit : null,
    guidance: "Use next.command and next.input privately with this same product and ledger. Follow the JSON pointer in that report. Refresh after any change. Detail fields require manual review.",
  };
}

export function agenda(w: Workspace, productId: string, value: unknown = {}) {
  const read = () => snapshot(w, productId, input(value));
  return w.store.db.isTransaction ? read() : w.store.transaction(read);
}
