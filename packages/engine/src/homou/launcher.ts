// spec/engine/index.md, "Story: Configure composable project modules"
import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, dirname, join, resolve } from "node:path";
import { isJsonObject, parseJsonObject, readNonEmptyString, readStringArray } from "../core/json.ts";
import type { JsonObject } from "../core/json.ts";
import { normalizeSyncUrl } from "../core/safety.ts";
import { DEFAULT_SYNC_URL } from "../core/types.ts";
import type { SegmentRow, WorkspaceRow } from "../core/types.ts";
import { createUlid } from "../core/ulid.ts";
import { parseWorkspaceModules, queryAll, upsertEntityLink } from "../db/database.ts";
import { loadEncryptedSecret, saveEncryptedSecret } from "../sync/secrets.ts";
import type { EngineContext } from "../tools/context.ts";
import { createHomouBridge } from "./bridge.ts";
import type { HomouBridge } from "./bridge.ts";

export const DEFAULT_HOMOU_URL = "http://127.0.0.1:4747";

export interface HomouDetectionResult {
  found: boolean;
  mode: "dir" | "bin" | "none";
  homouDir: string | null;
  serverEntry: string | null;
  binaryPath: string | null;
}

export interface HomouStatusReport {
  url: string;
  running: boolean;
  health: unknown;
  version: string | null;
  projectsCount: number;
  segmentsCount: number;
  mcpAvailable: boolean;
  cloudflareSync: unknown;
  installation: HomouDetectionResult;
}

export interface HomouBootstrapOptions {
  homouUrl?: string;
  syncUrl?: string;
  homouToken?: string;
  tokenName?: string;
  client?: string;
  dbPath?: string;
}

export interface HomouBootstrapReport {
  workspaceId: string;
  workspaceSlug: string;
  homouUrl: string;
  homouProjectId: string;
  projectCreated: boolean;
  pipelinesSynced: number;
  segmentsSynced: number;
  tokenRef: string | null;
  tokenCreated: boolean;
  tokenPrefix: string | null;
  cloudflareSyncConfigured: boolean;
  cloudflareSyncUrl: string | null;
  mcpSetup: Record<string, unknown>[];
}

export interface HomouStartOptions {
  port?: number;
  dataDir?: string;
  homouDir?: string;
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  detached?: boolean;
  spawnImpl?: typeof spawn;
}

export interface HomouStartReport {
  started: boolean;
  pid: number | null;
  port: number;
  url: string;
  dataDir: string;
  homouDir: string | null;
  command: string | null;
  error?: string;
}

export function extractHomouList(data: unknown, keys: readonly string[] = ["items", "projects", "segments", "pipelines"]): JsonObject[] {
  if (Array.isArray(data)) {
    return data.filter(isJsonObject);
  }
  if (isJsonObject(data)) {
    for (const key of keys) {
      const candidate = data[key];
      if (Array.isArray(candidate)) {
        return candidate.filter(isJsonObject);
      }
    }
  }
  return [];
}

export function buildDualMcpConnectTargets(
  requestedClient = "all",
  dbPath?: string,
  homouUrl?: string,
  syncUrl?: string,
): Record<string, unknown>[] {
  const targets =
    requestedClient === "all"
      ? ["claude", "codex", "cursor", "antigravity", "chatgpt"]
      : [requestedClient.toLowerCase()];
  const resolvedHomouUrl = homouUrl ?? DEFAULT_HOMOU_URL;
  const resolvedSyncUrl = syncUrl ?? DEFAULT_SYNC_URL;
  const autogtmEnv = dbPath ? { AUTOGTM_DB: dbPath } : {};
  const homouEnv = { CRM_URL: resolvedHomouUrl };
  const autogtmEntry = { command: "gtm", args: ["mcp"], env: autogtmEnv };
  const homouEntry = { command: "homou", args: ["mcp"], env: homouEnv };
  const pathByClient: Record<string, string> = {
    claude: "~/.claude.json",
    "claude-desktop": "~/Library/Application Support/Claude/claude_desktop_config.json",
    cursor: "~/.cursor/mcp.json",
    antigravity: "~/.gemini/antigravity/mcp_config.json",
    windsurf: "~/.codeium/windsurf/mcp_config.json",
  };

  return targets.map((client) => {
    if (client === "codex") {
      return {
        client: "codex",
        configPath: "~/.codex/config.toml",
        snippet: [
          `[mcp_servers.homou]`,
          `command = "homou"`,
          `args = ["mcp"]`,
          ``,
          `[mcp_servers.autogtm]`,
          `command = "gtm"`,
          `args = ["mcp"]`,
        ].join("\n"),
        mcpServers: { homou: homouEntry, autogtm: autogtmEntry },
      };
    }
    if (client === "chatgpt") {
      return {
        client: "chatgpt",
        transport: "streamable_http",
        endpoints: {
          homou: `${resolvedHomouUrl}/api/mcp`,
          autogtm: `${resolvedSyncUrl}/v2/mcp`,
        },
        note: "Connect Homou native Streamable HTTP MCP (Bearer hm_live_*) alongside AutoGTM GTM MCP side-by-side.",
      };
    }
    return {
      client,
      configPath: pathByClient[client] ?? "~/.mcp.json",
      mcpServers: { homou: homouEntry, autogtm: autogtmEntry },
    };
  });
}

