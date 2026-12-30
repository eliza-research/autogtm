// spec/engine/index.md, "Story: Enforce outreach safety"
import { isCardSite } from "../../gen/engine.ts";
import { isJsonObject, parseJsonObject, readNonEmptyString, readNumber, readObject } from "../core/json.ts";
import type { JsonObject } from "../core/json.ts";
import type { SegmentRow, SignalRow, ToolResponse, WorkspaceRow } from "../core/types.ts";
import { createUlid } from "../core/ulid.ts";
import { findEntityLink, indexFtsGtm, queryAll, queryOne, upsertEntityLink } from "../db/database.ts";
import type { EngineContext } from "./context.ts";
import { disabledModule, errResponse, okResponse, resolveHomouBridge, resolveWorkspace } from "./context.ts";
import { createDraft } from "./outreach.ts";

const PREPARATION_MS = 21 * 86_400_000;

async function saveDeadlineTask(
  ctx: EngineContext,
  ws: WorkspaceRow,
  event: { id: string; title: string; deadlineAt: number; homouCompanyId: string | null },
): Promise<boolean> {
  const bridge = resolveHomouBridge(ctx, ws);
  if (!bridge) return false;
  const nowMs = Date.now();
  const task = {
    title: `[Deadline ${new Date(event.deadlineAt).toISOString().slice(0, 10)}] ${event.title}`,
    dueAt: Math.min(event.deadlineAt, Math.max(nowMs, event.deadlineAt - PREPARATION_MS)),
    ...(event.homouCompanyId ? { companyId: event.homouCompanyId } : {}),
  };
  const link = findEntityLink(ctx.db, ws.id, "event_task", event.id);
  const updated = link ? await bridge.updateTask(link.homou_id, task) : undefined;
  if (updated && updated.status !== 404) return updated.ok;
  const created = await bridge.createTask(task);
  const taskId = isJsonObject(created.data) ? readNonEmptyString(created.data, "id") : undefined;
  if (!created.ok || !taskId) return false;
  upsertEntityLink(ctx.db, { workspaceId: ws.id, localKind: "event_task", localKey: event.id, homouTable: "tasks", homouId: taskId, nowMs });
  return true;
}

