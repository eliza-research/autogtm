import { type ChildProcess, execFile, spawn } from "node:child_process";
import { createReadStream, lstatSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { createRequire } from "node:module";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { Schema as S } from "effect";
import {
  type AccountSummary,
  type AudienceSummary,
  type ConnectionsReport,
  type ConsoleBootstrap,
  type ConsoleMutationResponse,
  type MetaCuaSnapshot,
  type PlanTask,
  type PortfolioRow,
  type PortfolioSummary,
  type ProductDetail,
  type ProviderCheck,
  type ProviderConnection,
  type ProviderSetting,
  prospectingInput,
  prospectingView,
  prospectSocialInput,
  prospectSocialItem,
  prospectSocialQueue,
} from "../src/console/types.ts";
import {
  ID_PATTERN,
  InvalidLedgerMode,
  SHA256_PATTERN,
  bool,
  isRecord,
  num,
  optNum,
  optStr,
  readActionReview,
  readProductLedgerRecords,
  readRegisteredMediaAsset,
  readWorkspaceMeta,
  resolveVerifiedMediaFile,
  str,
  strList,
} from "./ledger-reader.ts";
import { handleGojiberryGetRoute, handleGojiberryPostRoute, hqBridgeContext } from "./gojiberry-bridge.ts";
import { readGojiberrySnapshot } from "./gojiberry-reader.ts";
import { handleActivityGetRoute, handleActivityPostRoute } from "./hq-activity.ts";
import {
  createDomainAuditor,
  readSyncedFounderMeetings,
  type DomainAuditRunner,
} from "./hq-domains-meetings.ts";
import { handleTriageGetRoute, handleTriagePostRoute } from "./hq-triage.ts";
import { handleProjectLibraryGetRoute } from "./project-library.ts";
import { hasSharedProjects, sharingOperation, sharingPath, sharingStatus } from "./project-sharing.ts";
import {
  handleMetaGetRoute,
  handleMetaPostRoute,
  loadConsoleDetail,
  type MetaBridgeContext,
} from "./meta-cua-bridge.ts";

const execFileAsync = promisify(execFile);
const MAX_BODY_BYTES = 64 * 1024;
const MAX_ACTIVITY_BODY_BYTES = 512 * 1024;
const MAX_IMPORT_BODY_BYTES = 2 * 1024 * 1024;
const LOOPBACK_HOST = /^(?:127\.0\.0\.1|localhost)(?::\d{1,5})?$/u;
const LABEL_PATTERN = /^[^\p{Cc}]{1,320}$/u;

export class ConsoleBridgeError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export interface ConsoleBridgeOptions {
  dbPath: string;
  mediaDir?: string;
  engineMainPath?: string;
  skillsDir?: string;
  privateHqDir?: string;
  localMeetingsDir?: string;
  domainChecker?: DomainAuditRunner;
  domainCacheTtlMs?: number;
}

export function defaultEngineMainPath(): string {
  return fileURLToPath(new URL("../../../packages/engine/src/main.vibe", import.meta.url));
}

let cachedVibelangRegisterUrl: string | undefined;

export function sharedNodeCompileCacheDir(): string {
  const configured = process.env.NODE_COMPILE_CACHE?.trim();
  return configured ? resolve(configured) : join(homedir(), ".cache", "autogtm", "node-compile-cache");
}

function engineChildEnv(): NodeJS.ProcessEnv {
  return {
    ...process.env,
    NODE_COMPILE_CACHE: sharedNodeCompileCacheDir(),
  };
}

// spec/engine/index.md, "Story: Run a local prospecting pipeline"
export function resolveConsoleDbPath(explicitPath?: string, requireLive = false): string {
  const home = (process.env.AUTOGTM_HOME?.trim() || "~/.autogtm").replace(/^~(?=\/|$)/u, homedir());
  const selected = explicitPath ?? process.env.AUTOGTM_DB;
  const path = resolve(selected?.trim() ?? join(home, "live.sqlite"));
  const info = lstatSync(path, { throwIfNoEntry: false });
  if (!info) throw new ConsoleBridgeError(404, "SQLite ledger not found. Check the selected --db PATH or AUTOGTM_DB.");
  if (!info.isFile()) {
    throw new ConsoleBridgeError(400, "AUTOGTM_DB must point to a regular SQLite file");
  }
  if ((requireLive || selected === undefined) && readWorkspaceMeta(path).mode.simulated) {
    throw new ConsoleBridgeError(400, "Expected a live ledger. For a rehearsal, select its database with --db and omit --live.");
  }
  return path;
}

function resolveVibelangRegisterUrl(): string {
  cachedVibelangRegisterUrl ??= pathToFileURL(createRequire(import.meta.url).resolve("vibelang/register")).href;
  return cachedVibelangRegisterUrl;
}

function extractEngineErrorMessage(error: unknown): string {
  if (isRecord(error) && typeof error.stderr === "string" && error.stderr.trim()) {
    const raw = error.stderr.trim();
    try {
      const parsed: unknown = JSON.parse(raw);
      if (isRecord(parsed) && typeof parsed.error === "string") return parsed.error;
    } catch {
      return raw.slice(0, 400);
    }
  }
  if (error instanceof Error && error.message) return error.message.slice(0, 400);
  return "AutoGTM engine command failed";
}

async function runEngineOneShot(engineMainPath: string, args: readonly string[], input?: object): Promise<unknown> {
  const vibelangRegister = resolveVibelangRegisterUrl();
  try {
    const execution = execFileAsync(
      process.execPath,
      ["--import", vibelangRegister, engineMainPath, ...args, ...(input ? ["-"] : [])],
      {
        encoding: "utf8",
        maxBuffer: 16 * 1024 * 1024,
        env: engineChildEnv(),
      },
    );
    const stdin = execution.child.stdin;
    const [{ stdout }] = await Promise.all([
      execution,
      stdin && input ? pipeline(Readable.from([JSON.stringify(input)]), stdin) : undefined,
    ]);
    const trimmed = stdout.trim();
    if (!trimmed) return {};
    return JSON.parse(trimmed);
  } catch (error) {
    throw new ConsoleBridgeError(400, extractEngineErrorMessage(error));
  }
}

interface EngineRunner {
  run(args: readonly string[]): Promise<unknown>;
  close(): void;
}

function createWarmWorkerScript(engineMainUrl: string): string {
  return `
    const { executeCli, formatCliError } = await import(${JSON.stringify(engineMainUrl)});
    process.on("message", (msg) => {
      if (!msg || typeof msg !== "object" || typeof msg.id !== "number" || !Array.isArray(msg.args)) return;
      void (async () => {
        try {
          const raw = await executeCli(msg.args);
          const result = raw === undefined ? {} : JSON.parse(JSON.stringify(raw));
          process.send?.({ id: msg.id, ok: true, result });
        } catch (error) {
          process.send?.({ id: msg.id, ok: false, error: formatCliError(error) });
        }
      })();
    });
    process.on("disconnect", () => process.exit(0));
  `;
}

function createEngineRunner(engineMainPath: string): EngineRunner {
  const canUseWarmWorker = resolve(engineMainPath) === resolve(defaultEngineMainPath());
  let worker: ChildProcess | null = null;
  let nextId = 1;
  let closed = false;
  const pending = new Map<number, { resolve: (value: unknown) => void; reject: (error: Error) => void }>();

  const rejectAll = (message: string) => {
    for (const [id, entry] of pending) {
      pending.delete(id);
      entry.reject(new ConsoleBridgeError(500, message));
    }
  };

  const shutdownWorker = () => {
    const current = worker;
    worker = null;
    if (!current) return;
    rejectAll("Engine worker disconnected");
    if (current.connected) current.disconnect();
    current.kill();
  };

  const ensureWorker = (): ChildProcess => {
    if (worker && worker.connected && !worker.killed && worker.exitCode === null) {
      return worker;
    }
    shutdownWorker();
    const vibelangRegister = resolveVibelangRegisterUrl();
    const engineMainUrl = pathToFileURL(engineMainPath).href;
    const child = spawn(
      process.execPath,
      ["--import", vibelangRegister, "--input-type=module", "-e", createWarmWorkerScript(engineMainUrl)],
      {
        stdio: ["ignore", "ignore", "pipe", "ipc"],
        env: engineChildEnv(),
      },
    );
    let stderrTail = "";
    child.stderr?.on("data", (chunk: Buffer | string) => {
      stderrTail = (stderrTail + (typeof chunk === "string" ? chunk : chunk.toString("utf8"))).slice(-1000);
    });
    child.on("message", (reply: unknown) => {
      if (worker !== child || !isRecord(reply) || typeof reply.id !== "number") return;
      const entry = pending.get(reply.id);
      if (!entry) return;
      pending.delete(reply.id);
      if (pending.size === 0) child.unref();
      if (reply.ok === true) {
        entry.resolve(reply.result ?? {});
      } else {
        entry.reject(new ConsoleBridgeError(400, typeof reply.error === "string" ? reply.error : "AutoGTM engine command failed"));
      }
    });
    const onDown = (reason: string) => {
      if (worker !== child) return;
      worker = null;
      const detail = stderrTail.trim() ? `${reason}: ${stderrTail.trim().slice(0, 300)}` : reason;
      rejectAll(detail);
    };
    child.once("error", (err) => onDown(err.message || "Engine worker error"));
    child.once("disconnect", () => onDown("Engine worker disconnected"));
    child.once("exit", (code, signal) => onDown(`Engine worker exited (${signal ?? String(code ?? "unknown")})`));
    worker = child;
    return child;
  };

  return {
    async run(args: readonly string[]): Promise<unknown> {
      if (closed) throw new ConsoleBridgeError(503, "Console bridge closed");
      if (!canUseWarmWorker) {
        return runEngineOneShot(engineMainPath, args);
      }
      const child = ensureWorker();
      const id = nextId++;
      child.ref();
      return new Promise<unknown>((resolveReq, rejectReq) => {
        pending.set(id, { resolve: resolveReq, reject: rejectReq });
        try {
          child.send({ id, args: [...args] }, (err) => {
            if (!err) return;
            pending.delete(id);
            if (pending.size === 0) child.unref();
            rejectReq(new ConsoleBridgeError(500, err.message || "Failed to dispatch engine request"));
          });
        } catch (err) {
          pending.delete(id);
          if (pending.size === 0) child.unref();
          rejectReq(new ConsoleBridgeError(500, err instanceof Error ? err.message : "Failed to send engine request"));
        }
      });
    },
    close(): void {
      closed = true;
      rejectAll("Console bridge closed");
      shutdownWorker();
    },
  };
}

function parsePortfolioRow(raw: unknown): PortfolioRow | null {
  if (!isRecord(raw)) return null;
  const nextRaw = isRecord(raw.next) ? raw.next : null;
  const tasksRaw = isRecord(raw.tasks) ? raw.tasks : {};
  const pipelineRaw = isRecord(raw.pipeline) ? raw.pipeline : {};
  const outreachRaw = isRecord(raw.outreach) ? raw.outreach : {};
  const financeRaw = isRecord(raw.finance) ? raw.finance : {};
  return {
    product: str(raw.product),
    motion: str(raw.motion, "product"),
    paused: bool(raw.paused),
    locked: bool(raw.locked),
    priority: num(raw.priority, 9),
    pending: num(raw.pending),
    safety: num(raw.safety),
    receipts: num(raw.receipts),
    next: nextRaw
      ? { group: str(nextRaw.group), summary: str(nextRaw.summary), reason: str(nextRaw.reason) }
      : null,
    tasks: { ready: num(tasksRaw.ready), total: num(tasksRaw.total) },
    pipeline: {
      open: num(pipelineRaw.open),
      achieved: num(pipelineRaw.achieved),
      lost: num(pipelineRaw.lost),
      incompleteHistory: num(pipelineRaw.incompleteHistory),
    },
    outreach: {
      delivered: num(outreachRaw.delivered),
      replies: num(outreachRaw.replies),
      measuredResponseBps: optNum(outreachRaw.measuredResponseBps),
      positive: num(outreachRaw.positive),
      ambiguousReplies: num(outreachRaw.ambiguousReplies),
    },
    finance: {
      measuredSpendCents: optNum(financeRaw.measuredSpendCents),
      unmeasuredPlacements: num(financeRaw.unmeasuredPlacements),
      budgetExposureCents: num(financeRaw.budgetExposureCents),
      revenueCents: num(financeRaw.revenueCents),
      committedCents: num(financeRaw.committedCents),
      fundedCents: num(financeRaw.fundedCents),
    },
  };
}

function parsePortfolio(raw: unknown): PortfolioSummary {
  const doc = isRecord(raw) ? raw : {};
  const counts = isRecord(doc.counts) ? doc.counts : {};
  const rows = Array.isArray(doc.rows)
    ? doc.rows.map(parsePortfolioRow).filter((item): item is PortfolioRow => item !== null)
    : [];
  return {
    asOf: str(doc.asOf),
    simulated: bool(doc.simulated, true),
    selection: str(doc.selection, "all"),
    counts: {
      products: num(counts.products, rows.length),
      paused: num(counts.paused),
      safety: num(counts.safety),
      receipts: num(counts.receipts),
    },
    rows,
  };
}

function parseSettingState(value: unknown): ProviderSetting["state"] {
  if (value === "configured" || value === "check-setting") return value;
  return "missing";
}

function parseConnections(raw: unknown): ConnectionsReport {
  const doc = isRecord(raw) ? raw : {};
  const providers: ProviderConnection[] = [];
  if (Array.isArray(doc.providers)) {
    for (const item of doc.providers) {
      if (!isRecord(item)) continue;
      const checks: ProviderCheck[] = [];
      if (Array.isArray(item.checks)) {
        for (const check of item.checks) {
          if (!isRecord(check)) continue;
          const settings: ProviderSetting[] = [];
          if (Array.isArray(check.settings)) {
            for (const setting of check.settings) {
              if (!isRecord(setting)) continue;
              settings.push({ key: str(setting.key), state: parseSettingState(setting.state) });
            }
          }
          checks.push({
            use: str(check.use),
            state: parseSettingState(check.state),
            settings,
            review: str(check.review),
          });
        }
      }
      providers.push({ provider: str(item.provider), checks });
    }
  }
  return {
    scope: str(doc.scope, "local-settings-only"),
    providerReads: num(doc.providerReads),
    workspaceOpened: bool(doc.workspaceOpened),
    authorizesRelease: bool(doc.authorizesRelease),
    limits: str(doc.limits),
    providers,
  };
}

function parseChannelRules(raw: unknown): Record<string, string> {
  if (!isRecord(raw)) return {};
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (typeof value === "string") out[key] = value;
  }
  return out;
}

