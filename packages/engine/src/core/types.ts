// spec/engine/index.md, "Story: Configure composable project modules"
import { defaultSyncUrl } from "../../gen/engine.ts";
import type { EnrichTier, ReplyKind, WaveOutcome } from "../../gen/engine.ts";

export type { EnrichTier, ReplyKind, WaveOutcome };

export const CORE_MODULES = ["markets", "crm", "outreach_inbox"] as const;
export type CoreModule = (typeof CORE_MODULES)[number];

export const OPTIONAL_MODULES = [
  "signals",
  "content",
  "claims",
  "events",
  "scoreboard",
  "multi_pipeline",
  "sync",
] as const;
export type OptionalModule = (typeof OPTIONAL_MODULES)[number];
export type ModuleName = CoreModule | OptionalModule;

export const DEFAULT_SYNC_URL: string = defaultSyncUrl;

export interface WorkspaceLabels {
  org: string;
  contact: string;
  entry: string;
}

export type PipelineStatus = "active" | "paused";
export type MarketStatus = "active" | "testing" | "paused" | "ignored";

export interface PipelineDefinition {
  slug: string;
  name: string;
  status: PipelineStatus;
  goal?: string;
  stages: string[];
}

export type PipelineDef = PipelineDefinition;

export interface WorkspaceModulesConfig {
  enabled: Record<OptionalModule, boolean>;
  labels: WorkspaceLabels;
  pipelines: PipelineDefinition[];
}

export interface ModulePresetDefinition {
  key: string;
  name: string;
  enabled: OptionalModule[];
  labels: WorkspaceLabels;
  pipelines: PipelineDefinition[];
}

export const MODULE_PRESETS: Readonly<Record<string, ModulePresetDefinition>> = {
  product: {
    key: "product",
    name: "Product Launch",
    enabled: ["signals", "claims", "scoreboard", "multi_pipeline", "sync"],
    labels: { org: "Account", contact: "Contact", entry: "Opportunity" },
    pipelines: [
      { slug: "sales", name: "Sales", status: "active", goal: "Convert qualified prospects into design partners and paid customers", stages: ["research", "qualified", "outreach", "replied", "meeting", "won", "lost"] },
      { slug: "capital", name: "Capital", status: "active", goal: "Build investor and strategic partner relationships", stages: ["target", "intro", "pitched", "diligence", "committed", "passed"] },
    ],
  },
  agency: {
    key: "agency",
    name: "Service / Agency",
    enabled: ["signals", "content", "scoreboard"],
    labels: { org: "Prospect", contact: "Buyer", entry: "Proposal" },
    pipelines: [
      { slug: "retainers", name: "Retainers", status: "active", goal: "Book discovery calls and close monthly retainers", stages: ["sourced", "audit_sent", "discovery", "proposal", "won", "lost"] },
    ],
  },
  job_search: {
    key: "job_search",
    name: "Job Search",
    enabled: ["signals", "events"],
    labels: { org: "Employer", contact: "Hiring Manager", entry: "Application" },
    pipelines: [
      { slug: "applications", name: "Applications", status: "active", goal: "Win warm intros and staff-level engineering offers", stages: ["target", "warm_intro", "applied", "interview", "offer", "closed"] },
    ],
  },
  creator: {
    key: "creator",
    name: "Creator / Content",
    enabled: ["signals", "content", "scoreboard"],
    labels: { org: "Brand & Community", contact: "Collaborator", entry: "Collab" },
    pipelines: [
      { slug: "collabs", name: "Collaborations", status: "active", goal: "Grow distribution via creator collaborations and sponsorships", stages: ["idea", "outreach", "active", "published", "parked"] },
    ],
  },
  fundraise: {
    key: "fundraise",
    name: "Fundraise / Ecosystem",
    enabled: ["signals", "claims", "events", "multi_pipeline", "sync"],
    labels: { org: "Fund & Partner", contact: "Decision Maker", entry: "Track" },
    pipelines: [
      { slug: "investors", name: "Investors", status: "active", goal: "Close institutional and angel commitments", stages: ["target", "intro", "first_call", "partner_meeting", "term_sheet", "passed"] },
      { slug: "ecosystem", name: "Ecosystem", status: "active", goal: "Launch ecosystem and co-marketing partnerships", stages: ["identified", "contacted", "co_building", "live", "parked"] },
    ],
  },
};

