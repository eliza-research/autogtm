// spec/app/index.md, "Story: Browse the workspace"
import { createHash } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type { Dashboard, Review, SegmentGroup } from "../src/console/library.ts";
import { decisionReader, tally } from "./prospect-decisions.ts";
import { ledgerWork } from "./segment-ledger.ts";
import { indexedWork, researchMatch } from "./segment-library.ts";

export interface SegmentRecord {
  kind: SegmentGroup;
  key: string;
  title: string;
  summary: string;
  source: string;
  status?: string;
  due?: string;
  owner?: string;
  hold?: string;
  fields?: Record<string, string>;
  priority?: string;
  flagged?: number;
  ir?: number;
  template?: string;
  dependency?: string;
  libraryId?: number;
  classification?: "suggestion" | "template" | "reference";
  companyId?: string;
  contactIds?: string[];
  targetId?: string;
  searchText?: string;
  identity?: string[];
  digest?: string;
  review?: Review;
}

type Segment = Dashboard["segments"][number];

function targetList(db: DatabaseSync, product: string, segment: Segment): SegmentRecord[] {
  const rows = db.prepare(`SELECT key, data, json_extract(data,'$.name') AS name, json_extract(data,'$.why') AS why,
      json_extract(data,'$.engage') AS engage, json_extract(data,'$.priorityTier') AS priority,
      json_extract(data,'$.unverified') AS unverified, json_extract(data,'$.sourceFile') AS file,
      coalesce(json_extract(data,'$.segmentId'), json_extract(data,'$.segment_id'),json_extract(data,'$.segment')) AS assignment,
      coalesce(nullif(json_extract(data,'$.company_id'),''), json_extract(data,'$.companyId')) AS company,
      coalesce(json_extract(data,'$.angle'),'') AS angle
    FROM documents WHERE scope=? AND collection='target-list' AND version=1
      AND (assignment=? OR (assignment IS NULL AND (angle=? OR (?!='' AND angle=?)))) ORDER BY key`)
    .all(product, segment.slug, segment.slug, segment.angle, segment.angle);
  const result: SegmentRecord[] = [];
  for (const row of rows) {
    const raw = String(row.data);
    if (!row.assignment && !researchMatch(segment, String(row.angle), String(row.name ?? ""), JSON.parse(raw))) continue;
    const target: SegmentRecord = {
      kind: "targets", key: String(row.key), digest: createHash("sha256").update(raw).digest("hex"),
      identity: ["target-list", String(row.key)], companyId: String(row.company ?? ""), targetId: String(row.key), title: String(row.name ?? row.key),
      source: String(row.file || "Target research"), summary: String(row.why ?? ""), searchText: raw,
      priority: row.priority === "none" ? "" : String(row.priority ?? ""), flagged: row.unverified ? 1 : 0,
      fields: { Reason: String(row.why ?? ""), Verification: String(row.unverified ?? ""), Suggestion: String(row.engage ?? "") },
    };
    result.push(target);
    if (row.engage) result.push({ ...target, kind: "next", classification: "suggestion",
      summary: String(row.engage), status: "Suggested", searchText: "" });
  }
  return result;
}

const label = { targets: "Target research", companies: "Companies", people: "People", plans: "Plans",
  drafts: "Drafts", replies: "Replies", next: "Next steps" };
const priority = (p = "") => ["P0", "P1", "P2", "P3"].includes(p) ? Number(p[1]) : !p || p === "Unranked" ? 5 : 4;
const order = (a: SegmentRecord, b: SegmentRecord) => {
  if (a.kind === "targets") return priority(a.priority) - priority(b.priority) || (a.flagged ?? 0) - (b.flagged ?? 0);
  return Number(a.classification === "suggestion") - Number(b.classification === "suggestion")
    || (a.due || "~").localeCompare(b.due || "~") || a.title.localeCompare(b.title);
};

function selected(row: SegmentRecord, params: URLSearchParams, needle: string) {
  for (const field of ["priority", "owner", "status"] as const) {
    const value = params.get(field);
    if (value && row[field] !== value) return false;
  }
  const decision = params.get("decision");
  if (decision && row.review && row.review.decision !== decision) return false;
  const verification = params.get("verification");
  const review = params.get("review");
  if (verification && (verification === "flagged") !== Boolean(row.flagged)) return false;
  if (review && (review === "ir") !== Boolean(row.ir)) return false;
  return !needle || [row.searchText, row.title, row.summary, row.source, row.status, row.owner,
    row.hold, row.due, row.template, row.dependency, ...Object.values(row.fields ?? {})]
    .some(field => field?.toLowerCase().includes(needle));
}

