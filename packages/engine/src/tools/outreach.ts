// spec/engine/index.md, "Story: Enforce outreach safety"
import { approvalValid, canDispatch, outreachDefaultSafe } from "../../gen/engine.ts";
import { isJsonObject, readBoolean, readNonEmptyString, readNumber, readString } from "../core/json.ts";
import type { JsonObject } from "../core/json.ts";
import { isExactlyOne, normalizeSuppressionTarget, readRecipient } from "../core/recipients.ts";
import { computeCopySha256 } from "../core/safety.ts";
import type { ClaimsLintResult, OutreachDraftRow, ToolResponse, WorkspaceRow } from "../core/types.ts";
import { createUlid, isUlid } from "../core/ulid.ts";
import { inTransaction, parseSafetyConfig, queryAll, queryOne } from "../db/database.ts";
import { HOMOU_TOO_OLD } from "../homou/launcher.ts";
import { learnStops } from "../homou/stops.ts";
import type { EngineContext } from "./context.ts";
import { errResponse, okResponse, resolveHomouBridge, resolveWorkspace } from "./context.ts";
import { checkSendGates, checkStagingGates, draftMessage, HOMOU_SEND_TOOLS } from "./gates.ts";
import type { OutgoingMessage } from "./gates.ts";
import { saveDraftStatus, takeBack } from "./review.ts";
import type { ReviewState } from "./review.ts";
import { catchUpWithHomou } from "./stops.ts";

const DRAFT_OPS: ReadonlySet<string> = new Set(["draft.edit", "draft.hold", "draft.skip", "draft.stage_homou", "dispatch.check"]);

function getDraft(ctx: EngineContext, id: string): OutreachDraftRow {
  const draft = queryOne<OutreachDraftRow>(ctx.db, "SELECT * FROM outreach_drafts WHERE id = ?", id);
  if (!draft) throw new Error(`Draft ${id} not found`);
  return draft;
}

function describeReview(review: ReviewState): JsonObject {
  return review.text === "waiting" ? { stillInHomou: true, note: review.problem } : {};
}

async function takeBackForChange(ctx: EngineContext, draft: OutreachDraftRow): Promise<ReviewState | { error: string }> {
  const review = await takeBack(ctx, draft);
  if (review.text === "sent") {
    saveDraftStatus(ctx, draft, "sent", review);
    return { error: "Homou already approved this text" };
  }
  return review.text === "waiting" && !review.elsewhere ? { error: review.problem } : review;
}

