// spec/engine/index.md, "Story: Enforce outreach safety"
import { canStageToHomou, claimsLintPassed, leaseOwnedBy } from "../../gen/engine.ts";
import { isGuessedEmail, NAME_THE_SOURCE, holdsAgainstEmail, readHomouEmail } from "../core/email-status.ts";
import { isJsonObject, parseJsonObject, readNonEmptyString, slugify } from "../core/json.ts";
import type { JsonObject } from "../core/json.ts";
import { normalizeSuppressionTarget } from "../core/recipients.ts";
import { lintCopyAgainstClaims } from "../core/safety.ts";
import type { ClaimsLintResult, OutreachDraftRow, SegmentRow, WorkspaceRow } from "../core/types.ts";
import { findContact, parseWorkspaceModules, queryOne } from "../db/database.ts";
import { checkRecipient, contactTargets, draftTargets, readSafetyState } from "../db/suppressions.ts";
import type { Recipient } from "../db/suppressions.ts";
import type { HomouBridge } from "../homou/bridge.ts";
import { isSilenced, undeliveredStops } from "../homou/stops.ts";
import type { EngineContext } from "./context.ts";
import { getActiveLease, getWorkspaceClaims, resolveHomouBridge } from "./context.ts";
import { isAnswerKey } from "./threads.ts";

export const HOMOU_SEND_TOOLS: Readonly<Record<string, "send_email" | "send_sms">> = { email: "send_email", sms: "send_sms" };

export interface OutgoingMessage extends Recipient {
  channel: string;
  segmentId: string | null;
  to: string | null;
  subject: string | null;
  body: string;
  pipelineSlug?: string | undefined;
  isAnswer?: boolean;
}

const CLAIMS_BLOCKED = "copy blocked by Claims Truth Guard";

