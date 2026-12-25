// spec/engine/index.md, "Story: Enforce outreach safety"
import {
  approvalValid,
  canDispatch,
  claimsLintPassed,
  leaseOwnedBy,
  marketEligibleForOutreach,
  outreachDefaultSafe,
  suppressionPersists,
} from "../../gen/engine.ts";
import { readBoolean, readNonEmptyString, readNumber, readString } from "../core/json.ts";
import type { JsonObject } from "../core/json.ts";
import {
  computeCopySha256,
  lintCopyAgainstClaims,
  signApprovalToken,
  verifyApprovalToken,
} from "../core/safety.ts";
import type {
  ContactRow,
  OutreachDraftRow,
  SafetyConfig,
  SegmentRow,
  ToolResponse,
  WorkspaceModulesConfig,
  WorkspaceRow,
} from "../core/types.ts";
import { createUlid } from "../core/ulid.ts";
import { parseSafetyConfig, parseWorkspaceModules, queryAll, queryOne } from "../db/database.ts";
import type { EngineContext } from "./context.ts";
import {
  errResponse,
  getActiveLease,
  getWorkspaceClaims,
  isTargetSuppressed,
  okResponse,
  recordOutboxOp,
  resolveWorkspace,
} from "./context.ts";

function checkContactSuppressed(ctx: EngineContext, workspaceId: string, contact: ContactRow | undefined): boolean {
  if (!contact) {
    return false;
  }
  const hasDnc = contact.restriction === "do_not_contact";
  const inTable = isTargetSuppressed(ctx.db, workspaceId, [
    { value: contact.email, kind: "email" },
    { value: contact.x_handle, kind: "handle" },
  ]);
  return suppressionPersists(inTable, hasDnc);
}

function checkSegmentEligible(
  ctx: EngineContext,
  workspaceId: string,
  segmentId: string | null | undefined,
): { eligible: boolean; segment: SegmentRow | undefined } {
  if (!segmentId) {
    return { eligible: true, segment: undefined };
  }
  const segment = queryOne<SegmentRow>(
    ctx.db,
    "SELECT * FROM segments WHERE id = ? AND workspace_id = ? AND deleted_at IS NULL",
    segmentId,
    workspaceId,
  );
  if (!segment) {
    return { eligible: true, segment: undefined };
  }
  return { eligible: marketEligibleForOutreach(segment.status), segment };
}

