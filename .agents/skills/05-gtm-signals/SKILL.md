---
name: 05-gtm-signals
description: Capture, score, and route live buying signals, switching-pain queries (`repeat_query`), Reddit/HN/GitHub/hiring/funding/PR triggers, and T-21d event/CfP/grant deadlines with eligibility verdicts -> Homou tasks & deals. Active when `signals` or `events` modules are enabled.
---

# Step 05 — Live Buying Signals, Switching Triggers & T-21d Deadlines (`05-gtm-signals`)

**Primary Tool:** `gtm_signals` (`gtm signals ...`) + native Homou MCP (`homou_companies`, `homou_deals`, `homou_tasks_notes`)  
**Module Tier:** Toggleable (`signals` and/or `events` module — stored in `~/.autogtm/gtm.sqlite` `signals` linked via `homou_company_id`/`homou_contact_id`; `event.upsert` also creates due-dated Homou tasks when connected)

## When to Use
- Finding accounts that have an **observable reason to act this week** (signal-backed outreach outperforms cold list blasts by 10–25x).
- Polling `repeat_query` switching-pain queries across Reddit, Hacker News, GitHub Issues/PRs, job boards, funding announcements, and competitor threads.
- Tracking conference CfPs, speaking slots, grant applications, or RFPs (`events` module) with mandatory **T-21d** urgency alerts and explicit eligibility verdicts.

## Inputs & Prerequisites
- `signals` or `events` module enabled (`gtm setup modules.enable --module signals`).
- Active segments with `repeat_queries` defined in `02-gtm-markets`.

## Step-by-Step Workflow

### 1. Run High-Intent Switching-Signal Queries (`repeat_query`)
Poll repeatable query patterns per source adapter and deduplicate idempotently on `(workspace_id, source_adapter, external_id)`:
- **Reddit / Hacker News / Forums (`switching_pain`):**
  - `"<incumbent> alternative" OR "<incumbent> pricing" OR "<incumbent> outage"`
  - `"anyone else hitting <pain>"` / `"migrating off <incumbent>"` / `"waitlist"`
- **GitHub Issues, PRs & Releases (`pr_finding`, `security_report`, `repo_signal`):**
  - Open issues complaining about missing capability your product solves.
  - Value-first findings: reproducible bug fix, performance bottleneck, broken docs/funnel, or security finding delivered directly on Touch #1.
- **Hiring & Job Descriptions (`hiring`, `job_post`):**
  - New postings mentioning your exact tech stack, incumbent migration, or rapid team scaling (`3+` roles in one quarter).
- **Funding, Launches & Leadership Changes (`funding`, `exec_hire`, `product_launch`):**
  - Fresh Seed–Series C rounds (new budget window: 14–90 days post-announcement), new VP/CTO hire (first 90 days = tool stack evaluation).
- **Content & Competitor Engagement (`content_engager`, `competitor_engage`, `pixel_repeat`):**
  - High-fit commenters/likers harvested from `08-gtm-content` or repeat high-intent docs/pricing page visits.

### 2. Score Signals (0–100), Assign Lane & Enforce Decay Expiry
Score every signal deterministically before promoting:
- **Relevance (0–40):** Exact match to an `active` Segment's ICP and pain (Homou `/segments`).
- **Authority (0–30):** Signal originates from an ATL buyer (`30`), BTL champion (`20`), or company-wide announcement (`15`).
- **Intent & Freshness (0–30):** Explicit active buying/switching intent within 7 days (`30`), within 14 days (`20`), passive/watch (`10`).

Assign tier and routing lane:
- **Tier:** `hot` (`>= 75` — act within 24h), `warm` (`50–74` — batch this week), `watch` (`< 50` — log only).
- **Lane:**
  - `trigger` → fuels 1:1 personalized outreach (`06-gtm-outreach`, `reply_method_4step`)
  - `hook` → fuels public social/editorial content (`08-gtm-content`)
  - `opening` → fuels helpful public thread reply (`07-gtm-inbox` / `08-gtm-content`)
- **Decay (`expires_at`):** Set 7–14 day expiry on news/social triggers so agents NEVER pitch stale events.

### 3. Manage T-21d CfP, Event & Grant Deadlines (*When `events` Module Is Enabled*)
For conferences, speaking CfPs, accelerator cohorts, hackathons, and grants:
1. Record exact `deadline_at` (epoch ms), organizer org, and submission requirements via `gtm signals event.upsert`.
2. Assign an explicit **`eligibility_verdict`**:
   - **`go`:** Meets 100% of criteria and maps to an active pipeline goal → immediately create a due-dated **Homou Task** (`T-21d` preparation milestone) AND promote to a **Homou Opportunity** (`homou_deals`)!
   - **`conditional`:** Missing 1 prerequisite (e.g., partner co-speaker or benchmark artifact) → attach concrete `next_step` blocker.
   - **`no_go`:** Ineligible or off-ICP → log reason and do not spend cycles.
