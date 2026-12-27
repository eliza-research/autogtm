// spec/engine/index.md, "Story: Enforce outreach safety"
import type { DatabaseSync } from "node:sqlite";
import { isJsonObject, parseJsonObject, readNonEmptyString, readObject, readStringArray } from "../core/json.ts";
import type { JsonObject } from "../core/json.ts";
import type { PipelineDefinition, SegmentRow } from "../core/types.ts";
import { findEntityLink, upsertEntityLink } from "../db/database.ts";
import type { HomouBridge } from "./bridge.ts";

export function splitName(fullName: string): { firstName: string; lastName: string } {
  const [firstName = "", ...rest] = fullName.trim().split(/\s+/);
  return { firstName, lastName: rest.join(" ") };
}

export function contactFromHomou(contact: JsonObject): JsonObject {
  const custom = readObject(contact, "custom");
  return {
    name: contact["name"],
    email: contact["email"],
    phone: contact["phone"],
    title: contact["jobTitle"],
    org_id: contact["companyId"],
    x_handle: custom["gtm_x_handle"],
    linkedin_url: custom["gtm_linkedin_url"],
  };
}

export function extractHomouList(data: unknown, key: "projects" | "pipelines" | "segments"): JsonObject[] {
  const list = isJsonObject(data) ? (data[key] ?? data["items"]) : data;
  return Array.isArray(list) ? list.filter(isJsonObject) : [];
}

export function homouStageId(pipeline: JsonObject | undefined, stage: string): string | undefined {
  const stages = Array.isArray(pipeline?.["stages"]) ? pipeline["stages"].filter(isJsonObject) : [];
  const match = stages.find((item) => readNonEmptyString(item, "name")?.toLowerCase() === stage.toLowerCase());
  return match ? readNonEmptyString(match, "id") : undefined;
}

export async function mirrorPipelines(
  bridge: HomouBridge,
  db: DatabaseSync,
  workspaceId: string,
  projectId: string | undefined,
  pipelines: readonly PipelineDefinition[],
): Promise<Map<string, JsonObject>> {
  const scope = projectId ? { projectId } : {};
  const mirrored = new Map<string, JsonObject>();
  const listed = await bridge.listPipelines(scope);
  if (!listed.ok) return mirrored;
  const existing = extractHomouList(listed.data, "pipelines").filter((item) => {
    const owner = readNonEmptyString(item, "projectId");
    return !projectId || !owner || owner === projectId;
  });
  for (const pipeline of pipelines) {
    const names = [pipeline.name.toLowerCase(), pipeline.slug.toLowerCase()];
    const matched = existing.find((item) => names.includes(readNonEmptyString(item, "name")?.toLowerCase() ?? ""));
    const created = matched
      ? undefined
      : await bridge.createPipeline({ name: pipeline.name, ...scope, stages: pipeline.stages.map((name) => ({ name })) });
    const record = matched ?? (created?.ok ? created.data : undefined);
    const homouId = isJsonObject(record) ? readNonEmptyString(record, "id") : undefined;
    if (!isJsonObject(record) || !homouId) continue;
    mirrored.set(pipeline.slug, record);
    upsertEntityLink(db, {
      workspaceId,
      localKind: "pipeline",
      localKey: pipeline.slug,
      homouTable: "pipelines",
      homouId,
      metadata: { slug: pipeline.slug, name: pipeline.name, ...scope },
    });
  }
  return mirrored;
}

export async function mirrorSegments(
  bridge: HomouBridge,
  db: DatabaseSync,
  workspaceId: string,
  projectId: string | undefined,
  segments: ReadonlyArray<
    Pick<
      SegmentRow,
      "id" | "slug" | "name" | "status" | "ignored_reason" | "pipeline_slug" | "icp_json" | "demand_score" | "aeo_score"
    >
  >,
): Promise<Map<string, string>> {
  const scope = projectId ? { projectId } : {};
  const mirrored = new Map<string, string>();
  const listed = await bridge.listSegments({ ...scope, includeIgnored: true });
  if (!listed.ok) return mirrored;
  const existing = extractHomouList(listed.data, "segments");
  for (const segment of segments) {
    const icp = parseJsonObject(segment.icp_json);
    const pipelineId = findEntityLink(db, workspaceId, "pipeline", segment.pipeline_slug)?.homou_id;
    const fields = {
      ...scope,
      ...(pipelineId ? { pipelineId } : {}),
      slug: segment.slug,
      name: segment.name,
      status: segment.status,
      ignoredReason: segment.ignored_reason,
      icpSummary: readNonEmptyString(icp, "summary") ?? null,
      disqualifiers: readNonEmptyString(icp, "disqualifiers") ?? (readStringArray(icp, "disqualifiers").join("; ") || null),
      demandScore: segment.demand_score,
      aeoScore: segment.aeo_score,
      notes: readNonEmptyString(icp, "notes") ?? null,
    };
    const linkedId = findEntityLink(db, workspaceId, "segment", segment.slug)?.homou_id;
    const matched = existing.find((item) => item["slug"] === segment.slug || (linkedId !== undefined && item["id"] === linkedId));
    const matchedId = matched ? readNonEmptyString(matched, "id") : undefined;
    const saved = matchedId ? await bridge.updateSegment(matchedId, fields) : await bridge.createSegment(fields);
    const homouId = matchedId ?? (isJsonObject(saved.data) ? readNonEmptyString(saved.data, "id") : undefined);
    if (!saved.ok || !homouId) continue;
    mirrored.set(segment.id, homouId);
    upsertEntityLink(db, {
      workspaceId,
      localKind: "segment",
      localKey: segment.slug,
      homouTable: "segments",
      homouId,
      metadata: { slug: segment.slug, segment_id: segment.id, ...scope, ...(pipelineId ? { pipelineId } : {}), status: segment.status },
    });
  }
  return mirrored;
}
