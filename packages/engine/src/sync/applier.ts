// spec/engine/index.md, "Story: Configure composable project modules"
import type { DatabaseSync, SQLInputValue } from "node:sqlite";
import { isJsonObject, readNonEmptyString, readNumber } from "../core/json.ts";
import type { SyncPullApplyReport } from "../core/types.ts";
import { createUlid } from "../core/ulid.ts";
import { queryOne } from "../db/database.ts";

const ALLOWED_PATCH_COLUMNS: Readonly<Record<string, ReadonlySet<string>>> = {
  workspaces: new Set([
    "slug",
    "name",
    "domain",
    "homou_url",
    "homou_profile_dir",
    "homou_token_ref",
    "brief_json",
    "modules_json",
    "safety_json",
    "sync_mode",
    "sync_url",
    "updated_at",
    "deleted_at",
  ]),
  segments: new Set([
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
  ]),
  claims: new Set([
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
  ]),
  signals: new Set([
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
  ]),
  outreach_drafts: new Set([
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
  ]),
  content_items: new Set([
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
  ]),
  entity_links: new Set([
    "local_kind",
    "local_key",
    "homou_table",
    "homou_id",
    "metadata_json",
    "updated_at",
  ]),
};

function compareHlc(left: string, right: string): number {
  if (left < right) return -1;
  if (left > right) return 1;
  return 0;
}

function toSqlValue(value: unknown): SQLInputValue {
  if (value === null || value === undefined) return null;
  if (typeof value === "string" || typeof value === "number") return value;
  if (typeof value === "boolean") return value ? 1 : 0;
  return JSON.stringify(value);
}

function readOpKind(op: Record<string, unknown>): "patch" | "append" | "suppress" {
  const raw = readNonEmptyString(op, "op_kind") ?? readNonEmptyString(op, "kind") ?? "patch";
  if (raw === "append" || raw === "suppress") return raw;
  return "patch";
}

function readOpTable(op: Record<string, unknown>): string {
  return (
    readNonEmptyString(op, "table_name") ??
    readNonEmptyString(op, "entityTable") ??
    readNonEmptyString(op, "entity_table") ??
    ""
  );
}

function readOpRowId(op: Record<string, unknown>): string {
  return (
    readNonEmptyString(op, "row_id") ??
    readNonEmptyString(op, "entityId") ??
    readNonEmptyString(op, "entity_id") ??
    ""
  );
}

function readOpFields(op: Record<string, unknown>): Record<string, unknown> {
  if (isJsonObject(op["fields"])) return op["fields"];
  if (isJsonObject(op["payload"])) return op["payload"];
  return {};
}

function getFieldClock(db: DatabaseSync, workspaceId: string, fieldKey: string): string | null {
  const row = queryOne<{ hlc: string | null }>(
    db,
    "SELECT hlc FROM _sync WHERE workspace_id = ? AND record_kind = 'field_clock' AND record_key = ? LIMIT 1",
    workspaceId,
    fieldKey,
  );
  return row?.hlc ?? null;
}

function setFieldClock(
  db: DatabaseSync,
  workspaceId: string,
  fieldKey: string,
  hlc: string,
  nowMs: number,
): void {
  db.prepare(
    `INSERT INTO _sync (id, workspace_id, record_kind, record_key, hlc, status, payload_json, updated_at)
     VALUES (?, ?, 'field_clock', ?, ?, 'active', '{}', ?)
     ON CONFLICT(workspace_id, record_kind, record_key)
     DO UPDATE SET hlc = excluded.hlc, updated_at = excluded.updated_at`,
  ).run(createUlid(nowMs), workspaceId, fieldKey, hlc, nowMs);
}

