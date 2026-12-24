---
name: cua
description: Run supervised computer-use handoffs against AutoGTM's local 15-tool MCP server (--live zero-mock ledger or simulation ledger), and find the per-platform guide for Gmail, LinkedIn, X, Facebook, Instagram, TikTok, Reddit, Partiful, Telegram, iMessage, video uploads, or Freefall. Zero autonomous sends (armed=false, autoSend=false).
---

# AutoGTM Master Agent-CUA Skill

AutoGTM's 15-tool MCP server supports both `--live` zero-mock operator ledgers (`~/.autogtm/live.sqlite`) and isolated simulation ledgers (`--db "$HQ_DB"`). Never mix simulation fixtures into a live ledger or enter sample copy, media, or recipients into a real service. Always keep `armed: false`, `autoSend: false`, `liveSends: 0` — never click `Send`, `Post`, `Publish`, or `Follow` autonomously. For project manifest reviews, start with the [operator skill](../autogtm/SKILL.md).

## 1. Connect to AutoGTM Local MCP Server

Start the stdio JSON-RPC server against either your `--live` zero-mock ledger or an isolated simulation ledger:

```bash
# Live zero-mock operator ledger (0 autonomous sends)
pnpm -s gtm --live --db ~/.autogtm/live.sqlite mcp

# Isolated simulation rehearsal ledger
pnpm -s gtm --db "$HQ_DB" mcp
```

These 15 MCP tools operate across `--live` (zero-mock) and simulation ledgers (`seed-v2`, `accounts seed`, `triage seed-demo`, and `gtm_simulate_e2e` are strictly simulation-only):
- `gtm_projects` — list projects, export/import mode-matched snapshots (`excludeProductIds` keeps `suppressionDigests` intact), update 10% WoW tracker, manage content queue (`recipient`, `subject`, `mediaPath`, `firstReply`), or seed simulation briefs (`seed-v2`, simulation-only)
- `gtm_signals` — ingest/score buying signals (`relevance`, `authority`, `intent`, `compositeScore`) + hyper-specific ICP cohort filters (`employeeRange`, `foundedYear`, `activelyHiring`, `geography`) + `scan-luma`
- `gtm_enrich` — local waterfall enrichment (Apollo emulator + CSV + public bundle) into Wave 1/2/3 buying committees
- `gtm_waves` — enforce max 1 contact/company/wave window, warm social touch prerequisite, company-wide STOP/reply/bounce fences, and low-volume `copyVariant` (`A`/`B`) metrics
- `gtm_pixel_events` — `<3s` instant-scanner & Proofpoint/Mimecast bot filter + `>=3x` repeat high-intent alerts
- `gtm_approval_queue` — unified SHA-256 approval/skip queue across drafts, warm touches, and content items (surfacing real `recipient`/`subject`)
- `gtm_next_action` — pull the single next ready, non-fenced CUA packet (resolves real `chromeProfile` from `gtm_accounts`; supports `resumePaused: true` / `actionId` to resume `paused_*` actions)
- `gtm_record_outcome` — persist staged/paused/human-completed/replied/stopped/bounced outcomes (`bounced60sReason` optional) back into SQLite, updating `gojiberry-content`, waves, and STOP fences
- `gtm_accounts` — list, upsert, remove, or seed (simulation-only) zero-password Accounts & Chrome Profile bindings (`vaultRef` only; strictly rejects passwords/secrets)
- `gtm_verify_email` — verify email syntax, disposable/role risk, and live DNS MX records (use `checkMx: false` offline), audit a sending domain's MX/SPF/DMARC/DKIM grade (`A+` to `F`), or infer company email patterns
- `gtm_research_account` — build & persist a Claygent-style local Account Research Dossier from SQLite signals/waves/leads + 1-sweep Freefall/Skydive/Crawl4AI checklist
- `gtm_triage` — cross-platform inbox triage (`needs_reply`, `open`, `waiting_on_them`, `hot_update`, `seen`, `resolved` for Done/Archive, `closed_stop` for genuine STOP/Suppress + wave fence) with sync-safe upserts that preserve manual triage and drafts
- `gtm_activity` — store and query real synced emails and social posts with per-channel freshness (`latestSyncedByChannel`, `latestSyncedByAccountType`, `staleChannels`) and zero mock data
- `gtm_crm_summary` — read-only snapshot of canonical engine CRM tables (`contacts`, `opportunities`, `pipeline`, `agenda`, `outcomes`, `prospecting`, `suppressions`) reconciled with `approvalQueue`, `triage`, and `waves`
- `gtm_simulate_e2e` — run the full loopback scenario on an empty simulation ledger (`liveSends: 0`, simulation-only)

