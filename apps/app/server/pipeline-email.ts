// spec/app/index.md, "Approval covers the text on the screen"
import { Schema as S } from "effect";
import type { DraftDecision, Preview } from "../src/console/view.ts";
import { EngineFailure } from "./engine-runner.ts";
import { str } from "./ledger-reader.ts";
import type { Scope } from "./pipeline-bridge.ts";
import { changed, readRecord } from "./pipeline-records.ts";

const refuse = (status: number, message: string): never => { throw new EngineFailure(status, message); };
const web = /https?:\/\/[^\s<>"']+/u;

const prepared = S.Struct({
  preview: S.String, held: S.Array(S.Struct({ contactId: S.String, reason: S.String })),
  emails: S.Array(S.Struct({
    contactId: S.String, accountId: S.String, target: S.String, name: S.String, subject: S.String, body: S.String,
  })),
});
interface Selection {
  readonly contactIds: readonly string[]; readonly accountId?: string; readonly subject?: string; readonly preview?: string;
}

async function prepare({ engine, flags }: Scope, project: string, input: Selection) {
  const reply = S.decodeUnknownOption(prepared)(await engine.write([...flags, "prospecting", project], { op: input.preview ? "draft" : "preview", ...input }));
  return reply._tag === "Some" ? reply.value : refuse(502, "The emails came back in an unexpected form. Refresh and check the inbox.");
}

export async function previewEmails(current: Scope, project: string, contactIds: readonly string[]): Promise<Preview> {
  const { preview, held, emails } = await prepare(current, project, { contactIds });
  return {
    preview, held, emails: emails.map(({ target, accountId, ...email }) => ({
      ...email, to: target, from: str(readRecord(current.dbPath, project, "account", accountId).sender, accountId),
    })),
  };
}

const approved = S.Struct({ action: S.Literal("create"), contactIds: S.NonEmptyArray(S.String), preview: S.NonEmptyString });

export async function createDrafts(current: Scope, project: string, body: unknown) {
  const input = S.decodeUnknownOption(approved)(body);
  if (input._tag === "None") return refuse(400, "Preview the emails first.");
  const { contactIds, preview } = input.value;
  await prepare(current, project, { contactIds, preview });
}

type Edit = Extract<DraftDecision, { action: "edit" }>;
interface Original { readonly subject: string | null; readonly phase: string; readonly packet: Record<string, unknown> }

function openerSource({ dbPath }: Scope, project: string, contactId: string) {
  const read = (collection: string, key: string) => key ? readRecord(dbPath, project, collection, key) : {};
  const buyer = read("prospect-buyer", contactId);
  const { sources } = read("contact", contactId);
  const places = [read("prospect-opener", contactId).source, ...Array.isArray(sources) ? sources as unknown[] : [], buyer.evidence,
    read("prospect-company", str(buyer.domain)).evidence];
  return places.map(place => web.exec(str(place))?.[0]).find(Boolean) ?? refuse(400, "Add the public page this sentence comes from.");
}

export async function rewriteDraft(current: Scope, project: string, original: Original, input: Edit, reviewer: string) {
  const { engine, flags, dbPath } = current;
  const { packet, phase } = original;
  const contactId = str(packet.contactId);
  if (phase !== "Draft" && phase !== "Approved") return refuse(409, changed);
  if (!contactId || packet.kind !== "message" || !str(packet.id).startsWith("prospect-")) {
    return refuse(409, "This text came from elsewhere. Skip it, then prepare a new one.");
  }
  const opener = input.opener?.trim();
  if (opener && opener !== str(readRecord(dbPath, project, "prospect-opener", contactId).text)) {
    const view = await engine.read([...flags, "prospecting", project]) as { revision?: unknown };
    const source = input.source?.trim() || openerSource(current, project, contactId);
    await engine.write([...flags, "prospecting", project], { op: "opener", contactId, text: opener, source, revision: str(view.revision), reviewer });
  }
  await engine.write([...flags, "reconcile", project,
    JSON.stringify({ id: str(packet.id), outcome: "cancelled", evidence: "Edited. A new draft replaces it", reviewer })]);
  const choice = { contactIds: [contactId], accountId: str(packet.accountId), subject: input.subject?.trim() || original.subject || undefined };
  const { preview, held } = await prepare(current, project, choice);
  if (held[0]) return refuse(409, "The old draft is skipped. No new one was made: " + held[0].reason);
  await prepare(current, project, { ...choice, preview });
}
