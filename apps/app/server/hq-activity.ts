import type { ServerResponse } from "node:http";
import { DatabaseSync } from "node:sqlite";
import { Schema as S } from "effect";
import {
  type ActivityAccountType,
  type ActivityChannel,
  type ActivityDirection,
  type ActivitySource,
  type ActivityStatus,
  type LiveActivityItem,
  type LiveActivityListResponse,
  type LiveActivityMetrics,
  type LiveActivityMutationResponse,
  type LiveActivitySummary,
  type StaleActivityChannel,
} from "../src/console/gojiberry-types.ts";
import { type HqBridgeContext } from "./gojiberry-bridge.ts";
import { assertNoApiSecrets, readAccountRosterFromDb } from "./hq-roster.ts";
import { ID_PATTERN, isRecord, num, str } from "./ledger-reader.ts";

const ACTIVITY_CHANNELS: readonly ActivityChannel[] = [
  "email",
  "x",
  "discord",
  "telegram",
  "imessage",
  "linkedin",
  "reddit",
  "github",
];

const ACTIVITY_ACCOUNT_TYPES: readonly ActivityAccountType[] = [
  "personal_gmail",
  "proton_mail",
  "google_workspace",
  "domain_email",
  "social",
];

const ACTIVITY_DIRECTIONS: readonly ActivityDirection[] = ["inbound", "outbound", "published"];

const ACTIVITY_STATUSES: readonly ActivityStatus[] = [
  "sent",
  "received",
  "published",
  "replied",
  "needs_reply",
  "draft",
];

const ACTIVITY_SOURCES: readonly ActivitySource[] = ["chrome-live-sync", "cli", "manual"];

const CHANNEL_SET = new Set<string>(ACTIVITY_CHANNELS);
const ACCOUNT_TYPE_SET = new Set<string>(ACTIVITY_ACCOUNT_TYPES);
const DIRECTION_SET = new Set<string>(ACTIVITY_DIRECTIONS);
const STATUS_SET = new Set<string>(ACTIVITY_STATUSES);
const SOURCE_SET = new Set<string>(ACTIVITY_SOURCES);
const LABEL_PATTERN = /^[^\p{Cc}]{1,320}$/u;

const metricsSchema = S.Struct({
  views: S.optionalKey(S.Int),
  likes: S.optionalKey(S.Int),
  reposts: S.optionalKey(S.Int),
  replies: S.optionalKey(S.Int),
  bookmarks: S.optionalKey(S.Int),
});

const decodeActivityDoc = S.decodeUnknownOption(S.Struct({
  id: S.NonEmptyString,
  projectId: S.NonEmptyString,
  channel: S.Literals(ACTIVITY_CHANNELS),
  accountLabel: S.NonEmptyString,
  accountType: S.Literals(ACTIVITY_ACCOUNT_TYPES),
  direction: S.Literals(ACTIVITY_DIRECTIONS),
  status: S.Literals(ACTIVITY_STATUSES),
  externalKey: S.NonEmptyString,
  fromAddr: S.NonEmptyString,
  toAddr: S.NullOr(S.String),
  subject: S.NullOr(S.String),
  bodyPreview: S.NonEmptyString,
  permalink: S.NullOr(S.String),
  metrics: S.NullOr(metricsSchema),
  occurredAt: S.Int,
  syncedAt: S.Int,
  source: S.Literals(ACTIVITY_SOURCES),
  updatedAt: S.Int,
}));

function isSafeHttpPermalink(raw: string): boolean {
  if (raw.length > 2048 || /[\p{Cc}\s]/u.test(raw)) return false;
  try {
    const parsed = new URL(raw);
    return (parsed.protocol === "https:" || parsed.protocol === "http:") && parsed.hostname.length > 0;
  } catch {
    return false;
  }
}

const ACTIVITY_STALE_THRESHOLD_MS = 6 * 3_600_000;