function applyPatchOp(
  db: DatabaseSync,
  workspaceId: string,
  table: string,
  rowId: string,
  hlc: string,
  fields: Record<string, unknown>,
  nowMs: number,
): "applied" | "stale" {
  const allowed = ALLOWED_PATCH_COLUMNS[table];
  if (!allowed || !rowId) {
    return "stale";
  }
  const winningEntries: Array<[string, SQLInputValue]> = [];
  for (const [col, val] of Object.entries(fields)) {
    if (!allowed.has(col)) continue;
    const fieldKey = `${table}:${rowId}:${col}`;
    const currentHlc = getFieldClock(db, workspaceId, fieldKey);
    if (currentHlc !== null && compareHlc(hlc, currentHlc) <= 0) {
      continue;
    }
    winningEntries.push([col, toSqlValue(val)]);
  }
  if (winningEntries.length === 0) {
    return "stale";
  }

  const existing = queryOne<{ id: string }>(db, `SELECT id FROM ${table} WHERE id = ? LIMIT 1`, rowId);
  if (existing) {
    const sets = winningEntries.map(([col]) => `${col} = ?`);
    const values = winningEntries.map(([, val]) => val);
    if (!winningEntries.some(([col]) => col === "updated_at")) {
      sets.push("updated_at = ?");
      values.push(nowMs);
    }
    values.push(rowId);
    db.prepare(`UPDATE ${table} SET ${sets.join(", ")} WHERE id = ?`).run(...values);
  } else {
    const rowCols: string[] = ["id"];
    const rowVals: SQLInputValue[] = [rowId];
    if (table !== "workspaces") {
      rowCols.push("workspace_id");
      rowVals.push(workspaceId);
    }
    for (const [col, val] of winningEntries) {
      rowCols.push(col);
      rowVals.push(val);
    }
    if (!rowCols.includes("updated_at")) {
      rowCols.push("updated_at");
      rowVals.push(nowMs);
    }
    if (table === "workspaces" && !rowCols.includes("created_at")) {
      rowCols.push("created_at");
      rowVals.push(nowMs);
    }
    if (table === "segments") {
      if (!rowCols.includes("slug")) {
        rowCols.push("slug");
        rowVals.push(rowId);
      }
      if (!rowCols.includes("name")) {
        rowCols.push("name");
        rowVals.push(rowId);
      }
    } else if (table === "claims") {
      if (!rowCols.includes("code")) {
        rowCols.push("code");
        rowVals.push(rowId);
      }
      if (!rowCols.includes("polarity")) {
        rowCols.push("polarity");
        rowVals.push("say");
      }
      if (!rowCols.includes("text")) {
        rowCols.push("text");
        rowVals.push("");
      }
    } else if (table === "signals") {
      if (!rowCols.includes("kind")) {
        rowCols.push("kind");
        rowVals.push("switching_pain");
      }
      if (!rowCols.includes("source_adapter")) {
        rowCols.push("source_adapter");
        rowVals.push("sync");
      }
      if (!rowCols.includes("summary")) {
        rowCols.push("summary");
        rowVals.push("");
      }
      if (!rowCols.includes("observed_at")) {
        rowCols.push("observed_at");
        rowVals.push(nowMs);
      }
    } else if (table === "outreach_drafts") {
      if (!rowCols.includes("channel")) {
        rowCols.push("channel");
        rowVals.push("email");
      }
      if (!rowCols.includes("body")) {
        rowCols.push("body");
        rowVals.push("");
      }
      if (!rowCols.includes("copy_sha256")) {
        rowCols.push("copy_sha256");
        rowVals.push("");
      }
      if (!rowCols.includes("created_by")) {
        rowCols.push("created_by");
        rowVals.push("sync");
      }
    } else if (table === "content_items") {
      if (!rowCols.includes("account_handle")) {
        rowCols.push("account_handle");
        rowVals.push("@synced");
      }
      if (!rowCols.includes("platform")) {
        rowCols.push("platform");
        rowVals.push("x");
      }
      if (!rowCols.includes("format")) {
        rowCols.push("format");
        rowVals.push("post");
      }
      if (!rowCols.includes("body_md")) {
        rowCols.push("body_md");
        rowVals.push("");
      }
      if (!rowCols.includes("created_by")) {
        rowCols.push("created_by");
        rowVals.push("sync");
      }
    } else if (table === "entity_links") {
      if (!rowCols.includes("local_kind")) {
        rowCols.push("local_kind");
        rowVals.push("record");
      }
      if (!rowCols.includes("local_key")) {
        rowCols.push("local_key");
        rowVals.push(rowId);
      }
      if (!rowCols.includes("homou_table")) {
        rowCols.push("homou_table");
        rowVals.push("companies");
      }
      if (!rowCols.includes("homou_id")) {
        rowCols.push("homou_id");
        rowVals.push(rowId);
      }
    } else if (table === "workspaces") {
      if (!rowCols.includes("slug")) {
        rowCols.push("slug");
        rowVals.push(rowId);
      }
      if (!rowCols.includes("name")) {
        rowCols.push("name");
        rowVals.push(rowId);
      }
    }
    const placeholders = rowCols.map(() => "?").join(", ");
    db.prepare(`INSERT OR IGNORE INTO ${table} (${rowCols.join(", ")}) VALUES (${placeholders})`).run(...rowVals);
  }

  for (const [col] of winningEntries) {
    setFieldClock(db, workspaceId, `${table}:${rowId}:${col}`, hlc, nowMs);
  }
  return "applied";
}

