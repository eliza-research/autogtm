---
name: 03-gtm-sourcing
description: Build and maintain the canonical Homou-backed CRM and Clay-style workbook (`companies`, `contacts`, `opportunities`, `smart_lists`). Source target organizations across web/GitHub/directories/events, enforce domain/email deduplication, tag ATL/BTL decision makers, map multi-pipeline participation with `projectId` + `segmentId`, inspect typed holds, and enforce global suppressions.
---

# Step 03 — Sourcing, Canonical CRM & Multi-Pipeline Workbooks (`03-gtm-sourcing`)

**Primary Tool:** `gtm_crm` (`gtm crm ...`)  
**Native Homou Companion:** `homou_companies`, `homou_contacts`, `homou_deals`, `homou_projects_segments`, `homou_lists_fields`  
**Module Tier:** Core (`multi_pipeline` and `events` fields work when those modules are enabled)

> **Where records live:** Homou holds the companies, contacts, deals and lists. AutoGTM keeps links to them, a full-text search and the `STOP` codes in `~/.autogtm/gtm.sqlite`. With a Homou connected, `gtm_crm` reads and writes there, inside the right project and segment; without one it keeps working on this computer.

## When to Use
- Building target account and decision-maker lists for an `active` market from `02-gtm-markets`.
- Sourcing from web directories, GitHub orgs/stargazers, job boards, Luma/event speaker & attendee rosters, YC/investor portfolios, or local CSV/JSON files.
- Bulk imports that neither duplicate organizations nor overwrite what a person checked.
- Putting one company on several pipelines, and saving reusable Homou Smart Lists.

## Inputs & Prerequisites
- At least one `active` market segment from `02-gtm-markets` with explicit ICP and hard disqualifiers.
- Optional: the project connected to Homou with `gtm homou bootstrap`.

## Step-by-Step Workflow

### 1. Source Across High-Signal Channels (Strictly Inside the Active ICP)
Check every candidate against the active market's ICP and drop disqualifiers at once:
- **Web Directories & Ecosystems:** YC directory, Product Hunt, G2 category leaders, cloud marketplaces, partner ecosystems, local/vertical registries.
- **GitHub & Developer Ecosystems:** Repo contributors/maintainers, org members, issue reporters hitting incumbent limits, enterprise stars.
- **Events, CfPs & Communities:** Conference speaker/sponsor lists, Luma/Meetup rosters, grant recipient lists (tag deadlines when `events` is ON).
- **Hiring & Funding Feeds:** Companies hiring for the exact problem space or recently funded (`Series A–C`).

Save where every company and person came from, so that later copy never invents context. `gtm crm` has no field for a source: record the link with `gtm enrich run --org-id <org_id>` or `--contact-id <contact_id>` and `--provenance-url <link>`, which notes the time itself, and write how sure you are into the dossier (`04-gtm-enrichment`).

### 2. Say Where an Address Comes From
Give every address its `email_status`. Only `published` (it stands on a public page) and `vendor_verified` (a paid lookup confirmed it) count. **An address without a status does not count as published:** the person stays on `needs_email` until somebody says where the address stands, and the answer says so in `emailNote`. It does not replace an address that is already saved either; then `emailNote` says which one stays. Never guess one from a name and a domain.

### 3. Keep One Record per Company and Person
- **Organizations:** One `canonical_domain` (lowercase, without `https://`, `www.`, path or query) = **one company** inside the project.
- **Contacts:** Matched by lowercase `email` first, then by name + company. Collapse old duplicates with `homou_contacts` (`duplicates`, then `merge`).
- **Imports fill empty fields only:** `import.json` leaves known fields and existing deals as they are. Pass `--overwrite true` to replace them. An item's `title` is the person's job title; name the deal with `deal_title` (default: the company name). The answer lists what it did not know under `ignoredFields`.
- **Sticky Global `STOP` on ingest:** Any email, domain, handle, or phone matching `suppressions` is tagged `readiness: "fenced"`, `restriction: "do_not_contact"` (and do not disturb in Homou) at once. Never mark such a person `ready`.

