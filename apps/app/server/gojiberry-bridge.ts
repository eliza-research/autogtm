import type { IncomingMessage, ServerResponse } from "node:http";
import {
  type AccountRosterOwner,
  type AccountRosterStatus,
  type ActivityAccountType,
  type GojiberryApprovalKind,
} from "../src/console/gojiberry-types.ts";
import { readGojiberrySnapshot } from "./gojiberry-reader.ts";
import {
  assertNoApiSecrets,
  loadHqPlaybooksForMode,
  readAccountRosterFromDb,
  readVerifiedCuaScreenshot,
} from "./hq-roster.ts";
import { ID_PATTERN, SHA256_PATTERN, isRecord, num, readWorkspaceMeta } from "./ledger-reader.ts";
import { type MetaBridgeContext } from "./meta-cua-bridge.ts";

const LABEL_PATTERN = /^[^\p{Cc}]{1,320}$/u;
const CLOUD_SYNC_SECRET_KEY_PATTERN = /^[A-Za-z0-9_-]{43,44}$/u;
const FORBIDDEN_PERSONAL_PROJECT_PATTERN = /^nubs[-_.]?personal$/iu;
const CLOUD_SYNC_INIT_KEYS = new Set(["projectId"]);
const CLOUD_SYNC_SEAL_KEYS = new Set(["projectId", "secretKey", "version"]);
const CLOUD_SYNC_OPEN_KEYS = new Set(["secretKey", "envelope", "expectedProjectId", "dryRun"]);
const ACCOUNT_TYPE_SET = new Set<string>([
  "personal_gmail",
  "proton_mail",
  "google_workspace",
  "domain_email",
  "social",
]);

export type HqBridgeContext = Pick<MetaBridgeContext,
  "dbPath" | "sendJson" | "makeError" | "runEngine" | "buildMutationResult"> & {
    simulated: boolean;
    productIds: readonly string[];
    enqueueMutation: <T>(productId: string | undefined, work: () => Promise<T>) => Promise<T>;
  };

export type SimulationContext = HqBridgeContext;

export function hqBridgeContext(ctx: MetaBridgeContext): HqBridgeContext {
  const { mode, productIds } = readWorkspaceMeta(ctx.dbPath);
  return {
    dbPath: ctx.dbPath,
    simulated: mode.simulated,
    productIds,
    sendJson: ctx.sendJson,
    makeError: ctx.makeError,
    buildMutationResult: ctx.buildMutationResult,
    runEngine: (args) => ctx.runEngine([...ctx.dbArgs(mode.simulated), ...args]),
    enqueueMutation: (productId, work) => ctx.enqueueMutation(() => {
      const current = readWorkspaceMeta(ctx.dbPath);
      if (current.mode.simulated !== mode.simulated) {
        throw ctx.makeError(409, "Selected ledger mode changed; refresh before retrying");
      }
      if (productId && !current.productIds.includes(productId)) throw ctx.makeError(404, "Unknown product");
      return work();
    }),
  };
}

export function simulationContext(ctx: MetaBridgeContext): HqBridgeContext | null {
  const hq = hqBridgeContext(ctx);
  return hq.simulated ? hq : null;
}

function validateOptionalAccountType(value: unknown, ctx: HqBridgeContext): ActivityAccountType | undefined {
  if (value === undefined || value === null || value === "") return undefined;
  if (typeof value === "string" && ACCOUNT_TYPE_SET.has(value)) return value as ActivityAccountType;
  throw ctx.makeError(400, "accountType must be personal_gmail, proton_mail, google_workspace, domain_email, or social");
}

function decodeId(raw: string | undefined, name: string, ctx: SimulationContext): string {
  try {
    const value = decodeURIComponent(raw ?? "");
    if (!ID_PATTERN.test(value)) throw ctx.makeError(400, `Invalid ${name}`);
    return value;
  } catch (error) {
    if (error instanceof Error && "status" in error) throw error;
    throw ctx.makeError(400, `Invalid ${name}`);
  }
}

