---
name: 06-gtm-outreach
description: Draft, lint, pace, and stage multichannel outreach using Reply Method 4-step & 3-line segment cold copy templates, KISS 3-touch cadence, Homou mailbox deliverability warmup & SPF/DKIM/DMARC gates (`homou_mailboxes`), Claims + Active-Market + Lease gating (`canStageToHomou`), and human-gated staging into Homou `/review` (`always_ask`, `armed: false`, `autoSend: false`).
---

# Step 06 — Outreach Copy, Deliverability Gates & Human Approval Queue (`06-gtm-outreach`)

**Primary Tool:** `gtm_outreach` (`gtm outreach ...`)  
**Native Homou Companion:** `homou_approvals`, `homou_automations`, `homou_mailboxes`, `homou_locks_blocklist`  
**Module Tier:** Core (Claims are checked when `claims` is ON; Claim Leases are needed when `sync` is ON)

> **Who does what:** AutoGTM drafts, checks and stages. Homou sends, and only what a person approved there under **For review** (`/review`). AutoGTM approves nothing and sends nothing. On LinkedIn, X and the other sites Homou sends nothing either: it shows a card, and a person sends the text there and says so (step 5).

## When to Use
- Turning `ready` contacts (`04-gtm-enrichment`) and `hot`/`warm` trigger signals (`05-gtm-signals`) into drafts for Email, SMS, LinkedIn, X, Telegram, or Reddit.
- Checking sender health before a wave.
- Putting checked drafts in front of a person in Homou.

## Inputs & Prerequisites
- Contacts with `readiness: "ready"`: a published or vendor-verified address (never a guess, never one without a status) and no `suppressions` hit.
- A target **Segment** with `status: "active"` (`02-gtm-markets`), on a pipeline that is not paused.
- **If `sync` is ON:** a Contact Claim Lease (`contact:<id>`) from `09-gtm-sync` before staging.

## Step-by-Step Workflow

### 1. Check Sender Health With `homou_mailboxes`
Before you stage a wave:
- **DNS:** `{"op": "list"}` shows the mailboxes; `{"op": "check_dns", "id": "<mailbox_id>"}` must show **SPF**, **DKIM**, and **DMARC** green for every mailbox that sends.
- **Daily caps per mailbox:** `needs_login`: `0/day` until it is signed in again; `warm` (weeks 1–3): `<= 15/day`; `ready` (warmed, clean DNS): `<= 40/day`, spread out with Homou's sending settings.
- **Stop the wave** at a hard bounce rate of **`5%`** (warning at `2%`) or a `STOP`/complaint rate of **`1.5%`** (warning at `0.5%`).
- **Cooldown:** One wave per company in **7 days** (never pitch 3 colleagues on the same day unless intentionally multi-threading), and **14 days** without contact for a person after a finished sequence.

These are upper limits. Where the owner of a project set stricter ones, for example one person per company a week, those win.

### 2. Draft Concise Mobile-First Copy (2 Templates)
Target **`<= 75` words** (hard ceiling **`<= 100` words** without the footer). Set `copy_variant` (`A` / `B`) to compare two texts.

**Template A — `reply_method_4step` (Preferred whenever a verified `signal_id` exists):**
1. **Subject (`1–4` lowercase words):** Buyer's internal vocabulary (e.g., `h200 cluster queue` — NEVER `"A x B"`, `"Quick question!"`, or fake `Re:`).
2. **Trigger → Problem (1–2 sentences):** Cite the exact verified signal factually and name the operational friction (zero cheesy flattery like *"hope this finds you well"* or *"impressed by your journey"*).
3. **Peer Proof (1 sentence):** One metric from a verified `say` claim, with zero unverified superlatives.
4. **Low-Friction Interest CTA (1 line):** Ask for interest or offer a 2-minute artifact (*"Worth a 2-min capacity sheet?"*) — **NEVER drop a calendar booking link (`calendly` / `cal.com`) on Touch #1!**
5. **Footer:** `Reply STOP to opt out.` and the sender's postal address (see below).

**Template B — `segment_3line` (Default for clean ICP cohorts without a 1:1 trigger):**
1. **Line 1 (Context):** Greeting + sharp segment-specific bottleneck.
2. **Line 2 (Proof):** One concrete verified claim showing how peers solved it.
3. **Line 3 (CTA):** Single low-friction question + the mandatory footer: `Reply STOP to opt out.` and the sender's postal address.

**Value-First Play:** Lead with a real PR fix, broken funnel teardown, benchmark diff, or security finding directly in Touch #1 — zero pitch until they reply.

**The person reads the text exactly as you save it.** Never put a claim code like `S1` into it, and write real line breaks (`$'...\n...'` in the shell). AutoGTM recognizes a claim by its wording and lists it under `lint.citations`; when the one you used is missing there, use the claim's own words, so that its `requires_review` holds the draft too.

