// spec/engine/index.md, "Story: Enforce outreach safety"
import {
  isJsonObject,
  normalizeDomain,
  parseJsonObject,
  readArray,
  readNonEmptyString,
  readNumber,
  readString,
  readStringArray,
  slugify,
} from "../core/json.ts";
import type { JsonObject } from "../core/json.ts";
import type { EntityLinkRow, ToolResponse, WorkspaceRow } from "../core/types.ts";
import { createUlid } from "../core/ulid.ts";
import { findEntityLink, indexFtsGtm, listEntityLinks, queryAll, upsertEntityLink } from "../db/database.ts";
import type { HomouBridge } from "../homou/bridge.ts";
import type { EngineContext } from "./context.ts";
import { errResponse, isTargetSuppressed, okResponse, recordOutboxOp, resolveHomouBridge, resolveWorkspace } from "./context.ts";

function linkToRecord(link: EntityLinkRow): Record<string, unknown> {
  const meta = parseJsonObject(link.metadata_json);
  return {
    ...meta,
    id: link.homou_id,
    link_id: link.id,
    local_key: link.local_key,
    homou_table: link.homou_table,
    homou_id: link.homou_id,
    updated_at: link.updated_at,
  };
}

function splitName(fullName: string): { firstName: string; lastName: string } {
  const parts = fullName.trim().split(/\s+/);
  return {
    firstName: parts[0] ?? fullName.trim(),
    lastName: parts.slice(1).join(" "),
  };
}

function extractRemoteId(data: unknown): string | undefined {
  return isJsonObject(data) ? readNonEmptyString(data, "id") : undefined;
}

async function handleOrgOps(
  ctx: EngineContext,
  ws: WorkspaceRow,
  bridge: HomouBridge | null,
  op: string,
  args: JsonObject,
  nowMs: number,
): Promise<ToolResponse> {
  if (op === "org.upsert") {
    const name = readNonEmptyString(args, "name");
    if (!name) return errResponse("gtm_crm", op, "org.upsert requires name");
    const domain = normalizeDomain(readString(args, "canonical_domain") ?? readString(args, "domain") ?? readString(args, "website"));
    const website = readNonEmptyString(args, "website") ?? (domain ? `https://${domain}` : null);
    const location = readNonEmptyString(args, "location") ?? null;
    const dossierMd = readNonEmptyString(args, "dossier_md") ?? null;
    const localKey = domain ?? slugify(name);
    const existing = findEntityLink(ctx.db, ws.id, "org", readNonEmptyString(args, "id") ?? localKey);

    let homouId = existing?.homou_id ?? createUlid(nowMs);
    let homouDelegated = false;
    const projectId = readNonEmptyString(args, "homou_project_id") ?? ws.homou_project_id ?? undefined;
    const rawSegmentRef = readNonEmptyString(args, "homou_segment_id") ?? readNonEmptyString(args, "segment_id");
    const segmentLink = rawSegmentRef ? findEntityLink(ctx.db, ws.id, "segment", rawSegmentRef) : undefined;
    const segmentId = segmentLink?.homou_id ?? rawSegmentRef ?? undefined;
    if (bridge) {
      const payload: Record<string, unknown> & { projectId?: string; segmentId?: string } = {
        name,
        ...(projectId ? { projectId } : {}),
        ...(segmentId ? { segmentId } : {}),
        ...(website ? { website } : {}),
        ...(location ? { city: location } : {}),
        ...(dossierMd ? { description: dossierMd.slice(0, 240) } : {}),
      };
      const res = existing
        ? await bridge.updateCompany(existing.homou_id, payload)
        : await bridge.createCompany(payload);
      if (res.ok) {
        homouDelegated = true;
        homouId = extractRemoteId(res.data) ?? homouId;
      }
    }

    const link = upsertEntityLink(ctx.db, {
      workspaceId: ws.id,
      localKind: "org",
      localKey,
      homouTable: "companies",
      homouId,
      metadata: { name, canonical_domain: domain, website, location, dossier_md: dossierMd },
      nowMs,
    });
    indexFtsGtm(ctx.db, ws.id, "org", homouId, name, `${domain ?? ""} ${location ?? ""} ${dossierMd ?? ""}`);
    recordOutboxOp(ctx, ws.id, "patch", "entity_links", link.id, {
      local_kind: "org",
      local_key: localKey,
      homou_table: "companies",
      homou_id: homouId,
      metadata_json: link.metadata_json,
    });
    return okResponse("gtm_crm", op, { org: linkToRecord(link), created: !existing, homouDelegated });
  }

  if (op === "org.list") {
    const limit = readNumber(args, "limit") ?? 100;
    const projectId = readNonEmptyString(args, "homou_project_id") ?? ws.homou_project_id ?? undefined;
    const rawSegmentRef = readNonEmptyString(args, "homou_segment_id") ?? readNonEmptyString(args, "segment_id");
    const segmentLink = rawSegmentRef ? findEntityLink(ctx.db, ws.id, "segment", rawSegmentRef) : undefined;
    const segmentId = segmentLink?.homou_id ?? rawSegmentRef ?? undefined;
    if (bridge) {
      const res = await bridge.listCompanies({
        limit,
        ...(projectId ? { projectId } : {}),
        ...(segmentId ? { segmentId } : {}),
      });
      if (res.ok) {
        return okResponse("gtm_crm", op, { orgs: res.data ?? [], source: "homou" });
      }
    }
    const links = listEntityLinks(ctx.db, ws.id, "org", limit);
    return okResponse("gtm_crm", op, { orgs: links.map(linkToRecord), source: "sidecar" });
  }

  const ref = readNonEmptyString(args, "id") ?? normalizeDomain(readString(args, "domain"));
  if (!ref) return errResponse("gtm_crm", op, "org.get requires id or domain");
  if (bridge && readNonEmptyString(args, "id")) {
    const res = await bridge.getCompany(ref);
    if (res.ok) {
      return okResponse("gtm_crm", op, { org: res.data, source: "homou" });
    }
  }
  const link = findEntityLink(ctx.db, ws.id, "org", ref);
  if (!link) return errResponse("gtm_crm", op, "Organization not found");
  return okResponse("gtm_crm", op, { org: linkToRecord(link), source: "sidecar" });
}

