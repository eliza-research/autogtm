---
name: 05-gtm-signals
description: Capture, score, and route live buying signals, switching-pain queries (`repeat_query`), Reddit/HN/GitHub/hiring/funding/PR triggers, and T-21d event/CfP/grant deadlines with eligibility verdicts -> Homou tasks & deals. Active when `signals` or `events` modules are enabled.
---

# Step 05 — Live Buying Signals, Switching Triggers & T-21d Deadlines (`05-gtm-signals`)

**Primary Tool:** `gtm_signals` (`gtm signals ...`)  
**Native Homou Companion:** `homou_companies`, `homou_deals`, `homou_tasks_notes`  
**Module Tier:** Toggleable (`signals` and/or `events`; switch on with `gtm setup modules.enable --module signals`)

## When to Use
- Finding accounts that have an **observable reason to act this week**.
- Polling the `repeat_queries` of active segments (`02-gtm-markets`) across Reddit, Hacker News, GitHub Issues/PRs, job boards, funding announcements, and competitor threads.
- Tracking conference CfPs, speaking slots, grant applications, or RFPs (`events` module) with **T-21d** alerts and explicit eligibility verdicts.

## Step-by-Step Workflow

### 1. Run High-Intent Switching-Signal Queries (`repeat_query`)
Give every signal its `--source-adapter` and `--external-id`: the same pair is saved only once. The `--kind` says what it is:
- **Reddit / Hacker News / Forums (`switching_pain`):**
  - `"<incumbent> alternative" OR "<incumbent> pricing" OR "<incumbent> outage"`
  - `"anyone else hitting <pain>"` / `"migrating off <incumbent>"` / `"waitlist"`
- **GitHub Issues, PRs & Releases (`pr_finding`, `security_report`, `repo_signal`):**
  - Open issues complaining about missing capability your product solves.
  - Value-first findings: reproducible bug fix, performance bottleneck, broken docs/funnel, or security finding delivered directly on Touch #1.
- **Hiring & Job Descriptions (`hiring`, `job_post`):** New postings mentioning your exact tech stack, incumbent migration, or rapid team scaling (`3+` roles in one quarter).
- **Funding, Launches & Leadership Changes (`funding`, `exec_hire`, `product_launch`):** Fresh Seed–Series C rounds (new budget window: 14–90 days post-announcement), new VP/CTO hire (first 90 days = tool stack evaluation).
- **Content & Competitor Engagement (`content_engager`, `competitor_engage`, `pixel_repeat`):** High-fit commenters/likers from `08-gtm-content` or repeat high-intent docs/pricing page visits.
- **Organic Search (`search_query`, `ranking_change`; when the `seo` module is ON):** A query whose impressions climb, a competitor that takes a ranking you held, or a page that starts to convert, from `gtm seo report` ([`10-gtm-seo`](../10-gtm-seo/SKILL.md)). Usually a `hook` for a post or a reason to improve a page.

### 2. Score Signals (0–100), Assign Tier & Lane, Set an Expiry
- **Relevance (0–40):** Exact match to an `active` Segment's ICP and pain.
- **Authority (0–30):** From an ATL buyer (`30`), BTL champion (`20`), or company-wide announcement (`15`).
- **Intent & Freshness (0–30):** Explicit buying/switching intent within 7 days (`30`), within 14 days (`20`), passive/watch (`10`).

Then:
- **Tier:** `hot` (`>= 75` — act within 24h), `warm` (`50–74` — batch this week), `watch` (`< 50` — log only).
- **Lane:** `trigger` → personal outreach (`06-gtm-outreach`, `reply_method_4step`); `hook` → public posts (`08-gtm-content`); `opening` → a helpful public reply (`07-gtm-inbox` / `08-gtm-content`).
- **Expiry (`--expires-at`, in ms):** 7–14 days for news/social triggers, so that nobody pitches a stale event. Give `--observed-at` too when it happened earlier than today.
- **Source (`--source-url`):** Every signal needs a link that somebody can open.

