---
name: 03-gtm-sourcing
description: Build and maintain the canonical CRM and Clay-style workbook (`orgs`, `contacts`, `pipeline_entries`). Source target organizations and decision makers, run diff-aware CSV/JSON/Markdown imports, manage multi-pipeline participation, inspect typed holds, and enforce global suppressions.
---

# Step 03 — Sourcing, Canonical CRM & Workbooks (`03-gtm-sourcing`)

**Primary Tool:** `gtm_crm` (`gtm crm ...`) + native Homou MCP (`homou_companies`, `homou_contacts`, `homou_deals`, `homou_lists_fields`)  
**Module Tier:** Core (`multi_pipeline` and `events` fields activate when those modules are enabled)

> **Homou Canonical CRM Architecture:** Homou (`~/.homou/profiles/<slug>/crm.db`) is the canonical store for Companies, Contacts, Opportunities, Smart Lists, Custom Fields, and Duplicate Merging. AutoGTM's thin sidecar (`~/.autogtm/gtm.sqlite`) stores deterministic `entity_links` (`workspace_id`, `local_kind`, `local_key`, `homou_table`, `homou_id`), `fts_gtm` search, and cross-venture `suppressions`. When `homou_url` is configured, `gtm_crm` delegates live reads/writes directly to Homou via `HomouBridge` — and never puts `inferred_only` emails into Homou's primary `contacts.email` field!

## When to Use
- Building target account and contact lists for a validated `test_first` segment from `02-gtm-markets`.
- Importing or syncing existing CSV, JSON, or Markdown lists without duplicating records or leaving stale ghosts behind.
- Creating Clay-style filtered workbook views, custom columns, pipeline stages, or event/CfP/grant deadlines.
- Searching the local CRM (`unicode61` FTS5), merging duplicate orgs, or adding global `suppressions`.

## Inputs & Prerequisites
- At least one active segment from `02-gtm-markets` with clear ICP and disqualifiers.
- Source lists (directories, GitHub repos, job boards, Luma/event rosters, investor lists, or local CSV/JSON files).

## Step-by-Step Workflow

### 1. Source Strictly Inside the Active Segment
Gather candidate organizations and people matching the segment's ICP and immediately discard disqualifiers:
- Normalize every organization's `canonical_domain` (lowercase, strip `https://`, `www.`, and path) so duplicates merge automatically into **one canonical `orgs` row**.
- Record provenance in `sources_json` (`url`, `supports`, `observed_at`, `evidence_grade`).

### 2. Import Cleanly (Diff-Aware Bulk Upsert)
Use `gtm_crm` bulk import for CSV, JSON, or Markdown tables:
- **Upsert by canonical key:** Matches `orgs` by `canonical_domain` and `contacts` by `email` or `linkedin_url`/`x_handle`.
- **Write-to-empty by default:** Never clobber human-verified fields during re-imports.
- **Clean stale handling:** Pass `--reconcile-missing park` (or `delete`) when re-importing an authoritative list so removed targets are cleanly parked instead of lingering forever.
- **Suppression check on ingest:** Any email, handle, phone, or domain present in `suppressions` is immediately tagged `readiness: "fenced"`, `restriction: "do_not_contact"`.

### 3. Attach Pipeline Entries (Including Multi-Pipeline Orgs)
Link each sourced org/contact to a `pipeline_entries` row referencing a `pipeline_slug` from `workspaces.modules_json`:
- If `multi_pipeline` is enabled, **never duplicate the organization** — attach multiple `pipeline_entries` (e.g., `gpu-sales` + `capital` + `events-2027`) to the exact same `org_id`.
- If `events` is enabled, populate `deadline_at`, `eligibility_verdict` (`go`/`conditional`/`no_go`), and `next_action_on`.

### 4. Use Graduated Readiness & Typed Holds (Never Hard Freshness Cliffs)
Never throw away valid contacts just because an email is missing or a source is >30 days old:
- Assign exact `readiness`: `unverified`, `needs_email`, `needs_fresh_check`, `held`, or `ready`.
- Attach explicit typed `holds_json` codes: e.g., `["find_email"]`, `["validate_catch_all"]`, `["stale_source"]`, `["needs_ir_review"]`, `["conflict_check"]`.
- Save reusable Clay-style workbook views (`gtm crm view save`) filtering by segment, readiness, hold code, score, or pipeline stage.

