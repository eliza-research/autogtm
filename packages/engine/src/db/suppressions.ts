// spec/engine/index.md, "Story: Enforce outreach safety"
import type { DatabaseSync } from "node:sqlite";
import { isCardSite, recipientBlocked, suppressionPersists } from "../../gen/engine.ts";
import { parseJsonObject, readNonEmptyString, readObject, readString, readStringArray } from "../core/json.ts";
import type { JsonObject } from "../core/json.ts";
import { isNumberedPage, normalizeSuppressionTarget, oldDigests, PAGE_WITHOUT_ITS_NUMBER, parentDomains, readRecipient, recordedDigests } from "../core/recipients.ts";
import type { OutreachTarget } from "../core/recipients.ts";
import type { EntityLinkRow, OutreachDraftRow, SuppressionRow } from "../core/types.ts";
import { inTransaction, queryAll, upsertEntityLink } from "./database.ts";

type NewSuppression = Pick<SuppressionRow, "digest" | "kind" | "reason" | "source_workspace_id" | "created_by"> &
  Partial<Pick<SuppressionRow, "value_hint" | "created_at" | "alias_of" | "old_code">>;

export const FROM_HOMOU = "homou";
const PAGE_FIELD = /^(?:linkedin|x|twitter|instagram|facebook|threads|bluesky|tiktok|reddit|telegram|whatsapp|discord)(?:_url|_handle|_profile)?$/;
const STOP_LABELS: ReadonlyMap<string, SuppressionRow["reason"]> = new Map([
  ["stop", "stop"],
  ["closed_stop", "stop"],
  ["unsubscribe", "unsubscribe"],
  ["unsubscribed", "unsubscribe"],
  ["opt_out", "unsubscribe"],
  ["bounce_hard", "bounce_hard"],
  ["do_not_contact", "do_not_contact"],
  ["gdpr_forget", "gdpr_forget"],
  ["competitor_conflict", "competitor_conflict"],
]);

export interface StopList {
  saved: Set<string>;
  oldCodes: Map<string, Pick<SuppressionRow, "value_hint" | "reason">>;
  holdsForNumberedPages: boolean;
}

export interface Recipient {
  contactId: string | null;
  targets: readonly OutreachTarget[];
}

interface Person {
  link: EntityLinkRow | undefined;
  contact: JsonObject;
  name: string | undefined;
  targets: OutreachTarget[];
  addresses: Set<string>;
  digests: string[];
  isStopped: boolean;
  created_by?: string;
}

interface SafetyState {
  stops: StopList;
  people: Person[];
  holds: { address: string | null; contactId: string | null }[];
}

export function readStopReason(label: string | undefined): SuppressionRow["reason"] | undefined {
  return STOP_LABELS.get(label?.toLowerCase().replaceAll(/[\s-]+/g, "_") ?? "");
}

