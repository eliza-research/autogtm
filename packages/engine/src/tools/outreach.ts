// spec/engine/index.md, "Story: Enforce outreach safety"
import { randomBytes } from "node:crypto";
import { approvalValid, canDispatch, leaseOwnedBy, outreachDefaultSafe } from "../../gen/engine.ts";
import { isJsonObject, readBoolean, readNonEmptyString, readNumber, readString } from "../core/json.ts";
import type { JsonObject } from "../core/json.ts";
import { computeCopySha256, signApprovalToken, verifyApprovalToken } from "../core/safety.ts";
import type { ClaimsLintResult, OutreachDraftRow, ToolResponse, WorkspaceRow } from "../core/types.ts";
import { createUlid } from "../core/ulid.ts";
import { parseSafetyConfig, queryAll, queryOne } from "../db/database.ts";
import { queueRow } from "../sync/outbox.ts";
import { loadEncryptedSecret, saveEncryptedSecret } from "../sync/secrets.ts";
import type { EngineContext } from "./context.ts";
import { errResponse, okResponse, resolveHomouBridge, resolveWorkspace } from "./context.ts";
import { checkSendGates } from "./gates.ts";
import type { SendGates } from "./gates.ts";

const APPROVAL_SECRET_REF = "approval:key";
const DRAFT_OPS: ReadonlySet<string> = new Set([
  "draft.edit",
  "draft.approve",
  "draft.hold",
  "draft.skip",
  "draft.stage_homou",
  "dispatch.check",
]);
const HOMOU_SEND_TOOLS: Readonly<Record<string, "send_email" | "send_sms">> = { email: "send_email", sms: "send_sms" };

function getDraft(ctx: EngineContext, id: string): OutreachDraftRow {
  const draft = queryOne<OutreachDraftRow>(ctx.db, "SELECT * FROM outreach_drafts WHERE id = ?", id);
  if (!draft) throw new Error(`Draft ${id} not found`);
  return draft;
}

function checkDraftGates(ctx: EngineContext, ws: WorkspaceRow, draft: OutreachDraftRow, ownerId?: string): SendGates {
  return checkSendGates(
    ctx,
    ws,
    {
      segmentId: draft.segment_id,
      contactId: draft.homou_contact_id,
      email: draft.recipient_email,
      handle: draft.recipient_handle,
      subject: draft.subject,
      body: draft.body,
    },
    ownerId,
  );
}

function describeClosed(draft: OutreachDraftRow, openStatuses: readonly OutreachDraftRow["status"][]): string | null {
  if (!openStatuses.includes(draft.status)) return `Draft is ${draft.status}; edit it to put it back in the queue`;
  if (draft.expires_at !== null && draft.expires_at <= Date.now()) return "Draft has expired; stage a new one";
  return null;
}

async function withdrawFromHomou(ctx: EngineContext, ws: WorkspaceRow, draft: OutreachDraftRow): Promise<string | null> {
  if (!draft.homou_approval_id) return null;
  const bridge = resolveHomouBridge(ctx, ws);
  if (!bridge) return "Homou is not connected, so the text waiting in its review queue cannot be withdrawn";
  const res = await bridge.denyApproval(draft.homou_approval_id);
  if (!res.ok && res.status !== 404) return `The text waiting in Homou's review queue could not be withdrawn: ${res.error ?? res.status}`;
  if (res.ok && isJsonObject(res.data) && res.data["status"] === "approved") return "Homou already approved this text";
  return null;
}

export async function pauseDrafts(
  ctx: EngineContext,
  ws: WorkspaceRow,
  match: { companyId?: string | null; contactId?: string | null; email?: string | null; handle?: string | null },
): Promise<{ paused: number; stillInHomou: number }> {
  const drafts = queryAll<OutreachDraftRow>(
    ctx.db,
    `SELECT * FROM outreach_drafts
     WHERE workspace_id = ? AND deleted_at IS NULL AND status IN ('draft', 'pending_approval', 'approved', 'staged')
       AND (homou_company_id = ? OR homou_contact_id = ? OR recipient_email = ? COLLATE NOCASE
         OR ltrim(recipient_handle, '@') = ltrim(?, '@') COLLATE NOCASE)`,
    ws.id,
    match.companyId ?? null,
    match.contactId ?? null,
    match.email ?? null,
    match.handle ?? null,
  );
  let stillInHomou = 0;
  for (const draft of drafts) {
    const problem = await withdrawFromHomou(ctx, ws, draft);
    if (problem) stillInHomou += 1;
    ctx.db
      .prepare("UPDATE outreach_drafts SET status = 'paused_gate', homou_approval_id = ?, updated_at = ? WHERE id = ?")
      .run(problem ? draft.homou_approval_id : null, Date.now(), draft.id);
    queueRow(ctx, ws.id, "outreach_drafts", draft.id);
  }
  return { paused: drafts.length, stillInHomou };
}

