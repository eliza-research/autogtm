// spec/app/index.md, "Story: Browse the workspace"
import { lstatSync } from "node:fs";
import type { DatabaseSync } from "node:sqlite";
import { Schema as S } from "effect";
import { dashboardConfig } from "../src/console/library.ts";
import type { TargetDecisions } from "./prospect-decisions.ts";

const configFrom = S.decodeUnknownSync(S.fromJsonString(dashboardConfig));

export function projectIndex(db: DatabaseSync, path: string, product: string) {
  const file = path + "." + product + ".workspace.sqlite";
  if (!lstatSync(file, { throwIfNoEntry: false })?.isFile()) return undefined;
  try {
    db.prepare("ATTACH DATABASE ? AS idx").run(file);
    const row = db.prepare("SELECT config FROM idx.workspace WHERE product=?").get(product);
    if (!row) return null;
    const format = db.prepare("SELECT 1 FROM pragma_table_info('records','idx') WHERE name='format'").get()
      ? "l.format=r.format" : "(r.kind='file' OR l.format='json')";
    const valid = db.prepare(`SELECT count(*) = (SELECT count(*) FROM idx.records)
      AND count(r.id) = count(*) AS current
      FROM project_library l LEFT JOIN idx.records r
        ON l.id=r.id AND l.digest=r.digest AND l.section=r.section AND l.source=r.source
        AND l.path=r.path AND l.title=r.title AND ${format}
      WHERE l.product=?`).get(product);
    if (!valid?.current) return null;
    const config = configFrom(row.config);
    const choices = (key: "owner" | "priority" | "status") =>
      db.prepare("SELECT DISTINCT " + key + " AS choice FROM idx.records WHERE kind=? AND " + key + " != '' ORDER BY 1")
        .all(key === "priority" ? "target" : "outreach").map(r => String(r.choice));
    return {
      ...config,
      sources: db.prepare(`SELECT id, path FROM idx.records
        WHERE section IN ('Start here','Project files') ORDER BY path`).all(),
      angles: db.prepare(`SELECT angle, sum(kind='target') AS targets, sum(kind='outreach') AS outreach
        FROM idx.records WHERE kind IN ('target','outreach') GROUP BY angle ORDER BY angle`).all(),
      ...db.prepare(`SELECT total(flagged) AS flagged, total(ir) AS ir, total(status='parked') AS parked
        FROM idx.records`).get(),
      owners: choices("owner"), statuses: choices("status"), priorities: choices("priority"),
    };
  } catch {
    return null;
  }
}

export function workspaceFilters(params: URLSearchParams, conditions: string[], bindings: string[], decisions?: TargetDecisions) {
  const step = params.get("step");
  if (step !== "targets" && step !== "outreach") return "id";
  const targets = step === "targets";
  conditions.push(targets ? "kind='target'" : "kind='outreach'");
  for (const key of targets ? ["angle", "priority"] : ["angle", "owner", "status"]) {
    const value = params.get(key);
    if (value) {
      conditions.push(key + "=?");
      bindings.push(value);
    }
  }
  if (targets) {
    if (params.get("verification") === "flagged") conditions.push("flagged=1");
    if (params.get("verification") === "clear") conditions.push("flagged=0");
    const decision = params.get("decision");
    if (decisions && decision) {
      conditions.push("id IN (SELECT value FROM json_each(?))");
      bindings.push(decisions.matching(decision));
    }
    return (decisions ? "segment_rank(id), " : "") + "CASE priority WHEN 'P0' THEN 0 WHEN 'P1' THEN 1 WHEN 'P2' THEN 2 WHEN 'P3' THEN 3 WHEN '' THEN 6 WHEN 'Unranked' THEN 6 ELSE 4 END, flagged, id";
  }
  if (params.get("review") === "ir") conditions.push("ir=1");
  if (params.get("review") === "other") conditions.push("ir=0");
  return "due='', due, id";
}

export function workspaceDetails(db: DatabaseSync, product: string, ids: number[]) {
  const results = new Map<number, Record<string, unknown>>();
  if (!ids.length) return results;
  const rows = db.prepare(`SELECT r.id, angle, priority, flagged, status, owner, due, ir,
      coalesce(json_extract(l.content, '$.ask'), json_extract(l.content, '$.why'),
        nullif(json_extract(l.content, '$.priority.reason'), ''), nullif(json_extract(l.content, '$.profile.why'), ''),
        nullif(json_extract(l.content, '$.profile.need'), ''), nullif(json_extract(l.content, '$.description'), ''),
        json_extract(l.content, '$.next_action'),json_extract(l.content, '$.campaign'),'') AS summary,
      coalesce(json_extract(l.content, '$.depends_on'), json_extract(l.content, '$.review_decision'), '') AS dependency,
      coalesce(json_extract(l.content, '$.template'), '') AS template,
      coalesce(nullif(json_extract(l.content, '$.delivery_hold'),''),
        CASE WHEN json_array_length(l.content, '$.holds') > 0 THEN 'On hold · Check the record before proceeding' END,
        json_extract(l.content, '$.restriction'),json_extract(l.content, '$.outreach_hold'), '') AS hold
    FROM idx.records r JOIN project_library l ON l.id=r.id AND l.product=?
    WHERE r.id IN (SELECT value FROM json_each(?)) AND r.kind IN ('target','outreach')
      AND l.format='json' AND json_valid(CAST(l.content AS TEXT))`).all(product, JSON.stringify(ids));
  for (const { id, ...detail } of rows) results.set(Number(id), detail);
  return results;
}
