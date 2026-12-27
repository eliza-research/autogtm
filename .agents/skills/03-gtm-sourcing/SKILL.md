---
name: 03-gtm-sourcing
description: Build and maintain the canonical Homou-backed CRM and Clay-style workbook (`companies`, `contacts`, `opportunities`, `smart_lists`). Source target organizations across web/GitHub/directories/events, enforce domain/email deduplication, tag ATL/BTL decision makers, map multi-pipeline participation with `projectId` + `segmentId`, inspect typed holds, and enforce global suppressions.
---

# Step 03 — Sourcing, Canonical CRM & Multi-Pipeline Workbooks (`03-gtm-sourcing`)

**Primary Tool:** `gtm_crm` (`gtm crm ...`) + native Homou MCP (`homou_companies`, `homou_contacts`, `homou_deals`, `homou_projects_segments`, `homou_lists_fields`)  
**Module Tier:** Core (`multi_pipeline` and `events` fields activate when those modules are enabled)

> **Homou Canonical CRM Architecture (`Project → Pipeline → Segment → Automation`):** Homou (`crm.db`) is the canonical store for `projects`, `pipelines`, `segments`, `companies`, `contacts`, `opportunities`, `smart_lists`, `custom_fields`, and duplicate merging. AutoGTM's thin sidecar (`~/.autogtm/gtm.sqlite`) maintains deterministic `entity_links`, `fts_gtm` full-text search, and cross-venture SHA-256 `suppressions`. When `homou_url` is configured, `gtm_crm` delegates live reads/writes directly to Homou via `HomouBridge` with automatic `projectId` and `segmentId` scoping — and NEVER writes `inferred_only` emails into Homou's primary `contacts.email` field!

## When to Use
- Building target account and decision-maker lists for an `active` market from `02-gtm-markets`.
- Sourcing from web directories, GitHub orgs/stargazers, job boards, Luma/event speaker & attendee rosters, YC/investor portfolios, or local CSV/JSON files.
- Running diff-aware bulk imports without duplicating organizations or clobbering human-verified fields.
- Mapping one canonical company across multiple campaign tracks (`pipelines`) and saving reusable Homou Smart Lists.

## Inputs & Prerequisites
- At least one `active` market segment from `02-gtm-markets` with explicit ICP and hard disqualifiers.
- Project linked to Homou via `gtm homou bootstrap` (optional — degrades cleanly offline to `entity_links` in `gtm.sqlite`).

## Step-by-Step Workflow

### 1. Source Across High-Signal Channels (Strictly Inside Active Market ICP)
Match every candidate against the active market's ICP and drop disqualifiers immediately:
- **Web Directories & Ecosystems:** YC directory, Product Hunt, G2 category leaders, cloud marketplaces, partner ecosystems, local/vertical registries.
- **GitHub & Developer Ecosystems:** Repo contributors/maintainers, org members, issue reporters hitting incumbent limits, enterprise stars.
- **Events, CfPs & Communities:** Conference speaker/sponsor lists, Luma/Meetup rosters, grant recipient lists (tag deadlines when `events` is ON).
- **Hiring & Funding Feeds:** Companies actively hiring for the exact problem space or recently funded (`Series A–C`).
- Record provenance (`source_url`, `observed_at`, `evidence_grade`) on every sourced account so downstream copy never hallucinates context.

### 2. Enforce Deterministic Deduplication & Write-to-Empty Imports
- **Organizations (`companies`):** Normalize `canonical_domain` (lowercase, strip `https://`, `www.`, trailing paths/queries). One domain = **one canonical company record** inside the project.
- **Contacts (`contacts`):** Match by lowercase `email` first, then `(name + org_id)`. Use Homou `homou_contacts` (`find_duplicates` / `merge`) to collapse legacy dupes cleanly.
- **Write-to-Empty Default:** `import.json` fills empty fields and leaves known ones, and existing deals, as they are. Pass `"overwrite": true` to replace them. An item's `title` is the person's job title; name the deal with `deal_title` (default: the company name).
- **Sticky Global `STOP` Check on Ingest:** Any email, domain, handle, or phone matching `suppressions` is immediately tagged `readiness: "fenced"`, `restriction: "do_not_contact"` (and `dnd: { all: true, email: true }` in Homou).

### 3. Tag ATL vs. BTL Decision Makers (Max 2–3 Contacts per Org per Wave)
Avoid spray-and-pray contact dumps. Select 1–3 high-leverage people per account and tag `line_level`:
- **`atl` (Above-the-Line — Economic Buyer / Budget Owner):** Founder, CEO, CTO, VP Engineering/Infra, Head of Security, Managing Partner, Hiring Manager. Pitch business outcomes, speed, and risk reduction.
- **`btl` (Below-the-Line — Technical Champion / Evaluator):** Staff Engineer, Principal Architect, DevOps/Infra Lead, Security Researcher, Operations Manager. Pitch technical proof, benchmarks, and frictionless evaluation.

