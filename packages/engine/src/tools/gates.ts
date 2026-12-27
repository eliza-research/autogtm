// spec/engine/index.md, "Story: Enforce outreach safety"
import { canStageToHomou, claimsLintPassed, leaseOwnedBy, suppressionPersists } from "../../gen/engine.ts";
import { parseJsonObject, readNonEmptyString } from "../core/json.ts";
import { lintCopyAgainstClaims } from "../core/safety.ts";
import type { ClaimLeaseRow, ClaimsLintResult, SegmentRow, WorkspaceRow } from "../core/types.ts";
import { findContact, parseWorkspaceModules, queryOne } from "../db/database.ts";
import type { EngineContext } from "./context.ts";
import { getActiveLease, getWorkspaceClaims, isTargetSuppressed } from "./context.ts";

export interface SendGates {
  recipient: { email: string | null; handle: string | null; companyId: string | null };
  segment: SegmentRow | undefined;
  marketStatus: string;
  suppressed: boolean;
  lint: ClaimsLintResult;
  claimsEnabled: boolean;
  claimsBlocked: boolean;
  syncEnabled: boolean;
  lease: ClaimLeaseRow | null;
  leaseOwned: boolean;
  stageAllowed: boolean;
  reasons: string[];
}

export function checkSendGates(
  ctx: EngineContext,
  ws: WorkspaceRow,
  message: {
    segmentId: string | null;
    contactId: string | null;
    email: string | null;
    handle: string | null;
    subject: string | null;
    body: string;
  },
  ownerId = ctx.actorId,
): SendGates {
  const { claims: claimsEnabled, sync: syncEnabled } = parseWorkspaceModules(ws.modules_json).enabled;

  const contactLink = message.contactId ? findContact(ctx.db, ws.id, message.contactId) : undefined;
  const contact = parseJsonObject(contactLink?.metadata_json);
  const recipient = {
    email: message.email ?? readNonEmptyString(contact, "email") ?? null,
    handle: message.handle ?? readNonEmptyString(contact, "x_handle") ?? null,
    companyId: readNonEmptyString(contact, "org_id") ?? null,
  };
  const suppressed = suppressionPersists(
    isTargetSuppressed(ctx.db, ws.id, [
      { value: recipient.email, kind: "email" },
      { value: recipient.handle, kind: "handle" },
      { value: readNonEmptyString(contact, "email"), kind: "email" },
      { value: readNonEmptyString(contact, "x_handle"), kind: "handle" },
    ]),
    contact["restriction"] === "do_not_contact",
  );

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

  const lease = syncEnabled && message.contactId ? getActiveLease(ctx.db, ws.id, `contact:${message.contactId}`) : null;
  const leaseOwned = !syncEnabled || (lease !== null && leaseOwnedBy(lease.ownerId, ownerId, !lease.active));

  const reasons: string[] = [];
  if (marketStatus !== "active") {
    const detail = segment?.ignored_reason ? ` (${segment.ignored_reason})` : "";
    reasons.push(`market "${segment?.name ?? message.segmentId ?? ""}" is ${marketStatus}${detail}`);
  }
  if (suppressed) reasons.push("recipient is under sticky global STOP suppression");
  if (claimsBlocked) reasons.push("copy blocked by Claims Truth Guard");
  if (!leaseOwned) reasons.push("active Contact Claim Lease required on synced project");

  return {
    recipient,
    segment,
    marketStatus,
    suppressed,
    lint,
    claimsEnabled,
    claimsBlocked,
    syncEnabled,
    lease,
    leaseOwned,
    stageAllowed: canStageToHomou(marketStatus, suppressed, claimsEnabled, claimsBlocked, syncEnabled, leaseOwned),
    reasons,
  };
}
