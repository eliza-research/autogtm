// spec/engine/index.md, "Story: Enforce outreach safety"
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { isVerifiedEmail } from "../core/email-status.ts";
import type { EmailFields } from "../core/email-status.ts";
import { isJsonObject, parseJsonObject, readNonEmptyString, readStringArray } from "../core/json.ts";
import type { HomouApiResponse, MarketStatus, MigrateToHomouOptions, MigrateToHomouReport, PipelineDefinition, SuppressionRow, WorkspaceMigrationCounts } from "../core/types.ts";
import { createHomouBridge, normalizeHomouBaseUrl } from "../homou/bridge.ts";
import type { HomouBridge } from "../homou/bridge.ts";
import { ensureHomouProject } from "../homou/launcher.ts";
import { homouStageId, mirrorPipelines, mirrorSegments, splitName } from "../homou/mirror.ts";
import { exchangeStops } from "../homou/stops.ts";
import { findEntityLink, indexFtsGtm, inTransaction, parseWorkspaceModules, queryAll, replaceHomouId, requireWorkspace, upsertEntityLink } from "./database.ts";
import { defaultDbPath, openDatabase } from "./open.ts";
import { applyStops, insertSuppression, markDoNotContact } from "./suppressions.ts";

const UUIDV5_NAMESPACE = Buffer.from("6ba7b8109dad11d180b400c04fd430c8", "hex");

const NON_PROMOTED_STAGES: ReadonlySet<string> = new Set([
  "research",
  "researching",
  "identified",
  "shortlisted",
  "disqualified",
  "deferred",
  "parked",
  "stalled",
]);

interface SourceWorkspaceRow {
  id: string;
  slug: string;
  name: string;
  domain: string | null;
  brief_json: string;
  modules_json: string;
  safety_json: string;
  sync_url: string;
  created_at: number;
  updated_at: number;
}

interface SourceSegmentRow {
  id: string;
  workspace_id: string;
  pipeline_slug: string;
  slug: string;
  name: string;
  status: MarketStatus;
  ignored_reason: string | null;
  verdict: string;
  icp_json: string;
  experiment_json: string;
  repeat_queries_json: string;
  demand_score: number | null;
  aeo_score: number | null;
  owner_id: string | null;
  updated_at: number;
}

interface SourceClaimRow {
  id: string;
  workspace_id: string;
  code: string;
  polarity: string;
  category: string;
  status: string;
  text: string;
  pattern_regex: string | null;
  source_url: string | null;
  evidence_grade: string | null;
  requires_review: string;
  expires_at: number | null;
  updated_at: number;
}

interface SourceOrgRow {
  id: string;
  workspace_id: string;
  canonical_domain: string | null;
  name: string;
  aliases_json: string;
  kind: string;
  website: string | null;
  location: string | null;
  size_band: string | null;
  external_ids_json: string;
  sources_json: string;
  dossier_md: string | null;
  custom_json: string;
  updated_at: number;
}

interface SourceContactRow {
  id: string;
  workspace_id: string;
  org_id: string | null;
  name: string;
  title: string | null;
  role: string;
  line_level: string | null;
  email: string | null;
  email_status: string;
  inferred_email: string | null;
  catch_all: number;
  phones_json: string;
  linkedin_url: string | null;
  x_handle: string | null;
  profiles_json: string;
  timezone: string | null;
  readiness: string;
  holds_json: string;
  restriction: string;
  custom_json: string;
  updated_at: number;
}

interface SourceEntryRow {
  id: string;
  workspace_id: string;
  pipeline_slug: string;
  segment_id: string | null;
  org_id: string | null;
  contact_id: string | null;
  title: string;
  stage: string;
  stage_type: string;
  priority: string;
  score: number | null;
  value_cents: number;
  currency: string;
  owner_id: string | null;
  eligibility_verdict: string | null;
  deadline_at: number | null;
  next_step: string | null;
  next_action_on: string | null;
  qualification_json: string;
  notes_md: string | null;
  custom_json: string;
  updated_at: number;
}

interface SourceSignalRow {
  id: string;
  workspace_id: string;
  pipeline_slug: string;
  org_id: string | null;
  contact_id: string | null;
  segment_id: string | null;
  kind: string;
  lane: string;
  tier: string;
  score: number;
  source_adapter: string;
  external_id: string | null;
  source_url: string | null;
  repeat_query: string | null;
  summary: string;
  evidence_json: string;
  status: string;
  observed_at: number;
  expires_at: number | null;
  updated_at: number;
}

