// spec/engine/index.md, "Story: Enforce outreach safety"
import { marketEligibleForOutreach } from "../../gen/engine.ts";
import { readNonEmptyString, readNumber, readObject } from "../core/json.ts";
import type { JsonObject } from "../core/json.ts";
import { computeCopySha256, lintCopyAgainstClaims } from "../core/safety.ts";
import type { OutreachDraftRow, PipelineEntryRow, SegmentRow, SignalRow, ToolResponse } from "../core/types.ts";
import { createUlid } from "../core/ulid.ts";
import { parseWorkspaceModules, queryAll, queryOne } from "../db/database.ts";
import type { EngineContext } from "./context.ts";
import { errResponse, getWorkspaceClaims, okResponse, recordOutboxOp, resolveWorkspace } from "./context.ts";

export function runSignalsTool(ctx: EngineContext, args: JsonObject): ToolResponse {
  const op = readNonEmptyString(args, "op") ?? "list";
  const ws = resolveWorkspace(ctx.db, args);
  if (!ws) {
    return errResponse("gtm_signals", op, "Workspace not found");
  }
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
    ctx.db
      .prepare(
        `INSERT INTO signals (
          id, workspace_id, pipeline_slug, org_id, contact_id, segment_id, kind, lane, tier, score, source_adapter,
          external_id, source_url, repeat_query, summary, evidence_json, status, observed_at, expires_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'new', ?, ?, ?)`,
      )
      .run(
        id,
        ws.id,
        pipelineSlug,
        readNonEmptyString(args, "org_id") ?? null,
        readNonEmptyString(args, "contact_id") ?? null,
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
    const signal = queryOne<SignalRow>(ctx.db, "SELECT * FROM signals WHERE id = ?", id);
    recordOutboxOp(ctx, ws.id, "patch", "signals", id, { summary, pipeline_slug: pipelineSlug, source_adapter: sourceAdapter });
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
    recordOutboxOp(ctx, ws.id, "patch", "signals", id, { status: "dismissed" });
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
    if (signal.segment_id) {
      const seg = queryOne<SegmentRow>(
        ctx.db,
        "SELECT * FROM segments WHERE id = ? AND workspace_id = ? AND deleted_at IS NULL",
        signal.segment_id,
        ws.id,
      );
      if (seg && !marketEligibleForOutreach(seg.status)) {
        return errResponse(
          "gtm_signals",
          op,
          `Cannot stage outreach for ${seg.status} market "${seg.name}"`,
        );
      }
    }
    const channel = readNonEmptyString(args, "channel") ?? "email";
    const subject = readNonEmptyString(args, "subject") ?? `Re: ${signal.summary.slice(0, 64)}`;
    const body =
      readNonEmptyString(args, "body") ??
      `Saw this signal: ${signal.summary}\n\nHappy to share a short technical note if relevant.`;
    const modules = parseWorkspaceModules(ws.modules_json);
    const claims = getWorkspaceClaims(ctx.db, ws.id);
    const lint = lintCopyAgainstClaims(`${subject}\n${body}`, claims, modules.enabled.claims);
    const draftId = createUlid(nowMs);
    const status = lint.status === "blocked" ? "paused_gate" : "pending_approval";

    ctx.db
      .prepare(
        `INSERT INTO outreach_drafts (
          id, workspace_id, pipeline_slug, segment_id, org_id, contact_id, signal_id, channel,
          subject, body, claim_citations_json, lint_status, lint_findings_json, copy_sha256,
          status, created_by, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        draftId,
        ws.id,
        readNonEmptyString(args, "pipeline_slug") ?? signal.pipeline_slug ?? "default",
        signal.segment_id,
        signal.org_id,
        readNonEmptyString(args, "contact_id") ?? signal.contact_id,
        signal.id,
        channel,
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
    ctx.db.prepare("UPDATE signals SET status = 'promoted', updated_at = ? WHERE id = ?").run(nowMs, signal.id);
    const draft = queryOne<OutreachDraftRow>(ctx.db, "SELECT * FROM outreach_drafts WHERE id = ?", draftId);
    recordOutboxOp(ctx, ws.id, "patch", "outreach_drafts", draftId, { signal_id: signal.id, status });
    return okResponse("gtm_signals", op, { draft, lint });
  }

  if (op === "event.upsert") {
    const title = readNonEmptyString(args, "title");
    if (!title) {
      return errResponse("gtm_signals", op, "event.upsert requires title");
    }
    const id = readNonEmptyString(args, "id") ?? createUlid(nowMs);
    const deadlineAt = readNumber(args, "deadline_at") ?? null;
    const verdict = readNonEmptyString(args, "eligibility_verdict") ?? "conditional";
    const stage = readNonEmptyString(args, "stage") ?? "evaluating";
    const pipelineSlug = readNonEmptyString(args, "pipeline_slug") ?? "events";
    const existing = queryOne<PipelineEntryRow>(ctx.db, "SELECT * FROM pipeline_entries WHERE id = ? AND workspace_id = ?", id, ws.id);
    if (existing) {
      ctx.db
        .prepare(
          "UPDATE pipeline_entries SET title = ?, pipeline_slug = ?, stage = ?, eligibility_verdict = ?, deadline_at = ?, updated_at = ? WHERE id = ?",
        )
        .run(title, pipelineSlug, stage, verdict, deadlineAt, nowMs, id);
    } else {
      ctx.db
        .prepare(
          `INSERT INTO pipeline_entries (
            id, workspace_id, pipeline_slug, org_id, title, stage, stage_type, priority,
            eligibility_verdict, deadline_at, next_step, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, 'open', 'P1', ?, ?, ?, ?)`,
        )
        .run(
          id,
          ws.id,
          pipelineSlug,
          readNonEmptyString(args, "org_id") ?? null,
          title,
          stage,
          verdict,
          deadlineAt,
          readNonEmptyString(args, "next_step") ?? null,
          nowMs,
        );
    }
    const entry = queryOne<PipelineEntryRow>(ctx.db, "SELECT * FROM pipeline_entries WHERE id = ?", id);
    recordOutboxOp(ctx, ws.id, "patch", "pipeline_entries", id, { title, deadline_at: deadlineAt, eligibility_verdict: verdict });
    return okResponse("gtm_signals", op, { event: entry });
  }

  return errResponse("gtm_signals", op, `Unsupported gtm_signals op "${op}"`);
}
