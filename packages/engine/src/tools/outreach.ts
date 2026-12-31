// spec/engine/index.md, "Story: Enforce outreach safety"
import { approvalValid, canDispatch, isCardSite, messageKindFits, outreachDefaultSafe } from "../../gen/engine.ts";
import { findUnlabelledLinks, readPostalAddress } from "../core/copy.ts";
import { isJsonObject, readBoolean, readNonEmptyString, readNumber, readString } from "../core/json.ts";
import type { JsonObject } from "../core/json.ts";
import { isExactlyOne, normalizeSuppressionTarget, readRecipient } from "../core/recipients.ts";
import { computeCopySha256 } from "../core/safety.ts";
import type { ClaimsLintResult, HomouApiResponse, OutreachDraftRow, ToolResponse, WorkspaceRow } from "../core/types.ts";
import { createUlid, isUlid } from "../core/ulid.ts";
import { inTransaction, parseSafetyConfig, queryAll, queryOne } from "../db/database.ts";
import type { HomouBridge } from "../homou/bridge.ts";
import { HOMOU_TOO_OLD } from "../homou/launcher.ts";
import { learnStops } from "../homou/stops.ts";
import type { EngineContext } from "./context.ts";
import { errResponse, okResponse, resolveHomouBridge, resolveWorkspace } from "./context.ts";
import { checkSendGates, checkStagingGates, draftMessage, HOMOU_SEND_TOOLS, isExpired, withMessageKind } from "./gates.ts";
import type { OutgoingMessage } from "./gates.ts";
import { saveDraftStatus, takeBack } from "./review.ts";
import type { ReviewState } from "./review.ts";
import { catchUpWithHomou } from "./stops.ts";
import { findCompanyOf, isAnswerKey, listThreads } from "./threads.ts";

const DRAFT_LIFE_MS = 7 * 86_400_000;
const NO_CARDS = "This Homou is too old for messages on LinkedIn, X and other sites, so nothing was staged: update Homou first, the draft stays as it was";
const DRAFT_OPS: ReadonlySet<string> = new Set(["draft.edit", "draft.hold", "draft.skip", "draft.stage_homou", "dispatch.check"]);

function getDraft(ctx: EngineContext, id: string): OutreachDraftRow {
  const draft = queryOne<OutreachDraftRow>(ctx.db, "SELECT * FROM outreach_drafts WHERE id = ?", id);
  if (!draft) throw new Error(`Draft ${id} not found`);
  return draft;
}

function showDraft(ctx: EngineContext, id: string): OutreachDraftRow {
  return withMessageKind(ctx, getDraft(ctx, id));
}

export function expiryFor(scheduledFor: number | null): number {
  return Math.max(Date.now(), scheduledFor ?? 0) + DRAFT_LIFE_MS;
}

function homouTime(at: number): string {
  const iso = new Date(at).toISOString();
  return iso.endsWith("T00:00:00.000Z") ? iso.replace(/T.*$/, "T09:00") : iso;
}

function describeReview(review: ReviewState): JsonObject {
  return review.text === "waiting" ? { stillInHomou: true, note: review.problem } : {};
}

async function takeBackForChange(ctx: EngineContext, draft: OutreachDraftRow): Promise<ReviewState | { error: string }> {
  const error = isCardSite(draft.channel) ? "A person already said in Homou that they sent this" : "Homou already approved this text";
  if (draft.status === "sent") return { error };
  const review = await takeBack(ctx, draft);
  if (review.text === "sent") {
    saveDraftStatus(ctx, draft, "sent", review);
    return { error };
  }
  return review.text === "waiting" && !review.canGoOn ? { error: review.problem } : review;
}

