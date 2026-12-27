---
name: 08-gtm-content
description: Run AutoGTM v2's multi-platform Content Studio when the `content` module is enabled. Plan weekly editorial calendars, draft link-free Main Posts + First Reply proof splits, run live Claims linting, maintain Standing Answers, and harvest high-fit engagers back into `gtm_signals`.
---

# Step 08 — Content Studio & Engager Loop (`08-gtm-content`)

**Primary Tool:** `gtm_content` (`gtm content ...`) + native Homou MCP (`homou_contacts`, `homou_knowledge_files`)  
**Module Tier:** Toggleable (`content` module — owned exclusively by AutoGTM's `~/.autogtm/gtm.sqlite` sidecar since Homou intentionally leaves out social/content; Standing Answers mirror into Homou Knowledge and high-fit engagers promote into `gtm_signals` + Homou contacts)

## When to Use
- Planning and drafting weekly organic posts, threads, launch kits, articles, or short-video scripts across X, LinkedIn, Bluesky, Reddit, HN, YouTube, TikTok, Instagram, Telegram, or newsletters.
- Turning `hook` signals (from `05-gtm-signals`) and real inbox questions (from `07-gtm-inbox`) into high-trust public content.
- Capturing high-fit commenters, likers, and DM engagers and routing them back into `gtm_signals` and `gtm_crm`.

## Inputs & Prerequisites
- `content` module enabled in `project.json` (`gtm setup modules --enable content`).
- Active `claims` register (if `claims` module is enabled) and target `account_handle`s per brand (never cross-contaminate sister brands!).
- External media assets (images, demo clips, decks) are referenced by SHA-256 CAS hash (`~/.autogtm/blobs/` / R2) — AutoGTM core never runs local video editing/transcoding.

## Step-by-Step Workflow

### 1. Plan the Weekly Editorial Calendar & Topic Mix
Build a balanced Mon–Sun plan across configured `account_handle` + `platform` pairs:
- Ground ideas in real `hook` signals, shipped product milestones, customer/community questions, and AEO content gaps — zero generic filler.
- Rebalance `topic_pillar` weights weekly based on measured clicks, replies, and engagers converted to CRM (`metrics_json`).

### 2. Draft Using the Link-Free Main Post + First Reply Split
Optimize native distribution and proof:
- **`body_md` (Main Post):** Pure value, concrete proof, or sharp insight — keep external links out of the main post on link-penalizing feeds (X, LinkedIn).
- **`first_reply_md` (First Reply / Proof):** Put the verified demo link, benchmark URL, repo, or signup CTA cleanly in the first reply.
- Cite every factual claim in `claim_citations_json` and attach any external media via `media_artifact_sha256`.

### 3. Run Live Claims Lint & Queue for Human Approval
- Run `gtm content lint` (enforces all active `dont_say` rules, brand firewall checks, and `requires_review` gates).
- Any `lint_status: "blocked"` item cannot be approved or scheduled until fixed.
- Stage drafts in `status: "pending_approval"`. **Never publish autonomously (`armed: false`, `autoSend: false`).** Publishing or scheduling requires a human-signed `approval_token_sig` (and an active DO lease if `sync` is ON).

### 4. Maintain Standing Answers & Harvest Engagers → Signals
- Maintain approved **Standing Answers** (`claims` polarity `standing_answer`) for recurring comment-section questions; escalate novel/sensitive questions to the human owner instead of improvising.
- After posts go live, capture high-fit commenters, quote-posters, and inbound DMs with `gtm content engagers` — automatically piping qualified people into `05-gtm-signals` (`kind: "content_engager"`, `lane: "trigger"`) so they enter the canonical CRM loop.

## Exact CLI / MCP Tool Calls

```sh
# 1. List editorial calendar items (optionally filtered by track, platform, or status)
pnpm gtm content list --workspace-id <slug> --pipeline-slug gpu-sales --platform x

# 2. Upsert a post with Main Post + First Reply split (auto-runs Claims lint)
pnpm gtm content upsert --workspace-id <slug> \
  --pipeline-slug gpu-sales \
  --account-handle "@alphacompute" \
  --platform x \
  --format post \
  --topic-pillar benchmarks \
  --title "48-Hour Bare-Metal Turnup Breakdown" \
  --body-md "Most teams wait 3 weeks for bare-metal H200s because brokers resell oversubscribed pools. Here is our 48-hour provisioning breakdown from real cluster turnups." \
  --first-reply-md "Full benchmark methodology + live availability: https://alphacompute.ai/specs" \
  --status pending_approval

# 3. Manage Standing Answers (reusable FAQ claims)
pnpm gtm content standing.upsert --workspace-id <slug> --code FAQ1 --category architecture \
  --text "We deploy bare-metal single-tenant nodes with isolated VLANs and hardware attestation."
pnpm gtm content standing.list --workspace-id <slug>

# 4. Promote a high-fit engager directly into gtm_signals
pnpm gtm content engager.promote --workspace-id <slug> \
  --pipeline-slug gpu-sales \
  --handle "@gpu_architect" \
  --content-id <content_id> \
  --summary "Asked about 128x H200 private VLAN peering in X thread"
```

**MCP Equivalent (`gtm_content`):**
- `{"op": "list", "workspace_id": "<slug>", "pipeline_slug": "gpu-sales", "platform": "x", "status": "pending_approval"}`
- `{"op": "upsert", "workspace_id": "<slug>", "pipeline_slug": "gpu-sales", "account_handle": "...", "platform": "x|linkedin|...", "format": "post|thread|...", "body_md": "...", "first_reply_md": "..."}`
- `{"op": "standing.upsert", "workspace_id": "<slug>", "code": "FAQ1", "text": "...", "category": "faq"}`
- `{"op": "standing.list", "workspace_id": "<slug>"}`
- `{"op": "engager.promote", "workspace_id": "<slug>", "handle": "@...", "content_id": "...", "pipeline_slug": "gpu-sales"}`

## Verification & Exit Criteria
- [ ] Every scheduled or queued post passed Claims linting (`lint_status != "blocked"`) and stays strictly inside its brand's account firewall.
- [ ] Link-penalized feeds place external URLs in `first_reply_md`, not `body_md`.
- [ ] Zero posts were approved or published without explicit human confirmation.
- [ ] High-fit engagers from published posts are promoted cleanly into `signals` (deduplicated, suppression-checked).

## Next Skill Handoff
- **Promoted high-fit engagers:** Hand off to [`05-gtm-signals`](../05-gtm-signals/SKILL.md) (or [`04-gtm-enrichment`](../04-gtm-enrichment/SKILL.md) → [`06-gtm-outreach`](../06-gtm-outreach/SKILL.md)) to turn inbound engagement into warm 1:1 conversations.
- **Public replies / DMs needing triage:** Hand off to [`07-gtm-inbox`](../07-gtm-inbox/SKILL.md).
