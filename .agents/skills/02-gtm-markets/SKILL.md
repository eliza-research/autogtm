---
name: 02-gtm-markets
description: Discover and validate target Segments (ICP slices / PMF wedges) before building lead lists. Score Stage-0 off-X demand (0-100 rubric), define sharp ICP + disqualifiers, run AEO/ACO crawl & citation audits, lock Say/Don't Say rules in the Claims Register (if `claims` enabled), configure Go/No-Go scoreboards & 14-day bets (if `scoreboard` enabled), and mirror Segments live to Homou `/segments`.
---

# Step 02 — Target Segments, Validation & Claims (`02-gtm-markets`)

**Primary Tool:** `gtm_markets` (`gtm markets ...` — CLI/MCP name kept for backward compatibility; entity is **Segment**)  
**Native Homou Companion:** `homou_projects_segments` (live `/segments` UI & project scoping), `homou_lists_fields` (segment tags `seg:<slug>`), `homou_knowledge_files` (mirror verified `standing_answer` claims into Homou Knowledge)  
**Module Tier:** Core (`claims` and `scoreboard` features activate when those modules are enabled; enforced before Homou staging via `canStageToHomou`)

> **Canonical Hierarchy (`Project → Pipeline → Segment → Automation`):** A **Segment** is a concrete PMF wedge / ICP slice (never called a "Campaign"). **Automations** are outreach runs targeting contacts inside an `active` Segment.

## When to Use
- Immediately after `01-gtm-setup` on any new project, product line, or positioning angle.
- Before scraping or buying leads — answer *"Which exact markets have verifiable pull right now, which should be explicitly `ignored`, and what can we truthfully claim?"*
- Weekly review of market verdicts, AEO citation visibility, 14-day bets, and expiring `lesson` entries.

## Inputs & Prerequisites
- Initialized project from `01-gtm-setup` with confirmed offer and proof artifact.
- Public web/search access for dated Stage-0 buyer pain quotes and AEO crawl checks.

## Step-by-Step Workflow

### 1. Define 2–5 Sharp Segments & Enforce ICP + Disqualifiers
Never pitch one vague persona. Split the universe into concrete **Segments** tied to a `pipeline_slug`, each with:
- **Firmographics & Trigger:** Industry, company size/stage, technical stack, and the concrete buying trigger.
- **Buying Committee:** Economic buyer (`atl`: CTO, VP Infra, Founder, Partner) vs. internal champion (`btl`: Staff Engineer, Security Lead).
- **Single Low-Friction CTA:** One specific ask matched to buyer seniority (e.g., *"2-min capacity sheet"*, *"15-min teardown"*).
- **Hard Disqualifiers:** Explicit exclusion rules (e.g., `<10 employees`, `agency/reseller`, `consumer-only`, `regulated jurisdiction X`) so sourcing (`03-gtm-sourcing`) never pollutes the CRM.
- **Segment Lifecycle (`active | testing | paused | ignored`):**
  - Only `active` Segments pass `marketEligibleForOutreach` and `canStageToHomou`.
  - Mark non-viable or low-ACV Segments `ignored` with an explicit `--reason` so agents and teammates never waste cycles re-discovering them.
- **Live Mirroring to Homou `/segments`:** Whenever `homou_url` is configured on the workspace, `gtm markets segment.upsert` and `segment.set_status` automatically mirror changes live to Homou (`POST /api/segments` and `PATCH /api/segments/:id`), immediately updating Homou's `/segments` UI via SSE!

### 2. Score Stage-0 Off-X Demand (0–100 Rubric)
Validate real buyer pain **off X/Twitter** (Reddit, Hacker News, GitHub Issues, G2/Capterra reviews, Discord/Slack communities, job descriptions, RFP/tender boards) before writing cold sequences:

