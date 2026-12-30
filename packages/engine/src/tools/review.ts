// spec/engine/index.md, "Story: Enforce outreach safety"
import { draftAfterCard, isCardSite } from "../../gen/engine.ts";
import { isJsonObject, readNonEmptyString, readNumber, readString } from "../core/json.ts";
import type { JsonObject } from "../core/json.ts";
import { readRecipient } from "../core/recipients.ts";
import { computeCopySha256 } from "../core/safety.ts";
import type { OutreachDraftRow } from "../core/types.ts";
import { inTransaction, queryAll, queryOne, requireWorkspace } from "../db/database.ts";
import { applyStops, holdDrafts, isStopped, markDoNotContact, readStops, withoutOldCodes } from "../db/suppressions.ts";
import { createHomouBridge } from "../homou/bridge.ts";
import type { HomouBridge } from "../homou/bridge.ts";
import { homouTokenRef, loadEncryptedSecret } from "../sync/secrets.ts";
import type { EngineContext } from "./context.ts";
import { listSome, resolveHomouBridge } from "./context.ts";
import { whyOutdated } from "./gates.ts";

const UNDO_MS = 10_000;
const MOST_CARDS = 1000;

export type ReviewState =
  | { text: "gone" }
  | { text: "sent"; body?: string | undefined; page?: string | undefined; post?: string | undefined }
  | { text: "waiting"; canGoOn: boolean; problem: string; card?: string; url?: string; isAnswered?: true };

export interface LeftInHomou {
  stillInHomou: number;
  cards: string[];
}

export function pressSkip(cards: readonly string[]): string {
  return `Still waiting in Homou under For review: ${listSome(cards)}. AutoGTM cannot take a card back, so a person has to press Skip there. Once Homou has a STOP, it no longer takes "I sent it" for that person`;
}

export function describeLeft({ stillInHomou, cards }: LeftInHomou): { draftsStillInHomou: number; pressSkip?: string } {
  return { draftsStillInHomou: stillInHomou, ...(cards.length > 0 ? { pressSkip: pressSkip(cards) } : {}) };
}

function readCard(data: JsonObject): string {
  const answer = readString(data, "status") ?? "";
  const isFinal = answer === "sent" ? readNumber(data, "notedAt") !== undefined : Date.now() - (readNumber(data, "decidedAt") ?? 0) >= UNDO_MS;
  return draftAfterCard(answer, !isFinal);
}

function describeSent(draft: OutreachDraftRow, card: JsonObject): ReviewState {
  const address = readNonEmptyString(card, "address");
  return { text: "sent", body: readNonEmptyString(card, "text"), ...(draft.message_kind === "comment" ? { post: address } : { page: address }) };
}

function findReviewer(ctx: EngineContext, draft: OutreachDraftRow): HomouBridge | null {
  const connected = resolveHomouBridge(ctx, requireWorkspace(ctx.db, draft.workspace_id));
  const url = draft.homou_approval_url;
  if (!url || url === connected?.baseUrl) return connected;
  const token = loadEncryptedSecret(homouTokenRef(draft.workspace_id, url), ctx.secretsPath);
  return createHomouBridge({ baseUrl: url, ...(token ? { token } : {}), fetchImpl: ctx.fetchImpl });
}

async function lookAtCard(bridge: HomouBridge | null, draft: OutreachDraftRow, cardId: string): Promise<ReviewState> {
  const res = await bridge?.getSocial(cardId);
  const isElsewhere = res?.status === 404 && !draft.homou_approval_url;
  if (res?.status === 404 && !isElsewhere) return { text: "gone" };
  const data = res?.ok && isJsonObject(res.data) ? res.data : {};
  const after = readCard(data);
  if (after !== "staged") return after === "sent" ? describeSent(draft, data) : { text: "gone" };
  const card = `${readNonEmptyString(data, "contactName") ?? draft.recipient_handle ?? draft.recipient_email ?? "somebody"} on ${draft.channel}`;
  if (draftAfterCard(readString(data, "status") ?? "", false) !== "staged") {
    const problem = `A person answered the card for ${card} in Homou a moment ago and can still take that back. Try again in a few seconds`;
    return { text: "waiting", canGoOn: false, problem, isAnswered: true };
  }
  if (res?.ok || isElsewhere) return { text: "waiting", canGoOn: true, problem: pressSkip([card]), card, ...(res?.ok && bridge ? { url: bridge.baseUrl } : {}) };
  return { text: "waiting", canGoOn: false, problem: `Homou did not say what became of the card for ${card}: ${res?.error ?? "it is not connected"}`, card };
}

