---
name: 02-gtm-markets
description: Discover and validate target Segments (ICP slices / PMF wedges) before building lead lists. Score Stage-0 off-X demand (0-100 rubric), define sharp ICP + disqualifiers, run AEO/ACO crawl & citation audits, lock Say/Don't Say rules in the Claims Register (if `claims` enabled), configure Go/No-Go scoreboards & 14-day bets (if `scoreboard` enabled), and mirror Segments live to Homou `/segments`.
---

# Step 02 — Target Segments, Validation & Claims (`02-gtm-markets`)

**Primary Tool:** `gtm_markets` (`gtm markets ...`; what it manages is called a **Segment**, never a "Campaign")  
**Native Homou Companion:** `homou_projects_segments` (`/segments` UI & project scoping), `homou_lists_fields` (segment tags `seg:<slug>`), `homou_knowledge_files` (`standing_answer` claims in Homou Knowledge)  
**Module Tier:** Core (`claims` and `scoreboard` features work when those modules are enabled)

## When to Use
- Right after `01-gtm-setup` on any new project, product line, or positioning angle.
- Before scraping or buying leads: *"Which exact markets have verifiable pull right now, which should be explicitly `ignored`, and what can we truthfully claim?"*
- Weekly review of market verdicts, AEO citation visibility, 14-day bets, and expiring `lesson` entries.

## Inputs & Prerequisites
- A project from `01-gtm-setup` with confirmed offer and proof artifact.
- Public web/search access for dated buyer pain quotes and AEO crawl checks.

## Step-by-Step Workflow

### 1. Define 2–5 Sharp Segments With ICP + Disqualifiers
Never pitch one vague persona. Split the universe into concrete **Segments** tied to a `pipeline_slug`, each with:
- **Firmographics & Trigger:** Industry, company size/stage, technical stack, and the concrete buying trigger.
- **Buying Committee:** Economic buyer (`atl`: CTO, VP Infra, Founder, Partner) vs. internal champion (`btl`: Staff Engineer, Security Lead).
- **Single Low-Friction CTA:** One specific ask matched to buyer seniority (e.g., *"2-min capacity sheet"*, *"15-min teardown"*).
- **Hard Disqualifiers:** Explicit exclusion rules (e.g., `<10 employees`, `agency/reseller`, `consumer-only`, `regulated jurisdiction X`), so that `03-gtm-sourcing` never pollutes the CRM.
- **Status (`active | testing | paused | ignored`):** Only `active` Segments may be written to. Mark a non-viable or low-ACV one `ignored` with a `--reason`, so nobody researches it again.

With a Homou connected, every change to a Segment also shows up in Homou's `/segments`.

### 2. Score Stage-0 Off-X Demand (0–100 Rubric)
Validate real buyer pain **off X/Twitter** (Reddit, Hacker News, GitHub Issues, G2/Capterra reviews, Discord/Slack communities, job descriptions, RFP/tender boards) before writing cold sequences:

| Dimension | Max | Evidence Standard |
| :--- | :-: | :--- |
| **Pain Intensity** | 30 | Verbatim dated quotes describing costly, urgent, unresolved pain (`<= 90` days old) |
| **Budget / WTP Evidence** | 25 | Active spend on incumbents, paid job postings, funded budget, or explicit pricing complaints |
| **Buyer Accessibility** | 25 | Reachable decision makers with verifiable public email/LinkedIn/GitHub presence |
| **Trigger Frequency** | 20 | Repeatable weekly triggers (`repeat_queries`) that surface fresh accounts automatically |

**Decision Thresholds:**
- **75–100 → `test_first` / `validated`** (`status: "active"`): Go on to `03-gtm-sourcing`.
- **55–74 → `test_second`** (`status: "testing"`): Queue behind the top segment; run a small 25-contact probe.
- **35–54 → `interview_first`** (`status: "testing"`): Run 5–10 customer discovery interviews before any outbound sequence.
- **0–34 → `dropped` / `paused`** (`status: "ignored"` with `--reason`): Do not prospect.

*Skeptic Rule:* Mark missing figures `null` / `unknown` (never fabricate `0`). Cite the exact dated URL for every quote.

### 3. Run the AEO / ACO Crawl & Citation Audit (0–100)
For any web-facing product (`aeo_score`), 25 points each:
1. **Crawler Access:** `robots.txt` lets in `GPTBot`, `ClaudeBot`, `PerplexityBot`, `OAI-SearchBot`, and key docs/pricing pages return `200 OK` server-rendered HTML (not behind a login or JS-only shell).
2. **Structured Machine Context:** `/llms.txt`, OpenGraph/JSON-LD (`SoftwareApplication`, `Product`, `FAQPage`), and plain-text pricing/spec tables.
3. **Citation & Comparison Surface:** Factual comparison/benchmark pages that answer the exact `repeat_queries` buyers ask LLMs. With the `seo` module ON, write and track those pages in [`10-gtm-seo`](../10-gtm-seo/SKILL.md).
4. **Live Answer-Engine Recall:** Ask category buying questions across answer engines, record whether your brand is cited accurately, and log hallucinations as `content` hooks (`08-gtm-content`) or `dont_say` clarifications.