async function stageToHomou(
  ctx: EngineContext,
  ws: WorkspaceRow,
  draft: OutreachDraftRow,
  args: JsonObject,
): Promise<{ staged: true; homouApprovalId: string } | { staged: false; error: string }> {
  if (draft.status !== "pending_approval" && draft.status !== "approved") {
    return { staged: false, error: `Draft is ${draft.status}; edit it to put it back in the queue` };
  }
  if (draft.expires_at !== null && draft.expires_at <= Date.now()) return { staged: false, error: "Draft has expired; stage a new one" };
  if (draft.homou_approval_id) return { staged: false, error: "An earlier text of this draft still waits in another Homou" };
  const tool = HOMOU_SEND_TOOLS[draft.channel];
  if (!tool) return { staged: false, error: `Homou sends email and sms only; a ${draft.channel} message has to be sent by hand` };
  const bridge = resolveHomouBridge(ctx, ws);
  if (!bridge) return { staged: false, error: "Homou URL not configured" };
  if (!draft.homou_contact_id) {
    return { staged: false, error: "Homou writes to its contacts only. Save the person with gtm_crm contact.upsert, then draft with that contact_id" };
  }
  await catchUpWithHomou(ctx, [{ workspaceId: ws.id, bridge }]);
  const gates = await checkStagingGates(ctx, ws, bridge, draftMessage(draft), readNonEmptyString(args, "owner_id"));
  if (!gates.stageAllowed) return { staged: false, error: `Blocked by canStageToHomou: ${gates.reasons.join("; ")}` };

  const claimed = ctx.db
    .prepare(
      `UPDATE outreach_drafts
       SET status = 'staged', recipient_email = COALESCE(recipient_email, ?), recipient_handle = COALESCE(recipient_handle, ?), updated_at = ?
       WHERE id = ? AND status = ? AND copy_sha256 = ?`,
    )
    .run(gates.goesTo.email, tool === "send_sms" ? gates.goesTo.phone : null, Date.now(), draft.id, draft.status, draft.copy_sha256);
  if (Number(claimed.changes) === 0) return { staged: false, error: "Somebody else is changing or staging this draft right now" };
  const res = await bridge.stageApproval({
    tool,
    contactId: draft.homou_contact_id,
    input: {
      contactId: draft.homou_contact_id,
      ...(tool === "send_email" ? { subject: draft.subject?.trim() ? draft.subject : "(no subject)" } : {}),
      body: draft.body,
    },
    summary: `AutoGTM draft ${draft.id} (${draft.pipeline_slug}, sha256:${draft.copy_sha256.slice(0, 12)})`,
  });
  const approvalId = isJsonObject(res.data) ? readNonEmptyString(res.data, "id") : undefined;
  if (!res.ok || !approvalId) {
    ctx.db.prepare("UPDATE outreach_drafts SET status = ?, updated_at = ? WHERE id = ? AND status = 'staged'").run(draft.status, Date.now(), draft.id);
    return { staged: false, error: res.status === 404 ? `This Homou is too old: ${HOMOU_TOO_OLD}` : (res.error ?? "Homou returned no approval id") };
  }
  const problem = inTransaction(ctx.db, () => {
    const now = getDraft(ctx, draft.id);
    const { draftReasons } = checkSendGates(ctx, ws, draftMessage(now));
    const isUnchanged = now.status === "staged" && !now.homou_approval_id && now.copy_sha256 === draft.copy_sha256;
    if (!isUnchanged || draftReasons.length > 0) return draftReasons.join("; ") || "somebody changed the draft meanwhile";
    ctx.db
      .prepare("UPDATE outreach_drafts SET homou_approval_id = ?, homou_approval_url = ?, updated_at = ? WHERE id = ?")
      .run(approvalId, bridge.baseUrl, Date.now(), draft.id);
    return null;
  });
  if (problem === null) return { staged: true, homouApprovalId: approvalId };
  const inHomou = { homou_approval_id: approvalId, homou_approval_url: bridge.baseUrl };
  const review = await takeBack(ctx, { ...draft, ...inHomou });
  const now = getDraft(ctx, draft.id);
  if (!now.homou_approval_id) saveDraftStatus(ctx, { ...now, ...inHomou }, now.status === "staged" ? "paused_gate" : now.status, review);
  return { staged: false, error: `${review.text === "gone" ? "Taken back from Homou" : "Not to be sent"}, because ${problem}` };
}

async function learnFromHomou(ctx: EngineContext, ws: WorkspaceRow, contactId: string | null): Promise<void> {
  const answer = contactId && !isUlid(contactId) ? await resolveHomouBridge(ctx, ws)?.getContact(contactId) : undefined;
  if (answer?.ok && isJsonObject(answer.data)) learnStops(ctx.db, ws.id, [{ ...answer.data, id: contactId }]);
}