export async function takeBack(ctx: EngineContext, draft: OutreachDraftRow): Promise<ReviewState> {
  if (!draft.homou_approval_id) return { text: "gone" };
  const bridge = findReviewer(ctx, draft);
  if (isCardSite(draft.channel)) return lookAtCard(bridge, draft, draft.homou_approval_id);
  if (!bridge) {
    return { text: "waiting", canGoOn: false, problem: "Homou is not connected, so the text waiting in its review queue cannot be withdrawn" };
  }
  const res = await bridge.denyApproval(draft.homou_approval_id);
  if (res.status === 404) {
    const problem = "The earlier text still waits in another Homou. AutoGTM takes it back when it next runs on that computer.";
    return draft.homou_approval_url ? { text: "gone" } : { text: "waiting", canGoOn: true, problem };
  }
  if (!res.ok) {
    return {
      text: "waiting",
      canGoOn: false,
      problem: `The text waiting in Homou's review queue could not be withdrawn: ${res.error ?? res.status}`,
    };
  }
  return { text: isJsonObject(res.data) && res.data["status"] === "approved" ? "sent" : "gone" };
}

export function saveDraftStatus(ctx: EngineContext, draft: OutreachDraftRow, status: OutreachDraftRow["status"] | null, review: ReviewState): void {
  const waiting = review.text === "waiting";
  const url = (waiting ? review.url : undefined) ?? draft.homou_approval_url;
  const { body = null, page = null, post = null } = review.text === "sent" ? review : {};
  ctx.db
    .prepare(
      `UPDATE outreach_drafts
       SET status = COALESCE(?, status), body = COALESCE(?, body), copy_sha256 = COALESCE(?, copy_sha256),
           recipient_handle = COALESCE(?, recipient_handle), post_url = COALESCE(?, post_url),
           homou_approval_id = ?, homou_approval_url = ?, updated_at = ?
       WHERE id = ?`,
    )
    .run(
      review.text === "sent" ? "sent" : status,
      body,
      body === null ? null : computeCopySha256(draft.subject, body),
      page,
      post,
      waiting ? draft.homou_approval_id : null,
      waiting ? url : null,
      Date.now(),
      draft.id,
    );
  if (page !== null) applyStops(ctx.db);
}

export async function stopPeopleOnCards(ctx: EngineContext, bridges: readonly HomouBridge[]): Promise<OutreachDraftRow[]> {
  const followed = queryAll<OutreachDraftRow & { homou_contact_id: string }>(
    ctx.db,
    `SELECT * FROM outreach_drafts
     WHERE homou_approval_id IS NOT NULL AND message_kind <> 'comment' AND homou_contact_id IS NOT NULL AND homou_contact_id NOT IN (
       SELECT homou_id FROM entity_links WHERE local_kind = 'contact' AND json_extract(metadata_json, '$.restriction') = 'do_not_contact'
     )`,
  );
  if (followed.length === 0) return [];
  const lists = await Promise.all(bridges.map(async (bridge) => bridge.listSocial({ limit: MOST_CARDS })));
  const cards = lists.flatMap(({ ok, data }) => (ok && Array.isArray(data) ? data.filter(isJsonObject) : []));
  const pages = new Map(cards.map((card) => [card["id"], readNonEmptyString(card, "address")]));
  const stops = withoutOldCodes(readStops(ctx.db));
  const stopped = followed.filter((draft) => {
    const page = pages.get(draft.homou_approval_id);
    return page !== undefined && isStopped(stops, [readRecipient(page)]);
  });
  for (const { workspace_id, homou_contact_id } of stopped) markDoNotContact(ctx.db, workspace_id, homou_contact_id);
  return stopped.length > 0 ? applyStops(ctx.db) : [];
}

