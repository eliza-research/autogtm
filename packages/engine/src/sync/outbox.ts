// spec/engine/index.md, "Story: Configure composable project modules"
import type { DatabaseSync } from "node:sqlite";
import type { SyncOp } from "../core/types.ts";
import { createHlc, createUlid } from "../core/ulid.ts";
import { queryOne } from "../db/database.ts";
import type { EngineContext } from "../tools/context.ts";

export const SYNCED_COLUMNS = {
  workspaces: ["name", "domain", "brief_json", "modules_json", "updated_at", "deleted_at"],
  segments: [
    "pipeline_slug",
    "slug",
    "name",
    "status",
    "ignored_reason",
    "verdict",
    "icp_json",
    "experiment_json",
    "repeat_queries_json",
    "demand_score",
    "aeo_score",
    "owner_id",
    "updated_at",
    "deleted_at",
  ],
  claims: [
    "code",
    "polarity",
    "category",
    "status",
    "text",
    "pattern_regex",
    "source_url",
    "evidence_grade",
    "requires_review",
    "expires_at",
    "updated_at",
    "deleted_at",
  ],
  signals: [
    "pipeline_slug",
    "homou_company_id",
    "homou_contact_id",
    "segment_id",
    "kind",
    "lane",
    "tier",
    "score",
    "source_adapter",
    "external_id",
    "source_url",
    "repeat_query",
    "summary",
    "evidence_json",
    "status",
    "observed_at",
    "expires_at",
    "updated_at",
    "deleted_at",
  ],
  enrichment_runs: [
    "homou_company_id",
    "homou_contact_id",
    "waterfall_tier",
    "provider",
    "status",
    "fields_written_json",
    "holds_json",
    "credits_used",
    "cost_cents",
    "provenance_url",
    "actor_id",
    "created_at",
  ],
  outreach_drafts: [
    "pipeline_slug",
    "segment_id",
    "homou_company_id",
    "homou_contact_id",
    "homou_approval_id",
    "recipient_email",
    "recipient_handle",
    "signal_id",
    "sequence_key",
    "touch_number",
    "cadence_mode",
    "channel",
    "copy_variant",
    "subject",
    "body",
    "claim_citations_json",
    "lint_status",
    "lint_findings_json",
    "copy_sha256",
    "status",
    "approval_token_sig",
    "approved_by",
    "approved_at",
    "scheduled_for",
    "expires_at",
    "lease_fencing_token",
    "created_by",
    "updated_at",
    "deleted_at",
  ],
  content_items: [
    "pipeline_slug",
    "segment_id",
    "account_handle",
    "platform",
    "format",
    "topic_pillar",
    "title",
    "body_md",
    "first_reply_md",
    "media_artifact_sha256",
    "claim_citations_json",
    "lint_status",
    "lint_findings_json",
    "status",
    "approval_token_sig",
    "approved_by",
    "approved_at",
    "scheduled_for",
    "published_at",
    "external_post_url",
    "metrics_json",
    "created_by",
    "updated_at",
    "deleted_at",
  ],
  entity_links: ["local_kind", "local_key", "homou_table", "homou_id", "metadata_json", "updated_at"],
} as const satisfies Readonly<Record<string, readonly string[]>>;

export type SyncedTable = keyof typeof SYNCED_COLUMNS;

export function isSyncedTable(table: string): table is SyncedTable {
  return Object.hasOwn(SYNCED_COLUMNS, table);
}

export interface FieldClock {
  hlc: string;
  value_json: string;
}

export function getFieldClock(db: DatabaseSync, workspaceId: string, fieldKey: string): FieldClock | undefined {
  return queryOne<FieldClock>(
    db,
    "SELECT hlc, payload_json AS value_json FROM _sync WHERE workspace_id = ? AND record_kind = 'field_clock' AND record_key = ? AND hlc IS NOT NULL",
    workspaceId,
    fieldKey,
  );
}

