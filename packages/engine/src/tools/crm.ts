// spec/engine/index.md, "Story: Enforce outreach safety"
import {
  isJsonObject,
  normalizeDomain,
  parseJsonObject,
  readArray,
  readBoolean,
  readNonEmptyString,
  readNumber,
  readString,
  readStringArray,
  slugify,
  whyUnreadable,
} from "../core/json.ts";
import type { JsonObject } from "../core/json.ts";
import { isGuessedEmail, isSameAddress, isVerifiedEmail, NAME_THE_SOURCE, NO_SOURCE, openHolds, placeEmail, readHomouEmail } from "../core/email-status.ts";
import type { EntityLinkRow, HomouApiResponse, ToolResponse, WorkspaceRow } from "../core/types.ts";
import { normalizeSuppressionTarget } from "../core/recipients.ts";
import { createUlid, isUlid } from "../core/ulid.ts";
import { findContact, findEntityLink, indexFtsGtm, inTransaction, listEntityLinks, queryAll, replaceHomouId, upsertEntityLink } from "../db/database.ts";
import { applyStops, confirmStops, contactTargets, explainOldCodes, isStopped, readStops } from "../db/suppressions.ts";
import type { HomouBridge } from "../homou/bridge.ts";
import { contactFromHomou, extractHomouList, homouStageId, splitName } from "../homou/mirror.ts";
import { isSilenced, learnStops } from "../homou/stops.ts";
import type { EngineContext } from "./context.ts";
import { describeCover, errResponse, okResponse, resolveHomouBridge, resolveWorkspace } from "./context.ts";
import { describeLeft, withdrawOutdated } from "./review.ts";
import { catchUpWithHomou, connectedHomous } from "./stops.ts";

export const IMPORT_FIELDS: readonly string[] = [
  ...["org_name", "company", "domain", "canonical_domain", "website", "location", "dossier_md"],
  ...["contact_name", "name", "email", "email_status", "phone", "title", "role", "line_level", "x_handle", "linkedin_url"],
  ...["readiness", "holds", "restriction", "homou_project_id", "segment_id", "homou_segment_id"],
  ...["pipeline_slug", "stage", "deal_title", "priority", "score", "value_cents", "deadline_at"],
];
const HOMOU_ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const DERIVED_READINESS: readonly string[] = ["needs_email", "held", "ready", "fenced"];

function linkToRecord(link: EntityLinkRow): Record<string, unknown> {
  return {
    ...parseJsonObject(link.metadata_json),
    id: link.homou_id,
    link_id: link.id,
    local_key: link.local_key,
    homou_table: link.homou_table,
    homou_id: link.homou_id,
    updated_at: link.updated_at,
  };
}

function resolveScope(ctx: EngineContext, ws: WorkspaceRow, args: JsonObject): { projectId?: string; segmentId?: string } {
  const projectId = readNonEmptyString(args, "homou_project_id") ?? ws.homou_project_id;
  const segmentRef = readNonEmptyString(args, "homou_segment_id") ?? readNonEmptyString(args, "segment_id");
  const segmentId = segmentRef && (findEntityLink(ctx.db, ws.id, "segment", segmentRef)?.homou_id ?? segmentRef);
  return { ...(projectId ? { projectId } : {}), ...(segmentId ? { segmentId } : {}) };
}

export function changedOnly(next: JsonObject, earlier: JsonObject): JsonObject {
  return Object.fromEntries(
    Object.entries(next).flatMap(([key, value]) => {
      const before = earlier[key];
      if (JSON.stringify(value ?? null) === JSON.stringify(before ?? null)) return [];
      return [[key, isJsonObject(value) && isJsonObject(before) ? changedOnly(value, before) : value]];
    }),
  );
}

