# AutoGTM v2

> **One Universal GTM Pipeline. 9 Modular Skills. 9 Orthogonal Tools. Zero Autonomous Sends.**

AutoGTM v2 is a **local-first, agent-native, multiplayer Go-To-Market Operating System**. Whether you are launching a product, winning agency retainers, finding a job, growing a content brand, or fundraising, every motion runs through the exact same universal pipeline: *"Which markets want this, and who inside them?"*

All customer data lives locally in SQLite (`~/.autogtm/v2.sqlite`, WAL mode) with zero external database setup. Optional real-time multiplayer sync runs on Cloudflare Workers + Durable Objects (`https://autogtm.xyz` by default, or your own self-hosted Worker via `pnpm deploy`).

---

## Quick Start

Requires **Node.js 26+** and **pnpm 10+**.

```bash
pnpm install
pnpm gen
pnpm build

# Launch the local loopback console against your real v2 SQLite database:
pnpm console --db ~/.autogtm/v2.sqlite

# Or ingest real local GTM repos into ~/.autogtm/v2.sqlite first:
pnpm gtm ingest --db ~/.autogtm/v2.sqlite

# Or seed a demo workspace into a scratch DB:
pnpm gtm seed-demo --db /tmp/autogtm-demo.sqlite
pnpm console --db /tmp/autogtm-demo.sqlite
```

Operate AutoGTM from any AI coding agent (Claude Code, Codex, ChatGPT, Antigravity, Cursor, Windsurf) or directly from the CLI:

```bash
pnpm gtm --help                                       # All 9 domain nouns & runtime commands
pnpm gtm setup --help                                 # Per-noun ops, flags & examples
pnpm gtm setup init --name "Alpha Compute" --slug alpha-compute --preset product
pnpm gtm setup connect --client all                   # Print MCP configs for Claude Code / Codex / Cursor / Antigravity / ChatGPT
pnpm gtm setup today --workspace-id alpha-compute     # Live 1-line ground truth & next bounded play
pnpm gtm sync share --workspace-id alpha-compute      # Share via project_id + secret_key
pnpm gtm sync join <project_id> <secret_key>          # Join a shared project on another machine
pnpm mcp                                              # Start stdio JSON-RPC 2.0 MCP server (9 tools)
```

---

## One Universal Pipeline + Composable Feature Modules

AutoGTM v2 eliminates rigid vertical mode forks. Every project runs the same core pipeline and toggles optional modules in `project.json`:

- **Core (Always On):**
  - `markets` — Target ICP segments, Stage-0 Demand Check, AEO/ACO audits
  - `crm` — Canonical organizations & contacts, workbook views, stages, holds, suppressions
  - `outreach_inbox` — Copy drafting, human-gated approval queue, unified inbox triage, OOO vs. live-reply wave pause
- **Optional (Toggle per Project):**
  - `signals` — Live intent triggers, switching-signal monitors, `repeat_query` feeds
  - `content` — Weekly editorial calendar, Main Post + First Reply split, Standing Answers, engager harvesting
  - `claims` — *Say / Don't Say* truth register enforced as a live blocker across outreach, inbox, and content
  - `events` — Conferences, CfPs, grants, T-21d deadlines, eligibility verdicts
  - `scoreboard` — Go/No-Go validation metrics, 14-day bets, expiring `LEARNED` lessons
  - `multi_pipeline` — One canonical organization participating across multiple named pipelines
  - `sync` — Cloudflare multiplayer auto-sync + atomic Contact Claim Leases

---

## 9 Modular Skills & 9 Orthogonal Tools

Each pipeline step pairs one focused skill in [`.agents/skills/`](.agents/skills/) with one CLI / MCP tool:

| Step | Skill | Tool | Scope |
| :-: | :--- | :--- | :--- |
| **01** | [`01-gtm-setup`](.agents/skills/01-gtm-setup/SKILL.md) | `gtm_setup` | Init, repo scan, module toggles, daily `Today` standup, agent connect |
| **02** | [`02-gtm-markets`](.agents/skills/02-gtm-markets/SKILL.md) | `gtm_markets` | ICP segments, Stage-0 Demand Check, AEO/ACO audit, Claims, Scoreboard |
| **03** | [`03-gtm-sourcing`](.agents/skills/03-gtm-sourcing/SKILL.md) | `gtm_crm` | Canonical org/contact CRM, diff imports, workbook views, suppressions |
| **04** | [`04-gtm-enrichment`](.agents/skills/04-gtm-enrichment/SKILL.md) | `gtm_enrich` | Free-first waterfall (`cache → repo → DNS/MX → agent → budgeted BYOK`) |
| **05** | [`05-gtm-signals`](.agents/skills/05-gtm-signals/SKILL.md) | `gtm_signals` | Intent triggers (`hook`/`trigger`/`opening`), watchers, T-21d events |
| **06** | [`06-gtm-outreach`](.agents/skills/06-gtm-outreach/SKILL.md) | `gtm_outreach` | 3-line & 4-step copy, KISS waves, Claims lint, signed approval queue |
| **07** | [`07-gtm-inbox`](.agents/skills/07-gtm-inbox/SKILL.md) | `gtm_inbox` | Multi-channel triage, OOO deferral vs. live-reply pause, sticky `STOP` |
| **08** | [`08-gtm-content`](.agents/skills/08-gtm-content/SKILL.md) | `gtm_content` | Editorial calendar, Main Post + First Reply, Standing Answers, engagers |
| **09** | [`09-gtm-sync`](.agents/skills/09-gtm-sync/SKILL.md) | `gtm_sync` | Cloudflare auto-sync (`autogtm.xyz` / custom URL), Claim Leases |

