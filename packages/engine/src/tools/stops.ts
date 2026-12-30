// spec/engine/index.md, "Story: Enforce outreach safety"
import { guessTargetKind, hashSuppressionTarget, normalizeSuppressionTarget } from "../core/recipients.ts";
import type { OutreachTarget } from "../core/recipients.ts";
import type { OutreachDraftRow, SuppressionRow, WorkspaceRow } from "../core/types.ts";
import { inTransaction, queryAll } from "../db/database.ts";
import { applyStops, confirmStops, explainOldCodes, listTargetsOf, markDoNotContact, readStops, saveStop } from "../db/suppressions.ts";
import { exchangeStops } from "../homou/stops.ts";
import type { ConnectedHomou } from "../homou/stops.ts";
import type { EngineContext } from "./context.ts";
import { resolveHomouBridge } from "./context.ts";
import { countHeld, describeLeft, stopPeopleOnCards, withdrawOutdated } from "./review.ts";
import type { LeftInHomou } from "./review.ts";

export function connectedHomous(ctx: EngineContext): ConnectedHomou[] {
  const homous = new Map<string, ConnectedHomou>();
  for (const ws of queryAll<WorkspaceRow>(ctx.db, "SELECT * FROM workspaces WHERE deleted_at IS NULL")) {
    const bridge = resolveHomouBridge(ctx, ws);
    if (bridge && !homous.get(bridge.baseUrl)?.bridge.hasToken) homous.set(bridge.baseUrl, { workspaceId: ws.id, bridge });
  }
  return [...homous.values()];
}

export async function catchUpWithHomou(
  ctx: EngineContext,
  homous: readonly ConnectedHomou[],
): Promise<LeftInHomou & { homouUpToDate: boolean; stoppedInHomou: number; heldForCards: OutreachDraftRow[] }> {
  const heldForCards = await stopPeopleOnCards(ctx, homous.map(({ bridge }) => bridge));
  const { complete, learned } = await exchangeStops(ctx.db, homous);
  return { homouUpToDate: complete, stoppedInHomou: learned, heldForCards, ...(await withdrawOutdated(ctx)) };
}

export async function enforceStops(
  ctx: EngineContext,
  homous = connectedHomous(ctx),
): Promise<LeftInHomou & { homouUpToDate: boolean; paused: number }> {
  const held = applyStops(ctx.db);
  const { homouUpToDate, heldForCards, stillInHomou, cards } = await catchUpWithHomou(ctx, homous);
  return { homouUpToDate, paused: countHeld(ctx, [...held, ...heldForCards]), stillInHomou, cards };
}

export async function recordStop(
  ctx: EngineContext,
  ws: WorkspaceRow,
  stop: OutreachTarget & { reason: SuppressionRow["reason"]; contactId?: string | null },
): Promise<(ReturnType<typeof describeLeft> & { digest: string; homouBlocklistMirrored: boolean; draftsPaused: number }) | { error: string }> {
  const { reason, contactId } = stop;
  const kind = stop.kind === "handle" ? (guessTargetKind(stop.value) ?? "handle") : stop.kind;
  const value = normalizeSuppressionTarget(stop.value, kind);
  if (!value) return { error: `"${stop.value}" is not a valid ${kind}` };
  const digest = hashSuppressionTarget(value, kind);
  inTransaction(ctx.db, () => {
    const stops = readStops(ctx.db);
    explainOldCodes(ctx.db, stops, [{ value: stop.value, kind }]);
    saveStop(ctx.db, stops, { value, kind }, {
      reason,
      value_hint: reason === "gdpr_forget" ? null : `${value.slice(0, 3)}***`,
      source_workspace_id: ws.id,
      created_by: ctx.actorId,
    });
    confirmStops(ctx.db, [{ value, kind }, ...(contactId ? listTargetsOf(ctx.db, contactId) : [])], ctx.actorId);
    if (contactId) markDoNotContact(ctx.db, ws.id, contactId);
  });
  const ownUrl = reason === "gdpr_forget" ? undefined : resolveHomouBridge(ctx, ws)?.baseUrl;
  const homous = connectedHomous(ctx).map((homou) => (homou.bridge.baseUrl === ownUrl ? { ...homou, readable: { digest, value } } : homou));
  const enforced = await enforceStops(ctx, homous);
  return {
    digest,
    homouBlocklistMirrored: enforced.homouUpToDate,
    draftsPaused: enforced.paused,
    ...describeLeft(enforced),
  };
}
