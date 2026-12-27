// spec/engine/index.md, "Story: Enforce outreach safety"
import { classifyReply, suppressionPersists } from "../../gen/engine.ts";
import type { ReplyKind } from "../../gen/engine.ts";
import { parseJsonObject, readNonEmptyString, readNumber } from "../core/json.ts";
import type { JsonObject } from "../core/json.ts";
import { computeCopySha256, hashSuppressionTarget, lintCopyAgainstClaims } from "../core/safety.ts";
import type { OutreachDraftRow, SuppressionRow, ToolResponse, WorkspaceRow } from "../core/types.ts";
import { createUlid } from "../core/ulid.ts";
import { findEntityLink, listEntityLinks, parseWorkspaceModules, queryOne, upsertEntityLink } from "../db/database.ts";
import type { EngineContext } from "./context.ts";
import { errResponse, getWorkspaceClaims, okResponse, recordOutboxOp, resolveHomouBridge, resolveWorkspace } from "./context.ts";

function detectReplyKind(explicit: string | undefined, subject: string | null, body: string): ReplyKind {
  if (explicit === "LiveReply" || explicit === "OooAway" || explicit === "StopSignal") {
    return explicit;
  }
  const combined = `${subject ?? ""} ${body}`.toLowerCase();
  if (/\b(stop|unsubscribe|remove me|opt out|do not contact|take me off)\b/.test(combined)) {
    return "StopSignal";
  }
  if (/\b(out of office|automatic reply|auto-reply|ooo|on vacation|returning on|away until)\b/.test(combined)) {
    return "OooAway";
  }
  return "LiveReply";
}

function extractResumeDate(body: string): string | null {
  const iso = /\b(20\d{2}-\d{2}-\d{2})\b/.exec(body);
  return iso?.[1] ?? null;
}

function mapHomouBlocklistReason(reason: string): "unsubscribed" | "bounced" | "manual" | "competitor_conflict" {
  if (reason === "competitor_conflict") return "competitor_conflict";
  if (reason === "unsubscribe" || reason === "stop") return "unsubscribed";
  if (reason === "bounce_hard") return "bounced";
  return "manual";
}

async function mirrorStopToHomou(
  ctx: EngineContext,
  ws: WorkspaceRow,
  args: JsonObject,
  target: string,
  kind: "email" | "domain" | "handle" | "phone",
  digest: string,
  reason: string,
): Promise<boolean> {
  const bridge = resolveHomouBridge(ctx, ws, args);
  if (!bridge) {
    return false;
  }
  const values = kind === "email" || kind === "domain" ? [target] : [];
  const res = await bridge.addBlocklist(values, {
    digests: [digest],
    reason: mapHomouBlocklistReason(reason),
    sticky: true,
  });
  return res.ok;
}