### 3. Pace Optional KISS 3-Touch Cadence
- Default is `cadence_mode: "single_touch"`.
- Opt in to `cadence_mode: "kiss_3touch"` (or a Homou `homou_automations` multi-step email **Automation**) for same-thread `Re:` follow-ups:
  - **Day 0 (Touch 1):** Trigger + proof + low-friction CTA.
  - **Day +3 (Touch 2 — `Re:` same thread):** 1–2 line concrete nudge (never *"just bumping this"* or *"circling back"*).
  - **Day +7 (Touch 3 — `Re:` same thread):** Fresh proof point, mini-teardown, or alternate angle.
  - **Day +14 (Optional Touch 4):** Graceful close-the-loop breakup leaving the door open.

### 4. Draft, Then Stage to Homou (`canStageToHomou`)
- **`draft.stage`** saves a draft for exactly one contact, address, number or handle; `Kim Lee` or two numbers are refused. It refuses a person in `suppressions`, one whose last reply may be an opt-out, or may come from somebody under 18, and that nobody has read yet, a segment that is not `active`, and a paused pipeline. Read `notes` in the answer: without a `segment_id` nobody checked the segments that are off, and somebody at that company may still wait for an answer. It does **not** check word count, calendar links or the STOP footer; check those yourself.
- **Claims:** A `dont_say` hit locks the draft (`lint_status: "blocked"`, `status: "paused_gate"`), and it never enters Homou. A claim that needs review holds it back as well.
- **`draft.stage_homou`** puts a clean email or sms draft into Homou under **For review**. The draft needs a `contact_id` that Homou knows. A draft for another site becomes a card (step 5); any other channel, such as GitHub, is sent by hand. It refuses drafts that are held, skipped or expired (`draft.edit` gives another week), and an email to a guess, to somebody without an address in Homou or to a contact with open holds (the answer to their reply still goes out). An address a person typed into Homou may be written to. A draft with `scheduled_for` (in ms) goes to Homou with that time. Before staging it hands Homou every `STOP` it does not have yet and reads the contact there: when either fails, or the contact is stopped or has another address, nothing is staged. When somebody opts out while Homou takes the text, it is taken back at once.
- **Taken back by itself:** A text that waits in Homou is put on hold when its segment is switched off, its pipeline paused, its wording forbidden, its address turns out to be a guess, or it has expired. That happens at the next `today`, staging, reply, `STOP` or contact save; `today` names the reason.
- **Editing, holding or skipping** a staged draft takes it back from Homou first, and fails if Homou cannot be reached. An edited draft stays on hold (`onHold` says why) when the person is stopped or a reply of theirs still has to be read. When a teammate's computer staged it, the answer carries `stillInHomou: true`: their copy takes the text back at its next `gtm sync pull`. A card is different: see step 5.

### 5. Messages on Other Sites Are Cards a Person Sends
For `channel` `linkedin`, `x`, `instagram`, `facebook`, `threads`, `bluesky`, `tiktok`, `reddit`, `telegram`, `whatsapp` or `discord`, `draft.stage_homou` puts a card into Homou under **For review**. A person copies the text, sends it on the site and presses **I sent it**, or **Skip**. Say it that way: the text waits for them, nothing was sent.
- **`message_kind`**: `connect`, `message`, `story` or `comment`. Left out it is a message, and `connect` for the first one to somebody on LinkedIn (200 characters at most there, and few free notes a month). Which of the two is settled when the draft is staged, so of two drafts written together only the first one staged asks to connect. A `comment` needs `post_url`, the address of the post. `draft.edit` changes the kind until the draft is staged. Homou says when a site has no such kind.
- **The page** is the one saved on the contact (`linkedin_url`, `x_handle`, or what a person typed into Homou), else the draft's `recipient_handle`. A draft that names another page is refused. Without any, the person is asked for it on the card. A page or post that a person corrected on the card stays there when you edit the text.
- **The checks are the same** as for an email: STOP on every channel, segment, pipeline, Claims, lease, expiry, and open holds other than those about the email address. A card shows up at once, so a draft with `scheduled_for` is staged on that day, not before.
- **What became of it** comes with the next `today`: `sent`, `skipped` or `expired`. `sent` only means that a person said so, and the draft then has the text and the page or post that were on the card, which they may have changed. It counts once they can no longer take it back, usually about ten seconds later; until then `draft.edit`, `draft.hold` and `draft.skip` ask you to try again.
- **`draft.edit`** changes the text on the card while it waits. When a check stops the new text, `cardUnchanged` says that the card still has the earlier one.
- **No program can take a card away or press its buttons.** After `draft.hold`, `draft.skip`, a STOP, a hold saved on the contact or a check that no longer passes, the answer names the card that still waits (`note`, `pressSkip`, or a warning in `today`). Tell the person to press **Skip** in Homou, and never say that it was taken back. Once Homou has a STOP, it takes no **I sent it** for that person.
- **How many a day** are usual for each site is Homou's to say, on the card. Set no limit of your own.
- A Homou without cards answers that it is too old. The draft stays as it was; update Homou, then stage it again.