export async function runSignalsTool(ctx: EngineContext, args: JsonObject): Promise<ToolResponse> {
  const op = readNonEmptyString(args, "op") ?? "list";
  const ws = resolveWorkspace(ctx.db, args);
  if (!ws) {
    return errResponse("gtm_signals", op, "Workspace not found");
  }
  const disabled = disabledModule(ws, ["signals", "events"]);
  if (disabled) return errResponse("gtm_signals", op, disabled);
  const nowMs = Date.now();

  if (op === "record") {
    const summary = readNonEmptyString(args, "summary");
    if (!summary) {
      return errResponse("gtm_signals", op, "record requires summary");
    }
    const sourceAdapter = readNonEmptyString(args, "source_adapter") ?? "manual";
    const externalId = readNonEmptyString(args, "external_id") ?? null;
    if (externalId) {
      const existing = queryOne<SignalRow>(
        ctx.db,
        "SELECT * FROM signals WHERE workspace_id = ? AND source_adapter = ? AND external_id = ?",
        ws.id,
        sourceAdapter,
        externalId,
      );
      if (existing) {
        return okResponse("gtm_signals", op, { signal: existing, duplicate: true });
      }
    }
    const id = createUlid(nowMs);
    const segmentId = readNonEmptyString(args, "segment_id") ?? null;
    const seg = segmentId
      ? queryOne<SegmentRow>(ctx.db, "SELECT * FROM segments WHERE id = ? AND workspace_id = ?", segmentId, ws.id)
      : undefined;
    const pipelineSlug = readNonEmptyString(args, "pipeline_slug") ?? seg?.pipeline_slug ?? "default";
    const homouCompanyId = readNonEmptyString(args, "homou_company_id") ?? readNonEmptyString(args, "org_id") ?? null;
    const homouContactId = readNonEmptyString(args, "homou_contact_id") ?? readNonEmptyString(args, "contact_id") ?? null;
    ctx.db
      .prepare(
        `INSERT INTO signals (
          id, workspace_id, pipeline_slug, homou_company_id, homou_contact_id, segment_id, kind, lane, tier, score,
          source_adapter, external_id, source_url, repeat_query, summary, evidence_json, status, observed_at,
          expires_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'new', ?, ?, ?)`,
      )
      .run(
        id,
        ws.id,
        pipelineSlug,
        homouCompanyId,
        homouContactId,
        segmentId,
        readNonEmptyString(args, "kind") ?? "switching_pain",
        readNonEmptyString(args, "lane") ?? "trigger",
        readNonEmptyString(args, "tier") ?? "warm",
        readNumber(args, "score") ?? 70,
        sourceAdapter,
        externalId,
        readNonEmptyString(args, "source_url") ?? null,
        readNonEmptyString(args, "repeat_query") ?? null,
        summary,
        JSON.stringify(readObject(args, "evidence")),
        readNumber(args, "observed_at") ?? nowMs,
        readNumber(args, "expires_at") ?? null,
        nowMs,
      );
    indexFtsGtm(ctx.db, ws.id, "signal", id, summary, `${sourceAdapter} ${readNonEmptyString(args, "repeat_query") ?? ""}`);
    const signal = queryOne<SignalRow>(ctx.db, "SELECT * FROM signals WHERE id = ?", id);
    return okResponse("gtm_signals", op, { signal, duplicate: false });
  }

  if (op === "list") {
    const status = readNonEmptyString(args, "status");
    const pipelineSlug = readNonEmptyString(args, "pipeline_slug");
    const kind = readNonEmptyString(args, "kind");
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
    if (kind) {
      clauses.push("kind = ?");
      params.push(kind);
    }
    const signals = queryAll<SignalRow>(
      ctx.db,
      `SELECT * FROM signals WHERE ${clauses.join(" AND ")} ORDER BY observed_at DESC LIMIT 100`,
      ...params,
    );
    return okResponse("gtm_signals", op, { signals });
  }

  if (op === "dismiss") {
    const id = readNonEmptyString(args, "id");
    if (!id) {
      return errResponse("gtm_signals", op, "dismiss requires id");
    }
    const existing = queryOne<SignalRow>(ctx.db, "SELECT * FROM signals WHERE id = ? AND workspace_id = ?", id, ws.id);
    if (!existing) {
      return errResponse("gtm_signals", op, "Signal not found");
    }
    ctx.db.prepare("UPDATE signals SET status = 'dismissed', updated_at = ? WHERE id = ?").run(nowMs, id);
    const updated = queryOne<SignalRow>(ctx.db, "SELECT * FROM signals WHERE id = ?", id);
    return okResponse("gtm_signals", op, { signal: updated });
  }

  if (op === "stage_draft") {
    const signalId = readNonEmptyString(args, "signal_id") ?? readNonEmptyString(args, "id");
    if (!signalId) {
      return errResponse("gtm_signals", op, "stage_draft requires signal_id");
    }
    const signal = queryOne<SignalRow>(ctx.db, "SELECT * FROM signals WHERE id = ? AND workspace_id = ?", signalId, ws.id);
    if (!signal) {
      return errResponse("gtm_signals", op, "Signal not found");
    }
    const channel = readNonEmptyString(args, "channel") ?? "email";
    if (!readNonEmptyString(args, "body") || (channel === "email" && !readNonEmptyString(args, "subject"))) {
      return errResponse("gtm_signals", op, "stage_draft requires body, and subject for an email");
    }
    const evidence = parseJsonObject(signal.evidence_json);
    const seen = readNonEmptyString(evidence, "handle");
    const post = queryOne<{ platform: string }>(ctx.db, "SELECT platform FROM content_items WHERE id = ?", readNonEmptyString(evidence, "content_id") ?? "");
    const isTheirPage = !isCardSite(channel) || channel === (post?.platform ?? "x") || seen?.includes(`${channel}.com/`);
    if (seen && !isTheirPage && !readNonEmptyString(args, "recipient_handle")) {
      return errResponse("gtm_signals", op, `${seen} is their name on ${post?.platform ?? "X or a site that nobody noted"}. Pass recipient_handle with their page on ${channel}`);
    }
    const created = await createDraft(ctx, ws, {
      pipeline_slug: signal.pipeline_slug,
      recipient_handle: seen,
      ...args,
      homou_company_id: signal.homou_company_id,
      homou_contact_id: readNonEmptyString(args, "homou_contact_id") ?? readNonEmptyString(args, "contact_id") ?? signal.homou_contact_id,
      segment_id: signal.segment_id,
      signal_id: signal.id,
    });
    if ("error" in created) return errResponse("gtm_signals", op, created.error);
    ctx.db.prepare("UPDATE signals SET status = 'promoted', updated_at = ? WHERE id = ?").run(nowMs, signal.id);
    return okResponse("gtm_signals", op, created);
  }

  if (op === "event.upsert") {
    const title = readNonEmptyString(args, "title");
    if (!title) {
      return errResponse("gtm_signals", op, "event.upsert requires title");
    }
    const id = readNonEmptyString(args, "id") ?? createUlid(nowMs);
    const existing = queryOne<SignalRow>(ctx.db, "SELECT * FROM signals WHERE id = ? AND workspace_id = ?", id, ws.id);
    const earlier = parseJsonObject(existing?.evidence_json);
    const deadlineAt = readNumber(args, "deadline_at") ?? existing?.expires_at ?? null;
    const homouCompanyId =
      readNonEmptyString(args, "homou_company_id") ?? readNonEmptyString(args, "org_id") ?? existing?.homou_company_id ?? null;
    const pipelineSlug = readNonEmptyString(args, "pipeline_slug") ?? existing?.pipeline_slug ?? "events";
    const evidence = JSON.stringify({
      eligibility_verdict:
        readNonEmptyString(args, "eligibility_verdict") ?? readNonEmptyString(earlier, "eligibility_verdict") ?? "conditional",
      deadline_at: deadlineAt,
      stage: readNonEmptyString(args, "stage") ?? readNonEmptyString(earlier, "stage") ?? "evaluating",
      next_step: readNonEmptyString(args, "next_step") ?? readNonEmptyString(earlier, "next_step") ?? null,
    });
    if (existing) {
      ctx.db
        .prepare(
          "UPDATE signals SET summary = ?, pipeline_slug = ?, homou_company_id = ?, evidence_json = ?, expires_at = ?, updated_at = ? WHERE id = ?",
        )
        .run(title, pipelineSlug, homouCompanyId, evidence, deadlineAt, nowMs, id);
    } else {
      ctx.db
        .prepare(
          `INSERT INTO signals (
            id, workspace_id, pipeline_slug, homou_company_id, kind, lane, tier, score, source_adapter,
            summary, evidence_json, status, observed_at, expires_at, updated_at
          ) VALUES (?, ?, ?, ?, 'event_deadline', 'opening', 'hot', 85, 'events', ?, ?, 'new', ?, ?, ?)`,
        )
        .run(id, ws.id, pipelineSlug, homouCompanyId, title, evidence, nowMs, deadlineAt, nowMs);
    }
    const homouTaskSaved = deadlineAt !== null && (await saveDeadlineTask(ctx, ws, { id, title, deadlineAt, homouCompanyId }));
    return okResponse("gtm_signals", op, {
      event: queryOne<SignalRow>(ctx.db, "SELECT * FROM signals WHERE id = ?", id),
      homouTaskSaved,
    });
  }

  return errResponse("gtm_signals", op, `Unsupported gtm_signals op "${op}"`);
}