async function stageToHomou(
  ctx: EngineContext,
  ws: WorkspaceRow,
  draft: OutreachDraftRow,
  args: JsonObject,
): Promise<{ staged: true; homouApprovalId: string } | { staged: false; error: string }> {
  const closed = describeClosed(draft, ["pending_approval", "approved"]);
  if (closed) return { staged: false, error: closed };
  const tool = HOMOU_SEND_TOOLS[draft.channel];
  if (!tool) return { staged: false, error: `Homou sends email and sms only; a ${draft.channel} message has to be sent by hand` };
  const bridge = resolveHomouBridge(ctx, ws);
  if (!bridge) return { staged: false, error: "Homou URL not configured" };
  const gates = checkDraftGates(ctx, ws, draft, readNonEmptyString(args, "owner_id") ?? draft.approved_by ?? undefined);
  if (!gates.stageAllowed) return { staged: false, error: `Blocked by canStageToHomou: ${gates.reasons.join("; ")}` };

  const contact = draft.homou_contact_id ? { contactId: draft.homou_contact_id } : {};
  const res = await bridge.stageApproval({
    tool,
    ...contact,
    input: {
      ...contact,
      ...(tool === "send_email" ? { subject: draft.subject?.trim() ? draft.subject : "(no subject)" } : {}),
      body: draft.body,
    },
    summary: `AutoGTM draft ${draft.id} (${draft.pipeline_slug}, sha256:${draft.copy_sha256.slice(0, 12)})`,
  });
  const approvalId = isJsonObject(res.data) ? readNonEmptyString(res.data, "id") : undefined;
  if (!res.ok || !approvalId) return { staged: false, error: res.error ?? "Homou returned no approval id" };
  ctx.db
    .prepare("UPDATE outreach_drafts SET homou_approval_id = ?, status = 'staged', updated_at = ? WHERE id = ?")
    .run(approvalId, Date.now(), draft.id);
  queueRow(ctx, ws.id, "outreach_drafts", draft.id);
  return { staged: true, homouApprovalId: approvalId };
}