function parsePlanTasks(raw: unknown): PlanTask[] {
  if (!Array.isArray(raw)) return [];
  const tasks: PlanTask[] = [];
  for (const item of raw) {
    if (!isRecord(item)) continue;
    tasks.push({
      id: str(item.id),
      audienceId: optStr(item.audienceId),
      campaign: optStr(item.campaign),
      role: str(item.role),
      title: str(item.title),
      channel: optStr(item.channel),
      dependsOn: strList(item.dependsOn),
      status: str(item.status, "waiting"),
      agent: optStr(item.agent),
      deliverables: strList(item.deliverables),
      metrics: strList(item.metrics),
    });
  }
  return tasks;
}

function parseAudiences(statusDoc: Record<string, unknown>, briefDoc: Record<string, unknown>): AudienceSummary[] {
  const channelByAudience = new Map<string, string[]>();
  if (Array.isArray(briefDoc.audiences)) {
    for (const item of briefDoc.audiences) {
      if (isRecord(item)) channelByAudience.set(str(item.id), strList(item.channels));
    }
  }
  const result: AudienceSummary[] = [];
  if (Array.isArray(statusDoc.audiences)) {
    for (const item of statusDoc.audiences) {
      if (!isRecord(item)) continue;
      const id = str(item.id);
      result.push({
        id,
        audience: str(item.audience),
        campaign: str(item.campaign),
        hypothesis: str(item.hypothesis),
        channels: channelByAudience.get(id) ?? [],
        successMetric: str(item.successMetric),
        goal: str(item.goal),
        successes: num(item.successes),
        delivered: num(item.delivered),
        replies: num(item.replies),
        positive: num(item.positive),
        bounced: num(item.bounced),
        ambiguousReplies: num(item.ambiguousReplies),
      });
    }
  }
  return result;
}

