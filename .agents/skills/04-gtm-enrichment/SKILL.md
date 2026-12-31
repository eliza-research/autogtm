---
name: 04-gtm-enrichment
description: Execute AutoGTM v2's complete $0-first waterfall enrichment (`0_cache → 1_repo_csv → 2_public_dns_mx → 3_agent_research → 4_byok_api`). Count only published or vendor-verified addresses, never a guess or one without a status, apply catch-all rules, require mandatory `$` cost previews + budget caps before any paid call (through treg, or an API key you bring), and pin concise account dossiers as Homou notes.
---

# Step 04 — Free-First Waterfall Enrichment & Account Dossiers (`04-gtm-enrichment`)

**Primary Tool:** `gtm_enrich` (`gtm enrich ...`)  
**Native Homou Companion:** `homou_contacts`, `homou_tasks_notes`, `homou_mailboxes`  
**Module Tier:** Core (Always On)

> **`gtm enrich` looks nothing up itself.** Do the DNS check, the research or the provider call with your own tools, then record what you found with `run`: it saves the source, the cost and the holds, and writes the fields to the contact in Homou. A run without fields is recorded as a `miss`.

## When to Use
- Clearing `needs_email`, `needs_fresh_check`, `find_email`, `validate_catch_all`, or `stale_source` from `03-gtm-sourcing`.
- Checking an address (syntax, DNS MX records, catch-all) before drafting cold email.
- Finding 1–3 ATL/BTL decision makers per target account and pinning a short, evidence-backed dossier on the company in Homou.

## Inputs & Prerequisites
- Sourced companies and contacts in `gtm_crm` / Homou.
- **No API key for Tiers 0–3 (`$0`).**
- **Tier 4 through treg (preferred when it is connected):** One sign-in reaches work-email finders, verifiers and people and company enrichment, Apollo among them, with no key of your own. Call its routed tools (`treg.people.email.find`, `treg.people.email.verify`, `treg.people.enrich`; `catalog_search` the job first, ids change), read the price it quotes, and record the result with `--provider treg`. Only an address it marks verified is `vendor_verified`.
- **Tier 4 with your own keys:** Optional BYOK keys (`APOLLO_API_KEY`, `HUNTER_API_KEY`, `PDL_API_KEY`, `PROSPEO_API_KEY`, `EXA_API_KEY`, `FIRECRAWL_API_KEY`) stay in `~/.autogtm/secrets.enc` / OS Keychain / `.env.local`, for Tier 4 only.

## Step-by-Step Workflow

### 1. Go Through the 5 Tiers Strictly in Order
Never skip ahead to paid APIs. Stop as soon as the required channel field is verified:

| Tier | Enum / Name | Cost | Data Sources & Exit Rule |
| :-: | :--- | :-: | :--- |
| **0** | `Cache` (`0_cache`) | `$0` | Earlier runs (`gtm enrich list`), saved records, and existing Homou records first. |
| **1** | `RepoCsv` (`1_repo_csv`) | `$0` | Already-imported local CSV/JSON target bundles or partner exports. |
| **2** | `PublicDnsMx` (`2_public_dns_mx`) | `$0` | Public `/about`, `/team`, `/security`, GitHub commits/profiles, docs, DNS MX/SPF records, and catch-all probing. |
| **3** | `AgentResearch` (`3_agent_research`) | `$0` | Your own research: structured columns (`gpu_stack`, `cloud`, `hiring_count`) and the 5-bullet dossier with exact source URLs. Keep raw HTML/PDFs in `~/.autogtm/blobs/<sha256>` (never in Git or SQLite). |
| **4** | `ByokApi` (`4_byok_api`) | Paid | treg, or your own provider key. ONLY for contacts still without a verified address after Tiers 0–3 (`free_exhausted: true`), after `preview` and within the budget. |

### 2. Only Published Addresses Count
Say `email_status` every time you record an address. **An address without a status does not count as published**, and the person stays on `needs_email`:
- **`published`:** It stands word for word on a public webpage, GitHub commit/profile, paper, or directory, or the person wrote to you from it. Give the page as `--provenance-url`. The person can be `ready`.
- **`vendor_verified`:** A paid provider confirmed it as deliverable and not catch-all. The person can be `ready`.
- **`inferred_only` (HARD SAFETY RULE):** Guessed from a pattern (`first@domain.example`). Do not guess addresses yourself. When a source hands you a guess, record it as `inferred_only`: it stays out of Homou's primary `contacts.email` (only in `custom.gtm_inferred_email`), the person stays on `needs_email` with `["find_email"]`, and nobody writes to it.
- **`catch_all: true`:** The domain takes mail for every address, so nobody can prove that this mailbox exists. Keep the hold `["validate_catch_all"]` until a second source confirms it (GitHub/LinkedIn/published citation), and keep catch-all addresses at `<= 15%` of daily cold volume.
- **Bounced / invalid:** Record it at once with `gtm inbox stop.add --reason bounce_hard` (`07-gtm-inbox`).

