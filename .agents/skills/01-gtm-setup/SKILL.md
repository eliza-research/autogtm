---
name: 01-gtm-setup
description: Initialize or resume an AutoGTM v2 project. Scan the local repo/docs, run the 5-question setup interview, configure Composable Feature Modules (and optional presets), check daily Today status, and wire local AI agents via `gtm setup connect`.
---

# Step 01 — GTM Setup & Module Configuration (`01-gtm-setup`)

**Primary Tool:** `gtm_setup` (`gtm setup ...`)  
**Module Tier:** Core (Always On)

## When to Use
- First run on a new product, service, job search, creator brand, or fundraise.
- Resuming an existing project for a daily standup (`Today` status).
- Toggling Composable Feature Modules (`signals`, `content`, `claims`, `events`, `scoreboard`, `multi_pipeline`, `sync`) or display labels.
- Connecting Claude Code, Claude Desktop, Codex, Antigravity, Cursor, or Windsurf to AutoGTM's 9-tool MCP server.

## Inputs & Prerequisites
- Current workspace path (optional product repo, README, pitch deck, resume, or landing page URL).
- Local AutoGTM CLI/MCP installed (`gtm --version` or `gtm_setup` MCP tool available).
- Zero external API keys are required to complete Setup.

## Step-by-Step Workflow

### 1. Check Existing Projects or Daily Standup
If a project already exists, never re-interview from scratch:
- List projects and check the active workspace status (`Today` snapshot).
- Report one crisp status line: *`X drafts wait for OK · Y hot replies · Z open entries · N new signals`*.
- If urgent `STOP` requests, unread positive replies, or expiring drafts exist, route directly to `07-gtm-inbox` or `06-gtm-outreach`.

### 2. Auto-Gather Context (Before Asking Questions)
For a new project, silently scan approved local context first (only what is already in the workspace — never scrape private folders or credentials):
- `README.md`, `package.json`, landing page copy, pricing/docs, `brief/`, or resume/portfolio files.
- Extract draft answers for: **Offer**, **Verifiable Proof**, **Target Buyer**, **Known Exclusions**, and **Existing Assets**.
- Present what you inferred and ask the user to confirm or correct ONLY the gaps.

### 3. Run the 5-Question Setup Interview (Only for Missing Truth)
Ask in plain, direct language (skip any question already answered cleanly by the repo scan):
1. **Offer & Proof:** What are you offering in one sentence, and what verifiable artifact proves it today (live URL, repo, benchmark, customer count, case study, or shipped work)?
2. **Exact Buyer & Disqualifiers:** Who specifically buys, hires, funds, or champions this (role, org size, vertical), and who should we immediately exclude?
3. **Why Now (Trigger):** What observable event means someone needs this this week (hiring spike, competitor complaint, launch, GitHub/Reddit thread, funding, or deadline)?
4. **First Ask & Channel:** What single low-friction first ask do you want (15-min call, pilot install, reply to one question, intro), and which channel goes first?
5. **Guardrails & Owner:** What claims are off-limits (legal, IR, pricing, certifications), which domains/people are excluded, and who approves drafts?

### 4. Configure Composable Feature Modules (No Rigid "Modes")
Every GTM motion runs the exact same pipeline (`Setup → Markets → Sourcing → Enrichment → Outreach → Inbox`). Pick a 5-line quick-start preset or toggle individual modules in `project.json`:

- **Core (Always On):** `markets`, `crm`, `outreach_inbox`
- **Toggleable Modules:**
  - `signals` — Live intent triggers, Reddit/HN/GitHub/hiring monitors
  - `content` — Weekly social/content calendar, Standing Answers, engagers → signals
  - `claims` — *Say / Don't Say* compliance register & live copy blocker
  - `events` — Conferences, CfPs, grants, T-21d deadlines & eligibility verdicts
  - `scoreboard` — Go/No-Go validation metrics, 14-day bets & expiring lessons
  - `multi_pipeline` — Track one org across multiple pipelines simultaneously
  - `sync` — Cloudflare team auto-sync (`https://autogtm.xyz` default) + Contact Claim Leases

Optional Quick-Start Presets (pre-configure optional modules, labels, and starter campaign tracks):
- `product` → enables `signals, claims, scoreboard, multi_pipeline, sync` (`Account / Contact / Opportunity`)
- `agency` → enables `signals, content, scoreboard` (`Prospect / Buyer / Proposal`)
- `job_search` → enables `signals, events` (`Employer / Hiring Manager / Application`)
- `creator` → enables `signals, content, scoreboard` (`Brand & Community / Collaborator / Collab`)
- `fundraise` → enables `signals, claims, events, multi_pipeline, sync` (`Fund & Partner / Decision Maker / Track`)

