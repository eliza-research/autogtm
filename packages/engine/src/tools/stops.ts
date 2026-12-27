// spec/engine/index.md, "Story: Enforce outreach safety"
import { parseJsonObject } from "../core/json.ts";
import { normalizeSuppressionTarget } from "../core/safety.ts";
import type { OutreachTarget } from "../core/safety.ts";
import type { EntityLinkRow, OutreachDraftRow, SuppressionRow, WorkspaceRow } from "../core/types.ts";
import { findEntityLink, queryAll, upsertEntityLink } from "../db/database.ts";
import { contactTargets, isTargetSuppressed, saveStop } from "../db/suppressions.ts";
import type { HomouBridge } from "../homou/bridge.ts";
import { deliverStops } from "../homou/stops.ts";
import type { EngineContext } from "./context.ts";
import { resolveHomouBridge } from "./context.ts";
import { isRecipientStopped } from "./gates.ts";
import { pauseDrafts, saveDraftStatus, takeBack } from "./review.ts";

function fenceContact(ctx: EngineContext, contact: Pick<EntityLinkRow, "workspace_id" | "local_key" | "homou_id">): void {
  upsertEntityLink(ctx.db, {
    workspaceId: contact.workspace_id,
    localKind: "contact",
    localKey: contact.local_key,
    homouTable: "contacts",
    homouId: contact.homou_id,
    metadata: { restriction: "do_not_contact", readiness: "fenced" },
  });
}

export function connectedHomous(ctx: EngineContext): HomouBridge[] {
  const bridges = new Map<string, HomouBridge>();
  for (const ws of queryAll<WorkspaceRow>(ctx.db, "SELECT * FROM workspaces WHERE deleted_at IS NULL")) {
    const bridge = resolveHomouBridge(ctx, ws);
    if (bridge && !bridges.get(bridge.baseUrl)?.hasToken) bridges.set(bridge.baseUrl, bridge);
  }
  return [...bridges.values()];
}

export async function catchUpWithHomou(
  ctx: EngineContext,
  bridges: readonly HomouBridge[],
  addresses: ReadonlyMap<string, string> = new Map(),
): Promise<{ homouUpToDate: boolean; stillInHomou: number }> {
  const deliveries = await Promise.all(bridges.map((bridge) => deliverStops(ctx.db, bridge, addresses)));
  let stillInHomou = 0;
  const outdated = queryAll<OutreachDraftRow>(
    ctx.db,
    "SELECT * FROM outreach_drafts WHERE homou_approval_id IS NOT NULL AND (status <> 'staged' OR deleted_at IS NOT NULL)",
  );
  for (const draft of outdated) {
    const review = await takeBack(ctx, draft);
    if (review.text === "waiting") stillInHomou += 1;
    else saveDraftStatus(ctx, draft, draft.status, review);
  }
  return { homouUpToDate: bridges.length > 0 && deliveries.every((delivery) => delivery.complete), stillInHomou };
}

export async function enforceStops(
  ctx: EngineContext,
  addresses: ReadonlyMap<string, string> = new Map(),
): Promise<{ homouUpToDate: boolean; paused: number; stillInHomou: number }> {
  const contacts = queryAll<EntityLinkRow>(
    ctx.db,
    `SELECT * FROM entity_links WHERE local_kind = 'contact' AND COALESCE(json_extract(metadata_json, '$.restriction'), '') <> 'do_not_contact'`,
  );
  for (const contact of contacts) {
    if (isTargetSuppressed(ctx.db, contactTargets(parseJsonObject(contact.metadata_json)))) fenceContact(ctx, contact);
  }
  const open = queryAll<OutreachDraftRow>(ctx.db, "SELECT * FROM outreach_drafts WHERE status IN ('draft', 'pending_approval', 'approved', 'staged')");
  const { paused } = await pauseDrafts(ctx, open.filter((draft) => isRecipientStopped(ctx, draft)));
  return { paused, ...(await catchUpWithHomou(ctx, connectedHomous(ctx), addresses)) };
}

export async function recordStop(
  ctx: EngineContext,
  ws: WorkspaceRow,
  stop: OutreachTarget & { reason: SuppressionRow["reason"]; contactId?: string | null },
): Promise<{ digest: string; homouBlocklistMirrored: boolean; draftsPaused: number; draftsStillInHomou: number } | { error: string }> {
  const { kind, reason, contactId } = stop;
  const value = normalizeSuppressionTarget(stop.value, kind);
  if (!value) return { error: `"${stop.value}" is not a valid ${kind}` };
  const digests = saveStop(ctx.db, { value, kind }, {
    reason,
    value_hint: reason === "gdpr_forget" ? null : `${value.slice(0, 3)}***`,
    source_workspace_id: ws.id,
    created_by: ctx.actorId,
  });
  const digest = digests[0] ?? "";
  ctx.db.prepare("UPDATE suppressions SET delivered_to_json = '[]' WHERE digest = ?").run(digest);
  if (contactId) {
    const known = findEntityLink(ctx.db, ws.id, "contact", contactId);
    fenceContact(ctx, known ?? { workspace_id: ws.id, local_key: kind === "email" ? value : contactId, homou_id: contactId });
  }
  const readable = reason === "gdpr_forget" ? new Map<string, string>() : new Map([[digest, value]]);
  const enforced = await enforceStops(ctx, readable);
  return {
    digest,
    homouBlocklistMirrored: enforced.homouUpToDate,
    draftsPaused: enforced.paused,
    draftsStillInHomou: enforced.stillInHomou,
  };
}
