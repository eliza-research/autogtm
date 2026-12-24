// spec/app/index.md, "Story: Browse the workspace"
import { isUtf8 } from "node:buffer";
import { createHash } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { Option, Schema as S } from "effect";

const id = S.Int.check(S.isGreaterThan(0));
const fields = {
  section: S.NonEmptyString,
  source: S.NonEmptyString,
  path: S.NonEmptyString,
  title: S.NonEmptyString,
  digest: S.String.check(S.isPattern(/^[a-f0-9]{64}$/u)),
  format: S.Literals(["text", "json", "binary"]),
};
const readChange = S.decodeUnknownOption(S.Union([
  S.Struct({ op: S.Literal("delete"), id }),
  S.Struct({ op: S.Literal("put"), id, ...fields, content: S.Uint8Array }),
]), { onExcessProperty: "error" });
const readMetadata = S.decodeUnknownSync(S.Struct({ id, product: S.String, ...fields, bytes: S.Int }));

function receipt(db: DatabaseSync, product: string) {
  const hash = createHash("sha256");
  const sections = new Map<string, number>();
  let count = 0;
  let bytes = 0;
  const query = db.prepare(`SELECT id, product, section, source, path, title, digest, format, length(content) AS bytes
    FROM project_library WHERE product=? ORDER BY id`);
  for (const row of query.iterate(product)) {
    const { bytes: size, ...meta } = readMetadata(row);
    hash.update(JSON.stringify(meta) + "\n");
    sections.set(meta.section, (sections.get(meta.section) ?? 0) + 1);
    count++;
    bytes += size;
  }
  return { count, bytes, sections: Object.fromEntries(sections), sha256: hash.digest("hex") };
}

export function syncLibrary(db: DatabaseSync, product: string, expected: string, changes: Iterable<unknown>) {
  if (!db.isTransaction) throw new Error("Library sync requires a transaction");
  const registered = db.prepare(`SELECT 1 FROM documents WHERE scope='workspace' AND collection='product'
    AND version=1 AND key=? AND json_extract(data, '$.brief.id')=key`);
  if (!registered.get(product)) throw new Error("Unknown library product");
  const before = receipt(db, product);
  if (before.sha256 !== expected) throw new Error("Stale library snapshot");
  const owner = db.prepare("SELECT product FROM project_library WHERE id=?");
  const remove = db.prepare("DELETE FROM project_library WHERE id=? AND product=?");
  const put = db.prepare(`INSERT INTO project_library (id, product, section, source, path, title, digest, format, content)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET section=excluded.section, source=excluded.source, path=excluded.path,
      title=excluded.title, digest=excluded.digest, format=excluded.format, content=excluded.content
    WHERE product=excluded.product AND (section, source, path, title, digest, format, content) IS NOT
      (excluded.section, excluded.source, excluded.path, excluded.title, excluded.digest, excluded.format, excluded.content)`);
  const seen = new Set<number>();
  let written = 0;
  for (const input of changes) {
    const decoded = readChange(input);
    if (Option.isNone(decoded)) throw new Error("Invalid library change");
    const row = decoded.value;
    if (seen.has(row.id)) throw new Error("Repeated library item ID");
    seen.add(row.id);
    const current = owner.get(row.id);
    if (current && current.product !== product) throw new Error("Library item belongs to another product");
    if (row.op === "delete") {
      written += Number(remove.run(row.id, product).changes);
      continue;
    }
    if (createHash("sha256").update(row.content).digest("hex") !== row.digest) throw new Error("Library digest mismatch");
    if (row.format !== "binary" && !isUtf8(row.content)) throw new Error("Invalid UTF-8 library content");
    written += Number(put.run(row.id, product, row.section, row.source, row.path,
      row.title, row.digest, row.format, row.content).changes);
  }
  return written ? receipt(db, product) : before;
}