function mapAccountPlatformToActivityChannel(platform: string): ActivityChannel | null {
  const p = platform.trim().toLowerCase();
  if (p === "email" || p === "gmail" || p === "proton" || p === "protonmail" || p === "proton_mail" || p === "google_workspace") {
    return "email";
  }
  if (p === "x" || p === "twitter") return "x";
  if (p === "discord") return "discord";
  if (p === "telegram") return "telegram";
  if (p === "imessage") return "imessage";
  if (p === "linkedin") return "linkedin";
  if (p === "reddit") return "reddit";
  if (p === "github") return "github";
  return null;
}

function expectedChannelsFromDb(dbPath: string, projectId?: string): ActivityChannel[] {
  const channels = new Set<ActivityChannel>();
  for (const entry of readAccountRosterFromDb(dbPath, projectId)) {
    const mapped = mapAccountPlatformToActivityChannel(entry.platform);
    if (mapped) channels.add(mapped);
  }
  return ACTIVITY_CHANNELS.filter((ch) => channels.has(ch));
}

export function computeLiveActivitySummary(
  items: readonly LiveActivityItem[],
  options?: {
    now?: number;
    expectedChannels?: readonly ActivityChannel[];
    staleThresholdMs?: number;
  },
): LiveActivitySummary {
  const byChannel: Record<ActivityChannel, number> = {
    email: 0,
    x: 0,
    discord: 0,
    telegram: 0,
    imessage: 0,
    linkedin: 0,
    reddit: 0,
    github: 0,
  };
  const byAccountType: Record<ActivityAccountType, number> = {
    personal_gmail: 0,
    proton_mail: 0,
    google_workspace: 0,
    domain_email: 0,
    social: 0,
  };
  const byDirection: Record<ActivityDirection, number> = {
    inbound: 0,
    outbound: 0,
    published: 0,
  };
  const byStatus: Record<ActivityStatus, number> = {
    sent: 0,
    received: 0,
    published: 0,
    replied: 0,
    needs_reply: 0,
    draft: 0,
  };
  const latestSyncedByChannel: Record<ActivityChannel, number | null> = {
    email: null,
    x: null,
    discord: null,
    telegram: null,
    imessage: null,
    linkedin: null,
    reddit: null,
    github: null,
  };
  const latestSyncedByAccountType: Record<ActivityAccountType, number | null> = {
    personal_gmail: null,
    proton_mail: null,
    google_workspace: null,
    domain_email: null,
    social: null,
  };
  let latestOccurredAt: number | null = null;
  let latestSyncedAt: number | null = null;

  for (const item of items) {
    byChannel[item.channel] += 1;
    byAccountType[item.accountType] += 1;
    byDirection[item.direction] += 1;
    byStatus[item.status] += 1;
    if (latestOccurredAt === null || item.occurredAt > latestOccurredAt) latestOccurredAt = item.occurredAt;
    if (latestSyncedAt === null || item.syncedAt > latestSyncedAt) latestSyncedAt = item.syncedAt;
    const prevCh = latestSyncedByChannel[item.channel];
    if (prevCh === null || item.syncedAt > prevCh) latestSyncedByChannel[item.channel] = item.syncedAt;
    const prevType = latestSyncedByAccountType[item.accountType];
    if (prevType === null || item.syncedAt > prevType) latestSyncedByAccountType[item.accountType] = item.syncedAt;
  }

  const now = options?.now ?? Date.now();
  const thresholdMs = options?.staleThresholdMs ?? ACTIVITY_STALE_THRESHOLD_MS;
  const expected = new Set<ActivityChannel>(options?.expectedChannels ?? []);
  const staleChannels: StaleActivityChannel[] = [];
  for (const ch of ACTIVITY_CHANNELS) {
    const syncedAt = latestSyncedByChannel[ch];
    if (syncedAt === null) {
      if (expected.has(ch)) {
        staleChannels.push({ channel: ch, latestSyncedAt: null, ageMs: null, reason: "never_synced" });
      }
      continue;
    }
    const ageMs = Math.max(0, now - syncedAt);
    if (ageMs > thresholdMs) {
      staleChannels.push({ channel: ch, latestSyncedAt: syncedAt, ageMs, reason: "stale" });
    }
  }

  return {
    total: items.length,
    byChannel,
    byAccountType,
    byDirection,
    byStatus,
    latestOccurredAt,
    latestSyncedAt,
    latestSyncedByChannel,
    latestSyncedByAccountType,
    staleChannels,
  };
}