async function handleContactOps(
  ctx: EngineContext,
  ws: WorkspaceRow,
  bridge: HomouBridge | null,
  op: string,
  args: JsonObject,
  nowMs: number,
): Promise<ToolResponse> {
  if (op === "contact.upsert") {
    const name = readNonEmptyString(args, "name");
    if (!name) return errResponse("gtm_crm", op, "contact.upsert requires name");
    const email = readNonEmptyString(args, "email") ?? null;
    const xHandle = readNonEmptyString(args, "x_handle") ?? null;
    const orgId = readNonEmptyString(args, "org_id") ?? readNonEmptyString(args, "homou_company_id") ?? null;
    const title = readNonEmptyString(args, "title") ?? null;
    const emailStatus = readNonEmptyString(args, "email_status") ?? (email ? "published" : "unknown");
    const holds = readStringArray(args, "holds");
    const suppressed = isTargetSuppressed(ctx.db, ws.id, [
      { value: email, kind: "email" },
      { value: xHandle, kind: "handle" },
    ]);
    const readiness = suppressed ? "fenced" : (readNonEmptyString(args, "readiness") ?? (email ? "ready" : "needs_email"));
    const restriction = suppressed ? "do_not_contact" : (readNonEmptyString(args, "restriction") ?? "none");
    const localKey = email ? email.toLowerCase() : slugify(`${name}-${orgId ?? "solo"}`);
    const existing = findEntityLink(ctx.db, ws.id, "contact", readNonEmptyString(args, "id") ?? localKey);

    let homouId = existing?.homou_id ?? createUlid(nowMs);
    let homouDelegated = false;
    const projectId = readNonEmptyString(args, "homou_project_id") ?? ws.homou_project_id ?? undefined;
    const rawSegmentRef = readNonEmptyString(args, "homou_segment_id") ?? readNonEmptyString(args, "segment_id");
    const segmentLink = rawSegmentRef ? findEntityLink(ctx.db, ws.id, "segment", rawSegmentRef) : undefined;
    const segmentId = segmentLink?.homou_id ?? rawSegmentRef ?? undefined;
    if (bridge) {
      const { firstName, lastName } = splitName(name);
      const safeEmail = emailStatus === "inferred_only" ? undefined : (email ?? undefined);
      const payload: Record<string, unknown> & { projectId?: string; segmentId?: string } = {
        firstName,
        lastName,
        ...(projectId ? { projectId } : {}),
        ...(segmentId ? { segmentId } : {}),
        ...(safeEmail ? { email: safeEmail } : {}),
        ...(orgId ? { companyId: orgId } : {}),
        ...(suppressed ? { dnd: { all: true, email: true } } : {}),
        custom: {
          gtm_email_status: emailStatus,
          ...(emailStatus === "inferred_only" && email ? { gtm_inferred_email: email } : {}),
          ...(title ? { title } : {}),
          ...(xHandle ? { gtm_x_handle: xHandle } : {}),
          gtm_readiness: readiness,
          gtm_holds: holds,
          gtm_restriction: restriction,
        },
      };
      const res = existing
        ? await bridge.updateContact(existing.homou_id, payload)
        : await bridge.createContact(payload);
      if (res.ok) {
        homouDelegated = true;
        homouId = extractRemoteId(res.data) ?? homouId;
      }
    }

    const link = upsertEntityLink(ctx.db, {
      workspaceId: ws.id,
      localKind: "contact",
      localKey,
      homouTable: "contacts",
      homouId,
      metadata: {
        name,
        org_id: orgId,
        title,
        email: emailStatus === "inferred_only" ? null : email,
        inferred_email: emailStatus === "inferred_only" ? email : null,
        email_status: emailStatus,
        x_handle: xHandle,
        readiness,
        holds,
        restriction,
      },
      nowMs,
    });
    indexFtsGtm(ctx.db, ws.id, "contact", homouId, name, `${title ?? ""} ${email ?? ""}`);
    recordOutboxOp(ctx, ws.id, "patch", "entity_links", link.id, {
      local_kind: "contact",
      local_key: localKey,
      homou_table: "contacts",
      homou_id: homouId,
      metadata_json: link.metadata_json,
    });
    return okResponse("gtm_crm", op, { contact: linkToRecord(link), created: !existing, suppressed, homouDelegated });
  }

  if (op === "contact.list") {
    const limit = readNumber(args, "limit") ?? 100;
    const readiness = readNonEmptyString(args, "readiness");
    const projectId = readNonEmptyString(args, "homou_project_id") ?? ws.homou_project_id ?? undefined;
    const rawSegmentRef = readNonEmptyString(args, "homou_segment_id") ?? readNonEmptyString(args, "segment_id");
    const segmentLink = rawSegmentRef ? findEntityLink(ctx.db, ws.id, "segment", rawSegmentRef) : undefined;
    const segmentId = segmentLink?.homou_id ?? rawSegmentRef ?? undefined;
    if (bridge && !readiness) {
      const res = await bridge.listContacts({
        limit,
        ...(projectId ? { projectId } : {}),
        ...(segmentId ? { segmentId } : {}),
      });
      if (res.ok) {
        return okResponse("gtm_crm", op, { contacts: res.data ?? [], source: "homou" });
      }
    }
    const links = listEntityLinks(ctx.db, ws.id, "contact", limit).map(linkToRecord);
    const filtered = readiness ? links.filter((c) => c["readiness"] === readiness) : links;
    return okResponse("gtm_crm", op, { contacts: filtered, source: "sidecar" });
  }

  const id = readNonEmptyString(args, "id");
  if (!id) return errResponse("gtm_crm", op, "contact.get requires id");
  if (bridge) {
    const res = await bridge.getContact(id);
    if (res.ok) return okResponse("gtm_crm", op, { contact: res.data, source: "homou" });
  }
  const link = findEntityLink(ctx.db, ws.id, "contact", id);
  if (!link) return errResponse("gtm_crm", op, "Contact not found");
  return okResponse("gtm_crm", op, { contact: linkToRecord(link), source: "sidecar" });
}

