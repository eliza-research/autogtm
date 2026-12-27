// spec/engine/index.md, "Story: Configure composable project modules"
import { mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { SQLInputValue } from "node:sqlite";
import { isJsonObject, parseJsonObject, readBoolean, readNonEmptyString, readNumber, readString, readStringArray } from "../core/json.ts";
import { OPTIONAL_MODULES } from "../core/types.ts";
import type {
  EntityLinkRow,
  OptionalModule,
  PipelineDefinition,
  SafetyConfig,
  SuppressionRow,
  WorkspaceModulesConfig,
  WorkspaceRow,
} from "../core/types.ts";
import { createUlid } from "../core/ulid.ts";
import { SCHEMA_DDL, SCHEMA_INDEXES_DDL } from "./schema.ts";

export const DEFAULT_PIPELINE_STAGES = ["research", "qualified", "outreach", "replied", "meeting", "won", "lost"];

function hasColumn(db: DatabaseSync, table: string, column: string): boolean {
  const rows = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name?: string }>;
  return rows.some((row) => row.name === column);
}

function hasTable(db: DatabaseSync, table: string): boolean {
  const row = db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?")
    .get(table) as { name?: string } | undefined;
  return row?.name === table;
}

export function ensureSchemaMigrations(db: DatabaseSync): void {
  if (hasTable(db, "workspaces")) {
    if (!hasColumn(db, "workspaces", "homou_url")) {
      db.exec("ALTER TABLE workspaces ADD COLUMN homou_url TEXT;");
    }
    if (!hasColumn(db, "workspaces", "homou_project_id")) {
      db.exec("ALTER TABLE workspaces ADD COLUMN homou_project_id TEXT;");
    }
    if (!hasColumn(db, "workspaces", "homou_profile_dir")) {
      db.exec("ALTER TABLE workspaces ADD COLUMN homou_profile_dir TEXT;");
    }
    if (!hasColumn(db, "workspaces", "homou_token_ref")) {
      db.exec("ALTER TABLE workspaces ADD COLUMN homou_token_ref TEXT;");
    }
  }
  if (hasTable(db, "segments")) {
    if (!hasColumn(db, "segments", "pipeline_slug")) {
      db.exec("ALTER TABLE segments ADD COLUMN pipeline_slug TEXT NOT NULL DEFAULT 'default';");
    }
    if (!hasColumn(db, "segments", "status")) {
      db.exec("ALTER TABLE segments ADD COLUMN status TEXT NOT NULL DEFAULT 'active';");
      db.exec(
        "UPDATE segments SET status = CASE WHEN verdict = 'dropped' THEN 'ignored' WHEN verdict = 'paused' THEN 'paused' ELSE 'active' END;",
      );
    }
    if (!hasColumn(db, "segments", "ignored_reason")) {
      db.exec("ALTER TABLE segments ADD COLUMN ignored_reason TEXT;");
    }
  }
  if (hasTable(db, "signals")) {
    if (!hasColumn(db, "signals", "pipeline_slug")) {
      db.exec("ALTER TABLE signals ADD COLUMN pipeline_slug TEXT NOT NULL DEFAULT 'default';");
    }
    if (!hasColumn(db, "signals", "homou_company_id")) {
      db.exec("ALTER TABLE signals ADD COLUMN homou_company_id TEXT;");
    }
    if (!hasColumn(db, "signals", "homou_contact_id")) {
      db.exec("ALTER TABLE signals ADD COLUMN homou_contact_id TEXT;");
    }
  }
  if (hasTable(db, "enrichment_runs")) {
    if (!hasColumn(db, "enrichment_runs", "homou_company_id")) {
      db.exec("ALTER TABLE enrichment_runs ADD COLUMN homou_company_id TEXT;");
    }
    if (!hasColumn(db, "enrichment_runs", "homou_contact_id")) {
      db.exec("ALTER TABLE enrichment_runs ADD COLUMN homou_contact_id TEXT;");
    }
    if (!hasColumn(db, "enrichment_runs", "holds_json")) {
      db.exec("ALTER TABLE enrichment_runs ADD COLUMN holds_json TEXT NOT NULL DEFAULT '[]';");
    }
  }
  if (hasTable(db, "outreach_drafts")) {
    if (!hasColumn(db, "outreach_drafts", "pipeline_slug")) {
      db.exec("ALTER TABLE outreach_drafts ADD COLUMN pipeline_slug TEXT NOT NULL DEFAULT 'default';");
    }
    if (!hasColumn(db, "outreach_drafts", "homou_company_id")) {
      db.exec("ALTER TABLE outreach_drafts ADD COLUMN homou_company_id TEXT;");
    }
    if (!hasColumn(db, "outreach_drafts", "homou_contact_id")) {
      db.exec("ALTER TABLE outreach_drafts ADD COLUMN homou_contact_id TEXT;");
    }
    if (!hasColumn(db, "outreach_drafts", "homou_approval_id")) {
      db.exec("ALTER TABLE outreach_drafts ADD COLUMN homou_approval_id TEXT;");
    }
    if (!hasColumn(db, "outreach_drafts", "recipient_email")) {
      db.exec("ALTER TABLE outreach_drafts ADD COLUMN recipient_email TEXT;");
    }
    if (!hasColumn(db, "outreach_drafts", "recipient_handle")) {
      db.exec("ALTER TABLE outreach_drafts ADD COLUMN recipient_handle TEXT;");
    }
  }
  if (hasTable(db, "content_items") && !hasColumn(db, "content_items", "pipeline_slug")) {
    db.exec("ALTER TABLE content_items ADD COLUMN pipeline_slug TEXT NOT NULL DEFAULT 'default';");
  }
}