export interface SendGates {
  recipient: { contact: JsonObject; contactId: string | null; companyId: string | null; email: string | null; handle: string | null };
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

export function draftMessage(draft: OutreachDraftRow): OutgoingMessage {
  return {
    channel: draft.channel,
    segmentId: draft.segment_id,
    contactId: draft.homou_contact_id,
    to: draft.recipient_email,
    targets: draftTargets(draft),
    subject: draft.subject,
    body: draft.body,
    pipelineSlug: draft.pipeline_slug,
    isAnswer: isAnswerKey(draft.sequence_key),
  };
}

export function isExpired(draft: OutreachDraftRow): boolean {
  return draft.expires_at !== null && draft.expires_at <= Date.now();
}

function checkText(ctx: EngineContext, ws: WorkspaceRow, message: OutgoingMessage) {
  const { enabled, pipelines } = parseWorkspaceModules(ws.modules_json);
  const claimsEnabled = enabled.claims;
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

  const problems: string[] = [];
  if (marketStatus !== "active") {
    const detail = segment?.ignored_reason ? ` (${segment.ignored_reason})` : "";
    problems.push(`market "${segment?.name ?? message.segmentId ?? ""}" is ${marketStatus}${detail}`);
  }
  const pipelineSlug = slugify(message.pipelineSlug ?? segment?.pipeline_slug ?? "default");
  if (!message.isAnswer && pipelines.some((pipeline) => pipeline.slug === pipelineSlug && pipeline.status === "paused")) {
    problems.push(`pipeline "${pipelineSlug}" is paused`);
  }
  return { segment, marketStatus, lint, claimsEnabled, claimsBlocked, problems };
}

export function whyOutdated(ctx: EngineContext, ws: WorkspaceRow, draft: OutreachDraftRow): string[] {
  const { problems, claimsBlocked } = checkText(ctx, ws, draftMessage(draft));
  const contact = parseJsonObject(draft.homou_contact_id ? findContact(ctx.db, ws.id, draft.homou_contact_id)?.metadata_json : null);
  const isGuess = draft.channel === "email" && draft.recipient_email !== null && isGuessedEmail(contact, draft.recipient_email);
  const holds = draft.channel === "email" && !isAnswerKey(draft.sequence_key) ? holdsAgainstEmail(contact) : [];
  return [
    ...problems,
    ...(claimsBlocked ? [CLAIMS_BLOCKED] : []),
    ...(holds.length > 0 ? [`the contact is on hold (${holds.join(", ")})`] : []),
    ...(isGuess ? ["the address is only a guess"] : []),
    ...(isExpired(draft) ? ["the draft has expired"] : []),
  ];
}

export function checkSendGates(ctx: EngineContext, ws: WorkspaceRow, message: OutgoingMessage, ownerId = ctx.actorId): SendGates {
  const syncEnabled = parseWorkspaceModules(ws.modules_json).enabled.sync;
  const { contactId, contact, suppressed, possibleStopUnread, isBlocked } = checkRecipient(readSafetyState(ctx.db), ws.id, message);
  const { segment, marketStatus, lint, claimsEnabled, claimsBlocked, problems } = checkText(ctx, ws, message);

  const lease = syncEnabled && contactId ? getActiveLease(ctx.db, ws.id, `contact:${contactId}`) : null;
  const leaseOwned = !syncEnabled || (lease !== null && leaseOwnedBy(lease.ownerId, ownerId, !lease.active));
  const homou = resolveHomouBridge(ctx, ws);
  const stopsDelivered = homou !== null && undeliveredStops(ctx.db, homou.baseUrl).length === 0;

  const draftReasons = [...problems];
  if (suppressed) draftReasons.push("recipient is under sticky global STOP suppression");
  else if (possibleStopUnread) {
    draftReasons.push("a reply from this person may be a STOP; read it, then record it with gtm_inbox stop.add or clear it with gtm_inbox reply.read");
  }

  return {
    recipient: {
      contact,
      contactId,
      companyId: readNonEmptyString(contact, "org_id") ?? null,
      email: message.to ?? readNonEmptyString(contact, "email") ?? null,
      handle: readNonEmptyString(contact, "x_handle") ?? null,
    },
    segment,
    marketStatus,
    suppressed: isBlocked,
    lint,
    claimsEnabled,
    claimsBlocked,
    syncEnabled,
    leaseOwned,
    stageAllowed: draftReasons.length === 0 && canStageToHomou(marketStatus, isBlocked, claimsEnabled, claimsBlocked, syncEnabled, leaseOwned, stopsDelivered),
    draftReasons,
    reasons: [
      ...draftReasons,
      ...(claimsBlocked ? [CLAIMS_BLOCKED] : []),
      ...(leaseOwned ? [] : ["active Contact Claim Lease required on synced project"]),
      ...(homou && !stopsDelivered ? [`Homou at ${homou.baseUrl} has not taken every STOP yet`] : []),
      ...(homou ? [] : ["Homou is not connected"]),
    ],
  };
}

function describeEmailProblems(known: JsonObject, inHomou: JsonObject, isAnswer: boolean | undefined): string[] {
  const address = readNonEmptyString(inHomou, "email");
  const guess = readNonEmptyString(known, "inferred_email");
  if (!address) return [`Homou has no email address for this contact${guess ? `, and ${guess} is only a guess. ${NAME_THE_SOURCE}` : ""}`];
  const there = readHomouEmail(inHomou, known);
  if (isGuessedEmail(known, address) || isGuessedEmail(there, address)) return [`${address} is only a guess. ${NAME_THE_SOURCE}`];
  const holds = holdsAgainstEmail(known, there.holds);
  if (isAnswer || holds.length === 0) return [];
  return [`this contact is on hold (${holds.join(", ")}). Once that is settled, save the contact with holds []`];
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
    ...(answer?.ok && message.channel === "email" ? describeEmailProblems(gates.recipient.contact, contact, message.isAnswer) : []),
    ...(isSilenced(contact) ? ["this contact asked for no contact in Homou, where do not disturb is on"] : []),
    ...(goesTo.email && message.to && normalizeSuppressionTarget(goesTo.email, "email") !== normalizeSuppressionTarget(message.to, "email")
      ? [`Homou would write to ${goesTo.email}, not to ${message.to}`]
      : []),
  ];
  return { ...gates, goesTo, stageAllowed: gates.stageAllowed && problems.length === 0, reasons: [...gates.reasons, ...problems] };
}