export interface SafetyConfig {
  armed: boolean;
  autoSend: boolean;
  budgetCapCents: number;
  dailySendCap: number;
}

export interface WorkspaceRow {
  id: string;
  slug: string;
  name: string;
  domain: string | null;
  brief_json: string;
  modules_json: string;
  safety_json: string;
  sync_mode: "local" | "cloud" | "cloud_e2e";
  sync_url: string;
  created_at: number;
  updated_at: number;
  deleted_at: number | null;
}

export interface SegmentRow {
  id: string;
  workspace_id: string;
  pipeline_slug: string;
  slug: string;
  name: string;
  status: MarketStatus;
  ignored_reason: string | null;
  verdict: "test_first" | "test_second" | "interview_first" | "validated" | "paused" | "dropped";
  icp_json: string;
  experiment_json: string;
  repeat_queries_json: string;
  demand_score: number | null;
  aeo_score: number | null;
  owner_id: string | null;
  updated_at: number;
  deleted_at: number | null;
}

export interface ClaimRow {
  id: string;
  workspace_id: string;
  code: string;
  polarity: "say" | "dont_say" | "standing_answer" | "lesson";
  category: string;
  status: "verified" | "spec" | "unverified" | "deprecated";
  text: string;
  pattern_regex: string | null;
  source_url: string | null;
  evidence_grade: string | null;
  requires_review: "none" | "ir" | "legal" | "founder";
  expires_at: number | null;
  updated_at: number;
  deleted_at: number | null;
}

export interface OrgRow {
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
  deleted_at: number | null;
}

export interface ContactRow {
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
  source_observed_at: number | null;
  custom_json: string;
  updated_at: number;
  deleted_at: number | null;
}

export interface PipelineEntryRow {
  id: string;
  workspace_id: string;
  pipeline_slug: string;
  segment_id: string | null;
  org_id: string | null;
  contact_id: string | null;
  title: string;
  stage: string;
  stage_type: "open" | "won" | "lost" | "parked";
  priority: "P0" | "P1" | "P2" | "P3";
  score: number;
  value_cents: number;
  currency: string;
  owner_id: string | null;
  eligibility_verdict: "go" | "conditional" | "no_go" | null;
  deadline_at: number | null;
  next_step: string | null;
  next_action_on: string | null;
  qualification_json: string;
  notes_md: string | null;
  custom_json: string;
  closed_at: number | null;
  close_reason: string | null;
  updated_at: number;
  deleted_at: number | null;
}

export interface SignalRow {
  id: string;
  workspace_id: string;
  pipeline_slug: string;
  org_id: string | null;
  contact_id: string | null;
  segment_id: string | null;
  kind: string;
  lane: "hook" | "trigger" | "opening";
  tier: "hot" | "warm" | "watch";
  score: number;
  source_adapter: string;
  external_id: string | null;
  source_url: string | null;
  repeat_query: string | null;
  summary: string;
  evidence_json: string;
  status: "new" | "promoted" | "actioned" | "dismissed" | "expired";
  observed_at: number;
  expires_at: number | null;
  updated_at: number;
  deleted_at: number | null;
}

export interface EnrichmentRunRow {
  id: string;
  workspace_id: string;
  org_id: string | null;
  contact_id: string | null;
  waterfall_tier: "0_cache" | "1_repo_csv" | "2_public_dns_mx" | "3_agent_research" | "4_byok_api";
  provider: string;
  status: "dry_run" | "hit" | "miss" | "error" | "budget_capped";
  fields_written_json: string;
  credits_used: number;
  cost_cents: number;
  provenance_url: string | null;
  raw_artifact_sha256: string | null;
  actor_id: string;
  created_at: number;
}

export interface OutreachDraftRow {
  id: string;
  workspace_id: string;
  pipeline_slug: string;
  segment_id: string | null;
  org_id: string | null;
  contact_id: string | null;
  signal_id: string | null;
  sequence_key: string | null;
  touch_number: number;
  cadence_mode: "single_touch" | "kiss_3touch" | "warm_plus_email";
  channel: string;
  copy_variant: string | null;
  subject: string | null;
  body: string;
  claim_citations_json: string;
  lint_status: "pending" | "pass" | "warn" | "blocked";
  lint_findings_json: string;
  copy_sha256: string;
  status: "draft" | "pending_approval" | "approved" | "staged" | "sent" | "skipped" | "expired" | "paused_gate";
  approval_token_sig: string | null;
  approved_by: string | null;
  approved_at: number | null;
  scheduled_for: number | null;
  expires_at: number | null;
  lease_fencing_token: number | null;
  created_by: string;
  updated_at: number;
  deleted_at: number | null;
}

