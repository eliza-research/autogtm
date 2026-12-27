// spec/engine/index.md, "Story: Configure composable project modules"
import { homedir } from "node:os";
import { join } from "node:path";
import type { DatabaseSync, SQLInputValue } from "node:sqlite";
import { isJsonObject, parseJsonObject, readBoolean, readNonEmptyString, readNumber, readString, readStringArray } from "../core/json.ts";
import { OPTIONAL_MODULES } from "../core/types.ts";
import type {
  EntityLinkRow,
  OptionalModule,
  PipelineDefinition,
  SafetyConfig,
  WorkspaceModulesConfig,
  WorkspaceRow,
} from "../core/types.ts";
import { createUlid } from "../core/ulid.ts";

export const DEFAULT_PIPELINE_STAGES = ["research", "qualified", "outreach", "replied", "meeting", "won", "lost"];

export function inTransaction<T>(db: DatabaseSync, work: () => T): T {
  if (db.isTransaction) return work();
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = work();
    db.exec("COMMIT");
    return result;
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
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
  return inTransaction(db, () => {
    const nowMs = params.nowMs ?? Date.now();
    const existing = queryOne<EntityLinkRow>(
      db,
      "SELECT * FROM entity_links WHERE workspace_id = ? AND local_kind = ? AND local_key = ?",
      params.workspaceId,
      params.localKind,
      params.localKey,
    );
    const earlier = parseJsonObject(existing?.metadata_json);
    const isStopped = earlier["restriction"] === "do_not_contact";
    const metadata = { ...earlier, ...params.metadata, ...(isStopped ? { restriction: "do_not_contact", readiness: "fenced" } : {}) };
    const id = existing?.id ?? createUlid(nowMs);
    db.prepare(
      `INSERT INTO entity_links (id, workspace_id, local_kind, local_key, homou_table, homou_id, metadata_json, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         homou_table = excluded.homou_table, homou_id = excluded.homou_id, metadata_json = excluded.metadata_json, updated_at = excluded.updated_at`,
    ).run(id, params.workspaceId, params.localKind, params.localKey, params.homouTable, params.homouId, JSON.stringify(metadata), nowMs);
    const link = queryOne<EntityLinkRow>(db, "SELECT * FROM entity_links WHERE id = ?", id);
    if (!link) throw new Error(`${params.localKind} ${params.localKey} was not saved`);
    return link;
  });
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
           OR ltrim(lower(json_extract(metadata_json, '$.x_handle')), '@') = ltrim(lower(?), '@')
           OR json_extract(metadata_json, '$.phone') = ?)
       LIMIT 1`,
      workspaceId,
      ref,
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
