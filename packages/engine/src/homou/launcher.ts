// spec/engine/index.md, "Story: Configure composable project modules"
import { spawn } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, dirname, join, resolve } from "node:path";
import { isJsonObject, readNonEmptyString } from "../core/json.ts";
import { normalizeSyncUrl } from "../core/safety.ts";
import type { SegmentRow, WorkspaceRow } from "../core/types.ts";
import { wait } from "../core/wait.ts";
import { defaultHomouProfileDir, parseWorkspaceModules, queryAll } from "../db/database.ts";
import { ensureSyncSecret, loadEncryptedSecret, saveEncryptedSecret } from "../sync/secrets.ts";
import type { EngineContext } from "../tools/context.ts";
import { createHomouBridge } from "./bridge.ts";
import type { HomouBridge } from "./bridge.ts";
import { extractHomouList, mirrorPipelines, mirrorSegments } from "./mirror.ts";

export const DEFAULT_HOMOU_URL = "http://127.0.0.1:4747";
const START_TIMEOUT_MS = 15_000;
const START_POLL_MS = 250;
const REPO_ROOT = resolve(import.meta.dirname, "../../../..");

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
  fetchImpl?: typeof fetch;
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

export function buildDualMcpConnectTargets(
  requestedClient = "all",
  dbPath?: string,
  homouUrl = DEFAULT_HOMOU_URL,
): Record<string, unknown>[] {
  const targets =
    requestedClient === "all"
      ? ["claude", "codex", "cursor", "antigravity", "chatgpt"]
      : [requestedClient.toLowerCase()];
  const homou = detectHomouInstallation();
  const homouEnv = { CRM_URL: homouUrl };
  const mcpServers = {
    homou: homou.homouDir
      ? { command: process.execPath, args: [join(homou.homouDir, "server", "mcp", "cli.ts"), "mcp"], env: homouEnv }
      : { command: homou.binaryPath ?? "homou", args: ["mcp"], env: homouEnv },
    autogtm: {
      command: process.execPath,
      args: [join(REPO_ROOT, "apps", "cli", "src", "main.ts"), "mcp"],
      env: dbPath ? { AUTOGTM_DB: resolve(dbPath) } : {},
    },
  };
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
        client,
        configPath: "~/.codex/config.toml",
        snippet: Object.entries(mcpServers)
          .map(([name, server]) => {
            const env = Object.entries(server.env).map(([key, value]) => `${key} = ${JSON.stringify(value)}`);
            return [
              `[mcp_servers.${name}]`,
              `command = ${JSON.stringify(server.command)}`,
              `args = ${JSON.stringify(server.args)}`,
              ...(env.length > 0 ? [`env = { ${env.join(", ")} }`] : []),
            ].join("\n");
          })
          .join("\n\n"),
        mcpServers,
      };
    }
    if (client === "chatgpt") {
      return {
        client,
        transport: "streamable_http",
        endpoints: { homou: `${homouUrl}/api/mcp` },
        note: "ChatGPT needs an address it can reach over HTTP. Homou has one (Bearer hm_live_*). AutoGTM runs over stdio only.",
      };
    }
    return { client, configPath: pathByClient[client] ?? "~/.mcp.json", mcpServers };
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
  const givenDir = options?.homouDir?.trim() || env["HOMOU_DIR"]?.trim();
  const dirCandidates = givenDir
    ? [resolve(givenDir)]
    : [resolve(options?.cwd ?? process.cwd(), "..", "homou"), resolve(dirname(REPO_ROOT), "homou")];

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

  const binaryPath = givenDir ? null : findBinaryOnPath("homou", env);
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
    projectsCount: projectsRes.ok ? extractHomouList(projectsRes.data, "projects").length : 0,
    segmentsCount: segmentsRes.ok ? extractHomouList(segmentsRes.data, "segments").length : 0,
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
  const existing = existingRes.ok ? extractHomouList(existingRes.data, "projects") : [];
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

