// spec/engine/index.md, "Story: Configure composable project modules"
import { chmodSync, closeSync, mkdirSync, openSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { inTransaction, queryOne } from "./database.ts";
import { SCHEMA_DDL, SCHEMA_INDEXES_DDL } from "./schema.ts";
import { applyStops } from "./suppressions.ts";

const SCHEMA_VERSION = 7;
const LOCK_WAIT_MS = 15_000;
const SQLITE_BUSY = 5;
const OWNER_ONLY = 0o600;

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
  if (hasTable(db, "outreach_drafts") && !hasColumn(db, "outreach_drafts", "homou_approval_url")) {
    db.exec("ALTER TABLE outreach_drafts ADD COLUMN homou_approval_url TEXT;");
  }
  if (hasTable(db, "outreach_drafts") && !hasColumn(db, "outreach_drafts", "message_kind")) {
    db.exec("ALTER TABLE outreach_drafts ADD COLUMN message_kind TEXT;");
    db.exec("ALTER TABLE outreach_drafts ADD COLUMN post_url TEXT;");
    db.exec("ALTER TABLE outreach_drafts ADD COLUMN card_address TEXT;");
  }
  if (hasTable(db, "suppressions") && !hasColumn(db, "suppressions", "delivered_to_json")) {
    db.exec("ALTER TABLE suppressions ADD COLUMN delivered_to_json TEXT NOT NULL DEFAULT '[]';");
    db.exec("ALTER TABLE suppressions ADD COLUMN alias_of TEXT;");
  }
  if (hasTable(db, "suppressions") && !hasColumn(db, "suppressions", "old_code")) {
    db.exec("ALTER TABLE suppressions ADD COLUMN old_code INTEGER NOT NULL DEFAULT 1;");
  }
  if (hasTable(db, "content_items") && !hasColumn(db, "content_items", "pipeline_slug")) {
    db.exec("ALTER TABLE content_items ADD COLUMN pipeline_slug TEXT NOT NULL DEFAULT 'default';");
  }
  if (hasTable(db, "content_items") && !hasColumn(db, "content_items", "page_path")) {
    db.exec("ALTER TABLE content_items ADD COLUMN page_path TEXT;");
    db.exec("ALTER TABLE content_items ADD COLUMN target_keyword TEXT;");
    db.exec("ALTER TABLE content_items ADD COLUMN meta_title TEXT;");
    db.exec("ALTER TABLE content_items ADD COLUMN meta_description TEXT;");
  }
  if (hasTable(db, "content_items") && !hasColumn(db, "content_items", "influencer_slug")) {
    db.exec("ALTER TABLE content_items ADD COLUMN influencer_slug TEXT;");
    db.exec("ALTER TABLE content_items ADD COLUMN hook TEXT;");
    db.exec("ALTER TABLE content_items ADD COLUMN asset_path TEXT;");
    db.exec("ALTER TABLE content_items ADD COLUMN disclosure TEXT;");
    db.exec("ALTER TABLE content_items ADD COLUMN posts_json TEXT NOT NULL DEFAULT '{}';");
  }
  if (hasTable(db, "workspaces") && !hasColumn(db, "workspaces", "postiz_url")) {
    db.exec("ALTER TABLE workspaces ADD COLUMN postiz_url TEXT;");
    db.exec("ALTER TABLE workspaces ADD COLUMN postiz_key_ref TEXT;");
  }
  if (hasTable(db, "influencer_channels") && !hasColumn(db, "influencer_channels", "postiz_id")) {
    db.exec("ALTER TABLE influencer_channels ADD COLUMN postiz_id TEXT;");
    db.exec("ALTER TABLE influencer_channels ADD COLUMN postiz_name TEXT;");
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
  db.exec(`
    UPDATE workspaces SET modules_json = json_set(modules_json, '$.enabled.sync', json('false')), sync_mode = 'local'
    WHERE json_extract(modules_json, '$.enabled.sync') = 1
      AND NOT EXISTS (
        SELECT 1 FROM _sync
        WHERE workspace_id = workspaces.id AND (record_kind = 'cursor' OR (record_kind = 'outbox_op' AND status = 'synced'))
      );
  `);
}

function forgetNamesFromX(db: DatabaseSync): void {
  db.exec(`
    UPDATE outreach_drafts SET recipient_handle = NULL
    WHERE channel NOT IN ('email', 'sms', 'x') AND recipient_handle IN (
      SELECT json_extract(metadata_json, '$.x_handle') FROM entity_links WHERE local_kind = 'contact' AND homou_id = outreach_drafts.homou_contact_id
    );
  `);
}

function readVersion(db: DatabaseSync): number {
  return queryOne<{ user_version: number }>(db, "PRAGMA user_version")?.user_version ?? 0;
}

function preferWriteAheadLog(db: DatabaseSync): void {
  try {
    db.exec("PRAGMA journal_mode = WAL;");
  } catch (err) {
    const isBusy = err instanceof Error && "errcode" in err && (Number(err.errcode) & 0xff) === SQLITE_BUSY;
    if (!isBusy) throw err;
  }
}

function upgradeDatabase(db: DatabaseSync): void {
  if (readVersion(db) >= SCHEMA_VERSION) return;
  inTransaction(db, () => {
    const version = readVersion(db);
    if (version >= SCHEMA_VERSION) return;
    db.exec(SCHEMA_DDL);
    ensureSchemaMigrations(db);
    db.exec(SCHEMA_INDEXES_DDL);
    if (version === 0) switchOffUnusedSharing(db);
    if (version < 4) forgetNamesFromX(db);
    applyStops(db);
    db.exec(`PRAGMA user_version = ${SCHEMA_VERSION};`);
  });
}

function allowing(code: "EEXIST" | "ENOENT", work: () => void): void {
  try {
    work();
  } catch (err) {
    if (!(err instanceof Error && "code" in err && err.code === code)) throw err;
  }
}

function keepPrivate(dbPath: string): void {
  mkdirSync(dirname(dbPath), { recursive: true });
  allowing("EEXIST", () => {
    closeSync(openSync(dbPath, "ax", OWNER_ONLY));
  });
  const { mode, uid } = statSync(dbPath);
  if ((mode & 0o077) === 0 || uid !== process.getuid?.()) return;
  for (const path of [dbPath, `${dbPath}-wal`, `${dbPath}-shm`]) {
    allowing("ENOENT", () => {
      chmodSync(path, OWNER_ONLY);
    });
  }
}

export function openDatabase(dbPath = defaultDbPath()): DatabaseSync {
  if (dbPath !== ":memory:") keepPrivate(dbPath);
  const db = new DatabaseSync(dbPath, { timeout: LOCK_WAIT_MS });
  db.exec("PRAGMA foreign_keys = ON;");
  upgradeDatabase(db);
  preferWriteAheadLog(db);
  return db;
}

export function createInMemoryDatabase(): DatabaseSync {
  return openDatabase(":memory:");
}
