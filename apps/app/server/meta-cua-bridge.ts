import type { ServerResponse } from "node:http";
import {
  type ConsoleMutationResponse,
  type MetaCity,
  type MetaCuaSnapshot,
  type MetaDoor,
  type MetaHandoffLinkResponse,
  type MetaTriageMutationResponse,
} from "../src/console/types.ts";
import { ID_PATTERN, SHA256_PATTERN, isRecord, optStr, readWorkspaceMeta } from "./ledger-reader.ts";
import {
  META_CITIES,
  META_DOORS,
  parseMetaHandoffLinkPreview,
  readMetaCuaSnapshot,
  readMetaTriageRecord,
} from "./meta-cua-reader.ts";
import { readOperator, unnamed } from "./operator.ts";
import { changed } from "./pipeline-records.ts";

const PLATFORM_PATTERN = /^[a-z][a-z0-9_-]{0,31}$/u;
const TAG_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9 _-]{0,47}$/u;
const LABEL_PATTERN = /^[^\p{Cc}]{1,320}$/u;

export interface MetaBridgeErrorFactory {
  (status: number, message: string): Error;
}

export interface MetaBridgeContext {
  dbPath: string;
  operator?: string;
  skillsDir?: string;
  dbArgs: (simulated: boolean) => string[];
  runEngine: (args: readonly string[]) => Promise<unknown>;
  enqueueMutation: <T>(work: () => Promise<T>) => Promise<T>;
  buildMutationResult: (action: string, productId: string) => Promise<ConsoleMutationResponse>;
  sendJson: (res: ServerResponse, status: number, payload: unknown) => void;
  makeError: MetaBridgeErrorFactory;
}

function validateId(value: string, name: string, makeError: MetaBridgeErrorFactory): string {
  if (!ID_PATTERN.test(value)) throw makeError(400, `Invalid ${name}`);
  return value;
}

function decodeSegment(raw: string | undefined, name: string, makeError: MetaBridgeErrorFactory): string {
  try {
    return validateId(decodeURIComponent(raw ?? ""), name, makeError);
  } catch (error) {
    if (error instanceof Error && "status" in error) throw error;
    throw makeError(400, `Invalid ${name}`);
  }
}

function validateFingerprint(value: unknown, makeError: MetaBridgeErrorFactory): string {
  if (typeof value !== "string" || !SHA256_PATTERN.test(value)) {
    throw makeError(400, "Exact 64-character SHA-256 draftFingerprint is required");
  }
  return value;
}

function validateLabel(value: unknown, name: string, makeError: MetaBridgeErrorFactory): string {
  if (typeof value !== "string") throw makeError(400, `${name} is required`);
  const trimmed = value.trim();
  if (!trimmed || !LABEL_PATTERN.test(trimmed)) throw makeError(400, `Invalid ${name}`);
  return trimmed;
}

function validateDoor(value: unknown, makeError: MetaBridgeErrorFactory): MetaDoor {
  if (typeof value === "string" && (META_DOORS as readonly string[]).includes(value)) {
    return value as MetaDoor;
  }
  throw makeError(400, "door must be one of ntwrk, friendship, love, career");
}

function validateCity(value: unknown, makeError: MetaBridgeErrorFactory): MetaCity {
  if (typeof value === "string" && (META_CITIES as readonly string[]).includes(value)) {
    return value as MetaCity;
  }
  throw makeError(400, "city must be one of nyc, sf, la, chicago, miami");
}

function validatePlatform(value: unknown, makeError: MetaBridgeErrorFactory): string {
  if (typeof value !== "string") throw makeError(400, "platform is required");
  const clean = value.trim().toLowerCase();
  if (!PLATFORM_PATTERN.test(clean)) throw makeError(400, "Invalid platform");
  return clean;
}

function defaultCampaignId(productId: string, door: MetaDoor, city: MetaCity): string {
  const prefix = productId.slice(0, 64).replace(/[^a-zA-Z0-9._-]/gu, "-");
  const candidate = `${prefix}-${door}-${city}`;
  return ID_PATTERN.test(candidate) ? candidate : `meta-${door}-${city}`;
}

export async function loadConsoleDetail(
  ctx: Pick<MetaBridgeContext, "dbPath" | "skillsDir" | "dbArgs" | "runEngine" | "makeError">,
  productId: string,
  simulated: boolean,
) {
  const result = await ctx.runEngine([
    ...ctx.dbArgs(simulated), "meta-network", productId,
    JSON.stringify({ op: "console-detail", campaignId: defaultCampaignId(productId, "ntwrk", "nyc") }),
  ]);
  if (!isRecord(result) || result.op !== "console-detail" || result.productId !== productId ||
    !isRecord(result.status) || !Array.isArray(result.plan)) {
    throw ctx.makeError(502, "Invalid product detail from engine");
  }
  const metaCua = readMetaCuaSnapshot(ctx.dbPath, productId, {
    skillsDir: ctx.skillsDir,
    engineProfiles: result.profiles,
    defaultHandoffPreview: parseMetaHandoffLinkPreview(result.link),
  });
  return { status: result.status, plan: result.plan, metaCua };
}