function normalizeMetrics(raw: LiveActivityMetrics | null): LiveActivityMetrics | null {
  if (!raw) return null;
  const out: LiveActivityMetrics = {};
  if (raw.views !== undefined) out.views = raw.views;
  if (raw.likes !== undefined) out.likes = raw.likes;
  if (raw.reposts !== undefined) out.reposts = raw.reposts;
  if (raw.replies !== undefined) out.replies = raw.replies;
  if (raw.bookmarks !== undefined) out.bookmarks = raw.bookmarks;
  return Object.keys(out).length > 0 ? out : null;
}

export function readActivityFromDb(dbPath: string, projectId?: string): LiveActivityItem[] {
  const db = new DatabaseSync(dbPath, { readOnly: true, timeout: 5000 });
  try {
    const productIds = projectId
      ? [projectId]
      : db
          .prepare("SELECT key FROM documents WHERE scope='workspace' AND collection='product' ORDER BY key")
          .all()
          .map((row) => str(row.key))
          .filter((key) => ID_PATTERN.test(key));

    const results: LiveActivityItem[] = [];
    for (const pid of productIds) {
      const rows = db
        .prepare("SELECT data FROM documents WHERE scope=? AND collection='gojiberry-live-activity' AND version=1 ORDER BY rowid")
        .all(pid);
      for (const row of rows) {
        if (typeof row.data !== "string") continue;
        try {
          const parsed: unknown = JSON.parse(row.data);
          const decoded = decodeActivityDoc(parsed);
          if (decoded._tag !== "Some" || decoded.value.projectId !== pid) continue;
          assertNoApiSecrets(decoded.value, (_, message) => new Error(message));
          const v = decoded.value;
          const safeLink = v.permalink && isSafeHttpPermalink(v.permalink) ? v.permalink : null;
          results.push({
            id: v.id,
            projectId: v.projectId,
            channel: v.channel,
            accountLabel: v.accountLabel,
            accountType: v.accountType,
            direction: v.direction,
            status: v.status,
            externalKey: v.externalKey,
            fromAddr: v.fromAddr,
            toAddr: v.toAddr,
            subject: v.subject,
            bodyPreview: v.bodyPreview,
            permalink: safeLink,
            metrics: normalizeMetrics(v.metrics),
            occurredAt: v.occurredAt,
            syncedAt: v.syncedAt,
            source: v.source,
            updatedAt: v.updatedAt,
          });
        } catch {
          continue;
        }
      }
    }

    return results.sort(
      (a, b) =>
        b.occurredAt - a.occurredAt ||
        b.syncedAt - a.syncedAt ||
        b.updatedAt - a.updatedAt ||
        a.id.localeCompare(b.id),
    );
  } finally {
    db.close();
  }
}

function validateId(value: unknown, name: string, ctx: HqBridgeContext): string {
  if (typeof value !== "string" || !ID_PATTERN.test(value)) {
    throw ctx.makeError(400, `Invalid ${name}`);
  }
  return value;
}

function validateChannel(value: unknown, ctx: HqBridgeContext): ActivityChannel {
  if (typeof value === "string" && CHANNEL_SET.has(value)) return value as ActivityChannel;
  throw ctx.makeError(400, "channel must be email, x, discord, telegram, imessage, linkedin, reddit, or github");
}

