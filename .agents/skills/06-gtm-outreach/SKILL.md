---
name: 06-gtm-outreach
description: Draft, lint, pace, and queue multichannel outreach (`segment_3line` or trigger-backed `reply_method_4step`), manage KISS 3-touch waves, verify deliverability health, and operate AutoGTM's human-gated approval queue (`armed: false`, `autoSend: false`).
---

# Step 06 — Outreach Drafting, Linting & Human Approval Queue (`06-gtm-outreach`)

**Primary Tool:** `gtm_outreach` (`gtm outreach ...`) + native Homou MCP (`homou_approvals`, `homou_automations`, `homou_mailboxes`, `homou_locks_blocklist`)  
**Module Tier:** Core (`claims` linting activates when `claims` is ON; DO Claim Leases activate when `sync` is ON)

> **Homou Execution + AutoGTM Safety Gate (`canStageToHomou`):** Homou executes multi-mailbox Gmail OAuth, SPF/DKIM/DMARC checks, ramp-up, bounce auto-pause, A/B cold-email automations, and the human `/review` inbox. AutoGTM enforces **Claims Truth Guard + Active-Market Guard + Sticky Global `STOP` + Contact Claim Lease (`canStageToHomou`)** BEFORE staging clean drafts into Homou's `/api/ai/approvals` via `gtm outreach draft.stage_homou`! Any `blocked`/`paused_gate` draft stays strictly locked inside `~/.autogtm/gtm.sqlite` and NEVER enters Homou.

## When to Use
- Turning `ready` contacts (from `04-gtm-enrichment`) and `hot`/`warm` trigger signals (from `05-gtm-signals`) into crisp multichannel drafts (Email, LinkedIn, X, Telegram, Reddit, or CUA handoff).
- Running copy, mobile, and Claims Register linting before presenting drafts to a human.
- Managing the `Needs Your OK` approval queue, pacing 7-day company waves / KISS 3-touch follow-ups, and checking deliverability circuit breakers.

## Inputs & Prerequisites
- Contacts with `readiness: "ready"` and zero `suppressions` hits.
- Verified proof claims from `01-gtm-setup` / `02-gtm-markets`.
- **If `sync` module is enabled:** Check or acquire Contact/Org Claim Leases via `09-gtm-sync` before staging/dispatching live sends.

## Step-by-Step Workflow

### 1. Run Pre-Send Deliverability & Suppression Gate
Before drafting a batch, check mailbox & list hygiene:
- Confirm target contacts are NOT in `suppressions` and not inside an active 7-day company wave window or 14-day person cooldown.
- Check sender deliverability health:
  - DNS (SPF/DKIM/DMARC) green with zero regressions.
  - Circuit breakers green: **bounce < 5%** (`watch` at 2%), **STOP < 1.5%** (`watch` at 0.5%).
  - Mailbox ramp caps respected: `needs_login = 0/day`, `warm <= 15/day`, `ready <= 40/day`.

### 2. Choose Copy Mode & Draft Concise Mobile-First Copy
Pick the right copy structure per contact (track `copy_variant` `A`/`B` for GEPA comparison):
- **`reply_method_4step` (preferred when a verified `signal_id` exists):**
  1. **Subject (`1–4` words):** Anchored in the buyer's world (no `"A x B"`, no `"!"`, no hype).
  2. **Trigger → Problem:** State the verified signal factually and connect it to concrete operational tension (zero cheesy AI flattery like *"hope this finds you well"*).
  3. **Peer Proof:** One brief-backed sentence citing a verified claim (`claim_citations_json`).
  4. **Low-Friction CTA:** Ask for interest or a quick look — **never drop a calendar booking link on Touch #1**.
- **`segment_3line` (default when no account-specific signal exists):** Three plain-English lines — greeting → segment value prop + proof → low-friction interest CTA + mandatory opt-out/STOP footer.
- **Value-First Touch (high-conversion play):** Deliver a real PR/security/funnel finding or tailored teardown directly in the first message.

### 3. Pace Waves & Optional KISS 3-Touch Cadence
- Default is `cadence_mode: "single_touch"` (respecting 7-day company wave window and 14-day person cooldown).
- Opt in to `cadence_mode: "kiss_3touch"` for same-thread `Re:` follow-ups:
  - **Day 0:** Initial touch
  - **Day +3:** Crisp `Re:` nudge (never *"just checking in"*)
  - **Day +7:** Brief-backed proof/value bump
  - **Day +14 (optional Touch 4):** Graceful close-the-loop breakup

