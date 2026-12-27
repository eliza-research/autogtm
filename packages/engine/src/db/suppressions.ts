// spec/engine/index.md, "Story: Enforce outreach safety"
import type { DatabaseSync } from "node:sqlite";
import { parseJsonObject, readNonEmptyString, readObject, readString, readStringArray } from "../core/json.ts";
import type { JsonObject } from "../core/json.ts";
import { guessTargetKind, recordedDigests, suppressionDigests } from "../core/safety.ts";
import type { OutreachTarget } from "../core/safety.ts";
import type { SuppressionRow } from "../core/types.ts";
import { queryAll, queryOne } from "./database.ts";

type NewSuppression = Pick<SuppressionRow, "digest" | "kind" | "reason" | "source_workspace_id" | "created_by"> &
  Partial<Pick<SuppressionRow, "value_hint" | "created_at" | "alias_of">>;

export function insertSuppression(db: DatabaseSync, row: NewSuppression): boolean {
  const result = db
    .prepare(
      `INSERT OR IGNORE INTO suppressions (
        digest, kind, reason, value_hint, source_workspace_id, created_by, created_at, alias_of
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      row.digest,
      row.kind,
      row.reason,
      row.value_hint ?? null,
      row.source_workspace_id,
      row.created_by,
      row.created_at ?? Date.now(),
      row.alias_of ?? null,
    );
  return Number(result.changes) > 0;
}

export function saveStop(db: DatabaseSync, target: OutreachTarget, row: Omit<NewSuppression, "digest" | "kind" | "alias_of">): string[] {
  const digests = recordedDigests(target.value, target.kind);
  for (const [i, digest] of digests.entries()) {
    insertSuppression(db, { ...row, digest, kind: target.kind, alias_of: i === 0 ? null : (digests[0] ?? null) });
  }
  return digests;
}

export function isTargetSuppressed(db: DatabaseSync, targets: readonly OutreachTarget[]): boolean {
  const digests = targets.flatMap(({ value, kind }) => suppressionDigests(value, kind));
  return (
    queryOne(db, "SELECT digest FROM suppressions WHERE digest IN (SELECT value FROM json_each(?)) LIMIT 1", JSON.stringify(digests)) !==
    undefined
  );
}

export function contactTargets(contact: JsonObject): OutreachTarget[] {
  const custom = readObject(contact, "custom");
  const named = (kind: OutreachTarget["kind"], values: readonly unknown[]) =>
    values.flatMap((value) => (typeof value === "string" && value.trim().length > 0 ? [{ value, kind }] : []));
  const emails = named("email", [
    contact["email"],
    contact["inferred_email"],
    custom["gtm_inferred_email"],
    ...readStringArray(contact, "additionalEmails"),
  ]);
  const name = readString(contact, "name");
  return [
    ...emails,
    ...(name ? emails.map(({ value }) => ({ value: `${name} <${value}>`, kind: "email" as const })) : []),
    ...named("handle", [contact["x_handle"], contact["linkedin_url"], custom["gtm_x_handle"], custom["gtm_linkedin_url"]]),
    ...named("phone", [contact["phone"], ...readStringArray(contact, "additionalPhones")]),
  ];
}

export function readdressOldStops(db: DatabaseSync): void {
  const threads = queryAll<{ workspace_id: string; metadata_json: string; updated_at: number }>(
    db,
    `SELECT workspace_id, metadata_json, updated_at FROM entity_links
     WHERE local_kind = 'thread_message' AND json_extract(metadata_json, '$.event_type') = 'stop'`,
  );
  for (const thread of threads) {
    const from = readNonEmptyString(parseJsonObject(thread.metadata_json), "from_addr");
    const target = from ? { value: from, kind: guessTargetKind(from) ?? "handle" } : undefined;
    const known = target && queryOne(db, "SELECT digest FROM suppressions WHERE digest = ?", recordedDigests(target.value, target.kind)[0] ?? "");
    if (!target || known) continue;
    saveStop(db, target, {
      reason: "stop",
      source_workspace_id: thread.workspace_id,
      created_by: "stop-thread",
      created_at: thread.updated_at,
    });
  }
}
