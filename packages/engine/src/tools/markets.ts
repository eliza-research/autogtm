// spec/engine/index.md, "Story: Enforce outreach safety"
import { isMarketStatus, marketEligibleForOutreach } from "../../gen/engine.ts";
import {
  parseJsonObject,
  readBoolean,
  readNonEmptyString,
  readNumber,
  readObject,
  readString,
  readStringArray,
  slugify,
} from "../core/json.ts";
import type { JsonObject } from "../core/json.ts";
import type { ClaimRow, MarketStatus, SegmentRow, ToolResponse, WorkspaceRow } from "../core/types.ts";
import { createUlid } from "../core/ulid.ts";
import { queryAll, queryOne } from "../db/database.ts";
import { mirrorSegments } from "../homou/mirror.ts";
import { queueRow } from "../sync/outbox.ts";
import type { EngineContext } from "./context.ts";
import { errResponse, okResponse, resolveHomouBridge, resolveWorkspace } from "./context.ts";

const CLAIM_POLARITIES: readonly string[] = ["say", "dont_say", "standing_answer", "lesson"] satisfies ClaimRow["polarity"][];
const CLAIM_STATUSES: readonly string[] = ["verified", "spec", "unverified", "deprecated"] satisfies ClaimRow["status"][];
const CLAIM_REVIEWS: readonly string[] = ["none", "ir", "legal", "founder"] satisfies ClaimRow["requires_review"][];

async function mirrorSegment(
  ctx: EngineContext,
  ws: WorkspaceRow,
  segment: SegmentRow | undefined,
): Promise<{ homouMirrored: boolean; homouSegmentId: string | null }> {
  const bridge = resolveHomouBridge(ctx, ws);
  const homouSegmentId =
    bridge && segment
      ? ((await mirrorSegments(bridge, ctx.db, ws.id, ws.homou_project_id ?? undefined, [segment])).get(segment.id) ?? null)
      : null;
  return { homouMirrored: homouSegmentId !== null, homouSegmentId };
}

function describeInvalidClaim(claim: Pick<ClaimRow, "polarity" | "status" | "requires_review" | "pattern_regex">): string | null {
  if (!CLAIM_POLARITIES.includes(claim.polarity)) return `Unknown polarity "${claim.polarity}"; expected ${CLAIM_POLARITIES.join(", ")}`;
  if (!CLAIM_STATUSES.includes(claim.status)) return `Unknown claim status "${claim.status}"; expected ${CLAIM_STATUSES.join(", ")}`;
  if (!CLAIM_REVIEWS.includes(claim.requires_review)) {
    return `Unknown requires_review "${claim.requires_review}"; expected ${CLAIM_REVIEWS.join(", ")}`;
  }
  try {
    new RegExp(claim.pattern_regex ?? "", "i");
    return null;
  } catch {
    return `pattern_regex is not a valid regular expression: ${claim.pattern_regex ?? ""}`;
  }
}

export function saveClaim(
  ctx: EngineContext,
  ws: WorkspaceRow,
  args: JsonObject,
  defaults: Pick<ClaimRow, "polarity" | "category" | "evidence_grade">,
): { claim: ClaimRow } | { error: string } {
  const code = readNonEmptyString(args, "code");
  const text = readNonEmptyString(args, "text");
  if (!code || !text) return { error: "A claim requires code and text" };
  const existing = queryOne<ClaimRow>(ctx.db, "SELECT * FROM claims WHERE workspace_id = ? AND code = ?", ws.id, code);
  const claim = {
    polarity: (readNonEmptyString(args, "polarity") ?? existing?.polarity ?? defaults.polarity) as ClaimRow["polarity"],
    category: readNonEmptyString(args, "category") ?? existing?.category ?? defaults.category,
    status: (readNonEmptyString(args, "status") ?? existing?.status ?? "verified") as ClaimRow["status"],
    pattern_regex: readString(args, "pattern_regex") ?? existing?.pattern_regex ?? null,
    source_url: readString(args, "source_url") ?? existing?.source_url ?? null,
    evidence_grade: readNonEmptyString(args, "evidence_grade") ?? existing?.evidence_grade ?? defaults.evidence_grade,
    requires_review: (readNonEmptyString(args, "requires_review") ?? existing?.requires_review ?? "none") as ClaimRow["requires_review"],
    expires_at: readNumber(args, "expires_at") ?? existing?.expires_at ?? null,
  };
  const invalid = describeInvalidClaim(claim);
  if (invalid) return { error: invalid };
  const nowMs = Date.now();
  const id = existing?.id ?? createUlid(nowMs);
  ctx.db
    .prepare(
      `INSERT INTO claims (
        id, workspace_id, code, polarity, category, status, text, pattern_regex, source_url,
        evidence_grade, requires_review, expires_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        polarity = excluded.polarity, category = excluded.category, status = excluded.status, text = excluded.text,
        pattern_regex = excluded.pattern_regex, source_url = excluded.source_url, evidence_grade = excluded.evidence_grade,
        requires_review = excluded.requires_review, expires_at = excluded.expires_at, updated_at = excluded.updated_at,
        deleted_at = NULL`,
    )
    .run(
      id,
      ws.id,
      code,
      claim.polarity,
      claim.category,
      claim.status,
      text,
      claim.pattern_regex,
      claim.source_url,
      claim.evidence_grade,
      claim.requires_review,
      claim.expires_at,
      nowMs,
    );
  queueRow(ctx, ws.id, "claims", id);
  const saved = queryOne<ClaimRow>(ctx.db, "SELECT * FROM claims WHERE id = ?", id);
  return saved ? { claim: saved } : { error: `Claim ${code} was not saved` };
}