function applyAppendOp(
  db: DatabaseSync,
  workspaceId: string,
  table: string,
  rowId: string,
  fields: Record<string, unknown>,
  nowMs: number,
): "applied" | "stale" {
  if (table !== "enrichment_runs" || !rowId) {
    return "stale";
  }
  const existing = queryOne<{ id: string }>(db, "SELECT id FROM enrichment_runs WHERE id = ? LIMIT 1", rowId);
  if (existing) {
    return "stale";
  }
  db.prepare(
    `INSERT OR IGNORE INTO enrichment_runs (
      id, workspace_id, homou_company_id, homou_contact_id, waterfall_tier, provider, status,
      fields_written_json, holds_json, credits_used, cost_cents, provenance_url, actor_id, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    rowId,
    workspaceId,
    readNonEmptyString(fields, "homou_company_id") ?? null,
    readNonEmptyString(fields, "homou_contact_id") ?? null,
    readNonEmptyString(fields, "waterfall_tier") ?? "2_public_dns_mx",
    readNonEmptyString(fields, "provider") ?? "sync",
    readNonEmptyString(fields, "status") ?? "hit",
    typeof fields["fields_written_json"] === "string" ? fields["fields_written_json"] : JSON.stringify(fields["fields"] ?? {}),
    typeof fields["holds_json"] === "string" ? fields["holds_json"] : "[]",
    readNumber(fields, "credits_used") ?? 0,
    readNumber(fields, "cost_cents") ?? 0,
    readNonEmptyString(fields, "provenance_url") ?? null,
    readNonEmptyString(fields, "actor_id") ?? "sync",
    readNumber(fields, "created_at") ?? nowMs,
  );
  return "applied";
}

export function applyPulledSyncData(
  db: DatabaseSync,
  workspaceId: string,
  params: {
    ops: readonly Record<string, unknown>[];
    suppressions: readonly Record<string, unknown>[];
    leases: readonly Record<string, unknown>[];
    nowMs?: number;
  },
): SyncPullApplyReport {
  const nowMs = params.nowMs ?? Date.now();
  let opsApplied = 0;
  let opsSkippedStale = 0;
  let suppressionsApplied = 0;
  let leasesUpdated = 0;

  db.exec("BEGIN IMMEDIATE");
  try {
    for (const item of params.suppressions) {
      const digest = readNonEmptyString(item, "digest") ?? readNonEmptyString(item, "targetHash");
      if (!digest) continue;
      const result = db
        .prepare(
          `INSERT OR IGNORE INTO suppressions (
            digest, scope, kind, reason, value_hint, source_workspace_id, created_by, created_at
          ) VALUES (?, 'global', ?, ?, NULL, ?, 'sync:pull', ?)`,
        )
        .run(
          digest,
          readNonEmptyString(item, "kind") ?? "email",
          readNonEmptyString(item, "reason") ?? "stop",
          workspaceId,
          nowMs,
        );
      if (Number(result.changes) > 0) {
        suppressionsApplied += 1;
      }
    }

    for (const op of params.ops) {
      const kind = readOpKind(op);
      const table = readOpTable(op);
      const rowId = readOpRowId(op);
      const hlc = readNonEmptyString(op, "hlc") ?? `${String(nowMs).padStart(15, "0")}-000000-sync`;
      const fields = readOpFields(op);

      if (kind === "suppress") {
        const digest =
          readNonEmptyString(op, "targetHash") ??
          readNonEmptyString(fields, "digest") ??
          readNonEmptyString(fields, "targetHash") ??
          rowId;
        if (digest) {
          const result = db
            .prepare(
              `INSERT OR IGNORE INTO suppressions (
                digest, scope, kind, reason, value_hint, source_workspace_id, created_by, created_at
              ) VALUES (?, 'global', ?, ?, NULL, ?, 'sync:op', ?)`,
            )
            .run(
              digest,
              readNonEmptyString(fields, "kind") ?? "email",
              readNonEmptyString(op, "reason") ?? readNonEmptyString(fields, "reason") ?? "stop",
              workspaceId,
              nowMs,
            );
          if (Number(result.changes) > 0) {
            suppressionsApplied += 1;
          }
          opsApplied += 1;
        }
        continue;
      }

      if (kind === "append") {
        const outcome = applyAppendOp(db, workspaceId, table, rowId, fields, nowMs);
        if (outcome === "applied") opsApplied += 1;
        else opsSkippedStale += 1;
        continue;
      }

      const outcome = applyPatchOp(db, workspaceId, table, rowId, hlc, fields, nowMs);
      if (outcome === "applied") opsApplied += 1;
      else opsSkippedStale += 1;
    }

    for (const item of params.leases) {
      const targetKey = readNonEmptyString(item, "targetKey");
      const ownerId = readNonEmptyString(item, "ownerId");
      if (!targetKey || !ownerId) continue;
      const fencingToken = readNumber(item, "fencingToken") ?? 1;
      const expiresAt = readNumber(item, "expiresAt") ?? nowMs + 60_000;
      db.prepare(
        `INSERT INTO _sync (
          id, workspace_id, record_kind, record_key, holder_id, fencing_token, expires_at, status, payload_json, updated_at
        ) VALUES (?, ?, 'lease_cache', ?, ?, ?, ?, 'active', '{}', ?)
        ON CONFLICT(workspace_id, record_kind, record_key)
        DO UPDATE SET holder_id = excluded.holder_id, fencing_token = excluded.fencing_token,
                      expires_at = excluded.expires_at, status = 'active', updated_at = excluded.updated_at`,
      ).run(createUlid(nowMs), workspaceId, targetKey, ownerId, fencingToken, expiresAt, nowMs);
      leasesUpdated += 1;
    }

    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }

  return {
    opsApplied,
    opsSkippedStale,
    suppressionsApplied,
    leasesUpdated,
  };
}
