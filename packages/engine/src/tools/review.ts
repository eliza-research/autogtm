// spec/engine/index.md, "Story: Enforce outreach safety"
import { isJsonObject } from "../core/json.ts";
import type { OutreachDraftRow } from "../core/types.ts";
import { queryAll, requireWorkspace } from "../db/database.ts";
import { createHomouBridge } from "../homou/bridge.ts";
import { homouTokenRef, loadEncryptedSecret } from "../sync/secrets.ts";
import type { EngineContext } from "./context.ts";
import { resolveHomouBridge } from "./context.ts";

export type ReviewState = { text: "gone" | "sent" } | { text: "waiting"; elsewhere: boolean; problem: string };

export async function takeBack(ctx: EngineContext, draft: OutreachDraftRow): Promise<ReviewState> {
  if (!draft.homou_approval_id) return { text: "gone" };
  const connected = resolveHomouBridge(ctx, requireWorkspace(ctx.db, draft.workspace_id));
  const url = draft.homou_approval_url;
  const token = url && loadEncryptedSecret(homouTokenRef(draft.workspace_id, url), ctx.secretsPath);
  const bridge =
    url && url !== connected?.baseUrl ? createHomouBridge({ baseUrl: url, ...(token ? { token } : {}), fetchImpl: ctx.fetchImpl }) : connected;
  if (!bridge) {
    return { text: "waiting", elsewhere: false, problem: "Homou is not connected, so the text waiting in its review queue cannot be withdrawn" };
  }
  const res = await bridge.denyApproval(draft.homou_approval_id);
  if (res.status === 404) {
    const problem = "The earlier text still waits in another Homou. AutoGTM takes it back when it next runs on that computer.";
    return url ? { text: "gone" } : { text: "waiting", elsewhere: true, problem };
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

export function saveDraftStatus(ctx: EngineContext, draft: OutreachDraftRow, status: OutreachDraftRow["status"], review: ReviewState): void {
  const waiting = review.text === "waiting";
  ctx.db
    .prepare("UPDATE outreach_drafts SET status = ?, homou_approval_id = ?, homou_approval_url = ?, updated_at = ? WHERE id = ?")
    .run(
      review.text === "sent" ? "sent" : status,
      waiting ? draft.homou_approval_id : null,
      waiting ? draft.homou_approval_url : null,
      Date.now(),
      draft.id,
    );
}

export function listOpenDrafts(ctx: EngineContext): OutreachDraftRow[] {
  return queryAll<OutreachDraftRow>(
    ctx.db,
    "SELECT * FROM outreach_drafts WHERE deleted_at IS NULL AND status IN ('draft', 'pending_approval', 'approved', 'staged')",
  );
}

export async function pauseDrafts(ctx: EngineContext, drafts: readonly OutreachDraftRow[]): Promise<{ paused: number; stillInHomou: number }> {
  const reviews = { gone: 0, waiting: 0, sent: 0 };
  for (const draft of drafts) {
    const review = await takeBack(ctx, draft);
    reviews[review.text] += 1;
    saveDraftStatus(ctx, draft, "paused_gate", review);
  }
  return { paused: reviews.gone + reviews.waiting, stillInHomou: reviews.waiting };
}
