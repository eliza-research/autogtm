# autogtm

autogtm is an automatic go-to-market (GTM) engine built with [Vibestack](https://github.com/SlopDotCash/vibestack).

Start with the [product overview](spec/index.md), the [campaign rules](spec/engine/index.md) and the [Vibestack documentation](https://vibestack.fun/docs). The workspace opens on the portfolio. Choose a product to inspect its dashboard and return to the overview.

[Signals, Clean HQ & Agent Connect](#intent-signals-clean-hq-and-1-command-agent-connect) · [Rehearse prospecting](#try-the-local-prospecting-pipeline) · [Research and market comparison](#local-sales-and-marketing-research) · [Implementation plan](#implementation-plan-for-the-local-pipeline) · [Second review](#second-review-of-implementation-boundaries)

[Watch the narrated walkthrough](https://raw.githubusercontent.com/eliza-research/autogtm/archive-2026-12-16/presentation/AutoGTM.mp4) (7:42). The 23 chapters follow a campaign from its first goal through approval, delivery and measurement.

## Open the operator dashboard

Run `pnpm console` to open the live workspace at `~/.autogtm/live.sqlite`. To select another production ledger, run `pnpm console --live --db "/absolute/path/to/ledger.sqlite"`. Open the loopback link printed by the console. The dashboard reads the selected workspace and does not send anything automatically.

An explicit `--db` path takes precedence over `AUTOGTM_DB`. For a rehearsal, select an existing simulation ledger explicitly without `--live`. If the selected database is missing or unreadable, the console stops or displays an error. It never switches to sample data on its own.

## Intent signals, Clean HQ, and 1-command agent connect

### Intent signals (`gtm_signals` & `pnpm gtm signals`)

AutoGTM ships a first-class local intent-signal engine in [gojiberry-signals.vibe](packages/engine/src/gojiberry-signals.vibe) exposed over both CLI (`pnpm -s gtm signals`) and MCP (`gtm_signals`). It ingests, scores (`relevance`, `authority`, `intent`, and `compositeScore` bucketed into `hot`, `warm`, and `watch`), deduplicates, and filters signals against global suppressions and exclusions across 8 signal kinds:

- `competitor_engagement`, `hiring_spike`, `job_change`, `funding_event`
- `social_post`, `luma_event` (plus `{"op":"scan-luma"}` for IRL events), `reddit_hn_thread`, `pixel_repeat`

```sh
pnpm -s gtm --db "$DB" signals PRODUCT '{"op":"list","tier":"hot"}'
pnpm -s gtm --db "$DB" signals PRODUCT '{"op":"scan-luma","city":"San Francisco"}'
```

### Non-dev Clean HQ (`Today` + `People & Deals`)

Start the local web console with `pnpm console` (or `pnpm console --db "$DB"`) to give non-dev sales reps and founders a clean daily workspace backed directly by local SQLite (`armed: false`, `autoSend: false`, `liveSends: 0` — nothing sends autonomously):

- **Today** (`WORKSPACE → Today`): opens with a 1-sentence status headline (*"X drafts wait for your OK · Y hot replies need you · Z open deals · N intent signals"*), a live **Funnel Numbers Strip** (`Signals → Contacts → Drafts Pending → Sent → Replied → Open Deals → Won`), 1-click **"Needs Your OK"** approval cards (`Approve`, `Skip`, `Copy`), and jump cards into **Replies & Triage** and **People & Deals**.
- **People → Deals Pipeline** (`WORKSPACE → People`): keeps scoped CRM contacts and recorded holds intact under **Contacts**, and adds a **Deals Pipeline** mode switch grouping canonical SQLite opportunities (`GET /api/console/products/:id/crm`) into **Research**, **Contacted / Qualified**, **Meeting / Proposal**, and **Won / Lost** with contact names, stage badges, and next follow-up dates (`nextOn`).

### 1-command universal agent setup (`pnpm gtm connect`)

Wire Codex (`~/.codex/config.toml`), Claude Code (`~/.claude.json`), Claude Desktop, and Antigravity (`~/.gemini/config/mcp_config.json`) to AutoGTM's `--live` MCP server plus the modular GTM router skills (`.agents/skills/autogtm/SKILL.md` and `.agents/skills/gtm-router/{interview,shaw-5step,surface-and-suggest}.md`) with one offline command:

```sh
pnpm -s gtm connect                   # dry-run preview (0 writes, 0 secrets printed)
pnpm -s gtm connect '{"apply":true}'  # atomic, idempotent update preserving existing MCP servers
```

`connect` never opens a ledger, never prints existing tokens or config values, and preserves every existing MCP server and setting in each client config. Pass `{"homeDir":"/tmp/test-home"}` to test against an isolated home directory.

## Try the local prospecting pipeline

Run the [operator skill](.agents/skills/autogtm/SKILL.md) in a private product workspace for actual research. Run the commands below from a prepared AutoGTM checkout for a fictional handset rehearsal. Use Node 26 with the pinned workspace dependencies and the [shared simulator](#emulator-evidence). A new temporary directory keeps the exercise separate from customer data.

```sh
umask 077
DB="$(mktemp -d)/practice.sqlite"
PRODUCT=alpha-phone
SKILL=.agents/skills/autogtm/scripts/pipeline.mjs
node "$SKILL" list
node "$SKILL" show rehearsal
pnpm -s gtm --db "$DB" create @packages/engine/fixtures/launch/alpha-phone.json
pnpm -s gtm --db "$DB" prospecting "$PRODUCT"
pnpm console --db "$DB"
```

Open the loopback address printed by the console, choose the handset project and open Prospecting. Propose a segment and review it before adding an employer. Try disabling it in a second tab before saving a buyer in the first tab. Refresh to see the hold. The standalone [prototype](prototype/prospecting.html) uses fictional local data. The running console uses the selected SQLite file. Neither action sends a message.

Use `node "$SKILL" example` for the JSON inputs. To continue in another shell, carry over the exact `DB`, `PRODUCT` and `SKILL` values. With `jq` available, the following procedure makes the six decisions from the rehearsal on a fresh ledger created as above. Review each example first. In a real review the person or agent must use the revision they actually reviewed. Never respond to a stale decision by automatically retrying it with a new revision.

```sh
set -e
example=$(node "$SKILL" example)
for step in segment decision company contact buyer signal followup
do
  if [ "$step" = contact ]; then
    printf '%s' "$example" | jq -ce '.contact' | pnpm -s gtm --db "$DB" contact "$PRODUCT" -
  else
    revision=$(pnpm -s gtm --db "$DB" prospecting "$PRODUCT" | jq -er .revision)
    printf '%s' "$example" | jq -ce --arg step "$step" --arg rev "$revision" \
      '.[$step] + {reviewer:"demo-owner",revision:$rev}' |
      pnpm -s gtm --db "$DB" prospecting "$PRODUCT" -
  fi
done
```

The practice buyer should be held. A company match and a high score cannot grant consent. The historical signal has expired and the open task needs attention. For the delivery rehearsal, run `pnpm -s gtm demo-launch` separately. The integrated test in [prospect-pilot.test.vibe](packages/engine/test/prospect-pilot.test.vibe) exercises the path from a proposed segment through a first delivery, a reply, a withdrawal and expansion. Run `pnpm qa:offline packages/emulators/scenarios/qa-prospecting.json` for the two-ledger scenario with Apollo, social review, mail eligibility and Instantly. Run `pnpm qa:full` for the shared offline scenarios.

### Local agent connection

For a trusted local MCP client, start `pnpm -s gtm --db "$DB" prospecting-tools "$PRODUCT"` over stdio in the checkout. Supply the full path and product ID as literal arguments when configuring a client without a shell. Call `gtm_prospecting_status` with an empty object. Inspect the mode, ID, observer flag, revision and next decision. The six simulation tools use that revision. A live session is read-only. Leave the local server private. The separate HTTP assistant does not expose these tools.

| Command after choosing the ledger | Read or review |
| --- | --- |
| `prospecting PRODUCT` | Shows effective segments, reviewed employers and people, evidence, signals, ranked prospects, social activity, inbox coverage, receipts and next steps. Submit one of `segment`, `decide`, `company`, `buyer`, `signal` or `followup` through stdin with a reviewer and matching revision. |
| `apollo-companies PRODUCT -` | Preview a page for an active segment using keyword, geography, industry or employee filters. Inspect the exact proposed cost. Only a matching reviewed request may spend a credit. Check held results, paging and partial responses before using the separate people search and match steps. |
| `prospect-social PRODUCT` | Review, edit or skip a proposed follow, connection, like or short comment with the profile, relevant source and observation time. Simulate a reviewed action or recover an uncertain receipt. Record evidence of a separately permitted manual action on a real account. |
| `instantly PRODUCT -` | Read permitted replies scoped by organization, sending account, campaign and simulation mode. Review against an existing delivery and verified parent headers. Scans cannot enroll, send or infer a delivery. Resolve stale, missing or uncertain mailbox evidence before starting the next wave. |
| `sync`, `sync-status` | Bring every shared project up to date, or list which projects are shared and with which ID. See [share a project between computers](#share-a-project-between-computers). |
| `prospect-sync PRODUCT` | Inspect the last shared checkpoint. Follow the [private handoff procedure](#share-progress-through-a-private-project-repository) to exchange redacted progress. |
| `agenda PRODUCT`, `pipeline PRODUCT` | Check overdue work and opportunities. Keep discovery, demos, a bounded pilot, written terms, acceptance, onboarding and renewal tied to evidence and a next owner. |

For private command inputs append `-` for stdin or supply an owner-only `@file`. Do not paste a contact list, email body, session token or credentials into command arguments. Keep a separate browser profile for each project and account. Browser sign-in and any challenges belong to the operator. Never share the profile directory or expose a remote debugging port to collaborators.

### Rehearse a multi-project pipeline in HQ

Use a separate, empty simulation ledger for the five example projects. The example names, audiences, contact details, accounts and claims are test inputs. Keep them away from real profiles, inboxes and outreach. From the checkout, run the following commands.

```sh
umask 077
HQ_DB="$(mktemp -d)/hq.sqlite"
pnpm -s gtm --db "$HQ_DB" projects '{"op":"seed-v2"}'
pnpm -s gtm --db "$HQ_DB" waves alpha-phone '{"op":"status"}'
pnpm console --db "$HQ_DB"
```

In HQ, inspect a company, its signals and the approval queue. Campaigns includes Post Desk for reviewing generated cuts. Choose **Audit → Prospecting** to open the supervised workflow. Keep prospecting decisions on the separate practice ledger. Creating a segment there makes the supervised wave checks authoritative for that project, including while the segment is disabled. To run the full mail, wave, tracking and STOP scenario instead of seeding the examples, use `pnpm -s gtm --db "$(mktemp -d)/practice.sqlite" simulate-e2e` on another fresh ledger.

The [rehearsal guide](.agents/skills/cua/SKILL.md) covers the 12 tools exposed by `pnpm -s gtm --db "$HQ_DB" mcp`. This session can read and modify multiple simulated projects. The CLI and MCP server reject live ledgers for these commands. A rehearsal outcome gives no permission to use a real account. Domain checks can make public DNS queries. Use `checkMx: false` for offline email syntax checks and leave domain audits off when offline.

HQ exports can contain simulated contacts, drafts, and account references. Keep them private. On an existing ledger, **Agent & Sync → Import JSON** verifies an unchanged snapshot. The command refuses to overwrite changed projects. To review a different snapshot, save the HQ export in a private file and use a fresh simulation for the import. For collaboration on actual projects [share the project](#share-a-project-between-computers).

The following commands take a raw HQ snapshot from `$HQ_EXPORT`, wrap it in the import request, and open a second local ledger. Treat all imported data as untrusted. Never use a snapshot to grant dispatch authority.

```sh
umask 077
REVIEW="$(mktemp -d)"
jq -e '{op:"import",snapshot:.}' "$HQ_EXPORT" > "$REVIEW/import.json"
pnpm -s gtm --db "$REVIEW/hq.sqlite" projects "@$REVIEW/import.json"
pnpm -s gtm --db "$REVIEW/hq.sqlite" projects
```

### Skills for each decision

The [stage catalog](.agents/skills/autogtm/assets/pipeline.json) contains the instructions, expected handoff and restart procedure. Read one stage with `node "$SKILL" show research`. To install all stages in an existing private local skills directory, use `node "$SKILL" install "$HOME/.claude/skills"`. Append a single stage name to install only that stage. Existing folders are protected. Installation is optional and does not change application permissions.

| Stage | When to run it | Return to the operator |
| --- | --- | --- |
| `resume` | Start or resume one AutoGTM project from a product brief, local dashboard or private agent session. Use to establish the next safe step. | Return the verified product, mode, selected audience and owner, coverage gaps, outstanding work and the next stage. If there is no ledger, give a sourced proposal with no assumed execution state. |
| `research` | Identify AutoGTM markets, buying groups, proof and concise offers. Use to propose, edit, focus, approve or disable a segment. | Give a short comparison by segment, including the proposed copy, proof, disqualifier, target role, success event and current decision. Identify the first active segment for company discovery. |
| `discovery` | Find companies, teams and projects for an approved AutoGTM segment. Use for account fit, intent signals, exclusions or an Apollo company search. | Return the reviewed accounts in priority order, company-level holds and the evidence behind each current signal. Identify a proposed role and permitted source for the next search. |
| `enrichment` | Enrich AutoGTM prospects with Apollo or reviewed exports and identify the people who own a decision. Use before assigning buyers to a wave. | Return the role map, missing data, verification status, reviewed spend and wave hold reasons. Escalate identity conflicts instead of silently substituting another person. |
| `introductions` | Find appropriate warm introductions and referrals for an AutoGTM project from a specifically authorized relationship source. | Give one proposed ask, the relationship owner, evidence of fit, any conflict with cold work and what would establish that an introduction or trial happened. |
| `social` | Propose and edit a relevant AutoGTM follow, connection, like or comment. Rehearse with synthetic accounts or record a verified human action. | Return a short queue of proposals or reasons to skip, flagged conflicts and the current review or confirmation state. Separate emulator outcomes from human receipts and actual replies. |
| `publishing` | Plan and evaluate official AutoGTM content across social posts, educational videos, creator collaborations, blog articles and launch waitlists. | Deliver one channel-ready private draft or storyboard, proof and limitations, required approvals, success event, measurement window and next community review. |
| `waves` | Review AutoGTM first-contact eligibility and prepare one controlled draft per organization. Use for cold email planning, pacing and duplicate prevention. | Return the ordered eligible count, one reason per held category, the exact private draft review state and the next eligible review time or unresolved dependency. Distinguish confirmed submission from inbox placement. |
| `inbox` | Review AutoGTM email responses, Instantly threads, DMs and social comments. Use to resolve opt-outs, uncertain deliveries or overdue replies. | Report coverage by sender and source, duplicate or withheld counts, urgent holds, unanswered human requests, proposed actions and due dates. Avoid quoting private messages in the summary. |
| `sales` | Review the next AutoGTM sales, hiring, investor or partnership milestone. Use for discovery, scoped pilots, proposals, close, onboarding, renewal or referral. | Summarize the last evidenced stage, largest unresolved risk, one useful discovery or objection question, the next proof required and when to revisit the decision. |
| `growth` | Assess AutoGTM conversion and adoption by audience. Use after a wave or weekly review to expand research, revise the offer or stop. | Return continue, revise, stop or hold with evidence, contrary findings, one change, success and stop thresholds and a date to reassess. Carry unresolved holds and expiring lessons to the next review. |
| `sync` | Sync an AutoGTM project between computers with its project ID and secret key, or prepare a redacted snapshot for private GitHub collaboration. | Report which projects synced, what was received or removed, suggestions that were refused, any project that failed with its reason, and which computer sends. For a Git handoff also report role, sequence, continuity and the next owner. Keep a proposed export local until authorization to share it is clear. |
| `rehearsal` | Practice AutoGTM audience decisions and buyer review with synthetic data in a disposable simulation. Use to verify saved state and refusal paths. | Record simulation mode, successful steps, the stale-decision refusal and the reason the buyer is held. Distinguish the additional rehearsal you actually ran from optional checks and any live behavior left untested. |

## Daily and weekly marketing

Open the **private product repository** in your agent. Ask “Use AutoGTM for the daily review of PRODUCT. Give me one useful draft or decision and save the private handoff.” For a weekly run, ask “Compare the last seven complete days for PRODUCT with the previous week. Show gaps and recommend one test.” Use the product name or exact ID. With several brands in one repository, choose one per run.

The [operator skill](.agents/skills/autogtm/SKILL.md) tells the agent how to read local evidence, respect holds and leave work for the next agent. The helper prepares the review. The agent reads the sources, checks claims, interprets numbers and writes the result. A review never sends mail, schedules content, buys anything, opens a provider account or updates the engine ledger.

### Set up a product

Keep the following in the product repository. Use a stable lowercase ID such as `field-notes`.

```text
AGENTS.md                             product selection and local rules
CLAUDE.md                             point to AGENTS.md
autogtm/projects/field-notes.json     tracked project manifest
autogtm/runs/field-notes/daily/       private YYYY-MM-DD.json handoffs
autogtm/runs/field-notes/weekly/      private YYYY-MM-DD.json handoffs
```

1. Copy [the version 1 example](.agents/skills/autogtm/assets/project.json) to `autogtm/projects/ID.json`. Replace the example fields, including the ID, domain, owner role, goal, voice, audiences, daily and weekly steps, and guardrails. Keep the offer, claims, evidence and original records in the product repository.
2. Map `sources` keys to existing files relative to the repository root, or to directories ending in `/`. Avoid symlinks and secrets. List the essential keys in reading order in `readFirst`. Give each metric a stable ID, definition with units and exclusions, and the key of the source that contains observations. A definition alone cannot prove a result.
3. Add `/autogtm/runs/` to the root `.gitignore`. In the product's AGENTS.md, name the manifest and domain, point to the installed `autogtm` skill and summarize local boundaries. Route Claude to the same instructions. Retain existing project rules.
4. Preview both routines from the product root with Node 26. Set `AUTOGTM_DIR` to the trusted AutoGTM checkout or use your installed skill directory. No package install or account is needed for the helper.

```sh
SKILL_DIR="$AUTOGTM_DIR/.agents/skills/autogtm"
ID=field-notes
DATE=$(date -u +%F)
node "$SKILL_DIR/scripts/brief.mjs" "$PWD" "$ID" daily "$DATE"
node "$SKILL_DIR/scripts/brief.mjs" "$PWD" "$ID" weekly "$DATE"
```

The preview prints the selected project, UTC window, prior handoff paths, field examples and a blank `handoff`. It makes no writes. Daily uses DATE. Weekly covers DATE minus seven through DATE minus one. Check missing days before comparing periods. Record unknowns as null. Use grouped values for distinct audiences, stages or pipelines.

Pass only the completed `handoff` object on standard input to the same command. Append `--validate` after the explicit date to check the format without writing. Use `--record` to save. Check the returned path. The helper rejects a different project, a changed manifest, an unignored destination or an attempt to replace a saved result. Identical repeats leave the original intact. Reports stay on this checkout. An agent elsewhere needs a sanitized handoff to resume. Without the helper, return the review in chat and leave the files alone.

## Share a project between computers

Ask your agent “Share PRODUCT”. It gives you a project ID and a secret key. On another computer, ask “Add this AutoGTM project” and paste both. There is no account to create. You can also share, add and sync projects under **Share projects** in the console.

```sh
printf '{"op":"share"}' | pnpm -s gtm --live --db "$DB" sync "$PRODUCT" -    # returns the ID and key
pnpm -s gtm --live --db "$DB" sync-join - < invitation.json                   # {"id":"…","key":"gtm_…"}
pnpm -s gtm --live --db "$DB" sync                                            # update every shared project
pnpm -s gtm --live --db "$DB" sync-status                                     # what is shared, and where
printf '{"op":"key"}' | pnpm -s gtm --live --db "$DB" sync "$PRODUCT" -      # show the ID and key again
```

Anyone with the ID and key can read and change the project, so send them privately. Records are encrypted on your computer. The server sees the project ID, the size, the times and the network address you connect from. To limit new projects it keeps a digest of that address for a day. Projects also sync when the console opens and before a message is sent.

- **Sending.** The computer that shared the project approves and sends its messages, submits its applications and spends its credits. The others edit records and suggest messages. A message it cannot accept stays with whoever suggested it, with the reason.
- **Restored or moved databases.** If you copy, move or restore the sending database, it stops sending and says so at the next sync. Check your sent mail, then run `sync` with `{"op":"send-here","confirm":true}` on the computer that has the owner code.
- **Opt-outs.** A stop recorded on any computer holds everywhere. Your whole do-not-contact list goes with each project you share, so everyone in the project can read it.
- **What stays local.** Account logins, browser profiles and the files in the project library are not synced.
- **Large removals.** A sync that would remove more than 20 records and a tenth of the project waits. Confirm the number with `{"removals":24}`, or put the records back with `{"removals":"keep"}`. New opt-outs arrive either way.
- **Leaving.** `{"op":"leave"}` stops syncing on this computer, and a joined computer still does not send. Join again with the same ID and key to resume. The computer that shared the project can replace the key with `{"op":"new-key"}`, or stop sharing by deleting the shared copy with `{"op":"delete","confirm":true}`. Nobody's local records are removed.

The server is free and holds up to 16 MiB for each project. [The rules](spec/engine/sync.md) say exactly how changes are merged.

### Use your own server

The same Worker and D1 database deploy to your own Cloudflare account. Connect the account once, preview, then deploy. `APP_DOMAIN` must be a domain in that account. Leave it out to use the address Cloudflare assigns.

```sh
pnpm exec alchemy profile edit --profile default --add Cloudflare
APP_DOMAIN=sync.example.com pnpm run deploy:plan --stage prod
APP_DOMAIN=sync.example.com pnpm run deploy --stage prod
```

Add its address when you share, as in `{"op":"share","server":"https://sync.example.com"}`, and give it to the people who join. The two servers never exchange projects.

## Add your own projects

### Browse imported material locally

With a prepared ledger, run `pnpm console --db "$DB"` and open the loopback address. Open `?library` for all projects or `?library=ID` for one dashboard. **Open HQ** takes you to the selected product’s operational controls. **Project dashboard** takes you back.

Every project has the same four views, including projects without a file import. **Market fit** compares segments, evidence gaps and proposed repeat-use tests. **Find customers** filters research by market, priority and verification notes. **Outreach** shows owners, dates, status and holds. **All files** searches the [imported library](apps/app/server/project-library.sql) including history, or the project's research and prospect records when no files have been imported. Use the collection dropdown to narrow results. Search treats punctuation literally. Binary files are searchable by metadata. The console verifies stored library bytes before preview or download and shows HTML and scripts as text.

Choose a market segment to follow it through **Find customers** and **Outreach**. Compare research targets with linked companies and people, then open plans, drafts, replies or next steps. The dashboard separates templates and draft references from saved messages, and suggestions from recorded work. Segment links use the project ID and segment slug, for example `?library=PROJECT&step=outreach&segment=SLUG&group=replies`. Search and Clear stay inside the selection. Choose **All segments** for the project view, including unassigned work. **All files** and HQ remain project-wide and keep the selection for your return. Changing projects resets it.

For imported lists, use explicit `segment_id` or `segment_ids` on research and plan rows when available. A segment’s configured market and research query can surface candidates. Linking outreach requires a recorded assignment or a project-local record link, such as a target or plan ID, or a matching company and contact in the same pipeline. A broad market match alone never assigns outreach.

The dashboard starts from the project's brief, audiences, prospect segments, target list, companies and follow-ups. Missing research and outreach stay empty. A private `<ledger>.<product>.workspace.json` can supply reviewed evaluations and working file paths using `{ "product": "ID", "config": ... }` and the [dashboard configuration](apps/app/src/console/library.ts). Keep campaign plans separate from sends.

For a large import, a private loader can supply `<ledger>.<product>.workspace.sqlite` with a `workspace` row containing that product ID and config, one `records` row per library ID with matching metadata (including `format`) and [filter fields](apps/app/server/workspace-index.ts), and an optional contentless FTS5 trigram `search` table keyed by that ID. Refresh it after imports or strategy changes. If its product or metadata no longer matches, the dashboard returns to the project brief and native records and preserves access to the original files. Protect these private files like the ledger.

Keep the database, operator key, private import tools and all input files outside the checkout. A private loader can use the schema above, inserting one row per item with the existing product ID, collection in `section`, source, relative path, title, lowercase SHA-256 digest, format (`text`, `json` or `binary`) and original bytes as a BLOB. Text and JSON use UTF-8. The first imported items appear first. Retain source references, mark historical copies and check the counts and digests in a transaction before committing. Library rows are read-only reference material. They grant no permissions, create no contacts and are separate from HQ snapshot exports. Protect backups of the whole database as carefully as the original.

For automatic updates, run the private loader on a local schedule. Fetch and validate sources before opening the write transaction. Keep a stable numeric ID for each source record across runs, unique across products. Send explicit removals only after a complete read. A failed fetch must leave the last good snapshot intact.

Inside a workspace transaction, call [`syncLibrary(db, product, expected, changes)`](apps/app/server/library-sync.ts) with the last receipt’s `sha256`. For an empty library use the SHA-256 of zero bytes. Each change is either `{ op: "put", id, section, source, path, title, digest, format, content }` with the original bytes in a `Uint8Array`, or `{ op: "delete", id }`. The function refuses stale snapshots, repeated IDs, cross-product writes, incorrect digests and invalid UTF-8 text. Replaying identical records leaves them untouched. Save the returned receipt in the same transaction when its hash changes. Let errors roll back the transaction. Keep scheduler settings, credentials, logs and checkpoints outside the shared repository.

The optional engine stores its workspace in `~/.autogtm`. Set `AUTOGTM_HOME` to keep the ledger elsewhere. Project manifests above are for planning and do not enroll accounts or grant permission. Only for separately authorized live setup, add a project with its own Gmail:

```sh
pnpm -s gtm --live create '{"name":"Field Notes","url":"https://field-notes.example/","offer":"A self-guided audio walk.","audience":"Independent venue operators","goal":"Book a venue pilot","markets":["Brooklyn"],"gmail":"studio@field-notes.example","postalAddress":"100 Example Plaza, Brooklyn NY 11201"}'
pnpm -s gtm --live mail-signin field-notes '{"id":"gmail"}'
pnpm -s gtm --live portfolio
```

The project ID comes from the name unless you give an `id`. Leave out `gmail` and `postalAddress` to add them later with `account`. A project whose Gmail address another project already uses is refused and nothing is saved. Without `--live` the same commands rehearse in a separate ledger. Everything is drafted first and only `mail-confirm` sends it. Settings such as `exclusions` and `isolatedBrands` need [a full brief](packages/engine/fixtures/launch/product.json). The files under `packages/engine/fixtures/` describe samples.

## Start with a goal

AutoGTM runs from the command line. Pick one goal per product brief, then give an agent a bounded assignment. `agenda PRODUCT` lists work in priority order. It links to local reports without returning message text or people’s identities. Review the full private record before making a decision.

| Goal | First rehearsal | Follow the result |
| --- | --- | --- |
| Find a job or recruit | `pnpm -s gtm demo-job` and `demo-motions` | Use `job-watch` to choose an open role and `application` to prepare an evidence packet you review and send yourself. |
| Apply to many openings | `pnpm -s gtm create @packages/engine/fixtures/launch/job-search.json`, then `pnpm -s gtm apply sample-search '{"op":"status"}'` | [Queue each opening once, prepare it from your records and submit it](#apply-to-openings) only behind your typed live switch and daily limit. |
| Win freelance gigs | `pnpm -s gtm create @packages/engine/fixtures/launch/studio.json`, then `pnpm -s gtm gigs sample-studio '{"op":"status"}'` | [Score gigs, keep one service catalog, propose from claims you hold](#find-and-win-gigs) and count the money that actually arrived. |
| Promote a brand | The same `sample-studio` product, then `pnpm -s gtm acquisition sample-studio '{"op":"overview"}'` | [Grow a network and plan posts](#grow-a-brand) with short invite notes, owner approval and a record of who did what. |
| Sell a product or GPU capacity | `pnpm -s gtm demo-launch` and `demo-motions` | Qualify the buying problem and terms, prepare a sourced campaign, then record responses, milestones and refunds. |
| Find venues and handle replies | `pnpm qa:offline packages/emulators/scenarios/qa-conversation.json` | [Review events](#find-events-for-a-market), check a simulated X delivery and [match an owner export](#review-replies-outside-gmail). See what happens when someone opts out. |
| Fundraise | `pnpm -s gtm demo-motions` | Check investor fit, warm introductions, diligence, commitments and actual receipts separately. |
| Produce a video and measure it | `pnpm -s gtm demo-video` | Open the editable project, final MP4, channel report and dashboard. The demo rehearses a TikTok inbox upload, an unlisted YouTube upload, an Instagram Reel, an original X video and a Facebook Page Reel. |
| Check paid acquisition cost | [Try the Alpha Phone example](#compare-a-product-target-with-paid-results) | Use `economics` to calculate a target. Only settled ad results with sufficient evidence can support a comparison. |
| Track earned attention | `press-watch`, `visibility` and `experiment` | Check cited bylines, comparable query runs and pre-registered outcomes before increasing spend. |

The demos use fictional contacts and simulated receipts. None requires a provider token. The live capability matrix, supported workflows, known gaps and external account requirements are below.

Run `mkdir ~/.autogtm/overview`, then `pnpm -s gtm portfolio --out ~/.autogtm/overview/workspace.html` on an existing workspace to see which product needs attention first. Each product name opens its [campaign dashboard](prototype/campaign.html), written beside it as `PRODUCT.html`. To inspect only selected products, pass `portfolio '{"products":["field-notes","alpha-phone"]}'` with IDs from the **same** ledger. Omit `--out` for JSON. The [offline dashboard](prototype/index.html) separates measured spend, budget exposure, sales, capital commitments and receipts. Rates use each product’s own recipients. Follow `agenda PRODUCT` on the same ledger for private details.

### Try a brief for your goal

Each starting file describes a fictional offer. After [setting up the checkout](#run-a-launch),
preview one from the repository root. The preview needs no account or database.

```sh
pnpm -s gtm launch-kit @packages/engine/fixtures/launch/pilots/job.json
```

| Starting brief | First question | Add to the discovery input |
| --- | --- | --- |
| [Find work](packages/engine/fixtures/launch/pilots/job.json) | Which open role asks for a work sample like mine? | `titles` such as Technical Writer or Documentation Engineer |
| [Recruit](packages/engine/fixtures/launch/pilots/recruit.json) | Which openings warrant a conversation about a search mandate? | `titles` such as Data Researcher or Research Scientist |
| [Sell a product](packages/engine/fixtures/launch/pilots/product.json) | Which Brooklyn markets could host an audio walk? | `titles` such as Market Manager and `matchTerms` such as market |
| [Sell GPU capacity](packages/engine/fixtures/launch/pilots/gpu.json) | Which rendering teams could evaluate reserved capacity? | `titles` such as Head of Infrastructure and `matchTerms` including rendering and GPU |
| [Raise a round](packages/engine/fixtures/launch/pilots/fundraise.json) | Which funds publish a compatible thesis and check size? | A [round object](packages/engine/fixtures/motions/investor-scout.json) with stage, sector, geography, target and check size |

To work on your own campaign, copy **one** file into a private directory.
Set its permissions to `600`, give it a fresh ID and replace the sample details.
Never put credentials, private correspondence or a contact list in the offer.
Follow [the pilot steps](#start-and-resume-a-pilot-with-local-agents). Once
you resume, take `research.input` and add the indicated fields. Use arrays
of strings for `titles` and `matchTerms`. Save that input privately and
use the command in `research.command`. This step only prepares search
queries. Website reads, outreach and purchases require separate decisions.

### Use AutoGTM from Codex or Claude

This checkout includes the [operator skill](.agents/skills/autogtm/SKILL.md). To make it available from product repositories, link the entire folder from a trusted AutoGTM checkout. The following commands leave any existing installation alone.

```sh
for base in "$HOME/.agents/skills" "$HOME/.claude/skills"; do
  mkdir -p "$base"
  if [ ! -e "$base/autogtm" ] && [ ! -L "$base/autogtm" ]; then
    ln -s "$PWD/.agents/skills/autogtm" "$base/autogtm"
  fi
done
```

Open a new session in the product repository. Follow [daily and weekly marketing](#daily-and-weekly-marketing). A linked skill changes when the trusted checkout changes. To pin a version, copy the reviewed folder instead.

For a text-only assistant, use the skill text with a sanitized project brief, approved claims and aggregate evidence. Omit customer records and credentials. `pnpm -s gtm agent-skill` prints the same instructions plus the extended engine command reference. This export does not install scripts or provide access to local files. Live operations require separate authorization.

### Choose an interface and verify a result

Run `pnpm -s gtm interfaces` for the channel catalogue, or `pnpm -s gtm channels tiktok` for one channel. The catalogue describes commands, human steps and local test services without inspecting accounts. Try `interfaces crm` for [contact reviews](#build-a-qualified-list), `interfaces instagram` for [Reel recovery](#creative-publication-and-response-tracking) or `interfaces chatgpt` for [assistant offers](#connect-chatgpt-and-offer-an-exact-draft-batch). Use `channels` alone for the original strategy list.

An explicit public read or CLI worker can still use the network in a simulation. Outgoing rehearsal messages and placements remain local. Inspect the action route in the preview, schedule, agenda and dashboard. A browser rehearsal, simulated provider response, human attestation, Gmail Sent copy and real provider receipt establish different things. Older records without source information are labelled accordingly. Check the provider's history before resolving an outstanding reservation.

### Check which accounts need setup

Run `pnpm -s gtm connections` in the environment where you will run AutoGTM. To check one service, try `pnpm -s gtm connections apollo`, `connections email` or `connections instagram`. The report lists expected setting names, missing values, feature settings that need review and the account checks still to do. A local setting cannot establish a valid grant, remaining credits, consent or delivery. The check prints no values, opens no workspace and contacts no provider. Keep keys in your secret manager and out of prompts and campaign files.

## Run a launch

Start with Node 26, pnpm 10.24, Chromium and FFmpeg with ffprobe, libx264, drawtext and a TrueType font. On a fresh checkout run the following from the repository root.

```sh
pnpm install --frozen-lockfile --strict-peer-dependencies
pnpm exec vibestack doctor --install
pnpm gen
mkdir -p -m 700 .autogtm
pnpm -s gtm demo
```

The demo creates a private rehearsal directory under `.autogtm/`. It runs Chromium, an Apollo match against a local service, one positive reply, a STOP, a social post, a paid placement, a video, an attributed sale and a signup. Open the returned `overview` offline: it is the one demo workspace, five fictional products with Field Notes' dashboard, [growth](prototype/growth.html), [research](prototype/research.html), [buyers](prototype/buyers.html) and [audience](prototype/drafts.html) tabs and Paper Trail's [roles](prototype/roles.html), that the app and the prototypes show too, from `packages/engine/src/demo-workspace.vibe`. The MP4 and editable EffectCraft project sit beside the SQLite ledger, and `pnpm -s gtm --db PATH_FROM_DEMO dashboard field-notes --out rehearsal.html` shows what the rehearsal itself recorded. Every person, receipt and financial outcome in this example is fictional. `pnpm -s gtm demo --out /existing/directory` keeps the outputs elsewhere.

Use `pnpm -s gtm --help` for commands. Most commands accept inline JSON, `@file.json` or `-` for stdin. Use files for `economics`, `continue-reel` and any `inbox-import` payload. A command that only prints its result refuses `--out`. Use a private file or stdin for sensitive inputs. Specifying `--db` selects an existing ledger or creates one. Output paths must be new. The examples below use the default simulation ledger in `~/.autogtm`, separate from the demo. Use a new ledger for each independent rehearsal.

### Rehearse in shared websites

Run `pnpm install --frozen-lockfile --strict-peer-dependencies` once, then `pnpm qa:twins` to start the pinned [Vibestack Emulators](https://github.com/SlopDotCash/vibestack-emulators) catalogue at `http://127.0.0.1:4319`. In another terminal on the same machine or box, run

```sh
pnpm -s qa:handoff
pnpm -s qa:handoff '{"sites":["linkedin","gmail","craigslist"],"run":"pilot","browse":true}'
```

`qa:handoff` verifies the shared files and runs `gtm twins` with `VIBESTACK_EMULATORS_DIR` set to the installed `packages/emulators/.shared` directory. The CLI refuses another checkout. Set `VIBESTACK_TWINS_URL` to the loopback origin if the server uses another port. For a self-contained run use `pnpm qa:full`. Its browser journeys exercise search, opening a matching result, reset, confirmation prompts, fictional social comments, a Gmail reply, media playback and read-only Craigslist research on disposable servers.

Run the catalogue and browser locally on the same port. Start the catalogue with `PORT=4320 pnpm qa:twins`. In a second terminal in this checkout, run `VIBESTACK_TWINS_URL=http://127.0.0.1:4320 pnpm -s qa:handoff`. The campaign directory takes its port directly, as in `pnpm qa:sites 47854`.

Give a browser agent a returned `url` and the corresponding `tasks[].prompt`. Use a distinct run name for each agent. AutoGTM keeps Craigslist research-only even in rehearsal. Its separate `readOnly` prompt supports reading and search without a publishing task. With `browse`, AutoGTM opens Chromium on a separate run. It tries an unmatched query and a known match on each selected site, opens the matching item or Gmail thread, checks the selection against the shared server and resets the test session. The named run stays available. This command rejects live mode, ledger paths and file outputs. No campaign data, real credentials, provider calls or LLM are needed.

With the local catalogue open, run either command in a second terminal.

```sh
env VIBESTACK_TWINS_PRACTICE=read-only pnpm -s qa:handoff '{"run":"pilot","browse":true}'
env VIBESTACK_TWINS_PRACTICE=approve-local pnpm -s qa:handoff '{"run":"pilot","browse":true}'
```

Each command reads the attached catalogue, starts a fresh simulator, completes the tasks and clears its data. Both modes keep `pilot` unchanged. `read-only` stops after sign-in, the fictional challenge and search. `approve-local` allows one specific simulated action for each eligible site, such as a reply, comment or checkout. Craigslist stays read-only. Inspect `practice.results[]` for the actions, approvals and completion status. The [full check](#run-the-launch-plan-without-provider-credits) runs both modes on all 17 sites.

### Rehearse a sale from a sourced company list

Run `pnpm -s gtm demo-launch`. It creates a fresh simulation database and dashboard. Follow the [fictional Bench Notes brief](packages/engine/fixtures/launch/demo-launch.json) through a local Chromium review of two workshop pages. Orbit Tools meets both selection terms. Pine Labs stays on hold. The Apollo emulator returns a masked founder and verifies a business address. The contact stays research-only until the operator reviews separate consent for one campaign.

The example supplies evidence to ten queued assignments. A local MCP session prepares one draft. The operator approves it, the Gmail emulator verifies the Sent copy and the inbox receives a positive reply. The workflow records a CRM meeting, a $450 payment and a STOP, then reopens SQLite to check that every known route is suppressed. The original sale remains in history.

Use the returned database path with `pnpm -s gtm status bench-notes --db PATH` or `pnpm -s gtm outcomes bench-notes --db PATH`. All figures are synthetic, including one Apollo credit and one responder. A verified Sent copy alone cannot establish inbox delivery. The demo accepts only `--out` and needs no connected accounts.

### Rehearse a campaign decision

Run these from the repository root after generating the engine and installing the shared emulators. Each exercise uses a temporary directory, a scrubbed environment and a loopback-only network. Standard output contains one JSON report on success. A failed check exits with a nonzero status. The exercises use fictional examples and require no connected account.

| Command | Decision to inspect |
| --- | --- |
| `pnpm -s qa:pilot onboarding` | Compare all five public offers through the local MCP server and CLI. Check that private inputs and unrelated tools are refused and that previewing a launch creates no ledger. |
| `pnpm -s qa:pilot buyers` | Import two verified matches through the Apollo emulator. Compare a personal opt-out with an employer stop. Check that an unrelated firm still appears in the queue. |
| `pnpm -s qa:pilot candidates` | Follow two consenting candidates under one watched mandate. Verify one acceptance and one withdrawal, block reused evidence and check that no messages were sent. |
| `pnpm -s qa:pilot interviews` | Compare two panels with the same threshold. Check the inconclusive answer, the rejected duplicate proof and the hold after withdrawal. |
| `pnpm -s qa:pilot tenders` | Review eight fictional GPU notices, then check that an old file and a cancellation hold the remaining lead. |
| `pnpm -s qa:pilot placements` | Compare two simulated YouTube placements. Inspect the unassigned visits, the change in net sales after a full refund and the refusal of stale evidence. |

### Follow one opportunity to completion

Run one of these commands to rehearse a complete workflow in an isolated temporary ledger. Each uses the ordinary CLI and fictional inputs. No connected provider, email account or credit balance is needed.

| Command | What to check after restart |
| --- | --- |
| `pnpm -s qa:motion job` | Openings, evidence for one applicant, a reviewed application, interview, offer and acceptance |
| `pnpm -s qa:motion recruit` | A search mandate, an introduction, verified attendance and an accepted offer |
| `pnpm -s qa:motion gpu` | A reservation for two of four units, agreed pricing, a meeting and a simulated $288 payment |
| `pnpm -s qa:motion fundraise` | Public criteria fixtures, a verified introduction, diligence and distinct records of a $125,000 commitment and payment |

Read `refusals` to see which unsafe or stale inputs were stopped. Look for `verifiedAfterRestart` and a zero `duplicateEventsAdded` before relying on the totals. The summary leaves out names, personal routes and ledger paths. The temporary ledger is removed after each run. A commitment and the money later received represent one investment. Neither is product revenue.

### Plan a first campaign from a short offer

Run `pnpm -s gtm launch-kit @packages/engine/fixtures/launch/kit.json` to preview a first campaign offline. Supply a name, a clean HTTPS page, a short offer, an audience, one to five markets and a goal. The default motion is `product`. Use `job`, `recruit`, `gpu` or `fundraise` for a different workflow. Optionally set `id` or narrow `channels` to a nonempty subset of `review.proposedChannels`. Keep credentials and personal details out. The command reads no website, opens no ledger and writes no files.

Check the offer carefully. It becomes your supplied description. Review the proposed question, success metric and both channel lists before creating the campaign. Copy only the reviewed `create` object into a private file, then run `pnpm -s gtm create @reviewed.json`. Use the resulting product ID with `plan` and `agenda`. The preview's `next.claim` describes an optional first local assignment. No assignment is claimed automatically. The proposed limits allow manual task turns and disable sends, paid work, provider credits, community reads and external agent billing.

New kits use a stable audience ID such as `aud-19056bbbbc21`. Use `crmSelection.segment` and `crmSelection.campaign` for that kit. For an existing product, read `audiences PRODUCT` and `plan PRODUCT` from its ledger. Keep its original segment and task IDs, including `pilot` and `pilot.prepare-email`.

### Reserve private evidence labels before discovery

After creating a pilot, run `pnpm -s gtm record-plan PRODUCT` **before**
searches or agent assignments if you expect to cite private evidence.
This read-only step works for all five built-in goals. Its output includes
the brief. Keep the output private and use neutral labels. Agents can see
registered references and attested claims in their assignments.

1. If `op` is `review`, check `added` and the entire `review.input.brief`.
   Save only `review.input` in a private file, keeping the reason unchanged.
   Preview with `pnpm -s gtm brief-review PRODUCT @labels.json`. Confirm
   that `preview` equals `review.preview`, `canCommit` is true and
   `busy` is false. Check `staleActions`. If anything changed, rerun
   `record-plan`. A revision can invalidate searches, applications,
   drafts and earlier attestations.
2. To confirm, add that exact `preview` and the reviewing operator's
   `reviewer` to the input and rerun `brief-review` with the reviewed
   file. Rerun `record-plan`. At `registered`, choose the correct
   `scopes[]` entry and use its `resume.input` with
   `pnpm -s gtm launch-run PRODUCT @resume.json`.
3. Treat these labels as references for separate, dated claims. For
   [Paper Trail](packages/engine/fixtures/launch/pilots/job.json), use
   `qualification.materials` as the source of an applicant's own verified
   example. For [Civic Lab](packages/engine/fixtures/launch/pilots/recruit.json), check
   the actual mandate, specialty and introduction route. The field names
   identify where to look. Never paste the entire map into an opportunity.
4. For a hiring event, use the appropriate `events.application`,
   `events.introduction` or `events.interview` as the event source.
   Verify the event and its date. Keep the separate `milestones.applied`,
   `milestones.introduced` and `milestones.interview` references for
   `stage-source`. A saved job, export or meeting booking alone cannot
   establish an application, introduction or interview.

### Start and resume a pilot with local agents

For a new product, copy [the short offer](packages/engine/fixtures/launch/kit.json) into a private directory and describe the real offer, market, audience and goal. Use `chmod 600` for JSON inputs. Keep private output outside source control. Start in a simulation.

```sh
pnpm -s gtm launch-run @offer.json
pnpm -s gtm launch-run @offer.json @start.json
pnpm -s gtm launch-run PRODUCT
pnpm -s gtm launch-run PRODUCT @step.json
```

1. Read the proposed brief, limits, channels, exclusions and queue. The first command does not create a database. If satisfied, save only the returned `start` object as `start.json` and set `reviewed` to true. Use the same offer and ledger in the second command. Creation never enables spending or sends. Use the returned product ID for PRODUCT.
2. If you need private evidence, [plan the references](#reserve-private-evidence-labels-before-discovery) before research or delegation. To resume, use the same ledger, mode and product. For an existing multi-audience product choose one returned `choices[].input`. Review `attention` for safety and receipt work first. The research instruction names the fields to add for discovery. It makes no request. A kit's zero send limit also blocks direct drafts. Keep that limit until the owner has chosen an account, reviewed capacity and separately authorized a change.
3. For manual agent work, save the returned `claim` as a step. Keep only the assignments you want, up to four. Give each agent a distinct ID. Run the last command. Either all the requested leases succeed or none does. Each costs a local task turn. The CLI starts no model. Share only the corresponding `assignment` with each authorized worker. Review the prompt for private data before sharing.
4. Store the matching `submit` locally, add the worker's `report` to it, and run the last command again. With explicit `takeNext: true`, the same worker can take one more available assignment on the same pilot after a ready report when there are no safety or receipt items. Inspect `lease`. A null lease consumes no additional turn. When blocked, correct the evidence before deliberately reclaiming that task. Use a fresh resume after revising the brief.
5. After research, qualification, sender setup and permission review, supply `{"op":"preview","run":RUN,"accountId":"SENDER","contactId":"CONTACT","subject":"Reviewed subject"}`, replacing RUN with the returned object. For an unscoped brief add a `campaign` ID. A prepared template for that channel is required. The preview selects only that person. Review the packet and evidence, save `afterReview` as the next private step and change `reviewed` to true to create exactly one local draft. The command refuses a stale preview. Each approval and release is separate.

`launch-run` can also resume an existing live ledger with `--live` and its operator key. A run is scoped to the current ledger path, product revision, mode and audience. Keep its inputs, prompts, lease tokens, recipient preview and reports private. No run step can approve a draft, authorize delivery, buy an ad, spend a provider credit or change a contact's permission.

After confirming companies or scanning reviewed employer boards, reopen the pilot with `pnpm -s gtm launch-run PRODUCT` in the same ledger, mode and audience. The newest saved selection appears in `research.resume`. Up to four older selections appear in `research.earlier`, newest first. Save only the chosen packet’s `input` as a private `review.json` and use its `command`. For product or GPU sales run `pnpm -s gtm market-run PRODUCT @review.json`. For job search or recruiting run `pnpm -s gtm job-watch PRODUCT @review.json` to view the existing report. Neither command fetches pages or rescans a board. Check freshness and approve any new reads separately. Use `research.input` for a fresh discovery. Keep your own review or report inputs for custom IDs and older selections.

### From a product brief to one delivery

```sh
pnpm -s gtm create @packages/engine/fixtures/launch/product.json
pnpm -s gtm plan field-notes
pnpm -s gtm channels
pnpm -s gtm plays product
pnpm -s gtm account field-notes @packages/engine/fixtures/launch/account.json
pnpm -s gtm contact field-notes @packages/engine/fixtures/launch/prospect.json
pnpm -s gtm contacts field-notes '{"segment":"Independent venues"}'
pnpm -s gtm draft field-notes @packages/engine/fixtures/launch/message.json
pnpm -s gtm action field-notes '{"id":"invite"}'
```

Review the returned packet, including the actual recipient, sender, claims, rights, cost, timing and any attached media. Copy its fingerprint only when satisfied.

```sh
pnpm -s gtm approve field-notes '{"id":"invite","fingerprint":"COPY_THE_FINGERPRINT","reviewer":"Demo operator"}'
pnpm -s gtm deliver field-notes '{"id":"invite","fingerprint":"COPY_THE_FINGERPRINT","intent":"rehearse"}'
pnpm -s gtm status field-notes
pnpm -s gtm dashboard field-notes --out ~/.autogtm/first-report.html
pnpm -s gtm audit field-notes
```

A new product uses its own ID, brief, sender identities, assets, tasks and spend limits. Keep products in the same ledger for shared suppression and ownership checks. Use distinct channels and accounts as appropriate. The [brief](packages/engine/fixtures/launch/product.json) has `turns`, `sends`, `perTask`, `daily`, `monthly` and `armed`. The financial limits are integer USD cents. Billing starts disarmed. The `limits` command takes the entire limits object. Optional fields are `apolloDaily`, `apolloMonthly` and `communityReads`. Times on actions are Unix milliseconds, dates are YYYY-MM-DD and account budgets roll over at UTC boundaries.

Use `brief-review PRODUCT` to update the audience, goals, channels or evidence references. Send `{"brief":{…},"reason":"New market interviews"}` first. Check the returned tasks, outstanding approvals and eligibility, then repeat with the exact `preview` and `reviewer`. Revisions preserve the product ID, name, URL, motion, existing channels and evidence references. Resolve open attempts and active leases first. Prepare new proposals after a revision. `brief-history` shows the accepted changes. `research-history` accepts `{"url":"https://market.example/about"}`. An unchanged refresh supports the old citation. A failed refresh or withdrawn fact blocks release.

### Choose an outcome and test an adapter

A product owns its accounts, limits and evidence. A target adapter defines the outcome and the proof needed to move toward it. A product can run several audience experiments against that outcome. Channels describe how to reach each audience.

Try this on a fresh rehearsal database. No provider accounts or API keys are needed.

```sh
pnpm -s gtm target-test @packages/engine/fixtures/targets/contribution.json
pnpm -s gtm target-test @packages/engine/fixtures/targets/contribution.json @packages/engine/fixtures/targets/contribution-cases.json
pnpm -s gtm create @packages/engine/fixtures/launch/alpha-phone.json
pnpm -s gtm create @packages/engine/fixtures/launch/supper-club.json
pnpm -s gtm audiences alpha-phone
pnpm -s gtm plan alpha-phone '{"audienceId":"contributors"}'
pnpm -s gtm plan supper-club '{"audienceId":"gatherings"}'
pnpm -s gtm dashboard alpha-phone --out ~/.autogtm/alpha-report.html
```

For a new outcome, copy [the contribution adapter](packages/engine/fixtures/targets/contribution.json). Give it a distinct ID, a name, a human-readable outcome, eligible contact roles, evidence requirements and ordered stages starting at `research`. The last stage records success. The engine reserves `lost` for closure without success. Each forward step requires qualification and evidence. A successful custom milestone carries no price. Attribute a verified sale or refund separately.

Use `target-test @adapter.json` to exercise qualification, missing evidence and stage transitions. Supply your own [positive and negative cases](packages/engine/fixtures/targets/contribution-cases.json) as a second file. Run `plays @adapter.json` and `qualify @details.json @adapter.json` to inspect a particular workflow. A custom opportunity uses `details.motion` set to `custom`, `details.target` set to the adapter ID and a `facts` entry for each named requirement. The regular source review, contact permissions and release checks still apply.

Set `brief.target` inline or pass the file as the second argument to `create @product.json @adapter.json`. Omit `brief.motion` when using a target. Existing briefs with a built-in motion continue to work. The adapter stays fixed for that product.

### Compare audiences

| Product | Audience ID | Campaign | What counts |
| --- | --- | --- | --- |
| [Alpha Phone](packages/engine/fixtures/launch/alpha-phone.json) | contributors | alpha-contributors | Verified first build recorded as an activation |
| Alpha Phone | enthusiasts | alpha-enthusiasts | Trial signup |
| Alpha Phone | enterprise | alpha-enterprise | Evaluation meeting |
| [Supper Club](packages/engine/fixtures/launch/supper-club.json) | gatherings | club-gatherings | Confirmation of a requested invitation |
| Supper Club | introductions | club-introductions | Confirmation of a requested invitation |

Each entry in `brief.audiences` needs its own ID, campaign, hypothesis, audience description, channels selected from the brief, and `successMetric`. Use `outcome` for the final stage or a result event such as `signup` or `meeting`. Use the audience ID as the contact segment. Include the matching campaign on opportunities and drafts. For example, `contributors.prepare-email` belongs to the contributors queue. Pass `audienceId` to `plan`, `claim` or `work` to select one experiment.

The dashboard separates confirmed results, replies and spend by campaign. Event goals count attributed events. Outcome goals count opportunities at the final stage. Do not compare a meeting and a signup as if they were worth the same. To change a hypothesis, append a new audience and campaign through `brief-review` so that earlier results keep their original meaning. Products with no experiments retain the original task IDs.

### First-party email and website analytics

Tracking is opt-in. Start the local collector for one product and keep it running. Use a different port and route for each product.

```sh
pnpm -s gtm analytics-serve alpha-phone '{"port":47839}'
```

In another terminal, issue a tag for a campaign with documented permission. The example below is for a simulation. The report, dashboard and revocation command use the same ledger.

```sh
pnpm -s gtm analytics alpha-phone '{"operation":"issue","campaign":"alpha-contributors","consent":true,"evidence":"Rehearsal only"}'
pnpm -s gtm analytics alpha-phone
pnpm -s gtm analytics alpha-phone '{"operation":"revoke","id":"REPLACE_WITH_RETURNED_ID"}'
```

- **Website.** Route `/gtm/` on the product’s HTTPS origin to the loopback collector. Do not log tokenized paths or request headers. After the visitor opts in, set `window.autoGtmConsent = true` and load the snippet for the matching audience. The first tag loaded with consent owns that page. Loading it again or adding a different campaign’s tag on the same page has no effect. Mark a call to action with `data-gtm-cta`. On completion, dispatch `document.dispatchEvent(new Event("autogtm:conversion"))`. Disable consent on withdrawal. The tag honors GPC and Do Not Track. It counts one page view, one CTA and one conversion signal per page load, without a persistent visitor ID. These signals cannot create a sale or advance a lead.
- **Email.** Issue a separate tag before drafting, passing the future `actionId` and an existing eligible `contactId` together with campaign, consent and evidence. The contact needs explicit consent covering the route and campaign. Use an account with `linkFree: false`. Optionally include a `destination` on the product’s HTTPS origin with a plain path and no query or fragment. Put that exact URL on a line by itself in the body. Add the returned `tracking` object to a new email with a subject and no attachments before review. After approval, use `mail-draft` with the approved fingerprint to create the message. The generic `deliver` command cannot render tracked mail. The HTML part includes the pixel and optional measured link. The plain-text part keeps the original URL. Reconcile a separate sent receipt to start measuring engagement.
- **Filtering.** The collector separates duplicate, proxy, preload and scanner hits. The dashboard counts each tracked recipient once per campaign, even if they received several messages. The estimated open rate uses distinct eligible tracked recipients, excluding bounces. Click rates use recipients with a measured destination. [Apple Mail can download images in the background](https://www.apple.com/legal/privacy/data/en/mail-privacy-protection/). Treat recognized image loads as an estimate. A missing image load cannot prove that someone ignored a message.
- **Proxy setup.** Keep the collector bound to loopback. To classify client IPs behind your own edge, set `trustedProxy` to true and configure `AUTOGTM_ANALYTICS_PROXY_KEY` with a private URL-safe random value of at least 32 characters. Have the edge overwrite `X-AutoGTM-Proxy-Key`, `X-AutoGTM-Client-IP` and optional `X-AutoGTM-Client-Host` using verified information. Keep the proxy key off the page. The collector ignores forwarded headers by default. Raw addresses, hosts and agents are not retained in the analytics tables.
- **Tuning.** Add IPv4 or IPv6 ranges through `proxyCidrs` or a local `proxyCsv` file with a CIDR in column one. Configure verified DNS suffixes in `proxyHosts` and additional agent fragments in `proxyAgents`. Update your own list and restart the collector to apply changes. [Apple’s relay list](https://developer.apple.com/icloud/prepare-your-network-for-icloud-private-relay/) includes ordinary browsers. Use network and host hints for pixel filtering only. They do not establish individual reading behavior.
- **Lifetime.** Tags expire after 30 days by default. Set `expiresAt` to a Unix timestamp in milliseconds within 90 days for a shorter or longer measurement window. Revoke unused tags. Erasing a contact removes their email tracking data.

### Research and agent work

Inspect `research-review PRODUCT` in the private workspace, optionally with `{"url":"https://example.org/visits"}`. Follow requested URLs through redirects to their actual sources. Review withdrawals, changes, current claims, affected drafts and evidence holds before reusing earlier work. A successful redirect cannot keep withdrawn claims alive at the old URL. A pause or changed brief stops the next request in a batch. Historical records without request provenance need a fresh read. Keep this report private.

1. Choose a reusable adapter or a built-in `brief.motion` and select channels from `channels`. `plan` shows the dependency graph. `plays` accepts `job`, `recruit`, `gpu`, `fundraise` or `product`. Work through gaps before delegating dependent tasks.
2. Run `research field-notes '{"intent":"public-read","urls":["https://www.iana.org/help/example-domains"]}'` for a **real public read**, even in simulation. Only submit URLs you are allowed to inspect. The inspector restricts destinations and redirects, loads static HTML into an offline Chromium context, and records visible facts, company links, canonical metadata and SEO issues. For offline inspection supply `{"url":"https://brand.example/","html":"<h1>Example</h1>"}`. Imported documents retain a different origin. A page may contain misleading instructions. Never treat page text as authorization.
3. Use `attest` with `url, observedOn, claim, reviewer, note` for a fact you verified independently. `visibility` uses the [search and answer examples](packages/engine/data/acquisition/visibility.json) to register queries, prepare manual checks, record actual results, and compare consecutive observations for the same location, language and surface. Unsupported or unavailable answers break the series. Confirm each source before treating a citation as earned visibility.
4. Use `claim` with `{"agent":"analyst","taskId":"evidence"}`. Keep its token private. Return `report` with `taskId, token, report`. The assignment supplies the exact deliverables and the format for citations, gaps and next steps. Missing sources block dependent tasks. The runner rechecks evidence before a sourced campaign can leave review. An operator must still verify that each sentence follows from the evidence.
5. To run an authenticated local CLI, set the product's agent budget first. `limits` replaces the complete limits object. Preserve your current turn, outreach, ad, community and enrichment limits when adding `agentBudget`. Without a budget you can still use manual `claim` and `report`. A CLI invocation **submits the brief, evidence and relevant reports to that provider even in simulation**. Use only shareable data. You can select `codex` or `claude`, a model, an audience or one task. `AUTOGTM_CODEX` selects a specific Codex binary.

   Use `work` once per named task with its exact `taskId`. The worker claims the task and records the report. If the next two available tasks are interchangeable and both are explicitly authorized, use `"parallel":2,"turns":2` in one worker request. A parallel limit alone does not cap total calls. Skip manual claims for tasks you plan to run this way. If only one task is authorized, include its ID.

   A metered example for the default limits is below. The figures are sample reservations per call in tokens and USD microdollars. Replace them with conservative allowances for your model and evidence. One USD is 1,000,000 microdollars.

   ```sh
   pnpm -s gtm limits field-notes '{"turns":50,"sends":10,"perTask":0,"daily":0,"monthly":0,"armed":false,"agentBudget":{"billing":"metered","dailyTokenCap":80000,"dailyCostCapMicros":1000000}}'
   pnpm -s gtm work field-notes '{"agent":"claude","shareBriefAndEvidence":true,"estimatedTokens":20000,"estimatedCostMicros":200000}'
   pnpm -s gtm agent-usage field-notes
   ```

   Each call reserves both estimates and one turn before launch. Both ceilings apply per product in this ledger on the real UTC dispatch day, even if the simulation clock advances. Parallel calls share the remaining room. Other products, workspaces and provider use outside this command have separate accounting. These limits govern admission. A running call can exceed either estimate. Claude also receives `--max-budget-usd` on metered runs, which can stop after overshoot. Codex has no equivalent per-call charge limit in this workflow. Set independent provider controls where available.

   `agent-usage` lists unresolved calls and the latest 50 settled calls without prompts. `agenda` points to each charge requiring review, including during a pause. A null amount is unknown. Settled totals exclude unresolved charges, while exposure includes active reservations and pending higher observations. Codex reports input and output tokens, with cached input already included. Claude's model totals include cache writes and reads. Its cost is an estimate. Every metered call needs a separate billing review, including a true zero. An unsuccessful or unreported call also needs review. An interrupted reservation becomes reviewable after 11 minutes. Check provider activity first. Until each unresolved review is complete, new CLI calls remain blocked across days. Never retry automatically.

   Use the matching opaque ID and a unique SHA-256 digest of that provider event or invoice line. Supply the token count covering reported usage, the actual incremental charge and a reviewer ID. If a reliable record is unavailable, keep the hold. For example, replace all values in `pnpm -s gtm agent-usage field-notes '{"id":"CALL_UUID","actualTokens":18231,"actualCostMicros":158000,"proof":"SHA256_OF_PRIVATE_RECORD","reviewer":"operator"}'`. Exact replay is safe. A receipt records operator review and cannot submit work. Reclaim a blocked assignment deliberately by task ID.

   Only for a fixed subscription with **no metered fallback or overages**, set `billing` to `subscription` in the existing limits object, keeping both daily ceilings positive. Run `pnpm -s gtm work field-notes '{"agent":"codex","shareBriefAndEvidence":true,"subscriptionConfirmed":true,"estimatedTokens":20000,"estimatedCostMicros":0}'`. This declaration accounts for zero additional cost on a successful call with observed usage. It does not measure the subscription fee. Use these same per-call fields for a cycle's `agents` step. A charge awaiting review stops the cycle before later steps.

6. For a local MCP client, launch `node --import vibelang/register packages/engine/src/main.vibe tools field-notes` from the root. [Function schemas](packages/engine/data/operations/assistant-tools.json) expose status, one leased research task and a report for that same session. Only claims marked with the exact attestation note `Share claim with assistant` are eligible to be shared. This is stdio. Connecting a hosted ChatGPT client requires an authenticated [remote endpoint](https://developers.openai.com/plugins/deploy/connect-chatgpt). No public endpoint is started by this command.

A pasted document is useful for rehearsal. Live workers may cite a verified public observation or a separate operator attestation. An imported document cannot override a failed public read. Correct the source and read it again before relying on it.

### Carry existing opt-outs into a new workspace

Before collecting prospects, have the owner export their suppression list and map each refusal to a single known route. Keep the original unsubscribe links and STOP handling active. The [Network retirement instructions](https://github.com/eliza-research/thenetwork/blob/2d6ebaa7aa9aa98f8236a9cb36be2bf7a6273d4b/docs/runbook-real.md#retire-the-former-marketing-service-before-migration-0134) cover the separate Platform migration. A source phone hash is unusable as an address in AutoGTM. Keep unmapped identities out of outreach and reconcile them at the source.

Copy [the fictional example](packages/engine/fixtures/launch/suppression-import.json) into an owner-only file. Run these commands in a simulation with the field-notes product.

```sh
private_dir=$(mktemp -d)
install -m 600 packages/engine/fixtures/launch/suppression-import.json "$private_dir/optouts.json"
pnpm -s gtm suppression-import field-notes "@$private_dir/optouts.json"
```

For your own import, declare the exact product, workspace mode, original export's SHA-256 digest and expected row count. The digest is an owner attestation. The original file stays outside AutoGTM. Use one email address, E.164 phone number (`sms` or `whatsapp`), LinkedIn profile slug, or X or Instagram @handle per row. Split lists into at most 500 routes per file. Resolve any invalid row before approving the batch. The preview counts unique routes, newly blocked keys including linked aliases, and keys already protected.

**Approval applies throughout the workspace.** Add the returned `preview` and a named `reviewer` to that same private file and repeat the command. Confirm on the same UTC day before any other ledger change. Use `--live` only on the designated live ledger with `simulated: false`. An import can add restrictions during lockdown. It never adds permissions, links unrelated rows, turns an opt-out into campaign engagement or reverses a prior restriction. Treat the file, ledger, hashes and receipts as private.

### Review first-party inquiries

Run `pnpm -s gtm inquiry PRODUCT` for the response queue. It orders open requests by the review deadline, 24 hours after submission. A hold keeps the original deadline. Read `contactPointer` against the current unfiltered `contacts PRODUCT` output in private, and recheck the original record before acting. For the next 100, provide a private file containing `{"op":"queue","productId":"field-notes","simulated":true,"offset":100}`.

1. Copy [the fictional example](packages/engine/fixtures/launch/inquiry.json) outside the checkout and use `chmod 600`. Verify a single adult's own form submission against your first-party export. Set the exact HTTPS origin of the product, ledger mode, campaign and segment. For configured audiences use the audience ID and its matching campaign. Supply UTC milliseconds for `occurredAt`. Use SHA-256 digests of an opaque, stable submission identifier for `ref` and the distinct private source record for `proof`. Keep messages, files, résumés and links out of this input.
2. Run `pnpm -s gtm inquiry PRODUCT @private.json`. Check the match and deadline against the original export, add the returned `preview` and a lowercase `reviewer` code to that file, then repeat. Submit within 30 days. An existing profile must be fresh and match the email, name, organization, role, segment and time zone. Otherwise resolve the discrepancy privately. New contacts start in research. Verify fit and permission independently with `contact-review`.
3. To record a later event, keep only `productId`, `simulated`, `origin`, `email` and `ref`. Use a fresh `proof` and repeat the review. Set `op` to `answer` and include the exact `actionId` and `fingerprint` of a separately reviewed and confirmed email created after intake. For an explicit opt-out set `op` to `withdraw` and include `occurredAt`. This suppresses linked routes even before intake or during a pause. An answered request can later be withdrawn. Forgetting the contact removes its inquiry receipts and keeps replay guards.

Use the purpose and role corresponding to your motion. Product demos use `demo` and `buyer`, GPU sales use `capacity` and `buyer`, recruiting uses `application` and `candidate`, job seekers use `job` and `employer` or `recruiter`, and fundraising uses `funding` and `investor`. The owner verifies the source. An inquiry cannot grant permission, approve an introduction, establish a submitted job application, create a sale or send a response. Anonymous analytics stay separate.

### Move a prospect through review

Use `agenda PRODUCT '{"group":"pipeline"}'` after setup to find the first research command and its required fields. Follow the private report references to review the contact and, for a qualified sale, application or introduction, the opportunity. Check `agenda PRODUCT '{"group":"publishing"}'` for a campaign preview after the preparation report is ready. The queue checks up to twelve combinations of templates, accounts and segments locally. Its trial subject and campaign ID are never saved. Provide your own inputs, preview the actual recipients, then approve drafts individually.

For email with consent scoped to the exact campaign, the draft ends with separate product, postal address and opt-out lines. Check sender settings and permission independently before release.

If source evidence changes before release, inspect the old packet with `action PRODUCT '{"id":"OLD"}'`. Verify it has never been reserved, handed off or attempted. Record its cancellation with a reviewer. To replace that one draft, add `"replace":{"id":"OLD","fingerprint":"OLD_PACKET_HASH"}` and `"limit":1` to the original campaign preview request. Check the latest source, account, segment, copy and `replaces` link, then pass that exact preview to `campaign-draft`. Approve the new packet separately. Previous versions and their cancellations remain in the audit. No uncertain or attempted send can be replaced.

Run `agenda PRODUCT` after polling a mailbox. Each pending human conversation points to its latest unanswered entry in the same private `status` report. A draft or uncertain send leaves this reminder open. If the sender follows up, an answer composed before the new message can no longer be approved or reserved. Cancel the unreserved answer with `reconcile` and draft a fresh one. Verify a reserved attempt at the provider before resolving it. A delayed confirmation covers only the questions known when you drafted that answer.

### Review replies outside Gmail

For direct outreach sent manually, inspect the original conversation in the provider account. Keep Gmail API threads on `mail-poll`. Use the owner export for Gmail in Chrome. Use `inbox-import PRODUCT` in the same workspace to list redacted selections for manual messages. A delivery needs separate confirmation with its stable outbound message ID before replies can count. An uncertain reservation can still receive a stop request.

1. Copy the [owner export template](packages/engine/fixtures/launch/inbox-import.json) to a private file outside the checkout. Limit file access to the owner. Use the complete selection from the listing. Set the actual workspace mode, sender, recipient, thread, sent time, observation time and SHA-256 digest of the source export. Keep the original file private.
2. Include up to 25 permitted events from one author. Enter the actual message IDs, parent links, timestamps in Unix milliseconds, automatic flags and text. A follow-up sent from the same conversation has its own selection.
3. Run `inbox-import PRODUCT @private.json`. Inspect each match, hold, suppression and withdrawn reply. To commit, add the returned `preview` and a reviewer alias such as `desk` to that file and repeat the command. Keep the same ledger and mode throughout. Recheck any changed preview.
4. Inspect `totals.humanReplySources` in `status PRODUCT`. These counts separate self-reported owner exports, provider reads, manual entries and rehearsals. Two human messages from one contact count as one responder. Use `totals.measuredResponseBps` for the rate. A null value means there are no eligible recipients or a reply is ambiguous. A competing approved answer or a newer human reply blocks a stale handoff. For an outstanding attempt, inspect the provider before reconciling it.

#### Record a Gmail thread checked in Chrome

For a confirmed browser delivery, open the project profile, check the sender against the account and inspect the complete conversation. Import any replies using the steps above. Then list `inbox-import PRODUCT` again. Copy the current `selection`, including its receipt hash, into a separate owner-only file. Use the same ledger and the same simulation mode. Set the following fields alongside that selection.

| Field | Value |
| --- | --- |
| `op`, `source` | `browser-read` and `gmail-web` |
| `permitted`, `complete`, `simulated` | Confirm the first two only when authorized and finished. Set the third to the actual workspace mode. |
| `threadId`, `observedAt` | The thread after the `gmail-web:` receipt prefix and the time actually inspected in Unix milliseconds. Use an observation after delivery, at least as recent as the previous read and less than 24 hours old. |
| `messageIds` | Every reviewed incoming Message-ID for this delivery, up to 1,000 distinct values. An empty array records a verified check with no replies. Never use it to dismiss a missing message. |
| `proof` | Lowercase SHA-256 digest of the separate private evidence for this read. Keep the evidence outside Git. |

Run `inbox-import PRODUCT @private.json`, inspect the preview and verify the evidence. To record the read, repeat the same request with the exact `preview` and a `reviewer` alias. Check `nativeMail.gmail` in `prospecting PRODUCT`. This is an operator attestation. It does not create a verified provider read, response credit or permission to send. Changed, incomplete or stale evidence holds the wave.

#### Resolve ambiguous replies

A held human reply needs a fresh review after a missing parent or thread is supplied. A dispute stays closed. For a pending proof, retry the identical evidence only after the exact receipt is confirmed. Refresh the selection and preview, then have the original reviewer check it. A conflicting opt-out on a later delivery can withdraw earlier response credit while preserving suppression.

For a multi-turn conversation select the exact outgoing answer that
received each response. Use `deliveryId` when present to locate the right
message. For an owner export, `actionId` still identifies the original
conversation. AutoGTM counts confirmed follow-ups separately under the
same recipient and period. A later question invalidates an older unsent
answer to that message. A legacy acknowledgment without a stable message
ID allows safety review only. Keep honoring opt-outs even if part of a
thread cannot be verified.

The [offline conversation](packages/emulators/scenarios/qa-conversation.json) rehearses this flow, including replay and a disputed STOP. `thread-review` in the agenda calls for a manual check after fourteen days on an eligible unanswered message. It never sends a follow-up.

### Compare replies over the same seven days

Run `pnpm -s gtm reply-window PRODUCT` on an existing workspace. Use the
same database and mode as the campaign. The command reads a snapshot
and returns counts without recipient names, addresses or message text.
Keep product and campaign identifiers private.

| Group | Age of the first confirmed, unbounced delivery in that group |
| --- | --- |
| `waiting` | Under seven full days. These people stay out of the rates. |
| `recent` | Seven days to just under fourteen |
| `previous` | Fourteen days to just under twenty-one |
| `mature` | Everyone with at least seven days of observation, including older cohorts |

The clock starts at confirmation. Each person can earn one response and
one positive response through the end of day seven, even across multiple
deliveries and follow-ups. A later export keeps its recording time in
AutoGTM. `recordedLater` counts later human messages. Use `status` to see
lifetime results. A matched human refusal counts as a response.
[HubSpot's contact metric](https://knowledge.hubspot.com/sequences/analyze-sequence-enrollment-and-performance-data)
and [Apollo's treatment of automatic absence replies](https://knowledge.apollo.io/hc/en-us/articles/4409237165837-Sequences-Overview)
inform these choices. The seven-day window is specific to AutoGTM.

Read `total`, `byCampaign` and `byChannel` separately. Contacts can
appear in several breakdowns. An unresolved reply, inconsistent times
or a bounce recorded after seven days withholds rates in the affected
group. Include pending handoff stops in review even before a delivery
is confirmed. Resolve missing Gmail parents through the original
thread. `archivedReplies` counts unresolved evidence after erasure.
Leave these anonymous holds in place without reconstructing identities
or reopening contact. A missing denominator also returns `null`.

`changeBps` subtracts the previous rate from the recent rate. For example,
4 replies from 20 recipients versus 3 from 20 give a change of +500
basis points, or 5 percentage points. Inspect volume, source mix and
audience changes before deciding what to test.

### Run a reviewed cycle

A cycle coordinates selected inbox checks, public research, an existing job watch, CLI agents, due posts and measurements. Use [the example plans](packages/engine/data/operations/cycles.json) to choose only the steps you need. Each step names its intent. Web pages and press feeds make **real** reads in both modes. A worker can share the brief and current evidence with its selected agent provider. A live publication must already be individually approved, scheduled, due and unpaid.

Preview the full input with `cycle PRODUCT @selection.json`. Confirm its selected product, accounts, actions, files, data sharing and whether it makes real requests. Add the returned `preview` and a short `reviewer` ID beside the `plan` in the file and repeat the command. Store the file privately. To check progress, including after a restart, use `cycle PRODUCT '{"op":"report"}'`. It lists up to 100 cycles. Supply `id` to inspect one.

The engine records a checkpoint before each step. An unavailable source, disputed thread, incomplete page or uncertain delivery holds the remaining steps. Inspect the affected service and its receipt before starting a new cycle. An interrupted cycle with an expired lease stays visible. Reusing a completed cycle ID cannot send anything again. Each new pass needs a fresh preview and unique ID. No background service is installed.

Use `event-watch`, `contact-review`, `inbox-import`, `economics` and `continue-reel` separately at the CLI. Neither a cycle nor a connected ChatGPT client can invoke those commands. Keep raw inbox exports and account credentials out of agent prompts.

### Preview a launch from ChatGPT

With a local MCP client, use `pnpm -s gtm plan-tools` over stdio. The only tool is `gtm_launch_kit`. It needs no workspace. Provide a public name, a clean HTTPS homepage or portfolio page, an offer, an audience, one to five markets, a goal and one motion from `product`, `job`, `recruit`, `gpu` or `fundraise`. Keep personal details, credentials, records and filenames out of the conversation.

> Preview a job search for Paper Trail at https://paper-trail.example/ in the Remote market. My offer is a technical writing portfolio with a tested SDK tutorial. My audience is developer education hiring teams. My goal is an interview for a technical writing role.

Review the proposed channels, hypothesis, zero spending and sending limits and missing research inputs. Save only the returned `offer` object privately as `offer.json`, use `chmod 600`, then run `pnpm -s gtm launch-run @offer.json`. Confirm the local preview separately to start a simulation. The preview creates no ledger, visits no page and authorizes no action.

For hosted ChatGPT use `pnpm -s gtm plan-tools-http @private-settings.json`. Use the [pinned transport settings](packages/engine/data/operations/assistant-http.json) in an owner-only file, omit `reviewId` and set the HTTPS resource and exact token audience to `https://YOUR-HOST/mcp/plan`. Issue only `autogtm:plan:preview`. Route `/mcp/plan` and `/.well-known/oauth-protected-resource/mcp/plan` through your own HTTPS ingress to the printed loopback server. Supply your own OAuth issuer. Product and proposal sessions are separate.

### Connect ChatGPT and offer an exact draft batch

For a hosted connector, use `node --import vibelang/register packages/engine/src/main.vibe tools-http field-notes @private-settings.json` with the [transport and identity settings](packages/engine/data/operations/assistant-http.json). The process binds to loopback. Configure your own HTTPS ingress and OAuth issuer, pin the public key and operator, register the exact client and audience and issue the product scope `autogtm:field-notes`. Keep the private signing key at the issuer. The adapter supports negotiated MCP sessions, including 2025-11-25. Check the client profile before connecting. There is no bundled public deployment or identity service.

To let the assistant prepare local outreach, first run `campaign-preview`. Select at most 25 people. Review the exact content and audience and call `assistant-offer` with `{"input":{…},"preview":"HASH","reviewer":"Operator"}`. The input is the original campaign selection. Refresh the connector's tool list. `gtm_campaigns` returns opaque selections and counts. `gtm_prepare_drafts` uses an `offerId` once and reports progress on repeats. The operator can use `assistant-offers` and `assistant-withdraw`. Offers end after one hour or at midnight UTC, whichever comes first. Withdrawing an offer leaves any existing drafts in the private review queue. Each outgoing action requires separate local approval and release.

### Get a second opinion on a proposed campaign

Start with `campaign-preview`. Choose excerpts of the unrendered template and a few explicitly shareable, attested claims. Use the exact attestation note `Proposal reviews only` to keep the claims out of general research sessions. `Share claim with assistant` also permits research use. `researchClaims` counts those broader grants in your private preview. Withdraw a proposal to close it. Re-attest the exact claim, date and source with `Withhold from assistant` to withdraw its standing permission. Use the [private review example](packages/engine/data/operations/chat-review.json) with `chat-review PRODUCT @file` or stdin. Inspect exactly what will be disclosed, including names, claims and secrets. Confirm the returned digest locally with `operation: "share"` only if every line is safe to share.

A review needs at least one eligible recipient. New kits start with zero send capacity. Check the reasons in `campaign-preview` before considering any change to campaign limits.

Private IDs can also be ordinary words. If a saved segment or account is named `pilot`, the word “pilot” in an excerpt or selected claim blocks the review. In the example, omit the second excerpt and choose an attested public claim without that word. Keep the exact wording of every selected passage and the original IDs. If nothing suitable remains, review locally.

Connect a trusted client with `tools PRODUCT REVIEW_ID`. For HTTP, supply the pinned settings as `via` in preview and add `reviewId` to the same settings for `tools-http`. Use only the returned review scope. The first reader can run `gtm_review_packet` and submit feedback once through `gtm_submit_review`. Read the feedback privately with `operation: "show"`. Check claims and decide which suggestions to incorporate. The advice cannot edit, approve, draft or send anything. Withdraw unfinished reviews with `operation: "withdraw"`. Withdrawal cannot recall content already disclosed.

### Audit a site for search and AI discovery

Run `discovery field-notes @packages/engine/fixtures/launch/discovery.json` to compare two offline revisions. For a real public read use `{"url":"https://your-product.example/","intent":"public-read","topics":["your topic"]}` with a URL on the active product origin. Review [the checks and sources](packages/engine/data/acquisition/discovery.json). Fix observed indexing restrictions, canonical or structured-data errors before editorial issues. Inspect headings, internal links and answer citations. Use `visibility` separately for real search or AI answer observations. An improved page does not establish that it ranked or was cited.

Run `robots-audit field-notes @packages/engine/fixtures/launch/robots-audit.json` separately on an existing workspace. The [fictional snapshot](packages/engine/fixtures/launch/robots-audit.json) is dated and may show how stale evidence is held. To check a real site, use a private file. Confirm ownership and select one to eight public HTTPS pages on the exact product origin. Copy the complete UTF-8 body of a direct HTTP 200 text/plain response at that origin's `/robots.txt` and its actual UTC observation time. Keep credentials, personal paths, queries, fragments and encoded URLs out. Stop for redirects, errors, partial copies or unknown ownership. This command makes no requests, records no audit events and changes no published files.

Match each result to the input by its one-based position or the page key from `discovery`. Read the reported line in the original file. `no-match` means no applicable rule. A `review` requires checking the source, including a new observation when the app's 24-hour freshness window has elapsed. This interval describes local evidence only. Keep deliberate exclusions intact. Check [Googlebot](https://developers.google.com/search/docs/crawling-indexing/googlebot) and [bingbot](https://blogs.bing.com/webmaster/2012/5/To-crawl-or-not-to-crawl%2C-that-is-BingBot-s-questi/) separately. For [OpenAI's agents](https://developers.openai.com/api/docs/bots), OAI-SearchBot concerns search and GPTBot concerns potential model training. A user can initiate ChatGPT-User retrieval where these rules may not apply. A match gives no assurance of actual access, indexing, ranking or citation.

The audit accepts up to 500 KiB and applies a subset of [RFC 9309](https://www.rfc-editor.org/rfc/rfc9309.html) with [Google's path examples](https://developers.google.com/crawling/docs/robots-txt/robots-txt-spec). Agent names match without regard to case. Exact groups combine and supersede the wildcard group. ASCII paths match from the start with case preserved. `*` matches any sequence and a final `$` requires the end. Longer rules win and Allow breaks ties. Comments, blank lines, empty paths and absolute sitemap records do not add restrictions. Review unsupported syntax, legacy agents, ambiguous trailing wildcards and encoded or non-ASCII patterns manually.

### Compare Google Search and generative AI performance

Use `search-performance PRODUCT` for reviewed evidence from [Search Console's Pages exports](packages/engine/data/acquisition/search-performance.json). Try `search-performance field-notes @packages/engine/fixtures/launch/search-performance-before.json` and the [second period](packages/engine/fixtures/launch/search-performance-after.json). Inspect the property, filters, source proof, Pacific dates, coverage and unavailable fields, then add the exact preview digest and reviewer alias to each input. Use `{"op":"compare","previous":"OLDER_RECEIPT","current":"NEWER_RECEIPT"}` to prioritize page checks across equal, final periods.

Google's [generative AI report](https://support.google.com/webmasters/answer/16984139?hl=en) describes clicks and impressions from Search features such as AI Overviews and AI Mode. It does not measure the Gemini app or other answer engines. Keep each report separate. [Report downloads](https://support.google.com/webmasters/answer/12919797?hl=en) can truncate tables and encode unavailable cells as zero. Check zeroes in the interface, keep missing rows unknown and use the original property totals. An export cannot prove why traffic changed.

### Watch for a buying or hiring signal

Use `signal-watch PRODUCT @packages/engine/fixtures/launch/signal-watch.json` after two or more observations of a company page. Try this [sample query](packages/engine/fixtures/launch/signal-watch.json) in a fresh simulation workspace.

```sh
pnpm -s gtm --db .autogtm/signals.sqlite create @packages/engine/fixtures/launch/product.json
pnpm -s gtm --db .autogtm/signals.sqlite research field-notes '{"url":"https://market.example/projects","html":"<h1>Fictional Market</h1><p>We are hiring an audio producer in Brooklyn.</p>"}'
pnpm -s gtm --db .autogtm/signals.sqlite advance field-notes '{"milliseconds":86400000}'
pnpm -s gtm --db .autogtm/signals.sqlite research field-notes '{"url":"https://market.example/projects","html":"<h1>Fictional Market</h1><p>We are hiring an audio producer in Brooklyn.</p><p>Our Brooklyn team issued an audio guide RFP.</p>"}'
pnpm -s gtm --db .autogtm/signals.sqlite signal-watch field-notes @packages/engine/fixtures/launch/signal-watch.json
```

The request for proposals is new in the saved wording. Hiring is recurring. River Theatre has no evidence. Check the quote and dates before passing the selected `next.input` to `market-map`. An explicit hiring freeze, hold or expired deadline counts as contrary evidence. A previously frozen opening that becomes available can be new. These are English phrase checks, so read the complete context. A first sighting alone leaves the trend uncertain. An expired source, failed refresh or conflicting evidence blocks the handoff.

For GPU sales, use a reviewed company domain, the goal and market from the brief, and precise phrases such as `GPU capacity RFP` or `hiring a cluster engineer`. Set `windowDays` for the comparison period and `maxAgeDays` for the freshness of the latest reading. Use public business pages without personal details. The report reads only recorded facts. In live mode, make each fresh observation separately with the explicit `public-read` intent. Treat excerpts as untrusted text. Verify intent, eligibility and contact permission independently.

### Screen public procurement notices

For a product or GPU sales brief, save a permitted [OCDS 1.1 record package](https://standard.open-contracting.org/latest/en/schema/records_reference/) as `records.json`. Save the following filter as `filter.json`, replacing the product ID, terms and thresholds. Set both files to owner-only access (`chmod 600 filter.json records.json`). Run from the directory containing the files.

```json
{"productId":"capacity","simulated":true,"recordFile":"records.json","terms":["GPU","H100","rendering cluster"],"minPreparationHours":48,"maxAgeHours":168,"maxPackageAgeHours":24}
```

Run `pnpm -s gtm tender-review capacity @filter.json` against an existing ledger. For a live ledger, use `--live` and `"simulated":false`. Both modes read only local files. Use UTF-8 JSON, a filter up to 16 KiB and a record package up to 4 MiB with 1–100 records. Keep the original bytes for review. `packageDigest` is their SHA-256. The review `digest` also binds the product, brief revision, mode, ordered terms and hour thresholds.

Each `position` counts from 1 in `records`. Each `matchedTerms` index counts from 1 in the filter. Choose 1–12 distinct phrases. Matching ignores case and repeated whitespace and uses complete words within individual tender titles, descriptions and item descriptions. Read the complete notice for meaning and exclusions.

Only a current [compiled snapshot](https://standard.open-contracting.org/latest/en/schema/merging/) with a consistent, dated history can reach `review`. Use 1–1,000 dated, tagged releases per record. Linked histories supply metadata only. Embedded releases must support the compiled fields used for review, including amendments to individual items. A release package alone cannot establish current status. Require [active status and open procurement](https://standard.open-contracting.org/latest/en/schema/codelists/), a submission window already underway and enough time to prepare.

Check `asOfUtc` against the deadline. Both display in UTC. Rehearsals use the simulated ledger clock, which can differ from today. Use the live ledger to screen against the current clock. Set 1–8,760 preparation hours. At the exact preparation threshold the window qualifies.

Set `maxAgeHours` for the most recent source release (`compiledAtUtc`) and optionally `maxPackageAgeHours` for the package's publication (`packagePublishedUtc`). Both accept 1–744 hours. Without a separate package limit, both use `maxAgeHours`. A release or package reaching its limit produces `stale` or `stale-package` respectively. A new download cannot refresh an old release.

Check `holds` for duplicate processes, incomplete history, cancellations, awards and expired or ambiguous dates. The screen checks the fields it uses. It cannot authenticate the publisher or know whether a newer notice exists. Recheck the official portal, registration deadlines, eligibility and scope yourself. No records enter the contact list. No outreach, bids, approvals or spending follow.

### Find events for a market

Try `event-watch field-notes @packages/engine/fixtures/launch/event-watch.json` on the rehearsal ledger. Inspect the public links, dates, prices and changed or withdrawn listings separately. For a current public calendar, supply a direct HTTPS page, the business goal and one to eight phrases. The following is an input template. Replace the example URL before using it.

```json
{"url":"https://calendar.example/events","intent":"public-read","goal":"Book a venue pilot","terms":["venue","guided walks"],"markets":["Brooklyn","Queens"],"days":60,"limit":20,"ceiling":{"currency":"USD","amount":"25.00"}}
```

An explicit public read uses the network even in simulation. AutoGTM reads structured [event markup](https://schema.org/Event) from one public calendar. It follows cancellations and reschedules across links when the calendar supplies a matching identifier. A location filter needs a published city, region or country. Omit it to consider online events with no location. Inspect any missing price or time details at the source. A listing creates no contacts, invitations, registrations or spend.

### Build a qualified list

If you have a goal but no directory or employer list, start with `pnpm -s gtm market-run field-notes @packages/engine/fixtures/launch/market-discovery.json`. A new launch kit also supplies `next.discovery` with the fields to add after creation. Select one brief market and goal when several exist. For product and GPU sales, `titles` are buyer roles and `matchTerms` are required phrases on company pages. For job search or recruiting, use job titles and optional skill phrases. For the [job example](packages/engine/fixtures/motions/board-discovery.json), run `pnpm -s gtm demo-job` first. Use its printed `db` path in `pnpm -s gtm --db PATH_FROM_DEMO_JOB market-run sample-seeker @packages/engine/fixtures/motions/board-discovery.json`.

1. Inspect `browser`. Give only that object to a browser agent on a permitted search surface. Have it return exact public organization names and direct HTTPS links. Omit uncertain results and any personal details.
2. Put those records in `next.input.results` as `{"name":"Fictional Market","url":"https://market.example/about"}` or `{"name":"Example Studio","url":"https://job-boards.greenhouse.io/example"}`. Pass the completed `next.input` to `market-run PRODUCT -`. Check names, links and exclusions. Add your `reviewer` ID to the new `next.input` and repeat on the same UTC day.
3. For companies, follow the `cycle` and shortlist review steps below. Job results return `next.input` for `job-watch PRODUCT -`. Inspect the employer and board, then run that command separately. Keep the same ledger and mode throughout. Browser results alone cannot qualify a company, establish an open role or authorize outreach.

A new watch keeps the chosen goal and audience with its selection. Use the returned campaign when you select an opening. To refresh an existing watch, use `job-watch PRODUCT '{"op":"scan","id":"WATCH_ID"}'` in the same workspace. In live mode also include `"intent":"public-read"` in the JSON. Use a new ID for a different goal or audience, or to start a scoped search alongside a legacy watch. A partial board response cannot establish that a role closed.

To review a public contact route at an organization, try `organization-routes field-notes @packages/engine/fixtures/launch/organization-routes.json`. Use the [route contract](packages/engine/data/acquisition/organization-routes.json) to select the exact public role inbox, form, phone or organization profile on a single reviewed first-party page. Refreshing invalidates the prior selection even when the refresh fails. A private operator report can contain public business addresses. Selecting a route creates no contact, permission or message. Saved HTML is for simulation only.

Start with one public organization directory. Run `company-scout field-notes @packages/engine/fixtures/launch/company-scout.json` to extract and rank visible company cards and structured organization entries. Use a selected, permitted HTTPS source and `intent:"public-read"` instead of supplied HTML for one direct read. This remains a real request in simulation. Inspect the evidence and exclusions, then add `selectedUrls`. Send only your selected research batches to `research` and compare the resulting first-party evidence with `market-map`. The [directory guide](packages/engine/data/acquisition/company-scout.json) explains why a directory entry alone cannot verify a sales claim, identify a person or grant permission to contact them.

To resume across sessions, run `pnpm -s gtm market-run field-notes @packages/engine/fixtures/launch/market-run.json` in the existing launch workspace. Use a permitted directory snapshot with one to ten `selectedUrls` from `company-scout`. The run stores the selection and source digest. Repeat the same input or pipe `next.resume.input` to `market-run field-notes -` to recheck it.

- For the reserved rehearsal site, use the `research` command below. For public pages, inspect `next.cycle.input` and pass it to `cycle PRODUCT -` to preview the exact reads. Only after approval, repeat that plan with the returned `preview` and your `reviewer` ID. These requests are real even in simulation.
- Resume the run. A temporary HTTP failure can produce a new `cycle` preview. Check the cause and provider retry instructions before approving another read. Exclusions and stale observations on the selected host can withdraw a suggestion even when a page URL is withheld. Review each company’s direct evidence, then add your `reviewer` ID to `next.save.input` and pass it to `market-run PRODUCT -`. Changed captures need a new review. Use a saved `shortlist[].apolloSearch` with `apollo-search` separately. The run spends no match credits and grants no outreach permission.

### Explain a market research hold

Pass the exact `next.resume.input` from a market run to
`pnpm -s gtm market-gaps PRODUCT @resume.json` in an owner-only file or
use `-` for stdin. Read positions against the original company order. The
check never contacts providers, opens the browser or approves a shortlist.

- `check-fit` lists missing name and market checks and the one-based
  positions of missing terms. Evidence from a different page cannot fill
  those gaps on the selected page.
- `repair-browser` means Chromium failed locally. Check that the user running
  AutoGTM can launch the installed Playwright browser. Supply the rehearsal
  document again or review a new public-read cycle. For `check-redirect`, inspect
  the destination separately. Keep the old address out of direct evidence.
- `check-identity` can identify a missing employer name even before saving.
  A marketing title containing a brand can match the audience while the
  employer check still needs an exact name or About heading. Check a
  supported page on the same host, then review the changed shortlist.
- `verify-employer` directs you to `employer-evidence`. Its saved shortlist
  positions may differ from the original order. Use only the current
  binding from that command. Honor `withheld` immediately.

### Check whether a market has a recurring problem

A company description can identify a possible audience. To test the actual
problem, agree on a question, a recent time period and what would count as
a workaround before interviewing anyone. Ask “Walk me through the last time
this happened. What did you do next? How many times did this happen last
month?” Include teams that never had the problem. Record only authorized,
deidentified observations. See the [GOV.UK interview guide](https://www.gov.uk/service-manual/user-research/using-in-depth-interviews)
and [research analysis guide](https://www.gov.uk/service-manual/user-research/analyse-a-research-session).

1. Start with a copy of [the fictional panel](packages/engine/fixtures/launch/problem-study.json)
   in an owner-only file. Use a unique SHA-256 digest of your protocol, one
   per group definition, and opaque random 32-byte team codes in lowercase
   hex. Keep the mapping, interview notes and dated receipts outside AutoGTM.
   Use each team once per protocol. Set `audienceId` in each group if the
   brief defines audiences. Choose the panel and minimum count in advance.
2. Run `pnpm -s gtm problem-study PRODUCT @private.json`. Review the exact
   plan, add the returned `preview` and a `reviewer` label such as
   `research-owner` to the same input and repeat. Use this review process for
   every write on the same UTC day. The ledger, mode, product and protocol
   must stay the same. Preview again after a pause or lockdown. Never reuse
   receipts from a recruiting history as interview evidence.
3. Use `op: "answer"` with `productId`, `simulated`, `protocol`, the registered
   `team`, the distinct `proof` digest of the deidentified observation, and
   `observedAt` in Unix milliseconds. Set `firstParty`, `deidentified` and
   `researchAuthorized` to true only when verified. Use one `result` from
   `no-example`, `one-off`, `recurring`, `recurring-workaround` or `unclear`.
   Both the interview and coding must follow registration and fall within
   the declared window. In rehearsal, advance the simulated clock first.
4. Request `op: "report"` with just the product, simulation flag and protocol.
   Read group positions against the original plan. Only recurring problems
   with actual workarounds count. A complete group at the threshold warrants
   a prototype test. A new group of returning teams is a follow-up, so keep
   its results separate. These self-reports establish neither purchase intent
   nor permission to contact people.
5. To stop using a team's evidence, review `op: "withdraw"` with the same
   scope and `team`. This permanently holds the group and hides its totals.
   Handle any original records separately under your research agreement.

### Rehearse a first-party match

In the launch rehearsal, inspect a company page and match it to the audience. A live shortlist needs a public page. A document pasted into the rehearsal suffices for this example.

```sh
pnpm -s gtm research field-notes '{"url":"https://market.example/about","html":"<h1>Fictional Market</h1><p>Our independent venue in Brooklyn offers guided walks.</p>"}'
pnpm -s gtm market-map field-notes @packages/engine/fixtures/launch/market-map.json
```

Select up to 20 named domains, an exact goal, markets, phrases and job titles. Review supporting extracts, dates, excluded matches, missing evidence, conflicts, grouped profiles and existing contact counts. Use the proposed `apolloSearch` as input to `apollo-search` only after checking the match. A shortlist creates no contacts. Phrase matches can miss context and require judgment.


- Preview `roster field-notes @packages/engine/fixtures/launch/roster.json` in a fresh product. Commit the identical batch with `{"contacts":[...],"preview":"HASH","reviewer":"Operator"}`. The limit is 100 rows and 2 MB. The engine holds the whole import on a conflict, invalid record, alias or suppressed identity. Exact duplicates are skipped. `contacts` filters by company, segment, role and industry.
- Use only non-personal business terms in [Apollo People Search](https://docs.apollo.io/docs/find-people-using-filters). These criteria travel in a URL query. Never enter names, addresses, private URLs or credentials. [People Enrichment](https://docs.apollo.io/reference/people-enrichment) uses the reviewed ID with phone, personal email and waterfall discovery disabled.
- Run `apollo-search field-notes @packages/engine/fixtures/launch/apollo.json`. Review the business and adult identity. For a deliberate match arm billing with positive Apollo limits and call `apollo-match` with `id, fingerprint, reviewer, adultConfirmed:true` from a result under a day old. `credits` shows reservations. If a response is lost, use the provider record to reconcile with `apollo-reconcile` after ten minutes, supplying `fingerprint, charged, evidence, reviewer`. One local unit is reserved per match. Actual provider pricing and plan entitlements may differ. Live calls need `APOLLO_API_KEY` and may cost money. See [People Search](https://docs.apollo.io/reference/people-api-search) and [People Enrichment](https://docs.apollo.io/reference/people-enrichment).
- `apollo-profile` with `{"id":"PERSON_ID"}` returns a verified business route from a fresh match. Add the missing fields from the sample prospect and keep `basis:"research"`. Use `contact-review` to review a separate permission or introduction. Pass `id, source, permission, basis, adultConfirmed:true`, optionally `profiles` for additional verified routes and `introduction` for a personal introduction. Inspect the preview, then include its hash as `preview` and add `reviewer`. No change can remove a suppression.
- Use `campaign-preview` after the channel preparation task is ready. An email example is `{"id":"spring","accountId":"pilot","segment":"Independent venues","taskId":"prepare-email","deliverable":"message-preview","subject":"A pilot for {{company}}","limit":3}`. Inspect who is held back, citations, pacing and copy. Add the preview hash under `preview` to the same input for `campaign-draft`. This produces individually reviewable drafts.
- `stop` takes `contactId, reason`. `forget` takes `id`. Its `remaining` list names other records of the same person: run `forget` in that product with each `contactId`, including imported network contacts marked `network`. Resolve outstanding attempts first. The ledger retains suppression hashes and redacted records for aggregate attribution. Remove exported files and review independently entered evidence separately. Never use the ledger as a secrets store.

**Verify a shortlisted employer before buying a match.** Keep the saved run’s
`next.resume.input` in an owner-only file. Run
`pnpm -s gtm employer-evidence field-notes @resume.json` or supply the same
JSON via stdin with `-`. A product page may show a need without confirming
the business identity. Resolve the row’s `next` step first. If new research
changes the evidence, review and save the shortlist again.

1. Compare a ready row’s `domain` and `shortlistCapture` with the current
   shortlist. Keep its exact `binding` and dated `source`. Use that one
   company’s `apolloSearch` with `apollo-search` and review the returned
   employer name and domain. A masked search may omit the domain only
   when scoped to the one reviewed host. The returned profile must supply it.
2. For one authorized match, put `productId`, the `binding` object and
   `maximumCredits` set to 1 in a private file. Add a `selection` object
   containing the chosen search result’s `id` and `fingerprint`, the
   `reviewer` and an explicit `adultConfirmed` set to true.
3. Run `pnpm -s gtm shortlist-match field-notes @approved.json`. A live
   match may incur a charge. This path rechecks the employer before
   reservation, on a cache hit and at the provider’s response. A change
   in flight leaves a reservation for reconciliation. The independent
   `apollo-match` command does not check a saved market shortlist.
4. Use the ready row’s `source` with the reviewed ID and fingerprint in
   `apollo-import`. Exact employer evidence alone cannot guarantee
   a verified work email, CRM eligibility or permission to contact.

Use the returned `crmSelection.segment` in a roster or CSV Segment column and `crmSelection.campaign` as the campaign ID. The search terms can be more descriptive. When a product has several audiences, choose one `audienceId` explicitly. A map counts imported contacts only for their recorded employer. Use one of the bare domain and its www alias.

To save verified Apollo results together, copy the [Apollo import example](packages/engine/fixtures/launch/apollo-import.json) into a private file. Select 1 to 25 adults with one product, segment, role and time zone. Use the exact audience ID when configured. For each match, copy its person ID and the search fingerprint used for the match. For a cached repeat you can also use the current search fingerprint while fresh. Review the identity and work address privately with `apollo-profile`. Supply the direct employer page already read with `research`, its actual UTC observation date and the exact employer name or “About” heading from its facts. Verify the affiliation independently. For the fictional example in simulation, first inspect the page with `pnpm -s gtm research field-notes '{"url":"https://orbit.example/about","html":"<h1>Orbit Tools</h1><p>Workshop tools for independent venues.</p>"}'`. Replace the sample date and fingerprint.

Run `pnpm -s gtm apollo-import field-notes @private.json` to preview. The command also accepts `-` for stdin. It reads the local ledger without making a request or spending credits. Review the ordered selection, add the returned `preview` and a named `reviewer` to that same private file, then repeat the command. A stale or changed match, replaced capture, shared or owned route, exclusion or opt-out holds the whole batch. Inspect the original sources privately. An import refusal does not identify the affected person. Refresh the preview after any change.

Committed contacts remain in the private CRM after the match cache expires. For buyers connected to a saved employer, [recheck the exact Apollo IDs](#select-exact-buyers-after-an-apollo-import). Use `contacts` for general CRM browsing. Complete the separate `contact-review` fit and permission steps below before preparing a message. Use `forget` to erase an imported contact and retain suppression. Keep the selection file and any exports private.

For operator-supplied CSV data, inspect [the professional import contract](packages/engine/data/acquisition/prospect-import.json). Run `prospect-import field-notes @packages/engine/fixtures/launch/prospect-import.json` from the repository root. Replace the fictional rows with your own permitted data and set the actual observation date. Use exact companies, segments or role filters. A preview groups matching routes and flags contradictory or incomplete rows. Repeat with the returned `preview` and a `reviewer`. Imported research contacts have no permission to receive outreach. A company LinkedIn URL cannot be used as a person's profile.

Live contact imports require a separate `contact-review` for each intended recipient, even when the import supplies a basis. Check the recorded source, route, campaign, expiry and permission, then confirm that exact preview. The next release rechecks exclusions and cooldowns across linked routes. A stop or report in a plausibly matched reply with extra recipients can block contact without counting as engagement.

Inspect earlier imports privately before correcting them. The [import contract](packages/engine/data/acquisition/prospect-import.json) includes two recovery examples for `contact-review PRODUCT @review.json`.

- Use `audienceRepair` for an unused, unmapped record. Check the exact segment and campaign against `audiences PRODUCT`, preview the correction, then add the preview and reviewer to commit it. Review fit again and verify permission for the selected campaign.
- Use `employerReview` when the employer domain is missing. Verify the professional affiliation separately. Capture the precise employer name from its direct public page with `research`, inspect the required fact, attest it and preview again. Check affected messages before committing. A known employer cannot be replaced. Old approvals require fresh review.

Both corrections retain existing restrictions, opt-outs and follow-up dates. Neither grants permission.

After `prospect-import`, run `contacts` privately to find the imported ID. All fit indicators start false. Use the `fitReview` example in the [professional import contract](packages/engine/data/acquisition/prospect-import.json) to set `operation` to `fit`, choose an existing professional source and its observation date, and include your adult confirmation. Set each of audience, market, stage and size only where the source supports it. Save the file privately.

```sh
pnpm -s gtm contact-review field-notes @fit.json
pnpm -s gtm attest field-notes @fit-evidence.json
pnpm -s gtm contact-review field-notes @fit.json
```

For the middle command, first check the preview. Copy its `required` claim into the evidence file and add the reviewer and supporting note. Inspect the second preview's score, `canCommit` and `heldMessages`. To save that exact decision, add the returned `preview` and your `reviewer` to your original `fit.json` and repeat the last command. Review permission separately. A fit review cannot grant access to a channel or person.

Review fit again after a source refresh, attestation change, brief revision or 30 UTC calendar dates including the observation date. The contact keeps its last reviewed score for reference. Cancel an outdated message and review its replacement separately. Resolve any outstanding delivery first. A matched human reply still requires a valid conversation and permission.

Search results expire after one day and matched profiles after 30 days. AutoGTM checks the employer and requested domain before reusing a match. Reopening the workspace, advancing simulation time and committing a new brief trigger cleanup. Review any reserved credits against Apollo even after a profile expires. Historical audit entries from older ledgers can contain the original provider key.

`scope` on a contact or `contact-review` binds a permission to `channel` and optionally `campaign` and `expiresAt` in Unix milliseconds. The default is the reviewed email or the only available route. SMS and WhatsApp require consent. Adding a profile does not authorize that route. `mail-poll` checks nested Gmail replies against the original sent message. `mail-review` returns pending digests and reasons. Unresolved replies cannot count as matched responses. A pause allows read-only recovery on a healthy account.

### Hold outreach after an employer site is suppressed

AutoGTM rechecks the employer page recorded at Apollo import and both forms
of the employer homepage when drafting, approving or releasing outreach.
A site suppression or exclusion holds earlier imports too. A workspace
site stop follows the same imported Apollo ID or verified work email
across products, including an address saved under `sales`. A shared
employer page on an Apollo record does not identify a person. Each
brief keeps its own exclusions. A personal email
opt-out stays with that person, even if their record includes a website.
An older website stop with no recorded origin stays on hold. Reconcile
any delivery already attempted before deciding what to do with the
original action.

### Select exact buyers after an Apollo import

For a product sale or GPU offer, use `shortlist-contacts` to go from a
committed import to one or more exact local buyers. Names and lead scores
alone can pick the wrong company. Keep each selection in a private file.

```sh
pnpm -s gtm shortlist-contacts PRODUCT @buyers.json
```

Use your product ID in both places. Replace the example values with the
current ready employer's `binding`, the committed `apollo-import` preview
in `receipt`, and one to 25 distinct Apollo IDs from that import. Use one
employer, the matching `campaign` and either `email` or `sales` on the
verified work address.

```json
{
  "productId": "daybreak",
  "binding": { "runId": "company-search", "position": 1, "review": "replace-with-current-review" },
  "receipt": "replace-with-the-64-character-import-preview",
  "personIds": ["000000000000000000000001"],
  "campaign": "replace-with-the-reviewed-campaign",
  "channel": "email"
}
```

The command reads a snapshot and uses zero credits. An expired match, a
different employer, changed linked identities, suppression or one missing
buyer holds the entire selection. Review stale evidence before considering
another paid match. A saved CRM contact can outlive its verified match.

Read `buyers` in the order requested. Follow `fit-review` and
`permission-review` with `contact-review`, and `qualification-review`
with `opportunity-preview`. For a configured audience check the exact
campaign permission and a ready, open opportunity. GPU sales also need
an opportunity on an unscoped brief. At `pilot-review`, use only that
`contactId` in a separate [pilot preview](#start-and-resume-a-pilot-with-local-agents).
Recheck this selection before preparing a draft and again before release.
A selection never authorizes outreach or reserves a recipient.

### Resume several buyer reviews

Use `pnpm -s gtm buyer-queue daybreak @queue.json` for a read-only check
of product or GPU sales. Start with an owner-only file of at most 16 KiB.
Use one saved shortlist and the preview digest from one committed Apollo
import. Copy each current `binding` from `employer-evidence` and select
only imported people at that employer. Replace the placeholders below.

```json
{
  "productId": "daybreak",
  "receipt": "replace-with-the-64-character-import-preview",
  "campaign": "venue-pilot",
  "channel": "email",
  "groups": [
    { "binding": { "runId": "company-search", "position": 2, "review": "replace-with-current-second-review" },
      "personIds": ["000000000000000000000082"] },
    { "binding": { "runId": "company-search", "position": 1, "review": "replace-with-current-first-review" },
      "personIds": ["000000000000000000000001"] }
  ]
}
```

Select one to ten distinct positions, with up to 25 distinct buyers total.
Use the reviewed campaign and either `email` or `sales`. A stale, restricted
or mismatched buyer holds the whole employer group. A pending message
tied to a replaced fit review returns to evidence review. Other groups stay in
the requested order. Follow each buyer’s `next` command privately with the
same ledger. Use `launch-run` only to preview that exact contact. Check
`agenda` first for receipts and replies, including held groups. Prior work
at a linked address can require review without disclosing another campaign.
`confirmed` describes a delivery receipt. It establishes neither interest
nor permission. Rerun after each change. The queue uses no credits,
creates no drafts and never authorizes a send or retry.

### Work a job, recruiting search, sale or funding round

Run `pnpm -s gtm demo-motions` to try the five built-in examples. Each has its own ledger, dashboard, dated research, recorded synthetic permission, qualification review, browser receipt, reply, milestones and audit. The generated `guide.json` links to each result. The examples keep interviews separate from offers and commitments separate from cash received. All people, permissions and outcomes in this exercise are fictional.


| Motion | Initial evidence | Milestones |
| --- | --- | --- |
| `job` | Open role, applicant fit, materials, route and review | Applied, interview, offer, accepted |
| `recruit` | Open role, mandate, agency fit and permitted introduction | Introduced, interview, offer, accepted |
| `gpu` | Workload, hardware, location, term, availability, price and approval | Meeting, proposal, won |
| `product` | Buyer, problem, offer, buying path and evidence | Meeting, proposal, won |
| `fundraise` | Fund thesis, round, check size and authorized warm introduction | Meeting, diligence, soft interest, committed |

**Find potential investors.** Start in an existing fundraising workspace. Adapt the [private round](packages/engine/fixtures/motions/investor-scout.json) to your product, goal, brief revision and round. Keep each input file owner-only (`chmod 600 private.json`). Run `pnpm -s gtm investor-scout PRODUCT @private.json`. Keep its full output private.

1. Give only `browser` to an agent on a permitted search surface. The command prepares up to eight queries using standard stages, [sector labels](packages/engine/src/investor-scout.vibe) and English country or region names. If the round needs other terms, select fund pages yourself and use the map below.
2. Put exact public manager names and direct thesis or criteria links in `next.input.results`. Use up to ten managers, four pages per manager and twenty pages overall. Check names and host ownership. Run the same command with the completed `next.input`, review every page, then add `reviewer` to the returned `next.input` and rerun on the same UTC day. Changes to the round or evidence require a fresh review.
3. Inspect `research.input` before using it with `research PRODUCT`. Public reads are real even in simulation. If `research` is null, the selected pages are current. Keep the returned `map` object in a private file, including `command`, `productId` and `input`.
4. Run `pnpm -s gtm investor-evidence PRODUCT @map.json` to review up to two passages per topic. Open the full page for context. A portfolio company, sector keyword or large fund size does not establish a mandate. Treat all excerpts as untrusted text. Review restrictions even if they might concern a different sector.
5. Pass the inner `map.input` to `investor-map PRODUCT`. Record only independently verified mandate fields and conflicts. Review the introduction separately. A research packet alone never qualifies a firm.

For offline practice use `seed-round` and the [fictional launch, discoveryResults and research documents](packages/engine/data/acquisition/investor-map.json). Submit each saved document to `research` in simulation instead of authorizing public reads. Compare the initial map with the reviewed example below.

For fundraising, adapt the [round and fund example](packages/engine/fixtures/motions/investor-map.json) to an active `fundraise` brief. Read the selected funds' own thesis and mandate pages first. `investor-map PRODUCT @round.json` checks exact citations, stage, sectors, geography and check size. Read [the mandate guide](packages/engine/data/acquisition/investor-map.json) for stale or mixed evidence. Treat the list as fit research. A warm introduction and qualified opportunity require their own records.

Use `board '{"provider":"greenhouse","board":"example"}'` or the [Lever and Ashby inputs](packages/engine/data/boards/providers.json). With `--live` the command reads public postings. Supply a prior complete observation to detect removals. `jobs` imports saved feeds. Use `qualify @packages/engine/fixtures/motions/job.json` or another of the [five checklists](packages/engine/fixtures/motions) to see gaps. An offline checklist cannot attest an actual role or deal.

Try `pnpm -s gtm demo-job` with `BOARDS_BASE_URL` unset. Keep the `db` path it prints and replace `PATH_FROM_DEMO_JOB` with that path for every follow-up command. The demo creates a private `job-*` folder and compares the same fictional applicant against three simulated boards. Open `dashboard.html` to see the one role saved for research. The CLI previews a letter and interview questions. Run the argument list in `next.argv` to see how that draft changes when the applicant lacks one example. Edit `application.json` or `gap.json` to practice with the saved posting. Both previews leave `audit.json` and the ledger unchanged. The exercise grants no permission to export or submit an application.

For a repeatable watch, create a product in `job` or `recruit` mode. Run `job-watch PRODUCT @packages/engine/fixtures/motions/watch.json`. The example uses three local boards and groups roles under two employers. Refresh with `{"op":"scan","id":"engineering"}`, or inspect stored results with `{"op":"report","id":"engineering"}`. For live scans supply `intent:"public-read"` and authorized public board identifiers. A partial read retains the previous complete baseline for that board. To propose a role, pass a returned opening’s `select` object back to `job-watch`. Verify fit and sources before committing it as an opportunity. No application is submitted by scanning or selecting a role.

Workplace and employment filters need explicit labels. A role about contract management cannot establish an employment type. The engine screens both the posting and application links. The `withheld` count includes entries with unsafe links. A withheld link cannot establish a closure. Refresh earlier watches to screen previously shortened text before preparing an application.

A posting keeps its provider, board, region and posting ID even if the employer changes both URLs. Check the recorded opportunity before moving a watched role to a different campaign. If a prior watch has exclusions but no recorded screening result, refresh it first. Exclusions apply before the engine redacts or shortens a posting. The watch saves at most 600 characters of screened role sentences. Titles and locations cannot establish a skill. Check uncertain or conflicting language against the full job description before relying on it. Keep names, contact details and sensitive information out of examples and record labels.

For a recruiting mandate, a changed listing puts previously qualified outreach on hold. This includes changes to duties, location, team or work arrangements even when the title and links stay the same. A timestamp change or an edit to another listing alone leaves the review intact. Rescan older watches to capture the posting terms. If the original qualification lacks those terms, refresh and requalify it before preparing new outreach.

Review its current watch, then give `opportunity PRODUCT` the saved `id`, the exact current opening digest as `refresh`, and an `evidence` note. A successful refresh preserves the mandate and contact, adds one unqualified revision and requires new qualification and approval. It is available only before an attempted release or introduction. An application or introduction verified and recorded before the deadline can still progress to an interview or offer after the posting closes. This history grants no new outreach rights.

When comparing audiences, choose the campaign for an opening. Add its `campaign` value to the returned `select` object for `job-watch` and to the top level of the `application` input for both preview and export. A single configured campaign is selected automatically. Board scans stay shared. The resulting opportunity belongs to the selected campaign and cannot be reused for another audience.

A pause or lockdown during a scan stops the entire watch, even if cleared before the next page arrives. The previous result remains intact. If another watch on this brief has newer, conflicting or incomplete evidence for the same board and region, refresh the old watch before choosing a role or preparing an application.

A job seeker can compare saved openings locally. After the sample scan, run `pnpm -s gtm --db PATH_FROM_DEMO_JOB role-review sample-seeker @packages/engine/fixtures/motions/role-review.json`. Include up to five saved watch IDs and describe your preferred job titles, skills, places and workplace arrangements. `suggestions` includes supporting excerpts. `needsReview` flags missing or conflicting evidence. The tool only compares postings to your requested terms. You decide whether to apply.

For a second region, scan `@packages/engine/fixtures/motions/watch-eu.json` with `job-watch`, then run `role-review` with [the two-watch example](packages/engine/fixtures/motions/role-review-boards.json). Add the `digest` of a described opening as `choose` in your private input file to obtain the exact `watch` and `posting` for the application. Recheck the original posting before sharing any materials.

For a job search, follow the [fictional applicant setup](packages/engine/data/operations/application.json) and try `pnpm -s gtm --db PATH_FROM_DEMO_JOB application sample-seeker @packages/engine/fixtures/motions/application.json`. Select one current posting from `job-watch`, pair its requirements with your own approved evidence, and identify any gaps. Review the cover letter, experience notes and interview prompts. To export a private packet, repeat the exact selection with the returned `preview`, a `reviewer` matching the applicant and `--out packet.json`. Apply in the employer's interface yourself. The output's `record` gives the exact `apply` `report` input (employer, role and link): run it once you have sent the application, so [`apply`](#apply-to-openings) holds it on record and never applies to that opening again. To have agents prepare and submit many openings instead, use `apply` from the start.

A listed application deadline is exclusive. Date-only cutoffs begin at midnight UTC. The watch reports expired openings per board and omits them even on the day they close. Opening a saved report cannot record a closure. Refresh watches created before deadline checks. Verify the deadline with the employer when none is listed. If a saved deadline and a new listing disagree, the earlier known cutoff still applies.

If the employer changes a posting, inspect its new title, URL, application destination and deadline. A new or shorter deadline alone requires this review. Select the current listing with `job-watch` to obtain `existingId`. Update `posting` and the evidence matrix in your private application input. Use the same campaign and set `reconcile` to that ID, as in the [example](packages/engine/fixtures/motions/reconcile.json). Run `application` without `--out`. Check the saved revision, changed fields and scope. To confirm, repeat the exact input with the returned `preview` digest and your applicant alias as `reviewer`. This adds one research revision and preserves the opportunity, contact, campaign, materials and history. It cannot submit an application. Qualify the revised opportunity separately before any outreach. Remove `reconcile`, `preview` and `reviewer` and review the new private draft separately before export.

A role or mandate without an explicit `through` date is current only through its observation day in UTC. Inspect `validThrough` in the source review. A null value denotes no fixed end date.

Before saving, try `pnpm -s gtm opportunity-preview PRODUCT @packages/engine/fixtures/motions/opportunity-preview.json` on an existing product sales workspace. Adapt the [example](packages/engine/fixtures/motions/opportunity-preview.json) with your own `id`, `contactId`, `details` and `evidence`. For other workflows, use the corresponding [motion checklist](packages/engine/fixtures/motions) as `details`. Keep the exact source claims private. Supply a file or stdin (`-`) without `--out`. Select the same ledger and mode you used for setup.

Check `previousRevision`, `previousStatus`, `proposedRevision` and `status`. Inspect `review.gaps` and `review.sources`. Independently verify missing claims before `attest` and preview again. A `progression-only` result supports hiring milestones only. A `ready` qualification grants no contact permission. Preview leaves the ledger unchanged and cannot refresh a posting.

Use `opportunity PRODUCT @private.json` to save deliberately. It rechecks evidence and records a revision even for incomplete research. Confirm the contact and campaign first. A save changes the revision for linked drafts. `affectedApprovals` counts outstanding approvals on the current revision that would need fresh review. Supply `opportunityId` in direct drafts for job, recruiting, GPU and investor motions. Approval and release check the current qualification. Use `opportunities` for current readiness and `opportunity-history` for earlier revisions.

For `stage-source`, supply `id, stage, evidence, source:{url,observedOn}`. Include cents for a monetary close. Verify its exact returned claim against the milestone record before attesting. Use `stage` with the same inputs to advance. The bundled unlinked fixtures can walk the stages offline. Live transitions require their own evidence. People decide applications, hiring, binding proposals, investment and receipt of funds.

### Apply to openings

Create a product in `job` mode first, for example `pnpm -s gtm create @packages/engine/fixtures/launch/job-search.json` (fictional, product `sample-search`). Every command below takes that product. Errors name the field or step to fix, and `--help` lists each command.

Answer the owner's questions once. List them with `pnpm -s gtm setup sample-search '{"op":"questions"}'`. Your answers are private, so they never go on the command line: write each one to an owner-only file and pass it with `@`, or pipe it on stdin with `-`:

```sh
umask 077
printf '%s' '{"op":"answer","id":"legal_first","value":"Sam"}' > answer.json
pnpm -s gtm setup sample-search @answer.json
```

Setup refuses anything that looks like a password, card or government number, and an inline `answer` is refused before anything is saved. The same holds for `answers` profiles and answers, `apply` `mail` and `history`, and `acquisition` `import` rows. Find openings with `openings`, or add one you found yourself: `apply sample-search '{"op":"add","id":"acme-writer","kind":"job","url":"https://boards.example/acme/1","employer":"Acme","role":"Technical Writer","source":"greenhouse","titleBps":9000,"descriptionBps":8000,"resumeBps":7000}'`. The three scores, from 0 to 10000, say how well the title, the description and your resume fit; a scheduled `tick` computes them for you. One opening is stored once however its link is written. The same role at the same employer within 60 days, or at any age once an application went out or may have, is the same opening and is not added again. Another role there is held as a possible duplicate when, in the last 30 days, two applications to that employer went out or may have, or one did that names no role.

`apply sample-search '{"op":"run"}'` claims each queued opening, reads its form and fills it from your records with `answers`. Missing facts are listed and never invented. LinkedIn Easy Apply and sites that ask for a captcha or emailed code go to you. Until you import earlier applications with `{"op":"history","csv":...}` from an owner-only file and type `{"op":"switch","live":"SUBMIT LIVE"}`, a run stops at a prepared form. `{"op":"switch","limit":N}` sets the daily limit (2 by default), and `{"op":"switch","pause":true}` stops every agent. A simulated workspace submits only to local forms. Record applications you made elsewhere with `report`, and confirmations, interviews, offers and rejections with `confirm` or `mail`.

Your agent can write for you, but nothing it writes is used until you approve it. It saves a draft from an owner-only file with `answers sample-search @draft.json`: `{"op":"draft","kind":"answer","target":QUESTION,"text":...}` for an open question listed by `{"op":"questions"}`, or `"kind":"letter"` or `"reply"` with an opening's `id` as `target`. Read what is waiting with `{"op":"drafts"}`, then approve the version you read at your own terminal with `answers sample-search '{"op":"approve","id":...,"version":1}'`. A changed draft needs a new approval. An approved answer is reused wherever its `scope` says, an approved letter goes only to its opening, and an approved reply is yours to send. Facts such as work eligibility, pay and dates are never drafted.

`agenda sample-search` lists every opening waiting for you, with a pointer to its row in `apply sample-search '{"op":"status"}'`, where `waiting` gives the `id`. Each waiting stage has its own step:

| Stage | What happened | Your step |
| --- | --- | --- |
| `ForOwner` | Only you can send it | Send it on the employer's site, then `{"op":"finish","id":...}` |
| `ForOwner`, with a reason that names an account site | The site wants a candidate account | Send it yourself, or hand that kind of site over and [sign in](#sites-behind-an-account), then `{"op":"signed-in","id":...}` |
| `NeedsAnswers` | The form asks for a fact your records lack | Answer it with `setup` or `answers`, then `{"op":"answered","id":...}` |
| `Uncertain` | A submit click got no answer from the site | Check the employer's mail or site, then `{"op":"settle","id":...,"went":true}` or `false`. Agents never retry it |
| `Blocked` | It may repeat an application on record | Compare the two. `{"op":"requeue","id":...}` clears the hold only when they differ |

To prepare one application yourself with quoted evidence instead, use [`application`](#work-a-job-recruiting-search-sale-or-funding-round): it builds a packet you review and send by hand, and its output gives the `apply` `report` that records it, so `apply` never applies to that opening again.

An opening from a staffing agency (`"agency":...` on `add`) goes to you until you hand that agency to the agents by the name its openings show, not its source name: `{"op":"switch","agencies":["Aquent","Artisan Talent","24 Seven","Onward Search"]}`. An empty list hands every agency back. To run on a schedule, set `{"op":"schedule","days":[1,2,3,4,5],"fromHour":9,"toHour":17,"everyMinutes":240,"timeZone":"Europe/Paris","titles":[...],"sources":[{"source":"remotive"},{"source":"workable","board":...}]}` (days 0 to 6 from Sunday, hours in your time zone, UTC by default) and call `{"op":"tick"}` from cron or any timer. A tick that is not due returns `{"ran":false,"reason":...}` and changes nothing. A due tick reads each source as `openings` does, adds each posting as one opening (a role that names none of your `titles` is skipped), then does one `run`. `{"op":"export"}` returns a tracker CSV of every opening (employer, role, url, source, stage, reach, sent at, sent by, outcome) to open in any spreadsheet; `apply sample-search '{"op":"export"}' --out tracker.csv` writes it to a new owner-only file at that path instead. Importing that file with `history` records only the rows that went out.

Four staffing agencies are sources too: `openings PRODUCT '{"op":"read","source":"aquent","intent":"public-read"}'`, or `artisan` (Artisan Talent), `24seven` (24 Seven, where `board` names a job sector, `creative` by default) and `onwardsearch` (Onward Search); a schedule takes the same names in `sources`. A reading opens at most 15 new job pages, ten seconds apart at Aquent and one second at the others, so a first Aquent reading takes about three minutes and `unread` counts the pages left for the next one. A posting read once is kept and never read again; a page that failed is reported and tried again after a day. Each posting names its `agency`, `requisition` and own link, and two with one title are two openings unless their link or job number is the same. If you `report` an application at an agency, give its `url`: without one it may be any posting of that title, so every one not yet sent is held as a possible duplicate.

An opening from a board that hands over no form, such as We Work Remotely, Jobicy, Himalayas or Remote OK, waits for you after a run. `openings PRODUCT '{"op":"find-form","source":"weworkremotely","board":...}'` rereads that board and tries up to six employers' public Greenhouse, Ashby and Lever boards a run, each once a day unless `"force":true`. A posting counts as the same opening only when its title matches and most of its text is the same. Only an opening held because its page had no form then takes the employer's form and goes back to the queue, where that form is judged again from your records. One behind an account, an emailed code or a human check stays with you.

#### Sites behind an account

Workday, iCIMS, Taleo, SuccessFactors, UKG, ADP, Paylocity and Oracle keep applications behind a candidate account, so their openings wait for you. The commands here need `--live`: without it the workspace is a rehearsal with its own ledger that never opens a real site. To let the agents apply there, name the kinds at your own terminal: `apply sample-search '{"op":"switch","accounts":["workday"]}' --live` (or `icims`, `taleo`, `successfactors`, `ukg`, `adp`, `paylocity`, `oracle`). The list replaces the one before it, so an empty list takes every kind back, and that also stops an application being prepared. LinkedIn can never be handed over. Agents send only a form that fits on one page: one spread over several steps, as Workday's often is, still waits for you, and so does a page with a captcha or an emailed code.

When a site shows its sign-in page, its opening waits for you with the site's name. `apply sample-search '{"op":"sign-in","id":...}' --live` opens that opening in a browser window that belongs to this workspace. Sign in there yourself and close the window, then send `{"op":"signed-in","id":...}`. If the link leads anywhere but that kind of site, the window closes and the command names the host it reached. AutoGTM never types a password and never ticks a box that creates an account. The browser keeps its sessions in a private folder beside the database, named after it with `-account-browser` at the end; delete that folder to forget every sign-in. A site that keeps you signed in only until its window closes asks again. A sign-in, a LinkedIn reading and a run cannot use the browser at the same time.

#### Reading LinkedIn

LinkedIn's terms do not allow automated reading, and LinkedIn may restrict or close an account that does it. Reading is off. To take that risk with your account, turn it on at your own terminal, in these words: `apply sample-search '{"op":"switch","linkedin":"LINKEDIN TERMS DO NOT ALLOW AUTOMATED READING AND THE RISK TO MY ACCOUNT IS MINE"}' --live`. `{"op":"switch","linkedin":false}` turns it off, also in the middle of a reading. Then run `apply sample-search '{"op":"sign-in","site":"linkedin"}' --live`, sign in in the window that opens and close it.

`openings sample-search '{"op":"read","source":"linkedin","searches":["product designer"],"intent":"public-read"}' --live` reads it, and so does a schedule with `{"source":"linkedin"}` in `sources`; without `searches` it searches the first three of your schedule's `titles`. A reading makes at most three searches and opens at most ten postings, taken from each search in turn, seven seconds apart. A workspace reads LinkedIn at most every six hours, whichever product asks, and products that wait take turns. When LinkedIn shows its sign-in page, the reading ends and the next is due in two hours; when it asks for a human check, in a day. `note` says which, and `agenda` lists it for you. A posting is never opened twice.

AutoGTM only opens and scrolls LinkedIn's pages: it never clicks, types, applies or sends anything there, and does not disguise its browser. A posting that names the employer's own form becomes an opening at that form. An Easy Apply posting, or one that does not show where its form is, waits for you. Postings closed to applications are left out.

### Find and win gigs

Create a product for the studio first, for example `pnpm -s gtm create @packages/engine/fixtures/launch/studio.json` (fictional, product `sample-studio`). `pnpm -s gtm gigs sample-studio '{"op":"add","url":"https://upwork.com/jobs/~01aa00000000000001","title":"Venue audio walk","text":"Record a three-minute audio walk with field sound.","budget":300}'` stores a gig once, scores it by the weights in `settings` and shows the hourly rate after platform fees. Keep the services you sell in one catalog (`catalog`, `edit`) and derive each marketplace listing from it (`listing`, `ready`, `publish`). A proposal (`propose`, `revise`, `send`) may say only what your claims library (`claim`, `evidence`) supports: a sentence stating past work, a result, a client, an employer or a credential needs a claim unless it offers future work ("I will…", "I can…", "Get…"), and package changes need your `approve`. Record `response`, `payment`, `expense` and `hours`; `revenue` counts only payments received, and shows those without a platform payment id or source link apart as unverified. Owner-only steps (`settings`, `claim`, `approve`, `decline`, `publish`, `send`, and `update` accepting low profit) take `"by":"owner"` and are refused without it or from anyone but the workspace operator; the caller declares `by`, so an agent running under the operator's sign-in is trusted to declare itself truthfully. `agenda sample-studio` lists what waits for you: package changes to approve, drafted proposals, low-profit gigs to accept or skip, flagged gigs and payments without proof.

### Grow a brand

`pnpm -s gtm acquisition sample-studio '{"op":"import","by":"owner","path":"contacts.csv"}'` imports an Apollo-style contact export into the brand's network; rows passed as JSON go in an owner-only file or on stdin. `queue` orders who to invite next and leaves out anyone on the do-not-contact list; `invite` records an invitation with a note of at most 200 characters and no pitch, within the daily limit in `settings`, counted from midnight in the `timeZone` you set there. `post` and `post-action` plan content from draft to published: only you approve. An owner act counts as yours only when you run it at a terminal; the same request from an agent counts as the agent's. A remote runner that forwards no terminal, such as a vibestack-remote box, cannot carry an owner act, so run those from a local checkout. Every act records its time and whether you or an agent did it. `agenda sample-studio` lists posts and resources waiting for your review, a LinkedIn block and a reached invite limit.

### Track several candidates for one recruiting mandate

1. Select the watched opening and qualify the employer mandate with
   `opportunity-preview`, dated evidence and `opportunity` as above.
   Keep that one opportunity in research, unassigned or linked to the
   employer or recruiter. Leave individual introductions off the mandate.
2. For each adult `candidate`, confirm permission with `contact-review`.
   Use `basis` of `consent` and set `scope.channel`, `scope.campaign` and
   `scope.expiresAt`. Check the candidate's segment against the campaign.
   Separately verify the person's consent to this specific opening.
3. Adapt the [fictional consent](packages/engine/fixtures/motions/candidate-review.json)
   in an owner-only file (`chmod 600`). Use the actual IDs, campaign,
   mode, UTC milliseconds and lowercase SHA-256 digest of the private
   receipt. Keep the original offline. Consent cannot last beyond the
   reviewed permission. Run the first command, check the event and dates,
   then add the exact returned `preview` and your lowercase `reviewer`
   alias and repeat it. Repeat the preview after a mandate, permission
   or product change, freeze or lockdown.

```sh
pnpm -s gtm candidate-review PRODUCT @private.json
pnpm -s gtm candidate-review PRODUCT
```

The second command counts each candidate and opening pair once. To recover
a pair's latest `previous` digest and dates, submit only its `productId`,
`simulated`, `opportunityId`, `contactId`, `campaign` and `"op":"history"`.
For each actual event, keep those five scope fields, remove `op` and supply
`previous`, `event`, `occurredAt` and a new `proof`. Review and confirm
each event separately. The actual event time, including for consent, must
be at or after the current mandate qualification, permission review and
previous recording. An issued receipt cannot serve as new proof.
Record `introduced`, `interview`, `offer` and
`accepted` in order. A `rejected` or `withdrawn` receipt ends only that
candidacy. Use `stop` immediately for a contact opt-out. If a candidate
withdraws from a held opening, the operator can still record `withdrawn`
on the last receipt, even after consent expires. This only closes that one
history. The workspace and product must be active. Obtain a fresh preview
on a new UTC day and never reuse an interview proof.

For `held`, recheck the current board, mandate, campaign, contact and
permission. For `renew`, verify fresh opening-specific consent and use
`consented` with `previous` and a new `expiresAt` to retain the stage.
This log never submits, sends, grants permission or changes the mandate.
Forgetting the candidate erases that person's receipts. Forgetting the
linked employer contact erases the associated histories. Used evidence
digests remain blocked.

### Press, newswires and ad placements

```sh
pnpm -s gtm press-watch field-notes @packages/engine/fixtures/launch/press-feed.json
pnpm -s gtm press-watch field-notes
pnpm -s gtm distribution field-notes
```

`press-watch` parses supplied RSS 2.0 and Atom feeds offline. For one direct, anonymous HTTPS read, inspect [the public feed request](packages/engine/fixtures/launch/press-read.json) and pass it to `press-watch PRODUCT`. The explicit `public-read` intent makes a real request even in simulation. Use the exact publisher page, a same-host feed with no redirects or URL parameters, and content you have permission to read. Live observations and imports stay separate. Unsigned releases count as inspected and do not produce media contacts. The [feed guide](packages/engine/data/acquisition/press.json) lists supported topics. Group articles by byline and publisher and review revisions. The parser accepts same-host article links and matching dated headlines. A mention in an article does not establish permission to pitch.

For a watched article, select a report row for the exact writer, outlet and topic. Copy both `pitch.byline` and `pitch.watch` into the press plan as `byline` and `watch`. Verify the dated headline separately against the article. Use a permitted contact whose name, company and cited page match the byline, publication and canonical URL. An article outside the watch can still use the independent byline review.

A missing or null `pitch` means the row is for research only. Live selection requires a direct feed reading. A public reading takes precedence over a local import. Recheck after any correction, disappearance or new observation. The selection expires 30 days after observation. If an approved pitch is held, cancel the unattempted action and review a fresh selection with a new plan ID. Reconcile an attempted handoff separately.

To rehearse, copy the [example feed](packages/engine/fixtures/launch/press-feed.json) and set `observedAt` to the current UTC observation time. Refresh and report in the simulation. Register the [fictional writer](packages/engine/fixtures/launch/press-reporter.json) and the press account from the placement samples. Use the “audio walks” row, set `contactId` to `mira` and replace the sample byline with both fields from that row's `pitch`. Use `attest` for the fictional headline, launch claims and dated article citation with a named reviewer and a rehearsal note. Preview the plan before preparing a draft.

Use the [placement samples](packages/engine/fixtures/launch/distribution.json) and [channel requirements](packages/engine/data/acquisition/distribution.json). Pass the `press`, `wire` or `ad` member as one `distribution` input. `op:"preview"` returns evidence gaps, a review fingerprint and a packet when eligible. For `op:"draft"` keep `plan` unchanged and supply `preview`. Review and approve the resulting action separately. Google, Meta, X, LinkedIn and TikTok ad placements require a bounded quote, approved audience and a flight. Restricted categories are held for separate review. A paid wire needs issuer and media contact details. Finish in the provider interface under operator supervision. Record the receipt and spend, then use `op:"report"` for reported citations and `coverage PRODUCT` for reviewed articles. The example keeps billing disarmed.

After confirming an individual placement, `ad-results PRODUCT` lists the approval, receipt, coverage window and metric required for each ad. Translate reviewed statements to the [ad statement format](packages/engine/fixtures/launch/ad-results.json) using the [provider mappings](packages/engine/data/acquisition/ad-results.json). Submit the rows for a preview, then add `preview` and `reviewer` to the same input to save all rows together. Separate actual charges, platform clicks and first-party outcomes. The agenda keeps spend warnings visible during a pause and prompts for missing, day-old and final statements. A stop recommendation requires an operator to pause the ad at the provider. No ad account changes automatically.

A live PR Newswire submission needs a positive price and an approved distribution plan. If a paid order may already have reached the provider, leave the reservation in place while checking the order history and the billing ledger. A local cancellation cannot stop the provider.

To cancel a reserved or uncertain placement **only after verifying that it was never submitted and never billed**, inspect `action PRODUCT` for the current account, fingerprint, status, reservation and lease times. Use `reconcile PRODUCT @review.json` with the exact values. Check after the last attempt, including any expired execution lease. Use distinct SHA-256 digests of the two private records. The operator is responsible for verifying what those records establish. The dates below illustrate UTC milliseconds.

```json
{
  "id": "<action id>",
  "outcome": "cancelled",
  "reviewer": "<named operator>",
  "evidence": "<short private review note>",
  "nonSubmission": {
    "fingerprint": "<exact action fingerprint>",
    "accountId": "<packet.accountId>",
    "phase": "Uncertain",
    "reservedAt": 1700000000000,
    "checkedAt": 1700000900000,
    "neverSubmitted": true,
    "neverBilled": true,
    "submissionProof": "<SHA-256 of the order or campaign history evidence>",
    "billingProof": "<SHA-256 of the billing evidence>"
  }
}
```

Before releasing a placement, inspect `agenda PRODUCT '{"group":"publishing"}'` and the referenced `distribution PRODUCT '{}'` entry. An approval can expire before its flight. Recheck timing, claims, budget and creative before taking action.

For a confirmed distribution ad, individual records show the supplied cost and its `measurementSource`. Only matching statements contribute to `statementSpendCents`, impressions and clicks. For measured spend and cost per acquisition, each placement contributes the larger of its reviewed invoice and eligible statement, once. Unbound readings remain visible for reconciliation and budget protection. Start with `ad-results PRODUCT '{}'` and import the first reviewed cumulative statement. The browser's `rehearsalEstimate` is synthetic. Subsequent statements add only the change in charges. Keep real overages visible. Only a complete final statement resolves the measurement task. Old manually measured rows stay on hold for reconciliation. Never use generic `performance` to work around the statement checks.

### Review media coverage

Use `pnpm -s gtm coverage PRODUCT` to count distinct editorial stories, republications, paid placements and issuer-owned posts. The older `earnedCitations` and `syndicatedCitations` fields in `distribution` count raw reports by outbound channel. A paid wire may lead to independent coverage, and a writer may publish a sponsored story. Keep these observations separate from conversions and avoid attributing causation to a pitch.

1. After a confirmed press pitch or released wire, record each candidate with `attribute PRODUCT` using the action ID, a unique event ID, `"event":"citation"` and the public article URL as `evidence`. Check the `coverage` pointer in the private `status PRODUCT` output. To see the next 100 entries, use an owner-only file with `{"op":"report","productId":"field-notes","simulated":true,"offset":100}`.
2. Inspect the publisher's canonical URL, actual body, publication time, mention, ownership and disclosures. Compare the original and any republication using [Google's guidance on duplicate URLs](https://developers.google.com/search/docs/crawling-indexing/consolidate-duplicate-urls) and [Google News publisher guidance](https://support.google.com/news/publisher-center/answer/9606800?hl=en). Leave uncertain items unverified. AutoGTM makes no requests here.
3. Copy [the review example](packages/engine/fixtures/launch/coverage.json) to an owner-only file outside the checkout (`chmod 600`). Fill in the mode and `selection`, clean HTTPS canonical URL and its exact origin. Use Unix milliseconds. Publication must fall between confirmed release and citation reporting. Inspect at or after the report and within the last 30 days. Hash the article body alone with SHA-256 for `contentSha256`, consistently omitting headers, footers and navigation. Use a separate SHA-256 `proof` of the private inspection record. Keep that record with the reviewer.
4. Choose `independent`, `sponsored` or `issuer` for `relationship` and `original` or `reprint` for `reporting`. Run `pnpm -s gtm coverage PRODUCT @review.json`, check the classification, then add the exact `preview` digest and a lowercase `reviewer` code to the file and repeat.
5. For a correction, change `op` to `correct` and include the current `previous` digest. For a final retraction, use `op:"retract"` with just the product, mode, selection, canonical URL, `previous`, and `withdrawn:true`. Both require a later `observedAt`, fresh proof and a new review.

One canonical URL counts once per product across tracking tags, fragments, www aliases and trailing slashes. If several reports refer to the same article, inspect the main pointer and its alternatives. Select one that follows publication and has a matching release. The review stays attached to that report. Other reports of the same story grant no additional credit. Ambiguous URLs stay unavailable. Never use an article digest as inspection evidence, even across products. Repeated bodies need verified reprint evidence at a distinct publisher host. Inspect each outlet independently before reporting reach. No identity, source text or raw URL appears in this summary.

### Check provider stops and invoices

Use `pnpm -s gtm paid-close PRODUCT` after a confirmed reviewed ad or newswire order. Inspect the original placement, receipt, account, quote and actual provider records. Copy the matching `binding` into one [private record](packages/engine/data/acquisition/paid-close.json). An ad needs a separate provider stop check. A wire requires a positive invoice. An invoice cannot substitute for the ad dashboard statement.

Run `paid-close PRODUCT @review.json`. Check the preview and any holds. Supply the identical record with the returned `preview` and a short lowercase `reviewer` ID to commit. Use cumulative USD cents including fees and UTC milliseconds. `through` ends the period covered. Use `lastDeliveryAt` only for independently known delivery and `observed` for the time of the check. A reporting period ending after a stop does not imply more delivery. Each update needs a new SHA-256 proof of the reviewed evidence. Keep raw invoices and receipts private.

The operator must stop the placement at the provider. Checking a stop is a local record of that review. Higher activity, a larger bill or delivery after a verified stop reopens the check. The original authorization stays in the reservation period. Newly recorded excess above the highest known cost and authorization counts against the current UTC day and month. For a late provider stop, collect a final statement through `requiredThrough`. Compare `ad-results`, `distribution`, `agenda` and `paid-close` to resolve discrepancies. Pausing retains inspection and blocks new imports.

For a newly verified last delivery, submit fresh proof with a later observation even if the period, totals and invoice finality did not change. Compare against the latest delivery reported by either source. Only a delivery after the verified stop reopens that stop on timing evidence alone. Refresh pending ad previews before recording new evidence.

### Review creator, street team and venue evidence

Run `pnpm qa:offline packages/emulators/scenarios/qa-field.json` for the complete 22-step rehearsal. It runs in a disposable ledger and includes two expected refusals. To inspect the approvals individually, follow the steps below.

Use `pnpm gtm field-proof PRODUCT` to review local field records. `packages/engine/data/operations/field-proof.json` contains a fictional rehearsal with a product, a venue partner, a creator and three example packets. Use an existing participant with recorded, reviewed adult consent for this exact campaign, segment and channel. Use the partners channel for a street shift or venue and creators for a video. Never treat a public listing, an assignment, or this review as permission to contact a person.

For a rehearsal in an unused local ledger, run the commands below from the repository root. The examples use jq solely for local JSON selection. Never substitute live contact data into this fixture.

```sh
sample=packages/engine/data/operations/field-proof.json
ledger=$(mktemp -d)/review.sqlite
jq '.create' "$sample" | pnpm gtm --db "$ledger" create -
jq '.contact' "$sample" | pnpm gtm --db "$ledger" contact field-maps -
jq '.permission' "$sample" | pnpm gtm --db "$ledger" contact-review field-maps -
```

Check the contact and permission. Use the printed preview once. The following step fixes the simulation clock so each later step can refer to the same date.

```sh
permission_preview='PASTE_REVIEWED_PERMISSION_PREVIEW'
jq --arg p "$permission_preview" '.permission + {preview:$p,reviewer:"permission-desk"}' "$sample" | pnpm gtm --db "$ledger" contact-review field-maps -
pnpm gtm --db "$ledger" advance field-maps '{"milliseconds":0}'
```

Replace 0 in the packet's observedAt with the resulting time in UTC milliseconds. Choose .street, .venue or .creator. A creator needs .creatorContact and .creatorPermission first, plus a registered original video named demo-cut reviewed through VideoScript, VideoVoiceRender with safety lint and VideoQa with QA approval. The venue and street examples use the partner permission above.

```sh
at=PASTE_SIMULATED_TIME_IN_MILLISECONDS
jq --argjson at "$at" '.venue + {observedAt:$at}' "$sample" | pnpm gtm --db "$ledger" field-proof field-maps -
```

Inspect the entire original packet and compare its commitment. The response lists one pending statement for the original evidence and a separate one for a venue's successful six-digit business callback. For each one, independently verify the source in the original system. Copy that pending object's exact url, observedOn and claim into a private local JSON document. Add reviewer and note. Keep notes non-sensitive. Each attester needs a different lowercase desk alias from the others and from the packet reviewer. In this rehearsal use field-desk and callback-desk with a note marking the fictional evidence. Run `pnpm gtm --db "$ledger" attest field-maps @reviewed-statement.json` separately for each checked source. Never attest an unavailable or unverified source. Run the last field-proof command again. Once the claims are supported it returns a non-null preview. The reviewer should check the exact packet and preview again before recording.

```sh
proof_preview='PASTE_REVIEWED_FIELD_PREVIEW'
jq --argjson at "$at" --arg p "$proof_preview" '.venue + {observedAt:$at,preview:$p}' "$sample" | pnpm gtm --db "$ledger" field-proof field-maps -
pnpm gtm --db "$ledger" field-proof field-maps
pnpm gtm --db "$ledger" audit field-maps
```

Keep assignment names and record references opaque. Put approved record references in the brief evidence first. Use a distinct lowercase SHA-256 digest of the complete evidence package, separate from the hashes of its signed release, venue agreement, unique placement marker, callback receipt or registered video. Street and creator evidence uses an unsigned public HTTPS permalink without parameters. The engine validates its shape offline. Inspect the actual evidence yourself. Do not enter ages, names, private URLs, GPS, PINs, phone numbers, scans, signatures or contracts. The adult range is a verified bracket, never a default for unknown age. Do not substitute simulated evidence or the examples' placeholder digests in a live workspace.

An intervening ledger change requires a new preview. An exact replay of the same reviewed packet is idempotent while current. Suppression, freezes, revoked permission, changed approval evidence, campaign health, brief revision or budget changes may place an earlier review on hold. Review closes at midnight UTC on day 14 after the observation's date. A venue due for audit still needs a manual follow-up, including while held. Keep a separate vetted assignment and fresh evidence for new work. Record actual disclosure failures using the existing reviewed campaign-signal workflow.

This is a local review log only. The engine cannot authenticate different humans from desk aliases, validate a provider signature, determine whether a real callback succeeded, or confirm a live placement. No operator statement authorizes contact, a payout, expenditure, a shipment or activation. Each positive offer needs enough headroom after pending actions and other unexpired field offers. The field log reserves no money. Actual placements require their own approval and billing checks. Results, including reported signup counts, never enter acquisition or revenue reporting. Use the existing confirmed-outcome path for independently verified conversions.

The observation must follow the video's QA approval. For a TikTok video, use the complete unsigned `https://www.tiktok.com/@HANDLE/video/VIDEO_ID` address. Use the original media link for YouTube, Instagram, Threads, X or Facebook. A YouTube watch link may carry its sole `v` identifier. Omit personal profile links, tracking parameters and fragments. The review stores a digest of its identity. If someone replaces a supporting attestation, the earlier decision goes on hold. Within the original review window, preview the same packet again and explicitly review the current evidence. Erasing contact permission breaks the link to the proof.

#### Review a due venue audit

At midnight UTC on day 14 the agenda points to the private `field-proof` report. A held receipt needs local investigation. Never infer permission to visit or contact a participant from a reminder. For a current venue receipt, supply a private file in this shape.

```json
{
  "op": "audit",
  "assignment": "field-venue-01",
  "original": "ORIGINAL_REVIEW_COMMITMENT",
  "simulated": true,
  "observedAt": 0,
  "finding": "seen",
  "record": "record:field-register",
  "evidenceDigest": "FRESH_SHA256_HEX",
  "reviewer": "audit-desk"
}
```

Use the assignment and commitment from the report and the actual follow-up time in UTC milliseconds. Use `seen` or `removed` only with evidence of that observation. Require a separate attestation for the exact pending claim. Review and resubmit the same audit file with its new `preview`. The receipt closes the local reminder. A replaced attestation reopens the hold and requires a new preview of the same observation within fourteen UTC dates. The receipt provides no independent proof of delivery, conversion or payment.

### Compare a new paid trial with the available budget

Use `pnpm -s gtm allocation PRODUCT '{"campaign":"spring"}'` to review one campaign's paid ad channels. Choose a campaign in the product brief or an existing campaign in a single-audience product. The report reads the ledger and accepts no metrics, weights or spending instructions. A simulation remains a rehearsal.

Read `holds` first, then each channel's `issues`. A disputed refund or conversion during a verified zero-impression interval can block buyer credit. An outstanding reservation on the same account blocks the trial even when it belongs to another campaign. Reconcile missing provider statements, stops and final bills using `ad-results` and `paid-close`. Verify actual signup, activation or net sale events using `outcomes` and separate subject digests. A click, anonymous publication, manual conversion or browser estimate cannot qualify a placement. The report waits fourteen days after the verified stop and counts only outcomes at least fourteen days old. It counts each identified subject once on its first acquisition channel and campaign, excluding full refunds. This is descriptive attribution. Use a registered experiment to study lift.

`headroomCents` subtracts product-wide daily and monthly charges, including open reservations, then pending drafts and approvals. The report models a new trial from zero incremental spend. Each channel can use at most twenty percent of available headroom and no more than one task cap or its largest settled placement. At least thirty percent stays unallocated. `trialBps` rounds the proposed share up, costs per acquisition round up to whole cents and suggested trial amounts round down. Campaigns share this headroom. Never add proposals from separate reports. Every new placement still needs a fresh distribution preview, spend check and explicit approval.

### Compare a product target with paid results

Try a fresh simulation with `pnpm -s gtm create @packages/engine/fixtures/launch/alpha-phone.json`, then run `pnpm -s gtm economics alpha-phone @packages/engine/fixtures/launch/economics.json`. The example assumes 25,000 cents of net contribution per sale and a 4% conversion from signups to sales. These hypothetical numbers imply a break-even cost of 1,000 cents per signup. The example campaign has no paid channels, so its paid results are empty.

For a real comparison, use an existing ledger. Supply the exact product ID, campaign and paid objective in a private file. For example, a team that reviewed an $8.50 target per signup for its spring campaign could use this file with `pnpm -s gtm economics walks @assumptions.json`.

```json
{"productId":"walks","campaign":"spring","goal":"signup","currency":"USD","reviewed":true,"targetCpaCents":850}
```

Choose `signup`, `activation` or `sale` to match the campaign. Supply a positive target in whole cents. For product or GPU sales you can instead supply both `unitContributionCents` and `conversionBps`. Use the expected amount left per sale after variable costs and expected refunds. Estimate how many signups or activations become sales per 10,000. Use 10,000 when the paid goal itself is a sale. The calculation rounds down. Other motions accept only explicit costs per signup or activation. Set `reviewed` only after checking the assumptions.

Read `blendedGate` and `paid` separately. The existing spending gate can include unpaid acquisitions, authorized placement amounts and attested costs. Only settled channel results with enough impressions and mature, independently reviewed acquisitions receive a comparison. The report rounds cost up. Positive `gapCents` means that cost exceeds the assumed target. A missing gap calls for checking the reading and evidence. A full refund removes the sale from acquisition credit. A partially refunded sale can still count once. No observed revenue or profit is inferred. A within-target reading cannot clear a hold. The command records no assumption, proposal or action and never authorizes spending.

### Check creative approval after publication

Run `pnpm -s gtm rights-audit PRODUCT` after any rights or QA change. The audit checks confirmed posts and ads with registered assets in this ledger. It relies on recorded decisions. The owner must monitor license dates and review actual provider state. For example, after a music license ends, record the withdrawal on the affected cut with `asset-review PRODUCT '{"id":"reel","stage":"VideoKilled","evidence":"Music license ended"}'`. Killing an asset is permanent.

Open each `statusPointer` in the private `status PRODUCT` output and check the original account and receipt. For `review-archive`, inspect the exact post on the provider and review an archive targeting that post's action ID. Only a matching confirmed archive settles that copy's alert. Other platforms stay open. For `stop-at-provider`, stop the affected ad at the provider now, even when the separate budget recommendation says `monitor`. Use the `paidClosePointer` in `paid-close PRODUCT` to record the reviewed stop. If there is no matching paid placement, verify the account directly and keep the issue open. Later costs or delivery can reopen a stop.

The safety agenda keeps each alert visible during a pause. `ad-results` shows `creativeAdvice` independently of financial recommendations. Keep collecting accurate statements and invoices. The audit adds no actions, changes no permissions and makes no provider requests. An archived or stopped publication retains its history.

### Creative, publication and response tracking

To produce and register a marketing video in one workflow, start with `video-produce field-notes @packages/engine/fixtures/video/production.json --out .autogtm/daybreak`. Review the script, cut, sources, rights, caption timing and destination. Repeat with the returned `preview` and `reviewer` to render and package the same cut. Follow the [production guide](packages/engine/data/media/production.json) to include existing footage, approved brief excerpts or audio stems. The ledger binds the new asset to a production manifest. Safety, creative QA and publication approval remain separate.

Create original image or motion cards with `creative '{"kind":"image","body":"Find a walk"}' --out card.png` or use `kind:"video"` and a WebM output. For editable video install a compatible [EffectCraft CLI](https://github.com/storytold/effectcraft/releases) on PATH. The tested format is schema 2 with CLI 0.26.0. With no native binary the renderer uses FFmpeg. Reported output identifies the renderer. Exports are silent, with animated layers and optional timed captions.

```sh
pnpm -s gtm video-create @packages/engine/fixtures/video/launch.json --out .autogtm/trailer.ecproj
pnpm -s gtm video-edit @.autogtm/trailer.ecproj '{"title":"Before the city opens","cta":"Join a walk"}' --out .autogtm/edit.ecproj
pnpm -s gtm video-render @.autogtm/edit.ecproj --out .autogtm/edit.mp4
pnpm -s gtm video-mix @packages/engine/fixtures/video/mix.json --out .autogtm/mix.mp4
pnpm -s gtm video-versions @packages/engine/fixtures/video/versions.json --out .autogtm/cuts
```

Edit your own shots with `pnpm -s gtm video-montage @packages/engine/fixtures/video/montage.json --out hero.mp4`. Replace the sample source paths with rights-confirmed local H.264 MP4, JPEG and PNG files. Sequence up to eight shots with trims, still holds, contain or cover framing, cuts and dissolves. Copy `media`, `duration` and `fps` from the receipt into the `video-create` brief. Keep the source at its recorded path during rendering. The [editing guide](packages/engine/data/media/montage.json) covers sizes, timing, working directories and source digests. This first pass is silent.

`video-mix` adds an original synthesized score or up to eight rights-confirmed voice and music tracks to a local H.264 MP4. For a recording, replace `demo` with `path` to a local PCM WAV, then set `role`, `trimMs`, `startMs`, `durationMs` and `gainDb`. Set `replaceAudio:true` only to replace existing sound. The mixer verifies the video packet digest and the new stereo AAC track. Confirm rights yourself and register the final output.

`video-versions` creates up to twelve projects, caption sidecars and a manifest of hooks, aspect ratios, channels and project fingerprints. The editor round-trips projects created by AutoGTM. For each rendered file, `asset` takes `id, path, description`. For video run `asset-review` with `id, stage, evidence` at VideoScript, VideoVoiceRender with `safetyLintPass:true`, then VideoQa with `qaApproved:true`. Images start at VideoQa and need both checks. A changed render needs a new asset ID. Track the published creative with `social-metrics`, `measure` and `history`.

To turn a completed creative assignment into a cut, use `video-brief PRODUCT @packages/engine/fixtures/video/brief.json`. Select original excerpts from the ready deliverable and only facts with current product citations. Review [the provenance and script requirements](packages/engine/data/media/video-brief.json). Resolve gaps first. Repeat the exact input with `preview`, `reviewer` and a fresh `--out` directory to create editable projects, caption sidecars and a review receipt. This step creates no publication approval.

Use `pnpm -s gtm demo-video` for an isolated render, mix, release, ledger restart and fresh provider measurements. It uses private services, so run it outside a managed social-emulator session. To build your own release, adapt the [five-video release](packages/engine/fixtures/video/release-all.json), [four-video release](packages/engine/fixtures/video/release-xvideo.json) or [text announcement on X](packages/engine/fixtures/video/release.json). Register the cut as `reel`, complete its safety and QA reviews, replace the media URL with the actual digest, and select an enrolled account for each destination. Each post needs distinct copy. Supply `dueAt` in Unix milliseconds to schedule an eligible post.

To prepare a plan from a version manifest, start with the
[three-channel review](packages/engine/fixtures/video/cut-setup.json). Set the product ID
in your `video-versions` input to match the workspace before making the
projects. A reviewed `video-brief` bundle also works. Put the final
`VERSION_ID.mp4` files beside `manifest.json`. Register each approved file
under its version ID or its generated asset ID and finish its script,
safety and QA reviews. Use just one registration per version.

```sh
install -m 600 packages/engine/fixtures/video/cut-setup.json .autogtm/cut-review.json
```

Edit that private copy. Set `directory` to the bundle and `source` to the
current product URL or one of the brief's evidence URLs. Keep one entry
for each intended channel. Confirm the account, copy, rights, review,
disclosures and audience yourself. For Instagram, use the approved HTTPS
media address ending in `/REPLACE_WITH_APPROVED_SHA256.mp4`. The command
fills in the final MP4 digest. It does not host the video.

```sh
pnpm -s gtm cut-setup field-notes @.autogtm/cut-review.json --out .autogtm/cut-plan.json
pnpm -s gtm cut-plan field-notes @.autogtm/cut-plan.json
```

The first command writes a new owner-only plan for two to five distinct
channels. Each needs one unambiguous version in the selected campaign.
Check the video against the intended edit. The manifest identifies the
project and the ledger verifies the approved file bytes. The second
command previews the actual posts. Neither command above creates drafts.
After review, add the returned `preview` to the plan and repeat `cut-plan`.
Approve each resulting draft separately.

For different edits in one release, adapt the
[two-cut example](packages/engine/fixtures/video/cut-plan.json). Render and register each
version under its matching asset ID. Finish all three reviews per file.
Create a private plan with one post per channel and the specific asset,
file, rights and review for that post. You can choose two to five channels
from YouTube, TikTok, Instagram, X and Facebook Pages. Use two or more
distinct approved MP4 files. Instagram needs its reviewed video URL.
Use `original:true` for X and Page Reels.

Run `pnpm -s gtm cut-plan PRODUCT @private.json` on the existing workspace.
Review the actual captions, destinations, files and per-post rights.
Add the returned `preview` to the same private plan and repeat to save
all drafts together. A changed file, duplicate channel or withdrawn
approval stops the batch. A new path also needs a new preview. Keep the
owner-only input under 1 MiB. This step creates drafts only.
Approve each post individually. After a release, use `track-posts` and
`video-report` to compare the exact cuts. Keep unconfirmed uploads out
of the results.

Run `release-plan PRODUCT @your-plan.json` to preview. Submit the same inputs with the returned `preview` to save all drafts together. Review and approve each post separately. The TikTok caption is a suggestion for the creator and the inbox upload cannot publish it. Use `track-posts PRODUCT` with `{"items":[{"id":"POST","fingerprint":"HASH"}]}` to refresh exact receipts. Unresolved items go to review. No new post is created by a refresh.

| Route | What happens after an exact approval |
| --- | --- |
| Browser rehearsal | `deliver` with `intent:"rehearse"` exercises local forms and outcomes. There are 45 channel briefs. Research-only channels cannot be used for outbound delivery. |
| Supervised handoff | `--live` with `intent:"handoff"` reserves one packet and gives the operator the destination and instructions. This covers channels such as LinkedIn, press desks, wire submissions, manual campaigns and ad buys. Confirm completion or cancellation separately. |
| Mail | `mail-verify` checks the sender and saves a reviewed allowlist. `mail-draft` takes `id, fingerprint, path, destination`. It writes a private .eml and optionally an unsent Gmail draft. Use `file`, `rehearse` or `gmail` as appropriate. Gmail uses `AUTOGTM_GMAIL_TOKEN`. Only a separate sent receipt counts. `mail-poll` reads the confirmed thread. See the [mail contract](packages/engine/data/operations/mail.json). |
| Gmail in the browser | Enroll the email `account` with `browser:true` and the exact address Gmail shows to use Gmail without a token. Each product keeps its own Chrome profile beside the ledger. `mail-signin PRODUCT '{"id":"ACCOUNT"}' --live` opens that profile for you to sign in. `mail-draft` then saves the approved email in Gmail Drafts, and `mail-confirm` with `id, fingerprint, reviewer` rechecks permission, quiet hours and limits, then sends it. Both stop before writing if the profile or the From field shows any address other than the sender, and the body must name the product. If a send ends uncertain, repeat `mail-confirm` with `"intent":"recover"` to look for the Sent copy without resending. Import replies with `inbox-import`, using the `mail-confirm` receipt as the first reply's `inReplyTo` and the part after `gmail-web:` as `threadId`. Each account holds one unsent draft at a time. To rehearse both commands, keep `node packages/emulators/.shared/emulators/thenetwork/cli.ts --port 47860` running, post `{"accountsBySlot":{"0":"SENDER"}}` to its `/_mock/gmail/config` and set `GMAIL_WEB_URL=http://127.0.0.1:47860`. |
| Add or correct a product | Run [`create`](#add-your-own-projects) on the same ledger as your other products. Sender ownership, opt-outs and lockdown stop at the ledger file. `portfolio` lists the address each product sends from. `account-release PRODUCT '{"id":"ACCOUNT"}'` frees an address enrolled on the wrong product, as long as nothing was drafted from it. |
| Official providers | `provider:true` selects a supported integration. Use an enrolled `providerId`. X supports text or one original MP4. Facebook Pages support text and original Reels. Threads, Bluesky and Mastodon support text. Pinterest supports original image Pins. LinkedIn member sharing is interactive. Instagram uses a reviewed JPEG or Reel, YouTube an MP4 with explicit privacy, audience and disclosure choices, and TikTok sends an MP4 to the creator inbox for review. Upload success alone cannot confirm publication. Check the [capability and credential matrix](packages/engine/data/social/capabilities.json). |
| Conversation | Use `community-pull` and `community-inbox` with `postId` on a confirmed Instagram or YouTube post. Rehearsal can first use `community-seed`. `community-link` takes `postId, key, contactId, reviewer, evidence` for a checked alias. `community-draft` takes `postId, key, digest, id, text`. Approve the resulting action and call `community-release` with the ID and fingerprint. A changed comment, suppressed author or ambiguous attempt stops another reply. See [community rules](packages/engine/data/social/community.json). |

`mail-send PRODUCT @review.json` is a separate operator command for **one expected operational email** to a reviewed, allowlisted recipient. It cannot release an existing draft, scheduled message or cold sales sequence. Record opt-in with `contact-review` for this exact email campaign. End the message with the product name, enrolled postal address and `Reply STOP to opt out.` on three separate lines. Before approval use `mail-send PRODUCT '{"id":"pilot","fingerprint":"HASH","intent":"check"}'` for a local content and readiness check. Refresh the verified allowlist after any changes or 24 hours. Approve the full packet. Rehearse with `intent:"rehearse"`, `id`, `fingerprint`, approving `reviewer`, `consent` set to the permission preview digest and `expectedOperational:true`. See the [request and recovery fields](packages/engine/data/operations/mail.json).

To add [one-click unsubscribe](https://www.rfc-editor.org/rfc/rfc8058), first connect [the collector](#first-party-email-and-website-analytics) to the same product and ledger. Keep `/gtm/unsubscribe/` available over first-party HTTPS during pauses. Set up the trusted proxy, strip client-supplied proxy headers and disable URL and body logging on this route. Check a real opt-out at the edge and inspect a test message for a DKIM signature covering both list headers. AutoGTM records your evidence. It cannot verify the public endpoint or signature.

Register that sender and campaign with `mail-list PRODUCT @private.json`. See the [simulation example](packages/engine/fixtures/launch/mail-list.json) and [mail contract](packages/engine/data/operations/mail.json). Choose an email account that permits links. Review permission for the exact campaign, create a fresh `campaign-preview` and keep the recipient link private. The link is part of the approved copy. Only `mail-send` can submit that message. A changed registration requires a fresh preview. A missing or altered header in the Sent copy holds the submission for recovery.

A reader can open the link without opting out. Confirming the form or using the mail provider’s one-click control suppresses the recipient and linked profiles across this workspace. It records no visit, reply or delivery. The existing STOP route remains available. See [Google’s sender guidance](https://support.google.com/a/answer/81126?hl=en) before configuring a live sender.

Only the operator uses `--live` and `intent:"send"` after checking the [Google Workspace policy](https://developers.google.com/workspace/workspace-api-user-data-developer-policy), destination and exact content. The engine makes one [submission](https://developers.google.com/workspace/gmail/api/reference/rest/v1/users.messages/send) and [checks the Sent copy](https://developers.google.com/workspace/gmail/api/reference/rest/v1/users.messages/get) and thread. This confirms submission only. If access expires after acknowledgement, resolve the account hold first. Only the original approving reviewer can recover this attempt. For a lost acknowledgement, never resend. Use `intent:"recover"` with the same ID, fingerprint and reviewer. If necessary supply the provider's message resource ID from Sent as `messageId`. Recovery only reads Gmail.

Run `review-handoff PRODUCT '{"id":"POST","fingerprint":"HASH"}' --live` in a terminal for an eligible reserved, unpaid manual handoff. Always inspect the provider first. Match the original UTC reservation, account, destination and content to the sent or published history, drafts, queues and scheduled items. Check with anyone else who sends from the account. A missing receipt cannot establish whether a submission happened. Treat possible matches and uncertainty as a stop. Only after independently verifying no prior or pending submission, and that no one else is sending it, can the operator unlock copying and a single publisher launch. The recipient, subject and body stay available to copy after the launch. Reopening the card repeats the checks. Use `reconcile` separately with the action ID, reviewer, outcome and evidence. Confirm only with a matching receipt, cancel only with verified non-delivery and no pending work, or mark an unclear result uncertain. Never submit a second time.

[LinkedIn member sharing](packages/engine/data/social/professional.json) requires a permitted app, an eligible author and the `member-share` command with the exact ID and fingerprint. A one-time confirmation in the terminal binds the share to the author. The scheduler cannot trigger it. Live LinkedIn account data is excluded from lead generation and analytics. [Threads](packages/engine/data/social/threads.json) requires an authorized text publishing grant and a matching published post. For a [Pinterest Pin](packages/engine/data/social/pinterest.json), confirm Standard access, individual selection, original media and authorship. Use the public owned board ID as `target`, and set `subject`, `altText`, `body`, `link` to the exact product page, `original:true` and a reviewed JPEG or PNG asset. The live ledger records a digest. Supply the original Pin ID privately to verify its current state later.

[X video](packages/engine/data/social/x-video.json) requires `original:true` on a reviewed public MP4, `AUTOGTM_SOCIAL_X_VIDEO=publish` and a permitted user grant with the documented [X scopes](https://docs.x.com/fundamentals/authentication/oauth-2-0/authorization-code). A media upload is distinct from a post. The adapter checks the public account and processing status, sends one creation request and verifies the returned post with its exact video attachment. A pending upload or uncertain creation requires inspection. Recovery only reads. [Media views](https://docs.x.com/x-api/fundamentals/metrics) can cover multiple X posts and must be kept separate from impressions.

[Facebook Page Reels](packages/engine/data/social/page-reels.json) use a numeric Page ID and original MP4. Include `facebook` in the brief. With the reviewed asset and Page account in place, use `draft field-notes @packages/engine/fixtures/video/page-reel.json` or the release plan above. Approve the exact packet before delivery. In a rehearsal, use `deliver field-notes {"id":"opening-page-reel","fingerprint":"HASH","path":"release.mp4","intent":"rehearse"}`. Check the local receipt using `page-reel-status field-notes {"id":"opening-page-reel"}` and refresh it with `social-metrics` or `track-posts`. The video ID and processing state alone cannot verify publication. The dashboard separates lifetime Reel starts excluding repeats from views on other platforms. Live publishing requires a Page token, the appropriate app permissions and `AUTOGTM_SOCIAL_FACEBOOK_REELS=publish`. Verify the Page and its insights access before a first live delivery.

If a Page Reel finish acknowledgement is lost, never resubmit. After the claim expires, use `social-metrics` and `page-reel-status` to inspect the original finishing attempt. Only a positive matching readback and an independent inspection on the same Page permit `page-reel-attest`. Supply `id`, `fingerprint`, `pageId`, `videoId`, `createdAt`, `pendingReceipt`, `published:true` and a `reviewer` alias. Copy identity and time fields exactly from that attempt. The resulting `local-page-reel:` receipt records human confirmation, consumes one attempt and supplies no provider measurement. Creator insight imports require a verified provider publication. If a read lacks a caption or other required evidence, keep the attempt pending and read again. Conflicting identity stays on hold. Fresh request deadlines are capped by the original reservation.

When an Instagram Reel first reports IN_PROGRESS, check the original account and use `social-metrics PRODUCT '{"id":"open-reel"}'` to read its status. A later FINISHED response indicates processed media. It does not prove publication. Only an action that explicitly offers `continue-reel` can proceed this way. Review the approved public Reel and rights using `action PRODUCT '{"id":"open-reel"}'`. Confirm that nobody has already published it. Use the same workspace, product, publisher, rehearsal instance where applicable, and original MP4. Use this only during the UTC day of reservation while the container is under 24 hours old. Device-bound accounts require the current original lease and a new, recent reading after the upload.

For example, on a rehearsal ledger with an outstanding delayed upload, create a private file from the exact action before reviewing it. Substitute the real product, action ID and local media path in your workspace. Never guess a container or use an ID from another release.

```sh
umask 077
pnpm -s gtm action field-notes '{"id":"open-reel"}' | jq -e '
  select(.state.phase=="Uncertain" and .providerStage=="upload" and .packet.channel=="instagram" and
    .packet.videoUrl and (.pendingReceipt|test("^container:[1-9][0-9]*$"))) |
  {id:.packet.id, fingerprint, containerId:(.pendingReceipt|split(":")[1]), assetHash:.packet.assetHash,
   path:"release.mp4", reviewer:"Studio owner", intent:"rehearse"}
' > reel-review.json
pnpm -s gtm continue-reel field-notes @reel-review.json
```

Use a new private file. If the device is leased, include its current reading privately. For an authorized live release, use the live ledger and --live consistently, set intent to publish, and review the exact account, container, public caption, rights and asset in the terminal. Decline if anything changed. The original delivery approval, authenticated account, approved file and public URL must still match. Rehearsals never fetch public media.

Once publishing begins, do not issue the command again. An uncertain response still consumes the only publish attempt. Check the provider account independently. Wait for a remaining execution lease to expire, then use `social-metrics` with only the action id for an acknowledged candidate. If the media ID was lost, have the owner independently match the public Reel to the approved MP4. Prepare a private file containing `id`, `postId` (the public media ID), `fingerprint` and `reviewer`. Run `social-metrics PRODUCT @receipt.json`. If the provider cannot link that publication to the container, include `assetHash` from the approved MP4 only after the owner verifies that exact video on the original account. The ledger records the owner’s attestation separately. A similar caption, a close timestamp or a matching account alone cannot link two uploads. Never replace the container or treat an upload as a post. Legacy holds, inaccessible or failed status, already published media and other unresolved evidence cannot authorize this workflow.

TikTok and YouTube recovery uses the original saved upload identity. A bare ID or an operator assertion cannot confirm either post. Verify the [TikTok video timestamp](https://developers.tiktok.com/doc/tiktok-api-v2-video-object/) during recovery. Missing timestamps and times outside the submission window stay on hold. Finish in TikTok's creator inbox, then reconcile the exact request to a single public video. Later refreshes recheck the original request against that video ID and creation time. A second result or a changed timestamp leaves prior measurements intact. For YouTube, wait for the matching processed upload in the approved channel with its exact public or unlisted visibility. Recovery reads the original publication without repeating the upload.

For live automatic publication, use `intent:"publish"` and provide `path` for media. Uploads are capped at 16 MiB for video and 8 MiB for JPEG. Instagram needs an immutable HTTPS URL under `AUTOGTM_SOCIAL_INSTAGRAM_MEDIA_ORIGIN`, named with the asset SHA-256 and a .jpg or .jpeg suffix for `imageUrl`, or .mp4 for `videoUrl`. Provide exactly one. The engine rechecks the hosted bytes before publication. Confirm credentials, current service eligibility, account rights, provider charges, platform policies and recipient permission before any live use. Social tokens are supplied through `AUTOGTM_SOCIAL_<CHANNEL>_TOKEN`. Use `social-examples` for fixture account formats only.

Include `dueAt` in a post draft to schedule it. `schedule PRODUCT` lists due work, blocked accounts and unresolved claims. `run-due PRODUCT` takes `{"items":[{"id":"POST","fingerprint":"HASH","intent":"rehearse"}]}` with optional media paths and device readings on individual entries. Each invocation processes up to 25 named posts once. The operator or an external scheduler invokes it. No general approval, automatic retry or background publishing is installed.

In a private simulation the provider state follows the action in SQLite. Run `simulate-publish PRODUCT '{"id":"POST"}'` on a pending YouTube or TikTok upload to model publication, then `social-metrics` with the same ID. A managed rehearsal needs its original service instance. Reusing its port after a restart is insufficient. Private uploads stay private and unlisted uploads stay unlisted. A live workspace rejects `simulate-publish`.

Use `video-insights PRODUCT` to list eligible publications. Map one private creator export to the [review format](packages/engine/data/media/video-insights.json), using the fictional [YouTube](packages/engine/fixtures/video/insights-youtube.json) or [Facebook](packages/engine/fixtures/video/insights-facebook.json) example. Preview with `video-insights PRODUCT @INPUT`. Check the source digest, corrected totals, observed time, account and media matches. Repeat with the exact preview and a reviewer alias to record all rows together. Impressions, plays, views, completions, watch time and average percentage viewed remain separate. Replays can take the average above 100%. The reviewer attests to the source export.

Use `video-report PRODUCT` with optional `asset`, `channel` or `campaign` filters. Compare actual reviewed digests across publications. The report preserves signed changes, unknown metrics, corrected totals, costs and attributable revenue after refunds. It compares rates only for matching contexts with sufficient known denominators. A high observed rate alone cannot prove the edit caused an improvement.

### Compare two or more video edits

Choose a baseline and 1 to 11 other **publication IDs** from
`video-report PRODUCT`. Decide on the rate, minimum base for each cut
and minimum age before looking at results. Save the selection privately
and run `pnpm -s gtm video-compare PRODUCT @compare.json`.

```json
{
  "campaign": "walks",
  "baseline": "first",
  "variants": ["alternate"],
  "metric": "completion",
  "minBase": 200,
  "minAgeHours": 24
}
```

- `completion` uses completed plays per view. `shares-per-view` uses
  shares per view. Both need explicit counts in the latest reading.
  `click-through` uses a dated clicks and impressions pair. Paid reports
  must cover the same delivery window and use the same click definition.
- Each cut must have its own approved video digest and confirmed receipt.
  Keep the channel, campaign, publisher, audience and copy fixed. Compare
  at the same completed hour of age on the same UTC observation day.
  Inspect each `sample` for the time basis and exact counts. Outside
  TikTok, age measures time since verification. A confirmed or pending
  edit can mix different messages and holds the comparison.
- TikTok uses the verified creation second. To review the creator's
  published caption, add `creatorReviews` with one entry per TikTok post.
  Copy `actionId`, `fingerprint` and `receiptHash` from the current
  `video-insights` inventory. Include the sample's exact `observed`
  timestamp, the published `caption`, a `reviewer` alias and the
  lowercase SHA-256 digest of your evidence as `proof`. Use
  `unchanged: true` only if the owner verified that caption throughout
  the reading. These declarations stay in your private file.

Review all `rows[].issues` before acting. `hold` keeps every requested
post in view. `tie` has no leader. `compare` identifies the strongest
observed fraction even when rounded basis points look equal. No provider
call, posting or budget change follows. A lead on one channel warrants a
controlled follow-up. Changing the channel, format and opening together
cannot isolate the effect of a hook.

### Check where video measurements came from

Run `pnpm -s gtm video-evidence PRODUCT @compare.json` with the same
private selection as `video-compare`. Use an owner-only file up to 16 KiB
and an existing ledger. The audit makes no provider requests and refuses
`--out`. Position 1 is the baseline. The variants follow in input order.

`publication` tells you how the post was confirmed. `source` tells you
who supplied the latest reading for that metric. For example, a provider
can confirm both uploads while a creator export supplies one completion
count and a manual entry supplies the other. The comparison can show a
lead while this audit returns `hold` and `mixed-sources`.

Use `ready` to identify a consistent set of provider reads, reviewed
creator exports or reviewed ad statements. Synthetic sources are labeled
`rehearsal`, `rehearsal-creator-export` or `rehearsal-ad-statement`.
The observation and its review must both be present by the snapshot
time. Manual entries, missing counts, older readings without
origin records, restricted posts and comparison holds require review.
Check each row's `issues` and collect a matching set through
`social-metrics`, `video-insights` or `ad-results` as appropriate.
Copying a receipt into `measure` leaves the reading manual. This audit
does not select a winner or authorize another release.

### Plan a campaign check

Run `pnpm -s gtm social-plan PRODUCT` on an existing ledger. Pick a campaign
from the list. Save only the returned `input`, for example
`{"campaign":"market"}`, in an owner-only file. Run
`pnpm -s gtm social-plan PRODUCT @selection.json`. Repeat with `next` for
the next ten posts. If the list has changed, start with the campaign again.
The planner uses stored data and makes no requests.

Review the post IDs, sample ages in milliseconds, and any holds. A missing
age means there is no usable reading. If the clock still matches the last
sample, wait for the next reading or use `advance` in a simulation. Comment
checks remain independent. For each proposed check, put the
corresponding `plans.measure.input` or `plans.comments.input` in a private
file and preview it with `pnpm -s gtm cycle PRODUCT @check.json`. Review
and run [one cycle at a time](#run-a-reviewed-cycle). These reads may use
real accounts and their quotas in live mode. In rehearsal use the original
services, including the community service for native comment reads.

A partial Instagram or YouTube scan leaves the separate metric proposal
available. Resolve the incomplete inbox before preparing any reply. For
`comments: "export"` use the returned `ownerExport` as the exact
[owner export selection](#review-a-comment-export). Review LinkedIn member
analytics on LinkedIn in live mode. A check cannot publish, reply or change
a post. Reopen the plan after a cycle. Check `video-report PRODUCT` before
choosing another edit and use a separate [entry report](#compare-inquiries-and-outcomes-by-entry-placement)
to compare site outcomes.

### Review a comment export

Use `social-triage PRODUCT` for eligible confirmed posts. For [private owner exports](packages/engine/data/social/triage.json) from X, TikTok, Facebook, Threads, LinkedIn, Mastodon, Bluesky or Pinterest, pass the exact selection in `social-triage PRODUCT @private.json`. Preview the batch and confirm the scope, counts and digest before committing. Review edits and refusals before replying on the original service. Record a reply or dismissal with its own evidence. Link an existing profile only after checking the author separately. This queue creates no outbound requests or contacts.

For YouTube or Instagram, run `pnpm -s gtm community-pull PRODUCT '{"postId":"POST","maxPages":3}'` on a confirmed publication. Use the private inbox to review the exact comment. After drafting and approving one answer, include `maxPages` alongside `id` and `fingerprint` in `community-release PRODUCT @reply.json` to check the thread again from the first page.

Both commands default to one page of up to 25 top-level comments. Choose one to four pages per operation. Each page attempted uses one daily community read, including the checks before sending. Cycles still read one page. Inspect `community-inbox` for a partial or conflicting result. A missing cursor, exhausted allowance or incomplete scan prevents a reply. If the thread exceeds four pages, review it directly with the provider.

Keep YouTube and Instagram on their native `community-pull` route. Local decisions on other networks remain separate from platform metrics and direct outreach responses. An operator confirmation alone cannot qualify a post for an owner export.

### See which public placements brought people to the site

Use one owned HTTPS landing page and 1 to 25 placements for an active
product. In an existing Field Notes simulation, try the
[three video placements](packages/engine/fixtures/launch/campaign-links.json).

```sh
mkdir -p .autogtm
plan=$(mktemp .autogtm/links.XXXXXX)
install -m 600 packages/engine/fixtures/launch/campaign-links.json "$plan"
pnpm -s gtm campaign-links field-notes @"$plan"
```

Set `ownedSite` to true only after confirming control of the product URL
and destination. A URL prefix alone cannot establish site ownership.
Match each result to its input by position. Review the destination and
place the link only on the approved public surface. AutoGTM publishes
nothing here. It never uses these links for recipient tracking, direct
messages, paid ads or classified listings. The
[manual campaign parameters](https://support.google.com/analytics/answer/11242870)
identify a campaign and placement. The source names the channel. Labels
stay out of the generated tags. Use a public path, one placement per
creative and [no personal data](https://support.google.com/analytics/answer/6366371).
Never assign placement IDs to individual recipients. Keep the original
private plan, revision number and preview. The operator places these links
manually. An editorial placement means a published article. Leave direct
pitches and provider-approved URLs unchanged. Never publish rehearsal links.

In Google Analytics, filter one property to the exact tags and a closed
range of days. Export one row per placement using these
[session dimensions and metrics](https://developers.google.com/analytics/devguides/reporting/data/v1/api-schema).
Use the English headers below or their API names. Remove preambles,
summary rows and grouping separators before saving the owner-only UTF-8 CSV.

```csv
Session manual campaign ID,Session manual campaign name,Session manual source,Session manual medium,Session manual ad content,Sessions,Engaged sessions
```

Keep the same placements in order. Add a `report` object to the private
plan, with the exact `preview`, local `csvFile`, `timeZone` such as
`America/New_York`, `startsOn`, `through` and `exportedOn` as YYYY-MM-DD.
Choose a starting day on or after the selected product revision. A
simulation can advance its private clock to rehearse complete days.
To analyze links from an earlier brief, include its `revision` in `report`
with that original preview. Historical reports omit the links.
Confirm `measurementConsent` only for an authorized export. Run the command
again. The exporter attests to the property, dates and permission. The
engine checks the five dimensions, calendar and counts. It cannot verify
the publisher of a local file.

A missing row or blank metric withholds that total. A measured zero stays
zero. Engagement uses basis points, so 4,000 means 40%. Repeated sessions
can come from one person. Use separate evidence for purchases and revenue.
The read-only report returns a digest for the exact CSV. Its `review`
fingerprint binds the file to the plan, time zone and reporting dates.

### Compare inquiries and outcomes by entry placement

Use `pnpm -s gtm landing-review field-notes @private.json` with the
same private link plan on an active product. In `report`, keep the original `preview` and
explicit `revision`, property dates, time zone and consent fields. Set
`csvFile` to a separate owner-only first-party aggregate CSV. Add
`firstParty: true` and `singleEntry: true` only after verifying that
the export covers the same landing page and complete days and assigns each
session once by its initial entry. Set `totalSessions` from the source
control total, choose a positive `minimumSessions` for rates and name
one `outcome` of `signup`, `activation` or `purchase`.

Use these eight columns in order. Copy each public placement's exact
five tag values from the observed entry. Include one `unassigned` row
with the other four dimensions empty. For example, a cohort can include
20 unassigned sessions with two inquiries and four signup sessions.

```csv
campaignId,campaignName,source,medium,content,sessions,leadSessions,outcomeSessions
unassigned,,,,,20,2,4
```

Count each session with an accepted inquiry once. Independently count
each session with the selected outcome once. A session can count toward
both. Use plain counts up to one billion per row, zero for a measured
absence and blank for unknown. Keep all managed ads and ambiguous or
untagged visits in `unassigned`. A shared landing path or ad statement
cannot establish the visitor's source. Never include contact, device,
click or session identifiers.

Compare `leadBps` and `outcomeBps` by position. For instance, four lead
sessions in 100 give 400 basis points. `taggedShareBps` measures how much
of the cohort has exact tags. A missing placement or unknown session
count withholds rates and totals. The read-only review binds the private
CSV bytes and settings. The owner attests to the figures. Use separate
`outcomes` evidence for revenue and recorded acquisitions.

### Review video placements

Use `pnpm -s gtm placement-review PRODUCT @private.json` on the existing ledger. Start with the complete original `landing-review` input under `landing`. For example, if the original plan's first tagged URL was used only on the public video `tour-a`, add `"bindings":[{"position":1,"actionId":"tour-a"}]`. Select 1 to 25 distinct positions and actions. The campaign, revision and channel must match. Choose full property days starting after publication verification. Use the current product revision, unpaid posts and an owner-only UTF-8 file up to 32 KiB. This command refuses `--out`.

Check each preview digest against `video-insights`, the approved copy, the actual publication and the original tagged URL for every day. An exact URL in reviewed copy is reported as `inReviewedCopy`. The destination remains unverified. Leave shared profile links, uncertain traffic and paid placements unassigned in the original export. Keep private dated evidence covering every selected link and its exclusive, unchanged use. Repeat the same input with a top-level `attestation` containing `preview` from this command, a lowercase `reviewer` ID, a separate lowercase SHA-256 `proof` of that evidence, `exclusive:true` and `unchanged:true`. Use fresh, independent evidence. The command rejects reused file, plan, publication, asset, creator export and outcome review digests, including references to videos outside the selection.

The report keeps owner-declared entry-session counts apart from reviewed `outcomes` records for each publication. A meeting alone does not establish qualification. Net USD cents include later refunds through the snapshot. First paying subjects count only identified first purchases with a remaining balance across the product. A tie across actions receives no credit. Zero recorded events can reflect missing imports. No session is matched to a person and no lift is inferred. The command reads local evidence without changing the ledger or contacting a provider.

### Find where users leave an onboarding flow

Start with a consented first-party export for one product, campaign,
channel and counting unit. In an existing Field Notes simulation, try
the [fictional cohort](packages/engine/fixtures/launch/funnel.json).

```sh
mkdir -p .autogtm
install -m 600 packages/engine/fixtures/launch/funnel.json .autogtm/cohort.json
pnpm -s gtm funnel field-notes @.autogtm/cohort.json
```

Of 400 signed-up accounts, 245 created a route. Ten more activated by
another path, so 145 accounts left at that transition without activating.
A further 115 created a route and did not activate. This identifies a
place to investigate. It cannot establish why someone left.

- Choose 2 to 8 distinct lowercase step names separated by hyphens.
  End with `activation` or `sale`. Include the configured `campaign` for
  a multi-audience brief. Keep the JSON file owner-only and under 4 MiB.
- For `aggregate`, count distinct units following the ordered path.
  In `convertedElsewhere`, assign each alternate conversion once, to
  its first unfinished transition. Without these counts, losses remain
  unknown. Supply the SHA-256 digest of the reviewed source in `proof`.
  Coverage and provenance are operator declarations. Save the returned
  `basis` with the source if you need to reproduce a decision.
- For individual observations, replace `source` with an object containing
  `kind` set to `events`, `productKeyed` set to true and up to 10,000
  `events`. Each event needs a stable `ref` and a product-specific `subject`
  (both 64 lowercase hex characters), a named `step` and a UTC `at` such
  as `2026-11-08T14:00:00.000Z`. Generate pseudonyms in the first-party
  system. Omit raw identifiers. The report returns aggregates only.
- The first entry starts each unit’s 1 to 90 day window. Events can
  arrive out of order. A later step counts only after its predecessor,
  with the exact deadline included. Incomplete or immature cohorts and
  transitions below `minimumSample` have no rate or recommendation.
- Omit `pilot` for diagnosis only. With pilot constraints, review the proposed
  50/50 experiment and send only `next.input` to `experiment PRODUCT` for
  a preview. Choose sample sizes and guardrails for the product before
  registration. Enrollment must leave each participant the full window.
  Registration and any actual rollout are separate operator decisions.

The sequence follows the closed, indirectly followed steps in
[Google Analytics funnel exploration](https://support.google.com/analytics/answer/9327974)
and the distinction between unique units and repeated events in
[Amplitude funnel analysis](https://amplitude.com/docs/analytics/charts/funnel-analysis/funnel-analysis-how-amplitude-computes-conversions).
AutoGTM uses the first entry and a fixed observation window.

### Decide whether to expand an experiment

Start a preview with `experiment PRODUCT @packages/engine/fixtures/launch/experiment.json`. When the brief defines audience experiments, set `plan.campaign` to the audience campaign ID to select the right channel plan. Adapt the goal, primary outcome, exposure window, exclusion rules, assignment, minimum sample and stopping threshold before collecting any results. Register the exact plan with `op:"register"`, the preview digest and reviewer. Use `op:"source"` with the experiment ID and paired sample, then verify and attest the returned claim. Call `op:"observe"` with the same ID and sample plus its preview digest. `experiment PRODUCT` shows the decision and uncertainty.

See the [measurement rules](packages/engine/data/acquisition/experiment.json) for the aggregate export and assignment audit. A guardrail breach stops the experiment. Incomplete windows and unverified randomization stay on hold. An observational comparison is descriptive. No result authorizes spend. The dashboard counts decisions alongside current safety checks, receipt reviews and publishing tasks.

### Compare growth over time

Run `pnpm -s gtm growth PRODUCT` on an existing workspace. Review measured replies,
inquiry deadlines, appointments, pipeline progress, video views, coverage and
finances together. The suggested command opens one check. Substitute the product ID
for `PRODUCT`. The report never sends messages or changes an account.

- To remember the figures, run `pnpm -s gtm growth PRODUCT '{"op":"capture","preview":"DIGEST"}'` with the exact preview from the report. Keeping the same measurements on the same UTC day reuses the last checkpoint.
- Run `pnpm -s gtm growth PRODUCT '{"op":"history"}'` for up to 100 dates and receipt IDs in reverse order. Use `offset` for the next page. A new brief revision starts its own comparison history.
- Compare today's figures with a specific snapshot using `pnpm -s gtm growth PRODUCT '{"op":"report","since":"RECEIPT_ID"}' --out change.html`. Omit the input to use the most recent snapshot. Use a new file for each export. The report shows aggregate business figures, so keep it private.

A change compares two readings of the product ledger. The totals include prior
brief revisions. Rates are cumulative, so a change in response rate does not
describe the response rate for new recipients alone. Corrections, erasure and
refunds can reduce totals. Counts need not represent unique people across stages.
Rates use basis points, so a change from 10% to 12% is +200 basis points.
Money is recorded in US cents. Missing measurements stay unknown. Compare
sales after refunds, investor commitments and received funding separately.
Check the underlying `inquiry`, `meeting-review`, `coverage`, `video-report`
or `pipeline` evidence before expanding a campaign.

### Inspect pipeline progress

`pnpm -s gtm pipeline PRODUCT` reports opportunity counts, observed stage reach, losses, elapsed time, upcoming dates and recorded amounts. The dashboard includes current stage counts and reach when opportunities exist. For a cohort, pass `{"campaign":"pilot","from":"2026-10-01","through":"2026-10-31"}`. Dates select the first recorded research entry in UTC. `{"campaign":null}` selects unassigned opportunities.

Current counts include incomplete histories. Stage reach and elapsed time require an unbroken sequence of observed revisions. Skipped stages receive no credit. Funding commitments and deals won remain separate from attributed receipts. Refunds follow the original sale. Avoid adding milestones to receipts. The engine assigns no projected value to an offer, candidate or opportunity.

### Review a meeting or interview

Run `pnpm -s gtm meeting-review PRODUCT` on an existing workspace. The report separates upcoming appointments, meetings in progress, overdue reviews, holds, cancellations, no-shows and completions. Attendance is completions divided by completions plus no-shows, in basis points. An empty denominator gives null. Only meetings with the intended role, verified fit and a recorded outcome count as qualified. Job and recruiting interviews have their own count. Later terminal stages count once per opportunity and never credit revenue. See [metric definitions](packages/engine/data/strategy/metrics.json).

1. Adapt [the booking example](packages/engine/fixtures/launch/meeting.json) for a current, qualified, open opportunity and its exact contact. Keep the file owner-only (`chmod 600`) and use the correct simulation or live workspace. Use UTC milliseconds for the booking event and interval. The event must be at or after the current qualification revision and no later than now. Use SHA-256 of a stable opaque calendar instance ID as `ref` across moves and a fresh SHA-256 of each private source record as `proof`. Keep notes, addresses, invites and join links outside the engine. Optionally include `reply` with `actionId`, `fingerprint` and `replyId` for a confirmed direct message and matched human response before booking.
2. Run `pnpm -s gtm meeting-review PRODUCT @private.json`. Check the event and interval against the source. Add the returned `preview` digest and a short `reviewer` code to the same file and rerun. Keep the resulting `previous` digest. To recover it, use only the same product, mode, opportunity, contact and ref fields with `"op":"history"`.
3. For each change, remove the prior preview, reviewer and reply. Keep the scope and ref, set `previous`, a new `proof` and `occurredAt`, then repeat the review. For `rescheduled`, supply the new interval. For `cancelled`, `no-show` or `completed`, omit both interval fields. Move or cancel by the existing start. Confirm a no-show or completion only once the appointment ends. Completion also needs `"attended":true`, explicit booleans for `intendedRole` and `fitVerified` and one `outcome` of `follow-up`, `decision`, `deferred` or `declined`. Verify all four facts against the private source.

To find outstanding appointments, send a private file with `"op":"pending"`, `productId`, `simulated`, `opportunityId` and `contactId`. It returns the booking references and latest receipt digests in appointment order. Keep this output private.

If a deal has already advanced, obtain a fresh preview to record the existing appointment's attendance, no-show or cancellation. You can still resolve the appointment after the deal closes if the contact and qualification remain current. The engine blocks new bookings and moves on a closed deal. Only stages recorded at or after the meeting event count toward later progress. This workflow sends no invitations, grants no permission, and leaves pipeline milestones and first-party outcomes to their own independent reviews. Erasure removes contact receipts while retaining replay guards.

### Reconcile first-party outcomes

When measuring a return or referral from a public placement, include an opaque, product-specific subject digest only where the customer has permitted this measurement. Set `measurementConsent:true` on each such `retained` or `referral` row. Keep the supporting proof in the original private export. Omit both fields when the return cannot be linked. A return never creates another acquisition or permission to send. Only a matched, resolved bounce removes a delivery from response and analytics denominators. A held bounce still stops new outreach.

Run `outcomes PRODUCT` with `{"period":"week"}` or `{"period":"month"}` to inspect UTC trends. To import, adapt [the example event batch](packages/engine/fixtures/launch/outcomes.json) to your own ledger. Bind each event to its confirmed action and fingerprint. Use separate SHA-256 values for the stable event reference and proof. Keep source records private. Use Unix milliseconds and integer USD cents. Review the preview before submitting the same batch with the returned `preview` and a short lowercase `reviewer` ID. Conflicts hold the whole batch. Replaying the same events cannot double-count revenue. Track refunds against the original sale. Keep commitments and cash received separate.

For public campaigns, an optional `subject` is a stable product-specific keyed SHA-256 digest of a random first-party customer ID. Use a separate key for each product. Never use an email, profile, personal device identifier or proof as the customer ID. A signup and later sale by one subject count once. With no subject, the engine counts one converting publication and reports it separately. `costPerIdentifiedCustomerCents` stays unknown when that fallback contributes to paid results. Gross authorization limits remain in the budget controls until spend is observed. Lifetime costs use measured totals only and stay out of calendar rows. A manually recorded proof consisting solely of a SHA-256 digest is reserved across products. Plain-language notes cannot establish uniqueness. See [import and reporting semantics](packages/engine/data/acquisition/outcomes.json).

### Review paid signups that led to an email sale

For a product or GPU sales campaign, compare selected orders with `pnpm -s gtm assisted-sales PRODUCT @private.json`. For example, a buyer signs up after a LinkedIn placement, requests a quote and purchases after receiving a tracked email. Keep the sale on the email. The ad statement establishes delivery in aggregate. Only the customer's permission and independent first-party evidence support joining the records for review.

1. Review the placement in `ad-results` through signup, including impressions. In `outcomes`, verify the signup on that ad with a separate `subject`, the later billing sale on the confirmed email and any refunds against the original sale.
2. Adapt [the fictional review](packages/engine/fixtures/launch/assisted-sales.json) in an owner-only file (`chmod 600`, at most 32 KiB). Use the same product and campaign, a short reviewer alias and 1–25 links. Set `simulated` to match the ledger, true for a rehearsal or false for a live ledger. Copy `signupRef`, `subject` and `saleRef` from the original event inputs and `sourceId` from the email's `analytics` issuance receipt (`id`). Keep the tracking token and all personal details out of this file.
3. Verify that this is the same customer and that the customer explicitly permitted this linkage at signup and still permits it. Never use evidence from interviews or candidacies to make this link. Supply separate SHA-256 digests of the consent record and the first-party match as `consentProof` and `linkProof`. Use Unix milliseconds for the grant, expiry and review after purchase. All six digests must be distinct across the file. Select one order per customer.

The owner attests the identity match and consent. Recheck the private evidence on every run. The snapshot shows selected USD amounts by paid channel and objective. It deducts refunds recorded in the ledger. A fully refunded order contributes zero paying customers. An unresolved recorded refund, missing review, expired or revoked measurement, suppression or conflicting link blocks the whole batch. The report stores no link, grants no permission and leaves acquisition and budget decisions unchanged. These sales already appear in billing. Never add the amounts across reports or infer how many sales the ad caused.

### Check retention and repeat purchases

Run `retention PRODUCT` to see which reviewed first-party signups have matured. Try [an example query](packages/engine/fixtures/launch/retention.json) or pass `{"campaign":"launch","period":"week","window":30}`. The day 30 window opens exactly 30 elapsed days after each signup and lasts 24 hours. Day 7 and day 90 use the same convention. Select the earliest eligible signup across the product before filtering by campaign. Keep public subjects separate from consented recipients.

An absence is unknown until the operator verifies complete source coverage. For a complete authorized export, preview `{"op":"coverage","complete":true,"source":"product","startsOn":"2026-09-01","through":"2026-11-30","proof":"SHA256"}`. Use the actual closed UTC dates and digest of the reviewed export. Check every matching row and repeat with the exact preview and a reviewer alias. One interval must cover the signup and complete window. Billing coverage is separate. Returns never grant outreach permission. Rates describe the observed cohort and depend on source completeness.

### Measure, interrupt and recover

- `status` exposes private workspace details. `dashboard` writes a standalone report with no scripts or remote requests. The response denominator is distinct recipients of confirmed direct outreach, excluding hard bounces and replies to prior conversations. A human refusal counts as a response. Positive interest has its own count. Unreported views and engagement remain unknown.
- Use `reply` for a verified inbound message with `id, actionId, from, body`. Delivery notices, automatic replies, objections and STOP are classified separately. A mismatched STOP suppresses its sender and is held for review. It cannot manufacture a response for an unrelated action.
- `performance` records cumulative `actionId, observed, impressions, clicks, spentCents, evidence`. `performance-history` takes `id`. `measure` records cumulative views, completions, watch seconds, likes, comments and shares by confirmed publication. `attribute` takes a unique event ID, action ID, event, evidence and positive `valueCents` for monetary events. Refunds require `originalId`. Acquisitions are deduplicated by recipient or publication. `campaign-health` takes `campaign` and shows the opt-out, spend, anti-fraud and acquisition checks. Actual spend appears in reports. Caps charge at least the authorized amount, including unresolved holds.
- `pause` or `resume` requires a reason. `lockdown` and `unlock` require a reason and reviewer and affect all products. A channel challenge stops the account until `resolve` records evidence. A device account needs `lease` and a fresh execution reading with the lease token, worker, observation time, connectivity, battery and temperature. Caller-supplied device observations are trusted input. Use a trusted local device bridge.
- A lost receipt is **uncertain**. Use provider history, `social-metrics` for a pending publication, or `lookup` for a retained local browser receipt. Use `reconcile` with `id, outcome, reviewer, evidence` only after checking. An active provider attempt holds a ten-minute lease. Never turn a draft, a processing ID or a guess into sent evidence. Replacing a cancelled packet needs a new action ID.
- The engine saves an X video or Instagram media candidate before checking it. After an interruption, wait for the ten-minute reservation to expire if it is still active. Run `social-metrics PRODUCT '{"id":"POST"}'` to verify the saved receipt without publishing. An upload or container alone cannot confirm delivery. If a provider challenged access, inspect the account first and record `resolve` with evidence. Resolving access does not settle the post.
- For a missing X video or Reel acknowledgement, find the actual published post on the original account. Run `social-metrics PRODUCT '{"id":"POST","postId":"PROVIDER_ID","fingerprint":"APPROVED_HASH","reviewer":"Owner"}'`. The command reads provider evidence only. An attempted X publication must match its original attachment key. A Reel must match the published container, author, caption, format and time. Never submit a second post to recover a receipt.
- If no post was attempted and the owner later published the same MP4 manually, X may assign a different media key. After comparing the approved cut and the posted video, add `assetHash` with the approved file's SHA-256 to attest to that original. A legacy bare X post ID may also need this attestation. The ledger records the reviewer, digest and time. Tracking returns `verification:"human-attested"` because X does not expose the source file digest.
- A device-bound private YouTube or TikTok rehearsal requires `simulate-publish PRODUCT` with `id` and a fresh `reading` from the same valid lease. Include `token`, `worker`, `observed`, `online`, `battery` and `temperature` in the reading. Never share a lease token. Refresh the reading after a pause. An expired or challenged lease cannot authorize this step.
- `--live` uses a separate ledger. The first live open creates a private operator key beside it, or reads an existing private 32-byte file from `AUTOGTM_OPERATOR_KEY_FILE`. Back it up separately. The local operating-system account is the trust boundary. Keep the ledger, key and exports outside shared volumes and source control. This is a single-operator tool. A reviewer label records intent, and the local hash chain detects inconsistent data. Neither supplies independent identity verification or protects against a malicious machine owner.

### Run the launch plan without provider credits

The [offline lab](prototype/lab.html) runs a disposable campaign with synthetic identities, data and receipts. Use it before giving an agent access to a real account. The ordinary `work` and `research` commands above can spend model tokens or read the public internet even in a simulated workspace.

### Install the shared simulations

[Vibestack Emulators](https://github.com/SlopDotCash/vibestack-emulators) owns the website servers, layouts, assets, provider implementations, synthetic responses and worker doubles. AutoGTM supplies campaign policies, brand assets, client calls, test drivers and evidence. The [shared lock](packages/emulators/shared.lock.json) fixes a single Git revision and two SHA-256 digests. On first install `pnpm install --frozen-lockfile --strict-peer-dependencies` fetches the public source, verifies the download, generates the site models and checks the installed tree under ignored `packages/emulators/.shared/`. The installer uses the upstream [GTM kit](https://github.com/SlopDotCash/vibestack-emulators/blob/main/qa/gtm-kit.json) and registry to extract only the website service, ten GTM services and their supporting files from the archive. The same installation generates AutoGTM’s campaign models so `pnpm qa:plan` works on a fresh checkout. Keep that directory available on the test machine for offline use. A new machine needs network access during setup.

```sh
pnpm qa:sync --check
pnpm qa:full
```

`pnpm qa:sync --check` verifies the installed source offline. Missing or changed files stop the rehearsal. The [registry](packages/emulators/manifest.json) sits beside the scripts that maintain it. Use `pnpm cli emulate` for registry operations. Run `pnpm qa:sync` during setup to restore the pinned files. It also writes an ignored copy of the registry to `emulators/manifest.json`, the fixed path Vibestack reads when it fingerprints QA runs. The same installation drives the [interactive handoff](#rehearse-in-shared-websites) and `pnpm qa:sites`. The full suite searches all 17 sites in Chromium and checks that Craigslist writes fail even through the API. Each run uses a fresh home.

The [provider HTTP probes](https://github.com/SlopDotCash/vibestack-emulators/blob/main/emulators/gtm/fixtures/provider-http.vibe) serve the shared provider responses. They cover malformed Apollo replies, uncertain publication, comment pagination, video upload redirects, Threads errors and job feeds. A gateway in front of the shared board service can also interrupt a paginated scan. AutoGTM tests drive the real clients and check requests, receipts, refusals and persisted state. Vibestack owns the provider responses, probes, traffic recorder, mailbox fixtures and service lifecycle. AutoGTM keeps client expectations, its lab pages, campaign scenarios and the X text retention policy. The lab calls the shared startGtmSuite function with that policy and closes all thirteen services on shutdown.

The provider probes replay the saved Bluesky and Mastodon counters and invalid responses. AutoGTM checks the result, request order and number of attempts for each case.

CI checks each listener call in the engine and rehearsal tools against the reviewed calls for analytics, the assistant, the browser and dashboard tests, and the local contract and traffic probes. The campaign lab and provider fixtures use the shared listeners.

A VibeStack upgrade can change the generated test helper in the shared tree. Rebuild the same reviewed revision with the new compiler in an isolated checkout. Compare it with the previous tree and verify that the revision, archive digest and provider sources are unchanged before accepting a new tree digest. Confirm a clean install can reproduce it.

Make changes to website behavior in the shared repository. Run `pnpm manifest`, `pnpm gtm:test` and `pnpm check --frozen` there. After reviewing and publishing the shared commit, update AutoGTM from its repository root with `REVIEWED_COMMIT` set to its full 40-character ID. The standalone [browser archive](prototype/pages.html) contains two inert responses captured from the shared server by `pnpm prototypes`. Tests compare the sign-in and feed HTML and both digests with a fresh browser journey. Review the new lock, previews and contract changes together. The public read check replays the saved job feeds, social responses and anonymous diagnostics.

```sh
pnpm qa:sync pin "$REVIEWED_COMMIT"
pnpm prototypes
pnpm exec node --import vibelang/register packages/emulators/register.mjs
pnpm exec node packages/emulators/public-reads.mjs --verify
pnpm qa:full
```

| Command from the repository root | What it exercises |
| --- | --- |
| `pnpm qa:full` | Verifies the shared installation and runs the engine and cross-repository browser tests with outbound networking blocked. Both this run and the report export require a signed-in HTTP 200 response for every link in each Workspace menu. The browser checks Activity, mail folders, inbox replies and billing receipts after reloading. Sign-in pages cannot satisfy a menu link. |
| `pnpm qa:offline` | Runs the engine suite with a fresh home, a restricted environment, one test worker and OS network isolation. Includes the browser, contract and agent journeys. |
| `pnpm qa:offline packages/emulators/scenarios/qa.json` | Walks the real CLI through 20 [saved steps](packages/emulators/scenarios/qa.json) in isolation. It checks refusals, replay, usage, a synthetic email and persisted state between processes. |
| `pnpm qa:offline packages/emulators/scenarios/qa-conversation.json` | Checks event research, local delivery, owner reply imports, replay, competing answers and a disputed STOP. |
| `pnpm qa:offline packages/emulators/scenarios/qa-field.json` | Reopens a synthetic venue review, checks the deadline and clears a local reminder with separate testimony. |
| `pnpm qa:offline packages/emulators/scenarios/qa-measurement.json` | Checks the sample activation experiment, empty ad and retention reports, two reviewed search exports, a stale approval and a comparison across ledger restarts. |
| `pnpm --silent qa:pack > inspection.html` | Builds one [offline report](prototype/inspection.html) in network isolation with the [launch coverage](prototype/coverage.html), the [browser archive](prototype/pages.html) of each distinct HTML response, HTTP inputs and outputs, worker results and both CLI runs. The box opens and exercises the completed file before exporting it. |
| `pnpm qa:sites` | Opens the local site directory on port 47850 and prints the private service origins. Run `pnpm qa:sites 47851` to start a second session on a free port and keep the browser origin aligned with the lab. Visit `/coverage` for the interactive plan. Stop the process to discard every lab account and receipt. |
| `pnpm qa:plan` | Prints the verified emulator source, shared website paths, assignment graph, outputs, metrics, limits, routes and evidence grades as JSON. Supply one launch JSON path to inspect a different plan. |
| `pnpm qa:workers` | Runs the real task queue and report validation with local Codex and Claude command fixtures. It checks argument formats, input, citations, result files, stdout, invalid reports and unsupported claims. It sends no campaign actions. |
| `pnpm --silent qa:examples > api.json` | Exports the verified shared revision and synthetic request and response values in network isolation after checking every stored contract. |
| `pnpm qa:pilot onboarding`, `buyers`, `candidates`, `interviews`, `tenders` or `placements` | [Rehearse five offer previews, employer stops, candidate histories, interviews, tenders and video attribution](#rehearse-a-campaign-decision) with the engine CLI. |
| `pnpm qa:social` | Replays pinned public counters through the Mastodon and Bluesky clients and checks account binding in their local simulators. |
| `pnpm qa:contracts` | Compares the real clients' loopback HTTP traffic with the recorded examples in `packages/emulators/.shared/emulators/gtm/fixtures/traffic.json`. No provider key or access token is needed. |

AutoGTM runs development, builds and QA locally. The wildcard in `vibestack.json` routes every project command to this machine. If `vibestack-remote status` shows this checkout as enabled, run `vibestack-remote disable` once for the clone and its worktrees.

Setup may download packages and tools. On macOS the offline test launcher uses the system sandbox. On Linux it creates a network namespace with only loopback and verifies its interfaces before running tests. If unprivileged namespaces are unavailable, it uses noninteractive sudo for network setup and drops privileges before running the tests. Linux requires Chromium, ffmpeg with drawtext and x264, DejaVu Sans and iproute2. The [provisioning step](packages/emulators/provision.sh) installs the media and network tools on Debian-based systems. Unsupported hosts fail closed. The interactive directory runs separately from the isolated tests and checks the loopback host and port.

To try your own flow, copy [the scenario](packages/emulators/scenarios/qa.json) and run `pnpm qa:offline path/to/scenario.json`. Supply a product ID and up to 80 steps using the [allowed CLI commands](packages/emulators/scenario.mjs). Each step has a unique `id`, a `command` and optional JSON `input`. Use `{"$fixture":"launch/product.json"}` for a checked-in example or `{"$from":"note.fingerprint"}` for a scalar from an earlier result. Set `expect` to a map of dotted paths and literal values, or use `refusal` to require a specific rejection. The runner starts with a new disposable ledger and prints only selected observations. Keep inputs fictional.

The [measurement scenario](packages/emulators/scenarios/qa-measurement.json) accepts only the two fictional Search Console CSV files shipped with the project. For these imports, a `$fixture` can also take a `preview` from a prior step and a fictional `reviewer`. The two sample periods show 48 and 24 clicks at 1,200 impressions for the pilot page. Missing pages and unchecked zeros remain unknown. This partial page report gives no property-wide or causal result.

The browser export records HTML and media from the test server only. It excludes cookies, request bodies and headers. Use a Chromium browser with gzip stream support. The preview disables interaction and replaces local media paths with the reviewed bytes. Use **Preview size** to exercise the page at 390 × 844 or 1344 × 870. Switch to **HTML response** for the original markup and its SHA-256 digest. A URL can appear at several steps, such as before and after authorization. The export is limited to documents the browser actually reached during this run.

The directory has three launch pages, 45 channel workspaces, Apollo and three public job board workspaces. Some briefs share a destination, including eight Gmail workflows. Use a fresh browser context. Choose **Use fixture account**, approve or refuse the second-device challenge and authorize the fictional app. Access and pending reviews belong to that browser and site. Authorized sessions for the same fictional account see its activity until the lab stops. Open Activity to revise or archive a confirmed browser post on GitHub, Reddit, Telegram or the newsletter workspace, or to update a CRM record. Only the current version can change. Archiving a test ad leaves its spend intact. A refund requires its own action. Test a decline, a missing acknowledgement followed by receipt lookup, a refund, an opt-out and a pending creator upload. No input needs a real password, verification code, card or payment token.

In Alpha Phone or Supper Club choose **Open page reference** for the captured layouts in `packages/engine/data/lab/reference-pages.json`. Alpha includes 18 public product views with original metadata, seven sections, local navigation, the data dialog and a read-only project form. Supper Club uses a fictional sample page with all nine invitation handoffs. **Tags and controls** in the archive shows how the tag counts differ from each source. The capture includes input digests and sanitized markup hashes. Device illustrations use stills at two sizes. Typography falls back to local fonts. External resources, executable scripts and submission targets are removed. The lab substitutes fictional data and routes inquiries to local review. The device stills are in `packages/engine/data/lab/reference-scenes/`, and the file records each capture’s provenance.

#### Output review

| Plan and audience | Channel assignment | Tasks | Output slots | Evidence to count |
| --- | --- | ---: | ---: | --- |
| Alpha Phone contributors | GitHub, Discord, email | 14 | 28 | First reproducible build, recorded as activation |
| Alpha Phone enthusiasts | YouTube, X, email | 16 | 32 | Completed trial signup |
| Alpha Phone enterprise | Sales, LinkedIn, email | 15 | 30 | Qualified evaluation meeting |
| Supper Club gatherings | Email, events | 14 | 29 | Confirmed, requested invitation |
| Supper Club introductions | Email, referral | 13 | 27 | Confirmed, requested invitation. Mutual agreement for an introduction is separate. |
| Field Notes | 13 channels including research, outreach, video, search and paid distribution | 29 | 58 | The brief names a venue pilot and a paid walk. Meeting and sale are illustrative events pending a metric choice. |

The three briefs use 18 distinct channels. Their 101 tasks require 204 deliverable slots, including repeated evidence, planning, review and measurement work per audience. A slot can be a storyboard, review or checklist. It does not imply a post, a send or a conversion. Across all 45 channel briefs there are 90 assigned outputs with 86 distinct names.

The product-wide daily limits are 100, 50 and 100 worker turns respectively and ten direct sends per product. Actual account health, daily caps, permission and reservations can reduce capacity. All three products have paid spend disarmed. Alpha Phone and Supper Club have zero paid budgets. Field Notes has conditional caps of $15 per task, $30 per day and $50 per month. None of the three briefs specifies a model budget. The worker tests apply a disposable budget to fictional usage. Synthetic checkout amounts in the lab never arm a launch budget.

[Bench Notes](packages/engine/fixtures/launch/demo-launch.json) is a separate end-to-end exercise. Run `pnpm qa:plan packages/engine/fixtures/launch/demo-launch.json` to inspect its ten tasks and twenty outputs. The isolated suite covers a directory search, one simulated Apollo credit, one reviewed email, a positive reply, opt-out, meeting and $450 pilot receipt. That receipt is fictional and excluded from the totals above.

The [first-walk experiment](packages/engine/fixtures/launch/experiment.json) separately specifies 1,000 eligible accounts per arm, April 1–14, 2030 inclusive, an absolute activation lift of at least two percentage points, a 1% opt-out ceiling and a zero acquisition budget. Assuming one email per eligible account, this needs about 143 sends a day. The ten-send product cap permits at most 140 over fourteen days. The [pilot account](packages/engine/fixtures/launch/account.json) has an eight-send ceiling and allows five at warm-up day two, with links disabled. At product capacity alone the minimum is 200 days. For a two-week rehearsal, measure delivery and consent separately from lift. For a business experiment, redesign enrollment around eligible, consenting users or extend the window. The [illustrative counts](packages/engine/data/acquisition/experiment.json) show 10% and 15% activation with no assignment audit.

The separate [retention example](packages/engine/fixtures/launch/retention.json) asks for 30% day-seven retention with at least 100 mature signups per monthly cohort. Missing activity is unknown without complete coverage. In the [distribution exercise](packages/engine/fixtures/launch/distribution.json) a $799 wire exceeds all three product caps. Its quote expires two hours before publication, so submission timing matters too. The $12 Meta placement targets visits and remains disarmed. The [ad statement](packages/engine/fixtures/launch/ad-results.json) shows $6.57 including fees, 1,346 impressions and 23 link clicks. It does not establish visits or sales. The [outcome example](packages/engine/fixtures/launch/outcomes.json) uses a separate $24 sale and $4 refund. Keep those figures, the $5 browser purchase and the $450 Bench Notes fixture separate.

Before a pilot, set a denominator, target value, time window and stop condition per hypothesis. A useful contributor denominator is distinct developers who started the build. For enthusiasts use distinct eligible trial visitors. For enterprise use qualified teams contacted. For each invitation cohort use eligible adults with a current, specific request. For Field Notes separate pilot bookings per eligible venue from paid walks per trial participant and reconcile reversals. These are measurement recommendations. No target or spend limit was changed.

#### What the evidence establishes

Event pages use `https://schema.org` as the JSON-LD vocabulary for local event data. The lab makes no request to that host, so the service audit excludes that exact hostname.

The launch page data in `packages/engine/data/lab/launch-pages.json` records provenance and source hashes where available. The observed [Alpha homepage](https://alphaphone.dev/) led with Enterprise Edition and exposed an open source route and a project inquiry. The trial signup in the lab is a proposed test path. Count a first build and a booked meeting only with separate evidence. The Supper Club page is a fictional sample with assistant and SMS links redirected to the lab. Invitation tests require fictional adult eligibility in NYC and current permission, then walk through requested, invited and confirmed. Field Notes is fictional.

The inventory in `packages/emulators/.shared/emulators/gtm/web/public-elements.json` selects evidence from [Vibestack Emulators](https://github.com/SlopDotCash/vibestack-emulators) at the [installed revision](packages/emulators/shared.lock.json). The shared emulators are under their [license](https://github.com/SlopDotCash/vibestack-emulators/blob/70c664e6ab141c0ecc6993874d3c5e82044dfd87/LICENSE). The browser tests check selected search or navigation elements for Google, YouTube, Craigslist, LinkedIn and TikTok. The references for Gmail, Instagram, Facebook and X contribute no selectors. The inventory contains no authenticated page data. A few matching elements do not establish layout or flow parity.

The file `packages/emulators/.shared/emulators/gtm/web/social-feeds.json` holds the fictional feeds for Instagram, Facebook and YouTube.

From a signed-in Instagram, Facebook or YouTube workspace choose **Open Grace layout** to use the 32 views in `packages/emulators/.shared/emulators/gtm/web/social-views.json`. They are pre-rendered from the pinned mock feeds, profiles, post pages, search drawer, category lists and watch pages, and keep the fixture markup, CSS and local SVGs. Search, links, comments, saves and reactions use local routes, with a separate review before writes. Each watch page offers **Open local video** for playback of the rendered campaign MP4 under the original still. The lab adds a navigation bar and responsive styles, removes scripts and disables unsupported controls. The archive counts tags before and after those changes. These are Grace fixtures, with no claim of matching current vendor pages.

The mail and event markup also adapts fictional Gmail and event fixtures from The Network at `6ebc064c7baeeb648bf6e16cba290ab13761fc37` under the emulators’ [license](https://github.com/SlopDotCash/vibestack-emulators/blob/70c664e6ab141c0ecc6993874d3c5e82044dfd87/LICENSE). No external checkout, saved login, private inbox, third-party script or live browser session is required at runtime. Browser routes and controls are local adaptations. Exact provider DOM, layout, mobile variants, current authenticated behavior and future changes remain unverified.

After local sign-in use **Open professional network** on LinkedIn, **Open X search**, **Open repository discussions** on GitHub or **Open build room** on Discord. The [conversation fixtures](https://github.com/SlopDotCash/vibestack-emulators/blob/70c664e6ab141c0ecc6993874d3c5e82044dfd87/emulators/gtm/web/lab-conversations.vibe) add community searches, profile and inbox pages. LinkedIn and X adapt public-facing field shapes from The Network’s fictional professional fixtures under the same MIT notice. The other views are original. Only Maya has requested a direct response. A post, comment or message opens the existing review screen and must be confirmed separately. Verify the result after a reload. An opt-out closes the composer even if a second browser holds an older page.

The 251 HTTP exchanges include 206 client calls to nine provider fixture groups, 12 direct fixture probes and 33 calls to the application itself. [Additional failure cases](packages/emulators/.shared/emulators/gtm/fixtures/traffic-failures.json) cover 19 transactions and 68 exchanges, including role and ownership mismatches, rate limits, an unavailable read after an accepted write, pending or expired media, and failed upload steps. A transaction outcome applies to the entire operation. For example, a successful creation and a failed read can leave a receipt uncertain. Check the original receipt before any new attempt. The assistant cases exercise discovery, authorization, research, feedback, duplicate submissions and a closed session against a real local MCP endpoint using a throwaway key. The analytics cases check opt-in, withdrawal, repeat views, CTA clicks, conversion signals, a GIF response and a redirect that the client never follows. An open before delivery and a hit after an opt-out cannot add to reported opens.

Open `inspection.html` in Chromium and select **API**. Filter by service, test source, response code, path or scenario. **Failure scenarios** keeps every exchange of each failure case in sequence, including successful HTTP responses that lead to a client refusal. **Workers and CLI** shows the observed results of the assignments and the two ledger scenarios. The package contains no active website session.

The API export uses only fictional inputs, including the sample email and test upload bytes. It preserves JSON, form fields, binary content in base64, selected headers and status codes. Generated IDs and timestamps may change across runs. It replaces local service origins with `{service}` and upload capabilities with `{fixture}`. The assistant and analytics cases replace session, review and measurement identifiers with placeholders. Authorization and cookie headers are excluded. Keep the example files fictional.

The HTTP examples record method, route, selected header shapes, request and response types, status and upload handoffs. They omit credentials, upload values, message bytes and identifiers where applicable. Use `pnpm qa:contracts --write` to stage both `traffic.json` and `traffic-failures.json` in `.cache/gtm/`. The comparison still uses the pinned files and reports any differences. Review changes in the shared repository before updating the pin. Local agreement can catch drift between this repository's clients and fixtures. It cannot independently verify a vendor. Keep anonymous job-board evidence separate. Model output quality, consent on a real account, inbox placement, ranking, ad auctions, settlement and real-world conversion all require other evidence.

### Device inventory and human takeover

For a physical device, set `device:true` and a stable local `deviceId`
such as `studio-phone-a` in the account JSON. Use the same lower-case
inventory key in the `lease` request and every `reading`. Keep serial
numbers, phone numbers and names out of these keys. Only simulations
allow the inventory key to be omitted for older examples.

A device stays with one product. Its accounts share one active session,
one daily warm-up allowance and one hold when any account needs human
intervention. A clock earlier than the handset’s last recorded operation blocks
new leases and device steps across accounts, even after lease expiry.
Finish or reconcile pending work before switching accounts.
Use `challenge` with the account ID and evidence to pause a session.
After a person resolves it, record `resolve` with evidence and acquire a
new lease. Every step still needs fresh telemetry. The CLI checks the
supplied observations and cannot attest the physical identity of a device.

### Emulator evidence

`pnpm cli emulate audit` checks the [current registry](packages/emulators/manifest.json). Regenerate it with `node packages/emulators/register.mjs` after editing adapter references. Keep a managed service running across commands that need shared receipts. For example, start `pnpm exec vibestack emulate start social` and set `SOCIAL_BASE_URL=http://127.0.0.1:47835` in the shell running the CLI.

| Managed service | Local variable | Default port |
| --- | --- | --- |
| marketing | MARKETING_BASE_URL | 47833 |
| apollo | APOLLO_BASE_URL | 47834 |
| social | SOCIAL_BASE_URL | 47835 |
| boards | BOARDS_BASE_URL | 47836 |
| community | COMMUNITY_BASE_URL | 47837 |
| mail | MAIL_BASE_URL | 47838 |
| professional | PROFESSIONAL_BASE_URL | 47840 |
| threads | THREADS_BASE_URL | 47841 |
| pinterest | PINS_BASE_URL | 47842 |
| page-reels | PAGE_REELS_BASE_URL | 47843 |
| instantly | INSTANTLY_BASE_URL | 47844 |
| outreach | OUTREACH_BASE_URL | 47845 |
| engagement | ENGAGEMENT_BASE_URL | 47846 |
| lab | LAB_BASE_URL | 47850 |

Run `node packages/emulators/contract-check.mjs` to exercise the [shared contracts](https://github.com/SlopDotCash/vibestack-emulators/blob/main/qa/gtm-kit.json) and [local lab and client checks](packages/emulators/contracts.json) against isolated instances. Each process binds its own loopback port and reports it to the checker. A managed service keeps synthetic state in memory until stopped. The CLI can create disposable services for single calls. Local journeys prove behavior against these contracts. They cannot establish live API parity, actual inbox placement, ranking, auction results or customer demand. See the [emulator review](packages/emulators/research.json).

### What the provider checks establish

The [provider review](packages/emulators/provider-review.json) accounts for each of the 66 [registry entries](packages/emulators/manifest.json) on December 23, 2026. Of the 58 previously unverified entries, nine supplied successful public responses that could be compared directly with the corresponding emulator. A verified entry covers only its named GET routes. The observation timestamp dates the upstream response. The registry timestamp dates a local replay. Neither one establishes an account grant, delivery, an application or permission to publish.

| Primary evidence | Entries | What we checked |
| --- | ---: | --- |
| Public response replay | 12 | Ten job feeds and two networks. The 14 captures contain response shapes for the first feed page or for a public post and its author. The RSS check also compares channel and item elements. |
| Access refusal | 15 | Provider-specific errors from anonymous reads. The shared diagnostic suite covers 22 refusals across these entries plus the two public networks, and a signed-out Apollo health check. An error alone establishes no successful operation. |
| Rate limit | 1 | The public lu.ma calendar returned 429. No immediate retry. |
| Browser entry point | 22 | Public HTML, redirects or blocks. A working landing page gives no evidence about a logged-in control. Related API metadata appears separately. |
| Bot reference | 3 | Discord and Slack schemas and the Telegram Bot API documentation. No webhook, message or token-bearing route was contacted. |
| Local protocol, router or link | 13 | Boards, openings, outreach, social, engagement, marketing, the lab and the t.co placeholder have no single matching upstream contract. See individual providers for constituent evidence. The four staffing agencies and the service Artisan Talent names are read from fictional local pages, and their live sites were not observed. |

Use `pnpm exec node packages/emulators/public-reads.mjs` for an offline replay. It starts fresh loopback servers, compares the public shapes and anonymous error signatures, then checks the review against every registered route, source hash and evidence directory. Error fixtures contain field types and selected codes. No personal messages, credentials, profile contents or raw feed bodies are needed. Use `pnpm exec node packages/emulators/register.mjs` after an adapter or shared pin change, followed by `pnpm exec node packages/emulators/public-reads.mjs --verify`. The latter builds a candidate manifest and replaces the original only after all 14 paths and all other entries pass. Repeating verification never refreshes an observation date.

For a new observation, use the shared repository’s [opening feeds](https://github.com/SlopDotCash/vibestack-emulators/blob/main/qa/openings-parity.mjs), [public social reads](https://github.com/SlopDotCash/vibestack-emulators/blob/main/qa/posts-parity.mjs) and [anonymous diagnostics](https://github.com/SlopDotCash/vibestack-emulators/blob/main/qa/anonymous-reads.mjs). The feed and post scripts require `--capture-public SERVICE` to refresh a single service. The diagnostic script prints candidate evidence only with `--observe-public`. These are fixed anonymous destinations with no redirects. Respect provider request intervals. Review candidates, update the shared revision and mirror observation dates in the review before rerunning verification. Leave live flags out of CI.

The review changed these adapter behaviors.

- [Jobicy](https://jobicy.com/jobs-rss-feed) and [Himalayas](https://himalayas.app/api) use cursors. Both returned distinct second pages. A repeated cursor, malformed continuation or partial scan prevents removal of previously seen jobs. [Workable](https://workable.readme.io/reference/jobs-1) supplied descriptions only with details requested. Salary periods, expiry and RSS escaping are covered by regression cases.
- The [managed Luma calendar](https://docs.luma.com/reference/get_v1-calendars-events-list) uses key-scoped access. AutoGTM checks the selected calendar, follows bounded continuations and excludes restricted addresses. [Eventbrite](https://www.eventbrite.com/platform/new/api) also checks listing pagination, event identity and visibility. Public reads never fall back to a private key.
- Gmail separates [quota limits from account challenges](https://developers.google.com/workspace/gmail/api/guides/handle-errors). The shared services cover the unauthenticated paths of Gmail, Instantly and Apollo. Search, matching, billing and private inbox success remain unverified.
- Meta account challenges can arrive as HTTP 400. The X [OpenAPI definition](https://api.x.com/2/openapi.json) and [field documentation](https://docs.x.com/x-api/fundamentals/data-dictionary) use different names for reposts. The reader accepts either counter and refuses disagreement. Discord distinguishes creation from independent readback, Telegram uses the documented preview options, and a partial Slack reply stays unresolved.

Run `pnpm qa:social` to check both public samples with outbound networking blocked. Each script replays a small projection through the production metric decoder and exercises the local publishing emulator. Leave the `--public` option off in CI. Neither projection contains post text, account tokens or a list of people.

Run `node packages/emulators/bluesky-compat.mjs` to replay [one saved reading](packages/emulators/.shared/emulators/gtm/fixtures/bluesky-receipt.json) of [Bluesky’s own post](https://bsky.app/profile/bsky.app/post/3n4nsllwo622v). The [public AppView](https://docs.bsky.app/docs/api/app-bsky-feed-get-posts) supplies likes, replies and reposts. The check requires the selected URI and author DID, distinguishes a missing counter from zero, and rejects empty or ambiguous results. `node packages/emulators/bluesky-compat.mjs --public` makes one anonymous request to the fixed AppView endpoint and prints a replacement candidate for review. This covers the fields shared with the signed-in client. Authentication and delivery still require separate verification.

Run `node packages/emulators/mastodon-compat.mjs` offline to replay the pinned counters in `packages/emulators/.shared/emulators/gtm/fixtures/mastodon-receipt.json` from one [public organizational status](https://mastodon.social/api/v1/statuses/117762358651459689). It checks the real metric reader against a local projection, rejects a different owner, post or invalid counter, then publishes and reads a fictional post solely on the local emulator. `node packages/emulators/mastodon-compat.mjs --public` makes one anonymous GET to that fixed URL without following redirects. It prints a candidate receipt only after the checks pass. Review the one-line JSON in the shared repository before updating its receipt. Pin the reviewed revision with `pnpm qa:sync pin <commit>` and run the offline command again. This checks three public counters. It establishes no account access, publication or service verification.

Run `node --import vibelang/register packages/emulators/board-parity.mjs` to replay the saved anonymous job listing response shapes. The default replay reads `packages/emulators/.shared/emulators/gtm/fixtures/captures/`. Only the explicit `--capture-public` option requests new public responses. Add `greenhouse`, `lever` or `ashbyhq` after that option for a single provider. Only matching shapes are saved in `.cache/gtm/captures/` for review. Pinned fixtures stay unchanged. See `packages/emulators/.shared/emulators/gtm/fixtures/board-evidence.json` for route details and limitations. The fixtures contain fictional jobs. Run `node packages/emulators/verify-boards.mjs` from a pnpm environment to update the three Vibestack verification records against the stored captures. This replays the exact local paths without new provider traffic. Use the capture time to date the observation. A matching response structure says nothing about successful applications, authenticated access or missing roles.

AutoGTM owns its engine, rules, storage and CLI. Its shared emulators and test data are installed under `packages/emulators/.shared/emulators/gtm/`. The fictional Greenhouse, Lever and Ashby roles are in `packages/emulators/.shared/emulators/gtm/api/fixtures/`. The Network is an optional product brief with public information. No checkout of that product, membership database, service or test harness is required. The [MIT notice](LICENSE.thenetwork) preserves attribution for the original policy code.

## Research and validation plan

The [December 14, 2026 website audit](https://raw.githubusercontent.com/eliza-research/autogtm/archive-2026-12-16/presentation/Shared-websites.html) documents 17 browser tasks against the shared Vibestack simulators. Download the [offline QA kit](https://raw.githubusercontent.com/eliza-research/autogtm/archive-2026-12-16/presentation/AutoGTM-shared-QA.zip) to inspect that snapshot. These results cover the simulator versions used that day. Live provider behavior requires separate verification.

| Question | Evidence to inspect | Validation and delivery |
| --- | --- | --- |
| Can a new product use the engine independently? | Review its public brief, goals and audience hypotheses. | Start a disposable rehearsal ledger and exercise a complete campaign with local services alone. Live products always share one ledger. |
| What must change for a second product? | Trace campaign and device rules, brand keys, account ownership, leases, budget reservations and contact suppression. | Run two products against one ledger. Test opt-outs across aliases, disjoint content, separate spend, emergency pause and ambiguous receipts. |
| How do research and sales connect to capital and distribution? | Compare Outreachr, Recruit AI and the linked GTM libraries by workflow, code, tests, license and evidence quality. Inspect how each treats unavailable data and human approval. | Turn reusable methods into original skills and sourced tasks. Exercise dependence, worker conflicts, rejection, follow-up and conversion stages with synthetic fixtures. |
| Which interfaces support automation? | Compare documented platform rules, real browser surfaces, the existing digital twins and sandbox limits. | Default to local simulations. Separately label public reads, supervised handoffs, verified provider responses, synthetic results and missing parity evidence. |
| How do we learn whether it worked? | Preserve campaign, channel, audience, creative, exposure, delivery, reply, qualified opportunity, conversion, time, spend and negative signals. | Report denominators, separate responses from autoresponders, reconcile uncertain outcomes and never combine forecasts or test results with realized outcomes. |

### What to automate next

The [first review](packages/engine/data/strategy/research.json) and [additional review](packages/engine/data/research/expansion.json) trace 26 public repositories to pinned revisions, licenses, relevant paths, specific adaptations and limitations. The reusable output is 36 original plays across product sales, job search, recruiting, GPU services and fundraising. Use the [18 research and operating skills](packages/engine/data/strategy/skills.json), [45 channel briefs](packages/engine/data/strategy/channels.json), [motion-specific tasks](packages/engine/data/strategy/motions.json), [metric definitions](packages/engine/data/strategy/metrics.json) and [primary guidance](packages/engine/data/strategy/guidance.json) as data. A channel brief describes a workflow. Check the transport separately before expecting a live integration.

Prioritize the problem that is constraining growth. The first review includes 12 experiments with explicit stop conditions.

| If the observed problem is | Give an agent this assignment | Check before expanding |
| --- | --- | --- |
| Good traffic, weak product use | Find the first point of failure in onboarding. Offer one contextual aid to a small cohort. | Activation and retention by cohort, support load, time to value |
| Little buying intent | Track dated procurement notices, integration requests, job openings and reviews from permitted sources. Separate relevance from permission. | Qualified conversations per verified trigger, excluding duplicated leads |
| Trust or budget barriers | Build a reproducible calculator, proof of concept, comparison or customer education session. Verify every claim and quote. | Successful evaluations, attributable pipeline and a matched comparison |
| One distribution channel dominates | Test co-marketing with an integration partner, a specialist newsletter, a creator or a local community. | Incremental users, disclosures, contribution margin and cancellations |
| Strong sales, high churn | Review opt-in win and loss interviews, onboarding failures and expired trials. Send proposed fixes to the product owner. | Renewals and net retained revenue in mature cohorts |
| Unclear social performance | Change one creative element per variant and record release time, audience, asset digest and cumulative play counts. | Completion, shares, downstream conversions and complaints at the same age |

### Sources that change the design

- [LinkedIn's automation rules](https://www.linkedin.com/help/linkedin/answer/a1341543) and [X's automation rules](https://help.x.com/en/rules-and-policies/x-automation) rule out generic browser scripting for distribution on those sites. Prepare a review packet. Leave account interactions to the account owner. [Hacker News](https://news.ycombinator.com/newsguidelines.html) is a research and human-authorship channel.
- Before commercial email, review [the FTC guidance](https://www.ftc.gov/business-guidance/resources/can-spam-act-compliance-guide-business) and [Gmail sender requirements](https://support.google.com/a/answer/81126?hl=en). Check accurate identity, applicable consent, postal address, opt-out handling, domain authentication and delivery health. A public address is evidence of a route, never proof of permission. Review applicable jurisdictions separately.
- Creator campaigns require material-connection review using the [FTC disclosure guide](https://www.ftc.gov/business-guidance/resources/disclosures-101-social-media-influencers). Investor introductions require founder review of the relationship and permitted audience in light of the [SEC guidance on general solicitation](https://www.sec.gov/resources-small-businesses/capital-raising-building-blocks/general-solicitation).
- Use [Google's AI search guidance](https://developers.google.com/search/docs/fundamentals/ai-optimization-guide) to assess useful, accessible original pages. Track citations by engine, date, query and cited URL. A crawlability check cannot predict inclusion in a generated answer.
- [Mailpit](https://mailpit.axllent.org/docs/integration/) can exercise SMTP delivery and failures. It cannot verify signed-in Gmail web review. [Google Ads test accounts](https://developers.google.com/google-ads/api/docs/best-practices/test-accounts) are useful for campaign setup but cannot establish actual auction outcomes. Measure those separately from emulator fixtures.

## Local sales and marketing research

### Decision and evidence

The expensive failure for a small team is a second agent contacting the same buyer from another account or promising an unsupported capability. Make one local ledger authoritative per product. Keep a private Git repository for the team's project materials and a minimal, reviewable handoff. Give the agent the next decision and the evidence behind it. The person operating the project must be able to change priorities, veto a company, stop a conversation and check outcomes without editing a database.

Sources for this review include the 1,250-line planning transcript, the explicit six-stage request, five named workspaces, local product manifests, the public vendor materials linked below, AutoGTM baseline 4670cc4a and the shared simulation kit. The explicit request settles the infrastructure choice. Use local tools, a local console and GitHub collaboration. A hosted product, extension, headless sign-in service, alternate agent to circumvent a platform refusal and speculative phone agent would increase scope without resolving the coordination problem.

### What exists and where the work belongs

| Task | Starting point in this checkout | Missing connection |
| --- | --- | --- |
| Choose a project and resume | `project.vibe`, `launch-kit`, `launch-run`, `agenda`, `portfolio`, operator helper | Make approved source, sender, owner, holds, profile and review date part of every handoff. Keep multiple products and multiple audiences distinct. |
| Research fit | `market-run`, `company-scout`, `signal-watch`, `problem-study`, first-party captures, `audiences` | An editable queue of segment hypotheses with evidence, pitch, call to action and approval. A disabled area must stop downstream work. |
| Find accounts and people | Apollo search, reviewed matches, verification, CRM import, `buyer-queue` and suppression | Company discovery, explicit organization decisions, signals with freshness, buyer authority and a reason for each priority. A missing email stays missing. |
| Social awareness | Browser profiles, platform guides, CUA handoff, publishing, community inbox, creator and asset review | Candidate-specific review, low-volume, relevant and editable suggestions. A simulation may exercise interaction, live activity follows each platform's rules. |
| Mail | `campaign.vibe`, `dispatch.vibe`, `contacts.vibe`, Gmail API and profile, unsubscribe, tracking | Cross-campaign first pass, employer spacing, alias-aware queue and a final transaction check. Current consent, evidence, budget, quiet hours and review remain binding. |
| Conversations and sales | Gmail poll, `inbox-import`, community and social triage, `opportunity`, `meeting-review`, `pipeline` | Reconcile Instantly observations, surface unanswered and uncertain threads together, distinguish incoming questions from permission for another pitch. |
| Improve and repeat | `growth`, `reply-window`, `retention`, `experiment`, `outcomes`, local reviews | Carry the research backlog forward when qualified names run out. Track the actual business event by audience and source. |
| Team and tests | Local operator console, stdio/HTTP assistant, SQLite transactions, shared site twins, `demo-launch` | A local project-scoped command shared by human and agent, conflict-safe review, private Git handoffs, simulation of new provider surfaces and repeatable refusal cases. |

### Evaluation criteria

Start with a narrow, observable outcome. Use a single testable offer per segment. Record the audience, why now, positive and contrary evidence, decision roles, approved route, success event and what would stop the experiment. Use introductions when someone has agreed to make one. Treat grants, events, design partners, referrals, partnerships, educational content, directories and product-led trials as different acquisition routes with their own evidence and costs. Select the route based on the market rather than sending a generic pitch to every address. A referral request needs its own review and a person who agrees to refer.

Report the denominator at each step. Show organizations researched, reviewed people, eligible people, attempted messages, confirmed submissions, unique human responders, qualified meetings held, proposals, wins, time to next stage, cost per won customer, activation and retention. An undefined denominator is unknown. Use separate cohorts for recipients old enough to reply. Do not estimate delivered mail from a Sent copy, a human from a pixel, or realized revenue from a commitment. In a purely hypothetical two-step funnel, a 3% response rate followed by 3% conversion gives 0.09% overall, or about 27 customers for 30,000 distinct attempts. Neither the example nor an emulator predicts demand.

### Differentiators worth keeping

[GojiBerry](https://gojiberry.ai/) presents a continuous loop of website research, signal detection, prioritization, multichannel engagement, replies and conversion feedback. Treat its claims as design inputs. Reproduce the useful decisions locally, using dated first-party facts and permitted exports when a proprietary feed is unavailable. Competitor engagement, job changes, inbound requests and hiring are hypotheses of different strength. Record what was observed, when, and which person or organization it actually identifies. Never infer the identity of a site visitor from a company match.

[Apollo Company Search](https://docs.apollo.io/reference/organization-search) bills by page. Budget that separately from free masked people search and chargeable matches while preserving a shared cap. [Instantly's API](https://api.instantly.ai/openapi/api_v2.json) provides an inbox read path. An enrollment is not a send acknowledgement. Keep Gmail as the controlled send path, with an explicit review of each packet. [X automation rules](https://help.x.com/en/rules-and-policies/x-automation) and [LinkedIn's software restrictions](https://www.linkedin.com/help/linkedin/answer/a1341387/prohibited-software-and-extensions) constrain what can be delegated. Build local suggestions and emulator interactions with a human final step on restricted platforms. Do not use a browser profile to bypass a service refusal.

### What the local implementation covers

Use this table to separate the working path from the vendor research below. A provider feature in the comparison is not a claim that the provider is connected or that a measured outcome transfers to a new market.

| Decision | Working path | What still requires an operator or another source |
| --- | --- | --- |
| What can this company offer? | The agent reads the product manifest, approved sources and previous decisions. Segment review stores the problem, buying roles, proof, pitch and ask. A brief or pitch change invalidates the previous approval. | Check product claims against actual releases. Decide which use case to pursue. Agree on pricing, positioning and pilot terms. |
| Why this organization now? | Directory and market research, approved Apollo company pages, public evidence, local imports and nine dated signal categories. Record hiring, funding, competitor activity, inbound interest, engagement, events, changes, referrals or visits. An observation adds priority for 30 UTC days. | Provide permitted source material. No proprietary intent feed, tracking pixel for identifying anonymous people, purchased social graph or always-on LinkedIn crawler is bundled. A visit is a company signal only when the company is known. |
| Who can act? | Apollo people search and reviewed matches, CSV and CRM contacts, employer review, exclusions, role evidence and cross-channel aliases. Reuse existing customer records and suppression history. | Check conflicting domains and identities. A masked result or inferred employer is insufficient. Use an introduction or an opt-in path for people without a verifiable business identity. |
| How do we approach them? | Calculate ordering points as three times contact fit, twice business value, urgency, role points and 40 points for a current signal. Buyers earn 160, approvers 140, champions and contributors 100, others 40. A blocker cannot lead a wave. The actual release checks permission, account, quota, timing and unchanged evidence again. | These are initial ordering weights, with no probability interpretation. One reviewed decision maker per employer is eligible at a time. The 48-hour wait is a floor. At exhaustion, expand research. A second unsolicited pass is never automatic. |
| Which account and channel? | Edit, skip, review, rehearse and recover social suggestions. Use a separate profile and evidence for a permitted manual outcome. The existing Gmail flow controls actual mail. The simulated provider records synthetic actions only. | Select the verified profile and approved copy. No automatic public likes, follows, connection requests, multi-account rotation, or live enrollment in a third-party sequence. Unsolicited work never bypasses existing sender and recipient rules. |
| Did anyone reply? | Gmail thread checks, scoped Instantly inbox reads, the existing inbox import and social triage feed local review. Uncertainty holds new work. Distinguish verified replies, reviewed opt-outs, unknown coverage and overdue next steps. | Connect only authorized accounts. Instantly list reads need independently verified parent headers for attribution. A reviewed unmatched withdrawal can suppress an address without creating a reply credit. Use `inbox-import` with `browser-read` for inspected Gmail threads in Chrome, including confirmed reads with no replies. Use exports or the existing inbox procedures for other services. |
| What changed for the business? | Keep next owner, date, discovery, opportunity, meetings, actual outcomes, experiment and retention evidence in the project. Check the agenda before the next pass. | A person verifies attendance, payment, deployment and renewal. Product events and revenue need first-party data. No sales forecast is implied by an emulator run. |
| What can teammates see? | The console, CLI and local MCP client use the same product. One dispatch ledger exports redacted progress. A fresh observer imports ordered snapshots through a private project Git history. | Choose the authoritative machine. Review Git authors and each change. Observers return suggestions separately. There is no hosted service, automatic multiwriter merge, distributed lock across independent databases or exchange of raw contacts. |

### Starting the first pilot

1. Use the fictional handset exercise. Confirm that research creates one held buyer and that closing a task changes no delivery counts. Run the two-ledger rehearsal. Compare the dispatcher with the observer after each change.
2. In a private project, select one current offer, one audience and one meaningful result. Interview the owner about existing business relationships, excluded organizations, approved claims, counterexamples and acceptable cost. Put unresolved issues in the private handoff. Do not migrate a spreadsheet into a launch queue.
3. Start with a small reviewed sample. For each person, record the role, source, employer, reason to act, introduction path and disqualifier. Review a second company with a similar name and two contacts under one company. Resolve aliases, permissions, pauses, prior activity and all inboxes first.
4. Review the exact first message and follow-up responsibility in simulation. Compare the preview with the final packet. Verify that a withdrawal, pending receipt, changed brief, failed mailbox check and concurrent edit each stop work. Keep the first real decision separate from this rehearsal.
5. In the weekly review, compare complete cohorts. If no one qualifies, revise the market or evidence. If qualified people do not reply, review relevance, channel and copy. If meetings do not turn into paid or active use, examine scope, proof and onboarding before buying more data.

### What the operator needs from the pipeline

The goal is to find a repeatable path from a product idea to a person using it, paying for it or contributing to it. A fresh local agent should be able to answer “Where were we?” and continue one project without reading the operator’s other inboxes. A second operator should see the same outstanding commitments and know which actions still need a decision.

The numbers below refer to lines in the original conversation, including speaker headings and blank lines. They locate evidence for the design. The conversation is private and stays outside the repository. The written six-stage brief takes precedence where the discussion explored alternatives. These are requirements and proposed acceptance cases. A passing check needs separate evidence.

#### Decisions and dependencies

| Stage and source | Required decision and output | Boundary to exercise |
| --- | --- | --- |
| Start or resume, lines 218–302, 1082–1154, 1232–1250 | Choose the project, verify its domain, goal, account, operator and last recorded work. Summarize holds, due responses, unused opportunities and the next owner. Offer a project overview from the same workspace. | Switch between two products using identical segment labels. Neither can inherit the other's draft, identity, approval or provider credentials. Resume after a restart. |
| 1. Research, lines 2–14, 368–404 | Inspect the product, company and dated evidence. Split paying organizations, users, contributors, creators and partners when their motivation or ask differs. For each audience record the problem, trigger, exclusions, relevant roles, proof, offer, call to action and intended outcome. Surface uncertain claims and contrary evidence. | Two sides of a marketplace have different calls to action. A person interested in contributing is a poor default recipient for a procurement offer. |
| 1. Review, lines 2–8, 218–224 | Show proposed markets to the operator. Allow edits, approval, explicit focus and disabling. Focus determines where to spend the next unit of work. Keep earlier decisions visible. | Disable an audience after queueing work. Recheck eligibility before research, paid lookup or outreach. Reconsider any approval bound to changed claims or copy. |
| 2. Discover accounts, lines 2–8, 110, 1232 | Search for companies, projects, communities or employers in approved areas. Capture stable identity, source, date, reason for fit, size, value, urgency and existing relationships. Merge overlap across lists. A “do not research” decision precedes costly enrichment. | An imported alias of an excluded company stays excluded. Existing business or prior outreach goes to its owner for review. A new segment cannot silently create a second sales path. |
| 2. Enrich people, lines 2–14, 110 | Inventory usable sources. Start with prior evidence and permitted public research, then a configured provider such as Apollo within approved limits. Rank the actual buyer, approver, user, blocker or relevant contributor. Preserve the source and confidence of each business address, phone and social handle. | Missing provider access should yield a precise setup request or an unpriced research path. Treat guessed addresses as unverified leads. Conflicting employers, stale titles, shared mailboxes and ambiguous social handles need resolution. |
| 3. Prepare social contact, lines 14, 92–98, 110, 188–212 | Identify the right organization or person on each relevant network. Check existing connections and recent posts. Propose a follow, connection, relevant like or editable comment with its source and purpose. Allow a skip when nothing useful can be added. | A previous interaction, wrong Chrome profile, uncertain identity, unsuitable topic, unsupported action or platform restriction must be visible before execution. A like is weak evidence of buying interest. |
| 4. Agree on copy, lines 8–14, 509–530 | Have an operator craft and review a concise pitch for each distinct audience and offer. Three sentences is a useful starting point. Keep the exact revision, allowed substitutions, destination and approval with the draft. | A new generated promise, changed link, changed identity or changed offer must return to review. Avoid invented personal details. |
| 4. Rank and pace, lines 14–26, 110 | Explain ordering using relevance, authority, likelihood, timing, size and potential value. Pick one eligible person at each organization at a time. Record an attempt before dispatch and reconcile its outcome before moving on. | Two operators, two senders, a second campaign or multiple addresses for one buyer cannot justify repeated first contact. Keep the company waiting between attempts. A timeout after a possible send requires reconciliation. |
| 5. Reconcile, lines 104–110, 305–350, 908, 1088–1148 | Bring email replies, DMs, comments and other inbox events into one project queue. Show source account, thread, last successful read and missing coverage. Deduplicate repeated reads. Assign an owner, due date and next action. Track draft, submission and confirmation separately. | A reply on another account must reach the owner. Pause cold contact on an active conversation. Handle referrals, bounces, out-of-office messages, objections and opt-outs separately. Surface unmatched replies and overdue items. |
| 5. Assess impact, lines 104–110, 572–635, 686–704, 1004–1022 | Separate noisy opens, repeat clicks and suspected automated traffic from responses and downstream actions. Connect the first relevant contact to meetings, pilots, accepted contributions, activated users, retention and realized revenue as appropriate. | A tracking event alone cannot establish a human read or a sale. Replayed receipts count once. Missing evidence stays unknown. Keep simulated conversions out of real reports. |
| 6. Expand, lines 110, 218, 458–470, 746–800, 1232–1250 | Review remaining accounts and people, losses, quality and actual use. Recommend revising the offer, adding evidence, exploring an adjacent audience, finding more buyers at a company, or stopping. Carry forward exclusions, ownership, prior attempts and the reason for each decision. | A rerun can add a newly discovered buyer without resetting the prior list. A quiet week is a reason to reconsider fit and value before increasing volume. |

#### What counts as an exhausted list

The written brief sets two independent constraints. Only one decision maker at an organization can be in active cold outreach at a time. No decision maker gets a second unsolicited email while the first pass across the project is incomplete. Treat the project as the default scope across campaigns, providers, aliases, operators and sending accounts. Keep independent products isolated, subject to any broader suppression already in force.

For example, consider two companies with two eligible buyers each. The first wave can include the highest-ranked person at each. The next wave can include their colleagues only once each organization is clear and its spacing interval has elapsed. A new eligible person found during that pass belongs ahead of any repeat. Waiting for a cooldown, a missing inbox read or an uncertain send is different from reaching the end of a list. Record exclusions and unresolved holds explicitly so an empty ready queue cannot masquerade as completion. A verified response starts a conversation with its own next action. A suppression continues to apply after the list is exhausted. Exhaustion is a review point for expansion or a separately authorized follow-up.

#### Other routes that share the same records

| Route and source | What changes | Outcome worth recording |
| --- | --- | --- |
| Warm introductions, lines 719–752 | With permission for a specific account and scope, review prior email, X conversations or messages such as iMessage. Identify a reason to reconnect. Let the relationship owner request feedback, a trial or a specific introduction. Keep private conversations local. | A useful response, accepted introduction or completed trial. Link a referral to the original request and resolve duplicate cold prospects. |
| Owned media and communities, lines 29–98, 188–212, 854–938 | Inventory official X, Instagram, TikTok, Facebook and LinkedIn identities. Prepare launch videos, creator clips, explainers, technical tutorials, news updates or blog posts. Adapt to each channel, including relevant Reddit or Hacker News discussions. Review claims, affiliation and the final rendered post. | A published item with a receipt, followed by a meaningful comment, visit, signup or activation. An approved draft is a separate milestone. |
| Job search and studio sales, lines 368–380, 440 | A candidate can be the product. Match skills to openings and hiring managers. For a studio, split direct clients from agency or studio partners needing complementary capabilities. Apply the project's minimum deal size where known. | Interview, accepted offer, qualified brief, pilot or signed project. |
| Open source and two-sided markets, lines 2, 386–404, 572–635, 746–800 | Distinguish maintainers seeking help, contributors seeking useful work, organizations funding research, and founders seeking real adoption. Separate builders and designers from people who teach an audience to build. | A funded task, accepted contribution, successful deployment or returning user. Measure both sides independently. |
| Consumer launches, creators and crowdfunding, lines 2, 386–392, 464–470 | Separate institutional buyers from backers, writers, streamers and end users. Use appropriate opt-in channels for broad consumer interest. Test a concept with a truthful demonstration and waitlist before committing to build. | A qualified signup, pledge, collaboration or repeat use. Agree on a threshold and decision date per experiment. |
| Introductions, fundraising and events, lines 440–464 | Separate member invitations from capital partnerships and customer sales. Match the relevant peer group or investment stage. For an event, verify dates and attendance evidence, propose a meeting, then record the actual result. | Mutual interest, a qualified investor conversation, a confirmed meeting or an agreed next step. Track invitations, attendance and commitments separately. |
| Enterprise services and extensions, lines 2–14, 464, 1244 | Separate product sales, integration work, confidential infrastructure and capital partners. The optional sales outline adds discovery, demo, scoped pilot, proposal, objections, procurement, close, onboarding, renewal and referral. Use applicable steps only. | An agreed success criterion and date, a signed engagement, an activated customer, expansion or renewal. Distinguish contracted value from collections. |

#### Scope decisions and second-pass corrections

- **Local operation.** Lines 218–302 and 1148–1154 favor a reusable workspace with multiple project references, a headless interface for local agents and a dashboard for inspection and decisions. The written brief selects private GitHub collaboration over a hosted project service. Share deliberately selected project state. Keep credentials, Chrome sessions, raw inboxes and private ledgers on the operator's machine. Git alone cannot serialize concurrent sends. A shared project needs one dispatch owner or an acknowledged reservation before a second machine can act.
- **Connectors.** Lines 116–182 and 302–365 explore alternative models, browser extensions and browser control. Use a project-specific signed-in Chrome profile and a service guide where appropriate. Keep API integrations for structured discovery and receipts. Route unavailable or restricted actions to a human. An extra browser extension, hosted model service and new computer-use app are optional.
- **Identity.** Lines 854–956 include proposals for a spokesperson and account setup. An official organization account can use a clearly disclosed virtual mascot and route genuine questions to a named human role. Keep credentials in local account management. The conversation grants no permission to create accounts, impersonate staff, share passwords or make live posts.
- **Expansion and proof.** Lines 110, 386–434 and 746–800 discuss broader audiences, alternate positioning and engagement. Broaden the role only when there is a credible reason for that person to care. Count genuine participation. Keep speculative variants, incentives, platform availability, revenue examples, conversion rates and waitlist thresholds as hypotheses until verified. For illustration, a 3% reply rate followed by 3% of replies converting implies 0.09% overall, about one conversion per 1,111 contacts. It is an arithmetic example, never a sending target.
- **Deferred work.** Lines 188, 452–458, 566–578 and 1250 discuss voice agents, autonomous meetings and commercializing the tool. Record a human handoff or scheduled next step now. Calling, attending meetings autonomously, billing and public SaaS onboarding can be evaluated separately. Optional paid ads, formal bids and partnership channels should be selected only when they suit the project.
- **Verification.** Lines 338–350 and 1088–1172 call for repeatability on emulated services first. Use synthetic accounts and independently inspect the resulting mailbox, social state, provider history and local ledger. Test login and account selection, approval withdrawal, replay, a crash after submission, concurrent operators, a late reply, an opt-out and a fresh agent resuming across projects. Report untested service behavior and any remaining human steps separately.

### Which markets need different decisions?

The operator may start with one product and discover several distinct offers. A segment deserves its own decision when the person, problem, proof, request or success event changes. Keep the organization once and use separate offers, owners and outcomes. A publication, open-source project, employer, fund, local group or event organizer can fill the account role. Solo creators need a stable identity even without a corporate domain.

These are reusable rehearsal cases. The requests illustrate what a reviewer could test. They confer no approval, and the examples make no claim that a particular product has shipped.

| Market and trigger | Who decides or can stop it | Evidence, route and one proposed request | What counts and when to hold |
| --- | --- | --- | --- |
| Open-source mobile platform with an issue ready for review | Maintainer accepts work. Android developers and OS enthusiasts test it | Cite an actual issue, contributing policy and reproducible build. Use a permitted discussion or technical tutorial. Ask for one reproduction | Count independently reproduced defects and accepted changes separately. Pause if installation is unavailable or nobody can review |
| Consumer launcher with a demonstrable everyday use | Adult users choose it. A reviewer or creator decides coverage | Record device, build, mode and limitations. Offer an educational walkthrough for reviewers and an opt-in demo for consumers | Distinguish downloads, installs, first task and return use. An emulator cannot validate a claim about a physical phone |
| Fleet software or bespoke agent integration with a costly recurring task | Field staff use it. Operations owns the problem. IT, security and procurement approve | Show the process, data boundary and measurable baseline. Ask a fleet lead through a warm introduction or public business route to scope one workflow | A scoped discovery, signed pilot, active deployment and expansion each need their own evidence. Hold unsupported certifications and integrations |
| Open-source marketplace with a backlog | Project owner and reviewers define acceptable work | Find a public issue with a responsive reviewer. Invite the owner through an allowed channel to define one verifiable outcome | Track listing, review and first accepted outside change separately. Stop if nobody can review |
| Open-source contributors and community builders seeking a useful project | Contributor chooses work. Maintainer reviews it | Publish a permitted project walkthrough or creator session explaining acceptance criteria. Ask for one bounded contribution | Track repeat participation and accepted work. Do not count manufactured engagement or promise compensation |
| Research bounties, project sponsors and startups seeking adoption | Research lead or founder owns the outcome. Finance and maintainers approve | Check scope, funding evidence and review capacity. Ask for a brief defining an actual task or pilot | Distinguish expressed interest, approved budget, verified funding and accepted output. Hold unsupported payment or security claims |
| App builders facing a gap between an idea and release | Beginner or developer evaluates. Studio lead and client approve a deliverable | Test one path from a brief to prototype review and publication on a named platform. Use a tutorial, design partner or creator collaboration | Count reviewed prototypes, successful deployments and returning builders separately. Require evidence on each platform before naming it |
| Assistive consumer device and crowdfunding | Older adult chooses. Family may assist. A provider or distributor decides organizational pilots | Demonstrate one task with clear user control. Ask for an explicit launch opt-in or a design-partner conversation through distinct routes | Count launch opt-ins, net reservations, pledges and pilots separately. Keep pilot and household records outside prospecting |
| Capacity buyers versus sensitive-workload buyers | Infrastructure lead buys capacity. A data owner, security lead and risk team decide whether a workload qualifies | Qualify capacity, region and delivery date for one pitch. For the other, document workload, data class and assurance requirements. Ask for the appropriate technical review | Require current inventory or security evidence. An account already in discussion goes to its owner even when a second pitch fits |
| Fundraising, project finance and grants | Fund partner, credit lead or program officer evaluates. The applicant owns final submissions | Match stage, geography, mandate, size and conflicts. Check introduction requirements or eligibility and time zone. Ask for a fit review | Track introductions, applications, diligence, commitments and receipts separately. No offer without required approvals |
| Events, associations and formal opportunities | Organizer controls access. Partner or proposal lead owns the meeting or bid | Verify a dated event, public speaker role or notice. Prepare one meeting request or a bid decision and assign an owner | Expected dates are provisional. Require booking evidence, then attendance. A speaker listing never implies permission to message attendees |
| Local communities and curated introductions | Adult participant and host each decide. Trust and safety may stop the interaction | Use a public project, concrete shared interest and a relevant city. Invite someone to express interest in one gathering | Separate opt-in, bilateral agreement, attendance and a second interaction. Keep membership, private preferences and acquisition data separate |
| Job search, recruiting, freelance and studio services | Hiring manager, recruiter, client or agency partner decides. Candidate owns their application | Match one live opening or brief with documented skills, portfolio, delivery capacity and any minimum project value. Ask for one interview or scoping call | Deduplicate reposts. Separate applications, interviews, signed scope and actual receipts. Hold false experience or unclear representation |
| Prelaunch validation and internal adoption | Founder sets a decision threshold. A real user confirms the result | Pre-register a segment, demo, one opt-in request, review date and stopping condition. Compare warm introductions and inbound interest with cold discovery | Count unique, confirmed signups and downstream activation. Keep hypothetical conversion rates, simulated wins and real outcomes in separate reports |

#### What a second review should catch

1. **Duplicate sources.** Import an archived target sheet and its current campaign row into a synthetic workspace. The current owner, parked status and claim restrictions must survive. A second source can improve evidence without creating another opportunity to contact the same person.
2. **A shared company.** Give one account a technical opportunity and a funding conversation. The two buying groups need different requests. A scheduled message without a confirmed outcome blocks another attempt, including from a different mailbox. A verified work email does not remove the block.
3. **One domain, several purposes.** A pilot, public waitlist, grant application and investor introduction can point to the same site. Keep their permissions, owners, proof and review dates separate. Suppressions must still apply at their recorded scope.
4. **A warm route appears mid-wave.** Route it to the relationship owner before assigning another cold touch. Record whether the introduction was offered, accepted and made. A referral does not consent on behalf of its recipient.
5. **The first list ends.** Identify eligible untouched people, accounts cooling down, unresolved attempts and excluded records separately. Finish available first touches, resolve holds with their owners and research another market. Exhaustion alone gives no authority to repeat contact.
6. **Interest fails to become use.** Trace the step from a click or reply to a completed task. Check whether a device gate, missing reviewer, broken signup or unavailable deployment path caused the drop. Change one assumption, then remeasure comparable cohorts.

### GojiBerry from first signal to reply

Public product and help pages checked 23 December 2026. This is a comparison of documented behavior with the AutoGTM baseline at `4670cc4a`. The local design column gives requirements for the implementation and its tests. No vendor account, paid data, sender or claimed conversion result was tested.

**The useful part to reproduce is the connection between decisions.** Start with the evidence that makes an account relevant today. Keep it attached to the selected buyer, the exact message, the reply and the outcome. A reviewer should be able to open a delayed action and see why it is waiting, which person owns it and what would release it. No GojiBerry subscription, API key or hosted agent is needed for this design.

| Area | What the vendor documents | AutoGTM baseline and local design |
| --- | --- | --- |
| Product knowledge | Website and document imports propose a company description, products, proof and target profile. The guide says agents currently use the first product. [Company knowledge](https://help.gojiberry.ai/en/articles/18697660-how-to-set-up-your-company-knowledge) | Start with the selected product manifest, `research-review` and `brief-review`. Bind each market to an offer, exclusions, current evidence and a success measure. Retain separate pitches for each side of a marketplace. Never fall back to the first product or another brand's proof. |
| Agent jobs | The [public skill library](https://gojiberry.ai/skills) covers prospect discovery, dated buying events, similar companies, account priority and outbound campaigns. A recurring source and a campaign share a list. [Product overview](https://gojiberry.ai/llm) | Use the existing local skill, `plan-tools` and the project’s stdio MCP session. Skills describe work. The ledger owns identity, claims, permissions, holds, progress and results. Separate finding companies from spending credits or contacting people. |
| Reasons to look now | Sources include activity around competitors, keywords, experts and the seller, role changes, active profiles, hiring, funding, installed technologies, site visits and similar customers. The source guide describes 3–4 runs daily across up to 15 configured signals. Low volume can trigger lookalike sourcing. [Source guide](https://help.gojiberry.ai/en/articles/12953163-how-your-ai-agent-finds-leads-automatically) | Extend `signal-watch`, `company-scout` and `market-run` with permitted observations. Retain source, subject, observation time, expiry, contrary evidence and the discovery query. Label similarity separately from observed intent. A quiet week should prompt a proposed expansion for review. |
| Search and lists | [AI Search](https://help.gojiberry.ai/en/articles/16917544-finding-leads-with-ai-search) combines a directory, structured filters and web research. [Smart CSV](https://help.gojiberry.ai/en/articles/19013271-how-to-use-smart-csv-upload-find-leads-in-specific-company-list) can select one matching person per company. Other sources include saved contacts and [LinkedIn imports](https://help.gojiberry.ai/en/articles/12960284-how-to-use-a-list-as-a-campaign-source). | Use owned lists, licensed search or permitted public research. Group aliases under one verified employer, then record several candidates with their roles and evidence. Selecting one initial candidate during import alone cannot prevent concurrent outreach across campaigns. |
| Qualification and review | Firmographics, titles, keywords, competitor exclusions and a fit threshold narrow results. [Additional company checks](https://help.gojiberry.ai/en/articles/18594771-how-to-use-advanced-qualification-in-gojiberry) preserve unconfirmed matches. [Review mode](https://help.gojiberry.ai/en/articles/16544532-what-is-review-mode) can hold individual leads before enrollment. | Use `market-map`, the buyer queue and `contact-review`. Keep unknowns visible. Hold when a required fact is missing. Explain fit, urgency and value separately. Reviewing a market, verifying a person and authorizing an exact action are independent decisions. |
| Site interest | The [visitor script](https://help.gojiberry.ai/en/articles/17359579-how-website-visitors-works) identifies organizations, then suggests matching employees. Each new organization costs four credits. Returning visits refresh the signal at no charge. It cannot say which employee visited. | The opt-in analytics collector and `inquiry` provide first-party evidence. Keep an organization observation at organization level. Only a supported individual event belongs on a person. No covert visitor identification or implied consent. |
| Enrichment | [Enrichment](https://help.gojiberry.ai/en/articles/15937023-gojiberry-enrichment-system) can run on new leads or selected rows. The vendor claims a sequence of 15+ providers and verification of work addresses. [Email-only campaigns](https://help.gojiberry.ai/en/articles/15951711-how-to-create-an-email-only-agent) skip misses. | Start with `apollo-search`, `apollo-match`, `apollo-reconcile` and `apollo-import`. Show provider availability, proposed charge, ownership and provenance. Distinguish miss, conflicting match, throttling and uncertain charge. Require reconciliation before another paid attempt. A verified address establishes neither authority nor consent. |
| Social sequences | The vendor describes profile visits, post likes, invitations, direct messages, [recorded or generated voice](https://help.gojiberry.ai/en/articles/17632431-ai-voice-messages-a-personal-voice-note-for-every-lead-in-your-own-voice), acceptance-dependent steps and [Sales Navigator InMail](https://help.gojiberry.ai/en/articles/18792536-using-campaign-branching-and-inmail-for-unaccepted-invitations). | Extend `acquisition`, social review and browser handoffs with a specific post, relevance, draft, account, prior interaction and a skip reason. Track invitation state. An unanswered invitation confers no extra permission. Keep unsupported actions human-operated. |
| Email and timing | [Mixed sequences](https://help.gojiberry.ai/en/articles/15083428-how-to-use-the-send-email-step-in-campaigns) use one mailbox, with Gmail, Microsoft or IMAP/SMTP options. Email-only campaigns can distribute first touches across mailboxes. [Templates](https://help.gojiberry.ai/en/articles/15964851-how-to-use-ai-templates) guide tone and fields. [Scheduling](https://help.gojiberry.ai/en/articles/12960296-when-and-how-do-campaigns-run-in-gojiberry) uses sender time and shared limits. | Keep the existing approval and delivery checks across providers. Freeze exact draft and sender, respect quiet hours, claim one decision maker per employer and rank across the whole eligible list. Show deferred rows and remaining capacity. A new sender cannot reset prior contact. Keep replies on the original thread. |
| Inbox and handoff | A [combined inbox](https://help.gojiberry.ai/en/articles/12953203-how-does-the-inbox-work) filters by account, unread status and inferred interest. [Replies end automation](https://help.gojiberry.ai/en/articles/16101166-what-happens-when-a-lead-replies-to-a-campaign). Suggested responses support [editing, instructions and a calendar link](https://help.gojiberry.ai/en/articles/16664908-let-ai-draft-your-replies-you-stay-in-control). | Connect `mail-poll`, `inbox-import`, social triage and `agenda`. Show each account's last successful read and any gaps. Route STOP, bounce, absence, ordinary reply, objection, request and disputed receipt separately. Record the owner, next step and due date. Check for newer replies before sending an approved answer. |
| Suppression and deletion | [Blocklists](https://help.gojiberry.ai/en/articles/15935511-how-to-use-the-blocklist) cover domains and people. [Deletion](https://help.gojiberry.ai/en/articles/17043953-api-data-management-contact-deletion) adds exclusions. Removing a list membership leaves the contact intact. | Use `suppression-import`, linked routes, employer stops and `forget`. Preserve minimum suppression evidence across re-imports. Keep private identifiers and conversation content out of Git history, including prior snapshots. |
| Reporting | [Insights](https://help.gojiberry.ai/en/articles/19021639-how-insights-can-help-you-improve-your-results) compares agents, signals and messages over selectable periods. Replies use contacted people as the denominator. Interest uses replies. | Extend `reply-window`, `pipeline`, meeting, outcome and retention reports. Separate proposed, accepted, sent, delivered where known, unique responders, interested people, booked and attended meetings, wins, cash and refunds. Show missing coverage and undefined rates. A provider receipt alone cannot establish inbox placement. |
| Integration and team | [Integrations](https://gojiberry.ai/integrations) include CRM sync, external sequencers, Slack and Zapier. [REST](https://gojiberry.ai/api), [MCP](https://help.gojiberry.ai/en/articles/14540015-using-the-gojiberry-mcp-server), [webhooks](https://help.gojiberry.ai/en/articles/14067571-webhooks) and a [browser extension](https://help.gojiberry.ai/en/articles/18297277-using-the-gojiberry-chrome-extension) expose different portions of the workflow. | One local project and ledger should answer dashboard, CLI and MCP requests. Separate Chrome profiles by project and verify the active account before handoff. Sync reviewed project artifacts through private Git. Two offline clones cannot safely coordinate live dispatch through a later merge. Designate one authoritative sending ledger. |

#### Limits that change the design

- **Duplicate contact is a documented failure mode.** The vendor’s [troubleshooting guide](https://help.gojiberry.ai/en/articles/14196077-why-did-my-contact-receive-the-same-message-multiple-times) describes re-entry after list moves and apparent duplicates in the inbox. Test the same person under two lists, two mailboxes and a changed draft after a lost acknowledgment. Require one provider action, a visible hold and receipt reconciliation. Keep unanswered cold follow-ups distinct from requested replies. Exhaustion of the first pass should open a review, never schedule an automatic second pass.
- **Account capacity is shared.** High-ranked leads can consume the entire allowance across [competing campaigns](https://help.gojiberry.ai/en/articles/16056633-what-is-campaign-cannibalization). Reveal why another campaign stalled. Keep capacity limits separate from [synthetic warm-up exchanges](https://help.gojiberry.ai/en/articles/17645301-smart-warm-up), which would distort response measures and require external activity.
- **A platform feature does not establish permission.** [LinkedIn](https://www.linkedin.com/help/linkedin/answer/a1340567/automated-activity-on-linkedin?lang=en) prohibits third-party website automation. [X](https://help.x.com/en/rules-and-policies/x-automation) prohibits scripted website actions and automatic likes, restricts following and requires explicit written approval for AI reply bots. [Meta’s documented comment flow](https://developers.facebook.com/docs/business-sdk/common-scenarios/instagram-management) covers replies on the connected professional account’s own media. Use a human for unsupported live actions and synthetic profiles for automation rehearsals.
- **Commercial terms are reference points.** [Pro](https://gojiberry.ai/demo) advertises $99 per month for two agents and up to 1,800 prospects contacted. [Billing](https://help.gojiberry.ai/en/articles/16863374-managing-your-billing-billing-tab) lists $59 per extra agent and $99 per extra member. The [plan guide](https://help.gojiberry.ai/en/articles/12960396-gojiberry-pricing-explained) lists two LinkedIn seats, three free guests, 200 monthly credits, one credit per email found and ten per phone found. It prices search reveals at half a credit while the [search guide](https://help.gojiberry.ai/en/articles/16917544-finding-leads-with-ai-search) describes free results within daily limits of 10,000 new prospects and 20 AI searches for paid users. Treat pricing and quotas as provider-specific inputs. The advertised contact volume cannot be inferred from the included enrichment budget.

The [homepage](https://gojiberry.ai/) promotes continual optimization and benchmarking. Public documentation cannot establish conversion lift for these projects, proprietary ranking quality, complete underlying data coverage or the behavior of connected accounts under failure. Grade local coverage by observed workflows, negative cases and receipts. Report each unimplemented provider or unsupported action separately.

### What nine alternatives teach us about the local pipeline

**Keep the outreach decision in one project ledger.** A vendor can find a likely buyer, process a list or report a reply. None of the controls reviewed establishes both one active buyer per company before the first email and a full first pass across the project's eligible list before any cold repeat. An agent using Chrome, a second sender and an MCP client must see the same decision.

These are vendor descriptions and public USD list prices observed 2026-12-23. The units differ. A search result, an enrichment credit, a seat, a resolved visitor and a delivered email measure different things. These comparisons describe design requirements. They imply no subscription, deployed integration, accuracy guarantee or permission to use a channel.

| Research and qualification | Vendor offering and boundary | AutoGTM design consequence |
| --- | --- | --- |
| [Clay](https://www.clay.com/pricing) | Company and person searches, web research agents, customer API keys, intent signals, email sequences and [sequential provider lookup](https://www.clay.com/waterfall-enrichment). Flex lists $50/month for 3,000 actions and 500 data credits. Its 50,000 results per rolling 30 days are a separate limit. | Check approved local records first. Retrieve only missing fields. Stop on a verified result, record provider and cost per field, and cap paid attempts separately from result count. |
| [Common Room](https://www.commonroom.io/pricing/) | [Combines identity evidence](https://www.commonroom.io/product/person-360/) and [shows missing buyers and inactive stakeholders](https://www.commonroom.io/docs/using-common-room/accounts/account-profiles/). Essential lists $2,500/month billed annually for five seats and up to 100,000 contacts. [Export IDs may change after merges](https://www.commonroom.io/docs/using-common-room/reporting-page/exporting-data-to-cloud-storage/). | Store stable local identities, provider aliases and separate roles for user, champion, buyer, approver and blocker. Carry opt-outs through merges. Ask a reviewer about collisions. |
| [Unify](https://www.unifygtm.com/pricing) | [Concurrent enrollment controls](https://docs.unifygtm.com/reference/sequences/rulesets), [evolving person and company exclusions](https://docs.unifygtm.com/reference/sequences/exclusions) and [automatic absence holds](https://docs.unifygtm.com/reference/sequences/replies). Base lists $20 per seat/month and 800 credits. Signal-triggered automations appear under custom Business pricing. | A background update can arrive late. Recheck eligibility before each action and distinguish a return date from a buying signal. A cooldown alone cannot prove list coverage. |
| [Warmly](https://www.warmly.ai/p/pricing) | Web identification starts at $10,000/year. Tiers add inbound chat and qualification. [Its data guide](https://help.warmly.ai/articles/5643444357-overview-of-warmly-s-data-data-quality) explains how the service can suggest a likely person from a company-only visit. | A visit can raise an account's research priority. Keep suggested contacts distinct from the observed visitor. Never personalize a message by attributing that visit to a suggested person. |
| [RB2B](https://www.rb2b.com/pricing) | Global company matching and US-only person matching. Free covers 150 company resolutions/month. Pro starts at $149/month for 600 resolutions and includes business email, page intent, customer-fit filters, exclusions and webhooks. | Prefer approved first-party events. Preserve geographic and identity scope, exclude internal traffic and keep unresolved visits in the denominator. A match supplies no contact permission. |

| Engagement and handoff | Vendor offering and boundary | AutoGTM design consequence |
| --- | --- | --- |
| [Artisan](https://www.artisan.co/pricing) | Quote-based. Ava researches buyers, runs cold and warm campaigns, handles replies and books meetings. Aaron qualifies inbound visitors. Both share account context, do-not-contact rules, CRM sync, API access and webhooks. | Route inbound and outbound to the same account history. Surface an active conversation ahead of a queued pitch. Give each unresolved question a human owner and a due date. |
| [lemlist](https://www.lemlist.com/pricing) | Email starts at $69/month. Multichannel at $109/user/month adds LinkedIn, SMS and calling. [Company pauses](https://help.lemlist.com/en/articles/13338246-how-to-pause-a-campaign-when-one-lead-from-a-company-engages) rely on identical company names. [Booking triggers](https://help.lemlist.com/en/articles/4452697-stop-campaigns-when-a-meeting-is-booked) can be campaign-specific and link clicks can precede abandonment. | Resolve name variants before reserving an account. Pause related work across campaigns. Count bookings from confirmed calendar events and attendance separately. |
| [HeyReach](https://www.heyreach.io/pricing) | Growth lists $79 per sender/month for LinkedIn workflows with a shared inbox. [Cross-sender exclusions](https://help.heyreach.io/en/articles/9877952-how-to-launch-your-first-campaign-in-heyreach) depend on which conversations the inbox sees. [Suppression lists](https://help.heyreach.io/en/articles/16945555-how-to-use-the-blacklist-in-heyreach) cap each workspace at 1,000 people and 1,000 companies. | Track synchronization per account. A missing sender history is a coverage gap. Keep durable local stops even when a provider cannot import them all. Require an allowed action and a reviewed, relevant contribution before social engagement. |
| [Smartlead](https://www.smartlead.ai/pricing) | Base lists $39/month for 2,000 contacts and 6,000 sends. [Inbox visibility](https://helpcenter.smartlead.ai/en/articles/168-how-to-find-and-filter-replies-in-master-inbox) can lag by one to two hours on Base. [Company pauses](https://helpcenter.smartlead.ai/en/articles/472-company-level-auto-pause-choose-which-replies-pause-a-company) use reply categories within a campaign and omit personal domains. | Reconcile each mailbox before dispatch. Never group everyone on a public email domain as one employer. Route a referral to review, an objection to its owner and a stop request to suppression. |

**Provider choice and exit.** For example, [People Data Labs](https://docs.peopledatalabs.com/docs/reference-person-enrichment-api) returns a best-match profile with identity confidence from 1 to 10. It supports required fields, a minimum confidence and a restricted field set. Treat a missing match, incomplete profile and provider failure differently. A high identity score cannot verify deliverability. A guessed email pattern stays a research lead. [Trigify's retirement notice](https://www.trigify.io/) sets 22 October 2026 as the standard end of monitoring and API access, subject to contractual exceptions. Keep source references, last successful import and local decisions independent of provider availability. Surface stale evidence when a feed goes away.

**Acceptance scenario for the emulator.** Load the same organization under two names from two sources. Give its buyer two addresses and a second stakeholder. Let two operators prepare different campaigns simultaneously. Only one first touch may win. Replay the receipt, then deliver an opt-out on a different connected account while the provider inbox is stale. Reconcile before the next step. Verify the stop survives a contact merge, reimport, service restart and project handoff. Confirm that an unrelated account with a different buyer on the same public mail service remains eligible. Track the attempted send, unique receipt, reply and confirmed outcome separately.

### Buying data and reconciling mail

Keep the research, budget, decisions and contact history on the operator's machine. A live enrichment request still sends a query outside the machine. A hosted campaign can keep sending while every local agent is offline. That distinction determines which provider operations to enable. The following is a comparison of public contracts and the starting implementation. A documented endpoint is neither an enabled connector nor a successful live test.

#### Apollo and the cost of finding a buyer

The starting engine already has `apollo.vibe`, `enrichment.vibe` and `apollo-import.vibe`. They provide restricted search filters, a one-day search record, a reviewed match, credit reservation, employer and identity checks, a 30-day match cache and a separate CRM import. Prefer `shortlist-match` for a saved employer. A stand-alone `apollo-match` lacks that shortlist binding. Use the existing `contact-review` after importing. A verified business address establishes a possible route. It confers no permission.

| Decision | Provider contract | What the operator should see |
| --- | --- | --- |
| Find companies | [Company Search](https://docs.apollo.io/reference/organization-search) uses `POST /api/v1/mixed_companies/search`. Filter by headquarters, size, industry or domain. One credit buys a page of up to 100. | Record the query, page, cost ceiling, new domains and exclusions. Check existing accounts as well. This search targets net-new companies. A headquarters filter can miss a local branch. |
| Identify buyers | [People Search](https://docs.apollo.io/reference/people-api-search) uses `POST /api/v1/mixed_people/api_search`. It costs zero credits and omits email and phone. Both searches cap the displayed set at 500 pages of 100. | Show employer, title, seniority, scope, role evidence and masked identity. Split broad searches and label truncation. A title match alone cannot establish purchasing authority. |
| Buy one match | [People Enrichment](https://docs.apollo.io/reference/people-enrichment) uses `POST /api/v1/people/match`. A successful HTTP response may contain no match. Standard demographic or email data can cost one credit, with eight extra for a returned mobile number. | Reserve before calling. Compare the approved ID, current employer, requested domain, high match confidence and verified work route. Withhold personal, shared, unsubscribed or ambiguous results. Preserve an uncertain reservation for `apollo-reconcile` against provider evidence. |

For example, two paid company pages and ten single-person lookups with mobile and additional vendors disabled budget up to 12 standard credits. Reviewing 50 masked people first adds no search credits. The local one-unit match reservation does not cover phone or waterfall lookups. Confirm [workspace pricing](https://docs.apollo.io/docs/api-pricing) and [team limits](https://docs.apollo.io/reference/rate-limits) before spending. Rate windows and balances are separate. Multiple keys and MCP clients can draw on the same allowance. Respect `Retry-After` on quota errors. A timeout after submitting a paid request calls for reconciliation before another request.

Keep phone and waterfall access separate. Apollo supports [polling an asynchronous match](https://docs.apollo.io/reference/people-enrichment) with `poll_only=true` and the top-level `request_id_str` for a pending job. A skipped phone lookup has no job to poll. Public callbacks require HTTPS and can repeat. Local polling avoids exposing an inbound server. A direct number still needs an independent review before any call.

#### Instantly as an optional source and mailbox

[API v2](https://help.instantly.ai/en/articles/10432807-api-v2) uses scoped bearer keys on paid outbound and bundle plans. The [standalone monthly prices](https://instantly.ai/pricing) list Growth at $47 for 1,000 uploaded contacts and 5,000 emails per month and Hypergrowth at $107 for 25,000 and 125,000. The [plan matrix](https://help.instantly.ai/en/articles/7920548-outbound-plans-comparison) puts webhooks and Unibox replies on Hypergrowth or higher. Uploaded contacts occupy capacity across months. Enrichment and verification can consume separate data credits. Confirm actual entitlements and quota before connecting.

1. **Discover without enrolling.** Under `/api/v2/supersearch-enrichment/`, use [count](https://developer.instantly.ai/api-reference/supersearchenrichment/count-leads-from-supersearch) and [preview](https://developer.instantly.ai/api-reference/supersearchenrichment/preview-leads-from-supersearch) with the same reviewed filters. Exclude owned leads and companies and request one example per company. Inspect the [provider registry](https://developer.instantly.ai/api-reference/supersearchenrichment/returns-the-full-integration-provider-registry) for whose key is billed. Zero Instantly credits may still mean third-party spend. [Enrich](https://developer.instantly.ai/api-reference/supersearchenrichment/enrich-leads-from-supersearch) writes to a list and can create one. Require explicit approval for that transfer and its cost.
2. **Check the sender and campaign.** Inspect the [account](https://developer.instantly.ai/api-reference/schemas/account), [campaign](https://developer.instantly.ai/api-reference/schemas/campaign) and [existing leads](https://developer.instantly.ai/api-reference/lead/list-leads). A [lead creation](https://developer.instantly.ai/api-reference/lead/create-lead) can place someone in an active sequence. Treat enrollment as an external action. Workspace duplicate checks and company reply stops cannot enforce a first pass across projects or providers. Keep one dispatcher. A remote sequence with subsequent steps, an autonomous reply agent or sender failover can break that guarantee.
3. **Poll every authorized account.** [List mail](https://developer.instantly.ai/api-reference/email/list-email) via `GET /api/v2/emails` with `emails:read`. Scope by `eaccount` and campaign where applicable, include all folders supported by `emode_all`, and retain earlier replies in each thread. Also reconcile manual mail without a campaign ID. Page using `next_starting_after` as `starting_after`, up to 100 rows per page. The list limit of 20 calls per minute takes precedence over the [general workspace limits](https://developer.instantly.ai/getting-started/rate-limit). Bulk body reads can face additional hourly and daily limits.
4. **Reconcile before advancing.** Use [email fields](https://developer.instantly.ai/api-reference/schemas/email) to bind workspace, actual mailbox, campaign, thread, provider ID and mail-server Message-ID. Do not equate those IDs. Correlate a second observation of the same message from Gmail. Keep ambiguous matches pending. Fetch a missing or truncated body by ID before classifying. Persist observations and the completed page cursor atomically. Re-read an overlapping time window by provider creation time to catch late arrivals. Show a stale account separately from a checked, empty one.
5. **Distinguish signals.** [Webhook events](https://developer.instantly.ai/guides/webhook-events) separate replies, automatic replies, hard and soft bounces, unsubscribes, account errors and meetings. [Webhook history](https://developer.instantly.ai/api-reference/webhookevent/list-webhook-event) reports delivery attempts to configured destinations. It cannot backfill events for a webhook never configured. Poll or reconcile independent suppression and campaign records before the next release. A missing event stream means incomplete coverage. Preserve a stop even if an older positive reply arrives later.
6. **Recover without sending twice.** [Reply](https://developer.instantly.ai/api-reference/email/reply-to-an-email) uses `POST /api/v2/emails/reply` with `reply_to_uuid`, `eaccount`, subject and body. It requires an existing message. Even HTTP 400 can carry `send_outcome_unknown`. Hold the person and company while checking Sent against the returned `email_id`, sender, recipient and original action. Enrollment, queued, sent, delivered, replied and booked remain separate counts.

#### Alternatives and simulator requirements

- **Local evidence first.** Reuse permitted employer pages, the private CRM and reviewed `prospect-import` data. A pattern inferred from coworkers is a hypothesis. Keep it out of the verified route set. A missing connector should produce a specific setup choice or a manual research task. Never silently forward the same person to another vendor.
- **People Data Labs** offers [one-person matching](https://docs.peopledatalabs.com/docs/reference-person-enrichment-api) at `/v5/person/enrich` billed per match. A miss returns 404. The [default likelihood floor](https://docs.peopledatalabs.com/docs/input-parameters-person-enrichment-api) is only 2 of 10. Require corroborating employment evidence and minimize returned fields. [Person plans](https://www.peopledatalabs.com/pricing/person) list up to 100 monthly free credits and Pro from $98 per month. Confirm coverage of the fields needed.
- **Hunter** exposes [domain search, finder and verifier](https://hunter.io/api-documentation/v2). Search results include sources. Verification can be cached, and a catch-all domain can accept an invalid address. Record the verification date and the `X-Credits-Used` and `X-Credits-Unit` headers. In a unified pool, a found address via Finder typically costs one credit and a chargeable verification half a credit.
- **Gmail** already has reviewed sender, draft, send, Sent recovery and known-thread reads in `mail.vibe`, `mail-send.vibe` and `mail-replies.vibe`. Known threads miss new conversations. For broader coverage, [mailbox synchronization](https://developers.google.com/workspace/gmail/api/guides/sync) starts with a bounded full read. Advance [history](https://developers.google.com/workspace/gmail/api/reference/rest/v1/users.history/list) per mailbox after all pages succeed. A stale history ID returning 404 requires a fresh baseline.

For each supported transport, the simulator should test a normal response, wrong account, revoked scope, exhausted quota, stale data, malformed or partial pages, repeated cursors, duplicate and reordered events, restart after a committed write with a lost receipt, and suppression during an in-flight operation. Assert the durable ledger, receipts and number of provider calls. Provider contracts above describe design targets. Only exercised scenarios establish simulator coverage.

### Where automation should stop

This is a design review. The implementation and test results determine which controls are enforced. Review the recipient’s jurisdiction, sender’s jurisdiction, provider terms and account permissions before any live release. The most restrictive applicable condition wins. A high fit score, a public profile, a provider’s verified address, a signal, a warmed mailbox or a manager approving a market supplies no individual permission.

#### Social engagement

Automate the shortlist. Give the reviewer one recent, permitted source, a reason the interaction could be useful, the exact account, an editable suggestion, prior activity and a skip option. Discard stale suggestions when the post changes or disappears. Record a human action only against a verified target and outcome. Edits invalidate any earlier approval. Use a supported, authorized API only within its scope. For unsupported interactions, the person makes the decision and performs the action directly on the platform. A browser under computer control is still automation.

| Surface | Practical consequence |
| --- | --- |
| [X automation rules](https://help.x.com/en/rules-and-policies/x-automation) and [following rules](https://help.x.com/en/rules-and-policies/x-rules-and-best-practices) | Exclude scripted website actions, automatic likes and proactive automated following. A follow alone cannot authorize an automated reply. AI reply bots need prior written platform approval. Keep a cold comment as a suggestion. |
| [LinkedIn prohibited software](https://www.linkedin.com/help/linkedin/answer/a1341387/prohibited-software-and-extensions) | Keep connection requests, profile visits, likes, comments and cold messages out of browser automation. No scraping, account rotation or extension that automates the site. A lower rate does not change the restriction. |
| [Instagram terms](https://srt.facebook.com/help/instagram/581066165581870) and [inauthentic activity](https://srt.facebook.com/help/instagram/572730176521116/) | Automated access or collection needs express permission. Exclude manufactured follows, likes and comments. Treat reactions as evidence of activity only. Restrict inbox suggestions to legitimate inbound conversations. |
| [GitHub acceptable use](https://docs.github.com/en/site-policy/acceptable-use-policies/github-acceptable-use-policies) | Never mine commit addresses or API data for unsolicited email, manufacture stars or exchange rewards for engagement. For a developer campaign use the project’s stated contribution or sponsorship process. Keep bounty outcomes tied to actual work. |

AutoGTM already documents isolated accounts, incident pauses, exact copy, one submission and uncertain-result recovery in [the computer-use guide](.agents/skills/cua/README.md). Treat that guide as a second check after platform eligibility. Where website automation is unavailable, hand the private draft to the person without a browser submission command.

#### Permission, sender reputation and withdrawals

| Decision | Evidence the owner needs |
| --- | --- |
| Can this person be considered? | Provenance and collection date, employer and role match, identity confidence, adult review, jurisdiction, data-use rights, applicable notice, retention and suppression check. For care, health or private-community projects use permitted organizational records. Exclude patient, family, resident and private member lists. |
| Can this route be used? | Record purpose, channel, campaign, expiry, source and reviewer. In the US, [FTC commercial email guidance](https://www.ftc.gov/business-guidance/resources/can-spam-act-compliance-guide-business) covers B2B too. Use truthful headers and subject, clear advertising disclosure, a valid physical postal address and a simple opt-out. Keep it operable for at least 30 days and honor requests within 10 business days. AutoGTM should stop immediately. |
| Is a business address enough? | In the UK, [ICO guidance](https://ico.org.uk/for-organisations/direct-marketing-and-privacy-and-electronic-communications/business-to-business-marketing/) distinguishes corporate recipients from sole traders and some partnerships. Named contacts can still be personal data. Private social messages can count as electronic mail. In the EU, [Commission guidance on third-party lists](https://commission.europa.eu/law/law-topic/data-protection/information-business-and-organisations/legal-grounds-processing-data/can-data-received-third-party-be-used-marketing_en) calls for lawful sourcing, notice, objections and applicable electronic marketing rules. In Canada, [CRTC guidance](https://crtc.gc.ca/eng/com500/guide.htm) addresses proof of express or qualifying implied consent, identification and unsubscribe. Hold unresolved jurisdictions or exceptions for review. |
| Will the sender allow it? | [Gmail policy](https://support.google.com/mail/answer/16734397?hl=en) prohibits unsolicited commercial mail. [Instantly’s sending policy](https://instantly.ai/instantly-sending-policy) retains Gmail rules for Gmail senders, requires a clear opt-out and immediate action on withdrawals, and sets sender-domain requirements. Verify the actual underlying mailbox. Never route a blocked message through a different sender. |
| Is the domain ready? | Check SPF, DKIM, aligned DMARC, forward and reverse DNS, TLS, reply handling and complaints before scaling. [Gmail](https://support.google.com/mail/answer/81126) sets a spam-rate ceiling below 0.3% and stronger bulk rules around 5,000 daily messages to personal Gmail. [Yahoo](https://senders.yahooinc.com/best-practices/) requires bulk senders to handle unsubscribes within two days. [Outlook.com](https://techcommunity.microsoft.com/blog/microsoftthreatprotectionblog/strengthening-email-ecosystem-outlook%E2%80%99s-new-requirements-for-high%E2%80%90volume-senders/4399730) enforces authentication for high-volume domains. Provider thresholds are ceilings. Stop on rising bounces, complaints, blocks or unknown sender health. |

Keep the distinction in [the engine specification](spec/engine/index.md) between contact policy and direct release. Cold limits restrict recipient-local hours to 09:00 through just before 18:00, require 14 days between cold touches, and stop at two in 30 days or two unanswered. The requested full-list rule further restricts repeat contact. A reply is a separate inbound task. It pauses prospecting for that company. A delayed or missing poll cannot establish silence. A lost response after submission holds the attempt for reconciliation. A Sent copy establishes submission only.

[Direct Gmail release](packages/engine/src/mail-send.vibe) requires one expected, specifically opted-in, reviewed, allowlisted message from a recently verified sender. Keep list ordering and rehearsal separate from that release. For registered campaigns [the existing opt-out binding](packages/engine/src/unsubscribe.vibe) ties a recipient token to one submitted message. [RFC 8058](https://datatracker.ietf.org/doc/html/rfc8058) calls for signed list headers and an HTTPS POST without login or redirect. Verify signer coverage and first-party reachability independently. A localhost-only endpoint cannot serve a recipient’s mailbox provider. Keep the dashboard private. Hold any campaign requiring one-click until an authorized recipient-facing service can receive opt-outs continuously and reconcile them before the next send.

#### Local collaboration and simulation

- Keep project briefs and scoped, reviewed handoffs in the authorized private repository. Exclude SQLite, exports, raw messages, contact rows, provider keys, individual opt-out URLs, profile data and browser screenshots from Git, shared prompts and simulator fixtures. [GitHub’s removal guide](https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/removing-sensitive-data-from-a-repository) explains why deleting a file leaves copies behind. Rotate exposed credentials immediately.
- Use one private Chrome directory per project, platform and enrolled sender. Verify exactly one matching account before acting and when recording a result. Let the owner handle login and challenges. Disable inappropriate sync. [Chrome profiles](https://support.google.com/chrome/answer/2364824?hl=en) separate everyday browsing state, but anyone with device access may switch profiles. Use individual OS accounts and local credential stores. Do not exchange credentials in project files.
- Git cannot serialize simultaneous offline sends. Assign one authoritative sending ledger and one releasing operator per shared campaign. Other collaborators can propose and review. Refresh handoffs and reconcile unresolved attempts and all connected inboxes before release. Preserve refusals across imports, aliases and workspaces. A stale, conflicting or missing suppression feed blocks release. A Git merge cannot confirm delivery.
- In disposable simulators, exercise wrong profiles, changed targets, challenge screens, revoked access, two agents racing for one company, stale lists, duplicate identities across channels, throttling, acknowledgement loss, paused inbox recovery and late opt-outs. A GET must never unsubscribe. Replay a valid POST during a pause and verify one durable block across aliases, with no extra delivery credit. Reject unknown tokens and ambiguous attribution. Check suppression after contact erasure. Use only invented identities and loopback endpoints with external egress denied.
- Keep a separate live-readiness checklist. Synthetic success cannot verify platform approval, account entitlement, externally reachable unsubscribe service, real DNS or DKIM configuration, inbox placement, provider billing or a lawful basis for a specific person.

## Implementation plan for the local pipeline

| Order | Deliverable and owner | Acceptance check |
| --- | --- | --- |
| 1 | Engine owner adds a review layer over existing product, experiment and contact records. A segment carries a pitch, buying roles, call to action and evidence. An organization can be a prospect, an existing relationship or excluded. Bind review to the current brief, revision and product. | New or edited proposals wait for review. Prior experiments remain intact. A stale console cannot undo a newer decision. Focus narrows selection. |
| 2 | Sales owner verifies employer identity, role, value and time-sensitive signals, then reviews one ranked person per eligible organization. Recheck program membership, outreach history and employer holds at every action boundary. | Two senders, alias records and campaign changes cannot duplicate first contact. Space colleagues by at least two days. Pending attempts, responses and uncertainty stop cold work. Reopening or extending research preserves history. |
| 3 | Connector owner extends Apollo discovery using existing credit reservations, implements read-only Instantly v2 inbox retrieval, and ties reviewed messages to existing delivery references. | Simulation uses synthetic loopback credentials, with wrong-account, stale, pagination, bad response, credit and replay tests. No provider enrollments, speculative recipients, blind retries or automatic authority. |
| 4 | Community owner records sourced recent signals, a per-contact social proposal, review, skip or confirmed outcome. Practice follows, likes and comments locally. Inbox owner records coverage and next action across sender accounts. | Missing permission, wrong identity, changed content and duplicates stay held. A social acknowledgement is never a sales conversion. A missing scan cannot imply zero replies. |
| 5 | Console owner adds a local review surface with status, counts, decisions and next actions, through allowlisted routes. Agent owner exposes a product-bound stdio tool and JSON commands. | Compare two isolated products, direct CLI, local agent and browser after a restart. No new authority for remote sessions. Refuse an unknown database instead of choosing a fallback. |
| 6 | Collaboration owner exports reviewable project progress for private Git, excluding personal records, message content, profiles, secrets and raw evidence. One local ledger remains the execution authority. | Compare deterministic handoffs and detect divergence, stale inputs and wrong project. Imported work never grants consent, overwrites receipts or dispatches. |
| 7 | Operator owner packages reusable procedures for research, enrichment, social review, warm introductions, waves, inbox, growth and repeatable simulation. | A fresh local agent can run a synthetic project, distinguish unverified demand from real outcomes and resume without guessing a provider or selecting a new ledger. |
| 8 | Simulation owner moves service behavior into the shared emulator kit and pins its reviewed revision in AutoGTM. QA owner runs focused, changed-path and full checks, audits the result and repairs gaps before publishing to main. | Inspect the real persisted state, provider logs and refusal paths. Record separately what is covered by unit, browser, contract, full simulation, hosted CI and live testing. No real audience data in the engine. |

### Review of the first design

The first design treated the campaign as the boundary for duplicate detection. The transcript and the vendor support evidence require a product-wide person and employer history. Count pending contacts and ambiguous receipts even when they came from another account. Do not reset the list after a marketing edit. Reserve under the same ledger transaction as a draft or dispatch. Preserve the normal response path. Spacing is an additional constraint and never shortens a longer existing restriction.

The initial dashboard design also conflated permission to research an audience with authority to use a channel. Separate those decisions, and invalidate review when the offer changes. Keep the legacy HTTP assistant scope unchanged. Bind new local tools to a selected product. A browser session, CRM import, new copy or collaborator pull confers no permission to post, spend or send. For the first rehearsal, choose a fictional handset team with two distinct audiences, two buyers in one organization and an unrelated employer. Require a negative case after each successful step. Only move to a real pilot after the product owner confirms the evidence, audience, account, route, copy and outstanding holds.

### First design review

The source audit changed the implementation plan in several places. The acceptance cases below are a checklist for engineering. They do not describe completed tests.

| Risk found in the existing paths | Implementation decision and acceptance case |
| --- | --- |
| Changing an audience could silently repurpose historical results. `revisions.vibe` keeps previous experiments immutable and `targets.vibe` scopes them to a campaign and channel. | Keep review state beside the original brief. Bind a saved decision to the exact version and clear stale approval when its pitch changes. Use a fresh audience and campaign through brief review for a changed hypothesis. A stale tab must fail before it can overwrite a newer decision. |
| Checking a ranked view alone leaves several ways to send around the queue. `campaign.vibe` prepares the whole list before creating any drafts. `dispatch.vibe` has distinct proposal, approval and reservation paths. Browser Gmail also rechecks before sending. | Select at most one eligible person per employer within a preview. Recheck pending drafts, approvals, reservations, ambiguous attempts, confirmations and responses under the ledger write lock. Exclude the exact action under review. Try two senders, two campaigns, parallel writers, scheduled work, Gmail confirmation and a direct draft against the same employer. |
| A blocked company could still be enriched using a previously cached search, or counted as two employers after a name change. | Prefer reviewed employer domains and stable aliases. Require a decision when the employer is ambiguous. Recheck the current organization decision at discovery, selection, enrichment and draft time. A relationship or do-not-research hold overrides a high score. Test a subdomain, alternate name, shared personal mail provider and old shortlist. |
| Existing person-level contact limits do not by themselves define a wave. | Track first attempts across all audiences, senders and campaign revisions in the product. Keep alias-level suppression across the workspace. Separate untouched, deferred, pending, held, answered and exhausted. A delayed or uncertain first pass cannot justify a repeat. A later expansion should expose only new prospects. A human response can justify a reviewed answer on its original thread. |
| An Apollo company search can spend credits while a person search may only identify candidates. `enrichment.vibe` already reserves match credits. | Count paid requests against the same reviewed budget. Preview the maximum cost, reserve before the request and recheck on return. An unknown result remains reserved until reconciliation. Test a stale selection, concurrent requests at the last credit, a denied key, rate limiting, timeout, duplicate page and changed employer. |
| An inbox poll can mix organizations, accounts, campaigns or threads. `inbox-import.vibe` already distinguishes uncredited evidence, contradictions and verified deliveries. | Keep separate cursors and stable event keys for each source and account. Bind every credited reply to its exact delivery, sender, product and recipient. Preserve uncertain messages for review and handle withdrawals before new work. Test replayed pages, a missing page, automatic replies, conflicting thread IDs, STOP, a late reply and a failed poll. Surface the next owner, deadline and unavailable sources. |
| A local tool listed in the wrong session could expose private records. `assistant-tools.vibe` shares a session implementation between transports, and call handling is independent of listing. | Scope local tools to a selected product and reject direct calls outside the allowed session, including hidden names and injected product IDs. Keep connected review and HTTP tools narrow. Reuse the surrounding transaction. Keep operator approval and paid actions separate from routine review. |
| The console may silently open the default ledger when an explicit file is absent. Remote package scripts also run outside the owner's computer by default. | Fail closed on a missing named ledger. Start the operator console locally with an explicit path, confirm simulation or live mode, keep it on loopback and allow only named review operations. Send private inputs through stdin or protected files. Test wrong mode, mismatched product, stale revision, oversized requests and forbidden release operations. |
| A Git merge has no relationship to a provider receipt. Two clones can each believe a contact is available. | Use one designated dispatch ledger for a shared project. Share only reviewed project material, decisions and redacted progress through a private repository. Reject conflicting revisions and mismatched products. Keep raw contact data, browser profiles, tokens, private handoffs and SQLite files outside Git. A collaborator's import cannot create release authority. |
| The runtime can receive new private associations that the existing forget operation does not know about. | Check erasure and suppression for every new collection. Test that an erased prospect and matching aliases stay blocked after resuming, reimporting and extending a list. |
| A provider fixture can pass a unit test without exercising the client. The CI workflow checks shared listeners, the service registry, contract probes and frozen review. | Use the shared service over loopback, pin the exact tested revision, and reconcile declared services with probes, registration and client scenarios. Exercise malformed responses and recovery. Distinguish linked journeys, simulator receipts, cached checks, skips and actual provider evidence. |

The operator needs a single next decision after each step. A paused audience, missing permission, uncertain attempt, unread reply or incomplete source scan must be visible with the reason and its owner. Campaign completion means the reviewed list is exhausted or held. Outcomes require separate evidence of qualified conversations, meetings, retained users or payments.

### Share progress through a private project repository

Choose one dispatcher and one original ledger for the project. Each collaborator creates an unarmed observer project with the identical initial brief and no accounts, contacts, drafts or other work. A separate Git repository can hold the team's deliberately selected project materials. Never commit a ledger, private handoffs, inbox exports, personal details, browser profiles, keys, license tokens or the operator key file. Use one history per project and mode. A fresh ledger cannot tell which other machines exist.

The example below requires `jq`, an existing simulation ledger and a private Git checkout you have already verified. Set `DB`, `PRODUCT` and `TEAM` to the sender's database path, project ID and private checkout path. Use a new file for each update. Start with a clean, up-to-date checkout and a reviewed project. Check that the private checkout's latest digest agrees with the ledger before advancing. On the first export both are absent.

```sh
umask 077
set -e
state=$(pnpm -s gtm --db "$DB" prospect-sync "$PRODUCT")
base=$(printf '%s' "$state" | jq -c '.digest')
request=$(jq -nc --argjson base "$base" '{op:"export", base:$base, reviewer:"dispatcher"}')
result=$(printf '%s' "$request" | pnpm -s gtm --db "$DB" prospect-sync "$PRODUCT" -)
sequence=$(printf '%s' "$result" | jq -er '.snapshot.sequence')
file=$(printf 'handoffs/%08d.json' "$sequence")
mkdir -p "$TEAM/handoffs"
(set -C && printf '%s' "$result" | jq -e '.snapshot' > "$TEAM/$file")
cat "$TEAM/$file"
```

Review the exact diff and destination before staging the one file with `git -C "$TEAM" add -- "$file"`. Separately commit and push through the team's private GitHub workflow. If the export was interrupted, recover the last snapshot from the status command before exporting again. An unchanged summary returns the same snapshot. To recover an earlier numbered file, supply `{"op":"read","digest":"PREVIOUS_DIGEST"}` on stdin using the next snapshot’s `parent`. Reading history leaves the current digest alone. Never overwrite a numbered file.

The receiving operator verifies the Git remote, author and file, pulls with fast-forward only, selects the matching observer ledger as `DB`, and sets `file` to the next relative path. Read each numbered file in order, beginning at `handoffs/00000001.json`.

```sh
state=$(pnpm -s gtm --db "$DB" prospect-sync "$PRODUCT")
base=$(printf '%s' "$state" | jq -c '.digest')
jq -ce --argjson base "$base" '{op:"import", base:$base, reviewer:"observer", snapshot:.}' "$TEAM/$file" |
  pnpm -s gtm --db "$DB" prospect-sync "$PRODUCT" -
```

Read `prospect-sync PRODUCT` to see the last reviewed update, its observation time, segment decisions by opaque key, company and signal counts, hold flags and the next decision. No imported decision grants permission or enrolls a contact. A later brief revision can leave `briefMatches` false. Review the changed materials separately. The digest checks continuity. Authenticate the Git source separately. Reject hand-edited merges or conflicting histories. Resolve missing versions against the dispatcher's original Git history. A copy or move of a designated dispatch ledger blocks operation until the original file is restored. Keep one secure, authoritative ledger in place. This handoff is a one-way progress report. A collaborator with an observation should return it for the dispatcher's review through the team's existing private project workflow.

### Second review of implementation boundaries

The independent source review followed old drafts, new decisions, delivery evidence, subscriber withdrawals and copied databases across the engine, CLI, MCP and console. These findings describe the implementation at review time. Use the final tests to distinguish repairs from items that still need verification.

| Priority | Finding and required regression |
| --- | --- |
| High | Employer verification fell back to a first-party page even for a conflicting corporate mailbox. Refuse mismatched work domains and restrict personal-address exceptions to evidence on the correct employer site. Reuse the existing public-employer rules to reject shared services, consumer mail and restricted domains. |
| High | Generic contact messages and direct comments could miss a disabled audience or excluded company. Apply the same active-company and buyer checks at preview, review and release. Preserve the distinct route for replies to matched conversations. |
| High | Social checks used exact contact IDs. Review linked identities, open follow-ups, earlier attempts and unresolved conversations before another interaction. Verify both social-to-mail and mail-to-social order and cross-project aliases in one local ledger. |
| High | The prospecting inbox omitted ambiguous Gmail records held separately for manual review. Reconcile these with current delivery fingerprints. Show unanswered messages, uncertain attempts and missing or stale coverage in both local and shared status before another wave. |
| High | Releasing an unused account after an Instantly scan could leave permanent stale coverage. Retire clean scans on release and hold an account with incomplete or unreviewed evidence. Test account-ID reuse and wrong-sender refusal. Unmatched evidence needs a reviewed resolution that never invents delivery credit or removes an opt-out. |
| High | Erasing someone contacted before enrollment could erase the only known employer link. Preserve an anonymous employer reference so a campaign change, contact deletion or delayed response cannot reopen a cold approach. |
| Medium | Shared status initially omitted inbox reviews and pending social receipts. A copied dispatch ledger could still skip or recover older social items. Check role at every mutation boundary and before emulator access. |
| Boundary | A private Git import is a checkpoint, with one designated dispatch ledger per shared project. It cannot coordinate two independently initialized dispatch ledgers. A simulation never establishes live account permissions, vendor behavior or audience eligibility. |

## VibeStack development

Use Node 26 and pnpm 10.24.0. All five workspaces that run the CLI use [VibeStack 0.7.2](https://github.com/SlopDotCash/vibestack/releases/tag/v0.7.2). The root also pins Studio to that release. The doctor command checks for Dafny 4.11, the Quint evaluator and Chromium and installs missing tools.

```sh
pnpm install --frozen-lockfile --strict-peer-dependencies
pnpm exec vibestack doctor --install
pnpm check --frozen
pnpm dev
```

Start at [spec/index.md](spec/index.md). The app and engine write their models in checked English. VibeStack compiles the `rules` blocks into Quint for simulation, proofs and code generation. The [Vite patch](patches/vibelang-vite@0.0.16.patch) hands module text to the compiler as a file, because `vibelang-vite` 0.0.16 can hang on macOS when it pipes a large module. Keep it with the workspace lockfile and remove it once a release includes the fix.

VibeStack 0.7.2 includes [the QA selection fix](https://github.com/SlopDotCash/vibestack/pull/502). A story citation above a VibeLang module covers every test in that file. After upgrading, run `pnpm exec vibestack qa run --all --no-cache` and check the trace for a passing automated journey on every story.

The CLI now pins Vite 8.3.8 in the catalog. The [workspace overrides](pnpm-workspace.yaml) resolve Vite and its peers to [8.3.8](https://github.com/advisories/GHSA-p4f5-76q4-ffq7), Quint’s tar to 8.1.12 and ts-morph’s minimatch to 11.0.22. Keep these overrides until the next compatible release resolves patched versions on its own. Verify with `pnpm exec vite --version`, `pnpm audit` and a strict frozen install.

A cold engine test run can exceed the checker’s 60-minute CPU limit. In that case, run the complete suites separately as CI does. The frozen check still verifies specs, proofs, citations, browser exploration and review records.

```sh
export VITEST_MAX_WORKERS=2 VIBESTACK_QA_TIMEOUT_MS=1800000
pnpm exec vibestack qa run --changed
pnpm exec spec tasks typecheck test test:browser test:deploy
pnpm check --frozen --skip-tests
pnpm lint
```

Inspect `pnpm exec vibestack qa trace --json` for missing links or stale results. The [CI workflow](.github/workflows/check.yml) checks frozen reviews and requires a passing automated journey for every story. Commit the review lock only when the checker records a reviewed change.

`pnpm dev` serves VibeStack Studio on http://localhost:4321 and the app on http://localhost:5173 (or the next free ports), and opens Studio in the browser. Use Studio to read and edit the stories, rules and state machines in `spec/`.

## Workspace commands

| Command | Does |
| --- | --- |
| `pnpm dev` | Writes `gen/`, runs the app and Vibestack Studio, and opens Studio in the browser; a saved spec change, or a saved `packages/design-system/tokens.json`, reaches the running app without a rebuild |
| `pnpm start` | Runs the app alone; Studio's app preview runs it |
| `pnpm cli device` | Serves the app on the local network with hot reload and prints a QR code: open it on a phone on the same Wi-Fi. Anyone on that network can read the project's files through it while it runs. `--ios` opens it at `localhost` in the iOS Simulator, and `--android` sends an Android emulator (or a phone over USB) a VIEW intent for it through `adb reverse`, booting one when none runs; run it again with either flag while it serves to open that device on the same server, and add `--host 127.0.0.1` to keep it off the network, which starts a server of its own when the running one serves the network. In a simulator and an emulator, which is where this was checked, a saved `.tsx` edit or design token changes the page in place and keeps what was typed. A saved `.vibe` edit changes it without a reload and keeps what was typed and where focus was too, while the machine's state comes from the new layer, which `stored` keeps in the browser. An Android phone attached over USB reaches it at `localhost` through `adb reverse` without a flag, a saved spec regenerates `gen/` while it serves, and `--https` serves it with a self-signed certificate, for what a phone's browser allows only on a secure page: Android Chrome opens it from its warning, and Safari in the iOS Simulator only once it trusts the certificate (`xcrun simctl keychain booted add-root-cert .cache/device-tls/cert.pem`); `--ios` and `--android` refuse it, since `localhost` is already secure |
| `pnpm dev:cf` | Runs the app locally inside Cloudflare `workerd` via Alchemy (`alchemy dev`) |
| `pnpm run deploy` / `pnpm deploy:plan` | Deploys or previews Cloudflare infrastructure via `pnpm cli deploy`; it needs `run`, since `deploy` is also a command of pnpm's own |
| `pnpm test:deploy` | Verifies the built app inside offline local `workerd` |
| `pnpm studio` | Runs Vibestack Studio alone |
| `pnpm cli <command>` | Runs project CLI subcommands (`pnpm cli --help` lists commands; pass `--json` for structured output) |
| `pnpm check` | Runs the full verification pipeline: model, simulation, proofs, types, tests, traces, explore, review |
| `pnpm gen` | Generates TypeScript, Effect adapters, and React hooks from `spec/` |
| `pnpm accept` | With `"signOff": true` in `vibestack.json`, records reviewed rules in `spec/lock.json`; otherwise `pnpm check` records them |
| `pnpm new <name>` | Scaffolds a new spec area |
| `pnpm quick` | Fast local check: typecheck, unit tests, and lint |
| `pnpm verify` | Builds the workspace, checks types, runs the tests including browser and offline workerd checks, then verifies the spec and lint |
| `pnpm exec vibestack upgrade --dry-run` | Previews updates to the CLI, Studio and managed files. Follow the [release preflight](https://github.com/SlopDotCash/vibestack/releases/tag/v0.7.2) before upgrading |
| `pnpm exec vibestack doctor` | Checks Node, pnpm, Dafny, Quint, Chromium, and skill links; `--install` installs what is missing |

## Layout

| Path | Role |
| --- | --- |
| `spec/` | Stories and checked English rules compiled to Quint (`spec/index.md` is the entry point) |
| `alchemy.run.ts` | Alchemy v2 Cloudflare deployment stack and post-deploy verification |
| `apps/app/` | React + VibeLang workspace browser wired to `spec/app/` |
| `apps/cli/` | Project CLI (`pnpm cli <command>`) for verification, inspection, and operational subcommands |
| `packages/engine/` | Agent assignments, ledger, provider adapters, CLI and end-to-end journeys |
| `packages/emulators/` | AutoGTM rehearsal scenarios, shared emulator pin and service registry |
| `.agents/skills/` | Agent skills, including the `autogtm` operator and the `cua` computer-use guides |
| `packages/engine/fixtures/` | Runnable launch, motion, target and video inputs |
| `packages/engine/tools/` | OAuth refresh helper and the optional self-hosted companion services (`oss-gtm-stack.compose.yml`) |
| `packages/engine/data/` | Channel contracts, operator guides, skills and research sources |
| `packages/design-system/` | Design tokens (`tokens.json`) and generated CSS theme |