function validateFingerprint(value: unknown, ctx: SimulationContext): string {
  if (typeof value !== "string" || !SHA256_PATTERN.test(value)) {
    throw ctx.makeError(400, "Exact 64-character SHA-256 fingerprint is required");
  }
  return value;
}

function validateLabel(value: unknown, name: string, ctx: SimulationContext): string {
  if (typeof value !== "string") throw ctx.makeError(400, `${name} is required`);
  const trimmed = value.trim();
  if (!trimmed || !LABEL_PATTERN.test(trimmed)) throw ctx.makeError(400, `Invalid ${name}`);
  return trimmed;
}

function validateKind(raw: string | undefined, ctx: SimulationContext): GojiberryApprovalKind {
  if (raw === "outreach_draft" || raw === "warm_touch" || raw === "content_item") return raw;
  throw ctx.makeError(400, "kind must be outreach_draft, warm_touch, or content_item");
}

function validateOwner(value: unknown, ctx: SimulationContext): AccountRosterOwner {
  if (value === "nubs" || value === "shaw") return value;
  throw ctx.makeError(400, "owner must be nubs or shaw");
}

function validateRosterStatus(value: unknown, ctx: SimulationContext): AccountRosterStatus {
  if (value === "ready" || value === "needs_login" || value === "warm") return value;
  throw ctx.makeError(400, "loginStatus must be ready, needs_login, or warm");
}

function assertNonPersonalCloudProject(projectId: string, ctx: HqBridgeContext): void {
  if (FORBIDDEN_PERSONAL_PROJECT_PATTERN.test(projectId.trim())) {
    throw ctx.makeError(403, "nubs-personal is permanently excluded from encrypted cloud sync");
  }
}

function assertAllowedKeys(
  body: Record<string, unknown>,
  allowed: ReadonlySet<string>,
  ctx: HqBridgeContext,
): void {
  for (const key of Object.keys(body)) {
    if (!allowed.has(key)) throw ctx.makeError(400, `Unexpected field "${key}"`);
  }
}

function validateCloudSyncSecretKey(value: unknown, ctx: HqBridgeContext): string {
  if (typeof value !== "string" || !CLOUD_SYNC_SECRET_KEY_PATTERN.test(value)) {
    throw ctx.makeError(400, "secretKey must be a valid 32-byte base64url key");
  }
  return value;
}

function validateCloudSyncVersion(value: unknown, ctx: HqBridgeContext): number | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1 || value > 2_147_483_647) {
    throw ctx.makeError(400, "version must be a positive integer");
  }
  return value;
}

async function runCloudSyncEngine(
  ctx: HqBridgeContext,
  payload: Record<string, unknown>,
  redactSecret?: string,
): Promise<unknown> {
  try {
    return await ctx.runEngine(["cloud-sync", JSON.stringify(payload)]);
  } catch (error) {
    const status = error instanceof Error && "status" in error && typeof error.status === "number" ? error.status : 400;
    const rawMessage = error instanceof Error ? error.message : "Cloud sync command failed";
    const safeMessage = redactSecret ? rawMessage.replaceAll(redactSecret, "[redacted]") : rawMessage;
    throw ctx.makeError(status, safeMessage);
  }
}