function parseAccounts(statusDoc: Record<string, unknown>): AccountSummary[] {
  const statusById = new Map<string, string>();
  if (Array.isArray(statusDoc.accounts)) {
    for (const item of statusDoc.accounts) {
      if (isRecord(item)) statusById.set(str(item.id), str(item.status, "ready"));
    }
  }
  const result: AccountSummary[] = [];
  if (Array.isArray(statusDoc.accountDetails)) {
    for (const item of statusDoc.accountDetails) {
      if (!isRecord(item)) continue;
      const id = str(item.id);
      result.push({
        id,
        channel: str(item.channel),
        sender: str(item.sender),
        status: statusById.get(id) ?? "ready",
        dailyCap: num(item.dailyCap),
        warmupDay: num(item.warmupDay),
        risk: num(item.risk),
        linkFree: bool(item.linkFree),
        suspended: bool(item.suspended),
        takeover: bool(item.takeover),
        providerId: optStr(item.providerId),
      });
    }
  }
  return result;
}

function parseExecutions(statusDoc: Record<string, unknown>): Map<string, { method: string; proof: string }> {
  const map = new Map<string, { method: string; proof: string }>();
  if (!Array.isArray(statusDoc.actions)) return map;
  for (const item of statusDoc.actions) {
    if (!isRecord(item) || !isRecord(item.execution)) continue;
    const id = str(item.id);
    if (!id) continue;
    map.set(id, { method: str(item.execution.method), proof: str(item.execution.proof) });
  }
  return map;
}

