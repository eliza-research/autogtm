---
name: 06-gtm-outreach
description: Draft, lint, pace, and stage multichannel outreach using Reply Method 4-step & 3-line segment cold copy templates, KISS 3-touch cadence, Homou mailbox deliverability warmup & SPF/DKIM/DMARC gates (`homou_mailboxes`), Claims + Active-Market + Lease gating (`canStageToHomou`), and human-gated staging into Homou `/review` (`always_ask`, `armed: false`, `autoSend: false`).
---

# Step 06 — Outreach Copy, Deliverability Gates & Human Approval Queue (`06-gtm-outreach`)

**Primary Tool:** `gtm_outreach` (`gtm outreach ...`) + native Homou MCP (`homou_approvals`, `homou_automations`, `homou_mailboxes`, `homou_locks_blocklist`)  
**Module Tier:** Core (`claims` linting activates when `claims` is ON; DO Claim Leases activate when `sync` is ON)

> **Homou Execution + AutoGTM Safety Gate (`canStageToHomou`):** Homou executes **Automations** (multi-mailbox Gmail OAuth, SPF/DKIM/DMARC deliverability diagnostics, warmup ramps, bounce auto-pause, A/B cold-email runs) and the human `/review` inbox (`outboundMode: "always_ask"`). AutoGTM enforces **Active-Segment Guard + Sticky Global `STOP` + Claims Truth Guard + Contact Claim Lease (`canStageToHomou`)** BEFORE pushing clean drafts into Homou's `/api/ai/approvals` via `gtm outreach draft.stage_homou`. Any `blocked` / `paused_gate` draft stays strictly locked inside `~/.autogtm/gtm.sqlite` and NEVER enters Homou! (Hierarchy: **Project → Pipeline → Segment → Automation** — never call PMF wedges "Campaigns".)

## When to Use
- Turning `ready` contacts (from `04-gtm-enrichment`) and `hot`/`warm` trigger signals (from `05-gtm-signals`) into crisp multichannel drafts (Email, SMS, LinkedIn, X, Telegram, Reddit).
- Running deliverability health checks via `homou_mailboxes` before starting a wave.
- Running Claims Register linting, and checking length, links and footer yourself, before presenting drafts to a human in Homou `/review`.

## Inputs & Prerequisites
- Contacts with `readiness: "ready"`, verified channel addresses (zero `inferred_only` emails), and zero `suppressions` hits.
- Target **Segment** has `status: "active"` (`02-gtm-markets` / Homou `/segments`).
- **If `sync` module is ON:** Acquire Contact Claim Lease (`contact:<id>`) via `09-gtm-sync` before staging/dispatching.

## Step-by-Step Workflow

### 1. Pre-Send Deliverability & DNS Gate via Homou `homou_mailboxes`
Before staging or sending a wave, verify sender health:
- **DNS Verification:** Run `homou_mailboxes` (`check_mailbox`) to verify **SPF**, **DKIM**, and **DMARC** are green on every active sending mailbox.
- **Warmup & Daily Ramp Caps:**
  - `needs_login`: `0/day` (blocked until re-authenticated)
  - `warm` (weeks 1–3): `<= 15/day` per mailbox
  - `ready` (warmed, clean DNS): `<= 40/day` per mailbox (spread with randomized gaps via Homou sending settings)
- **Deliverability Circuit Breakers:**
  - Hard bounce rate: **`< 5%`** hard stop (`watch` warning at `2%`).
  - `STOP` / complaint rate: **`< 1.5%`** hard stop (`watch` warning at `0.5%`).
- **Wave & Cooldown Hygiene:** Respect a **7-day company wave window** (never pitch 3 colleagues on the same day unless intentionally multi-threading) and **14-day person cooldown** after a finished sequence.

### 2. Draft Concise Mobile-First Copy (2 Proven Templates)
Target **`<= 75` words** (hard mobile ceiling **`<= 100` words** excluding STOP footer). Track `copy_variant` (`A` / `B`) for measurable comparison.

