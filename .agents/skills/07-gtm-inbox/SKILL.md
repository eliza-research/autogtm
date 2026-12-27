---
name: 07-gtm-inbox
description: Sync and triage multichannel replies across Homou Email/SMS/Calls + social DMs (LinkedIn, X, Telegram, Reddit, GitHub). Enforce the Live Reply vs. OOO return-date deferral guard, handle objections via Standing Answers, apply instant sticky global `STOP` fences mirrored to Homou `blocklist`, and advance pipeline deals.
---

# Step 07 — Unified Multichannel Inbox, OOO Guard & Sticky STOP Triage (`07-gtm-inbox`)

**Primary Tool:** `gtm_inbox` (`gtm inbox ...`) + native Homou MCP (`homou_inbox`, `homou_locks_blocklist`, `homou_approvals`, `homou_deals`)  
**Module Tier:** Core (Always On — Homou owns unified Email/SMS/Call/Widget conversations, OOO date parsing, and company-wide reply stops; AutoGTM owns social DM triage, Claims-safe reply staging, and the cross-venture SHA-256 `suppressions` G-Set mirrored to every Homou `blocklist`)

## When to Use
- **First thing in every daily standup** (always clear `STOP` requests and live human replies before net-new prospecting!).
- After dispatching outreach waves (`06-gtm-outreach`) to reconcile delivery receipts, hard bounces, out-of-office auto-replies, and human responses across Email, SMS, Calls, LinkedIn, X, Telegram, Reddit, and GitHub.
- Advancing active conversations (`homou_deals` / `gtm_crm`) and setting concrete `next_action_on` dates.

## Inputs & Prerequisites
- Connected Homou mailboxes/phone (`homou_mailboxes` / `homou_inbox`) and/or social DM channel logs.
- Active Claims Register & Standing Answers (`FAQ*`) from `02-gtm-markets` / `08-gtm-content`.

## Step-by-Step Workflow

### 1. Sync & Prioritize Multichannel Inbound Messages
Pull latest threads from Homou (`homou_inbox`) and non-email social DMs (`gtm inbox list`), filtering automated mail-scanner clicks (`>= 10 min` bot filter) and reconciling delivery receipts. Always triage in strict priority order:
1. **`stop` / `unsubscribe` / `bounce_hard`** (immediate compliance fence)
2. **`positive` / `referral`** (`hot` human replies — respond within 2 hours!)
3. **`timing` / `incumbent` / `more_info` / `price` / `trust`** (objection handling via Standing Answers)
4. **`ooo_away`** (automatic date deferral — zero manual noise)

### 2. Enforce the Live Reply vs. OOO Return-Date Deferral Guard
Formally verified in `spec/engine/index.md` (`classifyReply`):

| Reply Classification | Deterministic Wave Effect | Action |
| :--- | :--- | :--- |
| **`StopSignal`** (a reply that is just `stop` / `unsubscribe` / `opt out`, or asks for it: `remove me`, `unsubscribe me`, `stop emailing me`, `do not contact me`; quoted text is ignored) | **`SuppressForever`** — Irreversible global SHA-256 `suppressions` digest + Homou `blocklist` (`sticky: true`) | Set `restriction = 'do_not_contact'`, `readiness = 'fenced'`, cancel ALL pending drafts for target, close thread (`closed_stop`). Never clear! |
| **`LiveReply`** (any real human reply across any channel) | **`PauseWave`** — Immediately pauses ALL remaining automated touches for that **entire organization** across all channels! | Prevents awkward double-pitches to colleagues mid-conversation. Set `readiness = 'replied'` and `thread_status = 'hot'`. When the reply only mentions stopping, the answer carries `checkStop`: read it, and record a real opt-out with `stop.add`. |
| **`OooAway`** (`out of office`, `automatic reply`, `away until`, `on vacation`, `returning on`) | **`DeferUntilResume`** — **NEVER pauses the company wave!** | Only a `YYYY-MM-DD` date in the text is read by itself. For `"returning Jan 12"` or `"back Monday"` pass `--ooo-resume-on YYYY-MM-DD`. That contact's drafts move to that day and the thread is snoozed (`thread_status = 'snoozed'`). |

### 3. Handle Objections Using Claims-Safe Standing Answers (Zero Autonomous Sends)
Pull the account's pinned Homou dossier (`04-gtm-enrichment`), active deal stage, and matching Standing Answers (`FAQ*`), then draft a crisp human reply matched to the exact triage bucket:
- **`positive`:** Answer their question directly + propose 2 specific time windows (or send the promised sheet/link immediately).
- **`referral`:** Thank the referrer in 1 line, create/link the referred person in Homou (`homou_contacts`), and stage a warm intro citing the referrer by name.
- **`timing`:** Acknowledge cleanly without pressure, set a Homou Task / `next_action_on` for the requested month/date, and snooze the thread.
- **`incumbent`:** Respect their current tool; highlight ONLY the 1–2 concrete switching triggers where your proof (`S*`) differs materially.
- **`more_info`:** Send the concise, linkable proof artifact (`S*` / Standing Answer `FAQ*`) + 1 clarifying question.
- **`price`:** State transparent pricing bands or ROI framing straight from verified `say` / `standing_answer` claims — never invent discounts.
- **`trust` / security:** Cite verified architecture/security Standing Answers verbatim; flag any uncertified request for founder/legal review (`requires_review`) instead of guessing.

