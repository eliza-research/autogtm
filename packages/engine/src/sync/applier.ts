// spec/engine/index.md, "Story: Configure composable project modules"
import type { DatabaseSync, SQLInputValue } from "node:sqlite";
import { isJsonObject, parseJsonObject, readNonEmptyString, readNumber, readString } from "../core/json.ts";
import type { JsonObject } from "../core/json.ts";
import type { SuppressionRow, SyncPullApplyReport } from "../core/types.ts";
import { createUlid, isUlid } from "../core/ulid.ts";
import { inTransaction, queryOne, replaceHomouId } from "../db/database.ts";
import { insertSuppression } from "../db/suppressions.ts";
import { getFieldClock, isSyncedTable, markStopKnown, setFieldClock, setJsonField, splitJsonColumn, SYNCED_COLUMNS } from "./outbox.ts";
import type { SyncedTable } from "./outbox.ts";

const SQLITE_CONSTRAINT = 19;
const JSON_FIELD = /^(metadata_json|modules_json|brief_json)\.(.+)$/;
const NATURAL_KEYS: Readonly<Partial<Record<SyncedTable, readonly string[]>>> = {
  segments: ["slug"],
  claims: ["code"],
  signals: ["source_adapter", "external_id"],
  board_cards: ["key"],
  entity_links: ["local_kind", "local_key"],
  keywords: ["keyword"],
  competitors: ["domain"],
  site_metrics: ["source", "page_url", "period_start", "period_end"],
  influencers: ["slug"],
  influencer_channels: ["influencer_slug", "platform"],
  influencer_metrics: ["influencer_slug", "platform", "piece_id", "day"],
};
const REFERENCES: Readonly<Partial<Record<SyncedTable, Readonly<Record<string, "segments" | "signals">>>>> = {
  signals: { segment_id: "segments" },
  outreach_drafts: { segment_id: "segments", signal_id: "signals" },
  content_items: { segment_id: "segments" },
  keywords: { segment_id: "segments" },
};
const HOMOU_IDS: ReadonlySet<string> = new Set([
  "homou_company_id",
  "homou_contact_id",
  "metadata_json.org_id",
  "metadata_json.contact_id",
]);

type OpOutcome = "applied" | "stale" | "rejected";

function requiredValues(table: SyncedTable, rowId: string): Record<string, SQLInputValue> {
  const nowMs = Date.now();
  return {
    workspaces: {},
    segments: { slug: rowId, name: rowId },
    claims: { code: rowId, polarity: "say", text: "" },
    signals: { kind: "switching_pain", source_adapter: "sync", summary: "", observed_at: nowMs },
    enrichment_runs: { waterfall_tier: "2_public_dns_mx", provider: "sync", status: "hit", actor_id: "sync", created_at: nowMs },
    outreach_drafts: { channel: "email", body: "", copy_sha256: "", created_by: "sync" },
    content_items: { account_handle: "@synced", platform: "x", format: "post", body_md: "", created_by: "sync" },
    board_cards: { key: rowId, title: rowId, created_by: "sync" },
    keywords: { keyword: rowId },
    competitors: { domain: rowId },
    site_metrics: { source: "sync", period_start: rowId, period_end: rowId },
    influencers: { slug: rowId, name: rowId, ai_disclosure: "AI-generated persona", created_by: "sync" },
    influencer_channels: { influencer_slug: rowId, platform: rowId },
    influencer_metrics: { influencer_slug: rowId, platform: rowId, day: rowId },
    entity_links: { local_kind: "record", local_key: rowId, homou_table: "companies", homou_id: rowId },
  }[table];
}

function toSqlValue(value: unknown): SQLInputValue {
  if (value === null || value === undefined) return null;
  if (typeof value === "string" || typeof value === "number") return value;
  if (typeof value === "boolean") return value ? 1 : 0;
  return JSON.stringify(value);
}