function validateId(value: string, name: string): string {
  if (!ID_PATTERN.test(value)) {
    throw new ConsoleBridgeError(400, `Invalid ${name}`);
  }
  return value;
}

function decodeSegment(value: string | undefined, name: string): string {
  try {
    return validateId(decodeURIComponent(value ?? ""), name);
  } catch (error) {
    if (error instanceof ConsoleBridgeError) throw error;
    throw new ConsoleBridgeError(400, `Invalid ${name}`);
  }
}

function validateLabel(value: unknown, name: string): string {
  if (typeof value !== "string") {
    throw new ConsoleBridgeError(400, `${name} is required`);
  }
  const trimmed = value.trim();
  if (!trimmed || !LABEL_PATTERN.test(trimmed)) {
    throw new ConsoleBridgeError(400, `Invalid ${name}`);
  }
  return trimmed;
}

function validateFingerprint(value: unknown): string {
  if (typeof value !== "string" || !SHA256_PATTERN.test(value)) {
    throw new ConsoleBridgeError(400, "Exact 64-character SHA-256 fingerprint is required");
  }
  return value;
}

function readJsonBody(req: IncomingMessage, maxBytes = MAX_BODY_BYTES): Promise<Record<string, unknown>> {
  return new Promise((resolveBody, rejectBody) => {
    const chunks: Buffer[] = [];
    let total = 0;
    let settled = false;
    req.on("data", (chunk: Buffer | string) => {
      if (settled) return;
      const buf = typeof chunk === "string" ? Buffer.from(chunk, "utf8") : chunk;
      total += buf.length;
      if (total > maxBytes) {
        settled = true;
        rejectBody(new ConsoleBridgeError(413, "Request payload too large"));
        return;
      }
      chunks.push(buf);
    });
    req.on("error", () => {
      if (settled) return;
      settled = true;
      rejectBody(new ConsoleBridgeError(400, "Failed to read request body"));
    });
    req.on("end", () => {
      if (settled) return;
      settled = true;
      const text = Buffer.concat(chunks).toString("utf8").trim();
      if (!text) {
        resolveBody({});
        return;
      }
      try {
        const parsed: unknown = JSON.parse(text);
        if (!isRecord(parsed)) {
          rejectBody(new ConsoleBridgeError(400, "Expected JSON object body"));
          return;
        }
        resolveBody(parsed);
      } catch {
        rejectBody(new ConsoleBridgeError(400, "Malformed JSON body"));
      }
    });
  });
}

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  });
  res.end(body);
}

function checkLoopbackHeaders(req: IncomingMessage, isMutation: boolean): void {
  const host = req.headers.host;
  if (!host || !LOOPBACK_HOST.test(host)) {
    throw new ConsoleBridgeError(403, "Console API accepts loopback Host headers only");
  }
  const origin = req.headers.origin;
  if (origin !== undefined && origin !== "http://" + host) {
    throw new ConsoleBridgeError(403, "Console requests must come from the same loopback origin");
  }
  if (!isMutation) return;
  const contentType = req.headers["content-type"];
  if (typeof contentType !== "string" || contentType.split(";")[0].trim().toLowerCase() !== "application/json") {
    throw new ConsoleBridgeError(415, "Console mutations require application/json");
  }
}

function streamVerifiedFile(
  req: IncomingMessage,
  res: ServerResponse,
  filePath: string,
  size: number,
  format: string,
  digest: string,
): Promise<void> {
  return new Promise((resolveStream) => {
    const rangeHeader = req.headers.range;
    const baseHeaders: Record<string, string> = {
      "Content-Type": format,
      "Accept-Ranges": "bytes",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "X-AutoGTM-Asset-Digest": digest,
    };
    let start = 0;
    let end = size - 1;
    let status = 200;

    if (typeof rangeHeader === "string" && rangeHeader.trim().length > 0) {
      const match = /^bytes=(\d*)-(\d*)$/u.exec(rangeHeader.trim());
      if (!match) {
        res.writeHead(416, { ...baseHeaders, "Content-Range": `bytes */${size}` });
        res.end();
        resolveStream();
        return;
      }
      const rawStart = match[1];
      const rawEnd = match[2];
      if (!rawStart && !rawEnd) {
        res.writeHead(416, { ...baseHeaders, "Content-Range": `bytes */${size}` });
        res.end();
        resolveStream();
        return;
      }
      if (!rawStart && rawEnd) {
        const suffix = Number(rawEnd);
        if (!Number.isSafeInteger(suffix) || suffix <= 0) {
          res.writeHead(416, { ...baseHeaders, "Content-Range": `bytes */${size}` });
          res.end();
          resolveStream();
          return;
        }
        start = Math.max(0, size - suffix);
        end = size - 1;
      } else {
        start = Number(rawStart);
        end = rawEnd ? Math.min(size - 1, Number(rawEnd)) : size - 1;
        if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || start >= size || start > end) {
          res.writeHead(416, { ...baseHeaders, "Content-Range": `bytes */${size}` });
          res.end();
          resolveStream();
          return;
        }
      }
      status = 206;
      baseHeaders["Content-Range"] = `bytes ${start}-${end}/${size}`;
    }

    baseHeaders["Content-Length"] = String(end - start + 1);
    res.writeHead(status, baseHeaders);
    if (req.method === "HEAD") {
      res.end();
      resolveStream();
      return;
    }
    const stream = createReadStream(filePath, { start, end });
    stream.on("error", () => {
      if (!res.headersSent) res.writeHead(500);
      res.end();
      resolveStream();
    });
    res.on("close", () => {
      stream.destroy();
      resolveStream();
    });
    stream.on("end", () => resolveStream());
    stream.pipe(res);
  });
}

