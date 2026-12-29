---
name: 09-gtm-sync
description: Operate AutoGTM's own team sharing between computers, which is off until somebody switches it on, because two people work together best by signing in to one hosted Homou. Share and join a project with `project_id` + `secret_key`, push, pull and watch its changes (encrypted by default, `https://autogtm.xyz` or a custom `--url` / `AUTOGTM_SYNC_URL`), and use atomic `contact:<id>` & `duty:dispatch` Claim Leases.
---

# Step 09 — Team Sharing Between Computers & Claim Leases (`09-gtm-sync`)

**Primary Tool:** `gtm_sync` (`gtm sync ...`)  
**Native Homou Companion:** `homou_locks_blocklist`, `homou_admin`  
**Module Tier:** Toggleable (`sync`)

> **Off by default.** Two people work together best by signing in to one hosted Homou. This older way copies records between computers instead. Switch it on only when the owner asks for it: `pnpm gtm setup modules.enable --workspace-id <slug> --module sync`.

## When to Use
- The owner wants one project on several computers without a hosted Homou: share it, or join a teammate's with a **`project_id`** + **`secret_key`**.
- Pointing a project at your own Cloudflare Worker (`--url` / `AUTOGTM_SYNC_URL`).
- Taking, renewing, or releasing a **`contact:<id>`** or **`duty:dispatch`** Claim Lease, so that two teammates or parallel agents NEVER write to the same person.

## Inputs & Prerequisites
- A local project (`01-gtm-setup`) OR a teammate's `project_id` + `secret_key`.
- Network access to the server. Nothing is uploaded until you run `gtm sync push`.

## Step-by-Step Workflow

### 1. Where the Changes Go
- **Default:** **`https://autogtm.xyz`** (`defaultSyncUrl` in `spec/engine/index.md`), or `--url` per project, or `AUTOGTM_SYNC_URL` for all.
- **Your own server:** `pnpm gtm deploy --stage production` puts `apps/sync-worker` into your Cloudflare account (without `--stage` it makes a test copy; `--dry-run` changes nothing). Set `SYNC_DOMAIN=sync.example.com` for that command to give it a domain of that account. Then pass its address with `--url`.
- **Homou's own sync is separate, and AutoGTM never switches it on.** It uploads everything in a Homou, every project. Older AutoGTM versions switched it on during bootstrap, share and join, so `share` and `join` refuse while it still points at the same project. Switch it off in Homou: Settings, Team sync, Disconnect. `pull` skips what a Homou uploaded, except its STOPs.

### 2. Share or Join
- **Share (`gtm sync share`, encrypted by default; `--e2e false` uploads readable text):** Makes a 256-bit `secret_key`, stores it encrypted in **`~/.autogtm/secrets.enc`** (`0600`; NEVER in SQLite, Git, or shared logs!), and prints the `gtm sync join <project_id> <secret_key> --e2e true` line. It uploads nothing. Run `gtm sync push` before your teammate joins: that sends every record of the project and the code of every STOP on this computer. STOP codes are hashes and are not encrypted. A lost or leaked key cannot be replaced yet: the server keeps the first key of a project.
- **Join:** On a new computer first `gtm setup init --id <project_id> --name "..."` and `gtm setup modules.enable --workspace-id <project_id> --module sync`, then the line from your teammate. A key is saved only after the server accepted it. Before the first push the server cannot check a key, so `join` and `watch` are refused until then. A key for another server never replaces the one you have. Always pass `--e2e` as the line says: older copies upload readable text without it, and `pull` warns when that happens.
- **What the server can read (`sync_mode: "cloud_e2e"`, the default):** Three keys are derived from `secret_key` with HKDF-SHA256. One signs in, one encrypts every record before upload (AES-256-GCM), so the server stores **no readable personal data**, and one could only report unsubscribes, bounces and bookings from outside (`/edge/events`), never read anything. Nothing uses that last one yet.
- API keys and mail OAuth tokens NEVER sync.

### 3. Push, Pull & Watch
- **`gtm sync pull`:** Decrypts locally, keeps the newest edit of every field, contact detail and pipeline, brings together the same market, person or rule made on two computers, never turns `do_not_contact` back, and refreshes active leases. It then hands new STOPs to the local Homou and takes back texts a teammate stopped, held or edited. `warnings` says what could not be used.
- **`gtm sync watch`:** Keeps a connection open and reacts to a change (pulls it), a STOP (records it here at once), and a lease. It pulls whenever the connection opens, reconnects by itself, and ends with an error when it never opens or the server refuses the key. Run it in a terminal of its own: it goes on until you stop it, so a tool call is refused. Use `pull` there.
- **Unsubscribes and bounces from outside:** The server has a route for them, but AutoGTM never calls it and no command shows its key. Do not count on it: record each one with `gtm inbox stop.add`, then `push`.

### 4. Take a Claim Lease Before You Stage or Dispatch
Research, enrichment, scoring, and drafting NEVER need one. Before staging or dispatching on a shared project:
1. **Acquire:** `gtm sync lease.acquire` for `contact:<id>` (900s by default) or `duty:dispatch` (120s, one leader). It asks the server (`remote: true` by default).
2. **Respect the answer:**
   - `200 OK` → you hold it; keep the `fencingToken`.
   - `403 suppressed` → the person is stopped: end it there. The next `gtm sync pull` brings that STOP here.
   - `409 lease_held` → somebody else holds it (`ownerId` + `expiresAt`); **do NOT touch that prospect**, pick another contact!
3. **Renew or release:** `lease.renew` with `fencing_token` if work takes longer, `lease.release` once dispatched or cancelled.

## Commands

```sh
# 1. Switch sharing on, make the key and the line for your teammate, then upload
pnpm gtm setup modules.enable --workspace-id <slug> --module sync
pnpm gtm sync share --workspace-id <slug>
pnpm gtm sync push --workspace-id <slug>

# 2. Use your own server (after share)
pnpm gtm sync config --workspace-id <slug> --url https://sync.example.com --mode cloud_e2e

# 3. Join on another computer
pnpm gtm setup init --id <project_id> --name "Alpha Compute"
pnpm gtm setup modules.enable --workspace-id <project_id> --module sync
pnpm gtm sync join <project_id> <secret_key> --e2e true
pnpm gtm sync join <project_id> <secret_key> --e2e true --url https://sync.example.com

# 4. Status (after a push: credentials_ready true, pending_ops 0), pull, watch
pnpm gtm sync status --workspace-id <slug>
pnpm gtm sync pull --workspace-id <slug>
pnpm gtm sync watch --workspace-id <slug>

# 5. Claim Leases
pnpm gtm sync lease.acquire --workspace-id <slug> --contact-id <contact_id> --owner-id alice
pnpm gtm sync lease.acquire --workspace-id <slug> --target-key duty:dispatch --owner-id "machine-a" --ttl-seconds 120
pnpm gtm sync lease.renew --workspace-id <slug> --contact-id <contact_id> --owner-id alice --fencing-token 1
pnpm gtm sync lease.release --workspace-id <slug> --contact-id <contact_id> --owner-id alice
```

As a tool call every flag is an input with `_` for `-`: `gtm_sync` `{"op": "lease.acquire", "workspace_id": "<slug>", "target_key": "contact:<id>", "owner_id": "alice"}`.

## Next Skill Handoff
- **After joining a shared project:** [`01-gtm-setup`](../01-gtm-setup/SKILL.md) (`today` / `gtm homou bootstrap`).
- **After taking a Contact Claim Lease:** [`06-gtm-outreach`](../06-gtm-outreach/SKILL.md) (`draft.stage_homou` with the same `--owner-id`).
