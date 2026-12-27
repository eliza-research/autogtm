// spec/engine/index.md, "Story: Enforce outreach safety"
import { classifyReply } from "../../gen/engine.ts";
import type { ReplyKind } from "../../gen/engine.ts";
import { parseJsonObject, readNonEmptyString, readNumber } from "../core/json.ts";
import type { JsonObject } from "../core/json.ts";
import { guessTargetKind, normalizeSuppressionTarget } from "../core/safety.ts";
import type { OutreachDraftRow, SuppressionRow, ToolResponse, WorkspaceRow } from "../core/types.ts";
import { createUlid } from "../core/ulid.ts";
import { findContact, findEntityLink, listEntityLinks, queryOne, upsertEntityLink } from "../db/database.ts";
import type { EngineContext } from "./context.ts";
import { errResponse, okResponse, resolveHomouBridge, resolveWorkspace } from "./context.ts";
import { draftMessage, isRecipientBlocked } from "./gates.ts";
import { ownWords, readOptOut } from "./opt-out.ts";
import { createDraft } from "./outreach.ts";
import { listOpenDrafts, pauseDrafts } from "./review.ts";
import { recordStop } from "./stops.ts";

const OUT_OF_OFFICE = /\b(?:out of office|automatic reply|auto-reply|ooo|on vacation|returning on|away until)\b/;

