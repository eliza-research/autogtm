---
name: 01-gtm-setup
description: Initialize or resume an AutoGTM v2 project. Scan the local repo/docs, run the 5-question setup interview, choose Composable Feature Modules (and optional presets), connect Homou with one command (`gtm homou bootstrap`), check the daily Today status, and print the MCP settings for Homou, AutoGTM and treg (live data) via `gtm setup connect`.
---

# Step 01 — GTM Setup, Homou Bootstrap & Module Configuration (`01-gtm-setup`)

**Primary Tool:** `gtm_setup` (`gtm setup ...`) + `gtm homou start | status | bootstrap`  
**Native Homou Companion:** `homou_admin`, `homou_projects_segments`, `homou_deals`  
**Module Tier:** Core (Always On)

> **Names (`Project → Pipeline → Segment → Automation`):** A **Project** is one product/business, a **Pipeline** is a named sales/capital/events motion, a **Segment** is a validated PMF wedge / ICP slice (`active | testing | paused | ignored` in Homou `/segments`), and an **Automation** executes outreach runs. Never use "Campaign" for PMF wedges.

## When to Use
- First run on a new product, agency offer, job search, creator brand, or fundraise.
- Resuming an existing project for a daily standup (`Today` status).
- Connecting AutoGTM to a Homou, toggling modules, managing Pipelines, or wiring an AI agent to **both** Homou's and AutoGTM's MCP servers.

## Inputs & Prerequisites
- Current workspace path (optional product repo, `README.md`, pricing/docs, pitch deck, resume, or landing page URL).
- `pnpm gtm --help`, and optionally a local Homou checkout (`HOMOU_DIR`, sibling `../homou`, or `homou` on `PATH`).
- No paid API key is needed. With treg connected, paid lookups need no key of your own either.

## Step-by-Step Workflow

### 1. Existing Project: Daily Standup (`Surface → Prioritize → Suggest → Wait`)
Never re-interview a project that already exists in `~/.autogtm/gtm.sqlite`:
- Run `gtm setup list`, `gtm setup today --workspace-id <slug>` and `gtm homou status --workspace-id <slug>`.
- Say where things stand in **1 line**: *`X drafts await OK · Y hot replies · Z tracked deals · N new signals`*.
- Clear pending `STOP` fences and unread positive replies first (`07-gtm-inbox`), then pending `/review` approvals (`06-gtm-outreach`), and only then suggest new prospecting.

### 2. New Project: Read the Local Files Before Asking
Scan approved local project files (never private folders or credentials): `README.md`, `package.json`, landing page copy, pricing/docs, `brief/`, architecture docs, or resume/portfolio files. Draft the **Offer**, **Verifiable Proof**, **Target Buyer**, **Known Exclusions**, and **Existing Assets**, show that brief, and ask the user to confirm or correct **only the gaps**.

### 3. Ask the 5 Setup Questions (Only for Missing Truth)
1. **Offer & Proof:** What are you offering in one sentence, and what verifiable artifact proves it today (live URL, repo, benchmark, customer count, case study, or shipped work)?
2. **Exact Buyer & Disqualifiers:** Who specifically buys, hires, funds, or champions this (role, org size, vertical), and who should we immediately exclude?
3. **Why Now (Trigger):** What observable event means someone needs this *this week* (hiring spike, competitor outage/complaint, launch, GitHub/Reddit thread, funding, or submission deadline)?
4. **First Ask & Channel:** What single low-friction first ask do you want (15-min call, pilot install, 2-min benchmark sheet, warm intro), and which channel goes first?
5. **Guardrails & Owner:** What claims are off-limits (legal, IR, compliance, pricing), which domains/people are excluded, and who approves drafts?

Save the answers with `--brief` when you create the project: offer, proof links, disqualifiers, and who approves. No made-up claims and no secrets in it.

### 4. Choose Composable Feature Modules (No Rigid "Vertical Modes")
Every motion runs the same pipeline. Switch on only what this project needs:
- **Core (always on, cannot be disabled):** `markets`, `crm`, `outreach_inbox`.
- `signals` — intent triggers from Reddit/HN/GitHub/hiring/funding (`05-gtm-signals`)
- `content` — content calendar, Standing Answers, engagers → signals (`08-gtm-content`)
- `claims` — *Say / Don't Say* register & live copy blocker (`02`, `06`, `07`, `08`, `canStageToHomou`)
- `events` — conferences, CfPs, grants, T-21d deadlines & eligibility verdicts (`03`, `05`)
- `scoreboard` — Go/No-Go metrics, 14-day bets & expiring lessons (`02`, `06`)
- `multi_pipeline` — one canonical org on several named pipelines (`01`, `03`, `06`, `07`)
- `seo` — organic search: keywords, competitors, blog posts and landing pages, indexing, Search Console and Analytics (`10-gtm-seo`)
- `sync` — team sharing between computers + Contact Claim Leases (`09-gtm-sync`). Off in every project and preset. Two people work together best by signing in to one hosted Homou, so switch it on only when the owner asks for it

Starter presets (optional modules, labels, and starter pipelines):
- `product` → `signals, claims, scoreboard, multi_pipeline, seo` (`Account / Contact / Opportunity`)
- `agency` → `signals, content, scoreboard, seo` (`Prospect / Buyer / Proposal`)
- `job_search` → `signals, events` (`Employer / Hiring Manager / Application`)
- `creator` → `signals, content, scoreboard, seo` (`Brand & Community / Collaborator / Collab`)
- `fundraise` → `signals, claims, events, multi_pipeline` (`Fund & Partner / Decision Maker / Track`)