function validateAccountType(value: unknown, ctx: HqBridgeContext): ActivityAccountType {
  if (typeof value === "string" && ACCOUNT_TYPE_SET.has(value)) return value as ActivityAccountType;
  throw ctx.makeError(400, "accountType must be personal_gmail, proton_mail, google_workspace, domain_email, or social");
}

function validateDirection(value: unknown, ctx: HqBridgeContext): ActivityDirection {
  if (typeof value === "string" && DIRECTION_SET.has(value)) return value as ActivityDirection;
  throw ctx.makeError(400, "direction must be inbound, outbound, or published");
}

function validateStatus(value: unknown, ctx: HqBridgeContext): ActivityStatus {
  if (typeof value === "string" && STATUS_SET.has(value)) return value as ActivityStatus;
  throw ctx.makeError(400, "status must be sent, received, published, replied, needs_reply, or draft");
}

function validateSource(value: unknown, ctx: HqBridgeContext): ActivitySource {
  if (typeof value === "string" && SOURCE_SET.has(value)) return value as ActivitySource;
  throw ctx.makeError(400, "source must be chrome-live-sync, cli, or manual");
}

function validateRequiredLabel(value: unknown, name: string, ctx: HqBridgeContext): string {
  if (typeof value !== "string") throw ctx.makeError(400, `${name} is required`);
  const trimmed = value.trim();
  if (!trimmed || !LABEL_PATTERN.test(trimmed)) throw ctx.makeError(400, `Invalid ${name}`);
  return trimmed;
}

function validateOptionalLabel(value: unknown, name: string, ctx: HqBridgeContext): string | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (typeof value !== "string") throw ctx.makeError(400, `Invalid ${name}`);
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (!LABEL_PATTERN.test(trimmed)) throw ctx.makeError(400, `Invalid ${name}`);
  return trimmed;
}

function validateRequiredText(value: unknown, name: string, ctx: HqBridgeContext): string {
  if (typeof value !== "string") throw ctx.makeError(400, `${name} is required`);
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 20000) throw ctx.makeError(400, `Invalid ${name}`);
  return trimmed;
}

function validateOptionalPermalink(value: unknown, ctx: HqBridgeContext): string | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (typeof value !== "string") throw ctx.makeError(400, "Invalid permalink");
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (!isSafeHttpPermalink(trimmed)) {
    throw ctx.makeError(400, "permalink must be a valid http(s) URL (never javascript: or data:)");
  }
  return trimmed;
}

function validateOptionalTimestamp(value: unknown, name: string, ctx: HqBridgeContext): number | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0 || value > 9_000_000_000_000) {
    throw ctx.makeError(400, `Invalid ${name}`);
  }
  return value;
}

function validateOptionalMetrics(value: unknown, ctx: HqBridgeContext): LiveActivityMetrics | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (!isRecord(value)) throw ctx.makeError(400, "metrics must be an object");
  const allowedKeys = new Set(["views", "likes", "reposts", "replies", "bookmarks"]);
  const out: LiveActivityMetrics = {};
  for (const [key, raw] of Object.entries(value)) {
    if (!allowedKeys.has(key)) throw ctx.makeError(400, `Unsupported metrics field: ${key}`);
    if (raw === undefined) continue;
    if (typeof raw !== "number" || !Number.isSafeInteger(raw) || raw < 0) {
      throw ctx.makeError(400, `Invalid metrics.${key}`);
    }
    out[key as keyof LiveActivityMetrics] = raw;
  }
  return Object.keys(out).length > 0 ? out : null;
}

