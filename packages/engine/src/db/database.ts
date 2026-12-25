// spec/engine/index.md, "Story: Configure composable project modules"
import { mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { SQLInputValue } from "node:sqlite";
import { isJsonObject, parseJsonObject, readBoolean, readNonEmptyString, readNumber, readString, readStringArray } from "../core/json.ts";
import { OPTIONAL_MODULES } from "../core/types.ts";
import type { OptionalModule, PipelineDefinition, SafetyConfig, WorkspaceModulesConfig } from "../core/types.ts";
import { SCHEMA_DDL, SCHEMA_INDEXES_DDL } from "./schema.ts";

export type GtmDatabase = DatabaseSync;

const DEFAULT_PIPELINE_STAGES = ["research", "qualified", "outreach", "replied", "meeting", "won", "lost"];

function hasColumn(db: DatabaseSync, table: string, column: string): boolean {
  const rows = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name?: string }>;
  return rows.some((row) => row.name === column);
}

export function ensureSchemaMigrations(db: DatabaseSync): void {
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
  if (!hasColumn(db, "signals", "pipeline_slug")) {
    db.exec("ALTER TABLE signals ADD COLUMN pipeline_slug TEXT NOT NULL DEFAULT 'default';");
  }
  if (!hasColumn(db, "outreach_drafts", "pipeline_slug")) {
    db.exec("ALTER TABLE outreach_drafts ADD COLUMN pipeline_slug TEXT NOT NULL DEFAULT 'default';");
  }
  if (!hasColumn(db, "content_items", "pipeline_slug")) {
    db.exec("ALTER TABLE content_items ADD COLUMN pipeline_slug TEXT NOT NULL DEFAULT 'default';");
  }
}

export function defaultDbPath(): string {
  const fromEnv = process.env["AUTOGTM_DB"];
  if (fromEnv && fromEnv.trim().length > 0) {
    return fromEnv.trim();
  }
  return join(homedir(), ".autogtm", "v2.sqlite");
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
  return db.prepare(sql).get(...params) as unknown as T | undefined;
}

export function indexFtsEntity(
  db: DatabaseSync,
  workspaceId: string,
  entityType: string,
  entityId: string,
  title: string,
  body: string,
): void {
  db.prepare(
    "DELETE FROM fts_entities WHERE workspace_id = ? AND entity_type = ? AND entity_id = ?",
  ).run(workspaceId, entityType, entityId);
  db.prepare(
    "INSERT INTO fts_entities (workspace_id, entity_type, entity_id, title, body) VALUES (?, ?, ?, ?, ?)",
  ).run(workspaceId, entityType, entityId, title, body);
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
    dailySendCap: readNumber(parsed, "dailySendCap") ?? 30,
  };
}