**Template A — `reply_method_4step` (Preferred whenever a verified `signal_id` exists):**
1. **Subject (`1–4` lowercase words):** Buyer's internal vocabulary (e.g., `h200 cluster queue` — NEVER `"A x B"`, `"Quick question!"`, or fake `Re:`).
2. **Trigger → Problem (1–2 sentences):** Cite the exact verified signal factually and name the operational friction (zero cheesy flattery like *"hope this finds you well"* or *"impressed by your journey"*).
3. **Peer Proof (1 sentence):** One brief-backed metric citing a verified `say` claim (`S1`, `S2`) with zero unverified superlatives.
4. **Low-Friction Interest CTA (1 line):** Ask for interest or offer a 2-minute artifact (*"Worth a 2-min capacity sheet?"*) — **NEVER drop a calendar booking link (`calendly` / `cal.com`) on Touch #1!**
5. **Opt-Out Footer:** `Reply STOP to opt out.`

**Template B — `segment_3line` (Default for clean ICP cohorts without a 1:1 trigger):**
1. **Line 1 (Context):** Greeting + sharp segment-specific bottleneck.
2. **Line 2 (Proof):** One concrete verified claim (`S1`) showing how peers solved it.
3. **Line 3 (CTA):** Single low-friction question + mandatory `Reply STOP to opt out.`

**Value-First Play (Highest Reply Rate):** Lead with a real PR fix, broken funnel teardown, benchmark diff, or security finding directly in Touch #1 — zero pitch until they reply.

### 3. Pace Optional KISS 3-Touch Cadence
- Default is `cadence_mode: "single_touch"`.
- Opt in to `cadence_mode: "kiss_3touch"` (or Homou `homou_automations` multi-step email **Automation**) for same-thread `Re:` follow-ups:
  - **Day 0 (Touch 1):** Trigger + proof + low-friction CTA.
  - **Day +3 (Touch 2 — `Re:` same thread):** 1–2 line concrete nudge (never *"just bumping this"* or *"circling back"*).
  - **Day +7 (Touch 3 — `Re:` same thread):** Fresh proof point, mini-teardown, or alternate angle.
  - **Day +14 (Optional Touch 4):** Graceful close-the-loop breakup leaving the door open.

### 4. Enforce Claims + Active-Market + STOP + Lease Gate (`canStageToHomou`)
Before staging into Homou `/review`:
- `gtm outreach draft.stage` does not check word count, calendar links or the STOP footer; check those yourself. It verifies: (a) recipient is NOT in `suppressions`, (b) segment is `active`, and (c) every `dont_say` regex + `requires_review` gate in `claims` passes.
- Any `dont_say` violation locks the draft in `~/.autogtm/gtm.sqlite` (`lint_status: "blocked"`, `status: "paused_gate"`) and **refuses staging to Homou**.
- `gtm outreach draft.stage_homou` enforces the `canStageToHomou` guard, refuses drafts that are held, skipped or expired and channels other than email and sms, and pushes clean drafts to Homou `POST /api/ai/approvals` (`tool: "send_email"` or `"send_sms"`), where a person says yes under **For review**. Before that it hands Homou every `STOP` it does not have yet and reads the contact there. When either fails, or the contact is stopped or has another address, nothing is staged. The draft needs a `contact_id` that Homou knows. When somebody opts out while Homou takes the text, it is taken back at once.

