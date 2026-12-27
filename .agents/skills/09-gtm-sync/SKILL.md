---
name: 09-gtm-sync
description: Enable and operate AutoGTM v2's Cloudflare multiplayer auto-sync (`https://autogtm.xyz` default, custom URL overridable). Share and join projects with just `project_id` + `secret_key`, configure optional zero-knowledge E2E encryption, and acquire/release atomic Contact Claim Leases to prevent double-emailing.
---

# Step 09 — Multiplayer Cloudflare Auto-Sync & Claim Leases (`09-gtm-sync`)

**Primary Tool:** `gtm_sync` (`gtm sync ...`) + native Homou MCP (`homou_locks_blocklist`, `homou_admin`)  
**Module Tier:** Toggleable (`sync` module — local-first Option C Cloudflare `ProjectSyncDO` v2.1 + R2 under `~/.autogtm/gtm.sqlite`, encrypted secret persistence in `~/.autogtm/secrets.enc`, HLC pull materializer, `sync.watch` WS listener, and remote-by-default `contact:<id>` / `duty:dispatch` Claim Leases)

## When to Use
- Enabling real-time background sync on a local project across your own machines, teammates, or parallel AI agents.
- Sharing a project using AutoGTM's dead-simple 2-credential handoff (**`project_id`** + **`secret_key`**), or joining a teammate's shared project.
- Pointing sync at your own self-hosted Cloudflare Worker instead of the default **`https://autogtm.xyz`** service.
- Acquiring, checking, or releasing **Contact / Org Claim Leases** before pitching prospects in a shared workspace.

## Inputs & Prerequisites
- Initialized local project (`01-gtm-setup`) OR a teammate's `project_id` + `secret_key` to join.
- Network access to **`https://autogtm.xyz`** (default) or your custom Cloudflare Worker URL (optional offline work queues cleanly in `_sync` `outbox_op` and catches up automatically on reconnect).

## Step-by-Step Workflow

### 1. Enable Auto-Sync (Default `https://autogtm.xyz` or Custom URL Override)
Auto-sync defaults to **`https://autogtm.xyz`** (Cloudflare Edge Worker + per-project SQLite Durable Object `ProjectSyncDO` + R2 CAS) so teams can sync immediately with zero infrastructure setup:
- **Use Managed Default (`https://autogtm.xyz`):** Enable `sync` (`gtm sync enable --project <slug>`). AutoGTM assigns a `project_id` and generates a 256-bit `secret_key` stored strictly in OS Keychain / `.env.local`.
- **Self-Host Override (1-Command Cloudflare Deploy):** Teams wanting full infrastructure ownership run `alchemy deploy` in their own Cloudflare account and override the endpoint per project or globally:
  - `gtm sync config --project <slug> --url https://sync.yourdomain.com`
  - Or set environment variable `AUTOGTM_SYNC_URL=https://sync.yourdomain.com`.
- **Optional Zero-Knowledge E2E Mode (`--e2e`):** Sets `sync_mode = "cloud_e2e"`. The client derives two independent keys from `secret_key` via **HKDF-SHA256**:
  - `auth_key = HKDF(secret_key, "autogtm-v2-auth")` → authenticates HTTPS/WSS requests to `ProjectSyncDO`.
  - `e2e_key = HKDF(secret_key, "autogtm-v2-e2e")` → encrypts op payloads with **AES-256-GCM** before upload so Cloudflare stores **zero plaintext PII** while still routing WebSocket deltas, enforcing SHA-256 `suppressions`, and arbitrating atomic Claim Leases.

### 2. Share or Join with 2 Credentials (`project_id` + `secret_key`)
- **Share (`gtm sync share`):** Displays the `project_id`, `secret_key` (never paste into public Git or chat logs!), active sync URL, and ready-to-run join command.
- **Join (`pnpm gtm sync join <project_id> <secret_key> [--url ...]`):** Stores `secret_key` in local Keychain, authenticates against `https://autogtm.xyz` (or `--url`), pulls the latest project state + Grow-Only `suppressions` G-Set into `~/.autogtm/v2.sqlite`, and opens a hibernatable WebSocket (`<100 ms` live delta fanout).
- **Rotate (`gtm sync rotate`):** Rotates `secret_key` cleanly when revoking an offboarded device or teammate.

