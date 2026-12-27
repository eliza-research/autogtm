---
name: 09-gtm-sync
description: Enable and operate AutoGTM v2's configurable Cloudflare multiplayer auto-sync (`https://autogtm.xyz` default, custom `--url` / `AUTOGTM_SYNC_URL` override; standalone Homou defaults to `https://sync.homou.io`). Share and join projects with `project_id` + `secret_key`, encrypt every change with HKDF-derived keys by default, push, pull & WS watch, enforce atomic `contact:<id>` & `duty:dispatch` Claim Leases, and receive instant edge unsubscribe pushes.
---

# Step 09 — Multiplayer Cloudflare Auto-Sync, E2E & Claim Leases (`09-gtm-sync`)

**Primary Tool:** `gtm_sync` (`gtm sync ...`) + native Homou MCP (`homou_locks_blocklist`, `homou_admin`)  
**Module Tier:** Toggleable (`sync` module — local-first Cloudflare Worker + per-project `ProjectSyncDO` SQLite DO + R2 CAS, encrypted disk secret storage in `~/.autogtm/secrets.enc`, transactional HLC pull materializer, `sync.watch` WS listener, and remote-by-default `contact:<id>` / `duty:dispatch` Claim Leases)

## When to Use
- Enabling real-time local-first multiplayer sync across multiple laptops, teammates, or parallel AI agents.
- Sharing a project with AutoGTM's dead-simple 2-credential handoff (**`project_id`** + **`secret_key`**), or joining a teammate's workspace.
- Configuring a custom self-hosted Cloudflare SyncWorker URL (`--url` / `AUTOGTM_SYNC_URL`) via Alchemy v2 (`pnpm gtm deploy`).
- Acquiring, renewing, or releasing atomic **`contact:<id>`** or **`duty:dispatch`** Claim Leases so two teammates or parallel agents NEVER double-email the same prospect.

## Inputs & Prerequisites
- Initialized local project (`01-gtm-setup`) OR a teammate's `project_id` + `secret_key` to join.
- Network access to **`https://autogtm.xyz`** (AutoGTM default), **`https://sync.homou.io`** (standalone Homou default), or a custom self-hosted Worker URL. Offline edits queue in `_sync` (`outbox_op`) until the next `gtm sync push`.

## Step-by-Step Workflow

### 1. Understand Configurable Sync Endpoints & Dual-Header Interop
- **AutoGTM Default:** **`https://autogtm.xyz`** (`defaultSyncUrl` in `spec/engine/index.md`, overridable per project via `--url` or globally via `AUTOGTM_SYNC_URL`).
- **Standalone Homou Default:** **`https://sync.homou.io`**. Whenever AutoGTM configures Homou's Cloudflare sync (via `gtm homou bootstrap` or `gtm sync share | config | join` on a Homou-linked workspace), AutoGTM **explicitly passes its configured `sync_url`** (`https://autogtm.xyz` or custom `--url`) into Homou's `POST /api/sync/cloudflare/config` so both engines talk to the exact same `ProjectSyncDO`!
- **Seamless Dual-Header Protocol:** AutoGTM's `SyncWorker` (`ProjectSyncDO`) accepts **both** neutral headers (`X-Sync-Device`, `X-Sync-Edge-Hash`) and AutoGTM headers (`X-AutoGTM-Device`, `X-AutoGTM-Edge-Hash`), so Homou (`Project → Pipeline → Segment → Automation`) and AutoGTM peers interoperate 100% transparently on the same workspace.
- **Self-Host in 1 Command:** Teams wanting full Cloudflare account ownership deploy `apps/sync-worker` via Alchemy v2 (`pnpm gtm deploy`) and point workspaces at `--url https://sync.yourdomain.com`.

### 2. Share or Join with 2 Credentials + HKDF Zero-Knowledge E2E
- **Share (`gtm sync share`, encrypted by default; `--e2e false` uploads readable text):** Enables `sync`, generates a 256-bit `secret_key`, stores it encrypted at rest in **`~/.autogtm/secrets.enc`** (`0600` permissions — NEVER in SQLite, Git, or shared logs!), configures Homou Cloudflare sync if connected, and prints the ready-to-run `gtm sync join <project_id> <secret_key>` command. Run `gtm sync push` before your teammate joins. A lost or leaked key cannot be replaced yet: the server keeps the first key of a project.
- **Join (`gtm sync join <project_id> <secret_key> [--url ...]`):** Persists `secret_key` encrypted in `~/.autogtm/secrets.enc`, enables `sync`, configures Homou Cloudflare sync if connected, and pulls full state + Grow-Only `suppressions` G-Set.
- **HKDF-SHA256 Key Separation (`sync_mode: "cloud_e2e"`, the default):**
  - `auth_token = HKDF-SHA256(secret_key, project_id, "autogtm-v2-auth")` → Bearer auth to `ProjectSyncDO`.
  - `e2e_key = HKDF-SHA256(secret_key, project_id, "autogtm-v2-e2e")` → AES-256-GCM encryption (`e2e1:<iv>:<tag>:<ciphertext>`) of all op payloads before upload so Cloudflare stores **zero plaintext PII**.
  - `edge_token = HKDF-SHA256(secret_key, project_id, "autogtm-v2-edge")` → Dedicated restricted token for edge webhooks (`/edge/events`) that can push unsubscribes/bounces/bookings without ever gaining read/pull access!