### 5. Connect Homou Profile, Configure Multi-Track Pipelines & Wire Dual MCP Servers
- **Homou Is the Canonical CRM & UI:** Each project pairs with 1 local Homou profile (`~/.homou/profiles/<slug>`, `http://127.0.0.1:4747` via `X-CRM: 1` or remote team Homou via `Bearer hm_live_*`). Attach it with `gtm setup homou.connect` (tokens are encrypted in `~/.autogtm/secrets.enc`).
- **One project = one business:** Add campaign tracks (`pipelines`) inside the project using `pipeline.upsert` (e.g., `gpu-sales`, `capital`, `events`), and pause/resume tracks cleanly via `pipeline.set_status`.
- Create the project in `~/.autogtm/gtm.sqlite` with `armed: false`, `autoSend: false`.
- **Dual MCP Wiring:** Run `pnpm gtm setup connect --client all` to print side-by-side MCP configs wiring **BOTH** `homou` (native 14-tool CRM/inbox/automations/deliverability MCP via `homou mcp` or `POST /api/mcp`) AND `autogtm` (9 `gtm_*` tools + `homou_call` via `gtm mcp`) for Claude Code, Codex, Cursor, Antigravity, Windsurf, or ChatGPT.
- **Zero-Loss Migration from Legacy `v2.sqlite`:** Run `pnpm gtm migrate-homou --source ~/.autogtm/v2.sqlite --dry-run` (read-only parity check), then push to live Homou profiles with `--workspace <slug> --homou-url http://127.0.0.1:4747`.

## Exact CLI / MCP Tool Calls

```sh
# 1. Inspect existing projects or daily standup (fetches live Homou Today when connected)
pnpm gtm setup list
pnpm gtm setup today --workspace-id <slug>
pnpm gtm setup today --workspace-id <slug> --pipeline-slug gpu-sales

# 2. Initialize a new project linked to a local Homou profile
pnpm gtm setup init \
  --slug alpha-compute \
  --name "Alpha Compute" \
  --domain alphacompute.ai \
  --preset product \
  --homou-url http://127.0.0.1:4747

# 3. Attach or update a Homou server URL & encrypted API token later
pnpm gtm setup homou.connect \
  --workspace-id alpha-compute \
  --homou-url http://127.0.0.1:4747 \
  --homou-token hm_live_...

# 4. Toggle any optional module or apply a preset later (zero data loss)
pnpm gtm setup modules.enable --workspace-id alpha-compute --module content
pnpm gtm setup modules.disable --workspace-id alpha-compute --module events
pnpm gtm setup preset.apply --workspace-id alpha-compute --preset product

# 5. Create, update, pause/resume, or list campaign tracks (pipelines) inside a project
pnpm gtm setup pipeline.upsert \
  --workspace-id alpha-compute \
  --slug capital \
  --name "Equipment Finance & Capital" \
  --goal "Close sovereign compute capital partners" \
  --status active \
  --stages '["target","intro","pitched","diligence","committed","passed"]'

pnpm gtm setup pipeline.set_status --workspace-id alpha-compute --slug capital --status paused
pnpm gtm setup pipeline.list --workspace-id alpha-compute

# 6. Wire BOTH Homou + AutoGTM MCP servers side-by-side & migrate legacy v2.sqlite
pnpm gtm setup connect --client all
pnpm gtm migrate-homou --source ~/.autogtm/v2.sqlite --dry-run
```

**MCP Equivalent (`gtm_setup`):**
- `{"op": "list"}` / `{"op": "today", "workspace_id": "<slug>", "pipeline_slug": "gpu-sales"}`
- `{"op": "init", "slug": "...", "name": "...", "domain": "...", "preset": "product", "homou_url": "http://127.0.0.1:4747"}`
- `{"op": "homou.connect", "workspace_id": "<slug>", "homou_url": "http://127.0.0.1:4747", "homou_token": "hm_live_..."}`
- `{"op": "modules.enable" | "modules.disable", "workspace_id": "<slug>", "module": "content"}`
- `{"op": "preset.apply", "workspace_id": "<slug>", "preset": "product"}`
- `{"op": "pipeline.upsert" | "pipeline.set_status" | "pipeline.list", "workspace_id": "<slug>", ...}`
- `{"op": "connect", "client": "all"}`

## Verification & Exit Criteria
- [ ] Active project exists in `workspaces` with `safety_json = {"armed": false, "autoSend": false}`.
- [ ] Offer, verifiable proof links, disqualifiers, and human approver are saved in `brief_json` (zero fabricated claims, zero secrets).
- [ ] Enabled Feature Modules and declarative pipeline stages are confirmed in `modules_json`.
- [ ] On existing projects, `Today` standup surfaced blockers before proposing net-new work.

## Next Skill Handoff
- **New project or unvalidated audience:** Hand off to [`02-gtm-markets`](../02-gtm-markets/SKILL.md) to define target markets, validate demand, and (if `claims` is ON) lock *Say / Don't Say* rules.
- **Joining an existing synced team project:** Hand off directly to [`09-gtm-sync`](../09-gtm-sync/SKILL.md) (`gtm sync join <project_id> <secret_key>`).
- **Daily standup with hot replies or pending approvals:** Hand off to [`07-gtm-inbox`](../07-gtm-inbox/SKILL.md) or [`06-gtm-outreach`](../06-gtm-outreach/SKILL.md).
