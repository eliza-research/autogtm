// spec/engine/index.md, "Story: Produce and track marketing videos"
// spec/engine/marketingPolicy.md, "Story: Enforce brand isolation, video QA gates, BD kit verification, bandit reallocation bounds, and k-anonymous demand reporting"
import { createHash } from "node:crypto";
import { closeSync, constants, fstatSync, openSync, readFileSync } from "node:fs";
import { Schema as S } from "effect";
import { canTransitionVideoStage } from "../gen/engine__marketingPolicy.ts";
import type { Workspace } from "./engine.ts";
import { parse, requireThat } from "./ledger.ts";
import { id, label, text, type Action, type Tables } from "./records.ts";

type Creative = ReturnType<Tables["creative"]["get"]>;
type Packet = Action["packet"];
const registration = S.Struct({ id, path: label, description: label });
const review = S.Struct({
  id, stage: S.Literals(["VideoScript", "VideoVoiceRender", "VideoQa", "VideoPublished", "VideoMeasured", "VideoKilled"]),
  evidence: text, safetyLintPass: S.optionalKey(S.Boolean), qaApproved: S.optionalKey(S.Boolean),
});

function readMedia(path: string) {
  const file = openSync(path, constants.O_RDONLY | constants.O_NONBLOCK);
  try {
    const info = fstatSync(file);
    requireThat(info.isFile() && info.size > 0 && info.size <= 128 * 1024 * 1024, "Expected a local media file under 128 MiB");
    const bytes = readFileSync(file);
    requireThat(bytes.length === info.size, "Media changed during read");
    return bytes;
  } finally { closeSync(file); }
}

export function media(path: string) {
  const bytes = readMedia(path);
  const digest = createHash("sha256").update(bytes).digest("hex");
  const format = bytes.toString("latin1", 4, 8) === "ftyp" ? "video/mp4" :
    bytes.toString("hex", 0, 8) === "89504e470d0a1a0a" ? "image/png" :
    bytes.toString("hex", 0, 3) === "ffd8ff" ? "image/jpeg" :
    bytes.toString("hex", 0, 4) === "1a45dfa3" ? "video/webm" : undefined;
  requireThat(format, "Unrecognized media signature");
  return { format, digest, bytes };
}

export function registerAsset(workspace: Workspace, productId: string, input: unknown, verify?: (digest: string) => void) {
  const { id: key, path, description } = parse(registration, input);
  const { digest, format } = media(path);
  const tables = workspace.tables(productId);
  return workspace.store.transaction(() => {
    verify?.(digest);
    const prior = tables.media.find(key);
    requireThat(!tables.creative.find(key) && (!prior || (prior.digest === digest && prior.format === format &&
      prior.description === description)), "Use a new ID for each creative revision");
    const owner = tables.assetOwners.find(digest);
    requireThat(!owner || owner.productId === productId, "Creative belongs to another product");
    requireThat(!owner, "Identical media can only use the original asset ID");
    for (const { brief } of tables.products.list()) {
      const duplicate = workspace.tables(brief.id).media.list().some(row =>
        row.digest === digest && (brief.id !== productId || row.id !== key));
      requireThat(!duplicate, "Media already registered in this workspace");
    }
    const created = workspace.now();
    tables.assetOwners.put(digest, { productId, assetId: key }, created, "creative source claimed");
    tables.creative.put(key, { id: key, productId, digest, stage: format.startsWith("video/") ? "VideoTrend" : "VideoQa",
      safetyLintPass: false, qaApproved: false, updated: created }, created, "creative awaiting review");
    return prior ?? tables.media.put(key, { id: key, digest, format, description, created }, created, "creative fingerprinted");
  });
}

function owned(tables: Tables, key: string) {
  const asset = tables.media.get(key);
  const row = tables.creative.get(key);
  const owner = tables.assetOwners.get(asset.digest);
  requireThat(asset.id === key && row.id === key && owner.assetId === key && owner.productId === row.productId &&
    row.digest === asset.digest, "Creative source or product changed");
  return { row, video: asset.format.startsWith("video/") };
}

