// spec/app/index.md, "Story: Browse the workspace"
import { createHash } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type { Dashboard } from "../src/console/library.ts";
import { isRecord, num, str, strList } from "./ledger-reader.ts";
import type { SegmentRecord } from "./segment-records.ts";

type Segment = Dashboard["segments"][number];
type Data = Record<string, unknown>;
type Entry = { data: Data; section: string; angle: string; assigned: string[]; item: SegmentRecord };

const ids = (...values: unknown[]) => values.flatMap(v => Array.isArray(v) ? strList(v) : [str(v)]).filter(Boolean);
const targetIds = (d: Data) => ids(d.target_id, d.targetId, d.target_ids, d.targetIds);
const planIds = (d: Data) => ids(d.plan_id, d.planId, d.plan_ids, d.planIds);
const steps = (d: Data) => str(d.next_step) || str(d.nextStep);

function restrictions(data: Data) {
  const holds = Array.isArray(data.holds) ? data.holds.map((h: unknown) => isRecord(h) ? str(h.code, "On hold") : str(h)) : [];
  return ids(data.delivery_hold, holds, data.restriction, data.outreach_hold, data["Contact hold"], data.Disposition,
    data.call_status === "do_not_call" ? "Do not call" : "").join(" · ");
}

export function researchMatch(segment: Segment, angle: string, title: string, data: unknown) {
  if (!isRecord(data) || angle !== segment.angle) return false;
  const query = segment.query.trim().toLowerCase();
  if (!query) return segment.slug === angle || segment.slug === "research-" + angle;
  return title.toLowerCase().includes(query) || Object.entries(data).some(([key, value]) =>
    !["angle", "source_file", "sourceFile", "source_line", "source_row"].includes(key)
      && value != null && (typeof value === "string" ? value : JSON.stringify(value)).toLowerCase().includes(query));
}

function entries(db: DatabaseSync, product: string, segment: Segment, known: readonly string[]) {
  const query = segment.query.trim().toLowerCase();
  const fts = [...query].length >= 3 && db.prepare("SELECT 1 FROM idx.sqlite_schema WHERE type='table' AND name='search'").get();
  const match = fts ? "r.id IN (SELECT rowid FROM idx.search WHERE body MATCH ?)" : "1";
  const args = fts ? ['"' + query.replaceAll('"', '""') + '"', product] : [product];
  const rows = db.prepare(`SELECT r.*, l.content, ${match} AS hit
    FROM idx.records r JOIN project_library l USING(id,section,path,source,title,digest)
    WHERE l.product=? AND l.format='json' AND r.kind IN ('target','outreach')
      AND (r.kind='outreach' OR hit OR instr(CAST(l.content AS TEXT), '"segment')>0)
    ORDER BY r.id`).iterate(...args);
  const targets: Entry[] = [];
  const plans: Entry[] = [];
  const decoder = new TextDecoder("utf-8", { fatal: true });
  for (const row of rows) {
    if (!(row.content instanceof Uint8Array) || createHash("sha256").update(row.content).digest("hex") !== row.digest) continue;
    let data: unknown;
    let body: string;
    try {
      body = decoder.decode(row.content);
      data = JSON.parse(body);
    } catch {
      continue;
    }
    if (!isRecord(data)) continue;
    const assigned = ids(data.segment_id, data.segmentId, data.segment_ids, data.segmentIds);
    if (!assigned.length) assigned.push(...ids(data.segment, data.segments).filter(s => known.includes(s)));
    const target = row.kind === "target";
    const searchText = [row.section, row.source, row.path, row.title, body].join("\n");
    if (target && (assigned.length ? !assigned.includes(segment.slug)
      : !researchMatch(segment, str(row.angle), str(row.title), data))) continue;
    const profile = isRecord(data.profile) ? data.profile : {};
    const priority = isRecord(data.priority) ? data.priority : {};
    const item: SegmentRecord = {
      key: "library:" + String(row.id), libraryId: num(row.id), title: str(row.title), source: str(row.section), searchText,
      kind: target ? "targets" : "plans", status: str(row.status), due: str(row.due), owner: str(row.owner),
      summary: target ? str(data.why) || str(priority.reason) || str(profile.why) || str(profile.need) || str(data.description) || str(data.next_action)
        : str(data.ask) || str(data.campaign) || str(data.why_now),
      priority: str(row.priority), flagged: num(row.flagged), ir: num(row.ir), hold: restrictions(data),
      dependency: str(data.depends_on) || str(data.review_decision), template: str(data.template),
      companyId: str(data.company_id) || str(data.companyId),
      contactIds: ids(data.contact_id, data.contactId, data.contact_ids, data.contactIds),
      digest: str(row.digest), identity: [str(row.section), str(row.source), str(row.path), str(row.title)],
      targetId: targetIds(data)[0] || (target ? str(data.id) : ""),
    };
    (target ? targets : plans).push({ item, data, assigned, section: str(row.section), angle: str(row.angle) });
  }
  return { targets, plans };
}