function isValidHomouDir(candidate: string): string | null {
  const entry = join(candidate, "server", "index.ts");
  if (existsSync(entry)) {
    return entry;
  }
  return null;
}

function findBinaryOnPath(binaryName: string, env: NodeJS.ProcessEnv): string | null {
  const pathVal = env["PATH"] ?? "";
  for (const segment of pathVal.split(delimiter)) {
    if (!segment) continue;
    const candidate = join(segment, binaryName);
    if (existsSync(candidate)) {
      return candidate;
    }
  }
  return null;
}

export function detectHomouInstallation(options?: {
  homouDir?: string;
  cwd?: string;
  env?: NodeJS.ProcessEnv;
}): HomouDetectionResult {
  const env = options?.env ?? process.env;
  const cwd = options?.cwd ?? process.cwd();
  const repoRoot = resolve(import.meta.dirname, "../../../..");
  const dirCandidates: string[] = [];
  if (options?.homouDir && options.homouDir.trim().length > 0) {
    dirCandidates.push(resolve(options.homouDir.trim()));
  }
  const envDir = env["HOMOU_DIR"];
  if (envDir && envDir.trim().length > 0) {
    dirCandidates.push(resolve(envDir.trim()));
  }
  dirCandidates.push(resolve(cwd, "..", "homou"));
  dirCandidates.push(resolve(dirname(repoRoot), "homou"));

  for (const dir of dirCandidates) {
    const serverEntry = isValidHomouDir(dir);
    if (serverEntry) {
      return {
        found: true,
        mode: "dir",
        homouDir: dir,
        serverEntry,
        binaryPath: findBinaryOnPath("homou", env),
      };
    }
  }

  const binaryPath = findBinaryOnPath("homou", env);
  if (binaryPath) {
    return {
      found: true,
      mode: "bin",
      homouDir: null,
      serverEntry: null,
      binaryPath,
    };
  }

  return {
    found: false,
    mode: "none",
    homouDir: null,
    serverEntry: null,
    binaryPath: null,
  };
}

export function extractDisqualifiersText(icp: JsonObject): string | null {
  const rawStr = readNonEmptyString(icp, "disqualifiers");
  if (rawStr) return rawStr;
  const arr = readStringArray(icp, "disqualifiers");
  return arr.length > 0 ? arr.join("; ") : null;
}

export async function getHomouStatus(options?: {
  homouUrl?: string;
  token?: string;
  fetchImpl?: typeof fetch;
  homouDir?: string;
  cwd?: string;
  env?: NodeJS.ProcessEnv;
}): Promise<HomouStatusReport> {
  const url = options?.homouUrl?.trim() || process.env["AUTOGTM_HOMOU_URL"]?.trim() || DEFAULT_HOMOU_URL;
  const installation = detectHomouInstallation({
    ...(options?.homouDir ? { homouDir: options.homouDir } : {}),
    ...(options?.cwd ? { cwd: options.cwd } : {}),
    ...(options?.env ? { env: options.env } : {}),
  });
  const bridge = createHomouBridge({
    baseUrl: url,
    ...(options?.token ? { token: options.token } : {}),
    ...(options?.fetchImpl ? { fetchImpl: options.fetchImpl } : {}),
  });

  const healthRes = await bridge.getHealth();
  if (!healthRes.ok) {
    return {
      url: bridge.baseUrl,
      running: false,
      health: healthRes.error ?? null,
      version: null,
      projectsCount: 0,
      segmentsCount: 0,
      mcpAvailable: false,
      cloudflareSync: null,
      installation,
    };
  }

  const [projectsRes, segmentsRes, cfSyncRes, mcpRes] = await Promise.all([
    bridge.listProjects(),
    bridge.listSegments({ includeIgnored: true }),
    bridge.getCloudflareSyncStatus(),
    bridge.request({
      method: "POST",
      path: "/mcp",
      body: { jsonrpc: "2.0", id: 1, method: "initialize", params: {} },
    }),
  ]);

  const version = isJsonObject(healthRes.data)
    ? (readNonEmptyString(healthRes.data, "version") ?? readNonEmptyString(healthRes.data, "app") ?? null)
    : null;

  return {
    url: bridge.baseUrl,
    running: true,
    health: healthRes.data ?? null,
    version,
    projectsCount: projectsRes.ok ? extractHomouList(projectsRes.data, ["projects", "items"]).length : 0,
    segmentsCount: segmentsRes.ok ? extractHomouList(segmentsRes.data, ["segments", "items"]).length : 0,
    mcpAvailable: mcpRes.ok,
    cloudflareSync: cfSyncRes.ok ? (cfSyncRes.data ?? null) : null,
    installation,
  };
}

