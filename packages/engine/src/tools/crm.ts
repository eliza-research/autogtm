// spec/engine/index.md, "Story: Enforce outreach safety"
import {
  isJsonObject,
  normalizeDomain,
  readBoolean,
  readNonEmptyString,
  readNumber,
  readObject,
  readString,
  readStringArray,
  slugify,
} from "../core/json.ts";
import type { JsonObject } from "../core/json.ts";
import type { ContactRow, OrgRow, PipelineEntryRow, ToolResponse, WorkspaceRow } from "../core/types.ts";
import { createUlid } from "../core/ulid.ts";
import { queryWorkbookRecords } from "../db/analytics.ts";
import { indexFtsEntity, queryAll, queryOne } from "../db/database.ts";
import type { EngineContext } from "./context.ts";
import { errResponse, isTargetSuppressed, okResponse, recordOutboxOp, resolveWorkspace } from "./context.ts";

function handleOrgOps(ctx: EngineContext, ws: WorkspaceRow, op: string, args: JsonObject, nowMs: number): ToolResponse {
  if (op === "org.upsert") {
    const name = readNonEmptyString(args, "name");
    if (!name) {
      return errResponse("gtm_crm", op, "org.upsert requires name");
    }
    const domain = normalizeDomain(readString(args, "canonical_domain") ?? readString(args, "domain") ?? readString(args, "website"));
    const existing = domain
      ? queryOne<OrgRow>(ctx.db, "SELECT * FROM orgs WHERE workspace_id = ? AND canonical_domain = ? AND deleted_at IS NULL", ws.id, domain)
      : readNonEmptyString(args, "id")
        ? queryOne<OrgRow>(ctx.db, "SELECT * FROM orgs WHERE id = ? AND workspace_id = ?", readNonEmptyString(args, "id") ?? "", ws.id)
        : undefined;

    const kind = readNonEmptyString(args, "kind") ?? existing?.kind ?? "company";
    const website = readNonEmptyString(args, "website") ?? existing?.website ?? (domain ? `https://${domain}` : null);
    const location = readNonEmptyString(args, "location") ?? existing?.location ?? null;
    const sizeBand = readNonEmptyString(args, "size_band") ?? existing?.size_band ?? null;
    const dossierMd = readNonEmptyString(args, "dossier_md") ?? existing?.dossier_md ?? null;
    const custom = readObject(args, "custom");

    if (existing) {
      const nextCustom = Object.keys(custom).length > 0 ? JSON.stringify(custom) : existing.custom_json;
      ctx.db
        .prepare("UPDATE orgs SET name = ?, kind = ?, website = ?, location = ?, size_band = ?, dossier_md = ?, custom_json = ?, updated_at = ? WHERE id = ?")
        .run(name, kind, website, location, sizeBand, dossierMd, nextCustom, nowMs, existing.id);
      indexFtsEntity(ctx.db, ws.id, "org", existing.id, name, `${domain ?? ""} ${location ?? ""} ${dossierMd ?? ""}`);
      recordOutboxOp(ctx, ws.id, "patch", "orgs", existing.id, { name, canonical_domain: domain });
      return okResponse("gtm_crm", op, { org: queryOne<OrgRow>(ctx.db, "SELECT * FROM orgs WHERE id = ?", existing.id), created: false });
    }

    const id = createUlid(nowMs);
    ctx.db
      .prepare("INSERT INTO orgs (id, workspace_id, canonical_domain, name, kind, website, location, size_band, dossier_md, custom_json, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
      .run(id, ws.id, domain, name, kind, website, location, sizeBand, dossierMd, JSON.stringify(custom), nowMs);
    indexFtsEntity(ctx.db, ws.id, "org", id, name, `${domain ?? ""} ${location ?? ""} ${dossierMd ?? ""}`);
    recordOutboxOp(ctx, ws.id, "patch", "orgs", id, { name, canonical_domain: domain });
    return okResponse("gtm_crm", op, { org: queryOne<OrgRow>(ctx.db, "SELECT * FROM orgs WHERE id = ?", id), created: true });
  }

  if (op === "org.list") {
    const limit = readNumber(args, "limit") ?? 100;
    const pipelineSlug = readNonEmptyString(args, "pipeline_slug");
    const orgs = pipelineSlug && pipelineSlug !== "all"
      ? queryAll<OrgRow>(
          ctx.db,
          `SELECT o.* FROM orgs o
           WHERE o.workspace_id = ? AND o.deleted_at IS NULL
             AND EXISTS (SELECT 1 FROM pipeline_entries pe WHERE pe.workspace_id = o.workspace_id AND pe.org_id = o.id AND pe.pipeline_slug = ? AND pe.deleted_at IS NULL)
           ORDER BY o.updated_at DESC LIMIT ?`,
          ws.id,
          pipelineSlug,
          limit,
        )
      : queryAll<OrgRow>(ctx.db, "SELECT * FROM orgs WHERE workspace_id = ? AND deleted_at IS NULL ORDER BY updated_at DESC LIMIT ?", ws.id, limit);
    return okResponse("gtm_crm", op, { orgs });
  }

  const id = readNonEmptyString(args, "id");
  const domain = normalizeDomain(readString(args, "domain"));
  const org = id
    ? queryOne<OrgRow>(ctx.db, "SELECT * FROM orgs WHERE id = ? AND workspace_id = ? AND deleted_at IS NULL", id, ws.id)
    : domain
      ? queryOne<OrgRow>(ctx.db, "SELECT * FROM orgs WHERE canonical_domain = ? AND workspace_id = ? AND deleted_at IS NULL", domain, ws.id)
      : undefined;
  if (!org) {
    return errResponse("gtm_crm", op, "Organization not found");
  }
  const contacts = queryAll<ContactRow>(ctx.db, "SELECT * FROM contacts WHERE workspace_id = ? AND org_id = ? AND deleted_at IS NULL", ws.id, org.id);
  const entries = queryAll<PipelineEntryRow>(ctx.db, "SELECT * FROM pipeline_entries WHERE workspace_id = ? AND org_id = ? AND deleted_at IS NULL", ws.id, org.id);
  return okResponse("gtm_crm", op, { org, contacts, entries });
}

function handleContactOps(ctx: EngineContext, ws: WorkspaceRow, op: string, args: JsonObject, nowMs: number): ToolResponse {
  if (op === "contact.upsert") {
    const name = readNonEmptyString(args, "name");
    if (!name) {
      return errResponse("gtm_crm", op, "contact.upsert requires name");
    }
    const email = readNonEmptyString(args, "email") ?? null;
    const xHandle = readNonEmptyString(args, "x_handle") ?? null;
    const orgId = readNonEmptyString(args, "org_id") ?? null;
    const suppressed = isTargetSuppressed(ctx.db, ws.id, [{ value: email, kind: "email" }, { value: xHandle, kind: "handle" }]);
    const existing = email
      ? queryOne<ContactRow>(ctx.db, "SELECT * FROM contacts WHERE workspace_id = ? AND lower(email) = lower(?) AND deleted_at IS NULL", ws.id, email)
      : readNonEmptyString(args, "id")
        ? queryOne<ContactRow>(ctx.db, "SELECT * FROM contacts WHERE id = ? AND workspace_id = ?", readNonEmptyString(args, "id") ?? "", ws.id)
        : undefined;

    const title = readNonEmptyString(args, "title") ?? existing?.title ?? null;
    const role = readNonEmptyString(args, "role") ?? existing?.role ?? "buyer";
    const lineLevel = readNonEmptyString(args, "line_level") ?? existing?.line_level ?? null;
    const emailStatus = readNonEmptyString(args, "email_status") ?? existing?.email_status ?? (email ? "published" : "unknown");
    const catchAll = readBoolean(args, "catch_all") !== undefined ? (readBoolean(args, "catch_all") ? 1 : 0) : (existing?.catch_all ?? 0);
    const linkedinUrl = readNonEmptyString(args, "linkedin_url") ?? existing?.linkedin_url ?? null;
    const timezone = readNonEmptyString(args, "timezone") ?? existing?.timezone ?? null;
    const holds = readStringArray(args, "holds");
    const readiness = suppressed ? "fenced" : (readNonEmptyString(args, "readiness") ?? existing?.readiness ?? (email ? "ready" : "needs_email"));
    const restriction = suppressed ? "do_not_contact" : (readNonEmptyString(args, "restriction") ?? existing?.restriction ?? "none");

    if (existing) {
      ctx.db
        .prepare("UPDATE contacts SET org_id = COALESCE(?, org_id), name = ?, title = ?, role = ?, line_level = ?, email = ?, email_status = ?, catch_all = ?, linkedin_url = ?, x_handle = ?, timezone = ?, readiness = ?, holds_json = ?, restriction = ?, updated_at = ? WHERE id = ?")
        .run(orgId, name, title, role, lineLevel, email, emailStatus, catchAll, linkedinUrl, xHandle ?? existing.x_handle, timezone, readiness, holds.length > 0 ? JSON.stringify(holds) : existing.holds_json, restriction, nowMs, existing.id);
      indexFtsEntity(ctx.db, ws.id, "contact", existing.id, name, `${title ?? ""} ${email ?? ""}`);
      recordOutboxOp(ctx, ws.id, "patch", "contacts", existing.id, { name, email, readiness });
      return okResponse("gtm_crm", op, { contact: queryOne<ContactRow>(ctx.db, "SELECT * FROM contacts WHERE id = ?", existing.id), created: false, suppressed });
    }

    const id = createUlid(nowMs);
    ctx.db
      .prepare("INSERT INTO contacts (id, workspace_id, org_id, name, title, role, line_level, email, email_status, catch_all, linkedin_url, x_handle, timezone, readiness, holds_json, restriction, source_observed_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
      .run(id, ws.id, orgId, name, title, role, lineLevel, email, emailStatus, catchAll, linkedinUrl, xHandle, timezone, readiness, JSON.stringify(holds), restriction, nowMs, nowMs);
    indexFtsEntity(ctx.db, ws.id, "contact", id, name, `${title ?? ""} ${email ?? ""}`);
    recordOutboxOp(ctx, ws.id, "patch", "contacts", id, { name, email, readiness });
    return okResponse("gtm_crm", op, { contact: queryOne<ContactRow>(ctx.db, "SELECT * FROM contacts WHERE id = ?", id), created: true, suppressed });
  }

  if (op === "contact.list") {
    const readiness = readNonEmptyString(args, "readiness");
    const pipelineSlug = readNonEmptyString(args, "pipeline_slug");
    const limit = readNumber(args, "limit") ?? 100;
    const clauses: string[] = ["workspace_id = ?", "deleted_at IS NULL"];
    const params: Array<string | number> = [ws.id];
    if (readiness) {
      clauses.push("readiness = ?");
      params.push(readiness);
    }
    if (pipelineSlug && pipelineSlug !== "all") {
      clauses.push(
        `EXISTS (
          SELECT 1 FROM pipeline_entries pe
          WHERE pe.workspace_id = contacts.workspace_id AND pe.pipeline_slug = ? AND pe.deleted_at IS NULL
            AND (pe.contact_id = contacts.id OR (contacts.org_id IS NOT NULL AND pe.org_id = contacts.org_id))
        )`,
      );
      params.push(pipelineSlug);
    }
    params.push(limit);
    const contacts = queryAll<ContactRow>(
      ctx.db,
      `SELECT * FROM contacts WHERE ${clauses.join(" AND ")} ORDER BY updated_at DESC LIMIT ?`,
      ...params,
    );
    return okResponse("gtm_crm", op, { contacts });
  }

  const id = readNonEmptyString(args, "id");
  if (!id) {
    return errResponse("gtm_crm", op, "contact.get requires id");
  }
  const contact = queryOne<ContactRow>(ctx.db, "SELECT * FROM contacts WHERE id = ? AND workspace_id = ? AND deleted_at IS NULL", id, ws.id);
  if (!contact) {
    return errResponse("gtm_crm", op, "Contact not found");
  }
  return okResponse("gtm_crm", op, { contact });
}

function handleEntryOps(ctx: EngineContext, ws: WorkspaceRow, op: string, args: JsonObject, nowMs: number): ToolResponse {
  if (op === "entry.upsert") {
    const title = readNonEmptyString(args, "title");
    const stage = readNonEmptyString(args, "stage") ?? "researching";
    if (!title) {
      return errResponse("gtm_crm", op, "entry.upsert requires title");
    }
    const id = readNonEmptyString(args, "id") ?? createUlid(nowMs);
    const pipelineSlug = slugify(readNonEmptyString(args, "pipeline_slug") ?? "default");
    const existing = queryOne<PipelineEntryRow>(ctx.db, "SELECT * FROM pipeline_entries WHERE id = ? AND workspace_id = ?", id, ws.id);
    if (existing) {
      ctx.db
        .prepare("UPDATE pipeline_entries SET title = ?, pipeline_slug = ?, stage = ?, stage_type = ?, priority = ?, score = ?, value_cents = ?, next_step = ?, deadline_at = ?, updated_at = ? WHERE id = ?")
        .run(title, pipelineSlug, stage, readNonEmptyString(args, "stage_type") ?? existing.stage_type, readNonEmptyString(args, "priority") ?? existing.priority, readNumber(args, "score") ?? existing.score, readNumber(args, "value_cents") ?? existing.value_cents, readNonEmptyString(args, "next_step") ?? existing.next_step, readNumber(args, "deadline_at") ?? existing.deadline_at, nowMs, existing.id);
      recordOutboxOp(ctx, ws.id, "patch", "pipeline_entries", existing.id, { stage, title });
      return okResponse("gtm_crm", op, { entry: queryOne<PipelineEntryRow>(ctx.db, "SELECT * FROM pipeline_entries WHERE id = ?", existing.id), created: false });
    }
    ctx.db
      .prepare("INSERT INTO pipeline_entries (id, workspace_id, pipeline_slug, segment_id, org_id, contact_id, title, stage, stage_type, priority, score, value_cents, eligibility_verdict, deadline_at, next_step, next_action_on, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
      .run(id, ws.id, pipelineSlug, readNonEmptyString(args, "segment_id") ?? null, readNonEmptyString(args, "org_id") ?? null, readNonEmptyString(args, "contact_id") ?? null, title, stage, readNonEmptyString(args, "stage_type") ?? "open", readNonEmptyString(args, "priority") ?? "P2", readNumber(args, "score") ?? 50, readNumber(args, "value_cents") ?? 0, readNonEmptyString(args, "eligibility_verdict") ?? null, readNumber(args, "deadline_at") ?? null, readNonEmptyString(args, "next_step") ?? null, readNonEmptyString(args, "next_action_on") ?? null, nowMs);
    recordOutboxOp(ctx, ws.id, "patch", "pipeline_entries", id, { stage, title });
    return okResponse("gtm_crm", op, { entry: queryOne<PipelineEntryRow>(ctx.db, "SELECT * FROM pipeline_entries WHERE id = ?", id), created: true });
  }

  const id = readNonEmptyString(args, "id");
  const orgId = readNonEmptyString(args, "org_id");
  const stage = readNonEmptyString(args, "stage");
  if ((!id && !orgId) || !stage) {
    return errResponse("gtm_crm", op, `${op} requires (id or org_id) and stage`);
  }
  const pipelineSlug = slugify(readNonEmptyString(args, "pipeline_slug") ?? "default");
  const stageType =
    readNonEmptyString(args, "stage_type") ??
    (stage === "won" || stage === "committed" || stage === "offer"
      ? "won"
      : stage === "lost" || stage === "passed" || stage === "closed"
        ? "lost"
        : stage === "parked"
          ? "parked"
          : "open");

  const existing = id
    ? queryOne<PipelineEntryRow>(ctx.db, "SELECT * FROM pipeline_entries WHERE id = ? AND workspace_id = ? AND deleted_at IS NULL", id, ws.id)
    : queryOne<PipelineEntryRow>(
        ctx.db,
        "SELECT * FROM pipeline_entries WHERE workspace_id = ? AND org_id = ? AND pipeline_slug = ? AND deleted_at IS NULL ORDER BY updated_at DESC LIMIT 1",
        ws.id,
        orgId ?? "",
        pipelineSlug,
      );

  if (!existing) {
    if (!orgId) {
      return errResponse("gtm_crm", op, "Pipeline entry not found");
    }
    const org = queryOne<OrgRow>(ctx.db, "SELECT * FROM orgs WHERE id = ? AND workspace_id = ? AND deleted_at IS NULL", orgId, ws.id);
    if (!org) {
      return errResponse("gtm_crm", op, "Organization not found");
    }
    const newId = createUlid(nowMs);
    ctx.db
      .prepare(
        `INSERT INTO pipeline_entries (
          id, workspace_id, pipeline_slug, segment_id, org_id, contact_id, title, stage, stage_type,
          priority, score, closed_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'P2', 50, ?, ?)`,
      )
      .run(
        newId,
        ws.id,
        pipelineSlug,
        readNonEmptyString(args, "segment_id") ?? null,
        org.id,
        readNonEmptyString(args, "contact_id") ?? null,
        readNonEmptyString(args, "title") ?? org.name,
        stage,
        stageType,
        stageType === "won" || stageType === "lost" ? nowMs : null,
        nowMs,
      );
    recordOutboxOp(ctx, ws.id, "patch", "pipeline_entries", newId, { stage, stage_type: stageType, pipeline_slug: pipelineSlug });
    return okResponse("gtm_crm", op, {
      entry: queryOne<PipelineEntryRow>(ctx.db, "SELECT * FROM pipeline_entries WHERE id = ?", newId),
      created: true,
    });
  }

  ctx.db
    .prepare("UPDATE pipeline_entries SET stage = ?, stage_type = ?, closed_at = ?, updated_at = ? WHERE id = ?")
    .run(stage, stageType, stageType === "won" || stageType === "lost" ? nowMs : null, nowMs, existing.id);
  recordOutboxOp(ctx, ws.id, "patch", "pipeline_entries", existing.id, { stage, stage_type: stageType });
  return okResponse("gtm_crm", op, {
    entry: queryOne<PipelineEntryRow>(ctx.db, "SELECT * FROM pipeline_entries WHERE id = ?", existing.id),
    created: false,
  });
}

function handleImportJson(ctx: EngineContext, ws: WorkspaceRow, args: JsonObject, nowMs: number): ToolResponse {
  const rawItems = args["items"];
  if (!Array.isArray(rawItems)) {
    return errResponse("gtm_crm", "import.json", "import.json requires items array");
  }
  let orgsCreated = 0;
  let contactsCreated = 0;
  let entriesCreated = 0;
  for (const rawItem of rawItems) {
    if (!isJsonObject(rawItem)) {
      continue;
    }
    const orgName = readNonEmptyString(rawItem, "org_name") ?? readNonEmptyString(rawItem, "company");
    let orgId: string | undefined;
    if (orgName) {
      const res = handleOrgOps(ctx, ws, "org.upsert", {
        name: orgName,
        domain: readString(rawItem, "domain") ?? "",
        website: readString(rawItem, "website") ?? "",
        location: readString(rawItem, "location") ?? "",
      }, nowMs);
      if (res.ok && res.data && isJsonObject(res.data["org"])) {
        orgId = readNonEmptyString(res.data["org"], "id");
        if (res.data["created"] === true) orgsCreated += 1;
      }
    }
    const contactName = readNonEmptyString(rawItem, "contact_name") ?? readNonEmptyString(rawItem, "name");
    let contactId: string | undefined;
    if (contactName) {
      const res = handleContactOps(ctx, ws, "contact.upsert", {
        org_id: orgId ?? "",
        name: contactName,
        email: readString(rawItem, "email") ?? "",
        title: readString(rawItem, "title") ?? "",
      }, nowMs);
      if (res.ok && res.data && isJsonObject(res.data["contact"])) {
        contactId = readNonEmptyString(res.data["contact"], "id");
        if (res.data["created"] === true) contactsCreated += 1;
      }
    }
    const pipelineSlug = readNonEmptyString(rawItem, "pipeline_slug");
    if (pipelineSlug) {
      const res = handleEntryOps(ctx, ws, "entry.upsert", {
        pipeline_slug: pipelineSlug,
        org_id: orgId ?? "",
        contact_id: contactId ?? "",
        title: readNonEmptyString(rawItem, "title") ?? orgName ?? contactName ?? "Imported Entry",
        stage: readNonEmptyString(rawItem, "stage") ?? "researching",
      }, nowMs);
      if (res.ok && res.data && res.data["created"] === true) entriesCreated += 1;
    }
  }
  return okResponse("gtm_crm", "import.json", { imported: rawItems.length, orgsCreated, contactsCreated, entriesCreated });
}

export function runCrmTool(ctx: EngineContext, args: JsonObject): ToolResponse {
  const op = readNonEmptyString(args, "op") ?? "workbook.query";
  const ws = resolveWorkspace(ctx.db, args);
  if (!ws) {
    return errResponse("gtm_crm", op, "Workspace not found");
  }
  const nowMs = Date.now();

  if (op === "org.upsert" || op === "org.list" || op === "org.get") {
    return handleOrgOps(ctx, ws, op, args, nowMs);
  }
  if (op === "contact.upsert" || op === "contact.list" || op === "contact.get") {
    return handleContactOps(ctx, ws, op, args, nowMs);
  }
  if (op === "entry.upsert" || op === "entry.advance" || op === "entry.set_stage") {
    return handleEntryOps(ctx, ws, op, args, nowMs);
  }
  if (op === "import.json") {
    return handleImportJson(ctx, ws, args, nowMs);
  }
  if (op === "workbook.query") {
    const pipelineSlug = readNonEmptyString(args, "pipeline_slug");
    const segmentId = readNonEmptyString(args, "segment_id");
    const readiness = readNonEmptyString(args, "readiness");
    const stage = readNonEmptyString(args, "stage");
    const q = readNonEmptyString(args, "q") ?? readNonEmptyString(args, "query");
    const page = readNumber(args, "page");
    const limit = readNumber(args, "limit");
    const result = queryWorkbookRecords(ctx.db, {
      workspaceId: ws.id,
      ...(pipelineSlug ? { pipelineSlug } : {}),
      ...(segmentId ? { segmentId } : {}),
      ...(readiness ? { readiness } : {}),
      ...(stage ? { stage } : {}),
      ...(q ? { q } : {}),
      ...(page !== undefined ? { page } : {}),
      ...(limit !== undefined ? { limit } : {}),
    });
    return okResponse("gtm_crm", op, {
      items: result.items,
      rows: result.items,
      total: result.total,
      page: result.page,
      limit: result.limit,
      totalPages: result.totalPages,
    });
  }
  if (op === "search") {
    const query = readNonEmptyString(args, "query");
    if (!query) {
      return errResponse("gtm_crm", op, "search requires query");
    }
    const sanitized = query.replaceAll(/["'*]/g, " ").trim();
    const limit = readNumber(args, "limit") ?? 25;
    const hits = queryAll<{ entity_type: string; entity_id: string; title: string; body: string }>(
      ctx.db,
      "SELECT entity_type, entity_id, title, body FROM fts_entities WHERE workspace_id = ? AND fts_entities MATCH ? LIMIT ?",
      ws.id,
      sanitized,
      limit,
    );
    return okResponse("gtm_crm", op, { query, hits });
  }

  return errResponse("gtm_crm", op, `Unsupported gtm_crm op "${op}"`);
}