export function insertSuppression(db: DatabaseSync, row: NewSuppression): boolean {
  const result = db
    .prepare(
      `INSERT OR IGNORE INTO suppressions (
        digest, kind, reason, value_hint, source_workspace_id, created_by, created_at, alias_of, old_code
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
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
      row.old_code ?? 0,
    );
  const isNew = Number(result.changes) > 0;
  if (!isNew && !row.old_code) saveExplanation(db, row.digest, row.alias_of ?? null);
  return isNew;
}

function saveExplanation(db: DatabaseSync, oldCode: string, aliasOf: string | null): void {
  db.prepare("UPDATE suppressions SET old_code = 0, alias_of = ? WHERE digest = ? AND old_code <> 0").run(aliasOf, oldCode);
}

export function readStops(db: DatabaseSync): StopList {
  const rows = queryAll<Pick<SuppressionRow, "digest" | "value_hint" | "reason" | "old_code">>(
    db,
    "SELECT digest, value_hint, reason, old_code FROM suppressions",
  );
  const saved = new Set(rows.map((row) => row.digest));
  return {
    saved,
    oldCodes: new Map(rows.filter((row) => row.old_code !== 0).map((row) => [row.digest, row])),
    holdsForNumberedPages: saved.has(PAGE_WITHOUT_ITS_NUMBER),
  };
}

export function withoutOldCodes(stops: StopList): StopList {
  return { saved: stops.saved, oldCodes: new Map(), holdsForNumberedPages: false };
}

function findOldCodes(stops: StopList, target: OutreachTarget): string[] {
  if (stops.oldCodes.size === 0) return [];
  const starts = new Set([...stops.oldCodes.values()].map((code) => (code.value_hint ?? "").replace(/\*+$/, "").toLowerCase()));
  return oldDigests(target, [...starts]).filter((digest) => stops.oldCodes.has(digest));
}

function withDomains(targets: readonly OutreachTarget[]): OutreachTarget[] {
  return targets.flatMap((target) => [target, ...parentDomains(target)]);
}

export function isStopped(stops: StopList, targets: readonly OutreachTarget[]): boolean {
  return withDomains(targets).some(
    (target) =>
      recordedDigests(target).some((digest) => stops.saved.has(digest)) ||
      findOldCodes(stops, target).length > 0 ||
      (stops.holdsForNumberedPages && isNumberedPage(target)),
  );
}

export function saveStop(
  db: DatabaseSync,
  stops: StopList,
  target: OutreachTarget,
  row: Omit<NewSuppression, "digest" | "kind" | "alias_of" | "old_code">,
): boolean {
  const [digest, ...aliases] = recordedDigests(target);
  if (stops.saved.has(digest) && !stops.oldCodes.has(digest)) return false;
  const isNew = insertSuppression(db, { ...row, digest, kind: target.kind });
  for (const alias of aliases) insertSuppression(db, { ...row, digest: alias, kind: target.kind, alias_of: digest });
  for (const saved of [digest, ...aliases]) {
    stops.saved.add(saved);
    stops.oldCodes.delete(saved);
  }
  return isNew;
}

export function confirmStops(db: DatabaseSync, targets: readonly OutreachTarget[], actorId: string): void {
  const digests = targets.map((target) => recordedDigests(target)[0]);
  db.prepare("UPDATE suppressions SET delivered_to_json = '[]', created_by = ? WHERE digest IN (SELECT value FROM json_each(?))").run(
    actorId,
    JSON.stringify(digests),
  );
}

export function explainOldCodes(db: DatabaseSync, stops: StopList, targets: readonly OutreachTarget[]): void {
  if (stops.oldCodes.size === 0) return;
  for (const target of withDomains(targets)) {
    for (const oldCode of findOldCodes(stops, target)) {
      const reason = stops.oldCodes.get(oldCode)?.reason ?? "stop";
      saveStop(db, stops, target, { reason, source_workspace_id: null, created_by: "older version" });
      const [digest] = recordedDigests(target);
      if (oldCode !== digest) saveExplanation(db, oldCode, digest);
      stops.oldCodes.delete(oldCode);
    }
  }
}

export function contactTargets(contact: JsonObject): OutreachTarget[] {
  const custom = readObject(contact, "custom");
  const texts = (...values: readonly unknown[]) => values.filter((value) => typeof value === "string" && value.trim().length > 0) as string[];
  const emails = texts(contact["email"], contact["inferred_email"], custom["gtm_inferred_email"], ...readStringArray(contact, "additionalEmails"));
  const name = readString(contact, "name");
  return [
    ...[...emails, ...(name ? emails.map((email) => `${name} <${email}>`) : [])].map((value) => ({ value, kind: "email" as const })),
    ...texts(contact["x_handle"], contact["linkedin_url"], custom["gtm_x_handle"], custom["gtm_linkedin_url"]).map(readRecipient),
    ...texts(contact["phone"], ...readStringArray(contact, "additionalPhones")).map((value) => ({ value, kind: "phone" as const })),
  ];
}

export function pageTargets(contact: JsonObject): OutreachTarget[] {
  return Object.entries(readObject(contact, "custom")).flatMap(([field, value]) =>
    typeof value === "string" && PAGE_FIELD.test(field) && value.trim().length > 0 ? [readRecipient(value)] : [],
  );
}

export function draftTargets(draft: OutreachDraftRow): OutreachTarget[] {
  return [
    ...(draft.recipient_email ? [{ value: draft.recipient_email, kind: "email" as const }] : []),
    ...[draft.recipient_handle, draft.post_url].flatMap((target) => (target ? [readRecipient(target)] : [])),
  ];
}

function cleanAddresses(targets: readonly OutreachTarget[]): string[] {
  return targets.flatMap(({ value, kind }) => normalizeSuppressionTarget(value, kind) ?? []);
}

function describePerson(contact: JsonObject, link?: EntityLinkRow): Person {
  const targets = contactTargets(contact);
  return {
    link,
    contact,
    name: readNonEmptyString(contact, "name")?.toLowerCase(),
    targets,
    addresses: new Set(cleanAddresses(targets)),
    digests: withDomains(targets).flatMap(recordedDigests),
    isStopped: contact["restriction"] === "do_not_contact",
  };
}

export function readSafetyState(db: DatabaseSync): SafetyState {
  const links = queryAll<EntityLinkRow>(
    db,
    `SELECT * FROM entity_links
     WHERE local_kind = 'contact' OR (local_kind = 'hold' AND json_extract(metadata_json, '$.check_stop') = 1)`,
  );
  return {
    stops: readStops(db),
    people: links.filter((link) => link.local_kind === "contact").map((link) => describePerson(parseJsonObject(link.metadata_json), link)),
    holds: links
      .filter((link) => link.local_kind === "hold")
      .map((link) => parseJsonObject(link.metadata_json))
      .map((hold) => ({
        address: cleanAddresses([readRecipient(readString(hold, "from_addr") ?? "")])[0] ?? null,
        contactId: readNonEmptyString(hold, "contact_id") ?? null,
      })),
  };
}

export function checkRecipient(state: SafetyState, workspaceId: string, { contactId, targets }: Recipient) {
  const named = state.people.filter(({ link }) => link && contactId !== null && [link.homou_id, link.id, link.local_key].includes(contactId));
  const having = (given: readonly OutreachTarget[]) => {
    const addresses = cleanAddresses(given);
    return state.people.filter((person) => addresses.some((address) => person.addresses.has(address)));
  };
  const personal = [...targets, ...named.flatMap((person) => person.targets)].filter((target) => target.kind !== "phone");
  const samePerson = [...named, ...having(personal)];
  const sameNumber = having(targets).toSorted((a, b) => Number(a.isStopped) - Number(b.isStopped));
  const person = [...samePerson, ...sameNumber].find(({ link }) => link?.workspace_id === workspaceId);
  const known = [...samePerson, ...(person ? [person] : [])];
  const everyTarget = [...targets, ...known.flatMap((other) => other.targets)];
  const everyAddress = cleanAddresses(everyTarget);
  const everyId = [contactId, ...known.map((other) => other.link?.homou_id)];
  const suppressed = suppressionPersists(isStopped(state.stops, everyTarget), samePerson.some((other) => other.isStopped));
  const possibleStopUnread = state.holds.some(
    (hold) => (hold.address !== null && everyAddress.includes(hold.address)) || (hold.contactId !== null && everyId.includes(hold.contactId)),
  );
  return {
    contactId: contactId ?? person?.link?.homou_id ?? null,
    contact: person?.contact ?? {},
    suppressed,
    possibleStopUnread,
    isBlocked: recipientBlocked(suppressed, possibleStopUnread),
  };
}

export function isRecipientBlocked(state: SafetyState, draft: OutreachDraftRow): boolean {
  return checkRecipient(state, draft.workspace_id, { contactId: draft.homou_contact_id, targets: draftTargets(draft) }).isBlocked;
}

export function listOpenDrafts(db: DatabaseSync): OutreachDraftRow[] {
  return queryAll<OutreachDraftRow>(
    db,
    "SELECT * FROM outreach_drafts WHERE deleted_at IS NULL AND status IN ('draft', 'pending_approval', 'approved', 'staged')",
  );
}

export function holdDrafts(db: DatabaseSync, drafts: readonly OutreachDraftRow[]): void {
  const hold = db.prepare("UPDATE outreach_drafts SET status = 'paused_gate', updated_at = ? WHERE id = ?");
  for (const draft of drafts) hold.run(Date.now(), draft.id);
}

function listLinksOf(db: DatabaseSync, contactId: string): EntityLinkRow[] {
  return queryAll<EntityLinkRow>(db, "SELECT * FROM entity_links WHERE local_kind = 'contact' AND homou_id = ?", contactId);
}

export function listTargetsOf(db: DatabaseSync, contactId: string): OutreachTarget[] {
  return listLinksOf(db, contactId).flatMap((link) => contactTargets(parseJsonObject(link.metadata_json)));
}

export function markDoNotContact(db: DatabaseSync, workspaceId: string, contactId: string, details: JsonObject = {}): void {
  const known = listLinksOf(db, contactId);
  const missing = { workspace_id: workspaceId, local_key: contactId, homou_id: contactId };
  for (const link of known.length > 0 ? known : [missing]) {
    upsertEntityLink(db, {
      workspaceId: link.workspace_id,
      localKind: "contact",
      localKey: link.local_key,
      homouTable: "contacts",
      homouId: link.homou_id,
      metadata: { ...(known.length > 0 ? {} : details), restriction: "do_not_contact", readiness: "fenced" },
    });
  }
}

function listCardsOfStopped(db: DatabaseSync, stops: StopList): (OutreachDraftRow & { homou_contact_id: string })[] {
  return queryAll<OutreachDraftRow & { homou_contact_id: string }>(
    db,
    "SELECT * FROM outreach_drafts WHERE homou_contact_id IS NOT NULL AND (homou_approval_id IS NOT NULL OR status IN ('staged', 'sent'))",
  ).filter((draft) => isCardSite(draft.channel) && isStopped(stops, draftTargets({ ...draft, post_url: null })));
}

function saveStopsFromThreads(db: DatabaseSync): OutreachTarget[] {
  const stops = readStops(db);
  const threads = queryAll<Pick<EntityLinkRow, "workspace_id" | "metadata_json" | "updated_at">>(
    db,
    "SELECT workspace_id, metadata_json, updated_at FROM entity_links WHERE local_kind = 'thread_message'",
  );
  return threads.flatMap((thread) => {
    const message = parseJsonObject(thread.metadata_json);
    const from = readNonEmptyString(message, "from_addr");
    const contactId = readNonEmptyString(message, "homou_contact_id");
    const reason = readStopReason(readNonEmptyString(message, "triage_bucket")) ?? (message["event_type"] === "stop" ? "stop" : undefined);
    if (!from || !reason) return [];
    const target = readRecipient(from);
    const isNew = saveStop(db, stops, target, { reason, source_workspace_id: thread.workspace_id, created_by: "stop-thread", created_at: thread.updated_at });
    if (isNew && contactId) markDoNotContact(db, thread.workspace_id, contactId);
    return [target];
  });
}

function listNumbers({ addresses }: Person): string[] {
  return [...addresses].filter((address) => address.startsWith("+"));
}

function listOwnTargets(person: Person, people: readonly Person[]): OutreachTarget[] {
  const { name, targets } = person;
  const isShared = (number: string) =>
    people.some((other) => !other.isStopped && other.addresses.has(number) && ![name, undefined].includes(other.name));
  const shared = listNumbers(person).filter(isShared);
  return targets.filter(({ value, kind }) => {
    const address = normalizeSuppressionTarget(value, kind);
    return address !== null && !shared.includes(address);
  });
}

export function applyStops(db: DatabaseSync, stoppedInHomou: readonly { contact: JsonObject; created_by: string }[] = []): OutreachDraftRow[] {
  return inTransaction(db, () => {
    const answered = saveStopsFromThreads(db);
    const state = readSafetyState(db);
    if (queryAll(db, "SELECT digest FROM suppressions WHERE old_code = 1 LIMIT 1").length > 0) {
      const drafts = queryAll<OutreachDraftRow>(db, "SELECT * FROM outreach_drafts WHERE recipient_email IS NOT NULL OR recipient_handle IS NOT NULL");
      explainOldCodes(db, state.stops, [...answered, ...state.people.flatMap((person) => person.targets), ...drafts.flatMap(draftTargets)]);
      db.exec("UPDATE suppressions SET old_code = 2 WHERE old_code = 1");
    }
    const stops = withoutOldCodes(state.stops);
    const cards = listCardsOfStopped(db, stops);
    const hasCard = (contactId: string | null | undefined) => cards.some((card) => card.homou_contact_id === contactId);
    for (const { workspace_id, homou_contact_id } of cards) {
      if (!state.people.some(({ link }) => link?.homou_id === homou_contact_id)) markDoNotContact(db, workspace_id, homou_contact_id);
    }
    const people = [...stoppedInHomou.map(({ contact, created_by }) => ({ ...describePerson(contact), isStopped: true, created_by })), ...state.people];
    for (let isDone = false; !isDone; ) {
      isDone = true;
      const nameAtNumber = (person: Person) => (person.name ? listNumbers(person).map((number) => `${number} ${person.name ?? ""}`) : []);
      const stopped = new Set(people.filter((person) => person.isStopped).flatMap(nameAtNumber));
      const isSameAsStopped = (person: Person) =>
        hasCard(person.link?.homou_id) || person.digests.some((digest) => stops.saved.has(digest)) || nameAtNumber(person).some((name) => stopped.has(name));
      for (const person of people.filter((other) => !other.isStopped && isSameAsStopped(other))) {
        person.isStopped = true;
        if (person.link) markDoNotContact(db, person.link.workspace_id, person.link.homou_id);
        isDone = false;
      }
      for (const person of people.filter((other) => other.isStopped)) {
        const { workspace_id = null } = person.link ?? {};
        const row = { reason: "do_not_contact", source_workspace_id: workspace_id, created_by: person.created_by ?? "contact" } as const;
        for (const target of listOwnTargets(person, people)) {
          if (saveStop(db, stops, target, row)) isDone = false;
        }
      }
    }
    const { holdsForNumberedPages } = state.stops;
    const drafts = listOpenDrafts(db).filter(
      (draft) => hasCard(draft.homou_contact_id) || isRecipientBlocked({ ...state, stops: { ...stops, holdsForNumberedPages } }, draft),
    );
    holdDrafts(db, drafts);
    return drafts;
  });
}
