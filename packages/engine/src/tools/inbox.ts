// spec/engine/index.md, "Story: Enforce outreach safety"
import { classifyReply, suppressionPersists } from "../../gen/engine.ts";
import type { ReplyKind } from "../../gen/engine.ts";
import { readNonEmptyString, readNumber } from "../core/json.ts";
import type { JsonObject } from "../core/json.ts";
import { computeCopySha256, hashSuppressionTarget, lintCopyAgainstClaims } from "../core/safety.ts";
import type { ContactRow, MessageRow, OutreachDraftRow, SuppressionRow, ToolResponse, WorkspaceRow } from "../core/types.ts";
import { createUlid } from "../core/ulid.ts";
import { parseWorkspaceModules, queryAll, queryOne } from "../db/database.ts";
import type { EngineContext } from "./context.ts";
import { errResponse, getWorkspaceClaims, okResponse, recordOutboxOp, resolveWorkspace } from "./context.ts";

function detectReplyKind(explicit: string | undefined, subject: string | null, body: string): ReplyKind {
  if (explicit === "LiveReply" || explicit === "OooAway" || explicit === "StopSignal") {
    return explicit;
  }
  const combined = `${subject ?? ""} ${body}`.toLowerCase();
  if (
    /\b(stop|unsubscribe|remove me|opt out|do not contact|take me off)\b/.test(combined)
  ) {
    return "StopSignal";
  }
  if (
    /\b(out of office|automatic reply|auto-reply|ooo|on vacation|returning on|away until)\b/.test(combined)
  ) {
    return "OooAway";
  }
  return "LiveReply";
}

function extractResumeDate(body: string): string | null {
  const iso = /\b(20\d{2}-\d{2}-\d{2})\b/.exec(body);
  return iso?.[1] ?? null;
}