export function setFieldClock(db: DatabaseSync, workspaceId: string, fieldKey: string, clock: FieldClock): void {
  db.prepare(
    `INSERT INTO _sync (id, workspace_id, record_kind, record_key, hlc, status, payload_json, updated_at)
     VALUES (?, ?, 'field_clock', ?, ?, 'active', ?, ?)
     ON CONFLICT(workspace_id, record_kind, record_key)
     DO UPDATE SET hlc = excluded.hlc, payload_json = excluded.payload_json, updated_at = excluded.updated_at`,
  ).run(createUlid(), workspaceId, fieldKey, clock.hlc, clock.value_json, Date.now());
}

export function queueOp(
  ctx: Pick<EngineContext, "db" | "deviceId">,
  workspaceId: string,
  op: Pick<SyncOp, "op_kind" | "table_name" | "row_id" | "payload"> & { hlc?: string },
): void {
  const nowMs = Date.now();
  const opId = createUlid(nowMs);
  const full: SyncOp = { ...op, op_id: opId, hlc: op.hlc ?? createHlc(ctx.deviceId, nowMs) };
  ctx.db
    .prepare(
      `INSERT INTO _sync (
        id, workspace_id, record_kind, record_key, hlc, status, payload_json, updated_at
      ) VALUES (?, ?, 'outbox_op', ?, ?, 'pending', ?, ?)`,
    )
    .run(createUlid(nowMs), workspaceId, opId, full.hlc, JSON.stringify(full), nowMs);
}

function readRow(db: DatabaseSync, table: SyncedTable, rowId: string): Record<string, unknown> {
  const row = queryOne<Record<string, unknown>>(db, `SELECT * FROM ${table} WHERE id = ?`, rowId);
  if (!row) throw new Error(`${table} row ${rowId} not found`);
  return Object.fromEntries(SYNCED_COLUMNS[table].map((col) => [col, row[col] ?? null]));
}

export function markRowAsSynced(db: DatabaseSync, workspaceId: string, table: SyncedTable, rowId: string): void {
  for (const [col, value] of Object.entries(readRow(db, table, rowId))) {
    setFieldClock(db, workspaceId, `${table}:${rowId}:${col}`, { hlc: "0", value_json: JSON.stringify(value) });
  }
}

export function queueRow(
  ctx: Pick<EngineContext, "db" | "deviceId">,
  workspaceId: string,
  table: SyncedTable,
  rowId: string,
): void {
  const row = readRow(ctx.db, table, rowId);
  if (table === "enrichment_runs") {
    queueOp(ctx, workspaceId, { op_kind: "append", table_name: table, row_id: rowId, payload: row });
    return;
  }

  const payload: Record<string, unknown> = {};
  let newestMs = 0;
  for (const [col, value] of Object.entries(row)) {
    const clock = getFieldClock(ctx.db, workspaceId, `${table}:${rowId}:${col}`);
    if (clock) newestMs = Math.max(newestMs, Number(clock.hlc.slice(0, 15)) || 0);
    if (clock?.value_json !== JSON.stringify(value)) payload[col] = value;
  }
  if (Object.keys(payload).every((col) => col === "updated_at")) return;

  const hlc = createHlc(ctx.deviceId, Math.max(Date.now(), newestMs + 1));
  ctx.db.exec("SAVEPOINT queue_row");
  try {
    for (const [col, value] of Object.entries(payload)) {
      setFieldClock(ctx.db, workspaceId, `${table}:${rowId}:${col}`, { hlc, value_json: JSON.stringify(value) });
    }
    queueOp(ctx, workspaceId, { op_kind: "patch", table_name: table, row_id: rowId, hlc, payload });
  } catch (err) {
    ctx.db.exec("ROLLBACK TO queue_row");
    throw err;
  } finally {
    ctx.db.exec("RELEASE queue_row");
  }
}
