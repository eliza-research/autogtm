// spec/engine/index.md, "Story: Enforce outreach safety"
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { isJsonObject, parseJsonObject, parseStringArray, readNonEmptyString } from "../core/json.ts";
import type { MigrateToHomouOptions, MigrateToHomouReport, PipelineDefinition, WorkspaceMigrationCounts } from "../core/types.ts";
import { createHomouBridge } from "../homou/bridge.ts";
import type { HomouBridge } from "../homou/bridge.ts";
import { ensureHomouProject, extractDisqualifiersText, extractHomouList } from "../homou/launcher.ts";
import { defaultDbPath, indexFtsGtm, openDatabase, parseWorkspaceModules, queryAll, upsertEntityLink } from "./database.ts";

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
  sync_mode: string;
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
  status: string;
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

interface SourceSuppressionRow {
  digest: string;
  scope: string;
  kind: string;
  reason: string;
  value_hint: string | null;
  source_workspace_id: string | null;
  created_by: string;
  created_at: number;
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

function splitName(fullName: string): { firstName: string; lastName: string } {
  const parts = fullName.trim().split(/\s+/);
  return {
    firstName: parts[0] ?? fullName.trim(),
    lastName: parts.slice(1).join(" "),
  };
}

function mapHomouBlocklistReason(reason: string): "unsubscribed" | "bounced" | "manual" | "competitor_conflict" {
  if (reason === "competitor_conflict") return "competitor_conflict";
  if (reason === "unsubscribe" || reason === "stop") return "unsubscribed";
  if (reason === "bounce_hard") return "bounced";
  return "manual";
}

function isSha256Hex(value: string): boolean {
  return /^[a-f0-9]{64}$/i.test(value);
}

function loadWorkspaceBundle(srcDb: DatabaseSync, ws: SourceWorkspaceRow): WorkspaceSourceBundle {
  const segments = queryAll<SourceSegmentRow>(srcDb, "SELECT * FROM segments WHERE workspace_id = ? AND deleted_at IS NULL", ws.id);
  const claims = queryAll<SourceClaimRow>(srcDb, "SELECT * FROM claims WHERE workspace_id = ? AND deleted_at IS NULL", ws.id);
  const orgs = queryAll<SourceOrgRow>(srcDb, "SELECT * FROM orgs WHERE workspace_id = ? AND deleted_at IS NULL", ws.id);
  const contacts = queryAll<SourceContactRow>(srcDb, "SELECT * FROM contacts WHERE workspace_id = ? AND deleted_at IS NULL", ws.id);
  const entries = queryAll<SourceEntryRow>(srcDb, "SELECT * FROM pipeline_entries WHERE workspace_id = ? AND deleted_at IS NULL", ws.id);
  const signals = queryAll<SourceSignalRow>(srcDb, "SELECT * FROM signals WHERE workspace_id = ? AND deleted_at IS NULL", ws.id);
  const drafts = queryAll<SourceDraftRow>(srcDb, "SELECT * FROM outreach_drafts WHERE workspace_id = ? AND deleted_at IS NULL", ws.id);
  const contentItems = queryAll<SourceContentRow>(srcDb, "SELECT * FROM content_items WHERE workspace_id = ? AND deleted_at IS NULL", ws.id);

  const orgUuidByOldId = new Map<string, string>();
  for (const org of orgs) {
    orgUuidByOldId.set(org.id, deterministicUuidV5(`company:${ws.id}:${org.id}`));
  }
  const contactUuidByOldId = new Map<string, string>();
  for (const contact of contacts) {
    contactUuidByOldId.set(contact.id, deterministicUuidV5(`contact:${ws.id}:${contact.id}`));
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

function writeWorkspaceToSidecar(
  dstDb: DatabaseSync,
  bundle: WorkspaceSourceBundle,
  homouUrl: string | null,
  homouProfileDir: string,
): number {
  const { ws, segments, claims, signals, drafts, contentItems, orgs, contacts, promotedEntries, orgUuidByOldId, contactUuidByOldId } = bundle;
  let linksWritten = 0;
  dstDb.exec("BEGIN IMMEDIATE");
  try {
    dstDb
      .prepare(
        `INSERT INTO workspaces (
          id, slug, name, domain, homou_url, homou_profile_dir, brief_json, modules_json,
          safety_json, sync_mode, sync_url, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          name = excluded.name, domain = excluded.domain, homou_url = COALESCE(excluded.homou_url, workspaces.homou_url),
          homou_profile_dir = excluded.homou_profile_dir, brief_json = excluded.brief_json,
          modules_json = excluded.modules_json, safety_json = excluded.safety_json, updated_at = excluded.updated_at`,
      )
      .run(
        ws.id, ws.slug, ws.name, ws.domain, homouUrl, homouProfileDir, ws.brief_json,
        ws.modules_json, ws.safety_json, ws.sync_mode, ws.sync_url, ws.created_at, ws.updated_at,
      );

    for (const seg of segments) {
      dstDb
        .prepare(
          `INSERT OR REPLACE INTO segments (
            id, workspace_id, pipeline_slug, slug, name, status, ignored_reason, verdict,
            icp_json, experiment_json, repeat_queries_json, demand_score, aeo_score, owner_id, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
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
          `INSERT OR REPLACE INTO claims (
            id, workspace_id, code, polarity, category, status, text, pattern_regex,
            source_url, evidence_grade, requires_review, expires_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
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
          `INSERT OR REPLACE INTO signals (
            id, workspace_id, pipeline_slug, homou_company_id, homou_contact_id, segment_id, kind, lane, tier,
            score, source_adapter, external_id, source_url, repeat_query, summary, evidence_json, status,
            observed_at, expires_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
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
          `INSERT OR REPLACE INTO outreach_drafts (
            id, workspace_id, pipeline_slug, segment_id, homou_company_id, homou_contact_id, homou_approval_id,
            signal_id, sequence_key, touch_number, cadence_mode, channel, copy_variant, subject, body,
            claim_citations_json, lint_status, lint_findings_json, copy_sha256, status, approval_token_sig,
            approved_by, approved_at, scheduled_for, expires_at, lease_fencing_token, created_by, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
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
          `INSERT OR REPLACE INTO content_items (
            id, workspace_id, pipeline_slug, segment_id, account_handle, platform, format, topic_pillar,
            title, body_md, first_reply_md, media_artifact_sha256, claim_citations_json, lint_status,
            lint_findings_json, status, approval_token_sig, approved_by, approved_at, scheduled_for,
            published_at, external_post_url, metrics_json, created_by, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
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
      upsertEntityLink(dstDb, {
        workspaceId: ws.id,
        localKind: "org",
        localKey: org.id,
        homouTable: "companies",
        homouId: orgUuidByOldId.get(org.id) ?? deterministicUuidV5(`company:${ws.id}:${org.id}`),
        metadata: { name: org.name, canonical_domain: org.canonical_domain, website: org.website, location: org.location, kind: org.kind },
        nowMs: org.updated_at,
      });
      linksWritten += 1;
    }

    for (const contact of contacts) {
      const safeEmail = contact.email_status === "inferred_only" ? null : contact.email;
      const inferredEmail = contact.email_status === "inferred_only" ? (contact.email ?? contact.inferred_email) : contact.inferred_email;
      upsertEntityLink(dstDb, {
        workspaceId: ws.id,
        localKind: "contact",
        localKey: contact.id,
        homouTable: "contacts",
        homouId: contactUuidByOldId.get(contact.id) ?? deterministicUuidV5(`contact:${ws.id}:${contact.id}`),
        metadata: {
          name: contact.name,
          org_id: contact.org_id ? (orgUuidByOldId.get(contact.org_id) ?? null) : null,
          email: safeEmail,
          inferred_email: inferredEmail,
          email_status: contact.email_status,
          readiness: contact.readiness,
          restriction: contact.restriction,
        },
        nowMs: contact.updated_at,
      });
      linksWritten += 1;
    }

    for (const entry of promotedEntries) {
      upsertEntityLink(dstDb, {
        workspaceId: ws.id,
        localKind: "entry",
        localKey: entry.id,
        homouTable: "opportunities",
        homouId: deterministicUuidV5(`opportunity:${ws.id}:${entry.id}`),
        metadata: {
          title: entry.title,
          pipeline_slug: entry.pipeline_slug,
          stage: entry.stage,
          org_id: entry.org_id ? (orgUuidByOldId.get(entry.org_id) ?? null) : null,
          deadline_at: entry.deadline_at,
        },
        nowMs: entry.updated_at,
      });
      linksWritten += 1;
    }

    dstDb.exec("COMMIT");
    return linksWritten;
  } catch (err) {
    dstDb.exec("ROLLBACK");
    throw err;
  }
}

async function pushSuppressionsToHomou(
  bridge: HomouBridge,
  suppressions: readonly SourceSuppressionRow[],
): Promise<number> {
  let pushed = 0;
  const byReason = new Map<"unsubscribed" | "bounced" | "manual" | "competitor_conflict", { digests: string[]; values: string[] }>();
  for (const sup of suppressions) {
    const mapped = mapHomouBlocklistReason(sup.reason);
    const bucket = byReason.get(mapped) ?? { digests: [], values: [] };
    if (isSha256Hex(sup.digest)) {
      bucket.digests.push(sup.digest.toLowerCase());
    }
    if ((sup.kind === "domain" || sup.kind === "email") && sup.value_hint && !sup.value_hint.includes("***")) {
      bucket.values.push(sup.value_hint.trim().toLowerCase());
    }
    byReason.set(mapped, bucket);
  }
  for (const [reason, bucket] of byReason.entries()) {
    if (bucket.digests.length === 0 && bucket.values.length === 0) continue;
    const blRes = await bridge.addBlocklist(bucket.values, {
      ...(bucket.digests.length > 0 ? { digests: bucket.digests } : {}),
      reason,
      sticky: true,
    });
    if (blRes.ok) {
      pushed += Math.max(bucket.digests.length, bucket.values.length);
    }
  }
  return pushed;
}

function extractPipelineStages(raw: unknown): Map<string, string> {
  const stageMap = new Map<string, string>();
  if (!isJsonObject(raw) || !Array.isArray(raw["stages"])) {
    return stageMap;
  }
  for (const st of raw["stages"]) {
    if (!isJsonObject(st)) continue;
    const id = readNonEmptyString(st, "id");
    const name = readNonEmptyString(st, "name");
    if (id && name) {
      stageMap.set(name.toLowerCase(), id);
    }
  }
  return stageMap;
}

async function syncHomouPipelinesAndSegments(
  bundle: WorkspaceSourceBundle,
  bridge: HomouBridge,
  dstDb: DatabaseSync | null,
  projectId: string | undefined,
  nowMs: number,
): Promise<{
  pipelineIdBySlug: Map<string, string>;
  stagesByPipelineSlug: Map<string, Map<string, string>>;
  homouSegmentIdByOldId: Map<string, string>;
  pipelinesPushed: number;
  segmentsPushed: number;
}> {
  const existingPipesRes = await bridge.listPipelines(projectId ? { projectId } : undefined);
  const existingPipes = existingPipesRes.ok ? extractHomouList(existingPipesRes.data, ["pipelines", "items"]) : [];
  const pipelineIdBySlug = new Map<string, string>();
  const stagesByPipelineSlug = new Map<string, Map<string, string>>();
  let pipelinesPushed = 0;

  for (const pipe of bundle.pipelines) {
    const matched = existingPipes.find(
      (p) =>
        (readNonEmptyString(p, "name")?.toLowerCase() === pipe.name.toLowerCase() ||
          readNonEmptyString(p, "name")?.toLowerCase() === pipe.slug.toLowerCase()) &&
        (!projectId || !readNonEmptyString(p, "projectId") || readNonEmptyString(p, "projectId") === projectId),
    );
    let homouPipeId = matched ? readNonEmptyString(matched, "id") : undefined;
    let stageMap = matched ? extractPipelineStages(matched) : new Map<string, string>();
    if (!homouPipeId) {
      const created = await bridge.createPipeline({
        name: pipe.name,
        ...(projectId ? { projectId } : {}),
        stages: pipe.stages.map((stageName) => ({ name: stageName })),
      });
      if (created.ok && isJsonObject(created.data)) {
        homouPipeId = readNonEmptyString(created.data, "id");
        stageMap = extractPipelineStages(created.data);
      }
    }
    if (homouPipeId) {
      pipelineIdBySlug.set(pipe.slug, homouPipeId);
      stagesByPipelineSlug.set(pipe.slug, stageMap);
      pipelinesPushed += 1;
      if (dstDb) {
        upsertEntityLink(dstDb, {
          workspaceId: bundle.ws.id,
          localKind: "pipeline",
          localKey: pipe.slug,
          homouTable: "pipelines",
          homouId: homouPipeId,
          metadata: { slug: pipe.slug, name: pipe.name, ...(projectId ? { projectId } : {}) },
          nowMs,
        });
      }
    }
  }

  const existingSegmentsRes = await bridge.listSegments({
    ...(projectId ? { projectId } : {}),
    includeIgnored: true,
  });
  const existingSegments = existingSegmentsRes.ok ? extractHomouList(existingSegmentsRes.data, ["segments", "items"]) : [];
  const homouSegmentIdByOldId = new Map<string, string>();
  let segmentsPushed = 0;

  for (const seg of bundle.segments) {
    const icp = parseJsonObject(seg.icp_json);
    const icpSummary = readNonEmptyString(icp, "summary") ?? null;
    const disqualifiers = extractDisqualifiersText(icp);
    const notes = readNonEmptyString(icp, "notes") ?? null;
    const pipelineId = pipelineIdBySlug.get(seg.pipeline_slug) ?? null;
    const status =
      seg.status === "testing" || seg.status === "paused" || seg.status === "ignored" ? seg.status : "active";
    const matched = existingSegments.find((s) => readNonEmptyString(s, "slug") === seg.slug);
    let homouSegmentId = matched ? readNonEmptyString(matched, "id") : undefined;

    if (homouSegmentId) {
      const patched = await bridge.updateSegment(homouSegmentId, {
        ...(projectId ? { projectId } : {}),
        pipelineId,
        name: seg.name,
        status,
        ignoredReason: seg.ignored_reason,
        icpSummary,
        disqualifiers,
        demandScore: seg.demand_score,
        aeoScore: seg.aeo_score,
        notes,
      });
      if (patched.ok) {
        segmentsPushed += 1;
      }
    } else {
      const created = await bridge.createSegment({
        ...(projectId ? { projectId } : {}),
        pipelineId,
        slug: seg.slug,
        name: seg.name,
        status,
        ignoredReason: seg.ignored_reason,
        icpSummary,
        disqualifiers,
        demandScore: seg.demand_score,
        aeoScore: seg.aeo_score,
        notes,
      });
      if (created.ok && isJsonObject(created.data)) {
        homouSegmentId = readNonEmptyString(created.data, "id");
        if (homouSegmentId) {
          segmentsPushed += 1;
        }
      }
    }

    if (homouSegmentId) {
      homouSegmentIdByOldId.set(seg.id, homouSegmentId);
      if (dstDb) {
        upsertEntityLink(dstDb, {
          workspaceId: bundle.ws.id,
          localKind: "segment",
          localKey: seg.slug,
          homouTable: "segments",
          homouId: homouSegmentId,
          metadata: { slug: seg.slug, segment_id: seg.id, ...(projectId ? { projectId } : {}), pipelineId, status },
          nowMs,
        });
      }
    }
  }

  return { pipelineIdBySlug, stagesByPipelineSlug, homouSegmentIdByOldId, pipelinesPushed, segmentsPushed };
}

async function pushWorkspaceToHomou(
  bundle: WorkspaceSourceBundle,
  bridge: HomouBridge,
  dstDb: DatabaseSync | null,
  pushCustomFields: boolean,
): Promise<{
  pushedToHomou: boolean;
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
  const nowMs = Date.now();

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
  const projectId = projectResult?.projectId ?? undefined;
  if (projectId) {
    counts.homouProjectId = projectId;
    counts.homouProjectsPushed = 1;
    if (dstDb) {
      dstDb.prepare("UPDATE workspaces SET homou_project_id = ?, updated_at = ? WHERE id = ?").run(projectId, nowMs, bundle.ws.id);
    }
  }

  const { pipelineIdBySlug, stagesByPipelineSlug, homouSegmentIdByOldId, pipelinesPushed, segmentsPushed } =
    await syncHomouPipelinesAndSegments(bundle, bridge, dstDb, projectId, nowMs);
  counts.homouPipelinesPushed = pipelinesPushed;
  counts.homouSegmentsPushed = segmentsPushed;

  const resolvedCompanyIdByOld = new Map<string, string>();
  const resolvedSegmentIdByOldOrg = new Map<string, string>();
  for (const org of bundle.orgs) {
    const orgEntries = bundle.entriesByOrg.get(org.id) ?? [];
    const primarySegId = bundle.primarySegmentIdByOrg.get(org.id);
    const segmentId = primarySegId ? homouSegmentIdByOldId.get(primarySegId) : undefined;
    if (segmentId) {
      resolvedSegmentIdByOldOrg.set(org.id, segmentId);
    }
    const created = await bridge.createCompany({
      id: bundle.orgUuidByOldId.get(org.id),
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
    });
    if (created.ok) {
      counts.homouCompaniesPushed += 1;
      const remoteId = isJsonObject(created.data)
        ? (readNonEmptyString(created.data, "id") ?? bundle.orgUuidByOldId.get(org.id) ?? org.id)
        : (bundle.orgUuidByOldId.get(org.id) ?? org.id);
      resolvedCompanyIdByOld.set(org.id, remoteId);
      if (org.dossier_md && org.dossier_md.trim().length > 0) {
        if ((await bridge.createNote({ companyId: remoteId, body: org.dossier_md, pinned: true })).ok) {
          counts.homouNotesPushed += 1;
        }
      }
    }
  }

  const resolvedContactIdByOld = new Map<string, string>();
  for (const contact of bundle.contacts) {
    const { firstName, lastName } = splitName(contact.name);
    const isInferred = contact.email_status === "inferred_only";
    const safeEmail = isInferred ? undefined : (contact.email ?? undefined);
    const inferredEmail = isInferred ? (contact.email ?? contact.inferred_email ?? undefined) : (contact.inferred_email ?? undefined);
    const companyId = contact.org_id ? resolvedCompanyIdByOld.get(contact.org_id) : undefined;
    const segmentId = contact.org_id ? resolvedSegmentIdByOldOrg.get(contact.org_id) : undefined;
    const created = await bridge.createContact({
      id: bundle.contactUuidByOldId.get(contact.id),
      firstName,
      lastName,
      ...(projectId ? { projectId } : {}),
      ...(segmentId ? { segmentId } : {}),
      ...(safeEmail ? { email: safeEmail } : {}),
      ...(companyId ? { companyId } : {}),
      ...(contact.restriction === "do_not_contact" ? { dnd: { all: true, email: true } } : {}),
      custom: {
        gtm_email_status: contact.email_status,
        ...(inferredEmail ? { gtm_inferred_email: inferredEmail } : {}),
        ...(contact.linkedin_url ? { gtm_linkedin_url: contact.linkedin_url } : {}),
        ...(contact.x_handle ? { gtm_x_handle: contact.x_handle } : {}),
        ...(contact.line_level ? { gtm_line_level: contact.line_level } : {}),
        gtm_readiness: contact.readiness,
        gtm_holds: parseStringArray(contact.holds_json),
        gtm_restriction: contact.restriction,
      },
    });
    if (created.ok) {
      counts.homouContactsPushed += 1;
      const remoteId = isJsonObject(created.data)
        ? (readNonEmptyString(created.data, "id") ?? bundle.contactUuidByOldId.get(contact.id) ?? contact.id)
        : (bundle.contactUuidByOldId.get(contact.id) ?? contact.id);
      resolvedContactIdByOld.set(contact.id, remoteId);
    }
  }

  for (const entry of bundle.promotedEntries) {
    const companyId = entry.org_id ? resolvedCompanyIdByOld.get(entry.org_id) : undefined;
    const contactId = entry.contact_id ? resolvedContactIdByOld.get(entry.contact_id) : undefined;
    const pipelineId = pipelineIdBySlug.get(entry.pipeline_slug);
    const stageMap = stagesByPipelineSlug.get(entry.pipeline_slug);
    const stageId = stageMap?.get(entry.stage.toLowerCase());
    const segmentId = entry.segment_id
      ? homouSegmentIdByOldId.get(entry.segment_id)
      : entry.org_id
        ? resolvedSegmentIdByOldOrg.get(entry.org_id)
        : undefined;
    const oppRes = await bridge.createOpportunity({
      id: deterministicUuidV5(`opportunity:${bundle.ws.id}:${entry.id}`),
      name: entry.title,
      ...(projectId ? { projectId } : {}),
      ...(pipelineId ? { pipelineId } : {}),
      ...(stageId ? { stageId } : {}),
      ...(segmentId ? { segmentId } : {}),
      ...(companyId ? { companyId } : {}),
      ...(contactId ? { contactId } : {}),
      status: entry.stage_type === "won" ? "won" : entry.stage_type === "lost" ? "lost" : "open",
      valueCents: Math.max(0, Math.trunc(entry.value_cents)),
    });
    if (oppRes.ok) counts.homouDealsPushed += 1;
    if (entry.deadline_at !== null) {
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
    throw new Error(`Source database not found: ${options.sourceDbPath}`);
  }
  const targetDbPath = options.targetDbPath ?? defaultDbPath();
  const dryRun = options.dryRun === true;
  const profilesRoot = options.homouProfilesRoot ?? join(homedir(), ".homou", "profiles");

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

    const suppressions = queryAll<SourceSuppressionRow>(srcDb, "SELECT * FROM suppressions ORDER BY created_at ASC");

    if (dstDb) {
      dstDb.exec("BEGIN IMMEDIATE");
      try {
        for (const sup of suppressions) {
          dstDb
            .prepare(
              `INSERT OR IGNORE INTO suppressions (
                digest, scope, kind, reason, value_hint, source_workspace_id, created_by, created_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
            )
            .run(sup.digest, sup.scope, sup.kind, sup.reason, sup.value_hint, sup.source_workspace_id, sup.created_by, sup.created_at);
        }
        dstDb.exec("COMMIT");
      } catch (err) {
        dstDb.exec("ROLLBACK");
        throw err;
      }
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
    let blocklistPushedOnce = false;

    for (let idx = 0; idx < workspaces.length; idx += 1) {
      const ws = workspaces[idx];
      if (!ws) continue;
      const homouProfileDir = join(profilesRoot, ws.slug);
      const bundle = loadWorkspaceBundle(srcDb, ws);

      if (dstDb) {
        totalEntityLinks += writeWorkspaceToSidecar(dstDb, bundle, homouUrl, homouProfileDir);
      }

      const homouPush =
        sharedBridge && homouReachable
          ? await pushWorkspaceToHomou(bundle, sharedBridge, dstDb, idx === 0)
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

      if (sharedBridge && homouReachable && !blocklistPushedOnce) {
        homouPush.homouBlocklistPushed = await pushSuppressionsToHomou(sharedBridge, suppressions);
        blocklistPushedOnce = true;
      }

      workspaceReports.push({
        slug: ws.slug,
        workspaceId: ws.id,
        homouProfileDir,
        homouUrl,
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
        inferredEmailsKeptCustomOnly: bundle.contacts.filter((c) => c.email_status === "inferred_only").length,
        entriesSource: bundle.entries.length,
        activeOpenDeals: bundle.activeOpenDeals,
        deadlineEntries: bundle.deadlineEntries,
        promotedDealsDeduplicated: bundle.promotedEntries.length,
        ...homouPush,
      });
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
