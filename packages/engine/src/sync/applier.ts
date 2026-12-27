// spec/engine/index.md, "Story: Configure composable project modules"
import type { DatabaseSync, SQLInputValue } from "node:sqlite";
import { isJsonObject, readNonEmptyString, readNumber } from "../core/json.ts";
import type { SuppressionRow, SyncPullApplyReport } from "../core/types.ts";
import { createUlid } from "../core/ulid.ts";
import { insertSuppression, queryOne } from "../db/database.ts";
import { getFieldClock, isSyncedTable, setFieldClock, SYNCED_COLUMNS } from "./outbox.ts";

const SQLITE_CONSTRAINT = 19;

type OpOutcome = "applied" | "stale" | "rejected";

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

function applyRowOp(
  db: DatabaseSync,
  workspaceId: string,
  op: { kind: string; table: string; rowId: string; hlc: string; fields: Record<string, unknown> },
): OpOutcome {
  const { table, rowId, hlc, fields } = op;
  if (!isSyncedTable(table)) return "stale";
  if (!rowId || !hlc) return "rejected";
  const ownerColumn = table === "workspaces" ? "id" : "workspace_id";
  const existing = queryOne<{ owner: string }>(db, `SELECT ${ownerColumn} AS owner FROM ${table} WHERE id = ?`, rowId);
  if (existing ? existing.owner !== workspaceId : table === "workspaces") return "rejected";
  if (existing && op.kind === "append") return "stale";

  const winning = SYNCED_COLUMNS[table].filter((col) => {
    const clock = getFieldClock(db, workspaceId, `${table}:${rowId}:${col}`);
    return col in fields && (!clock || hlc > clock.hlc);
  });
  if (winning.length === 0) return "stale";
  const row = new Map<string, SQLInputValue>([
    ...(op.kind === "append" ? [] : [["updated_at", Date.now()] as const]),
    ...winning.map((col) => [col, toSqlValue(fields[col])] as const),
  ]);
  const columns = [...row.keys()];
  const outcome = existing
    ? writeRow(db, `UPDATE ${table} SET ${columns.map((col) => `${col} = ?`).join(", ")} WHERE id = ?`, [...row.values(), rowId])
    : writeRow(
        db,
        `INSERT INTO ${table} (id, workspace_id, ${columns.join(", ")}) VALUES (?, ?${", ?".repeat(columns.length)})`,
        [rowId, workspaceId, ...row.values()],
      );
  if (outcome === "applied" && op.kind !== "append") {
    for (const col of winning) {
      setFieldClock(db, workspaceId, `${table}:${rowId}:${col}`, { hlc, value_json: JSON.stringify(fields[col] ?? null) });
    }
  }
  return outcome;
}

export function applyPulledSyncData(
  db: DatabaseSync,
  workspaceId: string,
  params: {
    ops: readonly Record<string, unknown>[];
    suppressions: readonly Record<string, unknown>[];
    leases: readonly Record<string, unknown>[];
  },
): SyncPullApplyReport {
  const nowMs = Date.now();
  const report: SyncPullApplyReport = { opsApplied: 0, opsSkippedStale: 0, opsRejected: 0, suppressionsApplied: 0, leasesUpdated: 0 };
  const suppress = (digest: string, source: Record<string, unknown>) => {
    const added = insertSuppression(db, {
      digest,
      kind: (readNonEmptyString(source, "kind") ?? "email") as SuppressionRow["kind"],
      reason: (readNonEmptyString(source, "reason") ?? "stop") as SuppressionRow["reason"],
      source_workspace_id: workspaceId,
      created_by: "sync",
    });
    if (added) report.suppressionsApplied += 1;
  };

  db.exec("BEGIN IMMEDIATE");
  try {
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

    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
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