function writeRow(db: DatabaseSync, sql: string, values: readonly SQLInputValue[]): OpOutcome {
  try {
    db.prepare(sql).run(...values);
    return "applied";
  } catch (err) {
    if (err instanceof Error && "errcode" in err && (Number(err.errcode) & 0xff) === SQLITE_CONSTRAINT) return "rejected";
    throw err;
  }
}

function findAlias(db: DatabaseSync, workspaceId: string, kind: SyncedTable | "homou", id: string): string {
  const alias = queryOne<{ payload_json: string }>(
    db,
    "SELECT payload_json FROM _sync WHERE workspace_id = ? AND record_kind = 'field_clock' AND record_key = ? AND hlc IS NULL",
    workspaceId,
    `alias:${kind}:${id}`,
  );
  return alias ? String(JSON.parse(alias.payload_json)) : id;
}

function saveAlias(db: DatabaseSync, workspaceId: string, kind: SyncedTable | "homou", from: string, to: string): void {
  db.prepare(
    `INSERT OR REPLACE INTO _sync (id, workspace_id, record_kind, record_key, payload_json, updated_at) VALUES (?, ?, 'field_clock', ?, ?, ?)`,
  ).run(createUlid(), workspaceId, `alias:${kind}:${from}`, JSON.stringify(to), Date.now());
}

function renameRow(db: DatabaseSync, workspaceId: string, table: SyncedTable, from: string, to: string): void {
  db.exec("PRAGMA defer_foreign_keys = ON");
  db.prepare(`UPDATE ${table} SET id = ? WHERE id = ?`).run(to, from);
  for (const [owner, columns] of Object.entries(REFERENCES)) {
    for (const [column, target] of Object.entries(columns)) {
      if (target === table) db.prepare(`UPDATE ${owner} SET ${column} = ? WHERE ${column} = ?`).run(to, from);
    }
  }
  const start = `${table}:${from}:`;
  db.prepare(
    `UPDATE OR REPLACE _sync SET record_key = ? || substr(record_key, ?)
     WHERE workspace_id = ? AND record_kind = 'field_clock' AND record_key >= ? AND record_key < ?`,
  ).run(`${table}:${to}:`, start.length + 1, workspaceId, start, `${table}:${from};`);
  saveAlias(db, workspaceId, table, from, to);
}

function resolveRowId(db: DatabaseSync, workspaceId: string, table: SyncedTable, givenId: string, fields: JsonObject): string {
  const rowId = findAlias(db, workspaceId, table, givenId);
  const keys = NATURAL_KEYS[table] ?? [];
  if (keys.length === 0 || keys.some((key) => typeof fields[key] !== "string")) return rowId;
  if (queryOne(db, `SELECT id FROM ${table} WHERE id = ?`, rowId)) return rowId;
  const twin = queryOne<{ id: string }>(
    db,
    `SELECT id FROM ${table} WHERE workspace_id = ? AND ${keys.map((key) => `${key} = ?`).join(" AND ")}`,
    workspaceId,
    ...keys.map((key) => String(fields[key])),
  );
  if (!twin) return rowId;
  if (twin.id < rowId) {
    saveAlias(db, workspaceId, table, rowId, twin.id);
    return twin.id;
  }
  renameRow(db, workspaceId, table, twin.id, rowId);
  return rowId;
}

function readFields(db: DatabaseSync, workspaceId: string, table: SyncedTable, given: JsonObject): JsonObject {
  const fields: JsonObject = {};
  for (const [column, value] of Object.entries(given)) {
    const name = JSON_FIELD.exec(column)?.[1] ?? column;
    if (!(SYNCED_COLUMNS[table] as readonly string[]).includes(name) || column === "modules_json.enabled.sync") continue;
    const sentInParts = Object.keys(given).some((other) => other.startsWith(`${column}.`));
    if (!sentInParts) Object.assign(fields, splitJsonColumn(column, value));
  }
  for (const [field, value] of Object.entries(fields)) {
    if (typeof value !== "string") continue;
    const target = REFERENCES[table]?.[field];
    if (HOMOU_IDS.has(field)) fields[field] = findAlias(db, workspaceId, "homou", value);
    if (field === "metadata_json.segment_id") fields[field] = findAlias(db, workspaceId, "segments", value);
    if (!target) continue;
    const id = findAlias(db, workspaceId, target, value);
    const isKnown = queryOne(db, `SELECT id FROM ${target} WHERE id = ?`, id) !== undefined;
    fields[field] = isKnown ? id : null;
    if (!isKnown && table === "outreach_drafts") fields["status"] = "paused_gate";
  }
  return fields;
}