export async function ensureHomouProject(
  bridge: HomouBridge,
  ws: { id: string; slug: string; name: string; domain: string | null; homou_project_id?: string | null },
): Promise<{ projectId: string; created: boolean } | null> {
  const existingRes = await bridge.listProjects();
  const existing = existingRes.ok ? extractHomouList(existingRes.data, ["projects", "items"]) : [];
  const matched = existing.find(
    (p) =>
      (ws.homou_project_id && readNonEmptyString(p, "id") === ws.homou_project_id) ||
      readNonEmptyString(p, "slug") === ws.slug,
  );
  if (matched) {
    const matchedId = readNonEmptyString(matched, "id");
    if (matchedId) {
      return { projectId: matchedId, created: false };
    }
  }
  const createRes = await bridge.createProject({
    slug: ws.slug,
    name: ws.name,
    ...(ws.domain ? { domain: ws.domain } : {}),
    status: "active",
  });
  if (!createRes.ok) {
    return null;
  }
  const createdId = isJsonObject(createRes.data) ? readNonEmptyString(createRes.data, "id") : undefined;
  return createdId ? { projectId: createdId, created: true } : null;
}

function ensureBootstrapSyncSecret(ctx: EngineContext, workspaceId: string, nowMs: number): string {
  const refKey = `sync:${workspaceId}`;
  const existing = loadEncryptedSecret(refKey, ctx.secretsPath) ?? process.env["AUTOGTM_SYNC_SECRET"]?.trim();
  if (existing && existing.length > 0) {
    return existing;
  }
  const generated = `agtm_sec_${randomBytes(24).toString("hex")}`;
  saveEncryptedSecret(refKey, generated, ctx.secretsPath);
  ctx.db
    .prepare(
      `INSERT INTO _sync (id, workspace_id, record_kind, record_key, status, payload_json, updated_at)
       VALUES (?, ?, 'secret_ref', ?, 'active', ?, ?)
       ON CONFLICT(workspace_id, record_kind, record_key)
       DO UPDATE SET status = 'active', payload_json = excluded.payload_json, updated_at = excluded.updated_at`,
    )
    .run(createUlid(nowMs), workspaceId, refKey, JSON.stringify({ ref: refKey }), nowMs);
  return generated;
}

