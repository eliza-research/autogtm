---
name: 02-gtm-markets
description: Discover and validate target markets before building lead lists. Define ICP segments, run Stage-0 off-X Demand Checks and AEO/ACO audits, lock Say/Don't Say rules in the Claims Register (if `claims` enabled), and configure Go/No-Go scoreboards & 14-day bets (if `scoreboard` enabled).
---

# Step 02 — Target Markets, Validation & Claims (`02-gtm-markets`)

**Primary Tool:** `gtm_markets` (`gtm markets ...`)  
**Homou Companion:** `homou_lists_fields` (segment tags `seg:<slug>`) + `homou_knowledge_files` (mirror verified `standing_answer` claims into Homou Knowledge so Homou Ask AI stays accurate)  
**Module Tier:** Core (`claims` and `scoreboard` features activate when those modules are enabled; stored in `~/.autogtm/gtm.sqlite` and enforced before Homou staging via `canStageToHomou`)

## When to Use
- Immediately after `01-gtm-setup` on any new project or new offer/angle.
- Before scraping or buying leads — answer *"Which markets actually want this right now, and what can we truthfully claim?"*
- Weekly review of segment verdicts, AEO visibility, 14-day bets, and expiring `LEARNED` lessons.

## Inputs & Prerequisites
- Initialized project from `01-gtm-setup` with a confirmed offer and proof artifact.
- Public web/search access (optional, for Stage-0 demand quotes and AEO crawl checks).

## Step-by-Step Workflow

### 1. Draft 2–5 Sharp Market Segments & Manage Market Lifecycle
Break the addressable universe into concrete, testable segments — never pitch one blurred persona:
- Each segment specifies: `name`, `pipeline_slug`, `icp_summary` / `icp` (buying `roles`, concrete `pain`, `cta`, `disqualifiers`), `status` (`active | testing | paused | ignored`), and `repeat_queries`.
- **Market Lifecycle (`active | testing | paused | ignored`):** Only `active` markets (`marketEligibleForOutreach`) are eligible for outreach drafting/approval. Explicitly mark out-of-ICP or low-ACV markets `ignored` with a `--reason` so neither agents nor teammates waste cycles prospecting them!
- Assign an honest validation verdict (`test_first`, `test_second`, `interview_first`, `validated`, `paused`, `dropped`).

### 2. Run Stage-0 Demand Check & AEO/ACO Audit
Validate real demand BEFORE writing cold sequences:
- **Stage-0 Demand Check:** Collect real, dated off-X buyer pain quotes (Reddit, HN, GitHub Issues, G2/forums, job descriptions) plus comparable launches. Score `demand_score` (`0–100`). If evidence is thin, set verdict to `interview_first` rather than blasting cold email.
- **AEO / ACO Audit (if web-facing):** Check `robots.txt`, structured metadata, answer-engine crawlability, and whether AI assistants accurately cite your offer/category (`aeo_score`).
- **Skeptic Check:** Mark missing numbers `null` / `unknown` (never fabricate `0`). Flag unverified assumptions explicitly.

### 3. Build the Claims Register (*If `claims` Module Is Enabled*)
Create the machine-linted truth boundary enforced automatically by `06-gtm-outreach`, `07-gtm-inbox`, and `08-gtm-content`:
- **`say` claims (`S1`, `S2`, ...):** Verified product facts, benchmarks, shipped metrics with `source_url` and `evidence_grade` (`A`/`B`/`C`).
- **`dont_say` rules (`D1`, `D2`, ...):** Banned phrases, uncertified compliance claims (e.g., `"HIPAA certified"`, `"SEC-approved"`, `"guarantee"`), or competitor traps with a deterministic `pattern_regex`.
- **`requires_review`:** Tag sensitive claims with `ir`, `legal`, or `founder` so drafts citing them hold automatically.
- **Standing Answers (`FAQ1`, ...):** Approved short replies to recurring buyer/community objections.

### 4. Set Go/No-Go Scoreboard & 14-Day Bets (*If `scoreboard` Module Is Enabled*)
- Define objective `pass_criteria`, `stop_criteria`, and `sample_floor` (e.g., `>= 10` conversations or `>= 50` qualified touches before calling a winner) on each `test_first` segment.
- Configure workspace Go/No-Go metrics (e.g., positive reply %, CPL, booked interviews/demos, VIP deposits, pilots).
- Record validated findings as expiring `lesson` entries (`L1`, `expires_at` 30–90 days) so stale advice retires automatically.