function validateUpsertItem(
  raw: Record<string, unknown>,
  defaultProjectId: string | undefined,
  ctx: HqBridgeContext,
): Record<string, unknown> {
  assertNoApiSecrets(raw, ctx.makeError);
  const rawPid = typeof raw.projectId === "string" && raw.projectId.trim() ? raw.projectId.trim() : defaultProjectId;
  const projectId = validateId(rawPid, "projectId", ctx);
  if (!ctx.productIds.includes(projectId)) {
    throw ctx.makeError(404, `Unknown product: ${projectId}`);
  }
  if (defaultProjectId && raw.projectId !== undefined && projectId !== defaultProjectId) {
    throw ctx.makeError(400, "Conflicting projectId in activity payload");
  }
  const rawId = typeof raw.id === "string" && raw.id.trim().length > 0
    ? validateId(raw.id.trim(), "id", ctx)
    : undefined;
  const channel = validateChannel(raw.channel, ctx);
  const accountLabel = validateRequiredLabel(raw.accountLabel, "accountLabel", ctx);
  const accountType = validateAccountType(raw.accountType, ctx);
  const direction = validateDirection(raw.direction, ctx);
  const status = validateStatus(raw.status, ctx);
  const externalKey = validateRequiredLabel(raw.externalKey, "externalKey", ctx);
  const fromAddr = validateRequiredLabel(raw.fromAddr, "fromAddr", ctx);
  const toAddr = validateOptionalLabel(raw.toAddr, "toAddr", ctx);
  const subject = validateOptionalLabel(raw.subject, "subject", ctx);
  const bodyPreview = validateRequiredText(raw.bodyPreview, "bodyPreview", ctx);
  const permalink = validateOptionalPermalink(raw.permalink, ctx);
  const metrics = validateOptionalMetrics(raw.metrics, ctx);
  const occurredAt = validateOptionalTimestamp(raw.occurredAt, "occurredAt", ctx);
  const syncedAt = validateOptionalTimestamp(raw.syncedAt, "syncedAt", ctx);
  const source = raw.source !== undefined ? validateSource(raw.source, ctx) : undefined;

  return {
    ...(rawId ? { id: rawId } : {}),
    projectId,
    channel,
    accountLabel,
    accountType,
    direction,
    status,
    externalKey,
    fromAddr,
    ...(toAddr !== undefined ? { toAddr } : {}),
    ...(subject !== undefined ? { subject } : {}),
    bodyPreview,
    ...(permalink !== undefined ? { permalink } : {}),
    ...(metrics !== undefined ? { metrics } : {}),
    ...(occurredAt !== undefined ? { occurredAt } : {}),
    ...(syncedAt !== undefined ? { syncedAt } : {}),
    ...(source !== undefined ? { source } : {}),
  };
}

function decodeEngineActivityItem(raw: unknown): LiveActivityItem | null {
  const decoded = decodeActivityDoc(raw);
  if (decoded._tag !== "Some") return null;
  const v = decoded.value;
  return {
    id: v.id,
    projectId: v.projectId,
    channel: v.channel,
    accountLabel: v.accountLabel,
    accountType: v.accountType,
    direction: v.direction,
    status: v.status,
    externalKey: v.externalKey,
    fromAddr: v.fromAddr,
    toAddr: v.toAddr,
    subject: v.subject,
    bodyPreview: v.bodyPreview,
    permalink: v.permalink && isSafeHttpPermalink(v.permalink) ? v.permalink : null,
    metrics: normalizeMetrics(v.metrics),
    occurredAt: v.occurredAt,
    syncedAt: v.syncedAt,
    source: v.source,
    updatedAt: v.updatedAt,
  };
}

const ALLOWED_GET_PARAMS = new Set([
  "projectId",
  "channel",
  "accountType",
  "direction",
  "status",
  "q",
  "query",
  "limit",
]);

