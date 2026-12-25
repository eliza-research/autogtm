// spec/app/index.md, "Story: Browse the workspace"
import { createHash } from "node:crypto";
import type { ServerResponse } from "node:http";
import { DatabaseSync } from "node:sqlite";
import { Schema as S } from "effect";
import type { HqBridgeContext } from "./gojiberry-bridge.ts";
import { projectIndex, workspaceDetails, workspaceFilters } from "./workspace-index.ts";
import { nativePage, nativeSections, standardDashboard } from "./workspace-defaults.ts";
import { targetDecisions } from "./prospect-decisions.ts";
import { segmentPage } from "./segment-records.ts";
import { ID_PATTERN, SHA256_PATTERN } from "./ledger-reader.ts";

const PAGE_SIZE = 40;
const columns = "id, title, section, source, path, length(content) AS bytes, format, digest";
const item = S.Struct({
  id: S.Int,
  title: S.String,
  section: S.String,
  source: S.String,
  path: S.String,
  bytes: S.Int,
  format: S.Literals(["text", "json", "binary"]),
  digest: S.String.check(S.isPattern(SHA256_PATTERN)),
});
const readItem = S.decodeUnknownSync(item);
const readSection = S.decodeUnknownSync(S.Struct({
  product: S.String,
  name: S.String,
  url: S.String,
  description: S.String,
  section: S.String,
  total: S.Int,
}));

interface LibraryProject {
  product: string;
  name: string;
  url: string;
  description: string;
  total: number;
  sections: { section: string; total: number }[];
}

function overview(db: DatabaseSync, ctx: HqBridgeContext, exists: boolean, workspace: boolean) {
  const projects = new Map<string, LibraryProject>();
  let hasImports = false;
  const totals = exists
    ? "SELECT product, section, count(*) AS total, min(id) AS first_item FROM project_library GROUP BY product, section"
    : "SELECT NULL AS product,NULL AS section,NULL AS total,NULL AS first_item WHERE 0";
  const query = db.prepare(`SELECT key AS product, coalesce(section,'') AS section, coalesce(total,0) AS total,
    json_extract(data, '$.brief.name') AS name, json_extract(data, '$.brief.url') AS url,
    json_extract(data, '$.brief.description') AS description
    FROM documents LEFT JOIN (${totals}) ON key=product
    WHERE scope='workspace' AND collection='product' AND version=1 AND json_extract(data, '$.brief.id')=key
    ORDER BY name COLLATE NOCASE, product, first_item`);
  for (const raw of query.iterate()) {
    const { product, name, url, description, section, total } = readSection(raw);
    if (!ctx.productIds.includes(product) || (!workspace && !total)) continue;
    if (total > 0) hasImports = true;
    const entry: LibraryProject = projects.get(product) ?? { product, name, url, description, total: 0, sections: [] };
    for (const group of total ? [{ section, total }] : nativeSections(db, product)) {
      entry.sections.push(group);
      entry.total += group.total;
    }
    projects.set(product, entry);
  }
  const result = { projects: [...projects.values()] };
  return workspace ? { ...result, hasImports } : result;
}

function pageOf(db: DatabaseSync, ctx: HqBridgeContext, product: string, params: URLSearchParams, exists: boolean) {
  const page = params.get("page") ?? "1";
  const offset = (Number(page) - 1) * PAGE_SIZE;
  if (!/^[1-9][0-9]*$/u.test(page) || !Number.isSafeInteger(offset)) throw ctx.makeError(400, "Invalid library page");
  const section = params.get("section");
  const needle = params.get("q")?.trim().toLowerCase();
  if (needle && (needle.length > 240 || needle.includes("\0"))) throw ctx.makeError(400, "Invalid search");
  const imported = exists && !!db.prepare("SELECT 1 FROM project_library WHERE product=? LIMIT 1").get(product);
  const dashboard = imported && (params.has("step") || needle) ? projectIndex(db, ctx.dbPath, product) : undefined;
  const standard = !dashboard && params.has("step")
    ? { dashboard: standardDashboard(db, ctx.dbPath, product, imported), indexStale: dashboard === null || undefined } : undefined;
  const active = dashboard ?? standard?.dashboard;
  if (active && params.get("segment") && (params.get("step") === "targets" || params.get("step") === "outreach")) {
    return { dashboard: active, indexStale: standard?.indexStale,
      ...segmentPage(db, product, active.segments, params, Boolean(dashboard), PAGE_SIZE, offset) };
  }
  const choices = active && params.get("step") === "targets" ? targetDecisions(db, product, active.segments, Boolean(dashboard)) : undefined;
  const indexedSearch = dashboard && needle && [...needle].length >= 3
    && db.prepare("SELECT 1 FROM idx.sqlite_schema WHERE type='table' AND name='search'").get();
  if (needle) db.function("library_contains", { directOnly: true, deterministic: true },
    (value) => typeof value === "string" && value.toLowerCase().includes(needle) ? 1 : 0);
  if (standard && (!imported || params.get("step") === "targets" || params.get("step") === "outreach")) {
    const native = nativePage(db, product, params, PAGE_SIZE, offset, choices);
    return { ...native, items: native.items.map(row => choices?.annotate(row) ?? row), decisions: choices?.counts, ...standard };
  }
  if (!imported) return { product, total: 0, items: [] };
  const conditions = ["product=?"];
  const bindings = [product];
  const order = dashboard ? workspaceFilters(params, conditions, bindings, choices) : "id";
  if (section) {
    conditions.push("section=?");
    bindings.push(section);
  }
  if (needle) {
    const metadata = "library_contains(title) OR library_contains(source) OR library_contains(path) OR library_contains(section)";
    if (indexedSearch) {
      conditions.push(`id IN (SELECT rowid FROM idx.search WHERE body MATCH ?)
        AND (project_library.format != 'binary' OR ${metadata})`);
      bindings.push('"' + needle.replaceAll('"', '""') + '"');
    } else {
      conditions.push(`(${metadata} OR (project_library.format != 'binary' AND library_contains(CAST(content AS TEXT))))`);
    }
  }
  const join = dashboard ? "JOIN idx.records USING (id,section,path,source,title,digest)" : "";
  const rows = db.prepare(`WITH matches AS MATERIALIZED (
      SELECT id, row_number() OVER (ORDER BY ${order}) AS position FROM project_library ${join}
      WHERE ${conditions.join(" AND ")}
    ), page AS (SELECT id, position FROM matches ORDER BY position LIMIT ? OFFSET ?)
    SELECT total, ${columns}
    FROM (SELECT count(*) AS total FROM matches)
    LEFT JOIN page ON true LEFT JOIN project_library USING (id)
    ORDER BY position`).all(...bindings, PAGE_SIZE, offset);
  const items = rows.filter(row => row.id !== null).map(row => readItem(row));
  const result = { product, total: rows[0].total, items };
  if (!params.has("step")) return result;
  if (!dashboard) return { ...result, ...standard };
  const details = workspaceDetails(db, product, items.map(row => row.id));
  return { ...result, dashboard, decisions: choices?.counts, items: items.map(row => {
    const entry = { ...row, detail: details.get(row.id) };
    return choices?.annotate(entry) ?? entry;
  }) };
}

