# AutoGTM v2

> **Thin Agentic GTM OS + Homou CRM Substrate. 11 Modular Skills. Zero Autonomous Sends.**

AutoGTM v2 is a **thin, local-first, agent-native, multiplayer Go-To-Market Operating System** built to pair seamlessly with **[Homou](https://github.com/tyleruenaka/homou)** as the canonical CRM, Inbox, Cold-Email Automations, Deliverability, and Desktop/Web UI engine.

- **Canonical GTM Hierarchy (`Project → Pipeline → Segment → Automation`):** **Projects** organize businesses/products, **Pipelines** track sales/capital/events motions, **Segments** define PMF wedges / ICP slices (`active | testing | paused | ignored`), and **Automations** run outreach (never "Campaigns" for PMF wedges).
- **Homou (Canonical CRM & UI Substrate):** Runs locally (`http://127.0.0.1:4747`) with multi-project support (`/api/projects`), first-class Segments (`/segments` UI + `/api/segments`), Electron + React 19 UI, multi-mailbox Gmail OAuth + SPF/DKIM/DMARC deliverability, cold-email Automations, unified Email/SMS/Call inbox, `/review` human approval queue, and native MCP (`homou mcp` stdio + `POST /api/mcp` HTTP, incl. `homou_projects_segments` + `homou_request`).
- **AutoGTM v2 (Thin Agentic GTM Brain & Sync Plane):** Stores GTM strategy, compliance, enrichment provenance, signals, content calendars, organic search (keywords, competitors, website pages, what Google indexed and what was measured), global `STOP` suppressions, and Homou entity links in a lean 13-table local SQLite sidecar (`~/.autogtm/gtm.sqlite` + `_sync` + `fts_gtm`), exposes 11 MCP tools (`10 gtm_*` + `homou_call`) + `HomouBridge` + one-command `gtm homou start | status | bootstrap`. Two people work together by signing in to one hosted Homou; AutoGTM's own team sharing between computers (`https://autogtm.xyz` or self-hosted via `pnpm gtm deploy`) stays off until somebody switches it on.

---

## Quick Start

You need **git**, **Node.js 26+** and **pnpm 10+**. AutoGTM is put on your computer once, and then connected to the repository
of each product. That repository gets no file of AutoGTM, and its `git status` stays as it is.

```sh
# 1. Once per computer. Run the same line again to update:
curl -fsSL https://raw.githubusercontent.com/eliza-research/autogtm/main/install.sh | sh

# 2. Once per product: make its project
gtm setup init --name "My Product" --preset product

# 3. In the repository of that product: connect it
gtm repo connect --workspace-id my-product
gtm setup today
```

| Step | What it puts on your computer |
| :--- | :--- |
| Install | AutoGTM in `~/.local/share/autogtm` and the command `~/.local/bin/gtm`. `AUTOGTM_HOME`, `AUTOGTM_BIN` and `AUTOGTM_NODE` choose another folder or Node.js; give them again when you update or uninstall |
| `setup init` | Your project in `~/.autogtm/gtm.sqlite` |
| `repo connect` | `autogtm.workspace` in the `.git/config` of that repository; links to the eleven skills in `~/.agents/skills` (Codex, Cursor, Gemini) and, when you have that agent, in the skills folder of `~/.claude`, `~/.gemini/antigravity` and `~/.codeium/windsurf`; the MCP server `autogtm` in Claude Code, for that folder only (`claude mcp add --scope local`); and what it made, in `~/.autogtm/connections.json` |

`repo connect` answers with everything it made, and prints the MCP settings for Homou, treg and the other agents, which you add
yourself. In a connected repository `gtm` commands are for its project, unless you name another with `--workspace-id`. Its git worktrees share the connection. Tool calls
over MCP name it themselves. The skills are linked into your own account, not into the repository, because a repository's
`.claude/skills` is often a link into a folder that git tracks. So your agents see them in every repository. After an update,
`gtm repo connect` adds the skills that are new.

```sh
gtm repo status                                  # which project, and whether every skill is in place
gtm repo disconnect                              # removes what connect made. Projects stay
sh ~/.local/share/autogtm/install.sh uninstall   # disconnects every repository, then removes AutoGTM. ~/.autogtm stays
```

For the CRM and the review queue you also need Homou: see the next section, and put its folder next to AutoGTM's
(`~/.local/share/homou`) or name it in `HOMOU_DIR`. Then `gtm homou start` and
`gtm homou bootstrap --homou-url http://127.0.0.1:4747` in the connected repository do the rest.

### From a clone, to work on AutoGTM itself

You need **Node.js 26+**, **pnpm 10+** and **Homou**, the CRM AutoGTM works next to.

**Which Homou.** AutoGTM needs projects, markets and a review queue that other programs can add to. The Homou you can
download from its website (up to 1.1.3) does not have them yet. They are in [Homou's pull request 1](https://github.com/tyleruenaka/homou/pull/1),
which is not merged. Until it is, get that version next to this folder:

```bash
git clone https://github.com/tyleruenaka/homou ../homou
cd ../homou
git fetch origin pull/1/head && git checkout FETCH_HEAD
npm install
cd -
```

Then, in this folder:

```bash
pnpm install
pnpm gen

# Start Homou, look at it, and connect your first project. All of this stays on your computer:
pnpm gtm homou start --port 4747 --data-dir ~/.homou/default
pnpm gtm homou status --homou-url http://127.0.0.1:4747
pnpm gtm homou bootstrap --workspace-id alpha-compute --homou-url http://127.0.0.1:4747

# Print the MCP settings for Homou, AutoGTM and treg (optional, live data), ready to paste into your AI agent:
pnpm gtm setup connect --client all --workspace-id alpha-compute

# Daily standup and stdio MCP server:
pnpm gtm setup today --workspace-id alpha-compute
pnpm mcp
```

When a Homou already answers on that port, `homou start` starts nothing and says so: it cannot tell which data folder that
Homou has, so check that it is the one you want before `bootstrap`.

**With the Homou from its website** `bootstrap` says that this Homou is too old. Companies, contacts, deals and STOPs
still work after `pnpm gtm setup init --name "Alpha Compute" --preset product` and
`pnpm gtm setup homou.connect --workspace-id alpha-compute --homou-url http://127.0.0.1:4747`.
Staging a draft for review does not.

**Coming from an old `~/.autogtm/v2.sqlite`?** Copy it once into `~/.autogtm/gtm.sqlite` and Homou. Not carried over:
next steps, deal notes, messages and enrichment runs, and phone numbers do not get into Homou. A second run adds what is
missing, keeps what is already there, and doubles Standing Answers and smart lists in Homou. A copy made before 2027 does
not know what it put into Homou: do not run it a second time, or companies and deals are there twice. A project that is already connected to another
Homou stays connected to that one, and nothing of it is uploaded to the one you name.

```bash
pnpm gtm migrate-homou --source ~/.autogtm/v2.sqlite --dry-run
pnpm gtm migrate-homou --source ~/.autogtm/v2.sqlite --homou-url http://127.0.0.1:4747
# Or a single project:
pnpm gtm migrate-homou --source ~/.autogtm/v2.sqlite --workspace alpha-compute --homou-url http://127.0.0.1:4747
```

### Two people

Sign in to the same hosted Homou. AutoGTM's own team sharing is off, because it copies records between computers instead
of keeping them in one place. Whoever wants it anyway switches it on per project:

```bash
pnpm gtm setup modules.enable --workspace-id alpha-compute --module sync
pnpm gtm sync share --workspace-id alpha-compute   # makes the key and prints the line for the other person
pnpm gtm sync push --workspace-id alpha-compute    # the first command that uploads anything
```

`push` sends the project's records to `https://autogtm.xyz` (or your own `--url`), encrypted before they leave, with who is
on hold because a reply may be an opt-out or come from somebody under 18, and the codes of all STOPs, which are hashes and not encrypted. It never uploads
your Homou. An older AutoGTM switched on Homou's own sync, which uploads every project in it; `gtm homou status` and
`gtm setup today` warn when it is still on, when Homou syncs with Supabase or runs online, and name what they could not check.

To run the server yourself, `SYNC_DOMAIN=sync.example.com pnpm gtm deploy --stage production` puts it into your Cloudflare
account under a domain of that account; then use `--url https://sync.example.com`. Without `SYNC_DOMAIN` it
only gets a `workers.dev` address, and with `--dry-run` nothing changes.

---

## Architecture: Thin AutoGTM Sidecar + Homou CRM

| Layer | Owned By | Storage / Transport |
| :--- | :--- | :--- |
| **CRM, Projects, Pipelines, Segments, Inbox, Cold-Email Automations, Deliverability, Calendars, Desktop/Web UI** | **Homou** | `~/.homou/default/crm.db` (multi-project) · `homou mcp` (incl. `homou_projects_segments`) · HTTP `:4747` (`X-CRM: 1` or `Bearer hm_live_*`) |
| **Segments Validation, Claims Truth Guard, Waterfall Enrichment, Signals, Content Studio, Organic Search, Approval Gate** | **AutoGTM v2 (`packages/engine`)** | `~/.autogtm/gtm.sqlite` (16 GTM tables + `_sync` + `fts_gtm`) · `gtm mcp` (10 `gtm_*` + `homou_call`) · `HomouBridge` |
| **Live Data: work emails, enrichment, keywords, rankings, backlinks, Search Console, Google Analytics (optional)** | **[treg](https://treg.to)** | Remote MCP `https://treg.to/mcp/`. The agent looks up there and records the result and its cost in AutoGTM, which looks nothing up itself |
| **Team Sharing Between Computers (off by default) & Atomic Claim Leases** | **AutoGTM SyncWorker (`apps/sync-worker`)** | Cloudflare Worker + per-project `ProjectSyncDO` SQLite DO (`autogtm.xyz` default / Alchemy v2 self-host) |

---

## 11 Modular Skills & Tools

Each pipeline step pairs one focused skill in [`.agents/skills/`](.agents/skills/) with its AutoGTM tool and native Homou MCP companion:

| Step | Skill | AutoGTM Tool | Homou Companion | Scope |
| :-: | :--- | :--- | :--- | :--- |
| **01** | [`01-gtm-setup`](.agents/skills/01-gtm-setup/SKILL.md) | `gtm_setup` | `homou_admin`, `homou_projects_segments` | Init, `gtm homou bootstrap`, module toggles, daily `Today`, dual MCP wiring |
| **02** | [`02-gtm-markets`](.agents/skills/02-gtm-markets/SKILL.md) | `gtm_markets` | `homou_projects_segments`, `homou_lists_fields`, `homou_knowledge_files` | ICP Segments & lifecycle mirrored to Homou `/segments`, Demand/AEO scores, Claims Register, Scoreboard |
| **03** | [`03-gtm-sourcing`](.agents/skills/03-gtm-sourcing/SKILL.md) | `gtm_crm` | `homou_companies`, `homou_contacts`, `homou_deals` | Homou-backed canonical orgs/contacts/deals, `entity_links`, imports, global STOPs |
| **04** | [`04-gtm-enrichment`](.agents/skills/04-gtm-enrichment/SKILL.md) | `gtm_enrich` | `homou_contacts`, `homou_tasks_notes` | Free-first waterfall (`0_cache → 4_byok_api`), typed holds, Homou writeback |
| **05** | [`05-gtm-signals`](.agents/skills/05-gtm-signals/SKILL.md) | `gtm_signals` | `homou_companies`, `homou_tasks_notes` | Intent triggers (`hook`/`trigger`/`opening`), watchers, T-21d deadlines → tasks |
| **06** | [`06-gtm-outreach`](.agents/skills/06-gtm-outreach/SKILL.md) | `gtm_outreach` | `homou_approvals`, `homou_automations`, `homou_mailboxes` | Copy drafting, Claims lint, `canStageToHomou` → Homou `/api/ai/approvals` and `/api/social` |
| **07** | [`07-gtm-inbox`](.agents/skills/07-gtm-inbox/SKILL.md) | `gtm_inbox` | `homou_inbox`, `homou_locks_blocklist` | Reply triage, LiveReply vs OOO guard, sticky global `STOP` → Homou `blocklist` |
| **08** | [`08-gtm-content`](.agents/skills/08-gtm-content/SKILL.md) | `gtm_content` | `homou_contacts`, `homou_knowledge_files` | Editorial calendar, Main Post + First Reply, Standing Answers, engagers → signals |
| **09** | [`09-gtm-sync`](.agents/skills/09-gtm-sync/SKILL.md) | `gtm_sync` | `homou_locks_blocklist`, `homou_admin` | Team sharing between computers, off by default (`autogtm.xyz`), WS watch, remote Claim Leases |
| **10** | [`10-gtm-seo`](.agents/skills/10-gtm-seo/SKILL.md) | `gtm_seo` | `treg` MCP for live search data | Organic search, off by default: keywords, competitors, blog posts and landing pages, indexing, Search Console and Analytics |
| **11** | [`11-gtm-influencers`](.agents/skills/11-gtm-influencers/SKILL.md) | `gtm_influencer` | `treg` MCP for image, video and voice models | Digital influencers, off by default: AI-generated personas, their channels, videos, blog posts and social posts, a named person's approval, metrics, dashboard |

See [`AGENTS.md`](AGENTS.md) for the full agent operating manual.

### The board

Every new project starts with a Kanban board of the groundwork that comes before outreach: who the customer is, interviews,
positioning, offer and price, competitors, keywords, demand signals, statistics and testimonials, the thesis, goals and budget,
the Claims Register, a website that search engines and AI search can read and cite, inbound lead capture, profiles and
listings, an email list, a launch plan, the email footer, a sales kit, what happens after a yes, and the sign-offs a person gives.

```sh
pnpm gtm setup board.show --workspace-id my-product
pnpm gtm setup board.move --workspace-id my-product --card keywords --to done --result "42 terms in keywords.csv, 5 chosen"
pnpm gtm setup board.move --workspace-id my-product --card website-signoff --to done --result "Homepage checked" --signed-off-by "Ada"
pnpm gtm setup board.open --workspace-id my-product
```

`pnpm gtm board`, `pnpm gtm board move <card> --to done` and `pnpm gtm board open` are short for the same. `board.show` draws
the board in the terminal, `board.open` writes it as a page next to the database (`~/.autogtm/boards/<project>.html`) and
opens it, and an agent reads and moves the same cards with `gtm_setup` over MCP. A card is done only with a result, skipped
only with a reason, and a sign-off only with the name of the person who said yes.

---

## Safety Rules

The yes/no rules in [`spec/engine/index.md`](spec/engine/index.md) are formally checked (`pnpm check`). The code that
feeds them is covered by the tests in `packages/engine/test` and `apps/sync-worker/test`, not by that check.

1. **Zero Autonomous Sends (`armed = false`, `autoSend = false`):** AutoGTM sends nothing and approves nothing itself. It stages email and SMS drafts in Homou, where a person says yes under **For review**. Messages for LinkedIn, X, Instagram, Facebook, Threads, Bluesky, TikTok, Reddit, Telegram, WhatsApp and Discord wait there as cards: a person sends them on the site and says so, and only that makes a draft `sent`. Everything else, posts included, is published by hand. Editing, holding or skipping a staged draft takes it back from Homou first. If a teammate's computer staged it, that computer takes it back at its next `gtm sync pull`, and the answer says that it still waits. The text on a card changes with its draft, but nobody can take a card back from here: the answer says which one still waits and that a person has to press **Skip** in Homou, which itself refuses "I sent it" for somebody it knows is stopped.
2. **Homou Staging Guard (`canStageToHomou`):** Staging into Homou `/api/ai/approvals` requires an `active` market on a pipeline that is not paused, a recipient who is not stopped (checked against the contact in Homou too), for email an address that is no guess and a contact without open holds (the answer to somebody who wrote still goes out), clean Claims Truth Guard (when `claims` is enabled), an active Contact Claim Lease (when `sync` is enabled), and a Homou that has every STOP. A text that waits there is taken back at the next `today`, staging, reply, STOP or contact save when its market, pipeline, wording or address no longer passes, when the person is put on hold, and when the draft has expired. `homou_call` stages only an email, a text or a card to one named contact, and keeps it as a draft like any other.
3. **Sticky Global `STOP` Fence:** `STOP`, unsubscribe, hard bounce, `do_not_contact`, `competitor_conflict`, or `gdpr_forget` writes an irreversible SHA-256 digest into `suppressions` and holds for every project on this computer, every channel and every usual spelling. It covers every address saved for that person; a number that somebody else here also has is left out, unless the STOP came from it. It goes on the never-email list of every connected Homou and switches on do not disturb for that person there. Only the Homou of the project where it was recorded gets the address itself, every other one gets its code, which blocks the same. Do not disturb of any kind in Homou counts as a STOP here too: AutoGTM reads it on connect, on bootstrap, at `today`, before every staging and when it drafts to that contact. It leaves that setting in Homou as it is until the person says STOP here. A Homou that was closed gets its STOPs at the same moments. Teammates get them with your next `gtm sync push`. A reply that may be an opt-out, or may come from somebody under 18, blocks the person until somebody has read it, also an out-of-office reply. STOPs from an older version count in the usual spellings; `today` lists the ones to add again. A draft that is not for exactly one contact, address, number or handle is refused.
4. **Free-First, Budget-Capped Enrichment:** Zero-cost tiers always precede a paid lookup (through treg, or an API key you bring), and keyword, ranking and backlink lookups are paid from the same budget; AutoGTM does no lookups itself: it records what the agent or a provider found, and refuses to record a paid run beyond the project budget (`gtm setup budget.set`); only an address that is published, or that a paid lookup confirmed, makes a person `ready`: one without a status does not count as published, and a guess (`inferred_only`) never enters Homou's primary `contacts.email`.
5. **Team Sharing & Claim Leases:** Off until switched on per project. Shared projects encrypt every record before upload (unless shared with `--e2e false`), keep secrets encrypted in `~/.autogtm/secrets.enc`, keep the newest edit of every field, listen for changes with `gtm sync watch`, and default `lease.acquire` to `remote: true` for both `contact:<id>` and `duty:dispatch`.
6. **Clear Requests:** Every tool lists its inputs and refuses the ones it does not know and a number or time it cannot read. Once there is more than one project, every change and every read of people or of a Homou has to name its project. When it worked, the answer names the project and its Homou. Printed settings leave Homou out until the project has one.

---

## Monorepo Structure

```text
spec/                   Formal specs (index.md, engine/index.md)
packages/
  engine/               Thin 16-table SQLite GTM sidecar, HomouBridge, Sync client, Migrator, MCP & CLI
apps/
  cli/                  `gtm` CLI entrypoint & Alchemy v2 deploy command
  sync-worker/          Cloudflare Worker + ProjectSyncDO v2.1 multiplayer sync service
alchemy.run.ts          Alchemy v2 Cloudflare SyncWorker deployment config
install.sh              Puts AutoGTM and the `gtm` command on a computer, updates and removes them
.agents/skills/         11 modular AutoGTM v2 skills + Vibestack engineering skills
```

---

## Development Commands

Run all commands locally (keep `vibestack-remote` disabled for this repo):

```bash
pnpm gen                 # Compile formal specs into packages/engine/gen/
pnpm typecheck           # Typecheck root and all packages
pnpm test                # Run the tests of every package, one after the other
pnpm lint                # Run ESLint (JS/TS) and Stylelint (CSS)
pnpm check               # Full Vibestack verification & formal proof pipeline
pnpm verify              # Typecheck, tests, check, and lint
```
