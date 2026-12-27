---
name: 01-gtm-setup
description: Initialize or resume an AutoGTM v2 project. Scan the local repo/docs, run the 5-question setup interview, configure Composable Feature Modules (and optional presets), run one-command Homou bootstrap (`gtm homou bootstrap`), check daily Today status, and print the MCP settings for Homou (15 tools) + AutoGTM (10 tools) via `gtm setup connect`.
---

# Step 01 — GTM Setup, Homou Bootstrap & Module Configuration (`01-gtm-setup`)

**Primary Tool:** `gtm_setup` (`gtm setup ...`) + `gtm homou start | status | bootstrap`  
**Native Homou Companion:** `homou_admin`, `homou_projects_segments`, `homou_deals`  
**Module Tier:** Core (Always On)

> **Canonical GTM Nomenclature (`Project → Pipeline → Segment → Automation`):** A **Project** is one product/business, a **Pipeline** is a named sales/capital/events motion, a **Segment** is a validated PMF wedge / ICP slice (`active | testing | paused | ignored` in Homou `/segments`), and an **Automation** executes outreach runs. Never use "Campaign" for PMF wedges.

## When to Use
- First run on a new product, agency offer, job search, creator brand, or fundraise.
- Bootstrapping AutoGTM against a local or team Homou server in one command (`gtm homou bootstrap`).
- Resuming an existing project for a daily standup (`Today` status).
- Toggling Composable Feature Modules (`signals`, `content`, `claims`, `events`, `scoreboard`, `multi_pipeline`, `sync`), managing Pipelines, or wiring Claude Code, Codex, Cursor, Antigravity, and Windsurf to **both** Homou's 15-tool MCP (`homou_projects_segments` + 14 CRM tools) and AutoGTM's 10-tool MCP.

## Inputs & Prerequisites
- Current workspace path (optional product repo, `README.md`, pricing/docs, pitch deck, resume, or landing page URL).
- Local AutoGTM CLI/MCP (`pnpm gtm --help`) and optionally a local Homou checkout (`HOMOU_DIR`, sibling `../homou`, or `homou` on `PATH`).
- Zero paid API keys are required to complete Setup.

## Step-by-Step Workflow

### 1. Check Existing Projects or Run Daily Standup (`Surface → Prioritize → Suggest → Wait`)
If a project already exists in `~/.autogtm/gtm.sqlite`, never re-interview from scratch:
- Run `gtm setup list` and `gtm setup today --workspace-id <slug>` (plus `gtm homou status` to verify live Homou reachability).
- Surface live ground truth in **1 line**: *`X drafts await OK · Y hot replies · Z tracked deals · N new signals`*.
- Clear urgent safety/human items first: pending `STOP` fences or unread positive replies (`07-gtm-inbox`), then pending `/review` approvals (`06-gtm-outreach`), before suggesting any net-new prospecting.

### 2. Auto-Gather Context from Local Repo/Docs (Before Asking Questions)
For a new project, silently scan approved local project artifacts first (never inspect private folders or credentials):
- `README.md`, `package.json`, landing page copy, pricing/docs, `brief/`, architecture docs, or resume/portfolio files.
- Extract draft answers for: **Offer**, **Verifiable Proof**, **Target Buyer**, **Known Exclusions**, and **Existing Assets**.
- Present your inferred brief concisely and ask the user to confirm or correct **only the gaps**.

### 3. Run the 5-Question Setup Interview (Only for Missing Truth)
Ask in plain, direct language — skip any question already answered cleanly by the repo scan:
1. **Offer & Proof:** What are you offering in one sentence, and what verifiable artifact proves it today (live URL, repo, benchmark, customer count, case study, or shipped work)?
2. **Exact Buyer & Disqualifiers:** Who specifically buys, hires, funds, or champions this (role, org size, vertical), and who should we immediately exclude?
3. **Why Now (Trigger):** What observable event means someone needs this *this week* (hiring spike, competitor outage/complaint, launch, GitHub/Reddit thread, funding, or submission deadline)?
4. **First Ask & Channel:** What single low-friction first ask do you want (15-min call, pilot install, 2-min benchmark sheet, warm intro), and which channel goes first?
5. **Guardrails & Owner:** What claims are off-limits (legal, IR, compliance, pricing), which domains/people are excluded, and who approves drafts?