async function putCard(
  bridge: HomouBridge,
  draft: OutreachDraftRow,
  known: { cardId: string | null; contactId: string; kind: string | null; page: string | null },
): Promise<{ cardId: string | null; res: HomouApiResponse }> {
  const { contactId, kind, page } = known;
  const change = async (cardId: string) => ({
    cardId,
    res: await bridge.updateSocial(cardId, { text: draft.body, ...(page && page !== draft.card_address ? { address: page } : {}) }),
  });
  if (known.cardId) return change(known.cardId);
  const listed = await bridge.listSocial({ contactId });
  if (!listed.ok) return { cardId: null, res: listed };
  const earlier = (Array.isArray(listed.data) ? listed.data.filter(isJsonObject) : []).filter((card) => readString(card, "id")?.startsWith(draft.id));
  const open = earlier.find((card) => card["status"] === "waiting" || card["status"] === "sent");
  if (open) return change(String(open["id"]));
  const cardId = earlier.length > 0 ? `${draft.id}-${earlier.length + 1}` : draft.id;
  return { cardId, res: await bridge.addSocial({ id: cardId, contactId, site: draft.channel, kind, text: draft.body, ...(page ? { address: page } : {}) }) };
}

function describeFailure(res: HomouApiResponse, card: { cardId: string | null } | undefined): { error: string; cardId: string | null } {
  const error = res.error ?? "Homou returned no approval id";
  if (res.status === 404 && !card?.cardId) return { error: card ? NO_CARDS : `This Homou is too old: ${HOMOU_TOO_OLD}`, cardId: null };
  const cardId = card?.cardId ?? null;
  if (isJsonObject(res.data) && res.data["code"] === "decided") return { error: "A person already answered this card in Homou. gtm_setup today says how", cardId };
  const mayBeThere = cardId !== null && (res.status === 0 || res.status >= 500);
  return mayBeThere ? { error: `${error}. The card may wait in Homou all the same; staging the draft again makes no second one`, cardId } : { error, cardId: null };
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
  if (isExpired(draft)) return { staged: false, error: "Draft has expired; draft.edit gives it another week" };
  const bridge = resolveHomouBridge(ctx, ws);
  const isCard = isCardSite(draft.channel);
  if (draft.homou_approval_id && !(isCard && draft.homou_approval_url === bridge?.baseUrl)) {
    return { staged: false, error: "An earlier text of this draft still waits in another Homou" };
  }
  const tool = HOMOU_SEND_TOOLS[draft.channel];
  if (!tool && !isCard) return { staged: false, error: `Homou has no place for a ${draft.channel} message; it has to be sent by hand` };
  if (!bridge) return { staged: false, error: "Homou URL not configured" };
  if (!draft.homou_contact_id) {
    return { staged: false, error: "Homou writes to its contacts only. Save the person with gtm_crm contact.upsert, then draft with that contact_id" };
  }
  if (isCard && draft.scheduled_for !== null && draft.scheduled_for > Date.now()) {
    return { staged: false, error: `Homou shows a card at once, and this draft is planned for ${new Date(draft.scheduled_for).toISOString()}. Stage it then` };
  }
  await catchUpWithHomou(ctx, [{ workspaceId: ws.id, bridge }]);
  const cardId = getDraft(ctx, draft.id).homou_approval_id;
  const gates = await checkStagingGates(ctx, ws, bridge, draftMessage(draft), readNonEmptyString(args, "owner_id"));
  if (!gates.stageAllowed) return { staged: false, error: `Blocked by canStageToHomou: ${gates.reasons.join("; ")}` };

  const claimed = ctx.db
    .prepare(
      `UPDATE outreach_drafts
       SET status = 'staged', recipient_email = COALESCE(recipient_email, ?), recipient_handle = COALESCE(recipient_handle, ?),
           message_kind = COALESCE(message_kind, ?), updated_at = ?
       WHERE id = ? AND status = ? AND copy_sha256 = ?`,
    )
    .run(gates.goesTo.email, tool === "send_sms" ? gates.goesTo.phone : null, gates.messageKind, Date.now(), draft.id, draft.status, draft.copy_sha256);
  if (Number(claimed.changes) === 0) return { staged: false, error: "Somebody else is changing or staging this draft right now" };
  const contactId = draft.homou_contact_id;
  const card = isCard ? await putCard(bridge, draft, { cardId, contactId, kind: gates.messageKind, page: gates.goesTo.page }) : undefined;
  const res =
    card?.res ??
    (await bridge.stageApproval({
      tool,
      contactId,
      input: {
        contactId,
        ...(tool === "send_email" ? { subject: draft.subject?.trim() ? draft.subject : "(no subject)" } : {}),
        body: draft.body,
        ...(draft.scheduled_for !== null && draft.scheduled_for > Date.now() ? { scheduledAt: homouTime(draft.scheduled_for) } : {}),
      },
      summary: `AutoGTM draft ${draft.id} (${draft.pipeline_slug}, sha256:${draft.copy_sha256.slice(0, 12)})`,
    }));
  const approvalId = isJsonObject(res.data) ? readNonEmptyString(res.data, "id") : undefined;
  if (!res.ok || !approvalId) {
    const failure = describeFailure(res, card);
    ctx.db
      .prepare(
        `UPDATE outreach_drafts
         SET status = ?, homou_approval_id = COALESCE(?, homou_approval_id), homou_approval_url = COALESCE(?, homou_approval_url), updated_at = ?
         WHERE id = ? AND status = 'staged'`,
      )
      .run(draft.status, failure.cardId, failure.cardId && bridge.baseUrl, Date.now(), draft.id);
    return { staged: false, error: failure.error };
  }
  const problem = inTransaction(ctx.db, () => {
    const now = getDraft(ctx, draft.id);
    const { draftReasons } = checkSendGates(ctx, ws, draftMessage(now));
    const isUnchanged = now.status === "staged" && now.homou_approval_id === cardId && now.copy_sha256 === draft.copy_sha256;
    if (!isUnchanged || draftReasons.length > 0) return draftReasons.join("; ") || "somebody changed the draft meanwhile";
    ctx.db
      .prepare("UPDATE outreach_drafts SET homou_approval_id = ?, homou_approval_url = ?, card_address = ?, updated_at = ? WHERE id = ?")
      .run(approvalId, bridge.baseUrl, isCard ? gates.goesTo.page : null, Date.now(), draft.id);
    return null;
  });
  if (problem === null) return { staged: true, homouApprovalId: approvalId };
  const inHomou = { homou_approval_id: approvalId, homou_approval_url: bridge.baseUrl };
  const review = await takeBack(ctx, { ...draft, ...inHomou });
  const now = getDraft(ctx, draft.id);
  if (now.homou_approval_id === cardId) saveDraftStatus(ctx, { ...now, ...inHomou }, now.status === "staged" ? "paused_gate" : now.status, review);
  const left = isCard && review.text === "waiting" ? `. ${review.problem}` : "";
  return { staged: false, error: `${review.text === "gone" ? "Taken back from Homou" : "Not to be sent"}, because ${problem}${left}` };
}

