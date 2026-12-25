// spec/app/index.md, "Story: Browse the workspace"
import { createHash } from "node:crypto";
import { lstatSync, readFileSync } from "node:fs";
import type { DatabaseSync } from "node:sqlite";
import { Schema as S } from "effect";
import { dashboardConfig, type Dashboard } from "../src/console/library.ts";
import type { TargetDecisions } from "./prospect-decisions.ts";
import { workspaceFilters } from "./workspace-index.ts";

const profile = S.decodeUnknownSync(S.fromJsonString(S.Struct({ product: S.String, config: dashboardConfig })));
const text = S.optionalKey(S.String);
const briefFrom = S.decodeUnknownSync(S.fromJsonString(S.Struct({
  audience: text,
  audiences: S.optionalKey(S.Array(S.Struct({ id: S.String, audience: S.String, hypothesis: text, successMetric: text }))),
})));
const segmentFrom = S.decodeUnknownSync(S.fromJsonString(S.Struct({
  id: S.String, name: S.String, problem: S.String, roles: S.Array(S.String), pitch: S.String, evidence: S.String,
  status: S.String, reviewer: text,
})));

export const nativeRows = `SELECT -rowid AS id, collection AS source, key AS path, data,
  CASE collection WHEN 'target-list' THEN 'Target research' WHEN 'prospect-company' THEN 'Companies'
    WHEN 'prospect-segment' THEN 'Segments' ELSE 'Follow-ups' END AS section,
  CASE collection WHEN 'prospect-followup' THEN 'outreach' WHEN 'prospect-segment' THEN 'file' ELSE 'target' END AS kind,
  coalesce(json_extract(data,'$.name'),json_extract(data,'$.next'),key) AS title,
  coalesce(json_extract(data,'$.angle'),json_extract(data,'$.segment'),'') AS angle,
  coalesce(nullif(json_extract(data,'$.priorityTier'),'none'),'') AS priority,
  length(trim(coalesce(json_extract(data,'$.unverified'),'')))>0 AS flagged,
  coalesce(json_extract(data,'$.owner'),'') AS owner, coalesce(json_extract(data,'$.status'),'') AS status,
  coalesce(json_extract(data,'$.due'),'') AS due, 0 AS ir,
  coalesce(json_extract(data,'$.why'),json_extract(data,'$.evidence'),json_extract(data,'$.next'),'') AS summary
  FROM documents WHERE scope=? AND version=1
    AND collection IN ('target-list','prospect-company','prospect-segment','prospect-followup')`;

export function nativeSections(db: DatabaseSync, product: string) {
  return db.prepare(`SELECT section,count(*) AS total FROM (${nativeRows}) GROUP BY section`)
    .all(product).map(row => ({ section: String(row.section), total: Number(row.total) }));
}

function defaultConfig(db: DatabaseSync, product: string, angles: string[]) {
  const row = db.prepare(`SELECT json_extract(data,'$.brief') AS brief FROM documents
    WHERE scope='workspace' AND collection='product' AND key=? AND version=1`).get(product);
  const brief = briefFrom(row?.brief);
  const roles = db.prepare(`SELECT data FROM documents WHERE scope=? AND collection='prospect-segment'
    AND version=1 ORDER BY key`).all(product).map(item => segmentFrom(item.data));
  const base = {
    owner: "Unassigned", query: "", sources: [],
    gap: "Confirm how often this problem occurs and how people solve it today.",
    experiment: "Test saving the last task so people can pick it up on their next visit.",
    measure: "How many first-time users repeat the task within a week?",
  };
  const segments: Dashboard["segments"][number][] = roles.map(s => ({
    ...base, slug: s.id, angle: s.id, name: s.name, target: s.roles.join(", "), fit: s.status,
    rationale: [s.problem, s.evidence].join(" "), owner: s.reviewer || base.owner,
  }));
  for (const a of brief.audiences ?? []) {
    if (!segments.some(s => s.slug === a.id)) segments.push({
      ...base, slug: a.id, name: a.id.replaceAll("-", " "), target: a.audience, fit: "Brief hypothesis",
      angle: angles.includes(a.id) ? a.id : "", rationale: a.hypothesis || a.audience, measure: a.successMetric || base.measure,
    });
  }
  if (!segments.length && brief.audience?.trim()) segments.push({
    ...base, slug: "audience", name: "Audience from the brief", target: brief.audience, fit: "Needs evaluation",
    angle: "", rationale: brief.audience,
  });
  for (const angle of angles) {
    if (angle && !segments.some(s => s.angle === angle)) segments.push({
      ...base, slug: "research-" + angle, name: angle.replaceAll("-", " "), angle, fit: "Research only",
      rationale: "This group appears in the project's research. Product fit still needs evidence.",
      target: brief.audience || angle,
    });
  }
  return {
    segments, asOf: "", resources: { fit: [], targets: [], outreach: [] },
    notes: {
      fit: "Based on the project brief and prospect research. Repeat-use tests are suggestions.",
      targets: "Research only. Check fit, existing relationships and contact permissions before shortlisting.",
      outreach: "Review follow-ups and holds with the owner. This view cannot send messages.",
    },
  };
}