### 4. Configure Composable Feature Modules (No Rigid "Vertical Modes")
Every GTM motion executes the same universal pipeline (`Setup → Markets → Sourcing → Enrichment → Signals → Outreach → Inbox → Content → Sync`). Enable only what this project needs in `workspaces.modules_json`:
- **Core (Always On — cannot be disabled):** `markets`, `crm`, `outreach_inbox`.
- **Toggleable Modules (Opt-In per Project):**
  - `signals` — Live intent triggers, Reddit/HN/GitHub/hiring/funding monitors (`05-gtm-signals`)
  - `content` — Weekly social/content calendar, Standing Answers, engagers → signals (`08-gtm-content`)
  - `claims` — *Say / Don't Say* compliance register & live copy blocker (`02`, `06`, `07`, `08`, `canStageToHomou`)
  - `events` — Conferences, CfPs, grants, T-21d deadlines & eligibility verdicts (`03`, `05`)
  - `scoreboard` — Go/No-Go validation metrics, 14-day bets & expiring lessons (`02`, `06`)
  - `multi_pipeline` — Track one canonical org across multiple named pipelines (`01`, `03`, `06`, `07`)
  - `sync` — Team sharing between computers + Contact Claim Leases (`09-gtm-sync`). Off in every project and preset. Two people work together best by signing in to one hosted Homou, so switch it on only when the owner asks for it

Starter presets (pre-configure optional modules, labels, and starter pipelines):
- `product` → `signals, claims, scoreboard, multi_pipeline` (`Account / Contact / Opportunity`)
- `agency` → `signals, content, scoreboard` (`Prospect / Buyer / Proposal`)
- `job_search` → `signals, events` (`Employer / Hiring Manager / Application`)
- `creator` → `signals, content, scoreboard` (`Brand & Community / Collaborator / Collab`)
- `fundraise` → `signals, claims, events, multi_pipeline` (`Fund & Partner / Decision Maker / Track`)

