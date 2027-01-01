---
name: 08-gtm-content
description: Run AutoGTM v2's multi-platform Content Studio when the `content` module is enabled. Plan weekly editorial calendars, draft link-free Main Posts + First Reply proof splits, run live Claims linting, maintain Standing Answers (mirrored to Homou Knowledge), and harvest high-fit engagers back into `gtm_signals`.
---

# Step 08 — Multi-Platform Content Studio & Engager Loop (`08-gtm-content`)

**Primary Tool:** `gtm_content` (`gtm content ...`)  
**Native Homou Companion:** `homou_contacts`, `homou_knowledge_files`  
**Module Tier:** Toggleable (`content`; switch on with `gtm setup modules.enable --module content`)

## When to Use
- Planning and drafting weekly posts, threads, launch kits, technical teardowns, articles, or short-video scripts for X, LinkedIn, Bluesky, Reddit, Hacker News, YouTube, TikTok, Instagram, Telegram, or newsletters.
- Turning live `hook` signals (`05-gtm-signals`), AEO gaps (`02-gtm-markets`), and real inbox objections (`07-gtm-inbox`) into public proof.
- Keeping verified Standing Answers (`FAQ*`), and bringing high-fit commenters back into the CRM.

> **A blog post or landing page for the website is not a post.** It is found by search, so it is written, checked and followed until Google has it in [`10-gtm-seo`](../10-gtm-seo/SKILL.md) (`gtm seo page.upsert`, `seo` module). Announce it here once it is live: the insight in the Main Post, its address in the First Reply.

## Inputs & Prerequisites
- The Claims Register (if `claims` is ON) and an explicit `account_handle` per brand (strict brand firewall — never cross-post a sister brand's claims!).
- Pictures, clips and decks stay as files (`~/.autogtm/blobs/<sha256>`), never in SQLite or Git. `gtm content` has no field for them: name the file when you show the draft.

> **Does your Homou have a page Posts (tool `homou_posts`)?** Then put the posts there: people look at that page, and it does not show what `gtm content` saved. The Homou that the README installs has no such page yet.

## Step-by-Step Workflow

### 1. Plan the Week (Mon–Sun Pillar Mix)
Build a repeatable mix per `(account_handle, platform)` from real evidence (zero generic AI engagement-bait):
- **35% Proof & Technical Teardowns:** Real benchmarks, architecture diagrams, before/after customer workflows, shipped metrics (`say` claims).
- **25% Buyer Pain & Switching Insights:** Concrete `hook` signals from Reddit/HN/GitHub/sales calls naming the real cost of the status quo.
- **25% Shipped Milestones & Build-in-Public:** Concise release notes, live demos, and changelogs.
- **15% Community & AEO Standing Answers:** Direct answers to recurring buyer questions (`FAQ*`) that also improve LLM citation recall (`02-gtm-markets`).

Rebalance weekly from what you measured: clicks, qualified replies, and engagers promoted to the CRM, not vanity impressions. AutoGTM has no field for these numbers; show them when you propose the new mix.

### 2. Link-Free Main Post + First Reply
- **X / LinkedIn / Bluesky:** Keep external URLs **out of `body_md` (Main Post)**. It carries the complete insight on its own; the demo URL, repo, benchmark, or signup CTA goes into **`first_reply_md`**.
- **Links to the own website** carry `utm_source`, `utm_medium` and `utm_campaign`. When a post has one without them, the answer to `upsert` lists it under `unlabelledLinks` with a `suggested` address (the platform as source, `social` as medium, the pipeline as campaign). Use that address in the First Reply.
- **Reddit / Hacker News:** Zero promotional tone; lead with primary technical details, reproducible data, and transparent disclosure.
- **Short Video / Newsletter:** Hook (first 3 seconds / subject line) → concrete proof → single clear takeaway.
- Readers see the text exactly as you save it: no claim codes like `S1` in it. AutoGTM recognizes a claim by its wording and lists it under `lint.citations`.

### 3. Claims Check & a Person's Yes (`armed: false`, `autoSend: false`)
- Every `upsert` is checked against `dont_say` and `requires_review` (`ir`/`legal`/`founder`). A `blocked` post goes back to `draft` until its text is clean.
- **Never publish autonomously.** A finished post waits as `pending_approval` for a person's explicit OK. AutoGTM approves nothing and publishes nothing: a post cannot be set to `approved`. Set `scheduled` or `published` only after a person did it.

### 4. Standing Answers & Engagers → `gtm_signals`
- **`standing.upsert`:** Keep approved, concise answers (`FAQ1`, `FAQ2`, ...) to recurring questions, and copy them into Homou Knowledge (`homou_knowledge_files`), so that inbox replies (`07-gtm-inbox`) and Homou's Ask AI say the same. Take new or sensitive questions to the owner instead of improvising.
- **`engager.promote`:** Look through commenters, quote-posters, and inbound DMers of published posts. It saves a high-fit one as a signal (`kind: "content_engager"`, `lane: "opening"`), once per post, and refuses suppressed handles. From there go on with `04-gtm-enrichment` and `06-gtm-outreach`.

## Commands

No `gtm` command, but a clone of AutoGTM? Write `pnpm gtm` there instead of `gtm`.

```sh
# 1. Calendar by pipeline, platform, or status
gtm content list --workspace-id <slug> --pipeline-slug gpu-sales --platform x --status pending_approval

# 2. Save a post (--platform x|linkedin|reddit|hn|bluesky|youtube|newsletter, --format post|thread|article|script)
gtm content upsert --workspace-id <slug> \
  --pipeline-slug gpu-sales \
  --account-handle "@alphacompute" \
  --platform x \
  --format post \
  --topic-pillar benchmarks \
  --title "48-Hour Bare-Metal Turnup Breakdown" \
  --body-md "Most AI infra teams wait 3 weeks for bare-metal H200s because brokers resell oversubscribed pools. Here is the exact 48-hour turnup breakdown from real single-tenant clusters." \
  --first-reply-md "Full benchmark methodology + live availability: https://alpha-compute.example/benchmarks" \
  --status pending_approval

# 3. Standing Answers
gtm content standing.upsert --workspace-id <slug> \
  --code FAQ1 \
  --category architecture \
  --text "We deploy dedicated single-tenant bare-metal nodes with isolated VLANs and hardware attestation."
gtm content standing.list --workspace-id <slug>

# 4. Save a high-fit commenter as a signal
gtm content engager.promote --workspace-id <slug> \
  --pipeline-slug gpu-sales \
  --handle "@gpu_architect" \
  --content-id <content_id> \
  --summary "Asked about 128x H200 private VLAN peering on benchmark thread"
```

As a tool call every flag is an input with `_` for `-`: `gtm_content` `{"op": "list", "workspace_id": "<slug>", "platform": "x"}`.

## Next Skill Handoff
- **Promoted engagers:** [`05-gtm-signals`](../05-gtm-signals/SKILL.md), or [`04-gtm-enrichment`](../04-gtm-enrichment/SKILL.md) → [`06-gtm-outreach`](../06-gtm-outreach/SKILL.md).
- **Public replies & DMs needing triage:** [`07-gtm-inbox`](../07-gtm-inbox/SKILL.md).
