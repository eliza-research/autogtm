import type { ServerResponse } from "node:http";
import { DatabaseSync } from "node:sqlite";
import { Schema as S } from "effect";
import {
  type InboxTriageItem,
  type InboxTriageListResponse,
  type InboxTriageMutationResponse,
  type InboxTriageSummary,
  type TriagePlatform,
  type TriagePriority,
  type TriageStatus,
  type TriageStopFenceHint,
} from "../src/console/gojiberry-types.ts";
import { type SimulationContext } from "./gojiberry-bridge.ts";
import { assertNoApiSecrets } from "./hq-roster.ts";
import { ID_PATTERN, isRecord, num, str } from "./ledger-reader.ts";

const TRIAGE_PLATFORMS: readonly TriagePlatform[] = [
  "email",
  "x",
  "discord",
  "telegram",
  "imessage",
  "linkedin",
  "reddit",
  "github",
];

const TRIAGE_STATUSES: readonly TriageStatus[] = [
  "needs_reply",
  "open",
  "waiting_on_them",
  "hot_update",
  "seen",
  "resolved",
  "closed_stop",
];

const TRIAGE_PRIORITIES: readonly TriagePriority[] = ["urgent", "high", "normal", "low"];

const PLATFORM_SET = new Set<string>(TRIAGE_PLATFORMS);
const STATUS_SET = new Set<string>(TRIAGE_STATUSES);
const PRIORITY_SET = new Set<string>(TRIAGE_PRIORITIES);
const PRIORITY_RANK: Readonly<Record<TriagePriority, number>> = {
  urgent: 0,
  high: 1,
  normal: 2,
  low: 3,
};