export interface ConsoleBridge {
  readonly dbPath: string;
  readonly mediaDir: string | null;
  getBootstrap(): Promise<ConsoleBootstrap>;
  getProductDetail(productId: string): Promise<ProductDetail>;
  getConnections(): Promise<{ connections: ConnectionsReport; suppressions: ConsoleBootstrap["suppressions"] }>;
  handleRequest(req: IncomingMessage, res: ServerResponse): Promise<boolean>;
  close(): void;
}

function assembleProductDetail(
  dbPath: string,
  mediaDir: string | null,
  productId: string,
  meta: ReturnType<typeof readWorkspaceMeta>,
  statusRaw: unknown,
  planRaw: unknown,
  channelRules: Record<string, string>,
  metaCua: MetaCuaSnapshot,
): ProductDetail {
  const statusDoc = isRecord(statusRaw) ? statusRaw : {};
  const settingsDoc = isRecord(statusDoc.settings) ? statusDoc.settings : {};
  const briefDoc = isRecord(settingsDoc.brief) ? settingsDoc.brief : {};
  const limitsDoc = isRecord(settingsDoc.limits) ? settingsDoc.limits : {};
  const totalsDoc = isRecord(statusDoc.totals) ? statusDoc.totals : {};
  const executions = parseExecutions(statusDoc);
  const records = readProductLedgerRecords(dbPath, productId, mediaDir ?? undefined, executions, channelRules);
  return {
    productId,
    name: str(briefDoc.name, str(statusDoc.product, productId)),
    url: str(briefDoc.url),
    description: str(briefDoc.description),
    audience: str(briefDoc.audience),
    motion: str(statusDoc.motion, "product"),
    goals: strList(briefDoc.goals),
    markets: strList(briefDoc.markets),
    channels: strList(briefDoc.channels),
    exclusions: strList(briefDoc.exclusions),
    paused: bool(settingsDoc.paused),
    armed: bool(limitsDoc.armed),
    limits: {
      turns: num(limitsDoc.turns),
      sends: num(limitsDoc.sends),
      perTask: num(limitsDoc.perTask),
      daily: num(limitsDoc.daily),
      monthly: num(limitsDoc.monthly),
      armed: bool(limitsDoc.armed),
    },
    lockdown: meta.lockdown,
    mode: meta.mode,
    asOf: str(statusDoc.asOf),
    totals: {
      sent: num(totalsDoc.sent),
      delivered: num(totalsDoc.delivered),
      replies: num(totalsDoc.replies),
      positive: num(totalsDoc.positive),
      stopped: num(totalsDoc.stopped),
      revenueCents: num(totalsDoc.revenueCents),
      committedCents: num(totalsDoc.committedCents),
      fundedCents: num(totalsDoc.fundedCents),
      acquisitions: num(totalsDoc.acquisitions),
    },
    audiences: parseAudiences(statusDoc, briefDoc),
    tasks: parsePlanTasks(planRaw),
    drafts: records.drafts,
    assets: records.assets,
    accounts: parseAccounts(statusDoc),
    alerts: strList(statusDoc.alerts),
    optOuts: records.optOuts,
    suppressions: meta.suppressions,
    channelRules,
    metaCua,
    gojiberry: readGojiberrySnapshot(dbPath, productId),
  };
}

function handleStaticGetRoute(
  dbPath: string,
  mediaDir: string | null,
  req: IncomingMessage,
  res: ServerResponse,
  pathname: string,
  deps: {
    getBootstrap: () => Promise<ConsoleBootstrap>;
    getPortfolio: (simulated: boolean) => Promise<PortfolioSummary>;
    getConnectionsOnly: () => Promise<ConnectionsReport>;
  },
): Promise<boolean> {
  if (pathname === "/api/console/health") {
    const meta = readWorkspaceMeta(dbPath);
    sendJson(res, 200, {
      ok: true,
      mode: meta.mode.simulated ? "simulation" : "live",
      simulated: meta.mode.simulated,
      dbPath,
      armed: false,
      autoSend: false,
      liveSends: 0,
    });
    return Promise.resolve(true);
  }
  if (pathname === "/api/console/bootstrap") {
    return deps.getBootstrap().then((data) => {
      sendJson(res, 200, data);
      return true;
    });
  }
  if (pathname === "/api/console/portfolio") {
    const meta = readWorkspaceMeta(dbPath);
    return deps.getPortfolio(meta.mode.simulated).then((portfolio) => {
      sendJson(res, 200, {
        dbPath,
        mode: meta.mode,
        lockdown: meta.lockdown,
        portfolio,
        suppressionsCount: meta.suppressions.length,
      });
      return true;
    });
  }
  if (pathname === "/api/console/connections") {
    const meta = readWorkspaceMeta(dbPath);
    return deps.getConnectionsOnly().then((connections) => {
      sendJson(res, 200, { connections, suppressions: meta.suppressions });
      return true;
    });
  }
  const streamMatch = /^\/api\/console\/products\/([^/]+)\/assets\/([^/]+)\/stream$/u.exec(pathname);
  if (streamMatch) {
    const productId = decodeSegment(streamMatch[1], "product ID");
    const assetId = decodeSegment(streamMatch[2], "asset ID");
    const asset = readRegisteredMediaAsset(dbPath, productId, assetId);
    if (!asset) throw new ConsoleBridgeError(404, "Registered media asset not found in ledger");
    const verified = resolveVerifiedMediaFile(dbPath, mediaDir ?? undefined, asset.id, asset.digest, asset.format);
    if (!verified) {
      throw new ConsoleBridgeError(404, "Local media file matching registered ledger digest not found");
    }
    return streamVerifiedFile(req, res, verified.path, verified.size, verified.format, verified.digest).then(() => true);
  }
  return Promise.resolve(false);
}

