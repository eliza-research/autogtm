// spec/engine/index.md, "Story: Configure composable project modules"
export const SCHEMA_DDL = `
CREATE TABLE IF NOT EXISTS workspaces (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  domain TEXT,
  homou_url TEXT,
  homou_project_id TEXT,
  homou_profile_dir TEXT,
  homou_token_ref TEXT,
  postiz_url TEXT,
  postiz_key_ref TEXT,
  brief_json TEXT NOT NULL DEFAULT '{}',
  modules_json TEXT NOT NULL DEFAULT '{}',
  safety_json TEXT NOT NULL DEFAULT '{"armed":false,"autoSend":false,"budgetCapCents":2500}',
  sync_mode TEXT NOT NULL DEFAULT 'local',
  sync_url TEXT NOT NULL DEFAULT 'https://autogtm.xyz',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  deleted_at INTEGER
) STRICT;

CREATE TABLE IF NOT EXISTS segments (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id),
  pipeline_slug TEXT NOT NULL DEFAULT 'default',
  slug TEXT NOT NULL,
  name TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active', 'testing', 'paused', 'ignored')),
  ignored_reason TEXT,
  verdict TEXT NOT NULL DEFAULT 'test_first',
  icp_json TEXT NOT NULL DEFAULT '{}',
  experiment_json TEXT NOT NULL DEFAULT '{}',
  repeat_queries_json TEXT NOT NULL DEFAULT '[]',
  demand_score INTEGER,
  aeo_score INTEGER,
  owner_id TEXT,
  updated_at INTEGER NOT NULL,
  deleted_at INTEGER,
  UNIQUE(workspace_id, slug)
) STRICT;
CREATE INDEX IF NOT EXISTS idx_segments_ws ON segments(workspace_id, verdict) WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS claims (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id),
  code TEXT NOT NULL,
  polarity TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'product',
  status TEXT NOT NULL DEFAULT 'verified',
  text TEXT NOT NULL,
  pattern_regex TEXT,
  source_url TEXT,
  evidence_grade TEXT DEFAULT 'B',
  requires_review TEXT NOT NULL DEFAULT 'none',
  expires_at INTEGER,
  updated_at INTEGER NOT NULL,
  deleted_at INTEGER,
  UNIQUE(workspace_id, code)
) STRICT;
CREATE INDEX IF NOT EXISTS idx_claims_ws ON claims(workspace_id, polarity, status) WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS signals (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id),
  pipeline_slug TEXT NOT NULL DEFAULT 'default',
  homou_company_id TEXT,
  homou_contact_id TEXT,
  segment_id TEXT REFERENCES segments(id),
  kind TEXT NOT NULL,
  lane TEXT NOT NULL DEFAULT 'trigger',
  tier TEXT NOT NULL DEFAULT 'warm',
  score INTEGER NOT NULL DEFAULT 50,
  source_adapter TEXT NOT NULL,
  external_id TEXT,
  source_url TEXT,
  repeat_query TEXT,
  summary TEXT NOT NULL,
  evidence_json TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'new',
  observed_at INTEGER NOT NULL,
  expires_at INTEGER,
  updated_at INTEGER NOT NULL,
  deleted_at INTEGER
) STRICT;
CREATE UNIQUE INDEX IF NOT EXISTS idx_signals_dedupe ON signals(workspace_id, source_adapter, external_id) WHERE external_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_signals_feed ON signals(workspace_id, status, tier, observed_at DESC) WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS enrichment_runs (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id),
  homou_company_id TEXT,
  homou_contact_id TEXT,
  waterfall_tier TEXT NOT NULL,
  provider TEXT NOT NULL,
  status TEXT NOT NULL,
  fields_written_json TEXT NOT NULL DEFAULT '{}',
  holds_json TEXT NOT NULL DEFAULT '[]',
  credits_used INTEGER NOT NULL DEFAULT 0,
  cost_cents INTEGER NOT NULL DEFAULT 0,
  provenance_url TEXT,
  raw_artifact_sha256 TEXT,
  actor_id TEXT NOT NULL,
  created_at INTEGER NOT NULL
) STRICT;
CREATE INDEX IF NOT EXISTS idx_enrich_ws ON enrichment_runs(workspace_id, created_at DESC);

CREATE TABLE IF NOT EXISTS outreach_drafts (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id),
  pipeline_slug TEXT NOT NULL DEFAULT 'default',
  segment_id TEXT REFERENCES segments(id),
  homou_company_id TEXT,
  homou_contact_id TEXT,
  homou_approval_id TEXT,
  homou_approval_url TEXT,
  recipient_email TEXT,
  recipient_handle TEXT,
  signal_id TEXT REFERENCES signals(id),
  sequence_key TEXT,
  touch_number INTEGER NOT NULL DEFAULT 1,
  cadence_mode TEXT NOT NULL DEFAULT 'single_touch',
  channel TEXT NOT NULL,
  message_kind TEXT,
  post_url TEXT,
  card_address TEXT,
  copy_variant TEXT DEFAULT 'A',
  subject TEXT,
  body TEXT NOT NULL,
  claim_citations_json TEXT NOT NULL DEFAULT '[]',
  lint_status TEXT NOT NULL DEFAULT 'pending',
  lint_findings_json TEXT NOT NULL DEFAULT '[]',
  copy_sha256 TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending_approval',
  approval_token_sig TEXT,
  approved_by TEXT,
  approved_at INTEGER,
  scheduled_for INTEGER,
  expires_at INTEGER,
  lease_fencing_token INTEGER,
  created_by TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  deleted_at INTEGER
) STRICT;
CREATE INDEX IF NOT EXISTS idx_drafts_queue ON outreach_drafts(workspace_id, status, scheduled_for) WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS content_items (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id),
  pipeline_slug TEXT NOT NULL DEFAULT 'default',
  segment_id TEXT REFERENCES segments(id),
  account_handle TEXT NOT NULL,
  platform TEXT NOT NULL,
  format TEXT NOT NULL,
  topic_pillar TEXT,
  title TEXT,
  body_md TEXT NOT NULL,
  first_reply_md TEXT,
  media_artifact_sha256 TEXT,
  claim_citations_json TEXT NOT NULL DEFAULT '[]',
  lint_status TEXT NOT NULL DEFAULT 'pending',
  lint_findings_json TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL DEFAULT 'draft',
  approval_token_sig TEXT,
  approved_by TEXT,
  approved_at INTEGER,
  scheduled_for INTEGER,
  published_at INTEGER,
  external_post_url TEXT,
  metrics_json TEXT NOT NULL DEFAULT '{}',
  page_path TEXT,
  target_keyword TEXT,
  meta_title TEXT,
  meta_description TEXT,
  influencer_slug TEXT,
  hook TEXT,
  asset_path TEXT,
  disclosure TEXT,
  posts_json TEXT NOT NULL DEFAULT '{}',
  created_by TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  deleted_at INTEGER
) STRICT;
CREATE INDEX IF NOT EXISTS idx_content_cal ON content_items(workspace_id, status, scheduled_for) WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS board_cards (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id),
  key TEXT NOT NULL,
  area TEXT NOT NULL DEFAULT 'Other',
  title TEXT NOT NULL,
  detail TEXT,
  skill TEXT,
  needs_sign_off INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'todo' CHECK(status IN ('todo', 'doing', 'done', 'skipped')),
  result TEXT,
  signed_off_by TEXT,
  position INTEGER NOT NULL DEFAULT 0,
  created_by TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  deleted_at INTEGER,
  UNIQUE(workspace_id, key)
) STRICT;

CREATE TABLE IF NOT EXISTS keywords (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id),
  segment_id TEXT REFERENCES segments(id),
  keyword TEXT NOT NULL,
  intent TEXT NOT NULL DEFAULT 'informational',
  cluster TEXT,
  volume INTEGER,
  difficulty INTEGER,
  cpc_cents INTEGER,
  rank_position INTEGER,
  ranking_url TEXT,
  serp_json TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'candidate',
  content_id TEXT,
  provider TEXT,
  source_url TEXT,
  checked_at INTEGER,
  updated_at INTEGER NOT NULL,
  deleted_at INTEGER,
  UNIQUE(workspace_id, keyword)
) STRICT;

CREATE TABLE IF NOT EXISTS competitors (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id),
  domain TEXT NOT NULL,
  name TEXT,
  kind TEXT NOT NULL DEFAULT 'direct',
  positioning TEXT,
  strengths TEXT,
  weaknesses TEXT,
  metrics_json TEXT NOT NULL DEFAULT '{}',
  provider TEXT,
  source_url TEXT,
  checked_at INTEGER,
  updated_at INTEGER NOT NULL,
  deleted_at INTEGER,
  UNIQUE(workspace_id, domain)
) STRICT;

CREATE TABLE IF NOT EXISTS site_metrics (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id),
  content_id TEXT,
  page_url TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL,
  period_start TEXT NOT NULL,
  period_end TEXT NOT NULL,
  metrics_json TEXT NOT NULL DEFAULT '{}',
  provider TEXT,
  updated_at INTEGER NOT NULL,
  UNIQUE(workspace_id, source, page_url, period_start, period_end)
) STRICT;

CREATE TABLE IF NOT EXISTS influencers (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id),
  slug TEXT NOT NULL,
  name TEXT NOT NULL,
  handle TEXT,
  niche TEXT,
  topics_json TEXT,
  voice_rules_json TEXT,
  intro_line TEXT,
  signoff_line TEXT,
  ai_disclosure TEXT NOT NULL CHECK(length(trim(ai_disclosure)) > 0),
  never_mention_json TEXT,
  product_names_json TEXT,
  phase TEXT NOT NULL DEFAULT 'audience' CHECK(phase IN ('audience', 'promotion')),
  likeness_path TEXT,
  assets_dir TEXT,
  created_by TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  deleted_at INTEGER,
  UNIQUE(workspace_id, slug)
) STRICT;

CREATE TABLE IF NOT EXISTS influencer_channels (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id),
  influencer_slug TEXT NOT NULL,
  platform TEXT NOT NULL,
  handle TEXT,
  url TEXT,
  status TEXT NOT NULL DEFAULT 'planned' CHECK(status IN ('planned', 'claimed', 'live')),
  owner TEXT,
  postiz_id TEXT,
  postiz_name TEXT,
  updated_at INTEGER NOT NULL,
  deleted_at INTEGER,
  UNIQUE(workspace_id, influencer_slug, platform)
) STRICT;

CREATE TABLE IF NOT EXISTS influencer_metrics (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id),
  influencer_slug TEXT NOT NULL,
  platform TEXT NOT NULL,
  piece_id TEXT NOT NULL DEFAULT '',
  day TEXT NOT NULL,
  metrics_json TEXT NOT NULL DEFAULT '{}',
  source_url TEXT,
  updated_at INTEGER NOT NULL,
  UNIQUE(workspace_id, influencer_slug, platform, piece_id, day)
) STRICT;

CREATE TABLE IF NOT EXISTS suppressions (
  digest TEXT PRIMARY KEY,
  scope TEXT NOT NULL DEFAULT 'global',
  kind TEXT NOT NULL,
  reason TEXT NOT NULL,
  value_hint TEXT,
  source_workspace_id TEXT,
  created_by TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  delivered_to_json TEXT NOT NULL DEFAULT '[]',
  alias_of TEXT,
  old_code INTEGER NOT NULL DEFAULT 1
) STRICT;

CREATE TABLE IF NOT EXISTS entity_links (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id),
  local_kind TEXT NOT NULL,
  local_key TEXT NOT NULL,
  homou_table TEXT NOT NULL,
  homou_id TEXT NOT NULL,
  metadata_json TEXT NOT NULL DEFAULT '{}',
  updated_at INTEGER NOT NULL,
  UNIQUE(workspace_id, local_kind, local_key)
) STRICT;
CREATE INDEX IF NOT EXISTS idx_entity_links_homou ON entity_links(workspace_id, homou_table, homou_id);

CREATE TABLE IF NOT EXISTS _sync (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id),
  record_kind TEXT NOT NULL CHECK(record_kind IN (
    'cursor', 'outbox_op', 'field_clock', 'lease_cache', 'local_sender', 'artifact_ref', 'secret_ref'
  )),
  record_key TEXT NOT NULL,
  server_seq INTEGER,
  hlc TEXT,
  holder_id TEXT,
  fencing_token INTEGER,
  expires_at INTEGER,
  status TEXT NOT NULL DEFAULT 'active',
  payload_json TEXT NOT NULL DEFAULT '{}',
  updated_at INTEGER NOT NULL,
  UNIQUE(workspace_id, record_kind, record_key)
) STRICT;
CREATE INDEX IF NOT EXISTS idx_sync_outbox ON _sync(workspace_id, updated_at ASC) WHERE record_kind = 'outbox_op';
CREATE INDEX IF NOT EXISTS idx_sync_leases ON _sync(workspace_id, expires_at) WHERE record_kind = 'lease_cache';

CREATE VIRTUAL TABLE IF NOT EXISTS fts_gtm USING fts5(
  workspace_id UNINDEXED,
  entity_type UNINDEXED,
  entity_id UNINDEXED,
  title,
  body,
  tokenize='unicode61 remove_diacritics 2'
);
`;

export const SCHEMA_INDEXES_DDL = `
CREATE INDEX IF NOT EXISTS idx_segments_pipeline_status ON segments(workspace_id, pipeline_slug, status) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_signals_pipeline ON signals(workspace_id, pipeline_slug, status, observed_at DESC) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_drafts_pipeline ON outreach_drafts(workspace_id, pipeline_slug, status) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_drafts_homou_approval ON outreach_drafts(workspace_id, homou_approval_id) WHERE homou_approval_id IS NOT NULL AND deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_content_pipeline ON content_items(workspace_id, pipeline_slug, status) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_entity_links_kind ON entity_links(workspace_id, local_kind, updated_at DESC);
`;

export const SIDECAR_TABLES = [
  "workspaces",
  "segments",
  "claims",
  "signals",
  "enrichment_runs",
  "outreach_drafts",
  "content_items",
  "board_cards",
  "keywords",
  "competitors",
  "site_metrics",
  "influencers",
  "influencer_channels",
  "influencer_metrics",
  "suppressions",
  "entity_links",
  "_sync",
] as const;
