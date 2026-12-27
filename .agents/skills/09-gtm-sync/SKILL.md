---
name: 09-gtm-sync
description: Operate AutoGTM's own team sharing between computers, which is off until somebody switches it on, because two people work together best by signing in to one hosted Homou. Share and join a project with `project_id` + `secret_key`, push, pull and watch its changes (encrypted by default, `https://autogtm.xyz` or a custom `--url` / `AUTOGTM_SYNC_URL`), and use atomic `contact:<id>` & `duty:dispatch` Claim Leases.
---

# Step 09 — Team Sharing Between Computers & Claim Leases (`09-gtm-sync`)

**Primary Tool:** `gtm_sync` (`gtm sync ...`) + native Homou MCP (`homou_locks_blocklist`, `homou_admin`)  
**Module Tier:** Toggleable (`sync` module — local-first Cloudflare Worker + per-project `ProjectSyncDO` SQLite DO + R2 CAS, encrypted disk secret storage in `~/.autogtm/secrets.enc`, transactional HLC pull materializer, `sync.watch` WS listener, and remote-by-default `contact:<id>` / `duty:dispatch` Claim Leases)

> **Off by default.** Two people work together best by signing in to one hosted Homou. This older way copies records between computers instead. Switch it on only when the owner asks for it: `pnpm gtm setup modules.enable --workspace-id <slug> --module sync`.

## When to Use
- The owner wants one project on several computers without a hosted Homou.
- Sharing a project with AutoGTM's dead-simple 2-credential handoff (**`project_id`** + **`secret_key`**), or joining a teammate's workspace.
- Configuring a custom self-hosted Cloudflare SyncWorker URL (`--url` / `AUTOGTM_SYNC_URL`) via Alchemy v2 (`pnpm gtm deploy`).
- Acquiring, renewing, or releasing atomic **`contact:<id>`** or **`duty:dispatch`** Claim Leases so two teammates or parallel agents NEVER double-email the same prospect.

## Inputs & Prerequisites
- Initialized local project (`01-gtm-setup`) OR a teammate's `project_id` + `secret_key` to join.
- Network access to **`https://autogtm.xyz`** or a custom self-hosted Worker URL. Nothing is uploaded until you run `gtm sync push`.

## Step-by-Step Workflow

### 1. Where the Changes Go
- **AutoGTM Default:** **`https://autogtm.xyz`** (`defaultSyncUrl` in `spec/engine/index.md`, overridable per project via `--url` or globally via `AUTOGTM_SYNC_URL`).
- **Homou's own sync is separate, and AutoGTM never switches it on.** It uploads everything in a Homou, every project. Older AutoGTM versions switched it on during bootstrap, share and join, so `share` and `join` refuse while it still points at the same project. Switch it off in Homou: Settings, Team sync, Disconnect.
- AutoGTM's `SyncWorker` (`ProjectSyncDO`) accepts neutral headers (`X-Sync-Device`, `X-Sync-Edge-Hash`) and AutoGTM headers (`X-AutoGTM-Device`, `X-AutoGTM-Edge-Hash`). `pull` skips what a Homou uploaded, except its STOPs.
- **Self-Host in 1 Command:** Teams wanting full Cloudflare account ownership deploy `apps/sync-worker` via Alchemy v2 (`pnpm gtm deploy`) and point workspaces at `--url https://sync.yourdomain.com`.

### 2. Share or Join with 2 Credentials + HKDF Zero-Knowledge E2E
- **Share (`gtm sync share`, encrypted by default; `--e2e false` uploads readable text):** Makes a 256-bit `secret_key`, stores it encrypted in **`~/.autogtm/secrets.enc`** (`0600` permissions — NEVER in SQLite, Git, or shared logs!), and prints the `gtm sync join <project_id> <secret_key> --e2e true` line. It uploads nothing. Run `gtm sync push` before your teammate joins: that sends every record of the project and the code of every STOP on this computer. STOP codes are hashes and are not encrypted. A lost or leaked key cannot be replaced yet: the server keeps the first key of a project.
- **Join:** On a new computer first `gtm setup init --id <project_id> --name "..."` and `gtm setup modules.enable --workspace-id <project_id> --module sync`, then the line from your teammate. A key is saved only after the server accepted it. Before the first push the server cannot check a key, so `join` is refused until then. A key for another server never replaces the one you have. Always pass `--e2e` as the line says: older copies upload readable text without it, and `pull` warns when that happens.
- **HKDF-SHA256 Key Separation (`sync_mode: "cloud_e2e"`, the default):**
  - `auth_token = HKDF-SHA256(secret_key, project_id, "autogtm-v2-auth")` → Bearer auth to `ProjectSyncDO`.
  - `e2e_key = HKDF-SHA256(secret_key, project_id, "autogtm-v2-e2e")` → AES-256-GCM encryption (`e2e1:<iv>:<tag>:<ciphertext>`) of all op payloads before upload so Cloudflare stores **zero plaintext PII**.
  - `edge_token = HKDF-SHA256(secret_key, project_id, "autogtm-v2-edge")` → Dedicated restricted token for edge webhooks (`/edge/events`) that can push unsubscribes/bounces/bookings without ever gaining read/pull access!