async function handleCloudSyncPostRoute(
  ctx: HqBridgeContext,
  pathname: string,
  body: Record<string, unknown>,
  res: ServerResponse,
): Promise<boolean> {
  if (pathname === "/api/console/cloud-sync/init") {
    assertAllowedKeys(body, CLOUD_SYNC_INIT_KEYS, ctx);
    const projectId =
      typeof body.projectId === "string" && body.projectId.trim().length > 0
        ? decodeId(body.projectId.trim(), "projectId", ctx)
        : undefined;
    if (projectId !== undefined) assertNonPersonalCloudProject(projectId, ctx);
    const payload: Record<string, unknown> = { op: "init", ...(projectId ? { projectId } : {}) };
    const result = await runCloudSyncEngine(ctx, payload);
    ctx.sendJson(res, 200, result);
    return true;
  }

  if (pathname === "/api/console/cloud-sync/seal") {
    assertAllowedKeys(body, CLOUD_SYNC_SEAL_KEYS, ctx);
    const projectId = decodeId(typeof body.projectId === "string" ? body.projectId.trim() : "", "projectId", ctx);
    assertNonPersonalCloudProject(projectId, ctx);
    if (!ctx.productIds.includes(projectId)) throw ctx.makeError(404, `Unknown product: ${projectId}`);
    const secretKey = validateCloudSyncSecretKey(body.secretKey, ctx);
    const version = validateCloudSyncVersion(body.version, ctx);
    const payload: Record<string, unknown> = {
      op: "seal",
      projectId,
      secretKey,
      ...(version !== undefined ? { version } : {}),
    };
    const result = await runCloudSyncEngine(ctx, payload, secretKey);
    ctx.sendJson(res, 200, result);
    return true;
  }

  if (pathname === "/api/console/cloud-sync/open") {
    assertAllowedKeys(body, CLOUD_SYNC_OPEN_KEYS, ctx);
    const secretKey = validateCloudSyncSecretKey(body.secretKey, ctx);
    if (!isRecord(body.envelope)) {
      throw ctx.makeError(400, "envelope must be a valid autogtm-cf-e2e/v1 JSON object");
    }
    if (typeof body.envelope.projectId === "string") {
      assertNonPersonalCloudProject(body.envelope.projectId, ctx);
    }
    const expectedProjectId =
      typeof body.expectedProjectId === "string" && body.expectedProjectId.trim().length > 0
        ? decodeId(body.expectedProjectId.trim(), "expectedProjectId", ctx)
        : undefined;
    if (expectedProjectId !== undefined) assertNonPersonalCloudProject(expectedProjectId, ctx);
    if (body.dryRun !== undefined && typeof body.dryRun !== "boolean") {
      throw ctx.makeError(400, "dryRun must be a boolean");
    }
    const dryRun = body.dryRun === true;
    const payload: Record<string, unknown> = {
      op: "open",
      secretKey,
      envelope: body.envelope,
      dryRun,
      ...(expectedProjectId ? { expectedProjectId } : {}),
    };
    if (dryRun) {
      const preview = await runCloudSyncEngine(ctx, payload, secretKey);
      ctx.sendJson(res, 200, preview);
      return true;
    }
    const result = await ctx.enqueueMutation(undefined, async () => {
      const rawOpen = await runCloudSyncEngine(ctx, payload, secretKey);
      const doc = isRecord(rawOpen) ? rawOpen : {};
      const portfolio = await ctx.runEngine(["portfolio"]);
      return {
        ...doc,
        ok: true as const,
        armed: false as const,
        autoSend: false as const,
        liveSends: 0 as const,
        portfolio,
      };
    });
    ctx.sendJson(res, 200, result);
    return true;
  }

  return false;
}

