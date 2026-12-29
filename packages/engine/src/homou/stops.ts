// spec/engine/index.md, "Story: Enforce outreach safety"
import type { DatabaseSync } from "node:sqlite";
import { isJsonObject, readNonEmptyString, readObject } from "../core/json.ts";
import type { JsonObject } from "../core/json.ts";
import { isExactlyOne, recordedDigests } from "../core/recipients.ts";
import type { OutreachTarget } from "../core/recipients.ts";
import { sha256Hex } from "../core/safety.ts";
import type { SuppressionRow, WorkspaceRow } from "../core/types.ts";
import { inTransaction, queryAll } from "../db/database.ts";
import {
  applyStops,
  contactTargets,
  explainOldCodes,
  FROM_HOMOU,
  isStopped,
  markDoNotContact,
  pageTargets,
  readStops,
  withoutOldCodes,
} from "../db/suppressions.ts";
import { normalizeHomouBaseUrl } from "./bridge.ts";
import type { HomouBridge } from "./bridge.ts";
import { contactFromHomou } from "./mirror.ts";

export interface ConnectedHomou {
  workspaceId: string;
  bridge: HomouBridge;
  readable?: { digest: string; value: string };
}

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

async function fillNeverEmailList({ bridge, readable }: ConnectedHomou, stops: readonly SuppressionRow[]): Promise<boolean> {
  const listable = stops.filter(
    (stop) => (stop.kind === "email" || stop.kind === "domain") && stop.alias_of === null && stop.created_by !== FROM_HOMOU,
  );
  for (const reason of new Set(listable.map((stop) => mapReason(stop.reason)))) {
    const digests = listable.filter((stop) => mapReason(stop.reason) === reason).map((stop) => stop.digest);
    const values = readable && digests.includes(readable.digest) ? { values: [readable.value] } : {};
    const answer = await bridge.addBlocklist({ ...values, digests, reason, sticky: true });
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

function everyTarget(contact: JsonObject): OutreachTarget[] {
  return [...contactTargets(contact), ...pageTargets(contact)];
}

export function isSilenced(contact: JsonObject): boolean {
  return Object.values(readObject(contact, "dnd")).includes(true);
}

async function readAllContacts(bridge: HomouBridge): Promise<JsonObject[] | null> {
  const contacts: JsonObject[] = [];
  for (let offset = 0; ; offset += PAGE_SIZE) {
    const page = await bridge.queryContacts({ cold: "last", limit: PAGE_SIZE, offset });
    const rows = isJsonObject(page.data) ? page.data["rows"] : undefined;
    if (!page.ok || !Array.isArray(rows)) return null;
    contacts.push(...rows.filter(isJsonObject));
    if (rows.length < PAGE_SIZE) return contacts;
  }
}

function listStoppedIds(db: DatabaseSync): Set<string> {
  const links = queryAll<{ homou_id: string }>(
    db,
    "SELECT homou_id FROM entity_links WHERE local_kind = 'contact' AND json_extract(metadata_json, '$.restriction') = 'do_not_contact'",
  );
  return new Set(links.map((link) => link.homou_id));
}

function ownerFinder(db: DatabaseSync, workspaceId: string): (contact: JsonObject) => string | undefined {
  const connected = queryAll<WorkspaceRow>(db, "SELECT * FROM workspaces WHERE deleted_at IS NULL AND homou_url IS NOT NULL");
  const urlOf = (ws: WorkspaceRow | undefined) => normalizeHomouBaseUrl(ws?.homou_url ?? "");
  const url = urlOf(connected.find((ws) => ws.id === workspaceId));
  const inSameHomou = connected.filter((ws) => urlOf(ws) === url);
  return (contact) => {
    const projectId = readNonEmptyString(contact, "projectId");
    if (projectId) return inSameHomou.find((ws) => ws.homou_project_id === projectId)?.id;
    return inSameHomou.length > 1 ? undefined : workspaceId;
  };
}

export function learnStops(db: DatabaseSync, workspaceId: string, contacts: readonly JsonObject[]): number {
  return inTransaction(db, () => {
    const findOwner = ownerFinder(db, workspaceId);
    const stops = readStops(db);
    explainOldCodes(db, stops, contacts.flatMap(contactTargets));
    const stoppedIds = listStoppedIds(db);
    const isKnown = (contact: JsonObject) =>
      stoppedIds.has(String(contact["id"])) &&
      contactTargets(contact).every((target) => target.kind === "phone" || !isExactlyOne(target) || stops.saved.has(recordedDigests(target)[0]));
    const isStoppedHere = (contact: JsonObject) =>
      stoppedIds.has(String(contact["id"])) || isStopped(withoutOldCodes(stops), everyTarget(contact));
    const unknown = contacts.filter((contact) => (isSilenced(contact) || isStoppedHere(contact)) && !isKnown(contact));
    if (unknown.length === 0) return 0;
    for (const contact of unknown) {
      const owner = findOwner(contact);
      markDoNotContact(db, owner ?? workspaceId, String(contact["id"]), owner ? contactFromHomou(contact) : {});
    }
    const silenced = unknown.filter(isSilenced);
    const unowned = unknown.filter((contact) => !isSilenced(contact) && !findOwner(contact));
    applyStops(db, [...silenced.map((contact) => ({ contact, created_by: FROM_HOMOU })), ...unowned.map((contact) => ({ contact, created_by: "contact" }))]);
    return silenced.length;
  });
}

async function silenceContacts(db: DatabaseSync, bridge: HomouBridge, contacts: readonly JsonObject[]): Promise<boolean> {
  const stoppedIds = listStoppedIds(db);
  const stops = withoutOldCodes(readStops(db));
  const fromHomou = new Set(queryAll<{ digest: string }>(db, "SELECT digest FROM suppressions WHERE created_by = ?", FROM_HOMOU).map((stop) => stop.digest));
  const saidHere = { ...stops, saved: new Set([...stops.saved].filter((digest) => !fromHomou.has(digest))) };
  for (const contact of contacts) {
    const id = readNonEmptyString(contact, "id");
    const dnd = readObject(contact, "dnd");
    const isStoppedHere = isSilenced(contact)
      ? isStopped(saidHere, everyTarget(contact))
      : stoppedIds.has(id ?? "") || isStopped(stops, everyTarget(contact));
    if (!id || dnd["all"] === true || !isStoppedHere) continue;
    if (!(await bridge.updateContact(id, { dnd: { ...dnd, all: true } })).ok) return false;
  }
  return true;
}

export async function exchangeStops(
  db: DatabaseSync,
  homous: readonly ConnectedHomou[],
): Promise<{ complete: boolean; delivered: number; learned: number }> {
  const read = await Promise.all(homous.map(async (homou) => ({ ...homou, contacts: await readAllContacts(homou.bridge) })));
  const learned = read.map(({ workspaceId, contacts }) => learnStops(db, workspaceId, contacts ?? []));
  const delivered = await Promise.all(
    read.map(async ({ contacts, ...homou }) => {
      const { bridge } = homou;
      const stops = undeliveredStops(db, bridge.baseUrl);
      const isListed = await fillNeverEmailList(homou, stops);
      if (!isListed || !contacts || !(await silenceContacts(db, bridge, contacts))) return null;
      const save = db.prepare("UPDATE suppressions SET delivered_to_json = json_insert(delivered_to_json, '$[#]', ?) WHERE digest = ?");
      for (const stop of stops) save.run(bridge.baseUrl, stop.digest);
      return stops.length;
    }),
  );
  const sum = (counts: readonly (number | null)[]) => counts.reduce<number>((total, count) => total + (count ?? 0), 0);
  return { complete: homous.length > 0 && !delivered.includes(null), delivered: sum(delivered), learned: sum(learned) };
}
