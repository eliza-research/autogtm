---
name: 07-gtm-inbox
description: Sync and triage multichannel replies across Homou Email/SMS/Calls + social DMs (LinkedIn, X, Telegram, Reddit, GitHub). Enforce the Live Reply vs. OOO return-date deferral guard, handle objections via Standing Answers, apply instant sticky global `STOP` fences mirrored to Homou `blocklist`, and advance pipeline deals.
---

# Step 07 — Unified Multichannel Inbox, OOO Guard & Sticky STOP Triage (`07-gtm-inbox`)

**Primary Tool:** `gtm_inbox` (`gtm inbox ...`)  
**Native Homou Companion:** `homou_inbox`, `homou_locks_blocklist`, `homou_approvals`, `homou_deals`, `homou_tasks_notes`  
**Module Tier:** Core (Always On)

> **Who does what:** Homou holds the Email, SMS and Call conversations. AutoGTM sorts replies, also from social DMs, checks the answers against the Claims, and keeps the `STOP` list that counts for every project and every connected Homou.

## When to Use
- **First thing in every daily standup**: `STOP` requests and live human replies come before new prospecting.
- After an outreach wave (`06-gtm-outreach`): hard bounces, out-of-office replies, and human answers on every channel.
- Moving live conversations forward (`homou_deals` / `gtm crm`).

## Inputs & Prerequisites
- Homou mailboxes/phone (`homou_mailboxes` / `homou_inbox`) and/or social DM channel logs.
- Claims Register & Standing Answers (`FAQ*`) from `02-gtm-markets` / `08-gtm-content`.

## Step-by-Step Workflow

### 1. Read What Came In, in This Order
Read Homou's threads (`homou_inbox`) and the social DMs (`gtm inbox list`), and save each new reply with `ingest`. Ignore clicks in the first 10 minutes: those are mail scanners.
1. **`stop` / `unsubscribe` / `bounce_hard`**: record it at once. A bounce comes from a mail server, so `ingest` refuses it: when the mail failed for good, stop the address that bounced with `stop.add --reason bounce_hard`.
2. **`positive` / `referral`**: `hot` human replies, answer within 2 hours.
3. **`timing` / `incumbent` / `more_info` / `price` / `trust`**: objections, see step 3.
4. **`ooo_away`**: only moves the date.

### 2. Live Reply vs. Out of Office vs. STOP
Formally verified in `spec/engine/index.md` (`classifyReply`):

| Reply | What `ingest` does | What to know |
| :--- | :--- | :--- |
| **`StopSignal`** (a reply that is just `stop` / `unsubscribe` / `opt out`, or asks for it: `remove me`, `I want to opt out`, `no more emails`, `stop these emails`, `leave me alone`, or one you file with `--triage-bucket stop`, `unsubscribe`, `opt_out`, `bounce_hard`, `do_not_contact`, `gdpr_forget` or `competitor_conflict`) | **`SuppressForever`**: writes the `STOP`, marks the person `do_not_contact` / `fenced`, takes back every open draft to them, closes the thread (`closed_stop`). | It never clears. Quoted text never records a STOP by itself. |
| **`LiveReply`** (any real human reply on any channel) | **`PauseWave`**: pauses ALL remaining touches for that **entire organization** on all channels, sets `replied` and `hot`, until an answer to it waits or is sent. | When the reply may be an opt-out (`not interested`, `don't email me, call me`, a subject like `Re: STOP`, words below a quote, also in an out-of-office reply) or may come from somebody under 18 (`I'm 15`, `this is my son's phone, he is 12`), the answer carries `checkStop`. Nothing can be drafted to that person until somebody has read it, and what waits for them in Homou is taken back, in every project. Record it with `stop.add`, also when the person is under 18, or clear it with `reply.read`. |
| **`OooAway`** (`out of office`, `automatic reply`, `away until`, `on vacation`, `returning on`) | **`DeferUntilResume`**: moves that contact's drafts to the return date, takes back those that already wait in Homou, and snoozes the thread. A draft planned for a later day stays as it is. **It NEVER pauses the company wave.** | Only a `YYYY-MM-DD` date in the text is read by itself. For `"returning Jan 12"` or `"back Monday"` pass `--ooo-resume-on YYYY-MM-DD`; `notDeferred` in the answer means that nothing was moved. |

`--reply-kind` (`LiveReply`, `OooAway` or `StopSignal`) is only needed when the text alone does not show what it is. No label lifts that hold: after reading the reply, clear it with `reply.read`.

### 3. Answer With Standing Answers (Zero Autonomous Sends)
Read the account's dossier (`04-gtm-enrichment`), the deal stage, and the matching Standing Answers (`FAQ*`), then draft a crisp human reply:
- **`positive`:** Answer their question directly + propose 2 specific time windows (or send the promised sheet/link immediately).
- **`referral`:** Thank the referrer in 1 line, save the referred person (`03-gtm-sourcing`), and draft a warm intro citing the referrer by name.
- **`timing`:** Acknowledge cleanly without pressure, set a Homou task for the month/date they named (step 5), and snooze the thread (`homou_inbox` `update_conversation` with `data: {"snoozedUntil": <ms>}`).
- **`incumbent`:** Respect their current tool; highlight ONLY the 1–2 concrete switching triggers where your proof differs materially.
- **`more_info`:** Send the concise, linkable proof (a `say` claim or Standing Answer) + 1 clarifying question.
- **`price`:** State transparent pricing bands or ROI framing straight from verified `say` / `standing_answer` claims — never invent discounts.
- **`trust` / security:** Cite verified architecture/security Standing Answers verbatim; flag any uncertified request for founder/legal review (`requires_review`) instead of guessing.

