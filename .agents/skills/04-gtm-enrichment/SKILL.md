---
name: 04-gtm-enrichment
description: Execute AutoGTM v2's free-first waterfall enrichment (`0_cache → 1_repo_csv → 2_public_dns_mx → 3_agent_research → 4_byok_api`). Verify emails/MX/catch-all status, tag ATL/BTL decision makers, write concise account dossiers, and enforce mandatory `$` cost previews before any paid BYOK API call.
---

# Step 04 — Free-First Waterfall Enrichment (`04-gtm-enrichment`)

**Primary Tool:** `gtm_enrich` (`gtm enrich ...`) + native Homou MCP (`homou_contacts`, `homou_tasks_notes`, `homou_mailboxes`)  
**Module Tier:** Core (Always On — provenance, cost ledger, and typed holds `find_email`, `validate_catch_all`, `stale_source` live in `~/.autogtm/gtm.sqlite` `enrichment_runs`, while verified fields and pinned dossiers write back to Homou via `HomouBridge`)

## When to Use
- Clearing `needs_email`, `needs_fresh_check`, `find_email`, `validate_catch_all`, or `stale_source` holds from `03-gtm-sourcing`.
- Verifying email deliverability (syntax, MX records, catch-all detection) before drafting outreach.
- Researching 1–3 decision makers per org (`atl` executives vs `btl` champions) and writing concise `orgs.dossier_md` summaries.

## Inputs & Prerequisites
- Sourced `orgs` and `contacts` in `gtm_crm`.
- Zero API keys required for Tiers 0–3 (`$0`). Optional BYOK keys (`APOLLO_API_KEY`, `HUNTER_API_KEY`, `PDL_API_KEY`, `EXA_API_KEY`, `FIRECRAWL_API_KEY`) stored strictly in OS Keychain / `.env.local` for Tier 4 gap-fill only.

## Step-by-Step Workflow

### 1. Enforce the 5-Tier Free-First Waterfall Order
Always execute tiers strictly in ascending cost order and stop as soon as required fields are verified:
- **Tier 0 (`0_cache` — `$0`):** Check local `enrichment_runs` cache and existing org/contact records.
- **Tier 1 (`1_repo_csv` — `$0`):** Match against already-imported local CSV/JSON target bundles.
- **Tier 2 (`2_public_dns_mx` — `$0`):** Public website/about/team pages, GitHub/LinkedIn/X public links, DNS MX lookup, catch-all detection, and domain email pattern inference (`email_status: "inferred_only"` — never falsely labeled verified!).
- **Tier 3 (`3_agent_research` — `$0`):** Local agent web/doc synthesis ("Claygent-style") filling structured `custom_json` columns and writing a crisp 5-bullet `dossier_md` citing exact URLs. Store raw fetched HTML/PDFs in `~/.autogtm/blobs/<sha256>` (never dump raw HTML files into the repo or SQLite!).
- **Tier 4 (`4_byok_api` — Paid, Budget-Capped):** Only invoke Apollo, Hunter, PDL, Prospeo, Findymail, or Exa for contacts **still missing required fields** after Tiers 0–3.

### 2. Mandatory Dry-Run Cost Preview Before Any Paid Call
**Hard Rule:** Never execute Tier 4 (`4_byok_api`) without first running `preview` and receiving human confirmation if `estimated_cost_cents > 0`:
- Preview prints exact target count, provider mix, estimated credits, and `estimated_cost_cents`.
- Enforce `--budget-cap-cents` (defaults to `0` unless explicitly raised by the operator). If `estimated_cost_cents > budgetCapCents`, abort cleanly with `status: "budget_capped"`.

### 3. Write-to-Empty Merge & Readiness Promotion
- Default merge policy is **`write-to-empty` (`overwrite: false`)**: never overwrite a human-verified email, title, or phone.
- Tag every decision maker with `line_level`:
  - `atl` (Above-the-Line: Founder, C-suite, VP, Director, Hiring Manager, Partner)
  - `btl` (Below-the-Line: Staff Engineer, Lead, Ops Manager, Champion)
- Promote `readiness` to `ready` **only** when:
  - Target is NOT in `suppressions` and `restriction == 'none'`.
  - Channel address is valid (`email_status IN ('published', 'vendor_verified')` for cold email, OR verified social handle for DM channels).
  - Blocking holds (`find_email`, `validate_catch_all`, `needs_ir_review`) are cleared.
- Every tier hit/miss logs an immutable audit row in `enrichment_runs` with `cost_cents`, `provenance_url`, and `raw_artifact_sha256`.

## Exact CLI / MCP Tool Calls

```sh
# 1. Run $0-only free tiers (Cache | RepoCsv | PublicDnsMx | AgentResearch)
pnpm gtm enrich run --workspace-id <slug> \
  --tier PublicDnsMx \
  --provider public_dns_mx \
  --contact-id <contact_id> \
  --fields '{"email":"dana@acme-ai.io","email_status":"published"}'

pnpm gtm enrich run --workspace-id <slug> \
  --tier AgentResearch \
  --provider agent_research \
  --org-id <org_id> \
  --contact-id <contact_id> \
  --provenance-url "https://acme-ai.io/team" \
  --fields '{"email":"dana@acme-ai.io"}'

# 2. Preview exact paid Tier 4 (ByokApi) cost (mandatory before spending!)
pnpm gtm enrich preview --workspace-id <slug> \
  --tier ByokApi \
  --provider hunter \
  --count 25 \
  --free-exhausted true \
  --budget-cap-cents 500

# 3. Execute Tier 4 gap-fill ONLY after human approves the previewed cost
pnpm gtm enrich run --workspace-id <slug> \
  --tier ByokApi \
  --provider hunter \
  --contact-id <contact_id> \
  --free-exhausted true \
  --previewed true \
  --budget-cap-cents 500 \
  --fields '{"email":"dana@acme-ai.io","email_status":"vendor_verified","catch_all":false}'

# 4. List enrichment runs and cumulative spend
pnpm gtm enrich list --workspace-id <slug>
```

**MCP Equivalent (`gtm_enrich`):**
- `{"op": "preview", "workspace_id": "<slug>", "tier": "ByokApi", "provider": "hunter", "count": 25, "free_exhausted": true, "budget_cap_cents": 500}`
- `{"op": "run", "workspace_id": "<slug>", "tier": "PublicDnsMx" | "AgentResearch" | "ByokApi", "provider": "...", "contact_id": "...", "free_exhausted": true, "previewed": true, "fields": {...}}`
- `{"op": "list", "workspace_id": "<slug>"}`

## Verification & Exit Criteria
- [ ] All `$0` tiers (`0_cache → 3_agent_research`) ran before any paid BYOK lookup.
- [ ] Any Tier 4 spend was preceded by a cost preview and stayed `<= budgetCapCents`.
- [ ] Contacts promoted to `readiness: "ready"` have verified channel addresses, `line_level` (`atl`/`btl`), zero blocking holds, and zero suppression hits.
- [ ] Raw scrape artifacts are hashed in `~/.autogtm/blobs/` — zero raw HTML files left in the workspace repo.
- [ ] Every `enrichment_runs` record preserves source provenance and exact `cost_cents`.

## Next Skill Handoff
- **If `signals` or `events` module is enabled:** Hand off to [`05-gtm-signals`](../05-gtm-signals/SKILL.md) to attach live intent triggers and deadlines before drafting outreach.
- **If `signals` is disabled (direct cohort outreach):** Hand off directly to [`06-gtm-outreach`](../06-gtm-outreach/SKILL.md).