export async function createDraft(
  ctx: EngineContext,
  ws: WorkspaceRow,
  args: JsonObject,
): Promise<{ draft: OutreachDraftRow; lint: ClaimsLintResult } | { error: string }> {
  const body = readNonEmptyString(args, "body");
  if (!body) return { error: "A draft requires body" };
  const subject = readNonEmptyString(args, "subject") ?? null;
  const segmentId = readNonEmptyString(args, "segment_id") ?? null;
  const givenEmail = readNonEmptyString(args, "recipient_email") ?? readNonEmptyString(args, "email");
  const email = givenEmail && normalizeSuppressionTarget(givenEmail, "email");
  if (givenEmail && !email) return { error: `"${givenEmail}" is not exactly one email address` };
  const handle = readNonEmptyString(args, "recipient_handle");
  if (handle && !isExactlyOne(readRecipient(handle))) {
    return { error: `"${handle}" is not exactly one handle, profile link, number or address, so it cannot be checked against the STOPs` };
  }
  const contactId = readNonEmptyString(args, "homou_contact_id") ?? readNonEmptyString(args, "contact_id") ?? null;
  if (!contactId && !email && !handle) return { error: "Say who this is for: contact_id, email or recipient_handle" };
  const message = {
    segmentId,
    contactId,
    to: email ?? null,
    targets: [...(email ? [{ value: email, kind: "email" as const }] : []), ...(handle ? [readRecipient(handle)] : [])],
    subject,
    body,
  };
  await learnFromHomou(ctx, ws, checkSendGates(ctx, ws, message).recipient.contactId);
  return inTransaction(ctx.db, () => saveDraft(ctx, ws, message, args));
}

function saveDraft(
  ctx: EngineContext,
  ws: WorkspaceRow,
  message: OutgoingMessage,
  args: JsonObject,
): { draft: OutreachDraftRow; lint: ClaimsLintResult } | { error: string } {
  const { segmentId, subject, body } = message;
  const { recipient, segment, lint, draftReasons } = checkSendGates(ctx, ws, message);
  if (draftReasons.length > 0) return { error: `Cannot draft: ${draftReasons.join("; ")}` };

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
      recipient.contactId,
      recipient.email,
      readNonEmptyString(args, "recipient_handle") ?? recipient.handle,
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
  return { draft: getDraft(ctx, id), lint };
}

export function saveStagedDraft(
  ctx: EngineContext,
  ws: WorkspaceRow,
  message: OutgoingMessage,
  tool: string,
  approval: { id: string; url: string },
): { draft: OutreachDraftRow } | { error: string } {
  return inTransaction(ctx.db, () => {
    const channel = Object.keys(HOMOU_SEND_TOOLS).find((name) => HOMOU_SEND_TOOLS[name] === tool);
    const created = saveDraft(ctx, ws, message, { channel });
    if ("error" in created) return created;
    ctx.db
      .prepare("UPDATE outreach_drafts SET status = 'staged', homou_approval_id = ?, homou_approval_url = ? WHERE id = ?")
      .run(approval.id, approval.url, created.draft.id);
    return { draft: getDraft(ctx, created.draft.id) };
  });
}

async function editDraft(ctx: EngineContext, ws: WorkspaceRow, draft: OutreachDraftRow, args: JsonObject): Promise<ToolResponse> {
  const review = await takeBackForChange(ctx, draft);
  if ("error" in review) return errResponse("gtm_outreach", "draft.edit", review.error);
  const subject = readString(args, "subject") ?? draft.subject;
  const body = readNonEmptyString(args, "body") ?? draft.body;
  const { lint, draftReasons } = inTransaction(ctx.db, () => {
    const gates = checkSendGates(ctx, ws, draftMessage({ ...draft, subject, body }));
    saveDraftStatus(ctx, draft, gates.lint.status === "blocked" || gates.draftReasons.length > 0 ? "paused_gate" : "pending_approval", review);
    ctx.db
      .prepare(
        `UPDATE outreach_drafts
         SET subject = ?, body = ?, claim_citations_json = ?, lint_status = ?, lint_findings_json = ?,
             copy_sha256 = ?, approval_token_sig = NULL, approved_by = NULL, approved_at = NULL, updated_at = ?
         WHERE id = ?`,
      )
      .run(
        subject,
        body,
        JSON.stringify(gates.lint.citations),
        gates.lint.status,
        JSON.stringify(gates.lint.findings),
        computeCopySha256(subject, body),
        Date.now(),
        draft.id,
      );
    return gates;
  });
  return okResponse("gtm_outreach", "draft.edit", {
    draft: getDraft(ctx, draft.id),
    lint,
    ...(draftReasons.length > 0 ? { onHold: `The text is saved, but the draft stays on hold: ${draftReasons.join("; ")}` } : {}),
    ...describeReview(review),
  });
}