### 3. Enforce Atomic Contact Claim Leases (Anti-Double-Email Protocol)
Offline research, enrichment, scoring, and drafting NEVER block. However, before staging or dispatching live outreach in a synced workspace:
1. **Acquire Lease:** Call `gtm sync lease acquire` for the target `contact_id` (and its `org_id`, default 15-minute TTL).
2. **Respect Atomic DO Verdicts:**
   - `200 OK` → returns monotonic `fencing_token` and broadcasts `"Claimed by <actor>"` to all teammates in `<100 ms`.
   - `403 SUPPRESSED` → target is in the Grow-Only `suppressions` G-Set; abort immediately and fence locally.
   - `409 LEASE_HELD` → another teammate/agent currently holds the lease (response shows `holder_id` + `expires_at`); **do NOT pitch** — pick another prospect or wait!
3. **Release Lease:** Automatically released when `06-gtm-outreach` records `messages(event_type='sent')`, or call `gtm sync lease release` if you cancel/skip the draft.

### 4. Monitor Sync Health & Never Leak Local Secrets
- Verify sync latency, pending offline `outbox_op` count, and active leases with `gtm sync status`.
- **Hard Privacy Rule:** Provider API keys, mail OAuth tokens, SMTP passwords, local Chrome/CUA profiles, and `secret_key` NEVER sync to Cloudflare.

## Exact CLI / MCP Tool Calls

```sh
# 1. Share a project (enables sync, defaults to https://autogtm.xyz; add --e2e true for zero-knowledge AES-256-GCM)
pnpm gtm sync share --workspace-id <slug> --e2e true

# 2. Override sync endpoint to a self-hosted Cloudflare Worker (optional)
pnpm gtm sync config --workspace-id <slug> --url https://sync.yourdomain.com --mode cloud_e2e

# 3. Join an existing shared project on another machine or agent host
pnpm gtm sync join <project_id> <secret_key>
# With custom self-hosted Cloudflare endpoint:
pnpm gtm sync join <project_id> <secret_key> --url https://sync.yourdomain.com

# 4. Check sync status, push outbox deltas, pull & materialize HLC deltas, or watch live WS frames (head/suppress/lease)
pnpm gtm sync status --workspace-id <slug>
pnpm gtm sync push --workspace-id <slug>
pnpm gtm sync pull --workspace-id <slug> --since 0
pnpm gtm sync watch --workspace-id <slug>

# 5. Acquire, renew, and release atomic Claim Leases (defaults to remote: true when synced; supports contact:<id> & duty:dispatch)
pnpm gtm sync lease.acquire --workspace-id <slug> --contact-id <contact_id> --owner-id "alice@alphacompute"
pnpm gtm sync lease.acquire --workspace-id <slug> --target-key duty:dispatch --owner-id "machine-a" --ttl-seconds 120
pnpm gtm sync lease.renew --workspace-id <slug> --contact-id <contact_id> --owner-id "alice@alphacompute" --fencing-token 1
pnpm gtm sync lease.release --workspace-id <slug> --contact-id <contact_id> --owner-id "alice@alphacompute"
```

**MCP Equivalent (`gtm_sync`):**
- `{"op": "share", "workspace_id": "<slug>", "e2e": true, "url": "https://autogtm.xyz"}`
- `{"op": "config", "workspace_id": "<slug>", "url": "https://sync.yourdomain.com", "mode": "cloud|cloud_e2e|local"}`
- `{"op": "join", "project_id": "...", "secret_key": "...", "url": "https://autogtm.xyz"}`
- `{"op": "status", "workspace_id": "<slug>"}`
- `{"op": "push" | "pull" | "watch", "workspace_id": "<slug>", "since": 0}`
- `{"op": "lease.acquire" | "lease.renew" | "lease.release", "workspace_id": "<slug>", "target_key": "contact:<id>|duty:dispatch", "owner_id": "...", "fencing_token": 1}`

## Verification & Exit Criteria
- [ ] `gtm sync status` reports `connected` against `https://autogtm.xyz` (or configured custom `--url`) with `pending_outbox: 0`.
- [ ] `secret_key` is stored strictly in OS Keychain / `.env.local` (never in SQLite, Git, or logs).
- [ ] Grow-Only `suppressions` G-Set is synchronized before any outreach runs.
- [ ] Every active outreach dispatch on a synced workspace holds a valid, unexpired `fencing_token` lease from `ProjectSyncDO` (`0` concurrent double-emails).

## Next Skill Handoff
- **After joining a teammate's synced project:** Hand off to [`01-gtm-setup`](../01-gtm-setup/SKILL.md) (`today`) to see live team status, active leases, and highest-leverage next step.
- **After acquiring a Contact Claim Lease:** Hand off to [`06-gtm-outreach`](../06-gtm-outreach/SKILL.md) to complete human-approved dispatch.
