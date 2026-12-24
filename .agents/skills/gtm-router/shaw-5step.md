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

- Map 1–3 distinct decision makers per account using `gtm_enrich` / `prospecting`.
- Verify email syntax/MX (`verify-email` / `check-domain`) and honor every global suppression or employer-wide fence.
- Keep research-only CRM contacts in **People → Contacts** with holds visible; enrichment never grants permission to send.

## Step 4 — Tailor per-segment short copy + 24h warm touch

- Write 2–3 short variants (`Copy A` / `Copy B`) tied directly to the segment's trigger signal — plain language, zero fluff, one clear ask.
- Stage an optional 24-hour warm social touch (`follow` / `like`) via `gtm_waves` where permitted.
- Queue every draft into `gtm_approval_queue` so non-dev stakeholders can review in Clean HQ **Today** (`Approve` / `Skip` / `Copy`).

## Step 5 — Pace waves, fence stops, track deals

- Respect the 7-day company wave window and 14-day person cooldown in `gtm_waves`.
- Any human reply pauses the company wave (`paused_replied`); any `STOP` or bounce fences the entire company domain immediately (`fenced_stopped` / `fenced_bounced`).
- Route positive replies in **Replies & Triage** and move active conversations into **People → Deals Pipeline** (`Research` → `Contacted / Qualified` → `Meeting / Proposal` → `Won / Lost`) with an explicit next follow-up date (`nextOn`).

## Safety invariants

- Always `armed: false`, `autoSend: false`, `liveSends: 0`.
- Human approval in Clean HQ or CLI is mandatory before every external send.