See [`AGENTS.md`](AGENTS.md) for the full agent operating manual.

---

## Multiplayer Auto-Sync (`autogtm.xyz` & Self-Hosted Cloudflare)

- **Default Managed Endpoint:** `https://autogtm.xyz` (Cloudflare Worker + per-project SQLite Durable Object `ProjectSyncDO` + R2 CAS).
- **2-Credential Sharing:** Share or join any project with just `project_id` + `secret_key` (`pnpm gtm sync share --workspace-id <slug>` / `pnpm gtm sync join <project_id> <secret_key>`).
- **Custom Self-Host Override:** Deploy `apps/sync-worker` to your own Cloudflare account (`pnpm deploy`) and point any project with `pnpm gtm sync config --workspace-id <slug> --url https://sync.yourdomain.com`.
- **Optional Zero-Knowledge E2E (`--e2e`):** Derives separate `auth_key` and `e2e_key` via HKDF-SHA256 and encrypts op payloads client-side with AES-256-GCM while still enforcing SHA-256 suppressions and atomic Claim Leases.

---

## Local-First Safety Invariants

Formally specified in [`spec/engine/index.md`](spec/engine/index.md) and [`spec/app/index.md`](spec/app/index.md):

1. **Zero Autonomous Sends (`armed = false`, `autoSend = false`):** Every outbound email, DM, or post requires a fresh human-signed approval receipt. Editing an approved draft invalidates its signature.
2. **Active-Market Outreach Guard (`marketEligibleForOutreach`):** Only markets with status `active` can be targeted for outreach; `ignored`, `paused`, and `testing` markets are blocked automatically.
3. **Sticky Global `STOP` Fence:** `STOP`, unsubscribe, hard bounce, or `gdpr_forget` writes an irreversible SHA-256 digest into `suppressions` that blocks future drafting and dispatch forever.
4. **Claims Truth Guard:** Enabled `dont_say` rules block approval and dispatch until resolved.
5. **Free-First, Budget-Capped Enrichment:** Zero-cost tiers always precede paid BYOK adapters; paid calls require a cost preview within the project budget cap.
6. **Contact Claim Leases:** Synced projects require an active, non-conflicting claim lease before dispatch so teammates and parallel agents never double-touch a prospect.
7. **Secret Hygiene:** API keys, OAuth tokens, and `secret_key` live strictly in OS Keychain / `.env.local` and never enter Git or cloud sync.

---

## Monorepo Structure

```text
spec/                   Formal specs (index.md, engine/index.md, app/index.md)
packages/
  design-system/        OKLCH sunlit & dark tokens, CSS variables, shared UI atoms
  engine/               Local-first SQLite core, 9 domain services, MCP server
apps/
  app/                  Unified 5-surface workspace UI (Today, Markets, Signals, Inbox, Content)
  cli/                  `gtm` CLI entrypoint & agent-connect installer
  sync-worker/          Cloudflare Worker + Durable Object multiplayer sync service
prototype/              Standalone HTML prototype synced with spec/app/index.md
.agents/skills/         9 modular AutoGTM v2 skills + Vibestack engineering skills
```

---

## Development Commands

Run all commands locally (keep `vibestack-remote` disabled for this repo):

```bash
pnpm gen                 # Compile specs into gen/ across root, engine, and app
pnpm build               # Build design-system and workspace packages
pnpm typecheck           # Typecheck root and workspaces
pnpm test                # Run Vitest unit & integration suites
pnpm test:browser        # Run Chromium browser tests
pnpm test:deploy         # Run local workerd deployment verification
pnpm lint                # Run ESLint (JS/TS) and Stylelint (CSS)
pnpm check               # Full Vibestack verification pipeline
pnpm verify              # End-to-end build, typecheck, tests, check, and lint
```