export async function bootstrapHomouWorkspace(
  ctx: EngineContext,
  ws: WorkspaceRow,
  options: HomouBootstrapOptions = {},
): Promise<{ ok: true; report: HomouBootstrapReport } | { ok: false; error: string }> {
  const homouUrl =
    options.homouUrl?.trim() ||
    ws.homou_url?.trim() ||
    ctx.homouUrl?.trim() ||
    process.env["AUTOGTM_HOMOU_URL"]?.trim() ||
    DEFAULT_HOMOU_URL;
  const existingToken =
    options.homouToken?.trim() ||
    (ws.homou_token_ref ? loadEncryptedSecret(ws.homou_token_ref, ctx.secretsPath) : undefined) ||
    ctx.homouToken;

  const bridge = createHomouBridge({
    baseUrl: homouUrl,
    ...(existingToken ? { token: existingToken } : {}),
    fetchImpl: ctx.fetchImpl,
  });

  const health = await bridge.getHealth();
  if (!health.ok) {
    return {
      ok: false,
      error: `Homou is not reachable at ${bridge.baseUrl} (${health.error ?? `HTTP ${health.status}`}). Start Homou first via: gtm homou start`,
    };
  }

  const projectResult = await ensureHomouProject(bridge, ws);
  if (!projectResult) {
    return {
      ok: false,
      error: `Failed to ensure Homou project "${ws.slug}" at ${bridge.baseUrl}/api/projects`,
    };
  }
  const homouProjectId = projectResult.projectId;
  const nowMs = Date.now();
  const modules = parseWorkspaceModules(ws.modules_json);

  const existingPipesRes = await bridge.listPipelines({ projectId: homouProjectId });
  const existingPipes = existingPipesRes.ok ? extractHomouList(existingPipesRes.data, ["pipelines", "items"]) : [];
  const pipelineIdBySlug = new Map<string, string>();
  let pipelinesSynced = 0;

  for (const pipe of modules.pipelines) {
    const matchedPipe = existingPipes.find(
      (p) =>
        (readNonEmptyString(p, "name")?.toLowerCase() === pipe.name.toLowerCase() ||
          readNonEmptyString(p, "name")?.toLowerCase() === pipe.slug.toLowerCase()) &&
        (!readNonEmptyString(p, "projectId") || readNonEmptyString(p, "projectId") === homouProjectId),
    );
    let homouPipeId = matchedPipe ? readNonEmptyString(matchedPipe, "id") : undefined;
    if (!homouPipeId) {
      const createdPipe = await bridge.createPipeline({
        name: pipe.name,
        projectId: homouProjectId,
        stages: pipe.stages.map((stageName) => ({ name: stageName })),
      });
      if (createdPipe.ok && isJsonObject(createdPipe.data)) {
        homouPipeId = readNonEmptyString(createdPipe.data, "id");
      }
    }
    if (homouPipeId) {
      pipelineIdBySlug.set(pipe.slug, homouPipeId);
      pipelinesSynced += 1;
      upsertEntityLink(ctx.db, {
        workspaceId: ws.id,
        localKind: "pipeline",
        localKey: pipe.slug,
        homouTable: "pipelines",
        homouId: homouPipeId,
        metadata: { slug: pipe.slug, name: pipe.name, projectId: homouProjectId },
        nowMs,
      });
    }
  }

  const segments = queryAll<SegmentRow>(
    ctx.db,
    "SELECT * FROM segments WHERE workspace_id = ? AND deleted_at IS NULL ORDER BY updated_at ASC",
    ws.id,
  );
  const existingSegmentsRes = await bridge.listSegments({ projectId: homouProjectId, includeIgnored: true });
  const existingSegments = existingSegmentsRes.ok ? extractHomouList(existingSegmentsRes.data, ["segments", "items"]) : [];
  let segmentsSynced = 0;

  for (const seg of segments) {
    const icp = parseJsonObject(seg.icp_json);
    const icpSummary = readNonEmptyString(icp, "summary") ?? null;
    const disqualifiers = extractDisqualifiersText(icp);
    const notes = readNonEmptyString(icp, "notes") ?? null;
    const pipelineId = pipelineIdBySlug.get(seg.pipeline_slug) ?? null;
    const matchedSeg = existingSegments.find((s) => readNonEmptyString(s, "slug") === seg.slug);
    let homouSegmentId = matchedSeg ? readNonEmptyString(matchedSeg, "id") : undefined;

    if (homouSegmentId) {
      await bridge.updateSegment(homouSegmentId, {
        projectId: homouProjectId,
        pipelineId,
        name: seg.name,
        status: seg.status,
        ignoredReason: seg.ignored_reason,
        icpSummary,
        disqualifiers,
        demandScore: seg.demand_score,
        aeoScore: seg.aeo_score,
        notes,
      });
      segmentsSynced += 1;
    } else {
      const createdSeg = await bridge.createSegment({
        projectId: homouProjectId,
        pipelineId,
        slug: seg.slug,
        name: seg.name,
        status: seg.status,
        ignoredReason: seg.ignored_reason,
        icpSummary,
        disqualifiers,
        demandScore: seg.demand_score,
        aeoScore: seg.aeo_score,
        notes,
      });
      if (createdSeg.ok && isJsonObject(createdSeg.data)) {
        homouSegmentId = readNonEmptyString(createdSeg.data, "id");
        if (homouSegmentId) {
          segmentsSynced += 1;
        }
      }
    }

    if (homouSegmentId) {
      upsertEntityLink(ctx.db, {
        workspaceId: ws.id,
        localKind: "segment",
        localKey: seg.slug,
        homouTable: "segments",
        homouId: homouSegmentId,
        metadata: { slug: seg.slug, segment_id: seg.id, projectId: homouProjectId, pipelineId, status: seg.status },
        nowMs,
      });
    }
  }

  let tokenRef = ws.homou_token_ref;
  let tokenCreated = false;
  let tokenPrefix: string | null = existingToken ? existingToken.slice(0, 14) : null;
  if (options.homouToken?.trim()) {
    tokenRef = `homou:${ws.id}`;
    saveEncryptedSecret(tokenRef, options.homouToken.trim(), ctx.secretsPath);
    tokenPrefix = options.homouToken.trim().slice(0, 14);
  } else if (!existingToken) {
    const tokenRes = await bridge.createToken({
      name: options.tokenName ?? `autogtm:${ws.slug}`,
      outboundMode: "always_ask",
    });
    if (tokenRes.ok && isJsonObject(tokenRes.data)) {
      const createdToken = readNonEmptyString(tokenRes.data, "token");
      if (createdToken) {
        tokenRef = `homou:${ws.id}`;
        saveEncryptedSecret(tokenRef, createdToken, ctx.secretsPath);
        tokenCreated = true;
        tokenPrefix = readNonEmptyString(tokenRes.data, "prefix") ?? createdToken.slice(0, 14);
      }
    }
  }

  let cloudflareSyncConfigured = false;
  let cloudflareSyncUrl: string | null = null;
  const syncEnabled = modules.enabled.sync || ws.sync_mode !== "local" || Boolean(options.syncUrl);
  const configuredSyncUrl = normalizeSyncUrl(options.syncUrl ?? process.env["AUTOGTM_SYNC_URL"] ?? ws.sync_url);
  let nextSyncMode = ws.sync_mode;
  if (syncEnabled) {
    const syncSecret = ensureBootstrapSyncSecret(ctx, ws.id, nowMs);
    const useE2e = ws.sync_mode === "local" ? true : ws.sync_mode === "cloud_e2e";
    if (ws.sync_mode === "local") {
      nextSyncMode = "cloud_e2e";
    }
    const cfRes = await bridge.configureCloudflareSync({
      projectId: ws.id,
      secretKey: syncSecret,
      url: configuredSyncUrl,
      e2e: useE2e,
    });
    if (cfRes.ok) {
      cloudflareSyncConfigured = true;
      cloudflareSyncUrl = configuredSyncUrl;
    }
  }

  const profileDir = ws.homou_profile_dir ?? join(homedir(), ".homou", "profiles", ws.slug);
  ctx.db
    .prepare(
      "UPDATE workspaces SET homou_url = ?, homou_project_id = ?, homou_profile_dir = ?, homou_token_ref = ?, sync_mode = ?, sync_url = ?, updated_at = ? WHERE id = ?",
    )
    .run(bridge.baseUrl, homouProjectId, profileDir, tokenRef, nextSyncMode, configuredSyncUrl, nowMs, ws.id);

  return {
    ok: true,
    report: {
      workspaceId: ws.id,
      workspaceSlug: ws.slug,
      homouUrl: bridge.baseUrl,
      homouProjectId,
      projectCreated: projectResult.created,
      pipelinesSynced,
      segmentsSynced,
      tokenRef,
      tokenCreated,
      tokenPrefix,
      cloudflareSyncConfigured,
      cloudflareSyncUrl,
      mcpSetup: buildDualMcpConnectTargets(options.client ?? "all", options.dbPath, bridge.baseUrl, configuredSyncUrl),
    },
  };
}