function keepOwnHomouId(db: DatabaseSync, workspaceId: string, row: JsonObject, fields: JsonObject): JsonObject {
  const own = String(row["homou_id"]);
  const { homou_id: theirs, ...rest } = fields;
  if (typeof theirs !== "string" || theirs === own) return fields;
  if (isUlid(own) && !isUlid(theirs)) {
    replaceHomouId(db, workspaceId, own, theirs);
    saveAlias(db, workspaceId, "homou", own, theirs);
    return fields;
  }
  saveAlias(db, workspaceId, "homou", theirs, own);
  return rest;
}

function applyRowOp(
  db: DatabaseSync,
  workspaceId: string,
  op: { kind: string; table: string; rowId: string; hlc: string; fields: JsonObject },
): OpOutcome {
  const { table, hlc } = op;
  if (!isSyncedTable(table)) return "stale";
  if (!op.rowId || !hlc) return "rejected";
  const given = readFields(db, workspaceId, table, op.fields);
  const rowId = resolveRowId(db, workspaceId, table, op.rowId, given);
  const row = queryOne<JsonObject>(db, `SELECT * FROM ${table} WHERE id = ?`, rowId);
  const owner = row?.[table === "workspaces" ? "id" : "workspace_id"];
  if (row ? owner !== workspaceId : table === "workspaces") return "rejected";
  if (row && op.kind === "append") return "stale";

  const fields = row && table === "entity_links" ? keepOwnHomouId(db, workspaceId, row, given) : given;
  const mustStop = fields["metadata_json.restriction"] === "do_not_contact";
  const isStopped = parseJsonObject(readNonEmptyString(row ?? {}, "metadata_json"))["restriction"] === "do_not_contact";
  const winning = Object.entries(fields).filter(([field]) => {
    if (field === "metadata_json.restriction" || field === "metadata_json.readiness") {
      if (mustStop) return true;
      if (isStopped) return false;
    }
    const clock = getFieldClock(db, workspaceId, `${table}:${rowId}:${field}`);
    return !clock || hlc > clock.hlc;
  });
  if (winning.length === 0) return "stale";

  const next = new Map<string, SQLInputValue>([
    ...(row ? [] : Object.entries(requiredValues(table, rowId))),
    ...(table === "enrichment_runs" ? [] : [["updated_at", Date.now()] as const]),
  ]);
  for (const [field, value] of winning) {
    const [, column, path] = JSON_FIELD.exec(field) ?? [];
    if (column && path) next.set(column, setJsonField(column, readString(Object.fromEntries(next), column) ?? readString(row ?? {}, column) ?? "{}", path, value));
    else next.set(field, toSqlValue(value));
  }
  const columns = [...next.keys()];
  const outcome = row
    ? writeRow(db, `UPDATE ${table} SET ${columns.map((column) => `${column} = ?`).join(", ")} WHERE id = ?`, [...next.values(), rowId])
    : writeRow(
        db,
        `INSERT INTO ${table} (id, workspace_id, ${columns.join(", ")}) VALUES (?, ?${", ?".repeat(columns.length)})`,
        [rowId, workspaceId, ...next.values()],
      );
  if (outcome === "applied") {
    for (const [field, value] of winning) {
      setFieldClock(db, workspaceId, `${table}:${rowId}:${field}`, { hlc, value_json: JSON.stringify(value ?? null) });
    }
  }
  return outcome;
}

