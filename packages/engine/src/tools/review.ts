// spec/engine/index.md, "Story: Enforce outreach safety"
import { isJsonObject } from "../core/json.ts";
import type { OutreachDraftRow } from "../core/types.ts";
import { inTransaction, queryAll, queryOne, requireWorkspace } from "../db/database.ts";
import { holdDrafts } from "../db/suppressions.ts";
import { createHomouBridge } from "../homou/bridge.ts";
import type { HomouBridge } from "../homou/bridge.ts";
import { homouTokenRef, loadEncryptedSecret } from "../sync/secrets.ts";
import type { EngineContext } from "./context.ts";
import { resolveHomouBridge } from "./context.ts";
import { whyOutdated } from "./gates.ts";

export type ReviewState = { text: "gone" | "sent" } | { text: "waiting"; elsewhere: boolean; problem: string };

function findReviewer(ctx: EngineContext, draft: OutreachDraftRow): HomouBridge | null {
  const connected = resolveHomouBridge(ctx, requireWorkspace(ctx.db, draft.workspace_id));
  const url = draft.homou_approval_url;
  if (!url || url === connected?.baseUrl) return connected;
  const token = loadEncryptedSecret(homouTokenRef(draft.workspace_id, url), ctx.secretsPath);
  return createHomouBridge({ baseUrl: url, ...(token ? { token } : {}), fetchImpl: ctx.fetchImpl });
}

export async function takeBack(ctx: EngineContext, draft: OutreachDraftRow): Promise<ReviewState> {
  if (!draft.homou_approval_id) return { text: "gone" };
  const bridge = findReviewer(ctx, draft);
  if (!bridge) {
    return { text: "waiting", elsewhere: false, problem: "Homou is not connected, so the text waiting in its review queue cannot be withdrawn" };
  }
  const res = await bridge.denyApproval(draft.homou_approval_id);
  if (res.status === 404) {
    const problem = "The earlier text still waits in another Homou. AutoGTM takes it back when it next runs on that computer.";
    return draft.homou_approval_url ? { text: "gone" } : { text: "waiting", elsewhere: true, problem };
  }
  if (!res.ok) {
    return {
      text: "waiting",
      elsewhere: false,
      problem: `The text waiting in Homou's review queue could not be withdrawn: ${res.error ?? res.status}`,
    };
  }
  return { text: isJsonObject(res.data) && res.data["status"] === "approved" ? "sent" : "gone" };
}

export function saveDraftStatus(ctx: EngineContext, draft: OutreachDraftRow, status: OutreachDraftRow["status"] | null, review: ReviewState): void {
  const waiting = review.text === "waiting";
  ctx.db
    .prepare("UPDATE outreach_drafts SET status = COALESCE(?, status), homou_approval_id = ?, homou_approval_url = ?, updated_at = ? WHERE id = ?")
    .run(
      review.text === "sent" ? "sent" : status,
      waiting ? draft.homou_approval_id : null,
      waiting ? draft.homou_approval_url : null,
      Date.now(),
      draft.id,
    );
}

export async function readAnswers(ctx: EngineContext, workspaceId: string): Promise<string[]> {
  const failed: string[] = [];
  const staged = queryAll<OutreachDraftRow>(
    ctx.db,
    "SELECT * FROM outreach_drafts WHERE workspace_id = ? AND status = 'staged' AND homou_approval_id IS NOT NULL AND deleted_at IS NULL",
    workspaceId,
  );
  for (const draft of staged) {
    const answer = await findReviewer(ctx, draft)?.getApproval(draft.homou_approval_id ?? "");
    const { status, result } = answer?.ok && isJsonObject(answer.data) ? answer.data : {};
    const now = queryOne<OutreachDraftRow>(ctx.db, "SELECT * FROM outreach_drafts WHERE id = ?", draft.id);
    if (now?.status !== "staged" || now.homou_approval_id !== draft.homou_approval_id) continue;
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

export async function withdrawOutdated(ctx: EngineContext): Promise<number> {
  holdOutdated(ctx);
  let stillInHomou = 0;
  const outdated = queryAll<OutreachDraftRow>(
    ctx.db,
    "SELECT * FROM outreach_drafts WHERE homou_approval_id IS NOT NULL AND (status <> 'staged' OR deleted_at IS NOT NULL)",
  );
  for (const draft of outdated) {
    const review = await takeBack(ctx, draft);
    if (review.text === "waiting") stillInHomou += 1;
    else saveDraftStatus(ctx, draft, null, review);
  }
  return stillInHomou;
}

export function countHeld(ctx: EngineContext, drafts: readonly OutreachDraftRow[]): number {
  const ids = JSON.stringify(drafts.map((draft) => draft.id));
  return queryAll(ctx.db, "SELECT id FROM outreach_drafts WHERE status = 'paused_gate' AND id IN (SELECT value FROM json_each(?))", ids).length;
}