export async function readAnswers(ctx: EngineContext, workspaceId: string): Promise<string[]> {
  const failed: string[] = [];
  const staged = queryAll<OutreachDraftRow>(
    ctx.db,
    "SELECT * FROM outreach_drafts WHERE workspace_id = ? AND status = 'staged' AND homou_approval_id IS NOT NULL AND deleted_at IS NULL",
    workspaceId,
  );
  for (const draft of staged) {
    const isCard = isCardSite(draft.channel);
    const reviewer = findReviewer(ctx, draft);
    const answer = await (isCard ? reviewer?.getSocial(draft.homou_approval_id ?? "") : reviewer?.getApproval(draft.homou_approval_id ?? ""));
    const { status, result } = answer?.ok && isJsonObject(answer.data) ? answer.data : {};
    const now = queryOne<OutreachDraftRow>(ctx.db, "SELECT * FROM outreach_drafts WHERE id = ?", draft.id);
    if (now?.status !== "staged" || now.homou_approval_id !== draft.homou_approval_id) continue;
    if (isCard) {
      const card = answer?.ok && isJsonObject(answer.data) ? answer.data : {};
      const after = readCard(card);
      if (after === "sent") saveDraftStatus(ctx, draft, after, describeSent(draft, card));
      if (after === "skipped" || after === "expired") saveDraftStatus(ctx, draft, after, { text: "gone" });
      continue;
    }
    if (status === "approved") saveDraftStatus(ctx, draft, "sent", { text: "sent" });
    if (status === "failed") failed.push(typeof result === "string" ? result : "Homou gave no reason");
    if (status === "failed" || status === "denied" || status === "expired") saveDraftStatus(ctx, draft, "skipped", { text: "gone" });
  }
  return failed;
}

export function holdOutdated(ctx: EngineContext): { draft: OutreachDraftRow; reasons: string[] }[] {
  return inTransaction(ctx.db, () => {
    const staged = queryAll<OutreachDraftRow>(ctx.db, "SELECT * FROM outreach_drafts WHERE status = 'staged' AND deleted_at IS NULL");
    const outdated = staged
      .map((draft) => ({ draft, reasons: whyOutdated(ctx, requireWorkspace(ctx.db, draft.workspace_id), draft) }))
      .filter(({ reasons }) => reasons.length > 0);
    holdDrafts(ctx.db, outdated.map(({ draft }) => draft));
    return outdated;
  });
}

export async function withdrawOutdated(ctx: EngineContext): Promise<LeftInHomou> {
  holdOutdated(ctx);
  const left: LeftInHomou = { stillInHomou: 0, cards: [] };
  let wasSent = false;
  const outdated = queryAll<OutreachDraftRow>(
    ctx.db,
    "SELECT * FROM outreach_drafts WHERE homou_approval_id IS NOT NULL AND (status <> 'staged' OR deleted_at IS NOT NULL)",
  );
  for (const draft of outdated) {
    const review = await takeBack(ctx, draft);
    if (review.text !== "waiting") {
      saveDraftStatus(ctx, draft, null, review);
      wasSent ||= review.text === "sent";
      continue;
    }
    if (review.isAnswered) continue;
    left.stillInHomou += 1;
    if (review.card) left.cards.push(review.card);
  }
  return wasSent ? withdrawOutdated(ctx) : left;
}

export function countHeld(ctx: EngineContext, drafts: readonly OutreachDraftRow[]): number {
  const ids = JSON.stringify(drafts.map((draft) => draft.id));
  return queryAll(ctx.db, "SELECT id FROM outreach_drafts WHERE status = 'paused_gate' AND id IN (SELECT value FROM json_each(?))", ids).length;
}
