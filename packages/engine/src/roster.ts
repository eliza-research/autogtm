// spec/engine/index.md, "Story: Qualify companies and manage introductions"
import { Schema as S } from "effect";
import { active } from "./authority.ts";
import { addContact, isSuppressed, matchingContact, routes } from "./contacts.ts";
import type { Workspace } from "./engine.ts";
import { fingerprint, Ledger, requireThat } from "./ledger.ts";
import { amount, collections, id, label, prospect, type Tables } from "./records.ts";

const request = S.decodeUnknownOption(S.Struct({
  contacts: S.Array(S.Json).check(S.isMinLength(1), S.isMaxLength(100)),
  preview: S.optionalKey(id), reviewer: S.optionalKey(label),
}), { onExcessProperty: "error" });
const decode = S.decodeUnknownOption(prospect, { onExcessProperty: "error" });
const review = S.Struct({ at: amount, reviewer: label, added: amount });

type Row = {
  row: number;
  id?: string;
  status: "new" | "duplicate" | "alias" | "conflict" | "restricted" | "invalid";
  fields?: string[];
  reason?: string;
  score?: number;
};

function inspect(tables: Tables, staged: Tables, productId: string, at: number, input: unknown, row: number): Row {
  const decoded = decode(input);
  if (decoded._tag === "None") return { row, status: "invalid", reason: "Invalid contact fields" };
  const data = decoded.value;
  const { id, profiles } = data;
  if (Object.keys(profiles).length > 16 || data.sources.length > 20) {
    return { row, id, status: "invalid", reason: "Use at most 16 profiles and 20 sources" };
  }
  if (data.minor || data.banned || isSuppressed(tables, profiles)) {
    return { row, id, status: "restricted", reason: "Restricted or suppressed recipient" };
  }
  const prior = tables.contacts.find(id) ?? staged.contacts.find(id);
  if (prior) {
    const before = new Map(Object.entries(prior));
    const after = new Map(Object.entries(data));
    const fields = Object.keys(prospect.fields).filter(key => fingerprint([before.get(key)]) !== fingerprint([after.get(key)]));
    return fields.length ? { row, id, status: "conflict", fields } : { row, id, status: "duplicate" };
  }
  if (matchingContact(tables, profiles) || routes(profiles).some(key => tables.aliases.find(key) || staged.aliases.find(key))) {
    return { row, id, status: "alias", reason: "Review the existing route before linking identities" };
  }
  try {
    const { score } = addContact(staged, productId, data, at);
    return { row, id, status: "new", score };
  } catch (error) {
    const reason = error instanceof RangeError ? "Invalid time zone" :
      error instanceof Error ? error.message.slice(0, 160) : "Invalid contact";
    return { row, id, status: "invalid", reason };
  }
}

export function roster(w: Workspace, productId: string, input: unknown) {
  return w.store.transaction(() => rosterInTransaction(w, productId, input));
}

export function rosterInTransaction(w: Workspace, productId: string, input: unknown) {
  requireThat(w.store.db.isTransaction, "Roster import requires an active transaction");
  const parsed = request(Array.isArray(input) ? { contacts: input } : input);
  requireThat(parsed._tag === "Some", "Supply 1 to 100 contacts and, to commit, the preview and reviewer");
  const { contacts, preview: expected, reviewer } = parsed.value;
  requireThat(!!expected === !!reviewer, "Commit requires both the exact preview and a reviewer");
  requireThat(Buffer.byteLength(JSON.stringify(contacts)) <= 2_000_000, "Roster exceeds 2 MB");
  const tables = w.tables(productId);
  const product = tables.products.get(productId);
  const paused = !active(tables, productId);
  const at = w.now();
  const scratch = new Ledger(":memory:");
  try {
    const staged = collections(scratch, productId);
    const rows = scratch.transaction(() => {
      staged.products.put(productId, product, at, "roster preview");
      return contacts.map((contact, index) => inspect(tables, staged, productId, at, contact, index + 1));
    });
    const preview = fingerprint({ product, simulated: w.simulated, paused, contacts, rows });
    const canCommit = !paused && rows.every(row => row.status === "new" || row.status === "duplicate");
    let added = 0;
    if (reviewer) {
      requireThat(!paused, "Paused workspace or product");
      requireThat(expected === preview, "Roster changed. Review a fresh preview");
      requireThat(canCommit, "Resolve blocked roster rows before importing");
      for (const row of rows) {
        if (row.status !== "new") continue;
        addContact(tables, productId, contacts[row.row - 1], at);
        added++;
      }
      if (added) w.store.collection(productId, "roster", review).put(preview, { at, reviewer, added }, at, "reviewed import");
    }
    return { preview, paused, canCommit, rows, added };
  } finally { scratch.close(); }
}
