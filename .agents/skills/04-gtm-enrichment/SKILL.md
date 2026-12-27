---
name: 04-gtm-enrichment
description: Execute AutoGTM v2's complete $0-first waterfall enrichment (`0_cache → 1_repo_csv → 2_public_dns_mx → 3_agent_research → 4_byok_api`). Enforce exact email verification & catch-all rules, never put `inferred_only` emails in Homou primary `contacts.email`, require mandatory `$` cost previews + budget caps before any paid BYOK call, and pin concise account dossiers as Homou notes.
---

# Step 04 — Free-First Waterfall Enrichment & Account Dossiers (`04-gtm-enrichment`)

**Primary Tool:** `gtm_enrich` (`gtm enrich ...`) + native Homou MCP (`homou_contacts`, `homou_tasks_notes`, `homou_mailboxes`)  
**Module Tier:** Core (Always On — provenance, spend ledger, and typed holds live in `~/.autogtm/gtm.sqlite` `enrichment_runs`; verified contact fields and pinned account dossiers write back to Homou via `HomouBridge`)

## When to Use
- Clearing `needs_email`, `needs_fresh_check`, `find_email`, `validate_catch_all`, or `stale_source` holds from `03-gtm-sourcing`.
- Verifying email deliverability (syntax, DNS MX records, catch-all detection) before drafting cold email.
- Identifying 1–3 ATL/BTL decision makers per target account and pinning concise, evidence-backed dossiers on Homou company records.

## Inputs & Prerequisites
- Sourced companies and contacts in `gtm_crm` / Homou.
- **Zero API keys required for Tiers 0–3 (`$0`).** Optional BYOK keys (`APOLLO_API_KEY`, `HUNTER_API_KEY`, `PDL_API_KEY`, `PROSPEO_API_KEY`, `EXA_API_KEY`, `FIRECRAWL_API_KEY`) live strictly in `~/.autogtm/secrets.enc` / OS Keychain / `.env.local` for Tier 4 gap-fill only.

## Step-by-Step Workflow

### 1. Execute the 5-Tier `$0`-First Waterfall Strictly in Order
Never skip ahead to paid APIs. Stop as soon as the required channel field is verified:

| Tier | Enum / Name | Cost | Data Sources & Exit Rule |
| :-: | :--- | :-: | :--- |
| **0** | `Cache` (`0_cache`) | `$0` | Check prior `enrichment_runs`, local `entity_links`, and existing Homou records first. |
| **1** | `RepoCsv` (`1_repo_csv`) | `$0` | Cross-reference already-imported local CSV/JSON target bundles or partner exports. |
| **2** | `PublicDnsMx` (`2_public_dns_mx`) | `$0` | Inspect public `/about`, `/team`, `/security`, GitHub commits/profiles, docs, DNS MX/SPF records, catch-all probing, and domain email pattern discovery. |
| **3** | `AgentResearch` (`3_agent_research`) | `$0` | Local agent synthesis ("Claygent-style") extracting structured custom columns (`gpu_stack`, `cloud`, `hiring_count`) and writing a crisp 5-bullet dossier with exact source URLs. Store raw fetched HTML/PDFs in `~/.autogtm/blobs/<sha256>` (never inside Git or SQLite!). |
| **4** | `ByokApi` (`4_byok_api`) | Paid | Gap-fill ONLY for contacts still missing verified addresses after Tiers 0–3 (`free_exhausted: true`), strictly after `preview` and within `budgetCapCents`. |

### 2. Enforce Exact Email Verification & Catch-All Rules
Treat email provenance rigorously to protect sender domain reputation:
- **`published`:** Email appears verbatim on a public webpage, GitHub commit/profile, paper, or directory. Eligible for Homou primary `contacts.email` and `readiness: "ready"`.
- **`vendor_verified`:** Confirmed deliverable non-catch-all via SMTP/BYOK verification. Eligible for Homou primary `contacts.email` and `readiness: "ready"`.
- **`inferred_only` (HARD SAFETY RULE):** Guessed from domain pattern (`first@domain.com`) without verification. **NEVER write an `inferred_only` address into Homou's primary `contacts.email`!** Store it strictly in `custom.gtm_inferred_email` and keep `readiness: "needs_email"` with hold `["find_email"]` (or `["validate_catch_all"]`) until verified.
- **`catch_all: true`:** Domain accepts all RCPT TO addresses so SMTP cannot prove mailbox existence. Keep hold `["validate_catch_all"]` until confirmed via secondary signal (GitHub/LinkedIn/published citation) or cap catch-all share at `<= 15%` of daily cold volume.
- **`bounced` / invalid:** Immediately record in sticky global `suppressions` (`reason: "bounce_hard"`) and mirror to Homou `blocklist`.

### 3. Mandatory `$` Cost Preview & Budget Cap Before Any Tier 4 BYOK Call
Formally verified in `spec/engine/index.md` (`canRunPaidEnrich`):
1. Free tiers must be exhausted (`free_exhausted: true`).
2. Run `gtm enrich preview` first to display exact target count, provider, estimated credits, and `estimated_cost_cents`.
3. Wait for explicit human confirmation whenever `estimated_cost_cents > 0`.
4. Enforce `spentCents + estimatedCents <= budgetCapCents`. Exceeding cap aborts cleanly with `status: "budget_capped"`. The cap is saved per project (`gtm setup budget.set --budget-cap-cents <n>`, only on human instruction); `--budget-cap-cents` on a run can only lower it.