### 6. Zero Autonomous Sends (`armed: false`, `autoSend: false`, `always_ask`)
- The only yes is the one a **person** gives in Homou under **For review**. Never call `homou_approvals` `approve` yourself; an approval an older version saved no longer counts.
- `homou_call` refuses `POST /api/messages` and everything about a card but a new one (`POST /api/social`, with the same checks; the same request again finds the card that waits), and tokens from `gtm homou bootstrap` always ask first (`403 approval_required`). That answer means wait; never look for a way around it.

### 7. The Footer and the Links
- **Postal address.** A commercial email names a postal address of its sender and says how to opt out; US law (CAN-SPAM) asks for both. Ask the owner for the address and save it once: `gtm setup footer.set --postal-address "..."`. From then on `draft.stage` refuses a cold email that lacks the address or the opt-out line, and one that already waits in Homou is taken back at the next `today`. Until it is saved, the answer says under `footer` that nobody checked. An answer to somebody who wrote needs no footer. AutoGTM adds nothing to a text: write the footer into the body.
- **Other regions.** The address and the opt-out line are the US rule. Before a Segment in another region goes `active`, check what applies there (GDPR and ePrivacy in the EU and UK, CASL in Canada) and write the result on the `email-footer` card. This is not legal advice; when in doubt, the owner asks a lawyer.
- **Links to the own website** carry `utm_source`, `utm_medium` and `utm_campaign`, so that Analytics can tell an email from a post. When a draft has such a link without them, the answer lists it under `unlabelledLinks` with a `suggested` address: the channel as source, `email`, `sms` or `social` as medium, the pipeline as campaign. Nothing is refused for this; put the suggested address into the text with `draft.edit`. It works once the project has its website (`--domain` at init, or `gtm seo site.set`).

## Commands

No `gtm` command, but a clone of AutoGTM? Write `pnpm gtm` there instead of `gtm`.

```sh
# 0. Save the sender's postal address once (only on the owner's word)
pnpm gtm setup footer.set --workspace-id alpha-compute --postal-address "Alpha Compute Inc., 12 Main St, Springfield, IL 62701"

# 1. Save a draft on this computer (pending_approval, or paused_gate when a claim blocks it)
gtm outreach draft.stage --workspace-id <slug> \
  --pipeline-slug gpu-sales \
  --segment-id <active_segment_id> \
  --contact-id <contact_id> \
  --signal-id <signal_id> \
  --channel email \
  --cadence-mode kiss_3touch \
  --copy-variant A \
  --subject "h200 cluster queue" \
  --body $'Dana, saw Acme is hiring 3 GPU infra engineers citing AWS waits. We provision dedicated bare-metal H200 clusters in under 48 hours. Worth a 2-min capacity sheet?\n\nReply STOP to opt out.'

# 2. Look at the queue & edit
gtm outreach draft.list --workspace-id <slug> --pipeline-slug gpu-sales --status pending_approval
gtm outreach draft.edit --workspace-id <slug> --id <draft_id> --body "..."

# 3. Put a clean draft into Homou's For review
gtm outreach draft.stage_homou --workspace-id <slug> --id <draft_id> --owner-id alice

# 4. A message on another site: the same two steps, then a person sends it by hand
gtm outreach draft.stage --workspace-id <slug> --contact-id <contact_id> \
  --channel linkedin --message-kind connect \
  --body "Dana, saw Acme is hiring for GPU infra. We help teams skip the cluster wait. Open to connecting?"
gtm outreach draft.stage_homou --workspace-id <slug> --id <draft_id>

# 5. Take a draft out of the queue (a card also needs a person who presses Skip in Homou)
gtm outreach draft.hold --workspace-id <slug> --id <draft_id>
gtm outreach draft.skip --workspace-id <slug> --id <draft_id>

# 6. See what still stands in the way of sending (armed, a person's yes, STOP, market, Claims, Lease)
gtm outreach dispatch.check --workspace-id <slug> --id <draft_id> --owner-id alice
```

As a tool call every flag is an input with `_` for `-`: `gtm_outreach` `{"op": "draft.stage_homou", "workspace_id": "<slug>", "id": "<draft_id>", "owner_id": "alice"}`.

## Next Skill Handoff
- [`07-gtm-inbox`](../07-gtm-inbox/SKILL.md) to read the replies and record every `STOP`.
