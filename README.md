# AutoGTM v2

> **Thin Agentic GTM OS + Homou CRM Substrate. 9 Modular Skills. Zero Autonomous Sends.**

AutoGTM v2 is a **thin, local-first, agent-native, multiplayer Go-To-Market Operating System** built to pair seamlessly with **[Homou](https://github.com/tyleruenaka/homou)** as the canonical CRM, Inbox, Cold-Email Automations, Deliverability, and Desktop/Web UI engine.

- **Canonical GTM Hierarchy (`Project → Pipeline → Segment → Automation`):** **Projects** organize businesses/products, **Pipelines** track sales/capital/events motions, **Segments** define PMF wedges / ICP slices (`active | testing | paused | ignored`), and **Automations** run outreach (never "Campaigns" for PMF wedges).
- **Homou (Canonical CRM & UI Substrate):** Runs locally (`http://127.0.0.1:4747`) with multi-project support (`/api/projects`), first-class Segments (`/segments` UI + `/api/segments`), Electron + React 19 UI, multi-mailbox Gmail OAuth + SPF/DKIM/DMARC deliverability, cold-email Automations, unified Email/SMS/Call inbox, `/review` human approval queue, and native MCP (`homou mcp` stdio + `POST /api/mcp` HTTP, 15 domain tools incl. `homou_projects_segments` + `homou_request`).
- **AutoGTM v2 (Thin Agentic GTM Brain & Sync Plane):** Stores GTM strategy, compliance, enrichment provenance, signals, content calendars, global `STOP` suppressions, and Homou entity links in a lean 9-table local SQLite sidecar (`~/.autogtm/gtm.sqlite` + `_sync` + `fts_gtm`), exposes 10 MCP tools (`9 gtm_*` + `homou_call`) + `HomouBridge` + one-command `gtm homou start | status | bootstrap`, and runs real-time local-first Cloudflare multiplayer sync (`https://autogtm.xyz` default or self-hosted Alchemy v2 via `pnpm deploy`, with dual neutral `X-Sync-*` and `X-AutoGTM-*` header interop).

---

## Quick Start

Requires **Node.js 26+** and **pnpm 10+**.

```bash
pnpm install
pnpm gen
pnpm build

# Launch Homou locally, verify health, and run one-command AutoGTM <-> Homou bootstrap:
pnpm gtm homou start --port 4747 --data-dir ~/.homou/default
pnpm gtm homou status --homou-url http://127.0.0.1:4747
pnpm gtm homou bootstrap --workspace-id alpha-compute --homou-url http://127.0.0.1:4747 --sync-url https://autogtm.xyz

# Print the MCP settings for Homou (15 tools) and AutoGTM (10 tools), ready to paste into your AI agent:
pnpm gtm setup connect --client all

# Copy an old ~/.autogtm/v2.sqlite once into ~/.autogtm/gtm.sqlite + Homou. Not carried over: next steps, deal notes,
# phone numbers, messages and enrichment runs. Run it once only: a second run doubles notes and tasks in Homou.
pnpm gtm migrate-homou --source ~/.autogtm/v2.sqlite --dry-run
pnpm gtm migrate-homou --source ~/.autogtm/v2.sqlite --homou-url http://127.0.0.1:4747
# Or migrate a single project:
pnpm gtm migrate-homou --source ~/.autogtm/v2.sqlite --workspace alpha-compute --homou-url http://127.0.0.1:4747

# Daily standup, encrypted sync with a teammate, and stdio MCP server:
pnpm gtm setup today --workspace-id alpha-compute
pnpm gtm sync share --workspace-id alpha-compute
pnpm gtm sync push --workspace-id alpha-compute
pnpm gtm sync join <project_id> <secret_key>
pnpm mcp
```

---

## Architecture: Thin AutoGTM Sidecar + Homou CRM

| Layer | Owned By | Storage / Transport |
| :--- | :--- | :--- |
| **CRM, Projects, Pipelines, Segments, Inbox, Cold-Email Automations, Deliverability, Calendars, Desktop/Web UI** | **Homou** | `~/.homou/default/crm.db` (multi-project) · `homou mcp` (15 tools incl. `homou_projects_segments`) · HTTP `:4747` (`X-CRM: 1` or `Bearer hm_live_*`) |
| **Segments Validation, Claims Truth Guard, Waterfall Enrichment, Signals, Content Studio, Approval Gate** | **AutoGTM v2 (`packages/engine`)** | `~/.autogtm/gtm.sqlite` (9 GTM tables + `_sync` + `fts_gtm`) · `gtm mcp` (9 `gtm_*` + `homou_call`) · `HomouBridge` |
| **Multiplayer Local-First Delta Sync, Atomic Claim Leases & Instant Edge `STOP`** | **AutoGTM SyncWorker (`apps/sync-worker`)** | Cloudflare Worker + per-project `ProjectSyncDO` SQLite DO + R2 (`autogtm.xyz` default / Alchemy v2 self-host) |

---

## 9 Modular Skills & Tools

Each pipeline step pairs one focused skill in [`.agents/skills/`](.agents/skills/) with its AutoGTM tool and native Homou MCP companion:

| Step | Skill | AutoGTM Tool | Homou Companion | Scope |
| :-: | :--- | :--- | :--- | :--- |
| **01** | [`01-gtm-setup`](.agents/skills/01-gtm-setup/SKILL.md) | `gtm_setup` | `homou_admin`, `homou_projects_segments` | Init, `gtm homou bootstrap`, module toggles, daily `Today`, dual MCP wiring |
| **02** | [`02-gtm-markets`](.agents/skills/02-gtm-markets/SKILL.md) | `gtm_markets` | `homou_projects_segments`, `homou_lists_fields`, `homou_knowledge_files` | ICP Segments & lifecycle mirrored to Homou `/segments`, Demand/AEO scores, Claims Register, Scoreboard |
| **03** | [`03-gtm-sourcing`](.agents/skills/03-gtm-sourcing/SKILL.md) | `gtm_crm` | `homou_companies`, `homou_contacts`, `homou_deals` | Homou-backed canonical orgs/contacts/deals, `entity_links`, imports, global STOPs |
| **04** | [`04-gtm-enrichment`](.agents/skills/04-gtm-enrichment/SKILL.md) | `gtm_enrich` | `homou_contacts`, `homou_tasks_notes` | Free-first waterfall (`0_cache → 4_byok_api`), typed holds, Homou writeback |
| **05** | [`05-gtm-signals`](.agents/skills/05-gtm-signals/SKILL.md) | `gtm_signals` | `homou_companies`, `homou_tasks_notes` | Intent triggers (`hook`/`trigger`/`opening`), watchers, T-21d deadlines → tasks |
| **06** | [`06-gtm-outreach`](.agents/skills/06-gtm-outreach/SKILL.md) | `gtm_outreach` | `homou_approvals`, `homou_automations`, `homou_mailboxes` | Copy drafting, Claims lint, `canStageToHomou` → Homou `/api/ai/approvals` |
| **07** | [`07-gtm-inbox`](.agents/skills/07-gtm-inbox/SKILL.md) | `gtm_inbox` | `homou_inbox`, `homou_locks_blocklist` | Reply triage, LiveReply vs OOO guard, sticky global `STOP` → Homou `blocklist` |
| **08** | [`08-gtm-content`](.agents/skills/08-gtm-content/SKILL.md) | `gtm_content` | `homou_contacts`, `homou_knowledge_files` | Editorial calendar, Main Post + First Reply, Standing Answers, engagers → signals |
| **09** | [`09-gtm-sync`](.agents/skills/09-gtm-sync/SKILL.md) | `gtm_sync` | `homou_locks_blocklist`, `homou_admin` | Cloudflare auto-sync (`autogtm.xyz`), HLC pull applier, WS watch, remote Claim Leases |

See [`AGENTS.md`](AGENTS.md) for the full agent operating manual.

---

## Safety Rules

The yes/no rules in [`spec/engine/index.md`](spec/engine/index.md) are formally checked (`pnpm check`). The code that
feeds them is covered by the tests in `packages/engine/test` and `apps/sync-worker/test`, not by that check.

1. **Zero Autonomous Sends (`armed = false`, `autoSend = false`):** AutoGTM sends nothing itself. It stages email and SMS drafts in Homou, where a person approves them in `/review`; other channels and posts are published by hand. Editing, holding or skipping a staged draft takes it back from `/review` first. `draft.approve` only records a local sign-off, and anyone who can call the tool can give it.
2. **Homou Staging Guard (`canStageToHomou`):** Staging into Homou `/api/ai/approvals` requires an `active` market, non-suppressed recipient, clean Claims Truth Guard (when `claims` is enabled), and an active Contact Claim Lease (when `sync` is enabled).
3. **Sticky Global `STOP` Fence:** `STOP`, unsubscribe, hard bounce, `competitor_conflict`, or `gdpr_forget` writes an irreversible SHA-256 digest into `suppressions` and mirrors it to the `blocklist` of every Homou connected to a project.
4. **Free-First, Budget-Capped Enrichment:** Zero-cost tiers always precede paid BYOK adapters; AutoGTM does no lookups itself: it records what the agent or a provider found, and refuses to record a paid run beyond the project budget (`gtm setup budget.set`); `inferred_only` emails never enter Homou's primary `contacts.email`.
5. **Multiplayer Sync & Claim Leases:** Synced workspaces encrypt every change before upload (unless shared with `--e2e false`), persist secrets encrypted in `~/.autogtm/secrets.enc`, materialize pulled HLC field deltas transactionally, listen to WS `head` / `suppress` / `lease` frames via `gtm sync watch`, and default `lease.acquire` to `remote: true` for both `contact:<id>` and `duty:dispatch`.

---

## Monorepo Structure

```text
spec/                   Formal specs (index.md, engine/index.md)
packages/
  engine/               Thin 9-table SQLite GTM sidecar, HomouBridge, Sync client, Migrator, MCP & CLI
apps/
  cli/                  `gtm` CLI entrypoint & Alchemy v2 deploy command
  sync-worker/          Cloudflare Worker + ProjectSyncDO v2.1 + R2 multiplayer sync service
alchemy.run.ts          Alchemy v2 Cloudflare SyncWorker deployment config
.agents/skills/         9 modular AutoGTM v2 skills + Vibestack engineering skills
```

---

## Development Commands

Run all commands locally (keep `vibestack-remote` disabled for this repo):

```bash
pnpm gen                 # Compile formal specs into packages/engine/gen/
pnpm typecheck           # Typecheck root and all packages
pnpm test                # Run Vitest unit & integration suites
pnpm lint                # Run ESLint (JS/TS) and Stylelint (CSS)
pnpm check               # Full Vibestack verification & formal proof pipeline
pnpm verify              # End-to-end build, typecheck, tests, check, and lint
```