Every staged reply runs through the Claims Truth Guard (`dont_say` linter) and lands in `pending_approval` / Homou `/review` (`always_ask`) — **never auto-sends!**

### 4. Mirror Sticky Global `STOP` to Every Connected Homou & Sync Peers
Any `gtm inbox stop.add` or `StopSignal` ingest:
- Writes an immutable SHA-256 digest into `~/.autogtm/gtm.sqlite` `suppressions` (`scope = 'global'`).
- Immediately mirrors `{ digests: [digest], values: [...], reason, sticky: true }` to `POST /api/blocklist` of every Homou connected to a project (where `DELETE /api/blocklist/:id` refuses with `403 sticky_blocked`).
- Pauses open drafts to that person and withdraws them from Homou `/review`.
- Enqueues a `suppress` op for `ProjectSyncDO`. Teammates get it with your next `gtm sync push` and their next `pull` (`09-gtm-sync`).

### 5. Advance Pipeline Deals & Next Actions
Update the linked Homou Opportunity (`homou_deals` / `gtm crm entry.set_stage`) for every live conversation, recording exact `stage`, `next_step`, and `next_action_on` (or `won`/`lost` + `lostReason`).

## Exact CLI / MCP Tool Calls

```sh
# 1. List hot threads (also fetches live Homou conversations when connected)
pnpm gtm inbox list --workspace-id <slug> --thread-status hot
pnpm gtm inbox list --workspace-id <slug> --pipeline-slug gpu-sales

# 2. Ingest a live human reply (pauses entire org wave & marks contact replied)
pnpm gtm inbox ingest --workspace-id <slug> \
  --from-addr "dana@acme-ai.io" \
  --channel email \
  --subject "Re: h200 cluster queue" \
  --body-text "Interested — send the benchmark sheet and let us chat Tuesday."

# 3. Ingest an OOO auto-reply (defers next touch to return date WITHOUT pausing org wave)
pnpm gtm inbox ingest --workspace-id <slug> \
  --from-addr "marcus@modalmesh.dev" \
  --channel email \
  --subject "Automatic reply: Out of office" \
  --body-text "Out of office and returning on 2027-01-05."

# 4. Record an irreversible sticky global STOP (mirrors immediately to Homou /api/blocklist!)
pnpm gtm inbox stop.add --workspace-id <slug> \
  --target "optout@acme-ai.io" \
  --kind email \
  --reason stop

# 5. Stage a Claims-safe reply into the human approval queue (never auto-sends!)
pnpm gtm inbox reply.stage --workspace-id <slug> \
  --thread-key "email:dana@acme-ai.io" \
  --pipeline-slug gpu-sales \
  --body "Attached the benchmark sheet (S1). Free Tuesday at 10am or 2pm PT?"
```

**MCP Equivalent (`gtm_inbox` + `homou_inbox` / `homou_locks_blocklist`):**
- `{"op": "list", "workspace_id": "<slug>", "thread_status": "hot"}`
- `{"op": "ingest", "workspace_id": "<slug>", "from_addr": "...", "channel": "email|linkedin|x|telegram|reddit|github", "subject": "...", "body_text": "...", "reply_kind": "LiveReply|OooAway|StopSignal"}`
- `{"op": "reply.stage", "workspace_id": "<slug>", "thread_key": "...", "pipeline_slug": "gpu-sales", "body": "..."}`
- `{"op": "stop.add", "workspace_id": "<slug>", "target": "...", "kind": "email|domain|handle|phone", "reason": "stop|unsubscribe|bounce_hard|do_not_contact|gdpr_forget|competitor_conflict"}`

## Verification & Exit Criteria
- [ ] Every `stop`, `unsubscribe`, and hard `bounce` wrote a sticky SHA-256 digest to `suppressions`, mirrored to Homou `blocklist`, and cancelled all pending drafts for that target.
- [ ] Every live human reply paused its org's active wave; every `ooo_away` left the company wave active and deferred only that contact's touch to `ooo_resume_on`.
- [ ] Every `hot` / `needs_reply` thread has either a Claims-linted reply staged for human approval or an explicit owner hold.
- [ ] Active deals are updated with current stage, `next_step`, and `next_action_on`.

## Next Skill Handoff
- **Reviewing & staging queued replies:** Hand off to [`06-gtm-outreach`](../06-gtm-outreach/SKILL.md) (`draft.stage_homou` / Homou `/review`).
- **Turning recurring inbox objections into public posts (if `content` module is ON):** Hand off to [`08-gtm-content`](../08-gtm-content/SKILL.md).
- **Updating weekly conversion scoreboard (if `scoreboard` module is ON):** Hand off to [`02-gtm-markets`](../02-gtm-markets/SKILL.md).
