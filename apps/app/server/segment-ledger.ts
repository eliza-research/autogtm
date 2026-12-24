// spec/app/index.md, "Story: Browse the workspace"
import type { DatabaseSync } from "node:sqlite";
import { isRecord, num, str } from "./ledger-reader.ts";
import { crmWork, type SegmentLinks } from "./segment-crm.ts";
import type { SegmentRecord } from "./segment-records.ts";

type Doc = Record<string, unknown>;
type Message = { contact: string; subject: string; phase: string; packet: Doc; hold: string };

function documents(db: DatabaseSync, scope: string, collection: string, key?: string) {
  const query = "SELECT key,data FROM documents WHERE scope=? AND collection=? AND version=1 AND json_valid(data)";
  const rows = key === undefined ? db.prepare(query + " ORDER BY key").all(scope, collection)
    : db.prepare(query + " AND key=?").all(scope, collection, key);
  const result = new Map<string, Doc>();
  for (const row of rows) {
    const doc: unknown = JSON.parse(str(row.data));
    if (isRecord(doc)) result.set(str(row.key), doc);
  }
  return result;
}

function restricted(row: Doc) {
  return Boolean(row.erased || row.banned || row.minor || row.blocked || row.suppressed);
}

function date(value: unknown) {
  const at = num(value);
  return at > 0 && at <= 8.64e15 ? new Date(at).toISOString().slice(0, 10) : "";
}

function messageOrder(db: DatabaseSync, product: string) {
  const sequence = new Map<string, number>();
  if (db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='events'").get()) {
    const rows = db.prepare(`SELECT collection,key,coalesce(min(CASE WHEN collection='reply' AND key LIKE 'owner-%'
      AND (reason='owner reply credited' OR reason LIKE '% owner reply credited') THEN seq END),min(seq)) AS ordinal
      FROM events WHERE scope=? AND collection IN ('action','reply') GROUP BY collection,key`).all(product);
    for (const row of rows) sequence.set(str(row.collection) + "/" + str(row.key), num(row.ordinal));
  }
  return (kind: string, key: string, fallback: unknown) => sequence.get(kind + "/" + key) ?? num(fallback);
}