function handleIngest(ctx: EngineContext, ws: WorkspaceRow, args: JsonObject, nowMs: number): ToolResponse {
  const op = "ingest";
  const fromAddr = readNonEmptyString(args, "from_addr") ?? readNonEmptyString(args, "from");
  const bodyText = readNonEmptyString(args, "body_text") ?? readNonEmptyString(args, "body") ?? "";
  if (!fromAddr) {
    return errResponse("gtm_inbox", op, "ingest requires from_addr");
  }
  const channel = readNonEmptyString(args, "channel") ?? "email";
  const subject = readNonEmptyString(args, "subject") ?? null;
  const threadKey = readNonEmptyString(args, "thread_key") ?? `${channel}:${fromAddr.toLowerCase()}`;
  const contactIdArg = readNonEmptyString(args, "contact_id");
  const contact = contactIdArg
    ? queryOne<ContactRow>(ctx.db, "SELECT * FROM contacts WHERE id = ? AND workspace_id = ?", contactIdArg, ws.id)
    : queryOne<ContactRow>(
        ctx.db,
        "SELECT * FROM contacts WHERE workspace_id = ? AND lower(email) = lower(?) AND deleted_at IS NULL",
        ws.id,
        fromAddr,
      );
  const orgId = readNonEmptyString(args, "org_id") ?? contact?.org_id ?? null;
  const replyKind = detectReplyKind(readNonEmptyString(args, "reply_kind"), subject, bodyText);
  const outcome = classifyReply(replyKind);
  const oooResumeOn =
    outcome === "DeferUntilResume"
      ? (readNonEmptyString(args, "ooo_resume_on") ?? extractResumeDate(bodyText))
      : null;
  const eventType =
    outcome === "SuppressForever" ? "stop" : outcome === "DeferUntilResume" ? "ooo_away" : "reply";
  const triageBucket =
    readNonEmptyString(args, "triage_bucket") ??
    (outcome === "SuppressForever" ? "stop" : outcome === "DeferUntilResume" ? "ooo_away" : "positive");
  const threadStatus =
    outcome === "SuppressForever" ? "closed_stop" : outcome === "DeferUntilResume" ? "snoozed" : "hot";

  const msgId = createUlid(nowMs);
  ctx.db
    .prepare(
      `INSERT INTO messages (
        id, workspace_id, thread_key, org_id, contact_id, draft_id, channel, direction, event_type,
        from_addr, to_addr, subject, body_text, triage_bucket, thread_status, ooo_resume_on,
        actor_id, occurred_at, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 'inbound', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      msgId,
      ws.id,
      threadKey,
      orgId,
      contact?.id ?? null,
      readNonEmptyString(args, "draft_id") ?? null,
      channel,
      eventType,
      fromAddr,
      readNonEmptyString(args, "to_addr") ?? null,
      subject,
      bodyText,
      triageBucket,
      threadStatus,
      oooResumeOn,
      ctx.actorId,
      readNumber(args, "occurred_at") ?? nowMs,
      nowMs,
    );

  let wavePaused = false;
  let deferredUntil: string | null = null;
  let suppressed = false;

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
    if (contact) {
      ctx.db
        .prepare("UPDATE contacts SET restriction = 'do_not_contact', readiness = 'fenced', updated_at = ? WHERE id = ?")
        .run(nowMs, contact.id);
      ctx.db
        .prepare(
          "UPDATE outreach_drafts SET status = 'paused_gate', updated_at = ? WHERE workspace_id = ? AND contact_id = ? AND status IN ('draft', 'pending_approval', 'approved')",
        )
        .run(nowMs, ws.id, contact.id);
    }
    recordOutboxOp(ctx, ws.id, "suppress", "suppressions", digest, { digest, kind: targetKind, reason: "stop" });
  } else if (outcome === "PauseWave") {
    wavePaused = true;
    if (contact) {
      ctx.db.prepare("UPDATE contacts SET readiness = 'replied', updated_at = ? WHERE id = ?").run(nowMs, contact.id);
    }
    if (orgId) {
      ctx.db
        .prepare(
          "UPDATE outreach_drafts SET status = 'paused_gate', updated_at = ? WHERE workspace_id = ? AND org_id = ? AND status IN ('draft', 'pending_approval', 'approved')",
        )
        .run(nowMs, ws.id, orgId);
    } else if (contact) {
      ctx.db
        .prepare(
          "UPDATE outreach_drafts SET status = 'paused_gate', updated_at = ? WHERE workspace_id = ? AND contact_id = ? AND status IN ('draft', 'pending_approval', 'approved')",
        )
        .run(nowMs, ws.id, contact.id);
    }
  } else if (outcome === "DeferUntilResume") {
    deferredUntil = oooResumeOn;
    if (oooResumeOn && contact) {
      const resumeMs = Date.parse(oooResumeOn);
      if (Number.isFinite(resumeMs)) {
        ctx.db
          .prepare(
            "UPDATE outreach_drafts SET scheduled_for = ?, updated_at = ? WHERE workspace_id = ? AND contact_id = ? AND status IN ('pending_approval', 'approved')",
          )
          .run(resumeMs, nowMs, ws.id, contact.id);
      }
    }
  }

  const message = queryOne<MessageRow>(ctx.db, "SELECT * FROM messages WHERE id = ?", msgId);
  recordOutboxOp(ctx, ws.id, "append", "messages", msgId, { thread_key: threadKey, event_type: eventType });
  return okResponse("gtm_inbox", op, {
    message,
    replyKind,
    waveOutcome: outcome,
    wavePaused,
    deferredUntil,
    suppressed,
  });
}

export function runInboxTool(ctx: EngineContext, args: JsonObject): ToolResponse {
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
      ctx.db
        .prepare(
          "UPDATE contacts SET restriction = 'do_not_contact', readiness = 'fenced', updated_at = ? WHERE workspace_id = ? AND lower(email) = lower(?)",
        )
        .run(nowMs, ws.id, target);
    }

    const persisted = suppressionPersists(true, false);
    recordOutboxOp(ctx, ws.id, "suppress", "suppressions", digest, { digest, kind, reason, scope: "global" });
    const row = queryOne<SuppressionRow>(ctx.db, "SELECT * FROM suppressions WHERE digest = ?", digest);
    return okResponse("gtm_inbox", op, { suppression: row, persisted });
  }

  if (op === "ingest") {
    return handleIngest(ctx, ws, args, nowMs);
  }

  if (op === "list") {
    const threadStatus = readNonEmptyString(args, "thread_status");
    const pipelineSlug = readNonEmptyString(args, "pipeline_slug");
    const clauses: string[] = ["workspace_id = ?"];
    const params: string[] = [ws.id];
    if (threadStatus) {
      clauses.push("thread_status = ?");
      params.push(threadStatus);
    }
    if (pipelineSlug && pipelineSlug !== "all") {
      clauses.push(
        `(
          EXISTS (SELECT 1 FROM outreach_drafts d WHERE d.id = messages.draft_id AND d.pipeline_slug = ?)
          OR EXISTS (SELECT 1 FROM pipeline_entries pe WHERE pe.workspace_id = messages.workspace_id AND pe.org_id = messages.org_id AND pe.pipeline_slug = ? AND pe.deleted_at IS NULL)
        )`,
      );
      params.push(pipelineSlug, pipelineSlug);
    }
    const messages = queryAll<MessageRow>(
      ctx.db,
      `SELECT * FROM messages WHERE ${clauses.join(" AND ")} ORDER BY occurred_at DESC LIMIT 100`,
      ...params,
    );
    return okResponse("gtm_inbox", op, { messages });
  }

  if (op === "reply.stage") {
    const threadKey = readNonEmptyString(args, "thread_key");
    const body = readNonEmptyString(args, "body");
    if (!threadKey || !body) {
      return errResponse("gtm_inbox", op, "reply.stage requires thread_key and body");
    }
    const latest = queryOne<MessageRow>(
      ctx.db,
      "SELECT * FROM messages WHERE workspace_id = ? AND thread_key = ? ORDER BY occurred_at DESC LIMIT 1",
      ws.id,
      threadKey,
    );
    if (!latest) {
      return errResponse("gtm_inbox", op, "Thread not found");
    }
    if (latest.thread_status === "closed_stop") {
      return errResponse("gtm_inbox", op, "Cannot stage reply on a STOP-closed thread");
    }
    const modules = parseWorkspaceModules(ws.modules_json);
    const claims = getWorkspaceClaims(ctx.db, ws.id);
    const subject = readNonEmptyString(args, "subject") ?? (latest.subject ? `Re: ${latest.subject}` : null);
    const lint = lintCopyAgainstClaims(`${subject ?? ""}\n${body}`, claims, modules.enabled.claims);
    const status = lint.status === "blocked" ? "paused_gate" : "pending_approval";
    const draftId = createUlid(nowMs);

    const parentDraft = latest.draft_id
      ? queryOne<OutreachDraftRow>(ctx.db, "SELECT * FROM outreach_drafts WHERE id = ?", latest.draft_id)
      : undefined;
    const pipelineSlug = readNonEmptyString(args, "pipeline_slug") ?? parentDraft?.pipeline_slug ?? "default";
    ctx.db
      .prepare(
        `INSERT INTO outreach_drafts (
          id, workspace_id, pipeline_slug, org_id, contact_id, channel, subject, body, claim_citations_json,
          lint_status, lint_findings_json, copy_sha256, status, created_by, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        draftId,
        ws.id,
        pipelineSlug,
        latest.org_id,
        latest.contact_id,
        latest.channel,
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