3. Surface every `go`/`conditional` deadline within **T-21 days** at the top of daily standups (`01-gtm-setup`).

### 4. Filter Suppressions & Convert Top Signals into CRM + Drafts
- Discard any signal tied to a suppressed domain, email, or handle (`suppressions`).
- Link promoted `hot`/`warm` signals to canonical Homou `companyId` / `contactId` (`03-gtm-sourcing` / `04-gtm-enrichment`), then stage trigger-backed outreach (`gtm signals stage_draft`) or content hooks (`08-gtm-content`).

## Exact CLI / MCP Tool Calls

```sh
# 1. Record a verified, deduplicated switching-pain or hiring signal
pnpm gtm signals record --workspace-id <slug> \
  --pipeline-slug gpu-sales \
  --org-id <org_id> \
  --segment-id <segment_id> \
  --kind hiring \
  --lane trigger \
  --tier hot \
  --score 88 \
  --source-adapter github_jobs \
  --external-id "job-2026-12-24-acme" \
  --source-url "https://acme-ai.io/careers/infra" \
  --repeat-query "H200 bare metal cluster engineer" \
  --summary "Hiring 3 GPU cluster engineers citing AWS H200 queue bottlenecks"

# 2. List fresh signals by pipeline, status, or kind
pnpm gtm signals list --workspace-id <slug> --pipeline-slug gpu-sales --status new
pnpm gtm signals list --workspace-id <slug> --kind event_deadline

# 3. Track a T-21d event / CfP / grant deadline (keeps one Homou task per event, due 21 days before the deadline)
pnpm gtm signals event.upsert --workspace-id <slug> \
  --pipeline-slug events \
  --org-id <org_id> \
  --title "OCP Summit Bare-Metal Attestation Talk" \
  --deadline-at 1799971200000 \
  --eligibility-verdict go \
  --next-step "Submit 300-word abstract before T-21d cutoff"

# 4. Convert a hot trigger directly into a pending_approval draft, or dismiss noise
pnpm gtm signals stage_draft --workspace-id <slug> --signal-id <signal_id> --channel email \
  --subject "h200 cluster queue" --body "Dana — saw Acme is hiring 3 GPU infra engineers. Worth a 2-min capacity sheet?"
pnpm gtm signals dismiss --workspace-id <slug> --id <signal_id>
```

**MCP Equivalent (`gtm_signals` + `homou_tasks_notes` / `homou_deals`):**
- `{"op": "record", "workspace_id": "<slug>", "pipeline_slug": "gpu-sales", "kind": "hiring|funding|switching_pain|pr_finding|content_engager|event_deadline", "lane": "trigger|hook|opening", "tier": "hot|warm|watch", "score": 88, "summary": "...", "source_adapter": "...", "external_id": "...", "source_url": "..."}`
- `{"op": "list", "workspace_id": "<slug>", "pipeline_slug": "gpu-sales", "status": "new"}`
- `{"op": "stage_draft", "workspace_id": "<slug>", "signal_id": "...", "channel": "email", "subject": "...", "body": "..."}`
- `{"op": "dismiss", "workspace_id": "<slug>", "id": "..."}`
- `{"op": "event.upsert", "workspace_id": "<slug>", "pipeline_slug": "events", "title": "...", "deadline_at": 1799971200000, "eligibility_verdict": "go|conditional|no_go"}`

## Verification & Exit Criteria
- [ ] Every recorded signal has a verifiable `source_url`, `observed_at`, `score`, `lane`, `tier`, and `expires_at`.
- [ ] Repeat polls deduplicate cleanly via `(source_adapter, external_id)`.
- [ ] Zero signals tied to suppressed domains or contacts were promoted (`stage_draft` refuses them, and also a signal that says nobody to write to: link a contact, or pass `--email` or `--recipient-handle`).
- [ ] Every `go` event/CfP/grant within T-21d has a due-dated Homou Task and explicit `next_step`.

## Next Skill Handoff
- **`trigger` signals (enriched contacts):** Hand off to [`06-gtm-outreach`](../06-gtm-outreach/SKILL.md) to draft trigger-backed `reply_method_4step` outreach.
- **Newly discovered accounts needing decision makers:** Hand off briefly to [`04-gtm-enrichment`](../04-gtm-enrichment/SKILL.md) first.
- **`hook` signals (when `content` module is ON):** Hand off to [`08-gtm-content`](../08-gtm-content/SKILL.md).