export async function handleGojiberryGetRoute(
  ctx: SimulationContext,
  pathname: string,
  res: ServerResponse,
  req: IncomingMessage,
): Promise<boolean> {
  const [routePath, query] = pathname.split("?", 2);
  if (routePath === "/api/console/accounts") {
    const params = new URLSearchParams(query);
    if (params.size > 1 || (params.size === 1 && !params.has("projectId"))) {
      throw ctx.makeError(400, "Select a single projectId");
    }
    const projectId = params.get("projectId") ?? undefined;
    if (projectId !== undefined && !ctx.productIds.includes(projectId)) throw ctx.makeError(404, "Unknown product");
    const accounts = readAccountRosterFromDb(ctx.dbPath, projectId);
    ctx.sendJson(res, 200, {
      ok: true,
      armed: false,
      autoSend: false,
      liveSends: 0,
      zeroPasswordsVerified: true,
      projectId: projectId ?? null,
      accounts,
    });
    return true;
  }

  if (routePath === "/api/console/playbooks") {
    ctx.sendJson(res, 200, loadHqPlaybooksForMode({ simulated: ctx.simulated, dbPath: ctx.dbPath }));
    return true;
  }

  if (routePath === "/api/console/gojiberry/export") {
    const params = new URLSearchParams(query);
    const parseIdList = (raw: string | null, name: string): string[] | undefined => {
      if (!raw) return undefined;
      const parts = raw.split(",").map((part) => part.trim()).filter(Boolean);
      if (parts.length === 0) return undefined;
      return parts.map((part) => decodeId(part, name, ctx));
    };
    const productIds = parseIdList(params.get("productIds"), "productIds");
    const excludeProductIds = parseIdList(params.get("excludeProductIds"), "excludeProductIds");
    const payload: Record<string, unknown> = { op: "export" };
    if (productIds) {
      payload.productIds = productIds;
    } else if (excludeProductIds) {
      payload.excludeProductIds = excludeProductIds;
    } else {
      payload.excludeProductIds = ["nubs-personal"];
    }
    const snapshot = await ctx.runEngine(["projects", JSON.stringify(payload)]);
    ctx.sendJson(res, 200, snapshot);
    return true;
  }

  const crmMatch = /^\/api\/console\/products\/([^/]+)\/crm$/u.exec(routePath ?? "");
  if (crmMatch) {
    const productId = decodeId(crmMatch[1], "product ID", ctx);
    if (!ctx.productIds.includes(productId)) {
      throw ctx.makeError(404, `Unknown product: ${productId}`);
    }
    const crm = await ctx.runEngine(["crm-summary", productId, JSON.stringify({ limit: 100 })]);
    ctx.sendJson(res, 200, crm);
    return true;
  }

  const demandAeoMatch = /^\/api\/console\/products\/([^/]+)\/demand-aeo$/u.exec(routePath ?? "");
  if (demandAeoMatch) {
    const productId = decodeId(demandAeoMatch[1], "product ID", ctx);
    if (!ctx.productIds.includes(productId)) {
      throw ctx.makeError(404, `Unknown product: ${productId}`);
    }
    const [demand, aeo] = await Promise.all([
      ctx.runEngine(["demand-check", productId, JSON.stringify({ op: "list" })]),
      ctx.runEngine(["aeo-audit", productId, JSON.stringify({ op: "summary" })]),
    ]);
    ctx.sendJson(res, 200, {
      ok: true,
      productId,
      simulated: ctx.simulated,
      armed: false,
      autoSend: false,
      liveSends: 0,
      sends: 0,
      demand,
      aeo,
    });
    return true;
  }

  const gepaMatch = /^\/api\/console\/products\/([^/]+)\/gepa$/u.exec(routePath ?? "");
  if (gepaMatch) {
    const productId = decodeId(gepaMatch[1], "product ID", ctx);
    if (!ctx.productIds.includes(productId)) {
      throw ctx.makeError(404, `Unknown product: ${productId}`);
    }
    const params = new URLSearchParams(query);
    const payload: Record<string, unknown> = { op: "evolve" };
    const rawMinSample = params.get("minSample");
    if (rawMinSample !== null && rawMinSample.trim() !== "") {
      const parsed = Number(rawMinSample);
      if (!Number.isInteger(parsed) || parsed < 1 || parsed > 1000) {
        throw ctx.makeError(400, "minSample must be an integer between 1 and 1000");
      }
      payload.minSample = parsed;
    }
    const rawGepa = await ctx.runEngine(["gepa-evolve", productId, JSON.stringify(payload)]);
    const gepaObj = isRecord(rawGepa) ? rawGepa : {};
    ctx.sendJson(res, 200, {
      ...gepaObj,
      ok: true,
      productId,
      simulated: ctx.simulated,
      armed: false,
      autoSend: false,
      liveSends: 0,
      sends: 0,
    });
    return true;
  }

  const scorecardMatch = /^\/api\/console\/products\/([^/]+)\/scorecard$/u.exec(routePath ?? "");
  if (scorecardMatch) {
    const productId = decodeId(scorecardMatch[1], "product ID", ctx);
    if (!ctx.productIds.includes(productId)) {
      throw ctx.makeError(404, `Unknown product: ${productId}`);
    }
    const params = new URLSearchParams(query);
    const payload: Record<string, unknown> = { op: "scorecard" };
    const rawDomain = params.get("domain");
    if (rawDomain !== null && rawDomain.trim() !== "") {
      payload.domain = validateLabel(rawDomain, "domain", ctx);
    }
    const rawScorecard = await ctx.runEngine(["outbound-scorecard", productId, JSON.stringify(payload)]);
    const scorecardObj = isRecord(rawScorecard) ? rawScorecard : {};
    ctx.sendJson(res, 200, {
      ...scorecardObj,
      ok: true,
      productId,
      simulated: ctx.simulated,
      armed: false,
      autoSend: false,
      liveSends: 0,
      sends: 0,
    });
    return true;
  }

  const screenshotMatch = /^\/api\/console\/products\/([^/]+)\/gojiberry\/cua\/([^/]+)\/screenshot$/u.exec(pathname);
  if (screenshotMatch) {
    const productId = decodeId(screenshotMatch[1], "product ID", ctx);
    const actionId = decodeId(screenshotMatch[2], "action ID", ctx);
    if (!ctx.productIds.includes(productId)) throw ctx.makeError(404, "Unknown product");
    const verified = readVerifiedCuaScreenshot(ctx.dbPath, productId, actionId);
    if (!verified) {
      throw ctx.makeError(404, "Staged CUA screenshot file not found");
    }
    res.writeHead(200, {
      "Content-Type": verified.format,
      "Content-Length": String(verified.bytes.length),
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    });
    res.end(req.method === "HEAD" ? undefined : verified.bytes);
    return true;
  }

  const match = /^\/api\/console\/products\/([^/]+)\/gojiberry$/u.exec(pathname);
  if (!match) return false;
  const productId = decodeId(match[1], "product ID", ctx);
  if (!ctx.productIds.includes(productId)) {
    throw ctx.makeError(404, `Unknown product: ${productId}`);
  }
  ctx.sendJson(res, 200, readGojiberrySnapshot(ctx.dbPath, productId));
  return true;
}