export function startHomouServer(options: HomouStartOptions = {}): HomouStartReport {
  const port = options.port ?? 4747;
  const dataDir = options.dataDir ? resolve(options.dataDir) : join(homedir(), ".homou", "default");
  const url = `http://127.0.0.1:${port}`;
  const env = options.env ?? process.env;
  const detected = detectHomouInstallation({
    ...(options.homouDir ? { homouDir: options.homouDir } : {}),
    ...(options.cwd ? { cwd: options.cwd } : {}),
    env,
  });

  if (!detected.found || detected.mode !== "dir" || !detected.homouDir || !detected.serverEntry) {
    return {
      started: false,
      pid: null,
      port,
      url,
      dataDir,
      homouDir: detected.homouDir,
      command: null,
      error: "Homou server directory not found. Set HOMOU_DIR=/path/to/homou or clone Homou at ../homou.",
    };
  }

  mkdirSync(dataDir, { recursive: true });
  const spawner = options.spawnImpl ?? spawn;
  const detached = options.detached ?? true;
  const child: ChildProcess = spawner(process.execPath, [detected.serverEntry], {
    cwd: detected.homouDir,
    env: {
      ...env,
      CRM_PORT: String(port),
      CRM_DATA_DIR: dataDir,
    },
    detached,
    stdio: "ignore",
  });
  if (detached && typeof child.unref === "function") {
    child.unref();
  }
  return {
    started: true,
    pid: child.pid ?? null,
    port,
    url,
    dataDir,
    homouDir: detected.homouDir,
    command: `${process.execPath} ${detected.serverEntry}`,
  };
}
