// spec/engine/index.md, "Story: Configure composable project modules"
import type { DatabaseSync } from "node:sqlite";
import { isJsonObject, parseJsonObject } from "../core/json.ts";
import type { JsonObject } from "../core/json.ts";
import type { SuppressionRow, SyncOp } from "../core/types.ts";
import { createHlc, createUlid } from "../core/ulid.ts";
import { inTransaction, parseWorkspaceModules, queryAll, queryOne } from "../db/database.ts";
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
    "message_kind",
    "post_url",
    "card_address",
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
    "page_path",
    "target_keyword",
    "meta_title",
    "meta_description",
    "influencer_slug",
    "hook",
    "asset_path",
    "disclosure",
    "posts_json",
    "created_by",
    "updated_at",
    "deleted_at",
  ],
  board_cards: ["key", "area", "title", "detail", "skill", "needs_sign_off", "status", "result", "signed_off_by", "position", "created_by", "updated_at", "deleted_at"],
  keywords: [
    "segment_id",
    "keyword",
    "intent",
    "cluster",
    "volume",
    "difficulty",
    "cpc_cents",
    "rank_position",
    "ranking_url",
    "serp_json",
    "status",
    "content_id",
    "provider",
    "source_url",
    "checked_at",
    "updated_at",
    "deleted_at",
  ],
  competitors: [
    "domain",
    "name",
    "kind",
    "positioning",
    "strengths",
    "weaknesses",
    "metrics_json",
    "provider",
    "source_url",
    "checked_at",
    "updated_at",
    "deleted_at",
  ],
  site_metrics: ["content_id", "page_url", "source", "period_start", "period_end", "metrics_json", "provider", "updated_at"],
  influencers: [
    "slug",
    "name",
    "handle",
    "niche",
    "topics_json",
    "voice_rules_json",
    "intro_line",
    "signoff_line",
    "ai_disclosure",
    "never_mention_json",
    "product_names_json",
    "phase",
    "likeness_path",
    "assets_dir",
    "created_by",
    "updated_at",
    "deleted_at",
  ],
  influencer_channels: ["influencer_slug", "platform", "handle", "url", "status", "owner", "updated_at", "deleted_at"],
  influencer_metrics: ["influencer_slug", "platform", "piece_id", "day", "metrics_json", "source_url", "updated_at"],
  entity_links: ["local_kind", "local_key", "homou_table", "homou_id", "metadata_json", "updated_at"],
} as const satisfies Readonly<Record<string, readonly string[]>>;

export type SyncedTable = keyof typeof SYNCED_COLUMNS;

const TABLES = Object.keys(SYNCED_COLUMNS) as SyncedTable[];
const JSON_COLUMNS: ReadonlySet<string> = new Set(["metadata_json", "modules_json", "brief_json"]);

export function isSyncedTable(table: string): table is SyncedTable {
  return Object.hasOwn(SYNCED_COLUMNS, table);
}

export function splitJsonColumn(column: string, raw: unknown): JsonObject {
  const text = typeof raw === "string" ? raw : JSON.stringify(raw ?? {});
  if (!JSON_COLUMNS.has(column)) return { [column]: raw ?? null };
  if (column !== "modules_json") {
    return Object.fromEntries(Object.entries(parseJsonObject(text)).map(([key, value]) => [`${column}.${key}`, value ?? null]));
  }
  const { enabled, labels, pipelines } = parseWorkspaceModules(text);
  return Object.fromEntries([
    ...Object.entries(enabled).flatMap(([name, on]) => (name === "sync" ? [] : [[`${column}.enabled.${name}`, on] as const])),
    ...Object.entries(labels).map(([name, label]) => [`${column}.labels.${name}`, label] as const),
    ...pipelines.map((pipeline) => [`${column}.pipelines.${pipeline.slug}`, pipeline] as const),
  ]);
}

