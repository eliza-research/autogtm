// spec/engine/index.md, "Story: Enforce outreach safety"
import { findUnlabelledLinks } from "../core/copy.ts";
import { readNonEmptyString, readNumber, readString } from "../core/json.ts";
import type { JsonObject } from "../core/json.ts";
import { readRecipient } from "../core/recipients.ts";
import { lintCopyAgainstClaims } from "../core/safety.ts";
import type { ClaimRow, ContentItemRow, SignalRow, ToolResponse } from "../core/types.ts";
import { createUlid } from "../core/ulid.ts";
import { parseWorkspaceModules, queryAll, queryOne } from "../db/database.ts";
import { isStopped, readStops } from "../db/suppressions.ts";
import type { EngineContext } from "./context.ts";
import { disabledModule, errResponse, getWorkspaceClaims, okResponse, resolveWorkspace } from "./context.ts";
import { saveClaim } from "./markets.ts";

const POST_STATUSES: readonly string[] = ["idea", "draft", "pending_approval", "scheduled", "published", "archived"] satisfies ContentItemRow["status"][];

export function runContentTool(ctx: EngineContext, args: JsonObject): ToolResponse {
  const op = readNonEmptyString(args, "op") ?? "list";
  const ws = resolveWorkspace(ctx.db, args);
  if (!ws) {
    return errResponse("gtm_content", op, "Workspace not found");
  }
  const disabled = disabledModule(ws, ["content"]);
  if (disabled) return errResponse("gtm_content", op, disabled);
  const modules = parseWorkspaceModules(ws.modules_json);
  const nowMs = Date.now();

  if (op === "upsert") {
    const bodyMd = readNonEmptyString(args, "body_md") ?? readNonEmptyString(args, "body");
    if (!bodyMd) {
      return errResponse("gtm_content", op, "upsert requires body_md");
    }
    const id = readNonEmptyString(args, "id") ?? createUlid(nowMs);
    const existing = queryOne<ContentItemRow>(ctx.db, "SELECT * FROM content_items WHERE id = ? AND workspace_id = ?", id, ws.id);
    if (existing?.influencer_slug) {
      return errResponse("gtm_content", op, `"${existing.title ?? id}" is a piece of the persona "${existing.influencer_slug}". Change it with gtm_influencer piece.upsert, which keeps its checks and its approval`);
    }
    const accountHandle = readNonEmptyString(args, "account_handle") ?? existing?.account_handle ?? `@${ws.slug}`;
    const platform = readNonEmptyString(args, "platform") ?? existing?.platform ?? "x";
    const format = readNonEmptyString(args, "format") ?? existing?.format ?? "post";
    const topicPillar = readNonEmptyString(args, "topic_pillar") ?? existing?.topic_pillar ?? null;
    const title = readNonEmptyString(args, "title") ?? existing?.title ?? null;
    const firstReplyMd = readString(args, "first_reply_md") ?? existing?.first_reply_md ?? null;
    const scheduledFor = readNumber(args, "scheduled_for") ?? existing?.scheduled_for ?? null;

    const claims = getWorkspaceClaims(ctx.db, ws.id);
    const lint = lintCopyAgainstClaims(`${title ?? ""}\n${bodyMd}\n${firstReplyMd ?? ""}`, claims, modules.enabled.claims);
    const requestedStatus = readNonEmptyString(args, "status") ?? "draft";
    if (!POST_STATUSES.includes(requestedStatus)) {
      return errResponse("gtm_content", op, `A post cannot be set to "${requestedStatus}", only to ${POST_STATUSES.join(", ")}. AutoGTM approves nothing: a person publishes the post by hand, then record it as published`);
    }
    const status = lint.status === "blocked" ? "draft" : requestedStatus;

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
    const unlabelledLinks = findUnlabelledLinks(ws, `${bodyMd}\n${firstReplyMd ?? ""}`, {
      source: platform,
      channel: platform === "newsletter" ? "email" : platform,
      campaign: pipelineSlug,
    });
    return okResponse("gtm_content", op, { item, lint, ...(unlabelledLinks.length > 0 ? { unlabelledLinks } : {}) });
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
    const answer = { ...args, polarity: "standing_answer" };
    const saved = saveClaim(ctx, ws, answer, { polarity: "standing_answer", category: "faq", evidence_grade: "A" });
    return "error" in saved ? errResponse("gtm_content", op, saved.error) : okResponse("gtm_content", op, { standingAnswer: saved.claim });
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
    if (isStopped(readStops(ctx.db), [readRecipient(handle)])) {
      return errResponse("gtm_content", op, `${handle} is under sticky global STOP suppression`);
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
    return okResponse("gtm_content", op, { signal, duplicate: false });
  }

  return errResponse("gtm_content", op, `Unsupported gtm_content op "${op}"`);
}