function preview(row: SegmentRecord, ordinal: number) {
  const { title, summary, source, status = "", owner = "", due = "", hold = "", template = "",
    dependency = "", flagged = 0, ir = 0, priority: tier = "" } = row;
  const classification = row.classification === "suggestion" ? "Suggested action" : row.classification === "template"
    ? "Template" : row.classification === "reference" ? "Draft reference" : source;
  const inline = row.kind === "targets" && !row.libraryId && row.searchText ? row.searchText
    : JSON.stringify(Object.fromEntries(Object.entries({
      Source: source, Summary: summary, Status: status, Owner: owner, Due: due, Hold: hold, Template: template,
      Dependency: dependency, ...row.fields,
    }).filter(([, value]) => value)));
  return {
    id: row.libraryId ?? -ordinal, title, section: label[row.kind], source: classification, path: row.key,
    format: "json", bytes: Buffer.byteLength(inline), digest: createHash("sha256").update(inline).digest("hex"),
    inline: row.libraryId ? undefined : inline,
    review: row.review,
    detail: { angle: "", priority: tier, flagged, status, owner, due, ir, summary, template, hold, dependency },
  };
}

export function segmentPage(db: DatabaseSync, product: string, segments: Dashboard["segments"],
  params: URLSearchParams, indexed: boolean, size: number, offset: number) {
  const slug = params.get("segment");
  const segment = segments.find(item => item.slug === slug);
  if (!segment || segments.filter(item => item.slug === slug).length !== 1) {
    return { product, total: 0, items: [], segmentMissing: true };
  }
  const records = indexed ? indexedWork(db, product, segment, segments.map(item => item.slug))
    : targetList(db, product, segment);
  const targets = records.filter(row => row.kind === "targets");
  const decide = decisionReader(db, product);
  for (const target of targets) {
    const { identity = [], digest = "", companyId = "", libraryId, key } = target;
    target.review = { record: libraryId ? "library/" + libraryId : "target-list/" + key, digest, decision: decide(identity, digest, companyId) };
  }
  const contactCompanies = new Map<string, Set<string>>();
  for (const target of targets) {
    if (!target.companyId) continue;
    for (const contact of target.contactIds ?? []) {
      const companies = contactCompanies.get(contact) ?? new Set<string>();
      companies.add(target.companyId);
      contactCompanies.set(contact, companies);
    }
  }
  records.push(...ledgerWork(db, product, segment.slug, {
    contactCompanies,
    companies: new Set(targets.flatMap(row => row.companyId ? [row.companyId] : [])),
    contacts: new Set(targets.flatMap(row => row.contactIds ?? [])),
    targets: new Set(targets.flatMap(row => row.targetId ? [row.targetId] : [])),
  }));
  const counts = { targets: 0, companies: 0, people: 0, plans: 0, drafts: 0, replies: 0, next: 0 };
  let templates = 0, references = 0, suggestions = 0;
  for (const row of records) {
    counts[row.kind]++;
    if (row.classification === "template") templates++;
    if (row.classification === "reference") references++;
    if (row.classification === "suggestion") suggestions++;
  }
  const options: SegmentGroup[] = params.get("step") === "targets"
    ? ["targets", "companies", "people"] : ["plans", "drafts", "replies", "next"];
  const group = options.find(key => key === params.get("group")) ?? options.find(key => counts[key]) ?? options[0];
  const scope = { slug, group, counts, templates, references, suggestions };
  const needle = params.get("q")?.trim().toLowerCase() ?? "";
  const rows = records.filter(row => row.kind === group && selected(row, params, needle)).sort(order);
  const decisions = group === "targets" ? tally(targets.flatMap(row => row.review ? [row.review.decision] : [])) : undefined;
  return { product, scope, decisions, total: rows.length, items: rows.slice(offset, offset + size)
    .map((row, i) => preview(row, offset + i + 1)) };
}