function stageDraft(
  ctx: EngineContext,
  ws: WorkspaceRow,
  modules: WorkspaceModulesConfig,
  safety: SafetyConfig,
  args: JsonObject,
  nowMs: number,
): ToolResponse {
  const body = readNonEmptyString(args, "body");
  if (!body) {
    return errResponse("gtm_outreach", "draft.stage", "draft.stage requires body");
  }
  const contactId = readNonEmptyString(args, "contact_id") ?? null;
  const contact = contactId
    ? queryOne<ContactRow>(ctx.db, "SELECT * FROM contacts WHERE id = ? AND workspace_id = ?", contactId, ws.id)
    : undefined;
  if (checkContactSuppressed(ctx, ws.id, contact)) {
    return errResponse("gtm_outreach", "draft.stage", "Contact is under sticky global STOP suppression and cannot be drafted");
  }
  const segmentId = readNonEmptyString(args, "segment_id") ?? null;
  const { eligible, segment } = checkSegmentEligible(ctx, ws.id, segmentId);
  if (!eligible && segment) {
    const detail = segment.ignored_reason ? ` (${segment.ignored_reason})` : "";
    return errResponse(
      "gtm_outreach",
      "draft.stage",
      `Cannot stage outreach for ${segment.status} market "${segment.name}"${detail}`,
    );
  }
  const subject = readNonEmptyString(args, "subject") ?? null;
  const channel = readNonEmptyString(args, "channel") ?? "email";
  const claims = getWorkspaceClaims(ctx.db, ws.id);
  const lint = lintCopyAgainstClaims(`${subject ?? ""}\n${body}`, claims, modules.enabled.claims);
  const copySha256 = computeCopySha256(subject, body);
  const status = lint.status === "blocked" ? "paused_gate" : "pending_approval";
  const id = createUlid(nowMs);
  const expiresAt = readNumber(args, "expires_at") ?? nowMs + 7 * 86_400_000;

  ctx.db
    .prepare(
      `INSERT INTO outreach_drafts (
        id, workspace_id, pipeline_slug, segment_id, org_id, contact_id, signal_id, sequence_key,
        touch_number, cadence_mode, channel, copy_variant, subject, body, claim_citations_json,
        lint_status, lint_findings_json, copy_sha256, status, scheduled_for, expires_at,
        created_by, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      id,
      ws.id,
      readNonEmptyString(args, "pipeline_slug") ?? segment?.pipeline_slug ?? "default",
      segmentId,
      readNonEmptyString(args, "org_id") ?? contact?.org_id ?? null,
      contactId,
      readNonEmptyString(args, "signal_id") ?? null,
      readNonEmptyString(args, "sequence_key") ?? null,
      readNumber(args, "touch_number") ?? 1,
      readNonEmptyString(args, "cadence_mode") ?? "single_touch",
      channel,
      readNonEmptyString(args, "copy_variant") ?? "A",
      subject,
      body,
      JSON.stringify(lint.citations),
      lint.status,
      JSON.stringify(lint.findings),
      copySha256,
      status,
      readNumber(args, "scheduled_for") ?? null,
      expiresAt,
      ctx.actorId,
      nowMs,
    );

  const draft = queryOne<OutreachDraftRow>(ctx.db, "SELECT * FROM outreach_drafts WHERE id = ?", id);
  recordOutboxOp(ctx, ws.id, "patch", "outreach_drafts", id, { status, lint_status: lint.status, copy_sha256: copySha256 });
  return okResponse("gtm_outreach", "draft.stage", {
    draft,
    lint,
    defaultSafe: outreachDefaultSafe(safety.armed, safety.autoSend),
  });
}

function editDraft(
  ctx: EngineContext,
  ws: WorkspaceRow,
  modules: WorkspaceModulesConfig,
  args: JsonObject,
  nowMs: number,
): ToolResponse {
  const id = readNonEmptyString(args, "id") ?? readNonEmptyString(args, "draft_id");
  if (!id) {
    return errResponse("gtm_outreach", "draft.edit", "draft.edit requires id");
  }
  const existing = queryOne<OutreachDraftRow>(
    ctx.db,
    "SELECT * FROM outreach_drafts WHERE id = ? AND workspace_id = ? AND deleted_at IS NULL",
    id,
    ws.id,
  );
  if (!existing) {
    return errResponse("gtm_outreach", "draft.edit", "Draft not found");
  }
  const nextSubject = readString(args, "subject") !== undefined ? (readString(args, "subject") ?? null) : existing.subject;
  const nextBody = readNonEmptyString(args, "body") ?? existing.body;
  const claims = getWorkspaceClaims(ctx.db, ws.id);
  const lint = lintCopyAgainstClaims(`${nextSubject ?? ""}\n${nextBody}`, claims, modules.enabled.claims);
  const nextHash = computeCopySha256(nextSubject, nextBody);
  const nextStatus = lint.status === "blocked" ? "paused_gate" : "pending_approval";

  ctx.db
    .prepare(
      `UPDATE outreach_drafts
       SET subject = ?, body = ?, claim_citations_json = ?, lint_status = ?, lint_findings_json = ?,
           copy_sha256 = ?, status = ?, approval_token_sig = NULL, approved_by = NULL,
           approved_at = NULL, updated_at = ?
       WHERE id = ?`,
    )
    .run(nextSubject, nextBody, JSON.stringify(lint.citations), lint.status, JSON.stringify(lint.findings), nextHash, nextStatus, nowMs, existing.id);

  const updated = queryOne<OutreachDraftRow>(ctx.db, "SELECT * FROM outreach_drafts WHERE id = ?", existing.id);
  recordOutboxOp(ctx, ws.id, "patch", "outreach_drafts", existing.id, {
    status: nextStatus,
    copy_sha256: nextHash,
    approval_invalidated: existing.approval_token_sig !== null,
  });
  return okResponse("gtm_outreach", "draft.edit", {
    draft: updated,
    lint,
    approvalInvalidated: existing.approval_token_sig !== null,
  });
}

function approveDraft(
  ctx: EngineContext,
  ws: WorkspaceRow,
  modules: WorkspaceModulesConfig,
  args: JsonObject,
  nowMs: number,
): ToolResponse {
  const id = readNonEmptyString(args, "id") ?? readNonEmptyString(args, "draft_id");
  if (!id) {
    return errResponse("gtm_outreach", "draft.approve", "draft.approve requires id");
  }
  const draft = queryOne<OutreachDraftRow>(
    ctx.db,
    "SELECT * FROM outreach_drafts WHERE id = ? AND workspace_id = ? AND deleted_at IS NULL",
    id,
    ws.id,
  );
  if (!draft) {
    return errResponse("gtm_outreach", "draft.approve", "Draft not found");
  }
  const contact = draft.contact_id
    ? queryOne<ContactRow>(ctx.db, "SELECT * FROM contacts WHERE id = ? AND workspace_id = ?", draft.contact_id, ws.id)
    : undefined;
  if (checkContactSuppressed(ctx, ws.id, contact)) {
    return errResponse("gtm_outreach", "draft.approve", "Cannot approve draft: recipient is suppressed");
  }
  const segCheck = checkSegmentEligible(ctx, ws.id, draft.segment_id);
  if (!segCheck.eligible && segCheck.segment) {
    return errResponse(
      "gtm_outreach",
      "draft.approve",
      `Cannot approve draft: market "${segCheck.segment.name}" is ${segCheck.segment.status}`,
    );
  }
  const claims = getWorkspaceClaims(ctx.db, ws.id);
  const lint = lintCopyAgainstClaims(`${draft.subject ?? ""}\n${draft.body}`, claims, modules.enabled.claims);
  if (!claimsLintPassed(modules.enabled.claims, lint.dontSayHits, lint.reviewPending)) {
    ctx.db
      .prepare("UPDATE outreach_drafts SET lint_status = ?, lint_findings_json = ?, status = 'paused_gate', updated_at = ? WHERE id = ?")
      .run(lint.status, JSON.stringify(lint.findings), nowMs, draft.id);
    return errResponse("gtm_outreach", "draft.approve", "Cannot approve draft: blocked by Claims Truth Guard", { lint });
  }
  const approver = readNonEmptyString(args, "approved_by") ?? readNonEmptyString(args, "owner_id") ?? ctx.actorId;
  let leaseToken: number | null = draft.lease_fencing_token;
  if (modules.enabled.sync && draft.contact_id) {
    const lease = getActiveLease(ctx.db, ws.id, `contact:${draft.contact_id}`, nowMs);
    if (lease && lease.active && !leaseOwnedBy(lease.ownerId, approver, false)) {
      return errResponse("gtm_outreach", "draft.approve", `Contact lease is held by ${lease.ownerId}`, { lease });
    }
    if (lease && lease.active) {
      leaseToken = lease.fencingToken;
    }
  }
  const expectedHash = computeCopySha256(draft.subject, draft.body);
  const token = signApprovalToken(draft.id, expectedHash, ctx.approvalSecret);
  ctx.db
    .prepare(
      `UPDATE outreach_drafts
       SET copy_sha256 = ?, lint_status = ?, lint_findings_json = ?, status = 'approved',
           approval_token_sig = ?, approved_by = ?, approved_at = ?, lease_fencing_token = ?, updated_at = ?
       WHERE id = ?`,
    )
    .run(expectedHash, lint.status, JSON.stringify(lint.findings), token, approver, nowMs, leaseToken, nowMs, draft.id);

  const updated = queryOne<OutreachDraftRow>(ctx.db, "SELECT * FROM outreach_drafts WHERE id = ?", draft.id);
  recordOutboxOp(ctx, ws.id, "patch", "outreach_drafts", draft.id, {
    status: "approved",
    approved_by: approver,
    approval_token_sig: token,
  });
  return okResponse("gtm_outreach", "draft.approve", { draft: updated, approval_token_sig: token });
}

function dispatchCheck(
  ctx: EngineContext,
  ws: WorkspaceRow,
  modules: WorkspaceModulesConfig,
  safety: SafetyConfig,
  args: JsonObject,
  nowMs: number,
): ToolResponse {
  const id = readNonEmptyString(args, "id") ?? readNonEmptyString(args, "draft_id");
  if (!id) {
    return errResponse("gtm_outreach", "dispatch.check", "dispatch.check requires id");
  }
  const draft = queryOne<OutreachDraftRow>(
    ctx.db,
    "SELECT * FROM outreach_drafts WHERE id = ? AND workspace_id = ? AND deleted_at IS NULL",
    id,
    ws.id,
  );
  if (!draft) {
    return errResponse("gtm_outreach", "dispatch.check", "Draft not found");
  }
  const armed = readBoolean(args, "armed") ?? safety.armed;
  const autoSend = readBoolean(args, "auto_send") ?? safety.autoSend;
  const requester = readNonEmptyString(args, "owner_id") ?? draft.approved_by ?? ctx.actorId;
  const currentHash = computeCopySha256(draft.subject, draft.body);
  const signed = verifyApprovalToken(draft.id, currentHash, ctx.approvalSecret, draft.approval_token_sig);
  const editedAfterApproval = draft.copy_sha256 !== currentHash || !signed;
  const expired = draft.expires_at !== null && draft.expires_at <= nowMs;
  const approvalOk = approvalValid(draft.approval_token_sig !== null && signed, editedAfterApproval, expired);
  const contact = draft.contact_id
    ? queryOne<ContactRow>(ctx.db, "SELECT * FROM contacts WHERE id = ? AND workspace_id = ?", draft.contact_id, ws.id)
    : undefined;
  const suppressed = checkContactSuppressed(ctx, ws.id, contact);
  const claims = getWorkspaceClaims(ctx.db, ws.id);
  const lint = lintCopyAgainstClaims(`${draft.subject ?? ""}\n${draft.body}`, claims, modules.enabled.claims);
  const claimsBlocked = !claimsLintPassed(modules.enabled.claims, lint.dontSayHits, lint.reviewPending);
  const syncEnabled = modules.enabled.sync;
  let leaseOwned = !syncEnabled;
  if (syncEnabled && draft.contact_id) {
    const lease = getActiveLease(ctx.db, ws.id, `contact:${draft.contact_id}`, nowMs);
    leaseOwned = lease !== null && leaseOwnedBy(lease.ownerId, requester, !lease.active);
  }
  const segCheck = checkSegmentEligible(ctx, ws.id, draft.segment_id);
  const marketEligible = segCheck.eligible;
  const allowed =
    marketEligible &&
    canDispatch(armed, autoSend, approvalOk, suppressed, modules.enabled.claims, claimsBlocked, syncEnabled, leaseOwned);
  const reasons: string[] = [];
  if (!marketEligible && segCheck.segment) reasons.push(`market "${segCheck.segment.name}" is ${segCheck.segment.status}`);
  if (autoSend) reasons.push("autoSend is forbidden");
  if (!armed) reasons.push("workspace is disarmed (armed=false)");
  if (!approvalOk) reasons.push("fresh valid human approval signature required");
  if (suppressed) reasons.push("recipient is under sticky STOP suppression");
  if (modules.enabled.claims && claimsBlocked) reasons.push("blocked by Claims Truth Guard");
  if (syncEnabled && !leaseOwned) reasons.push("active Contact Claim Lease required for synced dispatch");

  return okResponse("gtm_outreach", "dispatch.check", {
    draft_id: draft.id,
    allowed,
    reasons,
    checks: { armed, autoSend, approvalOk, suppressed, marketEligible, claimsEnabled: modules.enabled.claims, claimsBlocked, syncEnabled, leaseOwned },
  });
}

export function runOutreachTool(ctx: EngineContext, args: JsonObject): ToolResponse {
  const op = readNonEmptyString(args, "op") ?? "draft.list";
  const ws = resolveWorkspace(ctx.db, args);
  if (!ws) {
    return errResponse("gtm_outreach", op, "Workspace not found");
  }
  const modules = parseWorkspaceModules(ws.modules_json);
  const safety = parseSafetyConfig(ws.safety_json);
  const nowMs = Date.now();

  if (op === "draft.stage") return stageDraft(ctx, ws, modules, safety, args, nowMs);
  if (op === "draft.edit") return editDraft(ctx, ws, modules, args, nowMs);
  if (op === "draft.approve") return approveDraft(ctx, ws, modules, args, nowMs);
  if (op === "dispatch.check") return dispatchCheck(ctx, ws, modules, safety, args, nowMs);

  if (op === "draft.hold" || op === "draft.skip") {
    const id = readNonEmptyString(args, "id") ?? readNonEmptyString(args, "draft_id");
    if (!id) {
      return errResponse("gtm_outreach", op, `${op} requires id`);
    }
    const existing = queryOne<OutreachDraftRow>(ctx.db, "SELECT * FROM outreach_drafts WHERE id = ? AND workspace_id = ? AND deleted_at IS NULL", id, ws.id);
    if (!existing) {
      return errResponse("gtm_outreach", op, "Draft not found");
    }
    const nextStatus = op === "draft.hold" ? "paused_gate" : "skipped";
    ctx.db.prepare("UPDATE outreach_drafts SET status = ?, updated_at = ? WHERE id = ?").run(nextStatus, nowMs, existing.id);
    recordOutboxOp(ctx, ws.id, "patch", "outreach_drafts", existing.id, { status: nextStatus });
    return okResponse("gtm_outreach", op, { draft: queryOne<OutreachDraftRow>(ctx.db, "SELECT * FROM outreach_drafts WHERE id = ?", existing.id) });
  }

  if (op === "draft.list") {
    const status = readNonEmptyString(args, "status");
    const pipelineSlug = readNonEmptyString(args, "pipeline_slug");
    const clauses: string[] = ["workspace_id = ?", "deleted_at IS NULL"];
    const params: string[] = [ws.id];
    if (pipelineSlug && pipelineSlug !== "all") {
      clauses.push("pipeline_slug = ?");
      params.push(pipelineSlug);
    }
    if (status) {
      clauses.push("status = ?");
      params.push(status);
    }
    const drafts = queryAll<OutreachDraftRow>(
      ctx.db,
      `SELECT * FROM outreach_drafts WHERE ${clauses.join(" AND ")} ORDER BY updated_at DESC LIMIT 100`,
      ...params,
    );
    return okResponse("gtm_outreach", op, { drafts, safety });
  }

  return errResponse("gtm_outreach", op, `Unsupported gtm_outreach op "${op}"`);
}