export function defaultDbPath(): string {
  const fromEnv = process.env["AUTOGTM_DB"];
  if (fromEnv && fromEnv.trim().length > 0) {
    return fromEnv.trim();
  }
  return join(homedir(), ".autogtm", "gtm.sqlite");
}

function switchOffUnusedSharing(db: DatabaseSync): void {
  if (queryOne<{ user_version: number }>(db, "PRAGMA user_version")?.user_version !== 0) return;
  db.exec(`
    BEGIN IMMEDIATE;
    UPDATE workspaces SET modules_json = json_set(modules_json, '$.enabled.sync', json('false')), sync_mode = 'local'
    WHERE json_extract(modules_json, '$.enabled.sync') = 1
      AND NOT EXISTS (
        SELECT 1 FROM _sync
        WHERE workspace_id = workspaces.id AND (record_kind = 'cursor' OR (record_kind = 'outbox_op' AND status = 'synced'))
      );
    PRAGMA user_version = 1;
    COMMIT;
  `);
}

function configureDatabase(db: DatabaseSync, isMemory: boolean): DatabaseSync {
  if (!isMemory) {
    db.exec("PRAGMA journal_mode = WAL;");
  }
  db.exec("PRAGMA foreign_keys = ON;");
  db.exec("PRAGMA busy_timeout = 5000;");
  db.exec(SCHEMA_DDL);
  ensureSchemaMigrations(db);
  db.exec(SCHEMA_INDEXES_DDL);
  switchOffUnusedSharing(db);
  return db;
}

export function openDatabase(dbPath = defaultDbPath()): DatabaseSync {
  if (dbPath === ":memory:") {
    return createInMemoryDatabase();
  }
  mkdirSync(dirname(dbPath), { recursive: true });
  const db = new DatabaseSync(dbPath);
  return configureDatabase(db, false);
}

export function createInMemoryDatabase(): DatabaseSync {
  const db = new DatabaseSync(":memory:");
  return configureDatabase(db, true);
}

export function queryAll<T>(db: DatabaseSync, sql: string, ...params: SQLInputValue[]): T[] {
  return db.prepare(sql).all(...params) as unknown as T[];
}

export function queryOne<T>(db: DatabaseSync, sql: string, ...params: SQLInputValue[]): T | undefined {
  return db.prepare(sql).get(...params) as T | undefined;
}

export function defaultHomouProfileDir(slug: string): string {
  return join(homedir(), ".homou", "profiles", slug);
}