function listed(d: Data) {
  return str(d.extra).split("|").flatMap(part => {
    const reference = /^\s*Already listed:\s*(.*)$/iu.exec(part);
    return reference?.[1].match(/\b[\w.-]+\b/gu) ?? [];
  });
}

function sameAccount(target: Entry, plan: Entry) {
  const company = target.item.companyId;
  if (!company || company !== plan.item.companyId) return false;
  const memberships = ids(plan.data.pipeline_memberships);
  if (memberships.length ? !memberships.includes(target.section) : plan.angle !== target.angle) return false;
  return plan.item.contactIds?.some(id => target.item.contactIds?.includes(id));
}

export function indexedWork(db: DatabaseSync, product: string, segment: Segment, knownSlugs: readonly string[] = [segment.slug]): SegmentRecord[] {
  const { targets, plans } = entries(db, product, segment, knownSlugs);
  const result: SegmentRecord[] = [];
  const links = new Set<string>();
  const references = new Set<string>();
  const selected = new Set<string>();
  for (const { item, data } of targets) {
    result.push(item);
    for (const key of ids(data.id, ...targetIds(data))) selected.add(key);
    for (const key of planIds(data)) links.add(key);
    for (const key of listed(data)) references.add(key);
    const action = str(data.next_action) || str(data.engage);
    if (steps(data)) result.push({ ...item, kind: "next", key: item.key + ":next", summary: steps(data) });
    else if (action && action !== "None") result.push({
      ...item, kind: "next", key: item.key + ":suggestion", summary: action, classification: "suggestion",
    });
  }
  const counts = new Map<string, number>();
  for (const { data } of plans) {
    const id = str(data.id);
    if (id) counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  for (const plan of plans) {
    const { data, item } = plan;
    const id = str(data.id);
    const referenced = counts.get(id) === 1 && references.has(id);
    if (plan.assigned.length ? !plan.assigned.includes(segment.slug) : !referenced && !targetIds(data).some(key => selected.has(key))
      && !ids(id, ...planIds(data)).some(key => links.has(key)) && !targets.some(t => sameAccount(t, plan))) continue;
    if (referenced) {
      item.source = "Referenced plan · " + id;
      item.fields = { Link: "Referenced in target notes" };
    }
    result.push(item);
    if (item.template) result.push({
      ...item, kind: "drafts", key: item.key + ":template", summary: item.template, classification: "template",
    });
    if (str(data.gmail_draft_id)) result.push({
      ...item, kind: "drafts", key: item.key + ":reference", classification: "reference",
      summary: "Gmail draft referenced. Message contents are unavailable.",
    });
    if (steps(data)) result.push({ ...item, kind: "next", key: item.key + ":next", summary: steps(data) });
  }
  return result;
}