async function dispatchCheck(ctx: EngineContext, ws: WorkspaceRow, draft: OutreachDraftRow, args: JsonObject): Promise<ToolResponse> {
  const { armed, autoSend } = parseSafetyConfig(ws.safety_json);
  const review = draft.homou_approval_id ? await resolveHomouBridge(ctx, ws)?.getApproval(draft.homou_approval_id) : undefined;
  const signed = review?.ok === true && isJsonObject(review.data) && review.data["status"] === "approved";
  const edited = draft.status !== "staged" || draft.copy_sha256 !== computeCopySha256(draft.subject, draft.body);
  const approvalOk = approvalValid(signed, edited, draft.expires_at !== null && draft.expires_at <= Date.now());
  const gates = checkSendGates(ctx, ws, draftMessage(draft), readNonEmptyString(args, "owner_id"));
  const { suppressed, claimsEnabled, claimsBlocked, syncEnabled, leaseOwned } = gates;
  const marketEligible = gates.marketStatus === "active";

  return okResponse("gtm_outreach", "dispatch.check", {
    draft_id: draft.id,
    allowed:
      marketEligible && canDispatch(armed, autoSend, approvalOk, suppressed, claimsEnabled, claimsBlocked, syncEnabled, leaseOwned),
    homouStageAllowed: gates.stageAllowed,
    reasons: [
      ...(armed ? [] : ["workspace is disarmed (armed=false)"]),
      ...(approvalOk ? [] : ["a person has to approve this text in Homou's For review"]),
      ...gates.reasons,
    ],
    checks: { armed, autoSend, approvalOk, suppressed, marketEligible, claimsEnabled, claimsBlocked, syncEnabled, leaseOwned },
  });
}

async function closeDraft(ctx: EngineContext, draft: OutreachDraftRow, op: "draft.hold" | "draft.skip"): Promise<ToolResponse> {
  const review = await takeBackForChange(ctx, draft);
  if ("error" in review) return errResponse("gtm_outreach", op, review.error);
  saveDraftStatus(ctx, draft, op === "draft.hold" ? "paused_gate" : "skipped", review);
  return okResponse("gtm_outreach", op, { draft: getDraft(ctx, draft.id), ...describeReview(review) });
}

export async function runOutreachTool(ctx: EngineContext, args: JsonObject): Promise<ToolResponse> {
  const op = readNonEmptyString(args, "op") ?? "draft.list";
  const ws = resolveWorkspace(ctx.db, args);
  if (!ws) {
    return errResponse("gtm_outreach", op, "Workspace not found");
  }
  const safety = parseSafetyConfig(ws.safety_json);

  if (op === "draft.stage") {
    const created = await createDraft(ctx, ws, args);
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

  if (op === "draft.approve") {
    return errResponse("gtm_outreach", op, "AutoGTM no longer approves drafts. Use draft.stage_homou, then a person says yes in Homou under For review");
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
  if (op === "dispatch.check") return dispatchCheck(ctx, ws, draft, args);
  if (op === "draft.hold" || op === "draft.skip") return closeDraft(ctx, draft, op);
  const staged = await stageToHomou(ctx, ws, draft, args);
  return staged.staged
    ? okResponse("gtm_outreach", op, { draft: getDraft(ctx, draft.id), homouApprovalId: staged.homouApprovalId })
    : errResponse("gtm_outreach", op, staged.error);
}