export function standardDashboard(db: DatabaseSync, path: string, product: string, imported: boolean) {
  const angles = db.prepare(`SELECT angle,sum(kind='target') AS targets,sum(kind='outreach') AS outreach,
      sum(flagged) AS flags FROM (${nativeRows}) WHERE kind!='file' GROUP BY angle ORDER BY angle`).all(product);
  const options = (key: "owner" | "status" | "priority") => db.prepare(`SELECT DISTINCT ${key} AS value
    FROM (${nativeRows}) WHERE kind=? AND ${key}!='' ORDER BY 1`).all(product, key === "priority" ? "target" : "outreach")
    .map(row => String(row.value));
  let config: typeof dashboardConfig.Type | undefined;
  const file = path + "." + product + ".workspace.json";
  if (lstatSync(file, { throwIfNoEntry: false })?.isFile()) {
    try {
      const saved = profile(readFileSync(file, "utf8"));
      if (saved.product === product) config = saved.config;
    } catch {
      config = undefined;
    }
  }
  const sources = imported ? db.prepare(`SELECT id,path FROM project_library WHERE product=?
    AND section IN ('Start here','Project files') ORDER BY path`).all(product) : [];
  const defaults = defaultConfig(db, product, angles.map(row => String(row.angle)));
  const files = (pattern: RegExp) => sources.map(s => String(s.path)).filter(name => pattern.test(name));
  return {
    ...config ?? { ...defaults, resources: {
      fit: files(/brief|positioning|market|strateg|segment|use.case/iu),
      targets: files(/prospect|target|customer|accounts|discovery/iu),
      outreach: files(/outreach|template|draft|campaign|follow.up/iu),
    } },
    sources, angles, priorities: options("priority"), owners: options("owner"), statuses: options("status"),
    flagged: angles.reduce((n, row) => n + Number(row.flags), 0), parked: 0, ir: 0,
  };
}

export function nativePage(db: DatabaseSync, product: string, params: URLSearchParams, size: number, offset: number, decisions?: TargetDecisions) {
  const conditions = ["1"];
  const bindings = [product];
  const order = workspaceFilters(params, conditions, bindings, decisions);
  const section = params.get("section");
  if (section) {
    conditions.push("section=?");
    bindings.push(section);
  }
  if (params.get("q")?.trim()) conditions.push("(library_contains(section) OR library_contains(path) OR library_contains(source) OR library_contains(data))");
  const rows = db.prepare(`WITH entries AS (${nativeRows}), matches AS MATERIALIZED (
    SELECT id,row_number() OVER (ORDER BY ${order}) AS position FROM entries WHERE ${conditions.join(" AND ")}
    ), page AS (SELECT * FROM matches ORDER BY position LIMIT ? OFFSET ?)
    SELECT total, entries.* FROM (SELECT count(*) AS total FROM matches) LEFT JOIN page ON true
    LEFT JOIN entries USING(id) ORDER BY position`).all(...bindings, size, offset);
  const items = rows.filter(row => row.id !== null).map(row => {
    const { id, source, path, title, section: group, angle, priority, flagged, owner, status, due, ir, summary } = row;
    const inline = String(row.data);
    return {
      id, source, path, title, section: group, format: "json", inline,
      digest: createHash("sha256").update(inline).digest("hex"), bytes: Buffer.byteLength(inline),
      detail: row.kind === "file" ? undefined : { angle, priority, flagged, owner, status, due, ir, summary, hold: "", template: "", dependency: "" },
    };
  });
  return { product, total: rows[0].total, items };
}
