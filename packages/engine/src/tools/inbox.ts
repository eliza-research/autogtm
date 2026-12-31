// spec/engine/index.md, "Story: Enforce outreach safety"
import { classifyReply } from "../../gen/engine.ts";
import type { ReplyKind } from "../../gen/engine.ts";
import { parseJsonObject, readNonEmptyString, readNumber } from "../core/json.ts";
import type { JsonObject } from "../core/json.ts";
import { guessTargetKind, isExactlyOne, normalizeSuppressionTarget, readRecipient } from "../core/recipients.ts";
import type { EntityLinkRow, OutreachDraftRow, SuppressionRow, ToolResponse, WorkspaceRow } from "../core/types.ts";
import { createUlid } from "../core/ulid.ts";
import { findContact, findEntityLink, queryAll, queryOne, upsertEntityLink } from "../db/database.ts";
import { draftTargets, holdDrafts, isRecipientBlocked, listOpenDrafts, readSafetyState, readStopReason } from "../db/suppressions.ts";
import type { EngineContext } from "./context.ts";
import { describeCover, errResponse, okResponse, resolveHomouBridge, resolveWorkspace } from "./context.ts";
import { readOptOut } from "./opt-out.ts";
import type { Mail } from "./opt-out.ts";
import { createDraft, expiryFor } from "./outreach.ts";
import { countHeld, describeLeft, withdrawOutdated } from "./review.ts";
import { recordStop } from "./stops.ts";
import { answerKey, findCompanyOf, listThreads } from "./threads.ts";

const REPLY_KINDS: readonly string[] = ["LiveReply", "OooAway", "StopSignal"] satisfies ReplyKind[];
const OUT_OF_OFFICE = /\b(?:out of office|automatic reply|auto-reply|ooo|on vacation|returning on|away until)\b/;
const DELIVERY_REPORT = /^(?:mailer-daemon|postmaster|microsoftexchange[0-9a-f]{32})@/;
const NOT_A_REPLY =
  "This is a delivery report, not a reply. Nothing was saved. If the mail failed for good, record the address it could not reach with stop.add and reason bounce_hard. A delay is no reason to stop anybody.";
const NO_RETURN_DATE =
  "No return date in the future was read, so nothing was moved. Ingest the reply again with ooo_resume_on as YYYY-MM-DD.";
const CHECK_STOP =
  "This may be an opt-out, or come from somebody under 18. Nothing can be drafted to this person until the reply is read: record it with stop.add, or clear it with reply.read.";

function detectReply(explicit: string | undefined, reply: Mail, sentToThem: readonly Mail[]): { kind: ReplyKind; mayBeStop: boolean } {
  const { optOut, words } = readOptOut(reply, sentToThem);
  if (optOut === "stop" || explicit === "StopSignal") return { kind: "StopSignal", mayBeStop: false };
  const isAway = explicit ? explicit === "OooAway" : OUT_OF_OFFICE.test(`${reply.subject?.toLowerCase() ?? ""} ${words}`);
  return { kind: isAway ? "OooAway" : "LiveReply", mayBeStop: optOut === "unsure" };
}

function extractResumeDate(body: string): string | null {
  const iso = /\b(20\d{2}-\d{2}-\d{2})\b/.exec(body);
  return iso?.[1] ?? null;
}

