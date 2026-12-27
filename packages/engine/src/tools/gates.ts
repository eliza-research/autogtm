// spec/engine/index.md, "Story: Enforce outreach safety"
import { canStageToHomou, claimsLintPassed, leaseOwnedBy, recipientBlocked, suppressionPersists } from "../../gen/engine.ts";
import { isJsonObject, parseJsonObject, readNonEmptyString, readObject } from "../core/json.ts";
import { guessTargetKind, lintCopyAgainstClaims, normalizeSuppressionTarget } from "../core/safety.ts";
import type { OutreachTarget } from "../core/safety.ts";
import type { ClaimsLintResult, OutreachDraftRow, SegmentRow, WorkspaceRow } from "../core/types.ts";
import { findContact, parseWorkspaceModules, queryAll, queryOne } from "../db/database.ts";
import { contactTargets, isTargetSuppressed } from "../db/suppressions.ts";
import type { HomouBridge } from "../homou/bridge.ts";
import { undeliveredStops } from "../homou/stops.ts";
import type { EngineContext } from "./context.ts";
import { getActiveLease, getWorkspaceClaims, resolveHomouBridge } from "./context.ts";

export interface OutgoingMessage {
  segmentId: string | null;
  contactId: string | null;
  to: string | null;
  targets: readonly OutreachTarget[];
  subject: string | null;
  body: string;
}

export interface SendGates {
  recipient: { contactId: string | null; companyId: string | null; email: string | null; handle: string | null };
  segment: SegmentRow | undefined;
  marketStatus: string;
  suppressed: boolean;
  lint: ClaimsLintResult;
  claimsEnabled: boolean;
  claimsBlocked: boolean;
  syncEnabled: boolean;
  leaseOwned: boolean;
  stageAllowed: boolean;
  draftReasons: string[];
  reasons: string[];
}

export function handleTargets(handle: string): OutreachTarget[] {
  return [{ value: handle, kind: "handle" }, ...(guessTargetKind(handle) === "phone" ? [{ value: handle, kind: "phone" as const }] : [])];
}

export function draftMessage(draft: OutreachDraftRow): OutgoingMessage {
  return {
    segmentId: draft.segment_id,
    contactId: draft.homou_contact_id,
    to: draft.recipient_email,
    targets: [
      ...(draft.recipient_email ? [{ value: draft.recipient_email, kind: "email" as const }] : []),
      ...(draft.recipient_handle ? handleTargets(draft.recipient_handle) : []),
    ],
    subject: draft.subject,
    body: draft.body,
  };
}

function hasUnreadPossibleStop(ctx: EngineContext, contactId: string | null, targets: readonly OutreachTarget[]): boolean {
  const cleaned = new Set(targets.flatMap(({ value, kind }) => normalizeSuppressionTarget(value, kind) ?? []));
  return queryAll<{ metadata_json: string }>(
    ctx.db,
    "SELECT metadata_json FROM entity_links WHERE local_kind = 'thread_message' AND json_extract(metadata_json, '$.check_stop') = 1",
  ).some((thread) => {
    const message = parseJsonObject(thread.metadata_json);
    const from = readNonEmptyString(message, "from_addr") ?? "";
    const isSender = (["email", "handle", "phone"] as const).some((kind) => cleaned.has(normalizeSuppressionTarget(from, kind) ?? from));
    return isSender || (contactId !== null && message["homou_contact_id"] === contactId);
  });
}

function checkRecipient(ctx: EngineContext, workspaceId: string, message: Pick<OutgoingMessage, "contactId" | "targets">) {
  const refs = [message.contactId, ...message.targets.map(({ value, kind }) => normalizeSuppressionTarget(value, kind))];
  const links = refs.flatMap((ref) => (ref ? (findContact(ctx.db, workspaceId, ref) ?? []) : []));
  const contacts = links.map((link) => parseJsonObject(link.metadata_json));
  const targets = [...message.targets, ...contacts.flatMap(contactTargets)];
  const contactId = message.contactId ?? links[0]?.homou_id ?? null;
  const restricted = contacts.some((contact) => contact["restriction"] === "do_not_contact");
  return {
    contactId,
    contact: contacts[0] ?? {},
    suppressed: suppressionPersists(isTargetSuppressed(ctx.db, targets), restricted),
    possibleStopUnread: hasUnreadPossibleStop(ctx, contactId, targets),
  };
}

export function isRecipientBlocked(ctx: EngineContext, draft: OutreachDraftRow): boolean {
  const { suppressed, possibleStopUnread } = checkRecipient(ctx, draft.workspace_id, draftMessage(draft));
  return recipientBlocked(suppressed, possibleStopUnread);
}