### 4. Tag ATL vs. BTL Decision Makers (Max 2–3 Contacts per Org per Wave)
Select 1–3 high-leverage people per account and tag `line_level`:
- **`atl` (Above-the-Line — Economic Buyer / Budget Owner):** Founder, CEO, CTO, VP Engineering/Infra, Head of Security, Managing Partner, Hiring Manager. Pitch business outcomes, speed, and risk reduction.
- **`btl` (Below-the-Line — Technical Champion / Evaluator):** Staff Engineer, Principal Architect, DevOps/Infra Lead, Security Researcher, Operations Manager. Pitch technical proof, benchmarks, and frictionless evaluation.

### 5. Pipelines, Segments & Homou Smart Lists
- **One company, several pipelines:** With `multi_pipeline` ON, attach separate entries (`gpu-sales`, `capital`, `events`) to the **same** company; never create a second company for a second pipeline.
- **Segment:** Pass `segment_id`, so that records appear under the right Segment in Homou. The Homou project is filled in by itself after `gtm homou bootstrap`.
- **Smart Lists (`homou_lists_fields`):** Save reusable lists (e.g., `Track: gpu-sales`, `Ready ATL Buyers`, `Needs Email Hold`) with `filters: { match: "all", conditions: [...] }`.

### 6. Use Readiness & Typed Holds Instead of Deleting People
- `readiness`: `unverified` | `needs_email` | `needs_fresh_check` | `held` | `ready` | `replied` | `fenced`.
- `holds`: `find_email`, `validate_catch_all`, `stale_source`, `needs_ir_review`, `conflict_check`. Nobody with an open hold gets an email, whatever the `readiness` says, except an answer to their reply. `find_email` goes away once an address with a source is saved. Lift the others by saving the contact with the `--holds` that are left (`'[]'` for none).

## Commands

No `gtm` command, but a clone of AutoGTM? Write `pnpm gtm` there instead of `gtm`.

```sh
# 1. Bulk JSON import (dedupes by domain/email; the address says where it comes from)
gtm crm import.json --workspace-id <slug> \
  --items '[{"org_name":"Acme AI","domain":"acme.example","contact_name":"Dana Rivera","email":"dana@acme.example","email_status":"published","pipeline_slug":"gpu-sales","stage":"qualified"}]'

# 2. One company, one person without an address yet, one deal
gtm crm org.upsert --workspace-id <slug> \
  --domain acme.example --name "Acme AI" --location "San Francisco" --segment-id <segment_slug_or_homou_id>
gtm crm contact.upsert --workspace-id <slug> --org-id <org_id> --segment-id <segment_slug_or_homou_id> \
  --name "Dana Rivera" --title "VP Infrastructure" --role buyer --line-level atl \
  --linkedin-url "https://www.linkedin.com/in/dana-rivera-example" --readiness needs_email --holds '["find_email"]'
gtm crm entry.upsert --workspace-id <slug> --org-id <org_id> --contact-id <contact_id> \
  --pipeline-slug gpu-sales --segment-id <segment_slug_or_homou_id> \
  --title "Acme AI — Bare-Metal Cluster" --stage research --priority P1 --score 84 --value-cents 24000000

# 3. Move a deal
gtm crm entry.set_stage --workspace-id <slug> --org-id <org_id> --pipeline-slug gpu-sales --stage meeting

# 4. Workbook query, lists & search
gtm crm workbook.query --workspace-id <slug> \
  --pipeline-slug gpu-sales --readiness ready --stage qualified --q "Acme" --page 1 --limit 50
gtm crm org.list --workspace-id <slug> --segment-id <segment_slug_or_homou_id> --limit 50
gtm crm contact.list --workspace-id <slug> --readiness needs_email
gtm crm search --workspace-id <slug> --query "bare metal" --limit 25

# 5. Fence a competitor or excluded domain for every project (goes to Homou's never-email list)
gtm inbox stop.add --workspace-id <slug> --kind domain --target competitor.example --reason competitor_conflict
```

As a tool call every flag is an input with `_` for `-`: `gtm_crm` `{"op": "contact.upsert", "workspace_id": "<slug>", "name": "...", "email": "...", "email_status": "published"}`. `org.get` and `contact.get` take an `id`.

## Next Skill Handoff
- [`04-gtm-enrichment`](../04-gtm-enrichment/SKILL.md) once every person has an `atl`/`btl` tag, a `readiness` and its `holds`: it finds missing addresses and writes the account dossiers, `$0` sources first.