const LABEL_PATTERN = /^[^\p{Cc}]{1,320}$/u;
const DOMAIN_RE = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/iu;
const EMAIL_LOCAL_RE = /^[a-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[a-z0-9!#$%&'*+/=?^_`{|}~-]+)*$/iu;

const stopFenceHintSchema = S.Struct({
  kind: S.Literals(["email", "domain"]),
  target: S.NonEmptyString,
  domain: S.NonEmptyString,
  action: S.Literal("suppress_and_fence"),
  note: S.NonEmptyString,
});

const decodeTriageDoc = S.decodeUnknownOption(S.Struct({
  id: S.NonEmptyString,
  projectId: S.NonEmptyString,
  platform: S.Literals(TRIAGE_PLATFORMS),
  threadKey: S.NonEmptyString,
  senderName: S.NonEmptyString,
  senderHandle: S.NonEmptyString,
  subject: S.NonEmptyString,
  snippet: S.NonEmptyString,
  status: S.Literals(TRIAGE_STATUSES),
  priority: S.Literals(TRIAGE_PRIORITIES),
  lastMessageAt: S.Int,
  suggestedReply: S.NullOr(S.String),
  notes: S.NullOr(S.String),
  stopFenceHint: S.optionalKey(S.NullOr(stopFenceHintSchema)),
  replyBucket: S.optionalKey(S.NullOr(S.String)),
  oooResumeHint: S.optionalKey(S.NullOr(S.String)),
  crossChannelPausedDomain: S.optionalKey(S.NullOr(S.String)),
  updatedAt: S.Int,
}));

function buildStopFenceHint(
  status: TriageStatus,
  senderHandle: string,
  projectId: string,
): TriageStopFenceHint | null {
  if (status !== "closed_stop") return null;
  const raw = senderHandle.trim().toLowerCase();
  if (!raw || /\s/u.test(raw)) return null;
  if (raw.includes("@") && !raw.startsWith("@")) {
    const parts = raw.split("@");
    if (parts[1] === "autogtm.local" || parts[1]?.endsWith(".local")) return null;
    if (parts.length === 2 && parts[0] && parts[1] && EMAIL_LOCAL_RE.test(parts[0]) && DOMAIN_RE.test(parts[1])) {
      const target = `${parts[0]}@${parts[1]}`;
      return {
        kind: "email",
        target,
        domain: parts[1],
        action: "suppress_and_fence",
        note: `Sender ${target} marked closed_stop for ${projectId}; external contact suppressed and matching company wave (${parts[1]}) fenced.`,
      };
    }
    return null;
  }
  const domain = raw.replace(/\.+$/u, "");
  if (domain === "autogtm.local" || domain.endsWith(".local")) return null;
  if (!domain.includes("@") && DOMAIN_RE.test(domain)) {
    return {
      kind: "domain",
      target: domain,
      domain,
      action: "suppress_and_fence",
      note: `Domain ${domain} marked closed_stop for ${projectId}; domain suppressed and matching company wave (${domain}) fenced.`,
    };
  }
  return null;
}

export function computeInboxTriageSummary(items: readonly InboxTriageItem[]): InboxTriageSummary {
  const byStatus: Record<TriageStatus, number> = {
    needs_reply: 0,
    open: 0,
    waiting_on_them: 0,
    hot_update: 0,
    seen: 0,
    resolved: 0,
    closed_stop: 0,
  };
  const byPlatform: Record<TriagePlatform, number> = {
    email: 0,
    x: 0,
    discord: 0,
    telegram: 0,
    imessage: 0,
    linkedin: 0,
    reddit: 0,
    github: 0,
  };
  const byPriority: Record<TriagePriority, number> = {
    urgent: 0,
    high: 0,
    normal: 0,
    low: 0,
  };

  for (const item of items) {
    byStatus[item.status] += 1;
    byPlatform[item.platform] += 1;
    byPriority[item.priority] += 1;
  }

  return {
    total: items.length,
    needsReply: byStatus.needs_reply,
    open: byStatus.open,
    hotUpdate: byStatus.hot_update,
    waitingOnThem: byStatus.waiting_on_them,
    seen: byStatus.seen,
    resolved: byStatus.resolved,
    closedStop: byStatus.closed_stop,
    actionable: byStatus.needs_reply + byStatus.open + byStatus.hot_update,
    byStatus,
    byPlatform,
    byPriority,
  };
}

export function readTriageFromDb(dbPath: string, projectId?: string): InboxTriageItem[] {
  const db = new DatabaseSync(dbPath, { readOnly: true, timeout: 5000 });
  try {
    const productIds = projectId
      ? [projectId]
      : db
          .prepare("SELECT key FROM documents WHERE scope='workspace' AND collection='product' ORDER BY key")
          .all()
          .map((row) => str(row.key))
          .filter((key) => ID_PATTERN.test(key));

    const results: InboxTriageItem[] = [];
    for (const pid of productIds) {
      const rows = db
        .prepare("SELECT data FROM documents WHERE scope=? AND collection='gojiberry-inbox-triage' AND version=1 ORDER BY rowid")
        .all(pid);
      for (const row of rows) {
        if (typeof row.data !== "string") continue;
        try {
          const parsed: unknown = JSON.parse(row.data);
          const decoded = decodeTriageDoc(parsed);
          if (decoded._tag !== "Some" || decoded.value.projectId !== pid) continue;
          assertNoApiSecrets(decoded.value, (_, message) => new Error(message));
          const v = decoded.value;
          const stopFenceHint = v.stopFenceHint ?? buildStopFenceHint(v.status, v.senderHandle, v.projectId);
          results.push({
            id: v.id,
            projectId: v.projectId,
            platform: v.platform,
            threadKey: v.threadKey,
            senderName: v.senderName,
            senderHandle: v.senderHandle,
            subject: v.subject,
            snippet: v.snippet,
            status: v.status,
            priority: v.priority,
            lastMessageAt: v.lastMessageAt,
            suggestedReply: v.suggestedReply,
            notes: v.notes,
            stopFenceHint,
            ...(v.replyBucket !== undefined ? { replyBucket: v.replyBucket } : {}),
            ...(v.oooResumeHint !== undefined ? { oooResumeHint: v.oooResumeHint } : {}),
            ...(v.crossChannelPausedDomain !== undefined ? { crossChannelPausedDomain: v.crossChannelPausedDomain } : {}),
            updatedAt: v.updatedAt,
          });
        } catch {
          continue;
        }
      }
    }

    return results.sort(
      (a, b) =>
        b.lastMessageAt - a.lastMessageAt ||
        PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority] ||
        b.updatedAt - a.updatedAt ||
        a.id.localeCompare(b.id),
    );
  } finally {
    db.close();
  }
}

function validateId(value: unknown, name: string, ctx: SimulationContext): string {
  if (typeof value !== "string" || !ID_PATTERN.test(value)) {
    throw ctx.makeError(400, `Invalid ${name}`);
  }
  return value;
}

function validatePlatform(value: unknown, ctx: SimulationContext): TriagePlatform {
  if (typeof value === "string" && PLATFORM_SET.has(value)) return value as TriagePlatform;
  throw ctx.makeError(400, "platform must be email, x, discord, telegram, imessage, linkedin, reddit, or github");
}

function validateStatus(value: unknown, ctx: SimulationContext): TriageStatus {
  if (typeof value === "string" && STATUS_SET.has(value)) return value as TriageStatus;
  throw ctx.makeError(400, "status must be needs_reply, open, waiting_on_them, hot_update, seen, resolved, or closed_stop");
}

function validatePriority(value: unknown, ctx: SimulationContext): TriagePriority {
  if (typeof value === "string" && PRIORITY_SET.has(value)) return value as TriagePriority;
  throw ctx.makeError(400, "priority must be urgent, high, normal, or low");
}

function validateRequiredLabel(value: unknown, name: string, ctx: SimulationContext): string {
  if (typeof value !== "string") throw ctx.makeError(400, `${name} is required`);
  const trimmed = value.trim();
  if (!trimmed || !LABEL_PATTERN.test(trimmed)) throw ctx.makeError(400, `Invalid ${name}`);
  return trimmed;
}

function validateRequiredText(value: unknown, name: string, ctx: SimulationContext): string {
  if (typeof value !== "string") throw ctx.makeError(400, `${name} is required`);
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 20000) throw ctx.makeError(400, `Invalid ${name}`);
  return trimmed;
}