export function createWorkspace(
  db: DatabaseSync,
  params: Pick<WorkspaceRow, "id" | "slug" | "name" | "sync_mode" | "sync_url"> &
    Partial<Pick<WorkspaceRow, "domain" | "homou_url" | "homou_profile_dir" | "homou_token_ref" | "brief_json">> & {
      modules: WorkspaceModulesConfig;
    },
): WorkspaceRow {
  const nowMs = Date.now();
  db.prepare(
    `INSERT INTO workspaces (
      id, slug, name, domain, homou_url, homou_profile_dir, homou_token_ref,
      brief_json, modules_json, safety_json, sync_mode, sync_url, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    params.id,
    params.slug,
    params.name,
    params.domain ?? null,
    params.homou_url ?? null,
    params.homou_profile_dir ?? defaultHomouProfileDir(params.slug),
    params.homou_token_ref ?? null,
    params.brief_json ?? "{}",
    JSON.stringify(params.modules),
    JSON.stringify(parseSafetyConfig(null)),
    params.sync_mode,
    params.sync_url,
    nowMs,
    nowMs,
  );
  return requireWorkspace(db, params.id);
}

export function requireWorkspace(db: DatabaseSync, id: string): WorkspaceRow {
  const row = queryOne<WorkspaceRow>(db, "SELECT * FROM workspaces WHERE id = ?", id);
  if (!row) throw new Error(`Workspace ${id} not found`);
  return row;
}

export function insertSuppression(
  db: DatabaseSync,
  row: Pick<SuppressionRow, "digest" | "kind" | "reason" | "source_workspace_id" | "created_by"> &
    Partial<Pick<SuppressionRow, "scope" | "value_hint" | "created_at">>,
): boolean {
  const result = db
    .prepare(
      `INSERT OR IGNORE INTO suppressions (
        digest, scope, kind, reason, value_hint, source_workspace_id, created_by, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      row.digest,
      row.scope ?? "global",
      row.kind,
      row.reason,
      row.value_hint ?? null,
      row.source_workspace_id,
      row.created_by,
      row.created_at ?? Date.now(),
    );
  return Number(result.changes) > 0;
}

export function indexFtsGtm(
  db: DatabaseSync,
  workspaceId: string,
  entityType: string,
  entityId: string,
  title: string,
  body: string,
): void {
  db.prepare("DELETE FROM fts_gtm WHERE workspace_id = ? AND entity_type = ? AND entity_id = ?").run(
    workspaceId,
    entityType,
    entityId,
  );
  db.prepare("INSERT INTO fts_gtm (workspace_id, entity_type, entity_id, title, body) VALUES (?, ?, ?, ?, ?)").run(
    workspaceId,
    entityType,
    entityId,
    title,
    body,
  );
}

export function upsertEntityLink(
  db: DatabaseSync,
  params: {
    workspaceId: string;
    localKind: string;
    localKey: string;
    homouTable: string;
    homouId: string;
    metadata?: Record<string, unknown>;
    nowMs?: number;
  },
): EntityLinkRow {
  const nowMs = params.nowMs ?? Date.now();
  const existing = queryOne<EntityLinkRow>(
    db,
    "SELECT * FROM entity_links WHERE workspace_id = ? AND local_kind = ? AND local_key = ?",
    params.workspaceId,
    params.localKind,
    params.localKey,
  );
  if (existing) {
    const mergedMeta = params.metadata
      ? JSON.stringify({ ...parseJsonObject(existing.metadata_json), ...params.metadata })
      : existing.metadata_json;
    db.prepare(
      "UPDATE entity_links SET homou_table = ?, homou_id = ?, metadata_json = ?, updated_at = ? WHERE id = ?",
    ).run(params.homouTable, params.homouId, mergedMeta, nowMs, existing.id);
    return queryOne<EntityLinkRow>(db, "SELECT * FROM entity_links WHERE id = ?", existing.id) ?? existing;
  }
  const id = createUlid(nowMs);
  db.prepare(
    `INSERT INTO entity_links (
      id, workspace_id, local_kind, local_key, homou_table, homou_id, metadata_json, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    params.workspaceId,
    params.localKind,
    params.localKey,
    params.homouTable,
    params.homouId,
    JSON.stringify(params.metadata ?? {}),
    nowMs,
  );
  return (
    queryOne<EntityLinkRow>(db, "SELECT * FROM entity_links WHERE id = ?", id) ?? {
      id,
      workspace_id: params.workspaceId,
      local_kind: params.localKind,
      local_key: params.localKey,
      homou_table: params.homouTable,
      homou_id: params.homouId,
      metadata_json: JSON.stringify(params.metadata ?? {}),
      updated_at: nowMs,
    }
  );
}

export function replaceHomouId(db: DatabaseSync, workspaceId: string, from: string, to: string): void {
  const nowMs = Date.now();
  for (const table of ["outreach_drafts", "signals", "enrichment_runs"] as const) {
    db.prepare(
      `UPDATE ${table}
       SET homou_company_id = CASE homou_company_id WHEN ? THEN ? ELSE homou_company_id END,
           homou_contact_id = CASE homou_contact_id WHEN ? THEN ? ELSE homou_contact_id END
           ${table === "enrichment_runs" ? "" : `, updated_at = ${nowMs}`}
       WHERE workspace_id = ? AND ? IN (homou_company_id, homou_contact_id)`,
    ).run(from, to, from, to, workspaceId, from);
  }
  db.prepare(
    "UPDATE entity_links SET metadata_json = replace(metadata_json, ?, ?), updated_at = ? WHERE workspace_id = ? AND instr(metadata_json, ?) > 0",
  ).run(`"${from}"`, `"${to}"`, nowMs, workspaceId, `"${from}"`);
  db.prepare("UPDATE OR REPLACE _sync SET record_key = ? WHERE workspace_id = ? AND record_kind = 'lease_cache' AND record_key = ?").run(
    `contact:${to}`,
    workspaceId,
    `contact:${from}`,
  );
}

export function findEntityLink(
  db: DatabaseSync,
  workspaceId: string,
  localKind: string,
  localKeyOrHomouId: string,
): EntityLinkRow | undefined {
  return queryOne<EntityLinkRow>(
    db,
    `SELECT * FROM entity_links
     WHERE workspace_id = ? AND local_kind = ? AND (local_key = ? OR homou_id = ? OR id = ?)
     LIMIT 1`,
    workspaceId,
    localKind,
    localKeyOrHomouId,
    localKeyOrHomouId,
    localKeyOrHomouId,
  );
}

export function findContact(db: DatabaseSync, workspaceId: string, ref: string): EntityLinkRow | undefined {
  return (
    findEntityLink(db, workspaceId, "contact", ref) ??
    queryOne<EntityLinkRow>(
      db,
      `SELECT * FROM entity_links
       WHERE workspace_id = ? AND local_kind = 'contact'
         AND (lower(json_extract(metadata_json, '$.email')) = lower(?)
           OR ltrim(lower(json_extract(metadata_json, '$.x_handle')), '@') = ltrim(lower(?), '@'))
       LIMIT 1`,
      workspaceId,
      ref,
      ref,
    )
  );
}

export function listEntityLinks(
  db: DatabaseSync,
  workspaceId: string,
  localKind: string,
  limit = 100,
): EntityLinkRow[] {
  return queryAll<EntityLinkRow>(
    db,
    "SELECT * FROM entity_links WHERE workspace_id = ? AND local_kind = ? ORDER BY updated_at DESC LIMIT ?",
    workspaceId,
    localKind,
    limit,
  );
}

export function defaultModulesConfig(): WorkspaceModulesConfig {
  return {
    enabled: {
      signals: false,
      content: false,
      claims: false,
      events: false,
      scoreboard: false,
      multi_pipeline: false,
      sync: false,
    },
    labels: {
      org: "Account",
      contact: "Contact",
      entry: "Opportunity",
    },
    pipelines: [
      {
        slug: "default",
        name: "Pipeline",
        status: "active",
        stages: [...DEFAULT_PIPELINE_STAGES],
      },
    ],
  };
}

export function parseWorkspaceModules(raw: string | null | undefined): WorkspaceModulesConfig {
  const fallback = defaultModulesConfig();
  const parsed = parseJsonObject(raw);
  const rawEnabled = isJsonObject(parsed["enabled"]) ? parsed["enabled"] : parsed;
  const enabled: Record<OptionalModule, boolean> = { ...fallback.enabled };
  for (const mod of OPTIONAL_MODULES) {
    const flag = readBoolean(rawEnabled, mod);
    if (flag !== undefined) {
      enabled[mod] = flag;
    }
  }
  const rawLabels = isJsonObject(parsed["labels"]) ? parsed["labels"] : {};
  const labels = {
    org: readString(rawLabels, "org") ?? fallback.labels.org,
    contact: readString(rawLabels, "contact") ?? fallback.labels.contact,
    entry: readString(rawLabels, "entry") ?? fallback.labels.entry,
  };
  const rawPipelines = parsed["pipelines"];
  const pipelines: PipelineDefinition[] = [];
  if (Array.isArray(rawPipelines)) {
    for (const item of rawPipelines) {
      if (!isJsonObject(item)) {
        continue;
      }
      const slug = readNonEmptyString(item, "slug");
      if (!slug) {
        continue;
      }
      const stages = readStringArray(item, "stages");
      const name = readNonEmptyString(item, "name") ?? slug;
      const rawStatus = readNonEmptyString(item, "status");
      const status = rawStatus === "paused" ? "paused" : "active";
      const goal = readNonEmptyString(item, "goal");
      pipelines.push({
        slug,
        name,
        status,
        ...(goal ? { goal } : {}),
        stages: stages.length > 0 ? stages : [...DEFAULT_PIPELINE_STAGES],
      });
    }
  }
  return {
    enabled,
    labels,
    pipelines: pipelines.length > 0 ? pipelines : fallback.pipelines,
  };
}

export function parseSafetyConfig(raw: string | null | undefined): SafetyConfig {
  const parsed = parseJsonObject(raw);
  return {
    armed: readBoolean(parsed, "armed") ?? false,
    autoSend: false,
    budgetCapCents: readNumber(parsed, "budgetCapCents") ?? 2500,
  };
}