export async function bootstrapHomouWorkspace(
  ctx: EngineContext,
  ws: WorkspaceRow,
  options: HomouBootstrapOptions = {},
): Promise<{ ok: true; report: HomouBootstrapReport } | { ok: false; error: string }> {
  const homouUrl =
    options.homouUrl?.trim() ||
    ws.homou_url?.trim() ||
    process.env["AUTOGTM_HOMOU_URL"]?.trim() ||
    DEFAULT_HOMOU_URL;
  const savedToken =
    ws.homou_token_ref && homouUrl === ws.homou_url ? loadEncryptedSecret(ws.homou_token_ref, ctx.secretsPath) : undefined;
  const existingToken = options.homouToken?.trim() || savedToken;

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
  const modules = parseWorkspaceModules(ws.modules_json);
  const pipelines = await mirrorPipelines(bridge, ctx.db, ws.id, homouProjectId, modules.pipelines);
  const segments = await mirrorSegments(
    bridge,
    ctx.db,
    ws.id,
    homouProjectId,
    queryAll<SegmentRow>(
      ctx.db,
      "SELECT * FROM segments WHERE workspace_id = ? AND deleted_at IS NULL ORDER BY updated_at ASC",
      ws.id,
    ),
  );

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
    if (ws.sync_mode === "local") {
      nextSyncMode = "cloud_e2e";
    }
    const cfRes = await bridge.configureCloudflareSync({
      projectId: ws.id,
      secretKey: ensureSyncSecret(ws.id, ctx.secretsPath),
      url: configuredSyncUrl,
      e2e: nextSyncMode === "cloud_e2e",
    });
    if (cfRes.ok) {
      cloudflareSyncConfigured = true;
      cloudflareSyncUrl = configuredSyncUrl;
    }
  }

  const profileDir = ws.homou_profile_dir ?? defaultHomouProfileDir(ws.slug);
  ctx.db
    .prepare(
      "UPDATE workspaces SET homou_url = ?, homou_project_id = ?, homou_profile_dir = ?, homou_token_ref = ?, sync_mode = ?, sync_url = ?, updated_at = ? WHERE id = ?",
    )
    .run(bridge.baseUrl, homouProjectId, profileDir, tokenRef, nextSyncMode, configuredSyncUrl, Date.now(), ws.id);

  return {
    ok: true,
    report: {
      workspaceId: ws.id,
      workspaceSlug: ws.slug,
      homouUrl: bridge.baseUrl,
      homouProjectId,
      projectCreated: projectResult.created,
      pipelinesSynced: pipelines.size,
      segmentsSynced: segments.size,
      tokenRef,
      tokenCreated,
      tokenPrefix,
      cloudflareSyncConfigured,
      cloudflareSyncUrl,
      mcpSetup: buildDualMcpConnectTargets(options.client ?? "all", options.dbPath, bridge.baseUrl),
    },
  };
}

export async function startHomouServer(options: HomouStartOptions = {}): Promise<HomouStartReport> {
  const port = options.port ?? 4747;
  const dataDir = options.dataDir ? resolve(options.dataDir) : join(homedir(), ".homou", "default");
  const url = `http://127.0.0.1:${port}`;
  const env = options.env ?? process.env;
  const detected = detectHomouInstallation({
    ...(options.homouDir ? { homouDir: options.homouDir } : {}),
    ...(options.cwd ? { cwd: options.cwd } : {}),
    env,
  });
  const report = { pid: null, port, url, dataDir, homouDir: detected.homouDir, command: null };
  if (!detected.homouDir || !detected.serverEntry) {
    return {
      ...report,
      started: false,
      error: "Homou server directory not found. Set HOMOU_DIR=/path/to/homou or clone Homou at ../homou.",
    };
  }
  const bridge = createHomouBridge({ baseUrl: url, ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}) });
  if ((await bridge.getHealth()).ok) {
    return { ...report, started: true };
  }

  mkdirSync(dataDir, { recursive: true });
  const child = (options.spawnImpl ?? spawn)(process.execPath, [detected.serverEntry], {
    cwd: detected.homouDir,
    env: { ...env, CRM_PORT: String(port), CRM_DATA_DIR: dataDir },
    detached: true,
    stdio: "ignore",
  });
  child.unref();
  const started = { ...report, pid: child.pid ?? null, command: `${process.execPath} ${detected.serverEntry}` };
  for (let waitedMs = 0; waitedMs < START_TIMEOUT_MS && child.exitCode === null; waitedMs += START_POLL_MS) {
    if ((await bridge.getHealth()).ok) return { ...started, started: true };
    await wait(START_POLL_MS);
  }
  return {
    ...started,
    started: false,
    error:
      child.exitCode === null
        ? `Homou was started but does not answer at ${url}/api/health yet`
        : `Homou stopped right away with exit code ${child.exitCode}. Run the command yourself to see why.`,
  };
}
