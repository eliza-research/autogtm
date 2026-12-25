// spec/app/index.md, "Story: Browse the workspace"
import type { DatabaseSync } from "node:sqlite";
import { readCrmStops } from "./gojiberry-reader.ts";
import { str } from "./ledger-reader.ts";
import type { SegmentRecord } from "./segment-records.ts";

export interface SegmentLinks {
  companies: Set<string>;
  contacts: Set<string>;
  targets: Set<string>;
  contactCompanies: Map<string, Set<string>>;
}

export function crmWork(db: DatabaseSync, product: string, slug: string, links: SegmentLinks, hold: string) {
  const companies = new Map<string, SegmentRecord>();
  const people = new Map<string, SegmentRecord>();
  const { erased, suppressed } = readCrmStops(db, product);
  const result = { companies, people, erased, suppressed };
  if (!links.companies.size) return result;
  const rows = db.prepare(`SELECT key, json_extract(data,'$.data.name') AS name
    FROM documents WHERE scope=? AND collection='crm-company' AND version=1
    AND key IN (SELECT value FROM json_each(?)) AND key=json_extract(data,'$.id') AND key=json_extract(data,'$.data.id')
    AND NOT coalesce(json_extract(data,'$.erased'),0) AND NOT coalesce(json_extract(data,'$.data.erased'),0)
    AND NOT coalesce(json_extract(data,'$.data.blocked'),0)
    AND coalesce(json_extract(data,'$.data.segment_id'),?)=? AND coalesce(json_extract(data,'$.data.segmentId'),?)=?`)
    .iterate(product, JSON.stringify([...links.companies]), slug, slug, slug, slug);
  for (const row of rows) {
    const companyId = str(row.key), title = str(row.name).trim();
    if (title) companies.set(companyId, { kind: "companies", key: "crm-company/" + companyId, source: "CRM company",
      companyId, title, summary: "", hold });
  }
  if (!links.contactCompanies.size) return result;
  const contacts = db.prepare(`SELECT json_extract(p.data,'$.id') AS id, json_extract(p.data,'$.data.company_id') AS company,
      json_extract(p.data,'$.data.name') AS name, json_extract(p.data,'$.data.title') AS title,
      json_extract(p.data,'$.data.call_status')='do_not_call' AS noCall,
      json_extract(p.data,'$.data.review_decision') IN ('hold','skip') AS review,
      length(json_extract(p.data,'$.data.restriction')) AS restricted, json_array_length(p.data,'$.data.holds') AS held,
      count(*) OVER (PARTITION BY json_extract(p.data,'$.id')) AS copies
    FROM documents p WHERE p.scope=? AND p.collection='crm-contact' AND p.version=1
      AND json_extract(p.data,'$.id') IN (SELECT value FROM json_each(?))
      AND json_extract(p.data,'$.id')=json_extract(p.data,'$.data.id')
      AND NOT EXISTS (SELECT 1 FROM documents f WHERE f.scope=p.scope AND f.collection='crm-forgotten'
        AND f.key IN (p.key,json_extract(p.data,'$.id')))
      AND NOT coalesce(json_extract(p.data,'$.erased'),0) AND NOT coalesce(json_extract(p.data,'$.data.erased'),0)
      AND NOT coalesce(json_extract(p.data,'$.data.blocked'),0) AND NOT coalesce(json_extract(p.data,'$.data.minor'),0)
      AND coalesce(json_extract(p.data,'$.data.segment_id'),?)=? AND coalesce(json_extract(p.data,'$.data.segmentId'),?)=?`)
    .iterate(product, JSON.stringify([...links.contacts]), slug, slug, slug, slug);
  for (const row of contacts) {
    const id = str(row.id), name = str(row.name).trim(), companyId = str(row.company);
    const company = companies.get(companyId);
    if (!name || row.copies !== 1 || erased.has(id) || !company || !links.contactCompanies.get(id)?.has(companyId)) continue;
    const reasons = [hold, suppressed.has(id) && "Suppressed", row.noCall && "Do not call", row.restricted && "Restricted",
      (row.review || row.held) && "Review required"].filter(Boolean);
    people.set(id, { kind: "people", key: "crm-contact/" + id, source: "CRM contact", title: name,
      summary: [str(row.title), company.title].filter(Boolean).join(" · "), hold: reasons.join(" · ") });
  }
  return result;
}