export function checkSendGates(ctx: EngineContext, ws: WorkspaceRow, message: OutgoingMessage, ownerId = ctx.actorId): SendGates {
  const { claims: claimsEnabled, sync: syncEnabled } = parseWorkspaceModules(ws.modules_json).enabled;
  const { contactId, contact, suppressed, possibleStopUnread } = checkRecipient(ctx, ws.id, message);
  const blocked = recipientBlocked(suppressed, possibleStopUnread);

  const segment = message.segmentId
    ? queryOne<SegmentRow>(
        ctx.db,
        "SELECT * FROM segments WHERE id = ? AND workspace_id = ? AND deleted_at IS NULL",
        message.segmentId,
        ws.id,
      )
    : undefined;
  const marketStatus = message.segmentId ? (segment?.status ?? "unknown") : "active";

  const lint = lintCopyAgainstClaims(`${message.subject ?? ""}\n${message.body}`, getWorkspaceClaims(ctx.db, ws.id), claimsEnabled);
  const claimsBlocked = !claimsLintPassed(claimsEnabled, lint.dontSayHits, lint.reviewPending);

  const lease = syncEnabled && contactId ? getActiveLease(ctx.db, ws.id, `contact:${contactId}`) : null;
  const leaseOwned = !syncEnabled || (lease !== null && leaseOwnedBy(lease.ownerId, ownerId, !lease.active));
  const homou = resolveHomouBridge(ctx, ws);
  const stopsDelivered = homou !== null && undeliveredStops(ctx.db, homou.baseUrl).length === 0;

  const draftReasons: string[] = [];
  if (marketStatus !== "active") {
    const detail = segment?.ignored_reason ? ` (${segment.ignored_reason})` : "";
    draftReasons.push(`market "${segment?.name ?? message.segmentId ?? ""}" is ${marketStatus}${detail}`);
  }
  if (suppressed) draftReasons.push("recipient is under sticky global STOP suppression");
  else if (possibleStopUnread) {
    draftReasons.push("a reply from this person may be a STOP; read it, then record it with gtm_inbox stop.add or clear it with gtm_inbox reply.read");
  }

  return {
    recipient: {
      contactId,
      companyId: readNonEmptyString(contact, "org_id") ?? null,
      email: message.to ?? readNonEmptyString(contact, "email") ?? null,
      handle: message.targets.find((target) => target.kind === "handle")?.value ?? readNonEmptyString(contact, "x_handle") ?? null,
    },
    segment,
    marketStatus,
    suppressed: blocked,
    lint,
    claimsEnabled,
    claimsBlocked,
    syncEnabled,
    leaseOwned,
    stageAllowed: canStageToHomou(marketStatus, blocked, claimsEnabled, claimsBlocked, syncEnabled, leaseOwned, stopsDelivered),
    draftReasons,
    reasons: [
      ...draftReasons,
      ...(claimsBlocked ? ["copy blocked by Claims Truth Guard"] : []),
      ...(leaseOwned ? [] : ["active Contact Claim Lease required on synced project"]),
      ...(homou && !stopsDelivered ? [`Homou at ${homou.baseUrl} has not taken every STOP yet`] : []),
      ...(homou ? [] : ["Homou is not connected"]),
    ],
  };
}

export async function checkStagingGates(
  ctx: EngineContext,
  ws: WorkspaceRow,
  homou: HomouBridge,
  message: OutgoingMessage,
  ownerId: string | undefined,
): Promise<SendGates & { goesTo: { email: string | null; phone: string | null } }> {
  const answer = message.contactId ? await homou.getContact(message.contactId) : undefined;
  const contact = isJsonObject(answer?.data) ? answer.data : {};
  const gates = checkSendGates(ctx, ws, { ...message, targets: [...message.targets, ...contactTargets(contact)] }, ownerId);
  const goesTo = { email: readNonEmptyString(contact, "email") ?? null, phone: readNonEmptyString(contact, "phone") ?? null };
  const problems = [
    ...(answer && !answer.ok ? [`Homou does not have the contact ${message.contactId ?? ""}: ${answer.error ?? answer.status}`] : []),
    ...(readObject(contact, "dnd")["all"] === true ? ["do not disturb is on for this contact in Homou"] : []),
    ...(goesTo.email && message.to && normalizeSuppressionTarget(goesTo.email, "email") !== normalizeSuppressionTarget(message.to, "email")
      ? [`Homou would write to ${goesTo.email}, not to ${message.to}`]
      : []),
  ];
  return { ...gates, goesTo, stageAllowed: gates.stageAllowed && problems.length === 0, reasons: [...gates.reasons, ...problems] };
}