async function learnFromHomou(ctx: EngineContext, ws: WorkspaceRow, contactId: string | null): Promise<void> {
  const answer = contactId && !isUlid(contactId) ? await resolveHomouBridge(ctx, ws)?.getContact(contactId) : undefined;
  if (answer?.ok && isJsonObject(answer.data)) learnStops(ctx.db, ws.id, [{ ...answer.data, id: contactId }]);
}

export async function createDraft(
  ctx: EngineContext,
  ws: WorkspaceRow,
  args: JsonObject,
  isAnswer = false,
): Promise<{ draft: OutreachDraftRow; lint: ClaimsLintResult } | { error: string }> {
  const body = readNonEmptyString(args, "body");
  if (!body) return { error: "A draft requires body" };
  if (!isAnswer && isAnswerKey(readNonEmptyString(args, "sequence_key"))) return { error: "Only an answer has a sequence_key like this. Write it with gtm_inbox reply.stage" };
  const subject = readNonEmptyString(args, "subject") ?? null;
  const segmentId = readNonEmptyString(args, "segment_id") ?? null;
  const givenEmail = readNonEmptyString(args, "recipient_email") ?? readNonEmptyString(args, "email");
  const email = givenEmail && normalizeSuppressionTarget(givenEmail, "email");
  if (givenEmail && !email) return { error: `"${givenEmail}" is not exactly one email address` };
  const handle = readNonEmptyString(args, "recipient_handle");
  if (handle && !isExactlyOne(readRecipient(handle))) {
    return { error: `"${handle}" is not exactly one handle, profile link, number or address, so it cannot be checked against the STOPs` };
  }
  const postUrl = readNonEmptyString(args, "post_url") ?? null;
  const contactId = readNonEmptyString(args, "homou_contact_id") ?? readNonEmptyString(args, "contact_id") ?? null;
  if (!contactId && !email && !handle) return { error: "Say who this is for: contact_id, email or recipient_handle" };
  const message = {
    channel: readNonEmptyString(args, "channel") ?? "email",
    segmentId,
    contactId,
    to: email ?? null,
    targets: [...(email ? [{ value: email, kind: "email" as const }] : []), ...[handle, postUrl].flatMap((target) => (target ? [readRecipient(target)] : []))],
    subject,
    body,
    handle: handle ?? null,
    messageKind: readNonEmptyString(args, "message_kind") ?? null,
    postUrl,
    touch: readNumber(args, "touch_number") ?? 1,
    pipelineSlug: readNonEmptyString(args, "pipeline_slug"),
    isAnswer,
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
  const { channel, segmentId, subject, body } = message;
  const { recipient, segment, lint, draftReasons } = checkSendGates(ctx, ws, message);
  if (draftReasons.length > 0) return { error: `Cannot draft: ${draftReasons.join("; ")}` };

  const nowMs = Date.now();
  const id = createUlid(nowMs);
  const scheduledFor = readNumber(args, "scheduled_for") ?? null;
  ctx.db
    .prepare(
      `INSERT INTO outreach_drafts (
        id, workspace_id, pipeline_slug, segment_id, homou_company_id, homou_contact_id, recipient_email,
        recipient_handle, signal_id, sequence_key, touch_number, cadence_mode, channel, message_kind, post_url, copy_variant,
        subject, body, claim_citations_json, lint_status, lint_findings_json, copy_sha256, status,
        scheduled_for, expires_at, created_by, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      id,
      ws.id,
      readNonEmptyString(args, "pipeline_slug") ?? segment?.pipeline_slug ?? "default",
      segmentId,
      readNonEmptyString(args, "homou_company_id") ?? readNonEmptyString(args, "org_id") ?? recipient.companyId ?? (recipient.email ? findCompanyOf(ctx, ws.id, recipient.email) : null),
      recipient.contactId,
      recipient.email,
      message.handle ?? recipient.handle,
      readNonEmptyString(args, "signal_id") ?? null,
      readNonEmptyString(args, "sequence_key") ?? null,
      message.touch,
      readNonEmptyString(args, "cadence_mode") ?? "single_touch",
      channel,
      message.messageKind,
      message.postUrl,
      readNonEmptyString(args, "copy_variant") ?? "A",
      subject,
      body,
      JSON.stringify(lint.citations),
      lint.status,
      JSON.stringify(lint.findings),
      computeCopySha256(subject, body),
      lint.status === "blocked" ? "paused_gate" : "pending_approval",
      scheduledFor,
      readNumber(args, "expires_at") ?? expiryFor(scheduledFor),
      ctx.actorId,
      nowMs,
    );
  return { draft: showDraft(ctx, id), lint };
}

function notesOnColdDraft(ctx: EngineContext, draft: OutreachDraftRow): string[] {
  const { workspace_id, segment_id, homou_company_id } = draft;
  const off = queryAll<{ name: string }>(
    ctx.db,
    "SELECT name FROM segments WHERE workspace_id = ? AND status <> 'active' AND deleted_at IS NULL ORDER BY name",
    workspace_id,
  ).map((segment) => segment.name);
  const unanswered = listThreads(ctx, workspace_id).find(
    (thread) => thread["thread_status"] === "hot" && homou_company_id !== null && thread["homou_company_id"] === homou_company_id,
  );
  return [
    ...(segment_id || off.length === 0 ? [] : [`No segment_id was given, so nobody checked that this is none of the segments that are off: ${off.join(", ")}`]),
    ...(unanswered ? [`Somebody at this company wrote and has no answer yet (${readString(unanswered, "thread_key") ?? ""})`] : []),
  ];
}

export function saveStagedDraft(
  ctx: EngineContext,
  ws: WorkspaceRow,
  message: OutgoingMessage,
  approval: { id: string; url: string },
): { draft: OutreachDraftRow } | { error: string } {
  return inTransaction(ctx.db, () => {
    const created = saveDraft(ctx, ws, message, {});
    if ("error" in created) return created;
    ctx.db
      .prepare("UPDATE outreach_drafts SET status = 'staged', homou_approval_id = ?, homou_approval_url = ? WHERE id = ?")
      .run(approval.id, approval.url, created.draft.id);
    return { draft: getDraft(ctx, created.draft.id) };
  });
}

export async function stageCard(ctx: EngineContext, ws: WorkspaceRow, message: OutgoingMessage, args: JsonObject): Promise<{ cardId: string } | { error: string; draftId?: string }> {
  const { channel, contactId, body, messageKind, handle, postUrl } = message;
  const waiting = queryOne<OutreachDraftRow>(
    ctx.db,
    `SELECT * FROM outreach_drafts
     WHERE workspace_id = ? AND channel = ? AND homou_contact_id = ? AND body = ? AND message_kind = COALESCE(?, message_kind)
       AND recipient_handle IS COALESCE(?, recipient_handle) AND post_url IS ? AND homou_approval_id IS NOT NULL AND deleted_at IS NULL`,
    ws.id,
    channel,
    contactId,
    body,
    messageKind,
    handle,
    postUrl,
  );
  if (waiting?.status === "staged" && waiting.homou_approval_id) return { cardId: waiting.homou_approval_id };
  const saved = waiting ? { draft: waiting } : inTransaction(ctx.db, () => saveDraft(ctx, ws, message, {}));
  if ("error" in saved) return saved;
  const { id } = saved.draft;
  const staged = await stageToHomou(ctx, ws, getDraft(ctx, id), args);
  if (staged.staged) return { cardId: staged.homouApprovalId };
  if (getDraft(ctx, id).homou_approval_id) return { error: staged.error, draftId: id };
  ctx.db.prepare("UPDATE outreach_drafts SET deleted_at = ?, updated_at = ? WHERE id = ?").run(Date.now(), Date.now(), id);
  return { error: staged.error };
}

async function editDraft(ctx: EngineContext, ws: WorkspaceRow, draft: OutreachDraftRow, args: JsonObject): Promise<ToolResponse> {
  const newPost = readNonEmptyString(args, "post_url");
  const newKind = readNonEmptyString(args, "message_kind");
  const messageKind = newKind ?? draft.message_kind;
  if (newPost && messageKind !== "comment") return errResponse("gtm_outreach", "draft.edit", "Only a comment has a post_url. Nothing was changed");
  if (newKind && newKind !== draft.message_kind) {
    const fits = messageKindFits(draft.channel, newKind, (newPost ?? draft.post_url) !== null);
    const problem = draft.homou_approval_id ? "What waits in Homou keeps its message_kind" : `This draft for ${draft.channel} cannot become a ${newKind}`;
    if (draft.homou_approval_id || !fits) return errResponse("gtm_outreach", "draft.edit", `${problem}. Draft it again with the right one, and skip this one with draft.skip. Nothing was changed`);
  }
  const review = await takeBackForChange(ctx, draft);
  if ("error" in review) return errResponse("gtm_outreach", "draft.edit", review.error);
  const subject = readString(args, "subject") ?? draft.subject;
  const body = readNonEmptyString(args, "body") ?? draft.body;
  const postUrl = newPost ?? draft.post_url;
  const { lint, draftReasons } = inTransaction(ctx.db, () => {
    const gates = checkSendGates(ctx, ws, draftMessage({ ...draft, subject, body, message_kind: messageKind, post_url: postUrl }));
    saveDraftStatus(ctx, draft, gates.lint.status === "blocked" || gates.draftReasons.length > 0 ? "paused_gate" : "pending_approval", review);
    ctx.db
      .prepare(
        `UPDATE outreach_drafts
         SET subject = ?, body = ?, message_kind = ?, post_url = ?, claim_citations_json = ?, lint_status = ?, lint_findings_json = ?,
             copy_sha256 = ?, approval_token_sig = NULL, approved_by = NULL, approved_at = NULL, updated_at = ?,
             expires_at = MAX(expires_at, ?)
         WHERE id = ?`,
      )
      .run(
        subject,
        body,
        messageKind,
        postUrl,
        JSON.stringify(gates.lint.citations),
        gates.lint.status,
        JSON.stringify(gates.lint.findings),
        computeCopySha256(subject, body),
        Date.now(),
        expiryFor(draft.scheduled_for),
        draft.id,
      );
    return gates;
  });
  const saved = getDraft(ctx, draft.id);
  const waits = review.text === "waiting" && isCardSite(draft.channel);
  const onCard = waits && saved.status === "pending_approval" ? await stageToHomou(ctx, ws, saved, args) : undefined;
  return okResponse("gtm_outreach", "draft.edit", {
    draft: showDraft(ctx, draft.id),
    lint,
    ...(draftReasons.length > 0 ? { onHold: `The text is saved, but the draft stays on hold: ${draftReasons.join("; ")}` } : {}),
    ...(onCard?.staged ? {} : describeReview(review)),
    ...(waits && !onCard?.staged ? { cardUnchanged: `The card in Homou may still have the earlier text${onCard ? `: ${onCard.error}` : ""}` } : {}),
  });
}

async function dispatchCheck(ctx: EngineContext, ws: WorkspaceRow, draft: OutreachDraftRow, args: JsonObject): Promise<ToolResponse> {
  const { armed, autoSend } = parseSafetyConfig(ws.safety_json);
  const isCard = isCardSite(draft.channel);
  const review = draft.homou_approval_id && !isCard ? await resolveHomouBridge(ctx, ws)?.getApproval(draft.homou_approval_id) : undefined;
  const signed = review?.ok === true && isJsonObject(review.data) && review.data["status"] === "approved";
  const edited = draft.status !== "staged" || draft.copy_sha256 !== computeCopySha256(draft.subject, draft.body);
  const approvalOk = approvalValid(signed, edited, isExpired(draft));
  const gates = checkSendGates(ctx, ws, draftMessage(draft), readNonEmptyString(args, "owner_id"));
  const { suppressed, claimsEnabled, claimsBlocked, syncEnabled, leaseOwned } = gates;
  const marketEligible = gates.marketStatus === "active";

  return okResponse("gtm_outreach", "dispatch.check", {
    draft_id: draft.id,
    allowed:
      gates.draftReasons.length === 0 && canDispatch(armed, autoSend, approvalOk, suppressed, claimsEnabled, claimsBlocked, syncEnabled, leaseOwned),
    homouStageAllowed: gates.stageAllowed,
    reasons: [
      ...(armed ? [] : ["workspace is disarmed (armed=false)"]),
      ...(approvalOk ? [] : [isCard ? "no program sends this: a person sends it on the site and says so in Homou under For review" : "a person has to approve this text in Homou's For review"]),
      ...gates.reasons,
    ],
    checks: { armed, autoSend, approvalOk, suppressed, marketEligible, claimsEnabled, claimsBlocked, syncEnabled, leaseOwned },
  });
}

async function closeDraft(ctx: EngineContext, draft: OutreachDraftRow, op: "draft.hold" | "draft.skip"): Promise<ToolResponse> {
  const review = await takeBackForChange(ctx, draft);
  if ("error" in review) return errResponse("gtm_outreach", op, review.error);
  saveDraftStatus(ctx, draft, op === "draft.hold" ? "paused_gate" : "skipped", review);
  return okResponse("gtm_outreach", op, { draft: showDraft(ctx, draft.id), ...describeReview(review) });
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
    const notes = notesOnColdDraft(ctx, created.draft);
    const { channel, pipeline_slug: campaign, subject, body } = created.draft;
    const footerUnchecked = channel === "email" && !isAnswerKey(created.draft.sequence_key) && readPostalAddress(ws) === null;
    const unlabelledLinks = findUnlabelledLinks(ws, `${subject ?? ""}\n${body}`, { source: channel, channel, campaign });
    const homouStage =
      readBoolean(args, "stage_homou") === true ? await stageToHomou(ctx, ws, getDraft(ctx, created.draft.id), args) : undefined;
    return okResponse("gtm_outreach", op, {
      draft: showDraft(ctx, created.draft.id),
      lint: created.lint,
      defaultSafe: outreachDefaultSafe(safety.armed, safety.autoSend),
      ...(notes.length > 0 ? { notes } : {}),
      ...(footerUnchecked ? { footer: "Nobody checked this email for the sender's postal address, because none is saved. Save it with gtm_setup footer.set (postal_address)" } : {}),
      ...(unlabelledLinks.length > 0 ? { unlabelledLinks } : {}),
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
    return okResponse("gtm_outreach", op, { drafts: drafts.map((draft) => withMessageKind(ctx, draft)), safety });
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