`gtm enrich` makes no lookup itself. Do the DNS check, the research or the provider call with your own tools, then record the result with `run`. A run without fields is recorded as a `miss`.

### 4. Write Concise Account Dossiers & Pin as Homou Notes
Write a tight **5-bullet account dossier** (<= 180 words, zero fluff, every fact citing a URL) and pin it directly to the company in Homou (`homou_tasks_notes` `create_note` with `pinned: true` + `companyId`):
1. **What They Build:** 1 sentence + product URL.
2. **Current Stack / Incumbent:** Verified infra/tooling from jobs, docs, or GitHub (`unknown` if not found).
3. **Why Now (Observed Trigger):** Specific dated hiring, funding, release, or pain thread URL.
4. **Decision Makers:** 1–3 named contacts tagged `atl` / `btl` with title and verification status.
5. **Best Proof Angle:** Exact verified `say` claim (`S1`, `S2`) that maps to their trigger.

### 5. Write-to-Empty Merge & Readiness Promotion
- Found fields fill empty ones only; a guessed address never replaces a verified one.
- Promote a contact to `readiness: "ready"` **only** when: (a) zero `suppressions` hits and `restriction === "none"`, (b) verified channel address (`email_status IN ('published', 'vendor_verified')` for email, or verified social handle for DM), and (c) zero blocking holds (`find_email`, `validate_catch_all`, `needs_ir_review`).

## Exact CLI / MCP Tool Calls

```sh
# 1. Run $0-only free tiers (Cache | RepoCsv | PublicDnsMx | AgentResearch)
pnpm gtm enrich run --workspace-id <slug> \
  --tier PublicDnsMx \
  --provider public_dns_mx \
  --contact-id <contact_id> \
  --provenance-url "https://acme-ai.io/team" \
  --fields '{"email":"dana@acme-ai.io","email_status":"published","catch_all":false}'

pnpm gtm enrich run --workspace-id <slug> \
  --tier AgentResearch \
  --provider agent_research \
  --org-id <org_id> \
  --contact-id <contact_id> \
  --provenance-url "https://acme-ai.io/careers" \
  --fields '{"title":"VP Infrastructure","line_level":"atl"}'

# 2. Mandatory cost preview BEFORE any paid Tier 4 (ByokApi) call
pnpm gtm enrich preview --workspace-id <slug> \
  --tier ByokApi \
  --provider hunter \
  --count 25 \
  --free-exhausted true \
  --budget-cap-cents 500

# 3. Execute Tier 4 ONLY after explicit human confirmation of previewed cost
pnpm gtm enrich run --workspace-id <slug> \
  --tier ByokApi \
  --provider hunter \
  --contact-id <contact_id> \
  --free-exhausted true \
  --previewed true \
  --budget-cap-cents 500 \
  --fields '{"email":"dana@acme-ai.io","email_status":"vendor_verified","catch_all":false}'

# 4. Audit enrichment runs, provenance URLs, and cumulative spend
pnpm gtm enrich list --workspace-id <slug>
```

**MCP Equivalent (`gtm_enrich` + `homou_tasks_notes`):**
- `{"op": "preview", "workspace_id": "<slug>", "tier": "ByokApi", "provider": "hunter", "count": 25, "free_exhausted": true, "budget_cap_cents": 500}`
- `{"op": "run", "workspace_id": "<slug>", "tier": "Cache|RepoCsv|PublicDnsMx|AgentResearch|ByokApi", "provider": "...", "contact_id": "...", "free_exhausted": true, "previewed": true, "fields": {...}}`
- `{"op": "list", "workspace_id": "<slug>"}`
- Pin dossier in Homou via `homou_tasks_notes`: `{"action": "create_note", "companyId": "<homou_company_id>", "pinned": true, "body": "..."}`

## Verification & Exit Criteria
- [ ] All `$0` tiers (`0_cache → 3_agent_research`) executed before any paid Tier 4 BYOK call.
- [ ] Every Tier 4 spend had a prior cost `preview`, human confirmation, and stayed `<= budgetCapCents`.
- [ ] Zero `inferred_only` emails were written into Homou primary `contacts.email` (stored strictly in `custom.gtm_inferred_email`).
- [ ] Contacts marked `ready` have verified channel addresses, `atl`/`btl` tags, zero blocking holds, and zero suppression hits.
- [ ] Priority accounts have a crisp 5-bullet dossier pinned as a Homou company note, and raw scrapes live in `~/.autogtm/blobs/`.

## Next Skill Handoff
- **If `signals` or `events` module is enabled:** Hand off to [`05-gtm-signals`](../05-gtm-signals/SKILL.md) to attach live intent triggers and T-21d deadlines before drafting outreach.
- **If `signals` is disabled:** Hand off directly to [`06-gtm-outreach`](../06-gtm-outreach/SKILL.md).
