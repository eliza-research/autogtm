# Reply Method, KISS Cadence & Outbound Scorecard Playbook

Use this playbook alongside [Shaw's 5-Step Segment Outbound](./shaw-5step.md) to run mobile-first cold outreach, same-thread follow-ups, multi-channel reply routing, and deliverability circuit-breakers with zero autonomous sends (`armed: false`, `autoSend: false`, `liveSends: 0`).

## 1. Dual Copy Modes (`segment_3line` vs `reply_method_4step`)

Keep both styles available and let `gtm_gepa_evolve` pit them head-to-head on real clicks, replies, and meetings (`minSample: 10`):

- **`segment_3line` (default — Shaw 3-line segment email):** Best for fast, controlled cohort sweeps where no account-specific live trigger exists yet. Three plain-English lines: greeting -> segment value prop -> low-friction interest CTA + STOP footer.
- **`reply_method_4step` (opt-in — trigger-backed accounts):** Best when a verified buying signal exists in `gtm_signals` (hiring spike, funding, job change, repeat clicks) paired with off-X pain evidence from `gtm_demand_check`. Structure:
  1. **Subject (1–4 words):** Anchored on the buyer's world or segment (zero `"A x B"`, zero `"!"`, zero pitch words).
  2. **Trigger -> Problem:** State the verified event factually and connect it directly to a plain-language operational tension (no cheesy AI flattery like *"hope this finds you well"* or *"saw you worked on"*).
  3. **Peer Proof:** Cite brief-backed capability or verified outcome in one concise sentence.
  4. **Low-Friction / Test-Drive CTA:** Ask for interest or a 2-minute walkthrough — never drop a calendar scheduling link on Touch #1.
  - If an account lacks a verified trigger, `reply_method_4step` automatically falls back to `segment_3line`.

## 2. Mobile-First Copy Linter (`gtm_outbound_scorecard` op `lint-copy`)

Lint drafts before human approval:

- **Word ceiling:** Target `<=75` words (hard mobile ceiling `<=100` words, excluding postal/STOP footer).
- **Subject:** `1–4` words, buyer-focused, zero hype punctuation.
- **Banned phrases:** AI flattery openers, corporate buzzwords (*"synergy"*, *"single source of truth"*, *"revolutionize"*), and touch-1 calendar links (`calendly`, `cal.com`).
- **Compliance & claims:** Mandatory STOP/opt-out footer plus exact project brief claims guardrails (e.g., never `"offline agent"` — always `"on-device agent"` and `"offline chat"`).

## 3. Opt-In KISS Same-Thread Follow-Ups (`gtm_waves`)

- Default remains `cadenceMode: "single_touch"` (1 touch per slot, 7-day company wave window).
- Opt in per company with `cadenceMode: "kiss_3touch"` (`maxTouches: 3` default, up to `4`):
  - **Day 0:** Initial touch (`initial`)
  - **Day +3:** Short same-thread `Re:` nudge (`nudge_bump`, zero *"just checking in"*)
  - **Day +7:** Brief-backed proof/value bump (`proof_value_bump`)
  - **Day +14 (optional `maxTouches: 4`):** Graceful close-the-loop (`breakup`)
- Every reply, STOP, or bounce halts follow-ups and fences/pauses the company immediately.

## 4. ATL vs BTL Multi-Threading & Cross-Channel Reply Playbooks

- `gtm_enrich` tags leads `lineLevel: "atl"` (Wave 1/2 executives & directors) or `"btl"` (Wave 3 hands-on champions/ICs), executes free stages first (`target-list` -> `public-bundle` -> `$0 pattern-mx` -> optional `apollo` gap-fill only), and writes only to empty fields by default (`overwriteExisting: false`).
- Logging a live human reply in `gtm_triage` across ANY channel (`email`, `linkedin`, `x`, `discord`, `telegram`, `github`) auto-pauses the matching active company wave (`paused_replied`) so colleagues are never emailed mid-conversation.
- **OOO Guard:** Out-of-office / auto-responder replies (`ooo_away`) NEVER pause a company wave; instead they surface `oooResumeHint`.
- Use `gtm_outbound_scorecard` op `reply-playbook` (or inspect `replyBucket` on `gtm_triage`) for claims-safe, zero-send draft replies across `positive_interest`, `referral_handover`, `timing_deferral`, `incumbent_tool`, `send_more_info`, `price_objection`, and `trust_objection`.

## 5. Pre-Send List Quality Scorecard & Deliverability Watch

Run `gtm_outbound_scorecard` (or `GET /api/console/products/:id/scorecard`) before every batch:

- **Pre-Send List Quality Grade (A–F):** Weighted verification hygiene (35%), ATL authority fit (25%), trigger signal coverage (20%), and wave/warm-route hygiene (20%). Any syntax errors, disposable domains, risky role inboxes, or unverified addresses fail the non-negotiable verify gate and cap the grade at `D`/`F`.
- **DNS Watch & Regression History (`record-domain-check` / `watch-list`):** Persists MX/SPF/DMARC/DKIM snapshots in SQLite and flags regressions (`scoreDelta`, weakened DMARC, lost DKIM/SPF).
- **Circuit-Breakers (`green` / `watch` / `burning`):**
  - Bounce rate `>=2.0%` (`watch`) / `>=5.0%` (`pause_recommended` / `burning`).
  - STOP rate `>=0.5%` (`watch`) / `>=1.5%` (`pause_recommended` / `burning`).
  - Mailbox ramp caps from `gtm_accounts`: `needs_login = 0/day`, `warm <= 15/day`, `ready <= 40/day`.

## 6. Free-First Discovery + Optional Pay-Per-Call Budget Cap

`gtm_gepa_evolve` op `adapter-plan` strictly orders all `$0` free routes and local CSV imports before optional paid BYOK adapters. Optional `treg_pay_per_call` sits strictly after `$0` routes, requires BYOK configuration, stays disabled on `maxBudgetCents: 0` or missing BYOK, and rejects raw secrets.