### 5. Zero Autonomous Sends (`armed: false`, `autoSend: false`, `always_ask`)
- **AutoGTM approves nothing.** The only yes is the one a person gives in Homou under **For review**; an approval an older version saved no longer counts. `homou_call` refuses `POST /api/messages`.
- Personal API Tokens created by `gtm homou bootstrap` enforce `outboundMode: "always_ask"` at Homou's HTTP boundary (`403 approval_required` on self-approval or direct send!).
- Every draft is for exactly one contact, address, number or handle; `Kim Lee` or two numbers are refused. An edited draft stays on hold (`onHold` says why) when the person is stopped or a reply may be an opt-out.
- Editing, holding or skipping a staged draft withdraws it from Homou's review first, and fails if Homou cannot be reached. When a teammate's computer staged it, the answer carries `stillInHomou: true`: their copy takes the text back at its next `gtm sync pull`.

## Exact CLI / MCP Tool Calls

```sh
# 1. Stage a Claims-linted draft locally (pending_approval or paused_gate if blocked)
pnpm gtm outreach draft.stage --workspace-id <slug> \
  --pipeline-slug gpu-sales \
  --segment-id <active_segment_id> \
  --contact-id <contact_id> \
  --signal-id <signal_id> \
  --channel email \
  --cadence-mode kiss_3touch \
  --copy-variant A \
  --subject "h200 cluster queue" \
  --body "Dana — saw Acme is hiring 3 GPU infra engineers citing AWS waits. We provision dedicated bare-metal H200 clusters in under 48 hours (S1). Worth a 2-min capacity sheet?\n\nReply STOP to opt out."

# 2. Inspect queue & edit if needed (editing takes a staged text back from Homou)
pnpm gtm outreach draft.list --workspace-id <slug> --pipeline-slug gpu-sales --status pending_approval
pnpm gtm outreach draft.edit --workspace-id <slug> --id <draft_id> --body "..."

# 3. Stage clean draft into Homou /review approval queue (enforces canStageToHomou!)
pnpm gtm outreach draft.stage_homou --workspace-id <slug> --id <draft_id> --owner-id "alice@alphacompute"

# 4. Take a draft out of the queue
pnpm gtm outreach draft.hold --workspace-id <slug> --id <draft_id>
pnpm gtm outreach draft.skip --workspace-id <slug> --id <draft_id>

# 5. Full dispatch safety preflight (armed as the project says, a person's yes in Homou, STOP, active market, Claims, Lease)
pnpm gtm outreach dispatch.check --workspace-id <slug> --id <draft_id> --owner-id "alice@alphacompute"
```

**MCP Equivalent (`gtm_outreach` + `homou_approvals` / `homou_mailboxes`):**
- `{"op": "draft.stage", "workspace_id": "<slug>", "pipeline_slug": "gpu-sales", "segment_id": "...", "contact_id": "...", "channel": "email", "subject": "...", "body": "...", "cadence_mode": "kiss_3touch"}`
- `{"op": "draft.stage_homou", "workspace_id": "<slug>", "id": "<draft_id>", "owner_id": "..."}`
- `{"op": "draft.list" | "draft.edit" | "draft.hold" | "draft.skip" | "dispatch.check", "workspace_id": "<slug>", ...}`

## Verification & Exit Criteria
- [ ] Homou mailbox SPF/DKIM/DMARC checks and bounce/STOP circuit breakers are green (`bounce < 5%`, `STOP < 1.5%`).
- [ ] Every draft passes word-count (`<= 100` words), zero Touch-1 calendar link, STOP footer, Active-Market, and Claims lint rules.
- [ ] Zero `blocked` drafts entered Homou `/api/ai/approvals` (kept safely in `~/.autogtm/gtm.sqlite` `paused_gate`).
- [ ] Zero messages were approved or sent autonomously (`armed: false`, `autoSend: false`, Homou `always_ask`).
- [ ] On synced workspaces, every staged/dispatched contact held an unexpired Contact Claim Lease (`fencing_token`).

## Next Skill Handoff
- Proceed to [`07-gtm-inbox`](../07-gtm-inbox/SKILL.md) to triage inbound Email/SMS/Call/social replies, enforce Live Reply vs. OOO wave guards, and mirror sticky `STOP` fences to Homou `blocklist`.