async function loadProductMetaCua(
  ctx: Pick<MetaBridgeContext, "dbPath" | "skillsDir" | "dbArgs" | "runEngine">,
  productId: string,
  simulated: boolean,
): Promise<MetaCuaSnapshot> {
  const baseArgs = ctx.dbArgs(simulated);
  const campaignId = defaultCampaignId(productId, "ntwrk", "nyc");
  const [engineProfiles, handoffRaw] = await Promise.all([
    ctx
      .runEngine([...baseArgs, "cua-runner", productId, JSON.stringify({ op: "profiles" })])
      .catch(() => null),
    ctx
      .runEngine([
        ...baseArgs,
        "meta-network",
        productId,
        JSON.stringify({
          op: "handoff-link",
          platform: "x",
          city: "nyc",
          door: "ntwrk",
          campaignId,
        }),
      ])
      .catch(() => null),
  ]);
  const defaultHandoffPreview = parseMetaHandoffLinkPreview(handoffRaw);
  return readMetaCuaSnapshot(ctx.dbPath, productId, {
    skillsDir: ctx.skillsDir,
    engineProfiles,
    defaultHandoffPreview,
  });
}

export async function handleMetaGetRoute(
  ctx: MetaBridgeContext,
  pathname: string,
  res: ServerResponse,
): Promise<boolean> {
  const match = /^\/api\/console\/products\/([^/]+)\/meta$/u.exec(pathname);
  if (!match) return false;
  const productId = decodeSegment(match[1], "product ID", ctx.makeError);
  const meta = readWorkspaceMeta(ctx.dbPath);
  if (!meta.productIds.includes(productId)) {
    throw ctx.makeError(404, `Unknown product: ${productId}`);
  }
  const snapshot = await loadProductMetaCua(ctx, productId, meta.mode.simulated);
  ctx.sendJson(res, 200, snapshot);
  return true;
}

async function handleTriageApprove(
  ctx: MetaBridgeContext,
  productId: string,
  triageId: string,
  body: Record<string, unknown>,
  res: ServerResponse,
): Promise<boolean> {
  const draftFingerprint = validateFingerprint(body.draftFingerprint, ctx.makeError);
  const reviewer = readOperator(ctx);
  if (!reviewer) throw ctx.makeError(409, unnamed);
  const createAction = body.createAction === true;
  const accountId = createAction
    ? validateId(typeof body.accountId === "string" ? body.accountId.trim() : "", "accountId", ctx.makeError)
    : undefined;

  const response: MetaTriageMutationResponse = await ctx.enqueueMutation(async () => {
    const stored = readMetaTriageRecord(ctx.dbPath, productId, triageId);
    if (!stored) throw ctx.makeError(404, `Unknown meta triage item: ${triageId}`);
    if (stored.status !== "pending_approval" || !stored.draftFingerprint) {
      throw ctx.makeError(409, changed);
    }
    if (stored.draftFingerprint !== draftFingerprint) {
      throw ctx.makeError(409, changed);
    }
    const meta = readWorkspaceMeta(ctx.dbPath);
    const payload: Record<string, unknown> = {
      op: "triage-approve",
      triageId,
      draftFingerprint,
      reviewer,
      ...(createAction && accountId ? { createAction: true, accountId } : {}),
    };
    const rawResult = await ctx.runEngine([
      ...ctx.dbArgs(meta.mode.simulated),
      "meta-network",
      productId,
      JSON.stringify(payload),
    ]);
    const createdActionId = isRecord(rawResult) ? optStr(rawResult.actionId) : null;
    const base = await ctx.buildMutationResult("triage-approve", productId);
    return {
      ...base,
      triageId,
      autoSend: false,
      createdActionId,
    };
  });

  ctx.sendJson(res, 200, response);
  return true;
}