## Exact CLI / MCP Tool Calls

```sh
# 1. Diff-aware JSON import (deduplicates orgs by domain & contacts by email)
pnpm gtm crm import.json --workspace-id <slug> \
  --items '[{"org_name":"Acme AI","domain":"acme-ai.io","contact_name":"Dana Rivera","email":"dana@acme-ai.io","pipeline_slug":"gpu-sales","stage":"qualified"}]'

# 2. Upsert a canonical org + contact + pipeline entry directly
pnpm gtm crm org.upsert --workspace-id <slug> --domain acme-ai.io --name "Acme AI" --size-band "51-200" \
  --custom '{"gpu_stack":"H200","cloud":"AWS"}'

pnpm gtm crm contact.upsert --workspace-id <slug> --org-id <org_id> \
  --name "Dana Rivera" --title "VP Infrastructure" --role buyer --line-level atl \
  --linkedin-url "https://linkedin.com/in/danarivera" --readiness needs_email --holds '["find_email"]'

pnpm gtm crm entry.upsert --workspace-id <slug> --org-id <org_id> --contact-id <contact_id> \
  --pipeline-slug gpu-sales --segment-id <segment_id> \
  --title "Acme AI — Bare-Metal Cluster" --stage research --priority P1 --score 84

# 3. Advance deal stage directly by entry id or org_id + pipeline_slug
pnpm gtm crm entry.set_stage --workspace-id <slug> --org-id <org_id> --pipeline-slug gpu-sales --stage meeting

# 4. Fast SQL-filtered + FTS5-searched + paginated workbook query
pnpm gtm crm workbook.query --workspace-id <slug> \
  --pipeline-slug gpu-sales \
  --readiness ready \
  --stage qualified \
  --q "Acme" \
  --page 1 \
  --limit 50

# 5. List orgs/contacts (optionally scoped by track) & run FTS5 search
pnpm gtm crm org.list --workspace-id <slug> --pipeline-slug gpu-sales --limit 50
pnpm gtm crm org.get --workspace-id <slug> --domain acme-ai.io
pnpm gtm crm contact.list --workspace-id <slug> --pipeline-slug gpu-sales --readiness ready
pnpm gtm crm search --workspace-id <slug> --query "bare metal" --limit 25

# 6. Add a sticky global STOP suppression (via gtm_inbox stop.add)
pnpm gtm inbox stop.add --workspace-id <slug> --kind domain --target competitor.com --reason competitor_conflict
```

**MCP Equivalent (`gtm_crm`):**
- `{"op": "import.json", "workspace_id": "<slug>", "items": [...]}`
- `{"op": "org.upsert" | "org.list" | "org.get", "workspace_id": "<slug>", ...}`
- `{"op": "contact.upsert" | "contact.list" | "contact.get", "workspace_id": "<slug>", ...}`
- `{"op": "entry.upsert" | "entry.set_stage" | "entry.advance", "workspace_id": "<slug>", ...}`
- `{"op": "workbook.query", "workspace_id": "<slug>", "pipeline_slug": "gpu-sales", "segment_id": "...", "readiness": "ready", "stage": "qualified", "q": "...", "page": 1, "limit": 50}`
- `{"op": "search", "workspace_id": "<slug>", "query": "..."}`

## Verification & Exit Criteria
- [ ] Every target org has a normalized `canonical_domain` (zero duplicate domains in the workspace).
- [ ] Every imported contact has an explicit `readiness` state and typed `holds_json` (no silently dropped rows).
- [ ] Zero suppressed domains/emails are marked `ready`.
- [ ] Pipeline entries link cleanly to valid `pipeline_slug` values defined in `workspaces.modules_json`.

## Next Skill Handoff
- Proceed to [`04-gtm-enrichment`](../04-gtm-enrichment/SKILL.md) to clear `find_email`, `validate_catch_all`, and `stale_source` holds using the `$0`-first enrichment waterfall.