async function handleEntryOps(
  ctx: EngineContext,
  ws: WorkspaceRow,
  bridge: HomouBridge | null,
  op: string,
  args: JsonObject,
  nowMs: number,
): Promise<ToolResponse> {
  const pipelineSlug = slugify(readNonEmptyString(args, "pipeline_slug") ?? "default");
  const stage = readNonEmptyString(args, "stage") ?? "research";
  const orgId = readNonEmptyString(args, "org_id") ?? readNonEmptyString(args, "homou_company_id") ?? null;
  const contactId = readNonEmptyString(args, "contact_id") ?? readNonEmptyString(args, "homou_contact_id") ?? null;
  const explicitId = readNonEmptyString(args, "id");

  if (op === "entry.upsert") {
    const title = readNonEmptyString(args, "title");
    if (!title) return errResponse("gtm_crm", op, "entry.upsert requires title");
    const localKey = explicitId ?? `${pipelineSlug}:${orgId ?? slugify(title)}`;
    const existing = findEntityLink(ctx.db, ws.id, "entry", localKey);
    let homouId = existing?.homou_id ?? createUlid(nowMs);
    let homouDelegated = false;
    const projectId = readNonEmptyString(args, "homou_project_id") ?? ws.homou_project_id ?? undefined;
    const rawSegmentRef = readNonEmptyString(args, "homou_segment_id") ?? readNonEmptyString(args, "segment_id");
    const segmentLink = rawSegmentRef ? findEntityLink(ctx.db, ws.id, "segment", rawSegmentRef) : undefined;
    const segmentId = segmentLink?.homou_id ?? rawSegmentRef ?? undefined;
    const pipelineLink = findEntityLink(ctx.db, ws.id, "pipeline", pipelineSlug);

    if (bridge) {
      const payload: Record<string, unknown> & { projectId?: string; segmentId?: string } = {
        name: title,
        ...(projectId ? { projectId } : {}),
        ...(segmentId ? { segmentId } : {}),
        ...(pipelineLink ? { pipelineId: pipelineLink.homou_id } : {}),
        ...(orgId ? { companyId: orgId } : {}),
        ...(contactId ? { contactId } : {}),
        ...(readNumber(args, "value_cents") !== undefined
          ? { valueCents: Math.max(0, Math.trunc(readNumber(args, "value_cents") ?? 0)) }
          : {}),
      };
      const res = existing
        ? await bridge.updateOpportunity(existing.homou_id, payload)
        : await bridge.createOpportunity(payload);
      if (res.ok) {
        homouDelegated = true;
        homouId = extractRemoteId(res.data) ?? homouId;
      }
    }

    const link = upsertEntityLink(ctx.db, {
      workspaceId: ws.id,
      localKind: "entry",
      localKey,
      homouTable: "opportunities",
      homouId,
      metadata: {
        title,
        pipeline_slug: pipelineSlug,
        stage,
        org_id: orgId,
        contact_id: contactId,
        segment_id: readNonEmptyString(args, "segment_id") ?? null,
        score: readNumber(args, "score") ?? 50,
        value_cents: readNumber(args, "value_cents") ?? 0,
        deadline_at: readNumber(args, "deadline_at") ?? null,
      },
      nowMs,
    });
    return okResponse("gtm_crm", op, { entry: linkToRecord(link), created: !existing, homouDelegated });
  }

  if (!explicitId && !orgId) {
    return errResponse("gtm_crm", op, `${op} requires (id or org_id) and stage`);
  }
  const refKey = explicitId ?? `${pipelineSlug}:${orgId}`;
  const existing = findEntityLink(ctx.db, ws.id, "entry", refKey);
  const homouId = existing?.homou_id ?? createUlid(nowMs);
  let homouDelegated = false;
  if (bridge && existing) {
    const res = await bridge.updateOpportunity(existing.homou_id, {
      status: stage === "won" ? "won" : stage === "lost" ? "lost" : "open",
    });
    homouDelegated = res.ok;
  }
  const prevMeta = existing ? parseJsonObject(existing.metadata_json) : {};
  const link = upsertEntityLink(ctx.db, {
    workspaceId: ws.id,
    localKind: "entry",
    localKey: existing?.local_key ?? refKey,
    homouTable: "opportunities",
    homouId,
    metadata: {
      ...prevMeta,
      pipeline_slug: pipelineSlug,
      stage,
      ...(orgId ? { org_id: orgId } : {}),
      ...(contactId ? { contact_id: contactId } : {}),
    },
    nowMs,
  });
  return okResponse("gtm_crm", op, { entry: linkToRecord(link), created: !existing, homouDelegated });
}

