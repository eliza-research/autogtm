// spec/engine/index.md, "Story: Enforce outreach safety"
import { isMarketStatus, marketEligibleForOutreach } from "../../gen/engine.ts";
import {
  isJsonObject,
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
import { findEntityLink, queryAll, queryOne, upsertEntityLink } from "../db/database.ts";
import { extractDisqualifiersText, extractHomouList } from "../homou/launcher.ts";
import type { EngineContext } from "./context.ts";
import { errResponse, okResponse, recordOutboxOp, resolveHomouBridge, resolveWorkspace } from "./context.ts";

async function mirrorSegmentToHomou(
  ctx: EngineContext,
  ws: WorkspaceRow,
  args: JsonObject,
  segment: SegmentRow,
  nowMs: number,
): Promise<{ mirrored: boolean; homouSegmentId: string | null }> {
  const bridge = resolveHomouBridge(ctx, ws, args);
  if (!bridge) {
    return { mirrored: false, homouSegmentId: null };
  }
  const existingLink = findEntityLink(ctx.db, ws.id, "segment", segment.slug);
  const pipelineLink = findEntityLink(ctx.db, ws.id, "pipeline", segment.pipeline_slug);
  const projectId = ws.homou_project_id ?? undefined;
  const pipelineId = pipelineLink?.homou_id ?? undefined;
  const icp = parseJsonObject(segment.icp_json);
  const icpSummary = readNonEmptyString(icp, "summary") ?? null;
  const disqualifiers = extractDisqualifiersText(icp);
  const notes = readNonEmptyString(icp, "notes") ?? null;

  let homouSegmentId: string | null = existingLink?.homou_id ?? null;
  if (!homouSegmentId) {
    const listRes = await bridge.listSegments({
      ...(projectId ? { projectId } : {}),
      includeIgnored: true,
    });
    if (listRes.ok) {
      const matched = extractHomouList(listRes.data, ["segments", "items"]).find(
        (s) => readNonEmptyString(s, "slug") === segment.slug,
      );
      homouSegmentId = matched ? (readNonEmptyString(matched, "id") ?? null) : null;
    }
  }

  if (homouSegmentId) {
    const patchRes = await bridge.updateSegment(homouSegmentId, {
      ...(projectId ? { projectId } : {}),
      ...(pipelineId ? { pipelineId } : {}),
      name: segment.name,
      status: segment.status,
      ignoredReason: segment.ignored_reason,
      icpSummary,
      disqualifiers,
      demandScore: segment.demand_score,
      aeoScore: segment.aeo_score,
      notes,
    });
    if (patchRes.ok) {
      upsertEntityLink(ctx.db, {
        workspaceId: ws.id,
        localKind: "segment",
        localKey: segment.slug,
        homouTable: "segments",
        homouId: homouSegmentId,
        metadata: { slug: segment.slug, segment_id: segment.id, status: segment.status },
        nowMs,
      });
      return { mirrored: true, homouSegmentId };
    }
  }

  const createRes = await bridge.createSegment({
    ...(projectId ? { projectId } : {}),
    ...(pipelineId ? { pipelineId } : {}),
    slug: segment.slug,
    name: segment.name,
    status: segment.status,
    ignoredReason: segment.ignored_reason,
    icpSummary,
    disqualifiers,
    demandScore: segment.demand_score,
    aeoScore: segment.aeo_score,
    notes,
  });
  if (!createRes.ok) {
    return { mirrored: false, homouSegmentId };
  }
  const createdId = isJsonObject(createRes.data) ? (readNonEmptyString(createRes.data, "id") ?? homouSegmentId) : homouSegmentId;
  if (createdId) {
    upsertEntityLink(ctx.db, {
      workspaceId: ws.id,
      localKind: "segment",
      localKey: segment.slug,
      homouTable: "segments",
      homouId: createdId,
      metadata: { slug: segment.slug, segment_id: segment.id, status: segment.status },
      nowMs,
    });
  }
  return { mirrored: true, homouSegmentId: createdId };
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
    const pipelineSlug = readNonEmptyString(args, "pipeline_slug") ?? "default";
    const verdict = readNonEmptyString(args, "verdict") ?? "test_first";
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
      const updated = queryOne<SegmentRow>(ctx.db, "SELECT * FROM segments WHERE id = ?", existing.id);
      recordOutboxOp(ctx, ws.id, "patch", "segments", existing.id, { slug, name, status: nextStatus, verdict });
      const mirrored = updated ? await mirrorSegmentToHomou(ctx, ws, args, updated, nowMs) : { mirrored: false, homouSegmentId: null };
      return okResponse("gtm_markets", op, {
        segment: updated,
        eligibleForOutreach: marketEligibleForOutreach(nextStatus),
        homouMirrored: mirrored.mirrored,
        homouSegmentId: mirrored.homouSegmentId,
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
        pipelineSlug,
        slug,
        name,
        status,
        ignoredReason,
        verdict,
        JSON.stringify(icpObj),
        JSON.stringify(experiment),
        JSON.stringify(repeatQueries),
        demandScore,
        aeoScore,
        ctx.actorId,
        nowMs,
      );
    const created = queryOne<SegmentRow>(ctx.db, "SELECT * FROM segments WHERE id = ?", id);
    recordOutboxOp(ctx, ws.id, "patch", "segments", id, { slug, name, status, verdict });
    const mirrored = created ? await mirrorSegmentToHomou(ctx, ws, args, created, nowMs) : { mirrored: false, homouSegmentId: null };
    return okResponse("gtm_markets", op, {
      segment: created,
      eligibleForOutreach: marketEligibleForOutreach(status),
      homouMirrored: mirrored.mirrored,
      homouSegmentId: mirrored.homouSegmentId,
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
    const updated = queryOne<SegmentRow>(ctx.db, "SELECT * FROM segments WHERE id = ?", existing.id);
    recordOutboxOp(ctx, ws.id, "patch", "segments", existing.id, { status, ignored_reason: ignoredReason });
    const mirrored = updated ? await mirrorSegmentToHomou(ctx, ws, args, updated, nowMs) : { mirrored: false, homouSegmentId: null };
    return okResponse("gtm_markets", op, {
      segment: updated,
      eligibleForOutreach: marketEligibleForOutreach(status),
      homouMirrored: mirrored.mirrored,
      homouSegmentId: mirrored.homouSegmentId,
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
    const updated = queryOne<SegmentRow>(ctx.db, "SELECT * FROM segments WHERE id = ?", seg.id);
    recordOutboxOp(ctx, ws.id, "patch", "segments", seg.id, { demand_score: demandScore, aeo_score: aeoScore, verdict });
    return okResponse("gtm_markets", op, { segment: updated });
  }

  if (op === "claim.upsert") {
    const code = readNonEmptyString(args, "code");
    const text = readNonEmptyString(args, "text");
    const polarity = readNonEmptyString(args, "polarity") ?? "say";
    if (!code || !text) {
      return errResponse("gtm_markets", op, "claim.upsert requires code and text");
    }
    const category = readNonEmptyString(args, "category") ?? "product";
    const status = readNonEmptyString(args, "status") ?? "verified";
    const patternRegex = readString(args, "pattern_regex") ?? null;
    const sourceUrl = readString(args, "source_url") ?? null;
    const evidenceGrade = readNonEmptyString(args, "evidence_grade") ?? "B";
    const requiresReview = readNonEmptyString(args, "requires_review") ?? "none";
    const expiresAt = readNumber(args, "expires_at") ?? null;

    const existing = queryOne<ClaimRow>(
      ctx.db,
      "SELECT * FROM claims WHERE workspace_id = ? AND code = ?",
      ws.id,
      code,
    );
    if (existing) {
      ctx.db
        .prepare(
          `UPDATE claims
           SET polarity = ?, category = ?, status = ?, text = ?, pattern_regex = ?, source_url = ?,
               evidence_grade = ?, requires_review = ?, expires_at = ?, updated_at = ?, deleted_at = NULL
           WHERE id = ?`,
        )
        .run(
          polarity,
          category,
          status,
          text,
          patternRegex,
          sourceUrl,
          evidenceGrade,
          requiresReview,
          expiresAt,
          nowMs,
          existing.id,
        );
      const updated = queryOne<ClaimRow>(ctx.db, "SELECT * FROM claims WHERE id = ?", existing.id);
      recordOutboxOp(ctx, ws.id, "patch", "claims", existing.id, { code, polarity, text });
      return okResponse("gtm_markets", op, { claim: updated });
    }

    const id = createUlid(nowMs);
    ctx.db
      .prepare(
        `INSERT INTO claims (
          id, workspace_id, code, polarity, category, status, text, pattern_regex, source_url,
          evidence_grade, requires_review, expires_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        ws.id,
        code,
        polarity,
        category,
        status,
        text,
        patternRegex,
        sourceUrl,
        evidenceGrade,
        requiresReview,
        expiresAt,
        nowMs,
      );
    const created = queryOne<ClaimRow>(ctx.db, "SELECT * FROM claims WHERE id = ?", id);
    recordOutboxOp(ctx, ws.id, "patch", "claims", id, { code, polarity, text });
    return okResponse("gtm_markets", op, { claim: created });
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
    recordOutboxOp(ctx, ws.id, "patch", "claims", existing.id, { deleted_at: nowMs });
    return okResponse("gtm_markets", op, { deleted: true, id: existing.id, code: existing.code });
  }

  if (op === "scoreboard.set") {
    const brief = parseJsonObject(ws.brief_json);
    const metrics = readObject(args, "scoreboard");
    const nextBrief = { ...brief, scoreboard: metrics };
    ctx.db
      .prepare("UPDATE workspaces SET brief_json = ?, updated_at = ? WHERE id = ?")
      .run(JSON.stringify(nextBrief), nowMs, ws.id);
    recordOutboxOp(ctx, ws.id, "patch", "workspaces", ws.id, { brief_json: JSON.stringify(nextBrief) });
    return okResponse("gtm_markets", op, { scoreboard: metrics });
  }

  if (op === "scoreboard.get") {
    const brief = parseJsonObject(ws.brief_json);
    return okResponse("gtm_markets", op, { scoreboard: readObject(brief, "scoreboard") });
  }

  return errResponse("gtm_markets", op, `Unsupported gtm_markets op "${op}"`);
}