interface SourceDraftRow {
  id: string;
  workspace_id: string;
  pipeline_slug: string;
  segment_id: string | null;
  org_id: string | null;
  contact_id: string | null;
  signal_id: string | null;
  sequence_key: string | null;
  touch_number: number;
  cadence_mode: string;
  channel: string;
  copy_variant: string | null;
  subject: string | null;
  body: string;
  claim_citations_json: string;
  lint_status: string;
  lint_findings_json: string;
  copy_sha256: string;
  status: string;
  approval_token_sig: string | null;
  approved_by: string | null;
  approved_at: number | null;
  scheduled_for: number | null;
  expires_at: number | null;
  lease_fencing_token: number | null;
  created_by: string;
  updated_at: number;
}

interface SourceContentRow {
  id: string;
  workspace_id: string;
  pipeline_slug: string;
  segment_id: string | null;
  account_handle: string;
  platform: string;
  format: string;
  topic_pillar: string | null;
  title: string | null;
  body_md: string;
  first_reply_md: string | null;
  media_artifact_sha256: string | null;
  claim_citations_json: string;
  lint_status: string;
  lint_findings_json: string;
  status: string;
  approval_token_sig: string | null;
  approved_by: string | null;
  approved_at: number | null;
  scheduled_for: number | null;
  published_at: number | null;
  external_post_url: string | null;
  metrics_json: string;
  created_by: string;
  updated_at: number;
}

interface WorkspaceSourceBundle {
  ws: SourceWorkspaceRow;
  segments: SourceSegmentRow[];
  claims: SourceClaimRow[];
  orgs: SourceOrgRow[];
  contacts: SourceContactRow[];
  entries: SourceEntryRow[];
  signals: SourceSignalRow[];
  drafts: SourceDraftRow[];
  contentItems: SourceContentRow[];
  orgUuidByOldId: Map<string, string>;
  contactUuidByOldId: Map<string, string>;
  entriesByOrg: Map<string, SourceEntryRow[]>;
  primarySegmentIdByOrg: Map<string, string>;
  pipelines: PipelineDefinition[];
  tracks: Set<string>;
  promotedEntries: SourceEntryRow[];
  activeOpenDeals: number;
  deadlineEntries: number;
  standingAnswers: SourceClaimRow[];
}