export function createDraft(
  ctx: EngineContext,
  ws: WorkspaceRow,
  args: JsonObject,
): { draft: OutreachDraftRow; lint: ClaimsLintResult } | { error: string } {
  const body = readNonEmptyString(args, "body");
  if (!body) return { error: "A draft requires body" };
  const subject = readNonEmptyString(args, "subject") ?? null;
  const contactId = readNonEmptyString(args, "homou_contact_id") ?? readNonEmptyString(args, "contact_id") ?? null;
  const segmentId = readNonEmptyString(args, "segment_id") ?? null;
  const { recipient, segment, marketStatus, suppressed, lint, reasons } = checkSendGates(ctx, ws, {
    segmentId,
    contactId,
    email: readNonEmptyString(args, "recipient_email") ?? readNonEmptyString(args, "email") ?? null,
    handle: readNonEmptyString(args, "recipient_handle") ?? null,
    subject,
    body,
  });
  if (suppressed || marketStatus !== "active") return { error: `Cannot draft: ${reasons.join("; ")}` };

  const nowMs = Date.now();
  const id = createUlid(nowMs);
  ctx.db
    .prepare(
      `INSERT INTO outreach_drafts (
        id, workspace_id, pipeline_slug, segment_id, homou_company_id, homou_contact_id, recipient_email,
        recipient_handle, signal_id, sequence_key, touch_number, cadence_mode, channel, copy_variant,
        subject, body, claim_citations_json, lint_status, lint_findings_json, copy_sha256, status,
        scheduled_for, expires_at, created_by, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      id,
      ws.id,
      readNonEmptyString(args, "pipeline_slug") ?? segment?.pipeline_slug ?? "default",
      segmentId,
      readNonEmptyString(args, "homou_company_id") ?? readNonEmptyString(args, "org_id") ?? recipient.companyId,
      contactId,
      recipient.email,
      recipient.handle,
      readNonEmptyString(args, "signal_id") ?? null,
      readNonEmptyString(args, "sequence_key") ?? null,
      readNumber(args, "touch_number") ?? 1,
      readNonEmptyString(args, "cadence_mode") ?? "single_touch",
      readNonEmptyString(args, "channel") ?? "email",
      readNonEmptyString(args, "copy_variant") ?? "A",
      subject,
      body,
      JSON.stringify(lint.citations),
      lint.status,
      JSON.stringify(lint.findings),
      computeCopySha256(subject, body),
      lint.status === "blocked" ? "paused_gate" : "pending_approval",
      readNumber(args, "scheduled_for") ?? null,
      readNumber(args, "expires_at") ?? nowMs + 7 * 86_400_000,
      ctx.actorId,
      nowMs,
    );
  queueRow(ctx, ws.id, "outreach_drafts", id);
  return { draft: getDraft(ctx, id), lint };
}

async function editDraft(ctx: EngineContext, ws: WorkspaceRow, draft: OutreachDraftRow, args: JsonObject): Promise<ToolResponse> {
  const problem = await withdrawFromHomou(ctx, ws, draft);
  if (problem) return errResponse("gtm_outreach", "draft.edit", problem);
  const subject = readString(args, "subject") ?? draft.subject;
  const body = readNonEmptyString(args, "body") ?? draft.body;
  const { lint } = checkDraftGates(ctx, ws, { ...draft, subject, body });
  ctx.db
    .prepare(
      `UPDATE outreach_drafts
       SET subject = ?, body = ?, claim_citations_json = ?, lint_status = ?, lint_findings_json = ?,
           copy_sha256 = ?, status = ?, homou_approval_id = NULL, approval_token_sig = NULL,
           approved_by = NULL, approved_at = NULL, updated_at = ?
       WHERE id = ?`,
    )
    .run(
      subject,
      body,
      JSON.stringify(lint.citations),
      lint.status,
      JSON.stringify(lint.findings),
      computeCopySha256(subject, body),
      lint.status === "blocked" ? "paused_gate" : "pending_approval",
      Date.now(),
      draft.id,
    );
  queueRow(ctx, ws.id, "outreach_drafts", draft.id);
  return okResponse("gtm_outreach", "draft.edit", {
    draft: getDraft(ctx, draft.id),
    lint,
    approvalInvalidated: draft.approval_token_sig !== null,
  });
}

function approvalSecret(ctx: EngineContext): string {
  const existing = ctx.approvalSecret ?? loadEncryptedSecret(APPROVAL_SECRET_REF, ctx.secretsPath);
  if (existing) return existing;
  const generated = randomBytes(32).toString("hex");
  saveEncryptedSecret(APPROVAL_SECRET_REF, generated, ctx.secretsPath);
  return generated;
}

function approveDraft(ctx: EngineContext, ws: WorkspaceRow, draft: OutreachDraftRow, args: JsonObject): ToolResponse {
  const op = "draft.approve";
  const approver = readNonEmptyString(args, "approved_by") ?? readNonEmptyString(args, "owner_id") ?? ctx.actorId;
  const { suppressed, marketStatus, claimsBlocked, lint, lease, reasons } = checkDraftGates(ctx, ws, draft, approver);
  if (suppressed || marketStatus !== "active" || claimsBlocked) {
    if (claimsBlocked) {
      ctx.db
        .prepare("UPDATE outreach_drafts SET lint_status = ?, lint_findings_json = ?, status = 'paused_gate', updated_at = ? WHERE id = ?")
        .run(lint.status, JSON.stringify(lint.findings), Date.now(), draft.id);
      queueRow(ctx, ws.id, "outreach_drafts", draft.id);
    }
    return errResponse("gtm_outreach", op, `Cannot approve draft: ${reasons.join("; ")}`, { lint });
  }
  const closed = describeClosed(draft, ["pending_approval"]);
  if (closed) return errResponse("gtm_outreach", op, closed);
  if (lease?.active && !leaseOwnedBy(lease.ownerId, approver, false)) {
    return errResponse("gtm_outreach", op, `Contact lease is held by ${lease.ownerId}`, { lease });
  }
  const copySha256 = computeCopySha256(draft.subject, draft.body);
  const token = signApprovalToken(draft.id, copySha256, approvalSecret(ctx));
  const nowMs = Date.now();
  ctx.db
    .prepare(
      `UPDATE outreach_drafts
       SET copy_sha256 = ?, lint_status = ?, lint_findings_json = ?, status = 'approved',
           approval_token_sig = ?, approved_by = ?, approved_at = ?, lease_fencing_token = ?, updated_at = ?
       WHERE id = ?`,
    )
    .run(
      copySha256,
      lint.status,
      JSON.stringify(lint.findings),
      token,
      approver,
      nowMs,
      lease?.active ? lease.fencingToken : draft.lease_fencing_token,
      nowMs,
      draft.id,
    );
  queueRow(ctx, ws.id, "outreach_drafts", draft.id);
  return okResponse("gtm_outreach", op, { draft: getDraft(ctx, draft.id), approval_token_sig: token });
}

function dispatchCheck(ctx: EngineContext, ws: WorkspaceRow, draft: OutreachDraftRow, args: JsonObject): ToolResponse {
  const safety = parseSafetyConfig(ws.safety_json);
  const armed = readBoolean(args, "armed") ?? safety.armed;
  const autoSend = readBoolean(args, "auto_send") ?? safety.autoSend;
  const copySha256 = computeCopySha256(draft.subject, draft.body);
  const signed =
    draft.approval_token_sig !== null && verifyApprovalToken(draft.id, copySha256, approvalSecret(ctx), draft.approval_token_sig);
  const expired = draft.expires_at !== null && draft.expires_at <= Date.now();
  const approvalOk = approvalValid(signed, draft.copy_sha256 !== copySha256, expired);
  const gates = checkDraftGates(ctx, ws, draft, readNonEmptyString(args, "owner_id") ?? draft.approved_by ?? undefined);
  const { suppressed, claimsEnabled, claimsBlocked, syncEnabled, leaseOwned } = gates;
  const marketEligible = gates.marketStatus === "active";

  return okResponse("gtm_outreach", "dispatch.check", {
    draft_id: draft.id,
    allowed:
      marketEligible && canDispatch(armed, autoSend, approvalOk, suppressed, claimsEnabled, claimsBlocked, syncEnabled, leaseOwned),
    homouStageAllowed: gates.stageAllowed,
    reasons: [
      ...(autoSend ? ["autoSend is forbidden"] : []),
      ...(armed ? [] : ["workspace is disarmed (armed=false)"]),
      ...(approvalOk ? [] : ["fresh valid human approval signature required"]),
      ...gates.reasons,
    ],
    checks: { armed, autoSend, approvalOk, suppressed, marketEligible, claimsEnabled, claimsBlocked, syncEnabled, leaseOwned },
  });
}

async function closeDraft(ctx: EngineContext, ws: WorkspaceRow, draft: OutreachDraftRow, op: "draft.hold" | "draft.skip"): Promise<ToolResponse> {
  const problem = await withdrawFromHomou(ctx, ws, draft);
  if (problem) return errResponse("gtm_outreach", op, problem);
  ctx.db
    .prepare("UPDATE outreach_drafts SET status = ?, homou_approval_id = NULL, updated_at = ? WHERE id = ?")
    .run(op === "draft.hold" ? "paused_gate" : "skipped", Date.now(), draft.id);
  queueRow(ctx, ws.id, "outreach_drafts", draft.id);
  return okResponse("gtm_outreach", op, { draft: getDraft(ctx, draft.id) });
}

export async function runOutreachTool(ctx: EngineContext, args: JsonObject): Promise<ToolResponse> {
  const op = readNonEmptyString(args, "op") ?? "draft.list";
  const ws = resolveWorkspace(ctx.db, args);
  if (!ws) {
    return errResponse("gtm_outreach", op, "Workspace not found");
  }
  const safety = parseSafetyConfig(ws.safety_json);

  if (op === "draft.stage") {
    const created = createDraft(ctx, ws, args);
    if ("error" in created) return errResponse("gtm_outreach", op, created.error);
    const homouStage =
      readBoolean(args, "stage_homou") === true ? await stageToHomou(ctx, ws, created.draft, args) : undefined;
    return okResponse("gtm_outreach", op, {
      draft: getDraft(ctx, created.draft.id),
      lint: created.lint,
      defaultSafe: outreachDefaultSafe(safety.armed, safety.autoSend),
      ...(homouStage ? { homouStage } : {}),
    });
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

  if (!DRAFT_OPS.has(op)) return errResponse("gtm_outreach", op, `Unsupported gtm_outreach op "${op}"`);
  const id = readNonEmptyString(args, "id") ?? readNonEmptyString(args, "draft_id");
  if (!id) return errResponse("gtm_outreach", op, `${op} requires id`);
  const draft = queryOne<OutreachDraftRow>(
    ctx.db,
    "SELECT * FROM outreach_drafts WHERE id = ? AND workspace_id = ? AND deleted_at IS NULL",
    id,
    ws.id,
  );
  if (!draft) return errResponse("gtm_outreach", op, "Draft not found");

  if (op === "draft.edit") return editDraft(ctx, ws, draft, args);
  if (op === "draft.approve") return approveDraft(ctx, ws, draft, args);
  if (op === "dispatch.check") return dispatchCheck(ctx, ws, draft, args);
  if (op === "draft.hold" || op === "draft.skip") return closeDraft(ctx, ws, draft, op);
  const staged = await stageToHomou(ctx, ws, draft, args);
  return staged.staged
    ? okResponse("gtm_outreach", op, { draft: getDraft(ctx, draft.id), homouApprovalId: staged.homouApprovalId })
    : errResponse("gtm_outreach", op, staged.error);
}