export function reviewAsset(tables: Tables, input: unknown, at: number) {
  const { id: key, stage, evidence, safetyLintPass, qaApproved } = parse(review, input);
  const { row, video } = owned(tables, key);
  requireThat(row.stage !== "VideoKilled", "Killed creative is terminal");
  const next = { ...row, stage, evidence, updated: at };
  if (stage === row.stage && (safetyLintPass === false || qaApproved === false)) {
    return tables.creative.put(key, { ...next, qaApproved: false,
      ...(qaApproved === false ? { qaEvidence: evidence } : {}),
      ...(safetyLintPass === false ? { safetyLintPass: false, lintEvidence: evidence } : {}) }, at, "creative approval revoked");
  }
  requireThat(stage !== "VideoPublished" && stage !== "VideoMeasured", "Publication and measurement require a receipt");
  requireThat(video || stage === "VideoQa" || stage === "VideoKilled", "Image review does not include video production");
  const qaUpdate = stage === "VideoQa" && row.stage === stage && (qaApproved === true || (!video && safetyLintPass === true));
  requireThat(qaUpdate ||
    canTransitionVideoStage(row.stage, stage, safetyLintPass === true, qaApproved === true), "Invalid video stage or failed safety lint");
  if (stage === "VideoKilled") {
    return tables.creative.put(key, { ...next, qaApproved: false }, at, "creative killed");
  }
  if (stage === "VideoQa") {
    const passed = video ? row.safetyLintPass && safetyLintPass !== false : safetyLintPass ?? row.safetyLintPass;
    requireThat(!qaApproved || passed, "QA approval requires passing safety lint");
    return tables.creative.put(key, { ...next, safetyLintPass: passed, qaApproved: qaApproved === true,
      ...((!video && safetyLintPass !== undefined) || safetyLintPass === false ? { lintEvidence: evidence } : {}),
      ...(qaApproved !== undefined ? { qaEvidence: evidence } : {}) }, at, "creative QA reviewed");
  }
  requireThat(!qaApproved && (stage === "VideoVoiceRender" || !safetyLintPass), "Review lint and QA at the required stages");
  return tables.creative.put(key, { id: key, productId: row.productId, digest: row.digest, stage, evidence, updated: at,
    safetyLintPass: stage === "VideoVoiceRender", qaApproved: false,
    ...(stage === "VideoVoiceRender" ? { lintEvidence: evidence } : {}) }, at, stage);
}

function bound(tables: Tables, packet: Packet) {
  if (!packet.asset) {
    requireThat(!packet.assetHash, "Missing creative ID");
    return;
  }
  const asset = owned(tables, packet.asset);
  requireThat(asset.row.productId === packet.productId && asset.row.digest === packet.assetHash, "Creative or product changed");
  return asset;
}

function approved(row: Creative) {
  return row.safetyLintPass && row.qaApproved && !!row.lintEvidence && !!row.qaEvidence;
}

export function checkAsset(tables: Tables, packet: Packet): void {
  const asset = bound(tables, packet);
  if (packet.kind === "post" && (packet.channel === "youtube" || packet.channel === "tiktok")) {
    requireThat(asset?.video, "Provide the reviewed video asset");
  }
  if (!asset) return;
  const { row } = asset;
  requireThat(row.stage !== "VideoKilled", "Killed creative is terminal");
  requireThat(approved(row) && (row.stage === "VideoPublished" || row.stage === "VideoMeasured" ||
    canTransitionVideoStage(row.stage, "VideoPublished", row.safetyLintPass, row.qaApproved)),
  "Creative requires passing safety lint and explicit QA approval");
}

function advance(tables: Tables, packet: Packet, stage: "VideoPublished" | "VideoMeasured", at: number) {
  if (!["post", "ad", "submit", "edit"].includes(packet.kind)) return;
  const row = bound(tables, packet)?.row;
  if (!row || !approved(row) || !canTransitionVideoStage(row.stage, stage, row.safetyLintPass, row.qaApproved)) return;
  tables.creative.put(row.id, { ...row, stage, updated: at }, at, stage);
}

export function publishedAsset(tables: Tables, packet: Packet, at: number) {
  advance(tables, packet, "VideoPublished", at);
}

export function measuredAsset(tables: Tables, packet: Packet, at: number) {
  advance(tables, packet, "VideoMeasured", at);
}