### 3. Manage T-21d CfP, Event & Grant Deadlines (*When `events` Module Is Enabled*)
For conferences, speaking CfPs, accelerator cohorts, hackathons, and grants:
1. Record the exact `deadline_at` (epoch ms), the organizer (`org_id`), and what is needed (`next_step`) with `gtm signals event.upsert`. With a Homou connected it keeps one task per event there, due 21 days before the deadline.
2. Give it an **`eligibility_verdict`**:
   - **`go`:** Meets 100% of criteria and maps to an active pipeline goal → also make it a deal (`gtm crm entry.upsert --pipeline-slug events`).
   - **`conditional`:** Missing 1 prerequisite (e.g., partner co-speaker or benchmark artifact) → name that blocker in `next_step`.
   - **`no_go`:** Ineligible or off-ICP → log the reason and do not spend cycles.
3. Put every `go`/`conditional` deadline within **T-21 days** at the top of the daily standup (`01-gtm-setup`).

### 4. Turn the Best Signals into CRM Records + Drafts
- Drop any signal tied to a suppressed domain, email, or handle.
- Link `hot`/`warm` signals to their company and contact (`03-gtm-sourcing` / `04-gtm-enrichment`), then draft outreach with the trigger in it (`gtm signals stage_draft`) or use it as a content hook (`08-gtm-content`).
- `stage_draft` refuses a suppressed person, and a signal that names nobody to write to: link a contact, or pass `--email` or `--recipient-handle`. The name somebody has on one site is not taken for their page on another: pass `--recipient-handle` with the right one. The draft waits; it goes out only after a person's yes (`06-gtm-outreach`).

## Commands

No `gtm` command, but a clone of AutoGTM? Write `pnpm gtm` there instead of `gtm`.

```sh
# 1. Record a switching-pain or hiring signal
gtm signals record --workspace-id <slug> \
  --pipeline-slug gpu-sales \
  --org-id <org_id> \
  --segment-id <segment_id> \
  --kind hiring \
  --lane trigger \
  --tier hot \
  --score 88 \
  --source-adapter github_jobs \
  --external-id "job-2026-12-24-acme" \
  --source-url "https://acme.example/careers/infra" \
  --repeat-query "H200 bare metal cluster engineer" \
  --expires-at 1799280000000 \
  --summary "Hiring 3 GPU cluster engineers citing AWS H200 queue bottlenecks"

# 2. List signals by pipeline, status, or kind
gtm signals list --workspace-id <slug> --pipeline-slug gpu-sales --status new
gtm signals list --workspace-id <slug> --kind event_deadline

# 3. Track an event / CfP / grant deadline
gtm signals event.upsert --workspace-id <slug> \
  --pipeline-slug events \
  --org-id <org_id> \
  --title "OCP Summit Bare-Metal Attestation Talk" \
  --deadline-at 1799971200000 \
  --eligibility-verdict go \
  --next-step "Submit 300-word abstract before T-21d cutoff"

# 4. Turn a hot trigger into a draft that waits for a yes, or dismiss noise
gtm signals stage_draft --workspace-id <slug> --signal-id <signal_id> --contact-id <contact_id> --channel email \
  --subject "h200 cluster queue" \
  --body $'Dana, saw Acme is hiring 3 GPU infra engineers. Worth a 2-min capacity sheet?\n\nReply STOP to opt out.'
gtm signals dismiss --workspace-id <slug> --id <signal_id>
```

As a tool call every flag is an input with `_` for `-`: `gtm_signals` `{"op": "list", "workspace_id": "<slug>", "pipeline_slug": "gpu-sales", "status": "new"}`.

## Next Skill Handoff
- **`trigger` signals with a known contact:** [`06-gtm-outreach`](../06-gtm-outreach/SKILL.md).
- **New accounts without decision makers:** [`04-gtm-enrichment`](../04-gtm-enrichment/SKILL.md) first.
- **`hook` signals (when `content` module is ON):** [`08-gtm-content`](../08-gtm-content/SKILL.md).