function serveItem(db: DatabaseSync, ctx: HqBridgeContext, res: ServerResponse, product: string, key: string, download: boolean) {
  const id = Number(key);
  if (!/^[1-9][0-9]*$/u.test(key) || !Number.isSafeInteger(id)) throw ctx.makeError(400, "Invalid library item");
  const row = db.prepare(`SELECT ${columns}, content FROM project_library WHERE product=? AND id=?`).get(product, id);
  if (!row) throw ctx.makeError(404, "Unknown library item");
  const entry = readItem(row);
  const content = row.content;
  if (!(content instanceof Uint8Array) || createHash("sha256").update(content).digest("hex") !== entry.digest) {
    throw ctx.makeError(409, "Library content does not match its recorded digest");
  }
  if (download) {
    const suffix = entry.format === "binary" ? /\.(png|jpe?g|xlsx)$/iu.exec(entry.path)?.[1] ?? "bin"
      : entry.format === "json" ? "json" : entry.path.endsWith(".csv") ? "csv" : "txt";
    res.writeHead(200, {
      "Cache-Control": "no-store",
      "Content-Type": "application/octet-stream",
      "Content-Length": content.byteLength,
      "Content-Disposition": `attachment; filename="record-${id}.${suffix}"`,
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; sandbox",
    });
    res.end(content);
    return;
  }
  const text = entry.format === "binary" ? null : new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(content);
  const bytes = Buffer.from(content.buffer, content.byteOffset, content.byteLength);
  const imageType = bytes.subarray(0, 8).toString("hex") === "89504e470d0a1a0a" ? "png"
    : bytes.subarray(0, 3).toString("hex") === "ffd8ff" ? "jpeg" : null;
  const image = imageType && content.byteLength <= 12 * 1024 * 1024
    ? "data:image/" + imageType + ";base64," + bytes.toString("base64") : undefined;
  ctx.sendJson(res, 200, { ...entry, product, text, image });
}

export function handleProjectLibraryGetRoute(ctx: HqBridgeContext, pathname: string, res: ServerResponse): boolean {
  const match = /^\/api\/console\/library(?:\/([^/?]+)(?:\/([^/?]+)(\/download)?)?)?(?:\?(.*))?$/u.exec(pathname);
  if (!match) return false;
  const [, product, key, download, query] = match;
  if (product && (!ID_PATTERN.test(product) || !ctx.productIds.includes(product))) throw ctx.makeError(404, "Unknown product");
  const db = new DatabaseSync(ctx.dbPath, { readOnly: true, timeout: 5000 });
  try {
    db.exec("PRAGMA trusted_schema=OFF; PRAGMA query_only=ON; BEGIN");
    const exists = db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='project_library'").get();
    if (!product) {
      ctx.sendJson(res, 200, overview(db, ctx, !!exists, new URLSearchParams(query).get("scope") === "workspace"));
    } else if (!db.prepare(`SELECT 1 FROM documents WHERE scope='workspace' AND collection='product'
        AND key=? AND version=1 AND json_extract(data, '$.brief.id')=key`).get(product)) {
      throw ctx.makeError(404, "Unknown product");
    } else if (!key) {
      ctx.sendJson(res, 200, pageOf(db, ctx, product, new URLSearchParams(query), !!exists));
    } else if (!exists) {
      throw ctx.makeError(404, "Unknown library item");
    } else {
      serveItem(db, ctx, res, product, key, Boolean(download));
    }
    return true;
  } finally {
    db.close();
  }
}