export function applyPulledSyncData(
  db: DatabaseSync,
  workspaceId: string,
  params: { ops: readonly JsonObject[]; suppressions: readonly JsonObject[]; leases: readonly JsonObject[] },
): SyncPullApplyReport {
  const nowMs = Date.now();
  const report: SyncPullApplyReport = { opsApplied: 0, opsSkippedStale: 0, opsRejected: 0, suppressionsApplied: 0, leasesUpdated: 0 };
  const suppress = (digest: string, source: JsonObject) => {
    const added = insertSuppression(db, {
      digest,
      kind: (readNonEmptyString(source, "kind") ?? "email") as SuppressionRow["kind"],
      reason: (readNonEmptyString(source, "reason") ?? "stop") as SuppressionRow["reason"],
      source_workspace_id: workspaceId,
      created_by: "sync",
      alias_of: readNonEmptyString(source, "alias_of") ?? null,
      old_code: source["old_code"] === 0 ? 0 : 1,
    });
    markStopKnown(db, workspaceId, digest, readNonEmptyString(source, "hlc") ?? "0");
    if (added) report.suppressionsApplied += 1;
  };

  inTransaction(db, () => {
    for (const item of params.suppressions) {
      const digest = readNonEmptyString(item, "targetHash");
      if (digest) suppress(digest, item);
    }

    for (const op of params.ops) {
      const kind = readNonEmptyString(op, "op_kind") ?? readNonEmptyString(op, "kind") ?? "patch";
      const rowId = readNonEmptyString(op, "row_id") ?? readNonEmptyString(op, "entityId") ?? "";
      const fields = isJsonObject(op["fields"]) ? op["fields"] : isJsonObject(op["payload"]) ? op["payload"] : {};
      if (kind === "suppress") {
        suppress(readNonEmptyString(op, "targetHash") ?? rowId, { ...op, ...fields, kind: fields["kind"] });
        report.opsApplied += 1;
        continue;
      }
      if (readNonEmptyString(op, "deviceId")?.startsWith("homou-")) {
        report.opsSkippedStale += 1;
        continue;
      }
      const outcome = applyRowOp(db, workspaceId, {
        kind,
        table: readNonEmptyString(op, "table_name") ?? readNonEmptyString(op, "entityTable") ?? "",
        rowId,
        hlc: readNonEmptyString(op, "hlc") ?? "",
        fields,
      });
      if (outcome === "applied") report.opsApplied += 1;
      else if (outcome === "stale") report.opsSkippedStale += 1;
      else report.opsRejected += 1;
    }

    for (const item of params.leases) {
      const targetKey = readNonEmptyString(item, "targetKey");
      const ownerId = readNonEmptyString(item, "ownerId");
      if (!targetKey || !ownerId) continue;
      saveLease(db, workspaceId, {
        targetKey,
        ownerId,
        fencingToken: readNumber(item, "fencingToken") ?? 1,
        expiresAt: readNumber(item, "expiresAt") ?? nowMs + 60_000,
        status: "active",
      });
      report.leasesUpdated += 1;
    }
  });
  return report;
}

export function saveLease(
  db: DatabaseSync,
  workspaceId: string,
  lease: { targetKey: string; ownerId: string; fencingToken: number; expiresAt: number; status: "active" | "released" },
): void {
  const nowMs = Date.now();
  db.prepare(
    `INSERT INTO _sync (
      id, workspace_id, record_kind, record_key, holder_id, fencing_token, expires_at, status, payload_json, updated_at
    ) VALUES (?, ?, 'lease_cache', ?, ?, ?, ?, ?, '{}', ?)
    ON CONFLICT(workspace_id, record_kind, record_key)
    DO UPDATE SET holder_id = excluded.holder_id, fencing_token = excluded.fencing_token,
                  expires_at = excluded.expires_at, status = excluded.status, updated_at = excluded.updated_at`,
  ).run(createUlid(nowMs), workspaceId, lease.targetKey, lease.ownerId, lease.fencingToken, lease.expiresAt, lease.status, nowMs);
}