function validateOptionalText(value: unknown, name: string, ctx: SimulationContext): string | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (typeof value !== "string") throw ctx.makeError(400, `Invalid ${name}`);
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (trimmed.length > 20000) throw ctx.makeError(400, `${name} exceeds 20,000 characters`);
  return trimmed;
}

function validateOptionalTimestamp(value: unknown, name: string, ctx: SimulationContext): number | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0 || value > 9_000_000_000_000) {
    throw ctx.makeError(400, `Invalid ${name}`);
  }
  return value;
}

const ALLOWED_GET_PARAMS = new Set(["projectId", "platform", "status", "priority", "q", "query"]);

export function handleTriageGetRoute(
  ctx: SimulationContext,
  pathname: string,
  res: ServerResponse,
): boolean {
  const [routePath, query] = pathname.split("?", 2);
  if (routePath !== "/api/console/triage") return false;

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

  const rawPlatform = params.get("platform");
  const platform = rawPlatform ? validatePlatform(rawPlatform, ctx) : undefined;
  const rawStatus = params.get("status");
  const status = rawStatus ? validateStatus(rawStatus, ctx) : undefined;
  const rawPriority = params.get("priority");
  const priority = rawPriority ? validatePriority(rawPriority, ctx) : undefined;
  const search = (params.get("q") ?? params.get("query") ?? "").trim().toLowerCase();

  const scoped = readTriageFromDb(ctx.dbPath, projectId);
  const items = scoped.filter((item) => {
    if (platform && item.platform !== platform) return false;
    if (status && item.status !== status) return false;
    if (priority && item.priority !== priority) return false;
    if (search) {
      const hay = `${item.senderName} ${item.senderHandle} ${item.subject} ${item.snippet} ${item.notes ?? ""}`.toLowerCase();
      if (!hay.includes(search)) return false;
    }
    return true;
  });

  const payload: InboxTriageListResponse = {
    ok: true,
    armed: false,
    autoSend: false,
    liveSends: 0,
    sends: 0,
    zeroSecretsVerified: true,
    projectId: projectId ?? null,
    summary: computeInboxTriageSummary(scoped),
    items,
  };
  ctx.sendJson(res, 200, payload);
  return true;
}

function decodeEngineTriageItem(raw: unknown): InboxTriageItem | null {
  const decoded = decodeTriageDoc(raw);
  if (decoded._tag !== "Some") return null;
  const v = decoded.value;
  return {
    id: v.id,
    projectId: v.projectId,
    platform: v.platform,
    threadKey: v.threadKey,
    senderName: v.senderName,
    senderHandle: v.senderHandle,
    subject: v.subject,
    snippet: v.snippet,
    status: v.status,
    priority: v.priority,
    lastMessageAt: v.lastMessageAt,
    suggestedReply: v.suggestedReply,
    notes: v.notes,
    stopFenceHint: v.stopFenceHint ?? buildStopFenceHint(v.status, v.senderHandle, v.projectId),
    updatedAt: v.updatedAt,
  };
}

