// spec/engine/index.md, "Story: Enforce outreach safety"
import { classifyReply } from "../../gen/engine.ts";
import type { ReplyKind } from "../../gen/engine.ts";
import { parseJsonObject, readNonEmptyString, readNumber } from "../core/json.ts";
import type { JsonObject } from "../core/json.ts";
import { hashSuppressionTarget, normalizeSuppressionTarget } from "../core/safety.ts";
import type { SuppressionKind, SuppressionRow, ToolResponse, WorkspaceRow } from "../core/types.ts";
import { createUlid } from "../core/ulid.ts";
import { findContact, findEntityLink, insertSuppression, listEntityLinks, queryAll, queryOne, upsertEntityLink } from "../db/database.ts";
import type { HomouBridge } from "../homou/bridge.ts";
import { mapHomouBlocklistReason } from "../homou/mirror.ts";
import { queueOp, queueRow } from "../sync/outbox.ts";
import type { EngineContext } from "./context.ts";
import { errResponse, okResponse, resolveHomouBridge, resolveWorkspace } from "./context.ts";
import { createDraft, pauseDrafts } from "./outreach.ts";

const QUOTED_LINE = /^\s*>/;
const QUOTE_INTRO = /\bwrote:\s*$/i;
const FORWARDED_HEADER = /^\s*(?:-{2,}\s*original message|_{10,}\s*$|from:\s)/i;
const OPT_OUT_REQUEST =
  /\b(?:unsubscribe me|remove me|take me off|opt me out|(?:do not|don't|dont) contact (?:me|us)|(?:do not|don't|dont) (?:email|message|text|call|write to) (?:me|us) (?:again|any ?more)|stop (?:contacting|emailing|e-mailing|messaging|texting|calling|writing(?: to)?|sending) (?:me|us))\b/;
const OPT_OUT_ONLY =
  /^(?:please )?(?:stop|unsubscribe|opt ?out|remove|do not contact)(?: (?:it|this|now|please|all|emails?|thanks|thank you))*$/;