## Exact CLI / MCP Tool Calls

```sh
# 1. Create or update a target market segment
pnpm gtm markets segment.upsert --workspace-id <slug> \
  --slug ai-infra-ctos \
  --name "Series A–C AI Infra CTOs" \
  --pipeline-slug gpu-sales \
  --status active \
  --verdict test_first \
  --icp-summary "CTO / VP Infra hitting hyperscaler H200 queues" \
  --icp '{"roles":["CTO","VP Infrastructure"],"pain":"H100 queue wait times","cta":"15-min capacity check","disqualifiers":["<10 employees"]}' \
  --repeat-queries '["H100 waitlist alternative","bare metal GPU cluster quote"]'

# 2. Update market lifecycle status (active | testing | paused | ignored) & list markets
pnpm gtm markets segment.set_status --workspace-id <slug> \
  --slug consumer-cloud-gaming \
  --status ignored \
  --reason "Low ACV consumer demand — out of ICP"

pnpm gtm markets segment.list --workspace-id <slug> --pipeline-slug gpu-sales
pnpm gtm markets segment.list --workspace-id <slug> --include-ignored true

# 3. Record Stage-0 Demand & AEO scores
pnpm gtm markets demand.record --workspace-id <slug> \
  --slug ai-infra-ctos \
  --demand-score 88 \
  --aeo-score 79 \
  --verdict validated

# 4. Manage Claims Register (when `claims` module is enabled)
pnpm gtm markets claim.upsert --workspace-id <slug> --code S1 --polarity say \
  --text "Dedicated bare-metal clusters provision in under 48 hours." \
  --source-url https://yourdomain.com/benchmarks --evidence-grade A

pnpm gtm markets claim.upsert --workspace-id <slug> --code D1 --polarity dont_say \
  --text "Never claim guaranteed uptime SLAs above 99.9% or SEC approval." \
  --pattern-regex "(guarantee|guaranteed|SEC-approved|100% uptime)"

pnpm gtm markets claim.list --workspace-id <slug>
pnpm gtm markets claim.delete --workspace-id <slug> --code D1

# 5. Inspect or update Go/No-Go Scoreboard (when `scoreboard` is enabled)
pnpm gtm markets scoreboard.get --workspace-id <slug>
pnpm gtm markets scoreboard.set --workspace-id <slug> \
  --scoreboard '{"betName":"14-Day AI Infra Pilots","targetReplies":12,"actualReplies":7,"verdict":"on_track"}'
```

**MCP Equivalent (`gtm_markets`):**
- `{"op": "segment.upsert", "workspace_id": "<slug>", "name": "...", "pipeline_slug": "gpu-sales", "status": "active", "icp_summary": "...", "notes": "..."}`
- `{"op": "segment.set_status", "workspace_id": "<slug>", "id": "<seg_id>", "status": "ignored", "reason": "Out of ICP"}`
- `{"op": "segment.list", "workspace_id": "<slug>", "pipeline_slug": "gpu-sales", "include_ignored": false}`
- `{"op": "demand.record", "workspace_id": "<slug>", "slug": "<segment_slug>", "demand_score": 88, "aeo_score": 79, "verdict": "validated"}`
- `{"op": "claim.list", "workspace_id": "<slug>"}` / `{"op": "claim.upsert", ...}` / `{"op": "claim.delete", "workspace_id": "<slug>", "code": "D1"}`
- `{"op": "scoreboard.get", "workspace_id": "<slug>"}` / `{"op": "scoreboard.set", "workspace_id": "<slug>", "scoreboard": {...}}`

## Verification & Exit Criteria
- [ ] At least 1 segment has `verdict: "test_first"` with concrete roles, pain, disqualifiers, and CTA.
- [ ] Demand evidence cites real dated sources (`unknown` explicitly marked where unverified).
- [ ] If `claims` is enabled, every core product/pricing/compliance boundary has explicit `say` and `dont_say` entries with tested regexes.
- [ ] If `scoreboard` is enabled, every active segment has measurable pass/stop thresholds and a review date.

## Next Skill Handoff
- Proceed to [`03-gtm-sourcing`](../03-gtm-sourcing/SKILL.md) to build the canonical organization and contact workbook for your `test_first` segment(s).