export async function handleTriagePostRoute(
  ctx: SimulationContext,
  pathname: string,
  body: Record<string, unknown>,
  res: ServerResponse,
): Promise<boolean> {
  if (pathname !== "/api/console/triage") return false;
  assertNoApiSecrets(body, ctx.makeError);

  const rawOp = body.op;
  const op: "upsert" | "update" | "seed-demo" =
    rawOp === "seed-demo"
      ? "seed-demo"
      : rawOp === "upsert"
        ? "upsert"
        : rawOp === "update"
          ? "update"
          : rawOp === undefined && typeof body.id === "string" && body.threadKey === undefined
            ? "update"
            : rawOp === undefined && typeof body.threadKey === "string"
              ? "upsert"
              : (() => {
                  throw ctx.makeError(400, "op must be upsert, update, or seed-demo");
                })();

  if (op === "seed-demo") {
    if (!ctx.simulated) {
      throw ctx.makeError(400, "triage seed-demo runs only in simulation mode (never --live)");
    }
    const projectId =
      typeof body.projectId === "string" && body.projectId.trim().length > 0
        ? validateId(body.projectId.trim(), "projectId", ctx)
        : undefined;
    if (projectId && !ctx.productIds.includes(projectId)) {
      throw ctx.makeError(404, `Unknown product: ${projectId}`);
    }
    const result = await ctx.enqueueMutation(projectId, async () => {
      const rawRes = await ctx.runEngine([
        "triage",
        JSON.stringify({ op: "seed-demo", ...(projectId ? { projectId } : {}) }),
      ]);
      const items = readTriageFromDb(ctx.dbPath, projectId);
      const doc = isRecord(rawRes) ? rawRes : {};
      const payload: InboxTriageMutationResponse = {
        ok: true,
        op: "seed-demo",
        armed: false,
        autoSend: false,
        liveSends: 0,
        sends: 0,
        zeroSecretsVerified: true,
        projectId: projectId ?? null,
        seededCount: num(doc.seededCount),
        summary: computeInboxTriageSummary(items),
        items,
      };
      return payload;
    });
    ctx.sendJson(res, 200, result);
    return true;
  }

  if (op === "upsert") {
    const projectId = validateId(body.projectId, "projectId", ctx);
    if (!ctx.productIds.includes(projectId)) {
      throw ctx.makeError(404, `Unknown product: ${projectId}`);
    }
    const rawId = typeof body.id === "string" && body.id.trim().length > 0
      ? validateId(body.id.trim(), "id", ctx)
      : undefined;
    const platform = validatePlatform(body.platform, ctx);
    const threadKey = validateRequiredLabel(body.threadKey, "threadKey", ctx);
    const senderName = validateRequiredLabel(body.senderName, "senderName", ctx);
    const senderHandle = validateRequiredLabel(body.senderHandle, "senderHandle", ctx);
    const subject = validateRequiredLabel(body.subject, "subject", ctx);
    const snippet = validateRequiredText(body.snippet, "snippet", ctx);
    const status = body.status !== undefined ? validateStatus(body.status, ctx) : undefined;
    const priority = body.priority !== undefined ? validatePriority(body.priority, ctx) : undefined;
    const lastMessageAt = validateOptionalTimestamp(body.lastMessageAt, "lastMessageAt", ctx);
    const suggestedReply = validateOptionalText(body.suggestedReply, "suggestedReply", ctx);
    const notes = validateOptionalText(body.notes, "notes", ctx);

    const enginePayload: Record<string, unknown> = {
      op: "upsert",
      ...(rawId ? { id: rawId } : {}),
      projectId,
      platform,
      threadKey,
      senderName,
      senderHandle,
      subject,
      snippet,
      ...(status !== undefined ? { status } : {}),
      ...(priority !== undefined ? { priority } : {}),
      ...(lastMessageAt !== undefined ? { lastMessageAt } : {}),
      ...(suggestedReply !== undefined ? { suggestedReply } : {}),
      ...(notes !== undefined ? { notes } : {}),
    };

    const result = await ctx.enqueueMutation(projectId, async () => {
      const rawRes = await ctx.runEngine(["triage", JSON.stringify(enginePayload)]);
      const doc = isRecord(rawRes) ? rawRes : {};
      const item = decodeEngineTriageItem(doc.item);
      const items = readTriageFromDb(ctx.dbPath, projectId);
      const payload: InboxTriageMutationResponse = {
        ok: true,
        op: "upsert",
        armed: false,
        autoSend: false,
        liveSends: 0,
        sends: 0,
        zeroSecretsVerified: true,
        projectId,
        item,
        stopFenceHint: item?.stopFenceHint ?? null,
        summary: computeInboxTriageSummary(items),
        items,
      };
      return payload;
    });
    ctx.sendJson(res, 200, result);
    return true;
  }

  const itemId = validateId(body.id, "id", ctx);
  const projectId =
    typeof body.projectId === "string" && body.projectId.trim().length > 0
      ? validateId(body.projectId.trim(), "projectId", ctx)
      : undefined;
  if (projectId && !ctx.productIds.includes(projectId)) {
    throw ctx.makeError(404, `Unknown product: ${projectId}`);
  }
  const status = body.status !== undefined ? validateStatus(body.status, ctx) : undefined;
  const priority = body.priority !== undefined ? validatePriority(body.priority, ctx) : undefined;
  const senderName = body.senderName !== undefined ? validateRequiredLabel(body.senderName, "senderName", ctx) : undefined;
  const senderHandle = body.senderHandle !== undefined ? validateRequiredLabel(body.senderHandle, "senderHandle", ctx) : undefined;
  const subject = body.subject !== undefined ? validateRequiredLabel(body.subject, "subject", ctx) : undefined;
  const snippet = body.snippet !== undefined ? validateRequiredText(body.snippet, "snippet", ctx) : undefined;
  const lastMessageAt = validateOptionalTimestamp(body.lastMessageAt, "lastMessageAt", ctx);
  const suggestedReply = validateOptionalText(body.suggestedReply, "suggestedReply", ctx);
  const notes = validateOptionalText(body.notes, "notes", ctx);

  if (
    status === undefined &&
    priority === undefined &&
    senderName === undefined &&
    senderHandle === undefined &&
    subject === undefined &&
    snippet === undefined &&
    lastMessageAt === undefined &&
    suggestedReply === undefined &&
    notes === undefined
  ) {
    throw ctx.makeError(400, "Provide at least one field to update");
  }

  const enginePayload: Record<string, unknown> = {
    op: "update",
    id: itemId,
    ...(projectId ? { projectId } : {}),
    ...(status !== undefined ? { status } : {}),
    ...(priority !== undefined ? { priority } : {}),
    ...(senderName !== undefined ? { senderName } : {}),
    ...(senderHandle !== undefined ? { senderHandle } : {}),
    ...(subject !== undefined ? { subject } : {}),
    ...(snippet !== undefined ? { snippet } : {}),
    ...(lastMessageAt !== undefined ? { lastMessageAt } : {}),
    ...(suggestedReply !== undefined ? { suggestedReply } : {}),
    ...(notes !== undefined ? { notes } : {}),
  };

  const result = await ctx.enqueueMutation(projectId, async () => {
    const rawRes = await ctx.runEngine(["triage", JSON.stringify(enginePayload)]);
    const doc = isRecord(rawRes) ? rawRes : {};
    const item = decodeEngineTriageItem(doc.item);
    const resolvedProjectId = projectId ?? item?.projectId ?? null;
    const items = readTriageFromDb(ctx.dbPath, projectId);
    const payload: InboxTriageMutationResponse = {
      ok: true,
      op: "update",
      armed: false,
      autoSend: false,
      liveSends: 0,
      sends: 0,
      zeroSecretsVerified: true,
      projectId: resolvedProjectId,
      item,
      stopFenceHint: item?.stopFenceHint ?? null,
      ...(typeof doc.suppressed === "boolean" ? { suppressed: doc.suppressed } : {}),
      ...(doc.fencedDomain !== undefined ? { fencedDomain: typeof doc.fencedDomain === "string" ? doc.fencedDomain : null } : {}),
      summary: computeInboxTriageSummary(items),
      items,
    };
    return payload;
  });

  ctx.sendJson(res, 200, result);
  return true;
}