### 5. Multi-Project & Multi-Pipeline Homou Bootstrap (`gtm homou bootstrap`)
One multi-project Homou instance (`http://127.0.0.1:4747`) can host **multiple businesses/projects** (e.g., `alpha-compute`, `grace`, `alpha-phone`, `slop-cash`) via native `/api/projects`, each with its own **Pipelines** (`/api/pipelines`) and **Segments** (`/api/segments`).
1. Start Homou locally if not running: `pnpm gtm homou start --port 4747 --data-dir ~/.homou/default`. When the answer has a `note`, another Homou already runs there with a data folder nobody knows: ask the user which one it is before you go on.
2. Check live Homou health, project/segment counts, MCP availability, and `warnings` (a Homou that is too old, or whose own Cloudflare sync is still on): `pnpm gtm homou status`. Homou 1.1.0 from its website is too old: projects, markets and staging into its review queue are in [its pull request 1](https://github.com/tyleruenaka/homou/pull/1).
3. Run one-command bootstrap: `pnpm gtm homou bootstrap --workspace-id <slug> [--homou-url http://127.0.0.1:4747]`. Nothing leaves this computer:
   - Verifies Homou `/api/health`
   - Ensures the Homou Project exists (`POST /api/projects`) and saves `homou_project_id` in `workspaces`
   - Syncs workspace Pipelines (`/api/pipelines`) and Segments (`/api/segments`) into Homou
   - Mints/reuses a dedicated `hm_live_*` Personal API Token (`outboundMode: "always_ask"`) stored encrypted in `~/.autogtm/secrets.enc`
   - Hands every recorded `STOP` to that Homou
   - Outputs ready-to-paste dual MCP configs (**Homou 15-tool native MCP** + **AutoGTM 10-tool MCP**).
4. **One-Time Legacy Copy** (does not carry next steps, deal notes, phone numbers, messages or enrichment runs; a second run doubles notes and tasks): Push the projects from `~/.autogtm/v2.sqlite` into `~/.autogtm/gtm.sqlite` + ONE multi-project Homou instance (or pass `--workspace <slug>` for one project): `pnpm gtm migrate-homou --source ~/.autogtm/v2.sqlite --homou-url http://127.0.0.1:4747`.

### 6. Wire Dual MCP Servers (`gtm setup connect --client all`)
Connect **both** MCP servers side-by-side so agents have full native CRM/project/segment/deliverability control (`homou`: 15 tools incl. `homou_projects_segments`) AND full GTM strategy/Claims/enrichment/signals/content/sync guardrails (`autogtm`: 10 tools — `9 gtm_*` + `homou_call`).

## Exact CLI / MCP Tool Calls

```sh
# 1. Check existing projects or daily standup
pnpm gtm setup list
pnpm gtm setup today --workspace-id <slug>
pnpm gtm setup today --workspace-id <slug> --pipeline-slug gpu-sales

# 2. Initialize a new project (armed=false, autoSend=false enforced by spec)
pnpm gtm setup init \
  --slug alpha-compute \
  --name "Alpha Compute" \
  --domain alphacompute.ai \
  --preset product \
  --homou-url http://127.0.0.1:4747

# 3. Launch Homou, check status, and run one-command AutoGTM <-> Homou bootstrap
pnpm gtm homou start --port 4747 --data-dir ~/.homou/default
pnpm gtm homou status --homou-url http://127.0.0.1:4747
pnpm gtm homou bootstrap \
  --workspace-id alpha-compute \
  --homou-url http://127.0.0.1:4747

# 4. Toggle optional modules or manage multi-track pipelines
pnpm gtm setup modules.enable --workspace-id alpha-compute --module content
pnpm gtm setup modules.disable --workspace-id alpha-compute --module events
pnpm gtm setup pipeline.upsert \
  --workspace-id alpha-compute \
  --slug capital \
  --name "Equipment Finance & Capital" \
  --goal "Close sovereign compute capital partners" \
  --status active \
  --stages '["target","intro","pitched","diligence","committed","passed"]'
pnpm gtm setup pipeline.set_status --workspace-id alpha-compute --slug capital --status paused
pnpm gtm setup pipeline.list --workspace-id alpha-compute

# 5. Print the MCP settings for Homou (15 tools) + AutoGTM (10 tools) & copy an old v2.sqlite once
pnpm gtm setup connect --client all
pnpm gtm migrate-homou --source ~/.autogtm/v2.sqlite --dry-run
pnpm gtm migrate-homou --source ~/.autogtm/v2.sqlite --homou-url http://127.0.0.1:4747
```

**MCP Equivalent (`gtm_setup`):**
- `{"op": "list"}` / `{"op": "today", "workspace_id": "<slug>", "pipeline_slug": "gpu-sales"}`
- `{"op": "init", "slug": "...", "name": "...", "domain": "...", "preset": "product", "homou_url": "http://127.0.0.1:4747"}`
- `{"op": "homou.status", "homou_url": "http://127.0.0.1:4747"}`
- `{"op": "homou.bootstrap", "workspace_id": "<slug>", "homou_url": "http://127.0.0.1:4747"}`
- `{"op": "homou.connect", "workspace_id": "<slug>", "homou_url": "http://127.0.0.1:4747", "homou_token": "hm_live_..."}`
- `{"op": "modules.enable" | "modules.disable", "workspace_id": "<slug>", "module": "content"}`
- `{"op": "preset.apply", "workspace_id": "<slug>", "preset": "product"}`
- `{"op": "pipeline.upsert" | "pipeline.set_status" | "pipeline.list", "workspace_id": "<slug>", ...}`
- `{"op": "connect", "client": "all"}`

## Verification & Exit Criteria
- [ ] Active project exists in `workspaces` with `safety_json = {"armed": false, "autoSend": false}`.
- [ ] Offer, verifiable proof links, disqualifiers, and human approver are recorded in `brief_json` (zero fabricated claims, zero secrets).
- [ ] Enabled Feature Modules and declarative pipelines are confirmed in `modules_json`.
- [ ] When Homou is running, `gtm homou bootstrap` linked `homou_project_id`, synced pipelines/segments, stored an encrypted `always_ask` `hm_live_*` token, and printed dual MCP configs.

## Next Skill Handoff
- **New project or unvalidated audience:** Hand off to [`02-gtm-markets`](../02-gtm-markets/SKILL.md) to score Stage-0 demand, lock ICP/disqualifiers, mirror Segments live to Homou `/segments`, and lock *Say / Don't Say* rules.
- **Working with a second person:** They sign in to the same hosted Homou. AutoGTM's own sharing is off; [`09-gtm-sync`](../09-gtm-sync/SKILL.md) says how to switch it on.
- **Daily standup with hot replies or pending approvals:** Hand off to [`07-gtm-inbox`](../07-gtm-inbox/SKILL.md) or [`06-gtm-outreach`](../06-gtm-outreach/SKILL.md).