### 4. Lock the Claims Register (*If `claims` Module Is Enabled*)
These rules are checked automatically in `06`, `07`, `08` and before anything is staged to Homou:
- **`say` (`S1`, `S2`, ...):** Verified metrics, benchmarks, shipped capabilities with `source_url` and `evidence_grade` (`A` = primary benchmark/public spec, `B` = customer quote/case study, `C` = directional).
- **`dont_say` (`D1`, `D2`, ...):** Forbidden phrases, uncertified compliance/regulatory assertions (`FEDRAMP`, `HIPAA certified`, `SEC-approved`), guaranteed ROI/uptime claims, or unverified competitor attacks — always with a tested `pattern_regex`.
- **`requires_review`:** Tag sensitive claims (`ir`, `legal`, `founder`); a draft that uses one waits for that review.
- **`standing_answer` (`FAQ1`, ...):** Approved, concise answers to recurring buyer objections (copy them to Homou Knowledge with `homou_knowledge_files`).

### 5. Go/No-Go Scoreboard & 14-Day Bets (*If `scoreboard` Module Is Enabled*)
- One explicit **14-day bet** per `test_first` market: hypothesis, **sample floor** (e.g., `>= 50` qualified touches or `>= 10` live conversations before judging), **Pass criteria** (e.g., `>= 4%` positive reply rate or `>= 3` qualified calls), and **Kill/Pivot criteria**.
- Record what you learned as expiring `lesson` claims (`L1`, `--expires-at` in 30–90 days, in ms), so that old lessons do not become dogma.

### 6. Move the Cards on the Board
Most groundwork cards of a new project are done in this skill (`customer`, `interviews`, `positioning`, `competitors`, `keywords`, `demand-signals`, `stats`, `thesis`, `claims`, `website-search`, `website-ai-search`, `first-segment`). After each piece of work, move its card with `gtm setup board.move` and a `--result` that says what was found and where it is. For `demand-signals`, record each dated, linked post, search trend, hashtag size, top short video and account to watch as [`05-gtm-signals`](../05-gtm-signals/SKILL.md), section 5, says (`gtm signals record --kind demand_post`, `gtm seo metrics.record --source search_trends`, or all of a project's research files at once with `gtm setup research.load`), then score the demand here with `demand.record`. `thesis` and `first-segment` are a person's decision: ask, and pass their name as `--signed-off-by`. See `01-gtm-setup`, section 7.

## Commands

No `gtm` command, but a clone of AutoGTM? Write `pnpm gtm` there instead of `gtm`.

```sh
# 1. Create or update a Segment
gtm markets segment.upsert --workspace-id <slug> \
  --slug ai-infra-ctos \
  --name "Series A–C AI Infra CTOs" \
  --pipeline-slug gpu-sales \
  --status active \
  --verdict test_first \
  --icp-summary "CTO / VP Infra at 20-250 person AI labs hitting hyperscaler H200 queues" \
  --icp '{"roles":["CTO","VP Infrastructure"],"pain":"3-week H200 cluster queue","cta":"2-min capacity sheet","disqualifiers":["<10 employees","resellers","consumer gaming"]}' \
  --repeat-queries '["H200 waitlist alternative","bare metal GPU cluster quote","AWS p5 capacity shortage"]'

# 2. Change its status, list Segments
gtm markets segment.set_status --workspace-id <slug> \
  --slug consumer-cloud-gaming \
  --status ignored \
  --reason "Low ACV consumer demand — out of ICP"
gtm markets segment.list --workspace-id <slug> --pipeline-slug gpu-sales
gtm markets segment.list --workspace-id <slug> --include-ignored true

# 3. Record demand & AEO scores
gtm markets demand.record --workspace-id <slug> \
  --slug ai-infra-ctos \
  --demand-score 88 \
  --aeo-score 79 \
  --verdict validated

# 4. Claims Register (Say / Don't Say / Standing Answers / Expiring Lessons)
gtm markets claim.upsert --workspace-id <slug> --code S1 --polarity say \
  --text "Dedicated single-tenant bare-metal H200 clusters provision in under 48 hours." \
  --source-url https://alpha-compute.example/benchmarks --evidence-grade A
gtm markets claim.upsert --workspace-id <slug> --code D1 --polarity dont_say \
  --text "Never claim guaranteed uptime above 99.9%, FEDRAMP certification, or SEC approval." \
  --pattern-regex "(guarantee|guaranteed|fedramp\\s+certified|sec-approved|100% uptime)"
gtm markets claim.list --workspace-id <slug>
gtm markets claim.delete --workspace-id <slug> --code D1

# 5. 14-day Go/No-Go Scoreboard
gtm markets scoreboard.get --workspace-id <slug>
gtm markets scoreboard.set --workspace-id <slug> \
  --scoreboard '{"betName":"14-Day AI Infra Pilots","sampleFloor":50,"targetPositiveReplies":5,"actualPositiveReplies":3,"verdict":"on_track"}'
```

As a tool call every flag is an input with `_` for `-`: `gtm_markets` `{"op": "segment.set_status", "workspace_id": "<slug>", "id": "<seg_id>", "status": "ignored", "reason": "Out of ICP"}`.

## Next Skill Handoff
- **`seo` module enabled:** [`10-gtm-seo`](../10-gtm-seo/SKILL.md) turns each Segment's `repeat_queries` into scored keywords, competitor analysis and pages for the website. Search volume for those queries is evidence for *Trigger Frequency* above.
- [`03-gtm-sourcing`](../03-gtm-sourcing/SKILL.md) once at least one Segment is `active` with roles, pain, CTA and disqualifiers.
