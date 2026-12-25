// spec/app/index.md, "Story: Browse the workspace"
// spec/app/index.md, "Show each prospect's current decision"
import { createHash } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { Schema as S } from "effect";
import { prospectShown } from "../gen/app.ts";
import { decisions, type Dashboard, type Decision, type Review } from "../src/console/library.ts";
import { isRecord, str, strList } from "./ledger-reader.ts";

const readDecision = S.decodeUnknownSync(S.Literals(decisions));
const contentDigest = (content: string) => createHash("sha256").update(content).digest("hex");

export function decisionReader(db: DatabaseSync, product: string) {
  const reviews = new Map<string, Record<string, unknown>>();
  const companies = new Map<string, Record<string, unknown>>();
  for (const row of db.prepare(`SELECT collection,key,data FROM documents WHERE scope=? AND version=1
    AND collection IN ('prospect-review','prospect-company')`).iterate(product)) {
    const doc: unknown = JSON.parse(str(row.data));
    if (isRecord(doc)) (row.collection === "prospect-review" ? reviews : companies).set(str(row.key), doc);
  }
  return (identity: readonly string[], digest: string, company: string): Decision => {
    const review = reviews.get(contentDigest(JSON.stringify(identity)));
    const linked = companies.get(company);
    return readDecision(prospectShown(str(linked?.status), linked?.skipped === true,
      str(review?.decision, "pending"), strList(review?.digests).includes(digest)));
  };
}

export function tally(values: Iterable<Decision>) {
  const counts = { pending: 0, approved: 0, skipped: 0, excluded: 0, relationship: 0 };
  for (const value of values) counts[value]++;
  return counts;
}

export function targetDecisions(db: DatabaseSync, product: string, segments: Dashboard["segments"], indexed: boolean) {
  const decide = decisionReader(db, product);
  const field = (name: string) => `coalesce(json_extract(body,'$.${name}'),'')`;
  const links = `${field("company_id")} AS company_id, ${field("companyId")} AS companyId,
    ${field("segment_id")} AS segment_id, ${field("segmentId")} AS segmentId, ${field("segment")} AS segment`;
  const rows = db.prepare(indexed ? `SELECT id,section,source,path,title,digest,'' AS data,${links} FROM (
      SELECT l.id,l.section,l.source,l.path,l.title,l.digest,
        CASE WHEN json_valid(CAST(l.content AS TEXT)) THEN CAST(l.content AS TEXT) ELSE '{}' END AS body
      FROM project_library l JOIN idx.records r USING(id) WHERE l.product=? AND r.kind='target')`
    : `SELECT id,'' AS section,source,path,'' AS title,'' AS digest,body AS data,${links} FROM (
      SELECT -rowid AS id,collection AS source,key AS path,data AS body
      FROM documents WHERE scope=? AND collection='target-list' AND version=1 AND json_valid(data))`).iterate(product);
  const targets = new Map<number, { review: Review; segment: string }>();
  const rank = new Map<number, number>();
  for (const row of rows) {
    const id = Number(row.id);
    const digest = str(row.digest) || contentDigest(str(row.data));
    const identity = (indexed ? [row.section, row.source, row.path, row.title] : [row.source, row.path]).map(value => str(value));
    const assigned = [row.segment_id, row.segmentId, row.segment].map(value => str(value)).find(Boolean);
    const position = segments.findIndex(segment => segment.slug === assigned);
    rank.set(id, position < 0 ? segments.length : position);
    targets.set(id, { segment: segments[position]?.name ?? "", review: {
      record: indexed ? "library/" + id : "target-list/" + str(row.path), digest,
      decision: decide(identity, digest, str(row.company_id) || str(row.companyId)),
    } });
  }
  db.function("segment_rank", { directOnly: true, deterministic: true }, id => rank.get(Number(id)) ?? segments.length);
  return {
    counts: tally([...targets.values()].map(target => target.review.decision)),
    matching: (decision: string) => JSON.stringify([...targets].flatMap(([id, target]) => target.review.decision === decision ? [id] : [])),
    annotate: <T extends { id: unknown; detail?: object }>(item: T) => {
      const target = targets.get(Number(item.id));
      return target ? { ...item, review: target.review, detail: item.detail && { ...item.detail, segment: target.segment } } : item;
    },
  };
}

export type TargetDecisions = ReturnType<typeof targetDecisions>;
