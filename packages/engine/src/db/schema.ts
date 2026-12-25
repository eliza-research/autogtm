export const SCHEMA_DDL = `
CREATE TABLE IF NOT EXISTS workspaces (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  domain TEXT,
  brief_json TEXT NOT NULL DEFAULT '{}',
  modules_json TEXT NOT NULL DEFAULT '{}',
  safety_json TEXT NOT NULL DEFAULT '{"armed":false,"autoSend":false,"budgetCapCents":2500,"dailySendCap":30}',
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

CREATE TABLE IF NOT EXISTS orgs (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id),
  canonical_domain TEXT,
  name TEXT NOT NULL,
  aliases_json TEXT NOT NULL DEFAULT '[]',
  kind TEXT NOT NULL DEFAULT 'company',
  website TEXT,
  location TEXT,
  size_band TEXT,
  external_ids_json TEXT NOT NULL DEFAULT '{}',
  sources_json TEXT NOT NULL DEFAULT '[]',
  dossier_md TEXT,
  custom_json TEXT NOT NULL DEFAULT '{}',
  updated_at INTEGER NOT NULL,
  deleted_at INTEGER
) STRICT;
CREATE UNIQUE INDEX IF NOT EXISTS idx_orgs_domain ON orgs(workspace_id, canonical_domain) WHERE canonical_domain IS NOT NULL AND deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS contacts (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id),
  org_id TEXT REFERENCES orgs(id),
  name TEXT NOT NULL,
  title TEXT,
  role TEXT NOT NULL DEFAULT 'buyer',
  line_level TEXT,
  email TEXT,
  email_status TEXT NOT NULL DEFAULT 'unknown',
  inferred_email TEXT,
  catch_all INTEGER NOT NULL DEFAULT 0,
  phones_json TEXT NOT NULL DEFAULT '[]',
  linkedin_url TEXT,
  x_handle TEXT,
  profiles_json TEXT NOT NULL DEFAULT '{}',
  timezone TEXT,
  readiness TEXT NOT NULL DEFAULT 'unverified',
  holds_json TEXT NOT NULL DEFAULT '[]',
  restriction TEXT NOT NULL DEFAULT 'none',
  source_observed_at INTEGER,
  custom_json TEXT NOT NULL DEFAULT '{}',
  updated_at INTEGER NOT NULL,
  deleted_at INTEGER
) STRICT;
CREATE INDEX IF NOT EXISTS idx_contacts_org ON contacts(workspace_id, org_id) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_contacts_email ON contacts(workspace_id, lower(email)) WHERE email IS NOT NULL AND deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_contacts_readiness ON contacts(workspace_id, readiness) WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS pipeline_entries (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id),
  pipeline_slug TEXT NOT NULL DEFAULT 'default',
  segment_id TEXT REFERENCES segments(id),
  org_id TEXT REFERENCES orgs(id),
  contact_id TEXT REFERENCES contacts(id),
  title TEXT NOT NULL,
  stage TEXT NOT NULL,
  stage_type TEXT NOT NULL DEFAULT 'open',
  priority TEXT NOT NULL DEFAULT 'P2',
  score INTEGER NOT NULL DEFAULT 0,
  value_cents INTEGER NOT NULL DEFAULT 0,
  currency TEXT NOT NULL DEFAULT 'USD',
  owner_id TEXT,
  eligibility_verdict TEXT,
  deadline_at INTEGER,
  next_step TEXT,
  next_action_on TEXT,
  qualification_json TEXT NOT NULL DEFAULT '{}',
  notes_md TEXT,
  custom_json TEXT NOT NULL DEFAULT '{}',
  closed_at INTEGER,
  close_reason TEXT,
  updated_at INTEGER NOT NULL,
  deleted_at INTEGER
) STRICT;
CREATE INDEX IF NOT EXISTS idx_entries_stage ON pipeline_entries(workspace_id, pipeline_slug, stage, priority) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_entries_org ON pipeline_entries(workspace_id, org_id) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_entries_deadline ON pipeline_entries(workspace_id, deadline_at) WHERE deadline_at IS NOT NULL AND deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS signals (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id),
  pipeline_slug TEXT NOT NULL DEFAULT 'default',
  org_id TEXT REFERENCES orgs(id),
  contact_id TEXT REFERENCES contacts(id),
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
  org_id TEXT REFERENCES orgs(id),
  contact_id TEXT REFERENCES contacts(id),
  waterfall_tier TEXT NOT NULL,
  provider TEXT NOT NULL,
  status TEXT NOT NULL,
  fields_written_json TEXT NOT NULL DEFAULT '{}',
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
  org_id TEXT REFERENCES orgs(id),
  contact_id TEXT REFERENCES contacts(id),
  signal_id TEXT REFERENCES signals(id),
  sequence_key TEXT,
  touch_number INTEGER NOT NULL DEFAULT 1,
  cadence_mode TEXT NOT NULL DEFAULT 'single_touch',
  channel TEXT NOT NULL,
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

CREATE TABLE IF NOT EXISTS messages (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id),
  thread_key TEXT NOT NULL,
  org_id TEXT REFERENCES orgs(id),
  contact_id TEXT REFERENCES contacts(id),
  draft_id TEXT REFERENCES outreach_drafts(id),
  channel TEXT NOT NULL,
  direction TEXT NOT NULL,
  event_type TEXT NOT NULL,
  external_msg_id TEXT,
  from_addr TEXT NOT NULL,
  to_addr TEXT,
  subject TEXT,
  body_text TEXT NOT NULL DEFAULT '',
  triage_bucket TEXT,
  thread_status TEXT,
  ooo_resume_on TEXT,
  metadata_json TEXT NOT NULL DEFAULT '{}',
  actor_id TEXT NOT NULL,
  occurred_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL
) STRICT;
CREATE INDEX IF NOT EXISTS idx_messages_thread ON messages(workspace_id, thread_key, occurred_at ASC);
CREATE INDEX IF NOT EXISTS idx_messages_unibox ON messages(workspace_id, thread_status, occurred_at DESC);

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
  created_by TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  deleted_at INTEGER
) STRICT;
CREATE INDEX IF NOT EXISTS idx_content_cal ON content_items(workspace_id, status, scheduled_for) WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS suppressions (
  digest TEXT PRIMARY KEY,
  scope TEXT NOT NULL DEFAULT 'global',
  kind TEXT NOT NULL,
  reason TEXT NOT NULL,
  value_hint TEXT,
  source_workspace_id TEXT,
  created_by TEXT NOT NULL,
  created_at INTEGER NOT NULL
) STRICT;

CREATE TABLE IF NOT EXISTS _sync (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id),
  record_kind TEXT NOT NULL CHECK(record_kind IN (
    'cursor', 'outbox_op', 'field_clock', 'lease_cache', 'local_sender', 'artifact_ref'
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

CREATE VIRTUAL TABLE IF NOT EXISTS fts_entities USING fts5(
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
CREATE INDEX IF NOT EXISTS idx_entries_segment ON pipeline_entries(workspace_id, segment_id) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_signals_pipeline ON signals(workspace_id, pipeline_slug, status, observed_at DESC) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_drafts_pipeline ON outreach_drafts(workspace_id, pipeline_slug, status) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_content_pipeline ON content_items(workspace_id, pipeline_slug, status) WHERE deleted_at IS NULL;
`;

export const CANONICAL_TABLES = [
  "workspaces",
  "segments",
  "claims",
  "orgs",
  "contacts",
  "pipeline_entries",
  "signals",
  "enrichment_runs",
  "outreach_drafts",
  "messages",
  "content_items",
  "suppressions",
  "_sync",
] as const;