## 2. The 5-Step Supervised Agent-CUA Loop

1. **Pull Next Action (`gtm_next_action`):**
   Call `gtm_next_action` with `{ "projectId": "alpha-phone" }` for the selected example project.
   Inspect the returned packet:
   - `actionId`, `projectId`, `platform`, `actionType`, `target`, `companyDomain`, `waveNumber`, `copyVariant`
   - `subject`, `exactCopy`, `copySha256`, `mediaPath`
   - `browserProfileId`, `skillPath`, `stopBeforeButton`, `safetyGates`
2. **Read the Bound Platform Playbook (`skillPath`):**
   Load `skillPath` (`.agents/skills/cua/gmail.md`, `.agents/skills/cua/linkedin.md`, `.agents/skills/cua/x.md`, `.agents/skills/cua/facebook.md`, `.agents/skills/cua/instagram.md`, `.agents/skills/cua/tiktok.md`, `.agents/skills/cua/reddit.md`, `.agents/skills/cua/partiful.md`, `.agents/skills/cua/video-upload.md`, `.agents/skills/cua/telegram.md`, `.agents/skills/cua/imessage.md`, or `.agents/skills/cua/freefall.md`).
3. **Open Isolated Chrome Profile & Check Safety Gates:**
   Use an isolated local test profile and a loopback emulator. If there is no local twin, stop at packet review.
   If you encounter login/2FA, CAPTCHA/Turnstile, payment/boost prompts, or policy dialogs, **STOP IMMEDIATELY** and call `gtm_record_outcome` with `status: "paused_login" | "paused_captcha" | "paused_dialog" | "paused_payment"`. Never bypass security gates.
4. **Rehearse the reviewed copy and stop before `stopBeforeButton`:**
   Fill `target`, `subject`, `exactCopy` (matching `copySha256` verbatim), and `mediaPath` (if present).
   **NEVER CLICK `stopBeforeButton` (`Send`, `Post`, `Publish`, `Follow`) AUTONOMOUSLY.** If needed, capture only the synthetic preview. Keep that image under `screenshots/PROJECT_ID/` beside this ledger.
5. **Write Outcome Back to SQLite (`gtm_record_outcome`):**
   Call `gtm_record_outcome`:
   ```json
   {
     "actionId": "<packet.actionId>",
     "status": "staged_ready_for_click",
     "screenshotPath": "/absolute/ledger-directory/screenshots/alpha-phone/preview.png",
     "notes": "Pre-filled To/Subject/Body verified against copySha256; paused before Send for 1-click human confirmation."
   }
   ```
   After observing the corresponding simulated event, record `completed_by_human`, `replied` (auto-pauses company waves + updates variant reply %), `stopped` (permanent company-wide fence + global STOP), or `bounced` (domain fence).

## 3. JSON CLI Equivalents

```bash
pnpm -s gtm --live --db ~/.autogtm/live.sqlite next-action alpha-phone '{"resumePaused":true}'
pnpm -s gtm --live --db ~/.autogtm/live.sqlite record-outcome alpha-phone '{"actionId":"...","status":"staged_ready_for_click","screenshotPath":"..."}'
pnpm -s gtm --live --db ~/.autogtm/live.sqlite crm-summary alpha-phone '{}'
```