export function deterministicUuidV5(seed: string): string {
  const hash = createHash("sha1").update(UUIDV5_NAMESPACE).update(seed, "utf8").digest();
  const bytes = Uint8Array.from(hash.subarray(0, 16));
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x50;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  const hex = Buffer.from(bytes).toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

function placeholderId(localKind: "org" | "contact" | "entry", workspaceId: string, oldId: string): string {
  return deterministicUuidV5(`${{ org: "company", contact: "contact", entry: "opportunity" }[localKind]}:${workspaceId}:${oldId}`);
}

export function isActiveOpenDeal(entry: { stage_type: string; stage: string }): boolean {
  return entry.stage_type === "open" && !NON_PROMOTED_STAGES.has(entry.stage);
}

export function shouldPromoteEntryToHomou(entry: {
  stage_type: string;
  stage: string;
  deadline_at: number | null;
}): boolean {
  return isActiveOpenDeal(entry) || entry.deadline_at !== null;
}

function loadWorkspaceBundle(srcDb: DatabaseSync, dstDb: DatabaseSync | null, ws: SourceWorkspaceRow): WorkspaceSourceBundle {
  const segments = queryAll<SourceSegmentRow>(srcDb, "SELECT * FROM segments WHERE workspace_id = ? AND deleted_at IS NULL", ws.id);
  const claims = queryAll<SourceClaimRow>(srcDb, "SELECT * FROM claims WHERE workspace_id = ? AND deleted_at IS NULL", ws.id);
  const orgs = queryAll<SourceOrgRow>(srcDb, "SELECT * FROM orgs WHERE workspace_id = ? AND deleted_at IS NULL", ws.id);
  const contacts = queryAll<SourceContactRow>(srcDb, "SELECT * FROM contacts WHERE workspace_id = ? AND deleted_at IS NULL", ws.id);
  const entries = queryAll<SourceEntryRow>(srcDb, "SELECT * FROM pipeline_entries WHERE workspace_id = ? AND deleted_at IS NULL", ws.id);
  const signals = queryAll<SourceSignalRow>(srcDb, "SELECT * FROM signals WHERE workspace_id = ? AND deleted_at IS NULL", ws.id);
  const drafts = queryAll<SourceDraftRow>(srcDb, "SELECT * FROM outreach_drafts WHERE workspace_id = ? AND deleted_at IS NULL", ws.id);
  const contentItems = queryAll<SourceContentRow>(srcDb, "SELECT * FROM content_items WHERE workspace_id = ? AND deleted_at IS NULL", ws.id);

  const findHomouId = (localKind: "org" | "contact", oldId: string) =>
    (dstDb ? findEntityLink(dstDb, ws.id, localKind, oldId)?.homou_id : undefined) ?? placeholderId(localKind, ws.id, oldId);
  const orgUuidByOldId = new Map<string, string>();
  for (const org of orgs) {
    orgUuidByOldId.set(org.id, findHomouId("org", org.id));
  }
  const contactUuidByOldId = new Map<string, string>();
  for (const contact of contacts) {
    contactUuidByOldId.set(contact.id, findHomouId("contact", contact.id));
  }

  const entriesByOrg = new Map<string, SourceEntryRow[]>();
  const primarySegmentIdByOrg = new Map<string, string>();
  const tracks = new Set<string>();
  let activeOpenDeals = 0;
  let deadlineEntries = 0;
  const promotedEntries: SourceEntryRow[] = [];

  for (const seg of segments) {
    tracks.add(seg.pipeline_slug);
  }

  for (const entry of entries) {
    tracks.add(entry.pipeline_slug);
    if (entry.org_id) {
      const list = entriesByOrg.get(entry.org_id) ?? [];
      list.push(entry);
      entriesByOrg.set(entry.org_id, list);
      if (entry.segment_id && !primarySegmentIdByOrg.has(entry.org_id)) {
        primarySegmentIdByOrg.set(entry.org_id, entry.segment_id);
      }
    }
    const active = isActiveOpenDeal(entry);
    const hasDeadline = entry.deadline_at !== null;
    if (active) activeOpenDeals += 1;
    if (hasDeadline) deadlineEntries += 1;
    if (active || hasDeadline) promotedEntries.push(entry);
  }

  const parsedModules = parseWorkspaceModules(ws.modules_json);
  const pipelinesBySlug = new Map<string, PipelineDefinition>();
  for (const p of parsedModules.pipelines) {
    if (p.slug === "default" && tracks.size > 0 && !tracks.has("default")) {
      continue;
    }
    pipelinesBySlug.set(p.slug, p);
  }
  for (const slug of tracks) {
    if (!pipelinesBySlug.has(slug)) {
      pipelinesBySlug.set(slug, {
        slug,
        name: slug,
        status: "active",
        stages: ["research", "qualified", "outreach", "replied", "meeting", "won", "lost"],
      });
    }
  }
  const pipelines = [...pipelinesBySlug.values()];

  return {
    ws,
    segments,
    claims,
    orgs,
    contacts,
    entries,
    signals,
    drafts,
    contentItems,
    orgUuidByOldId,
    contactUuidByOldId,
    entriesByOrg,
    primarySegmentIdByOrg,
    pipelines,
    tracks,
    promotedEntries,
    activeOpenDeals,
    deadlineEntries,
    standingAnswers: claims.filter((c) => c.polarity === "standing_answer"),
  };
}

function placeOldEmail(contact: SourceContactRow): EmailFields & Pick<SourceContactRow, "readiness"> {
  const { email, inferred_email, readiness } = contact;
  const email_status = email || inferred_email ? contact.email_status : null;
  if (!email || isVerifiedEmail(contact.email_status)) return { email, inferred_email, email_status, readiness };
  return { email: null, inferred_email: email, email_status, readiness: readiness === "ready" ? "needs_email" : readiness };
}

function writeWorkspaceToSidecar(
  dstDb: DatabaseSync,
  bundle: WorkspaceSourceBundle,
  homouUrl: string | null,
): number {
  const { ws, segments, claims, signals, drafts, contentItems, orgs, contacts, promotedEntries, orgUuidByOldId, contactUuidByOldId } = bundle;
  const saveNewLink = (link: Parameters<typeof upsertEntityLink>[1]) => {
    if (findEntityLink(dstDb, ws.id, link.localKind, link.localKey)) return 0;
    upsertEntityLink(dstDb, link);
    return 1;
  };
  return inTransaction(dstDb, () => {
    let linksWritten = 0;
    dstDb
      .prepare(
        `INSERT INTO workspaces (
          id, slug, name, domain, homou_url, brief_json, modules_json,
          safety_json, sync_mode, sync_url, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, json_set(?, '$.enabled.sync', json('false')), ?, 'local', ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET homou_url = COALESCE(workspaces.homou_url, excluded.homou_url)`,
      )
      .run(
        ws.id, ws.slug, ws.name, ws.domain, homouUrl, ws.brief_json,
        JSON.stringify(parseWorkspaceModules(ws.modules_json)), ws.safety_json, ws.sync_url, ws.created_at, ws.updated_at,
      );

    for (const seg of segments) {
      dstDb
        .prepare(
          `INSERT INTO segments (
            id, workspace_id, pipeline_slug, slug, name, status, ignored_reason, verdict,
            icp_json, experiment_json, repeat_queries_json, demand_score, aeo_score, owner_id, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING`,
        )
        .run(
          seg.id, seg.workspace_id, seg.pipeline_slug, seg.slug, seg.name, seg.status, seg.ignored_reason,
          seg.verdict, seg.icp_json, seg.experiment_json, seg.repeat_queries_json, seg.demand_score,
          seg.aeo_score, seg.owner_id, seg.updated_at,
        );
      indexFtsGtm(dstDb, ws.id, "segment", seg.id, seg.name, `${seg.slug} ${seg.pipeline_slug} ${seg.status}`);
    }

    for (const claim of claims) {
      dstDb
        .prepare(
          `INSERT INTO claims (
            id, workspace_id, code, polarity, category, status, text, pattern_regex,
            source_url, evidence_grade, requires_review, expires_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING`,
        )
        .run(
          claim.id, claim.workspace_id, claim.code, claim.polarity, claim.category, claim.status, claim.text,
          claim.pattern_regex, claim.source_url, claim.evidence_grade, claim.requires_review, claim.expires_at, claim.updated_at,
        );
      indexFtsGtm(dstDb, ws.id, "claim", claim.id, claim.code, `${claim.polarity} ${claim.text}`);
    }

    for (const sig of signals) {
      dstDb
        .prepare(
          `INSERT INTO signals (
            id, workspace_id, pipeline_slug, homou_company_id, homou_contact_id, segment_id, kind, lane, tier,
            score, source_adapter, external_id, source_url, repeat_query, summary, evidence_json, status,
            observed_at, expires_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING`,
        )
        .run(
          sig.id, sig.workspace_id, sig.pipeline_slug,
          sig.org_id ? (orgUuidByOldId.get(sig.org_id) ?? null) : null,
          sig.contact_id ? (contactUuidByOldId.get(sig.contact_id) ?? null) : null,
          sig.segment_id, sig.kind, sig.lane, sig.tier, sig.score, sig.source_adapter, sig.external_id,
          sig.source_url, sig.repeat_query, sig.summary, sig.evidence_json, sig.status, sig.observed_at,
          sig.expires_at, sig.updated_at,
        );
      indexFtsGtm(dstDb, ws.id, "signal", sig.id, sig.summary, `${sig.kind} ${sig.source_adapter}`);
    }

    for (const draft of drafts) {
      const safeStatus = draft.lint_status === "blocked" ? "paused_gate" : draft.status;
      dstDb
        .prepare(
          `INSERT INTO outreach_drafts (
            id, workspace_id, pipeline_slug, segment_id, homou_company_id, homou_contact_id, homou_approval_id,
            signal_id, sequence_key, touch_number, cadence_mode, channel, copy_variant, subject, body,
            claim_citations_json, lint_status, lint_findings_json, copy_sha256, status, approval_token_sig,
            approved_by, approved_at, scheduled_for, expires_at, lease_fencing_token, created_by, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING`,
        )
        .run(
          draft.id, draft.workspace_id, draft.pipeline_slug, draft.segment_id,
          draft.org_id ? (orgUuidByOldId.get(draft.org_id) ?? null) : null,
          draft.contact_id ? (contactUuidByOldId.get(draft.contact_id) ?? null) : null,
          draft.signal_id, draft.sequence_key, draft.touch_number, draft.cadence_mode, draft.channel,
          draft.copy_variant, draft.subject, draft.body, draft.claim_citations_json, draft.lint_status,
          draft.lint_findings_json, draft.copy_sha256, safeStatus, draft.approval_token_sig, draft.approved_by,
          draft.approved_at, draft.scheduled_for, draft.expires_at, draft.lease_fencing_token, draft.created_by, draft.updated_at,
        );
    }

    for (const item of contentItems) {
      dstDb
        .prepare(
          `INSERT INTO content_items (
            id, workspace_id, pipeline_slug, segment_id, account_handle, platform, format, topic_pillar,
            title, body_md, first_reply_md, media_artifact_sha256, claim_citations_json, lint_status,
            lint_findings_json, status, approval_token_sig, approved_by, approved_at, scheduled_for,
            published_at, external_post_url, metrics_json, created_by, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING`,
        )
        .run(
          item.id, item.workspace_id, item.pipeline_slug, item.segment_id, item.account_handle, item.platform,
          item.format, item.topic_pillar, item.title, item.body_md, item.first_reply_md, item.media_artifact_sha256,
          item.claim_citations_json, item.lint_status, item.lint_findings_json, item.status, item.approval_token_sig,
          item.approved_by, item.approved_at, item.scheduled_for, item.published_at, item.external_post_url,
          item.metrics_json, item.created_by, item.updated_at,
        );
    }

    for (const org of orgs) {
      linksWritten += saveNewLink({
        workspaceId: ws.id,
        localKind: "org",
        localKey: org.id,
        homouTable: "companies",
        homouId: orgUuidByOldId.get(org.id) ?? placeholderId("org", ws.id, org.id),
        metadata: { name: org.name, canonical_domain: org.canonical_domain, website: org.website, location: org.location, kind: org.kind },
        nowMs: org.updated_at,
      });
    }

    for (const contact of contacts) {
      linksWritten += saveNewLink({
        workspaceId: ws.id,
        localKind: "contact",
        localKey: contact.id,
        homouTable: "contacts",
        homouId: contactUuidByOldId.get(contact.id) ?? placeholderId("contact", ws.id, contact.id),
        metadata: {
          name: contact.name,
          org_id: contact.org_id ? (orgUuidByOldId.get(contact.org_id) ?? null) : null,
          ...placeOldEmail(contact),
          title: contact.title,
          x_handle: contact.x_handle,
          linkedin_url: contact.linkedin_url,
          additionalPhones: readStringArray({ ...contact }, "phones_json"),
          holds: readStringArray({ ...contact }, "holds_json"),
          restriction: contact.restriction,
        },
        nowMs: contact.updated_at,
      });
      if (contact.restriction === "do_not_contact") markDoNotContact(dstDb, ws.id, findEntityLink(dstDb, ws.id, "contact", contact.id)?.homou_id ?? contact.id);
    }

    for (const entry of promotedEntries) {
      linksWritten += saveNewLink({
        workspaceId: ws.id,
        localKind: "entry",
        localKey: entry.id,
        homouTable: "opportunities",
        homouId: placeholderId("entry", ws.id, entry.id),
        metadata: {
          title: entry.title,
          pipeline_slug: entry.pipeline_slug,
          stage: entry.stage,
          org_id: entry.org_id ? (orgUuidByOldId.get(entry.org_id) ?? null) : null,
          deadline_at: entry.deadline_at,
        },
        nowMs: entry.updated_at,
      });
    }

    return linksWritten;
  });
}

async function pushOnce(
  dstDb: DatabaseSync,
  workspaceId: string,
  localKind: "org" | "contact" | "entry",
  localKey: string,
  get: (id: string) => Promise<HomouApiResponse>,
  create: () => Promise<HomouApiResponse>,
): Promise<{ homouId?: string; isNew: boolean }> {
  const link = findEntityLink(dstDb, workspaceId, localKind, localKey);
  if (!link) return { isNew: false };
  const isLinked = link.homou_id !== placeholderId(localKind, workspaceId, localKey);
  if (isLinked && (await get(link.homou_id)).status !== 404) return { homouId: link.homou_id, isNew: false };
  const created = await create();
  if (!created.ok) return { isNew: false };
  const homouId = (isJsonObject(created.data) ? readNonEmptyString(created.data, "id") : undefined) ?? link.homou_id;
  inTransaction(dstDb, () => {
    replaceHomouId(dstDb, workspaceId, link.homou_id, homouId);
    upsertEntityLink(dstDb, { workspaceId, localKind, localKey, homouTable: link.homou_table, homouId });
  });
  return { homouId, isNew: true };
}

async function pushWorkspaceToHomou(
  bundle: WorkspaceSourceBundle,
  bridge: HomouBridge,
  dstDb: DatabaseSync,
  pushCustomFields: boolean,
): Promise<{
  pushedToHomou: boolean;
  homouError?: string;
  homouProjectId: string | null;
  homouProjectsPushed: number;
  homouPipelinesPushed: number;
  homouSegmentsPushed: number;
  homouCompaniesPushed: number;
  homouContactsPushed: number;
  homouDealsPushed: number;
  homouNotesPushed: number;
  homouTasksPushed: number;
  homouSmartListsPushed: number;
  homouBlocklistPushed: number;
}> {
  const counts = {
    pushedToHomou: true,
    homouProjectId: null as string | null,
    homouProjectsPushed: 0,
    homouPipelinesPushed: 0,
    homouSegmentsPushed: 0,
    homouCompaniesPushed: 0,
    homouContactsPushed: 0,
    homouDealsPushed: 0,
    homouNotesPushed: 0,
    homouTasksPushed: 0,
    homouSmartListsPushed: 0,
    homouBlocklistPushed: 0,
  };

  if (pushCustomFields) {
    const customFields = [
      { object: "company", key: "gtm_entries", name: "GTM Track Entries", type: "text" },
      { object: "company", key: "gtm_canonical_domain", name: "Canonical Domain", type: "text" },
      { object: "contact", key: "gtm_email_status", name: "Email Status", type: "text" },
      { object: "contact", key: "gtm_inferred_email", name: "Inferred Email", type: "text" },
      { object: "contact", key: "gtm_readiness", name: "GTM Readiness", type: "text" },
      { object: "contact", key: "gtm_holds", name: "GTM Holds", type: "text" },
    ];
    for (const field of customFields) {
      await bridge.createField(field);
    }
  }

  const projectResult = await ensureHomouProject(bridge, bundle.ws);
  if ("error" in projectResult) return { ...counts, pushedToHomou: false, homouError: projectResult.error };
  const { projectId } = projectResult;
  counts.homouProjectId = projectId;
  counts.homouProjectsPushed = 1;
  dstDb.prepare("UPDATE workspaces SET homou_project_id = ?, updated_at = ? WHERE id = ?").run(projectId, Date.now(), bundle.ws.id);

  const pipelines = await mirrorPipelines(bridge, dstDb, bundle.ws.id, projectId, bundle.pipelines);
  const homouSegmentIdByOldId = await mirrorSegments(bridge, dstDb, bundle.ws.id, projectId, bundle.segments);
  counts.homouPipelinesPushed = pipelines.size;
  counts.homouSegmentsPushed = homouSegmentIdByOldId.size;

  const resolvedCompanyIdByOld = new Map<string, string>();
  const resolvedSegmentIdByOldOrg = new Map<string, string>();
  for (const org of bundle.orgs) {
    const orgEntries = bundle.entriesByOrg.get(org.id) ?? [];
    const primarySegId = bundle.primarySegmentIdByOrg.get(org.id);
    const segmentId = primarySegId ? homouSegmentIdByOldId.get(primarySegId) : undefined;
    if (segmentId) {
      resolvedSegmentIdByOldOrg.set(org.id, segmentId);
    }
    const { homouId, isNew } = await pushOnce(dstDb, bundle.ws.id, "org", org.id, bridge.getCompany, () => bridge.createCompany({
      name: org.name,
      ...(projectId ? { projectId } : {}),
      ...(segmentId ? { segmentId } : {}),
      ...(org.website ? { website: org.website } : org.canonical_domain ? { website: `https://${org.canonical_domain}` } : {}),
      ...(org.location ? { city: org.location } : {}),
      ...(org.dossier_md ? { description: org.dossier_md.slice(0, 240) } : {}),
      custom: {
        ...parseJsonObject(org.custom_json),
        gtm_kind: org.kind,
        gtm_size_band: org.size_band,
        gtm_canonical_domain: org.canonical_domain,
        gtm_entries: orgEntries.map((e) => ({
          id: e.id,
          pipeline: e.pipeline_slug,
          stage: e.stage,
          stageType: e.stage_type,
          priority: e.priority,
          score: e.score ?? 0,
          deadlineAt: e.deadline_at,
        })),
      },
    }));
    if (homouId) resolvedCompanyIdByOld.set(org.id, homouId);
    if (isNew) {
      counts.homouCompaniesPushed += 1;
      if (org.dossier_md && org.dossier_md.trim().length > 0) {
        if ((await bridge.createNote({ companyId: homouId, body: org.dossier_md, pinned: true })).ok) {
          counts.homouNotesPushed += 1;
        }
      }
    }
  }

  const resolvedContactIdByOld = new Map<string, string>();
  for (const contact of bundle.contacts) {
    const { firstName, lastName } = splitName(contact.name);
    const { email, inferred_email, email_status, readiness } = placeOldEmail(contact);
    const companyId = contact.org_id ? resolvedCompanyIdByOld.get(contact.org_id) : undefined;
    const segmentId = contact.org_id ? resolvedSegmentIdByOldOrg.get(contact.org_id) : undefined;
    const { homouId, isNew } = await pushOnce(dstDb, bundle.ws.id, "contact", contact.id, bridge.getContact, () => bridge.createContact({
      firstName,
      lastName,
      ...(projectId ? { projectId } : {}),
      ...(segmentId ? { segmentId } : {}),
      ...(email ? { email } : {}),
      ...(companyId ? { companyId } : {}),
      ...(contact.restriction === "do_not_contact" ? { dnd: { all: true, email: true } } : {}),
      custom: {
        ...(email_status ? { gtm_email_status: email_status } : {}),
        ...(inferred_email ? { gtm_inferred_email: inferred_email } : {}),
        ...(contact.linkedin_url ? { gtm_linkedin_url: contact.linkedin_url } : {}),
        ...(contact.x_handle ? { gtm_x_handle: contact.x_handle } : {}),
        ...(contact.line_level ? { gtm_line_level: contact.line_level } : {}),
        gtm_readiness: readiness,
        gtm_holds: readStringArray({ ...contact }, "holds_json"),
        gtm_restriction: contact.restriction,
      },
    }));
    if (homouId) resolvedContactIdByOld.set(contact.id, homouId);
    if (isNew) counts.homouContactsPushed += 1;
  }

  for (const entry of bundle.promotedEntries) {
    const companyId = entry.org_id ? resolvedCompanyIdByOld.get(entry.org_id) : undefined;
    const contactId = entry.contact_id ? resolvedContactIdByOld.get(entry.contact_id) : undefined;
    const pipeline = pipelines.get(entry.pipeline_slug);
    const pipelineId = pipeline ? readNonEmptyString(pipeline, "id") : undefined;
    const stageId = homouStageId(pipeline, entry.stage);
    const segmentId = entry.segment_id
      ? homouSegmentIdByOldId.get(entry.segment_id)
      : entry.org_id
        ? resolvedSegmentIdByOldOrg.get(entry.org_id)
        : undefined;
    const { isNew } = await pushOnce(dstDb, bundle.ws.id, "entry", entry.id, bridge.getOpportunity, () => bridge.createOpportunity({
      name: entry.title,
      ...(projectId ? { projectId } : {}),
      ...(pipelineId ? { pipelineId } : {}),
      ...(stageId ? { stageId } : {}),
      ...(segmentId ? { segmentId } : {}),
      ...(companyId ? { companyId } : {}),
      ...(contactId ? { contactId } : {}),
      status: entry.stage_type === "won" ? "won" : entry.stage_type === "lost" ? "lost" : "open",
      valueCents: Math.max(0, Math.trunc(entry.value_cents)),
    }));
    if (isNew) counts.homouDealsPushed += 1;
    if (entry.deadline_at !== null && isNew) {
      if ((await bridge.createTask({ title: `[${entry.pipeline_slug}] ${entry.title}`, dueAt: entry.deadline_at, ...(companyId ? { companyId } : {}) })).ok) {
        counts.homouTasksPushed += 1;
      }
    }
  }

  for (const trackSlug of bundle.tracks) {
    const slRes = await bridge.saveSmartList({
      name: `${bundle.ws.slug} · Track: ${trackSlug}`,
      object: "company",
      filters: { match: "all", conditions: [{ field: "tag", op: "is", value: `track:${trackSlug}` }] },
    });
    if (slRes.ok) counts.homouSmartListsPushed += 1;
  }

  for (const answer of bundle.standingAnswers) {
    await bridge.createKnowledge({ title: `[${bundle.ws.slug}] ${answer.code}: Standing Answer`, body: answer.text });
  }

  return counts;
}

export async function migrateToHomou(options: MigrateToHomouOptions): Promise<MigrateToHomouReport> {
  if (!existsSync(options.sourceDbPath)) {
    throw new Error(`There is no old database at ${options.sourceDbPath}, so there is nothing to move`);
  }
  const targetDbPath = options.targetDbPath ?? defaultDbPath();
  const dryRun = options.dryRun === true;

  const srcDb = new DatabaseSync(options.sourceDbPath, { readOnly: true });
  const dstDb = dryRun ? null : openDatabase(targetDbPath);

  try {
    const workspaces = options.workspaceSlug
      ? queryAll<SourceWorkspaceRow>(
          srcDb,
          "SELECT * FROM workspaces WHERE slug = ? AND deleted_at IS NULL ORDER BY slug ASC",
          options.workspaceSlug,
        )
      : queryAll<SourceWorkspaceRow>(srcDb, "SELECT * FROM workspaces WHERE deleted_at IS NULL ORDER BY slug ASC");

    const suppressions = queryAll<SuppressionRow>(srcDb, "SELECT * FROM suppressions ORDER BY created_at ASC");

    if (dstDb) {
      inTransaction(dstDb, () => {
        for (const sup of suppressions) insertSuppression(dstDb, { ...sup, old_code: 1 });
      });
    }

    const workspaceReports: WorkspaceMigrationCounts[] = [];
    let totalEntityLinks = 0;
    const homouUrl = options.homouUrl ?? null;
    const sharedBridge =
      !dryRun && homouUrl
        ? createHomouBridge({
            baseUrl: homouUrl,
            ...(options.homouToken ? { token: options.homouToken } : {}),
            ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}),
          })
        : null;
    const homouReachable = sharedBridge ? (await sharedBridge.ping()).ok : false;

    for (const ws of workspaces) {
      const bundle = loadWorkspaceBundle(srcDb, dstDb, ws);

      if (dstDb) {
        totalEntityLinks += writeWorkspaceToSidecar(dstDb, bundle, homouUrl);
      }
      const connectedTo = dstDb ? requireWorkspace(dstDb, ws.id).homou_url : homouUrl;

      const homouPush =
        sharedBridge && homouReachable && dstDb && normalizeHomouBaseUrl(connectedTo ?? "") === sharedBridge.baseUrl
          ? await pushWorkspaceToHomou(bundle, sharedBridge, dstDb, !workspaceReports.some((report) => report.pushedToHomou))
          : {
              pushedToHomou: false,
              homouProjectId: null,
              homouProjectsPushed: 0,
              homouPipelinesPushed: 0,
              homouSegmentsPushed: 0,
              homouCompaniesPushed: 0,
              homouContactsPushed: 0,
              homouDealsPushed: 0,
              homouNotesPushed: 0,
              homouTasksPushed: 0,
              homouSmartListsPushed: 0,
              homouBlocklistPushed: 0,
            };

      workspaceReports.push({
        slug: ws.slug,
        workspaceId: ws.id,
        homouUrl: connectedTo,
        segments: bundle.segments.length,
        claims: bundle.claims.length,
        standingAnswers: bundle.standingAnswers.length,
        signals: bundle.signals.length,
        deadlineSignals: bundle.signals.filter((s) => s.kind === "event_deadline" || s.kind === "regulatory_deadline").length,
        draftsTotal: bundle.drafts.length,
        draftsBlockedKeptInSidecar: bundle.drafts.filter((d) => d.status === "paused_gate" || d.lint_status === "blocked").length,
        draftsPendingKeptInSidecar: bundle.drafts.filter((d) => d.status === "pending_approval").length,
        contentItems: bundle.contentItems.length,
        orgsSource: bundle.orgs.length,
        dossierNotes: bundle.orgs.filter((o) => Boolean(o.dossier_md && o.dossier_md.trim().length > 0)).length,
        contactsSource: bundle.contacts.length,
        inferredEmailsKeptCustomOnly: bundle.contacts.map(placeOldEmail).filter((c) => !c.email && c.inferred_email).length,
        entriesSource: bundle.entries.length,
        activeOpenDeals: bundle.activeOpenDeals,
        deadlineEntries: bundle.deadlineEntries,
        promotedDealsDeduplicated: bundle.promotedEntries.length,
        ...homouPush,
      });
    }

    const pushed = workspaceReports.find((report) => report.pushedToHomou);
    if (dstDb) applyStops(dstDb);
    if (dstDb && sharedBridge && pushed) {
      pushed.homouBlocklistPushed = (await exchangeStops(dstDb, [{ workspaceId: pushed.workspaceId, bridge: sharedBridge }])).delivered;
    }

    return {
      sourceDbPath: options.sourceDbPath,
      targetDbPath,
      dryRun,
      workspaces: workspaceReports,
      totals: {
        workspaces: workspaceReports.length,
        segments: workspaceReports.reduce((a, w) => a + w.segments, 0),
        claims: workspaceReports.reduce((a, w) => a + w.claims, 0),
        signals: workspaceReports.reduce((a, w) => a + w.signals, 0),
        drafts: workspaceReports.reduce((a, w) => a + w.draftsTotal, 0),
        draftsBlockedKeptInSidecar: workspaceReports.reduce((a, w) => a + w.draftsBlockedKeptInSidecar, 0),
        contentItems: workspaceReports.reduce((a, w) => a + w.contentItems, 0),
        suppressions: suppressions.length,
        orgs: workspaceReports.reduce((a, w) => a + w.orgsSource, 0),
        contacts: workspaceReports.reduce((a, w) => a + w.contactsSource, 0),
        inferredEmailsKeptCustomOnly: workspaceReports.reduce((a, w) => a + w.inferredEmailsKeptCustomOnly, 0),
        entriesTotal: workspaceReports.reduce((a, w) => a + w.entriesSource, 0),
        promotedDealsDeduplicated: workspaceReports.reduce((a, w) => a + w.promotedDealsDeduplicated, 0),
        entityLinks: totalEntityLinks,
        homouProjectsPushed: workspaceReports.reduce((a, w) => a + w.homouProjectsPushed, 0),
        homouPipelinesPushed: workspaceReports.reduce((a, w) => a + w.homouPipelinesPushed, 0),
        homouSegmentsPushed: workspaceReports.reduce((a, w) => a + w.homouSegmentsPushed, 0),
      },
    };
  } finally {
    srcDb.close();
    dstDb?.close();
  }
}