async function handleCorePostRoute(
  dbPath: string,
  pathname: string,
  body: Record<string, unknown>,
  res: ServerResponse,
  deps: {
    dbArgs: (simulated: boolean) => string[];
    runEngine: (args: readonly string[]) => Promise<unknown>;
    enqueueMutation: <T>(work: () => Promise<T>) => Promise<T>;
    buildMutationResult: (action: string, productId: string) => Promise<ConsoleMutationResponse>;
    runMutation: (
      action: string,
      productId: string,
      command: "approve" | "reconcile" | "pause" | "resume" | "lockdown" | "unlock",
      payload: Record<string, unknown>,
    ) => Promise<ConsoleMutationResponse>;
  },
): Promise<boolean> {
  const approveMatch = /^\/api\/console\/products\/([^/]+)\/drafts\/([^/]+)\/approve$/u.exec(pathname);
  if (approveMatch) {
    const productId = decodeSegment(approveMatch[1], "product ID");
    const actionId = decodeSegment(approveMatch[2], "action ID");
    const fingerprint = validateFingerprint(body.fingerprint);
    const reviewer = validateLabel(body.reviewer, "reviewer");
    const result = await deps.runMutation("approve", productId, "approve", { id: actionId, fingerprint, reviewer });
    sendJson(res, 200, result);
    return true;
  }
  const rejectMatch = /^\/api\/console\/products\/([^/]+)\/drafts\/([^/]+)\/reject$/u.exec(pathname);
  if (rejectMatch) {
    const productId = decodeSegment(rejectMatch[1], "product ID");
    const actionId = decodeSegment(rejectMatch[2], "action ID");
    const expectedFingerprint = validateFingerprint(body.fingerprint);
    const reviewer = validateLabel(body.reviewer, "reviewer");
    const reason = validateLabel(body.reason, "reason");
    const result = await deps.enqueueMutation(async () => {
      const current = readActionReview(dbPath, productId, actionId);
      if (!current) throw new ConsoleBridgeError(404, `Unknown draft action: ${actionId}`);
      if (current.fingerprint !== expectedFingerprint) {
        throw new ConsoleBridgeError(409, "Draft fingerprint changed; refresh before rejecting");
      }
      // spec/engine/index.md, "Claim a reviewed action once and reconcile uncertainty"
      if (current.phase !== "Draft" && current.phase !== "Approved") {
        throw new ConsoleBridgeError(409, `This action is ${current.phase}. Refresh, then reconcile it with evidence of non-delivery`);
      }
      const meta = readWorkspaceMeta(dbPath);
      await deps.runEngine([
        ...deps.dbArgs(meta.mode.simulated),
        "reconcile",
        productId,
        JSON.stringify({ id: actionId, outcome: "cancelled", evidence: reason, reviewer, fingerprint: expectedFingerprint }),
      ]);
      return deps.buildMutationResult("reject", productId);
    });
    sendJson(res, 200, result);
    return true;
  }
  const pauseMatch = /^\/api\/console\/products\/([^/]+)\/(pause|resume)$/u.exec(pathname);
  if (pauseMatch) {
    const productId = decodeSegment(pauseMatch[1], "product ID");
    const op = pauseMatch[2] === "pause" ? "pause" : "resume";
    const reason = validateLabel(body.reason, "reason");
    const result = await deps.runMutation(op, productId, op, { reason });
    sendJson(res, 200, result);
    return true;
  }
  if (pathname === "/api/console/lockdown" || pathname === "/api/console/unlock") {
    const op = pathname === "/api/console/lockdown" ? "lockdown" : "unlock";
    const reason = validateLabel(body.reason, "reason");
    const reviewer = validateLabel(body.reviewer, "reviewer");
    const meta = readWorkspaceMeta(dbPath);
    const targetProduct = body.productId === undefined ? meta.productIds[0] : validateId(str(body.productId), "product ID");
    if (targetProduct && !meta.productIds.includes(targetProduct)) throw new ConsoleBridgeError(404, "Unknown product");
    if (!targetProduct) throw new ConsoleBridgeError(400, "No product exists in this workspace");
    const result = await deps.runMutation(op, targetProduct, op, { reason, reviewer });
    sendJson(res, 200, result);
    return true;
  }
  return false;
}

// spec/engine/index.md, "Story: Run a local prospecting pipeline"
const prospectPath = /^\/api\/console\/products\/([^/]+)\/(prospecting|prospect-social)$/u;

async function prospectOperation(
  engineMainPath: string,
  context: MetaBridgeContext,
  route: RegExpExecArray,
  body?: Record<string, unknown>,
) {
  const productId = decodeSegment(route[1], "product ID");
  const { productIds, mode } = readWorkspaceMeta(context.dbPath);
  if (!productIds.includes(productId)) throw new ConsoleBridgeError(404, "Unknown product");
  const social = route[2] === "prospect-social";
  const command = social ? "prospect-social" : "prospecting";
  const args = [...context.dbArgs(mode.simulated), command, productId];
  const schema = social ? prospectSocialInput : prospectingInput;
  const parsed = body && S.decodeUnknownOption(schema, { onExcessProperty: "error" })(body);
  if (parsed?._tag === "None") throw new ConsoleBridgeError(400, "Invalid local review operation");
  const raw = parsed ? await runEngineOneShot(engineMainPath, args, parsed.value) : await context.runEngine(args);
  if (social && body) {
    const item = S.decodeUnknownOption(prospectSocialItem)(raw);
    if (item._tag !== "Some") throw new ConsoleBridgeError(502, "Refresh to check the social decision");
    return { productId, item: item.value };
  }
  const result = S.decodeUnknownOption(social ? prospectSocialQueue : prospectingView)(raw);
  if (result._tag !== "Some" || result.value.productId !== productId || result.value.simulated !== mode.simulated) {
    throw new ConsoleBridgeError(502, "Unexpected prospecting response. Check the selected ledger and refresh.");
  }
  return result.value;
}

// spec/app/index.md, "Story: Browse the workspace"
function sharePendingReads(runEngine: EngineRunner["run"]) {
  const pendingReads = new Map<string, Promise<unknown>>();
  const readEngine = (args: readonly string[]): Promise<unknown> => {
    const key = JSON.stringify(args);
    const pending = pendingReads.get(key);
    if (pending) return pending;
    const request = runEngine(args).finally(() => {
      if (pendingReads.get(key) === request) pendingReads.delete(key);
    });
    pendingReads.set(key, request);
    return request;
  };
  return { readEngine, clearReads: () => pendingReads.clear() };
}

