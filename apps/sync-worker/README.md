# AutoGTM Zero-Knowledge Sync Worker

Minimal, zero-dependency, self-hostable Cloudflare Worker for permissionless E2E encrypted syncing of AutoGTM business project snapshots (`autogtm-cf-e2e/v1`).

## Security Model

- **Zero Knowledge:** Clients generate a 32-byte `secretKey` and derive two independent keys via **HKDF-SHA256**:
  1. `authToken`: sent as `Authorization: Bearer <authToken>`. The Worker stores **only** `SHA-256(authToken)` and checks it in constant time.
  2. `encKey`: never leaves the client. Encrypts `autogtm-shared-state/v2` snapshots with **AES-256-GCM** (96-bit random IV + AAD binding `format | projectId | schemaVersion | version`).
- **Permissionless TOFU Binding:** The first valid `PUT /v1/projects/:projectId/snapshot` binds `SHA-256(authToken)` for that `projectId`. Subsequent reads and writes must present the matching `authToken`.
- **Ciphertext Only:** Plaintext JSON snapshots and secret-bearing payloads are rejected with `400`. Max payload size is `2 MiB` (`413`), or 1,999,000 bytes for the stored record with D1, whose rows hold at most 2,000,000 bytes.
- **Double-Enforced Privacy Lock:** `nubs-personal` is physically rejected with `403` at the Worker edge as well as on the client before encryption.
- **Optimistic Concurrency:** Clients may pass `expectedVersion` via `X-Expected-Version`, `If-Match`, `?expectedVersion=N`, or the JSON body to get `409 Conflict` protection on concurrent edits. R2 and D1 write only when the stored record has not changed since it was read, so one of two simultaneous pushes gets `409`, or `401` if another key bound the project first. KV has no conditional write: simultaneous pushes to KV can both succeed and keep only the last one.

## Endpoints

| Method | Path | Description |
| --- | --- | --- |
| `GET` | `/health` | Returns `{ ok: true, service: "autogtm-sync-worker", zeroKnowledge: true }` |
| `PUT` | `/v1/projects/:projectId/snapshot` | TOFU-binds `authTokenHash` on first write; validates `autogtm-cf-e2e/v1` envelope & stores ciphertext |
| `GET` | `/v1/projects/:projectId/snapshot` | Constant-time `authTokenHash` check; returns stored ciphertext envelope (`401` wrong key, `404` missing) |

## Storage Bindings

Configure **one** binding in `wrangler.toml` (checked in priority order: `SYNC_KV`, `SYNC_R2`, `SYNC_D1`):

- **KV (`SYNC_KV`):** Stores JSON records under `project:<projectId>`.
- **R2 (`SYNC_R2`):** Stores JSON objects under `v1/projects/<projectId>/snapshot.json`.
- **D1 (`SYNC_D1`):** Uses table `sync_snapshots (project_id TEXT PRIMARY KEY, record_json TEXT NOT NULL)`:

```sql
CREATE TABLE IF NOT EXISTS sync_snapshots (
  project_id TEXT PRIMARY KEY,
  record_json TEXT NOT NULL
);
```

## Verification

```bash
pnpm --filter @autogtm/sync-worker typecheck
pnpm --filter @autogtm/sync-worker test
```
