// spec/engine/index.md, "Story: Qualify companies and manage introductions"
import { closeSync, constants, fstatSync, openSync, readFileSync, readSync } from "node:fs";
import { Schema as S } from "effect";
import { fingerprint, requireThat } from "./ledger.ts";

const names = S.NonEmptyArray(S.NonEmptyString);
const guide = S.Struct({ columns: S.Record(S.String, names), restrictions: names, privateRoutes: names, ignored: names });
const fields = S.decodeUnknownSync(guide)(JSON.parse(readFileSync(new URL("../../../resources/prospect-import.json", import.meta.url), "utf8")));
const header = (value: string) => value.normalize("NFKC").trim().toLowerCase().replace(/[ _-]+/gu, "");
const columns = new Map(Object.entries(fields.columns).flatMap(([key, values]) => values.map(value => [header(value), key] as const)));
for (const key of ["restrictions", "privateRoutes", "ignored"] as const) {
  for (const value of fields[key]) columns.set(header(value), key);
}

function read(path: string) {
  requireThat(/\.csv$/iu.test(path), "Name one local .csv file");
  try {
    const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const before = fstatSync(fd);
      if (!before.isFile() || before.size > 2_000_000) throw new Error();
      const bytes = Buffer.alloc(before.size + 1);
      let used = 0;
      while (used < bytes.length) {
        const count = readSync(fd, bytes, used, bytes.length - used, null);
        if (!count) break;
        used += count;
      }
      const after = fstatSync(fd);
      if (used !== before.size || used !== after.size || before.mtimeMs !== after.mtimeMs) throw new Error();
      return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes.subarray(0, used));
    } finally { closeSync(fd); }
  } catch {
    throw new Error("Use one stable, regular, non-symlink UTF-8 .csv file of at most 2,000,000 bytes");
  }
}

function split(csv: string) {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  let closed = false;
  for (let i = csv.startsWith("\uFEFF") ? 1 : 0; i <= csv.length; i++) {
    const c = csv[i];
    if (quoted) {
      requireThat(i < csv.length, "Unclosed quote in CSV record " + (rows.length + 1));
      if (c !== '"') field += c;
      else if (csv[i + 1] === '"') { field += '"'; i++; }
      else { quoted = false; closed = true; }
    } else if (c === "," || c === "\r" || c === "\n" || i === csv.length) {
      if (i === csv.length && !row.length && !field && !closed) break;
      requireThat(row.length < 120, "Use at most 120 CSV columns");
      row.push(field.trim());
      field = "";
      closed = false;
      if (c === ",") continue;
      if (c === "\r" && csv[i + 1] === "\n") i++;
      requireThat(rows.length <= 100, "Review at most 100 CSV data records at once");
      rows.push(row);
      row = [];
    } else {
      requireThat(!closed && (c !== '"' || !field), "Unexpected quote or trailing text in CSV record " + (rows.length + 1));
      if (c === '"') quoted = true;
      else field += c;
    }
  }
  requireThat(rows.length > 1, "Supply a CSV header and at least one record");
  return rows;
}

export function prospectCsv(path: string) {
  const raw = read(path);
  const [head, ...data] = split(raw);
  const seen = new Set<string>();
  const keys = head.map((name, index) => {
    const normalized = header(name);
    const key = columns.get(normalized);
    requireThat(key, "Unsupported CSV column " + (index + 1) + ". Use the professional fields in resources/prospect-import.json");
    const distinct = ["restrictions", "privateRoutes", "ignored"].includes(key) ? ":" + normalized : key;
    requireThat(!seen.has(distinct), "Duplicate or ambiguous CSV column " + (index + 1));
    seen.add(distinct);
    return key;
  });
  requireThat(!(seen.has("name") && (seen.has("first") || seen.has("last"))), "Supply either Full Name or separate name columns");
  const records = data.map(cells => {
    if (cells.length !== keys.length) return;
    const fields = new Map<string, string>();
    cells.forEach((value, i) => {
      const key = keys[i];
      if (!value || key === "ignored") return;
      if (key === "restrictions" && /^(?:false|no|0)$/iu.test(value)) return;
      fields.set(key, value);
    });
    return fields;
  });
  return { digest: fingerprint(raw), records, apollo: head.some(name => /^(?:apollo|personlinkedinurl|emailstatus|primaryemail)/u.test(header(name))) };
}