### 4. Map Multi-Pipeline Participation & Homou Smart Lists
- **One Canonical Company, Multiple Pipelines:** If `multi_pipeline` is ON, attach separate opportunities/entries (`gpu-sales`, `capital`, `events`) to the **same** `companyId` — never create duplicate companies for separate pipelines.
- **Scope with `projectId` + `segmentId`:** Pass `homou_project_id` (automatic after `gtm homou bootstrap`) and `segment_id` so records appear cleanly under the right Project and Segment in Homou's UI (`/segments`).
- **Save Smart Lists (`homou_lists_fields`):** Create reusable Homou Smart Lists (e.g., `Track: gpu-sales`, `Ready ATL Buyers`, `Needs Email Hold`) using structured `filters: { match: "all", conditions: [...] }`.

### 5. Use Graduated Readiness & Typed Holds (Never Hard Freshness Cliffs)
Keep valid prospects visible with explicit next-step states instead of deleting them:
- `readiness`: `unverified` | `needs_email` | `needs_fresh_check` | `held` | `ready` | `replied` | `fenced`.
- Typed `holds`: `find_email`, `validate_catch_all`, `stale_source`, `needs_ir_review`, `conflict_check`.

## Exact CLI / MCP Tool Calls

```sh
# 1. Diff-aware bulk JSON import (dedupes by domain/email, scopes to workspace & Homou project)
pnpm gtm crm import.json --workspace-id <slug> \
  --items '[{"org_name":"Acme AI","domain":"acme-ai.io","contact_name":"Dana Rivera","email":"dana@acme-ai.io","pipeline_slug":"gpu-sales","stage":"qualified"}]'

# 2. Upsert canonical org + ATL/BTL contact + multi-pipeline opportunity (with segment_id)
pnpm gtm crm org.upsert --workspace-id <slug> \
  --domain acme-ai.io --name "Acme AI" --location "San Francisco" --segment-id <segment_slug_or_homou_id>

pnpm gtm crm contact.upsert --workspace-id <slug> --org-id <org_id> --segment-id <segment_slug_or_homou_id> \
  --name "Dana Rivera" --title "VP Infrastructure" --role buyer --line-level atl \
  --linkedin-url "https://linkedin.com/in/danarivera" --readiness needs_email --holds '["find_email"]'

pnpm gtm crm entry.upsert --workspace-id <slug> --org-id <org_id> --contact-id <contact_id> \
  --pipeline-slug gpu-sales --segment-id <segment_slug_or_homou_id> \
  --title "Acme AI — Bare-Metal Cluster" --stage research --priority P1 --score 84 --value-cents 24000000

# 3. Advance deal stage cleanly
pnpm gtm crm entry.set_stage --workspace-id <slug> --org-id <org_id> --pipeline-slug gpu-sales --stage meeting

# 4. Paginated Clay-style workbook query & FTS5 search
pnpm gtm crm workbook.query --workspace-id <slug> \
  --pipeline-slug gpu-sales --readiness ready --stage qualified --q "Acme" --page 1 --limit 50

pnpm gtm crm org.list --workspace-id <slug> --segment-id <segment_slug_or_homou_id> --limit 50
pnpm gtm crm contact.list --workspace-id <slug> --readiness needs_email
pnpm gtm crm search --workspace-id <slug> --query "bare metal" --limit 25

# 5. Fence a competitor or excluded domain globally (mirrors to Homou blocklist)
pnpm gtm inbox stop.add --workspace-id <slug> --kind domain --target competitor.com --reason competitor_conflict
```

**MCP Equivalent (`gtm_crm` + `homou_companies` / `homou_contacts` / `homou_deals` / `homou_lists_fields`):**
- `{"op": "import.json", "workspace_id": "<slug>", "items": [...]}`
- `{"op": "org.upsert" | "org.list" | "org.get", "workspace_id": "<slug>", "segment_id": "...", ...}`
- `{"op": "contact.upsert" | "contact.list" | "contact.get", "workspace_id": "<slug>", "segment_id": "...", ...}`
- `{"op": "entry.upsert" | "entry.set_stage", "workspace_id": "<slug>", ...}`
- `{"op": "workbook.query", "workspace_id": "<slug>", "pipeline_slug": "gpu-sales", "readiness": "ready", "page": 1, "limit": 50}`
- `{"op": "search", "workspace_id": "<slug>", "query": "..."}`

## Verification & Exit Criteria
- [ ] Every sourced company has a normalized `canonical_domain` (zero duplicate domains in the project) and valid `projectId` / `segmentId`.
- [ ] Every decision maker is tagged `atl` or `btl` with an explicit `readiness` state and typed `holds`.
- [ ] Zero suppressed domains, emails, or handles are marked `ready`.
- [ ] Multi-track companies share ONE canonical org linked across multiple pipeline opportunities.

## Next Skill Handoff
- Proceed to [`04-gtm-enrichment`](../04-gtm-enrichment/SKILL.md) to resolve missing emails, verify MX/catch-all status, and pin 5-bullet account dossiers using the `$0`-first waterfall.