async function handleTriageDismiss(
  ctx: MetaBridgeContext,
  productId: string,
  triageId: string,
  body: Record<string, unknown>,
  res: ServerResponse,
): Promise<boolean> {
  const expectedFingerprint = validateFingerprint(body.draftFingerprint, ctx.makeError);
  const suppressAuthor = body.suppressAuthor === true;
  const reviewer = readOperator(ctx) ?? (suppressAuthor ? "local-operator" : undefined);
  if (!reviewer) throw ctx.makeError(409, unnamed);
  const reason =
    typeof body.reason === "string" && body.reason.trim().length > 0
      ? validateLabel(body.reason, "reason", ctx.makeError)
      : undefined;

  const response: MetaTriageMutationResponse = await ctx.enqueueMutation(async () => {
    const stored = readMetaTriageRecord(ctx.dbPath, productId, triageId);
    if (!stored) throw ctx.makeError(404, `Unknown meta triage item: ${triageId}`);
    if (stored.status !== "pending_approval" || !stored.draftFingerprint) {
      throw ctx.makeError(409, changed);
    }
    if (stored.draftFingerprint !== expectedFingerprint) {
      throw ctx.makeError(409, changed);
    }
    const meta = readWorkspaceMeta(ctx.dbPath);
    const payload: Record<string, unknown> = {
      op: "triage-dismiss",
      triageId,
      draftFingerprint: expectedFingerprint,
      reviewer,
      ...(reason ? { reason } : {}),
      ...(suppressAuthor ? { suppressAuthor: true } : {}),
    };
    await ctx.runEngine([
      ...ctx.dbArgs(meta.mode.simulated),
      "meta-network",
      productId,
      JSON.stringify(payload),
    ]);
    const base = await ctx.buildMutationResult("triage-dismiss", productId);
    return {
      ...base,
      triageId,
      autoSend: false,
      suppressed: suppressAuthor,
    };
  });

  ctx.sendJson(res, 200, response);
  return true;
}

async function handleHandoffLinkPost(
  ctx: MetaBridgeContext,
  productId: string,
  body: Record<string, unknown>,
  res: ServerResponse,
): Promise<boolean> {
  const meta = readWorkspaceMeta(ctx.dbPath);
  if (!meta.productIds.includes(productId)) {
    throw ctx.makeError(404, `Unknown product: ${productId}`);
  }
  const door = validateDoor(body.door, ctx.makeError);
  const city = validateCity(body.city, ctx.makeError);
  const platform = validatePlatform(body.platform, ctx.makeError);
  const rawCampaign = typeof body.campaignId === "string" && body.campaignId.trim().length > 0
    ? validateId(body.campaignId.trim(), "campaignId", ctx.makeError)
    : defaultCampaignId(productId, door, city);
  let contextHint: string | undefined;
  if (typeof body.contextHint === "string" && body.contextHint.trim().length > 0) {
    const trimmed = body.contextHint.trim();
    if (!TAG_PATTERN.test(trimmed)) {
      throw ctx.makeError(400, "contextHint must be a short zero-PII tag (letters, numbers, spaces, _ or -)");
    }
    contextHint = trimmed;
  }

  const rawResult = await ctx.runEngine([
    ...ctx.dbArgs(meta.mode.simulated),
    "meta-network",
    productId,
    JSON.stringify({
      op: "handoff-link",
      platform,
      city,
      door,
      campaignId: rawCampaign,
      ...(contextHint ? { contextHint } : {}),
    }),
  ]);
  const link = parseMetaHandoffLinkPreview(rawResult);
  if (!link) throw ctx.makeError(500, "Engine returned invalid handoff link payload");
  const payload: MetaHandoffLinkResponse = {
    ok: true,
    autoSend: false,
    productId,
    link,
  };
  ctx.sendJson(res, 200, payload);
  return true;
}

export async function handleMetaPostRoute(
  ctx: MetaBridgeContext,
  pathname: string,
  body: Record<string, unknown>,
  res: ServerResponse,
): Promise<boolean> {
  const approveMatch = /^\/api\/console\/products\/([^/]+)\/meta\/triage\/([^/]+)\/approve$/u.exec(pathname);
  if (approveMatch) {
    const productId = decodeSegment(approveMatch[1], "product ID", ctx.makeError);
    const triageId = decodeSegment(approveMatch[2], "triage ID", ctx.makeError);
    return handleTriageApprove(ctx, productId, triageId, body, res);
  }
  const dismissMatch = /^\/api\/console\/products\/([^/]+)\/meta\/triage\/([^/]+)\/dismiss$/u.exec(pathname);
  if (dismissMatch) {
    const productId = decodeSegment(dismissMatch[1], "product ID", ctx.makeError);
    const triageId = decodeSegment(dismissMatch[2], "triage ID", ctx.makeError);
    return handleTriageDismiss(ctx, productId, triageId, body, res);
  }
  const handoffMatch = /^\/api\/console\/products\/([^/]+)\/meta\/handoff-link$/u.exec(pathname);
  if (handoffMatch) {
    const productId = decodeSegment(handoffMatch[1], "product ID", ctx.makeError);
    return handleHandoffLinkPost(ctx, productId, body, res);
  }
  return false;
}