async function handleIngest(ctx: EngineContext, ws: WorkspaceRow, args: JsonObject, nowMs: number): Promise<ToolResponse> {
  const op = "ingest";
  const fromAddr = readNonEmptyString(args, "from_addr") ?? readNonEmptyString(args, "from");
  const bodyText = readNonEmptyString(args, "body_text") ?? readNonEmptyString(args, "body") ?? "";
  if (!fromAddr) {
    return errResponse("gtm_inbox", op, "ingest requires from_addr");
  }
  const givenKind = readNonEmptyString(args, "reply_kind");
  if (givenKind && !REPLY_KINDS.includes(givenKind)) {
    return errResponse("gtm_inbox", op, `reply_kind is one of ${REPLY_KINDS.join(", ")}, not "${givenKind}". Nothing was saved`);
  }
  const stopLabel = readStopReason(readNonEmptyString(args, "triage_bucket")) ?? readStopReason(readNonEmptyString(args, "thread_status"));
  const { kind: fromKind } = readRecipient(fromAddr);
  const sender = fromKind === "email" ? (normalizeSuppressionTarget(fromAddr, "email") ?? fromAddr) : fromAddr;
  const channel = readNonEmptyString(args, "channel") ?? "email";
  const subject = readNonEmptyString(args, "subject") ?? null;
  const threadKey = readNonEmptyString(args, "thread_key") ?? `${channel}:${sender.toLowerCase()}`;
  const explicitContact = readNonEmptyString(args, "homou_contact_id") ?? readNonEmptyString(args, "contact_id");
  const cleanSender = normalizeSuppressionTarget(sender, fromKind) ?? sender;
  if (DELIVERY_REPORT.test(cleanSender)) return errResponse("gtm_inbox", op, NOT_A_REPLY);
  const contactLink = findContact(ctx.db, ws.id, explicitContact ?? cleanSender);
  const contactId = contactLink?.homou_id ?? explicitContact ?? null;
  const companyId =
    readNonEmptyString(args, "homou_company_id") ??
    readNonEmptyString(args, "org_id") ??
    readNonEmptyString(parseJsonObject(contactLink?.metadata_json), "org_id") ??
    (fromKind === "email" ? findCompanyOf(ctx, ws.id, cleanSender) : null);

  const sentToThem = queryAll<Mail>(
    ctx.db,
    "SELECT subject, body FROM outreach_drafts WHERE homou_contact_id = ? OR recipient_email = ? OR recipient_handle = ? ORDER BY updated_at DESC LIMIT 50",
    contactId,
    sender,
    sender,
  );
  const { kind: replyKind, mayBeStop } = detectReply(stopLabel ? "StopSignal" : givenKind, { subject, body: bodyText }, sentToThem);
  const outcome = classifyReply(replyKind);
  const deferredUntil =
    outcome === "DeferUntilResume" ? (readNonEmptyString(args, "ooo_resume_on") ?? extractResumeDate(bodyText)) : null;
  const { eventType, bucket, threadStatus } = {
    SuppressForever: { eventType: "stop", bucket: "stop", threadStatus: "closed_stop" },
    DeferUntilResume: { eventType: "ooo_away", bucket: "ooo_away", threadStatus: "snoozed" },
    PauseWave: { eventType: "reply", bucket: "positive", threadStatus: "hot" },
  }[outcome];
  const hold = findEntityLink(ctx.db, ws.id, "hold", threadKey);

  const message = {
    id: createUlid(nowMs),
    workspace_id: ws.id,
    thread_key: threadKey,
    homou_company_id: companyId,
    homou_contact_id: contactId,
    draft_id: readNonEmptyString(args, "draft_id") ?? null,
    channel,
    direction: "inbound",
    event_type: eventType,
    from_addr: sender,
    to_addr: readNonEmptyString(args, "to_addr") ?? null,
    subject,
    body_text: bodyText,
    triage_bucket: readNonEmptyString(args, "triage_bucket") ?? (mayBeStop ? "check_stop" : bucket),
    thread_status: threadStatus,
    check_stop: outcome !== "SuppressForever" && (mayBeStop || parseJsonObject(hold?.metadata_json)["check_stop"] === true),
    ooo_resume_on: deferredUntil,
    occurred_at: readNumber(args, "occurred_at") ?? nowMs,
  };
  upsertEntityLink(ctx.db, {
    workspaceId: ws.id,
    localKind: "thread_message",
    localKey: threadKey,
    homouTable: "messages",
    homouId: message.id,
    metadata: message,
    nowMs,
  });
  if (mayBeStop) {
    upsertEntityLink(ctx.db, {
      workspaceId: ws.id,
      localKind: "hold",
      localKey: threadKey,
      homouTable: "messages",
      homouId: message.id,
      metadata: { from_addr: sender, contact_id: contactId, check_stop: true },
      nowMs,
    });
  }
  const reply = {
    message,
    replyKind,
    waveOutcome: outcome,
    wavePaused: outcome === "PauseWave",
    deferredUntil,
    suppressed: false,
    ...(mayBeStop ? { checkStop: CHECK_STOP } : {}),
  };

  if (outcome === "SuppressForever") {
    const stop = await recordStop(ctx, ws, { value: sender, kind: fromKind, reason: stopLabel ?? "stop", contactId });
    if ("error" in stop) return errResponse("gtm_inbox", op, `STOP not recorded: ${stop.error}`, reply);
    return okResponse("gtm_inbox", op, { ...reply, suppressed: true, ...stop });
  }

  if (outcome === "PauseWave" && contactLink) {
    upsertEntityLink(ctx.db, {
      workspaceId: ws.id,
      localKind: "contact",
      localKey: contactLink.local_key,
      homouTable: "contacts",
      homouId: contactLink.homou_id,
      metadata: { readiness: "replied" },
      nowMs,
    });
  }
  const isTheirs = (draft: OutreachDraftRow) =>
    (contactId !== null && draft.homou_contact_id === contactId) ||
    draftTargets(draft).some(({ value, kind }) => normalizeSuppressionTarget(value, kind) === cleanSender);
  let paused = {};
  if (outcome === "PauseWave" || mayBeStop) {
    const state = readSafetyState(ctx.db);
    const isAnswered = (draft: OutreachDraftRow) =>
      draft.workspace_id === ws.id && ((companyId !== null && draft.homou_company_id === companyId) || isTheirs(draft));
    const drafts = listOpenDrafts(ctx.db).filter(
      (draft) => (outcome === "PauseWave" && isAnswered(draft)) || (mayBeStop && isRecipientBlocked(state, draft)),
    );
    holdDrafts(ctx.db, drafts);
    const left = describeLeft(await withdrawOutdated(ctx));
    paused = { draftsPaused: countHeld(ctx, drafts), ...left };
  }

  if (outcome !== "DeferUntilResume") return okResponse("gtm_inbox", op, { ...reply, ...paused });

  const resumeMs = deferredUntil ? Date.parse(deferredUntil) : Number.NaN;
  if (Number.isNaN(resumeMs) || resumeMs <= nowMs) return okResponse("gtm_inbox", op, { ...reply, ...paused, notDeferred: NO_RETURN_DATE });
  const waiting = listOpenDrafts(ctx.db).filter((draft) => draft.workspace_id === ws.id && isTheirs(draft) && (draft.scheduled_for ?? 0) < resumeMs);
  const defer = ctx.db.prepare(
    `UPDATE outreach_drafts
     SET status = CASE status WHEN 'staged' THEN 'pending_approval' ELSE status END,
         scheduled_for = ?, expires_at = MAX(expires_at, ?), updated_at = ?
     WHERE id = ?`,
  );
  for (const draft of waiting) defer.run(resumeMs, expiryFor(resumeMs), nowMs, draft.id);
  const left = describeLeft(await withdrawOutdated(ctx));
  return okResponse("gtm_inbox", op, { ...reply, ...paused, draftsDeferred: waiting.length, ...left });
}