async function handleSegmentOps(
  ctx: EngineContext,
  ws: WorkspaceRow,
  op: string,
  args: JsonObject,
  nowMs: number,
): Promise<ToolResponse> {
  if (op === "segment.upsert") {
    const name = readNonEmptyString(args, "name");
    if (!name) {
      return errResponse("gtm_markets", op, "segment.upsert requires name");
    }
    const slug = slugify(readNonEmptyString(args, "slug") ?? name);
    const rawStatus = readNonEmptyString(args, "status");
    if (rawStatus && !isMarketStatus(rawStatus)) {
      return errResponse("gtm_markets", op, `Invalid market status "${rawStatus}"; expected active, testing, paused, or ignored`);
    }
    const icpObj = { ...readObject(args, "icp") };
    const icpSummary = readNonEmptyString(args, "icp_summary");
    const notes = readNonEmptyString(args, "notes");
    if (icpSummary) {
      icpObj["summary"] = icpSummary;
    }
    if (notes) {
      icpObj["notes"] = notes;
    }
    const experiment = readObject(args, "experiment");
    const repeatQueries = readStringArray(args, "repeat_queries");
    const demandScore = readNumber(args, "demand_score") ?? null;
    const aeoScore = readNumber(args, "aeo_score") ?? null;
    const reasonArg = readNonEmptyString(args, "ignored_reason") ?? readNonEmptyString(args, "reason") ?? null;
    const existing = queryOne<SegmentRow>(
      ctx.db,
      "SELECT * FROM segments WHERE workspace_id = ? AND slug = ?",
      ws.id,
      slug,
    );

    if (existing) {
      const nextStatus: MarketStatus = (rawStatus as MarketStatus | undefined) ?? existing.status;
      const nextIgnoredReason = nextStatus === "ignored" ? (reasonArg ?? existing.ignored_reason) : null;
      const mergedIcp = Object.keys(icpObj).length > 0 ? { ...parseJsonObject(existing.icp_json), ...icpObj } : null;
      ctx.db
        .prepare(
          `UPDATE segments
           SET name = ?, pipeline_slug = ?, status = ?, ignored_reason = ?, verdict = ?, icp_json = ?, experiment_json = ?,
               repeat_queries_json = ?, demand_score = COALESCE(?, demand_score),
               aeo_score = COALESCE(?, aeo_score), updated_at = ?, deleted_at = NULL
           WHERE id = ?`,
        )
        .run(
          name,
          readNonEmptyString(args, "pipeline_slug") ?? existing.pipeline_slug,
          nextStatus,
          nextIgnoredReason,
          readNonEmptyString(args, "verdict") ?? existing.verdict,
          mergedIcp ? JSON.stringify(mergedIcp) : existing.icp_json,
          Object.keys(experiment).length > 0 ? JSON.stringify(experiment) : existing.experiment_json,
          repeatQueries.length > 0 ? JSON.stringify(repeatQueries) : existing.repeat_queries_json,
          demandScore,
          aeoScore,
          nowMs,
          existing.id,
        );
      queueRow(ctx, ws.id, "segments", existing.id);
      const updated = queryOne<SegmentRow>(ctx.db, "SELECT * FROM segments WHERE id = ?", existing.id);
      return okResponse("gtm_markets", op, {
        segment: updated,
        eligibleForOutreach: marketEligibleForOutreach(nextStatus),
        ...(await mirrorSegment(ctx, ws, updated)),
      });
    }

    const status: MarketStatus = (rawStatus as MarketStatus | undefined) ?? "active";
    const ignoredReason = status === "ignored" ? reasonArg : null;
    const id = createUlid(nowMs);
    ctx.db
      .prepare(
        `INSERT INTO segments (
          id, workspace_id, pipeline_slug, slug, name, status, ignored_reason, verdict, icp_json, experiment_json,
          repeat_queries_json, demand_score, aeo_score, owner_id, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        ws.id,
        readNonEmptyString(args, "pipeline_slug") ?? "default",
        slug,
        name,
        status,
        ignoredReason,
        readNonEmptyString(args, "verdict") ?? "test_first",
        JSON.stringify(icpObj),
        JSON.stringify(experiment),
        JSON.stringify(repeatQueries),
        demandScore,
        aeoScore,
        ctx.actorId,
        nowMs,
      );
    queueRow(ctx, ws.id, "segments", id);
    const created = queryOne<SegmentRow>(ctx.db, "SELECT * FROM segments WHERE id = ?", id);
    return okResponse("gtm_markets", op, {
      segment: created,
      eligibleForOutreach: marketEligibleForOutreach(status),
      ...(await mirrorSegment(ctx, ws, created)),
    });
  }

  if (op === "segment.set_status") {
    const id = readNonEmptyString(args, "id") ?? readNonEmptyString(args, "segment_id");
    const slug = readNonEmptyString(args, "slug");
    const status = readNonEmptyString(args, "status");
    if ((!id && !slug) || !status) {
      return errResponse("gtm_markets", op, "segment.set_status requires id (or slug) and status");
    }
    if (!isMarketStatus(status)) {
      return errResponse("gtm_markets", op, `Invalid market status "${status}"; expected active, testing, paused, or ignored`);
    }
    const existing = id
      ? queryOne<SegmentRow>(ctx.db, "SELECT * FROM segments WHERE id = ? AND workspace_id = ? AND deleted_at IS NULL", id, ws.id)
      : queryOne<SegmentRow>(ctx.db, "SELECT * FROM segments WHERE slug = ? AND workspace_id = ? AND deleted_at IS NULL", slug ?? "", ws.id);
    if (!existing) {
      return errResponse("gtm_markets", op, "Target segment not found");
    }
    const reason = readNonEmptyString(args, "reason") ?? readNonEmptyString(args, "ignored_reason") ?? null;
    const ignoredReason = status === "ignored" ? reason : null;
    ctx.db
      .prepare("UPDATE segments SET status = ?, ignored_reason = ?, updated_at = ? WHERE id = ?")
      .run(status, ignoredReason, nowMs, existing.id);
    queueRow(ctx, ws.id, "segments", existing.id);
    const updated = queryOne<SegmentRow>(ctx.db, "SELECT * FROM segments WHERE id = ?", existing.id);
    return okResponse("gtm_markets", op, {
      segment: updated,
      eligibleForOutreach: marketEligibleForOutreach(status),
      ...(await mirrorSegment(ctx, ws, updated)),
    });
  }

  const pipelineSlug = readNonEmptyString(args, "pipeline_slug");
  const statusFilter = readNonEmptyString(args, "status");
  const includeIgnored = readBoolean(args, "include_ignored") ?? (statusFilter === "ignored");
  const clauses: string[] = ["workspace_id = ?", "deleted_at IS NULL"];
  const params: Array<string> = [ws.id];
  if (pipelineSlug && pipelineSlug !== "all") {
    clauses.push("pipeline_slug = ?");
    params.push(pipelineSlug);
  }
  if (statusFilter) {
    clauses.push("status = ?");
    params.push(statusFilter);
  } else if (!includeIgnored) {
    clauses.push("status != 'ignored'");
  }
  const segments = queryAll<SegmentRow>(
    ctx.db,
    `SELECT * FROM segments WHERE ${clauses.join(" AND ")} ORDER BY CASE status WHEN 'active' THEN 0 WHEN 'testing' THEN 1 WHEN 'paused' THEN 2 ELSE 3 END, updated_at DESC`,
    ...params,
  );
  const ignoredCount = pipelineSlug && pipelineSlug !== "all"
    ? (queryOne<{ c: number }>(
        ctx.db,
        "SELECT COUNT(*) as c FROM segments WHERE workspace_id = ? AND pipeline_slug = ? AND status = 'ignored' AND deleted_at IS NULL",
        ws.id,
        pipelineSlug,
      )?.c ?? 0)
    : (queryOne<{ c: number }>(
        ctx.db,
        "SELECT COUNT(*) as c FROM segments WHERE workspace_id = ? AND status = 'ignored' AND deleted_at IS NULL",
        ws.id,
      )?.c ?? 0);
  return okResponse("gtm_markets", op, { segments, ignoredCount, total: segments.length });
}

export async function runMarketsTool(ctx: EngineContext, args: JsonObject): Promise<ToolResponse> {
  const op = readNonEmptyString(args, "op") ?? "segment.list";
  const ws = resolveWorkspace(ctx.db, args);
  if (!ws) {
    return errResponse("gtm_markets", op, "Workspace not found");
  }
  const nowMs = Date.now();

  if (op === "segment.upsert" || op === "segment.set_status" || op === "segment.list") {
    return handleSegmentOps(ctx, ws, op, args, nowMs);
  }

  if (op === "demand.record") {
    const slug = readNonEmptyString(args, "slug");
    const segmentId = readNonEmptyString(args, "segment_id");
    const seg = segmentId
      ? queryOne<SegmentRow>(ctx.db, "SELECT * FROM segments WHERE id = ? AND workspace_id = ?", segmentId, ws.id)
      : slug
        ? queryOne<SegmentRow>(ctx.db, "SELECT * FROM segments WHERE slug = ? AND workspace_id = ?", slug, ws.id)
        : undefined;
    if (!seg) {
      return errResponse("gtm_markets", op, "Target segment not found");
    }
    const demandScore = readNumber(args, "demand_score") ?? seg.demand_score;
    const aeoScore = readNumber(args, "aeo_score") ?? seg.aeo_score;
    const verdict = readNonEmptyString(args, "verdict") ?? seg.verdict;
    ctx.db
      .prepare("UPDATE segments SET demand_score = ?, aeo_score = ?, verdict = ?, updated_at = ? WHERE id = ?")
      .run(demandScore, aeoScore, verdict, nowMs, seg.id);
    queueRow(ctx, ws.id, "segments", seg.id);
    const updated = queryOne<SegmentRow>(ctx.db, "SELECT * FROM segments WHERE id = ?", seg.id);
    return okResponse("gtm_markets", op, { segment: updated });
  }

  if (op === "claim.upsert") {
    const saved = saveClaim(ctx, ws, args, { polarity: "say", category: "product", evidence_grade: "B" });
    return "error" in saved ? errResponse("gtm_markets", op, saved.error) : okResponse("gtm_markets", op, saved);
  }

  if (op === "claim.list") {
    const polarity = readNonEmptyString(args, "polarity");
    const claims = polarity
      ? queryAll<ClaimRow>(
          ctx.db,
          "SELECT * FROM claims WHERE workspace_id = ? AND polarity = ? AND deleted_at IS NULL ORDER BY code ASC",
          ws.id,
          polarity,
        )
      : queryAll<ClaimRow>(
          ctx.db,
          "SELECT * FROM claims WHERE workspace_id = ? AND deleted_at IS NULL ORDER BY code ASC",
          ws.id,
        );
    return okResponse("gtm_markets", op, { claims });
  }

  if (op === "claim.delete") {
    const code = readNonEmptyString(args, "code");
    const id = readNonEmptyString(args, "id");
    if (!code && !id) {
      return errResponse("gtm_markets", op, "claim.delete requires code or id");
    }
    const existing = id
      ? queryOne<ClaimRow>(ctx.db, "SELECT * FROM claims WHERE id = ? AND workspace_id = ?", id, ws.id)
      : queryOne<ClaimRow>(ctx.db, "SELECT * FROM claims WHERE code = ? AND workspace_id = ?", code ?? "", ws.id);
    if (!existing) {
      return errResponse("gtm_markets", op, "Claim not found");
    }
    ctx.db.prepare("UPDATE claims SET deleted_at = ?, updated_at = ? WHERE id = ?").run(nowMs, nowMs, existing.id);
    queueRow(ctx, ws.id, "claims", existing.id);
    return okResponse("gtm_markets", op, { deleted: true, id: existing.id, code: existing.code });
  }

  if (op === "scoreboard.set") {
    const brief = parseJsonObject(ws.brief_json);
    const metrics = readObject(args, "scoreboard");
    const nextBrief = { ...brief, scoreboard: metrics };
    ctx.db
      .prepare("UPDATE workspaces SET brief_json = ?, updated_at = ? WHERE id = ?")
      .run(JSON.stringify(nextBrief), nowMs, ws.id);
    queueRow(ctx, ws.id, "workspaces", ws.id);
    return okResponse("gtm_markets", op, { scoreboard: metrics });
  }

  if (op === "scoreboard.get") {
    const brief = parseJsonObject(ws.brief_json);
    return okResponse("gtm_markets", op, { scoreboard: readObject(brief, "scoreboard") });
  }

  return errResponse("gtm_markets", op, `Unsupported gtm_markets op "${op}"`);
}
