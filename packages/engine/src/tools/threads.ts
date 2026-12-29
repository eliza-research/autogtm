// spec/engine/index.md, "Story: Enforce outreach safety"
import { parseJsonObject, readNonEmptyString, readString } from "../core/json.ts";
import type { JsonObject } from "../core/json.ts";
import { readRecipient } from "../core/recipients.ts";
import { listEntityLinks, queryAll, queryOne } from "../db/database.ts";
import { checkRecipient, readSafetyState } from "../db/suppressions.ts";
import type { EngineContext } from "./context.ts";

const ANSWER = "reply:";
const EVERY = -1;

export function answerKey(messageId: string): string {
  return `${ANSWER}${messageId}`;
}

export function isAnswerKey(sequenceKey: string | null | undefined): boolean {
  return sequenceKey?.startsWith(ANSWER) ?? false;
}

export function findCompanyOf(ctx: EngineContext, workspaceId: string, address: string): string | null {
  const company = queryOne<{ homou_id: string }>(
    ctx.db,
    "SELECT homou_id FROM entity_links WHERE workspace_id = ? AND local_kind = 'org' AND ? IN (local_key, json_extract(metadata_json, '$.canonical_domain')) LIMIT 1",
    workspaceId,
    address.toLowerCase().replace(/^.*@/, ""),
  );
  return company?.homou_id ?? null;
}

export function listThreads(ctx: EngineContext, workspaceId: string, limit = EVERY): JsonObject[] {
  const answers = queryAll<{ sequence_key: string }>(
    ctx.db,
    `SELECT sequence_key FROM outreach_drafts
     WHERE workspace_id = ? AND deleted_at IS NULL AND sequence_key LIKE ?
       AND (status = 'sent' OR (status IN ('pending_approval', 'approved', 'staged') AND (expires_at IS NULL OR expires_at > ?)))`,
    workspaceId,
    `${ANSWER}%`,
    Date.now(),
  );
  const answered = new Set(answers.map((draft) => draft.sequence_key));
  const state = readSafetyState(ctx.db);
  return listEntityLinks(ctx.db, workspaceId, "thread_message", limit).map((link) => {
    const thread = parseJsonObject(link.metadata_json);
    const isHot = thread["thread_status"] === "hot";
    if (!isHot && thread["check_stop"] !== true) return thread;
    const contactId = readNonEmptyString(thread, "homou_contact_id") ?? null;
    const { suppressed } = checkRecipient(state, workspaceId, { contactId, targets: [readRecipient(readString(thread, "from_addr") ?? "")] });
    if (suppressed) return { ...thread, thread_status: "closed_stop", check_stop: false };
    return isHot && answered.has(answerKey(link.homou_id)) ? { ...thread, thread_status: "answered" } : thread;
  });
}