### 3. Push, Pull, HLC Materializer & Live WS Watch
- **Transactional HLC Pull Materializer (`gtm sync pull`):** Decrypts E2E ops locally, resolves concurrent field-level edits deterministically via Hybrid Logical Clocks (stale HLC writes are skipped), merges Grow-Only `suppressions`, and refreshes active leases.
- **Real-Time WebSocket Listener (`gtm sync watch`):** Connects to `/v2/workspaces/:id/ws` with exponential backoff and reacts immediately to `head` (triggers pull), `suppress` (writes instant local `STOP` fence), and `lease` (updates local lease cache) frames in `< 100 ms`.
- **Automatic Homou Background Sync:** When configured on Homou (`POST /api/sync/cloudflare/config`), Homou's background sync loop pushes local edits automatically, pulls teammate changes, and fires SSE `changed(topics)` so open Homou UI tabs refresh live!

### 4. Enforce Atomic `contact:<id>` & `duty:dispatch` Claim Leases
Offline research, enrichment, scoring, and drafting NEVER block. Before staging or dispatching live outbound on a synced workspace:
1. **Acquire Lease (`remote: true` default on synced workspaces):** Call `gtm sync lease.acquire` for `contact:<id>` (default 900s TTL) or `duty:dispatch` (default 120s single-leader dispatch lock).
2. **Respect Atomic `ProjectSyncDO` Verdicts:**
   - `200 OK` → returns monotonic `fencingToken` and broadcasts `lease` frame to all peers.
   - `403 suppressed` → target is in the Grow-Only `suppressions` G-Set; abort immediately and fence locally.
   - `409 lease_held` → another teammate/agent currently holds an unexpired lease (`ownerId` + `expiresAt` returned); **do NOT touch that prospect** — pick another contact!
3. **Renew or Release:** Call `lease.renew` with `fencing_token` if work takes longer, and `lease.release` once dispatched or cancelled.

### 5. Instant Edge Unsubscribe & Bounce Push (`/edge/events`)
Every `push` automatically registers `SHA-256(edge_token)` via `X-Sync-Edge-Hash` / `X-AutoGTM-Edge-Hash` (zero manual `/edge/register` needed). One-click RFC 8058 unsubscribes, hard bounces, and edge booking webhooks POST to `/v2/workspaces/:id/edge/events`, immediately broadcasting a `suppress` WS frame to every online peer and Homou instance!

## Exact CLI / MCP Tool Calls

```sh
# 1. Share a project (enables sync, persists encrypted secret, defaults to https://autogtm.xyz, configures Homou if connected)
pnpm gtm sync share --workspace-id <slug>

# 2. Override sync endpoint to a custom self-hosted Cloudflare Worker (or set AUTOGTM_SYNC_URL)
pnpm gtm sync config --workspace-id <slug> --url https://sync.yourdomain.com --mode cloud_e2e

# 3. Join an existing shared project on another machine or agent host
pnpm gtm sync join <project_id> <secret_key>
pnpm gtm sync join <project_id> <secret_key> --url https://sync.yourdomain.com

# 4. Inspect status, push outbox deltas, pull & materialize HLC deltas, or watch live WS frames
pnpm gtm sync status --workspace-id <slug>
pnpm gtm sync push --workspace-id <slug>
pnpm gtm sync pull --workspace-id <slug> --since 0
pnpm gtm sync watch --workspace-id <slug>

# 5. Atomic Claim Leases (remote: true by default when synced; supports contact:<id> & duty:dispatch)
pnpm gtm sync lease.acquire --workspace-id <slug> --contact-id <contact_id> --owner-id "alice@alphacompute"
pnpm gtm sync lease.acquire --workspace-id <slug> --target-key duty:dispatch --owner-id "machine-a" --ttl-seconds 120
pnpm gtm sync lease.renew --workspace-id <slug> --contact-id <contact_id> --owner-id "alice@alphacompute" --fencing-token 1
pnpm gtm sync lease.release --workspace-id <slug> --contact-id <contact_id> --owner-id "alice@alphacompute"
```

**MCP Equivalent (`gtm_sync`):**
- `{"op": "share", "workspace_id": "<slug>", "url": "https://autogtm.xyz"}`
- `{"op": "config", "workspace_id": "<slug>", "url": "https://sync.yourdomain.com", "mode": "cloud|cloud_e2e|local"}`
- `{"op": "join", "project_id": "...", "secret_key": "...", "url": "https://autogtm.xyz"}`
- `{"op": "status" | "push" | "pull" | "watch", "workspace_id": "<slug>", ...}`
- `{"op": "lease.acquire" | "lease.renew" | "lease.release", "workspace_id": "<slug>", "target_key": "contact:<id>|duty:dispatch", "owner_id": "...", "fencing_token": 1}`

## Verification & Exit Criteria
- [ ] `gtm sync status` reports `credentials_ready: true`, expected `sync_url` (`https://autogtm.xyz` default or custom override), and `pending_ops: 0`.
- [ ] `secret_key` lives strictly in encrypted `~/.autogtm/secrets.enc` (never in SQLite, Git, or logs); API keys and mail OAuth tokens NEVER sync to Cloudflare.
- [ ] Grow-Only `suppressions` G-Set and edge unsubscribes propagate across all peers and Homou `blocklist`.
- [ ] Every active outbound staging/dispatch on a synced project holds an unexpired `ProjectSyncDO` Claim Lease (`0` concurrent double-emails).

## Next Skill Handoff
- **After joining a shared team project:** Hand off to [`01-gtm-setup`](../01-gtm-setup/SKILL.md) (`today` / `gtm homou bootstrap`) to see live team status and link local Homou.
- **After acquiring a Contact Claim Lease:** Hand off to [`06-gtm-outreach`](../06-gtm-outreach/SKILL.md) (`draft.stage_homou`) for human-approved staging.