export async function runCrmTool(ctx: EngineContext, args: JsonObject): Promise<ToolResponse> {
  const op = readNonEmptyString(args, "op") ?? "workbook.query";
  const ws = resolveWorkspace(ctx.db, args);
  if (!ws) return errResponse("gtm_crm", op, "Workspace not found");
  const bridge = resolveHomouBridge(ctx, ws, args);
  const nowMs = Date.now();

  if (op === "org.upsert" || op === "org.list" || op === "org.get") {
    return handleOrgOps(ctx, ws, bridge, op, args, nowMs);
  }
  if (op === "contact.upsert" || op === "contact.list" || op === "contact.get") {
    return handleContactOps(ctx, ws, bridge, op, args, nowMs);
  }
  if (op === "entry.upsert" || op === "entry.advance" || op === "entry.set_stage") {
    return handleEntryOps(ctx, ws, bridge, op, args, nowMs);
  }

  if (op === "import.json") {
    const rawItems = readArray(args, "items");
    if (rawItems.length === 0) return errResponse("gtm_crm", op, "import.json requires items array");
    let orgsCreated = 0;
    let contactsCreated = 0;
    let entriesCreated = 0;
    for (const rawItem of rawItems) {
      if (!isJsonObject(rawItem)) continue;
      let orgId: string | undefined;
      const orgName = readNonEmptyString(rawItem, "org_name") ?? readNonEmptyString(rawItem, "company");
      if (orgName) {
        const res = await handleOrgOps(ctx, ws, bridge, "org.upsert", {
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
      let contactId: string | undefined;
      const contactName = readNonEmptyString(rawItem, "contact_name") ?? readNonEmptyString(rawItem, "name");
      if (contactName) {
        const res = await handleContactOps(ctx, ws, bridge, "contact.upsert", {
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
        const res = await handleEntryOps(ctx, ws, bridge, "entry.upsert", {
          pipeline_slug: pipelineSlug,
          org_id: orgId ?? "",
          contact_id: contactId ?? "",
          title: readNonEmptyString(rawItem, "title") ?? orgName ?? contactName ?? "Imported Entry",
          stage: readNonEmptyString(rawItem, "stage") ?? "research",
        }, nowMs);
        if (res.ok && res.data && res.data["created"] === true) entriesCreated += 1;
      }
    }
    return okResponse("gtm_crm", op, { imported: rawItems.length, orgsCreated, contactsCreated, entriesCreated });
  }

  if (op === "workbook.query") {
    const page = Math.max(1, Math.trunc(readNumber(args, "page") ?? 1));
    const limit = Math.min(200, Math.max(1, Math.trunc(readNumber(args, "limit") ?? 25)));
    const q = (readNonEmptyString(args, "q") ?? readNonEmptyString(args, "query") ?? "").toLowerCase();
    const pipelineSlug = readNonEmptyString(args, "pipeline_slug");
    const stage = readNonEmptyString(args, "stage");
    const readiness = readNonEmptyString(args, "readiness");

    const orgs = listEntityLinks(ctx.db, ws.id, "org", 1000).map(linkToRecord);
    const contacts = listEntityLinks(ctx.db, ws.id, "contact", 1000).map(linkToRecord);
    const entries = listEntityLinks(ctx.db, ws.id, "entry", 1000).map(linkToRecord);

    const items = orgs
      .map((org) => {
        const orgId = readNonEmptyString(org, "id") ?? "";
        const orgContacts = contacts.filter((c) => c["org_id"] === orgId);
        const orgEntries = entries.filter((e) => e["org_id"] === orgId);
        return {
          org,
          primaryContact: orgContacts[0] ?? null,
          entries: orgEntries,
          readiness: orgContacts[0]?.["readiness"] ?? "needs_contact",
          stage: orgEntries[0]?.["stage"] ?? null,
        };
      })
      .filter((item) => {
        if (pipelineSlug && pipelineSlug !== "all" && !item.entries.some((e) => e["pipeline_slug"] === pipelineSlug)) {
          return false;
        }
        if (stage && !item.entries.some((e) => e["stage"] === stage)) {
          return false;
        }
        if (readiness && item.readiness !== readiness) {
          return false;
        }
        if (q) {
          const hay = JSON.stringify(item).toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      });

    const total = items.length;
    const start = (page - 1) * limit;
    const paged = items.slice(start, start + limit);
    return okResponse("gtm_crm", op, {
      items: paged,
      rows: paged,
      total,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    });
  }

  if (op === "search") {
    const query = readNonEmptyString(args, "query") ?? readNonEmptyString(args, "q");
    if (!query) return errResponse("gtm_crm", op, "search requires query");
    const words = query.split(/[^\p{L}\p{N}]+/u).filter((word) => word.length > 0);
    const limit = readNumber(args, "limit") ?? 25;
    const localHits = words.length > 0
      ? queryAll<{ entity_type: string; entity_id: string; title: string; body: string }>(
          ctx.db,
          "SELECT entity_type, entity_id, title, body FROM fts_gtm WHERE workspace_id = ? AND fts_gtm MATCH ? LIMIT ?",
          ws.id,
          words.map((word) => `"${word}"`).join(" "),
          limit,
        )
      : [];
    let homouHits: unknown = null;
    if (bridge) {
      const remote = await bridge.search(query);
      if (remote.ok) homouHits = remote.data ?? null;
    }
    return okResponse("gtm_crm", op, { query, hits: localHits, homouHits });
  }

  return errResponse("gtm_crm", op, `Unsupported gtm_crm op "${op}"`);
}