function inOrder() {
  let chain: Promise<unknown> = Promise.resolve();
  return <T>(work: () => Promise<T>): Promise<T> => {
    const next = chain.then(work, work);
    chain = next.then(() => undefined, () => undefined);
    return next;
  };
}

export function createConsoleBridge(options: ConsoleBridgeOptions): ConsoleBridge {
  const dbPath = resolveConsoleDbPath(options.dbPath);
  const mediaDir = options.mediaDir ? resolve(options.mediaDir) : null;
  const engineMainPath = options.engineMainPath ? resolve(options.engineMainPath) : defaultEngineMainPath();
  const skillsDir = options.skillsDir ? resolve(options.skillsDir) : undefined;
  const privateHqDir = options.privateHqDir;
  const engineRunner = createEngineRunner(engineMainPath);
  const runEngine = (args: readonly string[]): Promise<unknown> => engineRunner.run(args);
  const { readEngine, clearReads } = sharePendingReads(runEngine);
  const domainAuditors = new Map<boolean, ReturnType<typeof createDomainAuditor>>();
  const domainAuditor = (simulated: boolean) => {
    const existing = domainAuditors.get(simulated);
    if (existing) return existing;
    const auditor = createDomainAuditor({
      runEngine,
      simulated,
      domainChecker: options.domainChecker,
      ttlMs: options.domainCacheTtlMs,
    });
    domainAuditors.set(simulated, auditor);
    return auditor;
  };
  let cachedChannelRules: Promise<Record<string, string>> | undefined;
  const [enqueueMutation, enqueueSync] = [inOrder(), inOrder()];

  const getChannelRules = (): Promise<Record<string, string>> => {
    cachedChannelRules ??= runEngine(["channels"]).then(parseChannelRules).catch((error: unknown) => {
      cachedChannelRules = undefined;
      throw error;
    });
    return cachedChannelRules;
  };

  const dbArgs = (simulated: boolean): string[] =>
    simulated ? ["--db", dbPath] : ["--live", "--db", dbPath];

  const getPortfolio = async (simulated: boolean): Promise<PortfolioSummary> =>
    parsePortfolio(await readEngine([...dbArgs(simulated), "portfolio"]));

  const getConnectionsOnly = async (): Promise<ConnectionsReport> =>
    parseConnections(await readEngine(["connections"]));

  const getBootstrap = async (): Promise<ConsoleBootstrap> => {
    const meta = readWorkspaceMeta(dbPath);
    const [portfolio, connections] = await Promise.all([
      getPortfolio(meta.mode.simulated),
      getConnectionsOnly(),
    ]);
    return {
      enabled: true,
      dbPath,
      mediaDir,
      mode: meta.mode,
      lockdown: meta.lockdown,
      portfolio,
      connections,
      suppressions: meta.suppressions,
      defaultProductId: portfolio.rows[0]?.product ?? meta.productIds[0] ?? null,
    };
  };

  const getProductDetail = async (rawProductId: string): Promise<ProductDetail> => {
    const productId = validateId(rawProductId, "product ID");
    const meta = readWorkspaceMeta(dbPath);
    if (!meta.productIds.includes(productId)) {
      throw new ConsoleBridgeError(404, `Unknown product: ${productId}`);
    }
    const [detail, channelRules] = await Promise.all([
      loadConsoleDetail({ ...metaContext, runEngine: readEngine }, productId, meta.mode.simulated),
      getChannelRules(),
    ]);
    const current = readWorkspaceMeta(dbPath);
    if (current.mode.simulated !== meta.mode.simulated || !current.productIds.includes(productId)) {
      throw new ConsoleBridgeError(409, "Selected ledger changed. Refresh before reviewing this product.");
    }
    return assembleProductDetail(dbPath, mediaDir, productId, current, detail.status, detail.plan, channelRules, detail.metaCua);
  };

  const buildMutationResult = async (action: string, productId: string): Promise<ConsoleMutationResponse> => {
    clearReads();
    const meta = readWorkspaceMeta(dbPath);
    const [detail, portfolio] = await Promise.all([
      getProductDetail(productId),
      getPortfolio(meta.mode.simulated),
    ]);
    return {
      ok: true,
      action,
      productId,
      detail,
      portfolio,
      lockdown: meta.lockdown,
    };
  };

  const metaContext: MetaBridgeContext = {
    dbPath,
    skillsDir,
    dbArgs,
    runEngine,
    enqueueMutation,
    buildMutationResult,
    sendJson,
    makeError: (status, message) => new ConsoleBridgeError(status, message),
  };

  const runMutation = async (
    action: string,
    productId: string,
    command: "approve" | "reconcile" | "pause" | "resume" | "lockdown" | "unlock",
    payload: Record<string, unknown>,
  ): Promise<ConsoleMutationResponse> =>
    enqueueMutation(async () => {
      const meta = readWorkspaceMeta(dbPath);
      await runEngine([...dbArgs(meta.mode.simulated), command, productId, JSON.stringify(payload)]);
      return buildMutationResult(action, productId);
    });

  // spec/engine/sync.md, "Story: Share a project between computers"
  if (hasSharedProjects(dbPath)) void enqueueSync(() => runEngine([...dbArgs(readWorkspaceMeta(dbPath).mode.simulated), "sync"])).catch(() => undefined);

  const handleGet = async (
    req: IncomingMessage,
    res: ServerResponse,
    pathname: string,
  ): Promise<boolean> => {
    const route = prospectPath.exec(pathname);
    if (route) {
      sendJson(res, 200, await prospectOperation(engineMainPath, metaContext, route));
      return true;
    }
    if (pathname === sharingPath) {
      sendJson(res, 200, await sharingStatus(metaContext, readWorkspaceMeta(dbPath).mode.simulated));
      return true;
    }
    if (
      await handleStaticGetRoute(dbPath, mediaDir, req, res, pathname, {
        getBootstrap,
        getPortfolio,
        getConnectionsOnly,
      })
    ) {
      return true;
    }
    if (await handleMetaGetRoute(metaContext, pathname, res)) {
      return true;
    }
    const productMatch = /^\/api\/console\/products\/([^/]+)$/u.exec(pathname);
    if (productMatch) {
      const productId = decodeSegment(productMatch[1], "product ID");
      sendJson(res, 200, await getProductDetail(productId));
      return true;
    }
    const hq = hqBridgeContext(metaContext);
    if (handleProjectLibraryGetRoute(hq, pathname, res)) return true;
    const [routePath, query] = pathname.split("?", 2);
    if (routePath === "/api/console/domains") {
      const refresh = new URLSearchParams(query).get("refresh");
      sendJson(res, 200, await domainAuditor(hq.simulated).listDomains({ refresh: refresh === "1" || refresh === "true" }));
      return true;
    }
    if (pathname === "/api/console/meetings") {
      sendJson(res, 200, readSyncedFounderMeetings(privateHqDir, options.localMeetingsDir, hq.simulated));
      return true;
    }
    if (handleActivityGetRoute(hq, pathname, res)) return true;
    if (handleTriageGetRoute(hq, pathname, res)) return true;
    if (await handleGojiberryGetRoute(hq, pathname, res, req)) return true;
    sendJson(res, 404, { error: "Unknown console endpoint" });
    return true;
  };

  const handlePost = async (
    req: IncomingMessage,
    res: ServerResponse,
    pathname: string,
  ): Promise<boolean> => {
    const maxBytes =
      pathname === "/api/console/gojiberry/import" || pathname === "/api/console/cloud-sync/open"
        ? MAX_IMPORT_BODY_BYTES
        : pathname === "/api/console/activity"
          ? MAX_ACTIVITY_BODY_BYTES
          : MAX_BODY_BYTES;
    const body = await readJsonBody(req, maxBytes);
    const route = prospectPath.exec(pathname);
    if (route) {
      sendJson(res, 200, await enqueueMutation(() => prospectOperation(engineMainPath, metaContext, route, body)));
      return true;
    }
    if (pathname === sharingPath) {
      sendJson(res, 200, await sharingOperation({ ...metaContext, enqueueMutation: enqueueSync }, readWorkspaceMeta(dbPath).mode.simulated, body,
        (args, input) => runEngineOneShot(engineMainPath, args, input)));
      return true;
    }
    if (
      await handleCorePostRoute(dbPath, pathname, body, res, {
        dbArgs,
        runEngine,
        enqueueMutation,
        buildMutationResult,
        runMutation,
      })
    ) {
      return true;
    }
    if (await handleMetaPostRoute(metaContext, pathname, body, res)) {
      return true;
    }
    const hq = hqBridgeContext(metaContext);
    if (pathname === "/api/console/domains/check") {
      sendJson(res, 200, await domainAuditor(hq.simulated).checkDomain(body, hq.makeError));
      return true;
    }
    if (await handleActivityPostRoute(hq, pathname, body, res)) return true;
    if (await handleTriagePostRoute(hq, pathname, body, res)) return true;
    if (await handleGojiberryPostRoute(hq, pathname, body, res)) return true;
    sendJson(res, 404, { error: "Unknown console mutation endpoint" });
    return true;
  };

  const handleRequest = async (req: IncomingMessage, res: ServerResponse): Promise<boolean> => {
    const rawUrl = req.url ?? "/";
    if (!rawUrl.startsWith("/api/console/")) return false;
    const method = (req.method ?? "GET").toUpperCase();
    try {
      checkLoopbackHeaders(req, method === "POST");
      if (method === "GET" || method === "HEAD") {
        return await handleGet(req, res, rawUrl);
      }
      if (method === "POST") {
        clearReads();
        try {
          return await handlePost(req, res, rawUrl);
        } finally {
          clearReads();
        }
      }
      sendJson(res, 405, { error: "Method not allowed" });
      return true;
    } catch (error) {
      if (error instanceof ConsoleBridgeError || error instanceof InvalidLedgerMode) {
        sendJson(res, error instanceof InvalidLedgerMode ? 409 : error.status, { error: error.message });
        return true;
      }
      const message = error instanceof Error ? error.message.slice(0, 400) : "Unexpected console bridge error";
      sendJson(res, 500, { error: message });
      return true;
    }
  };

  return {
    dbPath,
    mediaDir,
    getBootstrap,
    getProductDetail,
    getConnections: async () => {
      const meta = readWorkspaceMeta(dbPath);
      const connections = await getConnectionsOnly();
      return { connections, suppressions: meta.suppressions };
    },
    handleRequest,
    close: () => engineRunner.close(),
  };
}

export interface ConsoleHttpServer {
  readonly server: Server;
  readonly origin: string;
  readonly bridge: ConsoleBridge;
  close(): Promise<void>;
}

export async function startConsoleBridgeServer(
  options: ConsoleBridgeOptions & { port?: number },
): Promise<ConsoleHttpServer> {
  const bridge = createConsoleBridge(options);
  const server = createServer((req, res) => {
    void bridge.handleRequest(req, res).then((handled) => {
      if (!handled && !res.writableEnded) sendJson(res, 404, { error: "Not found" });
    });
  });
  await new Promise<void>((resolveListen, rejectListen) => {
    server.once("error", rejectListen);
    server.listen(options.port ?? 0, "127.0.0.1", () => {
      server.removeListener("error", rejectListen);
      resolveListen();
    });
  });
  const addr = server.address();
  const port = typeof addr === "object" && addr ? addr.port : options.port ?? 0;
  return {
    server,
    origin: `http://127.0.0.1:${port}`,
    bridge,
    close: () =>
      new Promise<void>((resolveClose) => {
        bridge.close();
        server.close(() => resolveClose());
      }),
  };
}