async function saveRecord(
  ctx: EngineContext,
  ws: WorkspaceRow,
  record: {
    kind: "org" | "contact" | "entry";
    localKey: string;
    homouTable: string;
    existing: EntityLinkRow | undefined;
    metadata: JsonObject;
    toHomou: (metadata: JsonObject) => JsonObject;
    scope: { projectId?: string; segmentId?: string };
    create?: (body: JsonObject) => Promise<HomouApiResponse>;
    update?: (id: string, body: JsonObject) => Promise<HomouApiResponse>;
  },
): Promise<{ link: EntityLinkRow; inHomou: unknown; homou: { homouDelegated: boolean; homouError?: string } }> {
  const { existing, metadata, scope, toHomou } = record;
  const earlier = parseJsonObject(existing?.metadata_json);
  const updated =
    existing && !isUlid(existing.homou_id)
      ? await record.update?.(existing.homou_id, {
          ...changedOnly(toHomou(metadata), toHomou(earlier)),
          ...scope,
        })
      : undefined;
  const isNewThere = !existing || isUlid(existing.homou_id) || updated?.status === 404;
  const response = isNewThere ? await record.create?.({ ...toHomou(metadata), ...scope }) : updated;
  const createdId = isNewThere && response?.ok && isJsonObject(response.data) ? readNonEmptyString(response.data, "id") : undefined;
  const homouId = createdId ?? existing?.homou_id ?? createUlid();

  const localKey = existing?.local_key ?? record.localKey;
  const link = inTransaction(ctx.db, () => {
    const isKnown = findEntityLink(ctx.db, ws.id, record.kind, localKey) !== undefined;
    if (existing && existing.homou_id !== homouId) replaceHomouId(ctx.db, ws.id, existing.homou_id, homouId);
    return upsertEntityLink(ctx.db, {
      workspaceId: ws.id,
      localKind: record.kind,
      localKey,
      homouTable: record.homouTable,
      homouId,
      metadata: isKnown ? changedOnly(metadata, earlier) : metadata,
    });
  });
  return {
    link,
    inHomou: response?.ok ? response.data : undefined,
    homou: {
      homouDelegated: response?.ok ?? false,
      ...(response && !response.ok ? { homouError: response.error ?? `Homou HTTP ${response.status}` } : {}),
    },
  };
}

async function adoptFromHomou(
  ctx: EngineContext,
  ws: WorkspaceRow,
  id: string,
  record: {
    kind: "org" | "contact" | "entry";
    homouTable: string;
    localKey: string;
    get: ((id: string) => Promise<HomouApiResponse>) | undefined;
    metadata: (record: JsonObject) => JsonObject;
  },
): Promise<EntityLinkRow | { error: string }> {
  const answer = await record.get?.(id);
  if (!answer?.ok) {
    const reason = !answer ? "Homou is not connected" : answer.status === 404 ? "Homou does not have it either" : (answer.error ?? "Homou did not answer");
    return { error: `The ${record.kind} "${id}" is not known here, and ${reason}. Leave id out to create a new one.` };
  }
  return upsertEntityLink(ctx.db, {
    workspaceId: ws.id,
    localKind: record.kind,
    localKey: record.localKey,
    homouTable: record.homouTable,
    homouId: id,
    metadata: record.metadata(isJsonObject(answer.data) ? answer.data : {}),
  });
}

function mergeFields(earlier: JsonObject, given: JsonObject, overwrite: boolean): JsonObject {
  const isSet = (value: unknown) => value !== undefined && value !== null && value !== "";
  const merged = { ...earlier };
  for (const [key, value] of Object.entries(given)) {
    if (isSet(value) && (overwrite || !isSet(earlier[key]))) merged[key] = value;
    else merged[key] ??= null;
  }
  return merged;
}

function orgToHomou(org: JsonObject): JsonObject {
  const website = readNonEmptyString(org, "website");
  const location = readNonEmptyString(org, "location");
  const dossier = readNonEmptyString(org, "dossier_md");
  return {
    name: org["name"],
    ...(website ? { website } : {}),
    ...(location ? { city: location } : {}),
    ...(dossier ? { description: dossier.slice(0, 240) } : {}),
  };
}

