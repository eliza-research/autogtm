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
  "seo",
  "influencers",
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
    enabled: ["signals", "claims", "scoreboard", "multi_pipeline", "seo"],
    labels: { org: "Account", contact: "Contact", entry: "Opportunity" },
    pipelines: [
      { slug: "sales", name: "Sales", status: "active", goal: "Convert qualified prospects into design partners and paid customers", stages: ["research", "qualified", "outreach", "replied", "meeting", "won", "lost"] },
      { slug: "capital", name: "Capital", status: "active", goal: "Build investor and strategic partner relationships", stages: ["target", "intro", "pitched", "diligence", "committed", "passed"] },
    ],
  },
  agency: {
    key: "agency",
    name: "Service / Agency",
    enabled: ["signals", "content", "scoreboard", "seo"],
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
    enabled: ["signals", "content", "scoreboard", "seo"],
    labels: { org: "Brand & Community", contact: "Collaborator", entry: "Collab" },
    pipelines: [
      { slug: "collabs", name: "Collaborations", status: "active", goal: "Grow distribution via creator collaborations and sponsorships", stages: ["idea", "outreach", "active", "published", "parked"] },
    ],
  },
  fundraise: {
    key: "fundraise",
    name: "Fundraise / Ecosystem",
    enabled: ["signals", "claims", "events", "multi_pipeline"],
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
}

