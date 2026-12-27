---
name: 08-gtm-content
description: Run AutoGTM v2's multi-platform Content Studio when the `content` module is enabled. Plan weekly editorial calendars, draft link-free Main Posts + First Reply proof splits, run live Claims linting, maintain Standing Answers (mirrored to Homou Knowledge), and harvest high-fit engagers back into `gtm_signals`.
---

# Step 08 — Multi-Platform Content Studio & Engager Loop (`08-gtm-content`)

**Primary Tool:** `gtm_content` (`gtm content ...`) + native Homou MCP (`homou_contacts`, `homou_knowledge_files`)  
**Module Tier:** Toggleable (`content` module — owned cleanly by AutoGTM's `~/.autogtm/gtm.sqlite` sidecar since Homou intentionally leaves out social/content publishing; Standing Answers mirror into Homou Knowledge and high-fit engagers promote directly into `gtm_signals` + Homou contacts)

## When to Use
- Planning and drafting weekly organic posts, threads, launch kits, technical teardowns, articles, or short-video scripts across X, LinkedIn, Bluesky, Reddit, Hacker News, YouTube, TikTok, Instagram, Telegram, or newsletters.
- Turning live `hook` signals (`05-gtm-signals`), AEO gaps (`02-gtm-markets`), and real inbox objections (`07-gtm-inbox`) into high-trust public proof.
- Maintaining verified Standing Answers (`FAQ*`) for public Q&A and harvesting high-fit commenters/DMers back into the CRM pipeline.

## Inputs & Prerequisites
- `content` module enabled (`gtm setup modules.enable --module content`).
- Active `claims` register (if `claims` module is ON) and explicit brand `account_handle`s (strict brand firewall — never cross-post sister-brand claims!).
- Media assets (screenshots, demo clips, diagrams, decks) referenced by content-addressed SHA-256 hash (`~/.autogtm/blobs/<sha256>` / R2) — never dump binary media into SQLite.

## Step-by-Step Workflow

### 1. Plan the Weekly Editorial Calendar (Mon–Sun Pillar Mix)
Build a repeatable weekly mix per `(account_handle, platform)` grounded in real evidence (zero generic AI engagement-bait):
- **35% Proof & Technical Teardowns:** Real benchmarks, architecture diagrams, before/after customer workflows, shipped metrics (`say` claims `S*`).
- **25% Buyer Pain & Switching Insights:** Concrete `hook` signals from Reddit/HN/GitHub/sales calls naming the real cost of the status quo.
- **25% Shipped Milestones & Build-in-Public:** Concise release notes, live demos, and changelogs showing velocity.
- **15% Community & AEO Standing Answers:** Direct answers to recurring buyer questions (`FAQ*`) that also improve LLM citation recall (`02-gtm-markets`).

Rebalance pillar weights weekly from measured `metrics_json` (clicks, qualified replies, and engagers promoted to CRM — not vanity impressions).

### 2. Draft Using the Link-Free Main Post + First Reply Proof Split
Respect native platform distribution mechanics:
- **X / LinkedIn / Bluesky:** Keep external URLs **out of `body_md` (Main Post)** so feeds do not throttle reach. Deliver the complete standalone insight/proof in `body_md`, and put the verified demo URL, repo, benchmark, or signup CTA cleanly in **`first_reply_md`**.
- **Reddit / Hacker News:** Zero promotional tone; lead with primary technical details, reproducible data, and transparent disclosure.
- **Short Video / Newsletter:** Write hook (first 3 seconds / subject line) → concrete proof → single clear takeaway.
- Cite every factual claim in `claim_citations_json` and attach media via `media_artifact_sha256`.

### 3. Run Live Claims Linting & Human-Gated Approval (`armed: false`, `autoSend: false`)
- Every `gtm content upsert` runs active `dont_say` regexes and `requires_review` (`ir`/`legal`/`founder`) checks automatically.
- Any `lint_status: "blocked"` post cannot be approved, scheduled, or published until edited cleanly.
- **Never publish autonomously.** Stage finished posts in `status: "pending_approval"` for explicit human OK. AutoGTM approves nothing and publishes nothing: a post cannot be set to `approved`. Set `scheduled` or `published` only after a person did it.

### 4. Maintain Standing Answers & Harvest High-Fit Engagers → `gtm_signals`
- **Standing Answers (`standing.upsert`):** Store approved, concise answers (`FAQ1`, `FAQ2`, ...) for recurring comment-section questions, and mirror them into Homou Knowledge (`homou_knowledge_files`) so inbox replies (`07-gtm-inbox`) and Homou Ask AI share the exact same truth. Escalate novel or sensitive questions to the human owner instead of improvising.
- **Engager Harvesting (`engager.promote`):** Review commenters, quote-posters, and inbound DMers on published posts. Promote high-fit ICP engagers (suppressed handles are refused) into **`gtm_signals`** (`kind: "content_engager"`, `lane: "trigger"`) so they flow seamlessly into `04-gtm-enrichment` and `06-gtm-outreach`!

## Exact CLI / MCP Tool Calls

```sh
# 1. Inspect editorial calendar by pipeline, platform, or status
pnpm gtm content list --workspace-id <slug> --pipeline-slug gpu-sales --platform x

# 2. Draft a post using Main Post + First Reply proof split (auto-runs Claims lint!)
pnpm gtm content upsert --workspace-id <slug> \
  --pipeline-slug gpu-sales \
  --account-handle "@alphacompute" \
  --platform x \
  --format post \
  --topic-pillar benchmarks \
  --title "48-Hour Bare-Metal Turnup Breakdown" \
  --body-md "Most AI infra teams wait 3 weeks for bare-metal H200s because brokers resell oversubscribed pools. Here is the exact 48-hour turnup breakdown from real single-tenant clusters (S1)." \
  --first-reply-md "Full benchmark methodology + live availability: https://alphacompute.ai/benchmarks" \
  --status pending_approval

# 3. Maintain reusable Standing Answers (also mirror to Homou Knowledge!)
pnpm gtm content standing.upsert --workspace-id <slug> \
  --code FAQ1 \
  --category architecture \
  --text "We deploy dedicated single-tenant bare-metal nodes with isolated VLANs and hardware attestation."
pnpm gtm content standing.list --workspace-id <slug>

# 4. Promote a high-fit commenter/DM engager straight into gtm_signals
pnpm gtm content engager.promote --workspace-id <slug> \
  --pipeline-slug gpu-sales \
  --handle "@gpu_architect" \
  --content-id <content_id> \
  --summary "Asked about 128x H200 private VLAN peering on benchmark thread"
```

**MCP Equivalent (`gtm_content` + `homou_knowledge_files`):**
- `{"op": "list", "workspace_id": "<slug>", "pipeline_slug": "gpu-sales", "platform": "x", "status": "pending_approval"}`
- `{"op": "upsert", "workspace_id": "<slug>", "pipeline_slug": "gpu-sales", "account_handle": "...", "platform": "x|linkedin|reddit|hn|bluesky|youtube|newsletter", "format": "post|thread|article|script", "body_md": "...", "first_reply_md": "..."}`
- `{"op": "standing.upsert", "workspace_id": "<slug>", "code": "FAQ1", "text": "...", "category": "architecture"}`
- `{"op": "standing.list", "workspace_id": "<slug>"}`
- `{"op": "engager.promote", "workspace_id": "<slug>", "handle": "@...", "content_id": "...", "pipeline_slug": "gpu-sales", "summary": "..."}`

## Verification & Exit Criteria
- [ ] Every queued post passed live Claims linting (`lint_status != "blocked"`) and obeys brand account firewalls.
- [ ] Link-penalized feeds keep external URLs in `first_reply_md`, never `body_md`.
- [ ] Zero posts were approved or published without explicit human confirmation.
- [ ] Standing Answers are synced with Homou Knowledge and high-fit engagers are promoted into `gtm_signals` (deduplicated, suppression-checked).

## Next Skill Handoff
- **Promoted high-fit engagers:** Hand off to [`05-gtm-signals`](../05-gtm-signals/SKILL.md) (or [`04-gtm-enrichment`](../04-gtm-enrichment/SKILL.md) → [`06-gtm-outreach`](../06-gtm-outreach/SKILL.md)) to convert public interest into warm 1:1 conversations.
- **Public replies & DMs needing triage:** Hand off to [`07-gtm-inbox`](../07-gtm-inbox/SKILL.md).