async function handleIngest(ctx: EngineContext, ws: WorkspaceRow, args: JsonObject, nowMs: number): Promise<ToolResponse> {
  const op = "ingest";
  const fromAddr = readNonEmptyString(args, "from_addr") ?? readNonEmptyString(args, "from");
  const bodyText = readNonEmptyString(args, "body_text") ?? readNonEmptyString(args, "body") ?? "";
  if (!fromAddr) {
    return errResponse("gtm_inbox", op, "ingest requires from_addr");
  }
  const channel = readNonEmptyString(args, "channel") ?? "email";
  const subject = readNonEmptyString(args, "subject") ?? null;
  const threadKey = readNonEmptyString(args, "thread_key") ?? `${channel}:${fromAddr.toLowerCase()}`;
  const contactRef = readNonEmptyString(args, "homou_contact_id") ?? readNonEmptyString(args, "contact_id") ?? fromAddr.toLowerCase();
  const contactLink = findEntityLink(ctx.db, ws.id, "contact", contactRef);
  const contactMeta = contactLink ? parseJsonObject(contactLink.metadata_json) : {};
  const contactId = contactLink?.homou_id ?? readNonEmptyString(args, "homou_contact_id") ?? readNonEmptyString(args, "contact_id") ?? null;
  const companyId =
    readNonEmptyString(args, "homou_company_id") ??
    readNonEmptyString(args, "org_id") ??
    readNonEmptyString(contactMeta, "org_id") ??
    null;

  const replyKind = detectReplyKind(readNonEmptyString(args, "reply_kind"), subject, bodyText);
  const outcome = classifyReply(replyKind);
  const oooResumeOn =
    outcome === "DeferUntilResume"
      ? (readNonEmptyString(args, "ooo_resume_on") ?? extractResumeDate(bodyText))
      : null;
  const eventType = outcome === "SuppressForever" ? "stop" : outcome === "DeferUntilResume" ? "ooo_away" : "reply";
  const triageBucket =
    readNonEmptyString(args, "triage_bucket") ??
    (outcome === "SuppressForever" ? "stop" : outcome === "DeferUntilResume" ? "ooo_away" : "positive");
  const threadStatus =
    outcome === "SuppressForever" ? "closed_stop" : outcome === "DeferUntilResume" ? "snoozed" : "hot";

  const msgId = createUlid(nowMs);
  const messageRecord = {
    id: msgId,
    workspace_id: ws.id,
    thread_key: threadKey,
    homou_company_id: companyId,
    homou_contact_id: contactId,
    draft_id: readNonEmptyString(args, "draft_id") ?? null,
    channel,
    direction: "inbound",
    event_type: eventType,
    from_addr: fromAddr,
    to_addr: readNonEmptyString(args, "to_addr") ?? null,
    subject,
    body_text: bodyText,
    triage_bucket: triageBucket,
    thread_status: threadStatus,
    ooo_resume_on: oooResumeOn,
    occurred_at: readNumber(args, "occurred_at") ?? nowMs,
  };
  upsertEntityLink(ctx.db, {
    workspaceId: ws.id,
    localKind: "thread_message",
    localKey: threadKey,
    homouTable: "messages",
    homouId: msgId,
    metadata: messageRecord,
    nowMs,
  });

  let wavePaused = false;
  let deferredUntil: string | null = null;
  let suppressed = false;
  let homouBlocklistMirrored = false;

  if (outcome === "SuppressForever") {
    suppressed = true;
    const targetKind: "email" | "handle" = fromAddr.includes("@") ? "email" : "handle";
    const digest = hashSuppressionTarget(fromAddr, targetKind);
    ctx.db
      .prepare(
        `INSERT OR IGNORE INTO suppressions (
          digest, scope, kind, reason, value_hint, source_workspace_id, created_by, created_at
        ) VALUES (?, 'global', ?, 'stop', ?, ?, ?, ?)`,
      )
      .run(digest, targetKind, `${fromAddr.slice(0, 3)}***`, ws.id, ctx.actorId, nowMs);
    if (contactLink) {
      upsertEntityLink(ctx.db, {
        workspaceId: ws.id,
        localKind: "contact",
        localKey: contactLink.local_key,
        homouTable: "contacts",
        homouId: contactLink.homou_id,
        metadata: { ...contactMeta, restriction: "do_not_contact", readiness: "fenced" },
        nowMs,
      });
    }
    if (contactId) {
      ctx.db
        .prepare(
          "UPDATE outreach_drafts SET status = 'paused_gate', updated_at = ? WHERE workspace_id = ? AND homou_contact_id = ? AND status IN ('draft', 'pending_approval', 'approved', 'staged')",
        )
        .run(nowMs, ws.id, contactId);
    }
    homouBlocklistMirrored = await mirrorStopToHomou(ctx, ws, args, fromAddr, targetKind, digest, "stop");
    recordOutboxOp(ctx, ws.id, "suppress", "suppressions", digest, { digest, kind: targetKind, reason: "stop" });
  } else if (outcome === "PauseWave") {
    wavePaused = true;
    if (contactLink) {
      upsertEntityLink(ctx.db, {
        workspaceId: ws.id,
        localKind: "contact",
        localKey: contactLink.local_key,
        homouTable: "contacts",
        homouId: contactLink.homou_id,
        metadata: { ...contactMeta, readiness: "replied" },
        nowMs,
      });
    }
    if (companyId) {
      ctx.db
        .prepare(
          "UPDATE outreach_drafts SET status = 'paused_gate', updated_at = ? WHERE workspace_id = ? AND homou_company_id = ? AND status IN ('draft', 'pending_approval', 'approved', 'staged')",
        )
        .run(nowMs, ws.id, companyId);
    } else if (contactId) {
      ctx.db
        .prepare(
          "UPDATE outreach_drafts SET status = 'paused_gate', updated_at = ? WHERE workspace_id = ? AND homou_contact_id = ? AND status IN ('draft', 'pending_approval', 'approved', 'staged')",
        )
        .run(nowMs, ws.id, contactId);
    }
  } else if (outcome === "DeferUntilResume") {
    deferredUntil = oooResumeOn;
    if (oooResumeOn && contactId) {
      const resumeMs = Date.parse(oooResumeOn);
      if (Number.isFinite(resumeMs)) {
        ctx.db
          .prepare(
            "UPDATE outreach_drafts SET scheduled_for = ?, updated_at = ? WHERE workspace_id = ? AND homou_contact_id = ? AND status IN ('pending_approval', 'approved', 'staged')",
          )
          .run(resumeMs, nowMs, ws.id, contactId);
      }
    }
  }

  return okResponse("gtm_inbox", op, {
    message: messageRecord,
    replyKind,
    waveOutcome: outcome,
    wavePaused,
    deferredUntil,
    suppressed,
    homouBlocklistMirrored,
  });
}