export function handleActivityGetRoute(
  ctx: HqBridgeContext,
  pathname: string,
  res: ServerResponse,
): boolean {
  const [routePath, query] = pathname.split("?", 2);
  if (routePath !== "/api/console/activity") return false;

  const params = new URLSearchParams(query);
  const seenKeys = new Set<string>();
  for (const key of params.keys()) {
    if (!ALLOWED_GET_PARAMS.has(key) || seenKeys.has(key)) {
      throw ctx.makeError(400, `Invalid or duplicate query parameter: ${key}`);
    }
    seenKeys.add(key);
  }

  const rawProjectId = params.get("projectId");
  const projectId = rawProjectId ? validateId(rawProjectId, "projectId", ctx) : undefined;
  if (projectId !== undefined && !ctx.productIds.includes(projectId)) {
    throw ctx.makeError(404, `Unknown product: ${projectId}`);
  }

  const rawChannel = params.get("channel");
  const channel = rawChannel ? validateChannel(rawChannel, ctx) : undefined;
  const rawAccountType = params.get("accountType");
  const accountType = rawAccountType ? validateAccountType(rawAccountType, ctx) : undefined;
  const rawDirection = params.get("direction");
  const direction = rawDirection ? validateDirection(rawDirection, ctx) : undefined;
  const rawStatus = params.get("status");
  const status = rawStatus ? validateStatus(rawStatus, ctx) : undefined;
  const search = (params.get("q") ?? params.get("query") ?? "").trim().toLowerCase();
  const rawLimit = params.get("limit");
  let limit: number | undefined;
  if (rawLimit !== null) {
    const parsedLimit = Number(rawLimit);
    if (!Number.isInteger(parsedLimit) || parsedLimit < 1 || parsedLimit > 500) {
      throw ctx.makeError(400, "limit must be an integer between 1 and 500");
    }
    limit = parsedLimit;
  }

  const scoped = readActivityFromDb(ctx.dbPath, projectId);
  let items = scoped.filter((item) => {
    if (channel && item.channel !== channel) return false;
    if (accountType && item.accountType !== accountType) return false;
    if (direction && item.direction !== direction) return false;
    if (status && item.status !== status) return false;
    if (search) {
      const hay = `${item.accountLabel} ${item.accountType} ${item.channel} ${item.fromAddr} ${item.toAddr ?? ""} ${item.subject ?? ""} ${item.bodyPreview} ${item.externalKey}`.toLowerCase();
      if (!hay.includes(search)) return false;
    }
    return true;
  });
  if (limit !== undefined) items = items.slice(0, limit);

  const expectedChannels = expectedChannelsFromDb(ctx.dbPath, projectId);
  const payload: LiveActivityListResponse = {
    ok: true,
    simulated: ctx.simulated,
    armed: false,
    autoSend: false,
    liveSends: 0,
    sends: 0,
    zeroSecretsVerified: true,
    projectId: projectId ?? null,
    summary: computeLiveActivitySummary(scoped, { now: Date.now(), expectedChannels }),
    items,
  };
  ctx.sendJson(res, 200, payload);
  return true;
}

