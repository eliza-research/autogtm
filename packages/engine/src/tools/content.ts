// spec/engine/index.md, "Story: Enforce outreach safety"
import { readNonEmptyString, readNumber, readString } from "../core/json.ts";
import type { JsonObject } from "../core/json.ts";
import { lintCopyAgainstClaims } from "../core/safety.ts";
import type { ClaimRow, ContentItemRow, SignalRow, ToolResponse } from "../core/types.ts";
import { createUlid } from "../core/ulid.ts";
import { parseWorkspaceModules, queryAll, queryOne } from "../db/database.ts";
import type { EngineContext } from "./context.ts";
import { errResponse, getWorkspaceClaims, okResponse, recordOutboxOp, resolveWorkspace } from "./context.ts";

export function runContentTool(ctx: EngineContext, args: JsonObject): ToolResponse {
  const op = readNonEmptyString(args, "op") ?? "list";
  const ws = resolveWorkspace(ctx.db, args);
  if (!ws) {
    return errResponse("gtm_content", op, "Workspace not found");
  }
  const modules = parseWorkspaceModules(ws.modules_json);
  const nowMs = Date.now();

  if (op === "upsert") {
    const bodyMd = readNonEmptyString(args, "body_md") ?? readNonEmptyString(args, "body");
    if (!bodyMd) {
      return errResponse("gtm_content", op, "upsert requires body_md");
    }
    const id = readNonEmptyString(args, "id") ?? createUlid(nowMs);
    const accountHandle = readNonEmptyString(args, "account_handle") ?? `@${ws.slug}`;
    const platform = readNonEmptyString(args, "platform") ?? "x";
    const format = readNonEmptyString(args, "format") ?? "post";
    const topicPillar = readNonEmptyString(args, "topic_pillar") ?? null;
    const title = readNonEmptyString(args, "title") ?? null;
    const firstReplyMd = readString(args, "first_reply_md") ?? null;
    const scheduledFor = readNumber(args, "scheduled_for") ?? null;

    const claims = getWorkspaceClaims(ctx.db, ws.id);
    const lint = lintCopyAgainstClaims(`${title ?? ""}\n${bodyMd}\n${firstReplyMd ?? ""}`, claims, modules.enabled.claims);
    const requestedStatus = readNonEmptyString(args, "status") ?? "draft";
    const status = lint.status === "blocked" ? "draft" : requestedStatus;

    const existing = queryOne<ContentItemRow>(ctx.db, "SELECT * FROM content_items WHERE id = ? AND workspace_id = ?", id, ws.id);
    const pipelineSlug = readNonEmptyString(args, "pipeline_slug") ?? existing?.pipeline_slug ?? "default";
    if (existing) {
      ctx.db
        .prepare(
          `UPDATE content_items
           SET pipeline_slug = ?, account_handle = ?, platform = ?, format = ?, topic_pillar = ?, title = ?,
               body_md = ?, first_reply_md = ?, claim_citations_json = ?, lint_status = ?,
               lint_findings_json = ?, status = ?, scheduled_for = ?, updated_at = ?
           WHERE id = ?`,
        )
        .run(
          pipelineSlug,
          accountHandle,
          platform,
          format,
          topicPillar,
          title,
          bodyMd,
          firstReplyMd,
          JSON.stringify(lint.citations),
          lint.status,
          JSON.stringify(lint.findings),
          status,
          scheduledFor,
          nowMs,
          existing.id,
        );
    } else {
      ctx.db
        .prepare(
          `INSERT INTO content_items (
            id, workspace_id, pipeline_slug, segment_id, account_handle, platform, format, topic_pillar, title,
            body_md, first_reply_md, claim_citations_json, lint_status, lint_findings_json, status,
            scheduled_for, created_by, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          id,
          ws.id,
          pipelineSlug,
          readNonEmptyString(args, "segment_id") ?? null,
          accountHandle,
          platform,
          format,
          topicPillar,
          title,
          bodyMd,
          firstReplyMd,
          JSON.stringify(lint.citations),
          lint.status,
          JSON.stringify(lint.findings),
          status,
          scheduledFor,
          ctx.actorId,
          nowMs,
        );
    }

    const item = queryOne<ContentItemRow>(ctx.db, "SELECT * FROM content_items WHERE id = ?", id);
    recordOutboxOp(ctx, ws.id, "patch", "content_items", id, { pipeline_slug: pipelineSlug, platform, lint_status: lint.status, status });
    return okResponse("gtm_content", op, { item, lint });
  }

  if (op === "list") {
    const platform = readNonEmptyString(args, "platform");
    const pipelineSlug = readNonEmptyString(args, "pipeline_slug");
    const statusFilter = readNonEmptyString(args, "status");
    const clauses: string[] = ["workspace_id = ?", "deleted_at IS NULL"];
    const params: string[] = [ws.id];
    if (pipelineSlug && pipelineSlug !== "all") {
      clauses.push("pipeline_slug = ?");
      params.push(pipelineSlug);
    }
    if (platform) {
      clauses.push("platform = ?");
      params.push(platform);
    }
    if (statusFilter) {
      clauses.push("status = ?");
      params.push(statusFilter);
    }
    const items = queryAll<ContentItemRow>(
      ctx.db,
      `SELECT * FROM content_items WHERE ${clauses.join(" AND ")} ORDER BY updated_at DESC LIMIT 100`,
      ...params,
    );
    return okResponse("gtm_content", op, { items });
  }

  if (op === "standing.upsert") {
    const code = readNonEmptyString(args, "code");
    const text = readNonEmptyString(args, "text");
    if (!code || !text) {
      return errResponse("gtm_content", op, "standing.upsert requires code and text");
    }
    const existing = queryOne<ClaimRow>(
      ctx.db,
      "SELECT * FROM claims WHERE workspace_id = ? AND code = ?",
      ws.id,
      code,
    );
    if (existing) {
      ctx.db
        .prepare("UPDATE claims SET polarity = 'standing_answer', text = ?, category = ?, updated_at = ?, deleted_at = NULL WHERE id = ?")
        .run(text, readNonEmptyString(args, "category") ?? existing.category, nowMs, existing.id);
      const updated = queryOne<ClaimRow>(ctx.db, "SELECT * FROM claims WHERE id = ?", existing.id);
      return okResponse("gtm_content", op, { standingAnswer: updated });
    }
    const id = createUlid(nowMs);
    ctx.db
      .prepare(
        `INSERT INTO claims (
          id, workspace_id, code, polarity, category, status, text, evidence_grade, requires_review, updated_at
        ) VALUES (?, ?, ?, 'standing_answer', ?, 'verified', ?, 'A', 'none', ?)`,
      )
      .run(id, ws.id, code, readNonEmptyString(args, "category") ?? "faq", text, nowMs);
    const created = queryOne<ClaimRow>(ctx.db, "SELECT * FROM claims WHERE id = ?", id);
    return okResponse("gtm_content", op, { standingAnswer: created });
  }

  if (op === "standing.list") {
    const answers = queryAll<ClaimRow>(
      ctx.db,
      "SELECT * FROM claims WHERE workspace_id = ? AND polarity = 'standing_answer' AND deleted_at IS NULL ORDER BY code ASC",
      ws.id,
    );
    return okResponse("gtm_content", op, { standingAnswers: answers });
  }

  if (op === "engager.promote") {
    const handle = readNonEmptyString(args, "handle") ?? readNonEmptyString(args, "engager");
    const contentId = readNonEmptyString(args, "content_id");
    if (!handle) {
      return errResponse("gtm_content", op, "engager.promote requires handle");
    }
    const summary =
      readNonEmptyString(args, "summary") ??
      `High-fit engager ${handle} interacted with content${contentId ? ` (${contentId})` : ""}`;
    const signalId = createUlid(nowMs);
    const externalId = `engager:${contentId ?? "general"}:${handle.toLowerCase()}`;
    const existing = queryOne<SignalRow>(
      ctx.db,
      "SELECT * FROM signals WHERE workspace_id = ? AND source_adapter = 'content_studio' AND external_id = ?",
      ws.id,
      externalId,
    );
    if (existing) {
      return okResponse("gtm_content", op, { signal: existing, duplicate: true });
    }
    const parentContent = contentId
      ? queryOne<ContentItemRow>(ctx.db, "SELECT * FROM content_items WHERE id = ? AND workspace_id = ?", contentId, ws.id)
      : undefined;
    const pipelineSlug = readNonEmptyString(args, "pipeline_slug") ?? parentContent?.pipeline_slug ?? "default";
    ctx.db
      .prepare(
        `INSERT INTO signals (
          id, workspace_id, pipeline_slug, homou_company_id, homou_contact_id, kind, lane, tier, score, source_adapter, external_id,
          source_url, summary, evidence_json, status, observed_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, 'content_engager', 'opening', 'hot', ?, 'content_studio', ?, ?, ?, ?, 'new', ?, ?)`,
      )
      .run(
        signalId,
        ws.id,
        pipelineSlug,
        readNonEmptyString(args, "homou_company_id") ?? readNonEmptyString(args, "org_id") ?? null,
        readNonEmptyString(args, "homou_contact_id") ?? readNonEmptyString(args, "contact_id") ?? null,
        readNumber(args, "score") ?? 85,
        externalId,
        readNonEmptyString(args, "source_url") ?? null,
        summary,
        JSON.stringify({ handle, content_id: contentId ?? null }),
        nowMs,
        nowMs,
      );
    const signal = queryOne<SignalRow>(ctx.db, "SELECT * FROM signals WHERE id = ?", signalId);
    recordOutboxOp(ctx, ws.id, "patch", "signals", signalId, { kind: "content_engager", handle });
    return okResponse("gtm_content", op, { signal, duplicate: false });
  }

  return errResponse("gtm_content", op, `Unsupported gtm_content op "${op}"`);
}