export function ledgerWork(db: DatabaseSync, product: string, slug: string, links: SegmentLinks): SegmentRecord[] {
  const records: SegmentRecord[] = [];
  const read = (collection: string) => documents(db, product, collection);
  const assigned = (doc: Doc) => [doc.segment, doc.segmentId, doc.segment_id].every(id => id === undefined || id === slug)
    && (doc.productId === undefined || doc.productId === product);
  const direct = (doc: Doc) => doc.segment === slug || doc.segmentId === slug || doc.segment_id === slug;
  const workspace = documents(db, "workspace", "product", product).get(product);
  const locked = documents(db, "workspace", "control", "lockdown").get("lockdown")?.locked;
  const brief = workspace?.brief;
  const campaigns = new Map<string, string>();
  if (isRecord(brief) && brief.id === product && Array.isArray(brief.audiences)) {
    for (const audience of brief.audiences) {
      if (!isRecord(audience) || !str(audience.campaign)) continue;
      const campaign = str(audience.campaign);
      campaigns.set(campaign, campaigns.has(campaign) ? "" : str(audience.id));
    }
  }
  const segments = read("prospect-segment");
  const area = segments.get(slug);
  const focused = [...segments.values()].some(s => s.status === "focused" && s.briefHash === workspace?.version);
  const hold = locked ? "Workspace locked" : workspace?.paused ? "Project paused" : area?.briefHash && area.briefHash !== workspace?.version
    ? "Review segment against the current brief" : area && !["approved", "focused"].includes(str(area.status))
    ? "Segment " + str(area.status, "under review") : area && focused && area.status !== "focused" ? "Outside focus" : "";

  const companies = read("prospect-company");
  const firms = new Map<string, string>();
  for (const [domain, firm] of companies) {
    if (restricted(firm) || firm.domain !== domain || !assigned(firm) || (!direct(firm) && !links.companies.has(domain))) continue;
    const reason = firm.status === "excluded" ? "Excluded company" : firm.status === "relationship" ? "Existing relationship" : hold;
    firms.set(domain, reason);
    records.push({ kind: "companies", key: "company/" + domain, source: "Prospect company", companyId: domain,
      title: str(firm.name, domain), summary: str(firm.evidence), status: str(firm.status), hold: reason, fields: { Domain: domain } });
  }
  const crm = crmWork(db, product, slug, links, hold);
  for (const [id, company] of crm.companies) if (!companies.has(id)) records.push(company);
  const contacts = read("contact");
  const buyers = read("prospect-buyer");
  const names = new Map<string, string>();
  const holds = new Map<string, string>();
  for (const [id, person] of crm.people) {
    if (contacts.has(id)) continue;
    names.set(id, person.title);
    holds.set(id, person.hold || hold);
    records.push(person);
  }
  for (const [id, person] of contacts) {
    if (restricted(person) || crm.erased.has(id) || person.id !== id || !assigned(person)) continue;
    const buyer = buyers.get(id);
    const domain = str(buyer?.domain);
    if (buyer && (buyer.contactId !== id || !assigned(buyer) || restricted(buyer) || !firms.has(domain))) continue;
    if (!direct(person) && !buyer && !links.contacts.has(id) && !links.targets.has(str(person.targetId))) continue;
    names.set(id, str(person.name, id));
    holds.set(id, crm.suppressed.has(id) ? "Suppressed" : firms.get(domain) || str(person.hold) || crm.people.get(id)?.hold || hold);
  }
  const actions = read("action");
  const replies = read("reply");
  const order = replies.size ? messageOrder(db, product) : undefined;
  const messages = new Map<string, Message>();
  const deliveries = new Map<string, string>();
  const answered = new Map<string, number>();
  for (const [id, action] of actions) {
    if (restricted(action) || !assigned(action) || !isRecord(action.packet) || !isRecord(action.state)) continue;
    const packet = action.packet;
    const phase = str(action.state.phase);
    if (!assigned(packet) || restricted(packet) || str(packet.id, id) !== id || str(action.id, id) !== id) continue;
    if (!["Draft", "Approved", "Reserved", "Uncertain", "Confirmed"].includes(phase)) continue;
    if (!["message", "reply", "comment", "post"].includes(str(packet.kind, "message"))) continue;
    const contact = str(packet.contactId);
    const campaign = campaigns.get(str(packet.campaign));
    if ((campaign && campaign !== slug) || (action.contactId !== undefined && action.contactId !== contact)) continue;
    if (packet.targetId !== undefined && !links.targets.has(str(packet.targetId))) continue;
    if (packet.companyId !== undefined && !links.companies.has(str(packet.companyId)) && !firms.has(str(packet.companyId))) continue;
    if (contact ? !names.has(contact) : !direct(packet) && !direct(action) && campaign !== slug &&
      !str(packet.targetId) && !str(packet.companyId)) continue;
    const subject = str(packet.subject) || names.get(contact) || str(packet.campaign) || id;
    messages.set(id, { contact, subject, phase, packet, hold: str(action.hold) || str(packet.hold) });
    if (phase !== "Confirmed") continue;
    const fingerprint = str(action.fingerprint);
    if (fingerprint) deliveries.set(fingerprint, deliveries.has(fingerprint) ? "" : id);
    const parent = str(packet.parent);
    if (packet.kind === "reply" && parent && order) {
      answered.set(parent, Math.max(answered.get(parent) ?? 0, order("action", id, action.created)));
    }
  }
  function stop(id: string, reason: string) {
    const packet = actions.get(id)?.packet;
    if (isRecord(packet) && str(packet.contactId)) holds.set(str(packet.contactId), reason);
  }
  for (const optout of read("optout").values()) stop(str(optout.actionId), "Opted out");
  const evidence = read("inbox-message");
  const latest = new Map<string, { id: string; at: number; next: string }>();
  for (const [id, reply] of replies) {
    if (restricted(reply) || !assigned(reply) || reply.id !== id || reply.matched === false || !order) continue;
    const proof = evidence.get(id);
    const owned = reply.origin === "owner-export";
    const byProof = owned ? deliveries.get(str(proof?.scope)) : undefined;
    if (owned && proof && (proof.disputed || proof.uncredited || proof.matched !== true || !byProof)) continue;
    const delivery = str(reply.deliveryId) || byProof || str(reply.actionId);
    if (byProof && byProof !== delivery) continue;
    const type = str(reply.type);
    const stopped = ["stop", "bounce", "decline", "report", "minor"].includes(type) || reply.minorOptOut;
    if (stopped) stop(delivery, "Do not contact · " + type);
    const message = messages.get(delivery);
    if (reply.review || message?.phase !== "Confirmed" || !message.contact) continue;
    const root = messages.get(str(reply.actionId));
    if (root?.phase !== "Confirmed" || root.contact !== message.contact) continue;
    if (reply.contactId !== undefined && reply.contactId !== message.contact) continue;
    const at = num(reply.receivedAt) || num(reply.at);
    const position = order("reply", id, reply.at);
    const next = str(reply.nextStep);
    records.push({ kind: "replies", key: "reply/" + id, title: message.subject, source: "Reply classification",
      summary: type, status: reply.simulated ? "Simulated" : reply.human ? "Human" : "Automated",
      hold: holds.get(message.contact) || hold, fields: { Contact: names.get(message.contact) ?? "", Received: date(at) } });
    if (next && !stopped && reply.human && !reply.simulated && position >= (latest.get(delivery)?.at ?? 0)) {
      latest.set(delivery, { id, at: position, next });
    }
  }
  for (const [delivery, item] of latest) {
    const message = messages.get(delivery);
    if (!message || holds.get(message.contact) || message.hold || hold || (answered.has(delivery) && num(answered.get(delivery)) >= item.at)) continue;
    records.push({ kind: "next", key: "suggestion/" + item.id, source: "Reply suggestion",
      classification: "suggestion", title: item.next, status: "Suggested", summary: message.subject });
  }
  for (const [id, name] of names) {
    const person = contacts.get(id);
    if (!person) continue;
    const buyer = buyers.get(id);
    const reason = holds.get(id) || hold;
    records.push({ kind: "people", key: "contact/" + id, source: "Contact", title: name,
      status: str(person.stage), summary: [str(person.title) || str(person.role), str(person.company)].filter(Boolean).join(" · "),
      hold: reason, fields: { Role: str(buyer?.authority), Basis: str(person.basis) } });
    if (str(person.nextStep)) records.push({ kind: "next", key: "contact-next/" + id, source: "Contact next step",
      title: str(person.nextStep), summary: name, due: str(person.nextOn), hold: reason });
  }
  for (const [id, task] of read("prospect-followup")) {
    const name = names.get(id);
    if (!name || task.contactId !== id || !assigned(task) || restricted(task) || task.status !== "open") continue;
    records.push({ kind: "next", key: "followup/" + id, title: str(task.next), summary: name, source: "Prospect follow-up",
      status: str(task.status), owner: str(task.owner), due: str(task.due), hold: holds.get(id) || str(task.hold) || hold });
  }
  for (const [id, { contact, subject, phase, packet, hold: actionHold }] of messages) {
    const draft = phase === "Draft" || phase === "Approved";
    const reason = holds.get(contact) || actionHold || hold || (phase === "Uncertain" ? "Verify delivery before following up" : "");
    records.push({ kind: draft ? "drafts" : "plans", key: "action/" + id, source: "Outreach action",
      title: subject, summary: str(packet.body), status: phase, due: date(packet.dueAt), hold: reason,
      fields: { Contact: names.get(contact) ?? "", Campaign: str(packet.campaign), Channel: str(packet.channel) } });
  }
  return records;
}