export async function handleGojiberryPostRoute(
  ctx: SimulationContext,
  pathname: string,
  body: Record<string, unknown>,
  res: ServerResponse,
): Promise<boolean> {
  if (pathname === "/api/console/accounts") {
    assertNoApiSecrets(body, ctx.makeError);
    if (body.op !== undefined && body.op !== "remove" && body.op !== "upsert") {
      throw ctx.makeError(400, "Unsupported account operation");
    }
    const projectId = decodeId(typeof body.projectId === "string" ? body.projectId : "", "projectId", ctx);
    if (body.op === "remove") {
      const id = decodeId(typeof body.id === "string" ? body.id : "", "account id", ctx);
      const result = await ctx.enqueueMutation(projectId, async () => {
        await ctx.runEngine([
          "accounts",
          JSON.stringify({ op: "remove", projectId, id }),
        ]);
        return {
          ok: true as const,
          armed: false as const,
          autoSend: false as const,
          liveSends: 0 as const,
          zeroPasswordsVerified: true as const,
          projectId,
          removedId: id,
          accounts: readAccountRosterFromDb(ctx.dbPath, projectId),
        };
      });
      ctx.sendJson(res, 200, result);
      return true;
    }

    const rawId = typeof body.id === "string" && body.id.trim().length > 0
      ? decodeId(body.id.trim(), "account id", ctx)
      : undefined;
    const platform = decodeId(typeof body.platform === "string" ? body.platform.trim().toLowerCase() : "", "platform", ctx);
    const label = validateLabel(body.label, "label", ctx);
    const handleOrEmail = validateLabel(body.handleOrEmail, "handleOrEmail", ctx);
    const accountType = validateOptionalAccountType(body.accountType, ctx);
    const chromeProfile = validateLabel(body.chromeProfile, "chromeProfile", ctx);
    const owner = validateOwner(body.owner, ctx);
    const loginStatus = validateRosterStatus(body.loginStatus ?? body.status ?? "needs_login", ctx);
    const vaultRef = validateLabel(body.vaultRef, "vaultRef", ctx);
    const notes = typeof body.notes === "string" && body.notes.trim().length > 0
      ? validateLabel(body.notes, "notes", ctx)
      : null;

    const payload: Record<string, unknown> = {
      op: "upsert",
      ...(rawId ? { id: rawId } : {}),
      projectId,
      platform,
      label,
      handleOrEmail,
      ...(accountType ? { accountType } : {}),
      chromeProfile,
      owner,
      loginStatus,
      vaultRef,
      notes,
    };

    const result = await ctx.enqueueMutation(projectId, async () => {
      const rawRes = await ctx.runEngine([
        "accounts",
        JSON.stringify(payload),
      ]);
      const entry = isRecord(rawRes) && isRecord(rawRes.entry) ? rawRes.entry : null;
      return {
        ok: true as const,
        armed: false as const,
        autoSend: false as const,
        liveSends: 0 as const,
        zeroPasswordsVerified: true as const,
        projectId,
        entry,
        accounts: readAccountRosterFromDb(ctx.dbPath, projectId),
      };
    });
    ctx.sendJson(res, 200, result);
    return true;
  }

  if (await handleCloudSyncPostRoute(ctx, pathname, body, res)) return true;

  if (pathname === "/api/console/gojiberry/import") {
    assertNoApiSecrets(body, ctx.makeError);
    const snapshot = isRecord(body.snapshot) ? body.snapshot : body;
    const result = await ctx.enqueueMutation(undefined, async () => {
      const rawImport = await ctx.runEngine([
        "projects",
        JSON.stringify({ op: "import", snapshot }),
      ]);
      const doc = isRecord(rawImport) ? rawImport : {};
      const portfolio = await ctx.runEngine(["portfolio"]);
      return {
        ok: true as const,
        armed: false as const,
        autoSend: false as const,
        liveSends: 0 as const,
        projectsTotal: num(doc.projectsTotal),
        projectsCreated: num(doc.projectsCreated),
        signalsImported: num(doc.signalsImported),
        portfolio,
      };
    });
    ctx.sendJson(res, 200, result);
    return true;
  }

  const match = /^\/api\/console\/products\/([^/]+)\/gojiberry\/approval\/([^/]+)\/([^/]+)\/(approve|skip)$/u.exec(pathname);
  if (!match) return false;
  const productId = decodeId(match[1], "product ID", ctx);
  const kind = validateKind(match[2], ctx);
  const itemId = decodeId(match[3], "item ID", ctx);
  const op = match[4] === "approve" ? "approve" : "skip";
  const fingerprint = validateFingerprint(body.fingerprint, ctx);
  const reviewer = validateLabel(body.reviewer, "reviewer", ctx);
  const reason = op === "skip" && typeof body.reason === "string" && body.reason.trim()
    ? validateLabel(body.reason, "reason", ctx)
    : undefined;

  const result = await ctx.enqueueMutation(productId, async () => {
    const payload: Record<string, unknown> = {
      op,
      kind,
      id: itemId,
      fingerprint,
      reviewer,
      ...(reason ? { reason } : {}),
    };
    await ctx.runEngine([
      "approval-queue",
      productId,
      JSON.stringify(payload),
    ]);
    return ctx.buildMutationResult(`gojiberry-${op}`, productId);
  });

  ctx.sendJson(res, 200, result);
  return true;
}
