---
name: 05-gtm-signals
description: Capture, score, and route live buying signals, switching-pain queries, value-first findings, and T-21d event/CfP/grant deadlines. Converts high-intent triggers directly into CRM records, outreach hooks, or content ideas. Active when `signals` or `events` modules are enabled.
---

# Step 05 — Intent Signals, Triggers & Deadlines (`05-gtm-signals`)

**Primary Tool:** `gtm_signals` (`gtm signals ...`) + native Homou MCP (`homou_companies`, `homou_tasks_notes`)  
**Module Tier:** Toggleable (`signals` and/or `events` module — signals & T-21d deadlines live in `~/.autogtm/gtm.sqlite` `signals` linked via `homou_company_id`/`homou_contact_id`; `event.upsert` also creates due-dated Homou tasks when `homou_url` is connected)

## When to Use
- Finding accounts that have a **reason to care this week** instead of blasting cold lists (field evidence shows signal-driven outreach outperforms generic cold email by 10–25x).
- Polling `repeat_query` switching-signal feeds (Reddit, HN, GitHub issues/PRs, job boards, funding announcements, Luma/event attendees, pixel repeats, or content engagers).
- Tracking upcoming conference CfPs, grant deadlines, or job application windows (`events` module, T-21d alerts).

## Inputs & Prerequisites
- `signals` or `events` module enabled in `project.json` (`gtm setup modules`).
- Active segments with `repeat_queries` defined in `02-gtm-markets`.

## Step-by-Step Workflow

### 1. Poll & Ingest Across Signal Sources (Deduplicated)
Collect triggers idempotently on `(workspace_id, source_adapter, external_id)`:
- **Switching & Pain Queries (`switching_pain`):** Reddit, HN, forums, and tender boards matching `segments.repeat_queries_json`.
- **Value-First Technical Findings (`pr_finding`, `security_report`):** Open GitHub PRs, broken public funnels, performance/docs issues, or security findings where you can deliver real value on Touch #1.
- **Growth & Hiring Events (`hiring`, `funding`, `job_post`):** Fresh rounds, leadership hires, or open roles signaling immediate budget/need.
- **Social & Engagement (`competitor_engage`, `content_engager`, `pixel_repeat`):** People engaging with competitors, your own posts (via `08-gtm-content`), or repeat high-intent site visits.
- **Events, CfPs & Grants (`event_deadline` — when `events` is enabled):** Track submission cutoffs with automatic **T-21d** urgency alerts and explicit `eligibility_verdict` (`go`/`conditional`/`no_go`).

### 2. Classify Lane, Score & Set Decay Expiry
Every signal gets three clean routing attributes:
- **Lane:**
  - `trigger` → fuels personalized 1:1 outreach (`06-gtm-outreach`, `reply_method_4step`)
  - `hook` → fuels public social/editorial posts (`08-gtm-content`)
  - `opening` → fuels warm replies in public threads (`07-gtm-inbox` / `08-gtm-content`)
- **Tier & Score (`0–100`):** Weighted `relevance × authority × intent` → `hot` (`>=75`), `warm` (`50–74`), `watch` (`<50`).
- **Decay (`expires_at`):** Short-lived news/social threads expire in 7–14 days so agents never send awkward stale triggers.

### 3. Filter Suppressions & Promote Top Signals
- Immediately discard signals tied to suppressed domains or handles (`suppressions`).
- Promote top `hot` and `warm` signals into canonical `orgs` / `contacts` / `pipeline_entries` (linking `org_id` and `contact_id`), and hand `trigger` signals directly to `06-gtm-outreach` or `hook` signals to `08-gtm-content`.

## Exact CLI / MCP Tool Calls

```sh
# 1. Record a verified, deduplicated signal (with optional pipeline_slug)
pnpm gtm signals record --workspace-id <slug> \
  --pipeline-slug gpu-sales \
  --org-id <org_id> \
  --segment-id <segment_id> \
  --kind hiring \
  --lane trigger \
  --tier hot \
  --score 88 \
  --source-adapter manual_research \
  --external-id "gh-job-2026-12-24-acme" \
  --source-url "https://acme-ai.io/careers/infra" \
  --summary "Hiring 3 GPU cluster engineers citing AWS H100 capacity bottlenecks"

# 2. List signals (filtered by track, status, or kind)
pnpm gtm signals list --workspace-id <slug> --pipeline-slug gpu-sales --status new
pnpm gtm signals list --workspace-id <slug> --kind event_deadline

# 3. Record or update an upcoming event / CfP / grant deadline
pnpm gtm signals event.upsert --workspace-id <slug> \
  --pipeline-slug events \
  --org-id <org_id> \
  --title "OCP Summit Bare-Metal Attestation Talk" \
  --deadline-at 1799971200000 \
  --eligibility-verdict go \
  --next-step "Submit 300-word abstract before T-21d cutoff"

# 4. Promote a signal directly into a pending_approval outreach draft, or dismiss it
pnpm gtm signals stage_draft --workspace-id <slug> --signal-id <signal_id> --channel email
pnpm gtm signals dismiss --workspace-id <slug> --id <signal_id>
```

**MCP Equivalent (`gtm_signals`):**
- `{"op": "record", "workspace_id": "<slug>", "pipeline_slug": "gpu-sales", "kind": "...", "lane": "trigger|hook|opening", "tier": "hot|warm|watch", "summary": "...", "source_adapter": "...", "external_id": "...", "source_url": "..."}`
- `{"op": "list", "workspace_id": "<slug>", "pipeline_slug": "gpu-sales", "status": "new", "kind": "..."}`
- `{"op": "stage_draft", "workspace_id": "<slug>", "signal_id": "...", "channel": "email", "subject": "...", "body": "..."}`
- `{"op": "dismiss", "workspace_id": "<slug>", "id": "..."}`
- `{"op": "event.upsert", "workspace_id": "<slug>", "pipeline_slug": "events", "title": "...", "deadline_at": 1799971200000, "eligibility_verdict": "go|conditional|no_go"}`

## Verification & Exit Criteria
- [ ] Every ingested signal has a verifiable `source_url`, `observed_at`, `lane`, `tier`, and `expires_at`.
- [ ] Duplicate events were deduplicated cleanly via `(source_adapter, external_id)`.
- [ ] Zero signals belonging to suppressed domains or contacts were promoted.
- [ ] Promoted `trigger` signals are linked to an `org_id`/`contact_id` ready for `06-gtm-outreach`.

## Next Skill Handoff
- **`trigger` signals:** Hand off to [`06-gtm-outreach`](../06-gtm-outreach/SKILL.md) to draft trigger-backed `reply_method_4step` outreach.
- **Unenriched newly discovered orgs from signals:** Hand off briefly to [`04-gtm-enrichment`](../04-gtm-enrichment/SKILL.md) to resolve decision makers first.
- **`hook` signals (when `content` module is enabled):** Hand off to [`08-gtm-content`](../08-gtm-content/SKILL.md).
