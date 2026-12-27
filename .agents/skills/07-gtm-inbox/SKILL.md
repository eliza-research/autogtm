---
name: 07-gtm-inbox
description: Sync and triage multichannel replies across Email, LinkedIn, X, Telegram, Reddit, and GitHub in one unified Unibox. Enforce the Live Reply vs. OOO wave guard, apply sticky global STOP fences instantly, draft Claims-safe responses, and advance pipeline entries.
---

# Step 07 — Unified Multichannel Inbox & Pipeline Triage (`07-gtm-inbox`)

**Primary Tool:** `gtm_inbox` (`gtm inbox ...`) + native Homou MCP (`homou_inbox`, `homou_locks_blocklist`, `homou_approvals`)  
**Module Tier:** Core (Always On — Homou owns unified Email/SMS/Call/Widget conversations, OOO deferral, and live-reply company stops; AutoGTM owns non-email social DM triage, Claims-guarded reply staging, and the cross-venture SHA-256 `suppressions` G-Set mirrored to every Homou profile's `/api/blocklist`)

## When to Use
- Start of every daily standup (clear STOPs and live human replies before any new outreach!).
- After dispatching outreach waves (`06-gtm-outreach`) to reconcile delivery receipts, bounces, OOO auto-responders, and real human replies.
- Advancing active conversations (`pipeline_entries`) through qualification, discovery, proposal/interview, and closed-won/lost stages.

## Inputs & Prerequisites
- Connected local mail/channel adapters (Gmail/Outlook OAuth, IMAP/SMTP, Unipile, or manual log import) stored strictly in OS Keychain / `_sync(local_sender)`.
- Active `outreach_drafts` and `pipeline_entries` in local SQLite.

## Step-by-Step Workflow

### 1. Sync Multichannel Inbound Messages & Receipts
Pull latest messages and delivery events (`sent`, `delivered`, `bounce`, `reply`, `stop`, `ooo_away`) into append-only `messages`:
- Filter automated security/mail-scanner clicks (`>= 10 min` bot filter) so metrics stay honest.
- Reconcile scheduled/staged drafts against actual transport receipts — never assume a draft was delivered without a receipt; flag ambiguous sends as holds for the operator.

### 2. Classify Every Inbound Message into Exact Triage Buckets
Assign one canonical `triage_bucket` and execute its deterministic side effect:
- **`stop` / `unsubscribe`:** IMMEDIATELY write SHA-256 digest to the Grow-Only **`suppressions`** G-Set (email + domain/handle per policy), set `contacts.restriction = 'do_not_contact'`, `readiness = 'fenced'`, cancel all pending drafts for that org, and set `thread_status = 'closed_stop'`.
- **`bounce` (hard):** Fence email in `suppressions` (`reason: 'bounce_hard'`), mark `email_status = 'bounced'`, update deliverability bounce rate, and pause wave if breaker trips (`>= 5%`).
- **`ooo_away` (OOO Guard):** **NEVER pause the company wave.** Extract `ooo_resume_on` (`YYYY-MM-DD`), defer the next touch for that contact until after return, and mark `thread_status = 'snoozed'`.
- **Live Human Replies (`positive`, `referral`, `timing`, `incumbent`, `more_info`, `price`, `trust`):** **IMMEDIATELY pause all remaining touches in that organization's active wave** (`paused_replied`) across ALL channels so colleagues are never cold-emailed mid-conversation! Set `thread_status = 'needs_reply'` (or `'hot'` for `positive`/`referral`).

### 3. Draft Claims-Safe Suggested Replies (Zero Autonomous Sends)
For every `needs_reply` / `hot` thread:
- Pull canonical org context, active pipeline stage, and matching Standing Answers (`claims` polarity `standing_answer`).
- Draft a concise, human-toned response matching the bucket playbook:
  - `positive` → propose 2 concrete times or send the promised asset directly.
  - `referral` → thank the referrer, create/link the referred contact in `gtm_crm`, draft warm intro citing the referrer by name.
  - `timing` → acknowledge cleanly, set `pipeline_entries.next_action_on` to the requested month/date, snooze thread.
  - `incumbent` / `more_info` / `price` / `trust` → answer directly with brief-backed proof (zero pushy sales jargon).
- Lint against active `dont_say` rules (if `claims` is ON) and queue in `outreach_drafts` (`status: "pending_approval"`) for human OK.

### 4. Advance Pipeline Entries & Set Next Action Date
Update `pipeline_entries` (`gtm_crm`) for every active human conversation:
- Move `stage` forward (respecting any declarative `entry_gates`), set explicit `next_step` and `next_action_on` (`YYYY-MM-DD`), or record `closed_at` + `close_reason` on won/lost outcomes.

## Exact CLI / MCP Tool Calls

```sh
# 1. List threads needing human attention (optionally filtered by track or thread_status)
pnpm gtm inbox list --workspace-id <slug> --thread-status hot
pnpm gtm inbox list --workspace-id <slug> --pipeline-slug gpu-sales

# 2. Ingest a live human reply (automatically pauses org wave & marks contact replied)
pnpm gtm inbox ingest --workspace-id <slug> \
  --from-addr "dana@acme-ai.io" \
  --channel email \
  --subject "Re: H200 cluster wait" \
  --body-text "Interested — send the benchmark sheet and let us chat Tuesday."

# 3. Ingest an OOO auto-reply (defers next touch to ooo_resume_on WITHOUT pausing org wave)
pnpm gtm inbox ingest --workspace-id <slug> \
  --from-addr "marcus@modalmesh.dev" \
  --channel email \
  --subject "Automatic reply: Out of office" \
  --body-text "Out of office and returning on 2027-01-05."

# 4. Write an irreversible sticky global STOP suppression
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

**MCP Equivalent (`gtm_inbox`):**
- `{"op": "list", "workspace_id": "<slug>", "pipeline_slug": "gpu-sales", "thread_status": "hot"}`
- `{"op": "ingest", "workspace_id": "<slug>", "from_addr": "...", "channel": "email", "subject": "...", "body_text": "...", "reply_kind": "LiveReply|OooAway|StopSignal"}`
- `{"op": "reply.stage", "workspace_id": "<slug>", "thread_key": "...", "pipeline_slug": "gpu-sales", "body": "..."}`
- `{"op": "stop.add", "workspace_id": "<slug>", "target": "...", "kind": "email|domain|handle|phone", "reason": "stop|unsubscribe|bounce_hard|do_not_contact|gdpr_forget|competitor_conflict"}`

## Verification & Exit Criteria
- [ ] Every `stop` / `unsubscribe` / hard `bounce` is persisted in the Grow-Only `suppressions` G-Set and all pending drafts for that target are cancelled.
- [ ] Every live human reply paused its org's active outreach wave; every `ooo_away` left the wave active and recorded `ooo_resume_on`.
- [ ] Every `hot` / `needs_reply` thread has either a human-queued reply draft or an explicit owner hold.
- [ ] Every active conversation's `pipeline_entries` row has an up-to-date `stage`, `next_step`, and `next_action_on`.

## Next Skill Handoff
- **Reviewing queued reply drafts:** Hand off to [`06-gtm-outreach`](../06-gtm-outreach/SKILL.md) (`queue` / `approve` / `dispatch`).
- **Turning recurring buyer questions into public content (if `content` module is enabled):** Hand off to [`08-gtm-content`](../08-gtm-content/SKILL.md).
- **Updating weekly conversion metrics / bets (if `scoreboard` is enabled):** Hand off to [`02-gtm-markets`](../02-gtm-markets/SKILL.md).