async function handleOrgOps(
  ctx: EngineContext,
  ws: WorkspaceRow,
  bridge: HomouBridge | null,
  op: string,
  args: JsonObject,
): Promise<ToolResponse> {
  if (op === "org.upsert") {
    const name = readNonEmptyString(args, "name");
    if (!name) return errResponse("gtm_crm", op, "org.upsert requires name");
    const domain = normalizeDomain(readString(args, "canonical_domain") ?? readString(args, "domain") ?? readString(args, "website"));
    const localKey = domain ?? slugify(name);
    const id = readNonEmptyString(args, "id");
    const known = findEntityLink(ctx.db, ws.id, "org", id ?? localKey);
    const existing =
      known ??
      (id
        ? await adoptFromHomou(ctx, ws, id, {
            kind: "org",
            homouTable: "companies",
            localKey,
            get: bridge?.getCompany,
            metadata: (org) => ({ name: org["name"], website: org["website"], location: org["city"] }),
          })
        : undefined);
    if (existing && "error" in existing) return errResponse("gtm_crm", op, existing.error);
    const earlier = parseJsonObject(existing?.metadata_json);
    const metadata = mergeFields(
      earlier,
      {
        name,
        canonical_domain: domain,
        website: readNonEmptyString(args, "website") ?? (domain && !earlier["website"] ? `https://${domain}` : null),
        location: readNonEmptyString(args, "location"),
        dossier_md: readNonEmptyString(args, "dossier_md"),
      },
      readBoolean(args, "overwrite") ?? true,
    );
    const { link, homou } = await saveRecord(ctx, ws, {
      kind: "org",
      localKey,
      homouTable: "companies",
      existing,
      metadata,
      toHomou: orgToHomou,
      scope: resolveScope(ctx, ws, args),
      ...(bridge ? { create: bridge.createCompany, update: bridge.updateCompany } : {}),
    });
    const text = ["canonical_domain", "location", "dossier_md"].map((key) => readString(metadata, key) ?? "").join(" ");
    indexFtsGtm(ctx.db, ws.id, "org", link.homou_id, readString(metadata, "name") ?? name, text);
    return okResponse("gtm_crm", op, { org: linkToRecord(link), created: !existing, ...homou });
  }

  if (op === "org.list") {
    const limit = readNumber(args, "limit") ?? 100;
    if (bridge) {
      const scope = resolveScope(ctx, ws, args);
      const res = await bridge.listCompanies({ limit, ...scope });
      if (res.ok) {
        return okResponse("gtm_crm", op, { orgs: res.data ?? [], source: "homou", covers: describeCover(scope.projectId) });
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

export function contactReadiness(contact: JsonObject, requested?: string): string {
  if (contact["restriction"] === "do_not_contact") return "fenced";
  if (requested && requested !== "ready") return requested;
  const current = readNonEmptyString(contact, "readiness");
  if (!requested && current && !DERIVED_READINESS.includes(current)) return current;
  if (!contact["email"] || !isVerifiedEmail(readString(contact, "email_status"))) return "needs_email";
  return readStringArray(contact, "holds").length > 0 ? "held" : "ready";
}

export function contactToHomou(contact: JsonObject): JsonObject {
  const email = readNonEmptyString(contact, "email");
  const phone = readNonEmptyString(contact, "phone");
  const orgId = readNonEmptyString(contact, "org_id");
  const custom: JsonObject = {
    gtm_email_status: contact["email_status"],
    gtm_inferred_email: contact["inferred_email"],
    title: contact["title"],
    gtm_x_handle: contact["x_handle"],
    gtm_linkedin_url: contact["linkedin_url"],
    gtm_line_level: contact["line_level"],
    gtm_role: contact["role"],
    gtm_readiness: contact["readiness"],
    gtm_holds: contact["holds"],
    gtm_restriction: contact["restriction"],
  };
  return {
    ...splitName(readString(contact, "name") ?? ""),
    ...(email ? { email } : {}),
    ...(phone ? { phone } : {}),
    ...(orgId && !isUlid(orgId) ? { companyId: orgId } : {}),
    ...(contact["restriction"] === "do_not_contact" ? { dnd: { all: true, email: true } } : {}),
    custom: Object.fromEntries(Object.entries(custom).filter(([, value]) => value !== undefined && value !== null)),
  };
}

export async function clearGuess(bridge: HomouBridge | null, contact: JsonObject, inHomou: unknown): Promise<HomouApiResponse | undefined> {
  const { id, email } = isJsonObject(inHomou) ? inHomou : {};
  if (contact["email"] || contact["email_status"] === NO_SOURCE || typeof id !== "string" || typeof email !== "string") return undefined;
  return isGuessedEmail(contact, email) ? bridge?.updateContact(id, { email: null }) : undefined;
}

export function noteOnEmail(contact: JsonObject, given: { email?: string | undefined; status?: string | undefined }): { emailNote?: string } {
  const main = readNonEmptyString(contact, "email");
  const isLeftOut = main && given.email && !given.status && !isSameAddress(main, given.email);
  const address = isLeftOut ? given.email : !main && contact["email_status"] === NO_SOURCE ? readNonEmptyString(contact, "inferred_email") : undefined;
  if (!address) return {};
  return { emailNote: `${main ? `${main} stays the address. ` : ""}Nobody said where ${address} comes from, so it counts as a guess and is not used. ${NAME_THE_SOURCE}` };
}

async function handleContactOps(
  ctx: EngineContext,
  ws: WorkspaceRow,
  bridge: HomouBridge | null,
  op: string,
  args: JsonObject,
): Promise<ToolResponse> {
  if (op === "contact.upsert") {
    const name = readNonEmptyString(args, "name");
    if (!name) return errResponse("gtm_crm", op, "contact.upsert requires name");
    const givenEmail = readNonEmptyString(args, "email");
    const email = givenEmail && normalizeSuppressionTarget(givenEmail, "email");
    if (givenEmail && !email) return errResponse("gtm_crm", op, `"${givenEmail}" is not exactly one email address`);
    const givenPhone = readNonEmptyString(args, "phone");
    const phone = givenPhone && normalizeSuppressionTarget(givenPhone, "phone");
    if (givenPhone && !phone) return errResponse("gtm_crm", op, `"${givenPhone}" is not a phone number`);
    const xHandle = readNonEmptyString(args, "x_handle");
    const orgRef = readNonEmptyString(args, "org_id") ?? readNonEmptyString(args, "homou_company_id");
    const orgId = orgRef && (findEntityLink(ctx.db, ws.id, "org", orgRef)?.homou_id ?? orgRef);
    const localKey = email ?? slugify(`${name}-${orgId ?? "solo"}`);
    const id = readNonEmptyString(args, "id");
    const known = findContact(ctx.db, ws.id, id ?? localKey);
    const existing =
      known ??
      (id
        ? await adoptFromHomou(ctx, ws, id, {
            kind: "contact",
            homouTable: "contacts",
            localKey,
            get: bridge?.getContact,
            metadata: (contact) => ({
              ...contactFromHomou(contact),
              ...readHomouEmail(contact),
              ...(isSilenced(contact) ? { restriction: "do_not_contact" } : {}),
            }),
          })
        : undefined);
    if (existing && "error" in existing) return errResponse("gtm_crm", op, existing.error);
    const earlier = parseJsonObject(existing?.metadata_json);
    const overwrite = readBoolean(args, "overwrite") ?? true;

    const main = readNonEmptyString(earlier, "email");
    const keepsMain = !overwrite && main !== undefined;
    const namesSource = (readNonEmptyString(earlier, "email_status") ?? NO_SOURCE) === NO_SOURCE && (!email || email === main?.toLowerCase());
    const givenStatus = readNonEmptyString(args, "email_status");
    const emailFields = placeEmail(earlier, {
      email: keepsMain || !email ? undefined : email,
      status: keepsMain && !namesSource ? undefined : givenStatus,
    });
    const fields: JsonObject = {
      ...mergeFields(
        earlier,
        {
          name,
          org_id: orgId,
          title: readNonEmptyString(args, "title"),
          x_handle: xHandle,
          phone,
          linkedin_url: readNonEmptyString(args, "linkedin_url"),
          line_level: readNonEmptyString(args, "line_level"),
          role: readNonEmptyString(args, "role"),
        },
        overwrite,
      ),
      ...emailFields,
      holds: "holds" in args || !existing ? readStringArray(args, "holds") : openHolds(earlier, emailFields),
    };
    const suppressed = isStopped(readStops(ctx.db), [...contactTargets(fields), ...contactTargets(earlier)]);
    const requested = readNonEmptyString(args, "restriction") ?? readNonEmptyString(earlier, "restriction") ?? "none";
    const merged: JsonObject = {
      ...fields,
      restriction: suppressed || earlier["restriction"] === "do_not_contact" ? "do_not_contact" : requested,
    };
    const metadata = { ...merged, readiness: contactReadiness(merged, readNonEmptyString(args, "readiness")) };
    const { link, inHomou, homou: saved } = await saveRecord(ctx, ws, {
      kind: "contact",
      localKey,
      homouTable: "contacts",
      existing,
      metadata,
      toHomou: contactToHomou,
      scope: resolveScope(ctx, ws, args),
      ...(bridge ? { create: bridge.createContact, update: bridge.updateContact } : {}),
    });
    const cleared = await clearGuess(bridge, metadata, inHomou);
    const homou = cleared?.ok === false ? { homouDelegated: false, homouError: cleared.error ?? `Homou HTTP ${cleared.status}` } : saved;
    indexFtsGtm(
      ctx.db,
      ws.id,
      "contact",
      link.homou_id,
      readString(metadata, "name") ?? name,
      `${readString(metadata, "title") ?? ""} ${emailFields.email ?? emailFields.inferred_email ?? ""}`,
    );
    if (isJsonObject(inHomou) && merged["restriction"] !== "do_not_contact") learnStops(ctx.db, ws.id, [{ ...inHomou, id: link.homou_id }]);
    const readSaved = () => linkToRecord(findEntityLink(ctx.db, ws.id, "contact", link.id) ?? link);
    const stops = readStops(ctx.db);
    explainOldCodes(ctx.db, stops, contactTargets(readSaved()));
    if (readSaved()["restriction"] === "do_not_contact" || isStopped(stops, contactTargets(readSaved()))) applyStops(ctx.db);
    if (readNonEmptyString(args, "restriction") === "do_not_contact") confirmStops(ctx.db, contactTargets(readSaved()), ctx.actorId);
    const contact = readSaved();
    return okResponse("gtm_crm", op, {
      contact,
      created: !existing,
      suppressed: contact["restriction"] === "do_not_contact",
      ...noteOnEmail(contact, { email: email ?? undefined, status: givenStatus }),
      ...homou,
    });
  }

  if (op === "contact.list") {
    const limit = readNumber(args, "limit") ?? 100;
    const readiness = readNonEmptyString(args, "readiness");
    if (bridge && !readiness) {
      const scope = resolveScope(ctx, ws, args);
      const res = await bridge.listContacts({ limit, ...scope });
      if (res.ok) {
        return okResponse("gtm_crm", op, { contacts: res.data ?? [], source: "homou", covers: describeCover(scope.projectId) });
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
): Promise<ToolResponse> {
  const id = readNonEmptyString(args, "id");
  const orgId = readNonEmptyString(args, "org_id") ?? readNonEmptyString(args, "homou_company_id");
  const givenTitle = readNonEmptyString(args, "title");
  const givenPipeline = readNonEmptyString(args, "pipeline_slug");
  if (op === "entry.set_stage" && (!readNonEmptyString(args, "stage") || (!id && !orgId))) {
    return errResponse("gtm_crm", op, "entry.set_stage requires (id or org_id) and stage");
  }
  if (op === "entry.upsert" && !givenTitle) return errResponse("gtm_crm", op, "entry.upsert requires title");

  const localKey = id ?? `${slugify(givenPipeline ?? "default")}:${orgId ?? slugify(givenTitle ?? "")}`;
  const known = findEntityLink(ctx.db, ws.id, "entry", localKey);
  const existing =
    known ??
    (id && HOMOU_ID.test(id)
      ? await adoptFromHomou(ctx, ws, id, {
          kind: "entry",
          homouTable: "opportunities",
          localKey,
          get: bridge?.getOpportunity,
          metadata: (deal) => ({ title: deal["name"], value_cents: deal["valueCents"], org_id: deal["companyId"], contact_id: deal["contactId"] }),
        })
      : undefined);
  if (existing && "error" in existing) return errResponse("gtm_crm", op, existing.error);
  if (op === "entry.set_stage" && !existing) return errResponse("gtm_crm", op, "Deal not found; create it with entry.upsert first");
  const earlier = parseJsonObject(existing?.metadata_json);
  const pipelineSlug = slugify(givenPipeline ?? readNonEmptyString(earlier, "pipeline_slug") ?? "default");
  const stage = readNonEmptyString(args, "stage") ?? readNonEmptyString(earlier, "stage") ?? "research";
  const metadata = {
    ...mergeFields(
      { score: 50, value_cents: 0, ...earlier },
      {
        title: op === "entry.upsert" ? givenTitle : undefined,
        org_id: orgId,
        contact_id: readNonEmptyString(args, "contact_id") ?? readNonEmptyString(args, "homou_contact_id"),
        segment_id: readNonEmptyString(args, "segment_id"),
        priority: readNonEmptyString(args, "priority"),
        score: readNumber(args, "score"),
        value_cents: readNumber(args, "value_cents"),
        deadline_at: readNumber(args, "deadline_at"),
      },
      true,
    ),
    pipeline_slug: pipelineSlug,
    stage,
  };

  const scope = resolveScope(ctx, ws, args);
  const pipelineId = findEntityLink(ctx.db, ws.id, "pipeline", pipelineSlug)?.homou_id;
  const pipelines = bridge && pipelineId ? await bridge.listPipelines(scope.projectId ? { projectId: scope.projectId } : {}) : undefined;
  const pipeline = extractHomouList(pipelines?.data, "pipelines").find((item) => item["id"] === pipelineId);
  const entryToHomou = (entry: JsonObject): JsonObject => {
    const entryStage = readString(entry, "stage") ?? "";
    const stageId = entry["pipeline_slug"] === pipelineSlug ? homouStageId(pipeline, entryStage) : undefined;
    const companyId = readNonEmptyString(entry, "org_id");
    const contactId = readNonEmptyString(entry, "contact_id");
    return {
      name: entry["title"],
      ...(pipelineId && entry["pipeline_slug"] === pipelineSlug ? { pipelineId } : {}),
      ...(stageId ? { stageId } : {}),
      ...(companyId && !isUlid(companyId) ? { companyId } : {}),
      ...(contactId && !isUlid(contactId) ? { contactId } : {}),
      status: entryStage === "won" || entryStage === "lost" ? entryStage : "open",
      valueCents: Math.max(0, Math.trunc(readNumber(entry, "value_cents") ?? 0)),
    };
  };
  const { link, homou } = await saveRecord(ctx, ws, {
    kind: "entry",
    localKey,
    homouTable: "opportunities",
    existing,
    metadata,
    toHomou: entryToHomou,
    scope,
    ...(bridge ? { create: bridge.createOpportunity, update: bridge.updateOpportunity } : {}),
  });
  return okResponse("gtm_crm", op, { entry: linkToRecord(link), created: !existing, ...homou });
}

async function importItems(
  ctx: EngineContext,
  ws: WorkspaceRow,
  bridge: HomouBridge | null,
  args: JsonObject,
): Promise<ToolResponse> {
  const op = "import.json";
  const items = readArray(args, "items").filter(isJsonObject);
  if (items.length === 0) return errResponse("gtm_crm", op, "import.json requires a non-empty items array");
  const unreadable = items.flatMap((item, row) =>
    ["score", "value_cents", "deadline_at"].flatMap((field) => whyUnreadable(item, field) ?? []).map((why) => `Row ${row + 1}: ${why}`),
  );
  if (unreadable.length > 0) return errResponse("gtm_crm", op, `${unreadable.join(". ")}. Nothing was imported`);
  const overwrite = readBoolean(args, "overwrite") ?? false;
  const created = { orgs: 0, contacts: 0, entries: 0 };
  const errors = new Set<string>();
  let withoutSource = 0;
  const ignored = new Set(items.flatMap((item) => Object.keys(item)).filter((field) => !IMPORT_FIELDS.includes(field)));
  const saved = (kind: keyof typeof created, res: ToolResponse, field: string): string | undefined => {
    if (!res.ok || !res.data) {
      errors.add(res.error ?? `${kind} not saved`);
      return undefined;
    }
    if (res.data["created"] === true) created[kind] += 1;
    if (res.data["emailNote"]) withoutSource += 1;
    const homouError = readNonEmptyString(res.data, "homouError");
    if (homouError) errors.add(homouError);
    return isJsonObject(res.data[field]) ? readNonEmptyString(res.data[field], "id") : undefined;
  };
  for (const item of items) {
    const orgName = readNonEmptyString(item, "org_name") ?? readNonEmptyString(item, "company");
    const orgId = orgName
      ? saved("orgs", await handleOrgOps(ctx, ws, bridge, "org.upsert", { ...item, id: undefined, name: orgName, overwrite }), "org")
      : undefined;
    const contactName = readNonEmptyString(item, "contact_name") ?? readNonEmptyString(item, "name");
    const contactId = contactName
      ? saved(
          "contacts",
          await handleContactOps(ctx, ws, bridge, "contact.upsert", {
            ...item,
            id: undefined,
            org_id: orgId,
            name: contactName,
            overwrite,
          }),
          "contact",
        )
      : undefined;
    const pipelineSlug = readNonEmptyString(item, "pipeline_slug");
    if (pipelineSlug) {
      const title = readNonEmptyString(item, "deal_title") ?? orgName ?? contactName ?? "Imported deal";
      const known = findEntityLink(ctx.db, ws.id, "entry", `${slugify(pipelineSlug)}:${orgId ?? slugify(title)}`);
      if (!known || overwrite) {
        const entry = { ...item, id: undefined, org_id: orgId, contact_id: contactId, title };
        saved("entries", await handleEntryOps(ctx, ws, bridge, "entry.upsert", entry), "entry");
      }
    }
  }
  return okResponse("gtm_crm", op, {
    imported: items.length,
    orgsCreated: created.orgs,
    contactsCreated: created.contacts,
    entriesCreated: created.entries,
    ...(withoutSource > 0 ? { emailNote: `Addresses without email_status: ${withoutSource}. They count as guesses and are not used. ${NAME_THE_SOURCE}` } : {}),
    ...(ignored.size > 0 ? { ignoredFields: [...ignored] } : {}),
    ...(errors.size > 0 ? { errors: [...errors] } : {}),
  });
}

export async function runCrmTool(ctx: EngineContext, args: JsonObject): Promise<ToolResponse> {
  const op = readNonEmptyString(args, "op") ?? "workbook.query";
  const ws = resolveWorkspace(ctx.db, args);
  if (!ws) return errResponse("gtm_crm", op, "Workspace not found");
  const bridge = resolveHomouBridge(ctx, ws);

  if (op === "org.upsert" || op === "org.list" || op === "org.get") {
    return handleOrgOps(ctx, ws, bridge, op, args);
  }
  if (op === "contact.list" || op === "contact.get") return handleContactOps(ctx, ws, bridge, op, args);
  if (op === "contact.upsert" || op === "import.json") {
    const countStops = () => queryAll(ctx.db, "SELECT digest FROM suppressions").length;
    const before = countStops();
    const saved = op === "import.json" ? await importItems(ctx, ws, bridge, args) : await handleContactOps(ctx, ws, bridge, op, args);
    const left = countStops() > before ? await catchUpWithHomou(ctx, connectedHomous(ctx)) : await withdrawOutdated(ctx);
    return saved.ok && left.stillInHomou > 0 ? { ...saved, data: { ...saved.data, ...describeLeft(left) } } : saved;
  }
  if (op === "entry.upsert" || op === "entry.set_stage") {
    return handleEntryOps(ctx, ws, bridge, op, args);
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
    return okResponse("gtm_crm", op, { query, hits: localHits, homouHits, homouHitsCover: describeCover() });
  }

  return errResponse("gtm_crm", op, `Unsupported gtm_crm op "${op}"`);
}