| Dimension | Max | Evidence Standard |
| :--- | :-: | :--- |
| **Pain Intensity** | 30 | Verbatim dated quotes describing costly, urgent, unresolved pain (`<= 90` days old) |
| **Budget / WTP Evidence** | 25 | Active spend on incumbents, paid job postings, funded budget, or explicit pricing complaints |
| **Buyer Accessibility** | 25 | Reachable decision makers with verifiable public email/LinkedIn/GitHub presence |
| **Trigger Frequency** | 20 | Repeatable weekly triggers (`repeat_queries`) that surface fresh accounts automatically |

**Decision Thresholds:**
- **75–100 → `test_first` / `validated`** (`status: "active"`): Immediately advance to `03-gtm-sourcing`.
- **55–74 → `test_second`** (`status: "testing"`): Queue behind top segment; run small 25-contact probe.
- **35–54 → `interview_first`** (`status: "testing"`): Run 5–10 customer discovery interviews before any outbound sequence.
- **0–34 → `dropped` / `paused`** (`status: "ignored"` with `--reason`): Do not prospect.

*Skeptic Rule:* Mark missing figures `null` / `unknown` (never fabricate `0`). Cite exact dated URLs for every quote.

### 3. Run AEO / ACO Crawl & Citation Audit (0–100)
For any web-facing product, verify Answer-Engine & Agentic-Commerce discoverability (`aeo_score`):
1. **Crawler Access (25 pts):** Inspect `robots.txt` for `GPTBot`, `ClaudeBot`, `PerplexityBot`, `OAI-SearchBot`, and confirm key docs/pricing pages return `200 OK` server-rendered HTML (not blocked behind login/JS-only shells).
2. **Structured Machine Context (25 pts):** Check `/llms.txt`, OpenGraph/JSON-LD (`SoftwareApplication`, `Product`, `FAQPage`), and crisp plain-text pricing/spec tables.
3. **Citation & Comparison Surface (25 pts):** Publish factual comparison/benchmark pages answering the exact `repeat_queries` buyers ask LLMs.
4. **Live Answer-Engine Recall (25 pts):** Query category buying questions across answer engines; record whether your brand is cited accurately and log any hallucinations as `content` hooks (`08-gtm-content`) or `dont_say` clarifications.

### 4. Lock the Claims Register (*If `claims` Module Is Enabled*)
Build the deterministic truth boundary enforced automatically in `06-gtm-outreach`, `07-gtm-inbox`, `08-gtm-content`, and `canStageToHomou`:
- **`say` (`S1`, `S2`, ...):** Verified metrics, benchmarks, shipped capabilities with `source_url` and `evidence_grade` (`A` = primary benchmark/public spec, `B` = customer quote/case study, `C` = directional).
- **`dont_say` (`D1`, `D2`, ...):** Forbidden phrases, uncertified compliance/regulatory assertions (`FEDRAMP`, `HIPAA certified`, `SEC-approved`), guaranteed ROI/uptime claims, or unverified competitor attacks — always attach a tested `pattern_regex`.
- **`requires_review`:** Tag sensitive claims (`ir`, `legal`, `founder`) so any draft referencing them holds for specialist review.
- **`standing_answer` (`FAQ1`, ...):** Approved, concise responses to recurring buyer objections (mirrored to Homou Knowledge via `homou_knowledge_files`).

### 5. Configure Go/No-Go Scoreboard & 14-Day Bet Discipline (*If `scoreboard` Module Is Enabled*)
- Lock an explicit **14-day bet** per `test_first` market: hypothesis, **sample floor** (e.g., `>= 50` qualified touches or `>= 10` live conversations before judging), **Pass criteria** (e.g., `>= 4%` positive reply rate or `>= 3` qualified calls), and **Kill/Pivot criteria**.
- Record validated market learnings as expiring `lesson` claims (`L1`, `expires_at` 30–90 days) so stale heuristics expire instead of becoming dogma.

## Exact CLI / MCP Tool Calls

