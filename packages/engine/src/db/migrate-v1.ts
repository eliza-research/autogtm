// spec/engine/index.md, "Story: Enforce outreach safety"
import { statSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import {
  isJsonObject,
  normalizeDomain,
  parseJsonObject,
  readBoolean,
  readNonEmptyString,
  readNumber,
  readObject,
  readString,
  readStringArray,
  slugify,
} from "../core/json.ts";
import type { JsonObject } from "../core/json.ts";
import { computeCopySha256, hashSuppressionTarget } from "../core/safety.ts";
import { DEFAULT_SYNC_URL } from "../core/types.ts";
import type { MigrateV1Options, MigrateV1Report } from "../core/types.ts";
import { createUlid } from "../core/ulid.ts";
import { defaultModulesConfig, indexFtsEntity, openDatabase, queryAll, queryOne } from "./database.ts";

interface V1DocumentRow {
  scope: string;
  collection: string;
  key: string;
  data: string;
}

interface MigrationState {
  target: DatabaseSync;
  nowMs: number;
  counters: {
    workspaces: number;
    segments: number;
    orgs: number;
    contacts: number;
    entries: number;
    signals: number;
    drafts: number;
    messages: number;
    suppressions: number;
  };
  skipped: Set<string>;
  wsCache: Map<string, string>;
  orgKeyToId: Map<string, string>;
  orgDomainToId: Map<string, string>;
  contactKeyToId: Map<string, string>;
}

function unwrapPayload(raw: JsonObject): JsonObject {
  const inner = raw["data"];
  return isJsonObject(inner) ? inner : raw;
}

function normalizeCollection(name: string): string {
  return name.trim().toLowerCase();
}

function isSkippedCollection(col: string): boolean {
  return (
    col === "library-import" ||
    col === "alias" ||
    col === "mode" ||
    col === "crm-import" ||
    col === "crm-route" ||
    col === "crm-definition" ||
    col.startsWith("fts") ||
    col.includes("project_library")
  );
}

function ensureWorkspace(
  state: MigrationState,
  slug: string,
  name: string,
  domain: string | null,
  brief: JsonObject,
): string {
  const cleanSlug = slugify(slug);
  const cached = state.wsCache.get(cleanSlug);
  if (cached) {
    return cached;
  }
  const existing = queryOne<{ id: string }>(state.target, "SELECT id FROM workspaces WHERE slug = ?", cleanSlug);
  if (existing) {
    state.wsCache.set(cleanSlug, existing.id);
    return existing.id;
  }
  const id = createUlid(state.nowMs);
  const modules = defaultModulesConfig();
  modules.enabled.signals = true;
  modules.enabled.claims = true;
  modules.enabled.events = true;
  modules.enabled.multi_pipeline = true;
  state.target
    .prepare(
      `INSERT INTO workspaces (
        id, slug, name, domain, brief_json, modules_json, safety_json, sync_mode, sync_url, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 'local', ?, ?, ?)`,
    )
    .run(
      id,
      cleanSlug,
      name,
      domain,
      JSON.stringify(brief),
      JSON.stringify(modules),
      JSON.stringify({ armed: false, autoSend: false, budgetCapCents: 2500, dailySendCap: 30 }),
      DEFAULT_SYNC_URL,
      state.nowMs,
      state.nowMs,
    );
  state.wsCache.set(cleanSlug, id);
  state.counters.workspaces += 1;
  return id;
}

function resolveWorkspaceForScope(state: MigrationState, scope: string): string {
  const cleanScope = scope === "workspace" || scope.trim().length === 0 ? "default" : scope;
  return ensureWorkspace(state, cleanScope, cleanScope, null, {});
}

function normalizeEmailStatus(raw: string | undefined): string {
  const allowed = new Set([
    "unknown",
    "published",
    "vendor_verified",
    "inferred_only",
    "catch_all_unverified",
    "risky",
    "invalid",
    "bounced",
    "withheld",
  ]);
  return raw && allowed.has(raw) ? raw : "unknown";
}

function parseTimestampMs(raw: unknown, fallback: number): number {
  if (typeof raw === "number" && Number.isFinite(raw)) {
    return raw > 1_000_000_000_000 ? Math.trunc(raw) : Math.trunc(raw * 1000);
  }
  if (typeof raw === "string" && raw.trim().length > 0) {
    const parsed = Date.parse(raw);
    if (Number.isFinite(parsed)) {
      return parsed;
    }
  }
  return fallback;
}

function migrateProductsAndSegments(state: MigrationState, docs: readonly V1DocumentRow[]): void {
  for (const doc of docs) {
    const col = normalizeCollection(doc.collection);
    if (col !== "product" && col !== "products") {
      continue;
    }
    const parsed = parseJsonObject(doc.data);
    const brief = readObject(parsed, "brief");
    const slug = readNonEmptyString(brief, "id") ?? readNonEmptyString(parsed, "slug") ?? doc.key;
    const name = readNonEmptyString(brief, "name") ?? readNonEmptyString(parsed, "name") ?? slug;
    const domain = normalizeDomain(readString(brief, "url") ?? readString(parsed, "domain"));
    ensureWorkspace(state, slug, name, domain, brief);
  }

  for (const doc of docs) {
    const col = normalizeCollection(doc.collection);
    if (col !== "segment" && col !== "segments" && col !== "prospect-segment") {
      continue;
    }
    const wsId = resolveWorkspaceForScope(state, doc.scope);
    const parsed = unwrapPayload(parseJsonObject(doc.data));
    const slug = slugify(readNonEmptyString(parsed, "slug") ?? readNonEmptyString(parsed, "id") ?? doc.key);
    const name = readNonEmptyString(parsed, "name") ?? slug;
    const existing = queryOne<{ id: string }>(
      state.target,
      "SELECT id FROM segments WHERE workspace_id = ? AND slug = ?",
      wsId,
      slug,
    );
    if (existing) {
      continue;
    }
    const icpJson = JSON.stringify({
      problem: readString(parsed, "problem") ?? "",
      roles: readStringArray(parsed, "roles"),
      pitch: readString(parsed, "pitch") ?? "",
    });
    state.target
      .prepare(
        `INSERT INTO segments (
          id, workspace_id, pipeline_slug, slug, name, verdict, icp_json, experiment_json, repeat_queries_json, updated_at
        ) VALUES (?, ?, 'default', ?, ?, 'test_first', ?, '{}', '[]', ?)`,
      )
      .run(createUlid(state.nowMs), wsId, slug, name, icpJson, state.nowMs);
    state.counters.segments += 1;
  }
}

function migrateOrgs(state: MigrationState, docs: readonly V1DocumentRow[]): void {
  const orgCols = new Set(["company", "companies", "org", "orgs", "crm-company", "prospect-company", "target-list"]);
  for (const doc of docs) {
    const col = normalizeCollection(doc.collection);
    if (!orgCols.has(col)) {
      continue;
    }
    const wsId = resolveWorkspaceForScope(state, doc.scope);
    const root = parseJsonObject(doc.data);
    const payload = unwrapPayload(root);
    const name = readNonEmptyString(payload, "name") ?? readNonEmptyString(root, "name") ?? doc.key;
    const website = readNonEmptyString(payload, "website") ?? readNonEmptyString(payload, "link") ?? null;
    const domain = normalizeDomain(
      readString(payload, "canonical_domain") ?? readString(payload, "domain") ?? website,
    );
    const lookupDomainKey = domain ? `${wsId}:${domain}` : null;
    let orgId = lookupDomainKey ? state.orgDomainToId.get(lookupDomainKey) : undefined;
    if (!orgId && domain) {
      const existing = queryOne<{ id: string }>(
        state.target,
        "SELECT id FROM orgs WHERE workspace_id = ? AND canonical_domain = ? AND deleted_at IS NULL",
        wsId,
        domain,
      );
      if (existing) {
        orgId = existing.id;
        state.orgDomainToId.set(`${wsId}:${domain}`, orgId);
      }
    }
    if (!orgId) {
      orgId = createUlid(state.nowMs);
      const location = readNonEmptyString(payload, "location") ?? readNonEmptyString(payload, "country") ?? null;
      const kind = col === "target-list" ? "company" : (readNonEmptyString(payload, "kind") ?? "company");
      const aliases = readStringArray(payload, "aliases");
      const dossier = readNonEmptyString(payload, "evidence") ?? readNonEmptyString(payload, "why") ?? null;
      state.target
        .prepare(
          `INSERT INTO orgs (
            id, workspace_id, canonical_domain, name, aliases_json, kind, website, location, dossier_md, custom_json, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          orgId,
          wsId,
          domain,
          name,
          JSON.stringify(aliases),
          kind,
          website,
          location,
          dossier,
          JSON.stringify({ v1_collection: col, v1_key: doc.key }),
          state.nowMs,
        );
      indexFtsEntity(state.target, wsId, "org", orgId, name, `${domain ?? ""} ${location ?? ""} ${dossier ?? ""}`);
      if (domain) {
        state.orgDomainToId.set(`${wsId}:${domain}`, orgId);
      }
      state.counters.orgs += 1;
    }
    const v1Id = readNonEmptyString(payload, "id") ?? readNonEmptyString(root, "id") ?? doc.key;
    state.orgKeyToId.set(`${wsId}:${v1Id}`, orgId);
    if (domain) {
      state.orgKeyToId.set(`${wsId}:${domain}`, orgId);
    }

    const rawPipelines = payload["pipelines"];
    if (isJsonObject(rawPipelines)) {
      for (const [pipelineSlug, entryObj] of Object.entries(rawPipelines)) {
        if (!isJsonObject(entryObj)) {
          continue;
        }
        state.target
          .prepare(
            `INSERT INTO pipeline_entries (
              id, workspace_id, pipeline_slug, org_id, title, stage, stage_type, priority, next_step, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, 'open', 'P2', ?, ?)`,
          )
          .run(
            createUlid(state.nowMs),
            wsId,
            slugify(pipelineSlug),
            orgId,
            name,
            readNonEmptyString(entryObj, "stage") ?? "researching",
            readNonEmptyString(entryObj, "next_action") ?? null,
            state.nowMs,
          );
        state.counters.entries += 1;
      }
    }
  }
}

function migrateContacts(state: MigrationState, docs: readonly V1DocumentRow[]): void {
  const contactCols = new Set(["contact", "contacts", "crm-contact", "prospect-buyer"]);
  for (const doc of docs) {
    const col = normalizeCollection(doc.collection);
    if (!contactCols.has(col)) {
      continue;
    }
    const wsId = resolveWorkspaceForScope(state, doc.scope);
    const payload = unwrapPayload(parseJsonObject(doc.data));
    const v1ContactKey = readNonEmptyString(payload, "id") ?? readNonEmptyString(payload, "contactId") ?? doc.key;
    if (state.contactKeyToId.has(`${wsId}:${v1ContactKey}`)) {
      continue;
    }
    const name = readNonEmptyString(payload, "name") ?? v1ContactKey;
    const companyRef =
      readNonEmptyString(payload, "company_id") ??
      normalizeDomain(readString(payload, "domain")) ??
      readNonEmptyString(payload, "company");
    const orgId = companyRef ? (state.orgKeyToId.get(`${wsId}:${companyRef}`) ?? null) : null;
    const email = readNonEmptyString(payload, "email") ?? null;
    const banned = readBoolean(payload, "banned") ?? false;
    const contactId = createUlid(state.nowMs);

    state.target
      .prepare(
        `INSERT INTO contacts (
          id, workspace_id, org_id, name, title, role, email, email_status, catch_all, linkedin_url,
          timezone, readiness, restriction, custom_json, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        contactId,
        wsId,
        orgId,
        name,
        readNonEmptyString(payload, "title") ?? null,
        readNonEmptyString(payload, "role") ?? readNonEmptyString(payload, "authority") ?? "buyer",
        email,
        normalizeEmailStatus(readString(payload, "email_status")),
        readBoolean(payload, "catch_all") ? 1 : 0,
        readNonEmptyString(payload, "linkedin") ?? readNonEmptyString(payload, "linkedin_url") ?? null,
        readNonEmptyString(payload, "timezone") ?? readNonEmptyString(payload, "timeZone") ?? null,
        banned ? "fenced" : email ? "ready" : "needs_email",
        banned ? "do_not_contact" : "none",
        JSON.stringify({ v1_collection: col, v1_key: doc.key }),
        state.nowMs,
      );
    indexFtsEntity(state.target, wsId, "contact", contactId, name, `${email ?? ""} ${readString(payload, "title") ?? ""}`);
    state.contactKeyToId.set(`${wsId}:${v1ContactKey}`, contactId);
    state.counters.contacts += 1;

    if (banned && email) {
      state.target
        .prepare(
          `INSERT OR IGNORE INTO suppressions (
            digest, scope, kind, reason, value_hint, source_workspace_id, created_by, created_at
          ) VALUES (?, 'global', 'email', 'do_not_contact', ?, ?, 'migrate-v1', ?)`,
        )
        .run(hashSuppressionTarget(email, "email"), `${email.slice(0, 3)}***`, wsId, state.nowMs);
      state.counters.suppressions += 1;
    }

    if (orgId === null) {
      state.target
        .prepare(
          `INSERT INTO pipeline_entries (
            id, workspace_id, pipeline_slug, contact_id, title, stage, stage_type, priority, updated_at
          ) VALUES (?, ?, 'default', ?, ?, 'researching', 'open', 'P2', ?)`,
        )
        .run(createUlid(state.nowMs), wsId, contactId, name, state.nowMs);
      state.counters.entries += 1;
    }
  }
}

function migrateRemainingCollections(state: MigrationState, docs: readonly V1DocumentRow[]): void {
  const handledEarlier = new Set([
    "product", "products", "segment", "segments", "prospect-segment",
    "company", "companies", "org", "orgs", "crm-company", "prospect-company", "target-list",
    "contact", "contacts", "crm-contact", "prospect-buyer",
  ]);

  for (const doc of docs) {
    const col = normalizeCollection(doc.collection);
    if (handledEarlier.has(col)) {
      continue;
    }
    if (col === "crm-deal" || col === "crm-event") {
      const wsId = resolveWorkspaceForScope(state, doc.scope);
      const payload = unwrapPayload(parseJsonObject(doc.data));
      const companyId = readNonEmptyString(payload, "company_id");
      const orgId = companyId ? (state.orgKeyToId.get(`${wsId}:${companyId}`) ?? null) : null;
      const deadline =
        col === "crm-event" && readString(payload, "start_date")
          ? parseTimestampMs(payload["start_date"], state.nowMs)
          : null;
      state.target
        .prepare(
          `INSERT INTO pipeline_entries (
            id, workspace_id, pipeline_slug, org_id, title, stage, stage_type, priority, deadline_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, 'open', 'P2', ?, ?)`,
        )
        .run(
          createUlid(state.nowMs),
          wsId,
          col === "crm-event" ? "events" : slugify(readNonEmptyString(payload, "pipeline") ?? "sales"),
          orgId,
          readNonEmptyString(payload, "name") ?? doc.key,
          col === "crm-event" ? "identified" : (readNonEmptyString(payload, "hubspot_stage") ?? "open"),
          deadline,
          state.nowMs,
        );
      state.counters.entries += 1;
      continue;
    }
    if (col === "prospect-signal" || col === "signal" || col === "signals") {
      const wsId = resolveWorkspaceForScope(state, doc.scope);
      const payload = unwrapPayload(parseJsonObject(doc.data));
      const domain = normalizeDomain(readString(payload, "domain"));
      state.target
        .prepare(
          `INSERT OR IGNORE INTO signals (
            id, workspace_id, org_id, kind, lane, tier, score, source_adapter, external_id, source_url,
            summary, status, observed_at, updated_at
          ) VALUES (?, ?, ?, ?, 'trigger', 'warm', 65, 'v1_import', ?, ?, ?, 'new', ?, ?)`,
        )
        .run(
          createUlid(state.nowMs),
          wsId,
          domain ? (state.orgDomainToId.get(`${wsId}:${domain}`) ?? null) : null,
          readNonEmptyString(payload, "kind") ?? "switching_pain",
          doc.key,
          readNonEmptyString(payload, "source") ?? null,
          readNonEmptyString(payload, "evidence") ?? readNonEmptyString(payload, "summary") ?? doc.key,
          parseTimestampMs(payload["at"] ?? payload["observedOn"], state.nowMs),
          state.nowMs,
        );
      state.counters.signals += 1;
      continue;
    }
    if (col === "draft" || col === "drafts" || col === "approval" || col === "approvals" || col === "outreach-draft") {
      const wsId = resolveWorkspaceForScope(state, doc.scope);
      const payload = unwrapPayload(parseJsonObject(doc.data));
      const subject = readNonEmptyString(payload, "subject") ?? null;
      const body = readNonEmptyString(payload, "body") ?? readNonEmptyString(payload, "text") ?? "";
      const contactRef = readNonEmptyString(payload, "contact_id") ?? readNonEmptyString(payload, "contactId");
      state.target
        .prepare(
          `INSERT INTO outreach_drafts (
            id, workspace_id, contact_id, channel, subject, body, lint_status, copy_sha256, status,
            created_by, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, 'pending', ?, 'pending_approval', 'migrate-v1', ?)`,
        )
        .run(
          createUlid(state.nowMs),
          wsId,
          contactRef ? (state.contactKeyToId.get(`${wsId}:${contactRef}`) ?? null) : null,
          readNonEmptyString(payload, "channel") ?? "email",
          subject,
          body,
          computeCopySha256(subject, body),
          state.nowMs,
        );
      state.counters.drafts += 1;
      continue;
    }
    if (col === "message" || col === "messages" || col === "reply" || col === "replies") {
      const wsId = resolveWorkspaceForScope(state, doc.scope);
      const payload = unwrapPayload(parseJsonObject(doc.data));
      const channel = readNonEmptyString(payload, "channel") ?? "email";
      state.target
        .prepare(
          `INSERT INTO messages (
            id, workspace_id, thread_key, channel, direction, event_type, from_addr, to_addr, subject,
            body_text, triage_bucket, thread_status, actor_id, occurred_at, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'migrate-v1', ?, ?)`,
        )
        .run(
          createUlid(state.nowMs),
          wsId,
          readNonEmptyString(payload, "thread_key") ?? `${channel}:${doc.key}`,
          channel,
          readNonEmptyString(payload, "direction") ?? "inbound",
          readNonEmptyString(payload, "event_type") ?? "reply",
          readNonEmptyString(payload, "from") ?? readNonEmptyString(payload, "from_addr") ?? "unknown",
          readNonEmptyString(payload, "to") ?? readNonEmptyString(payload, "to_addr") ?? null,
          readNonEmptyString(payload, "subject") ?? null,
          readString(payload, "body") ?? readString(payload, "body_text") ?? "",
          readNonEmptyString(payload, "triage_bucket") ?? null,
          readNonEmptyString(payload, "thread_status") ?? "needs_reply",
          parseTimestampMs(payload["occurred_at"] ?? payload["at"], state.nowMs),
          state.nowMs,
        );
      state.counters.messages += 1;
      continue;
    }
    if (col === "stop" || col === "stops" || col === "opt-out" || col === "opt-outs" || col === "suppression" || col === "suppressions") {
      const wsId = resolveWorkspaceForScope(state, doc.scope);
      const payload = unwrapPayload(parseJsonObject(doc.data));
      const targetVal =
        readNonEmptyString(payload, "email") ??
        readNonEmptyString(payload, "target") ??
        readNonEmptyString(payload, "value") ??
        doc.key;
      const kindRaw = readNonEmptyString(payload, "kind") ?? (targetVal.includes("@") ? "email" : "domain");
      const kind: "email" | "domain" | "handle" | "phone" =
        kindRaw === "domain" || kindRaw === "handle" || kindRaw === "phone" ? kindRaw : "email";
      const reasonRaw = readNonEmptyString(payload, "reason") ?? "stop";
      const reason =
        reasonRaw === "unsubscribe" ||
        reasonRaw === "bounce_hard" ||
        reasonRaw === "do_not_contact" ||
        reasonRaw === "gdpr_forget" ||
        reasonRaw === "competitor_conflict"
          ? reasonRaw
          : "stop";
      state.target
        .prepare(
          `INSERT OR IGNORE INTO suppressions (
            digest, scope, kind, reason, value_hint, source_workspace_id, created_by, created_at
          ) VALUES (?, 'global', ?, ?, ?, ?, 'migrate-v1', ?)`,
        )
        .run(
          hashSuppressionTarget(targetVal, kind),
          kind,
          reason,
          reason === "gdpr_forget" ? null : `${targetVal.slice(0, 3)}***`,
          wsId,
          state.nowMs,
        );
      state.counters.suppressions += 1;
      continue;
    }
    if (isSkippedCollection(col) || readNumber(parseJsonObject(doc.data), "size") !== undefined || col.length > 0) {
      state.skipped.add(col);
    }
  }
}

export function migrateV1Database(options: MigrateV1Options): MigrateV1Report {
  const dryRun = options.dryRun ?? false;
  const sourceStats = statSync(options.sourceDbPath);
  const source = new DatabaseSync(options.sourceDbPath, { readOnly: true });
  const target = dryRun ? openDatabase(":memory:") : openDatabase(options.targetDbPath);

  const state: MigrationState = {
    target,
    nowMs: Date.now(),
    counters: {
      workspaces: 0,
      segments: 0,
      orgs: 0,
      contacts: 0,
      entries: 0,
      signals: 0,
      drafts: 0,
      messages: 0,
      suppressions: 0,
    },
    skipped: new Set<string>(),
    wsCache: new Map<string, string>(),
    orgKeyToId: new Map<string, string>(),
    orgDomainToId: new Map<string, string>(),
    contactKeyToId: new Map<string, string>(),
  };

  try {
    const tables = queryAll<{ name: string }>(
      source,
      "SELECT name FROM sqlite_master WHERE type = 'table'",
    ).map((row) => row.name);

    for (const table of tables) {
      if (table !== "documents") {
        state.skipped.add(`table:${table}`);
      }
    }

    if (tables.includes("documents")) {
      const docs = queryAll<V1DocumentRow>(source, "SELECT scope, collection, key, data FROM documents");
      target.exec("BEGIN TRANSACTION;");
      migrateProductsAndSegments(state, docs);
      migrateOrgs(state, docs);
      migrateContacts(state, docs);
      migrateRemainingCollections(state, docs);
      target.exec("COMMIT;");
    }
  } catch (err) {
    try {
      target.exec("ROLLBACK;");
    } catch {
      throw err;
    }
    throw err;
  } finally {
    source.close();
    target.close();
  }

  let targetBytes = 0;
  if (!dryRun) {
    try {
      targetBytes = statSync(options.targetDbPath).size;
    } catch {
      targetBytes = 0;
    }
  }

  return {
    sourceDbPath: options.sourceDbPath,
    targetDbPath: options.targetDbPath,
    dryRun,
    sourceBytes: sourceStats.size,
    targetBytes,
    ...state.counters,
    skippedCollections: [...state.skipped].sort(),
  };
}