### 5. Connect Homou (`gtm homou bootstrap`)
One Homou (`http://127.0.0.1:4747`) can hold **several projects**, each with its own Pipelines and Segments.
1. Start it if it is not running: `gtm homou start`. When the answer has a `note`, another Homou already runs there with a data folder nobody knows: ask the user which one it is before you go on.
2. Check it: `gtm homou status --homou-url <address>` shows its health and `warnings`: it is too old, it uploads everything in it to Cloudflare, Supabase or an online copy, or which of these AutoGTM could not check. The Homou from its website (up to 1.1.3) is too old: projects, markets and staging into its review queue are in [its pull request 1](https://github.com/tyleruenaka/homou/pull/1).
3. Connect the project: `gtm homou bootstrap`. The address (`--homou-url`) is needed once per project and is never guessed, because several Homous can run on one computer. Nothing leaves this computer. It makes or finds the Homou project, copies Pipelines and Segments into it, saves an encrypted `hm_live_*` token that always asks first (`outboundMode: "always_ask"`) in `~/.autogtm/secrets.enc`, hands over every recorded `STOP`, and prints the MCP settings.
4. **Old `~/.autogtm/v2.sqlite`?** Copy it once with `gtm migrate-homou` (`--workspace <slug>` for one project). It does not carry next steps, deal notes, phone numbers, messages or enrichment runs, and a second run doubles notes and tasks. A project that is already connected to another Homou stays with that one, and nothing of it is uploaded to the one you name.

### 6. Connect the Agent to the MCP Servers
`gtm setup connect --client all --workspace-id <slug>` prints the settings for **both** servers side by side: `homou-<slug>` for the CRM, projects, segments and mailboxes, `autogtm` (10 `gtm_*` tools + `homou_call`) for strategy, Claims, enrichment, signals, content, organic search and the safety checks. It also prints `treg` (`https://treg.to/mcp/`), which is optional: the live data AutoGTM records but never looks up itself, such as work emails, keywords, rankings, backlinks, Search Console and Analytics. A person signs in to it once, and what it costs is paid from the project budget (`04-gtm-enrichment`). The Homou connection carries the project's name, so that of a second project never replaces the first. A project without a Homou gets only the `autogtm` entry and a `note`: connect it first. An older entry called `homou` can go once the new one works.

## Commands

```sh
# 1. Existing projects and daily standup
pnpm gtm setup list
pnpm gtm setup today --workspace-id <slug>
pnpm gtm setup today --workspace-id <slug> --pipeline-slug gpu-sales

# 2. New project (always starts with armed=false, autoSend=false)
pnpm gtm setup init \
  --slug alpha-compute \
  --name "Alpha Compute" \
  --domain alpha-compute.example \
  --preset product \
  --homou-url http://127.0.0.1:4747 \
  --brief '{"offer":"Bare-metal GPU clusters in 48 hours","proof":["https://alpha-compute.example/benchmarks"],"disqualifiers":["resellers"],"approver":"Alice"}'

# 3. Homou: start, check, connect
pnpm gtm homou start --port 4747 --data-dir ~/.homou/default
pnpm gtm homou status --homou-url http://127.0.0.1:4747
pnpm gtm homou bootstrap --workspace-id alpha-compute --homou-url http://127.0.0.1:4747

# 4. Modules and pipelines
pnpm gtm setup modules.enable --workspace-id alpha-compute --module content
pnpm gtm setup modules.disable --workspace-id alpha-compute --module events
# (a preset replaces the project's pipelines with its own starter ones)
pnpm gtm setup preset.apply --workspace-id alpha-compute --preset product
pnpm gtm setup pipeline.upsert \
  --workspace-id alpha-compute \
  --slug capital \
  --name "Equipment Finance & Capital" \
  --goal "Close sovereign compute capital partners" \
  --status active \
  --stages '["target","intro","pitched","diligence","committed","passed"]'
pnpm gtm setup pipeline.set_status --workspace-id alpha-compute --slug capital --status paused
pnpm gtm setup pipeline.list --workspace-id alpha-compute

# 5. MCP settings, and the one-time copy of an old v2.sqlite
pnpm gtm setup connect --client all --workspace-id <slug>
pnpm gtm migrate-homou --source ~/.autogtm/v2.sqlite --dry-run
pnpm gtm migrate-homou --source ~/.autogtm/v2.sqlite --homou-url http://127.0.0.1:4747
```

As a tool call every flag is an input with `_` for `-`: `gtm_setup` `{"op": "today", "workspace_id": "<slug>", "pipeline_slug": "gpu-sales"}`. `gtm homou status | bootstrap` are the ops `homou.status` and `homou.bootstrap`; `homou.connect` (`homou_url`, `homou_token`) attaches a Homou without a bootstrap.

## Next Skill Handoff
- **New project or unvalidated audience:** [`02-gtm-markets`](../02-gtm-markets/SKILL.md).
- **Working with a second person:** They sign in to the same hosted Homou. AutoGTM's own sharing is off; [`09-gtm-sync`](../09-gtm-sync/SKILL.md) says how to switch it on.
- **Daily standup with hot replies or pending approvals:** [`07-gtm-inbox`](../07-gtm-inbox/SKILL.md) or [`06-gtm-outreach`](../06-gtm-outreach/SKILL.md).