export async function runInboxTool(ctx: EngineContext, args: JsonObject): Promise<ToolResponse> {
  const op = readNonEmptyString(args, "op") ?? "list";
  const ws = resolveWorkspace(ctx.db, args);
  if (!ws) {
    return errResponse("gtm_inbox", op, "Workspace not found");
  }
  const nowMs = Date.now();

  if (op === "stop.add") {
    const target = readNonEmptyString(args, "target") ?? readNonEmptyString(args, "email");
    if (!target) {
      return errResponse("gtm_inbox", op, "stop.add requires target");
    }
    const kindRaw = readNonEmptyString(args, "kind") ?? (target.includes("@") ? "email" : "domain");
    const kind: "email" | "domain" | "handle" | "phone" =
      kindRaw === "domain" || kindRaw === "handle" || kindRaw === "phone" ? kindRaw : "email";
    const reasonRaw = readNonEmptyString(args, "reason") ?? "stop";
    const reason: SuppressionRow["reason"] =
      reasonRaw === "unsubscribe" ||
      reasonRaw === "bounce_hard" ||
      reasonRaw === "do_not_contact" ||
      reasonRaw === "gdpr_forget" ||
      reasonRaw === "competitor_conflict"
        ? reasonRaw
        : "stop";
    const digest = hashSuppressionTarget(target, kind);
    const hint = reason === "gdpr_forget" ? null : `${target.slice(0, 3)}***`;

    ctx.db
      .prepare(
        `INSERT OR IGNORE INTO suppressions (
          digest, scope, kind, reason, value_hint, source_workspace_id, created_by, created_at
        ) VALUES (?, 'global', ?, ?, ?, ?, ?, ?)`,
      )
      .run(digest, kind, reason, hint, ws.id, ctx.actorId, nowMs);

    if (kind === "email") {
      const link = findEntityLink(ctx.db, ws.id, "contact", target.toLowerCase());
      if (link) {
        upsertEntityLink(ctx.db, {
          workspaceId: ws.id,
          localKind: "contact",
          localKey: link.local_key,
          homouTable: "contacts",
          homouId: link.homou_id,
          metadata: { ...parseJsonObject(link.metadata_json), restriction: "do_not_contact", readiness: "fenced" },
          nowMs,
        });
      }
    }

    const homouBlocklistMirrored = await mirrorStopToHomou(ctx, ws, args, target, kind, digest, reason);
    const persisted = suppressionPersists(true, false);
    recordOutboxOp(ctx, ws.id, "suppress", "suppressions", digest, { digest, kind, reason, scope: "global" });
    const row = queryOne<SuppressionRow>(ctx.db, "SELECT * FROM suppressions WHERE digest = ?", digest);
    return okResponse("gtm_inbox", op, { suppression: row, persisted, homouBlocklistMirrored });
  }

  if (op === "ingest") {
    return handleIngest(ctx, ws, args, nowMs);
  }

  if (op === "list") {
    const threadStatus = readNonEmptyString(args, "thread_status");
    const bridge = resolveHomouBridge(ctx, ws, args);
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
    const modules = parseWorkspaceModules(ws.modules_json);
    const claims = getWorkspaceClaims(ctx.db, ws.id);
    const prevSubject = readNonEmptyString(latest, "subject");
    const subject = readNonEmptyString(args, "subject") ?? (prevSubject ? `Re: ${prevSubject}` : null);
    const lint = lintCopyAgainstClaims(`${subject ?? ""}\n${body}`, claims, modules.enabled.claims);
    const status = lint.status === "blocked" ? "paused_gate" : "pending_approval";
    const draftId = createUlid(nowMs);
    const pipelineSlug = readNonEmptyString(args, "pipeline_slug") ?? "default";

    ctx.db
      .prepare(
        `INSERT INTO outreach_drafts (
          id, workspace_id, pipeline_slug, homou_company_id, homou_contact_id, recipient_email,
          channel, subject, body, claim_citations_json, lint_status, lint_findings_json,
          copy_sha256, status, created_by, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        draftId,
        ws.id,
        pipelineSlug,
        readNonEmptyString(latest, "homou_company_id") ?? null,
        readNonEmptyString(latest, "homou_contact_id") ?? null,
        readNonEmptyString(latest, "from_addr") ?? null,
        readNonEmptyString(latest, "channel") ?? "email",
        subject,
        body,
        JSON.stringify(lint.citations),
        lint.status,
        JSON.stringify(lint.findings),
        computeCopySha256(subject, body),
        status,
        ctx.actorId,
        nowMs,
      );
    const draft = queryOne<OutreachDraftRow>(ctx.db, "SELECT * FROM outreach_drafts WHERE id = ?", draftId);
    recordOutboxOp(ctx, ws.id, "patch", "outreach_drafts", draftId, { status, thread_key: threadKey });
    return okResponse("gtm_inbox", op, { draft, lint });
  }

  return errResponse("gtm_inbox", op, `Unsupported gtm_inbox op "${op}"`);
}
