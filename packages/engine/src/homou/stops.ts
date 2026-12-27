// spec/engine/index.md, "Story: Enforce outreach safety"
import type { DatabaseSync } from "node:sqlite";
import { isJsonObject, readNonEmptyString, readObject } from "../core/json.ts";
import { sha256Hex } from "../core/safety.ts";
import type { SuppressionRow } from "../core/types.ts";
import { queryAll } from "../db/database.ts";
import { contactTargets, isTargetSuppressed } from "../db/suppressions.ts";
import type { HomouBridge } from "./bridge.ts";

const PAGE_SIZE = 500;

export function undeliveredStops(db: DatabaseSync, homouUrl: string): SuppressionRow[] {
  return queryAll<SuppressionRow>(
    db,
    "SELECT * FROM suppressions WHERE NOT EXISTS (SELECT 1 FROM json_each(delivered_to_json) WHERE value = ?) ORDER BY created_at ASC",
    homouUrl,
  );
}

export function forgetDelivery(db: DatabaseSync, homouUrl: string): void {
  db.prepare(
    `UPDATE suppressions SET delivered_to_json = (SELECT json_group_array(value) FROM json_each(delivered_to_json) WHERE value <> ?)
     WHERE EXISTS (SELECT 1 FROM json_each(delivered_to_json) WHERE value = ?)`,
  ).run(homouUrl, homouUrl);
}

function mapReason(reason: SuppressionRow["reason"]): "unsubscribed" | "bounced" | "manual" | "competitor_conflict" {
  if (reason === "competitor_conflict") return "competitor_conflict";
  if (reason === "unsubscribe" || reason === "stop") return "unsubscribed";
  if (reason === "bounce_hard") return "bounced";
  return "manual";
}

async function fillNeverEmailList(bridge: HomouBridge, stops: readonly SuppressionRow[], addresses: ReadonlyMap<string, string>): Promise<boolean> {
  const listable = stops.filter((stop) => (stop.kind === "email" || stop.kind === "domain") && stop.alias_of === null);
  for (const reason of new Set(listable.map((stop) => mapReason(stop.reason)))) {
    const digests = listable.filter((stop) => mapReason(stop.reason) === reason).map((stop) => stop.digest);
    const values = digests.flatMap((digest) => addresses.get(digest) ?? []);
    const answer = await bridge.addBlocklist({ ...(values.length > 0 ? { values } : {}), digests, reason, sticky: true });
    const listed = Array.isArray(answer.data) ? answer.data.filter(isJsonObject) : [];
    const known = new Set(
      listed.flatMap((entry) => {
        const value = readNonEmptyString(entry, "value") ?? "";
        return [entry["digest"], value.replace(/^sha256:/, ""), sha256Hex(value)];
      }),
    );
    if (!answer.ok || !digests.every((digest) => known.has(digest))) return false;
  }
  return true;
}

async function silenceContacts(db: DatabaseSync, bridge: HomouBridge): Promise<boolean> {
  const restricted = new Set(
    queryAll<{ homou_id: string }>(
      db,
      "SELECT homou_id FROM entity_links WHERE local_kind = 'contact' AND json_extract(metadata_json, '$.restriction') = 'do_not_contact'",
    ).map((link) => link.homou_id),
  );
  for (let offset = 0; ; offset += PAGE_SIZE) {
    const page = await bridge.queryContacts({ cold: "last", limit: PAGE_SIZE, offset });
    const rows = isJsonObject(page.data) ? page.data["rows"] : undefined;
    if (!page.ok || !Array.isArray(rows)) return false;
    for (const contact of rows.filter(isJsonObject)) {
      const id = readNonEmptyString(contact, "id");
      if (!id || readObject(contact, "dnd")["all"] === true) continue;
      if (!restricted.has(id) && !isTargetSuppressed(db, contactTargets(contact))) continue;
      if (!(await bridge.updateContact(id, { dnd: { all: true } })).ok) return false;
    }
    if (rows.length < PAGE_SIZE) return true;
  }
}

export async function deliverStops(
  db: DatabaseSync,
  bridge: HomouBridge,
  addresses: ReadonlyMap<string, string> = new Map(),
): Promise<{ complete: boolean; delivered: number }> {
  const stops = undeliveredStops(db, bridge.baseUrl);
  if (stops.length === 0) return { complete: true, delivered: 0 };
  const listed = await fillNeverEmailList(bridge, stops, addresses);
  const silenced = await silenceContacts(db, bridge);
  if (!listed || !silenced) return { complete: false, delivered: 0 };
  for (const stop of stops) {
    db.prepare("UPDATE suppressions SET delivered_to_json = json_insert(delivered_to_json, '$[#]', ?) WHERE digest = ?").run(
      bridge.baseUrl,
      stop.digest,
    );
  }
  return { complete: true, delivered: stops.length };
}