### 3. Push, Pull, HLC Materializer & Live WS Watch
- **Transactional HLC Pull Materializer (`gtm sync pull`):** Decrypts E2E ops locally, keeps the newest edit of every field, contact detail and pipeline (Hybrid Logical Clocks), brings together the same market, person or rule made on two computers, never turns `do_not_contact` back, and refreshes active leases. It then hands new STOPs to the local Homou and takes back texts a teammate stopped, held or edited. `warnings` says what could not be used.
- **Real-Time WebSocket Listener (`gtm sync watch`):** Connects to `/v2/workspaces/:id/ws` with exponential backoff and reacts immediately to `head` (triggers pull), `suppress` (writes instant local `STOP` fence), and `lease` (updates local lease cache) frames in `< 100 ms`.

### 4. Enforce Atomic `contact:<id>` & `duty:dispatch` Claim Leases
Offline research, enrichment, scoring, and drafting NEVER block. Before staging or dispatching live outbound on a synced workspace:
1. **Acquire Lease (`remote: true` default on synced workspaces):** Call `gtm sync lease.acquire` for `contact:<id>` (default 900s TTL) or `duty:dispatch` (default 120s single-leader dispatch lock).
2. **Respect Atomic `ProjectSyncDO` Verdicts:**
   - `200 OK` → returns monotonic `fencingToken` and broadcasts `lease` frame to all peers.
   - `403 suppressed` → target is in the Grow-Only `suppressions` G-Set; abort immediately and fence locally.
   - `409 lease_held` → another teammate/agent currently holds an unexpired lease (`ownerId` + `expiresAt` returned); **do NOT touch that prospect** — pick another contact!
3. **Renew or Release:** Call `lease.renew` with `fencing_token` if work takes longer, and `lease.release` once dispatched or cancelled.

### 5. Instant Edge Unsubscribe & Bounce Push (`/edge/events`)
Every `push` automatically registers `SHA-256(edge_token)` via `X-Sync-Edge-Hash` / `X-AutoGTM-Edge-Hash` (zero manual `/edge/register` needed). One-click RFC 8058 unsubscribes, hard bounces, and edge booking webhooks POST to `/v2/workspaces/:id/edge/events`, immediately broadcasting a `suppress` WS frame to every online peer!

## Exact CLI / MCP Tool Calls

```sh
# 1. Switch sharing on, make the key and the line for your teammate, then upload
pnpm gtm setup modules.enable --workspace-id <slug> --module sync
pnpm gtm sync share --workspace-id <slug>
pnpm gtm sync push --workspace-id <slug>

# 2. Override sync endpoint to a custom self-hosted Cloudflare Worker (or set AUTOGTM_SYNC_URL)
pnpm gtm sync config --workspace-id <slug> --url https://sync.yourdomain.com --mode cloud_e2e

# 3. Join on another computer
pnpm gtm setup init --id <project_id> --name "Alpha Compute"
pnpm gtm setup modules.enable --workspace-id <project_id> --module sync
pnpm gtm sync join <project_id> <secret_key> --e2e true
pnpm gtm sync join <project_id> <secret_key> --e2e true --url https://sync.yourdomain.com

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
- `{"op": "join", "project_id": "...", "secret_key": "...", "e2e": true, "url": "https://autogtm.xyz"}`
- `{"op": "status" | "push" | "pull" | "watch", "workspace_id": "<slug>", ...}`
- `{"op": "lease.acquire" | "lease.renew" | "lease.release", "workspace_id": "<slug>", "target_key": "contact:<id>|duty:dispatch", "owner_id": "...", "fencing_token": 1}`

## Verification & Exit Criteria
- [ ] `gtm sync status` reports `credentials_ready: true`, expected `sync_url` (`https://autogtm.xyz` default or custom override), and `pending_ops: 0` after a push.
- [ ] `secret_key` lives strictly in encrypted `~/.autogtm/secrets.enc` (never in SQLite, Git, or logs); API keys and mail OAuth tokens NEVER sync to Cloudflare.
- [ ] Grow-Only `suppressions` G-Set and edge unsubscribes propagate across all peers and Homou `blocklist`.
- [ ] Every active outbound staging/dispatch on a synced project holds an unexpired `ProjectSyncDO` Claim Lease (`0` concurrent double-emails).

## Next Skill Handoff
- **After joining a shared team project:** Hand off to [`01-gtm-setup`](../01-gtm-setup/SKILL.md) (`today` / `gtm homou bootstrap`) to see live team status and link local Homou.
- **After acquiring a Contact Claim Lease:** Hand off to [`06-gtm-outreach`](../06-gtm-outreach/SKILL.md) (`draft.stage_homou`) for human-approved staging.