export interface MessageRow {
  id: string;
  workspace_id: string;
  thread_key: string;
  org_id: string | null;
  contact_id: string | null;
  draft_id: string | null;
  channel: string;
  direction: "inbound" | "outbound" | "event";
  event_type: string;
  external_msg_id: string | null;
  from_addr: string;
  to_addr: string | null;
  subject: string | null;
  body_text: string;
  triage_bucket: string | null;
  thread_status: string | null;
  ooo_resume_on: string | null;
  metadata_json: string;
  actor_id: string;
  occurred_at: number;
  created_at: number;
}

export interface ContentItemRow {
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
  lint_status: "pending" | "pass" | "warn" | "blocked";
  lint_findings_json: string;
  status: "idea" | "draft" | "pending_approval" | "approved" | "scheduled" | "published" | "archived";
  approval_token_sig: string | null;
  approved_by: string | null;
  approved_at: number | null;
  scheduled_for: number | null;
  published_at: number | null;
  external_post_url: string | null;
  metrics_json: string;
  created_by: string;
  updated_at: number;
  deleted_at: number | null;
}

export interface SuppressionRow {
  digest: string;
  scope: string;
  kind: "email" | "domain" | "handle" | "phone";
  reason: "stop" | "unsubscribe" | "bounce_hard" | "do_not_contact" | "gdpr_forget" | "competitor_conflict";
  value_hint: string | null;
  source_workspace_id: string | null;
  created_by: string;
  created_at: number;
}

export interface SyncRecordRow {
  id: string;
  workspace_id: string;
  record_kind: "cursor" | "outbox_op" | "field_clock" | "lease_cache" | "local_sender" | "artifact_ref";
  record_key: string;
  server_seq: number | null;
  hlc: string | null;
  holder_id: string | null;
  fencing_token: number | null;
  expires_at: number | null;
  status: string;
  payload_json: string;
  updated_at: number;
}

export interface ClaimLeaseRow {
  targetKey: string;
  ownerId: string;
  fencingToken: number;
  expiresAt: number;
  active: boolean;
}

export interface SyncOp {
  op_id: string;
  op_kind: "patch" | "append" | "suppress";
  table_name: string;
  row_id: string;
  hlc: string;
  payload: Record<string, unknown> | string;
  encrypted?: boolean;
}

export interface ClaimsLintFinding {
  code: string;
  polarity: "dont_say" | "say" | "review";
  severity: "blocked" | "warn" | "info";
  matched: string;
  message: string;
}

export interface ClaimsLintResult {
  status: "pass" | "warn" | "blocked";
  dontSayHits: number;
  reviewPending: boolean;
  citations: string[];
  findings: ClaimsLintFinding[];
}

export interface SyncKeys {
  authToken: string;
  e2eKey: Uint8Array;
}

export interface FunnelMetrics {
  marketsActive: number;
  marketsTesting: number;
  marketsPaused: number;
  marketsIgnored: number;
  orgsTotal: number;
  contactsTotal: number;
  contactsReady: number;
  contactsHeld: number;
  contactsFenced: number;
  draftsPending: number;
  draftsApproved: number;
  draftsSent: number;
  repliesTotal: number;
  needsReply: number;
  signalsNew: number;
  deadlinesUpcoming: number;
  contentTotal: number;
}

export interface TrackSummary {
  slug: string;
  name: string;
  status: PipelineStatus;
  goal: string | null;
  stages: string[];
  marketsCount: number;
  orgsCount: number;
  contactsReady: number;
  draftsPending: number;
  signalsCount: number;
}

export interface ReadinessBreakdown {
  ready: number;
  enriching: number;
  held: number;
  fenced: number;
  holdCodeCounts: Record<string, number>;
}

export interface EnrichmentSummary {
  freeRuns: number;
  paidRuns: number;
  totalRuns: number;
  costCents: number;
  budgetCapCents: number;
}