### 3. `$` Cost Preview & Budget Cap Before Any Tier 4 Call
Formally verified in `spec/engine/index.md` (`canRunPaidEnrich`):
1. Free tiers must be exhausted (`free_exhausted: true`).
2. Run `gtm enrich preview` and show the target count, the provider and the estimated cost. For treg, pass the price it quotes as `--estimated-cents` (rounded up); without it the preview counts 3 cents a call.
3. Wait for a person's yes whenever that cost is above 0.
4. Spent + estimated must stay within the cap; otherwise the run is refused (`budget_capped`). The cap is saved per project (`gtm setup budget.set --budget-cap-cents <n>`, only on human instruction); `--budget-cap-cents` on a run can only lower it.

### 4. Pin an Account Dossier in Homou
Write **5 bullets** (<= 180 words, zero fluff, every fact citing a URL) and pin them to the company with `homou_tasks_notes` `{"op": "create_note", "data": {"companyId": "<homou_company_id>", "pinned": true, "body": "..."}}`:
1. **What They Build:** 1 sentence + product URL.
2. **Current Stack / Incumbent:** Verified infra/tooling from jobs, docs, or GitHub (`unknown` if not found).
3. **Why Now (Observed Trigger):** Specific dated hiring, funding, release, or pain thread URL.
4. **Decision Makers:** 1–3 named contacts tagged `atl` / `btl` with title and verification status.
5. **Best Proof Angle:** Exact verified `say` claim (`S1`, `S2`) that maps to their trigger.

### 5. When a Contact Becomes `ready`
- Found fields fill empty ones only; a guessed address, or one without a status, never replaces a verified one (`emailNote` says so).
- `ready` needs all three: (a) no `suppressions` hit and `restriction: "none"`, (b) a verified channel address (`published` or `vendor_verified` for email, or a verified social handle for DM), and (c) no open holds (`find_email`, `validate_catch_all`, `needs_ir_review`).

## Commands

No `gtm` command, but a clone of AutoGTM? Write `pnpm gtm` there instead of `gtm`.

```sh
# 1. Record a free result ($0): Cache | RepoCsv | PublicDnsMx | AgentResearch
gtm enrich run --workspace-id <slug> \
  --tier PublicDnsMx \
  --contact-id <contact_id> \
  --provenance-url "https://acme.example/team" \
  --fields '{"email":"dana@acme.example","email_status":"published","catch_all":false}'
gtm enrich run --workspace-id <slug> \
  --tier AgentResearch \
  --org-id <org_id> \
  --contact-id <contact_id> \
  --provenance-url "https://acme.example/careers" \
  --fields '{"title":"VP Infrastructure","line_level":"atl"}'

# 2. Mandatory cost preview BEFORE any paid Tier 4 (ByokApi) call
gtm enrich preview --workspace-id <slug> \
  --tier ByokApi \
  --provider treg \
  --count 25 \
  --free-exhausted true \
  --budget-cap-cents 500

# 3. Record a Tier 4 result, ONLY after a person said yes to the previewed cost
gtm enrich run --workspace-id <slug> \
  --tier ByokApi \
  --provider treg \
  --contact-id <contact_id> \
  --free-exhausted true \
  --previewed true \
  --budget-cap-cents 500 \
  --fields '{"email":"dana@acme.example","email_status":"vendor_verified","catch_all":false}'

# 4. Earlier runs, their sources, and what was spent (keyword and ranking lookups from 10-gtm-seo are in the same list)
gtm enrich list --workspace-id <slug>
```

As a tool call every flag is an input with `_` for `-`: `gtm_enrich` `{"op": "preview", "workspace_id": "<slug>", "tier": "ByokApi", "provider": "treg", "count": 25, "free_exhausted": true}`.

## Next Skill Handoff
- **`signals` or `events` module enabled:** [`05-gtm-signals`](../05-gtm-signals/SKILL.md) to attach live intent triggers and T-21d deadlines before drafting outreach.
- **Otherwise:** [`06-gtm-outreach`](../06-gtm-outreach/SKILL.md).