```sh
# 1. Create or update a target Segment (mirrors live to Homou /api/segments when connected!)
pnpm gtm markets segment.upsert --workspace-id <slug> \
  --slug ai-infra-ctos \
  --name "Series A–C AI Infra CTOs" \
  --pipeline-slug gpu-sales \
  --status active \
  --verdict test_first \
  --icp-summary "CTO / VP Infra at 20-250 person AI labs hitting hyperscaler H200 queues" \
  --icp '{"roles":["CTO","VP Infrastructure"],"pain":"3-week H200 cluster queue","cta":"2-min capacity sheet","disqualifiers":["<10 employees","resellers","consumer gaming"]}' \
  --repeat-queries '["H200 waitlist alternative","bare metal GPU cluster quote","AWS p5 capacity shortage"]'

# 2. Change Segment lifecycle status (mirrors live to Homou PATCH /api/segments/:id!)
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

# 4. Manage Claims Register (Say / Don't Say / Standing Answers / Expiring Lessons)
pnpm gtm markets claim.upsert --workspace-id <slug> --code S1 --polarity say \
  --text "Dedicated single-tenant bare-metal H200 clusters provision in under 48 hours." \
  --source-url https://alphacompute.ai/benchmarks --evidence-grade A

pnpm gtm markets claim.upsert --workspace-id <slug> --code D1 --polarity dont_say \
  --text "Never claim guaranteed uptime above 99.9%, FEDRAMP certification, or SEC approval." \
  --pattern-regex "(guarantee|guaranteed|fedramp\\s+certified|sec-approved|100% uptime)"

pnpm gtm markets claim.list --workspace-id <slug>
pnpm gtm markets claim.delete --workspace-id <slug> --code D1

# 5. Inspect or update 14-day Go/No-Go Scoreboard
pnpm gtm markets scoreboard.get --workspace-id <slug>
pnpm gtm markets scoreboard.set --workspace-id <slug> \
  --scoreboard '{"betName":"14-Day AI Infra Pilots","sampleFloor":50,"targetPositiveReplies":5,"actualPositiveReplies":3,"verdict":"on_track"}'
```

**MCP Equivalent (`gtm_markets`):**
- `{"op": "segment.upsert", "workspace_id": "<slug>", "name": "...", "pipeline_slug": "gpu-sales", "status": "active", "icp_summary": "...", "notes": "..."}`
- `{"op": "segment.set_status", "workspace_id": "<slug>", "id": "<seg_id>", "status": "ignored", "reason": "Out of ICP"}`
- `{"op": "segment.list", "workspace_id": "<slug>", "pipeline_slug": "gpu-sales", "include_ignored": false}`
- `{"op": "demand.record", "workspace_id": "<slug>", "slug": "<segment_slug>", "demand_score": 88, "aeo_score": 79, "verdict": "validated"}`
- `{"op": "claim.list" | "claim.upsert" | "claim.delete", "workspace_id": "<slug>", ...}`
- `{"op": "scoreboard.get" | "scoreboard.set", "workspace_id": "<slug>", ...}`

## Verification & Exit Criteria
- [ ] At least 1 Segment has `status: "active"` and `verdict: "test_first"` (or `"validated"`) with concrete ATL/BTL roles, pain, CTA, and disqualifiers.
- [ ] Stage-0 `demand_score` cites real dated off-X sources (`unknown` marked honestly where unverified); `aeo_score` audited for web-facing offers.
- [ ] Segment statuses are mirrored cleanly to Homou `/segments` (non-viable Segments marked `ignored` with explicit reasons).
- [ ] If `claims` is ON, every compliance/pricing/proof boundary has active `say` and `dont_say` rules with tested regexes.
- [ ] If `scoreboard` is ON, active Segments have measurable 14-day Pass/Kill thresholds and sample floors.

## Next Skill Handoff
- Proceed to [`03-gtm-sourcing`](../03-gtm-sourcing/SKILL.md) to build the deduplicated canonical company, contact, and multi-pipeline workbook for your `active` Segment(s).