const OPT_OUT_WORD = /\b(?:stop|unsubscribe|opt out|do not contact|(?:do not|don't|dont) (?:email|message|text|call|write to) (?:me|us))\b/;
const OUT_OF_OFFICE = /\b(?:out of office|automatic reply|auto-reply|ooo|on vacation|returning on|away until)\b/;

function ownWords(body: string): string {
  const lines = body.split(/\r?\n/);
  const quotesAreMarked = lines.some((line) => QUOTED_LINE.test(line));
  const end = lines.findIndex((line) => FORWARDED_HEADER.test(line) || (!quotesAreMarked && QUOTE_INTRO.test(line)));
  return (end === -1 ? lines : lines.slice(0, end))
    .filter((line) => !QUOTED_LINE.test(line) && !QUOTE_INTRO.test(line))
    .join("\n")
    .replaceAll(/reply stop to opt out\.?/gi, "")
    .replaceAll("’", "'")
    .trim()
    .toLowerCase();
}

function detectReply(explicit: string | undefined, subject: string | null, body: string): { kind: ReplyKind; mayBeStop: boolean } {
  if (explicit === "LiveReply" || explicit === "OooAway" || explicit === "StopSignal") {
    return { kind: explicit, mayBeStop: false };
  }
  const words = ownWords(body);
  const newSubject = subject && !/^\s*re:/i.test(subject) ? subject.toLowerCase() : "";
  const onlyOptOut = [words, words.split("\n")[0] ?? "", newSubject].some((text) =>
    OPT_OUT_ONLY.test(text.replaceAll(/[^a-z\s]/g, " ").replaceAll(/\s+/g, " ").trim()),
  );
  if (onlyOptOut || OPT_OUT_REQUEST.test(words)) return { kind: "StopSignal", mayBeStop: false };
  if (OUT_OF_OFFICE.test(`${subject?.toLowerCase() ?? ""} ${words}`)) return { kind: "OooAway", mayBeStop: false };
  return { kind: "LiveReply", mayBeStop: OPT_OUT_WORD.test(words) };
}

function extractResumeDate(body: string): string | null {
  const iso = /\b(20\d{2}-\d{2}-\d{2})\b/.exec(body);
  return iso?.[1] ?? null;
}

function guessTargetKind(target: string): SuppressionKind | undefined {
  if (target.trim().startsWith("@")) return "handle";
  if (normalizeSuppressionTarget(target, "email")) return "email";
  if (/^[+\d\s().-]+$/.test(target) && normalizeSuppressionTarget(target, "phone")) return "phone";
  return undefined;
}

async function mirrorStopToEveryHomou(ctx: EngineContext, stop: { value: string; kind: SuppressionKind; digest: string; reason: string }): Promise<boolean> {
  const bridges = new Map<string, HomouBridge>();
  for (const ws of queryAll<WorkspaceRow>(ctx.db, "SELECT * FROM workspaces WHERE deleted_at IS NULL")) {
    const bridge = resolveHomouBridge(ctx, ws);
    if (bridge && !bridges.get(bridge.baseUrl)?.hasToken) bridges.set(bridge.baseUrl, bridge);
  }
  const results = await Promise.all(
    [...bridges.values()].map((bridge) =>
      bridge.addBlocklist({
        ...(stop.kind === "email" || stop.kind === "domain" ? { values: [stop.value] } : {}),
        digests: [stop.digest],
        reason: mapHomouBlocklistReason(stop.reason),
        sticky: true,
      }),
    ),
  );
  return results.length > 0 && results.every((res) => res.ok);
}

async function recordStop(
  ctx: EngineContext,
  ws: WorkspaceRow,
  stop: { target: string; kind: SuppressionKind; reason: SuppressionRow["reason"]; contactId?: string | null },
): Promise<{ digest: string; homouBlocklistMirrored: boolean; draftsPaused: number; draftsStillInHomou: number } | { error: string }> {
  const { kind, reason } = stop;
  const value = normalizeSuppressionTarget(stop.target, kind);
  if (!value) return { error: `"${stop.target}" is not a valid ${kind}` };
  const digest = hashSuppressionTarget(value, kind);
  insertSuppression(ctx.db, {
    digest,
    kind,
    reason,
    value_hint: reason === "gdpr_forget" ? null : `${value.slice(0, 3)}***`,
    source_workspace_id: ws.id,
    created_by: ctx.actorId,
  });
  queueOp(ctx, ws.id, {
    op_kind: "suppress",
    table_name: "suppressions",
    row_id: digest,
    payload: { digest, kind, reason, scope: "global" },
  });

  const contact = findContact(ctx.db, ws.id, stop.contactId ?? value);
  if (contact) {
    upsertEntityLink(ctx.db, {
      workspaceId: ws.id,
      localKind: "contact",
      localKey: contact.local_key,
      homouTable: "contacts",
      homouId: contact.homou_id,
      metadata: { restriction: "do_not_contact", readiness: "fenced" },
    });
    queueRow(ctx, ws.id, "entity_links", contact.id);
  }
  const homouBlocklistMirrored = await mirrorStopToEveryHomou(ctx, { value, kind, digest, reason });
  const drafts = await pauseDrafts(ctx, ws, {
    contactId: contact?.homou_id ?? stop.contactId,
    ...(kind === "email" ? { email: value } : kind === "handle" ? { handle: value } : {}),
  });
  return { digest, homouBlocklistMirrored, draftsPaused: drafts.paused, draftsStillInHomou: drafts.stillInHomou };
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
  const explicitContact = readNonEmptyString(args, "homou_contact_id") ?? readNonEmptyString(args, "contact_id");
  const contactLink = findContact(ctx.db, ws.id, explicitContact ?? sender);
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
    const stop = await recordStop(ctx, ws, { target: sender, kind: fromKind, reason: "stop", contactId });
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
      queueRow(ctx, ws.id, "entity_links", contactLink.id);
    }
    const drafts = await pauseDrafts(ctx, ws, {
      companyId,
      contactId,
      ...(fromKind === "email" ? { email: sender } : { handle: sender }),
    });
    return okResponse("gtm_inbox", op, {
      ...reply,
      draftsPaused: drafts.paused,
      draftsStillInHomou: drafts.stillInHomou,
      ...(mayBeStop ? { checkStop: "The reply mentions stopping. Read it, and if it is an opt-out record it with stop.add." } : {}),
    });
  }

  const resumeMs = deferredUntil ? Date.parse(deferredUntil) : Number.NaN;
  if (Number.isFinite(resumeMs) && contactId) {
    const drafts = queryAll<{ id: string }>(
      ctx.db,
      `UPDATE outreach_drafts SET scheduled_for = ?, updated_at = ?
       WHERE workspace_id = ? AND homou_contact_id = ? AND status IN ('pending_approval', 'approved', 'staged') RETURNING id`,
      resumeMs,
      nowMs,
      ws.id,
      contactId,
    );
    for (const draft of drafts) queueRow(ctx, ws.id, "outreach_drafts", draft.id);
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
    const stop = await recordStop(ctx, ws, { target, kind, reason });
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