export async function handleActivityPostRoute(
  ctx: HqBridgeContext,
  pathname: string,
  body: Record<string, unknown>,
  res: ServerResponse,
): Promise<boolean> {
  if (pathname !== "/api/console/activity") return false;
  assertNoApiSecrets(body, ctx.makeError);

  const rawOp = body.op;
  const op: "upsert" | "upsert-batch" | "remove" =
    rawOp === "upsert"
      ? "upsert"
      : rawOp === "upsert-batch"
        ? "upsert-batch"
        : rawOp === "remove"
          ? "remove"
          : rawOp === undefined && Array.isArray(body.items)
            ? "upsert-batch"
            : rawOp === undefined && typeof body.externalKey === "string"
              ? "upsert"
              : (() => {
                  throw ctx.makeError(400, "op must be upsert, upsert-batch, or remove");
                })();

  if (op === "remove") {
    const itemId = validateId(body.id, "id", ctx);
    const projectId =
      typeof body.projectId === "string" && body.projectId.trim().length > 0
        ? validateId(body.projectId.trim(), "projectId", ctx)
        : undefined;
    if (projectId && !ctx.productIds.includes(projectId)) {
      throw ctx.makeError(404, `Unknown product: ${projectId}`);
    }
    const result = await ctx.enqueueMutation(projectId, async () => {
      const rawRes = await ctx.runEngine([
        "activity",
        JSON.stringify({ op: "remove", id: itemId, ...(projectId ? { projectId } : {}) }),
      ]);
      const doc = isRecord(rawRes) ? rawRes : {};
      const resolvedProjectId = projectId ?? (typeof doc.projectId === "string" ? doc.projectId : null);
      const items = readActivityFromDb(ctx.dbPath, projectId);
      const expectedChannels = expectedChannelsFromDb(ctx.dbPath, projectId);
      const payload: LiveActivityMutationResponse = {
        ok: true,
        op: "remove",
        simulated: ctx.simulated,
        armed: false,
        autoSend: false,
        liveSends: 0,
        sends: 0,
        zeroSecretsVerified: true,
        projectId: resolvedProjectId,
        removedId: itemId,
        summary: computeLiveActivitySummary(items, { now: Date.now(), expectedChannels }),
        items,
      };
      return payload;
    });
    ctx.sendJson(res, 200, result);
    return true;
  }

  if (op === "upsert-batch") {
    const defaultProjectId =
      typeof body.projectId === "string" && body.projectId.trim().length > 0
        ? validateId(body.projectId.trim(), "projectId", ctx)
        : undefined;
    if (defaultProjectId && !ctx.productIds.includes(defaultProjectId)) {
      throw ctx.makeError(404, `Unknown product: ${defaultProjectId}`);
    }
    if (!Array.isArray(body.items) || body.items.length < 1 || body.items.length > 200) {
      throw ctx.makeError(400, "items must be a non-empty array of 1 to 200 activity records");
    }
    const validatedItems = body.items.map((entry) => {
      if (!isRecord(entry)) throw ctx.makeError(400, "Each batch activity item must be an object");
      return validateUpsertItem(entry, defaultProjectId, ctx);
    });
    const result = await ctx.enqueueMutation(defaultProjectId, async () => {
      const rawRes = await ctx.runEngine([
        "activity",
        JSON.stringify({
          op: "upsert-batch",
          ...(defaultProjectId ? { projectId: defaultProjectId } : {}),
          items: validatedItems,
        }),
      ]);
      const doc = isRecord(rawRes) ? rawRes : {};
      const items = readActivityFromDb(ctx.dbPath, defaultProjectId);
      const expectedChannels = expectedChannelsFromDb(ctx.dbPath, defaultProjectId);
      const payload: LiveActivityMutationResponse = {
        ok: true,
        op: "upsert-batch",
        simulated: ctx.simulated,
        armed: false,
        autoSend: false,
        liveSends: 0,
        sends: 0,
        zeroSecretsVerified: true,
        projectId: defaultProjectId ?? null,
        createdCount: num(doc.createdCount),
        updatedCount: num(doc.updatedCount),
        dedupedCount: num(doc.dedupedCount),
        summary: computeLiveActivitySummary(items, { now: Date.now(), expectedChannels }),
        items,
      };
      return payload;
    });
    ctx.sendJson(res, 200, result);
    return true;
  }

  const validated = validateUpsertItem(body, undefined, ctx);
  const projectId = str(validated.projectId);
  const result = await ctx.enqueueMutation(projectId, async () => {
    const rawRes = await ctx.runEngine([
      "activity",
      JSON.stringify({ op: "upsert", ...validated }),
    ]);
    const doc = isRecord(rawRes) ? rawRes : {};
    const item = decodeEngineActivityItem(doc.item);
    const items = readActivityFromDb(ctx.dbPath, projectId);
    const expectedChannels = expectedChannelsFromDb(ctx.dbPath, projectId);
    const payload: LiveActivityMutationResponse = {
      ok: true,
      op: "upsert",
      simulated: ctx.simulated,
      armed: false,
      autoSend: false,
      liveSends: 0,
      sends: 0,
      zeroSecretsVerified: true,
      projectId,
      item,
      summary: computeLiveActivitySummary(items, { now: Date.now(), expectedChannels }),
      items,
    };
    return payload;
  });
  ctx.sendJson(res, 200, result);
  return true;
}