function detectReply(explicit: string | undefined, subject: string | null, body: string): { kind: ReplyKind; mayBeStop: boolean } {
  const words = ownWords(body);
  const optOut = readOptOut(subject && !/^\s*re:/i.test(subject) ? subject.toLowerCase() : "", words);
  if (optOut === "stop" || explicit === "StopSignal") return { kind: "StopSignal", mayBeStop: false };
  if (explicit === "LiveReply" || explicit === "OooAway") return { kind: explicit, mayBeStop: false };
  if (OUT_OF_OFFICE.test(`${subject?.toLowerCase() ?? ""} ${words}`)) return { kind: "OooAway", mayBeStop: false };
  return { kind: "LiveReply", mayBeStop: optOut === "unsure" };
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
  const fromKind = guessTargetKind(fromAddr) ?? "handle";
  const sender = fromKind === "email" ? (normalizeSuppressionTarget(fromAddr, "email") ?? fromAddr) : fromAddr;
  const channel = readNonEmptyString(args, "channel") ?? "email";
  const subject = readNonEmptyString(args, "subject") ?? null;
  const threadKey = readNonEmptyString(args, "thread_key") ?? `${channel}:${sender.toLowerCase()}`;
  const earlier = parseJsonObject(findEntityLink(ctx.db, ws.id, "thread_message", threadKey)?.metadata_json);
  const explicitContact = readNonEmptyString(args, "homou_contact_id") ?? readNonEmptyString(args, "contact_id");
  const cleanSender = normalizeSuppressionTarget(sender, fromKind) ?? sender;
  const contactLink = findContact(ctx.db, ws.id, explicitContact ?? cleanSender);
  const contactId = contactLink?.homou_id ?? explicitContact ?? null;
  const companyId =
    readNonEmptyString(args, "homou_company_id") ??
    readNonEmptyString(args, "org_id") ??
    readNonEmptyString(parseJsonObject(contactLink?.metadata_json), "org_id") ??
    null;

  const { kind: replyKind, mayBeStop } = detectReply(readNonEmptyString(args, "reply_kind"), subject, bodyText);
  const outcome = classifyReply(replyKind);
  const deferredUntil =
    outcome === "DeferUntilResume" ? (readNonEmptyString(args, "ooo_resume_on") ?? extractResumeDate(bodyText)) : null;
  const { eventType, bucket, threadStatus } = {
    SuppressForever: { eventType: "stop", bucket: "stop", threadStatus: "closed_stop" },
    DeferUntilResume: { eventType: "ooo_away", bucket: "ooo_away", threadStatus: "snoozed" },
    PauseWave: { eventType: "reply", bucket: mayBeStop ? "check_stop" : "positive", threadStatus: "hot" },
  }[outcome];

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
    triage_bucket: readNonEmptyString(args, "triage_bucket") ?? bucket,
    thread_status: threadStatus,
    check_stop: outcome !== "SuppressForever" && (mayBeStop || earlier["check_stop"] === true),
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
  const reply = { message, replyKind, waveOutcome: outcome, wavePaused: outcome === "PauseWave", deferredUntil, suppressed: false };

  if (outcome === "SuppressForever") {
    const stop = await recordStop(ctx, ws, { value: sender, kind: fromKind, reason: "stop", contactId });
    if ("error" in stop) return errResponse("gtm_inbox", op, `STOP not recorded: ${stop.error}`, reply);
    return okResponse("gtm_inbox", op, { ...reply, suppressed: true, ...stop });
  }

  if (outcome === "PauseWave") {
    if (contactLink) {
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
    const isAnswered = (draft: OutreachDraftRow) =>
      draft.workspace_id === ws.id &&
      ((companyId !== null && draft.homou_company_id === companyId) ||
        (contactId !== null && draft.homou_contact_id === contactId) ||
        draftMessage(draft).targets.some(({ value, kind }) => normalizeSuppressionTarget(value, kind) === cleanSender));
    const drafts = await pauseDrafts(ctx, listOpenDrafts(ctx).filter((draft) => isAnswered(draft) || (mayBeStop && isRecipientBlocked(ctx, draft))));
    return okResponse("gtm_inbox", op, {
      ...reply,
      draftsPaused: drafts.paused,
      draftsStillInHomou: drafts.stillInHomou,
      ...(mayBeStop ? { checkStop: "This may be an opt-out. Nothing can be drafted to this person until the reply is read: record it with stop.add, or clear it with reply.read." } : {}),
    });
  }

  const resumeMs = deferredUntil ? Date.parse(deferredUntil) : Number.NaN;
  if (Number.isFinite(resumeMs) && contactId) {
    ctx.db
      .prepare(
        `UPDATE outreach_drafts SET scheduled_for = ?, updated_at = ?
         WHERE workspace_id = ? AND homou_contact_id = ? AND status IN ('pending_approval', 'approved', 'staged')`,
      )
      .run(resumeMs, nowMs, ws.id, contactId);
  }
  return okResponse("gtm_inbox", op, reply);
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
    const rawReason = readNonEmptyString(args, "reason");
    const reason: SuppressionRow["reason"] =
      rawReason === "unsubscribe" ||
      rawReason === "bounce_hard" ||
      rawReason === "do_not_contact" ||
      rawReason === "gdpr_forget" ||
      rawReason === "competitor_conflict"
        ? rawReason
        : "stop";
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
    const messages = listEntityLinks(ctx.db, ws.id, "thread_message", 100)
      .map((l) => parseJsonObject(l.metadata_json))
      .filter((m) => !threadStatus || m["thread_status"] === threadStatus);
    return okResponse("gtm_inbox", op, { messages, homouConversations });
  }

  if (op === "reply.read") {
    const threadKey = readNonEmptyString(args, "thread_key");
    const thread = threadKey ? findEntityLink(ctx.db, ws.id, "thread_message", threadKey) : undefined;
    if (!thread) return errResponse("gtm_inbox", op, "reply.read requires the thread_key of a known thread");
    const link = upsertEntityLink(ctx.db, {
      workspaceId: ws.id,
      localKind: "thread_message",
      localKey: thread.local_key,
      homouTable: thread.homou_table,
      homouId: thread.homou_id,
      metadata: { check_stop: false, triage_bucket: "positive" },
    });
    return okResponse("gtm_inbox", op, { message: parseJsonObject(link.metadata_json) });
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
    const created = createDraft(ctx, ws, {
      pipeline_slug: readNonEmptyString(args, "pipeline_slug"),
      homou_company_id: latest["homou_company_id"],
      homou_contact_id: latest["homou_contact_id"],
      ...(guessTargetKind(from) === "email" ? { recipient_email: from } : { recipient_handle: from }),
      channel: latest["channel"],
      subject: readNonEmptyString(args, "subject") ?? (prevSubject ? `Re: ${prevSubject.replace(/^re:\s*/i, "")}` : undefined),
      body,
    });
    if ("error" in created) return errResponse("gtm_inbox", op, created.error);
    return okResponse("gtm_inbox", op, created);
  }

  return errResponse("gtm_inbox", op, `Unsupported gtm_inbox op "${op}"`);
}