export function setJsonField(column: string, raw: string, path: string, value: unknown): string {
  if (column !== "modules_json") return JSON.stringify({ ...parseJsonObject(raw), [path]: value });
  const modules = parseWorkspaceModules(raw);
  const [, part = "", name = ""] = /^([^.]*)\.(.*)$/.exec(path) ?? [];
  if (part === "enabled" || part === "labels") return JSON.stringify({ ...modules, [part]: { ...modules[part], [name]: value } });
  const known = modules.pipelines.some((pipeline) => pipeline.slug === name);
  const pipelines = known
    ? modules.pipelines.map((pipeline) => (pipeline.slug === name ? value : pipeline))
    : [...modules.pipelines, ...(isJsonObject(value) ? [value] : [])];
  return JSON.stringify({ ...modules, pipelines });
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

function queueOp(db: DatabaseSync, workspaceId: string, op: Omit<SyncOp, "op_id" | "encrypted">): void {
  const nowMs = Date.now();
  const opId = createUlid(nowMs);
  db.prepare(
    `INSERT INTO _sync (id, workspace_id, record_kind, record_key, hlc, status, payload_json, updated_at)
     VALUES (?, ?, 'outbox_op', ?, ?, 'pending', ?, ?)`,
  ).run(createUlid(nowMs), workspaceId, opId, op.hlc, JSON.stringify({ ...op, op_id: opId }), nowMs);
}

function readRows(db: DatabaseSync, workspaceId: string, table: SyncedTable, sinceMs: number): JsonObject[] {
  const owner = table === "workspaces" ? "id" : "workspace_id";
  const changedAt = table === "enrichment_runs" ? "created_at" : "updated_at";
  const shared = table === "entity_links" ? "AND local_kind IN ('org', 'contact', 'entry', 'hold')" : "";
  return queryAll<JsonObject>(db, `SELECT * FROM ${table} WHERE ${owner} = ? AND ${changedAt} >= ? ${shared}`, workspaceId, sinceMs);
}

function splitRow(table: SyncedTable, row: JsonObject): [string, unknown][] {
  return SYNCED_COLUMNS[table].flatMap((column) => Object.entries(splitJsonColumn(column, row[column])));
}

export function acceptRemoteProject(db: DatabaseSync, workspaceId: string): void {
  for (const row of readRows(db, workspaceId, "workspaces", 0)) {
    for (const [field, value] of splitRow("workspaces", row)) {
      setFieldClock(db, workspaceId, `workspaces:${workspaceId}:${field}`, { hlc: "0", value_json: JSON.stringify(value) });
    }
  }
}

export function forgetRemoteProject(db: DatabaseSync, workspaceId: string): void {
  db.prepare(
    `DELETE FROM _sync WHERE workspace_id = ?
     AND (record_kind = 'cursor' OR (record_kind = 'field_clock' AND hlc = '0' AND record_key LIKE 'workspaces:%'))`,
  ).run(workspaceId);
}

function queueRow(ctx: Pick<EngineContext, "db" | "deviceId">, workspaceId: string, table: SyncedTable, row: JsonObject): void {
  const { db, deviceId } = ctx;
  const rowId = String(row["id"]);
  const clocks = new Map(
    queryAll<FieldClock & { record_key: string }>(
      db,
      `SELECT record_key, hlc, payload_json AS value_json FROM _sync
       WHERE workspace_id = ? AND record_kind = 'field_clock' AND record_key >= ? AND record_key < ? AND hlc IS NOT NULL`,
      workspaceId,
      `${table}:${rowId}:`,
      `${table}:${rowId};`,
    ).map((clock) => [clock.record_key.slice(`${table}:${rowId}:`.length), clock]),
  );
  const changed = splitRow(table, row).filter(([field, value]) => (clocks.get(field)?.value_json ?? "null") !== JSON.stringify(value));
  if (changed.every(([field]) => field === "updated_at")) return;
  const newestMs = Math.max(0, ...[...clocks.values()].map((clock) => Number(clock.hlc.slice(0, 15)) || 0));
  const hlc = createHlc(deviceId, Math.max(Number(row["updated_at"] ?? row["created_at"]), newestMs + 1));
  for (const [field, value] of changed) {
    setFieldClock(db, workspaceId, `${table}:${rowId}:${field}`, { hlc, value_json: JSON.stringify(value) });
  }
  const wholeColumns = [...JSON_COLUMNS].filter((column) => changed.some(([field]) => field.startsWith(`${column}.`)));
  queueOp(db, workspaceId, {
    op_kind: table === "enrichment_runs" ? "append" : "patch",
    table_name: table,
    row_id: rowId,
    hlc,
    payload: {
      ...Object.fromEntries(changed),
      ...Object.fromEntries(wholeColumns.map((column) => [column, row[column]])),
      ...(table === "segments" ? { _deleted: true } : {}),
    },
  });
}

export function markStopKnown(db: DatabaseSync, workspaceId: string, digest: string, hlc: string): void {
  setFieldClock(db, workspaceId, `suppressions:${digest}`, { hlc, value_json: "true" });
}

export function queueChanges(ctx: Pick<EngineContext, "db" | "deviceId">, sinceMs: number): void {
  const { db, deviceId } = ctx;
  const shared = queryAll<{ id: string }>(
    db,
    "SELECT id FROM workspaces WHERE deleted_at IS NULL AND sync_mode <> 'local' AND json_extract(modules_json, '$.enabled.sync') = 1",
  );
  if (shared.length === 0) return;
  inTransaction(db, () => {
    for (const { id: workspaceId } of shared) {
      const newStops = queryAll<SuppressionRow>(
        db,
        `SELECT * FROM suppressions WHERE NOT EXISTS (
           SELECT 1 FROM _sync WHERE workspace_id = ? AND record_kind = 'field_clock' AND record_key = 'suppressions:' || digest
         )`,
        workspaceId,
      );
      for (const { digest, kind, reason, alias_of, old_code, created_at } of newStops) {
        const hlc = createHlc(deviceId, created_at);
        const payload = { digest, kind, reason, scope: "global", alias_of, old_code };
        queueOp(db, workspaceId, { op_kind: "suppress", table_name: "suppressions", row_id: digest, hlc, payload });
        markStopKnown(db, workspaceId, digest, hlc);
      }
      for (const table of TABLES) {
        for (const row of readRows(db, workspaceId, table, sinceMs)) queueRow(ctx, workspaceId, table, row);
      }
    }
  });
}