export interface MarketSummaryRow extends SegmentRow {
  orgsCount: number;
  readyCount: number;
  heldCount: number;
  draftsCount: number;
}

export interface DeadlineItem {
  id: string;
  source: "entry" | "signal";
  pipelineSlug: string;
  orgId: string | null;
  title: string;
  deadlineAt: number;
  stage: string | null;
  eligibilityVerdict: string | null;
  sourceUrl: string | null;
}

export interface WorkbookQueryParams {
  workspaceId?: string;
  pipelineSlug?: string;
  segmentId?: string;
  readiness?: string;
  stage?: string;
  q?: string;
  page?: number;
  limit?: number;
}

export interface WorkbookPipelineBadge {
  entryId: string;
  pipelineSlug: string;
  stage: string;
  stageType: PipelineEntryRow["stage_type"];
  priority: PipelineEntryRow["priority"];
  score: number;
  segmentId: string | null;
}

export interface WorkbookItem {
  org: OrgRow;
  primaryContact: ContactRow | null;
  primaryEntry: PipelineEntryRow | null;
  pipelines: WorkbookPipelineBadge[];
  segmentId: string | null;
  segmentName: string | null;
  segmentStatus: MarketStatus | null;
  readiness: string;
  holdCodes: string[];
  holdCode: string | null;
  stage: string | null;
  fitScore: number;
  channels: {
    email: string | null;
    emailStatus: string | null;
    linkedinUrl: string | null;
    xHandle: string | null;
    website: string | null;
  };
  leaseOwner: string | null;
  lastActivityAt: number;
}

export interface WorkbookQueryResult {
  items: WorkbookItem[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

export interface DashboardCounts {
  segments: number;
  orgs: number;
  contacts: number;
  readyContacts: number;
  openEntries: number;
  pendingDrafts: number;
  approvedDrafts: number;
  blockedDrafts: number;
  hotReplies: number;
  newSignals: number;
  contentItems: number;
  suppressions: number;
  activeLeases: number;
  freeEnrichRuns: number;
  paidEnrichRuns: number;
  enrichSpendCents: number;
}

export interface DashboardSnapshot {
  workspace: WorkspaceRow;
  pipelineSlug: string | null;
  modules: WorkspaceModulesConfig;
  safety: SafetyConfig;
  counts: DashboardCounts;
  funnel: FunnelMetrics;
  tracks: TrackSummary[];
  readinessBreakdown: ReadinessBreakdown;
  enrichmentSummary: EnrichmentSummary;
  markets: MarketSummaryRow[];
  approvals: OutreachDraftRow[];
  deadlines: DeadlineItem[];
  inbox: MessageRow[];
  content: ContentItemRow[];
  segments: SegmentRow[];
  claims: ClaimRow[];
  orgs: OrgRow[];
  contacts: ContactRow[];
  entries: PipelineEntryRow[];
  signals: SignalRow[];
  enrichmentRuns: EnrichmentRunRow[];
  drafts: OutreachDraftRow[];
  messages: MessageRow[];
  contentItems: ContentItemRow[];
  suppressions: SuppressionRow[];
  leases: ClaimLeaseRow[];
}

export type ToolName =
  | "gtm_setup"
  | "gtm_markets"
  | "gtm_crm"
  | "gtm_enrich"
  | "gtm_signals"
  | "gtm_outreach"
  | "gtm_inbox"
  | "gtm_content"
  | "gtm_sync";

export interface ToolDefinition {
  name: ToolName;
  noun: string;
  description: string;
  moduleGate: OptionalModule | "core";
  inputSchema: Record<string, unknown>;
}

export interface ToolResponse {
  ok: boolean;
  tool: ToolName;
  op: string;
  data?: Record<string, unknown>;
  error?: string;
}

export interface MigrateV1Options {
  sourceDbPath: string;
  targetDbPath: string;
  dryRun?: boolean;
}

export interface MigrateV1Report {
  sourceDbPath: string;
  targetDbPath: string;
  dryRun: boolean;
  sourceBytes: number;
  targetBytes: number;
  workspaces: number;
  segments: number;
  orgs: number;
  contacts: number;
  entries: number;
  signals: number;
  drafts: number;
  messages: number;
  suppressions: number;
  skippedCollections: string[];
}