export interface WorkspaceRow {
  id: string;
  slug: string;
  name: string;
  domain: string | null;
  homou_url: string | null;
  homou_project_id: string | null;
  homou_token_ref: string | null;
  postiz_url: string | null;
  postiz_key_ref: string | null;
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

export interface SignalRow {
  id: string;
  workspace_id: string;
  pipeline_slug: string;
  homou_company_id: string | null;
  homou_contact_id: string | null;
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
  homou_company_id: string | null;
  homou_contact_id: string | null;
  waterfall_tier: "0_cache" | "1_repo_csv" | "2_public_dns_mx" | "3_agent_research" | "4_byok_api";
  provider: string;
  status: "dry_run" | "hit" | "miss" | "error" | "budget_capped";
  fields_written_json: string;
  holds_json: string;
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
  homou_company_id: string | null;
  homou_contact_id: string | null;
  homou_approval_id: string | null;
  homou_approval_url: string | null;
  recipient_email: string | null;
  recipient_handle: string | null;
  signal_id: string | null;
  sequence_key: string | null;
  touch_number: number;
  cadence_mode: "single_touch" | "kiss_3touch" | "warm_plus_email";
  channel: string;
  message_kind: string | null;
  post_url: string | null;
  card_address: string | null;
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

export type BoardColumn = "todo" | "doing" | "done" | "skipped";

export interface BoardCardRow {
  id: string;
  workspace_id: string;
  key: string;
  area: string;
  title: string;
  detail: string | null;
  skill: string | null;
  needs_sign_off: number;
  status: BoardColumn;
  result: string | null;
  signed_off_by: string | null;
  position: number;
  created_by: string;
  updated_at: number;
  deleted_at: number | null;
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
  page_path: string | null;
  target_keyword: string | null;
  meta_title: string | null;
  meta_description: string | null;
  influencer_slug: string | null;
  hook: string | null;
  asset_path: string | null;
  disclosure: string | null;
  posts_json: string;
  created_by: string;
  updated_at: number;
  deleted_at: number | null;
}

export interface InfluencerRow {
  id: string;
  workspace_id: string;
  slug: string;
  name: string;
  handle: string | null;
  niche: string | null;
  topics_json: string | null;
  voice_rules_json: string | null;
  intro_line: string | null;
  signoff_line: string | null;
  ai_disclosure: string;
  never_mention_json: string | null;
  product_names_json: string | null;
  phase: "audience" | "promotion";
  likeness_path: string | null;
  assets_dir: string | null;
  created_by: string;
  updated_at: number;
  deleted_at: number | null;
}

export interface InfluencerChannelRow {
  id: string;
  workspace_id: string;
  influencer_slug: string;
  platform: string;
  handle: string | null;
  url: string | null;
  status: "planned" | "claimed" | "live";
  owner: string | null;
  postiz_id: string | null;
  postiz_name: string | null;
  updated_at: number;
  deleted_at: number | null;
}

export interface InfluencerMetricRow {
  id: string;
  workspace_id: string;
  influencer_slug: string;
  platform: string;
  piece_id: string;
  day: string;
  metrics_json: string;
  source_url: string | null;
  updated_at: number;
}

export interface KeywordRow {
  id: string;
  workspace_id: string;
  segment_id: string | null;
  keyword: string;
  intent: string;
  cluster: string | null;
  volume: number | null;
  difficulty: number | null;
  cpc_cents: number | null;
  rank_position: number | null;
  ranking_url: string | null;
  serp_json: string;
  status: "candidate" | "targeted" | "ranking" | "dropped";
  content_id: string | null;
  provider: string | null;
  source_url: string | null;
  checked_at: number | null;
  updated_at: number;
  deleted_at: number | null;
}

export interface CompetitorRow {
  id: string;
  workspace_id: string;
  domain: string;
  name: string | null;
  kind: "direct" | "indirect" | "search";
  positioning: string | null;
  strengths: string | null;
  weaknesses: string | null;
  metrics_json: string;
  provider: string | null;
  source_url: string | null;
  checked_at: number | null;
  updated_at: number;
  deleted_at: number | null;
}

export interface SiteMetricRow {
  id: string;
  workspace_id: string;
  content_id: string | null;
  page_url: string;
  source: string;
  period_start: string;
  period_end: string;
  metrics_json: string;
  provider: string | null;
  updated_at: number;
}

export type SuppressionKind = "email" | "domain" | "handle" | "phone";

export interface SuppressionRow {
  digest: string;
  scope: string;
  kind: SuppressionKind;
  reason: "stop" | "unsubscribe" | "bounce_hard" | "do_not_contact" | "gdpr_forget" | "competitor_conflict";
  value_hint: string | null;
  source_workspace_id: string | null;
  created_by: string;
  created_at: number;
  delivered_to_json: string;
  alias_of: string | null;
  old_code: 0 | 1 | 2;
}

export interface EntityLinkRow {
  id: string;
  workspace_id: string;
  local_kind: string;
  local_key: string;
  homou_table: string;
  homou_id: string;
  metadata_json: string;
  updated_at: number;
}

export interface SyncRecordRow {
  id: string;
  workspace_id: string;
  record_kind: "cursor" | "outbox_op" | "field_clock" | "lease_cache";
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

export interface SyncPullApplyReport {
  opsApplied: number;
  opsSkippedStale: number;
  opsRejected: number;
  suppressionsApplied: number;
  leasesUpdated: number;
}

export interface SyncWatchSummary {
  url: string;
  opened: boolean;
  attempts: number;
  framesReceived: number;
  pullsTriggered: number;
  suppressionsApplied: number;
  leasesUpdated: number;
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
  edgeToken: string;
  edgeAuthHash: string;
}

export interface HomouApiResponse {
  ok: boolean;
  status: number;
  data?: unknown;
  error?: string;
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
  | "gtm_sync"
  | "gtm_seo"
  | "gtm_influencer"
  | "homou_call";


export interface ToolDefinition {
  name: ToolName;
  noun: string;
  description: string;
  inputSchema: { type: "object"; properties: Readonly<Record<string, unknown>>; required: readonly string[]; additionalProperties: false };
  withoutProject: readonly string[];
}

export interface ToolResponse {
  ok: boolean;
  tool: ToolName;
  op: string;
  project?: Pick<WorkspaceRow, "slug" | "homou_url">;
  data?: Record<string, unknown>;
  error?: string;
}

export interface MigrateToHomouOptions {
  sourceDbPath: string;
  targetDbPath?: string;
  workspaceSlug?: string;
  homouUrl?: string;
  homouToken?: string;
  dryRun?: boolean;
  fetchImpl?: typeof fetch;
}

export interface WorkspaceMigrationCounts {
  slug: string;
  workspaceId: string;
  homouUrl: string | null;
  segments: number;
  claims: number;
  standingAnswers: number;
  signals: number;
  deadlineSignals: number;
  draftsTotal: number;
  draftsBlockedKeptInSidecar: number;
  draftsPendingKeptInSidecar: number;
  contentItems: number;
  orgsSource: number;
  dossierNotes: number;
  contactsSource: number;
  inferredEmailsKeptCustomOnly: number;
  entriesSource: number;
  activeOpenDeals: number;
  deadlineEntries: number;
  promotedDealsDeduplicated: number;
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
}

export interface MigrateToHomouReport {
  sourceDbPath: string;
  targetDbPath: string;
  dryRun: boolean;
  workspaces: WorkspaceMigrationCounts[];
  totals: {
    workspaces: number;
    segments: number;
    claims: number;
    signals: number;
    drafts: number;
    draftsBlockedKeptInSidecar: number;
    contentItems: number;
    suppressions: number;
    orgs: number;
    contacts: number;
    inferredEmailsKeptCustomOnly: number;
    entriesTotal: number;
    promotedDealsDeduplicated: number;
    entityLinks: number;
    homouProjectsPushed: number;
    homouPipelinesPushed: number;
    homouSegmentsPushed: number;
  };
}