A staged reply is checked against the Claims and waits as `pending_approval`; stage it to Homou with `06-gtm-outreach`, where a person says yes. **It never sends itself.** An answer to somebody who wrote on LinkedIn, X or another site becomes a card that a person sends there by hand. What people wrote on a site is saved in Homou by a person as well; `ingest` keeps it here. The text goes out as you write it: no claim codes like `S1`, and a link instead of "attached", because a draft carries no files.

### 4. What a `STOP` Does
Any `gtm inbox stop.add` or `StopSignal`:
- Writes an irreversible SHA-256 code into `suppressions`, for every project on this computer.
- Puts addresses and domains on the never-email list of every connected Homou (`sticky: true`, which Homou refuses to delete), and switches on do not disturb for the person there, also when only a phone number or a handle is known. A Homou that was closed gets the missing ones on connect, on bootstrap, at `today` and before every staging.
- Marks the person `do_not_contact` in every project, and stops every other address saved for them. A number that somebody else here also has is left out, unless the STOP came from it. No tool call lifts that.
- Holds open drafts to that person in every project and takes them back from Homou's review. A card for another site cannot be taken back: `pressSkip` in the answer names the ones that still wait. Tell the person to press **Skip** in Homou. Homou takes no **I sent it** for somebody it knows is stopped. A STOP from the page or number a person typed on a card stops that contact too.
- Goes to the teammates of every project you share with your next `gtm sync push` (`09-gtm-sync`), like a hold on a reply that somebody has to read.

It works the other way too: do not disturb of any kind in Homou (texts, emails, calls or all) counts as a STOP here. AutoGTM reads it on connect, on bootstrap, at `today`, before every staging and when it drafts to that contact, and leaves the setting in Homou as it is until the person says STOP here.

STOPs from an older version are known as codes only. They count in the usual spellings, and `today` lists them until they are added again with `stop.add`. A reply that an older version only labelled as a `STOP` is recorded as one when this version first opens the database.

### 5. Move the Deal Forward
After every live conversation, write down three things:
- **Stage:** `gtm crm entry.set_stage` (also `won` or `lost`).
- **Next step and its date:** a Homou task, `homou_tasks_notes` `{"op": "create_task", "data": {"title": "...", "dueAt": <ms>, "opportunityId": "<deal_id>"}}`. A deal has no field for it.
- **Why a deal was lost:** `homou_deals` `{"op": "update", "id": "<deal_id>", "data": {"status": "lost", "lostReason": "..."}}`.

## Commands

No `gtm` command, but a clone of AutoGTM? Write `pnpm gtm` there instead of `gtm`.

```sh
# 1. Hot threads (also shows live Homou conversations when connected)
gtm inbox list --workspace-id <slug> --thread-status hot

# 2. Save a human reply (--channel email|sms|linkedin|x|telegram|reddit|github)
gtm inbox ingest --workspace-id <slug> \
  --from-addr "dana@acme.example" \
  --channel email \
  --subject "Re: h200 cluster queue" \
  --body-text "Interested — send the benchmark sheet and let us chat Tuesday."

# 3. Save an out-of-office reply
gtm inbox ingest --workspace-id <slug> \
  --from-addr "marcus@modalmesh.example" \
  --channel email \
  --subject "Automatic reply: Out of office" \
  --body-text "Out of office and returning on 2027-01-05."

# 4. Record a STOP nobody can undo (--kind email|domain|handle|phone,
#    --reason stop|unsubscribe|bounce_hard|do_not_contact|gdpr_forget|competitor_conflict)
gtm inbox stop.add --workspace-id <slug> \
  --target "optout@acme.example" \
  --kind email \
  --reason stop

# 5. Clear a reply that only looked like an opt-out, after reading it
gtm inbox reply.read --workspace-id <slug> --thread-key "email:dana@acme.example"

# 6. Draft an answer that waits for a person's yes
gtm inbox reply.stage --workspace-id <slug> \
  --thread-key "email:dana@acme.example" \
  --pipeline-slug gpu-sales \
  --body "Here is the benchmark sheet: https://alpha-compute.example/benchmarks. Free Tuesday at 10am or 2pm PT?"
```

As a tool call every flag is an input with `_` for `-`: `gtm_inbox` `{"op": "ingest", "workspace_id": "<slug>", "from_addr": "...", "channel": "linkedin", "body_text": "..."}`.

## Next Skill Handoff
- **Staging answers for a person's yes:** [`06-gtm-outreach`](../06-gtm-outreach/SKILL.md). Before that, every `hot` thread has an answer waiting for approval or an owner who holds it on purpose.
- **Turning recurring objections into public posts (if `content` is ON):** [`08-gtm-content`](../08-gtm-content/SKILL.md).
- **Updating the weekly scoreboard (if `scoreboard` is ON):** [`02-gtm-markets`](../02-gtm-markets/SKILL.md).
