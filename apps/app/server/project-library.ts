// spec/app/index.md, "Story: Browse the workspace"
import { createHash } from "node:crypto";
import type { ServerResponse } from "node:http";
import { DatabaseSync } from "node:sqlite";
import { Schema as S } from "effect";
import { ID_PATTERN, SHA256_PATTERN } from "./ledger-reader.ts";

export interface LibraryContext {
  readonly dbPath: string;
  readonly productIds: readonly string[];
  readonly sendJson: (res: ServerResponse, status: number, body: unknown) => void;
  readonly makeError: (status: number, message: string) => Error;
}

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

function overview(db: DatabaseSync, ctx: LibraryContext) {
  const projects = new Map<string, LibraryProject>();
  const query = db.prepare(`SELECT product, section, total,
    json_extract(data, '$.brief.name') AS name, json_extract(data, '$.brief.url') AS url,
    json_extract(data, '$.brief.description') AS description
    FROM (SELECT product, section, count(*) AS total, min(id) AS first_item FROM project_library GROUP BY product, section)
    JOIN documents ON scope='workspace' AND collection='product' AND version=1
      AND key=product AND json_extract(data, '$.brief.id')=product
    ORDER BY name COLLATE NOCASE, product, first_item`);
  for (const raw of query.iterate()) {
    const { product, name, url, description, section, total } = readSection(raw);
    if (!ctx.productIds.includes(product)) continue;
    const entry: LibraryProject = projects.get(product) ?? { product, name, url, description, total: 0, sections: [] };
    entry.sections.push({ section, total });
    entry.total += total;
    projects.set(product, entry);
  }
  return { projects: [...projects.values()] };
}

function pageOf(db: DatabaseSync, ctx: LibraryContext, product: string, params: URLSearchParams) {
  const page = params.get("page") ?? "1";
  const offset = (Number(page) - 1) * PAGE_SIZE;
  if (!/^[1-9][0-9]*$/u.test(page) || !Number.isSafeInteger(offset)) throw ctx.makeError(400, "Invalid library page");
  const section = params.get("section");
  const needle = params.get("q")?.toLowerCase();
  const conditions = ["product=?"];
  const bindings = [product];
  if (section) {
    conditions.push("section=?");
    bindings.push(section);
  }
  if (needle) {
    db.function("library_contains", { directOnly: true, deterministic: true },
      (value) => typeof value === "string" && value.toLowerCase().includes(needle) ? 1 : 0);
    conditions.push(`(library_contains(title) OR library_contains(source) OR library_contains(path)
      OR (format != 'binary' AND library_contains(CAST(content AS TEXT))))`);
  }
  const rows = db.prepare(`WITH matches AS MATERIALIZED (
      SELECT id FROM project_library WHERE ${conditions.join(" AND ")}
    ), page AS (SELECT id FROM matches ORDER BY id LIMIT ? OFFSET ?)
    SELECT total, ${columns}
    FROM (SELECT count(*) AS total FROM matches)
    LEFT JOIN page ON true LEFT JOIN project_library USING (id)
    ORDER BY id`).all(...bindings, PAGE_SIZE, offset);
  return {
    product,
    total: rows[0].total,
    items: rows.filter(row => row.id !== null).map(row => readItem(row)),
  };
}

function serveItem(db: DatabaseSync, ctx: LibraryContext, res: ServerResponse, product: string, key: string, download: boolean) {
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

export function handleProjectLibraryGetRoute(ctx: LibraryContext, pathname: string, res: ServerResponse): boolean {
  const match = /^\/api\/console\/library(?:\/([^/?]+)(?:\/([^/?]+)(\/download)?)?)?(?:\?(.*))?$/u.exec(pathname);
  if (!match) return false;
  const [, product, key, download, query] = match;
  if (product && (!ID_PATTERN.test(product) || !ctx.productIds.includes(product))) throw ctx.makeError(404, "Unknown product");
  const db = new DatabaseSync(ctx.dbPath, { readOnly: true, timeout: 5000 });
  try {
    db.exec("PRAGMA trusted_schema=OFF; PRAGMA query_only=ON; BEGIN");
    const exists = db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='project_library'").get();
    if (!product) {
      ctx.sendJson(res, 200, exists ? overview(db, ctx) : { projects: [] });
    } else if (!db.prepare(`SELECT 1 FROM documents WHERE scope='workspace' AND collection='product'
        AND key=? AND version=1 AND json_extract(data, '$.brief.id')=key`).get(product)) {
      throw ctx.makeError(404, "Unknown product");
    } else if (!key) {
      ctx.sendJson(res, 200, exists ? pageOf(db, ctx, product, new URLSearchParams(query)) : { product, total: 0, items: [] });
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
