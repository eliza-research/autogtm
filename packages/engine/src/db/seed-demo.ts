// spec/engine/index.md, "Story: Enforce outreach safety"
import type { DatabaseSync } from "node:sqlite";
import { computeCopySha256, hashSuppressionTarget, lintCopyAgainstClaims } from "../core/safety.ts";
import { DEFAULT_SYNC_URL } from "../core/types.ts";
import type { ClaimRow, WorkspaceModulesConfig } from "../core/types.ts";
import { indexFtsEntity, queryAll, queryOne } from "./database.ts";

export interface SeedDemoResult {
  seeded: boolean;
  workspaceIds: string[];
  primaryWorkspaceId: string;
}

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;
const ALPHA_ID = "ws_alpha_compute_v2";
const JOB_ID = "ws_staff_ai_job_v2";
const AGENCY_ID = "ws_northstar_adv_v2";
const GRACE_ID = "ws_grace_senior_v2";

function seedWorkspaces(db: DatabaseSync, now: number): void {
  const alphaModules: WorkspaceModulesConfig = {
    enabled: { signals: true, content: true, claims: true, events: true, scoreboard: true, multi_pipeline: true, sync: true },
    labels: { org: "Account", contact: "Contact", entry: "Opportunity" },
    pipelines: [
      { slug: "gpu-sales", name: "GPU Sales", status: "active", goal: "Close bare-metal H200 cluster pilots", stages: ["research", "qualified", "outreach", "replied", "meeting", "won", "lost"] },
      { slug: "capital", name: "Capital", status: "active", goal: "Build sovereign compute investor pipeline", stages: ["target", "intro", "pitched", "diligence", "committed", "passed"] },
      { slug: "events", name: "Events & CfPs", status: "active", goal: "Submit talks and sponsor open hardware summits", stages: ["identified", "evaluating", "submitted", "accepted", "attended"] },
    ],
  };
  const jobModules: WorkspaceModulesConfig = {
    enabled: { signals: true, content: false, claims: false, events: true, scoreboard: false, multi_pipeline: false, sync: false },
    labels: { org: "Employer", contact: "Hiring Manager", entry: "Application" },
    pipelines: [{ slug: "applications", name: "Applications", status: "active", goal: "Land Staff AI Systems Engineer offer", stages: ["target", "warm_intro", "applied", "interview", "offer", "closed"] }],
  };
  const agencyModules: WorkspaceModulesConfig = {
    enabled: { signals: true, content: true, claims: false, events: false, scoreboard: true, multi_pipeline: false, sync: true },
    labels: { org: "Prospect", contact: "Buyer", entry: "Proposal" },
    pipelines: [{ slug: "retainers", name: "Retainers", status: "active", goal: "Close Series A outbound architecture retainers", stages: ["sourced", "audit_sent", "discovery", "proposal", "won", "lost"] }],
  };
  const graceModules: WorkspaceModulesConfig = {
    enabled: { signals: true, content: true, claims: true, events: false, scoreboard: true, multi_pipeline: true, sync: false },
    labels: { org: "Facility & Partner", contact: "Director", entry: "Pilot" },
    pipelines: [
      { slug: "families", name: "Families", status: "active", goal: "Convert caregivers into VIP deposits", stages: ["waitlist", "interview", "vip_deposit", "active", "parked"] },
      { slug: "facilities", name: "Facilities", status: "active", goal: "Sign multi-campus assisted living pilots", stages: ["mapped", "contacted", "demo", "pilot", "signed"] },
    ],
  };

  const stmt = db.prepare(
    `INSERT INTO workspaces (
      id, slug, name, domain, brief_json, modules_json, safety_json, sync_mode, sync_url, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );

  stmt.run(
    ALPHA_ID,
    "alpha-compute",
    "Alpha Compute",
    "alphacompute.ai",
    JSON.stringify({
      offer: "Dedicated bare-metal H200 and confidential GPU clusters with single-tenant NVLink fabrics.",
      proof: "48-hour cluster turn-up with verified SLA telemetry and transparent per-GPU pricing.",
      scoreboard: { betName: "14-Day AI Infra Pilots", targetReplies: 12, actualReplies: 7, targetPilots: 3, actualPilots: 2, cplCents: 1850, verdict: "on_track" },
    }),
    JSON.stringify(alphaModules),
    JSON.stringify({ armed: false, autoSend: false, budgetCapCents: 2500, dailySendCap: 30 }),
    "cloud",
    DEFAULT_SYNC_URL,
    now - 14 * DAY_MS,
    now,
  );
  stmt.run(
    JOB_ID,
    "staff-ai-job-search",
    "Staff AI Job Search",
    null,
    JSON.stringify({ offer: "Staff AI Systems Engineer — distributed inference & agent runtimes." }),
    JSON.stringify(jobModules),
    JSON.stringify({ armed: false, autoSend: false, budgetCapCents: 500, dailySendCap: 15 }),
    "local",
    DEFAULT_SYNC_URL,
    now - 10 * DAY_MS,
    now,
  );
  stmt.run(
    AGENCY_ID,
    "northstar-advisory",
    "Northstar Advisory",
    "northstar.advisory",
    JSON.stringify({
      offer: "Fractional AI GTM architecture and deliverability audits for Series A dev-tools.",
      scoreboard: { betName: "Audit-to-Retainer Sprint", targetReplies: 8, actualReplies: 5, targetPilots: 2, actualPilots: 1, verdict: "on_track" },
    }),
    JSON.stringify(agencyModules),
    JSON.stringify({ armed: false, autoSend: false, budgetCapCents: 1500, dailySendCap: 25 }),
    "cloud",
    DEFAULT_SYNC_URL,
    now - 8 * DAY_MS,
    now,
  );
  stmt.run(
    GRACE_ID,
    "grace-senior-care",
    "Grace Senior Care",
    "graceseniorcare.org",
    JSON.stringify({
      offer: "Proactive voice companion and medication check-ins for aging-in-place families.",
      scoreboard: { betName: "Kickstarter VIP Validation", targetReplies: 25, actualReplies: 19, targetPilots: 10, actualPilots: 6, cplCents: 420, verdict: "go" },
    }),
    JSON.stringify(graceModules),
    JSON.stringify({ armed: false, autoSend: false, budgetCapCents: 1000, dailySendCap: 25 }),
    "local",
    DEFAULT_SYNC_URL,
    now - 6 * DAY_MS,
    now,
  );
}

function seedSegmentsAndClaims(db: DatabaseSync, now: number): void {
  const seg = db.prepare(
    `INSERT INTO segments (
      id, workspace_id, pipeline_slug, slug, name, status, ignored_reason, verdict, icp_json, experiment_json, repeat_queries_json,
      demand_score, aeo_score, owner_id, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  seg.run("seg_alpha_ai_labs", ALPHA_ID, "gpu-sales", "ai-inference-labs", "AI Inference & Multimodal Labs", "active", null, "validated", JSON.stringify({ roles: ["VP Infrastructure", "Head of ML Platform"], pain: "Cloud GPU egress and noisy-neighbor latency" }), JSON.stringify({ hypothesis: "48h dedicated H200 turn-up beats hyperscaler reservations", sampleFloor: 30 }), JSON.stringify(["H200 bare metal wait time", "hyperscaler GPU quota rejected"]), 91, 84, "founder", now);
  seg.run("seg_alpha_robotics", ALPHA_ID, "gpu-sales", "embodied-robotics", "Embodied Robotics & Simulation", "active", null, "test_first", JSON.stringify({ roles: ["CTO", "Founder"], pain: "Burst training capacity for policy rollouts" }), JSON.stringify({ hypothesis: "Reserved multi-node NVLink clusters cut rollout training 3x", sampleFloor: 25 }), JSON.stringify(["Isaac Sim cluster bottleneck", "robotics training cluster rental"]), 85, 72, "founder", now);
  seg.run("seg_alpha_capital", ALPHA_ID, "capital", "infra-deep-tech-funds", "Deep-Tech Infra Funds", "testing", null, "interview_first", JSON.stringify({ roles: ["General Partner", "Principal"], pain: "Sovereign AI compute bottlenecks" }), JSON.stringify({ hypothesis: "Warm technical briefs convert better than cold decks", sampleFloor: 15 }), JSON.stringify(["sovereign AI compute fund thesis"]), 79, 68, "founder", now);
  seg.run("seg_alpha_consumer_gaming", ALPHA_ID, "gpu-sales", "consumer-cloud-gaming", "Consumer Cloud Gaming", "ignored", "Low ACV consumer GPU demand — out of ICP for dedicated bare-metal clusters", "dropped", JSON.stringify({ roles: ["Ops"], pain: "Spot hourly consumer rentals" }), JSON.stringify({}), JSON.stringify([]), 28, 30, "founder", now);
  seg.run("seg_job_frontier", JOB_ID, "applications", "frontier-inference-teams", "Frontier Inference Teams", "active", null, "test_first", JSON.stringify({ roles: ["Engineering Manager", "Staff Architect"], pain: "Tail latency on KV-cache routing" }), JSON.stringify({ hypothesis: "Benchmark PRs get 4x more interviews than cold resumes", sampleFloor: 15 }), JSON.stringify(["hiring staff inference engineer"]), 88, 80, "operator", now);
  seg.run("seg_agency_devtools", AGENCY_ID, "retainers", "series-a-devtools", "Series A DevTools Teams", "active", null, "validated", JSON.stringify({ roles: ["Head of Growth", "CEO"], pain: "Cold email stuck under 1% reply rate" }), JSON.stringify({ hypothesis: "Free 5-minute deliverability teardown wins discovery calls", sampleFloor: 20 }), JSON.stringify(["cold email deliverability tanked"]), 86, 77, "operator", now);
  seg.run("seg_grace_families", GRACE_ID, "families", "sandwich-gen-caregivers", "Sandwich-Generation Caregivers", "active", null, "validated", JSON.stringify({ roles: ["Primary Caregiver"], pain: "Daily peace-of-mind check-ins without intrusive cameras" }), JSON.stringify({ hypothesis: "Voice-first check-ins convert at $19/mo VIP deposit", sampleFloor: 50 }), JSON.stringify(["best daily check in service for elderly parents"]), 93, 81, "operator", now);

  const clm = db.prepare(
    `INSERT INTO claims (
      id, workspace_id, code, polarity, category, status, text, pattern_regex, source_url,
      evidence_grade, requires_review, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  clm.run("clm_alpha_s1", ALPHA_ID, "S1", "say", "product", "verified", "Dedicated single-tenant H200 clusters provisioned in under 48 hours", null, "https://alphacompute.ai/specs", "A", "none", now);
  clm.run("clm_alpha_s2", ALPHA_ID, "S2", "say", "pricing", "verified", "Zero data egress fees on direct InfiniBand and private interconnect", null, "https://alphacompute.ai/pricing", "A", "none", now);
  clm.run("clm_alpha_d1", ALPHA_ID, "D1", "dont_say", "compliance", "verified", "FEDRAMP certified", "fedramp\\s+certified|guaranteed\\s+100%\\s+uptime|zero\\s+downtime\\s+guarantee", "https://alphacompute.ai/legal/claims", "A", "legal", now);
  clm.run("clm_alpha_d2", ALPHA_ID, "D2", "dont_say", "pricing", "verified", "cheapest GPU cloud on earth", "cheapest\\s+gpu\\s+cloud|50%\\s+cheaper\\s+than\\s+aws", null, "A", "none", now);
  clm.run("clm_alpha_faq1", ALPHA_ID, "FAQ1", "standing_answer", "architecture", "verified", "We deploy bare-metal single-tenant nodes with isolated VLANs and hardware attestation; SOC 2 Type II audit is in progress.", null, "https://alphacompute.ai/security", "A", "none", now);
  clm.run("clm_grace_d1", GRACE_ID, "D1", "dont_say", "medical", "verified", "FDA cleared medical diagnosis", "fda\\s+cleared|medical\\s+diagnosis|cures\\s+dementia", null, "A", "legal", now);
}

function seedOrgsContactsEntries(db: DatabaseSync, now: number): void {
  const insertOrg = db.prepare(
    `INSERT INTO orgs (
      id, workspace_id, canonical_domain, name, kind, website, location, size_band, dossier_md, custom_json, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const orgSeeds = [
    { id: "org_helix_ai", ws: ALPHA_ID, domain: "helixlabs.ai", name: "Helix Robotics AI", kind: "company", website: "https://helixlabs.ai", location: "San Francisco, CA", size: "51-200", dossier: "Training vision-language-action policies on 128-GPU clusters; expanding burst simulation in Q1.", custom: { fit_score: 94, gpu_need: "128x H200" } },
    { id: "org_modal_mesh", ws: ALPHA_ID, domain: "modalmesh.dev", name: "ModalMesh Systems", kind: "company", website: "https://modalmesh.dev", location: "New York, NY", size: "11-50", dossier: "Low-latency audio/video inference startup hitting AWS capacity caps in us-east.", custom: { fit_score: 89, gpu_need: "64x H200" } },
    { id: "org_veridian_cap", ws: ALPHA_ID, domain: "veridian.vc", name: "Veridian Infra Partners", kind: "investor", website: "https://veridian.vc", location: "Menlo Park, CA", size: "11-50", dossier: "Lead investor in sovereign compute and bare-metal cloud infrastructure.", custom: { fit_score: 86, fund_size: "$450M" } },
    { id: "org_ocp_summit", ws: ALPHA_ID, domain: "opencompute.org", name: "OCP Global Summit", kind: "event", website: "https://opencompute.org", location: "San Jose, CA", size: "event", dossier: "Premier open hardware and AI data center conference; CfP closes in 18 days.", custom: { fit_score: 82, attendance: 15000 } },
    { id: "org_tensor_forge", ws: JOB_ID, domain: "tensorforge.ai", name: "TensorForge", kind: "employer", website: "https://tensorforge.ai", location: "Seattle, WA", size: "51-200", dossier: "Hiring Staff Inference Systems Engineer for speculative decoding engine.", custom: { fit_score: 92, comp_band: "$240k-$290k" } },
    { id: "org_tracekit", ws: AGENCY_ID, domain: "tracekit.io", name: "TraceKit", kind: "company", website: "https://tracekit.io", location: "Austin, TX", size: "11-50", dossier: "Series A observability platform rebuilding outbound after domain reputation dip.", custom: { fit_score: 88, retainer_est: "$8k/mo" } },
    { id: "org_meadowbrook", ws: GRACE_ID, domain: "meadowbrookcare.org", name: "Meadowbrook Assisted Living", kind: "company", website: "https://meadowbrookcare.org", location: "Portland, OR", size: "51-200", dossier: "Regional 4-campus operator evaluating voice companion pilot for 120 residents.", custom: { fit_score: 91, beds: 120 } },
  ];
  for (const org of orgSeeds) {
    insertOrg.run(org.id, org.ws, org.domain, org.name, org.kind, org.website, org.location, org.size, org.dossier, JSON.stringify(org.custom), now);
    indexFtsEntity(db, org.ws, "org", org.id, org.name, `${org.domain} ${org.location} ${org.dossier}`);
  }

  const insertContact = db.prepare(
    `INSERT INTO contacts (
      id, workspace_id, org_id, name, title, role, line_level, email, email_status, catch_all,
      linkedin_url, x_handle, timezone, readiness, holds_json, restriction, source_observed_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const contactSeeds = [
    { id: "cnt_elena_helix", ws: ALPHA_ID, org: "org_helix_ai", name: "Elena Vance", title: "VP of Infrastructure", role: "buyer", line: "atl", email: "elena@helixlabs.ai", emailStatus: "published", catchAll: 0, linkedin: "https://linkedin.com/in/elenavance", x: "@elenavance_ml", tz: "America/Los_Angeles", readiness: "ready", holds: [] as string[], restriction: "none" },
    { id: "cnt_marcus_modal", ws: ALPHA_ID, org: "org_modal_mesh", name: "Marcus Chen", title: "Co-founder & CTO", role: "buyer", line: "atl", email: "marcus@modalmesh.dev", emailStatus: "vendor_verified", catchAll: 1, linkedin: "https://linkedin.com/in/marcuschen", x: "@marcus_mesh", tz: "America/New_York", readiness: "ready", holds: ["validate_catch_all"], restriction: "none" },
    { id: "cnt_priya_veridian", ws: ALPHA_ID, org: "org_veridian_cap", name: "Priya Nair", title: "General Partner", role: "investor", line: "atl", email: "priya@veridian.vc", emailStatus: "published", catchAll: 0, linkedin: "https://linkedin.com/in/priyanairvc", x: "@priyanair_vc", tz: "America/Los_Angeles", readiness: "replied", holds: [] as string[], restriction: "none" },
    { id: "cnt_david_blocked", ws: ALPHA_ID, org: "org_helix_ai", name: "David Park", title: "Head of Security", role: "influencer", line: "btl", email: "dpark@helixlabs.ai", emailStatus: "inferred_only", catchAll: 0, linkedin: null, x: null, tz: "America/Los_Angeles", readiness: "held", holds: ["verify_email"], restriction: "none" },
    { id: "cnt_hannah_tensor", ws: JOB_ID, org: "org_tensor_forge", name: "Hannah Brooks", title: "Director of Inference Engineering", role: "hiring_manager", line: "atl", email: "hannah@tensorforge.ai", emailStatus: "published", catchAll: 0, linkedin: "https://linkedin.com/in/hannahbrooks", x: null, tz: "America/Los_Angeles", readiness: "ready", holds: [] as string[], restriction: "none" },
    { id: "cnt_sam_tracekit", ws: AGENCY_ID, org: "org_tracekit", name: "Sam Rivera", title: "Head of Growth", role: "buyer", line: "atl", email: "sam@tracekit.io", emailStatus: "published", catchAll: 0, linkedin: "https://linkedin.com/in/samrivera", x: "@samrivera_gtm", tz: "America/Chicago", readiness: "ready", holds: [] as string[], restriction: "none" },
    { id: "cnt_claire_meadow", ws: GRACE_ID, org: "org_meadowbrook", name: "Claire Whitman", title: "Executive Director", role: "buyer", line: "atl", email: "cwhitman@meadowbrookcare.org", emailStatus: "published", catchAll: 0, linkedin: null, x: null, tz: "America/Los_Angeles", readiness: "ready", holds: [] as string[], restriction: "none" },
  ];
  for (const c of contactSeeds) {
    insertContact.run(c.id, c.ws, c.org, c.name, c.title, c.role, c.line, c.email, c.emailStatus, c.catchAll, c.linkedin, c.x, c.tz, c.readiness, JSON.stringify(c.holds), c.restriction, now - 2 * DAY_MS, now);
    indexFtsEntity(db, c.ws, "contact", c.id, c.name, `${c.title} ${c.email}`);
  }

  const ent = db.prepare(
    `INSERT INTO pipeline_entries (
      id, workspace_id, pipeline_slug, segment_id, org_id, contact_id, title, stage, stage_type, priority,
      score, value_cents, eligibility_verdict, deadline_at, next_step, next_action_on, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  ent.run("ent_helix_gpu", ALPHA_ID, "gpu-sales", "seg_alpha_robotics", "org_helix_ai", "cnt_elena_helix", "Helix 128x H200 Burst Cluster", "qualified", "open", "P0", 94, 24_000_000, null, null, "Approve and send 48h turn-up benchmark note", "2026-12-27", now);
  ent.run("ent_helix_capital", ALPHA_ID, "capital", "seg_alpha_capital", "org_helix_ai", "cnt_elena_helix", "Helix Co-Design Strategic Track", "intro", "open", "P1", 84, 0, null, null, "Share technical reference case study", "2026-12-29", now);
  ent.run("ent_modal_gpu", ALPHA_ID, "gpu-sales", "seg_alpha_ai_labs", "org_modal_mesh", "cnt_marcus_modal", "ModalMesh 64x H200 Inference", "pilot", "open", "P0", 89, 12_800_000, null, null, "Follow up after OOO return on 2027-01-05", "2027-01-05", now);
  ent.run("ent_veridian_cap", ALPHA_ID, "capital", "seg_alpha_capital", "org_veridian_cap", "cnt_priya_veridian", "Veridian Series A Infra Track", "pitched", "open", "P0", 91, 150_000_000, null, null, "Send cluster utilization metrics before Thursday call", "2026-12-26", now);
  ent.run("ent_ocp_cfp", ALPHA_ID, "events", "seg_alpha_ai_labs", "org_ocp_summit", null, "OCP Summit Bare-Metal Attestation Talk", "evaluating", "open", "P1", 82, 0, "go", now + 18 * DAY_MS, "Submit 300-word abstract before T-21d deadline", "2027-01-04", now);
  ent.run("ent_tensor_job", JOB_ID, "applications", "seg_job_frontier", "org_tensor_forge", "cnt_hannah_tensor", "Staff Inference Systems Engineer", "warm_intro", "open", "P0", 92, 27_000_000, null, now + 12 * DAY_MS, "Share KV-cache benchmark repo with Hannah", "2026-12-28", now);
  ent.run("ent_tracekit_ret", AGENCY_ID, "retainers", "seg_agency_devtools", "org_tracekit", "cnt_sam_tracekit", "TraceKit Deliverability & Outbound Overhaul", "discovery", "open", "P0", 88, 2_400_000, null, null, "Walk through DMARC + reply-rate audit", "2026-12-27", now);
  ent.run("ent_meadow_pilot", GRACE_ID, "facilities", "seg_grace_families", "org_meadowbrook", "cnt_claire_meadow", "Meadowbrook 30-Resident Voice Pilot", "demo", "open", "P0", 91, 1_800_000, null, null, "Confirm caregiver onboarding session", "2026-12-30", now);
}

function seedActivityAndSafety(db: DatabaseSync, now: number): void {
  const sig = db.prepare(
    `INSERT INTO signals (
      id, workspace_id, pipeline_slug, org_id, contact_id, segment_id, kind, lane, tier, score, source_adapter,
      external_id, source_url, repeat_query, summary, status, observed_at, expires_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  sig.run("sig_helix_hiring", ALPHA_ID, "gpu-sales", "org_helix_ai", "cnt_elena_helix", "seg_alpha_robotics", "hiring", "trigger", "hot", 95, "github_jobs", "helix-h200-2026", "https://helixlabs.ai/careers/cluster-infra", "H200 bare metal wait time", "Helix posted 3 InfiniBand cluster roles citing multi-week hyperscaler GPU queues.", "new", now - 4 * HOUR_MS, null, now);
  sig.run("sig_modal_reddit", ALPHA_ID, "gpu-sales", "org_modal_mesh", "cnt_marcus_modal", "seg_alpha_ai_labs", "switching_pain", "opening", "hot", 89, "reddit_watch", "reddit-mlops-8821", "https://reddit.com/r/mlops/comments/demo8821", "hyperscaler GPU quota rejected", "CTO commented on r/mlops about 18% egress overhead on multi-region video inference.", "promoted", now - 12 * HOUR_MS, null, now);
  sig.run("sig_ocp_deadline", ALPHA_ID, "events", "org_ocp_summit", null, "seg_alpha_ai_labs", "event_deadline", "hook", "warm", 81, "events_radar", "ocp-cfp-2027", "https://opencompute.org/cfp", null, "OCP Global Summit CfP closes in 18 days — confidential compute track open.", "new", now - 24 * HOUR_MS, now + 18 * DAY_MS, now);
  sig.run("sig_tensor_pr", JOB_ID, "applications", "org_tensor_forge", "cnt_hannah_tensor", "seg_job_frontier", "pr_finding", "trigger", "hot", 93, "github_watch", "tf-issue-412", "https://github.com/tensorforge/engine/issues/412", "hiring staff inference engineer", "Open GitHub issue requesting paged KV-cache benchmark contributor.", "new", now - 6 * HOUR_MS, null, now);

  const enr = db.prepare(
    `INSERT INTO enrichment_runs (
      id, workspace_id, org_id, contact_id, waterfall_tier, provider, status, fields_written_json,
      credits_used, cost_cents, provenance_url, actor_id, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  enr.run("enr_alpha_1", ALPHA_ID, "org_helix_ai", "cnt_elena_helix", "2_public_dns_mx", "public_dns_mx", "hit", JSON.stringify({ mx_valid: true, catch_all: false }), 0, 0, "dns://helixlabs.ai", "agent:enrich", now - 2 * DAY_MS);
  enr.run("enr_alpha_2", ALPHA_ID, "org_modal_mesh", "cnt_marcus_modal", "3_agent_research", "agent_research", "hit", JSON.stringify({ dossier_md: true, linkedin_url: true }), 0, 0, "https://modalmesh.dev/team", "agent:enrich", now - DAY_MS);
  enr.run("enr_alpha_3", ALPHA_ID, "org_modal_mesh", "cnt_marcus_modal", "4_byok_api", "hunter_byok", "hit", JSON.stringify({ email_status: "vendor_verified", catch_all: true }), 1, 12, "https://api.hunter.io/v2/email-verifier", "operator", now - 18 * HOUR_MS);

  const alphaClaims = queryAll<ClaimRow>(db, "SELECT * FROM claims WHERE workspace_id = ? AND deleted_at IS NULL", ALPHA_ID);
  const cleanSubject = "48h H200 cluster turn-up for Helix simulation";
  const cleanBody = "Elena — saw Helix is hiring InfiniBand cluster engineers while working around hyperscaler queues.\n\nWe provision dedicated single-tenant H200 clusters in under 48 hours with zero data egress fees on private interconnect (S1, S2).\n\nWorth a 12-minute benchmark check this week?";
  const cleanLint = lintCopyAgainstClaims(`${cleanSubject}\n${cleanBody}`, alphaClaims, true);

  const blockedSubject = "FEDRAMP certified GPU cloud for Helix Security";
  const blockedBody = "David — Alpha Compute is FEDRAMP certified and the cheapest GPU cloud on earth with a guaranteed 100% uptime SLA.\n\nCan we schedule a security review?";
  const blockedLint = lintCopyAgainstClaims(`${blockedSubject}\n${blockedBody}`, alphaClaims, true);

  const drf = db.prepare(
    `INSERT INTO outreach_drafts (
      id, workspace_id, pipeline_slug, segment_id, org_id, contact_id, signal_id, sequence_key,
      touch_number, cadence_mode, channel, subject, body, claim_citations_json, lint_status,
      lint_findings_json, copy_sha256, status, created_by, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  drf.run("drf_helix_clean", ALPHA_ID, "gpu-sales", "seg_alpha_robotics", "org_helix_ai", "cnt_elena_helix", "sig_helix_hiring", "seq_helix_q1", 1, "kiss_3touch", "email", cleanSubject, cleanBody, JSON.stringify(cleanLint.citations), cleanLint.status, JSON.stringify(cleanLint.findings), computeCopySha256(cleanSubject, cleanBody), "pending_approval", "agent:outreach", now - 2 * HOUR_MS);
  drf.run("drf_helix_claims_blocked", ALPHA_ID, "gpu-sales", "seg_alpha_robotics", "org_helix_ai", "cnt_david_blocked", null, "seq_helix_sec", 1, "single_touch", "email", blockedSubject, blockedBody, JSON.stringify(blockedLint.citations), blockedLint.status, JSON.stringify(blockedLint.findings), computeCopySha256(blockedSubject, blockedBody), "paused_gate", "agent:outreach", now - HOUR_MS);

  const msg = db.prepare(
    `INSERT INTO messages (
      id, workspace_id, thread_key, org_id, contact_id, channel, direction, event_type,
      from_addr, to_addr, subject, body_text, triage_bucket, thread_status, ooo_resume_on,
      actor_id, occurred_at, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  msg.run("msg_priya_hot", ALPHA_ID, "email:veridian-series-a", "org_veridian_cap", "cnt_priya_veridian", "email", "inbound", "reply", "priya@veridian.vc", "founder@alphacompute.ai", "Re: Sovereign H200 utilization brief", "This is timely — our infra partners are comparing bare-metal economics this week. Can you send utilization numbers and do Thursday 10am PT?", "positive", "hot", null, "inbox:sync", now - 3 * HOUR_MS, now - 3 * HOUR_MS);
  msg.run("msg_marcus_ooo", ALPHA_ID, "email:modalmesh-pilot", "org_modal_mesh", "cnt_marcus_modal", "email", "inbound", "ooo_away", "marcus@modalmesh.dev", "founder@alphacompute.ai", "Automatic reply: Out of office until Jan 5", "I am out of office for the holidays and returning on 2027-01-05. Will follow up then.", "ooo_away", "snoozed", "2027-01-05", "inbox:sync", now - 8 * HOUR_MS, now - 8 * HOUR_MS);
  msg.run("msg_linkedin_q", ALPHA_ID, "linkedin:helix-dm", "org_helix_ai", "cnt_elena_helix", "linkedin", "inbound", "reply", "elena-vance", "founder-alpha", null, "Quick question before we jump on a call — do you support private VLAN peering with our S3 bucket?", "more_info", "needs_reply", null, "inbox:sync", now - 5 * HOUR_MS, now - 5 * HOUR_MS);

  const cnt = db.prepare(
    `INSERT INTO content_items (
      id, workspace_id, pipeline_slug, segment_id, account_handle, platform, format, topic_pillar, title,
      body_md, first_reply_md, claim_citations_json, lint_status, lint_findings_json, status,
      scheduled_for, metrics_json, created_by, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const post1Body = "Why AI labs lose 18% of inference margin to hyperscaler egress — and what changes when dedicated single-tenant H200 clusters provision in under 48 hours.";
  const post1Lint = lintCopyAgainstClaims(post1Body, alphaClaims, true);
  cnt.run("cnt_post_mon", ALPHA_ID, "gpu-sales", "seg_alpha_ai_labs", "@alphacompute", "x", "thread", "Infra Economics", "Bare-Metal Egress Breakdown", post1Body, "Full benchmark methodology & InfiniBand topology: https://alphacompute.ai/specs", JSON.stringify(post1Lint.citations), post1Lint.status, JSON.stringify(post1Lint.findings), "pending_approval", now + DAY_MS, JSON.stringify({ impressions: 4200, replies: 19, engagers: ["@kyle_infra", "@nina_cuda"] }), "agent:content", now);
  const post2Body = "Field note from 40+ robotics cluster builds: noisy-neighbor latency matters more than peak FLOPS once policy rollouts cross 64 GPUs.";
  const post2Lint = lintCopyAgainstClaims(post2Body, alphaClaims, true);
  cnt.run("cnt_post_wed", ALPHA_ID, "gpu-sales", "seg_alpha_robotics", "alpha-compute", "linkedin", "post", "Robotics Infra", "Why Rollout Latency Beats Peak FLOPS", post2Body, "Zero data egress fees on direct InfiniBand interconnect — benchmark table in comments.", JSON.stringify(post2Lint.citations), post2Lint.status, JSON.stringify(post2Lint.findings), "draft", now + 3 * DAY_MS, JSON.stringify({ impressions: 1850, replies: 11, engagers: ["@dev_sim"] }), "agent:content", now);

  db.prepare(
    `INSERT OR IGNORE INTO suppressions (
      digest, scope, kind, reason, value_hint, source_workspace_id, created_by, created_at
    ) VALUES (?, 'global', 'email', 'stop', 'opt***@legacycorp.example', ?, 'inbox:stop', ?)`,
  ).run(hashSuppressionTarget("optout@legacycorp.example", "email"), ALPHA_ID, now - 5 * DAY_MS);

  db.prepare(
    `INSERT OR IGNORE INTO _sync (
      id, workspace_id, record_kind, record_key, holder_id, fencing_token, expires_at, status, payload_json, updated_at
    ) VALUES (?, ?, 'lease_cache', ?, 'alice@alphacompute', 1, ?, 'active', '{}', ?)`,
  ).run("sync_lease_demo_1", ALPHA_ID, "contact:cnt_elena_helix", now + 15 * 60_000, now);
}

export function seedDemoWorkspace(db: DatabaseSync): SeedDemoResult {
  const existing = queryOne<{ id: string }>(db, "SELECT id FROM workspaces WHERE slug = ?", "alpha-compute");
  if (existing) {
    const allIds = queryAll<{ id: string }>(db, "SELECT id FROM workspaces WHERE deleted_at IS NULL ORDER BY created_at ASC").map(
      (row) => row.id,
    );
    return { seeded: false, workspaceIds: allIds, primaryWorkspaceId: existing.id };
  }
  const now = Date.now();
  seedWorkspaces(db, now);
  seedSegmentsAndClaims(db, now);
  seedOrgsContactsEntries(db, now);
  seedActivityAndSafety(db, now);
  return {
    seeded: true,
    workspaceIds: [ALPHA_ID, JOB_ID, AGENCY_ID, GRACE_ID],
    primaryWorkspaceId: ALPHA_ID,
  };
}