export async function runInboxTool(ctx: EngineContext, args: JsonObject): Promise<ToolResponse> {
  const op = readNonEmptyString(args, "op") ?? "list";
  const ws = resolveWorkspace(ctx.db, args);
  if (!ws) {
    return errResponse("gtm_inbox", op, "Workspace not found");
  }

  if (op === "stop.add") {
    const target = readNonEmptyString(args, "target") ?? readNonEmptyString(args, "email");
    if (!target) {
      return errResponse("gtm_inbox", op, "stop.add requires target");
    }
    const kind = readNonEmptyString(args, "kind") ?? guessTargetKind(target) ?? "domain";
    if (kind !== "email" && kind !== "domain" && kind !== "handle" && kind !== "phone") {
      return errResponse("gtm_inbox", op, `Unknown kind "${kind}"; expected email, domain, handle, or phone`);
    }
    const reason = readStopReason(readNonEmptyString(args, "reason")) ?? "stop";
    const stop = await recordStop(ctx, ws, { value: target, kind, reason });
    if ("error" in stop) return errResponse("gtm_inbox", op, stop.error);
    return okResponse("gtm_inbox", op, {
      suppression: queryOne<SuppressionRow>(ctx.db, "SELECT * FROM suppressions WHERE digest = ?", stop.digest),
      ...stop,
    });
  }

  if (op === "ingest") {
    return handleIngest(ctx, ws, args, Date.now());
  }

  if (op === "list") {
    const threadStatus = readNonEmptyString(args, "thread_status");
    const bridge = resolveHomouBridge(ctx, ws);
    let homouConversations: unknown = null;
    if (bridge) {
      const remote = await bridge.listConversations({ limit: 50 });
      if (remote.ok) homouConversations = remote.data ?? null;
    }
    const messages = listThreads(ctx, ws.id, 100)
      .filter((m) => !threadStatus || m["thread_status"] === threadStatus);
    return okResponse("gtm_inbox", op, { messages, homouConversations, homouConversationsCover: describeCover() });
  }

  if (op === "reply.read") {
    const threadKey = readNonEmptyString(args, "thread_key");
    const thread = threadKey ? findEntityLink(ctx.db, ws.id, "thread_message", threadKey) : undefined;
    if (!thread) return errResponse("gtm_inbox", op, "reply.read requires the thread_key of a known thread");
    const release = (link: EntityLinkRow, metadata: JsonObject) =>
      upsertEntityLink(ctx.db, {
        workspaceId: ws.id,
        localKind: link.local_kind,
        localKey: link.local_key,
        homouTable: link.homou_table,
        homouId: link.homou_id,
        metadata: { ...metadata, check_stop: false },
      });
    const hold = findEntityLink(ctx.db, ws.id, "hold", thread.local_key);
    if (hold) release(hold, {});
    return okResponse("gtm_inbox", op, { message: parseJsonObject(release(thread, { triage_bucket: "positive" }).metadata_json) });
  }

  if (op === "reply.stage") {
    const threadKey = readNonEmptyString(args, "thread_key");
    const body = readNonEmptyString(args, "body");
    if (!threadKey || !body) {
      return errResponse("gtm_inbox", op, "reply.stage requires thread_key and body");
    }
    const threadLink = findEntityLink(ctx.db, ws.id, "thread_message", threadKey);
    if (!threadLink) {
      return errResponse("gtm_inbox", op, "Thread not found");
    }
    const latest = parseJsonObject(threadLink.metadata_json);
    if (latest["thread_status"] === "closed_stop") {
      return errResponse("gtm_inbox", op, "Cannot stage reply on a STOP-closed thread");
    }
    const prevSubject = readNonEmptyString(latest, "subject");
    const from = readNonEmptyString(latest, "from_addr") ?? "";
    const sender = readRecipient(from);
    const answer = {
      pipeline_slug: readNonEmptyString(args, "pipeline_slug"),
      homou_company_id: latest["homou_company_id"],
      homou_contact_id: latest["homou_contact_id"],
      sequence_key: answerKey(threadLink.homou_id),
      ...(sender.kind === "email" ? { recipient_email: from } : isExactlyOne(sender) ? { recipient_handle: from } : {}),
      channel: latest["channel"],
      subject: readNonEmptyString(args, "subject") ?? (prevSubject ? `Re: ${prevSubject.replace(/^re:\s*/i, "")}` : undefined),
      body,
    };
    const created = await createDraft(ctx, ws, answer, true);
    if ("error" in created) return errResponse("gtm_inbox", op, created.error);
    return okResponse("gtm_inbox", op, created);
  }

  return errResponse("gtm_inbox", op, `Unsupported gtm_inbox op "${op}"`);
}