### 4. Run Deterministic Copy & Claims Linter
Lint every draft before queueing:
- Word count ceiling: target `<= 75` words, hard mobile ceiling `<= 100` words (excluding STOP footer).
- Zero Touch-1 calendar links (`calendly`, `cal.com`), zero banned corporate buzzwords, mandatory STOP footer on cold email.
- **If `claims` module is enabled:** Run all active `dont_say` regexes and `requires_review` (`ir`/`legal`) checks. Any `lint_status: "blocked"` draft **cannot be approved** until edited and re-linted cleanly.

### 5. Queue for Explicit Human Approval (`armed: false`, `autoSend: false`)
- Every draft lands in `status: "pending_approval"` with its `copy_sha256` hash.
- Present a tight summary to the human (or let them review in the Web UI `Today` queue): contact, channel, trigger, lint badge (`Pass ✓` / `Warn` / `Blocked`), and exact copy.
- **NEVER call `approve` or `dispatch` autonomously.** Only a human decision mints `approval_token_sig`. Any subsequent edit re-hashes `copy_sha256`, invalidating the signature and returning the draft to `pending_approval`.
- On dispatch of human-approved receipts: verify active DO Claim Lease (if `sync` is ON), check `suppressions` one final time, send via local transport adapter (or supervised CUA stop-before-click handoff), append immutable `messages(event_type='sent')`, and release the lease.

## Exact CLI / MCP Tool Calls

```sh
# 1. Stage a draft (enforces active market check, STOP fence & Claims lint -> status: pending_approval or paused_gate)
pnpm gtm outreach draft.stage --workspace-id <slug> \
  --pipeline-slug gpu-sales \
  --segment-id <active_segment_id> \
  --contact-id <contact_id> \
  --signal-id <signal_id> \
  --channel email \
  --cadence-mode kiss_3touch \
  --subject "H200 cluster wait" \
  --body "Dana — saw Acme is hiring 3 GPU infra engineers citing AWS waits. We provision dedicated bare-metal H200 clusters in under 48 hours (S1). Worth a 2-min capacity sheet?\n\nReply STOP to opt out."

# 2. Inspect the approval queue (optionally scoped by track or status)
pnpm gtm outreach draft.list --workspace-id <slug> --pipeline-slug gpu-sales --status pending_approval

# 3. Edit a draft (re-runs Claims lint and invalidates any previous approval signature)
pnpm gtm outreach draft.edit --workspace-id <slug> --id <draft_id> --body "..."

# 4. Stage a clean draft into Homou's /review approval queue (enforces canStageToHomou!)
pnpm gtm outreach draft.stage_homou --workspace-id <slug> --id <draft_id> --owner-id "alice@alphacompute"

# 5. Human-only actions (ONLY run on explicit human command!)
pnpm gtm outreach draft.approve --workspace-id <slug> --id <draft_id> --approved-by "alice@alphacompute"
pnpm gtm outreach draft.hold --workspace-id <slug> --id <draft_id>
pnpm gtm outreach draft.skip --workspace-id <slug> --id <draft_id>

# 6. Dispatch safety preflight check (verifies armed, autoSend=false, fresh sig, STOP fence, active market, Claims Guard & DO lease)
pnpm gtm outreach dispatch.check --workspace-id <slug> --id <draft_id> --owner-id "alice@alphacompute"
```

**MCP Equivalent (`gtm_outreach`):**
- `{"op": "draft.stage", "workspace_id": "<slug>", "pipeline_slug": "gpu-sales", "segment_id": "...", "contact_id": "...", "channel": "email", "subject": "...", "body": "...", "cadence_mode": "single_touch"}`
- `{"op": "draft.list", "workspace_id": "<slug>", "pipeline_slug": "gpu-sales", "status": "pending_approval"}`
- `{"op": "draft.edit", "workspace_id": "<slug>", "id": "<draft_id>", "subject": "...", "body": "..."}`
- `{"op": "draft.approve" | "draft.hold" | "draft.skip", "workspace_id": "<slug>", "id": "<draft_id>", "approved_by": "..."}` *(human-triggered only)*
- `{"op": "dispatch.check", "workspace_id": "<slug>", "id": "<draft_id>", "armed": false, "owner_id": "..."}`

## Verification & Exit Criteria
- [ ] Deliverability circuit breakers and DNS checks are green (`bounce < 5%`, `STOP < 1.5%`).
- [ ] Every queued draft passed mobile & Claims linting (`lint_status != "blocked"`) and cites verified claims.
- [ ] Zero drafts were approved or sent autonomously (`armed: false`, `autoSend: false`).
- [ ] If `sync` is ON, every dispatched draft held a valid `ProjectSyncDO` Contact Claim Lease (`fencing_token`).

## Next Skill Handoff
- Proceed to [`07-gtm-inbox`](../07-gtm-inbox/SKILL.md) to monitor, classify, and triage inbound replies, OOO bounces, and STOP requests across all channels.
