# Shaw's 5-Step Segment Outbound Playbook

Run outbound one sharp segment at a time. Never blast a generic list across mixed personas.

## Step 1 — Define and lock one segment

- Write down the exact segment: buying role, concrete pain, verifiable proof, single ask, and disqualifier.
- Record it with `prospecting PRODUCT -` (`op: "segment"`, then human `op: "decide"` -> `focused`) or confirm the segment in `gtm_projects`.
- Every claim in draft copy must cite a verified source from the project brief.

## Step 2 — Collect intent signals before scraping cold lists

- Pull high-intent accounts first with `gtm_signals` (`competitor_engagement`, `hiring_spike`, `job_change`, `funding_event`, `social_post`, `luma_event`, `reddit_hn_thread`, `pixel_repeat`).
- Rank by composite `relevance + authority + intent` (`hot` / `warm` / `watch`) and drop excluded or suppressed domains immediately.
- Only use paid company discovery (`apollo-companies`) after checking free intent signals and reviewing exact credit cost.

## Step 3 — Verify decision makers and clear holds

- Map 1–3 distinct decision makers per account using `gtm_enrich` (free-first waterfall: `target-list` -> `public-bundle` -> optional `$0 pattern-mx` -> optional `apollo` gap-fill only; write-to-empty-fields by default; ATL/BTL `lineLevel` tagging) or `prospecting`.
- Verify email syntax/MX (`verify-email` / `check-domain`), run the Pre-Send List Quality & Deliverability Watch gate (`gtm_outbound_scorecard`), and honor every global suppression or employer-wide fence.
- Keep research-only CRM contacts in **People → Contacts** with holds visible; enrichment never grants permission to send.

## Step 4 — Tailor per-segment short copy + 24h warm touch

- Choose between `segment_3line` (default Shaw 3-line plain-English cohort copy) and trigger-backed `reply_method_4step` (see [Reply Method & Outbound Scorecard](./reply-method.md)) and lint drafts (`<75–100w`, 1–4 word subjects, zero flattery/calendar links on Touch #1) via `gtm_outbound_scorecard` op `lint-copy`.
- Stage an optional 24-hour warm social touch (`follow` / `like`) via `gtm_waves` where permitted.
- Queue every draft into `gtm_approval_queue` so non-dev stakeholders can review in Clean HQ **Today** (`Approve` / `Skip` / `Copy`).

## Step 5 — Pace waves, fence stops, track deals

- Respect the 7-day company wave window and 14-day person cooldown in `gtm_waves` (`single_touch` default; opt in to `cadenceMode: "kiss_3touch"` for same-thread Day +3/+7/+14 bumps).
- Any live human reply on ANY channel in `gtm_triage` auto-pauses the active company wave (`paused_replied`) while OOO auto-replies (`ooo_away`) leave the wave active and surface `oooResumeHint`; any `STOP` or bounce fences the entire company domain immediately (`fenced_stopped` / `fenced_bounced`).
- Enforce Deliverability Watch circuit-breakers (`gtm_outbound_scorecard`: pause recommended at `>=5%` bounce, `>=1.5%` STOP, DNS regression, or exceeded warm mailbox daily cap) and compare variants in `gtm_gepa_evolve`.
- Route positive replies and B2B playbooks (`referral_handover`, `timing_deferral`, `incumbent_tool`, `send_more_info`) in **Replies & Triage** and move active conversations into **People → Deals Pipeline** (`Research` → `Contacted / Qualified` → `Meeting / Proposal` → `Won / Lost`) with an explicit next follow-up date (`nextOn`).

## Safety invariants

- Always `armed: false`, `autoSend: false`, `liveSends: 0`.
- Human approval in Clean HQ or CLI is mandatory before every external send.
